# Nhận diện khuôn mặt & OCR CCCD — Kiến trúc và vận hành

## Luồng xác minh

```
Trình duyệt (MediaPipe FaceLandmarker, chạy local)        Backend NestJS                     AI service FastAPI
──────────────────────────────────────────────────        ──────────────────                  ──────────────────
1. POST /api/kyc/cccd/scan (ảnh CCCD)  ───────────────►  lưu ảnh CCCD  ──────────────────►  /api/cccd/scan
                                                                                             EasyOCR + YuNet (ảnh chân dung)
2. POST /api/kyc/face/challenge        ───────────────►  nonce 128-bit, 2 hành động ngẫu nhiên,
                                                         hết hạn sau 120s, dùng 1 lần
3. Đứng yên nhìn thẳng → chọn khung nét nhất làm ảnh "neutral" (selfie, cũng là ảnh thẻ tạm)
   Làm từng hành động → chụp 1 khung khi hành động được nhận diện thật
4. POST /api/kyc/face/verify (selfie + frames + nonce) ►  kiểm tra nonce/hạn/khung  ──────►  /api/face/verify
                                                         ảnh chỉ nằm trong RAM               - đúng 1 khuôn mặt mỗi khung
                                                                                             - anti-spoof MiniFASNet mỗi khung
                                                                                             - cùng một người (ArcFace)
                                                                                             - hành động thấy được qua hình học
                                                                                             - so khớp ArcFace selfie ↔ CCCD
```

Hành động: `smile`, `turn_left`, `turn_right` (server chọn 2). Server tự kiểm tra lại hành động bằng 5 điểm mốc YuNet,
nên client không thể giả kết quả bằng cách gửi ảnh tĩnh.

## Model so khớp: InsightFace `buffalo_l` (w600k_r50)

ArcFace ResNet-50 huấn luyện trên WebFace600K, chạy bằng ONNX Runtime (CPU). Khuôn mặt được căn chỉnh về 112×112
theo 5 điểm mốc YuNet, embedding là trung bình của ảnh và ảnh lật ngang. Mặt nhỏ (như chân dung CCCD) được phóng to
rồi phát hiện lại để điểm mốc chính xác hơn. Giấy phép model: chỉ dùng phi thương mại / nghiên cứu.

## Quyết định so khớp (cosine similarity)

| Similarity | Quyết định | Kết quả |
|---|---|---|
| ≥ `FACE_THETA_HIGH` (0.258) | `MATCH` | Đạt |
| [`FACE_THETA_LOW`, `FACE_THETA_HIGH`) = [0.146, 0.258) | `REVIEW` | Đạt, kèm cảnh báo, lưu `decision` trong `face_result_json` |
| < 0.146 | `REJECT` | Từ chối |

Ngưỡng được đo bằng `ai-services/scripts/evaluate_thresholds.py` (FAR 0,01% cho `MATCH`, FAR 1% cho `REJECT`),
xem [evaluation/THRESHOLDS.md](evaluation/THRESHOLDS.md). Model, phiên bản và giấy phép: [MODELS.md](MODELS.md).

## Mã nguồn

| Thành phần | File |
|---|---|
| Phát hiện mặt, căn chỉnh, InsightFace, anti-spoof | `ai-services/face_recognition/engine.py` |
| Liveness phía server | `ai-services/liveness_detection/checker.py` |
| OCR CCCD | `ai-services/cccd_ocr/` |
| API AI | `ai-services/main.py` |
| Challenge + verify | `backend/src/modules/kyc/kyc.service.ts`, `kyc.controller.ts` |
| Liveness phía trình duyệt | `frontend/src/utils/faceLiveness.ts`, `frontend/src/app/kyc/face/page.tsx` |
| Model MediaPipe (offline) | `frontend/public/mediapipe/` |

## Cấu hình

`ai-services/.env` — xem `ai-services/.env.example` (ngưỡng so khớp, ngưỡng liveness, `AI_SERVICE_API_KEY`).
Nếu đặt `AI_SERVICE_API_KEY`, đặt cùng giá trị vào `backend/.env` để backend gửi header `X-Internal-Key`.

Model InsightFace `w600k_r50.onnx` (174 MB) nằm ở `ai-services/models/` (không đưa lên Git); nếu thiếu, dịch vụ tự
tải gói `buffalo_l` ở lần chạy đầu. YuNet và MiniFASNet được DeepFace tự tải về `~/.deepface/weights`.

## Chạy test

```bash
cd ai-services && venv\Scripts\python -m pytest tests -q   # parser, hình học liveness, API
cd backend && npx jest                                     # challenge, nonce, verify
```

Khi AI service không khả dụng, backend trả `503` — không còn trả kết quả giả.
