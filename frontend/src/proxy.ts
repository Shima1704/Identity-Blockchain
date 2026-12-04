import { NextResponse, type NextRequest } from "next/server";

/**
 * Chuyển tiếp /api/* tới backend kèm địa chỉ của người truy cập. Backend thấy request đến từ
 * máy chủ này, nên địa chỉ được gửi trong một header ký bằng PROXY_SHARED_SECRET (đặt cùng
 * giá trị ở frontend và backend). Không có khoá thì request được chuyển tiếp nguyên vẹn.
 */
const BACKEND_URL = (process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000").replace(/\/+$/, "");

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  // Không bao giờ chuyển tiếp giá trị do người truy cập tự đặt vào.
  headers.delete("x-vnchain-client-ip");
  headers.delete("x-vnchain-proxy-key");

  const secret = process.env.PROXY_SHARED_SECRET;
  // Trên Vercel, x-forwarded-for do nền tảng đặt: phần tử đầu tiên là người truy cập.
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip");
  if (secret && ip) {
    headers.set("x-vnchain-client-ip", ip);
    headers.set("x-vnchain-proxy-key", secret);
  }

  const target = new URL(request.nextUrl.pathname + request.nextUrl.search, BACKEND_URL);
  return NextResponse.rewrite(target, { request: { headers } });
}

export const config = { matcher: "/api/:path*" };
