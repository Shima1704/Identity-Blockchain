---
title: VNChain AI Service
emoji: 🪪
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# Dịch vụ AI của VNChain

OCR thẻ CCCD, so khớp khuôn mặt (InsightFace w600k_r50), kiểm tra người thật chủ động và chống giả mạo, phục vụ
backend VNChain. Mọi endpoint trừ `/health` đều cần header `X-Internal-Key` (khoá bí mật `AI_SERVICE_API_KEY`);
Docker image từ chối mọi request khi thiếu khoá.

Khối cấu hình ở đầu file dành cho Hugging Face Space (Docker SDK). Model khuôn mặt chỉ được dùng cho nghiên cứu phi
thương mại (xem `docs/MODELS.md` trong repo chính). Kiến trúc và cách vận hành: `docs/FACE_RECOGNITION.md`.
