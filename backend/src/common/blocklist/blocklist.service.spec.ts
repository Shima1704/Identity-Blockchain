import { ForbiddenException } from '@nestjs/common';
import { AnchorHasher } from '../anchor-hash';
import { BlocklistService } from './blocklist.service';

function setup() {
  const rows: any[] = [];
  const match = (r: any, w: any) => Object.entries(w).every(([k, v]: [string, any]) =>
    v && typeof v === 'object' && v._type === 'isNull' ? r[k] == null : r[k] === v);
  const repo = {
    rows,
    create: (v: any) => ({ ...v }),
    save: jest.fn(async (v: any) => { if (!v.id) { v.id = `b${rows.length + 1}`; v.liftedAt ??= null; rows.push(v); } return v; }),
    exists: jest.fn(async ({ where }: any) => rows.some(r => match(r, where))),
    find: jest.fn(async ({ where }: any) => rows.filter(r => match(r, where))),
    findOne: jest.fn(async ({ where }: any) => rows.find(r => match(r, where)) ?? null),
  };
  const config = { get: (k: string) => (k === 'anchorHashKey' ? 'k'.repeat(64) : undefined) };
  return { service: new BlocklistService(repo as any, config as any), repo };
}

const CCCD = '001090000001';
const cccdHash = new AnchorHasher('k'.repeat(64)).cccdHash(CCCD);

describe('BlocklistService', () => {
  it('blocks the email, phone and CCCD of a deleted account, storing only hashes', async () => {
    const { service, repo } = setup();
    await service.block({ email: 'An@Gmail.com', phone: '0912345678', cccdHash, label: 'an***@gmail.com', reason: 'Gian lận', by: 'admin' });
    expect(JSON.stringify(repo.rows).toLowerCase()).not.toContain('an@gmail.com');   // label is masked, values are hashed
    expect(JSON.stringify(repo.rows)).not.toContain('0912345678');

    await expect(service.assertAllowed({ email: 'an@gmail.com ' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertAllowed({ phone: '0912345678' })).rejects.toThrow('Số điện thoại này');
    await expect(service.assertAllowed({ cccdNumber: CCCD })).rejects.toThrow('Số CCCD này');
    await expect(service.assertAllowed({ email: 'other@gmail.com', phone: '0999999999', cccdNumber: '001090000002' })).resolves.toBeUndefined();
  });

  it('allows everything again once the block is lifted, and keeps the history', async () => {
    const { service } = setup();
    const row = await service.block({ email: 'an@gmail.com', label: 'an***@gmail.com', reason: 'x', by: 'admin' });
    await service.lift(row.id, 'admin');
    await expect(service.assertAllowed({ email: 'an@gmail.com' })).resolves.toBeUndefined();
    expect(await service.list(false)).toHaveLength(0);
    expect(await service.list(true)).toHaveLength(1);
  });
});
