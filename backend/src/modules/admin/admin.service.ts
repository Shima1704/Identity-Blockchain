import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Repository, SelectQueryBuilder } from 'typeorm';

import { AnchorHasher } from '../../common/anchor-hash';
import { normalizePhone } from '../../common/credentials';
import { CryptoUtil } from '../../common/crypto.util';
import { uploadsDir } from '../../common/uploads';
import { PROVINCES, PROVINCE_BY_CODE } from '../../common/provinces';
import { BlockchainService, OnChainKycStatus } from '../../blockchain/blockchain.service';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { Identity, KycStatus, ReviewStatus } from '../../database/entities/identity.entity';
import { StaffRole } from '../../database/entities/staff-account.entity';
import { User } from '../../database/entities/user.entity';
import { IntegrityIssuesQueryDto, ProvinceQueryDto, ReviewDecisionDto, UserListQueryDto } from './admin.dto';
import { AuditService, escapeLike } from '../integrity/audit.service';
import { IntegrityService } from '../integrity/integrity.service';
import { SessionService } from '../../common/session/session.service';
import { BlocklistService } from '../../common/blocklist/blocklist.service';
import { MailService } from '../../common/mail.service';
import { Paginated, paginate } from './pagination';
import { StaffPrincipal } from './staff-auth';

/** Ảnh thẻ đã mã hoá (do KycService ghi); nhân viên xem thẻ VNChain, không bao giờ xem ảnh CCCD của công dân. */
const photoDir = () => uploadsDir('photos');
const PHOTO_NAME = /^[0-9a-f-]{36}\.enc$/;
/** Tên mà ứng dụng đặt cho file đã lưu (uuid + phần mở rộng): ngoài ra không xoá file nào khác. */
const SAFE_FILE = /^[0-9a-f-]{36}\.(enc|jpe?g|png)$/i;
const OUT_OF_SCOPE = 'Người dùng này không thuộc tỉnh/thành bạn phụ trách';

export interface UserRow {
  id: string;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  isActive: boolean;
  isLocked: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  kycStep: string;
  kycStatus: string;
  reviewStatus: string;
  reviewReasons: string[] | null;
  provinceCode: string | null;
  integrityStatus: string | null;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  private hasher?: AnchorHasher;

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Identity) private readonly identityRepo: Repository<Identity>,
    private readonly config: ConfigService,
    private readonly blockchain: BlockchainService,
    private readonly audit: AuditService,
    private readonly integrity: IntegrityService,
    private readonly sessions: SessionService,
    private readonly blocklist: BlocklistService,
    private readonly mail: MailService,
  ) {}

  private get aesKey(): string {
    return this.config.get<string>('aes.secretKey') ?? '';
  }

  private get anchorHasher(): AnchorHasher {
    return (this.hasher ??= AnchorHasher.fromConfig(this.config.get<string>('anchorHashKey'), this.aesKey));
  }

  /* ── Phạm vi tỉnh ────────────────────────────────────────────────────── */

  /** null: mọi tỉnh (quản trị viên); nếu không thì các tỉnh của người quản lý (có thể không có tỉnh nào). */
  private scope(staff: StaffPrincipal): string[] | null {
    return staff.role === StaffRole.ADMIN ? null : staff.provinces ?? [];
  }

  /** Giới hạn một truy vấn có join identities với bí danh "i" vào các tỉnh của nhân viên. */
  private applyScope<T extends object>(qb: SelectQueryBuilder<T>, staff: StaffPrincipal) {
    const scope = this.scope(staff);
    if (scope === null) return;
    if (!scope.length) qb.andWhere('1 = 0');
    else qb.andWhere('i.province_code IN (:...scope)', { scope });
  }

  private assertInScope(staff: StaffPrincipal, identity: Identity | null) {
    const scope = this.scope(staff);
    if (scope !== null && (!identity?.provinceCode || !scope.includes(identity.provinceCode))) {
      throw new ForbiddenException(OUT_OF_SCOPE);
    }
  }

  /** Nạp một người dùng và hồ sơ định danh, từ chối người dùng ngoài các tỉnh của nhân viên. */
  private async load(staff: StaffPrincipal, userId: string) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Người dùng không tồn tại');
    const identity = await this.identityRepo.findOne({ where: { userId } });
    this.assertInScope(staff, identity);
    return { user, identity };
  }

  /* ── Bảng điều khiển ─────────────────────────────────────────────────── */

  async getDashboard(staff: StaffPrincipal) {
    const qb = this.userRepo.createQueryBuilder('u').leftJoin(Identity, 'i', 'i.user_id = u.id')
      .select('count(*)', 'total')
      .addSelect('count(*) FILTER (WHERE u.is_active)', 'active')
      .addSelect(`count(*) FILTER (WHERE i.kyc_status = 'verified')`, 'verified')
      .addSelect(`count(*) FILTER (WHERE i.kyc_status = 'rejected')`, 'rejected')
      .addSelect(`count(*) FILTER (WHERE i.kyc_status = 'verified' AND i.review_status = 'pending')`, 'review')
      .addSelect('count(*) FILTER (WHERE i.tx_hash IS NOT NULL)', 'anchored')
      .addSelect(`count(*) FILTER (WHERE u.created_at >= date_trunc('day', now()))`, 'today');
    this.applyScope(qb, staff);
    const r = await qb.getRawOne<Record<string, string>>();
    const n = (k: string) => Number(r?.[k] ?? 0);
    return {
      total_users: n('total'),
      active_users: n('active'),
      kyc_verified: n('verified'),
      // Tất cả người chưa hoàn tất KYC, kể cả người chưa bắt đầu.
      kyc_pending: Math.max(0, n('total') - n('verified') - n('rejected')),
      kyc_rejected: n('rejected'),
      review_pending: n('review'),
      blockchain_records: n('anchored'),
      new_today: n('today'),
      provinces: this.scope(staff),
    };
  }

  /** Số liệu theo tỉnh (cả 63 tỉnh với quản trị viên, các tỉnh của mình với quản lý). */
  async provinceStats(staff: StaffPrincipal) {
    const qb = this.identityRepo.createQueryBuilder('i')
      .select('i.province_code', 'code')
      .addSelect('count(*)', 'users')
      .addSelect(`count(*) FILTER (WHERE i.kyc_status = 'verified')`, 'verified')
      .addSelect(`count(*) FILTER (WHERE i.kyc_status = 'verified' AND i.review_status = 'pending')`, 'review')
      .groupBy('i.province_code');
    this.applyScope(qb, staff);
    const rows = await qb.getRawMany<{ code: string | null; users: string; verified: string; review: string }>();
    const byCode = new Map(rows.map(r => [r.code, r]));
    const scope = this.scope(staff);
    const items = PROVINCES.filter(p => scope === null || scope.includes(p.code)).map(p => ({
      code: p.code, name: p.name, kind: p.kind,
      users: Number(byCode.get(p.code)?.users ?? 0),
      verified: Number(byCode.get(p.code)?.verified ?? 0),
      reviewPending: Number(byCode.get(p.code)?.review ?? 0),
    }));
    if (scope !== null) return { items, unknown: null };
    // Tài khoản mà không quản lý nào thấy được: chưa có hồ sơ định danh, hoặc không xác định được tỉnh.
    const unknown = await this.userRepo.createQueryBuilder('u').leftJoin(Identity, 'i', 'i.user_id = u.id')
      .where('i.province_code IS NULL').getCount();
    return { items, unknown };
  }

  /* ── Người dùng: tìm kiếm, lọc, sắp xếp và phân trang phía máy chủ ───── */

  async listUsers(staff: StaffPrincipal, q: UserListQueryDto): Promise<Paginated<UserRow>> {
    const qb = this.userRepo.createQueryBuilder('u')
      .leftJoin(Identity, 'i', 'i.user_id = u.id')
      .select([
        'u.id AS "id"', 'u.email AS "email"', 'u.phone AS "phone"',
        'u.first_name AS "firstName"', 'u.last_name AS "lastName"',
        'u.is_active AS "isActive"', 'u.is_locked AND u.locked_until > now() AS "isLocked"',
        'u.last_login_at AS "lastLoginAt"', 'u.created_at AS "createdAt"',
        `COALESCE(i.kyc_step, 'not_started') AS "kycStep"`,
        `COALESCE(i.kyc_status, 'pending') AS "kycStatus"`,
        `COALESCE(i.review_status, 'none') AS "reviewStatus"`,
        'i.review_reasons AS "reviewReasons"',
        'i.province_code AS "provinceCode"',
        'i.integrity_status AS "integrityStatus"',
      ]);

    this.applyScope(qb, staff);
    if (q.province === 'none') qb.andWhere('i.province_code IS NULL');
    else if (q.province && q.province !== 'all') qb.andWhere('i.province_code = :province', { province: q.province });
    this.applySearch(qb, q.search, staff);

    switch (q.kyc) {
      case 'verified':    qb.andWhere("i.kyc_status = 'verified'"); break;
      case 'rejected':    qb.andWhere("i.kyc_status = 'rejected'"); break;
      case 'in_progress': qb.andWhere("i.kyc_step IN ('cccd_done', 'face_done')"); break;
      case 'not_started': qb.andWhere("(i.id IS NULL OR i.kyc_step = 'not_started')"); break;
    }
    if (q.review === 'pending') qb.andWhere("i.review_status = 'pending' AND i.kyc_status = 'verified'");
    switch (q.account) {
      case 'active':   qb.andWhere('u.is_active = true'); break;
      case 'disabled': qb.andWhere('u.is_active = false'); break;
      case 'locked':   qb.andWhere('u.is_locked = true AND u.locked_until > now()'); break;
    }

    const total = await qb.clone().getCount();
    switch (q.sort) {
      case 'oldest':     qb.orderBy('u.created_at', 'ASC'); break;
      case 'last_login': qb.orderBy('u.last_login_at', 'DESC', 'NULLS LAST'); break;
      case 'name':       qb.orderBy('u.first_name', 'ASC', 'NULLS LAST').addOrderBy('u.last_name', 'ASC'); break;
      // Hàng đợi duyệt được xử lý từ cũ nhất.
      default:           q.review === 'pending'
        ? qb.orderBy('i.kyc_verified_at', 'ASC')
        : qb.orderBy('u.created_at', 'DESC');
    }
    qb.addOrderBy('u.id', 'ASC').offset((q.page - 1) * q.limit).limit(q.limit);
    return paginate(await qb.getRawMany<UserRow>(), total, q.page, q.limit);
  }

  /**
   * Dữ liệu cá nhân được mã hoá nên không tìm bằng LIKE được. Chuỗi 12 chữ số được so
   * với mã băm CCCD có khoá (cả phiên bản hiện tại và cũ); họ tên, email và số điện thoại
   * lấy từ chính tài khoản.
   */
  private applySearch<T extends object>(qb: SelectQueryBuilder<T>, search: string | undefined, staff: StaffPrincipal) {
    if (!search) return;
    if (/^\d{12}$/.test(search)) {
      qb.andWhere('i.cccd_hash IN (:...hashes)', {
        hashes: [this.anchorHasher.cccdHash(search), this.anchorHasher.cccdHash(search, 1)],
      });
    } else if (/^did:vnchain:/i.test(search)) {
      // Chỉ quản trị viên được tra người theo DID: đó là thứ nối một người thật với chuỗi.
      if (staff.role !== StaffRole.ADMIN) qb.andWhere('1 = 0');
      else qb.andWhere('i.did = :did', { did: search.toLowerCase() });
    } else if (/^[+\d][\d\s.\-()]*$/.test(search)) {
      qb.andWhere('u.phone LIKE :phone', { phone: `${escapeLike(normalizePhone(search) ?? search)}%` });
    } else {
      const s = `%${escapeLike(search)}%`;
      qb.andWhere(`(u.email ILIKE :s OR u.first_name ILIKE :s OR u.last_name ILIKE :s
        OR concat_ws(' ', u.last_name, u.first_name) ILIKE :s)`, { s });
    }
  }

  /* ── Một người dùng ──────────────────────────────────────────────────── */

  /** Số CCCD đầy đủ: chỉ trả khi nhân viên bấm "Hiện", và mỗi lần đều ghi nhật ký (NFR-04). */
  async revealCccdNumber(staff: StaffPrincipal, userId: string, ip: string | null) {
    const { user, identity } = await this.load(staff, userId);
    if (identity?.kycStep !== 'completed') throw new NotFoundException('Người dùng chưa có số CCCD');
    await this.audit.log(staff, AuditAction.VIEW_CCCD_NUMBER, this.target(user), null, ip);
    return { cccd_number: this.decrypt(identity.cccdNumberEnc) };
  }

  async getUser(staff: StaffPrincipal, userId: string, ip: string | null) {
    const { user, identity } = await this.load(staff, userId);
    await this.audit.log(staff, AuditAction.VIEW_USER, this.target(user), null, ip);

    const completed = identity?.kycStep === 'completed';
    const dec = (v: string | null | undefined) => this.decrypt(v);
    const dob = completed ? dec(identity!.dobEnc) : null;
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      firstName: user.firstName,
      lastName: user.lastName,
      isActive: user.isActive,
      isLocked: !!user.isLocked && !!user.lockedUntil && user.lockedUntil > new Date(),
      loginAttempts: user.loginAttempts,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      identity: identity ? {
        kycStep: identity.kycStep,
        kycStatus: identity.kycStatus,
        // Người quản lý không cần DID / mã giao dịch đầy đủ cho công việc (quyền tối thiểu):
        // trang quản trị là nơi duy nhất nối một DID ẩn danh trên chuỗi với một người thật.
        did: completed ? this.reveal(staff, identity.did) : null,
        kycScore: identity.kycScore != null ? Number(identity.kycScore) : null,
        faceMatchScore: identity.faceMatchScore != null ? Number(identity.faceMatchScore) : null,
        kycVerifiedAt: identity.kycVerifiedAt,
        ocrEditedFields: identity.ocrEditedFields ?? [],
        reviewStatus: identity.reviewStatus ?? ReviewStatus.NONE,
        reviewReasons: identity.reviewReasons ?? [],
        reviewNote: identity.reviewNote,
        reviewedBy: identity.reviewedBy,
        reviewedAt: identity.reviewedAt,
        txHash: this.reveal(staff, identity.txHash),
        chainIdsShortened: staff.role !== StaffRole.ADMIN,
        blockNumber: identity.blockNumber ? Number(identity.blockNumber) : null,
        hasCardPhoto: !!identity.cardPhotoFilename,
        photoSource: identity.cardPhotoFilename ? 'card' : identity.facePhotoFilename ? 'face' : null,
        provinceCode: identity.provinceCode,
        provinceName: identity.provinceCode ? PROVINCE_BY_CODE.get(identity.provinceCode)?.name ?? null : null,
        provinceSource: identity.provinceSource,
        integrity: completed ? {
          status: identity.integrityStatus,
          checkedAt: identity.integrityCheckedAt,
          detail: identity.integrityDetail,
        } : null,
        profile: completed ? {
          full_name: dec(identity.fullNameEnc),
          dob,
          age: dob ? calcAge(dob) : null,
          gender: dec(identity.genderEnc),
          hometown: dec(identity.hometownEnc),
          address: dec(identity.addressEnc),
          nationality: dec(identity.nationalityEnc),
          cccd_number: maskCccd(dec(identity.cccdNumberEnc)),
          cccd_expiry: dec(identity.cccdExpiryEnc),
        } : null,
      } : null,
    };
  }

  /**
   * Ảnh chân dung in trên thẻ định danh số VNChain của người dùng (JPEG đã giải mã). Nhân viên xem thẻ này,
   * không xem ảnh CCCD thật của công dân.
   */
  async getCardPhoto(staff: StaffPrincipal, userId: string): Promise<Buffer> {
    const { identity } = await this.load(staff, userId);
    const name = identity?.cardPhotoFilename ?? identity?.facePhotoFilename;
    if (!name || !PHOTO_NAME.test(name)) throw new NotFoundException('Người dùng chưa có ảnh thẻ');
    try {
      const enc = await fs.promises.readFile(path.join(photoDir(), name), 'utf8');
      return Buffer.from(CryptoUtil.decrypt(enc, this.aesKey), 'base64');
    } catch {
      throw new NotFoundException('Không đọc được ảnh thẻ');
    }
  }

  /* ── Thao tác ────────────────────────────────────────────────────────── */

  async review(staff: StaffPrincipal, userId: string, dto: ReviewDecisionDto, ip: string | null) {
    const { user, identity } = await this.load(staff, userId);
    if (!identity || identity.kycStep !== 'completed' || identity.kycStatus !== KycStatus.VERIFIED) {
      throw new BadRequestException('Chỉ duyệt được hồ sơ đã hoàn tất định danh và đang hiệu lực');
    }

    if (dto.decision === 'approve') {
      if (identity.reviewStatus !== ReviewStatus.PENDING) throw new BadRequestException('Hồ sơ không ở trạng thái chờ duyệt');
      Object.assign(identity, {
        reviewStatus: ReviewStatus.APPROVED, reviewNote: dto.note || null,
        reviewedBy: staff.username, reviewedAt: new Date(),
      });
      await this.identityRepo.save(identity);
      await this.audit.log(staff, AuditAction.KYC_APPROVED, this.target(user),
        { reasons: identity.reviewReasons, note: dto.note || null }, ip);
      return { message: 'Đã duyệt hồ sơ', reviewStatus: identity.reviewStatus };
    }

    if (!dto.note || dto.note.length < 5) throw new BadRequestException('Vui lòng nhập lý do từ chối (ít nhất 5 ký tự)');
    Object.assign(identity, {
      kycStatus: KycStatus.REJECTED, reviewStatus: ReviewStatus.REJECTED, reviewNote: dto.note,
      reviewedBy: staff.username, reviewedAt: new Date(),
    });
    await this.identityRepo.save(identity);

    // Ghi quyết định lên chuỗi để bên thứ ba kiểm tra isKYCVerified(did) cũng thấy.
    let chain: Record<string, unknown> = { status: 'not_anchored' };
    if (identity.txHash) {
      try {
        const tx = await this.blockchain.updateKycStatus(identity.did, OnChainKycStatus.Rejected, Number(identity.kycScore ?? 0));
        chain = tx ? { status: 'updated', tx_hash: tx.txHash } : { status: 'unavailable' };
      } catch (e) {
        chain = { status: 'failed', error: (e as Error).message.slice(0, 120) };
        this.logger.warn(`On-chain rejection failed for ${identity.did}: ${(e as Error).message}`);
      }
    }
    await this.integrity.recordVersion(identity, 'kyc_rejected', staff.username, (chain.tx_hash as string) ?? null);
    await this.audit.log(staff, AuditAction.KYC_REJECTED, this.target(user),
      { reasons: identity.reviewReasons, note: dto.note, chain }, ip);
    return { message: 'Đã từ chối hồ sơ', reviewStatus: identity.reviewStatus, chain };
  }

  async setUserActive(staff: StaffPrincipal, userId: string, active: boolean, reason: string | undefined, ip: string | null) {
    const { user } = await this.load(staff, userId);
    if (user.isActive === active) return { message: 'Không có thay đổi', isActive: active };
    if (!active && (!reason || reason.length < 5)) throw new BadRequestException('Vui lòng nhập lý do vô hiệu hoá (ít nhất 5 ký tự)');
    await this.userRepo.update(user.id, { isActive: active });
    if (!active) await this.sessions.revokeAll('user', user.id);   // đăng xuất ở mọi nơi cùng lúc
    await this.audit.log(staff, active ? AuditAction.USER_ENABLED : AuditAction.USER_DISABLED, this.target(user),
      reason ? { reason } : null, ip);
    return { message: active ? 'Đã kích hoạt lại tài khoản' : 'Đã vô hiệu hoá tài khoản', isActive: active };
  }

  async unlockUser(staff: StaffPrincipal, userId: string, ip: string | null) {
    const { user } = await this.load(staff, userId);
    await this.userRepo.update(user.id, { isLocked: false, loginAttempts: 0, lockedUntil: null as unknown as Date });
    await this.audit.log(staff, AuditAction.USER_UNLOCKED, this.target(user), null, ip);
    return { message: 'Đã mở khoá đăng nhập' };
  }

  /* ── Xoá tài khoản ───────────────────────────────────────────────────── */

  /**
   * Xoá tài khoản người dùng và mọi thứ lưu về họ: tài khoản, hồ sơ định danh và
   * lịch sử đã mã hoá của nó, và mọi file (ảnh CCCD, ảnh chân dung lúc quét khuôn mặt, ảnh thẻ). Những gì còn lại:
   * bản ghi trên chuỗi (chỉ có mã băm có khoá, Blockchain không sửa được) và nhật ký hoạt động, nơi
   * tài khoản giờ chỉ xuất hiện dưới dạng nhãn đã che.
   */
  async deleteUser(staff: StaffPrincipal, userId: string, reason: string, allowReRegister: boolean, ip: string | null) {
    const { user, identity } = await this.load(staff, userId);
    const files: [string, string | null | undefined][] = identity ? [
      ['photos', identity.facePhotoFilename],
      ['photos', identity.cardPhotoFilename],
      ['photos', identity.cardPhotoPendingFilename],
      ['cccd', identity.cccdFrontFilename],
      ['cccd', identity.cccdBackFilename],
    ] : [];

    // Thu hồi DID trên chuỗi trước: nếu không, CCCD vẫn đăng ký ở đó và chính
    // công dân đó không bao giờ hoàn tất xác thực danh tính lại được (CCCDAlreadyRegistered).
    const chainRevoke = identity?.did ? await this.revokeOnChain(identity.did, !!identity.txHash) : null;

    await this.userRepo.manager.transaction(async m => {
      if (identity) {
        await m.query('DELETE FROM identity_versions WHERE identity_id = $1', [identity.id]);
        await m.query('DELETE FROM identities WHERE id = $1', [identity.id]);
      }
      await m.query('DELETE FROM contact_changes WHERE user_id = $1', [user.id]);
      await m.query('DELETE FROM users WHERE id = $1', [user.id]);
    });
    await this.sessions.deleteAll('user', user.id);

    let removed = 0;
    for (const [dir, name] of files) {
      if (!name || !SAFE_FILE.test(name)) continue;
      try {
        await fs.promises.unlink(uploadsDir(dir, name));
        removed++;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn(`Could not delete ${dir}/${name}: ${(e as Error).message}`);
      }
    }
    const label = maskContact(user.email || user.phone || '');
    const why = reason.trim();
    if (!allowReRegister) {
      await this.blocklist.block({
        email: user.email, phone: user.phone, cccdHash: identity?.cccdHash ?? null, label, reason: why, by: staff.username,
      });
    }
    let emailed = false;
    if (user.email) {
      const name = [user.lastName, user.firstName].filter(Boolean).join(' ') || user.email;
      const register = `${this.config.get<string>('frontendUrl')}/register`;
      try {
        await this.mail.sendAccountDeleted(user.email, name, why, allowReRegister, register);
        emailed = true;
      } catch (e) {
        this.logger.error(`Account-deleted email for user=${user.id} failed: ${(e as Error).message}`);
      }
    }
    await this.audit.log(staff, AuditAction.USER_DELETED, { type: 'user', id: user.id, label },
      {
        had_identity: !!identity, files: removed, reason: why, re_register_allowed: allowReRegister, emailed,
        ...(identity?.did ? { did: identity.did, did_revoked: chainRevoke } : {}),
      }, ip);
    this.logger.log(`User=${userId} deleted by ${staff.username} (${removed} file(s))`);
    const notice = user.email ? (emailed ? ' Đã gửi email thông báo cho người dùng.' : ' Không gửi được email thông báo.') : '';
    const block = allowReRegister ? '' : ' Email, số điện thoại và CCCD đã bị chặn đăng ký lại.';
    return { message: `Đã xoá tài khoản và toàn bộ dữ liệu của người dùng.${block}${notice}`, files: removed, emailed };
  }

  /* ── Tài khoản bị chặn ───────────────────────────────────────────────── */

  listBlocked(includeLifted: boolean) {
    return this.blocklist.list(includeLifted);
  }

  async liftBlock(staff: StaffPrincipal, id: string, ip: string | null) {
    const row = await this.blocklist.lift(id, staff.username);
    await this.audit.log(staff, AuditAction.BLOCK_LIFTED, null, { account: row.label, reason: row.reason }, ip);
    return { message: `Đã gỡ chặn ${row.label}: có thể đăng ký lại` };
  }

  /**
   * Thu hồi một DID trên chuỗi (giải phóng CCCD của nó). Trả về mã giao dịch, hoặc một từ cho biết vì sao
   * không gửi gì. Từ chối việc xoá khi DID có trên chuỗi nhưng hiện không thu hồi được.
   */
  private async revokeOnChain(did: string, anchored: boolean): Promise<string> {
    if (!this.blockchain.isAvailable) {
      if (anchored) throw new BadRequestException('Không kết nối được Blockchain để thu hồi DID của người dùng. Vui lòng thử lại sau.');
      return 'not_on_chain';
    }
    const record = await this.blockchain.getRecord(did);
    if (!record) return 'not_on_chain';
    if (record.didStatus !== 1 && record.didStatus !== 3) return 'already_revoked';   // 1 Active (hoạt động), 3 Suspended (tạm khoá)
    try {
      const tx = await this.blockchain.revokeIdentity(did, 'ACCOUNT_DELETED');
      return tx?.txHash ?? 'not_on_chain';
    } catch (e) {
      throw new BadRequestException(`Không thu hồi được DID trên Blockchain nên chưa xoá tài khoản: ${(e as Error).message}`.slice(0, 300));
    }
  }

  /* ── Toàn vẹn dữ liệu ────────────────────────────────────────────────── */

  private async completedIdentity(staff: StaffPrincipal, userId: string) {
    const { user, identity } = await this.load(staff, userId);
    if (!identity || identity.kycStep !== 'completed') throw new BadRequestException('Người dùng chưa hoàn tất định danh');
    return { user, identity };
  }

  /** So sánh một hồ sơ với Blockchain ngay bây giờ (admin, hoặc quản lý của tỉnh đó). */
  async checkIntegrity(staff: StaffPrincipal, userId: string) {
    const { identity } = await this.completedIdentity(staff, userId);
    return this.integrity.check(identity);
  }

  /** Đưa lại phiên bản khớp với Blockchain (quản trị viên; nơi gọi đã kiểm tra mật khẩu). */
  async restoreIntegrity(staff: StaffPrincipal, userId: string, ip: string | null) {
    const { identity } = await this.completedIdentity(staff, userId);
    const { changed, result } = await this.integrity.restore(identity, staff, ip);
    return {
      message: changed.length ? `Đã khôi phục: ${changed.join(', ')}` : 'Dữ liệu đã khớp, không có gì cần khôi phục',
      changed, result,
    };
  }

  /** Ghi một hồ sơ chưa (hoặc không còn) có trên Blockchain. */
  async anchorIdentity(staff: StaffPrincipal, userId: string, ip: string | null) {
    const { identity } = await this.completedIdentity(staff, userId);
    const r = await this.integrity.anchor(identity, staff, ip);
    return { message: 'Đã ghi hồ sơ lên Blockchain', ...r };
  }

  async integritySummary() {
    const rows = await this.identityRepo.createQueryBuilder('i')
      .select(`COALESCE(i.integrity_status, 'unchecked')`, 'status').addSelect('count(*)', 'n')
      .where("i.kyc_step = 'completed'").groupBy('1').getRawMany<{ status: string; n: string }>();
    const counts: Record<string, number> = { ok: 0, tampered: 0, not_anchored: 0, chain_missing: 0, unavailable: 0, unchecked: 0 };
    for (const r of rows) counts[r.status] = Number(r.n);
    return { counts, total: Object.values(counts).reduce((a, b) => a + b, 0), lastScan: this.integrity.lastScanResult };
  }

  async runIntegrityScan() {
    return this.integrity.scanAll();
  }

  /** Các hồ sơ cần chú ý: bị sửa trước, rồi đến hồ sơ thiếu trên chuỗi. */
  async integrityIssues(q: IntegrityIssuesQueryDto) {
    const statuses = q.status && q.status !== 'all' ? [q.status] : ['tampered', 'not_anchored', 'chain_missing'];
    const qb = this.identityRepo.createQueryBuilder('i')
      .innerJoin('i.user', 'u')
      .select([
        'i.user_id AS "userId"', 'i.integrity_status AS "status"', 'i.integrity_checked_at AS "checkedAt"',
        'i.integrity_detail AS "detail"', 'i.province_code AS "provinceCode"', 'i.kyc_status AS "kycStatus"',
        `concat_ws(' ', u.last_name, u.first_name) AS "userName"`, 'u.email AS "email"', 'u.phone AS "phone"',
      ])
      .where("i.kyc_step = 'completed'").andWhere('i.integrity_status IN (:...statuses)', { statuses });
    const total = await qb.clone().getCount();
    const items = await qb.orderBy(`CASE i.integrity_status WHEN 'tampered' THEN 0 ELSE 1 END`, 'ASC')
      .addOrderBy('i.integrity_checked_at', 'DESC').addOrderBy('i.id')
      .offset((q.page - 1) * q.limit).limit(q.limit).getRawMany();
    return paginate(items, total, q.page, q.limit);
  }

  /* ── Bản ghi Blockchain ──────────────────────────────────────────────── */

  async listBlockchain(staff: StaffPrincipal, q: ProvinceQueryDto) {
    const qb = this.identityRepo.createQueryBuilder('i')
      .innerJoin('i.user', 'u')
      .select([
        'i.id AS "id"', 'i.user_id AS "userId"', 'i.did AS "did"', 'i.kyc_status AS "kycStatus"',
        'i.tx_hash AS "txHash"', 'i.block_number AS "blockNumber"', 'i.kyc_verified_at AS "kycVerifiedAt"',
        'i.province_code AS "provinceCode"',
        `concat_ws(' ', u.last_name, u.first_name) AS "userName"`, 'u.email AS "email"',
      ])
      .where("i.kyc_step = 'completed'");
    this.applyScope(qb, staff);
    if (q.province && q.province !== 'all') qb.andWhere('i.province_code = :province', { province: q.province });
    if (q.search) {
      const s = q.search.toLowerCase();
      if (s.startsWith('did:') || s.startsWith('0x')) {
        qb.andWhere('(i.did = :s OR i.tx_hash = :s)', { s });
      } else {
        qb.andWhere(`(u.email ILIKE :like OR concat_ws(' ', u.last_name, u.first_name) ILIKE :like)`, { like: `%${escapeLike(q.search)}%` });
      }
    }
    const total = await qb.clone().getCount();
    const items = await qb.orderBy('i.kyc_verified_at', 'DESC', 'NULLS LAST').addOrderBy('i.id')
      .offset((q.page - 1) * q.limit).limit(q.limit).getRawMany();
    return paginate(items.map(r => ({ ...r, blockNumber: r.blockNumber ? Number(r.blockNumber) : null })), total, q.page, q.limit);
  }

  /* ── Hàm phụ trợ ─────────────────────────────────────────────────────── */

  /** Giá trị đầy đủ cho quản trị viên, rút gọn (ví dụ "did:vnchain:0x9738…131ac") cho quản lý. */
  private reveal(staff: StaffPrincipal, value: string | null | undefined): string | null {
    if (!value) return null;
    if (staff.role === StaffRole.ADMIN) return value;
    return shorten(value);
  }

  private target(user: User) {
    return { type: 'user' as const, id: user.id, label: user.email || user.phone || user.id };
  }

  private decrypt(value: string | null | undefined): string | null {
    if (!value || value.startsWith('pending_')) return null;
    try {
      return CryptoUtil.decrypt(value, this.aesKey) || null;
    } catch {
      return null;
    }
  }
}

/** "do***@gmail.com" / "09******75": những gì nhật ký hoạt động giữ lại về một tài khoản đã xoá. */
export function maskContact(value: string): string {
  if (!value) return '(đã xoá)';
  const at = value.indexOf('@');
  if (at > 0) return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
  return value.length > 4 ? `${value.slice(0, 2)}${'*'.repeat(value.length - 4)}${value.slice(-2)}` : '***';
}

/** Giữ phần tiền tố và các ký tự đầu/cuối của một mã định danh. */
export function shorten(value: string): string {
  const m = /^(did:vnchain:)?(0x)?(.*)$/i.exec(value)!;
  const prefix = (m[1] ?? '') + (m[2] ?? '');
  const body = m[3];
  return body.length <= 10 ? value : `${prefix}${body.slice(0, 4)}…${body.slice(-4)}`;
}

/** Che số CCCD, chỉ để lại 4 số cuối, cùng kiểu với trang cá nhân (VNChainIdCard: "••• ••• ••1234"). */
function maskCccd(v: string | null | undefined): string | null {
  return v ? `••• ••• ••${v.slice(-4)}` : null;
}

function calcAge(dob: string): number | null {
  const [d, m, y] = dob.split('/').map(Number);
  if (!d || !m || !y) return null;
  const today = new Date();
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age--;
  return age;
}
