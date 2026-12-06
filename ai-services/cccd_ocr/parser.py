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
    r'|H[oọ]\s*v[aà]\s*t[eê]n|Full\s*name|F[uư][il1]{1,2}\s*n[ao]m|Qu[eê]\s*qu[aá]n|Place\s*of\s*origin'
    r'|N[oơ]i\s*th[uư][oờ]ng|Place\s*of\s*res|Gi[oớ]i\s*t[ií]nh|Sex'
    r'|Ng[aà]y\s*sinh|Date\s*of\s*birth|Qu[oố]c\s*t[iị]ch|Nationality'
    r'|C[oó]\s*gi[aá]\s*tr[iị]|Date\s*of\s*expiry',
    re.IGNORECASE,
)

# Chữ o với mọi dấu OCR có thể đọc ra (và số 0), dùng để khớp chữ "of" trong nhãn tiếng Anh.
_O_VARIANTS = "oóòỏõọôốồổỗộơớờởỡợ0"

_LABEL_PATTERNS = {
    "full_name": [r'H[oọ]\s*(v[aà]|and)\s*t[eê]n', r'Full\s*name'],
    # Ảnh mờ làm nhãn méo ("Noi thuong tú", "Place of residonce", "Place ofongin") nên khớp lỏng.
    # Ảnh nhỏ: "Qu+ quản", "Quò quán", "Quoquan", "Placo ol ongin", "Pioce ofongin".
    "hometown": [r'Qu[eê]\s*qu[aáà]n', r'Place\s*of\s*o\w{0,2}[gq]in', r'\bQu\S{0,2}\s*qu[aáàảạ]n\b',
                 r'\bP[lI1i]?[ao]c[eo]\s*[o0]\S?\s*o\w{0,3}in\b'],
    # Ảnh nhỏ / mờ làm nhãn méo: "Nơi thuòng trú", "Nol tuong trú", "Place ỗf residence", "Place oi residence",
    # "Pucoorusidence". Nhãn tiếng Anh: P…, "of" (o có dấu bất kỳ hoặc 0), rồi "res…den".
    "address": [r'N[oơòóôl][il1]?\s*t?h?[uư][oòóờơởô]?ng\s*(?:tr|t)?[uúứùủ]\b', r'Place\s*of\s*r[eo]s[il]?d[eo]n\w*',
                rf'(?<![^\W\d_])P\w{{2,6}}\s*[{_O_VARIANTS}]\w{{0,2}}\s*r[eou]s[il]?d[eo]n\w*'],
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
# Ảnh nhỏ còn làm dấu "/" thành "," hoặc chèn ký tự lạ trước năm ("11/04,2045", "05/02, *2028").
_DATE = re.compile(r'(?<!\d)(\d{1,2})\s*[/.\-,]\s*(\d{1,2})\s*[/.\-,]\s*\*?(\d{4})(?!\d)')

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


# Nhãn "Place of residence" còn sót ở đầu giá trị, đọc méo: "Place ốf residence", "Pucoorusidence", "Place ofrsden?".
# Chữ r viết thường và phải có "of" ở giữa nên không ăn vào địa chỉ thật ("Phường Rạch Dừa").
_EN_RESIDENCE = re.compile(rf"^\s*[/|]?\s*(?i:p)\w{{2,6}}\s*[{_O_VARIANTS}]\w{{0,2}}\s*r\w*\??\s*:?\s*")
# "Place of residence / origin" mà chữ "of" bị đọc thành ký hiệu ("Place % ogin;", "Place ỗ} residence").
# Cần "Pl…" và từ sau viết thường bắt đầu bằng r/o nên không ăn vào địa danh ("Phường…", "Pleiku, Gia Lai").
_EN_PLACE_LABEL = re.compile(r"^\s*[/|]?\s*(?i:p)[lI1][a-z]{2,4}\s*\S{1,3}\s+[ro][a-z]*\??\s*[:;]?\s*")


_EN_LABELS = ("placeoforigin", "placeofresidence")


def _strip_garbled_en_label(rest: str) -> str:
    """Bỏ nhãn tiếng Anh bị đọc méo nặng ở đầu giá trị ("/ Pioce ofongin", "Ploce of rasidence To 11").

    So 1–3 từ đầu (đã bỏ dấu) với "placeoforigin" / "placeofresidence"; địa danh bắt đầu bằng P
    ("Phường Phú Hòa", "Pleiku") khác xa hai nhãn này nên không bị bỏ.
    """
    words = rest.lstrip(" /|").split()
    if not words or words[0][:1] not in "Pp":
        return rest
    best_n, best = 0, 0.72
    for n in range(1, min(3, len(words)) + 1):
        f = _fold("".join(words[:n]))
        score = max(difflib.SequenceMatcher(None, f, lab).ratio() for lab in _EN_LABELS) if len(f) >= 8 else 0
        if score >= best:   # bằng điểm thì lấy cách cắt dài hơn (từ cuối của nhãn hay bị đọc lệch hơn)
            best_n, best = n, score
    return " ".join(words[best_n:]) if best_n else rest


def _value_after_label(line: str, label: str) -> str:
    """Phần giá trị nằm cùng dòng sau nhãn, kể cả khi nhãn tiếng Anh bị OCR đọc méo và thiếu dấu hai chấm."""
    if ":" in line:
        rest = line.rsplit(":", 1)[1]
    else:
        m = re.search(label, line, re.IGNORECASE)
        rest = line[m.end():] if m else ""
        # Bỏ nhãn tiếng Anh đi sau ("Place of residence", "Place ofrsden?"…), đọc méo cũng được.
        rest = re.sub(r"^\s*/?\s*Place\s*of\S*(?:\s+[a-z]+\??)?", "", rest, flags=re.IGNORECASE)
    rest = _EN_RESIDENCE.sub("", rest, count=1)
    rest = _EN_PLACE_LABEL.sub("", rest, count=1)
    rest = _strip_garbled_en_label(rest).strip(" '\"`?;")
    # Đuôi nhãn đọc méo dính liền vào giá trị ("Place of rs ceneTổ 11"): chuỗi chữ thường dính ngay trước chữ hoa
    # không thể là đầu của một địa danh.
    rest = re.sub(r"^[a-z]{1,10}(?=[^\W\d_])", lambda m: "" if rest[m.end()].isupper() else m.group(0), rest)
    # "Tổ" / "Số" đọc thành "T8", "S8" khi đứng trước số nhà.
    rest = re.sub(r'^([TS])[860]\s+(?=\d)', lambda m: "Tổ " if m.group(1) == "T" else "Số ", rest)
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


# ─── Nơi thường trú nhiều dòng ───────────────────────────────────────────────
#
# Trên CCCD gắn chip, nơi thường trú bắt đầu sau nhãn rồi xuống dòng; dòng thứ hai nằm cùng hàng với
# "Có giá trị đến: dd/mm/yyyy" in dưới ảnh chân dung nên OCR ghép hai thứ thành một dòng:
#   "Có giá trị đến: 05/02/2028 Thử Nghiệm, Phường Mẫu Lâm, Hà Nội".
# Ảnh mờ còn làm nhãn méo ("Cooando") và mất dấu "/" ("21092035").

_LOOSE_DATE = re.compile(r'(?<!\d)(\d{1,2})\s*[/.\-,]?\s*(\d{2})\s*[/.\-,]?\s*\*?((?:19|20)\d{2})(?!\d)')
_EXPIRY_PREFIX = re.compile(r'^.*?(?<!\d)\d{1,2}\s*[/.\-,]?\s*\d{2}\s*[/.\-,]?\s*\*?(?:19|20)\d{2}(?!\d)\s*')
_OTHER_LABEL = re.compile(
    r'Qu[eê]\s*qu[aá]n|Place\s*of\s*origin|Gi[oớ]i\s*t[ií]nh|Ng[aà]y\s*sinh|Date\s*of\s*birth|Qu[oố]c\s*t[iị]ch|Nationality'
    r'|H[oọ]\s*v[aà]\s*t[eê]n|Full\s*name|Đ[aặ]c\s*đi[eể]m|IDVNM',
    re.IGNORECASE,
)
_ADMIN_LEVELS = {"xa", "phuong", "huyen", "quan", "thixa", "thitran", "thanhpho", "tinh", "tp"}


def _starts_admin(part: str) -> bool:
    """Đoạn bắt đầu bằng một cấp hành chính (so khi đã bỏ dấu, vì OCR hay đọc sai dấu)."""
    words = part.split()
    return any(_fold(" ".join(words[:n])) in _ADMIN_LEVELS for n in (1, 2) if len(words) > n)


def _expiry_label_junk(text: str) -> bool:
    """Dòng chỉ là nhãn "Có giá trị đến / Date of expiry" bị đọc méo (không phải địa chỉ).

    Bắt đầu bằng "cog" (sau khi bỏ dấu) để không nhầm địa danh thật như "Cồn Tiên", "Cổ Loa".
    """
    f = _fold(text)
    if f in ("den", "dn", "en") or f.startswith("dateof"):
        return True
    if "," in text:
        return False
    # "Dote 0 expiry", "Dale 06 explty", "Date 0} explty".
    if f[:1] == "d" and len(f) <= 16 and (re.search(r"exp|xp[il]", f)
                                          or difflib.SequenceMatcher(None, f, "dateofexpiry").ratio() >= 0.6):
        return True
    # "Cogau d6n", "Cogeưi den": bắt đầu bằng "cog" nên không nhầm địa danh thật như "Cồn Tiên", "Cổ Loa".
    # Một từ dính liền ("Cooandn") thì chỉ cần bắt đầu bằng "co".
    ratio = difflib.SequenceMatcher(None, f, "cogiatriden").ratio()
    if f.startswith("cog"):
        return len(f) <= 14 and ratio >= 0.5
    return f.startswith("co") and len(text.split()) == 1 and 6 <= len(f) <= 12 and ratio >= 0.42


def _address_value(same_line: str, following: list[str]) -> str:
    """Nơi thường trú = phần sau nhãn + dòng tiếp theo (bỏ phần "Có giá trị đến … ngày" dính ở đầu dòng)."""
    parts = [same_line] if same_line else []
    # Nhãn có giá trị cùng dòng: địa chỉ có thể sang thêm một dòng. Nhãn đứng riêng: giá trị là một dòng phía dưới.
    limit = 2 if same_line else 1
    for line in following:
        if _OTHER_LABEL.search(line):
            break
        rest = _EXPIRY_PREFIX.sub("", line, count=1) if _LOOSE_DATE.search(line) else line
        rest = re.sub(r'C[oó]\s*gi[aá]\s*tr[iị]\s*(?:[đd][eếêéè]n)?\s*:?|Date\s*of\s*exp\w*\s*:?', "", rest,
                      flags=re.IGNORECASE).strip(" :/;")
        # Mảnh còn sót hoặc bản đọc méo của nhãn "Có giá trị đến" ("den", "Có gia ưi dan", "Cogau d6n")
        # không phải một dòng địa chỉ.
        if _expiry_label_junk(rest):
            continue
        # Mỗi dòng địa chỉ có ít nhất một từ viết hoa đầu (tên riêng / cấp hành chính) hoặc số nhà;
        # mảnh vụn như "gỉá", "04o", "'giá" là chữ của nhãn ngày hết hạn bị đọc rời.
        words = re.findall(r"[^\W_]+", rest)
        if not any(w[0].isupper() for w in words) and not (len(words) >= 2 and words[0].isdigit()):
            continue
        # Dòng chỉ có "Có giá trị đến … ngày" / "Date of expiry" thì bỏ qua và xét dòng sau.
        if _is_value(rest) and not _DATE.search(rest):
            parts.append(_clean(re.sub(r"([^\W\d_])(\d)", r"\1 \2", rest)))
            if len(parts) >= limit:
                break
    out = ""
    for part in parts:
        if not out:
            out = part
        elif out.split() and _fold(out.split()[-1]) in _OPEN_WORDS and not _starts_admin(part):
            out = f"{out} {part}"   # xuống dòng giữa một đoạn ("… Ngõ 15 Đường" / "Thử Nghiệm, …")
        else:
            out = f"{out.rstrip(',')}, {part}"
    return _clean(out)


# Từ cần tên đi sau: dòng kết thúc bằng từ này nghĩa là đoạn địa chỉ còn tiếp ở dòng dưới.
_OPEN_WORDS = {"duong", "pho", "ngo", "ngach", "hem", "kiet", "so", "thon", "xom", "ap", "to", "khu", "phuong", "xa",
               "huyen", "quan", "tinh", "thanh", "thi", "ban", "khoi", "tieu", "dan", "cu"}


def _loose_expiry(lines: list[str], dob: str) -> str:
    """Ngày hết hạn khi OCR làm mất dấu "/" ("21092035"). CCCD hết hạn đúng sinh nhật tuổi 25/40/60 nên chỉ
    nhận ngày có năm cách năm sinh 25/40/60 năm, và lấy ngày/tháng theo ngày sinh."""
    m = re.search(r"(\d{2})/(\d{2})/(\d{4})$", dob or "")
    if not m:
        return ""
    bd, bm, by = int(m.group(1)), int(m.group(2)), int(m.group(3))
    for line in lines:
        for d, mth, y in _LOOSE_DATE.findall(line):
            # Năm cách năm sinh đúng 25/40/60 đã đủ: ngày/tháng hay bị đọc sai ("21082035" cho 23/09/2035).
            if int(y) - by in _RENEWAL_AGES:
                try:
                    return date(int(y), bm, bd).strftime("%d/%m/%Y")
                except ValueError:
                    continue
    return ""


# Từ chỉ cấp hành chính ở đầu mỗi đoạn địa chỉ: OCR hay mất/sai dấu ("Xa", "Huyen", "Phưởng", "Thanh phó").
_ADMIN_WORDS = {
    "xa": "Xã", "phuong": "Phường", "huyen": "Huyện", "quan": "Quận", "thixa": "Thị xã", "thitran": "Thị trấn",
    "thanhpho": "Thành phố", "tinh": "Tỉnh", "thon": "Thôn", "ap": "Ấp", "xom": "Xóm", "to": "Tổ", "khupho": "Khu phố",
    "khoi": "Khối", "ban": "Bản", "so": "Số", "s6": "Số", "s0": "Số", "duong": "Đường", "ngo": "Ngõ", "ngach": "Ngách", "hem": "Hẻm",
    "kiet": "Kiệt", "tieukhu": "Tiểu khu", "khudancu": "Khu dân cư",
}


def _fix_admin_words(value: str) -> str:
    """Sửa từ hành chính đứng đầu mỗi đoạn (phân cách bằng dấu phẩy), chỉ khi theo sau là tên riêng hoặc số."""
    if not value:
        return value
    segments = []
    for seg in value.split(","):
        words = seg.split()
        for n in (3, 2, 1):
            if len(words) > n and _fold(" ".join(words[:n])) in _ADMIN_WORDS \
                    and (words[n][0].isupper() or words[n][0].isdigit()):
                words = [_ADMIN_WORDS[_fold(" ".join(words[:n]))], *words[n:]]
                break
        segments.append(" ".join(words))
    return ", ".join(s for s in segments if s)


def _dot_to_comma(value: str) -> str:
    """Dấu phẩy giữa hai đoạn địa chỉ bị đọc thành dấu chấm ("Mẫu Uông. Quảng Ninh"); giữ "TP. Hồ Chí Minh"."""
    return re.sub(r"(?<!\bTP)(?<!\bTp)\.\s+(?=[^\W\d_])",
                  lambda m: ", " if value[m.end()].isupper() else m.group(0), value)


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
            if field_name == "address":
                result[field_name] = _address_value(same_line if _is_value(same_line) else "", lines[i + 1:i + 4])
            elif _is_value(same_line):
                result[field_name] = same_line
            else:
                # Dòng có ngày tháng là dòng "Có giá trị đến" in ở góc trái cùng độ cao, không phải giá trị.
                result[field_name] = next((_clean(c) for c in lines[i + 1:i + 4] if _is_value(c) and not _DATE.search(c)), "")
            if result[field_name]:
                break

    if not result["expiry"]:
        result["expiry"] = _loose_expiry(lines, result["dob"])

    result["hometown"] = _fix_province(_fix_admin_words(_dot_to_comma(result["hometown"])))
    result["address"] = _fix_province(_fix_admin_words(_dot_to_comma(result["address"])))
    result["full_name"] = _fix_upper_name(result["full_name"])

    if not result["full_name"]:
        for line in lines:
            if re.match(r'^[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ][A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐƠƯ\s]{4,40}$', line) \
                    and not _SKIP_LABELS.search(line):
                result["full_name"] = line.title()
                break

    return result
