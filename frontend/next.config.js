/**
 * Trình duyệt chỉ nói chuyện với chính trang này: /api/* được chuyển tiếp tới backend. Cookie đăng nhập
 * (refresh token HttpOnly) vì vậy là cookie bên thứ nhất, loại mà các trình duyệt chặn cookie bên thứ ba
 * (Safari, Chrome ẩn danh) vẫn chấp nhận.
 *
 * BACKEND_URL (hoặc NEXT_PUBLIC_API_URL cũ) cho biết backend ở đâu; được đọc lúc build.
 */
const BACKEND_URL = (
  process.env.BACKEND_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:3000"
).replace(/\/+$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
};

module.exports = nextConfig;
