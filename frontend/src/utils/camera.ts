/**
 * Mở camera bền hơn trên điện thoại và báo đúng nguyên nhân khi không mở được.
 *
 * Một số điện thoại từ chối cấu hình có độ phân giải (OverconstrainedError) hoặc báo camera đang bận
 * (NotReadableError) dù đã cấp quyền; khi đó thử lần lượt các cấu hình đơn giản hơn trước khi báo lỗi.
 */

export type Facing = "user" | "environment";

/** Các cấu hình thử lần lượt: từ có độ phân giải mong muốn đến "camera bất kỳ". */
export function cameraConstraints(facing: Facing, attempt: number, width: number, height: number): MediaTrackConstraints | boolean {
  if (attempt <= 0) return { facingMode: facing, width: { ideal: width }, height: { ideal: height } };
  if (attempt === 1) return { facingMode: facing };
  return true;
}

export const MAX_CAMERA_ATTEMPT = 2;

/** Lỗi đáng thử lại với cấu hình đơn giản hơn (không phải do người dùng từ chối quyền). */
export function shouldRetryCamera(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? "";
  return ["OverconstrainedError", "ConstraintNotSatisfiedError", "NotReadableError", "TrackStartError", "AbortError", "NotFoundError"].includes(name);
}

/** Trình duyệt nhúng trong Zalo / Facebook / Messenger / Instagram / TikTok thường chặn camera. */
function inAppBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/Zalo/i.test(ua)) return "Zalo";
  if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return "Facebook/Messenger";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/musical_ly|TikTok|BytedanceWebview/i.test(ua)) return "TikTok";
  return null;
}

/** Thông báo dễ hiểu kèm cách khắc phục, theo loại lỗi trình duyệt trả về. */
export function describeCameraError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? (typeof err === "string" ? err : "");
  const app = inAppBrowser();
  if (app) {
    return `Trình duyệt trong ứng dụng ${app} thường chặn camera. Hãy bấm ⋮ hoặc ⋯ rồi chọn "Mở bằng trình duyệt" (Chrome/Safari) và thử lại.`;
  }
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Camera chỉ hoạt động trên trang https. Hãy mở trang bằng địa chỉ https://.";
  }
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Trình duyệt đang chặn camera cho trang này. Bấm biểu tượng bên trái địa chỉ web → Quyền (Permissions) → Camera → Cho phép, rồi bấm Thử lại. Nếu vẫn lỗi, kiểm tra Cài đặt điện thoại → Ứng dụng → Chrome → Quyền → Camera.";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "Camera đang được ứng dụng khác sử dụng (Zalo, Messenger, ứng dụng Camera, cuộc gọi video…). Hãy đóng ứng dụng đó rồi bấm Thử lại.";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "Không tìm thấy camera phù hợp trên thiết bị này. Hãy thử lại hoặc dùng thiết bị khác.";
    default:
      return "Không mở được camera. Hãy bấm Thử lại; nếu vẫn lỗi, tải lại trang hoặc mở bằng Chrome/Safari.";
  }
}

/** Mã lỗi ngắn để hiển thị (giúp hỗ trợ khi người dùng chụp màn hình gửi lại). */
export function cameraErrorCode(err: unknown): string {
  return (err as { name?: string } | null)?.name || String(err ?? "Unknown").slice(0, 40);
}
