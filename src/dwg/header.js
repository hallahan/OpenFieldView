// Header variables section (ODA DWG spec ch. 9), R2013/R2018 (AC1027, AC1032) path. Three streams like
// objects: numbers, strings (string stream) and handles (after the bit size the section stores).
// readHeader + writeHeader give back the stored section bit for bit (test/codec.test.js).

import { BitReader, stringStream } from './bits.js';
import { BitWriter } from './bitwriter.js';
import { crc8 } from './crc.js';
import { readSchema, writeSchema } from './schema.js';

const SENTINEL = [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F];
const END_SENTINEL = [0x30, 0x84, 0xE0, 0xDC, 0x02, 0x21, 0xC7, 0x56, 0xA0, 0x83, 0x97, 0x47, 0xB1, 0x92, 0xCC, 0xA0];

const B = (...names) => names.map((n) => ['B', n]);
const BS = (...names) => names.map((n) => ['BS', n]);
const BD = (...names) => names.map((n) => ['BD', n]);
const BL = (...names) => names.map((n) => ['BL', n]);
const P3 = (...names) => names.map((n) => ['3BD', n]);
const H = (...names) => names.map((n) => ['H', n]);
const v = (n) => (o, ctx) => ctx.ver >= n;

const UCS = (s) => [
  ...P3(`${s}INSBASE`, `${s}EXTMIN`, `${s}EXTMAX`), ['2RD', `${s}LIMMIN`], ['2RD', `${s}LIMMAX`], ['BD', `${s}ELEVATION`],
  ...P3(`${s}UCSORG`, `${s}UCSXDIR`, `${s}UCSYDIR`), ['H', `${s}UCSNAME`], ['H', `${s}UCSORTHOREF`], ['BS', `${s}UCSORTHOVIEW`],
  ['H', `${s}UCSBASE`], ...P3(`${s}UCSORGTOP`, `${s}UCSORGBOTTOM`, `${s}UCSORGLEFT`, `${s}UCSORGRIGHT`, `${s}UCSORGFRONT`, `${s}UCSORGBACK`),
];

export const HEADER = [
  ['BLL', 'REQUIREDVERSIONS'],
  ...BD('unk1', 'unk2', 'unk3', 'unk4'), ['TV', 'unkS1'], ['TV', 'unkS2'], ['TV', 'unkS3'], ['TV', 'unkS4'], ...BL('unkL1', 'unkL2'),
  ...B('DIMASO', 'DIMSHO', 'PLINEGEN', 'ORTHOMODE', 'REGENMODE', 'FILLMODE', 'QTEXTMODE', 'PSLTSCALE', 'LIMCHECK', 'unkB1',
    'USRTIMER', 'SKPOLY', 'ANGDIR', 'SPLFRAME', 'MIRRTEXT', 'WORLDVIEW', 'TILEMODE', 'PLIMCHECK', 'VISRETAIN', 'DISPSILH', 'PELLIPSE'),
  ...BS('PROXYGRAPHICS', 'TREEDEPTH', 'LUNITS', 'LUPREC', 'AUNITS', 'AUPREC', 'ATTMODE', 'PDMODE'), ...BL('unkL3', 'unkL4', 'unkL5'),
  ...BS('USERI1', 'USERI2', 'USERI3', 'USERI4', 'USERI5', 'SPLINESEGS', 'SURFU', 'SURFV', 'SURFTYPE', 'SURFTAB1', 'SURFTAB2',
    'SPLINETYPE', 'SHADEDGE', 'SHADEDIF', 'UNITMODE', 'MAXACTVP', 'ISOLINES', 'CMLJUST', 'TEXTQLTY'),
  ...BD('LTSCALE', 'TEXTSIZE', 'TRACEWID', 'SKETCHINC', 'FILLETRAD', 'THICKNESS', 'ANGBASE', 'PDSIZE', 'PLINEWID',
    'USERR1', 'USERR2', 'USERR3', 'USERR4', 'USERR5', 'CHAMFERA', 'CHAMFERB', 'CHAMFERC', 'CHAMFERD', 'FACETRES', 'CMLSCALE', 'CELTSCALE'),
  ...BL('TDCREATE_D', 'TDCREATE_MS', 'TDUPDATE_D', 'TDUPDATE_MS', 'unkL6', 'unkL7', 'unkL8', 'TDINDWG_D', 'TDINDWG_MS', 'TDUSRTIMER_D', 'TDUSRTIMER_MS'),
  ['CMC', 'CECOLOR'],
  { custom: { // HANDSEED is a plain handle in the main stream, not in the handle stream
    read(ctx, o) { const h = ctx.r.H(); o.HANDSEED = h.value; },
    write(ctx, o) { ctx.w.H(0, o.HANDSEED); },
  } },
  ...H('CLAYER', 'TEXTSTYLE', 'CELTYPE', 'CMATERIAL', 'DIMSTYLE', 'CMLSTYLE'), ['BD', 'PSVPSCALE'],
  ...UCS('P'), ...UCS('M'),
  ['TV', 'DIMPOST'], ['TV', 'DIMAPOST'],
  ...BD('DIMSCALE', 'DIMASZ', 'DIMEXO', 'DIMDLI', 'DIMEXE', 'DIMRND', 'DIMDLE', 'DIMTP', 'DIMTM', 'DIMFXL', 'DIMJOGANG'),
  ['BS', 'DIMTFILL'], ['CMC', 'DIMTFILLCLR'],
  ...B('DIMTOL', 'DIMLIM', 'DIMTIH', 'DIMTOH', 'DIMSE1', 'DIMSE2'), ...BS('DIMTAD', 'DIMZIN', 'DIMAZIN', 'DIMARCSYM'),
  ...BD('DIMTXT', 'DIMCEN', 'DIMTSZ', 'DIMALTF', 'DIMLFAC', 'DIMTVP', 'DIMTFAC', 'DIMGAP', 'DIMALTRND'),
  ['B', 'DIMALT'], ['BS', 'DIMALTD'], ...B('DIMTOFL', 'DIMSAH', 'DIMTIX', 'DIMSOXD'),
  ['CMC', 'DIMCLRD'], ['CMC', 'DIMCLRE'], ['CMC', 'DIMCLRT'],
  ...BS('DIMADEC', 'DIMDEC', 'DIMTDEC', 'DIMALTU', 'DIMALTTD', 'DIMAUNIT', 'DIMFRAC', 'DIMLUNIT', 'DIMDSEP', 'DIMTMOVE', 'DIMJUST'),
  ...B('DIMSD1', 'DIMSD2'), ...BS('DIMTOLJ', 'DIMTZIN', 'DIMALTZ', 'DIMALTTZ'), ['B', 'DIMUPT'], ['BS', 'DIMATFIT'], ['B', 'DIMFXLON'],
  ['B', 'DIMTXTDIRECTION'], ['BD', 'DIMALTMZF'], ['TV', 'DIMALTMZS'], ['BD', 'DIMMZF'], ['TV', 'DIMMZS'],
  ...H('DIMTXSTY', 'DIMLDRBLK', 'DIMBLK', 'DIMBLK1', 'DIMBLK2', 'DIMLTYPE', 'DIMLTEX1', 'DIMLTEX2'), ...BS('DIMLWD', 'DIMLWE'),
  ...H('BLOCK_CONTROL', 'LAYER_CONTROL', 'STYLE_CONTROL', 'LTYPE_CONTROL', 'VIEW_CONTROL', 'UCS_CONTROL', 'VPORT_CONTROL',
    'APPID_CONTROL', 'DIMSTYLE_CONTROL', 'DICT_GROUP', 'DICT_MLINESTYLE', 'DICT_NAMED_OBJECTS'),
  ...BS('TSTACKALIGN', 'TSTACKSIZE'), ['TV', 'HYPERLINKBASE'], ['TV', 'STYLESHEET'],
  ...H('DICT_LAYOUTS', 'DICT_PLOTSETTINGS', 'DICT_PLOTSTYLES', 'DICT_MATERIALS', 'DICT_COLORS', 'DICT_VISUALSTYLE'),
  { if: v(27), then: [['H', 'unkH1']] },
  ['BL', 'FLAGS'], ...BS('INSUNITS', 'CEPSNTYPE'), { if: (o) => o.CEPSNTYPE === 3, then: [['H', 'CPSNID']] },
  ['TV', 'FINGERPRINTGUID'], ['TV', 'VERSIONGUID'],
  ...['SORTENTS', 'INDEXCTL', 'HIDETEXT', 'XCLIPFRAME', 'DIMASSOC', 'HALOGAP'].map((n) => ['RC', n]),
  ...BS('OBSCUREDCOLOR', 'INTERSECTIONCOLOR'), ['RC', 'OBSCUREDLTYPE'], ['RC', 'INTERSECTIONDISPLAY'], ['TV', 'PROJECTNAME'],
  ...H('PAPER_SPACE', 'MODEL_SPACE', 'BYLAYER', 'BYBLOCK', 'CONTINUOUS'),
  ['B', 'CAMERADISPLAY'], ...BL('unkL9', 'unkL10'), ...BD('unkD5', 'STEPSPERSEC', 'STEPSIZE', 'DWFPREC3D', 'LENSLENGTH', 'CAMERAHEIGHT'),
  ['RC', 'SOLIDHIST'], ['RC', 'SHOWHIST'], ...BD('PSOLWIDTH', 'PSOLHEIGHT', 'LOFTANG1', 'LOFTANG2', 'LOFTMAG1', 'LOFTMAG2'),
  ['BS', 'LOFTPARAM'], ['RC', 'LOFTNORMALS'], ...BD('LATITUDE', 'LONGITUDE', 'NORTHDIRECTION'), ['BL', 'TIMEZONE'],
  ...['LIGHTGLYPHDISPLAY', 'TILEMODELIGHTSYNCH', 'DWFFRAME', 'DGNFRAME'].map((n) => ['RC', n]), ['B', 'unkB2'],
  ['CMC', 'INTERFERECOLOR'], ...H('INTERFEREOBJVS', 'INTERFEREVPVS', 'DRAGVS'), ['RC', 'CSHADOW'], ['BD', 'unkD6'],
  { custom: { // whatever follows in the string stream; the rest of the handle stream is kept as raw bits (pad)
    read(ctx, o) {
      o.tailStrings = []; while (ctx.s.left() >= 2) { const n = ctx.s.BS(); let t = ''; for (let i = 0; i < n; i++) t += String.fromCharCode(ctx.s.RSu()); o.tailStrings.push(t); }
    },
    write(ctx, o) {
      for (const t of o.tailStrings || []) { ctx.sw.BS(t.length); for (let i = 0; i < t.length; i++) ctx.sw.RS(t.charCodeAt(i)); }
    },
  } },
];

/** Decode AcDb:Header. Returns { vars, left: {main,str,handles}, pad } . */
export function readHeader(sec, ver) {
  const d = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
  const size = d.getUint32(16, true);
  const p = 24; // R2010+ (maintenance > 3) and R2018: RL size, RL high size, then data
  const bits = d.getUint32(p, true);
  const start = (p + 4) * 8, endbit = p * 8 + bits;
  const ss = stringStream(sec, endbit, start);
  const r = new BitReader(sec, { start, end: ss ? ss.start : endbit - 1, version: ver });
  const s = new BitReader(sec, { start: ss ? ss.start : 0, end: ss ? ss.end : 0, version: ver });
  const h = new BitReader(sec, { start: endbit, end: (p + size) * 8, version: ver });
  const ctx = { r, s, h, ver, ref: 0 };
  const vars = readSchema(HEADER, ctx, {});
  const pad = []; while (h.left() > 0) pad.push(h.B());
  return { vars, left: { main: r.left(), str: s.left(), handles: h.left() }, pad, size };
}

/** Encode AcDb:Header from vars (as returned by readHeader, possibly edited). */
export function writeHeader(vars, ver, { pad = [] } = {}) {
  const w = new BitWriter(4096), sw = new BitWriter(2048), hw = new BitWriter(1024);
  writeSchema(HEADER, { w, sw, hw, ver }, vars);
  // [main][strings][string size][flag], then handles; the RL bit size counts from the RL itself
  w.copyBits(sw.buf, 0, sw.pos);
  const n = sw.pos;
  if (n < 0x8000) w.RS(n); else { w.RS(n >>> 15); w.RS((n & 0x7FFF) | 0x8000); }
  w.B(1);
  const endbit = 32 + w.pos;
  w.copyBits(hw.buf, 0, hw.pos);
  for (const b of pad) w.B(b);
  const body = w.result();
  const size = 4 + body.length;
  const out = new Uint8Array(16 + 8 + size + 2 + 16);
  out.set(SENTINEL, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(16, size, true); dv.setUint32(20, 0, true); dv.setUint32(24, endbit, true);
  out.set(body, 28);
  const crc = crc8(0xC0C1, out, 16, 24 + size);
  dv.setUint16(24 + size, crc, true);
  out.set(END_SENTINEL, 24 + size + 2);
  return out;
}
