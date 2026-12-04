"""Quy trình đọc mặt trước CCCD: nắn thẳng thẻ → đọc → (nếu thiếu) tăng cường ảnh và đọc lại → chọn kết quả tốt nhất."""
import re

import cv2
import numpy as np

from .engine import read_name_variants, read_text_detailed
from .names import correct_name
from .parser import extract_cccd_fields, number_matches
from .quality import Quality, assess_quality, enhance, normalize_card

_TEXT_FIELDS = ("full_name", "dob", "gender", "hometown", "address", "expiry")


def _score(fields: dict) -> int:
    """Điểm độ đầy đủ: số CCCD hợp lệ và khớp ngày sinh/giới tính được tính nặng nhất."""
    score = 0
    if re.fullmatch(r"\d{12}", fields["cccd_number"]):
        score += 3 if number_matches(fields["cccd_number"], fields["dob"], fields["gender"]) else 1
    return score + sum(1 for k in _TEXT_FIELDS if fields[k])


_FULL_SCORE = 3 + len(_TEXT_FIELDS)


def _read(card: np.ndarray) -> tuple[dict, list, float]:
    lines, confidence, raw = read_text_detailed(card)
    return extract_cccd_fields(lines), raw, confidence


def scan_fields(img: np.ndarray, quality: Quality | None = None) -> dict:
    """Đọc các trường trên mặt trước CCCD, có xử lý ảnh chụp trong điều kiện ánh sáng kém."""
    q = quality or assess_quality(img)
    card = normalize_card(q.card)
    passes = [(card, *_read(card))]

    # Lượt 2: ảnh tối/hơi mờ, hoặc lượt 1 còn thiếu trường → cân bằng sáng, làm nét rồi đọc lại.
    if _score(passes[0][1]) < _FULL_SCORE or q.dim or q.soft:
        better = enhance(card, q)
        passes.append((better, *_read(better)))
    # Không đọc được số CCCD ở cả hai lượt: có thể thẻ bị lộn ngược (ảnh chụp dọc).
    if not any(p[1]["cccd_number"] for p in passes):
        flipped = cv2.rotate(card, cv2.ROTATE_180)
        passes.append((flipped, *_read(flipped)))

    best_img, fields, raw, confidence = max(passes, key=lambda p: (_score(p[1]), p[3]))
    # Trường còn trống thì lấy từ lượt khác (chỉ khi số CCCD giống nhau, tức cùng một lần đọc thẻ đúng).
    for _, other, _, _ in passes:
        if other is fields or other["cccd_number"] != fields["cccd_number"]:
            continue
        for k in _TEXT_FIELDS:
            if not fields[k] and other[k]:
                fields[k] = other[k]

    if fields["full_name"]:
        # OCR làm mất dấu nhỏ (MẠNH → MANH); đọc lại vùng họ tên và khôi phục dấu.
        fields["full_name"] = correct_name(fields["full_name"], read_name_variants(best_img, raw, fields["full_name"]))
    fields["ocr_confidence"] = confidence
    fields["image_quality"] = {**q.metrics, "issues": q.issues, "card_found": q.card_found, "passes": len(passes)}
    return fields
