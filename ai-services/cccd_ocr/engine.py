import logging
import threading

import cv2
import numpy as np

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_reader = None


def get_ocr_engine():
    """Bộ đọc EasyOCR cho tiếng Việt + tiếng Anh, hoặc None nếu không nạp được EasyOCR."""
    global _reader
    with _lock:
        if _reader is None:
            try:
                import easyocr

                _reader = easyocr.Reader(["vi", "en"], gpu=False, verbose=False)
                logger.info("EasyOCR initialized (vi+en)")
            except Exception as exc:
                logger.error(f"EasyOCR unavailable: {exc}")
                _reader = False
    return _reader or None


def ocr_status() -> str:
    if _reader is None:
        return "loading"
    return "easyocr" if _reader else "unavailable"


def merge_into_lines(results: list) -> list[str]:
    """Ghép các ô EasyOCR nằm cạnh nhau trên cùng một hàng thành một dòng chữ.

    EasyOCR hay tách một giá trị như "Đà Nẵng" thành nhiều ô riêng; chỉ những ô chồng lên nhau
    theo chiều dọc và cách nhau một khoảng ngang nhỏ mới được ghép, để hai cột của
    thẻ không bị dính vào nhau.
    """
    boxes = []
    for bbox, text, _ in results:
        xs, ys = [p[0] for p in bbox], [p[1] for p in bbox]
        boxes.append({"x0": min(xs), "x1": max(xs), "y0": min(ys), "y1": max(ys), "text": text})

    lines: list[list[dict]] = []
    for b in sorted(boxes, key=lambda b: b["x0"]):
        h = b["y1"] - b["y0"]
        yc = (b["y0"] + b["y1"]) / 2
        for line in lines:
            last = line[-1]
            lh = last["y1"] - last["y0"]
            # Giá trị in to hơn nhãn đứng trước ("Place of residence: Tổ 11") có tâm lệch khỏi tâm nhãn, nhưng hai ô
            # vẫn chồng nhau gần hết chiều cao ô thấp hơn: vẫn tính là cùng hàng.
            overlap = min(b["y1"], last["y1"]) - max(b["y0"], last["y0"])
            same_row = abs(yc - (last["y0"] + last["y1"]) / 2) < 0.5 * min(h, lh) or overlap > 0.7 * min(h, lh)
            gap = b["x0"] - last["x1"]
            # Giá trị in sát dấu hai chấm của nhãn ("residence:Tổ 11") làm hai ô chồng nhau vài pixel theo chiều ngang.
            if same_row and -0.5 * max(h, lh) < gap < 1.5 * max(h, lh):
                line.append(b)
                break
        else:
            lines.append([b])

    lines.sort(key=lambda line: (sum(b["y0"] + b["y1"] for b in line) / (2 * len(line)), line[0]["x0"]))
    return [" ".join(b["text"] for b in line) for line in lines]


def _require_reader():
    reader = get_ocr_engine()
    if reader is None:
        raise RuntimeError("OCR engine không khả dụng")
    return reader


def read_text_detailed(img: np.ndarray) -> tuple[list[str], float, list]:
    """Các dòng OCR (từ trên xuống), độ tin cậy trung bình và các ô EasyOCR gốc."""
    results = _require_reader().readtext(img, detail=1)
    confs = [conf for (_, _, conf) in results]
    return merge_into_lines(results), round(float(np.mean(confs)), 3) if confs else 0.0, results


def read_text(img: np.ndarray) -> tuple[list[str], float]:
    """Các dòng OCR (từ trên xuống) và độ tin cậy trung bình."""
    lines, confidence, _ = read_text_detailed(img)
    return lines, confidence


def _sharpen(img: np.ndarray) -> np.ndarray:
    return cv2.addWeighted(img, 1.6, cv2.GaussianBlur(img, (0, 0), 2), -0.6, 0)


# Dấu nhỏ (dấu nặng trong Ạ, Ộ…) được một số cách xử lý ảnh đọc ra và bị cách khác bỏ sót.
_VARIANTS = [
    lambda c: _sharpen(c),
    lambda c: cv2.cvtColor(c, cv2.COLOR_BGR2GRAY),
    lambda c: cv2.resize(c, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC),
    lambda c: _sharpen(cv2.resize(c, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)),
    lambda c: cv2.cvtColor(cv2.resize(c, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC), cv2.COLOR_BGR2GRAY),
]


def read_name_variants(img: np.ndarray, results: list, name: str) -> list[str]:
    """Đọc lại các ô chứa `name` với nhiều cách xử lý ảnh; trả về các chuỗi đọc được."""
    from .names import strip_marks

    words = set(strip_marks(name).upper().split())
    boxes = [b for b, text, _ in results if text.strip() and set(strip_marks(text).upper().split()) <= words]
    if not boxes:
        return []
    xs = [p[0] for b in boxes for p in b]
    ys = [p[1] for b in boxes for p in b]
    pad = int(0.25 * (max(ys) - min(ys)))
    h, w = img.shape[:2]
    crop = img[max(0, int(min(ys)) - pad):min(h, int(max(ys)) + pad), max(0, int(min(xs)) - pad):min(w, int(max(xs)) + pad)]
    if crop.size == 0:
        return []

    reader = _require_reader()
    texts = []
    for render in _VARIANTS:
        lines = merge_into_lines(reader.readtext(render(crop), detail=1))
        if lines:
            texts.append(" ".join(lines))
    return texts
