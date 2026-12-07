import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuditAction } from '../../database/entities/audit-log.entity';
import { KycStatus, ReviewStatus } from '../../database/entities/identity.entity';
import { StaffRole } from '../../database/entities/staff-account.entity';
import { AdminService, shorten } from './admin.service';
import { AllowDuringPasswordChange, StaffGuard, StaffRoles } from './staff-auth';
import { StaffService } from './staff.service';

const jwt = new JwtService({ secret: 'test-secret-test-secret-test-secret' });
const audit = () => ({ log: jest.fn(async () => undefined) });
const notes = () => ({ create: (x: any) => x, save: jest.fn(async (x: any) => x), find: jest.fn(async () => []), count: jest.fn(async () => 0), update: jest.fn() });

/* ── StaffGuard ──────────────────────────────────────────────────────── */

function guardContext(token: string, handler: Function) {
  const req: any = { headers: { authorization: `Bearer ${token}` } };
  return {
    req,
    ctx: {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => handler,
      getClass: () => class {},
    } as any,
  };
}

class Routes {
  any() {}
  @StaffRoles(StaffRole.ADMIN) adminOnly() {}
  @AllowDuringPasswordChange() passwordPage() {}
}

describe('StaffGuard', () => {
  const manager = { id: 'm1', username: 'lan', fullName: 'Lan', isActive: true, mustChangePassword: false, passwordChangedAt: new Date(Date.now() - 60_000) };
  const setup = (staff: any) => new StaffGuard(jwt, new Reflector(), { findOne: jest.fn(async () => staff) } as any);
  const managerToken = () => jwt.sign({ sub: 'm1', username: 'lan', role: 'manager', kind: 'staff' });
  const adminToken = () => jwt.sign({ sub: 'admin', username: 'admin', role: 'admin', kind: 'staff', isAdmin: true });

  it('lets the root admin into admin-only routes and a manager only into shared ones', async () => {
    const guard = setup(manager);
    const a = guardContext(adminToken(), Routes.prototype.adminOnly);
    await expect(guard.canActivate(a.ctx)).resolves.toBe(true);
    expect(a.req.staff.role).toBe('admin');

    await expect(guard.canActivate(guardContext(managerToken(), Routes.prototype.any).ctx)).resolves.toBe(true);
    await expect(guard.canActivate(guardContext(managerToken(), Routes.prototype.adminOnly).ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects citizen tokens, disabled managers and sessions older than a password change', async () => {
    const userToken = jwt.sign({ sub: '0b6f…uuid', role: 'user', email: 'a@b.c' });
    await expect(setup(manager).canActivate(guardContext(userToken, Routes.prototype.any).ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup({ ...manager, isActive: false }).canActivate(guardContext(managerToken(), Routes.prototype.any).ctx))
      .rejects.toBeInstanceOf(UnauthorizedException);
    const old = jwt.sign({ sub: 'm1', username: 'lan', role: 'manager', kind: 'staff', iat: Math.floor(Date.now() / 1000) - 120 });
    await expect(setup(manager).canActivate(guardContext(old, Routes.prototype.any).ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('only allows the password page while a temporary password is in use', async () => {
    const guard = setup({ ...manager, mustChangePassword: true });
    await expect(guard.canActivate(guardContext(managerToken(), Routes.prototype.any).ctx)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(guardContext(managerToken(), Routes.prototype.passwordPage).ctx)).resolves.toBe(true);
  });
});

/* ── StaffService.login ──────────────────────────────────────────────── */

describe('StaffService.login', () => {
  let stored: any;
  const repoFor = () => ({
    createQueryBuilder: () => {
      const qb: any = { addSelect: () => qb, where: () => qb, getOne: async () => (stored ? { ...stored } : null) };
      return qb;
    },
    update: jest.fn(async (_id: string, changes: any) => { stored = { ...stored, ...changes }; }),
  });
  const config = { get: (k: string) => (k === 'admin' ? { username: 'admin', passwordHash: '' } : '8h') };

  beforeEach(async () => {
    stored = {
      id: 'm1', username: 'lan', fullName: 'Lan', role: 'manager', isActive: true, mustChangePassword: true,
      failedLogins: 0, lockedUntil: null, passwordHash: await bcrypt.hash('Correct-Pass-1', 4),
    };
  });

  it('signs a manager in with a manager token and logs it', async () => {
    const log = audit();
    const service = new StaffService(repoFor() as any, notes() as any, jwt, config as any, log as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any));
    const res = await service.login('LAN', 'Correct-Pass-1', '127.0.0.1');
    expect(res.staff).toMatchObject({ role: 'manager', mustChangePassword: true });
    expect(jwt.verify(res.access_token)).toMatchObject({ sub: 'm1', role: 'manager', kind: 'staff' });
    expect(log.log).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }), AuditAction.LOGIN, null, null, '127.0.0.1');
  });

  it('locks the account for 15 minutes after 5 wrong passwords', async () => {
    const service = new StaffService(repoFor() as any, notes() as any, jwt, config as any, audit() as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any));
    for (let i = 0; i < 4; i++) await expect(service.login('lan', 'wrong', null)).rejects.toThrow('không đúng');
    await expect(service.login('lan', 'wrong', null)).rejects.toThrow('tạm khoá 15 phút');
    await expect(service.login('lan', 'Correct-Pass-1', null)).rejects.toThrow('Tài khoản tạm khoá');
  });

  it('refuses unknown and disabled accounts', async () => {
    const service = new StaffService(repoFor() as any, notes() as any, jwt, config as any, audit() as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any));
    await expect(service.login('nobody', 'x', null)).rejects.toThrow('Tên đăng nhập hoặc mật khẩu không đúng');
    stored.isActive = false;
    await expect(service.login('lan', 'Correct-Pass-1', null)).rejects.toThrow('vô hiệu hoá');
  });
});

/* ── AdminService.review ─────────────────────────────────────────────── */

describe('AdminService.review', () => {
  const staff = { id: 'm1', username: 'lan', fullName: 'Lan', role: StaffRole.MANAGER, mustChangePassword: false, provinces: ['048'] };
  const user = { id: 'u1', email: 'an@gmail.com' };

  function setup(identity: any) {
    let saved = { ...identity };
    const identityRepo = { findOne: jest.fn(async () => ({ ...saved })), save: jest.fn(async (e: any) => { saved = { ...e }; return e; }) };
    const userRepo = { findOne: jest.fn(async () => user) };
    const blockchain = { updateKycStatus: jest.fn(async () => ({ txHash: '0xabc', blockNumber: 9 })) };
    const log = audit();
    const service = new AdminService(userRepo as any, identityRepo as any, { get: () => 'k'.repeat(32) } as any, blockchain as any, log as any, { recordVersion: jest.fn(async () => undefined) } as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any), ({ assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) } as any), ({ sendAccountDeleted: jest.fn(async () => undefined) } as any));
    return { service, blockchain, log, current: () => saved };
  }
  const verified = { userId: 'u1', did: 'did:vnchain:0x1', kycStep: 'completed', kycStatus: KycStatus.VERIFIED, kycScore: 85, txHash: '0xtx', reviewStatus: ReviewStatus.PENDING, reviewReasons: ['ocr_edited'], provinceCode: '048' };

  it('approves a pending profile and records who did it', async () => {
    const { service, current, log } = setup(verified);
    await service.review(staff, 'u1', { decision: 'approve' }, null);
    expect(current()).toMatchObject({ reviewStatus: ReviewStatus.APPROVED, reviewedBy: 'lan', kycStatus: KycStatus.VERIFIED });
    expect(log.log).toHaveBeenCalledWith(staff, AuditAction.KYC_APPROVED, expect.objectContaining({ id: 'u1' }), expect.anything(), null);
  });

  it('rejects only with a reason, and mirrors the rejection on-chain', async () => {
    const { service, current, blockchain } = setup(verified);
    await expect(service.review(staff, 'u1', { decision: 'reject' }, null)).rejects.toBeInstanceOf(BadRequestException);
    const res = await service.review(staff, 'u1', { decision: 'reject', note: 'Ảnh không khớp' }, null);
    expect(current()).toMatchObject({ kycStatus: KycStatus.REJECTED, reviewStatus: ReviewStatus.REJECTED, reviewNote: 'Ảnh không khớp' });
    expect(blockchain.updateKycStatus).toHaveBeenCalledWith('did:vnchain:0x1', 3, 85);
    expect(res.chain).toMatchObject({ status: 'updated', tx_hash: '0xabc' });
  });

  it('a manager cannot see or act on a user outside their provinces; the administrator can', async () => {
    const { service } = setup({ ...verified, provinceCode: '001' });
    await expect(service.review(staff, 'u1', { decision: 'approve' }, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getUser(staff, 'u1', null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setUserActive(staff, 'u1', false, 'Lý do bất kỳ', null)).rejects.toBeInstanceOf(ForbiddenException);
    const admin = { ...staff, id: 'admin', role: StaffRole.ADMIN, provinces: null };
    await expect(service.review(admin, 'u1', { decision: 'approve' }, null)).resolves.toMatchObject({ reviewStatus: ReviewStatus.APPROVED });
  });

  it('a user whose province is unknown is only visible to the administrator', async () => {
    const { service } = setup({ ...verified, provinceCode: null });
    await expect(service.getUser(staff, 'u1', null)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('cannot approve a profile that is not waiting for review', async () => {
    const { service } = setup({ ...verified, reviewStatus: ReviewStatus.NONE });
    await expect(service.review(staff, 'u1', { decision: 'approve' }, null)).rejects.toBeInstanceOf(BadRequestException);
  });
});

/* ── Tài khoản quản lý theo tỉnh ─────────────────────────────────────── */

describe('StaffService provinces', () => {
  const admin = { id: 'admin', username: 'admin', fullName: 'Quản trị viên', role: StaffRole.ADMIN, mustChangePassword: false, provinces: null };
  const config = { get: (k: string) => (k === 'admin' ? { username: 'admin', passwordHash: '' } : '8h') };
  function setup(existing: any[] = []) {
    const saved: any[] = [];
    const repo = {
      find: jest.fn(async () => existing.filter(e => !e.deletedAt)),
      findOne: jest.fn(async ({ where }: any) => existing.find(e => e.username === where.username) ?? null),
      update: jest.fn(async (id: string, changes: any) => { Object.assign(existing.find(e => e.id === id), changes); }),
      exists: jest.fn(async () => false),
      create: (x: any) => x,
      save: jest.fn(async (x: any) => { const s = { id: `s${saved.length}`, ...x }; saved.push(s); return s; }),
    };
    const log = audit();
    return { service: new StaffService(repo as any, notes() as any, jwt, config as any, log as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any)), saved, log, repo };
  }

  it('reuses the username of a deleted manager; the old record keeps an archived name', async () => {
    const old = { id: 'abcdef12-3456', username: 'quanlyhue', deletedAt: new Date(), isActive: false, provinceCodes: ['046'] };
    const { service, saved } = setup([old]);
    const created = await service.create(admin, { username: 'quanlyhue', fullName: 'Thành', password: 'Hung1234', provinceCodes: ['046'] }, null);
    expect(created.username).toBe('quanlyhue');
    expect(saved[0].username).toBe('quanlyhue');
    expect(old.username).toBe('quanlyhue~abcdef12');
    // Tài khoản đã xoá vẫn được liệt kê dưới tên ban đầu.
    expect((service as any).view(old).username).toBe('quanlyhue');
  });

  it('refuses the username of an account that is only disabled (not deleted)', async () => {
    const { service } = setup([{ id: 'x', username: 'quanlyhue', deletedAt: null, isActive: false, provinceCodes: ['046'] }]);
    await expect(service.create(admin, { username: 'quanlyhue', fullName: 'Thành', password: 'Hung1234', provinceCodes: ['046'] }, null))
      .rejects.toThrow('Tên đăng nhập đã được sử dụng');
  });

  it('creates one manager for each of the 63 provinces with unique usernames and policy-compliant passwords', async () => {
    const { service, saved, log } = setup();
    const res = await service.bulkCreate(admin, undefined, null);
    expect(res.created).toHaveLength(63);
    expect(new Set(res.created.map(c => c.username)).size).toBe(63);
    expect(res.created.find(c => c.provinceCode === '048')).toMatchObject({ username: 'ql.danang', fullName: 'Quản lý TP. Đà Nẵng' });
    expect(res.created.find(c => c.provinceCode === '079')!.username).toBe('ql.hochiminh');
    for (const c of res.created) expect(c.password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12}$/);
    expect(saved.every(s => s.mustChangePassword && s.provinceCodes.length === 1)).toBe(true);
    expect(await bcrypt.compare(res.created[0].password, saved[0].passwordHash)).toBe(true);
    expect(log.log).toHaveBeenCalledTimes(63);
  }, 60_000);

  it('skips provinces that already have an active manager and avoids taken usernames', async () => {
    const { service } = setup([{ id: 'x', username: 'ql.danang', isActive: true, provinceCodes: ['048', '049'] }]);
    const res = await service.bulkCreate(admin, undefined, null);
    expect(res.created).toHaveLength(61);
    expect(res.skipped).toBe(2);
    const again = await service.bulkCreate(admin, ['048'], null);
    expect(again.created[0].username).toBe('ql.danang2');
  }, 60_000);

  it('a manager must be responsible for at least one province', async () => {
    const { service } = setup();
    await expect(service.create(admin, { username: 'ql.x', fullName: 'X', password: 'Abcdefgh12', provinceCodes: [] }, null))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

/* ── Xoá người quản lý ───────────────────────────────────────────────── */

describe('StaffService.delete', () => {
  const ADMIN_PW = 'Admin-Pass-2026';
  let adminHash: string;
  beforeAll(async () => { adminHash = await bcrypt.hash(ADMIN_PW, 4); });
  const admin = { id: 'admin', username: 'admin', fullName: 'Quản trị viên', role: StaffRole.ADMIN, mustChangePassword: false, provinces: null };

  function setup() {
    let stored: any;
    const repo = {
      findOne: jest.fn(async () => ({ ...stored })),
      update: jest.fn(async (_id: string, changes: any) => { stored = { ...stored, ...changes }; }),
      createQueryBuilder: () => {
        const qb: any = { addSelect: () => qb, where: () => qb, getOne: async () => ({ ...stored }) };
        return qb;
      },
    };
    const n = notes();
    const log = audit();
    const config = { get: (k: string) => (k === 'admin' ? { username: 'admin', passwordHash: adminHash } : '8h') };
    const service = new StaffService(repo as any, n as any, jwt, config as any, log as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any));
    return { service, repo, n, log, set: (v: any) => { stored = v; }, current: () => stored };
  }
  const manager = async () => ({
    id: 'm1', username: 'ql.hue', fullName: 'QL Huế', role: 'manager', isActive: true, deletedAt: null,
    provinceCodes: ['046'], failedLogins: 0, lockedUntil: null, passwordHash: await bcrypt.hash('Hue@2026', 4),
  });
  const reason = 'Duyệt sai nhiều hồ sơ không khớp ảnh CCCD';

  it('refuses without the right administrator password and changes nothing', async () => {
    const { service, set, current, n, log } = setup();
    set(await manager());
    await expect(service.delete(admin, 'm1', { adminPassword: 'wrong', reason }, null)).rejects.toThrow('Mật khẩu quản trị viên không đúng');
    expect(current().deletedAt).toBeNull();
    expect(n.save).not.toHaveBeenCalled();
    expect(log.log).toHaveBeenCalledWith(admin, AuditAction.STAFF_DELETE_DENIED, expect.anything(), null, null);
  });

  it('deletes, notifies the manager with the reason, and shows it when they try to sign in', async () => {
    const { service, set, current, n } = setup();
    set(await manager());
    await service.delete(admin, 'm1', { adminPassword: ADMIN_PW, reason }, null);
    expect(current()).toMatchObject({ isActive: false, deletedReason: reason, deletedBy: 'admin' });
    expect(n.save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'm1', kind: 'account_deleted', message: reason }));
    await expect(service.login('ql.hue', 'Hue@2026', null)).rejects.toThrow(`Lý do: ${reason}`);
    // Mật khẩu sai không bao giờ làm lộ lý do.
    await expect(service.login('ql.hue', 'nope', null)).rejects.toThrow('Tên đăng nhập hoặc mật khẩu không đúng');
  });

  it('cannot act on an account that is already deleted', async () => {
    const { service, set } = setup();
    set({ ...(await manager()), deletedAt: new Date() });
    await expect(service.delete(admin, 'm1', { adminPassword: ADMIN_PW, reason }, null)).rejects.toThrow('đã bị xoá');
    await expect(service.resetPassword(admin, 'm1', 'Abcdef12', null)).rejects.toThrow('đã bị xoá');
  });
});

/* ── Hiển thị DID ────────────────────────────────────────────────────── */

describe('DID and transaction hash visibility', () => {
  const did = 'did:vnchain:0xb9738386e3e4cfce9b881be221cd91347fd131ac';
  const tx = '0x1a71360a0cdfdc53a09cdc99a6ac5307ec6416473aab84d111d40b5e2307d123';
  const identity = { userId: 'u1', did, txHash: tx, kycStep: 'completed', kycStatus: KycStatus.VERIFIED, provinceCode: '048', reviewStatus: ReviewStatus.NONE };
  const service = new AdminService(
    { findOne: jest.fn(async () => ({ id: 'u1', email: 'a@b.c' })) } as any,
    { findOne: jest.fn(async () => ({ ...identity })) } as any,
    { get: () => 'k'.repeat(32) } as any, {} as any, audit() as any, {} as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any), ({ assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) } as any), ({ sendAccountDeleted: jest.fn(async () => undefined) } as any),
  );
  const manager = { id: 'm1', username: 'ql.danang', fullName: 'QL', role: StaffRole.MANAGER, mustChangePassword: false, provinces: ['048'] };
  const admin = { ...manager, id: 'admin', role: StaffRole.ADMIN, provinces: null };

  it('managers only get a shortened DID and transaction hash', async () => {
    const r = await service.getUser(manager, 'u1', null);
    expect(r.identity!.did).toBe('did:vnchain:0xb973…31ac');
    expect(r.identity!.txHash).toBe('0x1a71…d123');
    expect(r.identity!.chainIdsShortened).toBe(true);
    expect(JSON.stringify(r)).not.toContain(did);
  });

  it('the administrator gets the full values', async () => {
    const r = await service.getUser(admin, 'u1', null);
    expect(r.identity!.did).toBe(did);
    expect(r.identity!.txHash).toBe(tx);
  });

  it('masks the CCCD number and only reveals it (with an audit entry) on request', async () => {
    const { CryptoUtil } = require('../../common/crypto.util');
    const key = 'k'.repeat(32);
    const logged = audit();
    const withNumber = { ...identity, cccdNumberEnc: CryptoUtil.encrypt('048200012345', key) };
    const svc = new AdminService(
      { findOne: jest.fn(async () => ({ id: 'u1', email: 'a@b.c' })) } as any,
      { findOne: jest.fn(async () => ({ ...withNumber })) } as any,
      { get: () => key } as any, {} as any, logged as any, {} as any, ({} as any), ({} as any), ({} as any),
    );
    const detail = await svc.getUser(manager, 'u1', null);
    expect(detail.identity!.profile).toBeTruthy();
    expect(JSON.stringify(detail)).not.toContain('048200012345');
    expect(detail.identity!.profile!.cccd_number).toBe('••• ••• ••2345');
    expect(logged.log).not.toHaveBeenCalledWith(manager, AuditAction.VIEW_CCCD_NUMBER, expect.anything(), null, null);

    const r = await svc.revealCccdNumber(manager, 'u1', '1.2.3.4');
    expect(r.cccd_number).toBe('048200012345');
    expect(logged.log).toHaveBeenCalledWith(manager, AuditAction.VIEW_CCCD_NUMBER, expect.anything(), null, '1.2.3.4');
  });

  it('shortens without breaking short values', () => {
    expect(shorten('did:vnchain:0x12')).toBe('did:vnchain:0x12');
  });
});

describe('Deleting a user account', () => {
  const fs = require('fs') as typeof import('fs');
  const os = require('os') as typeof import('os');
  const path = require('path') as typeof import('path');
  const { maskContact } = require('./admin.service');
  const ADMIN = { id: 'admin', username: 'admin', role: StaffRole.ADMIN, provinces: null } as any;
  const names = {
    facePhotoFilename: '11111111-1111-1111-1111-111111111111.enc',
    cardPhotoFilename: '22222222-2222-2222-2222-222222222222.enc',
    cardPhotoPendingFilename: null,
    cccdFrontFilename: '33333333-3333-3333-3333-333333333333.png',
    cccdBackFilename: '../../etc/passwd',            // không bao giờ là tên do ứng dụng đặt: không được đụng tới
  };
  let dir: string;
  const prev = process.env.UPLOAD_DIR;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-del-'));
    process.env.UPLOAD_DIR = dir;
    fs.mkdirSync(path.join(dir, 'photos')); fs.mkdirSync(path.join(dir, 'cccd'));
    for (const n of [names.facePhotoFilename, names.cardPhotoFilename]) fs.writeFileSync(path.join(dir, 'photos', n), 'x');
    fs.writeFileSync(path.join(dir, 'cccd', names.cccdFrontFilename), 'x');
    fs.writeFileSync(path.join(dir, 'cccd', 'someone-else.png'), 'x');
  });
  afterEach(() => { process.env.UPLOAD_DIR = prev; fs.rmSync(dir, { recursive: true, force: true }); });

  function setup(identity: any, chain: any = {}) {
    const queries: [string, unknown[]][] = [];
    const manager = { transaction: async (fn: any) => fn({ query: async (q: string, p: unknown[]) => { queries.push([q, p]); } }) };
    const userRepo = { findOne: jest.fn(async () => ({ id: 'u1', email: 'doanmh@gmail.com' })), manager };
    const identityRepo = { findOne: jest.fn(async () => identity) };
    const log = audit();
    const blocklist = { assertAllowed: jest.fn(async () => undefined), block: jest.fn(async () => ({})) };
    const mail = { sendAccountDeleted: jest.fn(async (..._a: unknown[]) => undefined) };
    const config = { get: (k: string) => (k === 'frontendUrl' ? 'https://app.test' : 'k'.repeat(32)) };
    const service = new AdminService(userRepo as any, identityRepo as any, config as any, chain as any, log as any, {} as any, ({ open: jest.fn(), rotate: jest.fn(), close: jest.fn(), revokeAll: jest.fn(async () => undefined), deleteAll: jest.fn(async () => undefined) } as any), blocklist as any, mail as any);
    return { service, queries, log, blocklist, mail };
  }

  it('emails the user the reason and says they may register again (no block)', async () => {
    const { service, blocklist, mail } = setup({ id: 'i1', userId: 'u1', cccdHash: 'c'.repeat(64), ...names });
    const r = await service.deleteUser(ADMIN, 'u1', '  Người dùng yêu cầu xoá ', true, null);
    expect(blocklist.block).not.toHaveBeenCalled();
    expect(mail.sendAccountDeleted).toHaveBeenCalledWith('doanmh@gmail.com', 'doanmh@gmail.com', 'Người dùng yêu cầu xoá', true, 'https://app.test/register');
    expect(r.message).toContain('Đã gửi email');
  });

  it('blocks the email, phone and CCCD when re-registration is not allowed, and says so in the email', async () => {
    const { service, blocklist, mail, log } = setup({ id: 'i1', userId: 'u1', cccdHash: 'c'.repeat(64), ...names });
    const r = await service.deleteUser(ADMIN, 'u1', 'Gian lận giấy tờ', false, null);
    expect(blocklist.block).toHaveBeenCalledWith(expect.objectContaining({
      email: 'doanmh@gmail.com', cccdHash: 'c'.repeat(64), label: 'do***@gmail.com', reason: 'Gian lận giấy tờ', by: 'admin',
    }));
    expect(mail.sendAccountDeleted.mock.calls[0][3]).toBe(false);
    expect(r.message).toContain('bị chặn đăng ký lại');
    expect(log.log).toHaveBeenCalledWith(ADMIN, AuditAction.USER_DELETED, expect.anything(),
      expect.objectContaining({ re_register_allowed: false, emailed: true }), null);
  });

  it('still deletes the account when the email cannot be sent', async () => {
    const { service, mail, queries } = setup(null);
    mail.sendAccountDeleted.mockRejectedValueOnce(new Error('SMTP down'));
    const r = await service.deleteUser(ADMIN, 'u1', 'Người dùng yêu cầu xoá', true, null);
    expect(queries.length).toBe(2);
    expect(r.emailed).toBe(false);
    expect(r.message).toContain('Không gửi được email');
  });

  const onChain = (didStatus: number, revoke = jest.fn(async () => ({ txHash: '0xrevoked', blockNumber: 1 }))) => ({
    isAvailable: true,
    getRecord: jest.fn(async () => ({ dataHash: 'h', kycStatus: 2, didStatus })),
    revokeIdentity: revoke,
  });

  it('revokes the DID on the blockchain before deleting, so the CCCD can register again', async () => {
    const chain = onChain(1);
    const { service, queries, log } = setup({ id: 'i1', userId: 'u1', did: 'did:vnchain:0x1', txHash: '0xabc', ...names }, chain);
    await service.deleteUser(ADMIN, 'u1', 'Người dùng yêu cầu xoá', true, null);
    expect(chain.revokeIdentity).toHaveBeenCalledWith('did:vnchain:0x1', 'ACCOUNT_DELETED');
    expect(queries.length).toBe(4);
    expect(log.log).toHaveBeenCalledWith(ADMIN, AuditAction.USER_DELETED, expect.anything(),
      expect.objectContaining({ did: 'did:vnchain:0x1', did_revoked: '0xrevoked' }), null);
  });

  it('also revokes a DID registered on the chain even if its transaction hash was never saved', async () => {
    const chain = onChain(1);
    const { service } = setup({ id: 'i1', userId: 'u1', did: 'did:vnchain:0x1', txHash: null, ...names }, chain);
    await service.deleteUser(ADMIN, 'u1', 'Vi phạm điều khoản', true, null);
    expect(chain.revokeIdentity).toHaveBeenCalled();
  });

  it('does not send a transaction for a DID already revoked', async () => {
    const chain = onChain(2);
    const { service, queries } = setup({ id: 'i1', userId: 'u1', did: 'did:vnchain:0x1', txHash: '0xabc', ...names }, chain);
    await service.deleteUser(ADMIN, 'u1', 'Vi phạm điều khoản', true, null);
    expect(chain.revokeIdentity).not.toHaveBeenCalled();
    expect(queries.length).toBe(4);
  });

  it('keeps the account when the DID cannot be revoked (chain down or transaction refused)', async () => {
    const anchored = { id: 'i1', userId: 'u1', did: 'did:vnchain:0x1', txHash: '0xabc', ...names };
    const down = setup(anchored, { isAvailable: false });
    await expect(down.service.deleteUser(ADMIN, 'u1', 'Vi phạm điều khoản', true, null)).rejects.toThrow('Không kết nối được Blockchain');
    expect(down.queries).toEqual([]);

    const refused = setup(anchored, onChain(1, jest.fn(async () => { throw new Error('nonce too low'); })));
    await expect(refused.service.deleteUser(ADMIN, 'u1', 'Vi phạm điều khoản', true, null)).rejects.toThrow('chưa xoá tài khoản');
    expect(refused.queries).toEqual([]);
    expect(fs.readdirSync(path.join(dir, 'photos')).length).toBe(2);   // file cũng được giữ
  });

  it('deletes the account, the profile, its history and every stored file, and logs a masked label', async () => {
    const { service, queries, log } = setup({ id: 'i1', userId: 'u1', ...names });
    const r = await service.deleteUser(ADMIN, 'u1', 'Người dùng yêu cầu xoá', true, '1.2.3.4');
    expect(queries.map(q => q[0].split(' ')[2])).toEqual(['identity_versions', 'identities', 'contact_changes', 'users']);
    expect(r.files).toBe(3);
    expect(fs.readdirSync(path.join(dir, 'photos'))).toEqual([]);
    expect(fs.readdirSync(path.join(dir, 'cccd'))).toEqual(['someone-else.png']);   // file của người dùng khác không bị đụng tới
    expect(log.log).toHaveBeenCalledWith(ADMIN, AuditAction.USER_DELETED, { type: 'user', id: 'u1', label: 'do***@gmail.com' },
      expect.objectContaining({ had_identity: true, files: 3, reason: 'Người dùng yêu cầu xoá' }), '1.2.3.4');
  });

  it('deletes an account that never started KYC', async () => {
    const { service, queries } = setup(null);
    await service.deleteUser(ADMIN, 'u1', 'Vi phạm điều khoản', true, null);
    expect(queries.map(q => q[0].split(' ')[2])).toEqual(['contact_changes', 'users']);
  });

  it('masks contacts kept in the activity log', () => {
    expect(maskContact('doanmh@gmail.com')).toBe('do***@gmail.com');
    expect(maskContact('0912345678')).toBe('09******78');
    expect(maskContact('')).toBe('(đã xoá)');
  });
});
