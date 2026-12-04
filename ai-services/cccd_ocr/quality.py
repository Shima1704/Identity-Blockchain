"""Kiểm tra chất lượng ảnh chụp CCCD và chuẩn hoá ảnh trước khi OCR.

Ảnh quá tối, quá mờ, bị loá hoặc quá nhỏ làm OCR đọc sai chữ số (vẫn ra 12 số nhưng sai), nguy hiểm hơn
là không đọc được. Các ảnh như vậy bị từ chối kèm hướng dẫn chụp lại cụ thể; ảnh hơi kém thì được tăng
cường (cân bằng sáng, làm nét) rồi mới đọc.
"""
from dataclasses import dataclass, field

import cv2
import numpy as np

# Tỉ lệ thẻ ID-1 (85,6 × 53,98 mm).
CARD_RATIO = 85.6 / 53.98
# Chiều rộng thẻ sau khi nắn thẳng; đủ lớn để đọc chữ nhỏ, không quá lớn để OCR chậm.
CARD_WIDTH = 1200

# Ngưỡng đo trên vùng thẻ (ảnh xám 0–255).
MIN_BRIGHTNESS = 50        # độ sáng trung bình dưới mức này: quá tối
DIM_BRIGHTNESS = 100       # dưới mức này: hơi tối, cần tăng sáng trước khi đọc
MAX_BRIGHTNESS = 235       # trên mức này: cháy sáng
MIN_CONTRAST = 18          # độ lệch chuẩn độ sáng của ảnh đủ sáng: thấp hơn là bạc màu / mờ sương
MIN_DARK_CONTRAST = 10     # ảnh hơi tối mà độ tương phản dưới mức này: chữ chìm vào nền, coi như quá tối
MIN_SHARPNESS = 4.8        # độ nét (xem _sharpness), dưới mức này: mờ / rung tay (OCR bắt đầu đọc sai số)
SOFT_SHARPNESS = 6.5       # dưới mức này: hơi mờ, làm nét trước khi đọc
MAX_GLARE = 0.06           # tỉ lệ điểm ảnh cháy trắng tập trung thành mảng: bị loá
MIN_CARD_WIDTH = 520       # chiều rộng thẻ trong ảnh (px), nhỏ hơn: thẻ quá nhỏ / ảnh độ phân giải thấp

MESSAGES = {
    "too_dark": "Ảnh quá tối. Vui lòng chụp lại ở nơi đủ sáng (bật đèn hoặc ra gần cửa sổ).",
    "overexposed": "Ảnh bị cháy sáng. Vui lòng chụp lại, tránh để đèn hoặc nắng chiếu thẳng vào thẻ.",
    "low_contrast": "Ảnh bị bạc màu, chữ không rõ. Vui lòng chụp lại ở nơi đủ sáng, lau sạch ống kính.",
    "blurry": "Ảnh bị mờ hoặc rung. Vui lòng giữ chắc tay, chạm để lấy nét vào thẻ rồi chụp lại.",
    "glare": "Ảnh bị loá sáng che mất chữ. Vui lòng nghiêng thẻ một chút hoặc tắt đèn flash rồi chụp lại.",
    "too_small": "Thẻ trong ảnh quá nhỏ hoặc ảnh độ phân giải thấp. Vui lòng đưa máy lại gần để thẻ chiếm gần hết khung hình.",
}

# Lỗi bắt buộc chụp lại ngay (đọc tiếp dễ ra số sai); các lỗi còn lại chỉ dùng để giải thích khi OCR thất bại.
_HARD = ("too_dark", "overexposed", "low_contrast", "blurry", "too_small")


@dataclass
class Quality:
    issues: list[str] = field(default_factory=list)
    metrics: dict = field(default_factory=dict)
    card: np.ndarray | None = None       # ảnh thẻ đã nắn thẳng (hoặc ảnh gốc nếu không tìm thấy khung thẻ)
    card_found: bool = False

    @property
    def reject(self) -> bool:
        return any(i in _HARD for i in self.issues)

    @property
    def message(self) -> str | None:
        """Hướng dẫn chụp lại cho lỗi quan trọng nhất."""
        for code in (*_HARD, "glare"):
            if code in self.issues:
                return MESSAGES[code]
        return None

    @property
    def dim(self) -> bool:
        return self.metrics.get("brightness", 255) < DIM_BRIGHTNESS

    @property
    def soft(self) -> bool:
        return self.metrics.get("sharpness", 1.0) < SOFT_SHARPNESS


def _order_corners(pts: np.ndarray) -> np.ndarray:
    s, d = pts.sum(axis=1), np.diff(pts, axis=1).ravel()
    return np.float32([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]])


def find_card(img: np.ndarray) -> np.ndarray | None:
    """Tìm khung thẻ (tứ giác lớn có tỉ lệ gần ID-1) và nắn thẳng; None nếu không chắc chắn."""
    h, w = img.shape[:2]
    scale = 800 / max(h, w)
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else img.copy()
    scale = min(scale, 1.0)
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    area_img = gray.shape[0] * gray.shape[1]

    candidates = []
    edges = cv2.dilate(cv2.Canny(gray, 30, 90), np.ones((3, 3), np.uint8))
    _, otsu = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    for mask in (edges, otsu, 255 - otsu):
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in sorted(contours, key=cv2.contourArea, reverse=True)[:5]:
            area = cv2.contourArea(c)
            if not 0.12 * area_img < area < 0.97 * area_img:
                continue
            quad = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
            if len(quad) != 4 or not cv2.isContourConvex(quad):
                # Góc thẻ bo tròn: dùng hình chữ nhật xoay nhỏ nhất nếu đường viền đủ "đầy".
                rect = cv2.minAreaRect(c)
                if area < 0.9 * rect[1][0] * rect[1][1]:
                    continue
                quad = cv2.boxPoints(rect)
            corners = _order_corners(np.asarray(quad, np.float32).reshape(4, 2))
            top, bottom = np.linalg.norm(corners[1] - corners[0]), np.linalg.norm(corners[2] - corners[3])
            left, right = np.linalg.norm(corners[3] - corners[0]), np.linalg.norm(corners[2] - corners[1])
            cw, ch = (top + bottom) / 2, (left + right) / 2
            if ch > cw:   # thẻ chụp dọc
                cw, ch = ch, cw
                corners = np.roll(corners, -1, axis=0)
            if ch == 0 or not 1.3 < cw / ch < 1.9:
                continue
            candidates.append((area, corners / scale, cw / scale))
    if not candidates:
        return None
    _, corners, card_w = max(candidates, key=lambda c: c[0])
    out_w = int(min(max(card_w, 1.0), CARD_WIDTH * 1.5))
    out_h = int(round(out_w / CARD_RATIO))
    M = cv2.getPerspectiveTransform(corners, np.float32([[0, 0], [out_w, 0], [out_w, out_h], [0, out_h]]))
    return cv2.warpPerspective(img, M, (out_w, out_h), flags=cv2.INTER_CUBIC)


def _sharpness(gray: np.ndarray) -> float:
    """Độ nét không phụ thuộc độ sáng, nhiễu hạt hay ánh sáng không đều.

    Thẻ được đưa về rộng 1000 px và chia ô; mỗi ô có chữ tính độ dốc biên mạnh nhất (phân vị 99 của Sobel)
    chia cho độ tương phản của ô, riêng theo chiều ngang và chiều dọc. Ảnh rung tay chỉ mất nét theo một
    chiều nên lấy chiều kém hơn. Ảnh nét ≈ 8–10, mờ đến mức OCR đọc sai ≈ 3 trở xuống.
    """
    g = cv2.resize(gray, (1000, int(1000 * gray.shape[0] / gray.shape[1])), interpolation=cv2.INTER_AREA)
    g = cv2.GaussianBlur(g.astype(np.float32), (0, 0), 1.0)   # bỏ nhiễu hạt, giữ nét chữ
    lo, hi = np.percentile(g, (1, 99))
    g = ((g - lo) * (255.0 / max(hi - lo, 1.0))).astype(np.float32)   # kéo giãn độ sáng: ảnh tối được đo như ảnh thường
    gx, gy = np.abs(cv2.Sobel(g, cv2.CV_32F, 1, 0)), np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1))
    h, w = g.shape
    sx, sy = [], []
    for y in range(0, h - h // 4 + 1, h // 4):
        for x in range(0, w - w // 6 + 1, w // 6):
            tile = (slice(y, y + h // 4), slice(x, x + w // 6))
            std = float(g[tile].std())
            if std < 12:   # ô trơn (nền, không có chữ)
                continue
            sx.append(np.percentile(gx[tile], 99) / std)
            sy.append(np.percentile(gy[tile], 99) / std)
    if not sx:
        return 0.0
    return float(min(np.median(sx), np.median(sy)))


def _glare(gray: np.ndarray) -> float:
    """Tỉ lệ diện tích bị cháy trắng thành mảng lớn (điểm trắng lẻ tẻ của nền thẻ không tính)."""
    mask = (cv2.GaussianBlur(gray, (0, 0), 3) >= 248).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(mask)
    min_blob = 0.004 * gray.size
    return float(sum(s[cv2.CC_STAT_AREA] for s in stats[1:n] if s[cv2.CC_STAT_AREA] >= min_blob) / gray.size)


def assess_quality(img: np.ndarray) -> Quality:
    """Đo độ sáng, tương phản, độ nét, độ loá và kích thước thẻ; trả về các lỗi phát hiện được."""
    q = Quality()
    card = find_card(img)
    q.card_found = card is not None
    if card is None:
        # Không thấy khung thẻ (thẻ chiếm cả khung hoặc nền cùng màu): đo trên vùng giữa ảnh.
        h, w = img.shape[:2]
        card_px = w
        region = img[int(0.1 * h):int(0.9 * h), int(0.05 * w):int(0.95 * w)]
        q.card = img
    else:
        card_px = card.shape[1]
        region = card
        q.card = card

    gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY)
    q.metrics = {
        "brightness": round(float(gray.mean()), 1),
        "contrast": round(float(gray.std()), 1),
        "sharpness": round(_sharpness(gray), 3),
        "glare": round(_glare(gray), 3),
        "card_width": int(card_px),
    }
    m = q.metrics
    if m["brightness"] < MIN_BRIGHTNESS or (m["brightness"] < DIM_BRIGHTNESS and m["contrast"] < MIN_DARK_CONTRAST):
        q.issues.append("too_dark")
    elif m["brightness"] > MAX_BRIGHTNESS:
        q.issues.append("overexposed")
    elif m["brightness"] >= DIM_BRIGHTNESS and m["contrast"] < MIN_CONTRAST:
        q.issues.append("low_contrast")
    if m["card_width"] < MIN_CARD_WIDTH:
        q.issues.append("too_small")
    elif m["sharpness"] < MIN_SHARPNESS and "too_dark" not in q.issues:
        q.issues.append("blurry")
    if m["glare"] > MAX_GLARE:
        q.issues.append("glare")
    return q


def normalize_card(card: np.ndarray) -> np.ndarray:
    """Đưa thẻ về chiều rộng chuẩn (phóng to ảnh nhỏ để chữ đủ lớn cho OCR, thu nhỏ ảnh quá lớn)."""
    w = card.shape[1]
    if abs(w - CARD_WIDTH) < 0.1 * CARD_WIDTH:
        return card
    s = CARD_WIDTH / w
    return cv2.resize(card, None, fx=s, fy=s, interpolation=cv2.INTER_CUBIC if s > 1 else cv2.INTER_AREA)


def enhance(card: np.ndarray, q: Quality) -> np.ndarray:
    """Tăng cường ảnh cho lượt đọc thứ hai: cân bằng sáng cục bộ, nâng sáng ảnh tối, làm nét ảnh hơi mờ."""
    lab = cv2.cvtColor(card, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    if q.dim:
        # Gamma < 1 nâng vùng tối mà không làm cháy vùng sáng.
        gamma = max(0.45, min(1.0, np.log(0.5) / np.log(max(q.metrics["brightness"], 1) / 255)))
        l = cv2.LUT(l, np.array([((i / 255) ** gamma) * 255 for i in range(256)], np.uint8))
    l = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(l)
    out = cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)
    if q.soft:
        out = cv2.addWeighted(out, 1.8, cv2.GaussianBlur(out, (0, 0), 1.5), -0.8, 0)
    else:
        out = cv2.fastNlMeansDenoisingColored(out, None, 3, 3, 7, 21) if q.dim else out
    return out
