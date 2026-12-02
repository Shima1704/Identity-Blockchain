"""
Face detection (YuNet), embeddings (InsightFace ArcFace R50 trained on WebFace600K, 512-d)
and anti-spoofing (MiniFASNet).

Decision on cosine similarity between two embeddings:
    sim >= THETA_HIGH            -> MATCH
    THETA_LOW <= sim < THETA_HIGH -> REVIEW
    sim < THETA_LOW              -> REJECT

The InsightFace model (buffalo_l / w600k_r50) is licensed for non-commercial research use only.
"""

import logging
import os
import tempfile
import threading
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

logger = logging.getLogger(__name__)

# Measured with scripts/evaluate_thresholds.py (docs/evaluation/THRESHOLDS.md):
# θ_high = FAR 0.01% (auto MATCH), θ_low = FAR 1% (below it: REJECT).
THETA_HIGH = float(os.environ.get("FACE_THETA_HIGH", "0.258"))
THETA_LOW = float(os.environ.get("FACE_THETA_LOW", "0.146"))
DETECT_MIN_SCORE = float(os.environ.get("FACE_DETECT_MIN_SCORE", "0.75"))

MODEL_PATH = Path(os.environ.get(
    "FACE_MODEL_PATH", Path(__file__).resolve().parent.parent / "models" / "w600k_r50.onnx"
))
MODEL_URL = "https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip"

# Standard 5-point template InsightFace models were trained on (112x112 crops).
ARCFACE_TEMPLATE = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]],
    dtype=np.float32,
)

Point = tuple[float, float]


@dataclass
class DetectedFace:
    box: tuple[int, int, int, int]
    score: float
    right_eye: Point
    left_eye: Point
    nose: Point
    mouth_right: Point
    mouth_left: Point

    @property
    def area(self) -> int:
        return self.box[2] * self.box[3]


@dataclass
class MatchResult:
    similarity: float
    decision: str

    @property
    def is_match(self) -> bool:
        return self.decision in ("MATCH", "REVIEW")


_lock = threading.Lock()
_detector = None


def _yunet_model_path() -> str:
    from deepface.commons import folder_utils

    path = os.path.join(
        folder_utils.get_deepface_home(), ".deepface", "weights", "face_detection_yunet_2023mar.onnx"
    )
    if not os.path.exists(path):
        # DeepFace downloads the YuNet weights the first time its yunet backend is used.
        from deepface import DeepFace

        DeepFace.extract_faces(np.zeros((64, 64, 3), np.uint8), detector_backend="yunet", enforce_detection=False)
    return path


def _get_detector():
    global _detector
    if _detector is None:
        _detector = cv2.FaceDetectorYN.create(_yunet_model_path(), "", (320, 320), DETECT_MIN_SCORE)
    return _detector


def detect_faces(img: np.ndarray) -> list[DetectedFace]:
    """All faces in the image, largest first. Landmarks are in image pixel coordinates."""
    h, w = img.shape[:2]
    with _lock:
        detector = _get_detector()
        detector.setInputSize((w, h))
        _, rows = detector.detect(img)
    if rows is None:
        return []

    faces = []
    for r in rows:
        pts = [(float(r[i]), float(r[i + 1])) for i in range(4, 14, 2)]
        faces.append(DetectedFace(
            box=(int(r[0]), int(r[1]), int(r[2]), int(r[3])),
            score=float(r[14]),
            right_eye=pts[0], left_eye=pts[1], nose=pts[2], mouth_right=pts[3], mouth_left=pts[4],
        ))
    return sorted(faces, key=lambda f: f.area, reverse=True)


def _download_model() -> None:
    logger.info(f"Downloading InsightFace buffalo_l (~280MB) to extract {MODEL_PATH.name}...")
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        zip_path = Path(tmp) / "buffalo_l.zip"
        urllib.request.urlretrieve(MODEL_URL, zip_path)
        with zipfile.ZipFile(zip_path) as zf:
            member = next(n for n in zf.namelist() if n.endswith(MODEL_PATH.name))
            MODEL_PATH.write_bytes(zf.read(member))


_session = None
_session_lock = threading.Lock()


def _get_session():
    global _session
    with _session_lock:
        if _session is None:
            import onnxruntime as ort

            if not MODEL_PATH.exists():
                _download_model()
            options = ort.SessionOptions()
            # The ONNX graph declares a batch of 1 on its output; batching the crop with its mirror is
            # valid (InsightFace does the same) but ORT warns on every call.
            options.log_severity_level = 3
            _session = ort.InferenceSession(str(MODEL_PATH), options, providers=["CPUExecutionProvider"])
    return _session


def align_face(img: np.ndarray, face: DetectedFace) -> np.ndarray:
    """112x112 crop aligned on the 5 landmarks (similarity transform, as in InsightFace)."""
    # YuNet's right_eye/mouth_right are the subject's right, i.e. the image-left points, matching the template order.
    src = np.array([face.right_eye, face.left_eye, face.nose, face.mouth_right, face.mouth_left], dtype=np.float32)
    matrix, _ = cv2.estimateAffinePartial2D(src, ARCFACE_TEMPLATE, method=cv2.LMEDS)
    return cv2.warpAffine(img, matrix, (112, 112), borderValue=0.0)


def embedding_of(img: np.ndarray, face: DetectedFace) -> np.ndarray:
    """L2-normalised embedding of a given face; averages the crop and its mirror for stability."""
    crop = align_face(img, face)
    blob = cv2.dnn.blobFromImages([crop, cv2.flip(crop, 1)], 1.0 / 127.5, (112, 112), (127.5, 127.5, 127.5), swapRB=True)
    session = _get_session()
    vecs = session.run(None, {session.get_inputs()[0].name: blob})[0]
    vec = vecs.sum(axis=0)
    return (vec / np.linalg.norm(vec)).astype(np.float32)


SMALL_FACE_PX = 160


def embedding(img: np.ndarray) -> np.ndarray | None:
    """Embedding of the largest face, or None if no face is found.

    Small faces (e.g. the CCCD portrait) are upscaled and re-detected first: YuNet places the landmarks
    more precisely on a larger face, which gives a better alignment.
    """
    faces = detect_faces(img)
    if not faces:
        return None
    size = min(faces[0].box[2], faces[0].box[3])
    if size < SMALL_FACE_PX:
        scale = min(4.0, SMALL_FACE_PX / max(size, 1))
        big = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        big_faces = detect_faces(big)
        if big_faces:
            return embedding_of(big, big_faces[0])
    return embedding_of(img, faces[0])


def antispoof(img: np.ndarray) -> tuple[bool, float] | None:
    """(is_real, probability_real) for the largest face, or None if no face is found."""
    from deepface import DeepFace

    try:
        faces = DeepFace.extract_faces(img, detector_backend="yunet", enforce_detection=True, anti_spoofing=True)
    except ValueError:
        return None
    face = max(faces, key=lambda f: f["facial_area"]["w"] * f["facial_area"]["h"])
    is_real = bool(face.get("is_real", False))
    score = float(face.get("antispoof_score", 0.0))
    return is_real, (score if is_real else 1.0 - score)


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


def compare(a: np.ndarray, b: np.ndarray) -> MatchResult:
    sim = cosine_similarity(a, b)
    if sim >= THETA_HIGH:
        decision = "MATCH"
    elif sim >= THETA_LOW:
        decision = "REVIEW"
    else:
        decision = "REJECT"
    return MatchResult(similarity=round(sim, 4), decision=decision)


def warm_up() -> None:
    """Load all models once so the first real request isn't slow."""
    from deepface import DeepFace

    _get_detector()
    _get_session()
    DeepFace.build_model("yunet", task="face_detector")
    DeepFace.build_model("Fasnet", task="spoofing")
    logger.info("Face models loaded (YuNet, InsightFace w600k_r50, MiniFASNet)")
