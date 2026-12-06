import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Loại đồng ý người dùng đã cho:
 * - terms: đồng ý Chính sách quyền riêng tư lúc đăng ký tài khoản.
 * - cccd_image: đồng ý cho chụp, lưu (mã hoá) và đọc ảnh CCCD, ngay trước khi tải ảnh CCCD lên.
 * - face: đồng ý cho xử lý dữ liệu khuôn mặt (sinh trắc học), ngay trước khi bật camera quét mặt.
 */
export enum ConsentKind {
  TERMS      = 'terms',
  CCCD_IMAGE = 'cccd_image',
  FACE       = 'face',
}

/** Một lần người dùng đồng ý: loại, phiên bản chính sách, thời điểm đồng ý và (nếu có) thời điểm rút lại. */
@Entity('user_consents')
@Index('idx_user_consents_user_kind', ['userId', 'kind'])
export class UserConsent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  kind: ConsentKind;

  @Column({ name: 'policy_version', type: 'varchar', length: 20 })
  policyVersion: string;

  @CreateDateColumn({ name: 'granted_at', type: 'timestamptz' })
  grantedAt: Date;

  @Column({ name: 'withdrawn_at', type: 'timestamptz', nullable: true })
  withdrawnAt: Date | null;
}
