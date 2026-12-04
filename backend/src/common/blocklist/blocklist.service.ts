import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { BlockedIdentity } from '../../database/entities/blocked-identity.entity';
import { AnchorHasher } from '../anchor-hash';

export interface BlockInput {
  email?: string | null;
  phone?: string | null;
  /** Already hashed CCCD (as stored on the identity), or null. */
  cccdHash?: string | null;
  label: string;
  reason: string;
  by: string;
}

const MESSAGE = {
  email: 'Email này thuộc một tài khoản đã bị quản trị viên xoá và không được phép đăng ký lại. Vui lòng liên hệ quản trị viên.',
  phone: 'Số điện thoại này thuộc một tài khoản đã bị quản trị viên xoá và không được phép đăng ký lại. Vui lòng liên hệ quản trị viên.',
  cccd: 'Số CCCD này thuộc một tài khoản đã bị quản trị viên xoá và không được phép đăng ký lại. Vui lòng liên hệ quản trị viên.',
} as const;

/**
 * Accounts deleted with "do not allow to register again": their email, phone and CCCD cannot be
 * used to register, to change contact details, or to complete identity verification, until the
 * administrator lifts the block. Values are compared through keyed hashes only.
 */
@Injectable()
export class BlocklistService {
  private _hasher?: AnchorHasher;

  constructor(
    @InjectRepository(BlockedIdentity) private readonly repo: Repository<BlockedIdentity>,
    private readonly config: ConfigService,
  ) {}

  private get hasher(): AnchorHasher {
    return (this._hasher ??= AnchorHasher.fromConfig(
      this.config.get<string>('anchorHashKey'), this.config.get<string>('aes.secretKey') ?? '',
    ));
  }

  emailHash(email: string): string {
    return this.hasher.mac(`blocked-email|${email.trim().toLowerCase()}`);
  }

  phoneHash(phone: string): string {
    return this.hasher.mac(`blocked-phone|${phone.trim()}`);
  }

  /** Both hash versions a CCCD may have been stored with. */
  private cccdHashes(cccdNumber: string): string[] {
    return [this.hasher.cccdHash(cccdNumber), this.hasher.cccdHash(cccdNumber, 1)];
  }

  async block(b: BlockInput): Promise<BlockedIdentity> {
    return this.repo.save(this.repo.create({
      emailHash: b.email ? this.emailHash(b.email) : null,
      phoneHash: b.phone ? this.phoneHash(b.phone) : null,
      cccdHash: b.cccdHash || null,
      label: b.label.slice(0, 150),
      reason: b.reason.slice(0, 300),
      createdBy: b.by.slice(0, 50),
    }));
  }

  /** Throws 403 if any of the given values belongs to an active block. */
  async assertAllowed(v: { email?: string | null; phone?: string | null; cccdNumber?: string | null }) {
    const active = { liftedAt: IsNull() };
    if (v.email && (await this.repo.exists({ where: { ...active, emailHash: this.emailHash(v.email) } }))) {
      throw new ForbiddenException(MESSAGE.email);
    }
    if (v.phone && (await this.repo.exists({ where: { ...active, phoneHash: this.phoneHash(v.phone) } }))) {
      throw new ForbiddenException(MESSAGE.phone);
    }
    if (v.cccdNumber) {
      for (const cccdHash of this.cccdHashes(v.cccdNumber)) {
        if (await this.repo.exists({ where: { ...active, cccdHash } })) throw new ForbiddenException(MESSAGE.cccd);
      }
    }
  }

  async list(includeLifted = false) {
    return this.repo.find({
      where: includeLifted ? {} : { liftedAt: IsNull() },
      order: { createdAt: 'DESC' },
      take: 200,
      select: ['id', 'label', 'reason', 'createdBy', 'createdAt', 'liftedAt', 'liftedBy'],
    });
  }

  async lift(id: string, by: string): Promise<BlockedIdentity> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy mục bị chặn');
    if (row.liftedAt) return row;
    row.liftedAt = new Date();
    row.liftedBy = by.slice(0, 50);
    return this.repo.save(row);
  }
}
