"""
Tạo thẻ định danh THỬ NGHIỆM tổng hợp để chạy thử quy trình eKYC.

Các thẻ cố ý KHÔNG sao chép CCCD chính thức: bố cục đơn giản, không quốc huy, không
hoa văn bảo an, có dải chữ "mẫu thử nghiệm", và số bắt đầu bằng 999 (không phải mã tỉnh), nên
không bao giờ trùng với số định danh của công dân thật. Thẻ chỉ có các nhãn trường song ngữ mà
bộ phân tích OCR đọc.

Cách dùng (chạy trong ai-services/):
    venv\\Scripts\\python scripts\\generate_test_cards.py --portrait path\\to\\face.jpg [--portrait other.jpg] [--count 3]

Ghi ra test_cards/<số>.png (mặt trước), test_cards/<số>_back.png (mặt sau có vùng MRZ đúng chuẩn chữ số
kiểm tra, để web đối chiếu với mặt trước) và test_cards/manifest.json (giá trị mong đợi, để kiểm tra kết quả OCR).
Tạo lại mặt sau cho các thẻ đã có trong manifest: thêm --backs (không cần --portrait).
Chỉ dùng ảnh chân dung của người đã đồng ý tham gia kiểm thử.
"""

import argparse
import json
import random
import unicodedata
import sys
from datetime import date
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from face_recognition import detect_faces  # noqa: E402

W, H = 1012, 638  # tỉ lệ khung ID-1
FONT_DIRS = [Path("C:/Windows/Fonts"), Path("/usr/share/fonts/truetype/dejavu"), Path("/Library/Fonts")]
FONT_FILES = {"regular": ["arial.ttf", "DejaVuSans.ttf", "Arial.ttf"], "bold": ["arialbd.ttf", "DejaVuSans-Bold.ttf", "Arial Bold.ttf"]}

HO = ["NGUYỄN", "TRẦN", "LÊ", "PHẠM", "HOÀNG", "PHAN", "VŨ", "ĐẶNG", "BÙI", "ĐỖ"]
DEM_NAM = ["VĂN", "ĐỨC", "MINH", "QUỐC", "HỮU", "THANH"]
DEM_NU = ["THỊ", "NGỌC", "THU", "KIM", "MỸ", "THANH"]
TEN_NAM = ["AN", "BÌNH", "DŨNG", "HẢI", "KHOA", "LONG", "PHÚC", "TUẤN", "VINH"]  # không dùng "NAM": bộ phân tích OCR sẽ đọc nó thành giới tính
TEN_NU = ["ANH", "CHI", "HÀ", "HƯƠNG", "LAN", "LINH", "MAI", "NGA", "TRANG"]
TINH = ["Hà Nội", "Đà Nẵng", "Huế", "Hải Phòng", "Cần Thơ", "Quảng Nam", "Nghệ An", "Khánh Hòa"]


def font(kind: str, size: int) -> ImageFont.FreeTypeFont:
    for d in FONT_DIRS:
        for name in FONT_FILES[kind]:
            if (d / name).exists():
                return ImageFont.truetype(str(d / name), size)
    raise SystemExit("No TrueType font with Vietnamese glyphs found (Arial or DejaVu Sans).")


def fake_person(rng: random.Random) -> dict:
    female = rng.random() < 0.5
    born = date(rng.randint(1975, 2004), rng.randint(1, 12), rng.randint(1, 28))
    expiry = date(date.today().year + rng.randint(2, 15), born.month, born.day)
    century_gender = (0 if born.year < 2000 else 2) + (1 if female else 0)
    number = f"999{century_gender}{born.year % 100:02d}{rng.randint(0, 999999):06d}"
    name = f"{rng.choice(HO)} {rng.choice(DEM_NU if female else DEM_NAM)} {rng.choice(TEN_NU if female else TEN_NAM)}"
    return {
        "cccd_number": number,
        "full_name": name,
        "dob": born.strftime("%d/%m/%Y"),
        "gender": "Nữ" if female else "Nam",
        "hometown": f"Phường Thử Nghiệm, {rng.choice(TINH)}",
        "address": f"Số {rng.randint(1, 200)} Đường Mẫu, {rng.choice(TINH)}",
        "expiry": expiry.strftime("%d/%m/%Y"),
    }


def portrait_crop(path: Path) -> Image.Image:
    img = cv2.imread(str(path))
    if img is None:
        raise SystemExit(f"Cannot read portrait {path}")
    faces = detect_faces(img)
    if not faces:
        raise SystemExit(f"No face found in {path}")
    x, y, w, h = faces[0].box
    cx, cy = x + w / 2, y + h / 2
    ch = h * 1.6
    cw = ch * 3 / 4
    x0, y0 = int(max(0, cx - cw / 2)), int(max(0, cy - ch * 0.5))
    x1, y1 = int(min(img.shape[1], x0 + cw)), int(min(img.shape[0], y0 + ch))
    crop = cv2.resize(img[y0:y1, x0:x1], (240, 320), interpolation=cv2.INTER_LANCZOS4).astype(np.float32)

    # Làm mờ mọi thứ bên ngoài một hình bầu dục quanh khuôn mặt thành nền trơn, để không có gì từ
    # ảnh gốc (ví dụ chữ hay hoa văn của giấy tờ khác) lọt vào thẻ thử nghiệm.
    mask = np.zeros((320, 240), np.float32)
    cv2.ellipse(mask, (120, 165), (100, 135), 0, 0, 360, 1.0, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), 14)[..., None]
    background = np.full_like(crop, 225.0)
    out = crop * mask + background * (1 - mask)
    return Image.fromarray(cv2.cvtColor(out.astype(np.uint8), cv2.COLOR_BGR2RGB))


def draw_card(person: dict, portrait: Image.Image) -> Image.Image:
    card = Image.new("RGB", (W, H), (246, 247, 249))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle([4, 4, W - 5, H - 5], 28, outline=(150, 156, 166), width=3)

    d.text((W / 2, 46), "THẺ THỬ NGHIỆM – VNChain eKYC", font=font("bold", 30), fill=(40, 60, 110), anchor="mm")
    d.text((W / 2, 84), "TEST CARD FOR SOFTWARE TESTING ONLY", font=font("regular", 18), fill=(90, 100, 120), anchor="mm")

    card.paste(portrait, (40, 140))
    d.rectangle([40, 140, 280, 460], outline=(120, 126, 136), width=2)

    lab, val, val_b = font("regular", 20), font("regular", 24), font("bold", 30)
    x, y = 320, 130
    rows = [
        ("Số / No.:", person["cccd_number"], val_b, True),
        ("Họ và tên / Full name:", person["full_name"], val_b, False),
        ("Ngày sinh / Date of birth:", person["dob"], val, True),
        ("Giới tính / Sex:", person["gender"], val, True),
        ("Quê quán / Place of origin:", person["hometown"], val, False),
        ("Nơi thường trú / Place of residence:", person["address"], val, False),
        ("Có giá trị đến / Date of expiry:", person["expiry"], val, True),
    ]
    for label, value, vf, inline in rows:
        d.text((x, y), label, font=lab, fill=(70, 76, 88))
        if inline:
            d.text((x + d.textlength(label, font=lab) + 14, y - 4), value, font=vf, fill=(15, 18, 24))
            y += 50
        else:
            d.text((x, y + 26), value, font=vf, fill=(15, 18, 24))
            y += 72 if vf is val_b else 64

    d.rectangle([0, H - 70, W, H - 30], fill=(200, 30, 45))
    d.text((W / 2, H - 50), "MẪU THỬ NGHIỆM – KHÔNG CÓ GIÁ TRỊ SỬ DỤNG", font=font("bold", 24), fill="white", anchor="mm")
    return card


def _mrz_check(s: str) -> str:
    """Chữ số kiểm tra ICAO 9303: trọng số 7, 3, 1; chữ cái A=10..Z=35; '<' = 0."""
    val = lambda c: int(c) if c.isdigit() else (ord(c) - 55 if c.isalpha() else 0)
    return str(sum(val(c) * (7, 3, 1)[i % 3] for i, c in enumerate(s)) % 10)


def _ascii(name: str) -> str:
    name = name.replace("Đ", "D").replace("đ", "d")
    return "".join(c for c in unicodedata.normalize("NFD", name) if unicodedata.category(c) != "Mn").upper()


def mrz_lines(person: dict) -> list[str]:
    """Ba dòng MRZ dạng TD1 như mặt sau thẻ Căn cước, khớp số, ngày sinh, giới tính, ngày hết hạn của mặt trước."""
    number = person["cccd_number"]
    d, m, y = person["dob"].split("/")
    e_d, e_m, e_y = person["expiry"].split("/")
    dob, exp = f"{y[2:]}{m}{d}", f"{e_y[2:]}{e_m}{e_d}"
    sex = "F" if person["gender"] == "Nữ" else "M"
    doc = number[:3] + number[-6:]
    l1 = ("IDVNM" + doc + _mrz_check(doc) + number + "<<<")[:30]
    l2 = (dob + _mrz_check(dob) + sex + exp + _mrz_check(exp) + "VNM" + "<" * 30)[:29]
    l2 += _mrz_check(l1[5:30] + l2[0:7] + l2[8:15] + l2[18:29])
    parts = _ascii(person["full_name"]).split()
    l3 = (parts[0] + "<<" + "<".join(parts[1:]) + "<" * 30)[:30]
    return [l1, l2, l3]


def draw_back(person: dict) -> Image.Image:
    """Mặt sau kiểu thẻ Căn cước 2024: nơi cư trú, nơi đăng ký khai sinh, ngày cấp/hết hạn và 3 dòng MRZ."""
    card = Image.new("RGB", (W, H), (236, 240, 238))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle([4, 4, W - 5, H - 5], 28, outline=(150, 156, 166), width=3)
    d.text((W - 40, 34), "MẪU THỬ NGHIỆM", font=font("bold", 22), fill=(200, 30, 45), anchor="rm")
    d.rectangle([40, 70, 260, 300], outline=(120, 126, 136), width=2)
    d.text((150, 185), "CHIP", font=font("regular", 22), fill=(120, 126, 136), anchor="mm")

    lab, val = font("regular", 20), font("regular", 24)
    y = 60
    for label, value in (("Nơi cư trú / Place of residence:", person["address"]),
                         ("Nơi đăng ký khai sinh / Place of birth:", person["hometown"]),
                         (f"Ngày, tháng, năm cấp / Date of issue: 01/07/{date.today().year - 1}", None),
                         (f"Ngày, tháng, năm hết hạn / Date of expiry: {person['expiry']}", None)):
        d.text((300, y), label, font=lab, fill=(70, 76, 88)); y += 30
        if value:
            d.text((300, y), value, font=val, fill=(15, 18, 24)); y += 40
        y += 8

    mono_files = (Path("C:/Windows/Fonts/consola.ttf"), Path("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"))
    mono = next((ImageFont.truetype(str(f), 34) for f in mono_files if f.exists()), font("regular", 34))
    for i, line in enumerate(mrz_lines(person)):
        d.text((40, 460 + i * 52), line, font=mono, fill=(20, 20, 20))
    return card


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--portrait", action="append", default=[], type=Path, help="Face photo (repeatable)")
    ap.add_argument("--backs", action="store_true", help="Only (re)create the back side of the cards already in manifest.json")
    ap.add_argument("--count", type=int, default=1, help="Cards per portrait")
    ap.add_argument("--out", type=Path, default=ROOT / "test_cards")
    ap.add_argument("--seed", type=int, default=None)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    args.out.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    if args.backs:
        for name, person in manifest.items():
            draw_back(person).save(args.out / name.replace(".png", "_back.png"))
            print(f"{name.replace('.png', '_back.png')}  {person['full_name']}")
        return
    if not args.portrait:
        ap.error("--portrait is required (or use --backs)")

    for p in args.portrait:
        portrait = portrait_crop(p)
        for _ in range(args.count):
            person = fake_person(rng)
            file = args.out / f"{person['cccd_number']}.png"
            draw_card(person, portrait).save(file)
            draw_back(person).save(args.out / f"{person['cccd_number']}_back.png")
            manifest[file.name] = {**person, "portrait_source": p.name}
            print(f"{file.name}  {person['full_name']}  {person['dob']}  {person['gender']}")

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{len(manifest)} card(s) described in {manifest_path}")


if __name__ == "__main__":
    main()
