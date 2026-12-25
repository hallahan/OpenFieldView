// Unpack bzip2, which Trimble's T04 logs and some satellite data archives use
// and browsers can't. One stream; checksums aren't checked.

export class Bunzip2Error extends Error {}

/** Unpack the bzip2 stream at the start of `src`. */
export function bunzip2(src: Uint8Array): Uint8Array {
  let at = 0;
  let held = 0;
  let heldBits = 0;
  const bits = (n: number) => {
    let r = 0;
    while (n > 0) {
      if (!heldBits) {
        if (at >= src.length) throw new Bunzip2Error('The bzip2 data stops early.');
        held = src[at++];
        heldBits = 8;
      }
      const k = Math.min(n, heldBits);
      r = r * (1 << k) + ((held >> (heldBits - k)) & ((1 << k) - 1));
      heldBits -= k;
      n -= k;
    }
    return r;
  };

  if (bits(24) !== 0x425a68) throw new Bunzip2Error("This isn't bzip2 data.");
  const blockSize = (bits(8) - 48) * 100_000;
  const links = new Uint32Array(blockSize);
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const mark = bits(24);
    const mark2 = bits(24);
    if (mark === 0x177245 && mark2 === 0x385090) break;
    if (mark !== 0x314159 || mark2 !== 0x265359) throw new Bunzip2Error('The bzip2 data is damaged.');
    bits(32); // checksum
    if (bits(1)) throw new Bunzip2Error('This old kind of bzip2 data is not supported.');
    const first = bits(24);

    // The bytes that occur in this block.
    const used = bits(16);
    const symbols: number[] = [];
    for (let i = 0; i < 16; i++) {
      if (!(used & (0x8000 >> i))) continue;
      const m = bits(16);
      for (let j = 0; j < 16; j++) if (m & (0x8000 >> j)) symbols.push(i * 16 + j);
    }

    // Which Huffman table each run of 50 codes uses, then the tables.
    const tableCount = bits(3);
    const selectors = new Uint8Array(bits(15));
    const recent = Array.from({ length: tableCount }, (_, i) => i);
    for (let i = 0; i < selectors.length; i++) {
      let j = 0;
      while (bits(1)) j++;
      const [v] = recent.splice(j, 1);
      recent.unshift(v);
      selectors[i] = v;
    }
    const size = symbols.length + 2;
    const tables = Array.from({ length: tableCount }, () => {
      let l = bits(5);
      const lengths: number[] = [];
      for (let i = 0; i < size; i++) {
        while (bits(1)) l += bits(1) ? -1 : 1;
        lengths.push(l);
      }
      const max = Math.max(...lengths);
      const min = Math.min(...lengths);
      const order: number[] = [];
      const limit = new Int32Array(22).fill(-1);
      const base = new Int32Array(22);
      let code = 0;
      for (let len = min; len <= max; len++) {
        base[len] = order.length - code;
        for (let i = 0; i < size; i++) {
          if (lengths[i] !== len) continue;
          order.push(i);
          code++;
        }
        limit[len] = code - 1;
        code <<= 1;
      }
      return { min, max, limit, base, order };
    });

    const list = Uint8Array.from(symbols);
    const counts = new Int32Array(256);
    let n = 0;
    let group = 0;
    let left = 0;
    let table = tables[0];
    let run = 0;
    let step = 1;
    for (;;) {
      if (!left) {
        table = tables[selectors[group++]];
        left = 50;
      }
      left--;
      let len = table.min;
      let code = bits(len);
      while (code > table.limit[len]) {
        if (++len > table.max) throw new Bunzip2Error('The bzip2 data is damaged.');
        code = (code << 1) | bits(1);
      }
      const symbol = table.order[table.base[len] + code];
      if (symbol <= 1) {
        run += step << symbol;
        step <<= 1;
        continue;
      }
      if (run) {
        const b = list[0];
        counts[b] += run;
        links.fill(b, n, n + run);
        n += run;
        run = 0;
        step = 1;
      }
      if (symbol === size - 1) break;
      const k = symbol - 1;
      const b = list[k];
      list.copyWithin(1, 0, k);
      list[0] = b;
      counts[b]++;
      links[n++] = b;
    }
    if (n > blockSize) throw new Bunzip2Error('The bzip2 data is damaged.');

    // Undo the sorting: each entry holds its byte and, above it, where the next one is.
    const starts = new Int32Array(256);
    for (let i = 0, sum = 0; i < 256; i++) {
      starts[i] = sum;
      sum += counts[i];
    }
    for (let i = 0; i < n; i++) links[starts[links[i] & 255]++] |= i << 8;

    // Four of a byte in a row are followed by how many more there are.
    let out = new Uint8Array(n * 2 + 1024);
    let o = 0;
    const room = (more: number) => {
      if (o + more <= out.length) return;
      const bigger = new Uint8Array((o + more) * 2);
      bigger.set(out);
      out = bigger;
    };
    let pos = n ? links[first] >>> 8 : 0;
    let same = 0;
    let before = -1;
    for (let i = 0; i < n; i++) {
      const e = links[pos];
      const b = e & 255;
      pos = e >>> 8;
      if (same === 4) {
        room(b);
        out.fill(before, o, o + b);
        o += b;
        same = 0;
        before = -1;
        continue;
      }
      same = b === before ? same + 1 : 1;
      before = b;
      room(1);
      out[o++] = b;
    }
    chunks.push(out.subarray(0, o));
    total += o;
  }

  const all = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return all;
}
