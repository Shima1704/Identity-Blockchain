/**
 * Kiểm tra nhanh độ sáng ảnh CCCD ngay trên trình duyệt, trước khi gửi lên máy chủ.
 *
 * Chỉ đo vùng giữa khung hình (nơi đặt thẻ). Máy chủ AI vẫn kiểm tra đầy đủ (độ nét, loá, kích thước thẻ);
 * phần này giúp người dùng biết ngay ảnh quá tối / cháy sáng mà không phải chờ tải lên và nhận dạng.
 */

// Cùng ngưỡng với ai-services/cccd_ocr/quality.py (thang xám 0–255), nới nhẹ vì vùng giữa có thể lẫn nền.
const MIN_BRIGHTNESS = 45;
const MAX_BRIGHTNESS = 240;
const MIN_CONTRAST = 8;

export type LightIssue = "too_dark" | "overexposed" | null;

export const LIGHT_MESSAGES: Record<Exclude<LightIssue, null>, string> = {
  too_dark: "Ảnh quá tối. Vui lòng chụp lại ở nơi đủ sáng (bật đèn hoặc ra gần cửa sổ).",
  overexposed: "Ảnh bị cháy sáng. Vui lòng chụp lại, tránh để đèn hoặc nắng chiếu thẳng vào thẻ.",
};

export interface LightReport {
  brightness: number;
  contrast: number;
  issue: LightIssue;
}

/** Đo độ sáng trung bình và độ tương phản vùng giữa của một ảnh / khung hình video. */
export function measureLight(source: CanvasImageSource, width: number, height: number): LightReport | null {
  if (!width || !height) return null;
  const w = 160;
  const h = Math.max(1, Math.round((height / width) * w));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  // Vùng giữa (60% × 50%) — tương ứng khung "Căn CCCD vào đây".
  const x0 = Math.round(w * 0.2), y0 = Math.round(h * 0.25);
  const { data } = ctx.getImageData(x0, y0, Math.round(w * 0.6), Math.round(h * 0.5));
  let sum = 0, sumSq = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += y;
    sumSq += y * y;
  }
  const brightness = sum / n;
  const contrast = Math.sqrt(Math.max(0, sumSq / n - brightness * brightness));
  let issue: LightIssue = null;
  if (brightness < MIN_BRIGHTNESS || (brightness < 100 && contrast < MIN_CONTRAST)) issue = "too_dark";
  else if (brightness > MAX_BRIGHTNESS) issue = "overexposed";
  return { brightness, contrast, issue };
}

/** Kiểm tra một ảnh (data URL); trả về thông báo chụp lại, hoặc null nếu ảnh đủ sáng / không đo được. */
export function checkImageLight(dataUrl: string): Promise<string | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const report = measureLight(img, img.naturalWidth, img.naturalHeight);
      resolve(report?.issue ? LIGHT_MESSAGES[report.issue] : null);
    };
    img.onerror = () => resolve(null);   // không giải mã được thì để máy chủ xử lý
    img.src = dataUrl;
  });
}
