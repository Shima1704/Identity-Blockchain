import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import { IsNull, Repository } from 'typeorm';

import { uploadsDir } from '../../common/uploads';
import { PROVINCE_BY_CODE } from '../../common/provinces';
import { MailService } from '../../common/mail.service';
import { SessionService } from '../../common/session/session.service';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { Identity } from '../../database/entities/identity.entity';
import { StaffAccount, StaffRole } from '../../database/entities/staff-account.entity';
import { StaffNotification, StaffNotificationKind } from '../../database/entities/staff-notification.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import { AuditService, SYSTEM_ACTOR } from '../integrity/audit.service';
import { maskContact } from './admin.service';

const CHECK_EVERY_MS = 10 * 60_000;
const STARTUP_DELAY_MS = 30_000;
const BATCH = 50;
const SAFE_FILE = /^[0-9a-f-]{36}\.(enc|jpe?g|png)$/i;

/** Bước người dùng dừng lại (theo thanh tiến trình 4 bước trên trang định danh). */
const STOPPED_AT: Record<string, string> = {
  not_started: 'bước 1 (mới tạo tài khoản, chưa quét CCCD)',
  cccd_done: 'bước 2 (đã quét CCCD, chưa xác nhận khuôn mặt)',
  face_done: 'bước 3 (đã xác nhận khuôn mặt, chưa hoàn tất)',
};

/**
 * Điều kiện "tài khoản bỏ dở": người dùng thường, chưa hoàn tất định danh (chưa có gì trên Blockchain) và
 * không có hoạt động nào (tạo tài khoản, đăng nhập, làm tiếp một bước định danh) trong `$1` vừa qua.
 */
const UNFINISHED_SQL = `
  u.role = '${UserRole.USER}'
  AND COALESCE(i.kyc_step, 'not_started') <> 'completed'
  AND i.tx_hash IS NULL
  AND GREATEST(u.created_at, COALESCE(u.last_login_at, u.created_at), COALESCE(i.updated_at, u.created_at)) < $1`;

interface Purged {
  id: string;
  label: string;
  name: string;
  step: string;
  provinceCode: string | null;
}

/**
 * Tự động xoá tài khoản đăng ký nhưng không làm tiếp quy trình định danh (mặc định sau 2 giờ,
 * UNFINISHED_ACCOUNT_HOURS; 0 = tắt). Người dùng nhận email báo đã xoá và có thể đăng ký lại;
 * quản trị viên và người quản lý nhận thông báo dưới biểu tượng chuông.
 */
@Injectable()
export class UnfinishedAccountsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UnfinishedAccountsService.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(StaffAccount) private readonly staff: Repository<StaffAccount>,
    @InjectRepository(StaffNotification) private readonly notifications: Repository<StaffNotification>,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** Số giờ được phép bỏ dở trước khi bị xoá. */
  get hours(): number {
    const v = Number(this.config.get<string>('UNFINISHED_ACCOUNT_HOURS') ?? 2);
    return Number.isFinite(v) && v >= 0 ? v : 2;
  }

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || !this.hours) return;
    const tick = () => void this.run();
    this.timers.push(setTimeout(tick, STARTUP_DELAY_MS), setInterval(tick, CHECK_EVERY_MS));
    this.timers.forEach(t => t.unref());
  }

  onModuleDestroy() {
    this.timers.forEach(t => clearTimeout(t));
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      await this.purge();
    } catch (err) {
      this.logger.warn(`Unfinished-account cleanup failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Xoá các tài khoản bỏ dở; trả về số tài khoản đã xoá. */
  async purge(now = new Date()): Promise<number> {
    if (!this.hours) return 0;
    const cutoff = new Date(now.getTime() - this.hours * 3_600_000);
    const rows: { id: string }[] = await this.users.query(
      `SELECT u.id FROM users u LEFT JOIN identities i ON i.user_id = u.id WHERE ${UNFINISHED_SQL}
       ORDER BY u.created_at LIMIT ${BATCH}`,
      [cutoff],
    );
    const purged: Purged[] = [];
    for (const { id } of rows) {
      try {
        const done = await this.purgeOne(id, cutoff);
        if (done) purged.push(done);
      } catch (err) {
        this.logger.warn(`Could not delete unfinished account user=${id}: ${(err as Error).message}`);
      }
    }
    if (purged.length) {
      await this.notifyStaff(purged);
      this.logger.log(`Deleted ${purged.length} account(s) that did not finish identity verification within ${this.hours}h`);
    }
    return purged.length;
  }

  private async purgeOne(userId: string, cutoff: Date): Promise<Purged | null> {
    const snapshot = await this.users.manager.transaction(async m => {
      // Khoá và kiểm tra lại trong giao dịch: người dùng có thể vừa quay lại làm tiếp.
      const still = await m.query(
        `SELECT u.id FROM users u LEFT JOIN identities i ON i.user_id = u.id
         WHERE u.id = $2 AND ${UNFINISHED_SQL} FOR UPDATE OF u`,
        [cutoff, userId],
      );
      if (!still.length) return null;
      const user = await m.findOne(User, { where: { id: userId } });
      if (!user) return null;
      const identity = await m.findOne(Identity, { where: { userId } });
      if (identity) {
        await m.query('DELETE FROM identity_versions WHERE identity_id = $1', [identity.id]);
        await m.query('DELETE FROM identities WHERE id = $1', [identity.id]);
      }
      await m.query('DELETE FROM contact_changes WHERE user_id = $1', [userId]);
      await m.query('DELETE FROM users WHERE id = $1', [userId]);
      return { user, identity };
    });
    if (!snapshot) return null;
    const { user, identity } = snapshot;

    await this.sessions.deleteAll('user', userId);
    const files = await this.removeFiles(identity);
    const label = maskContact(user.email || user.phone || '');
    const name = [user.lastName, user.firstName].filter(Boolean).join(' ') || label;
    const stepKey = identity?.kycStep ?? 'not_started';
    const step = STOPPED_AT[stepKey] ?? stepKey;
    const reason = `Không hoàn tất đăng ký định danh trong ${this.hours} giờ`;

    let emailed = false;
    if (user.email) {
      try {
        await this.mail.sendUnfinishedAccountDeleted(user.email, name, this.hours, `${this.config.get<string>('frontendUrl')}/register`);
        emailed = true;
      } catch (e) {
        this.logger.error(`Unfinished-account email for user=${userId} failed: ${(e as Error).message}`);
      }
    }
    await this.audit.log(SYSTEM_ACTOR, AuditAction.USER_DELETED, { type: 'user', id: userId, label },
      { automatic: true, reason, stopped_at: step, files, emailed, re_register_allowed: true });
    return { id: userId, label, name, step, provinceCode: identity?.provinceCode ?? null };
  }

  private async removeFiles(identity: Identity | null): Promise<number> {
    if (!identity) return 0;
    const files: [string, string | null | undefined][] = [
      ['photos', identity.facePhotoFilename],
      ['photos', identity.cardPhotoFilename],
      ['photos', identity.cardPhotoPendingFilename],
      ['cccd', identity.cccdFrontFilename],
      ['cccd', identity.cccdBackFilename],
    ];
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
    return removed;
  }

  /**
   * Một thông báo tổng hợp mỗi lượt dọn: quản trị viên nhận toàn bộ danh sách; người quản lý chỉ nhận các tài khoản
   * thuộc tỉnh mình phụ trách. Tài khoản dừng ở bước 1 (chưa quét CCCD) chưa có tỉnh nên chỉ báo quản trị viên,
   * tránh gửi tới mọi người quản lý của 63 tỉnh.
   */
  private async notifyStaff(purged: Purged[]) {
    const managers = await this.staff.find({
      where: { role: StaffRole.MANAGER, isActive: true, deletedAt: IsNull() },
      select: { id: true, provinceCodes: true },
    });
    const recipients: [string, Purged[]][] = [['admin', purged]];
    for (const s of managers) {
      const mine = purged.filter(p => p.provinceCode && (s.provinceCodes ?? []).includes(p.provinceCode));
      if (mine.length) recipients.push([s.id, mine]);
    }
    await this.notifications.save(recipients.map(([staffId, list]) => this.notifications.create({
      staffId,
      kind: StaffNotificationKind.INFO,
      title: `Tự động xoá ${list.length} tài khoản chưa hoàn tất đăng ký`,
      message: this.describe(list),
      createdBy: 'system',
    })));
  }

  private describe(list: Purged[]): string {
    const head = `Các tài khoản sau không làm tiếp quy trình định danh trong ${this.hours} giờ nên đã bị xoá tự động ` +
      '(người dùng được báo qua email và có thể đăng ký lại):';
    let text = head;
    for (const [i, p] of list.entries()) {
      const province = p.provinceCode ? `, ${PROVINCE_BY_CODE.get(p.provinceCode)?.name ?? p.provinceCode}` : '';
      const line = `\n• ${p.name} (${p.label}${province}) — dừng ở ${p.step}`;
      const more = `\n… và ${list.length - i} tài khoản khác.`;
      if ((text + line).length > 1000 - more.length) {
        text += more;
        return text;
      }
      text += line;
    }
    return text;
  }
}
