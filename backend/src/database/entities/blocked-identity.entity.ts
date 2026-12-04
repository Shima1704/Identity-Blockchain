import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Contacts and CCCD of an account the administrator deleted without allowing it to register again.
 * Only keyed hashes are kept (the account's data is gone); a block is lifted, never deleted, so the
 * history stays.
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

  /** Masked contact shown to the administrator, e.g. "do***@gmail.com". */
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
