// Excel workbooks from before 2007 (.xls): a compound file with a stream of
// records in it, from [MS-XLS]. Only the values in the cells are read.

import { isOle, readOle } from './ole';
import type { Sheet } from './xlsx';

const BOOK = /^\/(Workbook|Book)$/i;

export const isXls = (bytes: Uint8Array): boolean => {
  if (!isOle(bytes)) return false;
  try {
    return readOle(bytes).some((s) => BOOK.test(s.path));
  } catch {
    return false;
  }
};

/** Bytes of records that carry on from one to the next, as the shared strings do. */
class Chunks {
  private part = 0;
  private at = 0;
  constructor(private readonly parts: Uint8Array[]) {}
  get done() {
    return this.part >= this.parts.length || (this.part === this.parts.length - 1 && this.at >= this.parts[this.part].length);
  }
  u8(): number {
    while (this.part < this.parts.length && this.at >= this.parts[this.part].length) [this.part, this.at] = [this.part + 1, 0];
    return this.parts[this.part]?.[this.at++] ?? 0;
  }
  u16 = () => this.u8() | (this.u8() << 8);
  u32 = () => (this.u16() | (this.u16() << 16)) >>> 0;
  skip(n: number) {
    while (n-- > 0 && !this.done) this.u8();
  }
  /** Letters, one or two bytes each. Where a string runs into the next record, that record says again which. */
  letters(count: number, wide: boolean): string {
    let s = '';
    while (count-- > 0 && !this.done) {
      if (this.at >= this.parts[this.part].length) wide = (this.u8() & 1) === 1;
      s += String.fromCharCode(wide ? this.u16() : this.u8());
    }
    return s;
  }
  /** A string with its flags, and the runs of formatting and phonetics after it. */
  text(count: number): string {
    const flags = this.u8();
    const runs = flags & 8 ? this.u16() : 0;
    const extra = flags & 4 ? this.u32() : 0;
    const s = this.letters(count, (flags & 1) === 1);
    this.skip(runs * 4 + extra);
    return s;
  }
}

/** A number packed in four bytes: a whole number or the top of a double, and either may be times 100. */
function packed(v: DataView, at: number): number {
  const rk = v.getUint32(at, true);
  let n: number;
  if (rk & 2) n = v.getInt32(at, true) >> 2;
  else {
    const d = new DataView(new ArrayBuffer(8));
    d.setUint32(4, rk & 0xfffffffc, true);
    n = d.getFloat64(0, true);
  }
  return rk & 1 ? n / 100 : n;
}

/** The sheets of a workbook as text, empty rows left out. */
export function readXls(bytes: Uint8Array): Sheet[] {
  const stream = readOle(bytes).find((s) => BOOK.test(s.path))?.bytes();
  if (!stream) throw new Error("This isn't an Excel workbook.");
  const v = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const records: { type: number; at: number; size: number }[] = [];
  for (let o = 0; o + 4 <= stream.length; ) {
    const size = v.getUint16(o + 2, true);
    records.push({ type: v.getUint16(o, true), at: o + 4, size });
    o += 4 + size;
  }
  if (records[0]?.type !== 0x809 || v.getUint16(records[0].at, true) !== 0x600) throw new Error('This workbook is from an Excel older than 97. Save it as .xlsx in Excel and open that.');
  if (records.some((r) => r.type === 0x2f)) throw new Error('This workbook has a password, so it can’t be read. Save it without one in Excel.');
  const body = (r: { at: number; size: number }) => stream.subarray(r.at, r.at + r.size);
  let strings: string[] = [];
  const names = new Map<number, string>();
  const sheets: Sheet[] = [];
  let cells: string[][] = [];
  let sheet: Sheet | undefined;
  /** A formula whose value is text says it in the next record. */
  let waiting: [number, number] | undefined;
  const put = (row: number, column: number, value: string) => {
    if (sheet) (cells[row] ??= [])[column] = value.trim();
  };
  const number = (n: number) => String(Number(n.toPrecision(15)));
  records.forEach((r, i) => {
    const at = r.at;
    switch (r.type) {
      case 0x85: {
        const c = new Chunks([body(r)]);
        const start = c.u32();
        c.skip(2);
        names.set(start, c.text(c.u8()));
        break;
      }
      case 0xfc: {
        const parts = [body(r)];
        for (let j = i + 1; records[j]?.type === 0x3c; j++) parts.push(body(records[j]));
        const c = new Chunks(parts);
        c.skip(4);
        const count = c.u32();
        strings = [];
        while (strings.length < count && !c.done) strings.push(c.text(c.u16()));
        break;
      }
      case 0x809:
        // A chart is a sheet too, with no cells.
        sheet = names.has(at - 4) && v.getUint16(at + 2, true) === 0x10 ? { name: names.get(at - 4)!, rows: [] } : undefined;
        cells = [];
        break;
      case 0x0a:
        if (sheet) {
          sheet.rows = cells.filter((row) => row?.some(Boolean)).map((row) => Array.from(row, (c) => c ?? ''));
          sheets.push(sheet);
          sheet = undefined;
        }
        break;
      case 0xfd:
        put(v.getUint16(at, true), v.getUint16(at + 2, true), strings[v.getUint32(at + 6, true)] ?? '');
        break;
      case 0x204:
        put(v.getUint16(at, true), v.getUint16(at + 2, true), new Chunks([stream.subarray(at + 8, at + r.size)]).text(v.getUint16(at + 6, true)));
        break;
      case 0x203:
        put(v.getUint16(at, true), v.getUint16(at + 2, true), number(v.getFloat64(at + 6, true)));
        break;
      case 0x27e:
        put(v.getUint16(at, true), v.getUint16(at + 2, true), number(packed(v, at + 6)));
        break;
      case 0xbd:
        for (let k = 0; at + 4 + k * 6 + 6 <= at + r.size - 2; k++) put(v.getUint16(at, true), v.getUint16(at + 2, true) + k, number(packed(v, at + 6 + k * 6)));
        break;
      case 0x06: {
        const place: [number, number] = [v.getUint16(at, true), v.getUint16(at + 2, true)];
        if (v.getUint16(at + 12, true) !== 0xffff) put(...place, number(v.getFloat64(at + 6, true)));
        else if (stream[at + 6] === 0) waiting = place;
        break;
      }
      case 0x207:
        if (waiting) put(...waiting, new Chunks([stream.subarray(at + 2, at + r.size)]).text(v.getUint16(at, true)));
        waiting = undefined;
        break;
    }
  });
  return sheets;
}
