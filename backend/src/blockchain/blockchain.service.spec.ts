import { ethers } from 'ethers';
import { BlockchainService, ChainRevertError } from './blockchain.service';

const gwei = (v: string) => ethers.parseUnits(v, 'gwei');

/** BlockchainService nối với hợp đồng và ví giả (không dùng mạng). */
function setup(registerDID: jest.Mock, opts: { baseFee?: bigint; tip?: bigint; nonce?: number } = {}) {
  const service = new BlockchainService({ get: () => undefined } as any);
  const iface = new ethers.Interface(['error CCCDAlreadyRegistered()']);
  const provider = {
    getBlock: jest.fn(async () => ({ baseFeePerGas: opts.baseFee ?? 10n })),
    getFeeData: jest.fn(async () => ({ maxPriorityFeePerGas: opts.tip ?? 2n, gasPrice: null })),
  };
  const wallet = { provider, getNonce: jest.fn(async () => opts.nonce ?? 30) };
  Object.assign(service as any, { wallet, registry: { registerDID, interface: iface } });
  return { service, iface, wallet };
}

const HASH = 'a'.repeat(64);
const mined = (hash: string) => ({ hash, wait: async () => ({ hash, blockNumber: 7 }) });
const overrides = (call: unknown[]) => call[call.length - 1] as { nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };

describe('BlockchainService writes', () => {
  it('returns the mined transaction', async () => {
    const { service } = setup(jest.fn(async () => mined('0x1')));
    await expect(service.registerIdentity('did:x', HASH, HASH, 75)).resolves.toEqual({ txHash: '0x1', blockNumber: 7 });
  });

  it('never sends below the fee floor, even when the network suggests a near-zero fee', async () => {
    // Đúng trường hợp đã xảy ra: phí cơ bản ~0 nên phí tối đa đề xuất chỉ 18 wei → giao dịch kẹt vĩnh viễn.
    const registerDID = jest.fn(async () => mined('0x1'));
    const { service } = setup(registerDID, { baseFee: 8n, tip: 2n });
    await service.registerIdentity('did:x', HASH, HASH, 75);
    const o = overrides(registerDID.mock.calls[0]);
    expect(o.maxFeePerGas).toBe(gwei('0.01'));
    expect(o.maxPriorityFeePerGas).toBe(gwei('0.001'));
  });

  it('uses the confirmed nonce, replacing a stuck transaction, and doubles the fee when the replacement is refused', async () => {
    let calls = 0;
    const registerDID = jest.fn(async () => {
      if (calls++ === 0) throw Object.assign(new Error('replacement fee too low (transaction="0x02f9…")'), { code: 'REPLACEMENT_UNDERPRICED' });
      return mined('0x9');
    });
    const { service } = setup(registerDID, { nonce: 30 });
    await expect(service.registerIdentity('did:x', HASH, HASH, 75)).resolves.toEqual({ txHash: '0x9', blockNumber: 7 });
    const [first, second] = registerDID.mock.calls.map(overrides);
    expect(first.nonce).toBe(30);
    expect(second.nonce).toBe(30);
    expect(second.maxFeePerGas).toBe(first.maxFeePerGas * 2n);
  });

  it('resends with higher fees when a transaction is not mined in time', async () => {
    let calls = 0;
    const registerDID = jest.fn(async () => (calls++ === 0
      ? { hash: '0xslow', wait: async () => { throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' }); } }
      : mined('0xfast')));
    const { service } = setup(registerDID);
    await expect(service.registerIdentity('did:x', HASH, HASH, 75)).resolves.toEqual({ txHash: '0xfast', blockNumber: 7 });
    expect(registerDID).toHaveBeenCalledTimes(2);
  });

  it('gives up after a few fee bumps with a readable message (no raw transaction data)', async () => {
    const registerDID = jest.fn(async () => {
      throw Object.assign(new Error('replacement fee too low (transaction="0x02f9018f83aa36a7…", code=REPLACEMENT_UNDERPRICED)'),
        { code: 'REPLACEMENT_UNDERPRICED', shortMessage: 'replacement fee too low' });
    });
    const { service } = setup(registerDID);
    const err = await service.registerIdentity('did:x', HASH, HASH, 75).catch(e => e);
    expect(registerDID).toHaveBeenCalledTimes(4);
    expect(err.message).toContain('thử lại sau');
    expect(err.message).not.toContain('0x02f9');
  });

  it('explains a contract refusal without retrying', async () => {
    const { service, iface } = setup(jest.fn(async () => {
      throw Object.assign(new Error('execution reverted'), { data: iface.encodeErrorResult('CCCDAlreadyRegistered', []) });
    }));
    const err = await service.registerIdentity('did:x', HASH, HASH, 75).catch(e => e);
    expect(err).toBeInstanceOf(ChainRevertError);
    expect(err.reason).toBe('CCCDAlreadyRegistered');
    expect(err.message).toContain('đã được đăng ký trên Blockchain');
  });

  it('runs one write at a time (send and confirmation), and a failure does not block the next', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const registerDID = jest.fn(async (did: string) => {
      order.push(`start ${did}`);
      if (did === 'did:a') return { hash: '0xa', wait: async () => { await gate; throw new Error('network'); } };
      return mined('0x2');
    });
    const { service } = setup(registerDID);
    const a = service.registerIdentity('did:a', HASH, HASH, 1).catch(() => 'failed');
    const b = service.registerIdentity('did:b', HASH, HASH, 1);
    await new Promise(r => setTimeout(r, 10));
    expect(order).toEqual(['start did:a']);   // b chờ a được xác nhận (hoặc lỗi) mới gửi
    release();
    await expect(a).resolves.toBe('failed');
    await expect(b).resolves.toEqual({ txHash: '0x2', blockNumber: 7 });
    expect(order).toEqual(['start did:a', 'start did:b']);
  });
});
