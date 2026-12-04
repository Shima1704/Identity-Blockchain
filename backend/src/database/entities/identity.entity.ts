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

/** Quản lý duyệt thủ công, cho hồ sơ mà kiểm tra tự động chưa xác nhận được đầy đủ. */
export enum ReviewStatus {
  NONE     = 'none',      // không có gì cần duyệt
  PENDING  = 'pending',   // đang chờ quản lý
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum DidStatus {
  ACTIVE    = 'active',
  REVOKED   = 'revoked',
  SUSPENDED = 'suspended',
}

/** Kết quả của lần kiểm tra toàn vẹn gần nhất (lưu dạng jsonb). */
export interface IntegrityDetail {
  dbMatch: boolean;
  chain: string;
  statusMatch?: boolean;
  hashVersion: number;
  changedFields: string[];
  restorable: boolean;
}

@Entity('identities')
// Mỗi CCCD chỉ có một danh tính đã xác thực, do database bảo đảm kể cả khi hoàn tất đồng thời.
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

  // ── Blockchain ────────────────────────────
  @Column({ unique: true })
  did: string;

  @Column({ name: 'did_status', type: 'varchar', default: DidStatus.ACTIVE })
  didStatus: DidStatus;

  // ── Dữ liệu cá nhân đã mã hoá (AES-256) ───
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

  // ── Mã băm toàn vẹn ──────────────────────
  @Column({ name: 'data_hash' })
  dataHash: string;

  // ── KYC ───────────────────────────────────
  @Column({ name: 'kyc_status', type: 'varchar', default: KycStatus.PENDING })
  kycStatus: KycStatus;

  @Column({ name: 'kyc_verified_at', type: 'timestamptz', nullable: true })
  kycVerifiedAt: Date;

  @Column({ name: 'kyc_score', type: 'decimal', precision: 5, scale: 2, nullable: true })
  kycScore: number;

  @Column({ name: 'face_match_score', type: 'decimal', precision: 5, scale: 2, nullable: true })
  faceMatchScore: number;

  // ── Dữ liệu phiên KYC (tạm thời, để giữ phiên) ──
  @Column({ name: 'cccd_data_json', type: 'jsonb', nullable: true })
  cccdDataJson: any;

  @Column({ name: 'cccd_hash', type: 'text', nullable: true })
  cccdHash: string;

  /** Cách tính cccdHash/dataHash (xem common/anchor-hash.ts): 1 = SHA-256, 2 = HMAC-SHA256. */
  @Column({ name: 'hash_version', type: 'smallint', default: 1 })
  hashVersion: number;

  @Column({ name: 'face_result_json', type: 'jsonb', nullable: true })
  faceResultJson: any;

  /** Các trường CCCD người dùng tự sửa tay sau OCR (giữ lại để kiểm tra). */
  @Column({ name: 'ocr_edited_fields', type: 'jsonb', nullable: true })
  ocrEditedFields: string[] | null;

  @Column({ name: 'face_challenge_json', type: 'jsonb', nullable: true })
  faceChallengeJson: any;

  @Column({ name: 'kyc_step', type: 'varchar', default: 'not_started' })
  kycStep: string;

  // ── Tên file ảnh CCCD ─────────────────────
  @Column({ name: 'cccd_front_filename', type: 'text', nullable: true })
  cccdFrontFilename: string;

  @Column({ name: 'cccd_back_filename', type: 'text', nullable: true })
  cccdBackFilename: string;

  // ── Card photo (ảnh thẻ), AES-encrypted file in uploads/photos ──
  @Column({ name: 'card_photo_filename', type: 'text', nullable: true })
  cardPhotoFilename: string | null;

  /** Đã tải lên và kiểm tra, đang chờ người dùng xác nhận. */
  @Column({ name: 'card_photo_pending_filename', type: 'text', nullable: true })
  cardPhotoPendingFilename: string | null;

  @Column({ name: 'card_photo_updated_at', type: 'timestamptz', nullable: true })
  cardPhotoUpdatedAt: Date | null;

  /**
   * Ảnh chân dung cắt (3:4) từ ảnh selfie lúc xác thực khuôn mặt, mã hoá AES trong uploads/photos.
   * Hiển thị trên thẻ cho đến khi người dùng thêm ảnh thẻ.
   */
  @Column({ name: 'face_photo_filename', type: 'text', nullable: true })
  facePhotoFilename: string | null;

  // ── Tỉnh (người quản lý được phân công theo tỉnh) ──
  /** Mã tỉnh 3 chữ số của CCCD (common/provinces.ts), lưu dạng rõ để lọc danh sách theo tỉnh. */
  @Column({ name: 'province_code', type: 'varchar', length: 3, nullable: true })
  provinceCode: string | null;

  /** Nguồn của provinceCode: "address" (nơi thường trú), "cccd" (nơi đăng ký khai sinh), "none"; null = chưa tính. */
  @Column({ name: 'province_source', type: 'varchar', length: 10, nullable: true })
  provinceSource: string | null;

  // ── Giám sát toàn vẹn (IntegrityService) ──
  /** ok, tampered, not_anchored, chain_missing, unavailable; null = chưa kiểm tra lần nào. */
  @Column({ name: 'integrity_status', type: 'varchar', length: 20, nullable: true })
  integrityStatus: string | null;

  @Column({ name: 'integrity_checked_at', type: 'timestamptz', nullable: true })
  integrityCheckedAt: Date | null;

  /** Kết quả lần kiểm tra gần nhất (những phép so sánh nào thất bại); không bao giờ chứa dữ liệu cá nhân. */
  @Column({ name: 'integrity_detail', type: 'jsonb', nullable: true })
  integrityDetail: IntegrityDetail | null;

  // ── Duyệt thủ công ────────────────────────
  @Column({ name: 'review_status', type: 'varchar', length: 20, default: ReviewStatus.NONE })
  reviewStatus: ReviewStatus;

  /** Lý do hồ sơ cần duyệt: "face_review" (độ tương đồng khuôn mặt trong vùng REVIEW), "ocr_edited". */
  @Column({ name: 'review_reasons', type: 'jsonb', nullable: true })
  reviewReasons: string[] | null;

  @Column({ name: 'review_note', type: 'varchar', length: 500, nullable: true })
  reviewNote: string | null;

  @Column({ name: 'reviewed_by', type: 'varchar', length: 50, nullable: true })
  reviewedBy: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  // ── Giao dịch Blockchain ──────────────────
  @Column({ name: 'tx_hash', nullable: true })
  txHash: string;

  @Column({ name: 'block_number', type: 'bigint', nullable: true })
  blockNumber: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
