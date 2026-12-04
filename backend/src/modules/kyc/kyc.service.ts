import {
  Injectable, BadRequestException, OnModuleInit,
  ConflictException, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { BlocklistService } from '../../common/blocklist/blocklist.service';
import * as crypto from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import FormData from 'form-data';
import * as fs from 'fs';
import * as path from 'path';

import { Identity, KycStatus, ReviewStatus } from '../../database/entities/identity.entity';
import { CryptoUtil } from '../../common/crypto.util';
import { AnchorHasher, CURRENT_HASH_VERSION } from '../../common/anchor-hash';
import { resolveProvince } from '../../common/provinces';
import { uploadsDir } from '../../common/uploads';

const photoDir = () => uploadsDir('photos');
import { BlockchainService } from '../../blockchain/blockchain.service';
import { IntegrityService } from '../integrity/integrity.service';
import {
  AiFaceVerifyResponse, AiPortraitResponse, CCCDData, FaceChallenge, FaceResult, LIVENESS_ACTIONS,
} from './kyc.types';
import { ConfirmCCCDDto } from './kyc.dto';

const CHALLENGE_TTL_MS = 120_000;
const PHOTO_NAME = /^[0-9a-f-]{36}\.enc$/;
const CHALLENGE_ACTION_COUNT = 2;
/** A confirmed card photo can be replaced once a year (counted from the last change). */
const CARD_PHOTO_CHANGE_YEARS = 1;

/** When the card photo may next be changed, or null if it can be changed now. */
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

/** Printed card data the user may not change after the scan (name and residence stay editable). */
const LOCKED_CCCD_FIELDS = ['cccd_number', 'dob', 'gender', 'hometown', 'expiry'] as const;
const LOCKED_FIELD_LABEL: Record<(typeof LOCKED_CCCD_FIELDS)[number], string> = {
  cccd_number: 'số CCCD', dob: 'ngày sinh', gender: 'giới tính', hometown: 'quê quán', expiry: 'ngày hết hạn',
};

function normalizeField(value: string | undefined | null): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

/** OCR produced a usable value for this field (otherwise the user has to type it in). */
export function ocrReadable(field: (typeof LOCKED_CCCD_FIELDS)[number], value: string): boolean {
  switch (field) {
    case 'cccd_number': return /^\d{12}$/.test(value);
    case 'gender':      return value === 'Nam' || value === 'Nữ';
    case 'hometown':    return value.length >= 2;
    case 'dob':
    case 'expiry':      return parseDate(value) !== null;
  }
}

/** Parses dd/mm/yyyy; null if the date does not exist (e.g. 31/02). */
function parseDate(value: string): Date | null {
  const [d, m, y] = value.split('/').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

@Injectable()
export class KycService implements OnModuleInit {
  private readonly logger = new Logger(KycService.name);
  // Sessions are now stored in database via Identity entity

  constructor(
    @InjectRepository(Identity) private readonly identityRepo: Repository<Identity>,
    private readonly http:       HttpService,
    private readonly config:     ConfigService,
    private readonly blockchain: BlockchainService,
    private readonly integrity:  IntegrityService,
    private readonly blocklist:  BlocklistService,
  ) {}

  /**
   * Computes the province of profiles created before provinces existed (or whose address
   * changed), in batches, so managers see them in their province.
   */
  async onModuleInit() {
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

  /* ── Helper: Get or create temp KYC record for session ── */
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

  private _hasher?: AnchorHasher;
  private get hasher(): AnchorHasher {
    return (this._hasher ??= AnchorHasher.fromConfig(this.config.get<string>('anchorHashKey'), this.key));
  }

  private get key(): string {
    return this.config.get<string>('aes.secretKey') ?? 'fallback_key_32_chars_minimum!!!';
  }

  /* ── Step 1: Scan CCCD ─────────────────────────────────────────────── */

  async scanCCCD(frontFile: Express.Multer.File, userId: string) {
    if (!frontFile) throw new BadRequestException('Thiếu ảnh mặt trước CCCD');

    let aiData: CCCDData;
    try {
      const form = new FormData();
      form.append('file', fs.createReadStream(frontFile.path), {
        filename:    frontFile.originalname,
        contentType: frontFile.mimetype,
      });
      const resp = await this.callAi<{ success: boolean; data: CCCDData; error: string | null }>(
        '/api/cccd/scan', form, 60_000,
      );
      if (!resp.success) throw new BadRequestException(resp.error ?? 'OCR thất bại');
      aiData = resp.data;
      await this.assertCccdNotRegistered(aiData.cccd_number, userId);
    } catch (err) {
      this.rm(frontFile.path);
      throw err;
    }
    // Ảnh CCCD được giữ lại làm ảnh tham chiếu khi xác minh khuôn mặt

    const cccdHash = this.hasher.cccdHash(aiData.cccd_number);
    
    // Extract and persist the uploaded CCCD front image filename
    const frontFilename = frontFile.filename;
    
    // Save session to database instead of RAM
    await this.saveKycSession(userId, {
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

    return { success: true, message: 'Quét CCCD thành công', data: aiData, warning: null };
  }

  /* ── Step 1b: User reviews and corrects the OCR result ─────────────── */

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

    // Compare against what OCR originally read, not against an earlier correction.
    const ocr: CCCDData = session.cccdDataJson.ocr_original ?? session.cccdDataJson;

    // Fixed card data (number, birth date, sex, place of origin, expiry) is taken as read from the
    // card and cannot be changed; only a value OCR could not read may be typed in (then reviewed).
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
   * Lets a verified user correct their residence. The address is part of the v3 fingerprint, so the
   * new hash is written to the chain and a new version is kept; the edit is flagged for review like
   * an OCR correction. Refused while the profile is flagged as tampered (it must be restored first).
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

  /** Indexed lookup by hash (current and legacy scheme) instead of decrypting every record. */
  private async assertCccdNotRegistered(cccdNumber: string, userId: string) {
    await this.blocklist.assertAllowed({ cccdNumber });
    const hashes = [this.hasher.cccdHash(cccdNumber), this.hasher.cccdHash(cccdNumber, 1)];
    const taken = await this.identityRepo.exists({
      where: { cccdHash: In(hashes), kycStep: 'completed', userId: Not(userId) },
    });
    if (taken) throw new ConflictException('CCCD này đã được đăng ký trong hệ thống');
  }

  /* ── Step 2a: Liveness challenge ───────────────────────────────────── */

  async createFaceChallenge(userId: string) {
    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'cccd_done') {
      throw new BadRequestException('Vui lòng quét CCCD trước khi xác minh khuôn mặt');
    }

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

    return { nonce: challenge.nonce, actions: challenge.actions, expires_at: new Date(challenge.expiresAt).toISOString() };
  }

  /* ── Step 2: Verify face ───────────────────────────────────────────── */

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

    // The challenge is single-use: consume it before doing any work.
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
    if (!session.cccdFrontFilename) {
      throw new BadRequestException('Không tìm thấy ảnh CCCD. Vui lòng quét lại CCCD.');
    }
    const refPath = uploadsDir('cccd', session.cccdFrontFilename);
    if (!fs.existsSync(refPath)) {
      throw new BadRequestException('Không tìm thấy ảnh CCCD đã upload. Vui lòng quét lại CCCD.');
    }

    // The raw selfie and frames stay in memory (multer memoryStorage) and are never written to disk;
    // only a cropped portrait is kept, encrypted, as the temporary card photo (saveFacePhoto).
    const form = new FormData();
    form.append('selfie', selfieFile.buffer, { filename: 'selfie.jpg', contentType: selfieFile.mimetype });
    form.append('reference', fs.createReadStream(refPath), { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
    frameFiles.forEach((f, i) => form.append('frames', f.buffer, { filename: `frame_${i}.jpg`, contentType: f.mimetype }));
    form.append('frame_labels', labels.join(','));
    form.append('actions', challenge.actions.join(','));

    const d = await this.callAi<AiFaceVerifyResponse>('/api/face/verify', form, 90_000);
    this.logger.log(
      `Face verify user=${userId} success=${d.success} decision=${d.decision} ` +
      `sim=${d.match_score} liveness=${d.liveness_score}`,
    );
    if (!d.success) {
      throw new BadRequestException(d.error ?? 'Xác minh khuôn mặt thất bại');
    }

    const faceResult: FaceResult = {
      matchScore:    d.match_score,
      livenessScore: d.liveness_score,
      isMatch:       d.is_match,
      decision:      d.decision,
    };
    await this.saveKycSession(userId, { faceResultJson: faceResult, kycStep: 'face_done' });
    await this.saveFacePhoto(session, selfieFile, refPath);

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
   * Keeps the verified selfie, cut to a 3:4 portrait by the AI service and encrypted, as the
   * temporary photo of the digital ID card. Optional: a failure only means the card shows initials.
   */
  private async saveFacePhoto(session: Identity, selfie: Express.Multer.File, refPath: string) {
    try {
      const form = new FormData();
      form.append('photo', selfie.buffer, { filename: 'selfie.jpg', contentType: selfie.mimetype });
      form.append('reference', fs.createReadStream(refPath), { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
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
      return resp.data;
    } catch (err) {
      const status = err?.response?.status;
      const detail = err?.response?.data?.detail;
      if (status && status < 500 && detail) throw new BadRequestException(String(detail));
      this.logger.error(`AI service ${path} failed: ${status ?? ''} ${detail ?? err.message}`);
      throw new ServiceUnavailableException('Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau.');
    }
  }

  /* ── Step 3: Complete KYC ──────────────────────────────────────────── */

  async completeKYC(userId: string) {
    // Get session from database
    const session = await this.getKycSession(userId);
    if (!session || session.kycStep !== 'face_done' || !session.faceResultJson) {
      throw new BadRequestException('Vui lòng hoàn thành CCCD và xác minh khuôn mặt trước');
    }

    const cccdData = session.cccdDataJson as CCCDData;
    const faceResult = session.faceResultJson as FaceResult;
    // Checked again here: another account may have completed the same CCCD since the scan.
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

    // Update existing session record instead of creating new one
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
    // Profiles the automatic checks could not fully confirm go to a manager's review queue.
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
    // Clear temporary session data
    session.cccdDataJson = null;
    session.faceResultJson = null;
    session.kycStep = 'completed';
    try {
      await this.identityRepo.save(session);
    } catch (e) {
      // Unique index on completed CCCD hashes: lost a race with another account.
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

  /* ── Card photo (ảnh thẻ) ─────────────────────────────────────────── */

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

  /** Refuses a change of a confirmed card photo before a year has passed since the last change. */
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

  /** Decrypted JPEG of the portrait kept from the verified face scan, or null. */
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
   * Step 1: the AI service checks the photo — one clear frontal face, framed like an ID photo
   * (whole head, not too close), matching the CCCD portrait and, when the account has one, the face
   * verified during the face scan — and returns it cropped to 3:4 with the match levels. The result
   * is stored encrypted as "pending" and shown back to the user, who must confirm it.
   */
  async uploadCardPhoto(userId: string, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Vui lòng chọn ảnh');
    const identity = await this.completedIdentity(userId);
    this.assertCardPhotoChangeAllowed(identity);
    const refPath = identity.cccdFrontFilename
      ? uploadsDir('cccd', identity.cccdFrontFilename)
      : null;
    if (!refPath || !fs.existsSync(refPath)) {
      throw new BadRequestException('Không tìm thấy ảnh CCCD để đối chiếu nên không thể thêm ảnh thẻ.');
    }

    const form = new FormData();
    form.append('photo', file.buffer, { filename: 'photo.jpg', contentType: file.mimetype });
    form.append('reference', fs.createReadStream(refPath), { filename: 'cccd_ref.jpg', contentType: 'image/jpeg' });
    const live = await this.verifiedFace(identity);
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

  /** Step 2: the user confirms the checked photo; it replaces the previous card photo. */
  async confirmCardPhoto(userId: string) {
    const identity = await this.completedIdentity(userId);
    this.assertCardPhotoChangeAllowed(identity);
    const pending = identity.cardPhotoPendingFilename;
    if (!pending || !fs.existsSync(path.join(photoDir(), pending))) {
      throw new BadRequestException('Không có ảnh chờ xác nhận. Vui lòng tải ảnh lên lại.');
    }
    this.removePhoto(identity.cardPhotoFilename);
    // The face-scan portrait is kept (encrypted): it is the reference every later card photo is compared with.
    await this.identityRepo.update(identity.id, {
      cardPhotoFilename: pending,
      cardPhotoPendingFilename: null,
      cardPhotoUpdatedAt: new Date(),
    });
    this.logger.log(`Card photo confirmed user=${userId}`);
    return { message: 'Đã cập nhật ảnh thẻ' };
  }

  /** Decrypted JPEG of the card photo, or of the face-verification portrait until there is one; null if neither. */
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

  /* ── Get status ─────────────────────────────────────────────────────── */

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

  /* ── Get profile (decrypted) ─────────────────────────────────── */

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
      // Only the outcome of a rejection is shown to the user, never internal reasons.
      review_note:   identity.reviewStatus === ReviewStatus.REJECTED ? identity.reviewNote : null,
      has_card_photo: done && !!identity.cardPhotoFilename,
      // 'card': photo the user added; 'face': temporary, from the face verification; null: initials.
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
        // Add CCCD image URLs if filenames exist
        ...(identity.cccdFrontFilename && {
          cccd_front_url: `/kyc/cccd-images/${identity.cccdFrontFilename}`,
        }),
        ...(identity.cccdBackFilename && {
          cccd_back_url: `/kyc/cccd-images/${identity.cccdBackFilename}`,
        }),
      },
    };
  }

  /* ── Integrity check: recompute the hash and compare with DB and chain ── */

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
      // dob format: DD/MM/YYYY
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
