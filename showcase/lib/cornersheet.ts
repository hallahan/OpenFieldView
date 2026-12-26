// A sheet for one survey monument, on one page of letter paper: where it is,
// what was found or set there, a sketch to scale, and the marks around it that
// it can be found again from. It has what a California corner record has, but it
// is not that form: it says on its face that it is simulated and was never
// filed, and it has no place for a signature or a seal.

import { Pdf, textWidth, type Font, type Rgb } from '../../src/export/pdf';
import { azimuth, bearing, type Grid } from './geo.ts';

export interface SheetTie {
  name: string;
  what: string;
  at: Grid;
  /** Distances in feet as read on the tape, before the work and after it. */
  before: number;
  after?: number;
  /** The mark was lost in the work. */
  lost?: boolean;
}

export interface CornerSheet {
  /** MONUMENT 19 */
  title: string;
  /** Before the work, or after it. */
  stage: 'Before the work' | 'After the work';
  /** The lines of the block at the top, name and value. */
  facts: [string, string][];
  /** What was found or done, a paragraph each. */
  story: string[];
  at: Grid;
  ties: SheetTie[];
  /** Curbs, medians and centerlines for the sketch. */
  curbs: Grid[][];
  medians: Grid[][];
  centerlines: Grid[][];
  /** Names of streets, with the way they read in degrees counterclockwise from east. */
  streets: { text: string; at: Grid; angle: number }[];
  /** Other monuments that fall in the sketch. */
  others: { name: string; at: Grid }[];
  day: string;
}

const [W, H] = [215.9, 279.4];
const LEFT = 15;
const RIGHT = W - 15;
const BLACK: Rgb = [0, 0, 0];
const GRAY: Rgb = [0.42, 0.42, 0.42];
const RED: Rgb = [0.75, 0.05, 0.05];
const FT = 1200 / 3937;
/** 1 inch to 40 feet: millimeters on paper for a meter on the ground. */
const SCALE = 25.4 / (40 * FT);

function wrap(text: string, font: Font, size: number, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidth(next, font, size) > width) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export async function cornerSheet(o: CornerSheet): Promise<Uint8Array> {
  const pdf = new Pdf(W, H, { title: `${o.title}, ${o.stage.toLowerCase()} (simulated)`, subject: 'Simulated data for the OpenFieldView showcase. Not a corner record. Not filed anywhere.', now: new Date(`${o.day}T18:00:00Z`) });
  const text = (x: number, y: number, s: string, size = 3.1, font: Font = 'Helvetica', color: Rgb = BLACK, align: 'left' | 'center' | 'right' = 'left') => pdf.text(x, y, s, { size, font, color, align });

  // The notice, first and largest.
  pdf.stroke(RED, 0.6);
  pdf.rect(LEFT, H - 26, RIGHT - LEFT, 13).paint('stroke');
  text(W / 2, H - 19, 'SIMULATED. NOT A CORNER RECORD. NOT FILED WITH ANY COUNTY.', 4.6, 'Helvetica-Bold', RED, 'center');
  text(W / 2, H - 23.8, 'Made for the OpenFieldView showcase. No crew measured this and no street work is planned. Do not use it to find, set or rely on any monument.', 2.6, 'Helvetica', RED, 'center');

  text(LEFT, H - 35, o.title.toUpperCase(), 6.4, 'Helvetica-Bold');
  text(RIGHT, H - 35, o.stage.toUpperCase(), 5, 'Helvetica-Bold', BLACK, 'right');
  pdf.stroke(BLACK, 0.35);
  pdf.line([[LEFT, H - 37.5], [RIGHT, H - 37.5]]);
  let y = H - 42.5;
  for (const [k, v] of o.facts) {
    text(LEFT, y, k, 2.7, 'Helvetica', GRAY);
    for (const l of wrap(v, 'Helvetica', 3.1, RIGHT - LEFT - 36)) {
      text(LEFT + 36, y, l);
      y -= 4.4;
    }
  }
  y -= 1.2;
  for (const p of o.story) {
    for (const l of wrap(p, 'Helvetica', 3.1, RIGHT - LEFT)) {
      text(LEFT, y, l);
      y -= 4.2;
    }
    y -= 1.4;
  }

  // The marks around it, from the bottom up, so the sketch gets what is left.
  const after = o.ties.some((t) => t.after !== undefined || t.lost);
  const cols = after ? { name: LEFT + 2, what: LEFT + 20, az: LEFT + 104, before: LEFT + 146, after: LEFT + 164, diff: RIGHT - 2 } : { name: LEFT + 2, what: LEFT + 20, az: LEFT + 134, before: RIGHT - 2, after: 0, diff: 0 };
  const rows = o.ties.map((t) => ({ t, what: wrap(t.what, 'Helvetica', 3.1, cols.az - cols.what - 3) }));
  const high = (lines: number) => 5 + (lines - 1) * 3.9;
  const foot = 22;
  const tableTop = foot + 7 + rows.reduce((a, r) => a + high(r.what.length), 0);
  let ty = tableTop - 4;
  const head = (x: number, s: string, align: 'left' | 'right' = 'left') => text(x, ty, s, 2.6, 'Helvetica-Bold', GRAY, align);
  head(cols.name, 'MARK');
  head(cols.what, 'WHAT AND WHERE');
  head(cols.az, 'BEARING TO IT');
  head(cols.before, after ? 'BEFORE' : 'TAPED, FT', 'right');
  if (after) {
    head(cols.after, 'AFTER', 'right');
    head(cols.diff, 'CHANGE, FT', 'right');
  }
  pdf.stroke(GRAY, 0.15);
  pdf.line([[LEFT, tableTop], [RIGHT, tableTop]]);
  pdf.line([[LEFT, ty - 1.4], [RIGHT, ty - 1.4]]);
  for (const { t, what } of rows) {
    ty -= 5;
    text(cols.name, ty, t.name, 3.1, 'Helvetica-Bold');
    what.forEach((l, i) => text(cols.what, ty - i * 3.9, l));
    text(cols.az, ty, bearing(azimuth(o.at, t.at)));
    text(cols.before, ty, t.before.toFixed(2), 3.1, 'Helvetica', BLACK, 'right');
    const next = ty - (what.length - 1) * 3.9;
    if (after && (t.lost || t.after === undefined)) text(cols.diff, ty, 'lost in the work', 3.1, 'Helvetica', BLACK, 'right');
    else if (after) {
      const d = Number((t.after! - t.before).toFixed(2));
      text(cols.after, ty, t.after!.toFixed(2), 3.1, 'Helvetica', BLACK, 'right');
      text(cols.diff, ty, `${d < 0 ? '-' : d > 0 ? '+' : ''}${Math.abs(d).toFixed(2)}`, 3.1, 'Helvetica', BLACK, 'right');
    }
    ty = next;
  }
  pdf.line([[LEFT, ty - 1.8], [RIGHT, ty - 1.8]]);
  text(LEFT, 14.5, 'Distances are level, on the ground, in US survey feet. Bearings are grid, California Coordinate System of 1983, zone 3.', 2.6, 'Helvetica', GRAY);
  text(LEFT, 11, 'No surveyor signs this sheet and no license number is given, because no survey was made.', 2.6, 'Helvetica', GRAY);

  // The sketch.
  const box = { x: LEFT, y: tableTop + 3, w: RIGHT - LEFT, h: y - 1 - (tableTop + 3) };
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const all = [o.at, ...o.ties.map((t) => t.at)];
  const center: Grid = { n: (Math.min(...all.map((p) => p.n)) + Math.max(...all.map((p) => p.n))) / 2, e: (Math.min(...all.map((p) => p.e)) + Math.max(...all.map((p) => p.e))) / 2 };
  const xy = (p: Grid): [number, number] => [middle.x + (p.e - center.e) * SCALE, middle.y + (p.n - center.n) * SCALE];
  const inBox = ([x, py]: [number, number], margin = 3) => x > box.x + margin && x < box.x + box.w - margin && py > box.y + margin && py < box.y + box.h - margin;
  pdf.clipped(box.x, box.y, box.w, box.h, () => {
    pdf.stroke(BLACK, 0.28);
    for (const l of o.curbs) pdf.line(l.map(xy));
    pdf.stroke(GRAY, 0.2);
    for (const l of o.medians) pdf.line(l.map(xy));
    pdf.stroke(BLACK, 0.15, [6, 1.4, 1.4, 1.4]);
    for (const l of o.centerlines) pdf.line(l.map(xy));
    pdf.stroke(BLACK, 0.18, [1.6, 1.1]);
    for (const t of o.ties) pdf.line([xy(o.at), xy(t.at)]);
    pdf.stroke(BLACK, 0.3);
    pdf.textHalo = 1.1;
    // Each street once, at the first of its places that fits.
    const named = new Set<string>();
    for (const s of o.streets) {
      if (named.has(s.text)) continue;
      const [x, sy] = xy(s.at);
      const half = textWidth(s.text, 'Helvetica', 3.6) / 2;
      const r = (s.angle * Math.PI) / 180;
      if (!inBox([x + half * Math.cos(r), sy + half * Math.sin(r)]) || !inBox([x - half * Math.cos(r), sy - half * Math.sin(r)])) continue;
      named.add(s.text);
      pdf.text(x, sy, s.text, { size: 3.6, angle: s.angle, align: 'center', color: GRAY });
    }
    for (const m of o.others) {
      const [x, my] = xy(m.at);
      if (!inBox([x, my], 6)) continue;
      pdf.fill([1, 1, 1]);
      pdf.arc(x, my, 1).paint('both');
      text(x + 1.8, my + 1.2, m.name, 2.7, 'Helvetica', GRAY);
    }
    for (const t of o.ties) {
      const [a, b] = [xy(o.at), xy(t.at)];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const d = Math.hypot(dx, dy);
      let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angle > 90 || angle <= -90) angle += 180;
      pdf.fill(t.lost ? [1, 1, 1] : BLACK);
      pdf.stroke(BLACK, 0.25);
      pdf.arc(b[0], b[1], 0.75).paint('both');
      const label = (t.after ?? t.before).toFixed(2);
      const r = (angle * Math.PI) / 180;
      pdf.text(a[0] + dx * 0.55 - Math.sin(r) * 0.9, a[1] + dy * 0.55 + Math.cos(r) * 0.9, t.lost ? 'lost' : label, { size: 3, angle, align: 'center' });
      pdf.text(b[0] + (dx / d) * 4.2, b[1] + (dy / d) * 4.2 - 1.1, t.name, { size: 3.3, font: 'Helvetica-Bold', align: 'center' });
    }
    const [mx, my] = xy(o.at);
    pdf.fill([1, 1, 1]);
    pdf.stroke(BLACK, 0.35);
    pdf.arc(mx, my, 1.7).paint('both');
    pdf.fill(BLACK);
    pdf.arc(mx, my, 0.8).paint('both');
    // North, and a scale of 40 feet.
    const n = { x: box.x + box.w - 10, y: box.y + box.h - 22 };
    pdf.fill([1, 1, 1]);
    pdf.rect(n.x - 5, n.y - 3, 15, 25).paint('fill');
    pdf.rect(box.x, box.y, 38, 12).paint('fill');
    pdf.fill(BLACK);
    pdf.stroke(BLACK, 0.4);
    pdf.line([[n.x, n.y], [n.x, n.y + 13]]);
    pdf.path([[n.x, n.y + 15], [n.x - 1.7, n.y + 9.5], [n.x + 1.7, n.y + 9.5]], true).paint('fill');
    text(n.x, n.y + 16, 'N', 3.6, 'Helvetica-Bold', BLACK, 'center');
    const s = { x: box.x + 6, y: box.y + 7 };
    pdf.line([[s.x, s.y + 1.5], [s.x, s.y], [s.x + 25.4, s.y], [s.x + 25.4, s.y + 1.5]]);
    text(s.x, s.y - 3.4, '0', 2.7, 'Helvetica', BLACK, 'center');
    text(s.x + 25.4, s.y - 3.4, '40 FT', 2.7, 'Helvetica', BLACK, 'center');
    pdf.textHalo = 0;
  });
  pdf.stroke(BLACK, 0.35);
  pdf.rect(box.x, box.y, box.w, box.h).paint('stroke');
  return pdf.bytes();
}
