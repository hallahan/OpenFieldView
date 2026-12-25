// Microsoft's compound file: a file that is a small file system, with folders
// of streams inside it. MicroStation keeps a V8 design file in one. From
// [MS-CFB], the parts needed to read.

export interface OleStream {
  /** Where it is in the file's folders: `/Dgn-Md/#000000/Dgn^G/$1`. */
  path: string;
  bytes(): Uint8Array;
}

export const isOle = (b: Uint8Array): boolean => b.length > 512 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && b[4] === 0xa1 && b[5] === 0xb1;

const FREE = 0xfffffff0;

/** Every stream of a compound file. */
export function readOle(file: Uint8Array): OleStream[] {
  if (!isOle(file)) throw new Error("This isn't a compound file.");
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const size = 1 << v.getUint16(30, true);
  const smallSize = 1 << v.getUint16(32, true);
  const cutoff = v.getUint32(56, true);
  const sector = (n: number) => file.subarray((n + 1) * size, (n + 2) * size);
  const at = (n: number, i: number) => {
    const o = (n + 1) * size + i * 4;
    return o + 4 <= file.length ? v.getUint32(o, true) : FREE;
  };

  // The table of sectors that hold the table of sectors: 109 in the header, the rest in a chain.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = v.getUint32(76 + i * 4, true);
    if (n < FREE) fatSectors.push(n);
  }
  let more = v.getUint32(68, true);
  for (let guard = 0; more < FREE && guard < 10000; guard++) {
    for (let i = 0; i < size / 4 - 1; i++) {
      const n = at(more, i);
      if (n < FREE) fatSectors.push(n);
    }
    more = at(more, size / 4 - 1);
  }
  const perSector = size / 4;
  const next = (n: number) => {
    const f = fatSectors[Math.floor(n / perSector)];
    return f === undefined ? FREE : at(f, n % perSector);
  };
  const chain = (start: number, length?: number): Uint8Array => {
    const parts: Uint8Array[] = [];
    const seen = new Set<number>();
    for (let n = start; n < FREE && !seen.has(n); n = next(n)) {
      seen.add(n);
      parts.push(sector(n));
    }
    return join(parts, length);
  };

  const directory = chain(v.getUint32(48, true));
  const d = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entry = (i: number) => {
    const o = i * 128;
    const letters = Math.max(0, d.getUint16(o + 64, true) / 2 - 1);
    let name = '';
    for (let k = 0; k < letters && k < 32; k++) name += String.fromCharCode(d.getUint16(o + k * 2, true));
    return { name, type: directory[o + 66], left: d.getUint32(o + 68, true), right: d.getUint32(o + 72, true), child: d.getUint32(o + 76, true), start: d.getUint32(o + 116, true), length: d.getUint32(o + 120, true) };
  };
  const count = Math.floor(directory.length / 128);
  const root = entry(0);
  const small = chain(root.start, root.length);
  const smallTable = chain(v.getUint32(60, true));
  const st = new DataView(smallTable.buffer, smallTable.byteOffset, smallTable.byteLength);
  const smallChain = (start: number, length: number): Uint8Array => {
    const parts: Uint8Array[] = [];
    const seen = new Set<number>();
    for (let n = start; n < FREE && !seen.has(n) && n * 4 + 4 <= smallTable.length; n = st.getUint32(n * 4, true)) {
      seen.add(n);
      parts.push(small.subarray(n * smallSize, (n + 1) * smallSize));
    }
    return join(parts, length);
  };

  const out: OleStream[] = [];
  const seen = new Set<number>();
  const walk = (i: number, path: string) => {
    if (i >= count || seen.has(i)) return;
    seen.add(i);
    const e = entry(i);
    walk(e.left, path);
    if (e.type === 2) out.push({ path: `${path}/${e.name}`, bytes: () => (e.length < cutoff ? smallChain(e.start, e.length) : chain(e.start, e.length)) });
    else if (e.type === 1) walk(e.child, `${path}/${e.name}`);
    walk(e.right, path);
  };
  walk(root.child, '');
  return out;
}

function join(parts: Uint8Array[], length?: number): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return length === undefined ? all : all.subarray(0, length);
}
