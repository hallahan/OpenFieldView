import { describe, expect, it } from 'vitest';
import { METERS, US_SURVEY_FEET } from './properties';
import { areaOf, distance, lengthOf, type Pos, type SketchFeature } from './sketch';
import { COMMAND_HELP, describeFeature, parseAzimuth, parseCommand, parsePosition, runInline, Tool, type ToolContext } from './sketchtool';

const FT = US_SURVEY_FEET.meters;
// A job in US survey feet with three points; positions are [east, north] in meters.
const POINTS: Record<string, Pos> = { '101': [6000 * FT, 5000 * FT], '102': [6100 * FT, 5000 * FT], CP1: [6100 * FT, 5200 * FT] };
const grid: ToolContext = { frame: 'grid', unit: US_SURVEY_FEET, pointNamed: (n) => POINTS[n] ?? POINTS[n.toUpperCase()], color: '#1c7ed6' };
const bare: ToolContext = { frame: 'map', unit: METERS, pointNamed: () => undefined };
const feet = ([e, n]: Pos) => [Math.round((n / FT) * 1000) / 1000, Math.round((e / FT) * 1000) / 1000];
const pos = (text: string, ctx = grid, last?: Pos) => {
  const p = parsePosition(text, ctx, last);
  if ('error' in p) throw new Error(p.error);
  return p;
};

describe('typing an angle', () => {
  it('reads azimuths as decimal degrees or degrees-minutes-seconds', () => {
    expect(parseAzimuth('45')).toBe(45);
    expect(parseAzimuth('45.5')).toBe(45.5);
    expect(parseAzimuth('45-30-00')).toBeCloseTo(45.5, 12);
    expect(parseAzimuth(`45°30'36"`)).toBeCloseTo(45.51, 12);
    expect(parseAzimuth('-90')).toBe(270);
    expect(parseAzimuth('450')).toBe(90);
  });

  it('reads quadrant bearings', () => {
    expect(parseAzimuth('N45E')).toBe(45);
    expect(parseAzimuth('n 45-30 e')).toBeCloseTo(45.5, 12);
    expect(parseAzimuth('S10E')).toBe(170);
    expect(parseAzimuth('S10W')).toBe(190);
    expect(parseAzimuth('N10W')).toBe(350);
    expect(parseAzimuth('N0E')).toBe(0);
    expect(parseAzimuth('N0W')).toBe(0);
    expect(parseAzimuth('N95E')).toBeUndefined();
    expect(parseAzimuth('north')).toBeUndefined();
  });
});

describe('typing a position', () => {
  it('reads northing,easting in the job\'s unit', () => {
    expect(feet(pos('5000,6000'))).toEqual([5000, 6000]);
    expect(feet(pos(' 5000.25 , 6000.5 '))).toEqual([5000.25, 6000.5]);
    expect(feet(pos('5000 6000'))).toEqual([5000, 6000]);
    expect(feet(pos('-12.5,.75'))).toEqual([-12.5, 0.75]);
  });

  it('reads a point by its name, whatever case it was typed in', () => {
    expect(pos('101')).toEqual(POINTS['101']);
    expect(pos('cp1')).toEqual(POINTS.CP1);
  });

  it('steps from the last point by north,east or by distance and azimuth', () => {
    const last = POINTS['101'];
    expect(feet(pos('@10,-5', grid, last))).toEqual([5010, 5995]);
    expect(feet(pos('@100<90', grid, last))).toEqual([5000, 6100]);
    expect(feet(pos('@ 100 < N45E', grid, last))).toEqual([5070.711, 6070.711]);
    expect(feet(pos('@50<180-00-00', grid, last))).toEqual([4950, 6000]);
  });

  it('on a map with no job, reads latitude,longitude and steps in meters', () => {
    expect(pos('37.9021,-122.0611', bare)).toEqual([-122.0611, 37.9021]);
    const next = pos('@300<90', bare, [-122.06, 37.9]);
    expect(distance('map', [-122.06, 37.9], next)).toBeCloseTo(300, 3);
    expect(next[1]).toBeCloseTo(37.9, 9);
    expect(next[0]).toBeGreaterThan(-122.06);
  });

  it('says what is wrong in plain words', () => {
    const error = (text: string, ctx = grid, last?: Pos) => (parsePosition(text, ctx, last) as { error: string }).error;
    expect(error('@10,5')).toMatch(/no last point/);
    expect(error('@10<north', grid, POINTS['101'])).toMatch(/isn't an angle/);
    expect(error('@banana', grid, POINTS['101'])).toMatch(/@north,east or @distance<azimuth/);
    expect(error('999')).toMatch(/no point called “999”.*northing,easting/);
    expect(error('200,300', bare)).toMatch(/latitude,longitude/);
    expect(error('nowhere', bare)).toMatch(/latitude,longitude/);
  });
});

describe('the drawing tools', () => {
  it('a line grows a point at a time and ends on Done', () => {
    const t = new Tool('line', grid);
    expect(t.step()).toMatchObject({ expects: 'point', canFinish: false, canUndo: false });
    expect(t.finish().error).toMatch(/two points/);
    t.point(POINTS['101']);
    expect(t.step()).toMatchObject({ canFinish: false, canUndo: true });
    t.typed('@100<90');
    expect(t.step()).toMatchObject({ canFinish: true, canClose: false });
    t.typed('CP1');
    expect(t.step().canClose).toBe(true);
    const r = t.finish();
    expect(r.done).toBe(true);
    expect(r.made).toHaveLength(1);
    expect(r.made[0]).toMatchObject({ kind: 'line', frame: 'grid', color: '#1c7ed6' });
    expect(r.made[0].coords.map(feet)).toEqual([[5000, 6000], [5000, 6100], [5200, 6100]]);
  });

  it('the second tap of a double tap adds nothing, and Undo takes back a point', () => {
    const t = new Tool('line', grid);
    t.point([0, 0]);
    t.point([10, 0]);
    t.point([10, 0]);
    expect(t.picked).toHaveLength(2);
    t.typed('u');
    expect(t.picked).toEqual([[0, 0]]);
  });

  it('a line typed closed, or Close, makes a polygon; an empty line means Done', () => {
    const t = new Tool('line', grid);
    for (const p of ['101', '102', 'CP1']) t.typed(p);
    const closed = t.typed('c');
    expect(closed.done).toBe(true);
    expect(closed.made[0].kind).toBe('polygon');
    expect(closed.made[0].coords).toHaveLength(3);

    const open = new Tool('line', grid);
    open.typed('101');
    open.typed('102');
    expect(open.typed('').made[0].kind).toBe('line');
  });

  it('a polygon needs three corners', () => {
    const t = new Tool('polygon', grid);
    t.point([0, 0]);
    t.point([10, 0]);
    expect(t.finish().error).toMatch(/three corners/);
    t.point([10, 10]);
    const r = t.finish();
    expect(r.made[0]).toMatchObject({ kind: 'polygon' });
    expect(areaOf(r.made[0])).toBeCloseTo(50, 9);
  });

  it('a rectangle is two opposite corners, square to grid north', () => {
    const t = new Tool('rectangle', grid);
    t.typed('5000,6000');
    expect(t.point(pos('5000,6050')).error).toMatch(/opposite corner/);
    const r = t.typed('@100,50');
    expect(r.done).toBe(true);
    expect(r.made[0].kind).toBe('polygon');
    expect(r.made[0].coords.map(feet)).toEqual([[5000, 6000], [5000, 6050], [5100, 6050], [5100, 6000]]);
    expect(areaOf(r.made[0]) / FT ** 2).toBeCloseTo(5000, 6);
  });

  it('a circle is a center and a radius, typed or picked', () => {
    const typed = new Tool('circle', grid);
    typed.typed('101');
    expect(typed.step()).toMatchObject({ expects: 'radius' });
    expect(typed.step().prompt).toMatch(/radius in sft/);
    expect(typed.typed('0').error).toMatch(/more than nothing/);
    const a = typed.typed('25');
    expect(a.made[0]).toMatchObject({ kind: 'circle', coords: [POINTS['101']] });
    expect(a.made[0].radius! / FT).toBeCloseTo(25, 9);

    // A point called 102 is a point on the circle, not a radius of 102.
    const picked = new Tool('circle', grid);
    picked.typed('101');
    const b = picked.point(POINTS['102']);
    expect(b.made[0].radius! / FT).toBeCloseTo(100, 9);
  });

  it('the point tool keeps going until Done', () => {
    const t = new Tool('point', grid);
    const a = t.point([1, 2]);
    expect(a).toMatchObject({ done: false });
    expect(a.made[0]).toMatchObject({ kind: 'point', coords: [[1, 2]] });
    expect(t.typed('101').made[0].coords).toEqual([POINTS['101']]);
    expect(t.finish()).toEqual({ made: [], done: true });
  });

  it('a note is a place and then its words', () => {
    const t = new Tool('text', grid);
    t.typed('CP1');
    expect(t.step()).toMatchObject({ expects: 'text', prompt: 'Type the note.' });
    expect(t.typed('  ').error).toMatch(/Type the note/);
    // Words that look like a command or a point are still the note.
    const r = t.typed('101');
    expect(r.made[0]).toMatchObject({ kind: 'text', label: '101', coords: [POINTS.CP1] });
  });

  it('a pin is a place and then its label, which can be left off', () => {
    const t = new Tool('pin', grid);
    expect(t.step()).toMatchObject({ expects: 'point', canFinish: false });
    expect(t.finish().error).toMatch(/Tap where the pin goes/);
    t.typed('101');
    expect(t.step()).toMatchObject({ expects: 'text', canFinish: true, canUndo: false });
    // A tap while the label is being typed moves the pin.
    expect(t.point(POINTS.CP1)).toEqual({ made: [], done: false });
    expect(t.picked).toEqual([POINTS.CP1]);
    const r = t.typed(' Park here ');
    expect(r.done).toBe(true);
    expect(r.made[0]).toMatchObject({ kind: 'pin', label: 'Park here', coords: [POINTS.CP1], color: '#1c7ed6' });
    // Done with nothing typed: a pin with no label.
    const u = new Tool('pin', grid);
    u.point(POINTS['102']);
    const v = u.typed('');
    expect(v.done).toBe(true);
    expect(v.made[0]).toMatchObject({ kind: 'pin', coords: [POINTS['102']] });
    expect(v.made[0].label).toBeUndefined();
  });

  it('shows the shape as it grows', () => {
    const l = new Tool('line', grid);
    expect(l.preview([5, 5])).toEqual({ line: [], ring: [], points: [] });
    l.point([0, 0]);
    expect(l.preview([5, 5]).line).toEqual([[0, 0], [5, 5]]);
    expect(l.preview().line).toEqual([]);
    const r = new Tool('rectangle', grid);
    r.point([0, 0]);
    expect(r.preview([4, 2]).ring).toEqual([[0, 0], [4, 0], [4, 2], [0, 2]]);
    const c = new Tool('circle', grid);
    c.point([0, 0]);
    const ring = c.preview([3, 4]).ring;
    expect(ring.length).toBeGreaterThan(60);
    for (const p of ring) expect(Math.hypot(p[0], p[1])).toBeCloseTo(5, 9);
    const p = new Tool('polygon', grid);
    p.point([0, 0]);
    expect(p.preview([1, 0])).toMatchObject({ line: [[0, 0], [1, 0]], ring: [] });
    p.point([1, 0]);
    expect(p.preview([1, 1]).ring).toHaveLength(3);
  });

  it('says how far a line or polygon has got, so each tap is seen to land', () => {
    const l = new Tool('line', grid);
    expect(l.progress(METERS)).toBeUndefined();
    l.point([0, 0]);
    expect(l.progress(METERS)).toBe('1 point');
    l.point([3, 0]);
    l.point([3, 4]);
    expect(l.progress(METERS)).toBe('3 points · 7.000 m');
    const p = new Tool('polygon', grid);
    p.point([0, 0]);
    expect(p.progress(US_SURVEY_FEET)).toBe('1 corner');
    p.point([100 * FT, 0]);
    expect(p.progress(US_SURVEY_FEET)).toBe('2 corners');
    p.point([100 * FT, 50 * FT]);
    p.point([0, 50 * FT]);
    expect(p.progress(US_SURVEY_FEET)).toBe('4 corners · 5,000.00 sq ft');
    p.undo();
    expect(p.progress(US_SURVEY_FEET)).toBe('3 corners · 2,500.00 sq ft');
    const r = new Tool('rectangle', grid);
    r.point([0, 0]);
    expect(r.progress(METERS)).toBeUndefined();
  });
});

describe('the command box', () => {
  it('knows the commands by name and by their short forms', () => {
    expect(parseCommand('LINE')).toEqual({ run: 'tool', tool: 'line', args: [] });
    expect(parseCommand(' l ')).toEqual({ run: 'tool', tool: 'line', args: [] });
    expect(parseCommand('pl')).toMatchObject({ tool: 'line' });
    expect(parseCommand('REC')).toMatchObject({ tool: 'rectangle' });
    expect(parseCommand('rectangle')).toMatchObject({ tool: 'rectangle' });
    expect(parseCommand('c')).toMatchObject({ tool: 'circle' });
    expect(parseCommand('POL')).toMatchObject({ tool: 'polygon' });
    expect(parseCommand('po')).toMatchObject({ tool: 'point' });
    expect(parseCommand('T')).toMatchObject({ tool: 'text' });
    expect(parseCommand('PIN')).toMatchObject({ tool: 'pin' });
    expect(parseCommand('e')).toEqual({ run: 'erase' });
    expect(parseCommand('REVERSE')).toEqual({ run: 'reverse' });
    expect(parseCommand('rev')).toEqual({ run: 'reverse' });
    expect(parseCommand('u')).toEqual({ run: 'undo' });
    expect(parseCommand('redo')).toEqual({ run: 'redo' });
    expect(parseCommand('?')).toEqual({ run: 'help' });
    expect(parseCommand('')).toEqual({ error: '' });
    expect((parseCommand('spline') as { error: string }).error).toContain('“spline” isn\'t a command');
    expect(COMMAND_HELP).toMatch(/REVERSE \(REV\)/);
    expect(COMMAND_HELP).toMatch(/PIN 101 Park here/);
  });

  const run = (line: string, ctx = grid) => {
    const c = parseCommand(line);
    if (!('run' in c) || c.run !== 'tool') throw new Error('not a tool');
    return runInline(new Tool(c.tool, ctx), c.args);
  };

  it('draws a whole line from one typed line', () => {
    const r = run('L 101 102 CP1');
    expect(r).toMatchObject({ done: true });
    expect(r.error).toBeUndefined();
    expect(r.made[0].kind).toBe('line');
    expect(lengthOf(r.made[0]) / FT).toBeCloseTo(300, 6);
    expect(run('pl 101 102 CP1 c').made[0].kind).toBe('polygon');
    expect(run('POL 101 102 CP1').made[0].kind).toBe('polygon');
  });

  it('draws rectangles, circles, points and notes from one typed line', () => {
    expect(run('REC 5000,6000 @100,50').made[0].coords).toHaveLength(4);
    expect(run('c 101 25').made[0].radius! / FT).toBeCloseTo(25, 9);
    expect(run('PO 5000,6000 5010,6000').made.map((f) => f.kind)).toEqual(['point', 'point']);
    expect(run('T CP1 Stay off the fresh concrete').made[0]).toMatchObject({ kind: 'text', label: 'Stay off the fresh concrete', coords: [POINTS.CP1] });
    expect(run('PIN 5000,6000 Park here')).toMatchObject({ done: true, made: [{ kind: 'pin', label: 'Park here', coords: [POINTS['101']] }] });
    // A pin given only its place has no label, and isn't left waiting for one.
    const bare = run('pin CP1');
    expect(bare).toMatchObject({ done: true, made: [{ kind: 'pin', coords: [POINTS.CP1] }] });
    expect(bare.made[0].label).toBeUndefined();
  });

  it('half a command waits for the rest', () => {
    const c = parseCommand('L 101');
    if (!('run' in c) || c.run !== 'tool') throw new Error('not a tool');
    const tool = new Tool(c.tool, grid);
    expect(runInline(tool, c.args)).toEqual({ made: [], done: false });
    expect(tool.picked).toEqual([POINTS['101']]);
    expect(run('c 101')).toEqual({ made: [], done: false });
    expect(run('LINE')).toEqual({ made: [], done: false });
  });

  it('makes nothing when part of the line makes no sense', () => {
    const r = run('L 101 102 nowhere');
    expect(r.made).toEqual([]);
    expect(r.done).toBe(true);
    expect(r.error).toMatch(/no point called “nowhere”/);
    expect(run('PO 5000,6000 nowhere').made).toEqual([]);
  });
});

describe('saying what a feature is', () => {
  const f = (kind: SketchFeature['kind'], coords: Pos[], radius?: number): SketchFeature => ({ id: 'x', kind, frame: 'grid', coords, radius });
  it('gives lengths and areas in the job\'s unit', () => {
    expect(describeFeature(f('line', [[0, 0], [100 * FT, 0]]), US_SURVEY_FEET)).toBe('Line · 100.000 sft · azimuth 90.0000°');
    expect(describeFeature(f('line', [[0, 0], [3, 0], [3, 4]]), METERS)).toBe('Line · 7.000 m · 3 points');
    expect(describeFeature(f('polygon', [[0, 0], [100 * FT, 0], [100 * FT, 50 * FT], [0, 50 * FT]]), US_SURVEY_FEET)).toBe('Polygon · 4 corners · 5,000.00 sq ft · 300.000 sft round');
    expect(describeFeature(f('circle', [[0, 0]], 10), METERS)).toBe('Circle · radius 10.000 m · 314.16 m²');
    expect(describeFeature(f('point', [[0, 0]]), METERS)).toBe('Point');
    expect(describeFeature(f('text', [[0, 0]]), METERS)).toBe('Note');
  });
});
