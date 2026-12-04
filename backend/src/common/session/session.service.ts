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
  /** Chỉ các request dưới đường dẫn này mới mang cookie. */
  path: string;
  /** Một refresh token sống được chừng này nếu không được dùng... */
  idleMs: number;
  /** ...và phiên kết thúc sau mốc này, dù được làm mới bao nhiêu lần. */
  maxMs: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Token được gửi lại trong khoảng này là một lần làm mới đồng thời, không phải bản bị đánh cắp. */
const REUSE_GRACE_MS = 20_000;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export interface RotateResult {
  subjectId: string;
  fingerprint: string | null;
}

/**
 * Refresh token (sống lâu, cookie HttpOnly) đứng sau access token sống ngắn (JWT, 15 phút).
 * Script trên trang không đọc được cookie, nên XSS không đánh cắp được phiên; access token
 * mà script đọc được thì hết hạn nhanh. Token chỉ dùng một lần: mỗi lần làm mới thay token mới, và token
 * bị gửi hai lần (bản bị đánh cắp) làm kết thúc cả phiên. Phiên có thể bị kết thúc từ máy chủ
 * (đăng xuất, đổi mật khẩu, tài khoản bị vô hiệu hoá hoặc xoá), điều mà JWT thuần không làm được.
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

  /** Bắt đầu phiên mới và đặt refresh token của nó vào cookie của response. */
  async open(kind: SessionKind, subjectId: string, req: Request, res: Response, fingerprint: string | null = null) {
    const k = this.kind(kind);
    const now = Date.now();
    const token = await this.store(kind, subjectId, randomUUID(), new Date(now + k.maxMs), fingerprint, req);
    this.setCookie(kind, res, token, Math.min(k.idleMs, k.maxMs));
  }

  /**
   * Đổi refresh token trong request lấy token mới. Trả về chủ của phiên,
   * hoặc null khi không có phiên hợp lệ (khi đó cookie bị xoá).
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
      // Vừa được đổi một lúc trước: hai tab làm mới cùng lúc và tab kia thắng. Response của nó
      // đã thay cookie, nên từ chối request này mà không đụng tới phiên.
      if (now.getTime() - row.usedAt.getTime() < REUSE_GRACE_MS) return null;
      // Đã được đổi từ trước: đây là bản sao. Kết thúc phiên ở mọi nơi đang dùng.
      await this.revokeFamily(row.familyId);
      this.logger.warn(`Refresh token reuse for ${kind}=${row.subjectId}: session revoked`);
      this.clearCookie(kind, res);
      return null;
    }
    // Chỉ đánh dấu đã dùng nếu chưa ai làm trong lúc đó (hai tab làm mới cùng lúc).
    const claimed = await this.repo.update({ id: row.id, usedAt: IsNull() }, { usedAt: now });
    if (!claimed.affected) return null;   // thua cùng cuộc đua đó; cookie của bên thắng được giữ
    const k = this.kind(kind);
    const expires = new Date(Math.min(now.getTime() + k.idleMs, row.familyExpiresAt.getTime()));
    const token = await this.store(kind, row.subjectId, row.familyId, row.familyExpiresAt, row.fingerprint, req, expires);
    this.setCookie(kind, res, token, expires.getTime() - now.getTime());
    return { subjectId: row.subjectId, fingerprint: row.fingerprint };
  }

  /** Đăng xuất trình duyệt này: kết thúc phiên của cookie trong request. */
  async close(kind: SessionKind, req: Request, res: Response) {
    const raw = this.readCookie(kind, req);
    if (raw) {
      const row = await this.repo.findOne({ where: { tokenHash: sha256(raw), subjectType: kind } });
      if (row) await this.revokeFamily(row.familyId);
    }
    this.clearCookie(kind, res);
  }

  /** Kết thúc mọi phiên của một tài khoản (đổi mật khẩu, tài khoản bị vô hiệu hoá). */
  async revokeAll(kind: SessionKind, subjectId: string) {
    await this.repo.update({ subjectType: kind, subjectId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /** Xoá mọi dòng phiên của một tài khoản (tài khoản bị xoá). */
  async deleteAll(kind: SessionKind, subjectId: string) {
    await this.repo.delete({ subjectType: kind, subjectId });
  }

  /** Dọn dẹp: các dòng có phiên đã kết thúc hơn một ngày. */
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

  /* ── Cookie ──────────────────────────────────────────────────────────── */

  private get secure(): boolean {
    return this.config.get<string>('nodeEnv') === 'production';
  }

  private setCookie(kind: SessionKind, res: Response, token: string, maxAgeMs: number) {
    const k = this.kind(kind);
    // Frontend gọi API qua chính tên miền của nó (rewrite của Next.js), nên đây là
    // cookie bên thứ nhất: SameSite=Strict hoạt động và không trình duyệt nào chặn nó như cookie bên thứ ba.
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

/** Dấu vân tay của một thông tin đăng nhập (ví dụ ADMIN_PASSWORD_HASH): phiên kết thúc khi nó thay đổi. */
export function credentialFingerprint(value: string): string {
  return sha256(`vnchain-session|${value}`).slice(0, 32);
}
