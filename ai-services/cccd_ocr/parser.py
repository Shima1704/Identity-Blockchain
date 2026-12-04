import difflib
import re
import unicodedata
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
    value = re.sub(r"\s*(?:,\s*)+", ", ", value.replace(";", ","))   # "A,, B" → "A, B"
    return re.sub(r"\s+", " ", value).strip(" ,.:")


def _fix_upper_name(name: str) -> str:
    """Với họ tên viết hoa toàn bộ, OCR hay đọc chữ I thành chữ l thường."""
    letters = [c for c in name if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) >= 0.8 * len(letters):
        return name.replace("l", "I")
    return name


def _is_value(candidate: str) -> bool:
    return len(candidate) >= 2 and not _SKIP_LABELS.search(candidate) and not re.match(r'^[\d/\-\s]+$', candidate)


# Ngày dạng d/m/yyyy, kể cả khi dính liền chữ phía trước ("đến19/03/2035") hoặc OCR làm mất một chữ số của ngày.
_DATE = re.compile(r'(?<!\d)(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4})(?!\d)')

# CCCD hết hạn đúng ngày sinh nhật ở tuổi 25, 40 hoặc 60 (Luật Căn cước công dân, Điều 21).
_RENEWAL_AGES = (25, 40, 60)


def _dob_and_expiry(text: str) -> tuple[str, str]:
    """Ngày sinh = ngày có năm nhỏ nhất, ngày hết hạn = ngày có năm lớn nhất trên mặt trước.

    Chỉ đọc được một ngày thì để trống ngày hết hạn (người dùng tự nhập), không bao giờ lấy ngày sinh thay vào.
    """
    found = []
    for d, mth, y in _DATE.findall(text):
        if not 1900 <= int(y) <= 2100:   # năm đọc sai ("4985") thì bỏ qua
            continue
        try:
            found.append(date(int(y), int(mth), int(d)))
        except ValueError:
            continue
    if not found:
        return "", ""
    dob = min(found, key=lambda x: x.year)
    later = [x for x in found if x.year > dob.year]
    if not later:
        return dob.strftime("%d/%m/%Y"), ""
    expiry = max(later, key=lambda x: x.year)
    # OCR làm mất chữ số đầu của ngày hết hạn ("19" → "9"): ngày hết hạn là sinh nhật ở tuổi 25/40/60,
    # nên khi tháng trùng tháng sinh và ngày đọc được là phần cuối của ngày sinh thì dùng ngày sinh.
    if (expiry.year - dob.year in _RENEWAL_AGES and expiry.month == dob.month and expiry.day != dob.day
            and str(dob.day).endswith(str(expiry.day))):
        try:
            expiry = expiry.replace(day=dob.day)
        except ValueError:
            pass
    return dob.strftime("%d/%m/%Y"), expiry.strftime("%d/%m/%Y")


# 63 tỉnh/thành in trên CCCD (cùng danh sách với backend/src/common/provinces.ts) và tên mới "Huế".
_PROVINCES = (
    "Hà Nội|Hà Giang|Cao Bằng|Bắc Kạn|Tuyên Quang|Lào Cai|Điện Biên|Lai Châu|Sơn La|Yên Bái|Hòa Bình|Thái Nguyên|"
    "Lạng Sơn|Quảng Ninh|Bắc Giang|Phú Thọ|Vĩnh Phúc|Bắc Ninh|Hải Dương|Hải Phòng|Hưng Yên|Thái Bình|Hà Nam|Nam Định|"
    "Ninh Bình|Thanh Hóa|Nghệ An|Hà Tĩnh|Quảng Bình|Quảng Trị|Thừa Thiên Huế|Đà Nẵng|Quảng Nam|Quảng Ngãi|Bình Định|"
    "Phú Yên|Khánh Hòa|Ninh Thuận|Bình Thuận|Kon Tum|Gia Lai|Đắk Lắk|Đắk Nông|Lâm Đồng|Bình Phước|Tây Ninh|Bình Dương|"
    "Đồng Nai|Bà Rịa - Vũng Tàu|Hồ Chí Minh|Long An|Tiền Giang|Bến Tre|Trà Vinh|Vĩnh Long|Đồng Tháp|An Giang|Kiên Giang|"
    "Cần Thơ|Hậu Giang|Sóc Trăng|Bạc Liêu|Cà Mau|"
    # Thành phố Huế (trực thuộc trung ương từ 2025) in trên thẻ cấp sau năm 2025.
    "Huế"
).split("|")


def _fold(text: str) -> str:
    """Chữ thường, bỏ dấu, bỏ ký tự không phải chữ/số (để so gần đúng)."""
    t = unicodedata.normalize("NFD", text.lower()).replace("đ", "d")
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]", "", t)


_PROVINCE_FOLDED = {_fold(p): p for p in _PROVINCES}
_PROVINCE_PREFIX = re.compile(r'^\s*((?:T[iỉ]nh|Th[aà]nh\s*ph[oố]|TP\.?)\s+)', re.IGNORECASE)


def _fix_province(value: str) -> str:
    """Sửa tên tỉnh ở đoạn cuối của quê quán / nơi thường trú theo danh sách 63 tỉnh.

    OCR hay đọc sai dấu hoặc một chữ cái của tên tỉnh ("Thừa Thiên Htê", "Huể"); chỉ thay khi đoạn cuối gần
    đúng với đúng một tên tỉnh (so khi đã bỏ dấu), nên địa chỉ đúng không bị đụng tới.
    """
    if not value:
        return value
    parts = value.split(",")
    last = parts[-1]
    m = _PROVINCE_PREFIX.match(last)
    prefix = m.group(1) if m else ""
    name = last[len(prefix):].strip() if m else last.strip()
    folded = _fold(name)
    if len(folded) < 3:
        return value
    if folded in _PROVINCE_FOLDED:
        best, score = _PROVINCE_FOLDED[folded], 1.0
    else:
        scored = sorted(((difflib.SequenceMatcher(None, folded, k).ratio(), v) for k, v in _PROVINCE_FOLDED.items()), reverse=True)
        (score, best), runner = scored[0], scored[1][0]
        if score < 0.8 or score - runner < 0.1:
            return value
    lead = " " if len(parts) > 1 else ""
    parts[-1] = f"{lead}{prefix.strip() + ' ' if prefix else ''}{best}"
    return ",".join(parts)


def _value_after_label(line: str, label: str) -> str:
    """Phần giá trị nằm cùng dòng sau nhãn, kể cả khi nhãn tiếng Anh bị OCR đọc méo và thiếu dấu hai chấm."""
    if ":" in line:
        rest = line.rsplit(":", 1)[1]
    else:
        m = re.search(label, line, re.IGNORECASE)
        rest = line[m.end():] if m else ""
        # Bỏ nhãn tiếng Anh đi sau ("Place of residence", "Place ofrsden?"…), đọc méo cũng được.
        rest = re.sub(r"^\s*/?\s*Place\s*of\S*(?:\s+[a-z]+\??)?", "", rest, flags=re.IGNORECASE)
    rest = rest.strip(" '\"`?")
    # "Tổ11" → "Tổ 11": OCR hay bỏ khoảng trắng giữa chữ và số.
    return _clean(re.sub(r"([^\W\d_])(\d)", r"\1 \2", rest))


def number_matches(number: str, dob: str, gender: str) -> bool:
    """Số CCCD có khớp ngày sinh và giới tính không (False nghĩa là OCR đã đọc sai một trong số đó).

    Cấu trúc số định danh (Nghị định 137/2015, Thông tư 07/2016/TT-BCA): 3 số mã tỉnh, 1 số mã giới tính và
    thế kỷ sinh (0/1 = nam/nữ sinh 1900–1999, 2/3 = 2000–2099, …), 2 số cuối năm sinh, 6 số ngẫu nhiên.
    Trường nào chưa đọc được thì bỏ qua phần kiểm tra đó.
    """
    if not re.fullmatch(r"\d{12}", number or ""):
        return False
    code = int(number[3])
    m = re.search(r"(\d{4})$", dob or "")
    if m:
        year = int(m.group(1))
        if year // 100 != 19 + code // 2 or year % 100 != int(number[4:6]):
            return False
    if gender in ("Nam", "Nữ") and gender != ("Nam" if code % 2 == 0 else "Nữ"):
        return False
    return True


_GENDER_LABEL = re.compile(r'Gi[oớ]i\s*t[ií]nh|\bSex\b', re.IGNORECASE)
_NATIONALITY = re.compile(r'Qu[oố]c\s*t[iị]ch|Nationality', re.IGNORECASE)
_FEMALE = re.compile(r'\bN[uưữừứửựũ]\b|\bFemale\b', re.IGNORECASE)
_MALE = re.compile(r'\bNam\b|\bMale\b', re.IGNORECASE)


def _gender(lines: list[str], number: str) -> str:
    """Giới tính đọc sau nhãn "Giới tính / Sex" (không lấy chữ "Nam" trong "Việt Nam" hay "Quảng Nam").

    Không đọc được thì suy ra từ chữ số thứ 4 của số CCCD (chẵn = nam, lẻ = nữ).
    """
    for i, line in enumerate(lines):
        m = _GENDER_LABEL.search(line)
        if not m:
            continue
        for segment in (line[m.end():], *lines[i + 1:i + 2]):
            segment = re.sub(r'Vi[eệê]t\s*Nam', '', _NATIONALITY.split(segment)[0], flags=re.IGNORECASE)
            if _FEMALE.search(segment):
                return "Nữ"
            if _MALE.search(segment):
                return "Nam"
    if re.fullmatch(r"\d{12}", number):
        return "Nam" if int(number[3]) % 2 == 0 else "Nữ"
    return ""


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

    result["dob"], result["expiry"] = _dob_and_expiry(text)

    result["gender"] = _gender(lines, result["cccd_number"])

    # Giá trị của trường nằm sau nhãn trên cùng dòng, hoặc ở một trong 3 dòng tiếp theo.
    for field_name, patterns in _LABEL_PATTERNS.items():
        for i, line in enumerate(lines):
            label = next((p for p in patterns if re.search(p, line, re.IGNORECASE)), None)
            if not label:
                continue
            same_line = _value_after_label(line, label)
            # Dòng có ngày tháng là dòng "Có giá trị đến" in ở góc trái cùng độ cao, không phải địa chỉ.
            following = next((_clean(c) for c in lines[i + 1:i + 4] if _is_value(c) and not _DATE.search(c)), "")
            if not _is_value(same_line):
                result[field_name] = following
            elif field_name == "address" and following:
                # Nơi thường trú trên thẻ thật bị xuống dòng: bắt đầu sau nhãn và tiếp tục ở một dòng sau.
                result[field_name] = f"{same_line}, {following}"
            else:
                result[field_name] = same_line
            if result[field_name]:
                break

    result["hometown"] = _fix_province(result["hometown"])
    result["address"] = _fix_province(result["address"])
    result["full_name"] = _fix_upper_name(result["full_name"])

    if not result["full_name"]:
        for line in lines:
            if re.match(r'^[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ][A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ\s]{4,40}$', line) \
                    and not _SKIP_LABELS.search(line):
                result["full_name"] = line.title()
                break

    return result
