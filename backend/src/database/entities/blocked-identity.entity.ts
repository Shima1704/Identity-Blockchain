import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Thông tin liên hệ và CCCD của tài khoản mà quản trị viên đã xoá và không cho đăng ký lại.
 * Chỉ giữ mã băm có khoá (dữ liệu của tài khoản đã bị xoá); mục chặn chỉ được gỡ, không bao giờ bị xoá, để
 * lịch sử vẫn còn.
 */
@Entity('blocked_identities')
@Index('idx_blocked_email', ['emailHash'])
@Index('idx_blocked_phone', ['phoneHash'])
@Index('idx_blocked_cccd', ['cccdHash'])
export class BlockedIdentity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'email_hash', type: 'varchar', length: 64, nullable: true })
  emailHash: string | null;

  @Column({ name: 'phone_hash', type: 'varchar', length: 64, nullable: true })
  phoneHash: string | null;

  @Column({ name: 'cccd_hash', type: 'varchar', length: 64, nullable: true })
  cccdHash: string | null;

  /** Thông tin liên hệ đã che hiển thị cho quản trị viên, ví dụ "do***@gmail.com". */
  @Column({ type: 'varchar', length: 150 })
  label: string;

  @Column({ type: 'varchar', length: 300 })
  reason: string;

  @Column({ name: 'created_by', type: 'varchar', length: 50 })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'lifted_at', type: 'timestamptz', nullable: true })
  liftedAt: Date | null;

  @Column({ name: 'lifted_by', type: 'varchar', length: 50, nullable: true })
  liftedBy: string | null;
}
