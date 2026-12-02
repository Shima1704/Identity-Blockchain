"""
Card photo ("ảnh thẻ") for the VNChain digital ID card.

The user uploads a portrait; it is accepted only if it shows exactly one clear, frontal,
well-lit face that matches the portrait on their CCCD. The accepted photo is levelled and
cropped to a standard 3:4 ID-photo framing so every card looks the same.
"""

import base64
import math
from dataclasses import dataclass, field

import cv2
import numpy as np

from .engine import DetectedFace, compare, detect_faces, embedding, embedding_of

OUT_W, OUT_H = 600, 800          # 3:4
FACE_HEIGHT_RATIO = 0.40         # detector box height / photo height
FACE_CENTER_Y = 0.45             # vertical position of the face centre in the photo
MAX_FACE_HEIGHT_RATIO = 0.62     # closest framing allowed when the photo has no room around the face
MIN_FACE_PX = 110                # smaller faces cannot give a sharp 600×800 portrait
MAX_ROLL_DEG = 20.0              # head tilt; the crop levels the eyes anyway
MAX_YAW = 0.30                   # nose offset from the eye midpoint, in eye distances
SECOND_FACE_RATIO = 0.20         # another face at least this big (by area) = group photo
MIN_SHARPNESS = 12.0             # Laplacian variance of the face at 160 px wide (~1st percentile of LFW)
DARK, BRIGHT = 55, 225           # mean grey level of the face


@dataclass
class PortraitResult:
    success: bool
    error: str | None = None
    decision: str = "REJECT"
    similarity: float = 0.0
    portrait_jpeg_b64: str | None = None
    checks: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "success": self.success,
            "error": self.error,
            "decision": self.decision,
            "similarity": round(self.similarity, 4),
            "portrait_jpeg_b64": self.portrait_jpeg_b64,
            "checks": self.checks,
        }


def _roll_deg(f: DetectedFace) -> float:
    # YuNet's "right eye" is the subject's right eye, i.e. on the left of the image.
    (x1, y1), (x2, y2) = f.right_eye, f.left_eye
    return math.degrees(math.atan2(y2 - y1, x2 - x1))


def _yaw(f: DetectedFace) -> float:
    (x1, y1), (x2, y2) = f.right_eye, f.left_eye
    eye_dist = math.hypot(x2 - x1, y2 - y1) or 1.0
    return (f.nose[0] - (x1 + x2) / 2) / eye_dist


def _face_gray(img: np.ndarray, f: DetectedFace) -> np.ndarray:
    x, y, w, h = f.box
    H, W = img.shape[:2]
    crop = img[max(0, y):min(H, y + h), max(0, x):min(W, x + w)]
    if crop.size == 0:
        return np.zeros((160, 160), np.uint8)
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    return cv2.resize(gray, (160, max(1, round(160 * gray.shape[0] / gray.shape[1]))), interpolation=cv2.INTER_AREA)


def _clamp_centre(centre: float, half: float, size: float, uncovered_at_start: bool) -> float:
    """Keeps [centre-half, centre+half] inside [1, size-1]; when it cannot fit, puts the gap at one end."""
    lo, hi = 1.0 + half, size - 1.0 - half
    if lo <= hi:
        return min(max(centre, lo), hi)
    return hi if uncovered_at_start else size / 2


def crop_window(img_w: int, img_h: int, f: DetectedFace) -> tuple[float, float, float, float]:
    """
    The part of the photo that becomes the card photo: centre (x, y), width and height, before the
    rotation that levels the eyes (the window is rotated about the face centre by the head tilt).

    Ideal framing: face 40 % of the height, centred at 45 %. A close-up selfie (face large and low in
    a landscape webcam frame) has no room for that, so the window zooms in (face up to
    MAX_FACE_HEIGHT_RATIO of the height) and then shifts so that, rotated, it stays inside the photo
    instead of reaching past its edges.
    """
    x, y, w, h = f.box
    cx, cy = x + w / 2, y + h / 2
    t = math.radians(_roll_deg(f))
    cos, sin = math.cos(t), abs(math.sin(t))
    ch = h / FACE_HEIGHT_RATIO
    cw = ch * OUT_W / OUT_H
    bw, bh = cw * cos + ch * sin, cw * sin + ch * cos          # bounding box of the rotated window
    zoom = max(min(1.0, (img_w - 2) / bw, (img_h - 2) / bh), FACE_HEIGHT_RATIO / MAX_FACE_HEIGHT_RATIO)
    cw, ch, bw, bh = cw * zoom, ch * zoom, bw * zoom, bh * zoom
    # Ideal centre: below the face centre by (0.5 - FACE_CENTER_Y) of the height, along the tilted vertical.
    d = (0.5 - FACE_CENTER_Y) * ch
    wx, wy = cx - math.sin(t) * d, cy + math.cos(t) * d
    # Whatever cannot be covered goes left/right evenly, or above the head (plain background).
    wx = _clamp_centre(wx, bw / 2, img_w, uncovered_at_start=False)
    wy = _clamp_centre(wy, bh / 2, img_h, uncovered_at_start=True)
    return wx, wy, cw, ch


def _background(img: np.ndarray) -> tuple[float, float, float]:
    """Median colour of the photo's top band: the wall behind the head, used for any uncovered area."""
    band = img[: max(1, img.shape[0] // 12)].reshape(-1, 3)
    return tuple(float(v) for v in np.median(band, axis=0))


def crop_portrait(img: np.ndarray, f: DetectedFace) -> np.ndarray:
    """Rotates the eyes level and crops a 3:4 head-and-shoulders portrait around the face."""
    H, W = img.shape[:2]
    x, y, w, h = f.box
    cx, cy = x + w / 2, y + h / 2
    wx, wy, _, ch = crop_window(W, H, f)
    m = cv2.getRotationMatrix2D((cx, cy), _roll_deg(f), OUT_H / ch)
    # Rotate/scale about the face, then move the window centre to the centre of the output.
    m[0, 2] += OUT_W / 2 - (m[0, 0] * wx + m[0, 1] * wy + m[0, 2])
    m[1, 2] += OUT_H / 2 - (m[1, 0] * wx + m[1, 1] * wy + m[1, 2])
    # Never stretch the edge pixels (they made vertical streaks): fill with the background colour.
    return cv2.warpAffine(img, m, (OUT_W, OUT_H), flags=cv2.INTER_CUBIC,
                          borderMode=cv2.BORDER_CONSTANT, borderValue=_background(img))


def check_portrait(img: np.ndarray, reference: np.ndarray) -> PortraitResult:
    faces = detect_faces(img)
    if not faces:
        return PortraitResult(False, "Không tìm thấy khuôn mặt trong ảnh. Hãy chọn ảnh chụp rõ mặt, nhìn thẳng.")
    f = faces[0]
    if len(faces) > 1 and faces[1].area >= SECOND_FACE_RATIO * f.area:
        return PortraitResult(False, "Ảnh có nhiều người. Ảnh thẻ chỉ được có một khuôn mặt của bạn.")

    gray = _face_gray(img, f)
    checks = {
        "face_px": int(min(f.box[2], f.box[3])),
        "roll_deg": round(_roll_deg(f), 1),
        "yaw": round(_yaw(f), 3),
        "sharpness": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 1),
        "brightness": round(float(gray.mean()), 1),
    }
    problems = [
        (checks["face_px"] < MIN_FACE_PX, "Khuôn mặt trong ảnh quá nhỏ. Hãy chọn ảnh chụp gần hơn hoặc độ phân giải cao hơn."),
        (abs(checks["roll_deg"]) > MAX_ROLL_DEG, "Đầu đang nghiêng quá nhiều. Hãy chọn ảnh giữ đầu thẳng."),
        (abs(checks["yaw"]) > MAX_YAW, "Khuôn mặt đang quay sang một bên. Hãy chọn ảnh nhìn thẳng vào máy ảnh."),
        (checks["sharpness"] < MIN_SHARPNESS, "Ảnh bị mờ. Hãy chọn ảnh rõ nét hơn."),
        (checks["brightness"] < DARK, "Ảnh quá tối. Hãy chọn ảnh chụp đủ sáng."),
        (checks["brightness"] > BRIGHT, "Ảnh bị chói sáng. Hãy chọn ảnh không bị lóa."),
    ]
    for failed, message in problems:
        if failed:
            return PortraitResult(False, message, checks=checks)

    ref_emb = embedding(reference)
    if ref_emb is None:
        return PortraitResult(False, "Không đọc được ảnh chân dung trên CCCD để đối chiếu.", checks=checks)
    match = compare(embedding_of(img, f), ref_emb)
    if not match.is_match:
        return PortraitResult(False, "Ảnh này không khớp với khuôn mặt trên CCCD của bạn.",
                              decision=match.decision, similarity=match.similarity, checks=checks)

    ok, jpeg = cv2.imencode(".jpg", crop_portrait(img, f), [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        return PortraitResult(False, "Không xử lý được ảnh", checks=checks)
    return PortraitResult(
        True, decision=match.decision, similarity=match.similarity, checks=checks,
        portrait_jpeg_b64=base64.b64encode(jpeg.tobytes()).decode(),
    )
