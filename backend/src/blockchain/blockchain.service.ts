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
  'function anchorAuditLog(uint64 seq, bytes32 chainHash)',
  'function auditAnchor(uint64 seq) view returns (bytes32)',
  'function latestAuditSeq() view returns (uint64)',
];

const CONNECT_TIMEOUT_MS = 2_000;

@Injectable()
export class BlockchainService implements OnModuleInit {
  private readonly logger = new Logger(BlockchainService.name);
  private registry: ethers.Contract | null = null;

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
    const signer = new ethers.NonceManager(new ethers.Wallet(privateKey, provider));
    this.registry = new ethers.Contract(address, IDENTITY_REGISTRY_ABI, signer);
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
    const tx = await this.registry.registerDID(
      did,
      ethers.ZeroAddress,
      toBytes32(dataHash),
      toBytes32(cccdHash),
      OnChainKycStatus.Verified,
      Math.round(kycScore * 100),
    );
    const receipt = await tx.wait();
    return { txHash: receipt.hash as string, blockNumber: Number(receipt.blockNumber) };
  }

  /** Changes the on-chain KYC status (e.g. Rejected after a manual review). Returns null when offline. */
  async updateKycStatus(did: string, status: OnChainKycStatus, kycScore: number) {
    if (!this.registry) return null;
    const tx = await this.registry.updateKYCStatus(did, status, Math.round(kycScore * 100));
    const receipt = await tx.wait();
    return { txHash: receipt.hash as string, blockNumber: Number(receipt.blockNumber) };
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

  /** Records a new version of a profile's hash (history stays in DataHashUpdated events). */
  async updateDataHash(did: string, dataHash: string, note: string) {
    if (!this.registry) return null;
    const tx = await this.registry.updateDataHash(did, toBytes32(dataHash), note);
    const receipt = await tx.wait();
    return { txHash: receipt.hash as string, blockNumber: Number(receipt.blockNumber) };
  }

  /** Anchors the activity-log hash chain at entry `seq`. */
  async anchorAuditLog(seq: number, chainHash: string) {
    if (!this.registry) return null;
    const tx = await this.registry.anchorAuditLog(seq, toBytes32(chainHash));
    const receipt = await tx.wait();
    return { txHash: receipt.hash as string, blockNumber: Number(receipt.blockNumber) };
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
