import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';

/** Mirrors IdentityRegistry.KYCStatus */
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
  // Custom errors, so a refused transaction says why.
  'error EmptyDID()', 'error ZeroHash()', 'error DIDAlreadyRegistered()', 'error CCCDAlreadyRegistered()',
  'error DIDNotFound()', 'error DIDNotActive()', 'error InvalidKYCScore()', 'error HashUnchanged()',
  'error Unauthorized()', 'error InvalidStatusTransition()', 'error AuditSeqNotIncreasing()',
  'error EnforcedPause()', 'error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)',
];

/** What each refusal of the contract means, for the people who see the error. */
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

/** The contract refused the transaction (a business rule), as opposed to a network failure. */
export class ChainRevertError extends Error {
  constructor(readonly reason: string, message: string) {
    super(message);
    this.name = 'ChainRevertError';
  }
}

interface Written { txHash: string; blockNumber: number }

const CONNECT_TIMEOUT_MS = 2_000;

@Injectable()
export class BlockchainService implements OnModuleInit {
  private readonly logger = new Logger(BlockchainService.name);
  private registry: ethers.Contract | null = null;
  private signer: ethers.NonceManager | null = null;
  /** Transactions are handed out one at a time, so nonces stay in order. */
  private sending: Promise<unknown> = Promise.resolve();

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

    // One operator wallet signs every registration; NonceManager hands out nonces locally so
    // concurrent KYC completions don't reuse a nonce from ethers' cached getTransactionCount.
    this.signer = new ethers.NonceManager(new ethers.Wallet(privateKey, provider));
    this.registry = new ethers.Contract(address, IDENTITY_REGISTRY_ABI, this.signer);
    this.logger.log(`IdentityRegistry ${address} via ${rpcUrl}`);
  }

  get isAvailable(): boolean {
    return this.registry !== null;
  }

  generateDID(): string {
    return `did:vnchain:${ethers.hexlify(ethers.randomBytes(20))}`;
  }

  /**
   * Anchors a verified identity in one transaction. `dataHash` and `cccdHash` are SHA-256 hex digests;
   * `kycScore` is 0–100. Returns null when the blockchain is not available.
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

  /**
   * Sends one transaction and waits for it. Sends are queued: ethers' NonceManager counts a nonce
   * as used as soon as it is asked for one, even when the contract then refuses the transaction
   * (gas estimation fails before anything is broadcast). Its count is therefore resynchronised
   * with the chain after every failure; otherwise each refusal leaves a gap and every later
   * transaction is rejected.
   */
  private async write(method: string, args: unknown[]): Promise<Written> {
    const registry = this.registry!;
    const send = this.sending.then(() => registry[method](...args) as Promise<ethers.ContractTransactionResponse>);
    this.sending = send.catch(() => undefined);
    let tx: ethers.ContractTransactionResponse;
    try {
      tx = await send;
    } catch (err) {
      this.signer?.reset();
      throw this.explain(err);
    }
    try {
      const receipt = await tx.wait();
      return { txHash: receipt!.hash, blockNumber: Number(receipt!.blockNumber) };
    } catch (err) {
      this.signer?.reset();
      throw this.explain(err);
    }
  }

  /** Turns a contract refusal into a ChainRevertError with a readable message. */
  private explain(err: unknown): Error {
    const e = err as { revert?: { name?: string }; data?: string; shortMessage?: string; message?: string };
    let name = e.revert?.name;
    if (!name && typeof e.data === 'string' && this.registry) {
      try { name = this.registry.interface.parseError(e.data)?.name; } catch { /* not a known error */ }
    }
    if (name) {
      this.logger.warn(`Contract refused the transaction: ${name}`);
      return new ChainRevertError(name, REVERT_MESSAGE[name] ?? `Blockchain từ chối giao dịch (${name}).`);
    }
    return err instanceof Error ? err : new Error(e.shortMessage ?? e.message ?? String(err));
  }

  /** Changes the on-chain KYC status (e.g. Rejected after a manual review). Returns null when offline. */
  async updateKycStatus(did: string, status: OnChainKycStatus, kycScore: number) {
    if (!this.registry) return null;
    return this.write('updateKYCStatus', [did, status, Math.round(kycScore * 100)]);
  }

  /** The on-chain record of a DID, or null when this chain has no such DID. Throws if offline. */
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

  /** Revokes a DID (needs IdentityRegistry ≥ 1.3.0 for the operator); its CCCD can then be registered again. */
  async revokeIdentity(did: string, reason: string) {
    if (!this.registry) return null;
    return this.write('revokeDID', [did, reason]);
  }

  /** Records a new version of a profile's hash (history stays in DataHashUpdated events). */
  async updateDataHash(did: string, dataHash: string, note: string) {
    if (!this.registry) return null;
    return this.write('updateDataHash', [did, toBytes32(dataHash), note]);
  }

  /** Anchors the activity-log hash chain at entry `seq`. */
  async anchorAuditLog(seq: number, chainHash: string) {
    if (!this.registry) return null;
    return this.write('anchorAuditLog', [seq, toBytes32(chainHash)]);
  }

  /** Hash anchored at entry `seq` (null if none), and the last anchored entry number. */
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

function toBytes32(hexDigest: string): string {
  const value = hexDigest.startsWith('0x') ? hexDigest : `0x${hexDigest}`;
  if (!ethers.isHexString(value, 32)) throw new Error('Expected a 32-byte hex digest');
  return value;
}
