import { describe, expect, it } from 'vitest';
import { labelHalo, visibleColor } from './linemap';

describe('labels along lines', () => {
  it('are outlined so their color stands out', () => {
    // White, lime and magenta on imagery take a dark outline; dark green and purple a light one.
    for (const c of ['#ffffff', '#00ff00', '#ff00ff']) expect(labelHalo(c, 'satellite')).toMatch(/^rgba\(0,/);
    for (const c of ['#008000', '#800080']) expect(labelHalo(c, 'satellite')).toMatch(/^rgba\(255,/);
    for (const c of ['#ffffff', '#008000']) expect(labelHalo(visibleColor(c, 'streets'), 'streets')).toMatch(/^rgba\(255,/);
  });
});
