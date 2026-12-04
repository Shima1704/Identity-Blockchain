import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Mọi trạng thái hợp lệ của một hồ sơ (đã mã hoá). Khi database bị sửa trái phép,
 * phiên bản có mã băm bằng mã băm trên Blockchain là bản tin cậy để khôi phục;
 * một dòng lịch sử bị sửa không dùng được vì mã băm tính lại sẽ không khớp với chuỗi.
 */
@Entity('identity_versions')
@Index('idx_identity_versions_identity', ['identityId', 'version'])
export class IdentityVersion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'identity_id', type: 'uuid' })
  identityId: string;

  @Column({ type: 'int' })
  version: number;

  /** JSON đã mã hoá AES của các trường hồ sơ và trạng thái KYC. */
  @Column({ name: 'data_enc', type: 'text' })
  dataEnc: string;

  @Column({ name: 'data_hash', type: 'varchar', length: 64 })
  dataHash: string;

  @Column({ name: 'hash_version', type: 'smallint' })
  hashVersion: number;

  /** kyc_completed, address_changed, hash_upgrade, kyc_rejected, restored, anchored. */
  @Column({ type: 'varchar', length: 30 })
  reason: string;

  @Column({ name: 'created_by', type: 'varchar', length: 50 })
  createdBy: string;

  @Column({ name: 'tx_hash', type: 'varchar', length: 80, nullable: true })
  txHash: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
