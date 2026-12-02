import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A requested change of a citizen's email and/or phone. It takes effect only when the emailed
 * link is opened (the new email for an email change, the current email for a phone change).
 * Only the SHA-256 of the link's token is stored.
 */
@Entity('contact_changes')
@Index('idx_contact_changes_user', ['userId', 'createdAt'])
export class ContactChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** New email, or null when the email stays. */
  @Column({ name: 'new_email', type: 'varchar', length: 255, nullable: true })
  newEmail: string | null;

  /** Whether the phone changes; newPhone null with changePhone true removes the phone. */
  @Column({ name: 'change_phone', type: 'boolean', default: false })
  changePhone: boolean;

  @Column({ name: 'new_phone', type: 'varchar', length: 20, nullable: true })
  newPhone: string | null;

  @Column({ name: 'token_hash', type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  /** Address the confirmation link was sent to. */
  @Column({ name: 'sent_to', type: 'varchar', length: 255 })
  sentTo: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;

  /** Replaced by a newer request (only the latest link works). */
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
