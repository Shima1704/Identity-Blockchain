import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum StaffNotificationKind {
  INTEGRITY       = 'integrity',        // data no longer matches the blockchain
  WARNING         = 'warning',          // the administrator points out a mistake
  INFO            = 'info',
  ACCOUNT_DELETED = 'account_deleted',  // the account was deleted; the message is the reason
  CONTACT_CHANGED = 'contact_changed',  // a citizen changed their email/phone (confirmed by email)
}

/** Messages from the administrator to a manager account (shown under the bell icon). */
@Entity('staff_notifications')
@Index('idx_staff_notifications_staff', ['staffId', 'createdAt'])
export class StaffNotification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Staff account id, or "admin" for the root administrator. */
  @Column({ name: 'staff_id', type: 'varchar', length: 64 })
  staffId: string;

  @Column({ type: 'varchar', length: 20 })
  kind: StaffNotificationKind;

  @Column({ length: 150 })
  title: string;

  @Column({ type: 'varchar', length: 1000 })
  message: string;

  @Column({ name: 'created_by', length: 50 })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;
}
