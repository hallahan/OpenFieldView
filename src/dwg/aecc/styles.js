// Civil 3D label styles (AECC_LABEL_COLLECTOR_STYLE). Only a few fields are decoded so far; they were
// pinned by controlled saves of the same drawing that change one setting at a time in Civil 3D.
//
//   data:  BS version (1214), BL style id, BL n children, n × BL child id, ... (mostly undecoded)
//          ... ANCHOR, B, BL orientation reference (0 object, 1 view, 2 world coordinate system), ...
//          ... BL -1, BL 2, BL 0, BL 0, BL ?, BL 0, B 0, B dragged-state display (0 as composed, 1 stacked text)
//
// The fields between the header and the orientation reference are not decoded yet, so the reader finds
// it after a fixed bit pattern that occurs exactly once in every label style seen (486 styles in
// sample T, all styles in sample R; see docs/civil3d-dwg-format.md). The dragged-state display is found
// after the first BL -1 that is followed by BL 2; 8 of the 27 point label styles in sample T have no such
// run and report undefined.
// Status: both values Seen (View→WCS changed only that BL, 1→2; As Composed→Stacked Text changed only
// that bit, 0→1); both locators Inferred.

import { dataReader } from '../dwg.js';
import { BitReader } from '../bits.js';

const ANCHOR = '10110010000000000000100';
const ORIENTATION = ['object', 'view', 'world'];
const MINUS_ONE = '00' + '1'.repeat(32);

function bitString(o) {
  const r = new BitReader(o.buf, { start: o.bits.dataStart, end: o.bits.dataEnd });
  let s = '';
  while (r.left() > 0) s += r.B();
  return s;
}

/**
 * Decoded fields of a label style: { name, kind, orientationReference, draggedDisplay }.
 * draggedDisplay is 'as composed' or 'stacked text'. Fields that cannot be located are undefined.
 */
export function readLabelStyle(dwg, handle) {
  const o = dwg.objects.get(handle);
  if (!o || o.type !== 'AECC_LABEL_COLLECTOR_STYLE') return undefined;
  const strings = [];
  try { const s = dataReader(o, dwg.ver).str; while (s.left() > 16) strings.push(s.TU()); } catch { /* partial */ }
  const out = { name: strings[0], kind: strings.at(-1) };
  const bits = bitString(o), at = bits.indexOf(ANCHOR);
  if (at >= 0 && bits.indexOf(ANCHOR, at + 1) < 0) {
    const r = dataReader(o, dwg.ver);
    r.pos = o.bits.dataStart + at + ANCHOR.length;
    r.B();
    out.orientationReference = ORIENTATION[r.BL()];
  }
  for (let i = bits.indexOf(MINUS_ONE); i >= 0; i = bits.indexOf(MINUS_ONE, i + 1)) {
    const r = dataReader(o, dwg.ver);
    r.pos = o.bits.dataStart + i;
    try {
      r.BL();
      if (r.BL() !== 2) continue;
      r.BL(); r.BL(); r.BL(); r.BL(); r.B();
      out.draggedDisplay = r.B() ? 'stacked text' : 'as composed';
      break;
    } catch { break; }
  }
  return out;
}
