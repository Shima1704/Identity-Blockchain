import {
  Injectable, UnauthorizedException,
  ConflictException, BadRequestException, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { UsersService } from '../users/users.service';
import { MailService } from '../../common/mail.service';
import { RegisterDto, UpdateAccountDto } from './auth.dto';
import { KycService } from '../kyc/kyc.service';
import { User } from '../../database/entities/user.entity';
import { SessionService } from '../../common/session/session.service';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { ContactChange } from '../../database/entities/contact-change.entity';
import { StaffNotification, StaffNotificationKind } from '../../database/entities/staff-notification.entity';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { AuditService } from '../integrity/audit.service';
import { BlocklistService } from '../../common/blocklist/blocklist.service';

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 30;
const RESET_TTL_MINUTES = 30;
const RESET_COOLDOWN_MS = 60_000;
const CONTACT_TTL_MINUTES = 30;
const CONTACT_COOLDOWN_MS = 60_000;

/** "nguyenvana@gmail.com" → "ng*******@gmail.com", for messages shown on screen. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  const keep = Math.min(2, Math.max(1, local.length - 1));
  return `${local.slice(0, keep)}${'*'.repeat(Math.max(1, local.length - keep))}@${domain}`;
}

/** Same answer whether or not the email exists, so the form cannot be used to discover accounts. */
const FORGOT_PASSWORD_REPLY = {
  message: 'Nếu email này đã đăng ký, chúng tôi đã gửi liên kết đặt lại mật khẩu. Vui lòng kiểm tra hộp thư (kể cả thư rác).',
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const INVALID_LOGIN = 'Email/số điện thoại hoặc mật khẩu không đúng';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private config: ConfigService,
    private mail: MailService,
    private kyc: KycService,
    private sessions: SessionService,
    @InjectRepository(ContactChange) private contactChanges: Repository<ContactChange>,
    @InjectRepository(StaffNotification) private notifications: Repository<StaffNotification>,
    private audit: AuditService,
    private blocklist: BlocklistService,
  ) {}

  /** Emails a single-use reset link. Only the SHA-256 of the token is stored. */
  async forgotPassword(email: string) {
    const user = await this.usersService.findByEmailWithReset(email.trim());
    if (!user || !user.isActive) return FORGOT_PASSWORD_REPLY;

    const last = user.passwordResetRequestedAt?.getTime() ?? 0;
    if (Date.now() - last < RESET_COOLDOWN_MS) return FORGOT_PASSWORD_REPLY;

    const token = randomBytes(32).toString('hex');
    await this.usersService.setPasswordReset(user.id, sha256(token), new Date(Date.now() + RESET_TTL_MINUTES * 60_000));

    const link = `${this.config.get<string>('frontendUrl')}/reset-password?token=${token}`;
    const name = [user.lastName, user.firstName].filter(Boolean).join(' ') || user.email;
    // Not awaited: the user gets an answer immediately while the email goes out in the background.
    // Answering only after the send would also leak, through timing, which emails exist.
    this.mail.sendPasswordReset(user.email, name, link, RESET_TTL_MINUTES).catch(err =>
      this.logger.error(`Password reset email to user=${user.id} failed: ${(err as Error).message}`),
    );
    return FORGOT_PASSWORD_REPLY;
  }

  async resetPassword(token: string, password: string) {
    const user = await this.usersService.findByResetHash(sha256(token));
    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      throw new BadRequestException('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.');
    }
    await this.usersService.resetPassword(user.id, password);
    // Whoever knew the old password may hold a session: end them all.
    await this.sessions.revokeAll('user', user.id);
    this.logger.log(`Password reset completed for user=${user.id}`);
    return { message: 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.' };
  }

  /**
   * Creates the account and signs the user in. An existing phone/email is always a conflict:
   * registration must never log anyone in, otherwise it becomes a password-guessing endpoint
   * without the login lockout.
   */
  async register(dto: RegisterDto) {
    if (!dto.phone && !dto.email) {
      throw new BadRequestException('Vui lòng nhập số điện thoại hoặc email');
    }
    await this.blocklist.assertAllowed({ email: dto.email, phone: dto.phone });
    const taken = [
      dto.email && (await this.usersService.findByEmail(dto.email)) ? 'Email' : null,
      dto.phone && (await this.usersService.findByPhone(dto.phone)) ? 'Số điện thoại' : null,
    ].filter(Boolean);
    if (taken.length) {
      throw new ConflictException(
        `${taken.join(' và ')} đã được đăng ký. Hãy đăng nhập, hoặc dùng "Quên mật khẩu" nếu bạn không nhớ mật khẩu.`,
      );
    }

    const user = await this.usersService.create({
      lastName:  dto.lastName,
      firstName: dto.firstName,
      phone:     dto.phone,
      email:     dto.email,
      password:  dto.password,
    });

    return {
      message: 'Đăng ký thành công. Vui lòng tiếp tục xác thực CCCD và khuôn mặt.',
      user: this.usersService.sanitize(user),
      access_token: this.signUser(user),
    };
  }

  /** New access token for the owner of a refreshed session, if the account is still usable. */
  async accessTokenFor(userId: string): Promise<{ access_token: string; user: ReturnType<UsersService['sanitize']> } | null> {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isActive) return null;
    return { access_token: this.signUser(user), user: this.usersService.sanitize(user) };
  }

  private signUser(user: User): string {
    return this.jwtService.sign({ sub: user.id, phone: user.phone, email: user.email, role: user.role, isAdmin: false });
  }

  /**
   * Sign-in for citizens only. The admin account signs in exclusively at /admin/login
   * (StaffService.login); staff usernames typed here are treated like any unknown account.
   */
  async login(phoneOrEmail: string, password: string) {
    // Unknown account and wrong password get the same message and take the
    // same bcrypt time, so the form cannot be used to find out which phones/emails are registered.
    const user = await this.usersService.findByPhoneOrEmail(phoneOrEmail);
    if (!user || !user.isActive) {
      await this.usersService.burnPasswordCheck(password);
      throw new UnauthorizedException(INVALID_LOGIN);
    }

    if (user.isLocked) {
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
        throw new UnauthorizedException(
          `Tài khoản tạm khoá do nhập sai mật khẩu nhiều lần. Thử lại sau ${minutes} phút hoặc dùng "Quên mật khẩu".`,
        );
      }
      await this.usersService.resetLoginAttempts(user.id);
    }

    if (!(await this.usersService.validatePassword(user, password))) {
      const attempts = await this.usersService.incrementLoginAttempts(user.id);
      if (attempts >= MAX_ATTEMPTS) {
        await this.usersService.lockAccount(user.id, LOCK_MINUTES);
        throw new UnauthorizedException(
          `Nhập sai quá ${MAX_ATTEMPTS} lần. Tài khoản tạm khoá ${LOCK_MINUTES} phút; bạn có thể dùng "Quên mật khẩu" để mở khoá ngay.`,
        );
      }
      throw new UnauthorizedException(INVALID_LOGIN);
    }

    await this.usersService.resetLoginAttempts(user.id);
    await this.usersService.updateLastLogin(user.id);

    return {
      access_token: this.signUser(user),
      user: this.usersService.sanitize(user),
      isAdmin: false,
    };
  }

  /**
   * Self-service edit, confirmed with the current password. The residence changes at once; a new
   * email or phone only once the emailed link is opened (confirmContactChange): the link goes to the
   * new email when the email changes (proving it belongs to the user), otherwise to the current one.
   */
  async updateAccount(user: User, dto: UpdateAccountDto, ip: string | null = null) {
    // 400, not 401: the session is valid, only the confirmation is wrong (a 401 would sign the user out).
    if (!(await this.usersService.validatePassword(user, dto.currentPassword))) {
      throw new BadRequestException('Mật khẩu hiện tại không đúng');
    }

    const contact: { email?: string; phone?: string | null } = {};
    if (dto.email !== undefined && dto.email !== user.email?.toLowerCase()) {
      await this.assertEmailFree(dto.email, user.id);
      contact.email = dto.email;
    }
    if (dto.phone !== undefined && (dto.phone || null) !== (user.phone || null)) {
      if (dto.phone) await this.assertPhoneFree(dto.phone, user.id);
      contact.phone = dto.phone || null;
    }
    // The account must keep a way to sign in.
    const emailAfter = contact.email ?? user.email;
    const phoneAfter = 'phone' in contact ? contact.phone : user.phone;
    if (!emailAfter && !phoneAfter) {
      throw new BadRequestException('Tài khoản cần có ít nhất email hoặc số điện thoại để đăng nhập');
    }

    await this.blocklist.assertAllowed({ email: contact.email, phone: contact.phone });
    const contactChanges = Object.keys(contact).length > 0;
    const sendTo = contact.email ?? user.email;
    if (contactChanges && !sendTo) {
      throw new BadRequestException('Tài khoản chưa có email để gửi liên kết xác nhận. Hãy thêm email trước.');
    }
    if (contactChanges) {
      const last = await this.contactChanges.findOne({ where: { userId: user.id }, order: { createdAt: 'DESC' } });
      if (last && Date.now() - last.createdAt.getTime() < CONTACT_COOLDOWN_MS) {
        throw new BadRequestException('Bạn vừa gửi yêu cầu. Vui lòng đợi 1 phút rồi thử lại.');
      }
    }

    if (dto.address !== undefined) await this.kyc.updateAddress(user.id, dto.address);
    if (!contactChanges) {
      return { message: 'Đã cập nhật thông tin', user: this.usersService.sanitize(user), pending: null };
    }

    // Only the latest link works.
    await this.contactChanges.update({ userId: user.id, confirmedAt: IsNull(), cancelledAt: IsNull() }, { cancelledAt: new Date() });
    const token = randomBytes(32).toString('hex');
    await this.contactChanges.save(this.contactChanges.create({
      userId: user.id,
      newEmail: contact.email ?? null,
      changePhone: 'phone' in contact,
      newPhone: 'phone' in contact ? contact.phone ?? null : null,
      tokenHash: sha256(token),
      sentTo: sendTo!,
      expiresAt: new Date(Date.now() + CONTACT_TTL_MINUTES * 60_000),
      ip: ip?.slice(0, 64) ?? null,
    }));

    const name = this.displayName(user);
    const link = `${this.config.get<string>('frontendUrl')}/confirm-contact?token=${token}`;
    try {
      await this.mail.sendContactChangeConfirm(sendTo!, name, link, this.describe(user, contact), CONTACT_TTL_MINUTES);
    } catch (err) {
      this.logger.error(`Contact change email for user=${user.id} failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Không gửi được email xác nhận. Vui lòng thử lại sau.');
    }
    if (contact.email && user.email) {
      this.mail.sendEmailChangeRequested(user.email, name, contact.email).catch(err =>
        this.logger.error(`Email-change notice for user=${user.id} failed: ${(err as Error).message}`),
      );
    }
    this.logger.log(`User=${user.id} requested a change of ${Object.keys(contact).join(', ')}`);

    const saved = dto.address !== undefined ? 'Đã lưu nơi thường trú. ' : '';
    return {
      message: `${saved}Đã gửi liên kết xác nhận tới ${maskEmail(sendTo!)}. ` +
        `${contact.email ? 'Email' : 'Số điện thoại'}${contact.email && 'phone' in contact ? ' và số điện thoại' : ''} ` +
        `chỉ được đổi sau khi bạn mở liên kết (hết hạn sau ${CONTACT_TTL_MINUTES} phút).`,
      user: this.usersService.sanitize(user),
      pending: { email: contact.email ?? null, phone: 'phone' in contact ? contact.phone ?? '' : null, sentTo: maskEmail(sendTo!) },
    };
  }

  /** Applies a requested email/phone change from the emailed link, and tells the administrator. */
  async confirmContactChange(token: string, ip: string | null = null) {
    const invalid = new BadRequestException(
      'Liên kết xác nhận không hợp lệ, đã được dùng, đã bị thay bằng yêu cầu mới hơn hoặc đã hết hạn.',
    );
    const req = await this.contactChanges.findOne({ where: { tokenHash: sha256(token) } });
    if (!req || req.confirmedAt || req.cancelledAt || req.expiresAt < new Date()) throw invalid;
    const user = await this.usersService.findById(req.userId);
    if (!user || !user.isActive) throw invalid;

    const contact: { email?: string; phone?: string | null } = {};
    if (req.newEmail) {
      await this.assertEmailFree(req.newEmail, user.id);   // someone may have taken it meanwhile
      contact.email = req.newEmail;
    }
    if (req.changePhone) {
      if (req.newPhone) await this.assertPhoneFree(req.newPhone, user.id);
      contact.phone = req.newPhone;
    }
    await this.blocklist.assertAllowed({ email: contact.email, phone: contact.phone });
    // Single use, even if the link is opened twice at the same moment.
    const claimed = await this.contactChanges.update({ id: req.id, confirmedAt: IsNull(), cancelledAt: IsNull() }, { confirmedAt: new Date() });
    if (!claimed.affected) throw invalid;

    const before = { email: user.email ?? null, phone: user.phone ?? null };
    await this.usersService.updateContact(user.id, contact);
    const after = { email: contact.email ?? before.email, phone: 'phone' in contact ? contact.phone ?? null : before.phone };
    const name = this.displayName(user);

    if (contact.email && before.email) {
      this.mail.sendEmailChanged(before.email, name, contact.email).catch(err =>
        this.logger.error(`Email-changed notice for user=${user.id} failed: ${(err as Error).message}`),
      );
    }

    const lines = this.describe(user, contact);
    const label = before.email || before.phone || user.id;
    await this.notifications.save(this.notifications.create({
      staffId: 'admin',
      kind: StaffNotificationKind.CONTACT_CHANGED,
      title: 'Người dùng đổi thông tin liên hệ',
      message: `${name} (${label}) đã xác nhận qua email: ${lines.join('; ')}.`.slice(0, 1000),
      createdBy: 'system',
    }));
    await this.audit.log(
      { id: user.id, username: (before.email || before.phone || 'user').slice(0, 50), role: 'user' },
      AuditAction.CONTACT_CHANGED,
      { type: 'user', id: user.id, label: after.email || after.phone || user.id },
      {
        ...(contact.email !== undefined ? { email: { from: before.email, to: after.email } } : {}),
        ...('phone' in contact ? { phone: { from: before.phone, to: after.phone } } : {}),
        confirmed_via: req.sentTo,
      },
      ip,
    );
    this.logger.log(`User=${user.id} confirmed a change of ${Object.keys(contact).join(', ')}`);

    return {
      message: contact.email
        ? `Đã đổi thông tin. Từ nay bạn đăng nhập bằng ${contact.email}${'phone' in contact && contact.phone ? ` hoặc ${contact.phone}` : ''}.`
        : 'Đã đổi số điện thoại.',
      user: this.usersService.sanitize({ ...user, ...contact } as User),
    };
  }

  private async assertEmailFree(email: string, userId: string) {
    const owner = await this.usersService.findByEmail(email);
    if (owner && owner.id !== userId) throw new ConflictException('Email này đã được tài khoản khác sử dụng');
  }

  private async assertPhoneFree(phone: string, userId: string) {
    const owner = await this.usersService.findByPhone(phone);
    if (owner && owner.id !== userId) throw new ConflictException('Số điện thoại này đã được tài khoản khác sử dụng');
  }

  private displayName(user: User): string {
    return [user.lastName, user.firstName].filter(Boolean).join(' ') || user.email || user.phone || 'bạn';
  }

  /** Human-readable lines, e.g. "Email: a@x.vn → b@y.vn". */
  private describe(user: User, contact: { email?: string; phone?: string | null }): string[] {
    const lines: string[] = [];
    if (contact.email !== undefined) lines.push(`Email: ${user.email || '(chưa có)'} → ${contact.email}`);
    if ('phone' in contact) lines.push(`Số điện thoại: ${user.phone || '(chưa có)'} → ${contact.phone || '(gỡ bỏ)'}`);
    return lines;
  }

  /** Lấy thông tin user hiện tại */
  async me(user: User) {
    return this.usersService.sanitize(user);
  }
}
