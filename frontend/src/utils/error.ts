/**
 * Lấy thông báo lỗi dễ đọc từ response lỗi của Axios.
 * Xử lý lỗi kiểm tra dữ liệu của NestJS (mảng), thông báo dạng chuỗi, và object.
 */
export function getErrorMessage(err: any, fallback = "Đã xảy ra lỗi. Vui lòng thử lại."): string {
  // Axios bọc response trong err.response.data
  const data = err?.response?.data;
  if (!data) return err?.message || fallback;

  // NestJS đôi khi bọc message trong một object message khác
  const msg = data?.message?.message ?? data?.message ?? data?.error;

  if (!msg) return fallback;
  if (typeof msg === "string") return msg;
  if (Array.isArray(msg)) {
    const first = msg[0];
    if (typeof first === "string") return first;
    if (first?.constraints) return Object.values(first.constraints as Record<string, string>)[0];
    return JSON.stringify(first);
  }
  if (typeof msg === "object") {
    // Object lồng nhau — lấy trường message nếu có
    const inner = (msg as any).message;
    if (typeof inner === "string") return inner;
    return JSON.stringify(msg);
  }
  return String(msg);
}
