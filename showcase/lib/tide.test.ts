import { describe, expect, it } from 'vitest';
import { behindNarrows, compared, levelAt, meansOf, turnsOf, type Level } from './tide.ts';

/** A tide of two unequal highs a day about a mean, every six minutes. */
const tide = (days: number, half: number, mean = 0, late = 0): Level[] =>
  Array.from({ length: days * 240 }, (_, i) => {
    const h = i / 10 - late;
    const t = new Date(Date.UTC(2026, 5, 10) + i * 360_000).toISOString();
    return { t: `${t.slice(0, 10)} ${t.slice(11, 16)}`, z: mean + half * Math.cos((2 * Math.PI * h) / 12.4206) + 0.06 * half * Math.cos((2 * Math.PI * h) / 24.8412) };
  });

describe('tides', () => {
  it('reads a level between two readings', () => {
    const s: Level[] = [{ t: '2026-06-10 09:00', z: 1 }, { t: '2026-06-10 09:06', z: 2 }, { t: '2026-06-10 09:12', z: 4 }];
    expect(levelAt(s, '2026-06-10T09:03:00')).toBeCloseTo(1.5);
    expect(levelAt(s, '2026-06-10T09:07:30')).toBeCloseTo(2.5);
  });

  it('finds the highs and lows and their means', () => {
    const turns = turnsOf(tide(29, 5));
    const m = meansOf(turns);
    expect(Math.abs(m.highs - m.lows)).toBeLessThanOrEqual(1);
    expect(m.mhw).toBeCloseTo(5, 1);
    expect(m.mhhw).toBeCloseTo(5.3, 1);
    expect(m.mhw - m.mlw).toBeCloseTo(10, 1);
  });

  it('holds the tide back behind a narrows: later, and with less range', () => {
    const out = tide(8, 5.28, -0.285);
    const inside = turnsOf(behindNarrows(out, { rate: 0.75, deep: 0.06, middle: -0.29 })).slice(6);
    const outside = turnsOf(out);
    const lag = (high: boolean) => {
      const l = inside.filter((x) => x.high === high).map((x) => {
        const at = Date.parse(`${x.t.replace(' ', 'T')}Z`);
        const before = outside.filter((y) => y.high === high && Date.parse(`${y.t.replace(' ', 'T')}Z`) < at).at(-1)!;
        return (at - Date.parse(`${before.t.replace(' ', 'T')}Z`)) / 60_000;
      });
      return l.reduce((a, b) => a + b, 0) / l.length;
    };
    expect(lag(true)).toBeGreaterThan(70);
    expect(lag(false)).toBeGreaterThan(lag(true));
    expect(Math.max(...inside.map((x) => x.z))).toBeLessThan(5.2);
  });

  it('carries the long datums of one gauge to another', () => {
    // The same tide at two thirds of the range, in a month when the sea stood 0.4 above its long mean.
    const control = meansOf(turnsOf(tide(29, 5, 0.4)));
    const short = meansOf(turnsOf(tide(29, 5 * 0.66, 0.4 + 2)));
    const got = compared(short, control, { mhhw: 5.3, mhw: 5, mtl: 0, mlw: -5, mllw: -5.3 });
    expect(got.mtl).toBeCloseTo(2, 1);
    expect(got.mhw).toBeCloseTo(2 + 3.3, 1);
    expect(got.mlw).toBeCloseTo(2 - 3.3, 1);
  });
});
