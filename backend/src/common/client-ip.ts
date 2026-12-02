import { timingSafeEqual, createHash } from 'crypto';
import { isIP } from 'net';
import type { NextFunction, Request, Response } from 'express';

export const CLIENT_IP_HEADER = 'x-vnchain-client-ip';
export const PROXY_KEY_HEADER = 'x-vnchain-proxy-key';

const digest = (v: string) => createHash('sha256').update(v).digest();

/**
 * Requests forwarded by the frontend's proxy (Vercel) reach the backend from Vercel's address, and
 * the hosting edge (Railway) replaces X-Forwarded-For with that address. The proxy therefore sends
 * the visitor's address in its own header, with a shared secret: only then is it used as req.ip
 * (activity log, rate limits, sessions). Anyone else sending these headers is ignored.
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
