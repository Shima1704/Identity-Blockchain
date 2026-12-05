"""Đọc mặt sau CCCD.

- Thẻ Căn cước mẫu mới (cấp từ 01/7/2024): mặt trước không còn quê quán / nơi thường trú / ngày hết hạn; các thông tin
  "Nơi cư trú", "Nơi đăng ký khai sinh", "Ngày, tháng, năm hết hạn" in ở mặt sau.
- Cả thẻ mới và CCCD gắn chip (2021) có vùng MRZ 3 dòng (chuẩn ICAO 9303, dạng TD1) ở cuối mặt sau, chứa số định danh,
  ngày sinh, giới tính và ngày hết hạn kèm chữ số kiểm tra, nên đọc được MRZ là tự kiểm chứng được kết quả.
"""
import re
from datetime import date

from .parser import _DATE, _clean, _fix_province, _is_value, _value_after_label

_BACK_LABELS = {
    "address": [r'N[oơ]i\s*c[uư]\s*tr[uú]', r'Place\s*of\s*residence'],
    "hometown": [r'N[oơ]i\s*đ[aă]ng\s*k[yý]\s*khai\s*sinh', r'Place\s*of\s*birth'],
}
_EXPIRY_LABEL = re.compile(r'h[eế]t\s*h[aạ]n|Date\s*of\s*expiry|C[oó]\s*gi[aá]\s*tr[iị]', re.IGNORECASE)
_ISSUE_LABEL = re.compile(r'Ng[aà]y.{0,20}c[aấ]p|Date\s*of\s*issue', re.IGNORECASE)
_NOISE = re.compile(r'[A-Z0-9<]{1,8}')
_STOP = re.compile(r'Ng[aà]y|Date|MRZ|IDVNM|<<|B[OỘ]\s*C[OÔ]NG\s*AN|C[UỤ]C\s*TR|Đ[aặ]c\s*đi[eể]m', re.IGNORECASE)


# ─── MRZ ─────────────────────────────────────────────────────────────────────

_WEIGHTS = (7, 3, 1)
_DIGIT_FIX = str.maketrans({"O": "0", "Q": "0", "D": "0", "I": "1", "L": "1", "Z": "2", "S": "5", "B": "8", "G": "6"})


def _check_digit(field: str) -> int:
    total = 0
    for i, ch in enumerate(field):
        v = int(ch) if ch.isdigit() else (ord(ch) - 55 if ch.isalpha() else 0)
        total += v * _WEIGHTS[i % 3]
    return total % 10


def _mrz_text(line: str) -> str:
    """Chuẩn hoá một dòng OCR của MRZ: viết hoa, bỏ khoảng trắng, các ký tự lấp đầy đọc sai thành '<'."""
    t = line.upper().replace(" ", "").replace("«", "<<").replace("‹", "<").replace("(", "<").replace("{", "<")
    return re.sub(r"[^A-Z0-9<]", "", t)


def _yymmdd(s: str, future: bool) -> date | None:
    try:
        yy, mm, dd = int(s[:2]), int(s[2:4]), int(s[4:6])
        today = date.today()
        if future:
            year = 2000 + yy
        else:
            year = 2000 + yy if 2000 + yy <= today.year else 1900 + yy
        return date(year, mm, dd)
    except ValueError:
        return None


def parse_mrz(lines: list[str]) -> dict:
    """Tìm và kiểm chứng MRZ. Trả về các trường đọc được; trường nào sai chữ số kiểm tra thì bỏ."""
    texts = [_mrz_text(l) for l in lines]
    out = {"cccd_number": "", "number_checked": False, "dob": "", "gender": "", "expiry": "", "valid": False}

    # Dòng 2: YYMMDD c S YYMMDD c VNM … (ngày sinh, giới tính, ngày hết hạn).
    line2 = re.compile(r'([0-9OQDILZSBG]{6})([0-9OQDILZSBG])([MF<])([0-9OQDILZSBG]{6})([0-9OQDILZSBG])(VNM|VN|V<M)')
    for t in texts:
        m = line2.search(t)
        if not m:
            continue
        dob_s, dob_c, sex, exp_s, exp_c = (g.translate(_DIGIT_FIX) if i != 2 else g for i, g in enumerate(m.groups()[:5]))
        dob_ok = _check_digit(dob_s) == int(dob_c)
        exp_ok = _check_digit(exp_s) == int(exp_c)
        if dob_ok and (d := _yymmdd(dob_s, future=False)):
            out["dob"] = d.strftime("%d/%m/%Y")
        if exp_ok and (e := _yymmdd(exp_s, future=True)) and e.year < 2099:
            out["expiry"] = e.strftime("%d/%m/%Y")
        if sex in "MF":
            out["gender"] = "Nam" if sex == "M" else "Nữ"
        out["valid"] = dob_ok or exp_ok
        break

    # Dòng 1: IDVNM + số giấy tờ 9 ký tự + chữ số kiểm tra + số định danh 12 chữ số (vùng dữ liệu tuỳ chọn).
    for t in texts:
        if "VNM" not in t[:8] or len(t) < 20:
            continue
        body = t[t.index("VNM") + 3:].translate(_DIGIT_FIX)
        m = re.search(r'(\d{9})(\d)(\d{12})', body)
        if m and _check_digit(m.group(1)) == int(m.group(2)):
            out["cccd_number"] = m.group(3)
            out["number_checked"] = True
        elif (m := re.search(r'(\d{12})(?:<|$)', body)):
            out["cccd_number"] = m.group(1)
        break
    return out


# ─── Các dòng có nhãn ────────────────────────────────────────────────────────

def _labelled_value(lines: list[str], patterns: list[str], max_follow: int = 2) -> str:
    """Giá trị sau nhãn (cùng dòng) và các dòng tiếp theo cho đến nhãn kế tiếp (địa chỉ có thể xuống dòng)."""
    for i, line in enumerate(lines):
        label = next((p for p in patterns if re.search(p, line, re.IGNORECASE)), None)
        if not label:
            continue
        parts = []
        same = _value_after_label(line, label)
        if _is_value(same) and not _STOP.search(same) and not _NOISE.fullmatch(same.strip()):
            parts.append(same)
        for nxt in lines[i + 1:i + 1 + max_follow]:
            if _STOP.search(nxt) or any(re.search(p, nxt, re.IGNORECASE) for ps in _BACK_LABELS.values() for p in ps):
                break
            # Chữ rời ở vùng chip/QR bên trái (toàn chữ hoa không dấu) không phải một phần địa chỉ.
            if _is_value(nxt) and not _DATE.search(nxt) and not _NOISE.fullmatch(nxt.strip()):
                parts.append(_clean(nxt))
        return _fix_province(_clean(", ".join(parts)))
    return ""


def _labelled_date(lines: list[str], label: re.Pattern) -> str:
    for i, line in enumerate(lines):
        if not label.search(line):
            continue
        for cand in lines[i:i + 3]:
            m = _DATE.search(cand)
            if m:
                try:
                    return date(int(m.group(3)), int(m.group(2)), int(m.group(1))).strftime("%d/%m/%Y")
                except ValueError:
                    continue
    return ""


def extract_back_fields(lines: list[str]) -> dict:
    """Phân tích các dòng OCR của mặt sau. `card_format`: "2024" (Căn cước mới), "chip" (CCCD 2021) hoặc ""."""
    lines = [l.strip() for l in lines if l.strip()]
    mrz = parse_mrz(lines)
    address = _labelled_value(lines, _BACK_LABELS["address"])
    hometown = _labelled_value(lines, _BACK_LABELS["hometown"])
    expiry_label = _labelled_date(lines, _EXPIRY_LABEL)
    issue = _labelled_date(lines, _ISSUE_LABEL)
    text = " ".join(lines)
    if address or hometown or re.search(r'N[oơ]i\s*c[uư]\s*tr[uú]|khai\s*sinh', text, re.IGNORECASE):
        card_format = "2024"
    elif re.search(r'Đ[aặ]c\s*đi[eể]m|Personal\s*identification|C[UỤ]C\s*TR[UƯ][OỞ]NG', text, re.IGNORECASE) or mrz["valid"]:
        card_format = "chip"
    else:
        card_format = ""
    return {
        "address": address,
        "hometown": hometown,
        # Ngày hết hạn trong MRZ đã qua chữ số kiểm tra nên được ưu tiên hơn dòng chữ in.
        "expiry": mrz["expiry"] or expiry_label,
        "issue_date": issue,
        "mrz": mrz,
        "card_format": card_format,
    }
