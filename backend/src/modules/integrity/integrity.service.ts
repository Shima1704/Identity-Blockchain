import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AnchorHasher, CURRENT_HASH_VERSION, PROFILE_FIELDS, ProfileFields } from '../../common/anchor-hash';
import { CryptoUtil } from '../../common/crypto.util';
import { BlockchainService, ChainRevertError, OnChainKycStatus } from '../../blockchain/blockchain.service';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { Identity, KycStatus } from '../../database/entities/identity.entity';
import { IdentityVersion } from '../../database/entities/identity-version.entity';
import { StaffNotification, StaffNotificationKind } from '../../database/entities/staff-notification.entity';
import { AuditActor, AuditService, SYSTEM_ACTOR } from './audit.service';

export type IntegrityStatus = 'ok' | 'tampered' | 'not_anchored' | 'chain_missing' | 'unavailable';

export interface IntegrityResult {
  status: IntegrityStatus;
  /** Mã băm tính lại từ dữ liệu đã lưu bằng mã băm lưu kèm nó. */
  dbMatch: boolean;
  /** So sánh với mã băm đã ghi trên Blockchain. */
  chain: 'match' | 'mismatch' | 'not_anchored' | 'chain_missing' | 'unavailable';
  /** Trạng thái KYC trong DB bằng trạng thái trên chuỗi (null khi không so được). */
  statusMatch: boolean | null;
  hashVersion: number;
  /** Các trường khác với phiên bản tin cậy (trên chuỗi), khi có phiên bản đó. */
  changedFields: string[];
  /** Có một phiên bản tin cậy để khôi phục. */
  restorable: boolean;
  checkedAt: string;
}

const CHAIN_TO_DB: Partial<Record<OnChainKycStatus, KycStatus>> = {
  [OnChainKycStatus.Verified]: KycStatus.VERIFIED,
  [OnChainKycStatus.Rejected]: KycStatus.REJECTED,
};

const FIELD_LABEL: Record<string, string> = {
  full_name: 'Họ tên', dob: 'Ngày sinh', gender: 'Giới tính', nationality: 'Quốc tịch', hometown: 'Quê quán',
  address: 'Nơi thường trú', cccd_number: 'Số CCCD', cccd_expiry: 'Hạn CCCD', kyc_status: 'Trạng thái KYC',
};

type VersionData = ProfileFields & { kyc_status: string };

/**
 * Phát hiện và sửa các thay đổi dữ liệu danh tính không đi qua ứng dụng.
 * Blockchain giữ dấu vân tay của mọi trạng thái hợp lệ của hồ sơ; database
 * giữ dữ liệu và lịch sử đã mã hoá. Mọi thứ trong database không còn khớp với
 * chuỗi đều đã bị sửa sau lưng ứng dụng.
 */
@Injectable()
export class IntegrityService {
  private readonly logger = new Logger(IntegrityService.name);
  private hasher?: AnchorHasher;
  private lastScan: { at: string; checked: number; counts: Record<string, number> } | null = null;

  constructor(
    @InjectRepository(Identity) private readonly identities: Repository<Identity>,
    @InjectRepository(IdentityVersion) private readonly versions: Repository<IdentityVersion>,
    @InjectRepository(StaffNotification) private readonly notifications: Repository<StaffNotification>,
    private readonly config: ConfigService,
    private readonly blockchain: BlockchainService,
    private readonly audit: AuditService,
  ) {}

  private get key(): string {
    return this.config.get<string>('aes.secretKey') ?? '';
  }

  get anchorHasher(): AnchorHasher {
    return (this.hasher ??= AnchorHasher.fromConfig(this.config.get<string>('anchorHashKey'), this.key));
  }

  /* ── Dữ liệu hồ sơ ───────────────────────────────────────────────────── */

  private dec(value: string | null | undefined): string {
    if (!value || value.startsWith('pending_')) return '';
    try { return CryptoUtil.decrypt(value, this.key); } catch { return ''; }
  }

  profileOf(identity: Identity): ProfileFields {
    return {
      full_name: this.dec(identity.fullNameEnc), dob: this.dec(identity.dobEnc), gender: this.dec(identity.genderEnc),
      nationality: this.dec(identity.nationalityEnc), hometown: this.dec(identity.hometownEnc),
      address: this.dec(identity.addressEnc), cccd_number: this.dec(identity.cccdNumberEnc),
      cccd_expiry: this.dec(identity.cccdExpiryEnc),
    };
  }

  private writeProfile(identity: Identity, p: ProfileFields) {
    const enc = (v: string) => CryptoUtil.encrypt(v, this.key);
    Object.assign(identity, {
      fullNameEnc: enc(p.full_name), dobEnc: enc(p.dob), genderEnc: enc(p.gender), nationalityEnc: enc(p.nationality),
      hometownEnc: enc(p.hometown), addressEnc: enc(p.address), cccdNumberEnc: enc(p.cccd_number), cccdExpiryEnc: enc(p.cccd_expiry),
    });
  }

  hashProfile(p: ProfileFields): string {
    return this.anchorHasher.profileHash(p);
  }

  /* ── Phiên bản ───────────────────────────────────────────────────────── */

  /** Lưu trạng thái hợp lệ hiện tại của hồ sơ (đã mã hoá) vào lịch sử của nó. */
  async recordVersion(identity: Identity, reason: string, by: string, txHash: string | null = null) {
    const last = await this.versions.findOne({ where: { identityId: identity.id }, order: { version: 'DESC' } });
    const data: VersionData = { ...this.profileOf(identity), kyc_status: identity.kycStatus };
    await this.versions.save(this.versions.create({
      identityId: identity.id,
      version: (last?.version ?? 0) + 1,
      dataEnc: CryptoUtil.encrypt(JSON.stringify(data), this.key),
      dataHash: identity.dataHash,
      hashVersion: identity.hashVersion,
      reason, createdBy: by.slice(0, 50), txHash,
    }));
  }

  /**
   * Mục lịch sử mới nhất có nội dung thật sự băm ra `hash` (để dòng lịch sử bị sửa
   * không bao giờ được tin), hoặc null.
   */
  private async trustedVersion(identity: Identity, hash: string): Promise<VersionData | null> {
    const rows = await this.versions.find({ where: { identityId: identity.id }, order: { version: 'DESC' } });
    for (const row of rows) {
      if (row.dataHash !== hash) continue;
      try {
        const data = JSON.parse(CryptoUtil.decrypt(row.dataEnc, this.key)) as VersionData;
        if (this.anchorHasher.hashFor(row.hashVersion, data) === hash) return data;
      } catch { /* dòng không đọc được: bỏ qua */ }
    }
    return null;
  }

  /* ── Thay đổi hợp lệ ─────────────────────────────────────────────────── */

  /**
   * Sau khi ứng dụng đổi các trường hồ sơ (ví dụ người dùng sửa nơi thường trú):
   * mã băm v3 mới trong database và trên chuỗi, và một mục lịch sử mới.
   */
  async commitProfileChange(identity: Identity, reason: string, by: string) {
    identity.hashVersion = CURRENT_HASH_VERSION;
    identity.dataHash = this.hashProfile(this.profileOf(identity));
    let txHash: string | null = null;
    if (identity.txHash && this.blockchain.isAvailable) {
      try {
        if (await this.blockchain.getRecord(identity.did)) {
          txHash = (await this.blockchain.updateDataHash(identity.did, identity.dataHash, reason))?.txHash ?? null;
        }
      } catch (e) {
        this.logger.warn(`On-chain hash update failed for ${identity.did}: ${(e as Error).message}`);
      }
    }
    await this.identities.save(identity);
    await this.recordVersion(identity, reason, by, txHash);
    await this.check(identity);
  }

  /* ── Kiểm tra ────────────────────────────────────────────────────────── */

  async check(identity: Identity): Promise<IntegrityResult> {
    const profile = this.profileOf(identity);
    const version = identity.hashVersion ?? 1;
    const recomputed = this.anchorHasher.hashFor(version, profile);
    const dbMatch = recomputed === identity.dataHash;

    let chain: IntegrityResult['chain'] = 'not_anchored';
    let statusMatch: boolean | null = null;
    let reference: string | null = null;
    if (identity.txHash) {
      if (!this.blockchain.isAvailable) chain = 'unavailable';
      else {
        try {
          const record = await this.blockchain.getRecord(identity.did);
          if (!record) chain = 'chain_missing';
          else {
            reference = record.dataHash;
            chain = record.dataHash === recomputed ? 'match' : 'mismatch';
            const expected = CHAIN_TO_DB[record.kycStatus as OnChainKycStatus];
            statusMatch = expected ? expected === identity.kycStatus : null;
            if (statusMatch === false && await this.resyncRejection(identity, record.kycStatus)) statusMatch = true;
          }
        } catch {
          chain = 'unavailable';
        }
      }
    }

    // Những gì đã đổi, so với bản tin cậy (chỉ khi chuỗi cho một bản đối chiếu).
    let changedFields: string[] = [];
    let restorable = false;
    if (reference && (chain === 'mismatch' || statusMatch === false)) {
      const trusted = await this.trustedVersion(identity, reference);
      if (trusted) {
        restorable = true;
        changedFields = [...PROFILE_FIELDS.filter(f => (trusted[f] ?? '') !== profile[f]), ...(statusMatch === false ? ['kyc_status'] : [])];
      }
    }

    const tampered = !dbMatch || chain === 'mismatch' || statusMatch === false;
    const status = (tampered ? 'tampered' : chain === 'match' ? 'ok' : chain) as IntegrityStatus;
    const result: IntegrityResult = {
      status, dbMatch, chain, statusMatch, hashVersion: version, changedFields: changedFields.map(f => FIELD_LABEL[f] ?? f),
      restorable, checkedAt: new Date().toISOString(),
    };

    const before = identity.integrityStatus;
    await this.identities.update(identity.id, {
      integrityStatus: status, integrityCheckedAt: new Date(),
      integrityDetail: { dbMatch, chain, statusMatch: statusMatch ?? undefined, hashVersion: version, changedFields: result.changedFields, restorable },
    });
    identity.integrityStatus = status;
    if (status === 'tampered' && before !== 'tampered') await this.alert(identity, result);
    return result;
  }

  /**
   * Lần từ chối mà cập nhật trên chuỗi thất bại (chuỗi tạm mất kết nối) để lại "rejected" trong database
   * và "verified" trên chuỗi. Nếu mục lịch sử thật mới nhất (đã mã hoá, nên không giả mạo được
   * khi không có khoá) cho biết hồ sơ đã bị ứng dụng từ chối, thì cập nhật chuỗi
   * thay vì báo động nhầm.
   */
  private async resyncRejection(identity: Identity, onChain: OnChainKycStatus): Promise<boolean> {
    if (identity.kycStatus !== KycStatus.REJECTED || onChain !== OnChainKycStatus.Verified) return false;
    const last = await this.versions.findOne({ where: { identityId: identity.id }, order: { version: 'DESC' } });
    if (!last) return false;
    try {
      const data = JSON.parse(CryptoUtil.decrypt(last.dataEnc, this.key)) as VersionData;
      if (data.kyc_status !== KycStatus.REJECTED || this.anchorHasher.hashFor(last.hashVersion, data) !== last.dataHash) return false;
      await this.blockchain.updateKycStatus(identity.did, OnChainKycStatus.Rejected, Number(identity.kycScore ?? 0));
      this.logger.log(`Re-sent the rejection of ${identity.did} to the blockchain`);
      return true;
    } catch {
      return false;
    }
  }

  /** Email hoặc số điện thoại của chủ hồ sơ, cho nhật ký hoạt động (cùng nhãn mà trang quản trị dùng). */
  private async target(identity: Identity) {
    let u: { email?: string; phone?: string } | undefined;
    try {
      [u] = await this.identities.manager.query('SELECT email, phone FROM users WHERE id = $1', [identity.userId]);
    } catch { /* nhãn dùng id khi không có gì khác */ }
    return { type: 'user' as const, id: identity.userId, label: u?.email || u?.phone || identity.userId };
  }

  /** Lần đầu phát hiện sửa trái phép: báo cho quản trị viên và ghi nhật ký (dưới tên hệ thống, dù ai bắt đầu kiểm tra). */
  private async alert(identity: Identity, r: IntegrityResult) {
    this.logger.error(`INTEGRITY ALERT did=${identity.did} db=${r.dbMatch} chain=${r.chain} status=${r.statusMatch}`);
    const what = r.changedFields.length ? `Các trường bị thay đổi: ${r.changedFields.join(', ')}.` : 'Dữ liệu không còn khớp với mã băm.';
    await this.notifications.save(this.notifications.create({
      staffId: 'admin', kind: StaffNotificationKind.INTEGRITY, title: 'Phát hiện dữ liệu người dùng bị sửa',
      message: `${what} Mở trang Toàn vẹn dữ liệu để xem và khôi phục.`, createdBy: 'system',
    }));
    await this.audit.log(SYSTEM_ACTOR, AuditAction.INTEGRITY_ALERT, await this.target(identity),
      { chain: r.chain, db_match: r.dbMatch, status_match: r.statusMatch, fields: r.changedFields }, null);
  }

  /** Kiểm tra mọi hồ sơ đã hoàn tất, theo từng lô. */
  async scanAll() {
    const counts: Record<string, number> = {};
    let checked = 0;
    for (let offset = 0; ; offset += 200) {
      const batch = await this.identities.find({ where: { kycStep: 'completed' }, order: { id: 'ASC' }, skip: offset, take: 200 });
      if (!batch.length) break;
      for (const identity of batch) {
        const r = await this.check(identity);
        counts[r.status] = (counts[r.status] ?? 0) + 1;
        checked++;
      }
    }
    this.lastScan = { at: new Date().toISOString(), checked, counts };
    if (counts.tampered) this.logger.error(`Integrity scan: ${counts.tampered} tampered profile(s)`);
    return this.lastScan;
  }

  /**
   * Ghi mọi hồ sơ chưa có trên chuỗi (Blockchain mất kết nối lúc KYC, hoặc mạng thử nghiệm
   * bị đặt lại). anchor() từ chối dữ liệu không còn khớp với mã băm hoặc phiên bản mới nhất, nên
   * hồ sơ bị sửa không bao giờ được chứng nhận theo cách này.
   */
  async anchorPending() {
    if (!this.blockchain.isAvailable) return 0;
    const pending = await this.identities.createQueryBuilder('i')
      .where("i.kyc_step = 'completed'")
      .andWhere("i.integrity_status IN ('not_anchored', 'chain_missing')").getMany();
    let anchored = 0;
    for (const identity of pending) {
      try {
        await this.anchor(identity, SYSTEM_ACTOR, null);
        anchored++;
      } catch (e) {
        this.logger.warn(`Auto-anchor skipped for ${identity.did}: ${(e as Error).message}`);
      }
    }
    if (anchored) this.logger.log(`Wrote ${anchored} missing profile(s) to the blockchain`);
    return anchored;
  }

  get lastScanResult() {
    return this.lastScan;
  }

  /* ── Nâng mã băm cũ lên v3 ───────────────────────────────────────────── */

  /**
   * Hồ sơ băm theo v1/v2 (chỉ họ tên, ngày sinh, CCCD) chuyển sang v3 (toàn bộ hồ sơ) — nhưng chỉ khi
   * dữ liệu hiện tại vẫn khớp với mã băm cũ, trong database VÀ trên chuỗi, để dữ liệu bị sửa
   * không bao giờ được chứng nhận lại.
   */
  async upgradeHashes() {
    const old = await this.identities.createQueryBuilder('i')
      .where("i.kyc_step = 'completed'").andWhere('i.hash_version < :v', { v: CURRENT_HASH_VERSION }).getMany();
    let upgraded = 0;
    for (const identity of old) {
      const profile = this.profileOf(identity);
      if (this.anchorHasher.hashFor(identity.hashVersion ?? 1, profile) !== identity.dataHash) {
        await this.check(identity);   // đánh dấu là bị sửa
        continue;
      }
      let onChain = false;
      if (identity.txHash && this.blockchain.isAvailable) {
        const record = await this.blockchain.getRecord(identity.did).catch(() => undefined);
        if (record === undefined) continue;             // không kết nối được chuỗi: thử lại sau
        if (record && record.dataHash !== identity.dataHash) { await this.check(identity); continue; }
        onChain = !!record;
      }
      if (!(await this.versions.exists({ where: { identityId: identity.id } }))) {
        await this.recordVersion(identity, 'kyc_completed', 'system');
      }
      identity.hashVersion = CURRENT_HASH_VERSION;
      identity.dataHash = this.hashProfile(profile);
      let txHash: string | null = null;
      if (onChain) txHash = (await this.blockchain.updateDataHash(identity.did, identity.dataHash, 'hash_v3_upgrade'))?.txHash ?? null;
      await this.identities.save(identity);
      await this.recordVersion(identity, 'hash_upgrade', 'system', txHash);
      upgraded++;
    }
    if (upgraded) this.logger.log(`Upgraded ${upgraded} profile hash(es) to v3`);
    return upgraded;
  }

  /* ── Khôi phục ───────────────────────────────────────────────────────── */

  /** Khôi phục phiên bản khớp với Blockchain. Trả về tên các trường được đưa lại. */
  async restore(identity: Identity, by: AuditActor, ip: string | null) {
    if (!identity.txHash || !this.blockchain.isAvailable) {
      throw new BadRequestException('Hồ sơ chưa có bản đối chiếu trên Blockchain nên không xác định được bản đúng');
    }
    const record = await this.blockchain.getRecord(identity.did);
    if (!record) throw new BadRequestException('Không tìm thấy hồ sơ trên Blockchain đang kết nối');
    const trusted = await this.trustedVersion(identity, record.dataHash);
    if (!trusted) throw new NotFoundException('Không có phiên bản lịch sử nào khớp với Blockchain');

    const current = this.profileOf(identity);
    const changed = PROFILE_FIELDS.filter(f => trusted[f] !== current[f]).map(f => FIELD_LABEL[f]);
    this.writeProfile(identity, trusted);
    identity.dataHash = record.dataHash;
    identity.hashVersion = this.hashVersionOf(trusted, record.dataHash);
    const chainStatus = CHAIN_TO_DB[record.kycStatus as OnChainKycStatus];
    if (chainStatus && chainStatus !== identity.kycStatus) {
      changed.push(FIELD_LABEL.kyc_status);
      identity.kycStatus = chainStatus;
    }
    await this.identities.save(identity);
    await this.recordVersion(identity, 'restored', by.username);
    const result = await this.check(identity);
    await this.audit.log(by, AuditAction.DATA_RESTORED, await this.target(identity),
      { fields: changed, status_after: result.status }, ip);
    return { changed, result };
  }

  private hashVersionOf(data: ProfileFields, hash: string): number {
    for (const v of [3, 2, 1]) if (this.anchorHasher.hashFor(v, data) === hash) return v;
    return CURRENT_HASH_VERSION;
  }

  /**
   * Ghi một hồ sơ chưa (hoặc không còn) có trên chuỗi: chưa từng được neo vì chuỗi
   * mất kết nối lúc KYC, hoặc không có trên chuỗi mà backend đang dùng. Chỉ ghi dữ liệu chưa bị sửa.
   */
  async anchor(identity: Identity, by: AuditActor, ip: string | null) {
    if (identity.kycStep !== 'completed') throw new BadRequestException('Hồ sơ chưa hoàn tất định danh');
    if (!this.blockchain.isAvailable) throw new BadRequestException('Không kết nối được Blockchain');
    if (identity.txHash && (await this.blockchain.getRecord(identity.did))) {
      throw new BadRequestException('Hồ sơ đã có trên Blockchain');
    }
    const profile = this.profileOf(identity);
    if (this.anchorHasher.hashFor(identity.hashVersion ?? 1, profile) !== identity.dataHash) {
      throw new BadRequestException('Dữ liệu hiện tại không khớp với mã băm đã lưu: không ghi dữ liệu có dấu hiệu bị sửa');
    }
    const last = await this.versions.findOne({ where: { identityId: identity.id }, order: { version: 'DESC' } });
    if (last && last.dataHash !== identity.dataHash) {
      throw new BadRequestException('Dữ liệu khác với phiên bản hợp lệ gần nhất: không ghi dữ liệu có dấu hiệu bị sửa');
    }
    identity.hashVersion = CURRENT_HASH_VERSION;
    identity.dataHash = this.hashProfile(profile);
    const cccdHash = this.anchorHasher.cccdHash(profile.cccd_number);
    let tx: Awaited<ReturnType<BlockchainService['registerIdentity']>>;
    try {
      tx = await this.blockchain.registerIdentity(identity.did, identity.dataHash, cccdHash, Number(identity.kycScore ?? 0));
    } catch (e) {
      if (e instanceof ChainRevertError) throw new BadRequestException(e.message);
      throw new BadRequestException(`Không ghi được lên Blockchain: ${(e as Error).message}`.slice(0, 300));
    }
    if (!tx) throw new BadRequestException('Không ghi được lên Blockchain');
    if (identity.kycStatus === KycStatus.REJECTED) {
      await this.blockchain.updateKycStatus(identity.did, OnChainKycStatus.Rejected, Number(identity.kycScore ?? 0));
    }
    Object.assign(identity, { cccdHash, txHash: tx.txHash, blockNumber: tx.blockNumber });
    await this.identities.save(identity);
    await this.recordVersion(identity, 'anchored', by.username, tx.txHash);
    await this.audit.log(by, AuditAction.IDENTITY_ANCHORED, await this.target(identity),
      { tx_hash: tx.txHash, block: tx.blockNumber }, ip);
    return { txHash: tx.txHash, blockNumber: tx.blockNumber, result: await this.check(identity) };
  }
}
