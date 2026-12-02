# VNChain AI service (OCR CCCD, face match, liveness) — production image.
# Works on a Hugging Face Space (Docker SDK, port 7860, user 1000), Railway, Render or any Docker host.
FROM python:3.14-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
        libglib2.0-0 libgl1 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces run the container as uid 1000.
RUN useradd -m -u 1000 app
USER app
ENV HOME=/home/app \
    PATH=/home/app/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    REQUIRE_API_KEY=1 \
    FACE_MODEL_PATH=/home/app/models/w600k_r50.onnx
WORKDIR /home/app/service

# CPU-only PyTorch (EasyOCR): much smaller than the default CUDA build.
COPY --chown=app requirements.txt .
RUN pip install --no-cache-dir --user --extra-index-url https://download.pytorch.org/whl/cpu \
        $(grep -vE '^(#|$|pytest|httpx)' requirements.txt)

COPY --chown=app . .

# Download every model at build time (InsightFace w600k_r50, YuNet, MiniFASNet, EasyOCR vi/en),
# so the service is ready seconds after it starts and never downloads at request time.
RUN python -c "import face_recognition as fr, cccd_ocr; fr.warm_up(); cccd_ocr.get_ocr_engine()"

EXPOSE 7860
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT}"]
