import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { ADMIN_SUBJECT, AdminConfig, adminTokenPayload, verifyAdmin } from '../../common/admin-credentials';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { StaffAccount, StaffRole } from '../../database/entities/staff-account.entity';
import { StaffNotification, StaffNotificationKind } from '../../database/entities/staff-notification.entity';
import { PROVINCES, PROVINCE_BY_CODE, normalizePlace } from '../../common/provinces';
import { ChangeOwnPasswordDto, CreateStaffDto, DeleteStaffDto, NotifyStaffDto, StaffListQueryDto } from './admin.dto';
import { AuditService, escapeLike } from '../integrity/audit.service';
import { SessionService, credentialFingerprint } from '../../common/session/session.service';
import { Paginated, paginate } from './pagination';
import { ROOT_ADMIN_NAME, StaffPrincipal, StaffTokenPayload } from './staff-auth';

const BCRYPT_COST = 12;
/** Ký tự phân tách tên đăng nhập lưu trữ của tài khoản đã xoá ("ql.hue~1a2b3c4d"); không bao giờ hợp lệ trong tên mới. */
const ARCHIVED_SEP = '~';
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
/** Mã băm bcrypt của một chuỗi ngẫu nhiên, dùng để so với tên đăng nhập không tồn tại để thời gian không làm lộ chúng. */
const DUMMY_HASH = '$2b$12$dkPZtiq/ZDcEFhGUSu32XufePJ8hWDdD7BmR5ejm8hGiCif6MeIzW';
const INVALID_LOGIN = 'Tên đăng nhập hoặc mật khẩu không đúng';

export type StaffView = Omit<StaffAccount, 'passwordHash' | 'failedLogins'> & { locked: boolean };

@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    @InjectRepository(StaffAccount) private readonly repo: Repository<StaffAccount>,
    @InjectRepository(StaffNotification) private readonly notifications: Repository<StaffNotification>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  private get admin(): AdminConfig {
    return this.config.get<AdminConfig>('admin')!;
  }

  private sign(payload: StaffTokenPayload): string {
    return this.jwt.sign(payload, { expiresIn: this.config.get<string>('admin.tokenExpiresIn') ?? '15m' });
  }

  /* ── Đăng nhập (quản trị viên gốc và quản lý dùng chung một form) ─────── */

  async login(usernameRaw: string, password: string, ip: string | null) {
    const username = usernameRaw.trim().toLowerCase();

    if (username === this.admin.username.toLowerCase()) {
      if (!(await verifyAdmin(this.admin, this.admin.username, password))) {
        await this.audit.log({ id: null, username, role: 'unknown' }, AuditAction.LOGIN_FAILED, null, null, ip);
        throw new UnauthorizedException(INVALID_LOGIN);
      }
      const principal = this.rootAdmin();
      await this.audit.log(principal, AuditAction.LOGIN, null, null, ip);
      return { access_token: this.sign(adminTokenPayload(this.admin.username) as StaffTokenPayload), staff: principal };
    }

    const staff = await this.repo.createQueryBuilder('s').addSelect('s.passwordHash')
      .where('s.username = :username', { username }).getOne();
    if (!staff) {
      await bcrypt.compare(password, DUMMY_HASH);
      await this.audit.log({ id: null, username, role: 'unknown' }, AuditAction.LOGIN_FAILED, null, null, ip);
      throw new UnauthorizedException(INVALID_LOGIN);
    }
    if (staff.lockedUntil && staff.lockedUntil > new Date()) {
      const minutes = Math.ceil((staff.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new UnauthorizedException(`Tài khoản tạm khoá do đăng nhập sai nhiều lần. Thử lại sau ${minutes} phút.`);
    }
    if (!(await bcrypt.compare(password, staff.passwordHash))) {
      const failed = staff.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.repo.update(staff.id, {
        failedLogins: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : staff.lockedUntil,
      });
      await this.audit.log({ id: staff.id, username: staff.username, role: staff.role }, AuditAction.LOGIN_FAILED,
        null, lock ? { locked_minutes: LOCK_MINUTES } : null, ip);
      throw new UnauthorizedException(lock
        ? `Sai mật khẩu ${MAX_FAILED_LOGINS} lần, tài khoản tạm khoá ${LOCK_MINUTES} phút.`
        : INVALID_LOGIN);
    }
    if (staff.deletedAt) {
      throw new UnauthorizedException(
        `Tài khoản của bạn đã bị quản trị viên xoá ngày ${staff.deletedAt.toLocaleDateString('vi-VN')}. Lý do: ${staff.deletedReason}`,
      );
    }
    if (!staff.isActive) {
      throw new UnauthorizedException('Tài khoản đã bị vô hiệu hoá. Vui lòng liên hệ quản trị viên.');
    }

    await this.repo.update(staff.id, { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() });
    const principal = this.principal(staff);
    await this.audit.log(principal, AuditAction.LOGIN, null, null, ip);
    return {
      access_token: this.sign({ sub: staff.id, username: staff.username, role: StaffRole.MANAGER, kind: 'staff' }),
      staff: principal,
    };
  }

  /**
   * Phiên của quản trị viên gốc gắn với ADMIN_PASSWORD_HASH: đổi nó trong
   * cấu hình sẽ kết thúc các phiên. Phiên của quản lý bị thu hồi trực tiếp khi họ đổi mật khẩu.
   */
  sessionFingerprint(subjectId: string): string | null {
    return subjectId === ADMIN_SUBJECT ? credentialFingerprint(this.admin.passwordHash ?? '') : null;
  }

  /** Access token mới cho phiên nhân viên vừa làm mới, nếu tài khoản vẫn được đăng nhập. */
  async refreshAccess(subjectId: string, fingerprint: string | null) {
    if (subjectId === ADMIN_SUBJECT) {
      if (!this.admin.passwordHash || fingerprint !== this.sessionFingerprint(ADMIN_SUBJECT)) return null;
      return { access_token: this.sign(adminTokenPayload(this.admin.username) as StaffTokenPayload), staff: this.rootAdmin() };
    }
    const staff = await this.repo.findOne({ where: { id: subjectId } });
    if (!staff || staff.deletedAt || !staff.isActive) return null;
    return {
      access_token: this.sign({ sub: staff.id, username: staff.username, role: StaffRole.MANAGER, kind: 'staff' }),
      staff: this.principal(staff),
    };
  }

  async changeOwnPassword(me: StaffPrincipal, dto: ChangeOwnPasswordDto, ip: string | null) {
    if (me.id === ADMIN_SUBJECT) {
      throw new BadRequestException('Mật khẩu của quản trị viên gốc được đặt trong cấu hình máy chủ (ADMIN_PASSWORD_HASH).');
    }
    const staff = await this.repo.createQueryBuilder('s').addSelect('s.passwordHash')
      .where('s.id = :id', { id: me.id }).getOne();
    if (!staff || !(await bcrypt.compare(dto.currentPassword, staff.passwordHash))) {
      throw new BadRequestException('Mật khẩu hiện tại không đúng');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
    }
    // Mọi phiên cấp trước thời điểm này (kể cả phiên hiện tại) đều ngừng hoạt động.
    const changedAt = new Date();
    await this.repo.update(staff.id, {
      passwordHash: await bcrypt.hash(dto.newPassword, BCRYPT_COST),
      mustChangePassword: false,
      passwordChangedAt: changedAt,
    });
    await this.sessions.revokeAll('staff', staff.id);   // controller mở một phiên mới cho trình duyệt này
    await this.audit.log(me, AuditAction.PASSWORD_CHANGED, { type: 'staff', id: staff.id, label: staff.username }, null, ip);
    return {
      message: 'Đã đổi mật khẩu',
      access_token: this.sign({ sub: staff.id, username: staff.username, role: StaffRole.MANAGER, kind: 'staff' }),
      staff: { ...me, mustChangePassword: false },
    };
  }

  /* ── Tài khoản quản lý (chỉ quản trị viên gốc) ───────────────────────── */

  async list(q: StaffListQueryDto): Promise<Paginated<StaffView>> {
    const qb = this.repo.createQueryBuilder('s').orderBy('s.created_at', 'DESC');
    if (q.status === 'deleted') qb.andWhere('s.deleted_at IS NOT NULL');
    else qb.andWhere('s.deleted_at IS NULL');
    if (q.status === 'active') qb.andWhere('s.is_active = true');
    if (q.status === 'disabled') qb.andWhere('s.is_active = false');
    if (q.province && q.province !== 'all') qb.andWhere(':province = ANY(s.province_codes)', { province: q.province });
    if (q.search) {
      qb.andWhere('(s.username ILIKE :s OR s.full_name ILIKE :s)', { s: `%${escapeLike(q.search)}%` });
    }
    const [items, total] = await qb.skip((q.page - 1) * q.limit).take(q.limit).getManyAndCount();
    return paginate(items.map(s => this.view(s)), total, q.page, q.limit);
  }

  /**
   * Người quản lý đã xoá vẫn giữ bản ghi (nhật ký hoạt động, lý do xoá), nhưng không giữ tên đăng nhập: khi một
   * tài khoản mới muốn dùng tên đó, bản ghi cũ được đổi thành "<tên>~<id>" để tên được dùng lại.
   * Trả về false khi tên thuộc về tài khoản chưa bị xoá (đang hoạt động hoặc bị vô hiệu hoá).
   */
  private async releaseUsername(username: string): Promise<boolean> {
    const holder = await this.repo.findOne({ where: { username } });
    if (!holder) return true;
    if (!holder.deletedAt) return false;
    await this.repo.update(holder.id, { username: `${username}${ARCHIVED_SEP}${holder.id.slice(0, 8)}` });
    this.logger.log(`Username ${username} released from deleted account ${holder.id}`);
    return true;
  }

  async create(me: StaffPrincipal, dto: CreateStaffDto, ip: string | null): Promise<StaffView> {
    if (!dto.provinceCodes.length) throw new BadRequestException('Vui lòng chọn ít nhất một tỉnh/thành phụ trách');
    if (dto.username === this.admin.username.toLowerCase() || !(await this.releaseUsername(dto.username))) {
      throw new ConflictException('Tên đăng nhập đã được sử dụng');
    }
    const staff = await this.repo.save(this.repo.create({
      username: dto.username,
      fullName: dto.fullName,
      passwordHash: await bcrypt.hash(dto.password, BCRYPT_COST),
      role: StaffRole.MANAGER,
      provinceCodes: sortCodes(dto.provinceCodes),
      mustChangePassword: true,
      createdBy: me.username,
    }));
    await this.audit.log(me, AuditAction.STAFF_CREATED, { type: 'staff', id: staff.id, label: staff.username },
      { full_name: staff.fullName, provinces: provinceNames(staff.provinceCodes) }, ip);
    return this.view(staff);
  }

  async setProvinces(me: StaffPrincipal, id: string, codes: string[], ip: string | null): Promise<StaffView> {
    if (!codes.length) throw new BadRequestException('Quản lý phải phụ trách ít nhất một tỉnh/thành');
    const staff = await this.getLive(id);
    const before = staff.provinceCodes ?? [];
    staff.provinceCodes = sortCodes(codes);
    await this.repo.save(staff);
    await this.audit.log(me, AuditAction.STAFF_PROVINCES_CHANGED, { type: 'staff', id: staff.id, label: staff.username },
      { before: provinceNames(before), after: provinceNames(staff.provinceCodes) }, ip);
    return this.view(staff);
  }

  /**
   * Mỗi tỉnh một người quản lý (mặc định: mọi tỉnh chưa có quản lý đang hoạt động). Tên đăng nhập là
   * "ql.<tỉnh>", mật khẩu ngẫu nhiên và chỉ trả về trong response này; mỗi người quản lý phải
   * đổi mật khẩu ở lần đăng nhập đầu tiên.
   */
  async bulkCreate(me: StaffPrincipal, codes: string[] | undefined, ip: string | null) {
    const covered = new Set(
      (await this.repo.find({ where: { isActive: true }, select: { id: true, provinceCodes: true } }))
        .flatMap(s => s.provinceCodes ?? []),
    );
    const targets = (codes?.length ? codes : PROVINCES.map(p => p.code).filter(c => !covered.has(c)))
      .map(c => PROVINCE_BY_CODE.get(c)!).filter(Boolean);
    // Tên của tài khoản đã xoá thì được dùng lại (giải phóng khi dùng lại, xem releaseUsername).
    const taken = new Set((await this.repo.find({ where: { deletedAt: IsNull() }, select: { username: true } })).map(s => s.username));
    taken.add(this.admin.username.toLowerCase());

    const plans = targets.map(province => {
      const base = `ql.${normalizePlace(province.name).replace(/ /g, '')}`.slice(0, 27);
      let username = base;
      for (let n = 2; taken.has(username); n++) username = `${base}${n}`;
      taken.add(username);
      return { province, username, password: randomPassword() };
    });
    // bcrypt chạy trên thread pool của libuv, nên băm song song nhanh hơn nhiều lần so với băm từng cái.
    const hashes = await Promise.all(plans.map(p => bcrypt.hash(p.password, BCRYPT_COST)));

    const created: { provinceCode: string; province: string; username: string; fullName: string; password: string }[] = [];
    for (const [i, { province, username, password }] of plans.entries()) {
      await this.releaseUsername(username);
      const fullName = `Quản lý ${province.kind === 'Thành phố' ? 'TP.' : 'tỉnh'} ${province.name}`;
      const staff = await this.repo.save(this.repo.create({
        username, fullName, passwordHash: hashes[i], role: StaffRole.MANAGER,
        provinceCodes: [province.code], mustChangePassword: true, createdBy: me.username,
      }));
      await this.audit.log(me, AuditAction.STAFF_CREATED, { type: 'staff', id: staff.id, label: staff.username },
        { full_name: fullName, provinces: [province.name], bulk: true }, ip);
      created.push({ provinceCode: province.code, province: province.name, username, fullName, password });
    }
    return {
      created,
      skipped: codes?.length ? 0 : PROVINCES.length - targets.length,
      message: created.length
        ? `Đã tạo ${created.length} tài khoản quản lý. Mật khẩu tạm chỉ hiển thị một lần.`
        : 'Mọi tỉnh/thành đều đã có quản lý đang hoạt động.',
    };
  }

  async setActive(me: StaffPrincipal, id: string, active: boolean, reason: string | undefined, ip: string | null) {
    const staff = await this.getLive(id);
    if (staff.isActive === active) return this.view(staff);
    if (!active && !reason) throw new BadRequestException('Vui lòng nhập lý do vô hiệu hoá');
    staff.isActive = active;
    if (!active) staff.passwordChangedAt = new Date();   // kết thúc các phiên hiện tại
    await this.repo.save(staff);
    if (!active) await this.sessions.revokeAll('staff', staff.id);
    await this.audit.log(me, active ? AuditAction.STAFF_ENABLED : AuditAction.STAFF_DISABLED,
      { type: 'staff', id: staff.id, label: staff.username }, reason ? { reason } : null, ip);
    return this.view(staff);
  }

  async resetPassword(me: StaffPrincipal, id: string, password: string, ip: string | null) {
    const staff = await this.getLive(id);
    await this.repo.update(staff.id, {
      passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      mustChangePassword: true,
      passwordChangedAt: new Date(),
      failedLogins: 0,
      lockedUntil: null,
    });
    await this.sessions.revokeAll('staff', staff.id);
    await this.audit.log(me, AuditAction.STAFF_PASSWORD_RESET, { type: 'staff', id: staff.id, label: staff.username }, null, ip);
    return { message: `Đã đặt mật khẩu tạm cho ${staff.username}. Người này phải đổi mật khẩu ở lần đăng nhập tới.` };
  }

  /** Mã tỉnh → những người quản lý được phân công (đang hoạt động hoặc không). */
  async managersByProvince() {
    const all = await this.repo.find({
      where: { deletedAt: IsNull() },
      select: { id: true, username: true, fullName: true, isActive: true, provinceCodes: true },
    });
    const map = new Map<string, { id: string; username: string; fullName: string; isActive: boolean }[]>();
    for (const s of all) {
      for (const code of s.provinceCodes ?? []) {
        if (!map.has(code)) map.set(code, []);
        map.get(code)!.push({ id: s.id, username: s.username, fullName: s.fullName, isActive: s.isActive });
      }
    }
    return map;
  }

  async counts() {
    const [total, active] = await Promise.all([
      this.repo.count({ where: { deletedAt: IsNull() } }),
      this.repo.count({ where: { isActive: true, deletedAt: IsNull() } }),
    ]);
    return { total, active };
  }

  /**
   * Xoá một tài khoản quản lý. Quản trị viên phải nhập lại mật khẩu của mình; lý do được
   * gửi cho người quản lý (thông báo + tin nhắn khi họ thử đăng nhập). Tài khoản được
   * giữ ở trạng thái đã xoá để nhật ký hoạt động vẫn cho biết ai đã làm gì.
   */
  async delete(me: StaffPrincipal, id: string, dto: DeleteStaffDto, ip: string | null) {
    if (me.id !== ADMIN_SUBJECT) throw new ForbiddenException('Chỉ quản trị viên được xoá tài khoản quản lý');
    const staff = await this.getLive(id);
    if (!(await verifyAdmin(this.admin, me.username, dto.adminPassword))) {
      await this.audit.log(me, AuditAction.STAFF_DELETE_DENIED, { type: 'staff', id: staff.id, label: staff.username }, null, ip);
      throw new BadRequestException('Mật khẩu quản trị viên không đúng');
    }
    const now = new Date();
    await this.notifications.save(this.notifications.create({
      staffId: staff.id,
      kind: StaffNotificationKind.ACCOUNT_DELETED,
      title: 'Tài khoản của bạn đã bị xoá',
      message: dto.reason,
      createdBy: me.username,
    }));
    await this.repo.update(staff.id, {
      isActive: false, deletedAt: now, deletedReason: dto.reason, deletedBy: me.username,
      passwordChangedAt: now,   // kết thúc mọi phiên đang mở cùng lúc
    });
    await this.sessions.revokeAll('staff', staff.id);
    await this.audit.log(me, AuditAction.STAFF_DELETED, { type: 'staff', id: staff.id, label: staff.username },
      { reason: dto.reason, provinces: provinceNames(staff.provinceCodes ?? []) }, ip);
    this.logger.log(`Manager ${staff.username} deleted by ${me.username}`);
    return { message: `Đã xoá tài khoản @${staff.username} và gửi lý do cho người quản lý` };
  }

  /** Cảnh báo (ví dụ về một sai sót) hoặc thông tin từ quản trị viên gửi cho người quản lý. */
  async notify(me: StaffPrincipal, id: string, dto: NotifyStaffDto, ip: string | null) {
    const staff = await this.getLive(id);
    const title = dto.kind === 'warning' ? 'Cảnh báo từ quản trị viên' : 'Thông báo từ quản trị viên';
    await this.notifications.save(this.notifications.create({
      staffId: staff.id, kind: dto.kind as StaffNotificationKind, title, message: dto.message, createdBy: me.username,
    }));
    await this.audit.log(me, AuditAction.STAFF_NOTIFIED, { type: 'staff', id: staff.id, label: staff.username },
      { kind: dto.kind, message: dto.message }, ip);
    return { message: `Đã gửi ${dto.kind === 'warning' ? 'cảnh báo' : 'thông báo'} cho @${staff.username}` };
  }

  /* ── Thông báo của chính người quản lý đang đăng nhập ────────────────── */

  /** Hỏi lại mật khẩu quản trị viên trước thao tác nhạy cảm (xoá người quản lý, khôi phục dữ liệu). */
  async assertAdminPassword(me: StaffPrincipal, password: string) {
    if (me.id !== ADMIN_SUBJECT || !(await verifyAdmin(this.admin, me.username, password))) {
      throw new BadRequestException('Mật khẩu quản trị viên không đúng');
    }
  }

  /** Thông báo của quản trị viên được lưu dưới id "admin" (cảnh báo toàn vẹn). */
  async myNotifications(me: StaffPrincipal) {
    const [items, unread] = await Promise.all([
      this.notifications.find({ where: { staffId: me.id }, order: { createdAt: 'DESC' }, take: 50 }),
      this.notifications.count({ where: { staffId: me.id, readAt: IsNull() } }),
    ]);
    return { items, unread };
  }

  async markRead(me: StaffPrincipal, id?: string) {
    await this.notifications.update(
      { staffId: me.id, readAt: IsNull(), ...(id ? { id } : {}) },
      { readAt: new Date() },
    );
    return { unread: await this.notifications.count({ where: { staffId: me.id, readAt: IsNull() } }) };
  }

  /* ── Hàm phụ trợ ─────────────────────────────────────────────────────── */

  private async get(id: string) {
    const staff = await this.repo.findOne({ where: { id } });
    if (!staff) throw new NotFoundException('Không tìm thấy tài khoản quản lý');
    return staff;
  }

  /** Giống get(), nhưng từ chối tài khoản đã xoá. */
  private async getLive(id: string) {
    const staff = await this.get(id);
    if (staff.deletedAt) throw new BadRequestException('Tài khoản quản lý này đã bị xoá');
    return staff;
  }

  private rootAdmin(): StaffPrincipal {
    return { id: ADMIN_SUBJECT, username: this.admin.username, fullName: ROOT_ADMIN_NAME, role: StaffRole.ADMIN, mustChangePassword: false, provinces: null };
  }

  private principal(s: StaffAccount): StaffPrincipal {
    return { id: s.id, username: s.username, fullName: s.fullName, role: StaffRole.MANAGER, mustChangePassword: s.mustChangePassword, provinces: s.provinceCodes ?? [] };
  }

  private view(s: StaffAccount): StaffView {
    const { passwordHash: _p, failedLogins: _f, ...rest } = s;
    // Tài khoản đã xoá có tên bị dùng lại thì hiển thị tên ban đầu.
    const username = s.deletedAt ? s.username.split(ARCHIVED_SEP)[0] : s.username;
    return { ...rest, username, locked: !!s.lockedUntil && s.lockedUntil > new Date() };
  }
}

function sortCodes(codes: string[]): string[] {
  return [...new Set(codes)].sort();
}

function provinceNames(codes: string[]): string[] {
  return codes.map(c => PROVINCE_BY_CODE.get(c)?.name ?? c);
}

/** 12 ký tự với ít nhất một chữ hoa, một chữ thường và một chữ số (không có ký tự dễ nhầm). */
function randomPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789'];
  const all = sets.join('');
  const chars = [...sets.map(s => s[randomInt(s.length)]), ...Array.from({ length: 9 }, () => all[randomInt(all.length)])];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
