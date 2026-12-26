import { describe, expect, it } from 'vitest';
import { Alignment } from './alignment.ts';
import { areaIn, beside, delta, drawn, figureLength, meets, nearest, onFigure, partOf, reversed, round, straight, type Figure } from './figure.ts';
import { areaOf } from './poly.ts';

const p = (e: number, n: number) => ({ e, n });

describe('figures of lines and arcs', () => {
  // East 50 m, then a quarter turn to the left of 20 m radius, then north 30 m.
  const f: Figure = [straight(p(0, 0), p(50, 0)), round(p(50, 0), p(70, 20), p(50, 20), false), straight(p(70, 20), p(70, 50))];

  it('measures along them', () => {
    expect(delta(f[1])).toBeCloseTo(90, 9);
    expect(figureLength(f)).toBeCloseTo(80 + 10 * Math.PI, 9);
    const mid = onFigure(f, 50 + 5 * Math.PI);
    expect(mid.p.e).toBeCloseTo(50 + 20 * Math.SQRT1_2, 9);
    expect(mid.p.n).toBeCloseTo(20 - 20 * Math.SQRT1_2, 9);
    expect(mid.az).toBeCloseTo(45, 9);
    expect(figureLength(reversed(f))).toBeCloseTo(figureLength(f), 9);
    expect(figureLength(partOf(f, 40, 60))).toBeCloseTo(20, 9);
  });

  it('finds the nearest place, with its side', () => {
    expect(nearest(f, p(20, 5))).toEqual({ s: expect.closeTo(20, 9), o: expect.closeTo(-5, 9) });
    const q = nearest(f, { e: 50 + 25 * Math.SQRT1_2, n: 20 - 25 * Math.SQRT1_2 });
    expect(q.s).toBeCloseTo(50 + 5 * Math.PI, 9);
    expect(q.o).toBeCloseTo(5, 9);
  });

  it('meets a straight line', () => {
    const a = meets(f, p(30, -40), 0)!;
    expect([a.p.e, a.p.n, a.s]).toEqual([expect.closeTo(30, 9), expect.closeTo(0, 9), expect.closeTo(30, 9)]);
    const b = meets(f, p(60, -40), 0)!;
    expect(b.p.n).toBeCloseTo(20 - Math.sqrt(300), 9);
    expect(meets(f, p(30, -40), 180)).toBeUndefined();
  });

  it('has the area a lot with a curved front has', () => {
    const lot: Figure = [...f, straight(p(70, 50), p(0, 50)), straight(p(0, 50), p(0, 0))];
    expect(areaIn(lot)).toBeCloseTo(70 * 50 - (400 - 100 * Math.PI), 6);
    expect(areaIn(reversed(lot))).toBeCloseTo(areaIn(lot), 6);
    expect(Math.abs(areaOf(drawn(lot, 0.05)))).toBeCloseTo(areaIn(lot), 2);
  });

  it('runs beside an alignment, as far as it is asked to', () => {
    const al = new Alignment('A', 0, [{ p: p(0, 0) }, { p: p(100, 0), radius: 20 }, { p: p(100, 100) }]);
    const right = beside(al, 5);
    expect(right[1]).toMatchObject({ kind: 'arc', radius: 25, cw: false });
    expect(figureLength(right)).toBeCloseTo(160 + 12.5 * Math.PI, 9);
    const left = beside(al, -5, 10, al.length - 10);
    expect(left[0].a).toEqual({ e: expect.closeTo(10, 9), n: expect.closeTo(5, 9) });
    expect(figureLength(left)).toBeCloseTo(140 + 7.5 * Math.PI, 9);
  });
});
