import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn,
  ManyToOne, JoinColumn, Index,
} from 'typeorm';
import { User } from './user.entity';

export enum KycStatus {
  PENDING    = 'pending',
  PROCESSING = 'processing',
  VERIFIED   = 'verified',
  REJECTED   = 'rejected',
  EXPIRED    = 'expired',
}

/** Manual review by a manager, for profiles the automatic checks could not fully confirm. */
export enum ReviewStatus {
  NONE     = 'none',      // nothing to review
  PENDING  = 'pending',   // waiting for a manager
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum DidStatus {
  ACTIVE    = 'active',
  REVOKED   = 'revoked',
  SUSPENDED = 'suspended',
}

/** Outcome of the last integrity check (stored as jsonb). */
export interface IntegrityDetail {
  dbMatch: boolean;
  chain: string;
  statusMatch?: boolean;
  hashVersion: number;
  changedFields: string[];
  restorable: boolean;
}

@Entity('identities')
// One verified identity per CCCD, enforced by the database even under concurrent completions.
@Index('uq_identities_cccd_hash_completed', ['cccdHash'], { unique: true, where: "kyc_step = 'completed'" })
@Index('idx_identities_user', ['userId'])
@Index('idx_identities_review', ['reviewStatus', 'kycVerifiedAt'])
@Index('idx_identities_province', ['provinceCode', 'kycStep'])
export class Identity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { eager: false })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  // ── Blockchain ─────────────────────────────
  @Column({ unique: true })
  did: string;

  @Column({ name: 'did_status', type: 'varchar', default: DidStatus.ACTIVE })
  didStatus: DidStatus;

  // ── Encrypted personal data (AES-256) ──────
  @Column({ name: 'full_name_enc', type: 'text' })
  fullNameEnc: string;

  @Column({ name: 'dob_enc', type: 'text' })
  dobEnc: string;

  @Column({ name: 'gender_enc', type: 'text' })
  genderEnc: string;

  @Column({ name: 'hometown_enc', type: 'text' })
  hometownEnc: string;

  @Column({ name: 'address_enc', type: 'text' })
  addressEnc: string;

  @Column({ name: 'nationality_enc', type: 'text', nullable: true })
  nationalityEnc: string;

  @Column({ name: 'cccd_number_enc', type: 'text', unique: true })
  cccdNumberEnc: string;

  @Column({ name: 'cccd_issue_date_enc', type: 'text', nullable: true })
  cccdIssueDateEnc: string;

  @Column({ name: 'cccd_expiry_enc', type: 'text' })
  cccdExpiryEnc: string;

  @Column({ name: 'cccd_issued_by_enc', type: 'text', nullable: true })
  cccdIssuedByEnc: string;

  // ── Integrity hash ─────────────────────────
  @Column({ name: 'data_hash' })
  dataHash: string;

  // ── KYC ────────────────────────────────────
  @Column({ name: 'kyc_status', type: 'varchar', default: KycStatus.PENDING })
  kycStatus: KycStatus;

  @Column({ name: 'kyc_verified_at', type: 'timestamptz', nullable: true })
  kycVerifiedAt: Date;

  @Column({ name: 'kyc_score', type: 'decimal', precision: 5, scale: 2, nullable: true })
  kycScore: number;

  @Column({ name: 'face_match_score', type: 'decimal', precision: 5, scale: 2, nullable: true })
  faceMatchScore: number;

  // ── KYC Session data (temporary, for session persistence) ──
  @Column({ name: 'cccd_data_json', type: 'jsonb', nullable: true })
  cccdDataJson: any;

  @Column({ name: 'cccd_hash', type: 'text', nullable: true })
  cccdHash: string;

  /** How cccdHash/dataHash were computed (see common/anchor-hash.ts): 1 = SHA-256, 2 = HMAC-SHA256. */
  @Column({ name: 'hash_version', type: 'smallint', default: 1 })
  hashVersion: number;

  @Column({ name: 'face_result_json', type: 'jsonb', nullable: true })
  faceResultJson: any;

  /** CCCD fields the user corrected by hand after OCR (kept for audit). */
  @Column({ name: 'ocr_edited_fields', type: 'jsonb', nullable: true })
  ocrEditedFields: string[] | null;

  @Column({ name: 'face_challenge_json', type: 'jsonb', nullable: true })
  faceChallengeJson: any;

  @Column({ name: 'kyc_step', type: 'varchar', default: 'not_started' })
  kycStep: string;

  // ── CCCD Image filenames ───────────────────
  @Column({ name: 'cccd_front_filename', type: 'text', nullable: true })
  cccdFrontFilename: string;

  @Column({ name: 'cccd_back_filename', type: 'text', nullable: true })
  cccdBackFilename: string;

  // ── Card photo (ảnh thẻ), AES-encrypted file in uploads/photos ──
  @Column({ name: 'card_photo_filename', type: 'text', nullable: true })
  cardPhotoFilename: string | null;

  /** Uploaded and checked, waiting for the user to confirm it. */
  @Column({ name: 'card_photo_pending_filename', type: 'text', nullable: true })
  cardPhotoPendingFilename: string | null;

  @Column({ name: 'card_photo_updated_at', type: 'timestamptz', nullable: true })
  cardPhotoUpdatedAt: Date | null;

  /**
   * Portrait cut (3:4) from the selfie of the face verification, AES-encrypted in uploads/photos.
   * Shown on the card until the user adds a card photo.
   */
  @Column({ name: 'face_photo_filename', type: 'text', nullable: true })
  facePhotoFilename: string | null;

  // ── Province (managers are assigned by province) ──
  /** 3-digit CCCD province code (common/provinces.ts), kept in clear so lists can be scoped by province. */
  @Column({ name: 'province_code', type: 'varchar', length: 3, nullable: true })
  provinceCode: string | null;

  /** Where provinceCode came from: "address" (residence), "cccd" (birth registration), "none"; null = not computed yet. */
  @Column({ name: 'province_source', type: 'varchar', length: 10, nullable: true })
  provinceSource: string | null;

  // ── Integrity monitoring (IntegrityService) ──
  /** ok, tampered, not_anchored, chain_missing, unavailable; null = never checked. */
  @Column({ name: 'integrity_status', type: 'varchar', length: 20, nullable: true })
  integrityStatus: string | null;

  @Column({ name: 'integrity_checked_at', type: 'timestamptz', nullable: true })
  integrityCheckedAt: Date | null;

  /** Result of the last check (which comparisons failed); never contains personal data. */
  @Column({ name: 'integrity_detail', type: 'jsonb', nullable: true })
  integrityDetail: IntegrityDetail | null;

  // ── Manual review ──────────────────────────
  @Column({ name: 'review_status', type: 'varchar', length: 20, default: ReviewStatus.NONE })
  reviewStatus: ReviewStatus;

  /** Why the profile needs review: "face_review" (face similarity in the REVIEW band), "ocr_edited". */
  @Column({ name: 'review_reasons', type: 'jsonb', nullable: true })
  reviewReasons: string[] | null;

  @Column({ name: 'review_note', type: 'varchar', length: 500, nullable: true })
  reviewNote: string | null;

  @Column({ name: 'reviewed_by', type: 'varchar', length: 50, nullable: true })
  reviewedBy: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  // ── Blockchain tx ──────────────────────────
  @Column({ name: 'tx_hash', nullable: true })
  txHash: string;

  @Column({ name: 'block_number', type: 'bigint', nullable: true })
  blockNumber: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
