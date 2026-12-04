import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum StaffNotificationKind {
  INTEGRITY       = 'integrity',        // dữ liệu không còn khớp với Blockchain
  WARNING         = 'warning',          // quản trị viên chỉ ra một sai sót
  INFO            = 'info',
  ACCOUNT_DELETED = 'account_deleted',  // tài khoản đã bị xoá; nội dung là lý do
  CONTACT_CHANGED = 'contact_changed',  // một công dân đã đổi email/SĐT (đã xác nhận qua email)
}

/** Tin nhắn từ quản trị viên tới tài khoản quản lý (hiển thị dưới biểu tượng chuông). */
@Entity('staff_notifications')
@Index('idx_staff_notifications_staff', ['staffId', 'createdAt'])
export class StaffNotification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Id tài khoản nhân viên, hoặc "admin" với quản trị viên gốc. */
  @Column({ name: 'staff_id', type: 'varchar', length: 64 })
  staffId: string;

  @Column({ type: 'varchar', length: 20 })
  kind: StaffNotificationKind;

  @Column({ length: 150 })
  title: string;

  @Column({ type: 'varchar', length: 1000 })
  message: string;

  @Column({ name: 'created_by', length: 50 })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;
}
