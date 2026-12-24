import { describe, expect, it } from 'vitest';
import { isDgn, isOldDgn, readDgn } from './dgn';
import { writeOle } from './fixtures/ole';
import type { Prim } from './dwg/draw/model.js';

// A design made element by element, the way MicroStation writes one
// (docs/dgn-format.md), in US survey feet with ten thousand units to the meter.

const FOOT = 1200 / 3937;
const UOR = 10_000 * FOOT;
const BY_LEVEL = 0xffffffff;

async function packed(b: Uint8Array): Promise<Uint8Array> {
  const z = new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('deflate') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());
  const out = new Uint8Array(16 + z.length);
  out.set(z, 16);
  return out;
}

interface Look { level?: number; color?: number; weight?: number; style?: number; component?: boolean; name?: string }

/** An element: its header, then `body` written at its offsets, then its name. */
function element(type: number, size: number, body: (v: DataView, b: Uint8Array) => void, look: Look = {}): Uint8Array {
  const name = look.name === undefined ? 0 : 12 + 4 + look.name.length + (look.name.length % 2);
  const b = new Uint8Array(4 + size + name);
  const v = new DataView(b.buffer, 4);
  v.setUint16(0, type, true);
  v.setUint16(2, look.component ? 0x4000 : 0, true);
  v.setUint32(4, (size + name) / 2, true);
  v.setUint32(8, size / 2, true);
  v.setUint32(12, look.level ?? 0, true);
  if (size >= 104) {
    v.setUint32(44, look.style ?? 0, true);
    v.setUint32(48, look.weight ?? BY_LEVEL, true);
    v.setUint32(52, look.color ?? BY_LEVEL, true);
  }
  body(v, b.subarray(4));
  if (look.name !== undefined) {
    b[4 + size] = name / 2 - 1;
    v.setUint16(size + 2, 0x56d2, true);
    v.setUint32(size + 4, 1, true);
    v.setUint32(size + 8, 4 + look.name.length, true);
    b.set([0xff, 0xfe, 1, 0], 4 + size + 12);
    b.set([...look.name].map((c) => c.charCodeAt(0)), 4 + size + 16);
  }
  return b;
}
const joined = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
  return out;
};
const xy = (v: DataView, o: number, ps: [number, number][]) => ps.forEach(([x, y], i) => (v.setFloat64(o + i * 16, x * UOR, true), v.setFloat64(o + i * 16 + 8, y * UOR, true)));

const line = (a: [number, number], b: [number, number], look?: Look) => element(3, 136, (v) => xy(v, 104, [a, b]), look);
const string = (type: number, ps: [number, number][], look?: Look) => element(type, 112 + ps.length * 16, (v) => (v.setUint32(104, ps.length, true), xy(v, 112, ps)), look);
const arc = (c: [number, number], r: number, start: number, sweep: number, look?: Look) =>
  element(16, 160, (v) => ([start, sweep, r * UOR, r * UOR, 0].forEach((n, i) => v.setFloat64(104 + i * 8, n, true)), xy(v, 144, [c])), look);
/** A dimension of text 2 high, with everything else about it in proportion. */
const dimension = (kind: number, ps: [number, number][], o: { offset?: number; turn?: number; flip?: boolean; style?: number; decimals?: number; clockwise?: boolean; label?: string } = {}, look?: Look) => {
  const label = o.label === undefined ? 0 : 16 + o.label.length + (o.label.length % 2);
  const size = 304 + ps.length * 48;
  const b = element(33, size + label, (v, b) => {
    v.setUint32(8, size / 2, true);
    b[133] = kind;
    b[135] = ps.length;
    b[138] = o.clockwise ? 0x10 : 0;
    b[185] = o.decimals ?? 0;
    for (const [at, n] of [[160, 2], [192, 1], [200, 1], [208, 1], [224, 4], [232, 1.6], [240, 0.8]]) v.setFloat64(at, n * UOR, true);
    v.setUint32(264, 0x2018 | (o.style ?? 0), true);
    const [c, s, f] = [Math.cos(o.turn ?? 0), Math.sin(o.turn ?? 0), o.flip ? -1 : 1];
    [c, -s * f, s, c * f].forEach((n, i) => v.setFloat64(272 + i * 8, n, true));
    ps.forEach((p, i) => xy(v, 304 + i * 48, [p]));
    // Along an arc the offset is kept with the second point.
    v.setFloat64(304 + (kind === 8 ? 48 : 0) + 24, (o.offset ?? 0) * UOR, true);
    if (!label) return;
    b[size] = label / 2 - 1;
    v.setUint16(size + 2, 0x56d2, true);
    v.setUint32(size + 4, 19, true);
    v.setUint32(size + 8, 4 + o.label!.length, true);
    b.set([0xff, 0xfe, 1, 0, ...[...o.label!].map((c) => c.charCodeAt(0))], size + 12);
  }, look);
  return b;
};
const words = (at: [number, number], size: number, text: string, look?: Look) =>
  element(17, 170 + text.length + (text.length % 2), (v, b) => {
    v.setUint16(110, text.length, true);
    v.setFloat64(136, size * UOR, true);
    xy(v, 152, [at]);
    b.set([...text].map((c) => c.charCodeAt(0)), 170);
  }, look);

/** The level table: one level a line, with a color, weight and style for what is drawn by level. */
const levels = (list: { id: number; name: string; color: number; weight: number }[]) => [
  element(96, 48, () => {}, { level: 1 }),
  ...list.map((l) => element(95, 64, (v) => [l.id, 0, 0, 0, 0, l.weight, l.color].forEach((n, i) => v.setUint32(32 + i * 4, n, true)), { level: 1, name: l.name })),
];
const colors = () => element(5, 36 + 768, (_, b) => b.set([255, 255, 255, 200, 30, 20, 10, 90, 160], 36), { level: 1 });

async function design(graphics: Uint8Array[], table: Uint8Array[] = []): Promise<Uint8Array> {
  const header = new Uint8Array(4100 + 248);
  const v = new DataView(header.buffer, 4100);
  v.setUint16(0, 66, true);
  v.setUint32(52, 0x40, true);
  v.setFloat64(80, 3937, true);
  v.setFloat64(88, 1200, true);
  v.setFloat64(224, 10_000, true);
  v.setFloat64(232, 1, true);
  v.setFloat64(240, 1, true);
  return writeOle({
    '/Dgn~H': new Uint8Array(40),
    '/Dgn^Nm/$1': await packed(joined(table)),
    '/Dgn-Md/#000000/Dgn~Mh': await packed(header),
    '/Dgn-Md/#000000/Dgn^G/$1': await packed(joined(graphics)),
  });
}
const E = 6_100_000;
const N = 2_050_000;
type Of<K extends Prim['k']> = Extract<Prim, { k: K }>;

describe('MicroStation design files', () => {
  it('reads lines, shapes and points at their places, in the design’s own unit', async () => {
    const file = await design([line([E, N], [E + 100, N + 50]), string(6, [[E, N], [E + 10, N], [E + 10, N + 10], [E, N]]), line([E + 5, N + 5], [E + 5, N + 5])]);
    expect(isDgn(file)).toBe(true);
    const d = await readDgn(file);
    expect(d.what).toBe('MicroStation design');
    expect(d.unit!.meters).toBeCloseTo(FOOT, 12);
    const [a, shape, point] = d.model().prims as [Of<'line'>, Of<'line'>, Of<'point'>];
    expect(a.d[0][1][0]).toBeCloseTo(E + 100, 4);
    expect(a.d[0][1][1]).toBeCloseTo(N + 50, 4);
    expect(shape.closed).toBe(true);
    expect(point.k).toBe('point');
    expect(d.model().stats.drawn).toEqual({ LINE: 2, POLYGON: 1 });
  });

  it('takes a color, weight and name from the level, unless the element has its own', async () => {
    const table = [...levels([{ id: 7, name: 'EDGE OF PAVEMENT', color: 1, weight: 4 }]), colors()];
    const d = await readDgn(await design([line([0, 0], [1, 1], { level: 7 }), line([0, 0], [1, 1], { level: 7, color: 2, weight: 0 })], table));
    const [by, own] = d.model().prims as Of<'line'>[];
    expect(by).toMatchObject({ layer: 'EDGE OF PAVEMENT', color: '#c81e14', lw: 13 + 13 * 4 });
    expect(own).toMatchObject({ layer: 'EDGE OF PAVEMENT', color: '#0a5aa0', lw: 13 });
    expect(d.model().layers).toEqual([{ name: 'EDGE OF PAVEMENT', color: '#c81e14', fg: false, off: false }]);
  });

  it('draws an arc from its start through its sweep, either way', async () => {
    const d = await readDgn(await design([arc([E, N], 50, 0, Math.PI / 2), arc([E, N], 50, Math.PI / 2, -Math.PI / 2)]));
    for (const p of d.model().prims as Of<'line'>[]) {
      const path = p.d[0];
      expect(path[0][0]).toBeCloseTo(E + 50, 3);
      expect(path.at(-1)![1]).toBeCloseTo(N + 50, 3);
      // Through the quarter between them, not the long way round.
      expect(path.every(([x, y]) => x > E - 1e-3 && y > N - 1e-3)).toBe(true);
      expect(p.props).toEqual({ Radius: '50.000' });
    }
  });

  it('says which cell a part belongs to, and reads text', async () => {
    const d = await readDgn(await design([element(2, 200, () => {}, { name: 'Manhole' }), words([E, N], 2.5, 'SDMH', { component: true }), line([0, 0], [1, 1])]));
    const [text, after] = d.model().prims as [Of<'text'>, Of<'line'>];
    expect(text).toMatchObject({ text: 'SDMH', props: { Cell: 'Manhole' }, h: 'left', v: 'bottom' });
    expect(text.height).toBeCloseTo(2.5, 6);
    expect(after.props).toBeUndefined();
  });

  /** Prims by kind, with places from (E, N) to a thousandth. */
  const shapes = async (graphics: Uint8Array[]) => {
    const m = (await readDgn(await design(graphics))).model();
    const near = ([x, y]: [number, number]) => [Math.round((x - E) * 1000) / 1000 + 0, Math.round((y - N) * 1000) / 1000 + 0];
    return {
      stats: m.stats,
      lines: (m.prims.filter((p) => p.k === 'line') as Of<'line'>[]).map((p) => p.d[0].map(near)),
      heads: (m.prims.filter((p) => p.k === 'fill') as Of<'fill'>[]).map((p) => p.d[0].map(near)),
      texts: (m.prims.filter((p) => p.k === 'text') as Of<'text'>[]).map((p) => ({ ...p, at: near(p.at) })),
    };
  };

  it('draws a dimension from the two points it measures', async () => {
    const d = await shapes([dimension(1, [[E, N], [E + 60, N]], { offset: 10, label: "'" })]);
    // The line, then one from each point, starting just clear of it and ending just past the line.
    expect(d.lines).toEqual([[[0, 10], [60, 10]], [[0, 1], [0, 11]], [[60, 1], [60, 11]]]);
    expect(d.heads).toEqual([[[0, 10], [1.6, 10.4], [1.344, 10], [1.6, 9.6]], [[60, 10], [58.4, 9.6], [58.656, 10], [58.4, 10.4]]]);
    expect(d.texts).toHaveLength(1);
    expect(d.texts[0]).toMatchObject({ text: "60'", at: [30, 11], rotation: 0, h: 'center', v: 'bottom', props: { Length: '60.000' } });
    expect(d.texts[0].height).toBeCloseTo(2, 6);
    expect(d.stats).toMatchObject({ drawn: { DIMENSION: 1 }, skipped: {} });
  });

  it('puts the line on the side the dimension says, and keeps its text the right way up', async () => {
    const d = await shapes([dimension(1, [[E, N], [E + 60, N]], { offset: 10, flip: true }), dimension(1, [[E, N + 40], [E, N]], { offset: 5, turn: -Math.PI / 2, decimals: 2 })]);
    expect(d.lines[0]).toEqual([[0, -10], [60, -10]]);
    expect(d.lines[3]).toEqual([[5, 40], [5, 0]]);
    // Down the page, but read up it.
    expect(d.texts[1]).toMatchObject({ text: '40.00', at: [4, 20] });
    expect(d.texts[1].rotation).toBeCloseTo(Math.PI / 2, 9);
  });

  it('measures along the way the dimension faces, not between its points', async () => {
    const d = await shapes([dimension(1, [[E, N], [E + 60, N + 7]], { offset: 10 })]);
    expect(d.lines[0]).toEqual([[0, 10], [60, 10]]);
    expect(d.lines[2]).toEqual([[60, 8], [60, 11]]);
    expect(d.texts[0].text).toBe('60');
  });

  it('points the arrows in from outside when there is no room, with the text beyond the first point', async () => {
    const short = (style: number) => shapes([dimension(1, [[E, N], [E + 6, N]], { offset: 10, style, label: "'" })]);
    const d = await short(0);
    // A tail of 4 and 1 clear of the text, then the text's own width.
    expect(d.lines.slice(0, 2)).toEqual([[[0, 10], [-8.4, 10]], [[6, 10], [10, 10]]]);
    expect(d.heads.map((h) => h[1][0])).toEqual([-1.6, 7.6]);
    expect(d.texts[0].at).toEqual([-6.7, 11]);
    expect((await short(1)).lines[2]).toEqual([[0, 10], [6, 10]]);
    // Unless its style keeps them between the points.
    const inside = await short(0x8000);
    expect(inside.lines[0]).toEqual([[0, 10], [6, 10]]);
    expect(inside.texts[0].at).toEqual([3, 11]);
  });

  it('draws a dimension along an arc, saying the length at the radius it measures', async () => {
    const quarter = (offset: number, clockwise: boolean) => shapes([dimension(8, [[E, N], [E + 50, N], [E, N + 48]], { offset, clockwise, decimals: 1 })]);
    const d = await quarter(10, false);
    const path = d.lines[0];
    expect(path[0]).toEqual([60, 0]);
    expect(path.at(-1)).toEqual([0, 60]);
    expect(path.every(([x, y]) => Math.abs(Math.hypot(x, y) - 60) < 0.01 && x >= 0 && y >= 0)).toBe(true);
    expect(d.lines.slice(1)).toEqual([[[51, 0], [61, 0]], [[0, 49], [0, 61]]]);
    expect(d.texts[0].text).toBe('78.5');
    expect(d.heads[0][1]).toEqual([60 - 0.4, 1.6]);
    // Inside the arc, and the other way round.
    const other = await quarter(-10, true);
    expect(other.texts[0].text).toBe('235.6');
    expect(other.lines[0].some(([x]) => x < -39.9)).toBe(true);
  });

  it('draws the arrow of a note once, though the file has it twice', async () => {
    const at: [number, number][] = [[E, N], [E + 20, N], [E + 25, N]];
    const d = await shapes([dimension(53, at), dimension(53, at, {}, { component: true })]);
    expect(d.lines).toEqual([[[0, 0], [20, 0], [25, 0]]]);
    expect(d.heads).toHaveLength(1);
    expect(d.heads[0][0]).toEqual([0, 0]);
    expect(d.texts).toEqual([]);
  });

  it('leaves out a dimension that was never finished, and blank text, without counting them', async () => {
    const d = await shapes([dimension(8, [[E, N], [E + 50, N]]), dimension(1, [[E, N]]), words([E, N], 2, ' '), line([E, N], [E + 1, N])]);
    expect(d.stats).toMatchObject({ drawn: { LINE: 1 }, skipped: {} });
  });

  it('counts what it does not draw, and says how to save an old file', async () => {
    const d = await readDgn(await design([element(36, 200, () => {}), dimension(7, [[E, N], [E + 5, N], [E, N + 5]])]));
    expect(d.model().stats.skipped).toEqual({ MULTILINE: 1, DIMENSION: 1 });
    const old = Uint8Array.from([0x08, 0x09, 0xfe, 0x02, 0, 0, 0, 0]);
    expect(isOldDgn(old)).toBe(true);
    await expect(readDgn(old)).rejects.toThrow(/choose V8 DGN/);
  });
});
