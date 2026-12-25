import { describe, expect, it } from 'vitest';
import { codeCounts, decodePoints, diffRows, encodePoints, findRow, gridLegs, hasCodeWord, queryRows, READER, ToolError, type PointRow, type PointTable } from './pointtable';

const rows = (): PointRow[] => [
  { name: 'CP1', code: 'CP', north: 5000, east: 5000, elevation: 100, lat: 38, lon: -121, type: 'Keyed in' },
  { name: '101', code: 'EP1 BL', north: 5003, east: 5004, elevation: 101.5, type: 'GNSS' },
  { name: '102', code: 'EP1', north: 5003, east: 5000, type: 'Total station' },
  { name: 'gone', code: 'X', north: 1, east: 1, type: 'GNSS', deleted: true },
];
const table = (): PointTable => ({ unit: 'sft', system: 'NAD83(2011) / California zone 3', rows: rows() });

describe('a table of points as a file', () => {
  it('comes back as it went, without the deleted points', () => {
    const text = encodePoints(table());
    expect(text.split('\n')[0]).toBe('#openfieldview-points 1\tunit=sft\tsystem=NAD83(2011) / California zone 3');
    expect(text.split('\n')[1]).toBe('name\tnorth\teast\televation\tcode\tlat\tlon\ttype');
    const back = decodePoints(text);
    expect(back.unit).toBe('sft');
    expect(back.system).toBe('NAD83(2011) / California zone 3');
    expect(back.rows).toEqual(rows().filter((r) => !r.deleted));
  });

  it('keeps a name or code with a tab or a line break in it to one cell', () => {
    const back = decodePoints(encodePoints({ unit: 'm', rows: [{ name: 'A\tB', code: 'fence\nold', type: 'GNSS' }] }));
    expect(back.rows).toEqual([{ name: 'A B', code: 'fence old', type: 'GNSS' }]);
  });

  it('says which reader made it, in its first line, and nothing where an older app did', () => {
    const text = encodePoints({ ...table(), reader: READER });
    expect(decodePoints(text.split('\n')[0])).toMatchObject({ unit: 'sft', reader: READER, rows: [] });
    expect(decodePoints(encodePoints(table())).reader).toBeUndefined();
  });

  it('refuses text that is something else', () => {
    expect(() => decodePoints('1,5000,5000,100,CP\n')).toThrow(ToolError);
    expect(() => decodePoints('')).toThrow(ToolError);
  });
});

describe('finding points in a table', () => {
  it('finds by name, by code word, around a point and in pages', () => {
    expect(findRow(rows(), 'cp1')?.name).toBe('CP1');
    expect(hasCodeWord('EP12 BL', 'ep')).toBe(true);
    expect(hasCodeWord('EPX', 'ep')).toBe(false);
    expect(queryRows(table(), { code: 'EP' }).points.map((p) => p.name)).toEqual(['101', '102']);
    expect(queryRows(table(), { near: { point: 'CP1', radius: 4 } }).points.map((p) => [p.name, p.distance])).toEqual([
      ['CP1', 0],
      ['102', 3],
    ]);
    const page = queryRows(table(), { limit: 1, offset: 1 });
    expect([page.total, page.returned, page.more, page.points[0].name]).toEqual([3, 1, true, '101']);
    expect(codeCounts(rows())).toEqual([
      { code: 'CP', points: 1 },
      { code: 'EP1', points: 1 },
      { code: 'EP1 BL', points: 1 },
    ]);
  });
});

describe('measuring on the grid', () => {
  it('gives each leg and the length', () => {
    const m = gridLegs(table(), ['CP1', '101'], false);
    expect(m.length).toBe(5);
    expect(m.legs[0]).toEqual({ from: 'CP1', to: '101', distance: 5, azimuth: 53.130102, d_north: 3, d_east: 4, d_elevation: 1.5 });
    expect(m.area).toBeUndefined();
  });

  it('closes a shape for its area, even far from the origin', () => {
    const far: PointTable = { unit: 'sft', rows: rows().map((r) => ({ ...r, north: (r.north ?? 0) + 2e6, east: (r.east ?? 0) + 6e6 })) };
    const m = gridLegs(far, ['CP1', '102', '101'], true);
    expect(m.length).toBe(12);
    expect(m.area).toBe(6);
    expect(m.legs).toHaveLength(3);
  });

  it('says which point it cannot use', () => {
    expect(() => gridLegs(table(), ['CP1', 'nope'], false)).toThrow(/no point named "nope"/);
    expect(() => gridLegs({ unit: 'm', rows: [{ name: 'a', code: '', type: '' }, { name: 'b', code: '', type: '' }] }, ['a', 'b'], false)).toThrow(/no grid coordinates/);
  });
});

describe('what changed between two tables', () => {
  it('finds points added, removed, moved and re-coded, the ones to look at first', () => {
    const now = rows().filter((r) => !r.deleted);
    now[1] = { ...now[1], north: 5003.52, elevation: 101.43 };
    now[2] = { ...now[2], code: 'EC' };
    now.push({ name: '103', code: 'TC', north: 1, east: 2, type: 'GNSS' });
    const before = [...rows(), { name: '99', code: 'OLD', north: 9, east: 9, type: 'GNSS' }];
    expect(diffRows(before, now, 0.002)).toEqual([
      { point: '99', kind: 'removed' },
      { point: '101', kind: 'moved', moved: 0.52, up: -0.07 },
      { point: '102', kind: 'recoded', code_was: 'EP1', code_now: 'EC' },
      { point: '103', kind: 'added' },
    ]);
  });

  it('takes the same place within the tolerance as unchanged', () => {
    const now = rows().map((r) => ({ ...r, north: r.north! + 0.0005 }));
    expect(diffRows(rows(), now, 0.002)).toEqual([]);
  });
});

describe('a table that is not quite as written', () => {
  it('reads lines that stop short, Windows line ends and cells that are not numbers', () => {
    const text = ['#openfieldview-points 1\tunit=ift\r', 'name\tnorth\teast\televation\tcode\tlat\tlon\ttype\r', '1\t10\t20\t3\tCP\t37.5\t-122.5\tGNSS\r', '2\t11\t21', '', '3\tx\t22\t\tEP 1', '4\t12\t22\t\t\t\t\tKeyed in\textra'].join('\n');
    const table = decodePoints(text);
    expect(table.unit).toBe('ift');
    expect(table.rows).toEqual([
      { name: '1', code: 'CP', north: 10, east: 20, elevation: 3, lat: 37.5, lon: -122.5, type: 'GNSS' },
      { name: '2', code: '', north: 11, east: 21, type: '' },
      { name: '3', code: 'EP 1', type: '' },
      { name: '4', code: '', north: 12, east: 22, type: 'Keyed in\textra' },
    ]);
    expect(decodePoints('#openfieldview-points 1').rows).toEqual([]);
    expect(decodePoints('#openfieldview-points 1\tunit=m\nname\n').rows).toEqual([]);
    expect(() => decodePoints('name,north,east\n1,2,3\n')).toThrow(/isn't a table of points/);
    expect(() => decodePoints('')).toThrow(/isn't a table of points/);
  });

  it('matches points of one name in the order they come', () => {
    const p = (name: string, north: number, code = 'A') => ({ name, code, north, east: 0, type: 'GNSS' });
    // Two points named 7: the second moved, and a third is new.
    expect(diffRows([p('7', 1), p('7', 2), p('8', 3)], [p('7', 1), p('7', 2.5), p('7', 9), p('8', 3, 'B')], 0.001)).toEqual([
      { point: '7', kind: 'moved', moved: 0.5 },
      { point: '8', kind: 'recoded', code_was: 'A', code_now: 'B' },
      { point: '7', kind: 'added' },
    ]);
  });
});
