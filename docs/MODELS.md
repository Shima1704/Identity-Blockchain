# Model AI, phiên bản và giấy phép

Tất cả model đều là bản **huấn luyện sẵn** (pretrained), không fine-tune. Mã SHA-256 xác định chính xác file đang chạy;
kiểm tra lại bằng `Get-FileHash <file> -Algorithm SHA256` (Windows) hoặc `sha256sum <file>`.

## 1. Model

| Việc | Model / phiên bản | File | SHA-256 | Nguồn | Giấy phép |
|---|---|---|---|---|---|
| So khớp khuôn mặt (embedding 512 chiều) | InsightFace **buffalo_l / w600k_r50** — ArcFace ResNet-50, huấn luyện trên WebFace600K. Bản phát hành InsightFace **v0.7** | `ai-services/models/w600k_r50.onnx` (166,3 MB) | `4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43` | github.com/deepinsight/insightface, release v0.7, `buffalo_l.zip` | **Chỉ dùng phi thương mại / nghiên cứu** (điều khoản model của InsightFace; dữ liệu WebFace260M/600K cũng chỉ cho nghiên cứu). Mã nguồn InsightFace: MIT |
| Phát hiện mặt + 5 điểm mốc (server) | **YuNet 2023mar** (OpenCV Zoo) | `~/.deepface/weights/face_detection_yunet_2023mar.onnx` (0,2 MB) | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` | github.com/opencv/opencv_zoo, `models/face_detection_yunet` | MIT |
| Chống giả mạo (ảnh in, màn hình) | **MiniFASNetV2** (2.7_80x80) + **MiniFASNetV1SE** (4_0_0_80x80), Silent-Face-Anti-Spoofing | `~/.deepface/weights/2.7_80x80_MiniFASNetV2.pth`, `4_0_0_80x80_MiniFASNetV1SE.pth` (1,8 MB mỗi file) | `a5eb02e1843f19b5386b953cc4c9f011c3f985d0ee2bb9819eea9a142099bec0`, `84ee1d37d96894d5e82de5a57df044ef80a58be2b218b5ed7cdfd875ec2f5990` | github.com/minivision-ai/Silent-Face-Anti-Spoofing (nạp qua DeepFace) | Apache-2.0 |
| OCR CCCD — phát hiện vùng chữ | **CRAFT** (`craft_mlt_25k`) qua EasyOCR 1.7.2 | `~/.EasyOCR/model/craft_mlt_25k.pth` (79,3 MB) | `4a5efbfb48b4081100544e75e1e2b57f8de3d84f213004b14b85fd4b3748db17` | github.com/JaidedAI/EasyOCR | MIT (CRAFT, Clova AI) |
| OCR CCCD — nhận dạng chữ (vi + en) | **latin_g2** của EasyOCR 1.7.2 | `~/.EasyOCR/model/latin_g2.pth` (14,7 MB) | `aaa95be1c4a9cb3496879bed7c520886ce1164f89e026f0c54488394e74e8c55` | github.com/JaidedAI/EasyOCR | Apache-2.0 |
| Liveness trên trình duyệt (478 điểm mốc, 52 hệ số biểu cảm) | MediaPipe **Face Landmarker** float16 v1, thư viện `@mediapipe/tasks-vision` **0.10.14** | `frontend/public/mediapipe/face_landmarker.task` (3,6 MB) | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` | storage.googleapis.com/mediapipe-models/face_landmarker | Apache-2.0 |

Trong báo cáo cần ghi rõ: model so khớp InsightFace **chỉ được phép dùng cho nghiên cứu, phi thương mại**. Đưa hệ thống
vào sử dụng thương mại phải thay model này hoặc mua giấy phép thương mại từ InsightFace.

## 2. Thư viện chạy model

| Thư viện | Phiên bản | Giấy phép |
|---|---|---|
| ONNX Runtime (chạy InsightFace) | 1.31.1 | MIT |
| OpenCV (`opencv-python-headless`, chạy YuNet) | 5.0.0.93 | Apache-2.0 |
| DeepFace (nạp YuNet, MiniFASNet) | 0.0.105 | MIT |
| PyTorch (chạy MiniFASNet, EasyOCR) | 2.15.0 | BSD-3-Clause |
| EasyOCR | 1.7.2 | Apache-2.0 |

## 3. Dữ liệu dùng để chọn ngưỡng

| Dữ liệu | Dùng để | Giấy phép / điều kiện |
|---|---|---|
| **LFW** (Labeled Faces in the Wild), 13.233 ảnh, 5.749 người — Huang et al., 2007 | Cặp người lạ (đo FAR) và cặp cùng người thay thế (proxy, đo FRR tạm thời) | Không kèm giấy phép chính thức; công bố cho mục đích nghiên cứu, cần trích dẫn bài báo gốc. Không phân phối lại kèm dự án |
| CCCD + selfie của người tham gia | Cặp CCCD ↔ selfie thật (đo FRR) | Chỉ dùng ảnh của người đã đồng ý bằng văn bản; không đưa lên Git |

Cách chọn ngưỡng và kết quả: xem [evaluation/THRESHOLDS.md](evaluation/THRESHOLDS.md).
