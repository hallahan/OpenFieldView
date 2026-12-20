// Checksums used by the DWG format (ODA Open Design Specification ch. 2.14, 4.1, 4.2).

const T16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; T16[i] = c; }

/** The 16-bit table CRC the spec calls "CRC8" (seed 0xC0C1 for objects and sections). */
export function crc8(seed, bytes, from = 0, to = bytes.length) {
  let dx = seed & 0xFFFF;
  for (let i = from; i < to; i++) dx = (dx >>> 8) ^ T16[(bytes[i] ^ dx) & 0xFF];
  return dx;
}

const T32 = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; T32[i] = c >>> 0; }

export function crc32(bytes, seed = 0, from = 0, to = bytes.length) {
  let c = ~seed >>> 0;
  for (let i = from; i < to; i++) c = (c >>> 8) ^ T32[(c ^ bytes[i]) & 0xFF];
  return ~c >>> 0;
}

/** R2004-family section page checksum (Adler-like, modulus 0xFFF1, blocks of 0x15B0). */
export function pageChecksum(seed, bytes, from = 0, to = bytes.length) {
  let s1 = seed & 0xFFFF, s2 = (seed >>> 16) & 0xFFFF, i = from;
  while (i < to) {
    const end = Math.min(to, i + 0x15B0);
    for (; i < end; i++) { s1 += bytes[i]; s2 += s1; }
    s1 %= 0xFFF1; s2 %= 0xFFF1;
  }
  return ((s2 << 16) | (s1 & 0xFFFF)) >>> 0;
}

/** The pseudo-random byte sequence that masks the R2004 file header (MSVC rand() LCG seeded with 1). */
export function magicSequence(n = 0x100) {
  const out = new Uint8Array(n);
  let s = 1;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 0x343FD) + 0x269EC3) | 0; out[i] = (s >> 16) & 0xFF; }
  return out;
}
