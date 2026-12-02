/**
 * The browser talks only to this site: /api/* is forwarded to the backend. Sign-in cookies
 * (HttpOnly refresh tokens) are therefore first-party, which browsers that block third-party
 * cookies (Safari, Chrome incognito) accept.
 *
 * BACKEND_URL (or the older NEXT_PUBLIC_API_URL) sets where the backend is; read at build time.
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
