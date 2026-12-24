import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex, sha256HexPlain } from './sha256';

const real = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('SHA-256 without the browser', () => {
  it('matches the published examples', () => {
    expect(sha256HexPlain(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256HexPlain(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches the real thing at every length around a block', () => {
    for (const length of [1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 65_537]) {
      const bytes = randomBytes(length);
      expect(sha256HexPlain(bytes)).toBe(real(bytes));
    }
  });

  it('reads a part of a larger buffer, and an ArrayBuffer', async () => {
    const bytes = randomBytes(300);
    expect(sha256HexPlain(bytes.subarray(10, 210))).toBe(real(bytes.subarray(10, 210)));
    const copy = new Uint8Array(bytes).buffer;
    expect(sha256HexPlain(copy)).toBe(real(bytes));
    expect(await sha256Hex(copy)).toBe(real(bytes));
  });

  it('is quick enough for a big photo', () => {
    const bytes = randomBytes(8 * 1024 * 1024);
    const start = Date.now();
    expect(sha256HexPlain(bytes)).toBe(real(bytes));
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
