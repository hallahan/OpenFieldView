// R2004-family LZ77 variant (ODA spec 4.7) used by R2004, R2010, R2013 and R2018 pages.

export function decompress(src, from, to, outSize) {
  const out = new Uint8Array(outSize);
  let ip = from, op = 0;
  const literalLength = () => {
    const b = src[ip];
    if (b === 0) {
      ip++;
      let total = 0x0F, c;
      while ((c = src[ip++]) === 0) total += 0xFF;
      return total + c + 3;
    }
    if (b & 0xF0) return 0;
    ip++;
    return b + 3;
  };
  const longCount = () => {
    let c = src[ip++];
    if (c !== 0) return c;
    let total = 0xFF;
    while ((c = src[ip++]) === 0) total += 0xFF;
    return total + c;
  };
  const copyLit = (n) => {
    const k = Math.min(n, outSize - op);
    if (k > 0) out.set(src.subarray(ip, ip + k), op);
    ip += n; op += Math.max(0, k);
  };
  copyLit(literalLength());
  while (ip < to && op < outSize) {
    const op1 = src[ip++];
    if (op1 === 0x11) break;
    let count, offset, lit;
    if (op1 >= 0x40) {
      count = ((op1 & 0xF0) >> 4) - 1;
      const op2 = src[ip++];
      offset = (op2 << 2) | ((op1 & 0x0C) >> 2);
      lit = op1 & 3;
    } else {
      // Spec gap: 0x10-0x1F form one family: length (op & 7) + 2, with op & 7 = 0 meaning a long count + 9,
      // and op & 8 adding 0x4000 to the offset. The spec's "(op & 0x0F) + 2" breaks pages that use
      // back-references past 0x7FFF (seen in a 56 MB Civil 3D drawing's 35 KB page map).
      if (op1 >= 0x10 && op1 <= 0x1F) count = (op1 & 7) === 0 ? longCount() + 9 : (op1 & 7) + 2;
      else if (op1 === 0x20) count = longCount() + 0x21;
      else if (op1 >= 0x21) count = op1 - 0x1E;
      else throw new Error(`LZ: bad opcode 0x${op1.toString(16)} at ${ip - 1}`);
      const b1 = src[ip++], b2 = src[ip++];
      offset = (b1 >> 2) | (b2 << 6);
      lit = b1 & 3;
      if (op1 < 0x20) offset += 0x3FFF + (op1 & 8 ? 0x4000 : 0);
    }
    let s = op - offset - 1;
    if (s < 0) throw new Error('LZ: back-reference before start');
    const n = Math.min(count, outSize - op);
    for (let i = 0; i < n; i++) out[op++] = out[s++];
    if (lit === 0) lit = literalLength();
    copyLit(lit);
  }
  return out;
}

// Compressor. Emits only opcodes 0x20-0xFF (distance <= 0x4000), whose meaning the spec states unambiguously.
const MAX_DIST = 0x4000, HASH_BITS = 15, MAX_CHAIN = 48;

export function compress(src) {
  const n = src.length;
  if (n < 4) { const p = new Uint8Array(4); p.set(src); return compress(p); }
  const out = [];
  const head = new Int32Array(1 << HASH_BITS).fill(-1), prev = new Int32Array(n).fill(-1);
  const hash = (i) => (Math.imul((src[i] << 16) | (src[i + 1] << 8) | src[i + 2], 2654435761) >>> (32 - HASH_BITS));
  const insert = (i) => { if (i + 2 < n) { const h = hash(i); prev[i] = head[h]; head[h] = i; } };
  const longCount = (v) => { if (v <= 0xFF) { out.push(v); return; } out.push(0); v -= 0xFF; while (v > 0xFF) { out.push(0); v -= 0xFF; } out.push(v); };
  const literalLength = (len) => { // len >= 4
    if (len <= 18) { out.push(len - 3); return; }
    out.push(0); let v = len - 3 - 0x0F; while (v > 0xFF) { out.push(0); v -= 0xFF; } out.push(v);
  };
  const tokens = [];
  for (let k = 0; k < 4; k++) insert(k);
  let i = 4;
  while (i + 3 <= n) {
    let cand = head[hash(i)], bestLen = 0, bestDist = 0, chain = 0;
    while (cand >= 0 && chain++ < MAX_CHAIN) {
      const dist = i - cand;
      if (dist > MAX_DIST) break;
      if (src[cand + bestLen] === src[i + bestLen]) {
        let l = 0;
        while (i + l < n && src[cand + l] === src[i + l]) l++;
        if (l > bestLen) { bestLen = l; bestDist = dist; }
      }
      cand = prev[cand];
    }
    if (bestLen >= 3) {
      tokens.push([i, bestLen, bestDist]);
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else { insert(i); i++; }
  }
  // emit: first literal run, then (match, literals)*
  let litStart = 0;
  const firstEnd = tokens.length ? tokens[0][0] : n;
  literalLength(firstEnd);
  for (let k = 0; k < firstEnd; k++) out.push(src[k]);
  for (let t = 0; t < tokens.length; t++) {
    const [pos, len, dist] = tokens[t];
    const next = t + 1 < tokens.length ? tokens[t + 1][0] : n;
    litStart = pos + len;
    const lit = next - litStart;
    const off = dist - 1;
    const litBits = lit <= 3 ? lit : 0;
    if (off <= 0x3FF && len <= 14) {
      out.push(((len + 1) << 4) | ((off & 3) << 2) | litBits, off >> 2);
    } else {
      if (len <= 33) out.push(len + 0x1E); else { out.push(0x20); longCount(len - 0x21); }
      out.push(((off & 0x3F) << 2) | litBits, off >> 6);
    }
    if (lit > 3) literalLength(lit);
    for (let k = litStart; k < next; k++) out.push(src[k]);
  }
  out.push(0x11, 0x00, 0x00); // AutoCAD ends every stream with 11 00 00
  return Uint8Array.from(out);
}
