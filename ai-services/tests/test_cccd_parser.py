from cccd_ocr import check_expiry, extract_cccd_fields

FRONT_LINES = [
    "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
    "CĂN CƯỚC CÔNG DÂN",
    "Số / No.: 001099012345",
    "Họ và tên / Full name:",
    "NGUYỄN VĂN AN",
    "Ngày sinh / Date of birth: 15/08/1999",
    "Giới tính / Sex: Nam",
    "Quê quán / Place of origin:",
    "Hoàn Kiếm, Hà Nội",
    "Nơi thường trú / Place of residence:",
    "12 Hàng Bạc, Hoàn Kiếm, Hà Nội",
    "Có giá trị đến: 15/08/2039",
]


def test_extracts_all_front_fields():
    f = extract_cccd_fields(FRONT_LINES)
    assert f["cccd_number"] == "001099012345"
    assert f["full_name"] == "NGUYỄN VĂN AN"
    assert f["dob"] == "15/08/1999"
    assert f["gender"] == "Nam"
    assert f["hometown"] == "Hoàn Kiếm, Hà Nội"
    assert f["address"] == "12 Hàng Bạc, Hoàn Kiếm, Hà Nội"
    assert f["expiry"] == "15/08/2039"


def test_female_gender():
    assert extract_cccd_fields(["Giới tính / Sex: Nữ"])["gender"] == "Nữ"


def test_missing_number_left_empty():
    assert extract_cccd_fields(["Số: 12345"])["cccd_number"] == ""


def test_value_on_same_line_as_label_and_ocr_noise():
    f = extract_cccd_fields([
        "Họ và tên / Full name: BÙl THỊ LINH",
        "Quê quán / Place of origin: Phường 1; Hà Nội",
        "Nơi thường trú / Place of residence:",
        "Số 58 Đường Mẫu; Đà Nẵng",
    ])
    assert f["full_name"] == "BÙI THỊ LINH"
    assert f["hometown"] == "Phường 1, Hà Nội"
    assert f["address"] == "Số 58 Đường Mẫu, Đà Nẵng"


def test_residence_wrapped_over_two_lines():
    f = extract_cccd_fields([
        "Nơi thường trú / Place of residence: Tổ 15",
        "Có giá trị đến:",
        "Date of expiry",
        "Phường Thủy Phương, Hương Thủy, Huế",
    ])
    assert f["address"] == "Tổ 15, Phường Thủy Phương, Hương Thủy, Huế"


def test_merge_boxes_on_same_row_but_not_distant_columns():
    from cccd_ocr.engine import merge_into_lines

    def box(x0, x1, y0, y1, text):
        return ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], text, 0.9)

    lines = merge_into_lines([
        box(380, 440, 100, 130, "Nẵng"),       # cùng hàng, khoảng cách nhỏ -> ghép
        box(300, 370, 102, 131, "Số 1, Đà"),
        box(20, 200, 101, 129, "Có giá trị"),  # cùng hàng, cột trái ở xa -> tách riêng
        box(300, 420, 150, 180, "Hà Nội"),     # hàng tiếp theo
    ])
    assert lines == ["Số 1, Đà Nẵng", "Có giá trị", "Hà Nội"] or lines == ["Có giá trị", "Số 1, Đà Nẵng", "Hà Nội"]


def test_expiry_glued_to_label_with_lost_digit_is_not_replaced_by_birth_date():
    # Thẻ mẫu: "đến" dính vào ngày và OCR làm mất chữ số "1" của ngày 19.
    lines = [
        "Số / No.: 999075000001",
        "Ngày sinh / Date of birth: 19/03/1975",
        "Có giá trị đến19/03/2035",
        "co pio d0n] 9/03/2035",
    ]
    fields = extract_cccd_fields(lines[:2] + lines[3:])
    assert fields["dob"] == "19/03/1975"
    assert fields["expiry"] == "19/03/2035"      # sinh nhật tuổi 60, khôi phục chữ số bị mất
    assert check_expiry(fields["expiry"])
    assert extract_cccd_fields(lines[:3])["expiry"] == "19/03/2035"   # dính liền chữ "đến"


def test_unreadable_expiry_is_left_empty_not_set_to_birth_date():
    fields = extract_cccd_fields(["Số / No.: 999075000001", "Ngày sinh / Date of birth: 05/11/1990", "Có giá trị đến ???"])
    assert fields["dob"] == "05/11/1990"
    assert fields["expiry"] == ""


def test_dates_are_assigned_by_year_not_by_position():
    fields = extract_cccd_fields(["Có giá trị đến: 07/08/2040", "Ngày sinh / Date of birth: 07/08/2000"])
    assert (fields["dob"], fields["expiry"]) == ("07/08/2000", "07/08/2040")


def test_residence_with_garbled_label_and_expiry_line_in_between():
    # Nhãn tiếng Anh bị đọc méo, phần đầu địa chỉ dính số ("Tổ11"), dòng "Có giá trị đến" chen giữa, tên tỉnh sai chữ.
    lines = [
        "Số / No 999075000002",
        "Ngày sinh / Date of birth: 02/07/1985",
        "Quê quan Place of origin",
        "Hải Châu, Đà Nẵng",
        "Noi thuờng trú Place ofrsden? 'Thôn5",
        'co pio "] d0n] 2/07/2045',
        "Hòa Vang; Hoà Phước, Đà Nắng",
        "Dulooekhuy",
    ]
    f = extract_cccd_fields(lines)
    assert f["hometown"] == "Hải Châu, Đà Nẵng"
    assert f["address"] == "Thôn 5, Hòa Vang, Hoà Phước, Đà Nẵng"
    assert f["expiry"] == "02/07/2045"


def test_province_name_is_corrected_only_when_close_to_one_province():
    lines = ["Quê quán / Place of origin:", "Phú An, Phú Vang, Thừa Thiên Htê",
             "Nơi thường trú / Place of residence: Số 1 Lê Lợi, Quận 1, TP. Hồ Chí Mính"]
    f = extract_cccd_fields(lines)
    assert f["hometown"].endswith("Thừa Thiên Huế")
    assert f["address"].endswith("TP. Hồ Chí Minh")
    # Một đoạn cuối không giống tỉnh nào thì giữ nguyên.
    assert extract_cccd_fields(["Quê quán / Place of origin:", "Xã Đông Phương"])["hometown"] == "Xã Đông Phương"


def test_gender_is_read_after_its_label_not_from_viet_nam():
    from cccd_ocr import extract_cccd_fields as parse

    lines = ["CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", "Số / No.: 001199012345",
             "Giới tính / Sex: Nữ Quốc tịch / Nationality: Việt Nam", "Quê quán: Điện Bàn, Quảng Nam"]
    assert parse(lines)["gender"] == "Nữ"
    assert parse(["CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", "Giới tính / Sex:", "Nam", "Quốc tịch: Việt Nam"])["gender"] == "Nam"
    # Không đọc được chữ giới tính: suy ra từ chữ số thứ 4 của số CCCD (lẻ = nữ).
    assert parse(["CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", "Số / No.: 001199012345", "Giới tính / Sex: ???"])["gender"] == "Nữ"


def test_number_must_match_birth_year_and_gender():
    from cccd_ocr import number_matches

    assert number_matches("999085760369", "11/04/1985", "Nam")
    assert number_matches("001304012345", "02/02/2004", "Nữ")       # 3 = nữ sinh 2000–2099
    assert not number_matches("999085760369", "11/04/1986", "Nam")  # năm sinh lệch
    assert not number_matches("999085760369", "11/04/1985", "Nữ")   # mã 0 là nam
    assert not number_matches("999285760369", "11/04/1985", "Nam")  # mã 2 là sinh sau năm 2000
    assert number_matches("999085760369", "", "")                  # chưa đọc được thì không chặn
    assert not number_matches("99908576036", "11/04/1985", "Nam")


def test_address_cleanup_and_new_hue_name():
    f = extract_cccd_fields(["Quê quán / Place of origin:", "Phường Thử Nghiệm,, Hue",
                             "Nơi thường trú / Place of residence: Số 1,  , Lê Lợi, Thừa Thiên Huế"])
    assert f["hometown"] == "Phường Thử Nghiệm, Huế"
    assert f["address"] == "Số 1, Lê Lợi, Thừa Thiên Huế"


def test_impossible_years_are_ignored():
    f = extract_cccd_fields(["Ngày sinh / Date of birth: 14/04/4985", "Có giá trị đến: 14/04/2045"])
    assert "4985" not in f["dob"] + f["expiry"]


def test_check_expiry():
    assert check_expiry("01/01/2099")
    assert not check_expiry("01/01/2000")
    assert check_expiry("không rõ")


def test_restores_dropped_diacritics_in_name():
    from cccd_ocr.names import correct_name

    # Không mơ hồ: MANH không phải âm tiết tên, MẠNH là âm tiết duy nhất có các chữ cái đó.
    assert correct_name("ĐOÀN MANH HÙNG") == "ĐOÀN MẠNH HÙNG"
    # Ambiguous without help (HÙNG / HƯNG): kept, unless re-reads agree.
    assert correct_name("NGUYỄN VĂN HUNG") == "NGUYỄN VĂN HUNG"
    assert correct_name("NGUYỄN VĂN HUNG", ["NGUYỄN VĂN HƯNG", "NGUYỄN VĂN HƯNG", "NGUYỄN VĂN HUNG"]) == "NGUYỄN VĂN HƯNG"


def test_name_correction_never_changes_marked_or_valid_syllables():
    from cccd_ocr.names import correct_name

    assert correct_name("TRẦN THỊ LAN ANH") == "TRẦN THỊ LAN ANH"
    # Âm tiết có dấu nằm ngoài danh sách (tên hiếm) thì giữ nguyên.
    assert correct_name("LÊ VĂN TRÁNG") == "LÊ VĂN TRÁNG"
    # Các lần đọc lại có chữ cái khác thì bị bỏ qua.
    assert correct_name("ĐOÀN MANH HÙNG", ["ĐOÀN MINH HÙNG"]) == "ĐOÀN MẠNH HÙNG"
    # Chuỗi chữ hoa thường lẫn lộn / rỗng được trả về nguyên vẹn.
    assert correct_name("Đoàn Manh Hùng") == "Đoàn Manh Hùng"
    assert correct_name("") == ""


# ─── Bố cục CCCD gắn chip thật: dòng 2 nơi thường trú cùng hàng với "Có giá trị đến" ───

def test_residence_second_line_shares_row_with_expiry():
    f = extract_cccd_fields([
        "Số No: 999203004567",
        "Ngày sinh Date of birth: 05/02/2003",
        "Quê quán Place of origin:",
        "Thị trấn Mẫu, Huyện Thử, Bắc Ninh",
        "Nơi thường trú Place of residence: Số 7 Ngõ 15 Đường",
        "Có giá trị đến: 05/02/2028 Thử Nghiệm, Phường Mẫu Lâm; Quận Đống Đa, Hà Nội",
        "Date of expiry",
    ])
    assert f["address"] == "Số 7 Ngõ 15 Đường Thử Nghiệm, Phường Mẫu Lâm, Quận Đống Đa, Hà Nội"
    assert f["expiry"] == "05/02/2028"


def test_blurred_card_labels_dates_and_admin_words():
    # Ảnh hơi mờ: nhãn méo, mất dấu "/" trong ngày hết hạn, từ hành chính mất/sai dấu.
    f = extract_cccd_fields([
        "86 /No : 999195012345",
        "Ngay sinh / Date oibirth: 23/09/1995",
        "Que quan / Place ofongin:",
        "Xa Nghĩa Thử, Huyen Mẫu Đức, Quảng Ngai",
        "Noi thuong tú / Place of residonce: To 12, Khu pho Mẫu;",
        "Cooando 21092035 Phưởng Thử Nghiệm, Thanh phó Mẫu, Binh Duong",
        "Oecenoy",
    ])
    assert f["hometown"] == "Xã Nghĩa Thử, Huyện Mẫu Đức, Quảng Ngãi"
    assert f["address"] == "Tổ 12, Khu phố Mẫu, Phường Thử Nghiệm, Thành phố Mẫu, Bình Dương"
    assert f["expiry"] == "23/09/2035"


def test_loose_expiry_only_accepts_renewal_birthdays():
    # 8 chữ số liền nhưng năm không cách năm sinh 25/40/60 năm: không đoán bừa.
    f = extract_cccd_fields(["Ngày sinh: 23/09/1995", "Có giá trị đến 21092031"])
    assert f["expiry"] == ""


def test_admin_word_fix_keeps_place_names():
    f = extract_cccd_fields(["Quê quán / Place of origin:", "Phường Quan Hoa, Quận Cầu Giấy, Hà Nội"])
    assert f["hometown"] == "Phường Quan Hoa, Quận Cầu Giấy, Hà Nội"


def test_name_lost_hat_or_horn_is_restored_only_when_unambiguous():
    from cccd_ocr import correct_name
    assert correct_name("TRÀN QUÓC BẢO") == "TRẦN QUỐC BẢO"
    assert correct_name("NGUYỄN THỊ HUỜNG") == "NGUYỄN THỊ HƯỜNG"
    assert correct_name("VŨ MINH DÚNG") == "VŨ MINH DÚNG"     # DŨNG hay DUNG: không đoán, người dùng tự sửa


def test_residence_label_read_with_accented_of_and_expiry_label_without_d():
    # Ảnh chụp bằng điện thoại: "of" đọc thành "ốf", nhãn "Có giá trị đến" đọc thành "Co gia tri den".
    f = extract_cccd_fields([
        "Số / No.: 999087583705",
        "Họ và tên / Full name:", "LÊ MINH PHÚC",
        "Ngày sinh / Date of birth: 08/01/1987",
        "Nơi thường trú / Place ốf residence Tổ 11",
        "Co gia tri den",
        "08/01/2028 Phường Thủy Phương, Hương Thủy, Thừa Thiên Huế",
    ])
    assert f["address"] == "Tổ 11, Phường Thủy Phương, Hương Thủy, Thừa Thiên Huế"


def test_residence_label_heavily_garbled():
    f = extract_cccd_fields([
        "Số / No.: 999087583705",
        "Ngày sinh / Date of birth: 08/01/1987",
        "08012028 (huong Iru/ Pucoorusidence To 11",
        "Thúy Phuong. Huong Thủy, Thira Thiên Hué",
    ])
    assert f["address"].startswith("Tổ 11, ")
    assert f["address"].endswith("Thừa Thiên Huế")


def test_residence_starting_with_p_is_kept():
    f = extract_cccd_fields([
        "Nơi thường trú / Place of residence: Phường Rạch Dừa, Vũng Tàu",
    ])
    assert f["address"] == "Phường Rạch Dừa, Vũng Tàu"


def test_low_resolution_camera_labels():
    # Ảnh camera độ phân giải thấp: nhãn tiếng Việt và tiếng Anh đều méo, nhãn "Có giá trị đến" thành "Có gia ưi dan;".
    f = extract_cccd_fields([
        "Số / No.: 999087583705",
        "Ngày sinh / Date of birth: 08/01/1987",
        "Quê quán Place of ongin:",
        "Phường Thử Nghiệm, Huế",
        "Nơi thuòng trú Place ỗf residence To 11",
        "Có gia ưi dan;",
        "Data pForny '08/01/2028",
        "Phường Mẫu, Quận Thử, Đà Nẵng",
    ])
    assert f["address"] == "Tổ 11, Phường Mẫu, Quận Thử, Đà Nẵng"


def test_label_with_symbol_instead_of_of_and_expiry_label_before():
    f = extract_cccd_fields([
        "Số / No.: 999087583705",
        "Ngày sinh / Date of birth: 08/01/1987",
        "Que quan Place % ogin;",
        "Phường Thử Nghiệm, Huế",
        "Cogau d6n:",
        "Nol tuong trú / Place oi residence Tổ 11",
        "0a0*ua '08/01/2028",
        "Phường Mẫu, Quận Thử, Đà Nẵng",
    ])
    assert f["hometown"] == "Phường Thử Nghiệm, Huế"
    assert f["address"] == "Tổ 11, Phường Mẫu, Quận Thử, Đà Nẵng"


def test_place_names_that_look_like_labels_are_kept():
    f = extract_cccd_fields([
        "Nơi thường trú / Place of residence: Thôn 2",
        "Cồn Tiên, Gio Linh, Quảng Trị",
    ])
    assert f["address"] == "Thôn 2, Cồn Tiên, Gio Linh, Quảng Trị"


def test_expiry_label_fragments_are_not_taken_as_address_lines():
    # Webcam 720p: mảnh nhãn "Có giá trị đến" / "Date of expiry" đọc rời thành dòng riêng.
    f = extract_cccd_fields([
        "Số / No. 999195012345",
        "Ngày sinh / Date of birth: 23/09/1995",
        "Noi thường trú Place of residence: Tổ 12, Khu phố Mẫu;",
        "gỉá",
        "Có tri dén: 23/09/2035 Phường Thử Nghiệm, Thành phố Mẫu; Bình Dương",
        "Date Of expily",
    ])
    assert f["address"] == "Tổ 12, Khu phố Mẫu, Phường Thử Nghiệm, Thành phố Mẫu, Bình Dương"
    assert f["expiry"] == "23/09/2035"
    f = extract_cccd_fields([
        "Ngày sinh / Date of birth: 19/03/1975",
        "Có giá trị đến: 19/03/2035 Nơi thường trú / Place of residence: Tổ 11",
        "Dote 0 expiry",
        "Thủy Thử, Hương Mẫu, Thừa Thiên Huế",
    ])
    assert f["address"] == "Tổ 11, Thủy Thử, Hương Mẫu, Thừa Thiên Huế"


def test_date_read_with_comma_or_symbol():
    f = extract_cccd_fields([
        "Ngày sinh / Date of birth: 11/04/1985",
        "Noi thường trù Place of residence: Thôn Đông Mẫu, Xã Thừ Nghiệm,",
        "Cogi U1 đôn. 11/04,2045 Huyện Mẫu Sơn; Thanh Hóa",
        "Date 0} explty",
    ])
    assert f["expiry"] == "11/04/2045"
    assert f["address"].endswith("Huyện Mẫu Sơn, Thanh Hóa") and "11/04" not in f["address"]
    f = extract_cccd_fields(["Ngày sinh / Date of birth: 05/02/2003", "Cogia tn đón. 05/02, *2028 Thử Nghiệm"])
    assert f["expiry"] == "05/02/2028"


def test_heavily_garbled_labels_on_small_images():
    f = extract_cccd_fields([
        "Ho va ten /Fulname",
        "ĐOÀN VĂN MẪU",
        "Ngay sinh / Dote o/bin: 17/04/2004",
        "Que quan / Pioce ofongin",
        "Phú Thử, Phú Mẫu; Thừa Thiên Huế",
        "Nol thưong tu / Ploce of residence T8 11",
        "Cooandn",
        "17/04/2029   Thủy Thử, Huong Mẫu; Thừa Thiên Huế",
        "04o",
    ])
    assert f["full_name"] == "ĐOÀN VĂN MẪU"
    assert f["hometown"] == "Phú Thử, Phú Mẫu, Thừa Thiên Huế"
    assert f["address"] == "Tổ 11, Thủy Thử, Huong Mẫu, Thừa Thiên Huế"
    assert f["expiry"] == "17/04/2029"
    f = extract_cccd_fields(["Qu+ quản Placo of origin:", "Xã Thử Nghiệm, Huyện Mẫu Sơn, Nghệ An"])
    assert f["hometown"] == "Xã Thử Nghiệm, Huyện Mẫu Sơn, Nghệ An"
    f = extract_cccd_fields(["Quoquan Pacooronan", "Xa Nghia Thử, Huyen Mẫu Đức, Quảng Ngai"])
    assert f["hometown"].startswith("Xã Nghia Thử")


def test_expiry_without_slashes_uses_birthday_when_year_fits():
    f = extract_cccd_fields(["Ngày sinh / Date of birth: 23/09/1995", "Cooanon 21082035 Phưong Thử Nghiem"])
    assert f["expiry"] == "23/09/2035"


def test_bigger_value_after_label_stays_on_label_row():
    from cccd_ocr.engine import merge_into_lines
    box = lambda x0, y0, x1, y1, t: ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], t, 0.9)
    lines = merge_into_lines([
        box(275, 404, 700, 432, "Phú Thử, Phú Mẫu, Thừa Thiên Huế"),
        box(275, 444, 590, 462, "Nơi thường trú / Place of residence:"),
        box(594, 428, 662, 460, "Tổ 11"),   # chữ to hơn, tâm cao hơn tâm nhãn
        box(275, 476, 740, 504, "Thủy Thử, Hương Mẫu, Thừa Thiên Huế"),
    ])
    assert lines[1] == "Nơi thường trú / Place of residence: Tổ 11"
    assert len(lines) == 3


def test_value_touching_label_colon_is_merged_into_label_row():
    from cccd_ocr.engine import merge_into_lines
    box = lambda x0, y0, x1, y1, t: ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], t, 0.9)
    lines = merge_into_lines([
        box(32, 502, 152, 526, "Có giá trị đến:"),
        box(170, 510, 298, 538, "19/03/2035"),
        box(312, 504, 475, 533, "Nơi thường trú"),
        box(486, 504, 684, 528, "Place of residence:"),
        box(675, 495, 755, 533, "Tổ 11"),   # ô giá trị lấn sang ô nhãn 9 px
        box(35, 525, 131, 543, "Date of expiry"),
        box(313, 537, 847, 581, "Thủy Thử, Hương Mẫu, Thừa Thiên Huế"),
    ])
    assert lines[0] == "Có giá trị đến: 19/03/2035 Nơi thường trú Place of residence: Tổ 11"


def test_dot_read_instead_of_comma_between_address_parts():
    f = extract_cccd_fields(["Quê quán / Place of origin:", "Phường Thử Nghiệm, Thành phố Mẫu Uông. Quảng Ninh",
                             "Nơi thường trú / Place of residence: Số 5 TP. Hồ Chí Minh"])
    assert f["hometown"] == "Phường Thử Nghiệm, Thành phố Mẫu Uông, Quảng Ninh"
    assert f["address"] == "Số 5 TP. Hồ Chí Minh"


def test_garbled_label_tail_glued_to_value_is_removed():
    f = extract_cccd_fields([
        "Ngày sinh Date oí bỉrth: 19/03/1975",
        'Co ulo "] d6n19/03/2035 Noi thường trú / Place of rs ceneTổ 11',
        "Dalv @epiy",
        "Thủy Thử; Hương Mẫu , Thừa Thiên Huê",
    ])
    assert f["address"] == "Tổ 11, Thủy Thử, Hương Mẫu, Thừa Thiên Huế"
    assert f["expiry"] == "19/03/2035"
