import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/** Việc một tài khoản quản trị đã làm. Không bao giờ chứa dữ liệu cá nhân đã giải mã. */
export enum AuditAction {
  LOGIN              = 'login',
  LOGIN_FAILED       = 'login_failed',
  PASSWORD_CHANGED   = 'password_changed',
  VIEW_USER          = 'view_user',
  VIEW_CCCD_NUMBER   = 'view_cccd_number',  // nhân viên bấm "Hiện" để xem đủ 12 số CCCD (mặc định luôn che)
  /** Không còn được tạo (nhân viên xem thẻ VNChain thay thế); giữ lại để các mục nhật ký cũ vẫn đọc được. */
  VIEW_CCCD_IMAGE    = 'view_cccd_image',
  KYC_APPROVED       = 'kyc_approved',
  KYC_REJECTED       = 'kyc_rejected',
  USER_DISABLED      = 'user_disabled',
  USER_ENABLED       = 'user_enabled',
  USER_UNLOCKED      = 'user_unlocked',
  STAFF_CREATED      = 'staff_created',
  STAFF_DISABLED     = 'staff_disabled',
  STAFF_ENABLED      = 'staff_enabled',
  STAFF_PASSWORD_RESET = 'staff_password_reset',
  STAFF_PROVINCES_CHANGED = 'staff_provinces_changed',
  STAFF_DELETED      = 'staff_deleted',
  STAFF_DELETE_DENIED = 'staff_delete_denied',  // sai mật khẩu quản trị viên
  STAFF_NOTIFIED     = 'staff_notified',
  INTEGRITY_ALERT    = 'integrity_alert',     // bộ giám sát phát hiện dữ liệu không còn khớp với chuỗi
  DATA_RESTORED      = 'data_restored',
  IDENTITY_ANCHORED  = 'identity_anchored',   // một hồ sơ được ghi (lại) lên Blockchain
  USER_DELETED       = 'user_deleted',        // tài khoản và toàn bộ dữ liệu bị xoá (nhật ký giữ nhãn đã che)
  CONTACT_CHANGED    = 'contact_changed',     // một công dân xác nhận email/SĐT mới qua link gửi trong email
  BLOCK_LIFTED       = 'block_lifted',        // email/SĐT/CCCD của một tài khoản đã xoá được phép đăng ký lại
}

@Entity('audit_logs')
@Index('idx_audit_created_at', ['createdAt'])
@Index('idx_audit_actor', ['actorId', 'createdAt'])
@Index('idx_audit_target', ['targetId', 'createdAt'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Vị trí trong chuỗi mã băm (1, 2, 3 …); có khoảng trống nghĩa là một mục đã bị xoá. */
  @Column({ type: 'bigint', unique: true, nullable: true })
  seq: string | null;

  /** Mã băm của mục trước (64 số 0 với mục đầu tiên). */
  @Column({ name: 'prev_hash', type: 'varchar', length: 64, nullable: true })
  prevHash: string | null;

  /** HMAC của nội dung mục này và prevHash: sửa bất kỳ mục nào sẽ làm hỏng mọi mã băm sau nó. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  hash: string | null;

  /** Id tài khoản nhân viên, "admin" với quản trị viên gốc, hoặc null với lần đăng nhập thất bại. */
  @Column({ name: 'actor_id', type: 'varchar', length: 64, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_username', length: 50 })
  actorUsername: string;

  @Column({ name: 'actor_role', length: 20 })
  actorRole: string;

  @Column({ type: 'varchar', length: 40 })
  action: AuditAction;

  /** "user" hoặc "staff". */
  @Column({ name: 'target_type', type: 'varchar', length: 20, nullable: true })
  targetType: string | null;

  @Column({ name: 'target_id', type: 'varchar', length: 64, nullable: true })
  targetId: string | null;

  /** Đối tượng dễ đọc (email/tên đăng nhập của tài khoản), để nhật ký vẫn đọc được sau khi xoá. */
  @Column({ name: 'target_label', type: 'varchar', length: 150, nullable: true })
  targetLabel: string | null;

  @Column({ type: 'jsonb', nullable: true })
  details: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
