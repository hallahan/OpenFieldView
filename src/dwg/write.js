// DWG writer for the R2004 family. It keeps every section of the source file and rebuilds
// AcDb:AcDbObjects and AcDb:Handles, so objects can be replaced, added or removed while every
// undecoded object (all AECC data included) is carried over byte for byte.

import { compress } from './lz.js';
import { crc8, crc32, pageChecksum, magicSequence } from './crc.js';
import { MS, MCu, MC } from './bitwriter.js';

const MAGIC = magicSequence(0x100);
const PAGE_DATA = 0x4163043B, PAGE_MAP = 0x41630E3B, SECTION_MAP = 0x4163003B;

class Bytes {
  constructor(n = 1 << 16) { this.buf = new Uint8Array(n); this.pos = 0; }
  ensure(n) { if (this.pos + n > this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, this.pos + n)); b.set(this.buf); this.buf = b; } }
  raw(a) { this.ensure(a.length); this.buf.set(a, this.pos); this.pos += a.length; }
  RC(v) { this.ensure(1); this.buf[this.pos++] = v & 0xFF; }
  RL(v) { v >>>= 0; this.RC(v); this.RC(v >>> 8); this.RC(v >>> 16); this.RC(v >>> 24); }
  RLL(v) { this.RL(v % 4294967296); this.RL(Math.floor(v / 4294967296)); }
  bytes() { return this.buf.slice(0, this.pos); }
}

/** The stored bytes of an object exactly as in the source: MS size, MC handle-stream size, data, CRC. */
export function objectBytes(o) {
  const end = o.bits.objEnd / 8 + 2;
  return o.buf.slice(o.offset, end);
}

/** Frame new object data (bit length dataBits of `body`, handle stream size hsizeBits) as stored bytes. */
export function frameBytes(body, hsizeBits) {
  const head = [...MS(body.length), ...MCu(hsizeBits)];
  const all = new Uint8Array(head.length + body.length + 2);
  all.set(head); all.set(body, head.length);
  const c = crc8(0xC0C1, all, 0, head.length + body.length);
  all[all.length - 2] = c & 0xFF; all[all.length - 1] = c >> 8;
  return all;
}

/** ch. 23 object map. */
export function objectMap(entries) {
  const out = new Bytes(entries.length * 8 + 64);
  let i = 0;
  for (;;) {
    const page = [];
    const start = i;
    let lastH = 0, lastLoc = 0;
    while (i < entries.length && page.length < 2020) {
      const [h, loc] = entries[i];
      page.push(...MCu(h - lastH), ...MC(loc - lastLoc));
      lastH = h; lastLoc = loc; i++;
    }
    const size = page.length + 2;
    const chunk = new Uint8Array(size);
    chunk[0] = size >> 8; chunk[1] = size & 0xFF; chunk.set(page, 2);
    const c = crc8(0xC0C1, chunk);
    out.raw(chunk); out.RC(c >> 8); out.RC(c & 0xFF);
    if (start === i) break;
  }
  return out.bytes();
}

/**
 * writeDwg(dwg, { replace: Map(handle → stored bytes), add: [{handle, bytes}], remove: Set(handle) })
 * Objects keep their original order; added ones go at the end.
 */
export function writeDwg(dwg, { replace = new Map(), add = [], remove = new Set(), sections: override = {} } = {}) {
  const src = dwg.container;
  const objs = new Bytes(src.sections['AcDb:AcDbObjects'].length + 1024);
  objs.RL(0x0DCA);
  const entries = [];
  const ordered = [...dwg.objects.values()].sort((a, b) => a.offset - b.offset);
  for (const o of ordered) {
    if (remove.has(o.handle)) continue;
    entries.push([o.handle, objs.pos]);
    objs.raw(replace.get(o.handle) || objectBytes(o));
  }
  for (const a of add) { entries.push([a.handle, objs.pos]); objs.raw(a.bytes); }
  entries.sort((a, b) => a[0] - b[0]);
  const sections = { ...src.sections, 'AcDb:AcDbObjects': objs.bytes(), 'AcDb:Handles': objectMap(entries), ...override };
  return layout(dwg, sections);
}

function layout(dwg, sections) {
  const src = dwg.container;
  const out = new Bytes(1 << 20);
  out.raw(new Uint8Array(0x100));
  // AutoCAD pads every page to 32 bytes with the magic sequence from its start (29 23 BE 84 ...)
  const pad32 = () => { let k = 0; while (out.pos % 0x20) out.RC(MAGIC[k++]); };
  const pages = [];
  const descs = [];
  let pageId = 0;
  const firstPageOf = {};
  // stream order: the order the source file stored its pages in
  const streamOrder = [];
  const byNum = new Map();
  for (const d of src.descriptors) for (const p of d.pages) byNum.set(p.num, d);
  for (const p of src.pageList) { const d = byNum.get(p.num); if (d && !streamOrder.includes(d)) streamOrder.push(d); }
  for (const d of src.descriptors) if (d.name && !streamOrder.includes(d)) streamOrder.push(d);
  for (const d of streamOrder) {
    const data = sections[d.name];
    const nd = { ...d, size: data.length, pages: [] };
    for (let start = 0; start < Math.max(1, data.length); start += d.maxSize) {
      const full = new Uint8Array(d.maxSize);
      full.set(data.subarray(start, Math.min(data.length, start + d.maxSize)));
      const payload = d.compressed === 2 ? compress(full) : full;
      const addr = out.pos;
      const pageSize = (32 + payload.length + 0x1F) & ~0x1F;
      const dataSum = pageChecksum(0, payload);
      const h = new Bytes(32);
      // 0x0C is the page's size on disk (header + data, 32-byte aligned), as AutoCAD writes it
      h.RL(PAGE_DATA); h.RL(d.id); h.RL(payload.length); h.RL(pageSize); h.RLL(start); h.RL(0); h.RL(dataSum);
      const hb = h.bytes();
      const hs = pageChecksum(dataSum, hb);
      hb[24] = hs & 0xFF; hb[25] = (hs >>> 8) & 0xFF; hb[26] = (hs >>> 16) & 0xFF; hb[27] = hs >>> 24;
      const mask = (0x4164536B ^ addr) >>> 0;
      for (let k = 0; k < 32; k += 4) {
        const v = (hb[k] | (hb[k + 1] << 8) | (hb[k + 2] << 16) | (hb[k + 3] << 24)) ^ mask;
        hb[k] = v & 0xFF; hb[k + 1] = (v >>> 8) & 0xFF; hb[k + 2] = (v >>> 16) & 0xFF; hb[k + 3] = v >>> 24;
      }
      out.raw(hb); out.raw(payload); pad32();
      const pid = ++pageId;
      if (!(d.name in firstPageOf)) firstPageOf[d.name] = addr;
      pages.push({ id: pid, size: out.pos - addr });
      nd.pages.push({ num: pid, dataSize: payload.length, start });
      if (!data.length) break;
    }
    descs.push(nd);
  }
  const sectionMapId = pageId + 1, pageMapId = pageId + 2;
  // section map in the source's order (ids are the source's)
  const sm = new Bytes(8192);
  const all = src.descriptors.map((d) => descs.find((x) => x.name === d.name && d.name) || { ...d, size: 0, pages: [] });
  sm.RL(all.length); sm.RL(src.smHeader.x02); sm.RL(src.smHeader.maxDecompSize); sm.RL(src.smHeader.x00); sm.RL(all.length);
  for (const d of all) {
    sm.RLL(d.size); sm.RL(d.pages.length); sm.RL(d.maxSize); sm.RL(d.unknown); sm.RL(d.compressed); sm.RL(d.id); sm.RL(d.encrypted);
    const nm = new Uint8Array(64); for (let i = 0; i < d.name.length; i++) nm[i] = d.name.charCodeAt(i); sm.raw(nm);
    for (const p of d.pages) { sm.RL(p.num); sm.RL(p.dataSize); sm.RLL(p.start); }
  }
  const smAddr = out.pos;
  out.raw(systemPage(SECTION_MAP, sm.bytes()));
  pad32();
  pages.push({ id: sectionMapId, size: out.pos - smAddr });
  const pmAddr = out.pos;
  const pmEntries = (pmSize) => { const pm = new Bytes(pages.length * 8 + 16); for (const p of pages) { pm.RL(p.id); pm.RL(p.size); } pm.RL(pageMapId); pm.RL(pmSize); return pm.bytes(); };
  let pmSize = 0x20, pm;
  for (let k = 0; k < 8; k++) { pm = systemPage(PAGE_MAP, pmEntries(pmSize)); const s = (pm.length + 0x1F) & ~0x1F; if (s <= pmSize) break; pmSize = s; }
  const padded = new Uint8Array(pmSize); padded.set(pm); out.raw(padded);
  const secondAt = out.pos;

  const f = new Bytes(0x6C);
  f.raw([...'AcFssFcAJMB'].map((c) => c.charCodeAt(0))); f.RC(0);
  f.RL(0); f.RL(0x6C); f.RL(0x04);
  f.RL(0); f.RL(0); f.RL(0); f.RL(1);
  f.RL(pageMapId); f.RLL(pmAddr + pmSize - 0x100); f.RLL(secondAt);
  f.RL(0); f.RL(pages.length + 1); // gap amount, section page amount (pages in the page map, itself included)
  f.RL(0x20); f.RL(0x80); f.RL(0x40);
  f.RL(pageMapId); f.RLL(pmAddr - 0x100); f.RL(sectionMapId); f.RL(pageMapId); f.RL(0); f.RL(0);
  const plain = f.bytes();
  const c = crc32(plain);
  plain[0x68] = c & 0xFF; plain[0x69] = (c >>> 8) & 0xFF; plain[0x6A] = (c >>> 16) & 0xFF; plain[0x6B] = c >>> 24;
  const enc = plain.map((b, i) => b ^ MAGIC[i]);
  out.raw(enc);
  const bytes = out.bytes();
  // file header: the source's first 0x80 bytes with the page addresses it names updated
  const head = bytes;
  head.set(dwg.container.raw0x80, 0);
  const put = (at, v) => { head[at] = v & 0xFF; head[at + 1] = (v >>> 8) & 0xFF; head[at + 2] = (v >>> 16) & 0xFF; head[at + 3] = v >>> 24; };
  if (firstPageOf['AcDb:Preview'] !== undefined) put(0x0D, firstPageOf['AcDb:Preview'] + 0x20);
  if (firstPageOf['AcDb:SummaryInfo'] !== undefined) put(0x20, firstPageOf['AcDb:SummaryInfo'] + 0x20);
  put(0x24, firstPageOf['AcDb:VBAProject'] !== undefined ? firstPageOf['AcDb:VBAProject'] + 0x20 : 0);
  head.set(enc, 0x80);
  head.set(MAGIC.subarray(0xEC, 0x100), 0xEC);
  return bytes;
}

/** 4.3 system page: header (type, sizes, compression 2, checksum), data, then a zeroed header copy. */
function systemPage(type, data) {
  const z = compress(data);
  const h = new Bytes(0x14);
  h.RL(type); h.RL(data.length); h.RL(z.length); h.RL(2); h.RL(0);
  const hb = h.bytes();
  const sum = pageChecksum(pageChecksum(0, hb), z);
  hb[16] = sum & 0xFF; hb[17] = (sum >>> 8) & 0xFF; hb[18] = (sum >>> 16) & 0xFF; hb[19] = sum >>> 24;
  const o = new Bytes(z.length + 0x28);
  o.raw(hb); o.raw(z);
  o.RL(type); o.RL(0); o.RL(0); o.RL(2); o.RL(0);
  return o.bytes();
}
