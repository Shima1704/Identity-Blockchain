"""Quy trình đọc mặt sau CCCD (nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn, MRZ): nắn thẳng thẻ → đọc →
(nếu thiếu) tăng cường ảnh và đọc lại → nếu MRZ chưa kiểm chứng được thì cắt riêng dải MRZ đọc lại."""
import cv2
import numpy as np

from .back import extract_back_fields, parse_mrz
from .engine import read_text_detailed
from .quality import Quality, assess_quality, enhance, normalize_card


def _back_score(fields: dict) -> int:
    return (3 if fields["mrz"]["valid"] else 0) + sum(1 for k in ("address", "hometown", "expiry") if fields[k])


def _read_back(card: np.ndarray) -> tuple[dict, float]:
    lines, confidence, _ = read_text_detailed(card)
    return extract_back_fields(lines), confidence


def scan_back_fields(img: np.ndarray, quality: Quality | None = None) -> dict:
    """Đọc mặt sau CCCD (nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn, MRZ)."""
    q = quality or assess_quality(img)
    card = normalize_card(q.card)
    passes = [_read_back(card)]
    if _back_score(passes[0][0]) < 4 or q.dim or q.soft:
        passes.append(_read_back(enhance(card, q)))
    if not any(p[0]["card_format"] for p in passes):
        passes.append(_read_back(cv2.rotate(card, cv2.ROTATE_180)))

    fields, confidence = max(passes, key=lambda p: (_back_score(p[0]), p[1]))
    for other, _ in passes:
        for k in ("address", "hometown", "expiry", "issue_date"):
            if not fields[k] and other[k]:
                fields[k] = other[k]

    # MRZ in chữ nhỏ ở đáy thẻ: chưa kiểm chứng được thì cắt riêng dải MRZ, phóng to và đọc lại.
    if not fields["mrz"]["valid"]:
        h = card.shape[0]
        for strip in (card[int(h * 0.6):], cv2.rotate(card, cv2.ROTATE_180)[int(h * 0.6):]):
            big = cv2.resize(strip, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
            lines, _, _ = read_text_detailed(big)
            mrz = parse_mrz(lines)
            if mrz["valid"]:
                fields["mrz"] = mrz
                fields["expiry"] = mrz["expiry"] or fields["expiry"]
                break

    fields["ocr_confidence"] = confidence
    fields["image_quality"] = {**q.metrics, "issues": q.issues, "card_found": q.card_found, "passes": len(passes)}
    return fields
