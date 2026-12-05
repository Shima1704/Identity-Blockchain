import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';

/** Tương ứng với IdentityRegistry.KYCStatus */
export enum OnChainKycStatus { Pending, Processing, Verified, Rejected, Expired }

const IDENTITY_REGISTRY_ABI = [
  'function registerDID(string did, address controller, bytes32 dataHash, bytes32 cccdHash, uint8 kycStatus, uint16 kycScore)',
  'function updateKYCStatus(string did, uint8 status, uint16 kycScore)',
  'function isValidDID(string did) view returns (bool)',
  'function verifyDataIntegrity(string did, bytes32 hashToVerify) view returns (bool)',
  'function getIdentity(string did) view returns (tuple(bytes32 dataHash, bytes32 cccdHash, address controller, uint8 didStatus, uint8 kycStatus, uint16 kycScore, uint64 createdAt, uint64 updatedAt, uint64 verifiedAt, uint64 revokedAt))',
  'function updateDataHash(string did, bytes32 newHash, string note)',
  'function revokeDID(string did, string reason)',
  'function anchorAuditLog(uint64 seq, bytes32 chainHash)',
  'function auditAnchor(uint64 seq) view returns (bytes32)',
  'function latestAuditSeq() view returns (uint64)',
  // Các lỗi tuỳ chỉnh, để giao dịch bị từ chối cho biết lý do.
  'error EmptyDID()', 'error ZeroHash()', 'error DIDAlreadyRegistered()', 'error CCCDAlreadyRegistered()',
  'error DIDNotFound()', 'error DIDNotActive()', 'error InvalidKYCScore()', 'error HashUnchanged()',
  'error Unauthorized()', 'error InvalidStatusTransition()', 'error AuditSeqNotIncreasing()',
  'error EnforcedPause()', 'error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)',
];

/** Ý nghĩa của từng lần hợp đồng từ chối, cho người nhìn thấy lỗi. */
const REVERT_MESSAGE: Record<string, string> = {
  CCCDAlreadyRegistered: 'Số CCCD này đã được đăng ký trên Blockchain dưới một DID khác (ví dụ của một tài khoản đã bị xoá). ' +
    'Cần thu hồi DID cũ bằng ví quản trị trước khi ghi lại.',
  DIDAlreadyRegistered: 'DID này đã có trên Blockchain.',
  DIDNotFound: 'DID không có trên Blockchain.',
  DIDNotActive: 'DID trên Blockchain không còn hoạt động (đã bị thu hồi hoặc tạm khoá).',
  HashUnchanged: 'Mã băm trên Blockchain đã đúng như dữ liệu hiện tại.',
  InvalidKYCScore: 'Điểm KYC không hợp lệ.',
  ZeroHash: 'Mã băm rỗng.',
  EmptyDID: 'DID rỗng.',
  Unauthorized: 'Ví của hệ thống không có quyền thực hiện thao tác này trên Blockchain.',
  AccessControlUnauthorizedAccount: 'Ví của hệ thống không có quyền thực hiện thao tác này trên Blockchain.',
  InvalidStatusTransition: 'Không thể chuyển trạng thái DID như vậy.',
  AuditSeqNotIncreasing: 'Mốc nhật ký này đã được neo trước đó.',
  EnforcedPause: 'Hợp đồng trên Blockchain đang tạm dừng.',
};

/** Hợp đồng từ chối giao dịch (một quy tắc nghiệp vụ), khác với lỗi mạng. */
export class ChainRevertError extends Error {
  constructor(readonly reason: string, message: string) {
    super(message);
    this.name = 'ChainRevertError';
  }
}

interface Written { txHash: string; blockNumber: number }

const CONNECT_TIMEOUT_MS = 2_000;

/**
 * Phí sàn. Sepolia có lúc phí cơ bản gần 0 nên ethers đề xuất phí tối đa chỉ vài chục wei; khi phí cơ bản tăng lại,
 * giao dịch đó không bao giờ vào khối và chặn mọi giao dịch sau (cùng ví). 0,01 gwei × ~600k gas ≈ 0,000006 ETH.
 */
const MIN_TIP = ethers.parseUnits('0.001', 'gwei');
const MIN_MAX_FEE = ethers.parseUnits('0.01', 'gwei');
/** Chờ xác nhận tối đa bao lâu trước khi gửi lại cùng nonce với phí gấp đôi. */
const RECEIPT_TIMEOUT_MS = 3 * 60_000;
const MAX_FEE_BUMPS = 3;

type Fees = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };

/** Mạng từ chối vì phí không đủ để thay giao dịch đang chờ cùng nonce (hoặc nonce vừa được dùng). */
function isUnderpriced(err: unknown): boolean {
  const e = err as { code?: string; shortMessage?: string; message?: string; error?: { message?: string } };
  return e.code === 'REPLACEMENT_UNDERPRICED' || e.code === 'NONCE_EXPIRED'
    || /replacement (fee|transaction) (too low|underpriced)|underpriced|nonce too low|already known/i
      .test(`${e.shortMessage ?? ''} ${e.message ?? ''} ${e.error?.message ?? ''}`);
}

@Injectable()
export class BlockchainService implements OnModuleInit {
  private readonly logger = new Logger(BlockchainService.name);
  private registry: ethers.Contract | null = null;
  private wallet: ethers.Wallet | null = null;
  /** Mỗi giao dịch được gửi và chờ xác nhận xong mới tới giao dịch sau. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly config: ConfigService) {}

  async onModuleInit() {
    const rpcUrl = this.config.get<string>('blockchain.rpcUrl');
    const privateKey = this.config.get<string>('blockchain.operatorPrivateKey');
    const address = this.config.get<string>('blockchain.identityContract');
    if (!rpcUrl || !privateKey || !address) {
      this.logger.warn('Blockchain not configured (RPC URL, operator key or contract address missing) — on-chain anchoring disabled');
      return;
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    try {
      await Promise.race([
        provider.getNetwork(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), CONNECT_TIMEOUT_MS)),
      ]);
      if ((await provider.getCode(address)) === '0x') throw new Error(`no contract deployed at ${address}`);
    } catch (err) {
      provider.destroy();
      this.logger.warn(`Blockchain unavailable (${rpcUrl}): ${(err as Error).message} — on-chain anchoring disabled`);
      return;
    }

    // Một ví operator ký mọi giao dịch; nonce và phí do write() tự đặt (xem ở đó).
    this.wallet = new ethers.Wallet(privateKey, provider);
    this.registry = new ethers.Contract(address, IDENTITY_REGISTRY_ABI, this.wallet);
    this.logger.log(`IdentityRegistry ${address} via ${rpcUrl}`);
  }

  get isAvailable(): boolean {
    return this.registry !== null;
  }

  generateDID(): string {
    return `did:vnchain:${ethers.hexlify(ethers.randomBytes(20))}`;
  }

  /**
   * Ghi một danh tính đã xác thực trong một giao dịch. `dataHash` và `cccdHash` là chuỗi hex SHA-256;
   * `kycScore` từ 0–100. Trả về null khi không có Blockchain.
   */
  async registerIdentity(did: string, dataHash: string, cccdHash: string, kycScore: number) {
    if (!this.registry) return null;
    return this.write('registerDID', [
      did,
      ethers.ZeroAddress,
      toBytes32(dataHash),
      toBytes32(cccdHash),
      OnChainKycStatus.Verified,
      Math.round(kycScore * 100),
    ]);
  }

  /** Gửi một giao dịch và chờ xác nhận; các lần ghi được xếp hàng, lần lỗi không chặn lần sau. */
  private write(method: string, args: unknown[]): Promise<Written> {
    const run = this.queue.then(() => this.sendAndWait(method, args));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Nonce lấy theo số giao dịch đã vào khối ('latest'), không theo 'pending': vì các lần ghi chạy lần lượt và chờ
   * xác nhận, giao dịch còn chờ ở nonce đó chỉ có thể là giao dịch bị kẹt (phí quá thấp, hoặc còn sót từ lần chạy
   * trước) và được thay bằng giao dịch này. Mạng chê phí chưa đủ để thay, hoặc chờ quá lâu, thì gửi lại phí gấp đôi.
   */
  private async sendAndWait(method: string, args: unknown[]): Promise<Written> {
    const registry = this.registry!;
    const wallet = this.wallet!;
    for (let bump = 0; ; bump++) {
      let tx: ethers.ContractTransactionResponse;
      try {
        const nonce = await wallet.getNonce('latest');
        tx = await registry[method](...args, { nonce, ...(await this.fees(bump)) });
      } catch (err) {
        if (bump < MAX_FEE_BUMPS && isUnderpriced(err)) {
          this.logger.warn(`${method}: nonce in use by a pending transaction, retrying with higher fees (x${2 ** (bump + 1)})`);
          continue;
        }
        throw this.explain(err);
      }
      try {
        const receipt = await tx.wait(1, RECEIPT_TIMEOUT_MS);
        return { txHash: receipt!.hash, blockNumber: Number(receipt!.blockNumber) };
      } catch (err) {
        if (bump < MAX_FEE_BUMPS && (err as { code?: string }).code === 'TIMEOUT') {
          this.logger.warn(`${method}: ${tx.hash} not mined after ${RECEIPT_TIMEOUT_MS / 1000}s, resending with higher fees`);
          continue;
        }
        throw this.explain(err);
      }
    }
  }

  /** Phí EIP-1559 theo khối mới nhất, không thấp hơn phí sàn; nhân 2^bump khi cần thay giao dịch đang kẹt. */
  private async fees(bump: number): Promise<Fees> {
    const provider = this.wallet!.provider!;
    const [block, data] = await Promise.all([provider.getBlock('latest'), provider.getFeeData()]);
    const base = block?.baseFeePerGas ?? data.gasPrice ?? 0n;
    const tip = maxBig(data.maxPriorityFeePerGas ?? 0n, MIN_TIP);
    const maxFee = maxBig(base * 2n + tip, MIN_MAX_FEE);
    const k = 2n ** BigInt(bump);
    return { maxFeePerGas: maxFee * k, maxPriorityFeePerGas: tip * k };
  }

  /** Lỗi dễ đọc: hợp đồng từ chối → ChainRevertError; lỗi mạng → câu ngắn (không kèm dữ liệu giao dịch thô). */
  private explain(err: unknown): Error {
    const e = err as { revert?: { name?: string }; data?: string; code?: string; shortMessage?: string; message?: string };
    let name = e.revert?.name;
    if (!name && typeof e.data === 'string' && this.registry) {
      try { name = this.registry.interface.parseError(e.data)?.name; } catch { /* không phải lỗi đã biết */ }
    }
    if (name) {
      this.logger.warn(`Contract refused the transaction: ${name}`);
      return new ChainRevertError(name, REVERT_MESSAGE[name] ?? `Blockchain từ chối giao dịch (${name}).`);
    }
    const detail = (e.shortMessage ?? e.message ?? String(err)).replace(/\s*\(.*$/s, '').slice(0, 160);
    this.logger.error(`Blockchain write failed: ${e.code ?? ''} ${detail}`);
    if (e.code === 'INSUFFICIENT_FUNDS') return new Error('Ví hệ thống không đủ ETH để trả phí giao dịch. Vui lòng nạp thêm ETH Sepolia.');
    if (e.code === 'TIMEOUT') return new Error('Giao dịch chưa được mạng xác nhận sau vài phút. Vui lòng thử lại sau.');
    if (isUnderpriced(err)) return new Error('Mạng Blockchain đang bận xử lý giao dịch trước. Vui lòng thử lại sau ít phút.');
    if (e.code === 'NETWORK_ERROR' || e.code === 'SERVER_ERROR') return new Error('Không kết nối được mạng Blockchain. Vui lòng thử lại sau.');
    return new Error(detail);
  }

  /** Đổi trạng thái KYC trên chuỗi (ví dụ Rejected sau khi duyệt thủ công). Trả về null khi mất kết nối. */
  async updateKycStatus(did: string, status: OnChainKycStatus, kycScore: number) {
    if (!this.registry) return null;
    return this.write('updateKYCStatus', [did, status, Math.round(kycScore * 100)]);
  }

  /** Bản ghi trên chuỗi của một DID, hoặc null khi chuỗi này không có DID đó. Ném lỗi nếu mất kết nối. */
  async getRecord(did: string): Promise<{ dataHash: string; kycStatus: OnChainKycStatus; didStatus: number } | null> {
    if (!this.registry) throw new Error('Blockchain unavailable');
    try {
      const r = await this.registry.getIdentity(did);
      return { dataHash: String(r.dataHash).slice(2).toLowerCase(), kycStatus: Number(r.kycStatus), didStatus: Number(r.didStatus) };
    } catch (e) {
      if (/DIDNotFound|revert/i.test((e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message ?? '')) return null;
      throw e;
    }
  }

  /** Thu hồi một DID (operator cần IdentityRegistry ≥ 1.3.0); sau đó CCCD của nó đăng ký lại được. */
  async revokeIdentity(did: string, reason: string) {
    if (!this.registry) return null;
    return this.write('revokeDID', [did, reason]);
  }

  /** Ghi phiên bản mới của mã băm hồ sơ (lịch sử nằm trong các sự kiện DataHashUpdated). */
  async updateDataHash(did: string, dataHash: string, note: string) {
    if (!this.registry) return null;
    return this.write('updateDataHash', [did, toBytes32(dataHash), note]);
  }

  /** Neo chuỗi mã băm của nhật ký hoạt động tại mục `seq`. */
  async anchorAuditLog(seq: number, chainHash: string) {
    if (!this.registry) return null;
    return this.write('anchorAuditLog', [seq, toBytes32(chainHash)]);
  }

  /** Mã băm đã neo tại mục `seq` (null nếu không có), và số thứ tự mục cuối cùng đã neo. */
  async auditAnchor(seq: number): Promise<string | null> {
    if (!this.registry) throw new Error('Blockchain unavailable');
    const h = String(await this.registry.auditAnchor(seq));
    return /^0x0+$/.test(h) ? null : h.slice(2).toLowerCase();
  }

  async latestAuditSeq(): Promise<number> {
    if (!this.registry) throw new Error('Blockchain unavailable');
    return Number(await this.registry.latestAuditSeq());
  }

  async isValidDID(did: string): Promise<boolean> {
    return this.registry ? this.registry.isValidDID(did) : false;
  }

  async verifyDataIntegrity(did: string, dataHash: string): Promise<boolean> {
    if (!this.registry) throw new Error('Blockchain not available');
    return this.registry.verifyDataIntegrity(did, toBytes32(dataHash));
  }
}

function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function toBytes32(hexDigest: string): string {
  const value = hexDigest.startsWith('0x') ? hexDigest : `0x${hexDigest}`;
  if (!ethers.isHexString(value, 32)) throw new Error('Expected a 32-byte hex digest');
  return value;
}
