import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn,
} from 'typeorm';

export enum StaffRole {
  ADMIN   = 'admin',
  MANAGER = 'manager',
}

/**
 * Back-office accounts. The root administrator is configured in the environment
 * (ADMIN_USERNAME / ADMIN_PASSWORD_HASH) and manages these accounts; managers handle users.
 */
@Entity('staff_accounts')
export class StaffAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Lower-case, unique. */
  @Column({ unique: true, length: 50 })
  username: string;

  @Column({ name: 'full_name', length: 100 })
  fullName: string;

  @Column({ name: 'password_hash', select: false })
  passwordHash: string;

  @Column({ type: 'varchar', length: 20, default: StaffRole.MANAGER })
  role: StaffRole;

  /** Provinces (3-digit codes, common/provinces.ts) this manager is responsible for. */
  @Column({ name: 'province_codes', type: 'varchar', length: 3, array: true, default: () => "'{}'" })
  provinceCodes: string[];

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Set when an admin creates the account or resets its password: the manager must choose a new one. */
  @Column({ name: 'must_change_password', default: true })
  mustChangePassword: boolean;

  /** Tokens issued before this moment are rejected (password changed, account disabled). */
  @Column({ name: 'password_changed_at', type: 'timestamptz', default: () => 'now()' })
  passwordChangedAt: Date;

  @Column({ name: 'failed_logins', default: 0 })
  failedLogins: number;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @Column({ name: 'created_by', length: 50 })
  createdBy: string;

  /** Soft delete: the account can no longer sign in, but its history (activity log) is kept. */
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  /** Shown to the manager when they try to sign in. */
  @Column({ name: 'deleted_reason', type: 'varchar', length: 500, nullable: true })
  deletedReason: string | null;

  @Column({ name: 'deleted_by', type: 'varchar', length: 50, nullable: true })
  deletedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
