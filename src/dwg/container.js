// R2004-family container (AC1018, AC1024, AC1027, AC1032): ODA spec ch. 4, reused by ch. 6-8.
// Civil 3D 2013+ saves AC1027 or AC1032. AC1021 (R2007) uses a different container and is not supported.

import { crc32, pageChecksum, magicSequence } from './crc.js';
import { decompress } from './lz.js';

export const VERSIONS = { AC1018: 18, AC1021: 21, AC1024: 24, AC1027: 27, AC1032: 32 };
const SYS_PAGE_MAP = 0x41630E3B, SYS_SECTION_MAP = 0x4163003B, DATA_PAGE = 0x4163043B;

const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

export function readContainer(bytes) {
  const version = ascii(bytes, 0, 6);
  const ver = VERSIONS[version];
  if (!ver) throw new Error(`not a supported DWG (starts with "${version}")`);
  if (ver === 21) throw new Error('AC1021 (R2007) container is not supported yet; save as 2018 format');
  const d = dv(bytes);
  const notes = [];
  const fileHeader = {
    maintenance: bytes[0x0B], codepage: d.getUint16(0x13, true), security: d.getUint32(0x18, true),
    summaryInfoAddr: d.getUint32(0x20, true), vbaAddr: d.getUint32(0x24, true),
  };
  const magic = magicSequence(0x6C);
  const h = new Uint8Array(0x6C);
  for (let i = 0; i < 0x6C; i++) h[i] = bytes[0x80 + i] ^ magic[i];
  if (ascii(h, 0, 11) !== 'AcFssFcAJMB') throw new Error('R2004 file header id not found');
  const hd = dv(h);
  { const t = h.slice(); t.fill(0, 0x68, 0x6C); if (crc32(t) !== hd.getUint32(0x68, true)) notes.push('file header CRC mismatch'); }
  const enc = {
    raw: h,
    rootTreeNodeGap: hd.getInt32(0x18, true), lowermostLeftGap: hd.getInt32(0x1C, true), lowermostRightGap: hd.getInt32(0x20, true),
    lastSectionPageId: hd.getUint32(0x28, true), lastSectionPageEnd: Number(hd.getBigUint64(0x2C, true)),
    secondHeaderAddr: Number(hd.getBigUint64(0x34, true)), gapAmount: hd.getUint32(0x3C, true), sectionPageAmount: hd.getUint32(0x40, true),
    sectionPageMapId: hd.getUint32(0x50, true), pageMapAddr: Number(hd.getBigUint64(0x54, true)) + 0x100,
    sectionMapId: hd.getUint32(0x5C, true), sectionPageArraySize: hd.getUint32(0x60, true), gapArraySize: hd.getUint32(0x64, true),
  };

  // page map: (page number, size) pairs in file order starting at 0x100; negative numbers are gaps
  const pm = readSystemPage(bytes, enc.pageMapAddr, SYS_PAGE_MAP, notes);
  const pmd = dv(pm);
  const pages = new Map();
  const pageList = [];
  for (let i = 0, addr = 0x100; i + 8 <= pm.length;) {
    const num = pmd.getInt32(i, true), size = pmd.getUint32(i + 4, true);
    i += 8;
    if (num < 0) { i += 16; pageList.push({ num, addr, size, gap: true }); }
    else { pages.set(num, { addr, size }); pageList.push({ num, addr, size }); }
    addr += size;
  }

  const smPage = pages.get(enc.sectionMapId);
  if (!smPage) throw new Error('section map page not found');
  const sm = readSystemPage(bytes, smPage.addr, SYS_SECTION_MAP, notes);
  const sd = dv(sm);
  const count = sd.getUint32(0, true);
  const smHeader = { count, x02: sd.getUint32(4, true), maxDecompSize: sd.getUint32(8, true), x00: sd.getUint32(12, true), pageCountTotal: sd.getUint32(16, true) };
  const sections = {};
  const descriptors = [];
  let p = 0x14;
  for (let s = 0; s < count && p + 0x60 <= sm.length; s++) {
    const desc = {
      size: Number(sd.getBigUint64(p, true)), pageCount: sd.getUint32(p + 8, true), maxSize: sd.getUint32(p + 0x0C, true),
      unknown: sd.getUint32(p + 0x10, true), compressed: sd.getUint32(p + 0x14, true), id: sd.getUint32(p + 0x18, true),
      encrypted: sd.getUint32(p + 0x1C, true), name: '', pages: [],
    };
    for (let i = 0; i < 64 && sm[p + 0x20 + i]; i++) desc.name += String.fromCharCode(sm[p + 0x20 + i]);
    p += 0x60;
    for (let k = 0; k < desc.pageCount; k++) {
      desc.pages.push({ num: sd.getUint32(p, true), dataSize: sd.getUint32(p + 4, true), start: Number(sd.getBigUint64(p + 8, true)) });
      p += 16;
    }
    descriptors.push(desc);
    if (!desc.name) continue;
    if (desc.encrypted === 1) { notes.push(`section ${desc.name} is encrypted; skipped`); continue; }
    sections[desc.name] = readDataSection(bytes, pages, desc, notes);
  }
  return { version, ver, fileHeader, enc, pageList, smHeader, descriptors, sections, notes, raw0x80: Uint8Array.prototype.slice.call(bytes, 0, 0x80) };
}

function readSystemPage(b, addr, type, notes) {
  const d = dv(b);
  if (d.getUint32(addr, true) !== type) throw new Error(`system page at 0x${addr.toString(16)} has wrong type`);
  const usize = d.getUint32(addr + 4, true), csize = d.getUint32(addr + 8, true), ctype = d.getUint32(addr + 12, true), sum = d.getUint32(addr + 16, true);
  const hdr = Uint8Array.prototype.slice.call(b, addr, addr + 0x14); hdr.fill(0, 16, 20); // a copy even for Node Buffers
  if (pageChecksum(pageChecksum(0, hdr), b, addr + 0x14, addr + 0x14 + csize) !== sum) notes.push(`system page 0x${type.toString(16)} checksum mismatch`);
  return ctype === 2 ? decompress(b, addr + 0x14, addr + 0x14 + csize, usize) : b.slice(addr + 0x14, addr + 0x14 + usize);
}

function readDataSection(b, pages, desc, notes) {
  const out = new Uint8Array(desc.size);
  const d = dv(b);
  for (const pg of desc.pages) {
    const loc = pages.get(pg.num);
    if (!loc) { notes.push(`${desc.name}: page ${pg.num} missing`); continue; }
    const at = loc.addr, mask = (0x4164536B ^ at) >>> 0;
    const H = (k) => (d.getUint32(at + k, true) ^ mask) >>> 0;
    if (H(0) !== DATA_PAGE) { notes.push(`${desc.name}: bad page header at 0x${at.toString(16)}`); continue; }
    const csize = H(8), from = at + 32;
    if (pageChecksum(0, b, from, from + csize) !== H(0x1C)) notes.push(`${desc.name}: page ${pg.num} data checksum mismatch`);
    const logical = Math.min(desc.maxSize, desc.size - pg.start);
    if (logical <= 0) continue;
    const page = desc.compressed === 2 ? decompress(b, from, from + csize, desc.maxSize) : b.subarray(from, from + logical);
    out.set(page.subarray(0, logical), pg.start);
  }
  return out;
}
