// Password hashing, tokens and signatures, all with Web Crypto.

const enc = new TextEncoder();

/**
 * PBKDF2-SHA256 rounds for new passwords. Kept light so a sign-in fits in the
 * free Workers plan's CPU allowance; raise it (Workers allow up to 100,000)
 * on the paid plan. Each hash records its own count, and a password hashed
 * with fewer rounds is hashed again at that person's next sign-in.
 */
export const ITERATIONS = 10_000;
/** The most rounds Cloudflare Workers will run. */
const MAX_ITERATIONS = 100_000;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

/** Same length and same bytes, without stopping at the first difference. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(password, salt, iterations))}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || !salt || !hash) return false;
  const n = Number(iterations);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ITERATIONS) return false;
  try {
    return sameBytes(await pbkdf2(password, unb64(salt), n), unb64(hash));
  } catch {
    return false;
  }
}

/** Whether a stored hash was made with fewer rounds than new ones get. */
export function needsRehash(stored: string): boolean {
  return Number(stored.split('$')[1]) < ITERATIONS;
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export const sha256Hex = async (text: string) => hex(await sha256(enc.encode(text)));

/** Compare two secrets without leaking where they differ or how long they are. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(enc.encode(a)), sha256(enc.encode(b))]);
  return sameBytes(x, y);
}

/** A random URL-safe token with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return b64(crypto.getRandomValues(new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A short id that is easy to read aloud: no 0 or o, no 1, l or i. */
export function randomId(length = 8): string {
  let id = '';
  // Throwing away the top of the byte range keeps every letter equally likely.
  const usable = Math.floor(256 / ID_ALPHABET.length) * ID_ALPHABET.length;
  while (id.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < usable && id.length < length) id += ID_ALPHABET[b % ID_ALPHABET.length];
    }
  }
  return id;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message))));
}
