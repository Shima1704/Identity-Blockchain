---
title: VNChain AI Service
emoji: 🪪
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# VNChain AI service

OCR of the Vietnamese CCCD card, face matching (InsightFace w600k_r50), active liveness and
anti-spoofing, used by the VNChain backend. Every endpoint except `/health` requires the
`X-Internal-Key` header (secret `AI_SERVICE_API_KEY`); the Docker image refuses all requests
when the secret is missing.

The block above configures a Hugging Face Space (Docker SDK). The face model is licensed for
non-commercial research only (see `docs/MODELS.md` in the main repository).
