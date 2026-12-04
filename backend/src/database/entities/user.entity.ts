import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, OneToOne, Index,
} from 'typeorm';
import { Identity } from './identity.entity';

export enum UserRole {
  USER     = 'user',
  ADMIN    = 'admin',
  VERIFIER = 'verifier',
  ISSUER   = 'issuer',
}

@Entity('users')
@Index('idx_users_created_at', ['createdAt'])
@Index('idx_users_last_login', ['lastLoginAt'])
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true, nullable: true })
  phone: string;

  @Column({ unique: true, nullable: true })
  email: string;

  @Column({ name: 'first_name', nullable: true })
  firstName: string;

  @Column({ name: 'last_name', nullable: true })
  lastName: string;

  @Column({ name: 'password_hash' })
  passwordHash: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.USER })
  role: UserRole;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'is_locked', default: false })
  isLocked: boolean;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date;

  @Column({ name: 'login_attempts', default: 0 })
  loginAttempts: number;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt: Date;

  // ── Đặt lại mật khẩu (SHA-256 của token gửi qua email; mặc định không bao giờ được select) ──
  @Column({ name: 'password_reset_hash', type: 'varchar', length: 64, nullable: true, select: false })
  passwordResetHash: string | null;

  @Column({ name: 'password_reset_expires_at', type: 'timestamptz', nullable: true, select: false })
  passwordResetExpiresAt: Date | null;

  @Column({ name: 'password_reset_requested_at', type: 'timestamptz', nullable: true, select: false })
  passwordResetRequestedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @OneToOne(() => Identity, (identity) => identity.user, { nullable: true })
  identity: Identity;
}
