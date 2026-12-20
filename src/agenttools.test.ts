import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOURCE_NOTE } from './toolspec';
import { aboutApp, checkInput, codeCounts, findPoint, guide, hasCode, jobNumbers, measurePoints, pointRow, queryPoints, SOURCE, ToolError, toolNamed, TOOLS } from './agenttools';
import type { JxlPoint } from './jxl';
import { METERS, US_SURVEY_FEET } from './properties';

const FOOT = 1200 / 3937;

/** A made-up point at a northing and easting in US survey feet. */
function pt(index: number, name: string, north: number, east: number, more: Partial<JxlPoint> & { elevation?: number; lat?: number; lon?: number } = {}): JxlPoint {
  const { elevation, lat, lon, ...rest } = more;
  return {
    index,
    id: String(index),
    name,
    code: '',
    type: 'GNSS',
    deleted: false,
    origin: 'Reductions',
    attributes: {},
    features: [],
    method: '',
    surveyMethod: '',
    classification: '',
    stored: '',
    observation: [],
    coords: {
      north: north * FOOT,
      east: east * FOOT,
      ...(elevation === undefined ? {} : { elevation: elevation * FOOT }),
      ...(lat === undefined ? {} : { lat, lon, mapLat: lat, mapLon: lon, source: 'Grid' as const }),
    },
    ...rest,
  } as JxlPoint;
}

const job = () => [
  pt(0, 'CP1', 5000, 5000, { code: 'CP', elevation: 100, type: 'Keyed in', lat: 38, lon: -121 }),
  pt(1, '101', 5003, 5004, { code: 'EP1 BL', elevation: 101.5, lat: 38.00001, lon: -120.99999 }),
  pt(2, '102', 5003, 5000, { code: 'EP1', elevation: 99, type: 'Total station' }),
  pt(3, '103', 5100, 5100, { code: 'TC' }),
  pt(4, 'x9', 5001, 5001, { code: 'EPX', deleted: true }),
  pt(5, 'cp1', 6000, 6000, { code: 'cp' }),
];

describe('a point as the tools give it', () => {
  it("is in the job's unit, with where it is drawn on the map", () => {
    expect(pointRow(job()[1], US_SURVEY_FEET)).toEqual({ name: '101', code: 'EP1 BL', type: 'GNSS', north: 5003, east: 5004, elevation: 101.5, lat: 38.00001, lon: -120.99999 });
    expect(pointRow(job()[1], METERS).north).toBeCloseTo(5003 * FOOT, 4);
  });

  it('leaves out an elevation it has none of, and marks a deleted point', () => {
    const row = pointRow(job()[4], US_SURVEY_FEET);
    expect(row.elevation).toBeUndefined();
    expect(row.deleted).toBe(true);
  });

  it('gives no latitude for a job drawn in its own assumed coordinates', () => {
    const p = pt(0, 'A', 1000, 1000, { lat: 0.001, lon: 0.001 });
    p.coords.source = 'Local';
    expect(pointRow(p, US_SURVEY_FEET).lat).toBeUndefined();
  });
});

describe('finding a point by name', () => {
  it('takes the name as written before a match in another case', () => {
    expect(findPoint(job(), 'cp1')?.index).toBe(5);
    expect(findPoint(job(), 'CP1')?.index).toBe(0);
    expect(findPoint(job(), ' Cp1 ')?.index).toBe(0);
  });

  it('finds a deleted point only when no live one has the name', () => {
    expect(findPoint(job(), 'X9')?.deleted).toBe(true);
    expect(findPoint(job(), 'nowhere')).toBeUndefined();
  });
});

describe('a feature code among a point\'s code words', () => {
  it('matches with or without a string number, in any case and place', () => {
    const coded = (code: string) => ({ code }) as JxlPoint;
    for (const code of ['EP', 'ep', 'EP1', 'EP12 BL', 'BL EP2']) expect(hasCode(coded(code), 'EP'), code).toBe(true);
    for (const code of ['EPX', 'XEP', 'E P', '', 'EP1A']) expect(hasCode(coded(code), 'EP'), code).toBe(false);
    expect(hasCode(coded('EP1'), 'EP1')).toBe(true);
    expect(hasCode(coded('EP'), '')).toBe(false);
  });
});

describe('listing points', () => {
  it('lists the live points in file order and says how many there are', () => {
    const list = queryPoints(job(), {}, US_SURVEY_FEET);
    expect(list.total).toBe(5);
    expect(list.points.map((p) => p.name)).toEqual(['CP1', '101', '102', '103', 'cp1']);
    expect(list.unit).toBe('sft');
    expect(list.more).toBe(false);
  });

  it('includes deleted points only when asked', () => {
    expect(queryPoints(job(), { include_deleted: true }, US_SURVEY_FEET).total).toBe(6);
  });

  it('narrows by part of a name or code, by code and by how it was measured', () => {
    expect(queryPoints(job(), { search: 'cp' }, US_SURVEY_FEET).points.map((p) => p.name)).toEqual(['CP1', 'cp1']);
    expect(queryPoints(job(), { code: 'ep' }, US_SURVEY_FEET).points.map((p) => p.name)).toEqual(['101', '102']);
    expect(queryPoints(job(), { type: 'total station' }, US_SURVEY_FEET).points.map((p) => p.name)).toEqual(['102']);
  });

  it('finds points around a point, nearest first, with how far each is', () => {
    const list = queryPoints(job(), { near: { point: 'CP1', radius: 10 } }, US_SURVEY_FEET);
    expect(list.points.map((p) => [p.name, p.distance])).toEqual([
      ['CP1', 0],
      ['102', 3],
      ['101', 5],
    ]);
  });

  it('finds points around a typed northing and easting, and inside bounds', () => {
    expect(queryPoints(job(), { near: { north: 5100, east: 5100, radius: 1 } }, US_SURVEY_FEET).points.map((p) => p.name)).toEqual(['103']);
    expect(queryPoints(job(), { bounds: { min_north: 5050, max_east: 5500 } }, US_SURVEY_FEET).points.map((p) => p.name)).toEqual(['103']);
  });

  it('pages through them', () => {
    const first = queryPoints(job(), { limit: 2, sort: 'name' }, US_SURVEY_FEET);
    expect(first.points.map((p) => p.name)).toEqual(['101', '102']);
    expect(first.more).toBe(true);
    const last = queryPoints(job(), { limit: 2, offset: 4, sort: 'name' }, US_SURVEY_FEET);
    expect(last.returned).toBe(1);
    expect(last.more).toBe(false);
  });

  it('says which point it could not measure from', () => {
    expect(() => queryPoints(job(), { near: { point: 'nope' } }, US_SURVEY_FEET)).toThrow(/no point named "nope"/);
    expect(() => queryPoints(job(), { near: { radius: 5 } }, US_SURVEY_FEET)).toThrow(ToolError);
  });
});

describe('a job in numbers', () => {
  it('counts codes, most used first', () => {
    const codes = codeCounts([...job(), pt(9, '104', 1, 1, { code: 'TC' })]);
    expect(codes[0]).toEqual({ code: 'TC', points: 2 });
    expect(codes.find((c) => c.code === 'EPX')).toBeUndefined();
  });

  it('gives its size, extents and elevations in its unit', () => {
    const n = jobNumbers(job(), US_SURVEY_FEET);
    expect(n.points).toBe(5);
    expect(n.deleted).toBe(1);
    expect(n.by_type).toEqual({ 'Keyed in': 1, GNSS: 3, 'Total station': 1 });
    expect(n.grid).toEqual({ min_north: 5000, max_north: 6000, min_east: 5000, max_east: 6000 });
    expect(n.elevation).toEqual({ lowest: 99, highest: 101.5 });
    expect(n.map).toEqual({ south: 38, north: 38.00001, west: -121, east: -120.99999 });
  });
});

describe('measuring between points', () => {
  it('gives the grid distance, azimuth and the differences of a leg', () => {
    const m = measurePoints(job(), ['CP1', '101'], false, US_SURVEY_FEET);
    expect(m.measured_on).toBe('grid');
    expect(m.length).toBeCloseTo(5, 4);
    expect(m.legs).toHaveLength(1);
    const [leg] = m.legs;
    expect(leg.distance).toBeCloseTo(5, 4);
    expect(leg.d_north).toBeCloseTo(3, 4);
    expect(leg.d_east).toBeCloseTo(4, 4);
    expect(leg.d_elevation).toBeCloseTo(1.5, 4);
    expect(leg.azimuth).toBeCloseTo(53.130102, 5);
    expect(leg.azimuth_dms).toBe('53°07\'48.4"');
    expect(m.slope_length).toBeCloseTo(Math.hypot(5, 1.5), 4);
  });

  it('gives the ground distance from the job\'s scale factor when the points have no surveyed heights', () => {
    const m = measurePoints(job(), ['CP1', '101'], false, US_SURVEY_FEET, 0.9999);
    expect(m.ground_from).toBe('job');
    expect(m.ground_length).toBeCloseTo(5 / 0.9999, 4);
  });

  it('closes a shape and gives its area', () => {
    const m = measurePoints(job(), ['CP1', '102', '101'], true, US_SURVEY_FEET);
    expect(m.legs.map((l) => `${l.from}-${l.to}`)).toEqual(['CP1-102', '102-101', '101-CP1']);
    expect(m.length).toBeCloseTo(12, 4);
    expect(m.area).toBeCloseTo(6, 2);
    expect(m.area_unit).toBe('sq ft');
  });

  it('says what it needs', () => {
    expect(() => measurePoints(job(), ['CP1'], false, US_SURVEY_FEET)).toThrow(/at least two/);
    expect(() => measurePoints(job(), ['CP1', '101'], true, US_SURVEY_FEET)).toThrow(/at least three/);
    expect(() => measurePoints(job(), ['CP1', 'gone'], false, US_SURVEY_FEET)).toThrow(/no point named "gone"/);
  });
});

describe('the tools', () => {
  it('have names a browser and a chat app both take, said once each', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z_]{2,40}$/);
      expect(t.description.length).toBeGreaterThan(60);
      expect(t.inputSchema.type).toBe('object');
      const properties = t.inputSchema.properties as Record<string, { description?: string; type?: string }>;
      for (const key of (t.inputSchema.required as string[]) ?? []) expect(properties[key], `${t.name}.${key}`).toBeDefined();
      for (const [key, p] of Object.entries(properties)) expect(p.type, `${t.name}.${key}`).toBeTruthy();
    }
  });

  it('are all in the guide', () => {
    const text = guide();
    for (const t of TOOLS) expect(text).toContain(`- ${t.name}:`);
    expect(text).toContain('openfieldview.call("describe")');
  });

  it('say the app is open source and where its code is', () => {
    expect(guide()).toContain('open source');
    expect(guide()).toContain(SOURCE.repository);
    expect(toolNamed('describe')!.description).toContain('open source');
    expect(aboutApp()).toMatchObject({ open_source: true, license: SOURCE.license, source_code: SOURCE.repository });
    // What an assistant is told has to stay what the repository says.
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { license: string };
    expect(SOURCE.license).toBe(pkg.license);
    expect(SOURCE_NOTE).toContain('Apache 2.0');
    const summary = readFileSync('public/llms.txt', 'utf8');
    expect(summary).toContain(SOURCE.repository);
    expect(summary).toContain(SOURCE.raw);
    // Every path the summary sends an assistant to is there to read.
    const paths = [...summary.split('## The code')[1].split('## More')[0].matchAll(/`([\w/.]+)`/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(10);
    for (const path of paths) {
      const at = /^(README\.md|src\/|worker\/|docs\/)/.test(path) ? path : existsSync(`src/${path}`) ? `src/${path}` : `worker/${path}`;
      expect(existsSync(at), path).toBe(true);
    }
  });

  it('check what they are given and say what to change', () => {
    const points = toolNamed('list_points')!;
    expect(checkInput(points, undefined)).toEqual({});
    expect(checkInput(points, { code: 'EP', limit: 5 })).toEqual({ code: 'EP', limit: 5 });
    expect(() => checkInput(points, { codes: 'EP' })).toThrow(/has no "codes"/);
    expect(() => checkInput(points, { limit: '5' })).toThrow(/"limit" of list_points should be an integer/);
    expect(() => checkInput(points, { type: 'Laser' })).toThrow(/is one of: GNSS/);
    expect(() => checkInput(points, 'EP')).toThrow(ToolError);
    expect(() => checkInput(toolNamed('get_point')!, {})).toThrow(/needs "name"/);
    expect(() => checkInput(toolNamed('measure')!, { points: ['1', 2] })).toThrow(/a list of strings/);
    expect(checkInput(toolNamed('measure')!, { points: ['1', '2'], closed: null })).toEqual({ points: ['1', '2'], closed: null });
  });
});
