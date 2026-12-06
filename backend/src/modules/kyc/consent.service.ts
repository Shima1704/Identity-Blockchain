import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { ConsentKind, UserConsent } from '../../database/entities/user-consent.entity';

/**
 * Phiên bản Chính sách quyền riêng tư hiện hành (trùng với frontend/src/constants/policy.ts).
 * Đổi nội dung chính sách thì tăng phiên bản: người dùng phải đồng ý lại trước khi tải ảnh / quét mặt.
 */
export const PRIVACY_POLICY_VERSION = '2026-12-06.2';

export type ConsentStatus = Record<ConsentKind, { granted: boolean; granted_at: Date | null }>;

@Injectable()
export class ConsentService {
  constructor(@InjectRepository(UserConsent) private readonly repo: Repository<UserConsent>) {}

  /** Ghi một lần đồng ý với phiên bản chính sách hiện hành (bỏ qua nếu đã có lần đồng ý còn hiệu lực). */
  async grant(userId: string, kind: ConsentKind): Promise<UserConsent> {
    const active = await this.active(userId, kind);
    if (active) return active;
    return this.repo.save(this.repo.create({ userId, kind, policyVersion: PRIVACY_POLICY_VERSION, withdrawnAt: null }));
  }

  /** Lần đồng ý còn hiệu lực với phiên bản chính sách hiện hành, hoặc null. */
  active(userId: string, kind: ConsentKind): Promise<UserConsent | null> {
    return this.repo.findOne({
      where: { userId, kind, policyVersion: PRIVACY_POLICY_VERSION, withdrawnAt: IsNull() },
      order: { grantedAt: 'DESC' },
    });
  }

  async require(userId: string, kind: ConsentKind.CCCD_IMAGE | ConsentKind.FACE): Promise<void> {
    if (!(await this.active(userId, kind))) {
      throw new ForbiddenException(kind === ConsentKind.FACE
        ? 'Bạn cần đồng ý cho xử lý dữ liệu khuôn mặt trước khi quét khuôn mặt.'
        : 'Bạn cần đồng ý cho xử lý ảnh CCCD trước khi tải ảnh lên.');
    }
  }

  async status(userId: string): Promise<ConsentStatus> {
    const out = {} as ConsentStatus;
    for (const kind of Object.values(ConsentKind)) {
      const c = await this.active(userId, kind);
      out[kind] = { granted: !!c, granted_at: c?.grantedAt ?? null };
    }
    return out;
  }

  /** Đánh dấu rút lại các lần đồng ý xử lý ảnh CCCD và khuôn mặt (mọi phiên bản). */
  async withdrawBiometric(userId: string): Promise<void> {
    for (const kind of [ConsentKind.CCCD_IMAGE, ConsentKind.FACE]) {
      await this.repo.update({ userId, kind, withdrawnAt: IsNull() }, { withdrawnAt: new Date() });
    }
  }
}
