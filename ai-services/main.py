"""
Dịch vụ AI VNChain — FastAPI
Các endpoint: OCR CCCD, xác thực khuôn mặt (người thật chủ động + chống giả mạo + so khớp ArcFace),
phát hiện khuôn mặt, kiểm tra tình trạng.
"""

import hmac
import logging
import os
import re
import sys
import threading
from contextlib import asynccontextmanager

import numpy as np
import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

load_dotenv()

import cccd_ocr  # noqa: E402
import face_recognition as fr  # noqa: E402
from liveness_detection import ACTIONS, verify_liveness  # noqa: E402
from utils.images import read_image  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("ai-service")

INTERNAL_KEY = os.environ.get("AI_SERVICE_API_KEY", "")
# Đặt trong Docker image: một dịch vụ truy cập công khai (ví dụ Hugging Face Space) tuyệt đối không
# được xử lý ảnh CCCD hay khuôn mặt khi không có khoá của backend.
REQUIRE_KEY = os.environ.get("REQUIRE_API_KEY", "0") == "1"
if REQUIRE_KEY and len(INTERNAL_KEY) < 16:
    logger.error("REQUIRE_API_KEY=1 but AI_SERVICE_API_KEY is missing or shorter than 16 characters: all requests are refused")
_models_ready = threading.Event()


def _warm_up():
    try:
        fr.warm_up()
        cccd_ocr.get_ocr_engine()
    except Exception as exc:
        logger.error(f"Model warm-up failed: {exc}", exc_info=True)
    finally:
        _models_ready.set()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=_warm_up, daemon=True).start()
    yield


app = FastAPI(
    title="VNChain AI Service",
    description="OCR CCCD, liveness, anti-spoof & ArcFace face matching",
    version="2.0.0",
    lifespan=lifespan,
    # Không mở trang khám phá API công khai trên dịch vụ đã triển khai.
    docs_url=None if REQUIRE_KEY else "/docs",
    redoc_url=None,
    openapi_url=None if REQUIRE_KEY else "/openapi.json",
)


def require_internal_key(x_internal_key: str = Header(default="")):
    if REQUIRE_KEY and len(INTERNAL_KEY) < 16:
        raise HTTPException(status_code=503, detail="Service not configured")
    if INTERNAL_KEY and not hmac.compare_digest(x_internal_key.encode(), INTERNAL_KEY.encode()):
        raise HTTPException(status_code=401, detail="Invalid internal key")


# ─── Quét CCCD ────────────────────────────────────────────────────────────────

def _scan_cccd(img: np.ndarray) -> tuple[cccd_ocr.Quality, dict | None]:
    # Ảnh quá tối / mờ / cháy sáng / quá nhỏ: từ chối trước khi OCR (đọc tiếp dễ ra số CCCD sai).
    quality = cccd_ocr.assess_quality(img)
    if quality.reject:
        return quality, None
    fields = cccd_ocr.scan_fields(img, quality)
    fields["portrait_detected"] = len(fr.detect_faces(quality.card)) > 0 or len(fr.detect_faces(img)) > 0
    return quality, fields


def _retake(reason: str, quality: cccd_ocr.Quality) -> str:
    """Thông báo lỗi kèm nguyên nhân về ảnh (nếu đo được) để người dùng biết cách chụp lại."""
    hint = quality.message
    return f"{reason} {hint}" if hint else f"{reason} Vui lòng chụp lại rõ nét hơn, đủ sáng và không bị loá."


def _quality_warning(quality: cccd_ocr.Quality) -> str | None:
    """Ảnh đọc được nhưng chưa tốt (loá / hơi mờ): nhắc người dùng kiểm tra kỹ vì có thể sai dấu, sai chữ."""
    if "glare" in quality.issues:
        return "Ảnh có vùng bị loá sáng. Hãy kiểm tra kỹ thông tin bên dưới; nếu sai, hãy chụp lại và tránh đèn chiếu thẳng vào thẻ."
    if quality.soft:
        return "Ảnh hơi mờ. Hãy kiểm tra kỹ thông tin bên dưới; nếu sai, hãy chụp lại và giữ chắc tay khi chụp."
    return None


@app.post("/api/cccd/scan", dependencies=[Depends(require_internal_key)])
async def scan_cccd(file: UploadFile = File(...)):
    img = await read_image(file)
    try:
        quality, fields = await run_in_threadpool(_scan_cccd, img)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    if fields is None:
        return {"success": False, "data": {"image_quality": {**quality.metrics, "issues": quality.issues}},
                "error": quality.message, "retake": True}
    if not fields["cccd_number"]:
        return {"success": False, "data": fields, "error": _retake("Không đọc được số CCCD.", quality), "retake": True}
    if not re.fullmatch(r"\d{12}", fields["cccd_number"]):
        return {"success": False, "data": fields, "error": "Số CCCD phải gồm đúng 12 chữ số"}
    # Số CCCD mã hoá năm sinh và giới tính: không khớp ngày sinh đọc được nghĩa là OCR đã đọc sai.
    if not fields["dob"]:
        return {"success": False, "data": fields, "error": _retake("Không đọc được ngày sinh.", quality), "retake": True}
    if not cccd_ocr.number_matches(fields["cccd_number"], fields["dob"], fields["gender"]):
        return {"success": False, "data": fields,
                "error": _retake("Số CCCD đọc được không khớp với ngày sinh / giới tính trên thẻ.", quality), "retake": True}
    if fields["expiry"] and not cccd_ocr.check_expiry(fields["expiry"]):
        return {"success": False, "data": fields, "error": "CCCD đã hết hạn"}
    if not fields["portrait_detected"]:
        return {"success": False, "data": fields, "error": "Không tìm thấy ảnh chân dung trên CCCD"}
    return {"success": True, "data": fields, "error": None, "warning": _quality_warning(quality)}


def _scan_cccd_back(img: np.ndarray) -> tuple[cccd_ocr.Quality, dict | None]:
    quality = cccd_ocr.assess_quality(img)
    if quality.reject:
        return quality, None
    return quality, cccd_ocr.scan_back_fields(img, quality)


@app.post("/api/cccd/scan-back", dependencies=[Depends(require_internal_key)])
async def scan_cccd_back(file: UploadFile = File(...)):
    """Mặt sau: thẻ Căn cước mới in nơi cư trú, nơi đăng ký khai sinh, ngày hết hạn ở đây; mọi thẻ chip có MRZ."""
    img = await read_image(file)
    try:
        quality, fields = await run_in_threadpool(_scan_cccd_back, img)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    if fields is None:
        return {"success": False, "data": {"image_quality": {**quality.metrics, "issues": quality.issues}},
                "error": quality.message, "retake": True}
    if not fields["card_format"]:
        return {"success": False, "data": fields, "retake": True,
                "error": _retake("Không nhận ra mặt sau CCCD (không thấy vùng mã MRZ hoặc dòng Nơi cư trú).", quality)}
    if fields["expiry"] and not cccd_ocr.check_expiry(fields["expiry"]):
        return {"success": False, "data": fields, "error": "CCCD đã hết hạn"}
    return {"success": True, "data": fields, "error": None, "warning": _quality_warning(quality)}


# ─── Xác thực khuôn mặt ───────────────────────────────────────────────────────

def _verify(selfie: np.ndarray, reference: np.ndarray, frames: dict[str, np.ndarray], actions: list[str]) -> dict:
    response = {
        "success": False,
        "face_detected": False,
        "is_match": False,
        "match_score": 0.0,
        "decision": "REJECT",
        "thresholds": {"high": fr.THETA_HIGH, "low": fr.THETA_LOW},
        "liveness_score": 0.0,
        "liveness": None,
        "error": None,
    }

    ref_emb = fr.embedding(reference)
    if ref_emb is None:
        response["error"] = "Không phát hiện khuôn mặt trên ảnh CCCD"
        return response

    if actions:
        live = verify_liveness(selfie, frames, actions)
        selfie_emb = live.neutral_embedding
        response["liveness"] = live.to_dict()
        response["liveness_score"] = live.score
        liveness_ok = live.passed
        liveness_error = "; ".join(live.reasons)
    else:
        # Chế độ thụ động: chỉ chống giả mạo trên ảnh selfie.
        spoof = fr.antispoof(selfie)
        selfie_emb = fr.embedding(selfie) if spoof else None
        is_real, score = spoof or (False, 0.0)
        response["liveness"] = {"passed": is_real, "score": round(score, 4), "actions": {}, "reasons": []}
        response["liveness_score"] = round(score, 4)
        liveness_ok = is_real
        liveness_error = "Nghi ngờ giả mạo (ảnh/màn hình)"

    if selfie_emb is None:
        response["error"] = liveness_error or "Không phát hiện khuôn mặt trong ảnh selfie"
        return response
    response["face_detected"] = True

    match = fr.compare(selfie_emb, ref_emb)
    response.update(match_score=match.similarity, decision=match.decision, is_match=match.is_match)

    if not liveness_ok:
        response["error"] = f"Liveness thất bại: {liveness_error}"
    elif not match.is_match:
        response["error"] = "Khuôn mặt không khớp với ảnh CCCD"
    else:
        response["success"] = True
    return response


@app.post("/api/face/verify", dependencies=[Depends(require_internal_key)])
async def verify_face(
    selfie: UploadFile = File(..., description="Neutral frontal frame"),
    reference: UploadFile = File(..., description="CCCD front image"),
    frames: list[UploadFile] = File(default=[], description="One frame per challenge action"),
    frame_labels: str = Form(default="", description="Comma-separated action name for each frame"),
    actions: str = Form(default="", description="Comma-separated challenge actions"),
):
    action_list = [a.strip() for a in actions.split(",") if a.strip()]
    labels = [l.strip() for l in frame_labels.split(",") if l.strip()]
    if len(labels) != len(frames):
        raise HTTPException(status_code=422, detail="frame_labels phải tương ứng với frames")
    invalid = [a for a in action_list if a not in ACTIONS]
    if invalid:
        raise HTTPException(status_code=422, detail=f"Hành động không hợp lệ: {', '.join(invalid)}")

    selfie_img = await read_image(selfie)
    ref_img = await read_image(reference)
    frame_imgs = {label: await read_image(f) for label, f in zip(labels, frames)}

    return await run_in_threadpool(_verify, selfie_img, ref_img, frame_imgs, action_list)


# ─── Ảnh thẻ ───────────────────────────────────────────────────────────────────

@app.post("/api/face/portrait", dependencies=[Depends(require_internal_key)])
async def card_portrait(
    photo: UploadFile = File(..., description="Ảnh thẻ người dùng tải lên"),
    reference: UploadFile = File(..., description="CCCD front image"),
    live: UploadFile | None = File(None, description="Portrait from the verified face scan (optional)"),
    purpose: str = Form("card", description="card = uploaded card photo; face_scan = webcam portrait of the face scan"),
):
    """
    Kiểm tra ảnh thẻ (một khuôn mặt rõ, nhìn thẳng, đúng khung ảnh thẻ, khớp với CCCD và
    khuôn mặt đã xác thực) và trả về ảnh đã cắt 3:4 cùng mức độ khớp.
    """
    if purpose not in ("card", "face_scan"):
        raise HTTPException(status_code=422, detail="purpose must be card or face_scan")
    photo_img = await read_image(photo)
    ref_img = await read_image(reference)
    live_img = await read_image(live) if live is not None else None
    result = await run_in_threadpool(fr.check_portrait, photo_img, ref_img, live_img, purpose == "card")
    return result.to_dict()


# ─── Phát hiện khuôn mặt ──────────────────────────────────────────────────────

@app.post("/api/face/detect", dependencies=[Depends(require_internal_key)])
async def detect_face(file: UploadFile = File(...)):
    img = await read_image(file)
    faces = await run_in_threadpool(fr.detect_faces, img)
    return {
        "face_detected": len(faces) > 0,
        "face_count": len(faces),
        "confidence": round(faces[0].score, 3) if faces else 0.0,
    }


# ─── Kiểm tra tình trạng ──────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {
        "status": "ok" if _models_ready.is_set() else "loading",
        "services": {
            "ocr": cccd_ocr.ocr_status(),
            "face_detector": "yunet",
            "face_embedding": "insightface_w600k_r50",
            "antispoof": "minifasnet",
        },
        "thresholds": {"theta_high": fr.THETA_HIGH, "theta_low": fr.THETA_LOW},
        "liveness_actions": list(ACTIONS),
        "python_version": sys.version.split()[0],
    }


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or os.environ.get("SERVER_PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=False)
