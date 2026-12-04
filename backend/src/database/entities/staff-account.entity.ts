import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn,
} from 'typeorm';

export enum StaffRole {
  ADMIN   = 'admin',
  MANAGER = 'manager',
}

/**
 * Tài khoản quản trị. Quản trị viên gốc được cấu hình bằng biến môi trường
 * (ADMIN_USERNAME / ADMIN_PASSWORD_HASH) và quản lý các tài khoản này; người quản lý xử lý người dùng.
 */
@Entity('staff_accounts')
export class StaffAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Chữ thường, không trùng. */
  @Column({ unique: true, length: 50 })
  username: string;

  @Column({ name: 'full_name', length: 100 })
  fullName: string;

  @Column({ name: 'password_hash', select: false })
  passwordHash: string;

  @Column({ type: 'varchar', length: 20, default: StaffRole.MANAGER })
  role: StaffRole;

  /** Các tỉnh (mã 3 chữ số, common/provinces.ts) mà người quản lý này phụ trách. */
  @Column({ name: 'province_codes', type: 'varchar', length: 3, array: true, default: () => "'{}'" })
  provinceCodes: string[];

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Được đặt khi admin tạo tài khoản hoặc đặt lại mật khẩu: người quản lý phải chọn mật khẩu mới. */
  @Column({ name: 'must_change_password', default: true })
  mustChangePassword: boolean;

  /** Token cấp trước thời điểm này bị từ chối (đổi mật khẩu, tài khoản bị vô hiệu hoá). */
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

  /** Xoá mềm: tài khoản không đăng nhập được nữa, nhưng lịch sử (nhật ký hoạt động) vẫn giữ. */
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  /** Hiển thị cho người quản lý khi họ thử đăng nhập. */
  @Column({ name: 'deleted_reason', type: 'varchar', length: 500, nullable: true })
  deletedReason: string | null;

  @Column({ name: 'deleted_by', type: 'varchar', length: 50, nullable: true })
  deletedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
