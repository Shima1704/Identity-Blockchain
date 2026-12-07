import {
  Injectable, BadRequestException, OnModuleInit, OnApplicationBootstrap, OnModuleDestroy,
  ConflictException, HttpException, HttpStatus, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { BlocklistService } from '../../common/blocklist/blocklist.service';
import * as crypto from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import FormData from 'form-data';
import * as fs from 'fs';
import * as path from 'path';

import { Identity, KycStatus, ReviewStatus } from '../../database/entities/identity.entity';
import { FaceAttempt, FaceAttemptOutcome } from '../../database/entities/face-attempt.entity';
import { ConsentKind } from '../../database/entities/user-consent.entity';
import { CryptoUtil } from '../../common/crypto.util';
import { AnchorHasher, CURRENT_HASH_VERSION } from '../../common/anchor-hash';
import { resolveProvince } from '../../common/provinces';
import { ensureUploadsDir, uploadsDir } from '../../common/uploads';

const photoDir = () => uploadsDir('photos');
import { BlockchainService } from '../../blockchain/blockchain.service';
import { IntegrityService } from '../integrity/integrity.service';
import { ConsentService } from './consent.service';
import {
  AiFaceVerifyResponse, AiPortraitResponse, CCCDData, FaceChallenge, FaceResult, LIVENESS_ACTIONS,
} from './kyc.types';
import { ConfirmCCCDDto } from './kyc.dto';

const CHALLENGE_TTL_MS = 120_000;
const PHOTO_NAME = /^[0-9a-f-]{36}\.enc$/;
/** Tên file ảnh CCCD: mới là <uuid>.enc (mã hoá); bản cũ chưa mã hoá là <uuid>.jpg/.png. */
const CCCD_NAME = /^[0-9a-zA-Z_-]+\.(enc|jpe?g|png)$/i;
const CHALLENGE_ACTION_COUNT = 2;

/** Giới hạn xác minh khuôn mặt: 3 lần thất bại liên tiếp trong 30 phút thì tạm khoá 30 phút kể từ lần thất bại cuối. */
export const FACE_MAX_FAILURES = 3;
export const FACE_FAILURE_WINDOW_MS = 30 * 60_000;
export const FACE_LOCK_MS = 30 * 60_000;

/** Ảnh CCCD (đã mã hoá) được giữ bao nhiêu ngày sau khi hoàn tất định danh (CCCD_IMAGE_RETENTION_DAYS, mặc định 30). */
const DEFAULT_CCCD_RETENTION_DAYS = 30;
const RETENTION_CHECK_MS = 60 * 60_000;

const AI_STATUS_CACHE_MS = 15_000;
export interface AiStatus { available: boolean; state: 'ok' | 'loading' | 'down' }

function formatTime(d: Date): string {
  return d.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
}
/** Ảnh thẻ đã xác nhận được thay mỗi năm một lần (tính từ lần đổi gần nhất). */
const CARD_PHOTO_CHANGE_YEARS = 1;

/** Thời điểm ảnh thẻ được đổi lần tiếp theo, hoặc null nếu đổi được ngay. */
export function nextCardPhotoChange(identity: Pick<Identity, 'cardPhotoFilename' | 'cardPhotoUpdatedAt'>, now = new Date()): Date | null {
  if (!identity.cardPhotoFilename || !identity.cardPhotoUpdatedAt) return null;
  const next = new Date(identity.cardPhotoUpdatedAt);
  next.setFullYear(next.getFullYear() + CARD_PHOTO_CHANGE_YEARS);
  return next > now ? next : null;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
}

const CCCD_FIELDS = ['cccd_number', 'full_name', 'dob', 'gender', 'hometown', 'address', 'expiry'] as const;

/** Dữ liệu in trên thẻ mà người dùng không được đổi sau khi quét (họ tên và nơi thường trú vẫn sửa được). */
const LOCKED_CCCD_FIELDS = ['cccd_number', 'dob', 'gender', 'hometown', 'expiry'] as const;
const LOCKED_FIELD_LABEL: Record<(typeof LOCKED_CCCD_FIELDS)[number], string> = {
  cccd_number: 'số CCCD', dob: 'ngày sinh', gender: 'giới tính', hometown: 'quê quán', expiry: 'ngày hết hạn',
};

function normalizeField(value: string | undefined | null): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

/** OCR đọc được giá trị dùng được cho trường này (nếu không người dùng phải tự nhập). */
export function ocrReadable(field: (typeof LOCKED_CCCD_FIELDS)[number], value: string): boolean {
  switch (field) {
    case 'cccd_number': return /^\d{12}$/.test(value);
    case 'gender':      return value === 'Nam' || value === 'Nữ';
    case 'hometown':    return value.length >= 2;
    case 'dob':
    case 'expiry':      return parseDate(value) !== null;
  }
}

/** Phân tích dd/mm/yyyy; null nếu ngày không tồn tại (ví dụ 31/02). */
function parseDate(value: string): Date | null {
  const [d, m, y] = value.split('/').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

export interface AiBackData {
  address:    string;
  hometown:   string;
  expiry:     string;
  issue_date?: string;
  card_format: '2024' | 'chip' | '';
  mrz: { cccd_number: string; number_checked: boolean; dob: string; gender: string; expiry: string; valid: boolean };
}

/**
 * Ghép kết quả đọc mặt sau vào kết quả mặt trước: chỉ điền trường còn trống, sau khi đối chiếu MRZ với mặt trước.
 * Nơi cư trú → address, nơi đăng ký khai sinh → hometown (thẻ mẫu 2024 không còn dòng quê quán).
 */
export function mergeBackFields(front: CCCDData, back: AiBackData): { merged: CCCDData; filled: string[] } {
  const mrz = back.mrz;
  const mismatch = 'Mặt sau không khớp với mặt trước CCCD (số định danh hoặc ngày sinh khác nhau). Hãy chụp mặt sau của đúng thẻ này.';
  if (mrz.cccd_number && /^\d{12}$/.test(front.cccd_number) && mrz.cccd_number !== front.cccd_number) {
    throw new BadRequestException(mismatch);
  }
  if (mrz.dob && parseDate(front.dob) && mrz.dob !== front.dob) throw new BadRequestException(mismatch);
  if (!mrz.cccd_number && !mrz.dob) {
    throw new BadRequestException(
      'Không đọc được vùng mã ở cuối mặt sau (3 dòng ký tự <<<) để đối chiếu với mặt trước. Hãy chụp lại rõ nét, thẳng và đủ sáng.',
    );
  }

  const { ocr_original: _previous, ...rest } = front as CCCDData & { ocr_original?: unknown };
  const merged: CCCDData = { ...rest };
  const filled: string[] = [];
  const fill = (key: 'address' | 'hometown' | 'expiry' | 'gender' | 'dob', value: string | undefined) => {
    const v = normalizeField(value);
    if (v && !normalizeField(merged[key])) {
      merged[key] = v;
      filled.push(key);
    }
  };
  fill('address', back.address);
  fill('hometown', back.hometown);
  fill('expiry', back.expiry || mrz.expiry);
  fill('gender', mrz.gender);
  fill('dob', mrz.dob);
  return { merged, filled };
}

@Injectable()
export class KycService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(KycService.name);
  private retentionTimer?: NodeJS.Timeout;
  // Phiên KYC giờ được lưu trong database qua entity Identity

  constructor(
    @InjectRepository(Identity) private readonly identityRepo: Repository<Identity>,
    private readonly http:       HttpService,
    private readonly config:     ConfigService,
    private readonly blockchain: BlockchainService,
    private readonly integrity:  IntegrityService,
    private readonly blocklist:  BlocklistService,
    @InjectRepository(FaceAttempt) private readonly attempts: Repository<FaceAttempt>,
    private readonly consents:   ConsentService,
  ) {}

  /** Xoá định kỳ ảnh CCCD đã quá thời hạn lưu (không chạy khi kiểm thử). */
  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () => void this.purgeExpiredCccdImages().catch(err =>
      this.logger.warn(`CCCD image retention failed: ${(err as Error).message}`));
    this.retentionTimer = setInterval(tick, RETENTION_CHECK_MS);
    this.retentionTimer.unref();
    setTimeout(tick, 60_000).unref();
  }

  onModuleDestroy() {
    if (this.retentionTimer) clearInterval(this.retentionTimer);
  }

  /**
   * Tính tỉnh cho các hồ sơ tạo trước khi có tỉnh (hoặc đã đổi địa chỉ),
   * theo từng lô, để người quản lý thấy chúng trong tỉnh của mình.
   * Sau đó mã hoá các ảnh CCCD cũ còn lưu dạng rõ.
   */
  async onModuleInit() {
    await this.encryptLegacyCccdImages();
    try {
      let updated = 0;
      for (;;) {
        const batch = await this.identityRepo.find({
          where: { provinceSource: IsNull(), kycStep: Not('not_started') },
          take: 500,
        });
        if (!batch.length) break;
        for (const identity of batch) {
          const data = identity.cccdDataJson as Partial<CCCDData> | null;
          const address = data?.address ?? this.tryDecrypt(identity.addressEnc);
          const number = data?.cccd_number ?? this.tryDecrypt(identity.cccdNumberEnc);
          const { code, source } = resolveProvince(address, number);
          await this.identityRepo.update(identity.id, { provinceCode: code, provinceSource: source });
          updated++;
        }
      }
      if (updated) this.logger.log(`Province computed for ${updated} existing profile(s)`);
    } catch (err) {
      this.logger.error(`Province backfill failed: ${(err as Error).message}`);
    }
  }

  private province(address: string | null | undefined, cccdNumber: string | null | undefined) {
    const { code, source } = resolveProvince(address, cccdNumber);
    return { provinceCode: code, provinceSource: source };
  }

  /* ── Hàm phụ: lấy hoặc tạo bản ghi KYC tạm cho phiên ── */
  private async getKycSession(userId: string): Promise<Identity | null> {
    let session = await this.identityRepo.findOne({ where: { userId } });
    return session;
  }

  async getIdentityByUserId(userId: string): Promise<Identity | null> {
    return this.identityRepo.findOne({ where: { userId } });
  }

  private async saveKycSession(userId: string, data: Partial<Identity>): Promise<Identity> {
    let session = await this.identityRepo.findOne({ where: { userId } });
    if (!session) {
      const placeholder = `pending_${userId}`;
      session = this.identityRepo.create();
      session.userId = userId;
      session.did = placeholder;
      session.fullNameEnc = placeholder;
      session.dobEnc = placeholder;
      session.genderEnc = placeholder;
      session.hometownEnc = placeholder;
      session.addressEnc = placeholder;
      session.nationalityEnc = placeholder;
      session.cccdNumberEnc = placeholder;
      session.cccdExpiryEnc = placeholder;
      session.dataHash = placeholder;
      session.kycStatus = KycStatus.PENDING;
    }
    Object.assign(session, data);
    return this.identityRepo.save(session);
  }

  private get aiUrl(): string {
    return this.config.get<string>('aiService.url') ?? 'http://localhost:8000';
  }

  private get aiKey(): string {
    return this.config.get<string>('aiService.apiKey') ?? '';
  }

  private aiStatusCache: { at: number; value: AiStatus } | null = null;

  /**
   * Tình trạng dịch vụ AI (gọi /health, lưu kết quả 15 giây) để giao diện báo trước khi người dùng tải ảnh.
   * ok: sẵn sàng; loading: đang nạp mô hình; down: không phản hồi (máy chạy AI tắt, đường hầm đổi địa chỉ...).
   */
  async aiStatus(now = Date.now()): Promise<AiStatus> {
    if (this.aiStatusCache && now - this.aiStatusCache.at < AI_STATUS_CACHE_MS) return this.aiStatusCache.value;
    let state: AiStatus['state'] = 'down';
    try {
      const r = await firstValueFrom(this.http.get<{ status?: string }>(`${this.aiUrl}/health`, { timeout: 5_000 }));
      state = r.data?.status === 'ok' ? 'ok' : 'loading';
    } catch { /* không phản hồi */ }
    return this.rememberAiStatus(state, now);
  }

  private rememberAiStatus(state: AiStatus['state'], now = Date.now()): AiStatus {
    const value = { available: state === 'ok', state };
    this.aiStatusCache = { at: now, value };
    return value;
  }

  private _hasher?: AnchorHasher;
  private get hasher(): AnchorHasher {
    return (this._hasher ??= AnchorHasher.fromConfig(this.config.get<string>('anchorHashKey'), this.key));
  }

  private get key(): string {
    return this.config.get<string>('aes.secretKey') ?? 'fallback_key_32_chars_minimum!!!';
  }

  /* ── Ảnh CCCD: chỉ lưu dạng mã hoá (AES-256-GCM), có thời hạn ───────── */

  /** Mã hoá và ghi ảnh CCCD vào uploads/cccd; trả về tên file <uuid>.enc. Ảnh rõ không bao giờ ghi xuống đĩa. */
  private async storeCccdImage(image: Buffer): Promise<string> {
    const filename = `${crypto.randomUUID()}.enc`;
    await fs.promises.writeFile(path.join(ensureUploadsDir('cccd'), filename), CryptoUtil.encryptBuffer(image, this.key));
    return filename;
  }

  /** Ảnh CCCD đã giải mã, hoặc null nếu không có (đã xoá theo thời hạn, hoặc người dùng rút lại đồng ý). */
  async readCccdImage(filename: string | null | undefined): Promise<Buffer | null> {
    if (!filename || !CCCD_NAME.test(filename)) return null;
    try {
      const data = await fs.promises.readFile(uploadsDir('cccd', filename));
      return CryptoUtil.isEncryptedBuffer(data) ? CryptoUtil.decryptBuffer(data, this.key) : data;
    } catch {
      return null;
    }
  }

  private removeCccdImage(filename: string | null | undefined) {
    if (filename && CCCD_NAME.test(filename)) this.rm(uploadsDir('cccd', filename));
  }

  /** Ảnh CCCD lưu dạng rõ từ trước khi có mã hoá: mã hoá lại, đổi tên file trong DB, xoá bản rõ. */
  private async encryptLegacyCccdImages() {
    try {
      const rows = await this.identityRepo.find({
        where: [
          { cccdFrontFilename: Not(IsNull()) },
          { cccdBackFilename: Not(IsNull()) },
        ],
      });
      let done = 0;
      for (const identity of rows) {
        const changes: Partial<Identity> = {};
        for (const key of ['cccdFrontFilename', 'cccdBackFilename'] as const) {
          const name = identity[key];
          if (!name || name.endsWith('.enc') || !CCCD_NAME.test(name)) continue;
          const file = uploadsDir('cccd', name);
          if (!fs.existsSync(file)) {
            changes[key] = null as unknown as string;
            continue;
          }
          changes[key] = await this.storeCccdImage(await fs.promises.readFile(file));
          this.rm(file);
        }
        if (Object.keys(changes).length) {
          await this.identityRepo.update(identity.id, changes);
          done++;
        }
      }
      if (done) this.logger.log(`Encrypted the CCCD images of ${done} existing profile(s)`);
    } catch (err) {
      this.logger.error(`Encrypting existing CCCD images failed: ${(err as Error).message}`);
    }
  }

  get cccdRetentionDays(): number {
    const v = Number(this.config.get<string>('CCCD_IMAGE_RETENTION_DAYS') ?? DEFAULT_CCCD_RETENTION_DAYS);
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_CCCD_RETENTION_DAYS;
  }

  /**
   * Xoá ảnh CCCD của hồ sơ đã hoàn tất định danh quá `cccdRetentionDays` ngày và không còn chờ duyệt.
   * Hồ sơ bỏ dở bị xoá cả tài khoản sau 2 giờ (UnfinishedAccountsService). Trả về số hồ sơ đã xoá ảnh.
   */
  async purgeExpiredCccdImages(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.cccdRetentionDays * 86_400_000);
    const rows = await this.identityRepo.find({
      where: [
        { kycStep: 'completed', kycVerifiedAt: LessThan(cutoff), reviewStatus: Not(ReviewStatus.PENDING), cccdFrontFilename: Not(IsNull()) },
        { kycStep: 'completed', kycVerifiedAt: LessThan(cutoff), reviewStatus: Not(ReviewStatus.PENDING), cccdBackFilename: Not(IsNull()) },
      ],
      take: 200,
    });
    for (const identity of rows) {
      this.removeCccdImage(identity.cccdFrontFilename);
      this.removeCccdImage(identity.cccdBackFilename);
      await this.identityRepo.update(identity.id, {
        cccdFrontFilename: null as unknown as string,
        cccdBackFilename: null as unknown as string,
      });
    }
    if (rows.length) this.logger.log(`Deleted the CCCD images of ${rows.length} profile(s) past the ${this.cccdRetentionDays}-day retention`);
    return rows.length;
  }

  /* ── Đồng ý và rút lại đồng ý ─────────────────────────────────────── */

  /**
   * Người dùng rút lại đồng ý xử lý ảnh CCCD và khuôn mặt: xoá mọi ảnh (CCCD, chân dung, ảnh thẻ).
   * Hồ sơ chưa hoàn tất thì bỏ luôn phiên định danh đang làm dở (quay về bước đầu).
   * Hồ sơ đã hoàn tất giữ dữ liệu chữ đã mã hoá và DID; thẻ hiện chữ cái đầu tên thay cho ảnh.
   */
  async withdrawBiometricConsent(userId: string) {
    await this.consents.withdrawBiometric(userId);
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity) return { message: 'Đã rút lại đồng ý.' };

    this.removeCccdImage(identity.cccdFrontFilename);
    this.removeCccdImage(identity.cccdBackFilename);
    for (const f of [identity.facePhotoFilename, identity.cardPhotoFilename, identity.cardPhotoPendingFilename]) this.removePhoto(f);
    const changes: Partial<Identity> = {
      cccdFrontFilename: null as unknown as string,
      cccdBackFilename: null as unknown as string,
      facePhotoFilename: null,
      cardPhotoFilename: null,
      cardPhotoPendingFilename: null,
    };
    const completed = identity.kycStep === 'completed';
    if (!completed) {
      Object.assign(changes, {
        kycStep: 'not_started', kycStatus: KycStatus.PENDING,
        cccdDataJson: null, faceResultJson: null, faceChallengeJson: null, ocrEditedFields: null,
      });
    }
    await this.identityRepo.update(identity.id, changes);
    this.logger.log(`User=${userId} withdrew biometric consent; images deleted (completed=${completed})`);
    return {
      message: completed
        ? 'Đã rút lại đồng ý và xoá ảnh CCCD, ảnh khuôn mặt, ảnh thẻ của bạn. Định danh đã hoàn tất vẫn được giữ.'
        : 'Đã rút lại đồng ý và xoá ảnh, dữ liệu định danh đang làm dở của bạn.',
    };
  }

  /* ── Giới hạn số lần xác minh khuôn mặt (tính ở máy chủ) ──────────── */

  /** Thời điểm hết tạm khoá xác minh khuôn mặt, hoặc null nếu đang được thử. */
  async faceLockedUntil(userId: string, now = Date.now()): Promise<Date | null> {
    const recent = await this.attempts.find({
      where: { userId, outcome: In(['passed', 'failed']) },
      order: { createdAt: 'DESC' },
      take: FACE_MAX_FAILURES,
    });
    if (recent.length < FACE_MAX_FAILURES || recent.some(a => a.outcome !== 'failed')) return null;
    const newest = new Date(recent[0].createdAt).getTime();
    const oldest = new Date(recent[recent.length - 1].createdAt).getTime();
    if (newest - oldest > FACE_FAILURE_WINDOW_MS) return null;
    return newest + FACE_LOCK_MS > now ? new Date(newest + FACE_LOCK_MS) : null;
  }

  /** Số lần thất bại còn được phép trước khi bị tạm khoá. */
  private async faceAttemptsLeft(userId: string, now = Date.now()): Promise<number> {
    const recent = await this.attempts.find({
      where: { userId, outcome: In(['passed', 'failed']) },
      order: { createdAt: 'DESC' },
      take: FACE_MAX_FAILURES,
    });
    let failures = 0;
    for (const a of recent) {
      if (a.outcome !== 'failed' || now - new Date(a.createdAt).getTime() > FACE_FAILURE_WINDOW_MS) break;
      failures++;
    }
    return Math.max(0, FACE_MAX_FAILURES - failures);
  }

  private async assertFaceNotLocked(userId: string) {
    const until = await this.faceLockedUntil(userId);
    if (until) {
      throw new HttpException(
        `Bạn đã xác minh khuôn mặt không thành công ${FACE_MAX_FAILURES} lần liên tiếp. ` +
        `Quét khuôn mặt bị tạm khoá đến ${formatTime(until)} (tạm khoá ${FACE_LOCK_MS / 60_000} phút).`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async logFaceAttempt(userId: string, outcome: FaceAttemptOutcome, reason: string | null,
                               matchScore: number | null = null, livenessScore: number | null = null) {
    try {
      await this.attempts.save(this.attempts.create({
        userId, outcome, reason: reason ? reason.slice(0, 300) : null, matchScore, livenessScore,
      }));
    } catch (err) {
      this.logger.error(`Face attempt not logged user=${userId}: ${(err as Error).message}`);
    }
  }

  /** Lý do thất bại kèm thông báo tạm khoá nếu lần thất bại này dùng hết lượt. */
  private async failureMessage(userId: string, reason: string): Promise<string> {
    reason = /[.!?)]$/.test(reason.trim()) ? reason.trim() : `${reason.trim()}.`;
    const until = await this.faceLockedUntil(userId);
    if (until) return `${reason} Bạn đã thất bại ${FACE_MAX_FAILURES} lần liên tiếp nên tạm khoá quét khuôn mặt đến ${formatTime(until)} (tạm khoá ${FACE_LOCK_MS / 60_000} phút).`;
    const left = await this.faceAttemptsLeft(userId);
    return `${reason} Còn ${left} lần thử.`;
  }

  /* ── Bước 1: Quét CCCD ─────────────────────────────────────────────── */

  async scanCCCD(frontFile: Express.Multer.File, userId: string) {
    if (!frontFile?.buffer) throw new BadRequestException('Thiếu ảnh mặt trước CCCD');
    await this.consents.require(userId, ConsentKind.CCCD_IMAGE);
    // Tài khoản đã định danh không quét lại để "đổi thẻ": muốn định danh bằng thẻ mới thì quản trị viên xoá tài khoản
    // (thu hồi DID cũ trên chuỗi), người dùng đăng ký lại và làm KYC từ đầu.
    const existing = await this.identityRepo.findOne({ where: { userId } });
    if (existing?.kycStep === 'completed') {
      throw new BadRequestException(
        'Tài khoản đã hoàn tất định danh. Muốn định danh lại bằng thẻ CCCD mới, hãy gửi yêu cầu xoá tài khoản cho quản trị viên rồi đăng ký lại.',
      );
    }

    const form = new FormData();
    form.append('file', frontFile.buffer, {
      filename:    frontFile.originalname,
      contentType: frontFile.mimetype,
    });
    // Ảnh kém có thể cần đọc 2–3 lượt (ảnh gốc, ảnh tăng cường, ảnh xoay ngược) nên cho thời gian dài hơn.
    const resp = await this.callAi<{
      success: boolean; data: CCCDData & { image_quality?: unknown }; error: string | null; warning?: string | null;
    }>(
      '/api/cccd/scan', form, 90_000,
    );
    if (!resp.success) throw new BadRequestException(resp.error ?? 'OCR thất bại');
    // Số đo chất lượng ảnh chỉ dùng để chẩn đoán, không lưu vào phiên KYC.
    const { image_quality: _quality, ...fields } = resp.data;
    const aiData: CCCDData = fields;
    const warning = resp.warning ?? null;
    await this.assertCccdNotRegistered(aiData.cccd_number, userId);

    const cccdHash = this.hasher.cccdHash(aiData.cccd_number);

    // Ảnh CCCD được giữ lại (mã hoá) làm ảnh tham chiếu khi xác minh khuôn mặt
    const frontFilename = await this.storeCccdImage(frontFile.buffer);

    // Chụp lại mặt trước: ảnh cũ bỏ đi; mặt sau cũ (nếu có) không còn đối chiếu được với lần quét mới.
    const previous = await this.getKycSession(userId);
    if (previous?.cccdFrontFilename) this.removeCccdImage(previous.cccdFrontFilename);
    if (previous?.cccdBackFilename) this.removeCccdImage(previous.cccdBackFilename);

    // Lưu phiên vào database thay vì RAM
    await this.saveKycSession(userId, {
      cccdBackFilename: null as unknown as string,
      cccdDataJson: aiData,
      cccdHash: cccdHash,
      hashVersion: CURRENT_HASH_VERSION,
      kycStep: 'cccd_done',
      kycStatus: KycStatus.PROCESSING,
      cccdFrontFilename: frontFilename,
      faceChallengeJson: null,
      ocrEditedFields: null,
      ...this.province(aiData.address, aiData.cccd_number),
    });

    return { success: true, message: 'Quét CCCD thành công', data: aiData, warning };
  }

  /**
   * Bước 1 (mặt sau): thẻ Căn cước mẫu 2024 in nơi cư trú, nơi đăng ký khai sinh và ngày hết hạn ở mặt sau.
   * Chỉ điền các trường mặt trước còn trống, và chỉ khi MRZ ở mặt sau khớp số CCCD / ngày sinh của mặt trước
   * (tránh ghép mặt sau của thẻ khác). Trường điền từ mặt sau được coi là OCR đọc nên bị khoá như mặt trước.
   */
  async scanCCCDBack(backFile: Express.Multer.File, userId: string) {
    if (!backFile?.buffer) throw new BadRequestException('Thiếu ảnh mặt sau CCCD');
    await this.consents.require(userId, ConsentKind.CCCD_IMAGE);

    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'cccd_done' || !session.cccdDataJson) {
      throw new BadRequestException('Vui lòng chụp mặt trước CCCD trước');
    }
    const form = new FormData();
    form.append('file', backFile.buffer, {
      filename:    backFile.originalname,
      contentType: backFile.mimetype,
    });
    const resp = await this.callAi<{ success: boolean; data: AiBackData; error: string | null; warning?: string | null }>(
      '/api/cccd/scan-back', form, 90_000,
    );
    if (!resp.success) throw new BadRequestException(resp.error ?? 'Không đọc được mặt sau CCCD');
    const warning = resp.warning ?? null;
    const { merged, filled } = mergeBackFields(session.cccdDataJson.ocr_original ?? session.cccdDataJson, resp.data);

    const backFilename = await this.storeCccdImage(backFile.buffer);
    if (session.cccdBackFilename) this.removeCccdImage(session.cccdBackFilename);
    // Thông tin mặt trước đổi thì người dùng phải xác nhận lại (bỏ bản đã sửa trước đó).
    await this.saveKycSession(userId, {
      cccdDataJson:     merged,
      cccdBackFilename: backFilename,
      ocrEditedFields:  null,
      ...this.province(merged.address, merged.cccd_number),
    });
    return { success: true, message: 'Đọc mặt sau CCCD thành công', data: merged, filled_fields: filled, warning };
  }

  /* ── Bước 1b: Người dùng xem lại và sửa kết quả OCR ─────────────────── */

  async confirmCCCD(userId: string, dto: ConfirmCCCDDto) {
    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'cccd_done' || !session.cccdDataJson) {
      throw new BadRequestException('Vui lòng quét CCCD trước khi xác nhận thông tin');
    }

    const dob = parseDate(dto.dob);
    const expiry = parseDate(dto.expiry);
    const today = new Date();
    if (!dob || dob >= today) throw new BadRequestException('Ngày sinh không hợp lệ');
    if (!expiry) throw new BadRequestException('Ngày hết hạn không hợp lệ');
    if (expiry < today) throw new BadRequestException('CCCD đã hết hạn');

    // So với giá trị OCR đọc lúc đầu, không so với lần sửa trước đó.
    const ocr: CCCDData = session.cccdDataJson.ocr_original ?? session.cccdDataJson;

    // Dữ liệu cố định trên thẻ (số, ngày sinh, giới tính, quê quán, ngày hết hạn) lấy đúng như đọc từ
    // thẻ và không đổi được; chỉ giá trị OCR không đọc được mới được tự nhập (rồi được duyệt).
    for (const f of LOCKED_CCCD_FIELDS) {
      const read = normalizeField(ocr[f]);
      if (ocrReadable(f, read) && normalizeField(dto[f]) !== read) {
        throw new BadRequestException(
          `Không thể sửa ${LOCKED_FIELD_LABEL[f]}: thông tin này lấy theo thẻ CCCD. Nếu hệ thống đọc sai, hãy chụp lại ảnh CCCD rõ hơn.`,
        );
      }
    }

    const confirmed: CCCDData = {
      cccd_number: dto.cccd_number.trim(),
      full_name:   dto.full_name.trim().replace(/\s+/g, ' '),
      dob:         dto.dob,
      gender:      dto.gender,
      hometown:    dto.hometown.trim().replace(/\s+/g, ' '),
      address:     dto.address.trim().replace(/\s+/g, ' '),
      expiry:      dto.expiry,
      ocr_confidence: ocr.ocr_confidence,
    };
    const editedFields = CCCD_FIELDS.filter(f => (ocr[f] ?? '').trim() !== confirmed[f]);

    if (confirmed.cccd_number !== session.cccdDataJson.cccd_number) {
      await this.assertCccdNotRegistered(confirmed.cccd_number, userId);
    }

    await this.saveKycSession(userId, {
      cccdDataJson:    { ...confirmed, ocr_original: ocr },
      ...this.province(confirmed.address, confirmed.cccd_number),
      cccdHash:        this.hasher.cccdHash(confirmed.cccd_number),
      hashVersion:     CURRENT_HASH_VERSION,
      ocrEditedFields: editedFields.length ? editedFields : null,
    });
    if (editedFields.length) {
      this.logger.log(`CCCD confirmed by user=${userId} with manual edits: ${editedFields.join(', ')}`);
    }

    return { success: true, data: confirmed, edited_fields: editedFields };
  }

  /**
   * Cho người dùng đã xác thực sửa nơi thường trú. Địa chỉ nằm trong dấu vân tay v3, nên
   * mã băm mới được ghi lên chuỗi và giữ một phiên bản mới; lần sửa bị đánh dấu cần duyệt giống
   * một lần sửa OCR. Bị từ chối khi hồ sơ đang bị đánh dấu là bị sửa (phải khôi phục trước).
   */
  async updateAddress(userId: string, address: string) {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity || identity.kycStep !== 'completed') {
      throw new BadRequestException('Chỉ cập nhật được nơi thường trú sau khi hoàn tất định danh');
    }
    if (this.tryDecrypt(identity.addressEnc) === address) return;
    if ((await this.integrity.check(identity)).status === 'tampered') {
      throw new BadRequestException('Hồ sơ đang được kiểm tra do phát hiện sai lệch dữ liệu. Vui lòng liên hệ quản trị viên.');
    }

    identity.addressEnc = CryptoUtil.encrypt(address, this.key);
    Object.assign(identity, this.province(address, this.tryDecrypt(identity.cccdNumberEnc)));
    identity.ocrEditedFields = Array.from(new Set([...(identity.ocrEditedFields ?? []), 'address']));
    await this.integrity.commitProfileChange(identity, 'address_updated', `user:${userId}`);
    this.logger.log(`User=${userId} updated their residence address`);
  }

  /** Tra cứu theo mã băm có chỉ mục (phiên bản hiện tại và cũ) thay vì giải mã mọi bản ghi. */
  private async assertCccdNotRegistered(cccdNumber: string, userId: string) {
    await this.blocklist.assertAllowed({ cccdNumber });
    const hashes = [this.hasher.cccdHash(cccdNumber), this.hasher.cccdHash(cccdNumber, 1)];
    const taken = await this.identityRepo.exists({
      where: { cccdHash: In(hashes), kycStep: 'completed', userId: Not(userId) },
    });
    if (taken) throw new ConflictException('CCCD này đã được đăng ký trong hệ thống');
  }

  /* ── Bước 2a: Thử thách người thật ─────────────────────────────────── */

  async createFaceChallenge(userId: string) {
    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'cccd_done') {
      throw new BadRequestException('Vui lòng quét CCCD trước khi xác minh khuôn mặt');
    }
    await this.consents.require(userId, ConsentKind.FACE);
    await this.assertFaceNotLocked(userId);

    const pool = [...LIVENESS_ACTIONS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const challenge: FaceChallenge = {
      nonce:     crypto.randomBytes(16).toString('hex'),
      actions:   pool.slice(0, CHALLENGE_ACTION_COUNT),
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
    };
    await this.saveKycSession(userId, { faceChallengeJson: challenge });

    return {
      nonce: challenge.nonce, actions: challenge.actions, expires_at: new Date(challenge.expiresAt).toISOString(),
      attempts_left: await this.faceAttemptsLeft(userId), max_attempts: FACE_MAX_FAILURES,
    };
  }

  /* ── Bước 2: Xác thực khuôn mặt ────────────────────────────────────── */

  async verifyFace(
    selfieFile: Express.Multer.File | undefined,
    frameFiles: Express.Multer.File[],
    nonce: string,
    frameLabels: string,
    userId: string,
  ) {
    if (!selfieFile) throw new BadRequestException('Thiếu ảnh selfie');

    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'cccd_done') {
      throw new BadRequestException('Vui lòng quét CCCD trước khi xác minh khuôn mặt');
    }
    await this.consents.require(userId, ConsentKind.FACE);
    await this.assertFaceNotLocked(userId);

    // Thử thách chỉ dùng một lần: dùng hết nó trước khi làm bất cứ việc gì.
    const challenge = session.faceChallengeJson as FaceChallenge | null;
    await this.saveKycSession(userId, { faceChallengeJson: null });
    if (!challenge || !this.sameNonce(challenge.nonce, nonce)) {
      throw new BadRequestException('Phiên xác minh không hợp lệ. Vui lòng bắt đầu lại.');
    }
    if (Date.now() > challenge.expiresAt) {
      throw new BadRequestException('Phiên xác minh đã hết hạn. Vui lòng bắt đầu lại.');
    }
    const labels = frameLabels.split(',').map(s => s.trim()).filter(Boolean);
    if (labels.length !== frameFiles.length
        || [...labels].sort().join(',') !== [...challenge.actions].sort().join(',')) {
      throw new BadRequestException('Khung hình không khớp với các hành động được yêu cầu');
    }
    const reference = await this.readCccdImage(session.cccdFrontFilename);
    if (!reference) {
      throw new BadRequestException('Không tìm thấy ảnh CCCD. Vui lòng quét lại CCCD.');
    }

    // Ảnh selfie gốc và các khung hình chỉ nằm trong bộ nhớ (multer memoryStorage) và không bao giờ ghi xuống đĩa;
    // chỉ giữ một ảnh chân dung đã cắt, mã hoá, làm ảnh thẻ tạm (saveFacePhoto).
    const form = new FormData();
    form.append('selfie', selfieFile.buffer, { filename: 'selfie.jpg', contentType: selfieFile.mimetype });
    form.append('reference', reference, { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
    frameFiles.forEach((f, i) => form.append('frames', f.buffer, { filename: `frame_${i}.jpg`, contentType: f.mimetype }));
    form.append('frame_labels', labels.join(','));
    form.append('actions', challenge.actions.join(','));

    // Mỗi lần gửi đến AI được ghi nhật ký; lần bị AI từ chối tính vào giới hạn số lần thử.
    let d: AiFaceVerifyResponse;
    try {
      d = await this.callAi<AiFaceVerifyResponse>('/api/face/verify', form, 90_000);
    } catch (err) {
      const message = (err as Error).message;
      if (err instanceof BadRequestException) {
        await this.logFaceAttempt(userId, 'failed', message);
        throw new BadRequestException(await this.failureMessage(userId, message));
      }
      await this.logFaceAttempt(userId, 'error', message);
      throw err;
    }
    this.logger.log(
      `Face verify user=${userId} success=${d.success} decision=${d.decision} ` +
      `sim=${d.match_score} liveness=${d.liveness_score}`,
    );
    if (!d.success) {
      const reason = d.error ?? 'Xác minh khuôn mặt thất bại.';
      await this.logFaceAttempt(userId, 'failed', reason, d.match_score ?? null, d.liveness_score ?? null);
      throw new BadRequestException(await this.failureMessage(userId, reason));
    }
    await this.logFaceAttempt(userId, 'passed', d.decision ?? null, d.match_score ?? null, d.liveness_score ?? null);

    const faceResult: FaceResult = {
      matchScore:    d.match_score,
      livenessScore: d.liveness_score,
      isMatch:       d.is_match,
      decision:      d.decision,
    };
    await this.saveKycSession(userId, { faceResultJson: faceResult, kycStep: 'face_done' });
    await this.saveFacePhoto(session, selfieFile, reference);

    return {
      success:        true,
      message:        'Xác nhận khuôn mặt thành công',
      match_score:    faceResult.matchScore,
      liveness_score: faceResult.livenessScore,
      decision:       d.decision,
      warning:        d.decision === 'REVIEW' ? 'Độ tương đồng ở mức cần kiểm tra thêm' : null,
    };
  }

  /**
   * Giữ ảnh selfie đã xác thực, được dịch vụ AI cắt thành ảnh chân dung 3:4 và mã hoá, làm
   * ảnh tạm của thẻ định danh số. Không bắt buộc: thất bại chỉ có nghĩa là thẻ hiện chữ cái đầu tên.
   */
  private async saveFacePhoto(session: Identity, selfie: Express.Multer.File, reference: Buffer) {
    try {
      const form = new FormData();
      form.append('photo', selfie.buffer, { filename: 'selfie.jpg', contentType: selfie.mimetype });
      form.append('reference', reference, { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
      form.append('purpose', 'face_scan');
      const d = await this.callAi<AiPortraitResponse>('/api/face/portrait', form, 60_000);
      if (!d.success || !d.portrait_jpeg_b64) {
        this.logger.log(`Face photo not kept user=${session.userId}: ${d.error ?? 'no portrait'}`);
        return;
      }
      await fs.promises.mkdir(photoDir(), { recursive: true });
      const filename = `${crypto.randomUUID()}.enc`;
      await fs.promises.writeFile(path.join(photoDir(), filename), CryptoUtil.encrypt(d.portrait_jpeg_b64, this.key));
      this.removePhoto(session.facePhotoFilename);
      await this.identityRepo.update(session.id, { facePhotoFilename: filename });
    } catch (e) {
      this.logger.warn(`Face photo not kept user=${session.userId}: ${(e as Error).message}`);
    }
  }

  private sameNonce(expected: string, given: string): boolean {
    const a = Buffer.from(expected);
    const b = Buffer.from(given ?? '');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  private async callAi<T>(path: string, form: FormData, timeout: number): Promise<T> {
    const headers = { ...form.getHeaders(), ...(this.aiKey && { 'X-Internal-Key': this.aiKey }) };
    try {
      const resp = await firstValueFrom(this.http.post<T>(`${this.aiUrl}${path}`, form, { headers, timeout }));
      this.rememberAiStatus('ok');
      return resp.data;
    } catch (err) {
      const status = err?.response?.status;
      const detail = err?.response?.data?.detail;
      if (status && status < 500 && detail) throw new BadRequestException(String(detail));
      this.logger.error(`AI service ${path} failed: ${status ?? ''} ${detail ?? err.message}`);
      this.rememberAiStatus('down');
      throw new ServiceUnavailableException('Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau.');
    }
  }

  /* ── Bước 3: Hoàn tất KYC ──────────────────────────────────────────── */

  async completeKYC(userId: string) {
    // Lấy phiên từ database
    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'face_done' || !session.faceResultJson) {
      throw new BadRequestException('Vui lòng hoàn thành CCCD và xác minh khuôn mặt trước');
    }

    const cccdData = session.cccdDataJson as CCCDData;
    const faceResult = session.faceResultJson as FaceResult;
    // Kiểm tra lại ở đây: có thể tài khoản khác đã hoàn tất cùng CCCD kể từ lúc quét.
    await this.assertCccdNotRegistered(cccdData.cccd_number, userId);
    const cccdHash = this.hasher.cccdHash(cccdData.cccd_number);
    const k = this.key;

    const enc = (v: string) => CryptoUtil.encrypt(v, k);

    const dataHash = this.hasher.profileHash({
      full_name: cccdData.full_name, dob: cccdData.dob, gender: cccdData.gender, nationality: 'Việt Nam',
      hometown: cccdData.hometown, address: cccdData.address, cccd_number: cccdData.cccd_number, cccd_expiry: cccdData.expiry,
    });
    const did      = this.blockchain.generateDID();
    const kycScore = Math.round((faceResult.matchScore * 0.7 + faceResult.livenessScore * 0.3) * 100);

    let txHash:     string | undefined;
    let blockNum:   number | undefined;
    try {
      const anchored = await this.blockchain.registerIdentity(did, dataHash, cccdHash, kycScore);
      if (anchored) {
        txHash   = anchored.txHash;
        blockNum = anchored.blockNumber;
      } else {
        this.logger.warn(`Blockchain unavailable — ${did} not anchored on-chain`);
      }
    } catch (e) { this.logger.warn(`Blockchain (non-fatal): ${e.message}`); }

    // Cập nhật bản ghi phiên hiện có thay vì tạo mới
    session.did            = did;
    session.fullNameEnc    = enc(cccdData.full_name);
    session.dobEnc         = enc(cccdData.dob);
    session.genderEnc      = enc(cccdData.gender);
    session.hometownEnc    = enc(cccdData.hometown);
    session.addressEnc     = enc(cccdData.address);
    Object.assign(session, this.province(cccdData.address, cccdData.cccd_number));
    session.nationalityEnc = enc('Việt Nam');
    session.cccdNumberEnc  = enc(cccdData.cccd_number);
    session.cccdExpiryEnc  = enc(cccdData.expiry);
    session.dataHash       = dataHash;
    session.cccdHash       = cccdHash;
    session.hashVersion    = CURRENT_HASH_VERSION;
    session.kycStatus      = KycStatus.VERIFIED;
    // Hồ sơ mà kiểm tra tự động chưa xác nhận được đầy đủ sẽ vào hàng đợi duyệt của quản lý.
    const reviewReasons = [
      ...(faceResult.decision === 'REVIEW' ? ['face_review'] : []),
      ...(session.ocrEditedFields?.length ? ['ocr_edited'] : []),
    ];
    session.reviewStatus   = reviewReasons.length ? ReviewStatus.PENDING : ReviewStatus.NONE;
    session.reviewReasons  = reviewReasons.length ? reviewReasons : null;
    session.kycVerifiedAt  = new Date();
    session.kycScore       = kycScore;
    session.faceMatchScore = Math.round(faceResult.matchScore * 100) / 100;
    if (txHash)   session.txHash      = txHash;
    if (blockNum) session.blockNumber = blockNum;
    // Xoá dữ liệu phiên tạm
    session.cccdDataJson = null;
    session.faceResultJson = null;
    session.kycStep = 'completed';
    try {
      await this.identityRepo.save(session);
    } catch (e) {
      // Chỉ mục duy nhất trên mã băm CCCD đã hoàn tất: thua cuộc đua với tài khoản khác.
      if ((e as { code?: string }).code === '23505') throw new ConflictException('CCCD này đã được đăng ký trong hệ thống');
      throw e;
    }
    await this.integrity.recordVersion(session, 'kyc_completed', `user:${userId}`, txHash ?? null);
    await this.integrity.check(session).catch(() => undefined);

    return {
      success:      true,
      message:      'Định danh số hoàn tất thành công!',
      did,
      tx_hash:      txHash ?? null,
      block_number: blockNum ?? null,
      kyc_score:    kycScore,
    };
  }

  /* ── Ảnh thẻ ──────────────────────────────────────────────────────── */

  private async completedIdentity(userId: string): Promise<Identity> {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity || identity.kycStep !== 'completed') {
      throw new BadRequestException('Vui lòng hoàn tất định danh trước khi thêm ảnh thẻ');
    }
    if (identity.kycStatus === KycStatus.REJECTED) {
      throw new BadRequestException('Hồ sơ định danh đã bị từ chối nên không cấp được thẻ');
    }
    return identity;
  }

  /** Từ chối đổi ảnh thẻ đã xác nhận khi chưa đủ một năm kể từ lần đổi trước. */
  private assertCardPhotoChangeAllowed(identity: Identity) {
    const next = nextCardPhotoChange(identity);
    if (next) {
      throw new BadRequestException(
        `Ảnh thẻ chỉ được đổi 1 lần mỗi năm. Bạn có thể đổi lại từ ngày ${formatDate(next)}.`,
      );
    }
  }

  private removePhoto(filename: string | null) {
    if (filename && PHOTO_NAME.test(filename)) {
      fs.promises.unlink(path.join(photoDir(), filename)).catch(() => undefined);
    }
  }

  /** JPEG đã giải mã của ảnh chân dung giữ từ lần quét khuôn mặt đã xác thực, hoặc null. */
  private async verifiedFace(identity: Identity): Promise<Buffer | null> {
    const name = identity.facePhotoFilename;
    if (!name || !PHOTO_NAME.test(name)) return null;
    try {
      return Buffer.from(CryptoUtil.decrypt(await fs.promises.readFile(path.join(photoDir(), name), 'utf8'), this.key), 'base64');
    } catch {
      return null;
    }
  }

  /**
   * Bước 1: dịch vụ AI kiểm tra ảnh — một khuôn mặt rõ, nhìn thẳng, đúng khung ảnh thẻ
   * (đủ cả đầu, không quá gần), khớp với ảnh chân dung CCCD và, nếu tài khoản có, với khuôn mặt
   * đã xác thực lúc quét khuôn mặt — và trả về ảnh cắt 3:4 cùng mức độ khớp. Kết quả
   * được lưu mã hoá ở trạng thái "chờ xác nhận" và hiển thị lại cho người dùng, người dùng phải xác nhận.
   */
  async uploadCardPhoto(userId: string, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Vui lòng chọn ảnh');
    const identity = await this.completedIdentity(userId);
    this.assertCardPhotoChangeAllowed(identity);
    // Ảnh đối chiếu: ảnh CCCD (mã hoá) khi còn trong thời hạn lưu; sau khi ảnh CCCD đã xoá thì dùng
    // ảnh chân dung đã xác thực lúc quét khuôn mặt.
    const live = await this.verifiedFace(identity);
    const reference = (await this.readCccdImage(identity.cccdFrontFilename)) ?? live;
    if (!reference) {
      throw new BadRequestException('Không còn ảnh CCCD hoặc ảnh khuôn mặt đã xác thực để đối chiếu nên không thể thêm ảnh thẻ.');
    }

    const form = new FormData();
    form.append('photo', file.buffer, { filename: 'photo.jpg', contentType: file.mimetype });
    form.append('reference', reference, { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
    if (live) form.append('live', live, { filename: 'verified_face.jpg', contentType: 'image/jpeg' });
    form.append('purpose', 'card');
    const d = await this.callAi<AiPortraitResponse>('/api/face/portrait', form, 60_000);
    this.logger.log(`Card photo user=${userId} success=${d.success} decision=${d.decision} ` +
      `cccd=${d.match?.cccd?.similarity ?? d.similarity} live=${d.match?.live?.similarity ?? '-'}`);
    if (!d.success || !d.portrait_jpeg_b64) {
      throw new BadRequestException(d.error ?? 'Ảnh không hợp lệ');
    }

    await fs.promises.mkdir(photoDir(), { recursive: true });
    const filename = `${crypto.randomUUID()}.enc`;
    await fs.promises.writeFile(path.join(photoDir(), filename), CryptoUtil.encrypt(d.portrait_jpeg_b64, this.key));
    this.removePhoto(identity.cardPhotoPendingFilename);
    await this.identityRepo.update(identity.id, { cardPhotoPendingFilename: filename });

    const level = (m: { percent: number; decision: string } | null | undefined) =>
      m ? { percent: m.percent, decision: m.decision } : null;
    return {
      message: 'Ảnh hợp lệ và khớp với khuôn mặt của bạn. Vui lòng kiểm tra và xác nhận.',
      preview: `data:image/jpeg;base64,${d.portrait_jpeg_b64}`,
      match: { cccd: level(d.match?.cccd), face: level(d.match?.live) },
    };
  }

  /** Bước 2: người dùng xác nhận ảnh đã kiểm tra; nó thay ảnh thẻ trước đó. */
  async confirmCardPhoto(userId: string) {
    const identity = await this.completedIdentity(userId);
    this.assertCardPhotoChangeAllowed(identity);
    const pending = identity.cardPhotoPendingFilename;
    if (!pending || !fs.existsSync(path.join(photoDir(), pending))) {
      throw new BadRequestException('Không có ảnh chờ xác nhận. Vui lòng tải ảnh lên lại.');
    }
    this.removePhoto(identity.cardPhotoFilename);
    // Ảnh chân dung lúc quét khuôn mặt được giữ (đã mã hoá): là ảnh đối chiếu cho mọi ảnh thẻ sau này.
    await this.identityRepo.update(identity.id, {
      cardPhotoFilename: pending,
      cardPhotoPendingFilename: null,
      cardPhotoUpdatedAt: new Date(),
    });
    this.logger.log(`Card photo confirmed user=${userId}`);
    return { message: 'Đã cập nhật ảnh thẻ' };
  }

  /** JPEG đã giải mã của ảnh chân dung lúc xác thực khuôn mặt (giữ mã hoá trên máy chủ), hoặc null. */
  async getFacePhoto(userId: string): Promise<Buffer | null> {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    return identity ? this.verifiedFace(identity) : null;
  }

  /** JPEG đã giải mã của ảnh thẻ, hoặc của ảnh chân dung lúc xác thực khuôn mặt khi chưa có ảnh thẻ; null nếu không có cả hai. */
  async getCardPhoto(userId: string): Promise<Buffer | null> {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    const filename = identity?.cardPhotoFilename ?? identity?.facePhotoFilename;
    if (!filename || !PHOTO_NAME.test(filename)) return null;
    try {
      const enc = await fs.promises.readFile(path.join(photoDir(), filename), 'utf8');
      return Buffer.from(CryptoUtil.decrypt(enc, this.key), 'base64');
    } catch {
      return null;
    }
  }

  /* ── Lấy trạng thái ─────────────────────────────────────────────────── */

  async getStatus(userId: string) {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity) {
      return { kyc_status: 'pending', step: 'not_started' };
    }
    return {
      kyc_status:      identity.kycStatus,
      did:             identity.did,
      kyc_verified_at: identity.kycVerifiedAt,
      kyc_score:       identity.kycScore,
      face_match:      identity.faceMatchScore,
      tx_hash:         identity.txHash,
      step:            identity.kycStep,
    };
  }

  /* ── Lấy hồ sơ (đã giải mã) ──────────────────────────────────── */

  async getProfile(userId: string) {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity) return { kyc_status: 'pending', kyc_step: 'not_started', profile: null };

    const dec = (v: string | null) => this.tryDecrypt(v);
    const dob    = dec(identity.dobEnc);
    const age    = dob ? this.calcAge(dob) : null;
    const done   = identity.kycStep === 'completed';

    return {
      kyc_status:   identity.kycStatus,
      kyc_step:     identity.kycStep,
      did:          done ? identity.did : null,
      kyc_score:    identity.kycScore,
      face_match:   identity.faceMatchScore,
      tx_hash:      identity.txHash,
      block_number: identity.blockNumber ? Number(identity.blockNumber) : null,
      network:      this.networkName,
      kyc_verified_at: identity.kycVerifiedAt,
      review_status: identity.reviewStatus ?? ReviewStatus.NONE,
      // Chỉ cho người dùng thấy kết quả bị từ chối, không bao giờ thấy lý do nội bộ.
      review_note:   identity.reviewStatus === ReviewStatus.REJECTED ? identity.reviewNote : null,
      has_card_photo: done && !!identity.cardPhotoFilename,
      // 'card': ảnh người dùng thêm; 'face': ảnh tạm từ lần xác thực khuôn mặt; null: chữ cái đầu tên.
      card_photo_source: !done ? null : identity.cardPhotoFilename ? 'card' : identity.facePhotoFilename ? 'face' : null,
      card_photo_updated_at: identity.cardPhotoUpdatedAt,
      card_photo_next_change_at: nextCardPhotoChange(identity),
      profile: !done ? null : {
        full_name:   dec(identity.fullNameEnc),
        dob,
        age,
        gender:      dec(identity.genderEnc),
        hometown:    dec(identity.hometownEnc),
        address:     dec(identity.addressEnc),
        nationality: dec(identity.nationalityEnc),
        cccd_number: dec(identity.cccdNumberEnc),
        cccd_expiry: dec(identity.cccdExpiryEnc),
        // Thêm URL ảnh CCCD nếu có tên file
        ...(identity.cccdFrontFilename && {
          cccd_front_url: `/kyc/cccd-images/${identity.cccdFrontFilename}`,
        }),
        ...(identity.cccdBackFilename && {
          cccd_back_url: `/kyc/cccd-images/${identity.cccdBackFilename}`,
        }),
      },
    };
  }

  /* ── Kiểm tra toàn vẹn: tính lại mã băm và so với DB và chuỗi ── */

  async verifyIntegrity(userId: string) {
    const identity = await this.identityRepo.findOne({ where: { userId } });
    if (!identity || identity.kycStep !== 'completed') {
      throw new BadRequestException('Tài khoản chưa hoàn tất định danh');
    }
    const r = await this.integrity.check(identity);
    return {
      valid:      r.status === 'ok',
      db_match:   r.dbMatch,
      chain:      r.chain === 'chain_missing' ? 'not_anchored' : r.chain,
      checked_at: r.checkedAt,
    };
  }

  private get networkName(): string {
    const chainId = this.config.get<number>('blockchain.chainId');
    if (chainId === 31337) return 'Hardhat (cục bộ)';
    if (chainId === 11155111) return 'Sepolia testnet';
    return `Chain ${chainId}`;
  }

  private tryDecrypt(value: string | null): string {
    try { return value ? CryptoUtil.decrypt(value, this.key) : ''; } catch { return ''; }
  }

  private calcAge(dob: string): number | null {
    try {
      // định dạng ngày sinh: DD/MM/YYYY
      const [d, m, y] = dob.split('/').map(Number);
      const birth = new Date(y, m - 1, d);
      const today = new Date();
      let age = today.getFullYear() - birth.getFullYear();
      if (today.getMonth() < birth.getMonth() ||
         (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
      return age;
    } catch { return null; }
  }

  private rm(p?: string) {
    if (p) try { fs.unlinkSync(p); } catch {}
  }
}
