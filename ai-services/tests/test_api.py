import cv2
import numpy as np
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def jpeg(img: np.ndarray) -> bytes:
    return cv2.imencode(".jpg", img)[1].tobytes()


BLANK = jpeg(np.full((200, 200, 3), 127, np.uint8))


def test_health():
    body = client.get("/health").json()
    assert body["services"]["face_embedding"] == "insightface_w600k_r50"
    assert body["liveness_actions"] == ["smile", "turn_left", "turn_right"]


def test_detect_no_face():
    r = client.post("/api/face/detect", files={"file": ("b.jpg", BLANK, "image/jpeg")})
    assert r.status_code == 200
    assert r.json() == {"face_detected": False, "face_count": 0, "confidence": 0.0}


def test_unreadable_image_rejected():
    r = client.post("/api/face/detect", files={"file": ("x.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 422


def test_verify_rejects_unknown_action():
    r = client.post(
        "/api/face/verify",
        files={"selfie": ("s.jpg", BLANK, "image/jpeg"), "reference": ("r.jpg", BLANK, "image/jpeg")},
        data={"actions": "jump"},
    )
    assert r.status_code == 422


def test_verify_requires_label_per_frame():
    r = client.post(
        "/api/face/verify",
        files=[
            ("selfie", ("s.jpg", BLANK, "image/jpeg")),
            ("reference", ("r.jpg", BLANK, "image/jpeg")),
            ("frames", ("f.jpg", BLANK, "image/jpeg")),
        ],
        data={"actions": "smile", "frame_labels": ""},
    )
    assert r.status_code == 422


def test_verify_without_face_in_reference():
    r = client.post(
        "/api/face/verify",
        files={"selfie": ("s.jpg", BLANK, "image/jpeg"), "reference": ("r.jpg", BLANK, "image/jpeg")},
    )
    body = r.json()
    assert r.status_code == 200
    assert body["success"] is False
    assert body["error"] == "Không phát hiện khuôn mặt trên ảnh CCCD"


def test_portrait_without_face():
    r = client.post(
        "/api/face/portrait",
        files={"photo": ("p.jpg", BLANK, "image/jpeg"), "reference": ("r.jpg", BLANK, "image/jpeg")},
    )
    assert r.status_code == 200
    assert r.json()["success"] is False and r.json()["portrait_jpeg_b64"] is None


def test_internal_key_required_when_deployed(monkeypatch):
    import main
    monkeypatch.setattr(main, "REQUIRE_KEY", True)
    monkeypatch.setattr(main, "INTERNAL_KEY", "")
    r = client.post("/api/face/detect", files={"file": ("b.jpg", BLANK, "image/jpeg")})
    assert r.status_code == 503                       # not configured: refuse everything

    monkeypatch.setattr(main, "INTERNAL_KEY", "k" * 24)
    r = client.post("/api/face/detect", files={"file": ("b.jpg", BLANK, "image/jpeg")})
    assert r.status_code == 401                       # wrong / missing key
    r = client.post("/api/face/detect", files={"file": ("b.jpg", BLANK, "image/jpeg")}, headers={"X-Internal-Key": "k" * 24})
    assert r.status_code == 200
