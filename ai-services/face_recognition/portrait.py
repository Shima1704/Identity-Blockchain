"""
Card photo ("ảnh thẻ") for the VNChain digital ID card.

Người dùng tải lên ảnh chân dung; ảnh chỉ được nhận nếu có đúng một khuôn mặt rõ, nhìn thẳng,
đủ sáng và khớp với ảnh chân dung trên CCCD. Ảnh được nhận sẽ được xoay thẳng và
cắt theo khung ảnh thẻ 3:4 chuẩn để mọi thẻ trông giống nhau.
"""

import base64
import math
from dataclasses import dataclass, field

import cv2
import numpy as np

from .engine import THETA_HIGH, THETA_LOW, DetectedFace, MatchResult, compare, detect_faces, embedding, embedding_of

OUT_W, OUT_H = 600, 800          # 3:4
FACE_HEIGHT_RATIO = 0.40         # chiều cao khung phát hiện / chiều cao ảnh
FACE_CENTER_Y = 0.45             # vị trí theo chiều dọc của tâm khuôn mặt trong ảnh
MAX_FACE_HEIGHT_RATIO = 0.62     # khung gần nhất được phép khi ảnh không còn chỗ quanh khuôn mặt
MIN_FACE_PX = 110                # khuôn mặt nhỏ hơn không cho được ảnh chân dung 600×800 sắc nét
MAX_ROLL_DEG = 20.0              # độ nghiêng đầu; khi cắt ảnh vẫn xoay cho hai mắt nằm ngang
MAX_YAW = 0.30                   # độ lệch của mũi so với trung điểm hai mắt, tính theo khoảng cách hai mắt
SECOND_FACE_RATIO = 0.20         # có khuôn mặt khác lớn ít nhất bằng chừng này (theo diện tích) = ảnh nhóm
MIN_SHARPNESS = 12.0             # phương sai Laplacian của khuôn mặt ở chiều rộng 160 px (~phân vị thứ 1 của LFW)
DARK, BRIGHT = 55, 225           # mức xám trung bình của khuôn mặt
# Khung của ảnh thẻ tải lên (không áp dụng cho ảnh chân dung webcam chụp lúc quét khuôn mặt):
HAIR_ROOM = 0.25                 # khoảng trống phía trên khung phát hiện cho phần tóc, tính theo chiều cao khuôn mặt
CHIN_ROOM = 0.10                 # khoảng trống phía dưới khung, tính theo chiều cao khuôn mặt
SIDE_ROOM = 0.02                 # lề trái/phải, theo tỉ lệ chiều rộng ảnh
MAX_FACE_IN_PHOTO = 0.65         # chiều cao khuôn mặt / chiều cao ảnh: lớn hơn = chụp quá gần
MAX_UNCOVERED = 0.08             # phần ảnh thẻ 3:4 sẽ phải tô thêm


def match_percent(similarity: float) -> int:
    """
    Thang hiển thị cho độ tương đồng cosine, neo theo các ngưỡng quyết định để con số đọc
    giống như kết quả quyết định: 50 % = THETA_LOW (thấp hơn: không cùng một người), 75 % = THETA_HIGH
    (MATCH), 100 % từ 0.60 (ảnh gần như giống hệt). Đây không phải là xác suất.
    """
    points = [(0.0, 0.0), (THETA_LOW, 50.0), (THETA_HIGH, 75.0), (0.60, 100.0)]
    if similarity <= points[0][0]:
        return 0
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if similarity <= x1:
            return round(y0 + (similarity - x0) / (x1 - x0) * (y1 - y0))
    return 100


def _match_info(m: MatchResult | None) -> dict | None:
    if m is None:
        return None
    return {"similarity": round(m.similarity, 4), "decision": m.decision, "percent": match_percent(m.similarity)}


@dataclass
class PortraitResult:
    success: bool
    error: str | None = None
    decision: str = "REJECT"
    similarity: float = 0.0
    portrait_jpeg_b64: str | None = None
    checks: dict = field(default_factory=dict)
    # Độ tương đồng với ảnh chân dung trên CCCD, và với khuôn mặt đã xác thực lúc quét khuôn mặt (nếu có).
    match_cccd: MatchResult | None = None
    match_live: MatchResult | None = None

    def to_dict(self) -> dict:
        return {
            "success": self.success,
            "error": self.error,
            "decision": self.decision,
            "similarity": round(self.similarity, 4),
            "portrait_jpeg_b64": self.portrait_jpeg_b64,
            "checks": self.checks,
            "match": {"cccd": _match_info(self.match_cccd), "live": _match_info(self.match_live)},
        }


def _roll_deg(f: DetectedFace) -> float:
    # "Mắt phải" của YuNet là mắt phải của người trong ảnh, tức là nằm bên trái ảnh.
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
    """Giữ [centre-half, centre+half] trong [1, size-1]; khi không vừa thì dồn phần thiếu về một phía."""
    lo, hi = 1.0 + half, size - 1.0 - half
    if lo <= hi:
        return min(max(centre, lo), hi)
    return hi if uncovered_at_start else size / 2


def crop_window(img_w: int, img_h: int, f: DetectedFace) -> tuple[float, float, float, float]:
    """
    Phần ảnh sẽ thành ảnh thẻ: tâm (x, y), chiều rộng và chiều cao, trước khi
    xoay cho hai mắt nằm ngang (khung được xoay quanh tâm khuôn mặt theo độ nghiêng đầu).

    Khung lý tưởng: khuôn mặt chiếm 40 % chiều cao, tâm ở 45 %. Ảnh selfie chụp gần (mặt to và thấp trong
    khung hình webcam nằm ngang) không đủ chỗ cho khung đó, nên khung được phóng to (khuôn mặt tối đa
    MAX_FACE_HEIGHT_RATIO chiều cao) rồi dịch đi sao cho, sau khi xoay, nó vẫn nằm trong ảnh
    thay vì vượt ra ngoài mép.
    """
    x, y, w, h = f.box
    cx, cy = x + w / 2, y + h / 2
    t = math.radians(_roll_deg(f))
    cos, sin = math.cos(t), abs(math.sin(t))
    ch = h / FACE_HEIGHT_RATIO
    cw = ch * OUT_W / OUT_H
    bw, bh = cw * cos + ch * sin, cw * sin + ch * cos          # khung bao của cửa sổ sau khi xoay
    zoom = max(min(1.0, (img_w - 2) / bw, (img_h - 2) / bh), FACE_HEIGHT_RATIO / MAX_FACE_HEIGHT_RATIO)
    cw, ch, bw, bh = cw * zoom, ch * zoom, bw * zoom, bh * zoom
    # Tâm lý tưởng: thấp hơn tâm khuôn mặt (0.5 - FACE_CENTER_Y) chiều cao, theo trục dọc đã nghiêng.
    d = (0.5 - FACE_CENTER_Y) * ch
    wx, wy = cx - math.sin(t) * d, cy + math.cos(t) * d
    # Phần nào không phủ được thì chia đều sang trái/phải, hoặc dồn lên trên đầu (nền trơn).
    wx = _clamp_centre(wx, bw / 2, img_w, uncovered_at_start=False)
    wy = _clamp_centre(wy, bh / 2, img_h, uncovered_at_start=True)
    return wx, wy, cw, ch


def _background(img: np.ndarray) -> tuple[float, float, float]:
    """Màu trung vị của dải trên cùng của ảnh: bức tường sau đầu, dùng để tô phần còn trống."""
    band = img[: max(1, img.shape[0] // 12)].reshape(-1, 3)
    return tuple(float(v) for v in np.median(band, axis=0))


def _portrait_transform(img: np.ndarray, f: DetectedFace) -> np.ndarray:
    H, W = img.shape[:2]
    x, y, w, h = f.box
    cx, cy = x + w / 2, y + h / 2
    wx, wy, _, ch = crop_window(W, H, f)
    m = cv2.getRotationMatrix2D((cx, cy), _roll_deg(f), OUT_H / ch)
    # Xoay/thu phóng quanh khuôn mặt, rồi dời tâm khung về tâm ảnh đầu ra.
    m[0, 2] += OUT_W / 2 - (m[0, 0] * wx + m[0, 1] * wy + m[0, 2])
    m[1, 2] += OUT_H / 2 - (m[1, 0] * wx + m[1, 1] * wy + m[1, 2])
    return m


def crop_portrait(img: np.ndarray, f: DetectedFace) -> np.ndarray:
    """Xoay cho hai mắt nằm ngang và cắt ảnh chân dung 3:4 từ đầu đến vai quanh khuôn mặt."""
    # Không bao giờ kéo giãn pixel ở mép (gây vệt dọc): tô bằng màu nền.
    return cv2.warpAffine(img, _portrait_transform(img, f), (OUT_W, OUT_H), flags=cv2.INTER_CUBIC,
                          borderMode=cv2.BORDER_CONSTANT, borderValue=_background(img))


def uncovered_share(img: np.ndarray, f: DetectedFace) -> float:
    """Phần ảnh thẻ 3:4 nằm ngoài ảnh tải lên (sẽ phải tô màu nền)."""
    H, W = img.shape[:2]
    m = _portrait_transform(img, f) / 4.0                      # kiểm tra ở kích thước một phần tư là đủ chính xác
    mask = cv2.warpAffine(np.full((H, W), 255, np.uint8), m, (OUT_W // 4, OUT_H // 4),
                          flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    return float((mask == 0).mean())


def framing_issue(img: np.ndarray, f: DetectedFace) -> str | None:
    """Lý do ảnh tải lên không đúng khung ảnh thẻ (mất đầu, chụp quá gần), hoặc None."""
    H, W = img.shape[:2]
    x, y, w, h = f.box
    if h / H > MAX_FACE_IN_PHOTO:
        return "Ảnh chụp quá gần. Hãy chọn ảnh lùi ra xa hơn, thấy cả đầu và vai."
    if y - HAIR_ROOM * h < 0 or y + h + CHIN_ROOM * h > H or x < SIDE_ROOM * W or x + w > (1 - SIDE_ROOM) * W:
        return "Khuôn mặt bị cắt ở mép ảnh. Hãy chọn ảnh thấy trọn cả đầu và một phần vai."
    if uncovered_share(img, f) > MAX_UNCOVERED:
        return "Ảnh thiếu khoảng trống quanh đầu để cắt thành ảnh thẻ 3:4. Hãy chọn ảnh chụp lùi ra xa hơn."
    return None


def check_portrait(img: np.ndarray, reference: np.ndarray, live: np.ndarray | None = None,
                   strict_framing: bool = True) -> PortraitResult:
    """
    reference: ảnh mặt trước CCCD (ảnh chân dung trên thẻ).
    live: ảnh chân dung chụp lúc quét khuôn mặt đã xác thực, nếu tài khoản có. Ảnh chân dung trên
          CCCD nhỏ và thường đã cũ, nên mức khớp REVIEW với nó chỉ được chấp nhận khi
          ảnh khớp rõ với khuôn mặt thật (MATCH); ảnh không khớp với khuôn mặt thật thì bị
          từ chối dù có giống ảnh chân dung trên CCCD.
    strict_framing: quy tắc khung ảnh thẻ cho ảnh tải lên; tắt với ảnh chân dung webcam của
          chính lần quét khuôn mặt (luôn chụp gần), ảnh đó chỉ được cắt.
    """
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
    if strict_framing:
        checks["face_in_photo"] = round(f.box[3] / img.shape[0], 3)
        checks["uncovered"] = round(uncovered_share(img, f), 3)
        issue = framing_issue(img, f)
        if issue:
            return PortraitResult(False, issue, checks=checks)

    ref_emb = embedding(reference)
    if ref_emb is None:
        return PortraitResult(False, "Không đọc được ảnh chân dung trên CCCD để đối chiếu.", checks=checks)
    photo_emb = embedding_of(img, f)
    match = compare(photo_emb, ref_emb)
    live_match = None
    if live is not None:
        live_emb = embedding(live)
        if live_emb is not None:
            live_match = compare(photo_emb, live_emb)

    def refuse(message: str) -> PortraitResult:
        return PortraitResult(False, message, decision=match.decision, similarity=match.similarity, checks=checks,
                              match_cccd=match, match_live=live_match)

    if not match.is_match:
        return refuse("Ảnh này không khớp với khuôn mặt trên CCCD của bạn.")
    if live_match is not None and not live_match.is_match:
        return refuse("Ảnh này không khớp với khuôn mặt bạn đã xác thực khi định danh.")
    if match.decision == "REVIEW" and live_match is not None and live_match.decision != "MATCH":
        return refuse("Ảnh chưa đủ giống để làm ảnh thẻ. Hãy chọn ảnh chụp gần đây, rõ mặt, nhìn thẳng.")

    ok, jpeg = cv2.imencode(".jpg", crop_portrait(img, f), [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        return PortraitResult(False, "Không xử lý được ảnh", checks=checks)
    decision = "MATCH" if match.decision == "MATCH" or (live_match and live_match.decision == "MATCH") else "REVIEW"
    return PortraitResult(
        True, decision=decision, similarity=match.similarity, checks=checks,
        portrait_jpeg_b64=base64.b64encode(jpeg.tobytes()).decode(),
        match_cccd=match, match_live=live_match,
    )
