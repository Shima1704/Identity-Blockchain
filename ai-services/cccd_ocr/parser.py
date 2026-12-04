import re
from datetime import date, datetime


def check_expiry(expiry_str: str) -> bool:
    """True nếu ngày hết hạn (DD/MM/YYYY) chưa qua. Ngày không đọc được thì không chặn."""
    try:
        return datetime.strptime(expiry_str.strip(), "%d/%m/%Y").date() >= date.today()
    except Exception:
        return True


_SKIP_LABELS = re.compile(
    r'C[aă]n\s*c[uư][oớ]c|CỘNG\s*HÒA|SOCIALIST|REPUBLIC|VIETNAM|IDENTITY|CARD'
    r'|H[oọ]\s*v[aà]\s*t[eê]n|Full\s*name|Qu[eê]\s*qu[aá]n|Place\s*of\s*origin'
    r'|N[oơ]i\s*th[uư][oờ]ng|Place\s*of\s*res|Gi[oớ]i\s*t[ií]nh|Sex'
    r'|Ng[aà]y\s*sinh|Date\s*of\s*birth|Qu[oố]c\s*t[iị]ch|Nationality'
    r'|C[oó]\s*gi[aá]\s*tr[iị]|Date\s*of\s*expiry',
    re.IGNORECASE,
)

_LABEL_PATTERNS = {
    "full_name": [r'H[oọ]\s*(v[aà]|and)\s*t[eê]n', r'Full\s*name'],
    "hometown": [r'Qu[eê]\s*qu[aá]n', r'Place\s*of\s*origin'],
    "address": [r'N[oơ]i\s*th[uư][oờ]ng\s*tr[uú]', r'Place\s*of\s*residence'],
}


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace(";", ",")).strip(" ,.:")


def _fix_upper_name(name: str) -> str:
    """Với họ tên viết hoa toàn bộ, OCR hay đọc chữ I thành chữ l thường."""
    letters = [c for c in name if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) >= 0.8 * len(letters):
        return name.replace("l", "I")
    return name


def _is_value(candidate: str) -> bool:
    return len(candidate) >= 2 and not _SKIP_LABELS.search(candidate) and not re.match(r'^[\d/\-\s]+$', candidate)


def extract_cccd_fields(ocr_lines: list[str]) -> dict:
    """Phân tích các dòng OCR của CCCD gắn chip (mặt trước, nhãn song ngữ)."""
    text = "\n".join(ocr_lines)
    lines = [l.strip() for l in ocr_lines if l.strip()]

    result = {
        "cccd_number": "",
        "full_name": "",
        "dob": "",
        "gender": "",
        "hometown": "",
        "address": "",
        "expiry": "",
    }

    for line in lines:
        m = re.search(r'\b(\d{12})\b', line)
        if m:
            result["cccd_number"] = m.group(1)
            break

    # Ngày đầu tiên ở mặt trước là ngày sinh, ngày cuối cùng là ngày hết hạn.
    all_dates = re.findall(r'\b(\d{2}/\d{2}/\d{4})\b', text)
    if all_dates:
        result["dob"] = all_dates[0]
        result["expiry"] = all_dates[-1]

    for line in lines:
        if re.search(r'\bN[uữ]\b|\bFemale\b|\bnu\b', line, re.IGNORECASE):
            result["gender"] = "Nữ"
            break
        if re.search(r'\bNam\b|\bMale\b', line, re.IGNORECASE):
            result["gender"] = "Nam"
            break

    # Giá trị của trường nằm sau nhãn trên cùng dòng, hoặc ở một trong 3 dòng tiếp theo.
    for field_name, patterns in _LABEL_PATTERNS.items():
        for i, line in enumerate(lines):
            if not any(re.search(p, line, re.IGNORECASE) for p in patterns):
                continue
            same_line = _clean(line.rsplit(":", 1)[1]) if ":" in line else ""
            following = next((_clean(c) for c in lines[i + 1:i + 4] if _is_value(c)), "")
            if not _is_value(same_line):
                result[field_name] = following
            elif field_name == "address" and following:
                # Nơi thường trú trên thẻ thật bị xuống dòng: bắt đầu sau nhãn và tiếp tục ở một dòng sau.
                result[field_name] = f"{same_line}, {following}"
            else:
                result[field_name] = same_line
            if result[field_name]:
                break

    result["full_name"] = _fix_upper_name(result["full_name"])

    if not result["full_name"]:
        for line in lines:
            if re.match(r'^[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ][A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ\s]{4,40}$', line) \
                    and not _SKIP_LABELS.search(line):
                result["full_name"] = line.title()
                break

    return result
