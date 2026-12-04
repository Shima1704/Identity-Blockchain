import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Một refresh token của một phiên đăng nhập. Chỉ lưu SHA-256 của token. Mỗi lần làm mới
 * đánh dấu token đã dùng và cấp token mới cùng họ; gửi lại token đã dùng
 * nghĩa là nó bị sao chép, và cả họ token bị thu hồi.
 */
@Entity('refresh_tokens')
@Index('idx_refresh_tokens_subject', ['subjectType', 'subjectId'])
@Index('idx_refresh_tokens_family', ['familyId'])
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** "user" (công dân) hoặc "staff" (quản lý hoặc quản trị viên gốc). */
  @Column({ name: 'subject_type', type: 'varchar', length: 10 })
  subjectType: 'user' | 'staff';

  /** users.id, staff_accounts.id, hoặc "admin". */
  @Column({ name: 'subject_id', type: 'varchar', length: 64 })
  subjectId: string;

  /** Mọi token của một lần đăng nhập thuộc cùng một họ (một thiết bị / phiên trình duyệt). */
  @Column({ name: 'family_id', type: 'uuid' })
  familyId: string;

  @Column({ name: 'token_hash', type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  /** Gắn phiên với thông tin đăng nhập lúc mở phiên (ví dụ mã băm mật khẩu admin). */
  @Column({ type: 'varchar', length: 64, nullable: true })
  fingerprint: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  /** Thời điểm kết thúc tuyệt đối của phiên, dù được làm mới bao nhiêu lần. */
  @Column({ name: 'family_expires_at', type: 'timestamptz' })
  familyExpiresAt: Date;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 200, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
