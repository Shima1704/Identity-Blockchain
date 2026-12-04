import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/** What a back-office account did. Never contains decrypted personal data. */
export enum AuditAction {
  LOGIN              = 'login',
  LOGIN_FAILED       = 'login_failed',
  PASSWORD_CHANGED   = 'password_changed',
  VIEW_USER          = 'view_user',
  /** No longer produced (staff see the VNChain card instead); kept so older log entries stay readable. */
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
  STAFF_DELETE_DENIED = 'staff_delete_denied',  // wrong administrator password
  STAFF_NOTIFIED     = 'staff_notified',
  INTEGRITY_ALERT    = 'integrity_alert',     // the monitor found data that no longer matches the chain
  DATA_RESTORED      = 'data_restored',
  IDENTITY_ANCHORED  = 'identity_anchored',   // a profile written (again) to the blockchain
  USER_DELETED       = 'user_deleted',        // account and all its data erased (log keeps a masked label)
  CONTACT_CHANGED    = 'contact_changed',     // a citizen confirmed a new email/phone through the emailed link
  BLOCK_LIFTED       = 'block_lifted',        // a deleted account's email/phone/CCCD may register again
}

@Entity('audit_logs')
@Index('idx_audit_created_at', ['createdAt'])
@Index('idx_audit_actor', ['actorId', 'createdAt'])
@Index('idx_audit_target', ['targetId', 'createdAt'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Position in the hash chain (1, 2, 3 …); a gap means an entry was deleted. */
  @Column({ type: 'bigint', unique: true, nullable: true })
  seq: string | null;

  /** Hash of the previous entry (64 zeros for the first one). */
  @Column({ name: 'prev_hash', type: 'varchar', length: 64, nullable: true })
  prevHash: string | null;

  /** HMAC of this entry's content and prevHash: editing any entry breaks every hash after it. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  hash: string | null;

  /** Staff account id, "admin" for the root administrator, or null for a failed login. */
  @Column({ name: 'actor_id', type: 'varchar', length: 64, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_username', length: 50 })
  actorUsername: string;

  @Column({ name: 'actor_role', length: 20 })
  actorRole: string;

  @Column({ type: 'varchar', length: 40 })
  action: AuditAction;

  /** "user" or "staff". */
  @Column({ name: 'target_type', type: 'varchar', length: 20, nullable: true })
  targetType: string | null;

  @Column({ name: 'target_id', type: 'varchar', length: 64, nullable: true })
  targetId: string | null;

  /** Human-readable target (account email/username), so the log stays readable after deletions. */
  @Column({ name: 'target_label', type: 'varchar', length: 150, nullable: true })
  targetLabel: string | null;

  @Column({ type: 'jsonb', nullable: true })
  details: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
