"""
Restores Vietnamese diacritics that OCR drops from the name on a CCCD.

EasyOCR regularly loses small marks such as the dot below (MẠNH → MANH) while still reporting
high confidence. Every syllable of the name is checked against a lexicon of syllables used in
Vietnamese names:

1. a syllable that is already a valid name syllable is kept;
2. otherwise, re-reads of the name region (see engine.read_name_variants) that give a valid
   syllable with the same letters are used, by majority;
3. otherwise, if exactly one name syllable has those letters (MANH → MẠNH), it is used;
4. otherwise (e.g. HUNG → HÙNG or HƯNG) the OCR text is left for the user to correct.
"""

import re
import unicodedata
from collections import Counter

_SYLLABLES = """
NGUYỄN TRẦN LÊ PHẠM HOÀNG HUỲNH PHAN VŨ VÕ ĐẶNG BÙI ĐỖ HỒ NGÔ DƯƠNG LÝ ĐOÀN ĐINH TRƯƠNG LƯƠNG
TRỊNH ĐÀO MAI CAO LÂM HÀ TÔ TẠ CHÂU QUÁCH THÁI LA LẠI KIỀU KHỔNG TĂNG TỐNG TIÊU THẠCH MẠC MÃ
TRIỆU LỤC LỘC NÔNG PHÙNG QUAN VƯƠNG ÂU DIỆP KHÚC KHƯƠNG TÔN THÂN ỨNG VI VIÊN LƯU ÔNG ĐÀM ĐÁI
CHU CÙ GIANG GIÁP HẦU HỨA KIM KHÚC LĂNG LỮ MẪN NINH PHÓ PHÍ QUÁN SẦM THÁI TIẾT TÒNG UÔNG
VĂN THỊ HỮU ĐỨC CÔNG XUÂN THU THANH NGỌC MINH QUANG QUỐC GIA BẢO KHÁNH HỒNG THÙY THỦY KIM
ANH AN ÂN BÁ BẢO BẰNG BẮC BÌNH BÍCH BIÊN BỔN CẢNH CẨM CHÍ CHÍNH CHIẾN CHINH CHUNG CƯỜNG CẦN
DANH DIỄM DIỆU DIỆP DIỄN DOANH DŨNG DUNG DUY DUYÊN DƯƠNG ĐẠI ĐẠO ĐẠT ĐĂNG ĐIỆP ĐỊNH ĐÔNG ĐỒNG
ĐỨC ĐỨC GẤM GIANG GIAO HẠ HẢI HÂN HẠNH HÀO HẢO HẬU HIÊN HIỀN HIỂN HIỆP HIẾU HIỆU HÒA HOÀ HOA
HOÀI HỌC HỘI HỢP HUÂN HUỆ HÙNG HƯNG HƯƠNG HƯỜNG HƯỚNG HUY HUYỀN KHA KHẢI KHANG KHẢI KHIÊM
KHOA KHÔI KHUÊ KIÊN KIỆT KIỀU LAN LÂN LÂM LIÊN LIỄU LIÊM LINH LỘC LỢI LONG LỤA LUÂN LUẬN LY
LÝ MẠNH MỸ MY NAM NĂNG NGÂN NGHĨA NGHI NGỌC NGUYÊN NGUYỆT NHÂN NHẬT NHI NHIÊN NHƯ NHUNG OANH
PHÁT PHI PHONG PHÚ PHÚC PHỤNG PHƯƠNG PHƯỢNG QUÂN QUẾ QUYÊN QUYỀN QUỲNH SANG SÂM SƠN SONG
TÀI TÂM TÂN TẤN THẮNG THẢO THẮM THẠNH THÀNH THẢO THIỆN THỊNH THOA THƠ THỌ THÔNG THUẬN THỤC
THƯ THƯƠNG THƯỜNG THÚY TIÊN TIẾN TIỆP TÍN TÌNH TỊNH TOÀN TOẢN TRÀ TRÂM TRANG TRÍ TRIẾT TRINH
TRỌNG TRUNG TRƯỜNG TÚ TUẤN TUỆ TÙNG TƯỜNG TUYẾT TUYỀN UYÊN VÂN VIỆT VINH VĨNH VỊNH VỸ VY
XUYẾN YẾN Ý ÁNH DIỆM ĐÀI ĐIỀN GIÀU HÀNG HIỆN HOAN HOÀN HOÀNG HỢI KHẮC KHOÁI KỲ LẬP LỄ LỰC
LƯƠNG MẬU MỪNG NGHIỆP NHÃ NHẠN NHÀN NHẤT NỮ PHÁP PHẤN PHI PHIÊN PHƯỚC QUÍ QUÝ SÁNG SINH
SỬ TÁ THẠC THẮNG THI THIÊN THIẾT THIỀU THOẠI THƯỢNG TIỂU TỈNH TOẠI TRÁC TRANG TRÌNH TRỤ
TRỰC TƯ TỬ TƯƠI VIÊN VỌNG VŨ VƯƠNG VƯỢNG VỸ XUYÊN YÊN ĐÔNG LỆ LÊ NGA NGÀ NGHI HẰNG HẠ
""".split()

NAME_SYLLABLES = frozenset(_SYLLABLES)


def strip_marks(text: str) -> str:
    """Letters without any diacritic: MẠNH → MANH, ĐOÀN → DOAN."""
    text = text.replace("Đ", "D").replace("đ", "d")
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


_BY_BASE: dict[str, set[str]] = {}
for _s in NAME_SYLLABLES:
    _BY_BASE.setdefault(strip_marks(_s), set()).add(_s)


def correct_name(name: str, variants: list[str] | None = None) -> str:
    """Name with missing diacritics restored where the right form is unambiguous."""
    name = _nfc(name).strip()
    if not name or not name.isupper():
        return name

    alternatives = [_nfc(v).upper().split() for v in (variants or [])]
    out = []
    for i, syl in enumerate(name.split()):
        base = strip_marks(syl)
        # Only syllables that came out with no vowel marks at all are touched: OCR drops marks,
        # it does not invent them, and a marked syllable missing from the lexicon may be a rare name.
        if syl in NAME_SYLLABLES or not re.fullmatch(r"[^\W\d_]+", syl) or base != syl.replace("Đ", "D"):
            out.append(syl)
            continue
        seen = Counter(
            alt[i] for alt in alternatives
            if len(alt) == len(name.split()) and alt[i] in NAME_SYLLABLES and strip_marks(alt[i]) == base
        )
        if seen:
            out.append(seen.most_common(1)[0][0])
        elif len(_BY_BASE.get(base, ())) == 1:
            out.append(next(iter(_BY_BASE[base])))
        else:
            out.append(syl)
    return " ".join(out)
