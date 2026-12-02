import {
  Injectable, UnauthorizedException,
  ConflictException, BadRequestException, Logger,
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

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 30;
const RESET_TTL_MINUTES = 30;
const RESET_COOLDOWN_MS = 60_000;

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

  /** Self-service edit of email, phone and residence, confirmed with the current password. */
  async updateAccount(user: User, dto: UpdateAccountDto) {
    // 400, not 401: the session is valid, only the confirmation is wrong (a 401 would sign the user out).
    if (!(await this.usersService.validatePassword(user, dto.currentPassword))) {
      throw new BadRequestException('Mật khẩu hiện tại không đúng');
    }

    const contact: { email?: string; phone?: string | null } = {};
    if (dto.email !== undefined && dto.email !== user.email?.toLowerCase()) {
      const owner = await this.usersService.findByEmail(dto.email);
      if (owner && owner.id !== user.id) throw new ConflictException('Email này đã được tài khoản khác sử dụng');
      contact.email = dto.email;
    }
    if (dto.phone !== undefined && (dto.phone || null) !== (user.phone || null)) {
      if (dto.phone) {
        const owner = await this.usersService.findByPhone(dto.phone);
        if (owner && owner.id !== user.id) throw new ConflictException('Số điện thoại này đã được tài khoản khác sử dụng');
      }
      contact.phone = dto.phone || null;
    }
    // The account must keep a way to sign in.
    const emailAfter = contact.email ?? user.email;
    const phoneAfter = 'phone' in contact ? contact.phone : user.phone;
    if (!emailAfter && !phoneAfter) {
      throw new BadRequestException('Tài khoản cần có ít nhất email hoặc số điện thoại để đăng nhập');
    }

    if (dto.address !== undefined) await this.kyc.updateAddress(user.id, dto.address);
    const updated = Object.keys(contact).length ? await this.usersService.updateContact(user.id, contact) : user;

    if (contact.email && user.email) {
      const name = [user.lastName, user.firstName].filter(Boolean).join(' ') || user.email;
      this.mail.sendEmailChanged(user.email, name, contact.email).catch(err =>
        this.logger.error(`Email-changed notice for user=${user.id} failed: ${(err as Error).message}`),
      );
    }
    if (Object.keys(contact).length) this.logger.log(`User=${user.id} updated ${Object.keys(contact).join(', ')}`);

    return { message: 'Đã cập nhật thông tin', user: this.usersService.sanitize(updated) };
  }

  /** Lấy thông tin user hiện tại */
  async me(user: User) {
    return this.usersService.sanitize(user);
  }
}
