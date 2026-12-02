import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** A point of the activity-log hash chain that was written to the blockchain (IdentityRegistry.anchorAuditLog). */
@Entity('audit_anchors')
export class AuditAnchor {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'bigint', unique: true })
  seq: string;

  @Column({ type: 'varchar', length: 64 })
  hash: string;

  @Column({ name: 'tx_hash', type: 'varchar', length: 80 })
  txHash: string;

  @Column({ name: 'block_number', type: 'bigint', nullable: true })
  blockNumber: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
