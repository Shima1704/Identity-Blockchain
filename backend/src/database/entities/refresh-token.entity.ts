import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One refresh token of a sign-in session. Only the SHA-256 of the token is stored. Each refresh
 * marks the token used and issues a new one in the same family; presenting a used token again
 * means it was copied, and the whole family is revoked.
 */
@Entity('refresh_tokens')
@Index('idx_refresh_tokens_subject', ['subjectType', 'subjectId'])
@Index('idx_refresh_tokens_family', ['familyId'])
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** "user" (citizen) or "staff" (manager or the root administrator). */
  @Column({ name: 'subject_type', type: 'varchar', length: 10 })
  subjectType: 'user' | 'staff';

  /** users.id, staff_accounts.id, or "admin". */
  @Column({ name: 'subject_id', type: 'varchar', length: 64 })
  subjectId: string;

  /** All tokens of one sign-in share a family (one device / browser session). */
  @Column({ name: 'family_id', type: 'uuid' })
  familyId: string;

  @Column({ name: 'token_hash', type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  /** Binds the session to the credentials it was opened with (e.g. the admin password hash). */
  @Column({ type: 'varchar', length: 64, nullable: true })
  fingerprint: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  /** Absolute end of the session, however often it is refreshed. */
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
