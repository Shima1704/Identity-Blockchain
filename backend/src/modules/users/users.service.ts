import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../../database/entities/user.entity';
import { CreateUserDto } from './user.dto';

const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 12);

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async findById(id: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { id } });
  }

  async findByPhone(phone: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { phone } });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepo
      .createQueryBuilder('u')
      .where('LOWER(u.email) = LOWER(:email)', { email })
      .getOne();
  }

  async findByPhoneOrEmail(phoneOrEmail: string): Promise<User | null> {
    return this.userRepo
      .createQueryBuilder('u')
      .where('u.phone = :v OR LOWER(u.email) = LOWER(:v)', { v: phoneOrEmail })
      .getOne();
  }

  async create(dto: CreateUserDto): Promise<User> {
    if (dto.phone) {
      const exists = await this.findByPhone(dto.phone);
      if (exists) throw new ConflictException('Số điện thoại đã được đăng ký');
    }
    if (dto.email) {
      const exists = await this.findByEmail(dto.email);
      if (exists) throw new ConflictException('Email đã được đăng ký');
    }
    if (!dto.phone && !dto.email) {
      throw new ConflictException('Phải cung cấp số điện thoại hoặc email');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = this.userRepo.create();
    if (dto.phone) user.phone = dto.phone;
    if (dto.email) user.email = dto.email;
    user.firstName = dto.firstName;
    user.lastName = dto.lastName;
    user.passwordHash = passwordHash;
    return this.userRepo.save(user);
  }

  async validatePassword(user: User, password: string): Promise<boolean> {
    return bcrypt.compare(password, user.passwordHash);
  }

  /** Tốn cùng thời gian bcrypt như một lần kiểm tra thật, để thời gian phản hồi không làm lộ tài khoản không tồn tại. */
  async burnPasswordCheck(password: string): Promise<void> {
    await bcrypt.compare(password, DUMMY_HASH);
  }

  async incrementLoginAttempts(id: string): Promise<number> {
    await this.userRepo.increment({ id }, 'loginAttempts', 1);
    const user = await this.findById(id);
    return user?.loginAttempts ?? 0;
  }

  async lockAccount(id: string, minutes = 30): Promise<void> {
    const lockedUntil = new Date(Date.now() + minutes * 60_000);
    await this.userRepo.update(id, { isLocked: true, lockedUntil });
  }

  async resetLoginAttempts(id: string): Promise<void> {
    await this.userRepo.update(id, {
      loginAttempts: 0,
      isLocked: false,
      lockedUntil: undefined,
    });
  }

  /** Bao gồm các cột đặt lại mật khẩu bị ẩn, vốn không được nạp mặc định. */
  async findByEmailWithReset(email: string): Promise<User | null> {
    return this.userRepo
      .createQueryBuilder('u')
      .addSelect(['u.passwordResetHash', 'u.passwordResetExpiresAt', 'u.passwordResetRequestedAt'])
      .where('LOWER(u.email) = LOWER(:email)', { email })
      .getOne();
  }

  async findByResetHash(hash: string): Promise<User | null> {
    return this.userRepo
      .createQueryBuilder('u')
      .addSelect(['u.passwordResetHash', 'u.passwordResetExpiresAt'])
      .where('u.passwordResetHash = :hash', { hash })
      .getOne();
  }

  async setPasswordReset(id: string, hash: string, expiresAt: Date): Promise<void> {
    await this.userRepo.update(id, {
      passwordResetHash: hash,
      passwordResetExpiresAt: expiresAt,
      passwordResetRequestedAt: new Date(),
    });
  }

  /** Đặt mật khẩu mới, dùng hết token đặt lại và gỡ khoá đăng nhập nếu có. */
  async resetPassword(id: string, password: string): Promise<void> {
    await this.userRepo.update(id, {
      passwordHash: await bcrypt.hash(password, 12),
      passwordResetHash: null,
      passwordResetExpiresAt: null,
      loginAttempts: 0,
      isLocked: false,
      lockedUntil: undefined,
    });
  }

  /** `phone: null` là gỡ số điện thoại. */
  async updateContact(id: string, changes: { email?: string; phone?: string | null }): Promise<User> {
    await this.userRepo.update(id, changes as Partial<User>);
    return (await this.findById(id))!;
  }

  async updateLastLogin(id: string): Promise<void> {
    await this.userRepo.update(id, { lastLoginAt: new Date() });
  }

  sanitize(user: User) {
    const { passwordHash, ...safe } = user as any;
    return safe;
  }
}
