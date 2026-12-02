import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { IsNull, LessThan, Repository } from 'typeorm';
import { RefreshToken } from '../../database/entities/refresh-token.entity';

export type SessionKind = 'user' | 'staff';

interface KindConfig {
  cookie: string;
  /** Only requests under this path carry the cookie. */
  path: string;
  /** A refresh token lives this long without being used... */
  idleMs: number;
  /** ...and the session ends after this, however often it is refreshed. */
  maxMs: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A token presented again within this window is a concurrent refresh, not a stolen copy. */
const REUSE_GRACE_MS = 20_000;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export interface RotateResult {
  subjectId: string;
  fingerprint: string | null;
}

/**
 * Refresh tokens (long-lived, HttpOnly cookie) behind short-lived access tokens (JWT, 15 min).
 * The cookie cannot be read by page scripts, so an XSS cannot steal the session; the access token
 * it can read expires quickly. Tokens are single-use: each refresh replaces the token, and a token
 * presented twice (a stolen copy) ends the whole session. Sessions can be ended on the server
 * (sign-out, password change, account disabled or deleted), which plain JWTs cannot.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @InjectRepository(RefreshToken) private readonly repo: Repository<RefreshToken>,
    private readonly config: ConfigService,
  ) {}

  private kind(kind: SessionKind): KindConfig {
    return kind === 'user'
      ? { cookie: 'vn_rt', path: '/api/auth', idleMs: 7 * DAY, maxMs: 30 * DAY }
      : { cookie: 'vn_srt', path: '/api/admin', idleMs: 12 * HOUR, maxMs: 12 * HOUR };
  }

  /** Starts a new session and puts its refresh token in the response cookie. */
  async open(kind: SessionKind, subjectId: string, req: Request, res: Response, fingerprint: string | null = null) {
    const k = this.kind(kind);
    const now = Date.now();
    const token = await this.store(kind, subjectId, randomUUID(), new Date(now + k.maxMs), fingerprint, req);
    this.setCookie(kind, res, token, Math.min(k.idleMs, k.maxMs));
  }

  /**
   * Exchanges the refresh token in the request for a new one. Returns who the session belongs to,
   * or null when there is no valid session (the cookie is then cleared).
   */
  async rotate(kind: SessionKind, req: Request, res: Response): Promise<RotateResult | null> {
    const raw = this.readCookie(kind, req);
    if (!raw) return null;
    const row = await this.repo.findOne({ where: { tokenHash: sha256(raw), subjectType: kind } });
    const now = new Date();
    if (!row || row.revokedAt || row.expiresAt <= now || row.familyExpiresAt <= now) {
      this.clearCookie(kind, res);
      return null;
    }
    if (row.usedAt) {
      // Exchanged a moment ago: two tabs refreshed at once and the other one won. Its response
      // already replaced the cookie, so refuse this request without touching the session.
      if (now.getTime() - row.usedAt.getTime() < REUSE_GRACE_MS) return null;
      // Exchanged earlier: this is a copy. End the session everywhere it is used.
      await this.revokeFamily(row.familyId);
      this.logger.warn(`Refresh token reuse for ${kind}=${row.subjectId}: session revoked`);
      this.clearCookie(kind, res);
      return null;
    }
    // Mark used only if nobody else did in the meantime (two tabs refreshing at once).
    const claimed = await this.repo.update({ id: row.id, usedAt: IsNull() }, { usedAt: now });
    if (!claimed.affected) return null;   // lost the same race; the winner's cookie stays
    const k = this.kind(kind);
    const expires = new Date(Math.min(now.getTime() + k.idleMs, row.familyExpiresAt.getTime()));
    const token = await this.store(kind, row.subjectId, row.familyId, row.familyExpiresAt, row.fingerprint, req, expires);
    this.setCookie(kind, res, token, expires.getTime() - now.getTime());
    return { subjectId: row.subjectId, fingerprint: row.fingerprint };
  }

  /** Signs out this browser: ends the session of the cookie in the request. */
  async close(kind: SessionKind, req: Request, res: Response) {
    const raw = this.readCookie(kind, req);
    if (raw) {
      const row = await this.repo.findOne({ where: { tokenHash: sha256(raw), subjectType: kind } });
      if (row) await this.revokeFamily(row.familyId);
    }
    this.clearCookie(kind, res);
  }

  /** Ends every session of an account (password changed, account disabled). */
  async revokeAll(kind: SessionKind, subjectId: string) {
    await this.repo.update({ subjectType: kind, subjectId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /** Removes every session row of an account (account deleted). */
  async deleteAll(kind: SessionKind, subjectId: string) {
    await this.repo.delete({ subjectType: kind, subjectId });
  }

  /** Housekeeping: rows whose session ended more than a day ago. */
  async purgeExpired() {
    const r = await this.repo.delete({ familyExpiresAt: LessThan(new Date(Date.now() - DAY)) });
    return r.affected ?? 0;
  }

  private async revokeFamily(familyId: string) {
    await this.repo.update({ familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  private async store(
    kind: SessionKind, subjectId: string, familyId: string, familyExpiresAt: Date,
    fingerprint: string | null, req: Request, expiresAt?: Date,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const k = this.kind(kind);
    await this.repo.save(this.repo.create({
      subjectType: kind, subjectId, familyId, tokenHash: sha256(token), fingerprint,
      expiresAt: expiresAt ?? new Date(Math.min(Date.now() + k.idleMs, familyExpiresAt.getTime())),
      familyExpiresAt,
      ip: (req.ip ?? '').slice(0, 64) || null,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200) || null,
    }));
    return token;
  }

  /* ── Cookies ─────────────────────────────────────────────────────────── */

  private get secure(): boolean {
    return this.config.get<string>('nodeEnv') === 'production';
  }

  private setCookie(kind: SessionKind, res: Response, token: string, maxAgeMs: number) {
    const k = this.kind(kind);
    // The frontend reaches the API through its own domain (Next.js rewrite), so this is a
    // first-party cookie: SameSite=Strict works and no browser blocks it as a third-party cookie.
    res.cookie(k.cookie, token, {
      httpOnly: true, secure: this.secure, sameSite: 'strict', path: k.path, maxAge: Math.max(0, maxAgeMs),
    });
  }

  private clearCookie(kind: SessionKind, res: Response) {
    const k = this.kind(kind);
    res.clearCookie(k.cookie, { httpOnly: true, secure: this.secure, sameSite: 'strict', path: k.path });
  }

  private readCookie(kind: SessionKind, req: Request): string | null {
    const name = this.kind(kind).cookie;
    const header = req.headers.cookie ?? '';
    for (const part of header.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) {
        const value = decodeURIComponent(part.slice(i + 1).trim());
        return /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : null;
      }
    }
    return null;
  }
}

/** Fingerprint of a credential (e.g. ADMIN_PASSWORD_HASH): sessions end when it changes. */
export function credentialFingerprint(value: string): string {
  return sha256(`vnchain-session|${value}`).slice(0, 32);
}
