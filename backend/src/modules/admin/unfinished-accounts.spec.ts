import { UnfinishedAccountsService } from './unfinished-accounts.service';
import { StaffNotificationKind } from '../../database/entities/staff-notification.entity';

/** Dựng dịch vụ với kho dữ liệu giả; `stale` là các id người dùng mà truy vấn coi là bỏ dở. */
function setup(opts: { hours?: string; stale?: string[]; recheck?: (id: string) => boolean } = {}) {
  const users: Record<string, any> = {
    u1: { id: 'u1', email: 'an@example.invalid', phone: null, firstName: 'An', lastName: 'Nguyễn' },
    u2: { id: 'u2', email: null, phone: '0901234567', firstName: null, lastName: null },
  };
  const identities: Record<string, any> = {
    u2: { id: 'i2', userId: 'u2', kycStep: 'cccd_done', provinceCode: '001', cccdFrontFilename: 'not-a-uuid.png' },
  };
  const queries: [string, unknown[]][] = [];
  const manager = {
    transaction: async (fn: any) => fn({
      query: async (q: string, p: unknown[]) => {
        queries.push([q, p]);
        if (q.includes('FOR UPDATE')) return (opts.recheck ?? (() => true))(p[1] as string) ? [{ id: p[1] }] : [];
        return [];
      },
      findOne: async (entity: any, { where }: any) =>
        entity.name === 'User' ? users[where.id] ?? null : identities[where.userId] ?? null,
    }),
  };
  const userRepo = {
    manager,
    query: jest.fn(async (q: string, p: unknown[]) => { queries.push([q, p]); return (opts.stale ?? []).map(id => ({ id })); }),
  };
  const staffRepo = {
    find: jest.fn(async () => [
      { id: 's-hn', provinceCodes: ['001'] },
      { id: 's-hcm', provinceCodes: ['079'] },
    ]),
  };
  const saved: any[] = [];
  const notifications = { create: (x: any) => x, save: jest.fn(async (x: any[]) => { saved.push(...x); return x; }) };
  const sessions = { deleteAll: jest.fn(async () => undefined) };
  const audit = { log: jest.fn(async () => undefined) };
  const mail = { sendUnfinishedAccountDeleted: jest.fn(async () => undefined) };
  const config = { get: (k: string) => (k === 'UNFINISHED_ACCOUNT_HOURS' ? opts.hours : k === 'frontendUrl' ? 'https://app.test' : undefined) };
  const svc = new UnfinishedAccountsService(
    userRepo as any, staffRepo as any, notifications as any, sessions as any, audit as any, mail as any, config as any,
  );
  return { svc, userRepo, queries, saved, sessions, audit, mail };
}

describe('Automatic deletion of unfinished registrations', () => {
  it('selects only ordinary users who have not completed verification and have been idle past the cutoff', async () => {
    const { svc, userRepo } = setup();
    const now = new Date('2026-12-04T12:00:00Z');
    await svc.purge(now);
    const [sql, params] = userRepo.query.mock.calls[0];
    expect(sql).toContain("u.role = 'user'");
    expect(sql).toContain("COALESCE(i.kyc_step, 'not_started') <> 'completed'");
    expect(sql).toContain('i.tx_hash IS NULL');
    expect(sql).toMatch(/GREATEST\(u\.created_at, COALESCE\(u\.last_login_at.*i\.updated_at/);
    expect(params[0]).toEqual(new Date('2026-12-04T10:00:00Z'));   // mặc định 2 giờ
  });

  it('deletes the account and its data, emails the user and records the reason', async () => {
    const { svc, queries, sessions, audit, mail } = setup({ stale: ['u1', 'u2'] });
    expect(await svc.purge()).toBe(2);

    const deletes = queries.map(([q]) => q).filter(q => q.startsWith('DELETE'));
    expect(deletes).toEqual(expect.arrayContaining([
      'DELETE FROM identity_versions WHERE identity_id = $1',
      'DELETE FROM identities WHERE id = $1',
      'DELETE FROM contact_changes WHERE user_id = $1',
      'DELETE FROM users WHERE id = $1',
    ]));
    expect(sessions.deleteAll).toHaveBeenCalledWith('user', 'u1');
    expect(mail.sendUnfinishedAccountDeleted).toHaveBeenCalledTimes(1);   // u2 không có email
    expect(mail.sendUnfinishedAccountDeleted).toHaveBeenCalledWith('an@example.invalid', 'Nguyễn An', 2, 'https://app.test/register');
    const details = (audit.log.mock.calls as any[]).map(c => c[3]);
    expect(details[0]).toMatchObject({ automatic: true, re_register_allowed: true, stopped_at: expect.stringContaining('bước 1') });
    expect(details[1]).toMatchObject({ stopped_at: expect.stringContaining('bước 2') });
  });

  it('notifies the admin of every account and each manager only of accounts in their province', async () => {
    const { svc, saved } = setup({ stale: ['u1', 'u2'] });
    await svc.purge();
    const by = Object.fromEntries(saved.map(n => [n.staffId, n]));
    expect(Object.keys(by).sort()).toEqual(['admin', 's-hn']);   // u1 chưa có tỉnh, u2 thuộc Hà Nội
    expect(by.admin.kind).toBe(StaffNotificationKind.INFO);
    expect(by.admin.title).toBe('Tự động xoá 2 tài khoản chưa hoàn tất đăng ký');
    expect(by['s-hn'].title).toBe('Tự động xoá 1 tài khoản chưa hoàn tất đăng ký');
    expect(by['s-hn'].message).toContain('Hà Nội');
    expect(by.admin.message).not.toContain('an@example.invalid');   // liên hệ được che
    expect(by.admin.message.length).toBeLessThanOrEqual(1000);
  });

  it('skips an account whose owner came back before it was locked', async () => {
    const { svc, queries, saved, mail } = setup({ stale: ['u1'], recheck: () => false });
    expect(await svc.purge()).toBe(0);
    expect(queries.some(([q]) => q.startsWith('DELETE'))).toBe(false);
    expect(saved).toHaveLength(0);
    expect(mail.sendUnfinishedAccountDeleted).not.toHaveBeenCalled();
  });

  it('can be configured or turned off', async () => {
    const off = setup({ hours: '0', stale: ['u1'] });
    expect(await off.svc.purge()).toBe(0);
    expect(off.userRepo.query).not.toHaveBeenCalled();

    const six = setup({ hours: '6' });
    await six.svc.purge(new Date('2026-12-04T12:00:00Z'));
    expect(six.userRepo.query.mock.calls[0][1][0]).toEqual(new Date('2026-12-04T06:00:00Z'));
  });
});
