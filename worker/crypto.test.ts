import { describe, expect, it } from 'vitest';
import { checkPassword, hashPassword, hmacHex, ITERATIONS, needsRehash, randomId, randomToken, sameSecret } from './crypto';

describe('passwords and tokens', () => {
  it('checks a password against its hash', async () => {
    const hash = await hashPassword('correct horse');
    expect(hash).toMatch(new RegExp(`^pbkdf2\\$${ITERATIONS}\\$`));
    expect(await checkPassword('correct horse', hash)).toBe(true);
    expect(await checkPassword('Correct horse', hash)).toBe(false);
    // Salted: the same password never hashes the same way twice.
    expect(await hashPassword('correct horse')).not.toBe(hash);
  });

  it('refuses hashes it cannot read', async () => {
    expect(await checkPassword('x', '')).toBe(false);
    expect(await checkPassword('x', 'plain$1$a$b')).toBe(false);
    expect(await checkPassword('x', 'pbkdf2$99999999$AAAA$AAAA')).toBe(false);
    expect(await checkPassword('x', 'pbkdf2$1000$***$***')).toBe(false);
  });

  it('upgrades hashes made with fewer rounds', async () => {
    const weak = await hashPassword('correct horse', 1000);
    expect(await checkPassword('correct horse', weak)).toBe(true);
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(await hashPassword('correct horse'))).toBe(false);
  });

  it('makes ids that are easy to read out and tokens that are long', () => {
    for (let i = 0; i < 200; i++) expect(randomId(6)).toMatch(/^[a-hj-km-np-z2-9]{6}$/);
    expect(new Set(Array.from({ length: 200 }, () => randomId(6))).size).toBeGreaterThan(195);
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('compares secrets and signs messages', async () => {
    expect(await sameSecret('crew', 'crew')).toBe(true);
    expect(await sameSecret('crew', 'crew ')).toBe(false);
    expect(await hmacHex('key', 'book:hash')).toBe(await hmacHex('key', 'book:hash'));
    expect(await hmacHex('key', 'book:hash')).not.toBe(await hmacHex('key', 'book:other'));
  });
});
