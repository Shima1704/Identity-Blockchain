"""
Generate synthetic TEST identity cards for exercising the eKYC pipeline.

The cards are deliberately NOT replicas of the official CCCD: plain layout, no national emblem, no
security pattern, a "test specimen" banner, and numbers starting with 999 (not a province code), so
they can never collide with a real citizen ID. They only carry the bilingual field labels the OCR
parser reads.

Usage (from ai-services/):
    venv\\Scripts\\python scripts\\generate_test_cards.py --portrait path\\to\\face.jpg [--portrait other.jpg] [--count 3]

Writes test_cards/<number>.png and test_cards/manifest.json (expected values, to check OCR output).
Only use portraits of people who agreed to take part in testing.
"""

import argparse
import json
import random
import sys
from datetime import date
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from face_recognition import detect_faces  # noqa: E402

W, H = 1012, 638  # ID-1 aspect ratio
FONT_DIRS = [Path("C:/Windows/Fonts"), Path("/usr/share/fonts/truetype/dejavu"), Path("/Library/Fonts")]
FONT_FILES = {"regular": ["arial.ttf", "DejaVuSans.ttf", "Arial.ttf"], "bold": ["arialbd.ttf", "DejaVuSans-Bold.ttf", "Arial Bold.ttf"]}

HO = ["NGUYỄN", "TRẦN", "LÊ", "PHẠM", "HOÀNG", "PHAN", "VŨ", "ĐẶNG", "BÙI", "ĐỖ"]
DEM_NAM = ["VĂN", "ĐỨC", "MINH", "QUỐC", "HỮU", "THANH"]
DEM_NU = ["THỊ", "NGỌC", "THU", "KIM", "MỸ", "THANH"]
TEN_NAM = ["AN", "BÌNH", "DŨNG", "HẢI", "KHOA", "LONG", "PHÚC", "TUẤN", "VINH"]  # no "NAM": the OCR parser would read it as gender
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

    # Fade everything outside an oval around the face to a plain background, so nothing from the
    # source photo (e.g. text or patterns of another document) ends up on the test card.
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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--portrait", action="append", required=True, type=Path, help="Face photo (repeatable)")
    ap.add_argument("--count", type=int, default=1, help="Cards per portrait")
    ap.add_argument("--out", type=Path, default=ROOT / "test_cards")
    ap.add_argument("--seed", type=int, default=None)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    args.out.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}

    for p in args.portrait:
        portrait = portrait_crop(p)
        for _ in range(args.count):
            person = fake_person(rng)
            file = args.out / f"{person['cccd_number']}.png"
            draw_card(person, portrait).save(file)
            manifest[file.name] = {**person, "portrait_source": p.name}
            print(f"{file.name}  {person['full_name']}  {person['dob']}  {person['gender']}")

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{len(manifest)} card(s) described in {manifest_path}")


if __name__ == "__main__":
    main()
