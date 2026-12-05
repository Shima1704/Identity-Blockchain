"""Mặt sau CCCD: MRZ (ICAO 9303 TD1, có chữ số kiểm tra) và các dòng có nhãn của thẻ Căn cước mẫu 2024."""
from cccd_ocr import extract_back_fields, parse_mrz

# Dữ liệu mẫu thử nghiệm (không phải người thật), chữ số kiểm tra tính đúng chuẩn.
MRZ = [
    "IDVNM9997603694999085760369<<<",
    "8504113M3904110VNM<<<<<<<<<<<7",
    "VU<<MINH<DUNG<<<<<<<<<<<<<<<<<",
]

BACK_2024 = [
    "Nơi cư trú / Place of residence:",
    "Số 56 Đường Mẫu, Phường Thử Nghiệm,",
    "Đà Nẵng",
    "Nơi đăng ký khai sinh / Place of birth:",
    "Phường Thử Nghiệm, Huế",
    "Ngày, tháng, năm cấp / Date of issue: 01/07/2025",
    "Ngày, tháng, năm hết hạn / Date of expiry: 11/04/2039",
    *MRZ,
]


def test_parse_mrz_valid():
    m = parse_mrz(MRZ)
    assert m["valid"] and m["number_checked"]
    assert m["cccd_number"] == "999085760369"
    assert m["dob"] == "11/04/1985"
    assert m["expiry"] == "11/04/2039"
    assert m["gender"] == "Nam"


def test_parse_mrz_fixes_common_ocr_confusions():
    # O ↔ 0, I ↔ 1, khoảng trắng chen vào, '<' đọc thành '«'.
    m = parse_mrz(["IDVNM 999760369 4 999O8576O369 <<<", "85O4113M39O4I1OVNM«<<<<<<<<<7"])
    assert m["valid"]
    assert m["dob"] == "11/04/1985" and m["expiry"] == "11/04/2039"
    assert m["cccd_number"] == "999085760369"


def test_parse_mrz_rejects_wrong_check_digit():
    m = parse_mrz(["8504119M3904118VNM<<<<<<<<<<<7"])
    assert not m["valid"]
    assert m["dob"] == "" and m["expiry"] == ""


def test_parse_mrz_number_without_check_is_not_marked_checked():
    m = parse_mrz(["IDVNM9997603690999085760369<<<"])
    assert m["cccd_number"] == "999085760369"
    assert not m["number_checked"]


def test_extract_back_2024():
    f = extract_back_fields(BACK_2024)
    assert f["card_format"] == "2024"
    assert f["address"] == "Số 56 Đường Mẫu, Phường Thử Nghiệm, Đà Nẵng"
    assert f["hometown"] == "Phường Thử Nghiệm, Huế"
    assert f["expiry"] == "11/04/2039"
    assert f["issue_date"] == "01/07/2025"
    assert f["mrz"]["valid"]


def test_extract_back_ignores_stray_uppercase_fragment():
    lines = BACK_2024[:4] + ["CHIP"] + BACK_2024[4:]
    assert extract_back_fields(lines)["hometown"] == "Phường Thử Nghiệm, Huế"


def test_extract_back_chip_card():
    f = extract_back_fields([
        "Đặc điểm nhân dạng / Personal identification:",
        "Nốt ruồi cách 1cm trên mép phải",
        "Ngày, tháng, năm / Date, month, year: 11/04/2021",
        "CỤC TRƯỞNG CỤC CẢNH SÁT",
        *MRZ,
    ])
    assert f["card_format"] == "chip"
    assert f["address"] == "" and f["hometown"] == ""
    assert f["expiry"] == "11/04/2039"


def test_extract_back_unrecognised():
    f = extract_back_fields(["Ảnh bất kỳ", "không phải thẻ"])
    assert f["card_format"] == ""
