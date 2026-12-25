// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codedJob, FOOT } from '../fixtures/coded-job';
import { readDxf, type DxfFile, type DxfRecord } from '../fixtures/read-dxf';
import { parseFxl } from '../fxl';
import { parseJxl } from '../jxl';
import { lineworkFor } from '../linework';
import { METERS } from '../properties';
import { LAYERS, planDxf } from './drawing';
import { buildPlan, type Plan } from './plan';
import type { StockSheet } from './layout';
import { SHEETS, type SheetOptions } from './sheet';

const library = parseFxl(readFileSync('src/fixtures/library.fxl', 'utf8'), 'library.fxl');
const colors = { point: () => '#c2410c', line: (_code: string, color?: string) => color ?? '#1d4ed8' };

/** The made-up coded job as a plan, in US survey feet. */
function codedPlan(): Plan {
  const doc = codedJob();
  return buildPlan(doc, lineworkFor(doc, library, FOOT), library, colors);
}

/** The same plan moved by a function, for a job that lies along a diagonal or is in meters. */
function moved(plan: Plan, to: (x: number, y: number) => [number, number]): Plan {
  return {
    ...plan,
    points: plan.points.map((p) => ({ ...p, x: to(p.x, p.y)[0], y: to(p.x, p.y)[1] })),
    lines: plan.lines.map((l) => ({ ...l, pts: l.pts.map(([x, y]) => to(x, y)) })),
  };
}

const options: SheetOptions = { sheet: 'letter', title: 'Coded job', system: 'NAD83(2011) / California zone 3', date: '19 December 2026', surveyed: '14 – 16 December 2026', labels: { name: true }, library, rotation: 'fit' };

const save = (name: string, bytes: Uint8Array) => {
  if (process.env.DXF_OUT) writeFileSync(`${process.env.DXF_OUT}/${name}.dxf`, bytes);
};

const model = (file: DxfFile) => file.section('ENTITIES').filter((r) => r.get(67) !== '1');
const paper = (file: DxfFile) => file.section('ENTITIES').filter((r) => r.get(67) === '1');
const layers = (file: DxfFile) => new Map(file.section('TABLES').filter((r) => r.type === 'LAYER').map((r) => [r.get(2)!, r]));
/** The window onto the model: the second viewport of the sheet. */
const view = (file: DxfFile) => paper(file).filter((r) => r.type === 'VIEWPORT')[1];
const corners = (r: DxfRecord) => r.all(10).map((x, i) => [Number(x), Number(r.all(20)[i])]);

describe('a plan as a DXF drawing', () => {
  const plan = codedPlan();
  const made = planDxf(plan, options);
  const file = readDxf(made.bytes);
  save('coded-letter', made.bytes);
  // Feet of the job to a millimeter of paper, at 40 feet to the inch.
  const k = 40 / 25.4;

  it('is at the scale and on the sheet the PDF plan would be', () => {
    expect(made.layout.scale.text).toBe('1 in = 40 ft');
    expect(made.layout.rotation).toBe(0);
    expect(made.sheet).toBe('Letter');
    expect(file.header.get('$ACADVER')).toEqual([[1, 'AC1018']]);
    // US survey feet.
    expect(file.header.get('$INSUNITS')).toEqual([[70, '21']]);
    // Dashes are lengths in the model, so paper space must not scale them again.
    expect(file.header.get('$PSLTSCALE')).toEqual([[70, '0']]);
  });

  it("puts each code on its library layer, with the layer's color", () => {
    expect(made.layers).toEqual(['Roadbed', 'Roadside', 'Structures', 'CP', 'Vegetation']);
    const table = layers(file);
    for (const name of [...made.layers, '0', ...Object.values(LAYERS)]) expect(table.has(name), name).toBe(true);
    // The library draws concrete in white, which a drawing shows as black or
    // white to suit its background: color 7, with no fixed color.
    expect(table.get('Roadbed')!.get(62)).toBe('7');
    expect(table.get('Roadbed')!.get(420)).toBeUndefined();
    // The fence's brown.
    expect(table.get('Roadside')!.num(420)).toBe(0xa52a2a);
    // The viewport's outline is there to pick, not to plot.
    expect(table.get('VIEWPORT')!.get(290)).toBe('0');
  });

  it('keeps the points where the job has them, with their elevations', () => {
    const points = model(file).filter((r) => r.type === 'POINT');
    expect(points).toHaveLength(18);
    expect([points[0].num(10), points[0].num(20), points[0].num(30)]).toEqual([6000020, 2000020, 100]);
    expect(points[0].get(8)).toBe('CP');
    const last = points[points.length - 1];
    expect([last.num(10), last.num(20)]).toEqual([6000060, 2000205]);
    expect(last.num(30)).toBeCloseTo(100 + 17 * 0.37, 6);
    expect(last.get(8)).toBe('Vegetation');
    // A point on a layer of another color carries its own.
    const onConcrete = points.find((r) => r.get(8) === 'Roadbed')!;
    expect(onConcrete.num(420)).toBe(0xc2410c);
    expect(points[0].get(420)).toBeUndefined();
    // A point itself is a dot: what shows is its symbol, or the dot drawn for a point with none.
    expect(file.header.get('$PDMODE')).toEqual([[70, '0']]);
    const dots = model(file).filter((r) => r.type === 'INSERT' && r.get(2) === 'OFV_DOT');
    const symbols = model(file).filter((r) => r.type === 'INSERT' && r.get(2)!.startsWith('SYM_'));
    expect(dots.length + symbols.length).toBe(points.length);
    // A millimeter across on paper, at the point.
    expect([dots[0].num(10), dots[0].num(20)]).toEqual([6000020, 2000020]);
    expect(dots[0].num(41)).toBeCloseTo(1 * k, 5);
  });

  it('draws the linework as polylines: a dashed edge with its curve, a fence and a closed building', () => {
    const lines = model(file).filter((r) => r.type === 'LWPOLYLINE');
    expect(lines.map((r) => r.get(8))).toEqual(['Roadbed', 'Roadside', 'Structures']);
    const [concrete, fence, building] = lines;
    // The curve is drawn as short chords through the shots.
    expect(concrete.num(90)).toBeGreaterThan(50);
    expect(corners(concrete)[0]).toEqual([6000040, 2000060]);
    expect(corners(concrete).at(-1)).toEqual([6000275, 2000220]);
    expect(concrete.get(6)).toBe('Dashed 3-1');
    expect(concrete.num(48)).toBeCloseTo(2.35, 6);
    expect(fence.get(6)).toBeUndefined();
    expect(corners(fence)).toEqual([
      [6000040, 2000030],
      [6000180, 2000028],
      [6000330, 2000060],
    ]);
    // Closed, with the first corner written once.
    expect(building.num(70) & 1).toBe(1);
    expect(corners(building)).toEqual([
      [6000080, 2000120],
      [6000160, 2000120],
      [6000160, 2000180],
      [6000080, 2000180],
    ]);
    // The library's 1.5 mm dash and 0.5 mm gap, as inches on paper: LTSCALE is the plot's scale, feet to an inch of paper.
    const dashed = file.section('TABLES').find((r) => r.type === 'LTYPE' && r.get(2) === 'Dashed 3-1')!;
    expect(dashed.all(49).map(Number)[0]).toBeCloseTo(1.5 / 25.4, 5);
    expect(dashed.all(49).map(Number)[1]).toBeCloseTo(-0.5 / 25.4, 5);
    expect(dashed.num(40)).toBeCloseTo(2 / 25.4, 5);
    expect(Number(file.header.get('$LTSCALE')![0][1])).toBeCloseTo(25.4 * k, 5);
  });

  it('writes every point’s name, elevation and code, with the kinds not asked for switched off', () => {
    const texts = model(file).filter((r) => r.type === 'TEXT');
    for (const layer of [LAYERS.names, LAYERS.elevations, LAYERS.codes]) expect(texts.filter((r) => r.get(8) === layer)).toHaveLength(18);
    const table = layers(file);
    // A layer that is off has its color written negative.
    expect(table.get(LAYERS.names)!.num(62)).toBeGreaterThan(0);
    expect(table.get(LAYERS.elevations)!.num(62)).toBeLessThan(0);
    expect(table.get(LAYERS.codes)!.num(62)).toBeLessThan(0);
    const [name, elevation, code] = texts;
    expect([name.get(1), elevation.get(1), code.get(1)]).toEqual(['CP1', '100.00', 'CP']);
    // Capitals 0.08 inch high on paper: 3.2 feet at 40 feet to the inch.
    for (const t of texts) expect(t.num(40)).toBeCloseTo(3.2, 6);
    // To the right of the point, the name above and the code below.
    expect(name.num(10)).toBeGreaterThan(6000020);
    expect(name.num(10)).toBe(elevation.num(10));
    expect(name.num(20)).toBeCloseTo(2000020 + 0.9 * 3.2, 5);
    expect(elevation.num(20)).toBeCloseTo(2000020 - 0.5 * 3.2, 5);
    expect(code.num(20)).toBeCloseTo(2000020 - 1.9 * 3.2, 5);
  });

  it('draws a library symbol once, as a block, and places it on each point', () => {
    const blocks = file.section('BLOCKS');
    // The fence's marks along it are a block too (below).
    expect(blocks.filter((r) => r.type === 'BLOCK').map((r) => r.get(2))).toEqual(['*Model_Space', '*Paper_Space', 'LS_Fence', 'OFV_DOT', 'SYM_Circle']);
    const start = blocks.findIndex((r) => r.get(2) === 'SYM_Circle');
    expect(blocks[start + 1].type).toBe('CIRCLE');
    // On layer 0, so the symbol takes the layer it is placed on.
    expect(blocks[start + 1].get(8)).toBe('0');
    const reach = blocks[start + 1].num(40);
    const inserts = model(file).filter((r) => r.type === 'INSERT' && r.get(2) === 'SYM_Circle');
    expect(inserts.map((r) => [r.get(2), r.get(8), r.num(10), r.num(20)])).toEqual([
      ['SYM_Circle', 'Vegetation', 6000220, 2000190],
      ['SYM_Circle', 'Vegetation', 6000300, 2000110],
      ['SYM_Circle', 'Vegetation', 6000060, 2000205],
    ]);
    // 1.5 mm from the point to the symbol's edge on paper.
    for (const r of inserts) expect(r.num(41) * reach).toBeCloseTo(1.5 * k, 5);
  });

  it('lays the sheet out in inches with a window onto the model at the plot scale', () => {
    const layout = file.section('OBJECTS').filter((r) => r.type === 'LAYOUT')[1];
    expect(layout.all(1)[1]).toBe('Letter');
    expect([layout.num(11), layout.num(21)]).toEqual([11, 8.5]);
    // Millimeters to the paper unit: inches.
    expect(layout.num(72)).toBe(0);
    const v = view(file);
    expect(v.get(8)).toBe(LAYERS.viewport);
    const { area } = made.layout;
    expect(v.num(40)).toBeCloseTo(area.w / 25.4, 5);
    expect(v.num(41)).toBeCloseTo(area.h / 25.4, 5);
    // An inch of sheet is 40 feet of the job.
    expect(v.num(45) / v.num(41)).toBeCloseTo(40, 5);
    expect(v.num(51)).toBe(0);
    // Locked, so a zoom inside it can't change the scale.
    expect(v.num(90) & 16384).toBe(16384);
    // The middle of the window looks at the middle of the job.
    expect(v.num(12)).toBeCloseTo(6000200, 0);
    expect(v.num(22)).toBeCloseTo(2000125, 0);
  });

  it('draws the border, title strip, scale bar and grid ticks on the sheet', () => {
    const sheet = paper(file);
    const texts = sheet.filter((r) => r.type === 'TEXT').map((r) => r.get(1));
    expect(texts).toContain('Coded job');
    expect(texts).toContain('Scale 1 in = 40 ft');
    // The title strip's two dates: when the data was measured and when the sheet was made.
    expect(texts).toContain('Prepared: 19 December 2026');
    expect(texts.some((t) => /^Field data: 14 .+ 16 December 2026$/.test(t ?? ''))).toBe(true);
    expect(texts.some((t) => t?.includes('California zone 3'))).toBe(true);
    // Grid ticks carry their coordinates.
    expect(sheet.filter((r) => r.get(8) === LAYERS.ticks && r.type === 'LINE').length).toBeGreaterThan(8);
    expect(sheet.filter((r) => r.get(8) === LAYERS.ticks && r.type === 'TEXT').some((r) => /^E 6,000,[0-9]00$/.test(r.get(1)!))).toBe(true);
    // The border is half an inch in from the sheet's edges.
    const border = sheet.find((r) => r.type === 'LWPOLYLINE' && r.get(8) === LAYERS.sheet)!;
    expect(corners(border)[0]).toEqual([0.5, 0.5]);
    // Everything on the sheet is inside the sheet.
    for (const r of sheet.filter((x) => x.type !== 'VIEWPORT')) {
      for (const x of r.all(10)) expect(Number(x)).toBeGreaterThanOrEqual(0);
      for (const x of r.all(10)) expect(Number(x)).toBeLessThanOrEqual(11);
      for (const y of r.all(20)) expect(Number(y)).toBeLessThanOrEqual(8.5);
    }
  });

  it('turns the view, and keeps the text level, when the sheet is turned to fit the job', () => {
    // The job stretched and laid along a diagonal.
    const t = (35 * Math.PI) / 180;
    const diagonal = moved(plan, (x, y) => [6000000 + (x - 6000000) * Math.cos(t) * 2 - (y - 2000000) * Math.sin(t), 2000000 + (x - 6000000) * Math.sin(t) * 2 + (y - 2000000) * Math.cos(t)]);
    const turned = planDxf(diagonal, { ...options, sheet: 'tabloid', labels: { name: true, elevation: true, code: true } });
    save('turned-tabloid', turned.bytes);
    const f = readDxf(turned.bytes);
    const { rotation, scale, area } = turned.layout;
    expect(Math.abs(rotation)).toBeGreaterThan(20);
    expect(turned.sheet).toBe('11x17');
    const v = view(f);
    expect(v.num(51)).toBeCloseTo(rotation, 4);
    expect(v.num(45) / v.num(41)).toBeCloseTo(scale.value, 4);
    // The view's center is given in the turned view's own axes: turned back,
    // it is the place in the job that the middle of the drawing area shows.
    const [cx, cy] = turned.layout.toPlan(area.x + area.w / 2, area.y + area.h / 2);
    const r = (rotation * Math.PI) / 180;
    const [vx, vy] = [v.num(12), v.num(22)];
    expect(vx * Math.cos(r) + vy * Math.sin(r)).toBeCloseTo(cx, 2);
    expect(-vx * Math.sin(r) + vy * Math.cos(r)).toBeCloseTo(cy, 2);
    // Text is turned the other way, to read level on the sheet.
    const texts = model(f).filter((x) => x.type === 'TEXT');
    for (const x of texts) expect(x.num(50)).toBeCloseTo((((-rotation % 360) + 360) % 360), 4);
    // No layer is off when every kind of text is asked for.
    for (const layer of [LAYERS.names, LAYERS.elevations, LAYERS.codes]) expect(layers(f).get(layer)!.num(62)).toBeGreaterThan(0);
    // The symbols are turned level too; a line's marks run with the line.
    for (const x of model(f).filter((y) => y.type === 'INSERT' && y.get(2)!.startsWith('SYM_'))) expect(x.num(50)).toBeCloseTo((((-rotation % 360) + 360) % 360), 4);
  });

  it("puts a line style's marks along the line, every repeat, turned to run with it", () => {
    // The fence's crosses and F: one repeat of the style is a block in paper millimeters, on layer 0.
    const blocks = file.section('BLOCKS');
    const start = blocks.findIndex((r) => r.type === 'BLOCK' && r.get(2) === 'LS_Fence');
    const inBlock = blocks.slice(start + 1, blocks.findIndex((r, i) => i > start && r.type === 'ENDBLK'));
    expect(inBlock.map((r) => [r.type, r.get(8)])).toEqual([
      ['LINE', '0'],
      ['TEXT', '0'],
    ]);
    const marks = model(file).filter((r) => r.type === 'INSERT' && r.get(2) === 'LS_Fence');
    // Every 5 mm of paper at the style's scale of 3, along 140 + 157 feet of fence.
    const period = 5 * 3 * k;
    // The last repeat runs off the end of the fence before its first mark, so it is left out.
    expect(marks.length).toBe(Math.floor((Math.hypot(140, 2) + Math.hypot(150, 32)) / period));
    // On the fence's layer, scaled from millimeters to feet at the plot scale, from its first point, along its first leg.
    expect(marks[0].get(8)).toBe('Roadside');
    expect([marks[0].num(10), marks[0].num(20)]).toEqual([6000040, 2000030]);
    expect(marks[0].num(41)).toBeCloseTo(3 * k, 6);
    expect(marks[0].num(50)).toBeCloseTo(360 + (Math.atan2(-2, 140) * 180) / Math.PI, 4);
    expect(marks.at(-1)!.num(50)).toBeCloseTo((Math.atan2(32, 150) * 180) / Math.PI, 4);
  });

  it('draws the marks of a style that has no line under them, such as a tree line', () => {
    const marksOnly = { ...plan, lines: plan.lines.map((l) => (l.style?.name === 'Fence' ? { ...l, style: { ...l.style, base: 'none' as const } } : l)) };
    const f = readDxf(planDxf(marksOnly, options).bytes);
    expect(model(f).filter((r) => r.type === 'LWPOLYLINE').map((r) => r.get(8))).toEqual(['Roadbed', 'Structures']);
    expect(model(f).filter((r) => r.type === 'INSERT' && r.get(2) === 'LS_Fence').length).toBeGreaterThan(10);
  });

  it('runs the marks the other way along a line drawn the other way', () => {
    const doc = codedJob();
    const lw = lineworkFor(doc, library, FOOT, undefined, new Set(['FENCL@110']));
    expect(lw.figures.find((f) => f.code === 'FENCL')!.reversed).toBe(true);
    const back = readDxf(planDxf(buildPlan(doc, lw, library, colors), options).bytes);
    const fence = model(back).filter((r) => r.type === 'LWPOLYLINE' && r.get(8) === 'Roadside')[0];
    expect(corners(fence)).toEqual([
      [6000330, 2000060],
      [6000180, 2000028],
      [6000040, 2000030],
    ]);
    const marks = model(back).filter((r) => r.type === 'INSERT' && r.get(2) === 'LS_Fence');
    expect([marks[0].num(10), marks[0].num(20)]).toEqual([6000330, 2000060]);
    // Pointing back along the fence: the crosses and the F lean the other way, and anything on one side is on the other.
    expect(marks[0].num(50)).toBeCloseTo(180 + (Math.atan2(32, 150) * 180) / Math.PI, 4);
  });

  it('keeps north up when asked', () => {
    const t = (35 * Math.PI) / 180;
    const diagonal = moved(plan, (x, y) => [6000000 + (x - 6000000) * Math.cos(t) * 2 - (y - 2000000) * Math.sin(t), 2000000 + (x - 6000000) * Math.sin(t) * 2 + (y - 2000000) * Math.cos(t)]);
    const f = readDxf(planDxf(diagonal, { ...options, sheet: 'tabloid', rotation: 'north' }).bytes);
    expect(view(f).num(51)).toBe(0);
    for (const x of model(f).filter((y) => y.type === 'TEXT')) expect(x.get(50)).toBeUndefined();
  });

  it('draws in black alone when asked', () => {
    const f = readDxf(planDxf(plan, { ...options, color: false }).bytes);
    for (const name of made.layers) {
      expect(layers(f).get(name)!.get(62), name).toBe('7');
      expect(layers(f).get(name)!.get(420), name).toBeUndefined();
    }
    for (const r of model(f)) expect(r.get(420), r.type).toBeUndefined();
  });

  it('lays a metric job out in millimeters', () => {
    const metric: Plan = { ...moved(plan, (x, y) => [x * FOOT, y * FOOT]), unit: METERS };
    metric.points = metric.points.map((p) => ({ ...p, z: p.z === undefined ? undefined : p.z * FOOT }));
    const out = planDxf(metric, { ...options, labels: { name: true, elevation: true } });
    save('metric-letter', out.bytes);
    const f = readDxf(out.bytes);
    expect(out.layout.scale.text).toBe('1:500');
    expect(f.header.get('$INSUNITS')).toEqual([[70, '6']]);
    const layout = f.section('OBJECTS').filter((r) => r.type === 'LAYOUT')[1];
    expect([layout.num(11), layout.num(21)]).toEqual([279.4, 215.9]);
    // A millimeter of sheet is half a meter of the job.
    const v = view(f);
    expect(v.num(45) / v.num(41)).toBeCloseTo(0.5, 6);
    // Capitals 2 mm high on paper are a meter high at 1:500, and elevations have three decimals.
    const texts = model(f).filter((r) => r.type === 'TEXT');
    expect(texts[0].num(40)).toBeCloseTo(1, 6);
    expect(texts[1].get(1)).toBe((100 * FOOT).toFixed(3));
  });

  it('draws the sample job on each sheet', () => {
    const doc = parseJxl(readFileSync('public/sample.jxl', 'utf8'));
    // The map places points by latitude and longitude; a plan needs those too.
    for (const p of doc.points) {
      p.coords.mapLat ??= p.coords.lat;
      p.coords.mapLon ??= p.coords.lon;
    }
    const sample = buildPlan(doc, lineworkFor(doc, library, 1), library, colors);
    for (const sheet of Object.keys(SHEETS) as StockSheet[]) {
      const out = planDxf(sample, { sheet, title: 'Sample job', system: doc.crs.projection?.label, labels: { name: true, code: true }, library, rotation: 'fit' });
      save(`sample-${sheet}`, out.bytes);
      const f = readDxf(out.bytes);
      expect(out.layout.fits).toBe(true);
      expect(model(f).filter((r) => r.type === 'POINT')).toHaveLength(sample.points.length);
      const layout = f.section('OBJECTS').filter((r) => r.type === 'LAYOUT')[1];
      const mm = sample.unit.label === 'm' ? 1 : 25.4;
      // The paper is the sheet, but for the corner record's sketch: that is a box on a letter page.
      expect(layout.num(11)).toBeCloseTo((SHEETS[sheet].paper?.width ?? SHEETS[sheet].width) / mm, 6);
      expect(layout.num(21)).toBeCloseTo((SHEETS[sheet].paper?.height ?? SHEETS[sheet].height) / mm, 6);
      // Every byte is a character of the drawing's code page.
      expect(f.records.at(-1)!.type).toBe('EOF');
    }
  });
});
