import { timingSafeEqual, createHash } from 'crypto';
import { isIP } from 'net';
import type { NextFunction, Request, Response } from 'express';

export const CLIENT_IP_HEADER = 'x-vnchain-client-ip';
export const PROXY_KEY_HEADER = 'x-vnchain-proxy-key';

const digest = (v: string) => createHash('sha256').update(v).digest();

/**
 * Request do proxy của frontend (Vercel) chuyển tiếp đến backend từ địa chỉ của Vercel, và
 * lớp biên của máy chủ (Railway) thay X-Forwarded-For bằng địa chỉ đó. Vì vậy proxy gửi
 * địa chỉ của người truy cập trong header riêng, kèm khoá bí mật chung: chỉ khi đó nó mới được dùng làm req.ip
 * (nhật ký hoạt động, giới hạn tốc độ, phiên đăng nhập). Ai khác gửi các header này đều bị bỏ qua.
 */
export function clientIpFromProxy(secret: string) {
  const expected = digest(secret);
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.headers[PROXY_KEY_HEADER];
    const ip = req.headers[CLIENT_IP_HEADER];
    delete req.headers[PROXY_KEY_HEADER];
    delete req.headers[CLIENT_IP_HEADER];
    if (typeof key === 'string' && typeof ip === 'string') {
      const addr = ip.trim();
      if (isIP(addr) && timingSafeEqual(digest(key), expected)) {
        Object.defineProperty(req, 'ip', { value: addr, configurable: true, enumerable: true });
      }
    }
    next();
  };
}
