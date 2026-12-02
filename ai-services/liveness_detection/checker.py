"""
Active liveness verification.

The browser issues a random challenge (2 actions out of ACTIONS) and captures one frame
while the user holds each action, plus a neutral frontal frame. The server re-checks:
  1. every frame contains exactly one face,
  2. every frame passes passive anti-spoofing (MiniFASNet),
  3. all frames belong to the same person (ArcFace similarity to the neutral frame),
  4. each action is geometrically visible in its frame relative to the neutral frame.

Geometry uses the 5 YuNet landmarks on the raw (un-mirrored) camera image:
  yaw   = (nose.x - eye_mid.x) / eye_distance   -> > 0 when the user turns to THEIR left
  mouth = mouth_width / eye_distance             -> grows when smiling
"""

import os
from dataclasses import dataclass, field

import numpy as np

from face_recognition import cosine_similarity, detect_faces, antispoof
from face_recognition.engine import DetectedFace, embedding_of

ACTIONS = ("smile", "turn_left", "turn_right")

NEUTRAL_MAX_YAW = float(os.environ.get("LIVENESS_NEUTRAL_MAX_YAW", "0.2"))
TURN_MIN_YAW = float(os.environ.get("LIVENESS_TURN_MIN_YAW", "0.12"))
SMILE_MIN_GAIN = float(os.environ.get("LIVENESS_SMILE_MIN_GAIN", "1.05"))
SAME_PERSON_MIN = float(os.environ.get("LIVENESS_SAME_PERSON_MIN", "0.40"))
ANTISPOOF_MIN = float(os.environ.get("LIVENESS_ANTISPOOF_MIN", "0.50"))
MIN_FACE_PX = int(os.environ.get("FACE_MIN_SIZE_PX", "80"))


@dataclass
class LivenessResult:
    passed: bool = False
    score: float = 0.0
    actions: dict[str, bool] = field(default_factory=dict)
    reasons: list[str] = field(default_factory=list)
    neutral_embedding: np.ndarray | None = None

    def to_dict(self) -> dict:
        return {"passed": self.passed, "score": self.score, "actions": self.actions, "reasons": self.reasons}


def face_geometry(face: DetectedFace) -> dict[str, float]:
    re, le, nose = np.array(face.right_eye), np.array(face.left_eye), np.array(face.nose)
    eye_dist = float(np.linalg.norm(le - re)) or 1.0
    eye_mid = (re + le) / 2
    mouth = float(np.linalg.norm(np.array(face.mouth_left) - np.array(face.mouth_right)))
    return {"yaw": float((nose[0] - eye_mid[0]) / eye_dist), "mouth": mouth / eye_dist}


def _action_visible(action: str, geo: dict[str, float], neutral: dict[str, float]) -> bool:
    if action == "turn_left":
        return geo["yaw"] - neutral["yaw"] >= TURN_MIN_YAW
    if action == "turn_right":
        return neutral["yaw"] - geo["yaw"] >= TURN_MIN_YAW
    if action == "smile":
        return geo["mouth"] >= neutral["mouth"] * SMILE_MIN_GAIN
    return False


# User-facing names of each capture step; the frontend shows them in bold.
STEP_NAMES = {
    "neutral": "Nhìn thẳng",
    "smile": "Mỉm cười",
    "turn_left": "Quay đầu sang trái",
    "turn_right": "Quay đầu sang phải",
}


def _name(step: str) -> str:
    return STEP_NAMES.get(step, step)


def _single_face(img: np.ndarray, step: str, reasons: list[str]) -> DetectedFace | None:
    faces = detect_faces(img)
    if not faces:
        reasons.append(f"Không phát hiện khuôn mặt ở bước {_name(step)}")
        return None
    if len(faces) > 1:
        reasons.append(f"Có nhiều hơn một khuôn mặt ở bước {_name(step)}")
        return None
    return faces[0]


def verify_liveness(neutral_img: np.ndarray, action_frames: dict[str, np.ndarray], actions: list[str]) -> LivenessResult:
    result = LivenessResult(actions={a: False for a in actions})
    reasons = result.reasons

    unknown = [a for a in actions if a not in ACTIONS]
    if unknown:
        reasons.append(f"Hành động không hợp lệ: {', '.join(unknown)}")
        return result
    missing = [a for a in actions if a not in action_frames]
    if missing:
        reasons.append(f"Thiếu ảnh cho bước {', '.join(_name(a) for a in missing)}")
        return result

    neutral_face = _single_face(neutral_img, "neutral", reasons)
    if neutral_face is None:
        return result
    neutral_geo = face_geometry(neutral_face)
    if abs(neutral_geo["yaw"]) > NEUTRAL_MAX_YAW:
        reasons.append("Ở bước Nhìn thẳng, bạn cần nhìn thẳng vào camera")
    if min(neutral_face.box[2], neutral_face.box[3]) < MIN_FACE_PX:
        reasons.append("Khuôn mặt quá nhỏ, hãy tiến lại gần camera")

    result.neutral_embedding = embedding_of(neutral_img, neutral_face)

    spoof_scores = []
    frames = {"neutral": neutral_img, **{a: action_frames[a] for a in actions}}
    for label, img in frames.items():
        spoof = antispoof(img)
        if spoof is None:
            reasons.append(f"Không phát hiện khuôn mặt ở bước {_name(label)}")
            continue
        is_real, real_prob = spoof
        spoof_scores.append(real_prob)
        if not is_real or real_prob < ANTISPOOF_MIN:
            reasons.append(f"Nghi ngờ dùng ảnh in hoặc màn hình ở bước {_name(label)}")

    for action in actions:
        img = action_frames[action]
        face = _single_face(img, action, reasons)
        if face is None:
            continue
        if cosine_similarity(embedding_of(img, face), result.neutral_embedding) < SAME_PERSON_MIN:
            reasons.append(f"Khuôn mặt ở bước {_name(action)} không cùng một người với ảnh nhìn thẳng")
            continue
        result.actions[action] = _action_visible(action, face_geometry(face), neutral_geo)
        if not result.actions[action]:
            reasons.append(f"Không xác nhận được hành động {_name(action)}")

    result.score = round(float(np.mean(spoof_scores)), 4) if spoof_scores else 0.0
    result.passed = not reasons
    return result
