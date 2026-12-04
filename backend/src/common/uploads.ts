import * as fs from 'fs';
import * as path from 'path';

/**
 * Thư mục gốc của file đã lưu (ảnh CCCD, ảnh thẻ/khuôn mặt đã mã hoá). Mặc định là src/uploads;
 * trên máy chủ bị xoá hệ thống file sau mỗi lần deploy (Railway, Render…) hãy trỏ UPLOAD_DIR tới một
 * volume lâu dài, ví dụ /data/uploads. Đọc lại ở mỗi lần gọi để dùng giá trị trong .env.
 */
export function uploadsDir(...parts: string[]): string {
  return path.join(process.env.UPLOAD_DIR || path.join(process.cwd(), 'src', 'uploads'), ...parts);
}

/** Giống uploadsDir, nhưng tạo thư mục nếu cần. */
export function ensureUploadsDir(...parts: string[]): string {
  const dir = uploadsDir(...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
