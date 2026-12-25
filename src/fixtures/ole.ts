// Writes a compound file for the tests of what is read from one (ole.ts).

/** A compound file of these streams, each at a path such as `/Folder/Name`. */
export function writeOle(streams: Record<string, Uint8Array>): Uint8Array {
  const CUTOFF = 4096;
  const [END, FREE, FAT] = [0xfffffffe, 0xffffffff, 0xfffffffd];
  type Entry = { name: string; type: number; children: Entry[]; data?: Uint8Array; start: number; length: number };
  const root: Entry = { name: 'Root Entry', type: 5, children: [], start: END, length: 0 };
  for (const [path, data] of Object.entries(streams)) {
    const names = path.split('/').filter(Boolean);
    let at = root;
    names.forEach((name, i) => {
      let next = at.children.find((c) => c.name === name);
      if (!next) at.children.push((next = { name, type: i < names.length - 1 ? 1 : 2, children: [], start: END, length: 0 }));
      at = next;
    });
    [at.data, at.length] = [data, data.length];
  }
  const entries: Entry[] = [];
  const list = (e: Entry) => {
    entries.push(e);
    e.children.forEach(list);
  };
  list(root);

  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const add = (data: Uint8Array): number => {
    if (!data.length) return END;
    const first = sectors.length;
    for (let o = 0; o < data.length; o += 512) {
      const s = new Uint8Array(512);
      s.set(data.subarray(o, o + 512));
      sectors.push(s);
      fat.push(o + 512 < data.length ? sectors.length : END);
    }
    return first;
  };
  // Small streams are packed 64 bytes at a time into one of their own.
  const small: number[] = [];
  const smallTable: number[] = [];
  for (const e of entries) {
    if (!e.data) continue;
    if (e.length >= CUTOFF) e.start = add(e.data);
    else if (e.length) {
      e.start = smallTable.length;
      for (let o = 0; o < e.length; o += 64) {
        smallTable.push(o + 64 < e.length ? smallTable.length + 1 : END);
        for (let k = 0; k < 64; k++) small.push(e.data[o + k] ?? 0);
      }
    }
  }
  root.start = add(Uint8Array.from(small));
  root.length = small.length;
  const words = (list: number[]) => {
    const v = new DataView(new ArrayBuffer(Math.ceil(list.length / 128) * 512));
    for (let i = 0; i < v.byteLength / 4; i++) v.setUint32(i * 4, list[i] ?? FREE, true);
    return new Uint8Array(v.buffer);
  };
  const smallAt = add(words(smallTable));

  const directory = new Uint8Array(Math.ceil(entries.length / 4) * 512);
  const d = new DataView(directory.buffer);
  const id = new Map(entries.map((e, i) => [e, i]));
  const right = new Map(entries.flatMap((e) => e.children.map((c, i) => [c, e.children[i + 1]] as const)));
  entries.forEach((e, i) => {
    const o = i * 128;
    [...e.name].forEach((c, k) => d.setUint16(o + k * 2, c.charCodeAt(0), true));
    d.setUint16(o + 64, (e.name.length + 1) * 2, true);
    directory[o + 66] = e.type;
    d.setUint32(o + 68, FREE, true);
    d.setUint32(o + 72, right.get(e) ? id.get(right.get(e)!)! : FREE, true);
    d.setUint32(o + 76, e.children.length ? id.get(e.children[0])! : FREE, true);
    d.setUint32(o + 116, e.start, true);
    d.setUint32(o + 120, e.length, true);
  });
  const directoryAt = add(directory);

  // The table of sectors has to say where it is itself.
  let tables = 1;
  while (tables * 128 < sectors.length + tables) tables++;
  const tableAt = sectors.length;
  for (let i = 0; i < tables; i++) fat.push(FAT);
  const table = words(fat);
  const out = new Uint8Array(512 + (tableAt + tables) * 512);
  sectors.forEach((s, i) => out.set(s, 512 + i * 512));
  out.set(table, 512 + tableAt * 512);
  const h = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  h.setUint16(24, 0x3e, true);
  h.setUint16(26, 3, true);
  h.setUint16(28, 0xfffe, true);
  h.setUint16(30, 9, true);
  h.setUint16(32, 6, true);
  h.setUint32(44, tables, true);
  h.setUint32(48, directoryAt, true);
  h.setUint32(56, CUTOFF, true);
  h.setUint32(60, smallAt, true);
  h.setUint32(64, smallTable.length ? 1 : 0, true);
  h.setUint32(68, END, true);
  for (let i = 0; i < 109; i++) h.setUint32(76 + i * 4, i < tables ? tableAt + i : FREE, true);
  return out;
}
