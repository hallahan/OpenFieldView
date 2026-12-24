// An AutoCAD shape file, written from scratch: the marks of the library's
// line styles (a fence's crosses, a guardrail's posts, a tree line's
// scallops) as shapes a CAD linetype can carry. `shpSource` is the file
// as AutoCAD's own COMPILE command reads it (.shp), `compileShx` the same
// shapes compiled (.shx), in the layout of an "AutoCAD-86 shapes 1.0" file:
// its header line, the lowest and highest shape numbers and the count, each
// shape's number and length, then each shape's name and bytes.

import type { Prim } from '../ofl/model.ts';

/**
 * A shape's vectors are whole numbers. Each shape begins by dividing by this,
 * so one unit of the shape at scale 1 is a millimeter of the line style and
 * a vector's step is a fiftieth of that.
 */
export const DIVISOR = 50;

export interface Shape {
  /** 1 to 255. */
  number: number;
  /** Capital letters, digits and underscores. */
  name: string;
  /** The shape's codes, ending in 0. Each is a byte: a negative one is that byte's two's complement. */
  bytes: number[];
}

/** The longest step one vector can take. */
const MOST = 127;

/** A shape's codes for lines and arcs given in millimeters, x along the line and y to its left. */
export function shapeBytes(prims: Prim[]): number[] {
  const out: number[] = [3, DIVISOR];
  let [px, py] = [0, 0];
  let down = true;
  // A half rounds away from zero, so a mark that is the same on both sides of the line stays so.
  // Zero is zero, not the negative zero a rounded small negative number is.
  const unit = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * DIVISOR) || 0;
  const pen = (want: boolean) => {
    if (down !== want) out.push(want ? 1 : 2);
    down = want;
  };
  /** Go to a place in a straight line, in steps a vector can take. */
  const to = (x: number, y: number) => {
    const [tx, ty] = [unit(x), unit(y)];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(tx - px), Math.abs(ty - py)) / MOST));
    const [fx, fy] = [px, py];
    for (let i = 1; i <= steps; i++) {
      const [nx, ny] = [Math.round(fx + ((tx - fx) * i) / steps), Math.round(fy + ((ty - fy) * i) / steps)];
      if (nx !== px || ny !== py) out.push(8, nx - px || 0, ny - py || 0);
      [px, py] = [nx, ny];
    }
  };
  /** Lift the pen to get to where a stroke begins, unless it is there already. */
  const start = (x: number, y: number) => {
    if (unit(x) !== px || unit(y) !== py) {
      pen(false);
      to(x, y);
    }
    pen(true);
  };
  for (const p of prims) {
    if (p.kind === 'line') {
      start(p.x1, p.y1);
      to(p.x2, p.y2);
    } else if (p.kind === 'arc') {
      const at = (deg: number): [number, number] => [p.x + p.radius * Math.cos((deg * Math.PI) / 180), p.y + p.radius * Math.sin((deg * Math.PI) / 180)];
      const sweep = Math.max(-360, Math.min(360, p.delta));
      // Pieces of half a turn at most, and short enough for one vector each.
      const chordMost = (2 * Math.asin(Math.min(1, MOST / (2 * p.radius * DIVISOR))) * 180) / Math.PI;
      const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / Math.min(180, chordMost)));
      start(...at(p.start));
      for (let i = 1; i <= pieces; i++) {
        const [x, y] = at(p.start + (sweep * i) / pieces);
        const [tx, ty] = [unit(x), unit(y)];
        // The bulge is 127 for a half circle: twice the arc's height over its chord. Counterclockwise is positive.
        const bulge = Math.max(-MOST, Math.min(MOST, Math.round(MOST * Math.tan((sweep / pieces / 4) * (Math.PI / 180)))));
        if (tx !== px || ty !== py) out.push(12, tx - px || 0, ty - py || 0, bulge);
        [px, py] = [tx, ty];
      }
    }
  }
  out.push(4, DIVISOR, 0);
  return out;
}

/** The shapes as a .shp file, which AutoCAD's COMPILE command turns into the .shx. */
export function shpSource(shapes: Shape[], about: string[]): string {
  const lines = about.map((l) => `;; ${l}`.trimEnd());
  for (const s of shapes) {
    lines.push(`*${s.number},${s.bytes.length},${s.name}`);
    // A line of a .shp file holds 128 characters at most.
    let line = '';
    s.bytes.forEach((b, i) => {
      const next = `${b}${i < s.bytes.length - 1 ? ',' : ''}`;
      if (line.length + next.length > 120) {
        lines.push(line);
        line = '';
      }
      line += next;
    });
    lines.push(line);
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The shapes compiled, as the bytes of a .shx file. */
export function compileShx(shapes: Shape[]): Uint8Array {
  const sorted = [...shapes].sort((a, b) => a.number - b.number);
  const out: number[] = [...'AutoCAD-86 shapes 1.0\r\n\x1a'].map((c) => c.charCodeAt(0));
  const word = (v: number) => out.push(v & 0xff, (v >> 8) & 0xff);
  word(sorted[0]?.number ?? 0);
  word(sorted.at(-1)?.number ?? 0);
  word(sorted.length);
  for (const s of sorted) {
    word(s.number);
    word(s.name.length + 1 + s.bytes.length);
  }
  for (const s of sorted) {
    for (const c of s.name) out.push(c.charCodeAt(0));
    out.push(0);
    for (const b of s.bytes) out.push(b & 0xff);
  }
  out.push(...'EOF'.split('').map((c) => c.charCodeAt(0)));
  return Uint8Array.from(out);
}

/** A compiled shape file read back: each shape's number, name and bytes as signed codes. */
export function readShx(file: Uint8Array): Shape[] {
  const head = 'AutoCAD-86 shapes 1.0\r\n\x1a';
  if (String.fromCharCode(...file.slice(0, head.length)) !== head) throw new Error('Not a shape file.');
  const word = (at: number) => file[at] | (file[at + 1] << 8);
  const count = word(head.length + 4);
  let at = head.length + 6 + count * 4;
  const shapes: Shape[] = [];
  for (let i = 0; i < count; i++) {
    const number = word(head.length + 6 + i * 4);
    const length = word(head.length + 8 + i * 4);
    const body = file.slice(at, at + length);
    const end = body.indexOf(0);
    shapes.push({ number, name: String.fromCharCode(...body.slice(0, end)), bytes: [...body.slice(end + 1)].map((b) => (b > 127 ? b - 256 : b)) });
    at += length;
  }
  return shapes;
}

/**
 * A shape's codes run back into the lines it draws, in millimeters: what a
 * CAD program would draw from them. Arcs come back as their chords' ends and
 * their bulges.
 */
export function traceShape(bytes: number[]): { from: [number, number]; to: [number, number]; bulge: number }[] {
  const out: { from: [number, number]; to: [number, number]; bulge: number }[] = [];
  let [x, y] = [0, 0];
  let scale = 1;
  let down = true;
  for (let i = 0; i < bytes.length; ) {
    const code = bytes[i++];
    if (code === 0) break;
    else if (code === 1) down = true;
    else if (code === 2) down = false;
    else if (code === 3) scale /= bytes[i++];
    else if (code === 4) scale *= bytes[i++];
    else if (code === 8 || code === 12) {
      const [nx, ny] = [x + bytes[i] * scale, y + bytes[i + 1] * scale];
      const bulge = code === 12 ? bytes[i + 2] / MOST : 0;
      i += code === 12 ? 3 : 2;
      if (down) out.push({ from: [x, y], to: [nx, ny], bulge });
      [x, y] = [nx, ny];
    } else throw new Error(`A shape code this file never writes: ${code}.`);
  }
  return out;
}
