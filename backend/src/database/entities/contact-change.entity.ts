import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Yêu cầu đổi email và/hoặc số điện thoại của công dân. Chỉ có hiệu lực khi link gửi trong email
 * được mở (email mới khi đổi email, email hiện tại khi đổi số điện thoại).
 * Chỉ lưu SHA-256 của token trong link.
 */
@Entity('contact_changes')
@Index('idx_contact_changes_user', ['userId', 'createdAt'])
export class ContactChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** Email mới, hoặc null khi giữ nguyên email. */
  @Column({ name: 'new_email', type: 'varchar', length: 255, nullable: true })
  newEmail: string | null;

  /** Có đổi số điện thoại không; newPhone null với changePhone true là gỡ số điện thoại. */
  @Column({ name: 'change_phone', type: 'boolean', default: false })
  changePhone: boolean;

  @Column({ name: 'new_phone', type: 'varchar', length: 20, nullable: true })
  newPhone: string | null;

  @Column({ name: 'token_hash', type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  /** Địa chỉ đã nhận link xác nhận. */
  @Column({ name: 'sent_to', type: 'varchar', length: 255 })
  sentTo: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;

  /** Bị thay bằng một yêu cầu mới hơn (chỉ link mới nhất còn dùng được). */
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
