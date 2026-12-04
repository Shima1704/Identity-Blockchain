import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from cccd_ocr.quality import CARD_RATIO, assess_quality, enhance, find_card, normalize_card


def make_card(width: int = 1000) -> np.ndarray:
    """Thẻ giả lập: nền sáng có các dòng chữ đen (đủ để đo độ sáng, độ nét, khung thẻ)."""
    h = int(width / CARD_RATIO)
    card = np.full((h, width, 3), (235, 238, 240), np.uint8)
    s = width / 1000
    for i, text in enumerate(["CAN CUOC CONG DAN", "So / No.: 999085760369", "Ho va ten: NGUYEN VAN AN",
                              "Ngay sinh: 15/08/1999", "Que quan: Hoan Kiem, Ha Noi", "Noi thuong tru: 12 Hang Bac"]):
        cv2.putText(card, text, (int(330 * s), int((90 + i * 80) * s)), cv2.FONT_HERSHEY_SIMPLEX, 1.0 * s, (20, 20, 20), max(1, int(2 * s)), cv2.LINE_AA)
    cv2.rectangle(card, (int(40 * s), int(150 * s)), (int(280 * s), int(470 * s)), (120, 110, 100), -1)   # ảnh chân dung
    return card


def photo(card: np.ndarray, angle: float = 0.0, frame=(1600, 1200)) -> np.ndarray:
    """Đặt thẻ lên nền tối, xoay một góc như ảnh chụp bằng điện thoại."""
    W, H = frame
    out = np.full((H, W, 3), (60, 70, 80), np.uint8)
    ch, cw = card.shape[:2]
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    M[:, 2] += [(W - cw) / 2, (H - ch) / 2]
    warped = cv2.warpAffine(card, M, (W, H), flags=cv2.INTER_CUBIC)
    mask = cv2.warpAffine(np.full((ch, cw), 255, np.uint8), M, (W, H))
    out[mask > 0] = warped[mask > 0]
    return out


def darken(img: np.ndarray, gain: float) -> np.ndarray:
    return np.clip(img.astype(np.float32) * gain, 0, 255).astype(np.uint8)


def test_card_is_found_and_straightened():
    card = find_card(photo(make_card(1100), angle=8))
    assert card is not None
    h, w = card.shape[:2]
    assert abs(w / h - CARD_RATIO) < 0.02
    assert 1000 < w < 1200


def test_good_photo_passes():
    q = assess_quality(photo(make_card(1100)))
    assert q.card_found and not q.reject and q.issues == []
    assert q.message is None


@pytest.mark.parametrize("make,issue", [
    (lambda: darken(photo(make_card(1100)), 0.15), "too_dark"),
    (lambda: np.clip(photo(make_card(1100)).astype(np.float32) * 1.6 + 60, 0, 255).astype(np.uint8), "overexposed"),
    (lambda: cv2.GaussianBlur(photo(make_card(1100)), (0, 0), 4), "blurry"),
    (lambda: cv2.filter2D(photo(make_card(1100)), -1, np.ones((1, 15), np.float32) / 15), "blurry"),
    (lambda: photo(make_card(400), frame=(640, 480)), "too_small"),
])
def test_bad_photos_are_rejected_with_retake_message(make, issue):
    q = assess_quality(make())
    assert issue in q.issues
    assert q.reject
    assert "chụp lại" in q.message or "lại gần" in q.message


def test_dim_photo_is_enhanced_not_rejected():
    img = darken(photo(make_card(1100)), 0.4)
    q = assess_quality(img)
    assert not q.reject and q.dim
    better = enhance(normalize_card(q.card), q)
    assert cv2.cvtColor(better, cv2.COLOR_BGR2GRAY).mean() > cv2.cvtColor(q.card, cv2.COLOR_BGR2GRAY).mean() + 30


def test_glare_is_reported_but_not_rejected_by_itself():
    img = photo(make_card(1100))
    cv2.circle(img, (800, 600), 180, (255, 255, 255), -1)
    q = assess_quality(img)
    assert "glare" in q.issues and not q.reject
    assert "loá" in q.message


def test_scan_endpoint_asks_to_retake_dark_photo_without_running_ocr(monkeypatch):
    import cccd_ocr
    from main import app

    monkeypatch.setattr(cccd_ocr, "scan_fields", lambda *a, **k: pytest.fail("OCR không được chạy với ảnh quá tối"))
    data = cv2.imencode(".jpg", darken(photo(make_card(1100)), 0.12))[1].tobytes()
    body = TestClient(app).post("/api/cccd/scan", files={"file": ("dark.jpg", data, "image/jpeg")}).json()
    assert body["success"] is False and body["retake"] is True
    assert "quá tối" in body["error"]
    assert "too_dark" in body["data"]["image_quality"]["issues"]
