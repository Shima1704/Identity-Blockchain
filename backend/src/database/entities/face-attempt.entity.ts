import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Kết quả một lần gửi xác minh khuôn mặt:
 * - passed: khớp với CCCD và qua kiểm tra người thật.
 * - failed: dịch vụ AI từ chối (không khớp, nghi giả mạo, không thấy mặt, sai hành động...). Tính vào giới hạn số lần thử.
 * - error: dịch vụ AI không phản hồi; không tính vào giới hạn.
 */
export type FaceAttemptOutcome = 'passed' | 'failed' | 'error';

/** Nhật ký từng lần thử quét khuôn mặt; cũng là nguồn đếm số lần thất bại để tạm khoá. */
@Entity('face_attempts')
@Index('idx_face_attempts_user_time', ['userId', 'createdAt'])
export class FaceAttempt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'varchar', length: 10 })
  outcome: FaceAttemptOutcome;

  /** Lý do thất bại (thông báo trả cho người dùng), hoặc quyết định của AI khi thành công (MATCH/REVIEW). */
  @Column({ type: 'varchar', length: 300, nullable: true })
  reason: string | null;

  @Column({ name: 'match_score', type: 'real', nullable: true })
  matchScore: number | null;

  @Column({ name: 'liveness_score', type: 'real', nullable: true })
  livenessScore: number | null;
}
