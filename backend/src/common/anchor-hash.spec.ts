import { createHash } from 'crypto';
import { AnchorHasher } from './anchor-hash';

describe('AnchorHasher', () => {
  const h = new AnchorHasher('k'.repeat(64));

  it('v2 cannot be recomputed without the key (unlike plain SHA-256)', () => {
    const plain = createHash('sha256').update('001090000001').digest('hex');
    expect(h.cccdHash('001090000001')).not.toBe(plain);
    expect(new AnchorHasher('another-key'.repeat(4)).cccdHash('001090000001')).not.toBe(h.cccdHash('001090000001'));
  });

  it('is deterministic, so duplicate and integrity checks still work', () => {
    expect(h.cccdHash(' 001090000001 ')).toBe(h.cccdHash('001090000001'));
    expect(h.dataHash('A', '01/01/1990', '1')).toBe(h.dataHash('A', '01/01/1990', '1'));
    expect(h.dataHash('A', '01/01/1990', '1')).not.toBe(h.dataHash('B', '01/01/1990', '1'));
  });

  it('keeps verifying legacy v1 records', () => {
    expect(h.dataHash('A', 'B', 'C', 1)).toBe(createHash('sha256').update('A|B|C').digest('hex'));
  });

  it('derives a development key from the AES key when none is configured', () => {
    expect(AnchorHasher.fromConfig('', 'aes-key').cccdHash('1')).toBe(AnchorHasher.fromConfig(undefined, 'aes-key').cccdHash('1'));
  });
});
