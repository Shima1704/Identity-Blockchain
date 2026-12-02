import { NextResponse, type NextRequest } from "next/server";

/**
 * Forwards /api/* to the backend with the visitor's address. The backend sees requests coming from
 * this server, so the address travels in a header signed with PROXY_SHARED_SECRET (set the same
 * value on the frontend and the backend). Without the secret the request is forwarded unchanged.
 */
const BACKEND_URL = (process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000").replace(/\/+$/, "");

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  // Never pass on values a visitor put there themselves.
  headers.delete("x-vnchain-client-ip");
  headers.delete("x-vnchain-proxy-key");

  const secret = process.env.PROXY_SHARED_SECRET;
  // On Vercel, x-forwarded-for is set by the platform: its first entry is the visitor.
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip");
  if (secret && ip) {
    headers.set("x-vnchain-client-ip", ip);
    headers.set("x-vnchain-proxy-key", secret);
  }

  const target = new URL(request.nextUrl.pathname + request.nextUrl.search, BACKEND_URL);
  return NextResponse.rewrite(target, { request: { headers } });
}

export const config = { matcher: "/api/:path*" };
