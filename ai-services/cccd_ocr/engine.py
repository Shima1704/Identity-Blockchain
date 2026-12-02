import logging
import threading

import cv2
import numpy as np

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_reader = None


def get_ocr_engine():
    """EasyOCR reader for Vietnamese + English, or None if EasyOCR can't be loaded."""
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
    """Join EasyOCR boxes that sit next to each other on the same row into one line of text.

    EasyOCR often splits a value such as "Đà Nẵng" into separate boxes; only boxes that overlap
    vertically and are separated by a small horizontal gap are joined, so the two columns of a
    card are not merged together.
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
            same_row = abs(yc - (last["y0"] + last["y1"]) / 2) < 0.5 * min(h, lh)
            gap = b["x0"] - last["x1"]
            if same_row and -0.3 * lh < gap < 1.5 * max(h, lh):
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
    """OCR lines (top-to-bottom), mean confidence and the raw EasyOCR boxes."""
    results = _require_reader().readtext(img, detail=1)
    confs = [conf for (_, _, conf) in results]
    return merge_into_lines(results), round(float(np.mean(confs)), 3) if confs else 0.0, results


def read_text(img: np.ndarray) -> tuple[list[str], float]:
    """OCR lines (top-to-bottom) and mean confidence."""
    lines, confidence, _ = read_text_detailed(img)
    return lines, confidence


def _sharpen(img: np.ndarray) -> np.ndarray:
    return cv2.addWeighted(img, 1.6, cv2.GaussianBlur(img, (0, 0), 2), -0.6, 0)


# Small marks (the dot below in Ạ, Ộ…) are found by some of these renderings and missed by others.
_VARIANTS = [
    lambda c: _sharpen(c),
    lambda c: cv2.cvtColor(c, cv2.COLOR_BGR2GRAY),
    lambda c: cv2.resize(c, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC),
    lambda c: _sharpen(cv2.resize(c, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)),
    lambda c: cv2.cvtColor(cv2.resize(c, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC), cv2.COLOR_BGR2GRAY),
]


def read_name_variants(img: np.ndarray, results: list, name: str) -> list[str]:
    """Re-reads the boxes that hold `name` under several renderings; returns the texts read."""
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
