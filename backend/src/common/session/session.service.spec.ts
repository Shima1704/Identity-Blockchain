import { SessionService, credentialFingerprint } from './session.service';

/** Bản thay thế tối giản trong bộ nhớ cho Repository<RefreshToken> (hỗ trợ các bộ lọc IsNull() được dùng). */
function memoryRepo() {
  const rows: any[] = [];
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && v._type === 'isNull') return row[k] == null;
      if (v && typeof v === 'object' && v._type === 'lessThan') return row[k] < v._value;
      return row[k] === v;
    });
  let seq = 0;
  return {
    rows,
    create: (v: any) => ({ ...v }),
    save: async (v: any) => { const r = { id: `r${++seq}`, usedAt: null, revokedAt: null, ...v }; rows.push(r); return r; },
    findOne: async ({ where }: any) => rows.find((r) => matches(r, where)) ?? null,
    update: async (where: any, patch: any) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, patch));
      return { affected: hit.length };
    },
    delete: async (where: any) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { affected: before - rows.length };
    },
  };
}

function fakeRes() {
  const jar: Record<string, { value: string; opts: any } | null> = {};
  return {
    jar,
    cookie: (name: string, value: string, opts: any) => { jar[name] = { value, opts }; },
    clearCookie: (name: string) => { jar[name] = null; },
  } as any;
}

const req = (cookie?: string) => ({ headers: { cookie, 'user-agent': 'jest' }, ip: '127.0.0.1' }) as any;

function setup(nodeEnv = 'production') {
  const repo = memoryRepo();
  const service = new SessionService(repo as any, { get: () => nodeEnv } as any);
  return { repo, service };
}

describe('SessionService', () => {
  it('opens a session as a secure HttpOnly SameSite=Strict cookie and stores only a hash', async () => {
    const { repo, service } = setup();
    const res = fakeRes();
    await service.open('user', 'u1', req(), res);
    const c = res.jar.vn_rt!;
    expect(c.opts).toMatchObject({ httpOnly: true, secure: true, sameSite: 'strict', path: '/api/auth' });
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0].tokenHash).toHaveLength(64);
    expect(JSON.stringify(repo.rows)).not.toContain(c.value);
  });

  it('rotates: a refresh token works once and is replaced by a new one', async () => {
    const { service } = setup();
    const r1 = fakeRes();
    await service.open('user', 'u1', req(), r1);
    const t1 = r1.jar.vn_rt!.value;

    const r2 = fakeRes();
    expect(await service.rotate('user', req(`vn_rt=${t1}`), r2)).toEqual({ subjectId: 'u1', fingerprint: null });
    const t2 = r2.jar.vn_rt!.value;
    expect(t2).not.toBe(t1);

    expect(await service.rotate('user', req(`other=1; vn_rt=${t2}`), fakeRes())).toMatchObject({ subjectId: 'u1' });
  });

  it('reusing an old refresh token (stolen copy) ends the whole session', async () => {
    const { repo, service } = setup();
    const r1 = fakeRes();
    await service.open('user', 'u1', req(), r1);
    const t1 = r1.jar.vn_rt!.value;
    const r2 = fakeRes();
    await service.rotate('user', req(`vn_rt=${t1}`), r2);
    const t2 = r2.jar.vn_rt!.value;

    // Trong vài giây: một tab khác làm mới cùng lúc. Bị từ chối, phiên vẫn giữ.
    expect(await service.rotate('user', req(`vn_rt=${t1}`), fakeRes())).toBeNull();
    const t2row = repo.rows.find((r) => r.usedAt === null)!;
    expect(t2row.revokedAt).toBeNull();

    repo.rows[0].usedAt = new Date(Date.now() - 60_000);
    const r3 = fakeRes();
    expect(await service.rotate('user', req(`vn_rt=${t1}`), r3)).toBeNull();   // dùng lại sau đó
    expect(r3.jar.vn_rt).toBeNull();
    expect(await service.rotate('user', req(`vn_rt=${t2}`), fakeRes())).toBeNull();   // token hợp lệ cũng bị thu hồi
  });

  it('expired tokens and tokens of the other kind are refused', async () => {
    const { repo, service } = setup();
    const r1 = fakeRes();
    await service.open('staff', 'admin', req(), r1);
    const t = r1.jar.vn_srt!.value;
    expect(r1.jar.vn_srt!.opts.path).toBe('/api/admin');
    expect(await service.rotate('user', req(`vn_rt=${t}`), fakeRes())).toBeNull();
    repo.rows[0].expiresAt = new Date(Date.now() - 1000);
    expect(await service.rotate('staff', req(`vn_srt=${t}`), fakeRes())).toBeNull();
  });

  it('a session never outlives its family expiry, however often it is refreshed', async () => {
    const { repo, service } = setup();
    const r1 = fakeRes();
    await service.open('user', 'u1', req(), r1);
    repo.rows[0].familyExpiresAt = new Date(Date.now() + 60_000);
    const r2 = fakeRes();
    await service.rotate('user', req(`vn_rt=${r1.jar.vn_rt!.value}`), r2);
    expect(repo.rows[1].expiresAt.getTime()).toBeLessThanOrEqual(repo.rows[0].familyExpiresAt.getTime());
    expect(r2.jar.vn_rt!.opts.maxAge).toBeLessThanOrEqual(60_000);
  });

  it('logout and revokeAll end sessions; the fingerprint travels with the session', async () => {
    const { service } = setup();
    const a = fakeRes(); const b = fakeRes();
    const fp = credentialFingerprint('hash-1');
    await service.open('staff', 'admin', req(), a, fp);
    await service.open('staff', 'admin', req(), b, fp);

    await service.close('staff', req(`vn_srt=${a.jar.vn_srt!.value}`), fakeRes());
    expect(await service.rotate('staff', req(`vn_srt=${a.jar.vn_srt!.value}`), fakeRes())).toBeNull();

    const rb = fakeRes();
    expect(await service.rotate('staff', req(`vn_srt=${b.jar.vn_srt!.value}`), rb)).toEqual({ subjectId: 'admin', fingerprint: fp });
    await service.revokeAll('staff', 'admin');
    expect(await service.rotate('staff', req(`vn_srt=${rb.jar.vn_srt!.value}`), fakeRes())).toBeNull();
    expect(credentialFingerprint('hash-2')).not.toBe(fp);
  });

  it('ignores malformed cookies and is not secure-only outside production', async () => {
    const { service } = setup('development');
    expect(await service.rotate('user', req('vn_rt=../../etc'), fakeRes())).toBeNull();
    const r = fakeRes();
    await service.open('user', 'u1', req(), r);
    expect(r.jar.vn_rt!.opts.secure).toBe(false);
  });
});
