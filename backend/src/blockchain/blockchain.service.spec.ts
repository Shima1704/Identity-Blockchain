import { ethers } from 'ethers';
import { BlockchainService, ChainRevertError } from './blockchain.service';

/** A BlockchainService wired to a fake contract and nonce manager (no network). */
function setup(registerDID: jest.Mock) {
  const service = new BlockchainService({ get: () => undefined } as any);
  const iface = new ethers.Interface(['error CCCDAlreadyRegistered()']);
  const signer = { reset: jest.fn() };
  Object.assign(service as any, {
    signer,
    registry: { registerDID, interface: iface },
  });
  return { service, signer, iface };
}

const HASH = 'a'.repeat(64);
const mined = (hash: string) => ({ wait: async () => ({ hash, blockNumber: 7 }) });

describe('BlockchainService writes', () => {
  it('returns the mined transaction', async () => {
    const { service, signer } = setup(jest.fn(async () => mined('0x1')));
    await expect(service.registerIdentity('did:x', HASH, HASH, 75)).resolves.toEqual({ txHash: '0x1', blockNumber: 7 });
    expect(signer.reset).not.toHaveBeenCalled();
  });

  it('resynchronises the nonce after a refused transaction, and explains the refusal', async () => {
    const { service, signer, iface } = setup(jest.fn(async () => {
      throw Object.assign(new Error('execution reverted'), { data: iface.encodeErrorResult('CCCDAlreadyRegistered', []) });
    }));
    const err = await service.registerIdentity('did:x', HASH, HASH, 75).catch(e => e);
    expect(err).toBeInstanceOf(ChainRevertError);
    expect(err.reason).toBe('CCCDAlreadyRegistered');
    expect(err.message).toContain('đã được đăng ký trên Blockchain');
    expect(signer.reset).toHaveBeenCalledTimes(1);
  });

  it('sends one transaction at a time, and a failure does not block the next', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const registerDID = jest.fn(async (did: string) => {
      order.push(`start ${did}`);
      if (did === 'did:a') { await gate; throw new Error('network'); }
      order.push(`end ${did}`);
      return mined('0x2');
    });
    const { service } = setup(registerDID);
    const a = service.registerIdentity('did:a', HASH, HASH, 1).catch(() => 'failed');
    const b = service.registerIdentity('did:b', HASH, HASH, 1);
    await new Promise(r => setTimeout(r, 10));
    expect(order).toEqual(['start did:a']);   // b waits for a's send
    release();
    await expect(a).resolves.toBe('failed');
    await expect(b).resolves.toEqual({ txHash: '0x2', blockNumber: 7 });
    expect(order).toEqual(['start did:a', 'start did:b', 'end did:b']);
  });
});
