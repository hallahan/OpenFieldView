import { describe, expect, it } from 'vitest';
import { isLevelRun, levelChecks, levelSummary, readLevelRun } from './level';

const USFT = 1200 / 3937;
let n = 0;
/** A line of the file: its number, what it is, and three measurements. */
const row = (info: string, ...values: string[]) => `For M5|Adr ${String(++n).padStart(5)}|${info.padEnd(30)}|${[0, 1, 2].map((i) => (values[i] ?? '').padEnd(21)).join('|')}| `;
const reading = (name: string) => `KD1 ${name.padEnd(9)}`;
const DAT = [
  row('TO  MADEUP.DAT'),
  row('TO  Start-Line         BFFB'),
  row(reading('BM1'), '', '', 'Z     100.0000 ft'),
  row(reading('BM1'), 'Lr      5.0000 ft', 'HD     100.00 ft'),
  row(reading('1'), 'Lf      4.0000 ft', 'HD     100.00 ft'),
  row(reading('1'), '', '', 'Z     101.0000 ft'),
  row(reading('BM2'), '', '', 'Z     103.5000 ft'),
  row(reading('BM1'), 'Sh      0.0000 ft', 'dz     -0.0100 ft', 'Z     100.0000 ft'),
  row('KD2 BM1            4', 'Db     400.00 ft', 'Df     410.00 ft', 'Z     100.0100 ft'),
  row('TO  End-Line'),
].join('\r\n');
const point = (name: string, feet: number) => ({ name, coords: { elevation: feet * USFT } });

describe('digital level runs', () => {
  it('reads a line from its benchmark to its close', () => {
    expect(isLevelRun(DAT)).toBe(true);
    expect(isLevelRun('1,2,3')).toBe(false);
    const run = readLevelRun(DAT);
    expect(run).toMatchObject({ name: 'MADEUP', unit: 'ft' });
    const [l] = run.lines;
    expect(l).toMatchObject({ method: 'BFFB', setups: 4, ended: true });
    expect(l.points.map((p) => p.name)).toEqual(['BM1', '1', 'BM2', 'BM1']);
    expect(l.points[2].elevation).toBeCloseTo(103.5 * USFT, 9);
    expect(l.points[0].given).toBe(true);
    expect(l.misclosure).toBeCloseTo(-0.01 * USFT, 9);
  });

  it('sets it beside the points of the same names, however they are spaced', () => {
    const found = levelChecks(readLevelRun(DAT), [point('BM-1', 100), point('bm 2', 103.45), point('TP7', 1)]);
    expect(found.map((c) => c.name)).toEqual(['BM1', 'BM2']);
    expect(found[1].difference! / USFT).toBeCloseTo(-0.05, 6);
  });

  it('says in words how it closed and how it sits beside the job', () => {
    const { lines, checks } = levelSummary(readLevelRun(DAT), [point('BM2', 103.45)], { meters: USFT, label: 'ft' });
    expect(lines).toEqual(['BM1 (100.000 ft) to BM1 (100.010 ft), 4 setups, 810 ft of sights, closing 0.010 ft out on 100.000 ft.']);
    expect(checks).toBe('Beside the points of the same names: BM2 −0.050 ft. A plus is higher than it was leveled.');
  });

  it('gives no sign to no difference', () => {
    expect(levelSummary(readLevelRun(DAT), [point('BM2', 103.4999)], { meters: USFT, label: 'ft' }).checks).toContain('BM2 0.000 ft');
  });

  it('points out an offset all along, and the point that doesn’t share it', () => {
    const run = { name: '', unit: 'ft' as const, lines: [{ method: '', setups: 0, back: 0, fore: 0, ended: true, points: ['A', 'B', 'C', 'D'].map((name, i) => ({ name, elevation: (100 + i) * USFT, given: !i })) }] };
    const job = [point('A', 99.86), point('B', 100.862), point('C', 101.861), point('D', 90)];
    expect(levelSummary(run, job, { meters: USFT, label: 'ft' }).checks).toMatch(/Less the usual −0\.139 ft, all but D agree within 0\.001 ft\.$/);
  });

  it('refuses one with no leveled line', () => {
    expect(() => readLevelRun(row('TO  EMPTY.DAT'))).toThrow(/no leveled line/);
  });
});
