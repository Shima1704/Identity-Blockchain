import cv2
import numpy as np
from fastapi import HTTPException, UploadFile

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_SIDE = 1600


async def read_image(file: UploadFile) -> np.ndarray:
    """Giải mã ảnh tải lên trong bộ nhớ (BGR). Ảnh tải lên không bao giờ được ghi xuống đĩa."""
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"Ảnh '{file.filename}' vượt quá 10MB")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=422, detail=f"Không đọc được ảnh '{file.filename}'")
    return limit_size(img)


def limit_size(img: np.ndarray, max_side: int = MAX_SIDE) -> np.ndarray:
    h, w = img.shape[:2]
    scale = max_side / max(h, w)
    if scale >= 1:
        return img
    return cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
