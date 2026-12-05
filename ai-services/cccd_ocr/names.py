"""
Khôi phục dấu tiếng Việt mà OCR làm mất trong họ tên trên CCCD.

EasyOCR thường làm mất dấu nhỏ như dấu nặng (MẠNH → MANH) trong khi vẫn báo
độ tin cậy cao. Mỗi âm tiết của họ tên được đối chiếu với danh sách âm tiết dùng trong
tên người Việt:

1. âm tiết đã là âm tiết tên hợp lệ thì giữ nguyên;
2. nếu không, dùng các lần đọc lại vùng họ tên (xem engine.read_name_variants) cho ra âm tiết
   hợp lệ có cùng các chữ cái, theo đa số;
3. nếu không, khi có đúng một âm tiết tên có các chữ cái đó (MANH → MẠNH) thì dùng âm tiết đó;
4. nếu không nữa (ví dụ HUNG → HÙNG hoặc HƯNG) thì giữ nguyên chữ OCR để người dùng tự sửa.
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


_TONES = {"̀", "́", "̃", "̉", "̣"}   # huyền, sắc, ngã, hỏi, nặng


def _marks(syl: str) -> tuple[frozenset, frozenset]:
    """(dấu thanh, dấu mũ/móc/trăng + Đ) của một âm tiết."""
    decomposed = unicodedata.normalize("NFD", syl.upper())
    tone = frozenset(c for c in decomposed if c in _TONES)
    shape = frozenset(c for c in decomposed if unicodedata.combining(c) and c not in _TONES)
    return tone, shape | ({"Đ"} if "Đ" in syl.upper() else frozenset())


def _lost_shape_fix(syl: str) -> str | None:
    """Âm tiết có dấu nhưng không có trong danh sách tên: OCR hay làm mất dấu mũ/móc/trăng mà vẫn giữ dấu thanh
    (TRẦN → TRÀN, QUỐC → QUÓC, HƯỜNG → HUỜNG). Trả về âm tiết đúng nếu chỉ có đúng một ứng viên cùng dấu thanh
    và có thêm (không bớt) dấu mũ/móc."""
    tone, shape = _marks(syl)
    cands = [c for c in _BY_BASE.get(strip_marks(syl), ()) if _marks(c)[0] == tone and shape <= _marks(c)[1]]
    return cands[0] if len(cands) == 1 else None


def correct_name(name: str, variants: list[str] | None = None) -> str:
    """Họ tên đã được khôi phục dấu ở những chỗ chỉ có một cách viết đúng."""
    name = _nfc(name).strip()
    if not name or not name.isupper():
        return name

    alternatives = [_nfc(v).upper().split() for v in (variants or [])]
    out = []
    for i, syl in enumerate(name.split()):
        base = strip_marks(syl)
        # Chỉ sửa những âm tiết hoàn toàn không có dấu: OCR làm mất dấu chứ
        # không tự thêm dấu, và một âm tiết có dấu không có trong danh sách có thể là tên hiếm.
        if syl in NAME_SYLLABLES or not re.fullmatch(r"[^\W\d_]+", syl):
            out.append(syl)
            continue
        if base != syl.replace("Đ", "D"):
            # Có dấu nhưng không phải âm tiết tên: dấu mũ/móc bị mất (lần đọc lại theo đa số, rồi theo dấu thanh).
            seen = Counter(
                alt[i] for alt in alternatives
                if len(alt) == len(name.split()) and alt[i] in NAME_SYLLABLES and strip_marks(alt[i]) == base
            )
            out.append(seen.most_common(1)[0][0] if seen else (_lost_shape_fix(syl) or syl))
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
