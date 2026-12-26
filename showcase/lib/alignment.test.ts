// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { alongAt, elevationAt, lengthOf, readLandXml } from '../../src/alignments';
import { Alignment, RoadDesign, type RoadSection } from './alignment.ts';
import { FT, dist } from './geo.ts';

// A made-up line: 300 m north-east, a curve to the right at a radius of 250 m, then on to the south-east.
const START = 1000 * FT;
const line = new Alignment(
  'T',
  START,
  [{ p: { n: 5000, e: 2000 } }, { p: { n: 5300, e: 2300 }, radius: 250 }, { p: { n: 5200, e: 2900 } }],
  [
    { s: 0, z: 100, length: 0 },
    { s: 300, z: 106, length: 120 },
    { s: 600, z: 103, length: 80 },
    { s: 900, z: 109, length: 0 },
  ],
);

describe('a road alignment', () => {
  it('is a tangent, a curve and a tangent that meet end to end', () => {
    expect(line.pieces.map((p) => p.kind)).toEqual(['line', 'curve', 'line']);
    for (const [i, p] of line.pieces.entries()) if (i) expect(dist(line.pieces[i - 1].end, p.start)).toBeLessThan(1e-6);
    expect(line.length).toBeCloseTo(line.pieces.reduce((n, p) => n + p.length, 0), 9);
    // The curve leaves and meets its tangents without a kink.
    const curve = line.pieces[1];
    for (const s of [curve.s0, curve.s0 + curve.length]) expect(Math.abs(line.at(s - 0.001).az - line.at(s + 0.001).az)).toBeLessThan(0.01);
  });

  it('finds the station and offset of a place it was asked to put there', () => {
    for (const s of [5, 150, 290, 330, 420, 500, 640, 800])
      for (const o of [-18, -3.5, 0, 6, 25]) {
        const back = line.locate(line.pt(s, o));
        expect(back.s).toBeCloseTo(s, 3);
        expect(back.o).toBeCloseTo(o, 3);
      }
  });

  it('writes its stations in feet', () => {
    expect(line.label(0)).toBe('10+00.00');
    expect(line.label(250 * FT, 0)).toBe('12+50');
  });

  it('follows its grades and rounds them with vertical curves', () => {
    expect(line.pg(0)).toBeCloseTo(100, 9);
    expect(line.pg(120)).toBeCloseTo(102.4, 9);
    // In the middle of a curve the grade line sits below the point where the grades meet, by a quarter of what they differ by times half its length.
    expect(line.pg(300)).toBeCloseTo(106 - ((0.02 + 0.01) * 120) / 8, 9);
    expect(line.pg(450)).toBeCloseTo(104.5, 9);
  });

  it('is read by the app as the same line and the same profile', () => {
    const file = readLandXml(line.toLandXml({ project: 'Test', figures: [{ name: 'RW LT', line: line.line(0, line.length, 10, -15) }] }));
    expect(file.meters).toBeCloseTo(FT, 12);
    const [a] = file.alignments;
    expect(a.name).toBe('T');
    expect(a.start).toBeCloseTo(1000, 3);
    expect(a.pieces.map((p) => p.kind)).toEqual(['line', 'curve', 'line']);
    expect(lengthOf(a)).toBeCloseTo(line.length / FT, 2);
    for (const s of [0, 140, 310, 420, 505, 700]) {
      const there = alongAt(a, s / FT)!.at;
      const p = line.at(s).p;
      expect(Math.hypot(there[0] - p.e / FT, there[1] - p.n / FT)).toBeLessThan(0.05);
      expect(elevationAt(a.profiles[0].pvis, a.start + s / FT)).toBeCloseTo(line.pg(s) / FT, 2);
    }
    expect(file.figures.map((f) => f.name)).toEqual(['RW LT']);
  });
});

describe('a road section', () => {
  const section: RoadSection = { lane: 3.6, shoulder: 2.4, crown: 0.02, shoulderFall: 0.05, fill: 4, cut: 2, superelevation: (s) => (s > 320 && s < 480 ? { low: 1, rate: 0.06 } : undefined) };
  const road = new RoadDesign(line, section);

  it('falls away from the crown on both sides', () => {
    const pg = line.pg(100);
    expect(road.hinge).toBeCloseTo(6, 9);
    expect(road.z(100, 0)).toBeCloseTo(pg, 9);
    for (const side of [-1, 1]) {
      expect(road.z(100, side * 3.6)).toBeCloseTo(pg - 0.072, 9);
      expect(road.z(100, side * 6)).toBeCloseTo(pg - 0.072 - 0.12, 9);
    }
  });

  it('is one plane across a banked curve, low on the inside', () => {
    const pg = line.pg(400);
    expect(road.z(400, 6)).toBeCloseTo(pg - 0.36, 9);
    expect(road.z(400, -6)).toBeCloseTo(pg + 0.36, 9);
  });

  it('finds where its slopes meet the ground', () => {
    // A meter of fill at four to one runs out four meters past the shoulder.
    const fill = road.catchPoint(100, 1, () => road.z(100, 6) - 1);
    expect(fill.cut).toBe(false);
    expect(fill.right).toBeCloseTo(10, 6);
    expect(fill.z).toBeCloseTo(road.z(100, 6) - 1, 6);
    // A meter of cut at two to one, on the left.
    const cut = road.catchPoint(100, -1, () => road.z(100, -6) + 1);
    expect(cut.cut).toBe(true);
    expect(cut.right).toBeCloseTo(-8, 6);
    expect(cut.height).toBeCloseTo(1, 6);
  });
});
