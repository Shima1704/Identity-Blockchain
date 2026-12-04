import axios from "axios";

/**
 * Phiên đăng nhập: access token sống ngắn (15 phút, do trang giữ) cùng refresh token trong
 * cookie HttpOnly mà script trên trang không đọc được. Khi API trả 401, trang xin access token mới
 * một lần rồi gửi lại request; chỉ khi việc đó thất bại người dùng mới bị đăng xuất.
 *
 * Mọi request đi tới đường dẫn /api của chính trang này (next.config.js chuyển tiếp tới backend), nên
 * cookie là cookie bên thứ nhất và các trình duyệt chặn cookie bên thứ ba vẫn giữ được phiên.
 */
export const API_BASE = "";

/**
 * Tải file lên thì bỏ qua proxy (proxy từ chối body vài MB) và đi thẳng tới backend.
 * Chúng chỉ xác thực bằng access token, nên không cần cookie.
 */
export const DIRECT_API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/+$/, "");

type Store = { get: () => string | null; set: (data: any) => void };

/**
 * Trả về một hàm lấy access token mới (hoặc null khi phiên đã kết thúc).
 * Các lời gọi đồng thời dùng chung một request, và các tab của cùng trình duyệt lần lượt chờ nhau (Web Locks), để
 * refresh token dùng một lần không bao giờ bị gửi hai lần cùng lúc.
 */
export function createRefresher(path: string, store: Store) {
  let inflight: Promise<string | null> | null = null;

  const exchange = async (stale: string | null): Promise<string | null> => {
    // Có thể tab khác đã làm mới trong lúc tab này chờ khoá.
    const current = store.get();
    if (current && current !== stale) return current;
    try {
      const { data } = await axios.post(`${API_BASE}${path}`, null, { timeout: 15_000, withCredentials: true });
      store.set(data);
      return data.access_token as string;
    } catch {
      // Tab thua trong lần làm mới đồng thời vẫn tìm được token của tab thắng.
      const after = store.get();
      return after && after !== stale ? after : null;
    }
  };

  return (stale: string | null): Promise<string | null> => {
    if (!inflight) {
      const locks = typeof navigator !== "undefined" ? (navigator as any).locks : undefined;
      const run = locks?.request
        ? (locks.request(`vnchain-refresh:${path}`, () => exchange(stale)) as Promise<string | null>)
        : exchange(stale);
      inflight = run.finally(() => { inflight = null; });
    }
    return inflight;
  };
}

/** Gửi lại một lần request bị lỗi 401, với access token mới. */
export function shouldRetry(err: any): boolean {
  return err?.response?.status === 401 && err.config && !err.config.__retried;
}
