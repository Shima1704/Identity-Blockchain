import { CryptoUtil } from '../../common/crypto.util';
import { AnchorHasher, ProfileFields } from '../../common/anchor-hash';
import { OnChainKycStatus } from '../../blockchain/blockchain.service';
import { AuditAction, AuditLog } from '../../database/entities/audit-log.entity';
import { KycStatus } from '../../database/entities/identity.entity';
import { AuditService, SYSTEM_ACTOR, canonicalJson } from './audit.service';
import { IntegrityService } from './integrity.service';

const AES = 'k'.repeat(32);
const config = { get: (k: string) => (k === 'aes.secretKey' ? AES : undefined) };
const hasher = AnchorHasher.fromConfig(undefined, AES);

/* ── Activity log hash chain ─────────────────────────────────────────────── */

function auditSetup(chainAnchors: Record<number, string> = {}) {
  const rows: AuditLog[] = [];
  const qb = () => {
    let skip = 0; let take = Infinity; let desc = false;
    const api: any = {
      where: () => api, orderBy: (_: string, dir: string) => { desc = dir === 'DESC'; return api; },
      skip: (n: number) => { skip = n; return api; }, take: (n: number) => { take = n; return api; }, limit: (n: number) => { take = n; return api; },
      getMany: async () => {
        const sorted = [...rows].filter(r => r.seq != null).sort((a, b) => Number(a.seq) - Number(b.seq));
        if (desc) sorted.reverse();
        return sorted.slice(skip, skip + take);
      },
      getOne: async () => (await api.getMany())[0] ?? null,
    };
    return api;
  };
  const repo = { createQueryBuilder: qb, save: async (e: AuditLog) => { rows.push(e); return e; }, create: (e: any) => ({ id: String(rows.length + 1), ...e }) };
  const manager = { query: async () => undefined, getRepository: () => repo };
  const dataSource = { transaction: async (fn: any) => fn(manager) };
  const anchors = { find: async () => Object.keys(chainAnchors).map(seq => ({ seq })), save: async (e: any) => e, create: (e: any) => e };
  const blockchain = {
    isAvailable: true,
    latestAuditSeq: async () => Math.max(0, ...Object.keys(chainAnchors).map(Number)),
    auditAnchor: async (seq: number) => chainAnchors[seq] ?? null,
    anchorAuditLog: jest.fn(async (seq: number, hash: string) => { chainAnchors[seq] = hash; return { txHash: '0xa', blockNumber: 1 }; }),
  };
  const service = new AuditService(repo as any, anchors as any, dataSource as any, config as any, blockchain as any);
  return { service, rows, chainAnchors };
}

async function writeEntries(service: AuditService, n: number) {
  for (let i = 0; i < n; i++) {
    await service.log({ id: 's1', username: 'ql.hue', role: 'manager' }, AuditAction.VIEW_USER, { type: 'user', id: `u${i}` }, { i });
  }
}

describe('activity log hash chain', () => {
  it('canonical JSON ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('links entries and verifies an untouched log', async () => {
    const { service, rows } = auditSetup();
    await writeEntries(service, 5);
    expect(rows.map(r => r.seq)).toEqual(['1', '2', '3', '4', '5']);
    expect(rows[1].prevHash).toBe(rows[0].hash);
    expect((await service.verify()).ok).toBe(true);
  });

  it('detects an edited entry', async () => {
    const { service, rows } = auditSetup();
    await writeEntries(service, 5);
    rows[2].actorUsername = 'someone.else';
    expect(await service.verify()).toMatchObject({ ok: false, problem: 'modified', brokenAt: 3 });
  });

  it('detects a deleted entry', async () => {
    const { service, rows } = auditSetup();
    await writeEntries(service, 5);
    rows.splice(1, 1);
    expect(await service.verify()).toMatchObject({ ok: false, problem: 'deleted', brokenAt: 2 });
  });

  it('detects a rewritten chain through the blockchain anchor', async () => {
    const { service, rows } = auditSetup();
    await writeEntries(service, 3);
    expect(await service.anchorNow()).toMatchObject({ status: 'anchored', seq: 3 });
    // Worst case: someone holding the key rewrites the whole log with valid hashes.
    // The chain is internally consistent, but its head no longer matches the anchor.
    rows.length = 0;
    const { service: other, rows: forged } = auditSetup();
    for (let i = 0; i < 3; i++) await other.log(SYSTEM_ACTOR, AuditAction.VIEW_USER, { type: 'user', id: 'other' });
    rows.push(...forged);
    expect(await service.verify()).toMatchObject({ ok: false, problem: 'anchor_mismatch', brokenAt: 3 });
  });

  it('detects the deletion of the newest, anchored entries', async () => {
    const { service, rows } = auditSetup();
    await writeEntries(service, 4);
    await service.anchorNow();
    rows.pop();
    expect(await service.verify()).toMatchObject({ ok: false, problem: 'anchored_entry_missing', brokenAt: 4 });
  });
});

/* ── Profile integrity ───────────────────────────────────────────────────── */

const PROFILE: ProfileFields = {
  full_name: 'NGUYỄN VĂN MẪU', dob: '01/01/1990', gender: 'Nam', nationality: 'Việt Nam', hometown: 'Huế',
  address: 'Số 1 Lê Lợi, Huế', cccd_number: '046090000001', cccd_expiry: '01/01/2040',
};

function integritySetup(onChainHash: string | null, onChainStatus = OnChainKycStatus.Verified) {
  const enc = (v: string) => CryptoUtil.encrypt(v, AES);
  const identity: any = {
    id: 'i1', userId: 'u1', did: 'did:vnchain:0x1', kycStep: 'completed', kycStatus: KycStatus.VERIFIED, txHash: '0xtx',
    hashVersion: 3, dataHash: hasher.profileHash(PROFILE), integrityStatus: 'ok',
    fullNameEnc: enc(PROFILE.full_name), dobEnc: enc(PROFILE.dob), genderEnc: enc(PROFILE.gender), nationalityEnc: enc(PROFILE.nationality),
    hometownEnc: enc(PROFILE.hometown), addressEnc: enc(PROFILE.address), cccdNumberEnc: enc(PROFILE.cccd_number), cccdExpiryEnc: enc(PROFILE.cccd_expiry),
  };
  const versions: any[] = [];
  const versionRepo = {
    findOne: async () => versions[versions.length - 1] ?? null,
    find: async () => [...versions].reverse(),
    save: async (v: any) => { versions.push(v); return v; },
    create: (v: any) => v,
    exists: async () => versions.length > 0,
  };
  const identities = { update: jest.fn(async () => undefined), save: jest.fn(async (e: any) => e) };
  const notifications = { save: jest.fn(async (e: any) => e), create: (e: any) => e };
  const blockchain = {
    isAvailable: true,
    getRecord: jest.fn(async () => (onChainHash ? { dataHash: onChainHash, kycStatus: onChainStatus, didStatus: 0 } : null)),
    updateKycStatus: jest.fn(async () => ({ txHash: '0xk', blockNumber: 2 })),
  };
  const audit = { log: jest.fn(async () => undefined) };
  const service = new IntegrityService(identities as any, versionRepo as any, notifications as any, config as any, blockchain as any, audit as any);
  return { service, identity, versions, identities, notifications, audit, blockchain };
}

describe('IntegrityService', () => {
  it('reports an untouched, anchored profile as ok', async () => {
    const { service, identity } = integritySetup(hasher.profileHash(PROFILE));
    expect(await service.check(identity)).toMatchObject({ status: 'ok', dbMatch: true, chain: 'match', statusMatch: true });
  });

  it('flags a field changed directly in the database, alerts once, and restores it', async () => {
    const { service, identity, notifications, audit } = integritySetup(hasher.profileHash(PROFILE));
    await service.recordVersion(identity, 'kyc_completed', 'user:u1', '0xtx');
    identity.hometownEnc = CryptoUtil.encrypt('Hà Nội', AES);

    const r = await service.check(identity);
    expect(r).toMatchObject({ status: 'tampered', dbMatch: false, chain: 'mismatch', restorable: true, changedFields: ['Quê quán'] });
    expect(notifications.save).toHaveBeenCalledTimes(1);
    expect(notifications.save.mock.calls[0][0]).toMatchObject({ staffId: 'admin', kind: 'integrity' });
    expect(audit.log).toHaveBeenCalledWith(SYSTEM_ACTOR, AuditAction.INTEGRITY_ALERT, expect.anything(), expect.anything(), null);

    await service.check(identity);                      // still tampered: no second alert
    expect(notifications.save).toHaveBeenCalledTimes(1);

    const admin = { id: 'admin', username: 'admin', role: 'admin' };
    const { changed, result } = await service.restore(identity, admin, '127.0.0.1');
    expect(changed).toEqual(['Quê quán']);
    expect(result.status).toBe('ok');
    expect(service.profileOf(identity).hometown).toBe('Huế');
  });

  it('flags a forged hash: data and its hash both changed, the chain does not match', async () => {
    const { service, identity } = integritySetup(hasher.profileHash(PROFILE));
    identity.addressEnc = CryptoUtil.encrypt('Địa chỉ khác', AES);
    identity.dataHash = hasher.profileHash({ ...PROFILE, address: 'Địa chỉ khác' });
    expect(await service.check(identity)).toMatchObject({ status: 'tampered', dbMatch: true, chain: 'mismatch' });
  });

  it('flags a KYC status changed in the database (rejected on chain, verified in DB)', async () => {
    const { service, identity } = integritySetup(hasher.profileHash(PROFILE), OnChainKycStatus.Rejected);
    expect(await service.check(identity)).toMatchObject({ status: 'tampered', statusMatch: false });
  });

  it('re-sends a rejection the chain missed instead of raising a false alarm', async () => {
    const { service, identity, blockchain, notifications } = integritySetup(hasher.profileHash(PROFILE), OnChainKycStatus.Verified);
    identity.kycStatus = KycStatus.REJECTED;
    await service.recordVersion(identity, 'kyc_rejected', 'ql.hue');
    expect(await service.check(identity)).toMatchObject({ status: 'ok', statusMatch: true });
    expect(blockchain.updateKycStatus).toHaveBeenCalledWith('did:vnchain:0x1', OnChainKycStatus.Rejected, 0);
    expect(notifications.save).not.toHaveBeenCalled();
  });

  it('never trusts a history entry whose content does not hash to the chain value', async () => {
    const { service, identity, versions } = integritySetup(hasher.profileHash(PROFILE));
    await service.recordVersion(identity, 'kyc_completed', 'user:u1');
    const forged = { ...PROFILE, hometown: 'Hà Nội', kyc_status: 'verified' };
    versions[0].dataEnc = CryptoUtil.encrypt(JSON.stringify(forged), AES);
    identity.hometownEnc = CryptoUtil.encrypt('Hà Nội', AES);
    const r = await service.check(identity);
    expect(r).toMatchObject({ status: 'tampered', restorable: false });
    await expect(service.restore(identity, SYSTEM_ACTOR, null)).rejects.toThrow('Không có phiên bản');
  });

  it('auto-anchors a missing profile, but never one whose data was changed', async () => {
    const { service, identity, identities } = integritySetup(null);
    identity.txHash = null;
    (service as any).blockchain.registerIdentity = jest.fn(async () => ({ txHash: '0xnew', blockNumber: 7 }));
    const qb: any = { where: () => qb, andWhere: () => qb, getMany: async () => [identity] };
    (identities as any).createQueryBuilder = () => qb;
    (identities as any).manager = { query: async () => [] };

    identity.addressEnc = CryptoUtil.encrypt('Sửa lén', AES);       // does not match its hash
    expect(await service.anchorPending()).toBe(0);

    identity.addressEnc = CryptoUtil.encrypt(PROFILE.address, AES);
    expect(await service.anchorPending()).toBe(1);
    expect(identity.txHash).toBe('0xnew');
  });

  it('distinguishes profiles missing from the chain', async () => {
    const { service, identity } = integritySetup(null);
    expect((await service.check(identity)).status).toBe('chain_missing');
    identity.txHash = null;
    expect((await service.check(identity)).status).toBe('not_anchored');
  });
});
