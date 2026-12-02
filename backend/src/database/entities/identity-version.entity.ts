import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Every legitimate state of a profile (encrypted). When the database is tampered with, the
 * version whose hash equals the hash on the blockchain is the trusted copy to restore from;
 * a tampered history row cannot be used because its recomputed hash would not match the chain.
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

  /** AES-encrypted JSON of the profile fields and KYC status. */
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
