import { describe, expect, it } from 'vitest';
import { lengthOf, thin, type Line } from './poly.ts';

const circle = (closed: boolean): Line => Array.from({ length: closed ? 73 : 60 }, (_, i) => ({ n: 100 + 20 * Math.cos((i * Math.PI) / 36), e: 50 + 20 * Math.sin((i * Math.PI) / 36) }));

describe('a thinned line', () => {
  it('keeps the shape of an open line with fewer points', () => {
    const line = circle(false);
    const out = thin(line, 0.1);
    expect(out.length).toBeLessThan(line.length * 0.7);
    expect(lengthOf(out)).toBeGreaterThan(lengthOf(line) * 0.99);
  });

  it('does not fold up a loop, which ends where it starts', () => {
    const line = circle(true);
    line[line.length - 1] = { ...line[0] };
    const out = thin(line, 0.1);
    expect(out.length).toBeGreaterThan(8);
    expect(lengthOf(out)).toBeGreaterThan(lengthOf(line) * 0.99);
  });
});
