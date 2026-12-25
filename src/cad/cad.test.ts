// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Drawing } from '../dwg/author.js';
import { openDwg } from '../dwg/index.js';
import { planDxf } from '../export/drawing';
import { planDwg } from '../export/dwgout';
import { SHEETS } from '../export/layout';
import type { Plan } from '../export/plantypes';
import { readDxf } from '../fixtures/read-dxf';
import { parseFxl } from '../fxl';
import { OPEN_FEATURE_LIBRARY as LIB } from '../ofl/index.ts';
import { civil3dLisp, civilStyleName, figurePrefixes, figurePrefixList, LINE_POINT_STYLE } from './civil3d';
import { compileShx, readShx, shapeBytes, traceShape } from './shx';
import { blockName, cadStandards, codeRows, codeTable, INCH, linFile, linetypeName, shapeFiles, SHAPE_FILE } from './standards';
import { templateDxf, templateFiles } from './template';

const standards = cadStandards();
const seed = new Uint8Array(readFileSync('src/dwg/seed/blank-2018.dwg'));
const library = parseFxl(readFileSync('public/libraries/OpenFeatureLibrary.fxl', 'utf8'), 'OpenFeatureLibrary.fxl');

describe("the library's CAD standards", () => {
  it('has a layer for every layer, a block for every symbol and a linetype for every line style but the solid one', () => {
    expect(standards.layers.map((l) => l.name)).toEqual(LIB.layers.map((l) => l.name));
    expect(standards.blocks).toHaveLength(LIB.symbols.length);
    expect(new Set(standards.blocks.map((b) => b.name)).size).toBe(standards.blocks.length);
    expect(standards.linetypes.map((l) => l.style)).toEqual(LIB.lineStyles.filter((s) => s.name !== 'Solid').map((s) => s.name));
    expect(new Set(standards.linetypes.map((l) => l.name)).size).toBe(standards.linetypes.length);
    // Names a LINETYPE command takes: no spaces.
    for (const lt of standards.linetypes) expect(lt.name).toMatch(/^OFL_[A-Z0-9_]+$/);
    for (const b of standards.blocks) expect(b.name).toMatch(/^OFL_[A-Z0-9_]+$/);
  });

  it('makes each linetype one repeat of its line style, in inches on paper, at the scale the codes draw it', () => {
    for (const lt of standards.linetypes) {
      const style = LIB.lineStyles.find((s) => s.name === lt.style)!;
      const length = lt.pattern.reduce((sum, v) => sum + Math.abs(v), 0);
      expect(length, lt.name).toBeCloseTo((style.period * lt.scale) / INCH, 2);
      // A linetype begins with a dash and holds twelve dashes and gaps at most.
      expect(lt.pattern[0], lt.name).toBeGreaterThan(0);
      expect(lt.pattern.length, lt.name).toBeGreaterThanOrEqual(2);
      expect(lt.pattern.length, lt.name).toBeLessThanOrEqual(12);
      // Its marks are one shape; its letters are text, each after a gap.
      const marks = style.marks.filter((m) => m.kind !== 'text');
      expect(lt.inserts.filter((n) => n.shape).length, lt.name).toBe(marks.length ? 1 : 0);
      expect(lt.inserts.filter((n) => n.text !== undefined).map((n) => n.text), lt.name).toEqual(style.marks.flatMap((m) => (m.kind === 'text' ? [m.text] : [])));
      for (const n of lt.inserts) if (n.text !== undefined) expect(lt.pattern[n.after], lt.name).toBeLessThan(0);
      expect(new Set(lt.inserts.map((n) => n.after)).size, lt.name).toBe(lt.inserts.length);
    }
    // A fence: a solid line in two dashes, its cross drawn from where the repeat begins.
    const fence = standards.linetypes.find((l) => l.style === 'Fence')!;
    expect(fence.pattern).toEqual([0.0984, 0.0984]);
    expect(fence.inserts).toEqual([{ after: 0, shape: { name: 'FENCE', number: expect.any(Number) }, scale: 0.03937, x: -0.0984, y: 0 }]);
    // A water line is used at twice its drawn size: an 8 mm dash, and a W 2 mm high in the gap.
    const water = standards.linetypes.find((l) => l.style === 'Water line')!;
    expect(water.scale).toBe(2);
    expect(water.pattern[0]).toBeCloseTo(8 / INCH, 3);
    expect(water.inserts).toEqual([{ after: 1, text: 'W', scale: 0.0787, x: 0, y: -0.0394 }]);
  });

  it('draws each shape as the marks of its line style, to a fiftieth of a millimeter', () => {
    expect(standards.shapes.length).toBe(LIB.lineStyles.filter((s) => s.marks.some((m) => m.kind !== 'text')).length);
    for (const shape of standards.shapes) {
      expect(shape.name).toMatch(/^[A-Z0-9_]+$/);
      expect(shape.bytes.at(-1)).toBe(0);
      expect(shape.bytes.length).toBeLessThan(2000);
      for (const b of shape.bytes) expect(Math.abs(b)).toBeLessThanOrEqual(127);
    }
    // A fence's cross: two strokes through (2.5, 0), half a millimeter each way.
    const fence = traceShape(standards.shapes.find((s) => s.name === 'FENCE')!.bytes);
    expect(fence).toEqual([
      { from: [2, -0.5], to: [3, 0.5], bulge: 0 },
      { from: [2, 0.5], to: [3, -0.5], bulge: 0 },
    ]);
    // A half circle is one arc of full bulge, and a whole one two; a long line is cut into steps a shape can take.
    expect(traceShape(shapeBytes([{ kind: 'arc', x: 1, y: 0, radius: 0.5, start: 0, delta: 180 }]))).toEqual([{ from: [1.5, 0], to: [0.5, 0], bulge: 1 }]);
    expect(traceShape(shapeBytes([{ kind: 'arc', x: 0, y: 0, radius: 0.3, start: 0, delta: 360 }])).map((s) => s.bulge)).toEqual([1, 1]);
    const long = traceShape(shapeBytes([{ kind: 'line', x1: 0, y1: 0.55, x2: 4, y2: 0.55 }]));
    expect(long.length).toBeGreaterThan(1);
    expect(long[0].from[0]).toBe(0);
    expect(long[0].from[1]).toBeCloseTo(0.55, 1);
    expect(long.at(-1)!.to[0]).toBe(4);
    // A clockwise arc has a negative bulge.
    expect(traceShape(shapeBytes([{ kind: 'arc', x: 0.5, y: 0, radius: 0.5, start: 180, delta: -180 }]))[0].bulge).toBe(-1);
  });

  it('compiles the shapes into a shape file that reads back the same', () => {
    const { shx, shp } = shapeFiles(standards);
    expect(String.fromCharCode(...shx.slice(0, 24))).toBe('AutoCAD-86 shapes 1.0\r\n\x1a');
    expect(String.fromCharCode(...shx.slice(-3))).toBe('EOF');
    expect(readShx(shx)).toEqual(standards.shapes);
    expect(readShx(compileShx([{ number: 130, name: 'TICK', bytes: [1, -4, 0] }]))).toEqual([{ number: 130, name: 'TICK', bytes: [1, -4, 0] }]);
    // The source names each shape with its number and how many bytes follow, and no number begins with a 0, which a .shp reads as hexadecimal.
    for (const s of standards.shapes) expect(shp).toContain(`*${s.number},${s.bytes.length},${s.name}\r\n`);
    expect(shp).not.toMatch(/(^|,)-?0\d/m);
  });

  it('writes the linetypes as a .lin file and every code as a row of a table', () => {
    const lin = linFile(standards);
    expect(lin).toContain(`*OFL_FENCE,Fence\r\nA,.0984,[FENCE,${SHAPE_FILE},S=.03937,X=-.0984],.0984\r\n`);
    expect(lin).toContain('*OFL_WATER_LINE,Water line\r\nA,.315,-.0472,["W",STANDARD,S=.0787,U=0,Y=-.0394],-.1173\r\n');
    expect(lin.match(/^\*/gm)).toHaveLength(standards.linetypes.length);
    const rows = codeTable().trim().split('\r\n');
    expect(rows).toHaveLength(LIB.features.length + 1);
    expect(rows[0]).toBe('Code,Name,Kind,Category,Layer,Color,Linetype,Linetype scale,Block,Symbol size (in),Surface');
    // The color is the template layer's: the library's B0BEC5 and C0A16B, darkened to read on white paper.
    expect(rows).toContain('AC,Asphalt edge,line,Roadway,Asphalt,909BA1,Continuous,1,,,Ground');
    expect(rows).toContain('FNC,Fence,line,Site,Fences and Gates,B39664,OFL_FENCE,1,,,None');
    // Every row names a linetype or a block the template has.
    const known = new Set(['Continuous', ...standards.linetypes.map((l) => l.name), ...standards.blocks.map((b) => b.name)]);
    for (const f of LIB.features) expect(known.has(f.kind === 'point' ? blockName(f.style) : LIB.lineStyles.find((s) => s.name === f.style)!.name === 'Solid' ? 'Continuous' : linetypeName(f.style)), f.code).toBe(true);
  });

  it("draws each block as the library's own symbol, so a plan and the template agree", () => {
    for (const b of standards.blocks) {
      const strokes = library.symbols.get(b.symbol)!.strokes;
      expect(strokes.map((s) => s.kind), b.symbol).toEqual(b.prims.map((p) => p.kind));
      b.prims.forEach((p, i) => {
        const s = strokes[i];
        if (p.kind === 'line' && s.kind === 'line') expect(s.points.flat().map((v) => Number(v.toFixed(4)))).toEqual([p.x1, p.y1, p.x2, p.y2].map((v) => Number(v.toFixed(4))));
        if (p.kind === 'arc' && s.kind === 'arc') expect([s.x, s.y, s.radius].map((v) => Number(v.toFixed(4)))).toEqual([p.x, p.y, p.radius].map((v) => Number(v.toFixed(4))));
        if (p.kind === 'text' && s.kind === 'text') expect([s.text, Number(s.x.toFixed(4)), Number(s.y.toFixed(4)), s.height]).toEqual([p.text, Number(p.x.toFixed(4)), Number(p.y.toFixed(4)), p.height]);
      });
    }
  });
});

/** A made-up job coded with the library: a fence, a water line, an asphalt edge and two points with symbols. */
function codedPlan(): Plan {
  const style = (name: string) => library.lineStyles.get(name)!;
  const feature = (code: string) => LIB.features.find((f) => f.code === code)!;
  const line = (code: string, pts: [number, number][]): Plan['lines'][number] => {
    const f = feature(code);
    return { code, description: f.name, color: '#1d4ed8', polygon: false, style: style(f.style), styleScale: f.scale, layer: f.layer, pts: pts.map(([x, y]) => [6000000 + x, 2000000 + y]) };
  };
  const point = (name: string, code: string, x: number, y: number, index: number): Plan['points'][number] => {
    const f = feature(code);
    return { index, name, code, x: 6000000 + x, y: 2000000 + y, z: 100, color: '#c2410c', symbol: f.style, layer: f.layer, onLine: false };
  };
  return {
    unit: { label: 'sft', meters: 1200 / 3937 },
    frame: 'grid',
    points: [point('1', LIB.features.find((f) => f.kind === 'point')!.code, 0, 0, 0), point('2', LIB.features.filter((f) => f.kind === 'point')[5].code, 200, 120, 1)],
    lines: [line('FNC', [[0, 0], [200, 0], [200, 120]]), line('UW', [[0, 20], [200, 20]]), line('AC', [[0, 60], [200, 60]])],
    fitted: { count: 0, worst: 0 },
  };
}

describe('a plan drafted with the template in it', () => {
  const options = { sheet: 'tabloid', title: '12-345 Elm Court', labels: { name: true }, library, rotation: 'north' } as const;
  const drawn = planDxf(codedPlan(), options, { standards });
  const file = readDxf(drawn.bytes);
  const tables = file.section('TABLES');
  const model = file.section('ENTITIES').filter((r) => r.get(67) !== '1');

  it("holds the template: every layer in its color, every linetype, the shape file, every block and every sheet", () => {
    const layers = new Map(tables.filter((r) => r.type === 'LAYER').map((r) => [r.get(2)!, r]));
    for (const l of standards.layers) {
      expect(layers.has(l.name), l.name).toBe(true);
      expect(layers.get(l.name)!.num(420), l.name).toBe((l.rgb[0] << 16) | (l.rgb[1] << 8) | l.rgb[2]);
    }
    const linetypes = new Set(tables.filter((r) => r.type === 'LTYPE').map((r) => r.get(2)));
    for (const lt of standards.linetypes) expect(linetypes.has(lt.name), lt.name).toBe(true);
    const shapeStyle = tables.find((r) => r.type === 'STYLE' && r.get(3) === SHAPE_FILE)!;
    expect([shapeStyle.get(2), shapeStyle.get(70)]).toEqual(['', '1']);
    const fence = tables.find((r) => r.type === 'LTYPE' && r.get(2) === 'OFL_FENCE')!;
    expect([fence.all(74), fence.all(75), fence.get(340)]).toEqual([['4', '0'], [String(standards.shapes.find((s) => s.name === 'FENCE')!.number)], shapeStyle.get(5)]);
    const water = tables.find((r) => r.type === 'LTYPE' && r.get(2) === 'OFL_WATER_LINE')!;
    expect([water.all(74), water.get(9)]).toEqual([['0', '2', '0'], 'W']);
    const blocks = new Set(file.section('BLOCKS').filter((r) => r.type === 'BLOCK').map((r) => r.get(2)));
    for (const b of standards.blocks) expect(blocks.has(b.name), b.name).toBe(true);
    const layouts = file.section('OBJECTS').filter((r) => r.type === 'LAYOUT').map((r) => r.all(1)[1]);
    expect(layouts).toEqual(['Model', '11x17', 'Record of survey CA', 'Record of survey NV', 'Record of survey AK', 'Record of survey ME', 'Corner record', 'Letter', '22x34', '24x36']);
    expect(drawn.sheet).toBe('11x17');
    // Each sheet that is not the one shown keeps its border, title block and viewports in a block of its own.
    for (const name of ['*Paper_Space0', '*Paper_Space4']) expect(blocks.has(name)).toBe(true);
    const inBlocks = file.section('BLOCKS');
    expect(inBlocks.filter((r) => r.type === 'VIEWPORT')).toHaveLength(16);
    expect(inBlocks.some((r) => r.type === 'TEXT' && r.get(1) === 'RECORD OF SURVEY')).toBe(true);
  });

  it("draws a job coded with the library with the template's own linetypes and blocks, at the plot's scale", () => {
    const k = 1 / drawn.layout.scale.mmPerUnit;
    expect(Number(file.header.get('$LTSCALE')![0][1])).toBeCloseTo(INCH * k, 5);
    expect(file.header.get('$PSLTSCALE')).toEqual([[70, '0']]);
    // The model tab draws linetypes at LTSCALE alone, whatever annotation scale is set there.
    expect(file.section('OBJECTS').filter((r) => r.type === 'DICTIONARYVAR').map((r) => r.get(1))).toEqual(['0']);
    const lines = model.filter((r) => r.type === 'LWPOLYLINE' || r.type === 'LINE');
    const fence = lines.find((r) => r.get(8) === 'Fences and Gates')!;
    expect(fence.get(6)).toBe('OFL_FENCE');
    // The water line's pattern is already twice its drawn size, as the code asks: no scale of its own.
    const water = lines.find((r) => r.get(8) === 'Utility Water')!;
    expect([water.get(6), water.get(48)]).toEqual(['OFL_WATER_LINE', undefined]);
    expect(lines.find((r) => r.get(8) === 'Asphalt')!.get(6)).toBeUndefined();
    // The marks are in the linetype: nothing is put along the line.
    const inserts = model.filter((r) => r.type === 'INSERT');
    expect(inserts.map((r) => r.get(2))).toEqual(codedPlan().points.map((p) => blockName(p.symbol!)));
    expect(file.section('BLOCKS').some((r) => r.type === 'BLOCK' && /^(LS_|SYM_)/.test(r.get(2) ?? ''))).toBe(false);
    // A line in the layer's own color carries none; the layer has the library's.
    expect(fence.get(62)).toBeDefined();
  });

  it('keeps the marks as blocks along the line for a job coded with another library', () => {
    const other = { ...library, name: 'Agency 2026.09' };
    const f = readDxf(planDxf(codedPlan(), { ...options, library: other }, { standards }).bytes);
    const fence = f.section('ENTITIES').find((r) => r.get(8) === 'Fences and Gates' && r.type !== 'INSERT')!;
    expect(fence.get(6)).toBeUndefined();
    expect(f.section('BLOCKS').some((r) => r.type === 'BLOCK' && r.get(2) === 'LS_Fence')).toBe(true);
    expect(f.section('ENTITIES').some((r) => r.type === 'INSERT' && r.get(2) === 'LS_Fence')).toBe(true);
  });

  it('is a DWG with the same in it', () => {
    const dwg = openDwg(planDwg(codedPlan(), options, seed, { standards }).bytes);
    expect(dwg.notes).toEqual([]);
    const count = (type: string) => [...dwg.objects.values()].filter((o) => o.type === type).length;
    expect(count('LAYOUT')).toBe(1 + Object.keys(SHEETS).length);
    expect(count('LTYPE')).toBe(3 + standards.linetypes.length);
    expect(count('BLOCK_HEADER')).toBe(1 + Object.keys(SHEETS).length + standards.blocks.length);
    expect(count('INSERT')).toBe(2);
    expect(new Drawing(planDwg(codedPlan(), options, seed, { standards }).bytes).variableValue('MSLTSCALE')).toBe('0');
  });
});

describe('the template files', () => {
  const files = templateFiles(seed, standards);

  it('are a drawing with nothing surveyed in it: the standards, and a layout for each sheet with words to write over', () => {
    const f = readDxf(templateDxf(standards));
    expect(f.section('ENTITIES').filter((r) => r.get(67) !== '1')).toHaveLength(0);
    expect(f.section('OBJECTS').filter((r) => r.type === 'LAYOUT').map((r) => r.all(1)[1])).toEqual(['Model', 'Record of survey CA', 'Record of survey NV', 'Record of survey AK', 'Record of survey ME', 'Corner record', 'Letter', '11x17', '22x34', '24x36']);
    // A record sheet's paper goes by the name AutoCAD gives a custom size of the PDF plotter, or the plotter's own.
    expect(f.section('OBJECTS').filter((r) => r.type === 'LAYOUT').map((r) => r.get(4)).slice(1, 5)).toEqual([
      'UserDefinedImperial (26.00 x 18.00Inches)',
      'UserDefinedImperial (32.00 x 24.00Inches)',
      'ARCH_full_bleed_D_(36.00_x_24.00_Inches)',
      'ARCH_full_bleed_D_(36.00_x_24.00_Inches)',
    ]);
    // Linetypes are left to scale with each viewport.
    expect(f.header.get('$LTSCALE')).toEqual([[40, '1']]);
    expect(f.header.get('$PSLTSCALE')).toEqual([[70, '1']]);
    expect(f.section('OBJECTS').filter((r) => r.type === 'DICTIONARYVAR').map((r) => r.get(1))).toEqual(['1']);
    const texts = [...f.section('ENTITIES'), ...f.section('BLOCKS')].filter((r) => r.type === 'TEXT').map((r) => r.get(1));
    for (const words of ['RECORD OF SURVEY', "SURVEYOR'S STATEMENT", "SURVEYOR'S CERTIFICATE", 'COUNTY RECORDER', 'PREPARED BY', 'FIRM NAME', 'PROJECT TITLE', 'JOB NO.']) expect(texts).toContain(words);
    // The corner record's sketch box is on a letter page, where the Board's form has it, on a layer that does not plot.
    const box = f.section('BLOCKS').filter((r) => r.type === 'LWPOLYLINE' && r.get(8) === 'VIEWPORT');
    expect(box.some((r) => Math.abs(Number(r.all(10)[0]) - 0.724) < 1e-6 && Math.abs(Number(r.all(20)[0]) - 0.678) < 1e-6 && Math.abs(Number(r.all(10)[1]) - (0.724 + 7.076)) < 1e-6)).toBe(true);
  });

  it('are the files the site serves: run `npm run cad-templates` after changing the library or how a drawing is made', () => {
    expect(files.map((f) => f.name)).toEqual([
      'OpenFeatureLibrary.dwt',
      'OpenFeatureLibrary.dxf',
      SHAPE_FILE,
      'OpenFeatureLibrary.shp',
      'OpenFeatureLibrary.lin',
      'OpenFeatureLibrary-Civil3D.lsp',
      'OpenFeatureLibrary.fdb_xdef',
      'OpenFeatureLibrary-codes.csv',
      'README.txt',
    ]);
    for (const file of files) {
      const path = `public/templates/${file.name}`;
      expect(existsSync(path), path).toBe(true);
      expect(Buffer.from(file.bytes).equals(readFileSync(path)), `${path} is not what the source makes now`).toBe(true);
    }
  });

  it('opens as a drawing template with every sheet', () => {
    const dwg = openDwg(files[0].bytes);
    expect(dwg.notes).toEqual([]);
    expect([...dwg.objects.values()].filter((o) => o.type === 'LAYOUT')).toHaveLength(1 + Object.keys(SHEETS).length);
    expect(new Drawing(files[0].bytes).variableValue('MSLTSCALE')).toBe('1');
  });

  it('does not name whoever last saved the blank drawing it began from', () => {
    const words = (bytes: Uint8Array) => new TextDecoder('utf-16le').decode(bytes);
    const name = 'Usuario';
    expect(words(openDwg(seed).container.sections['AcDb:SummaryInfo'])).toContain(name);
    const summary = openDwg(files[0].bytes).container.sections['AcDb:SummaryInfo'];
    expect(words(summary)).not.toContain(name);
    expect(words(summary.slice(1))).not.toContain(name);
    // The name alone is gone: 7 letters and their null, for an empty string's null.
    expect(summary.length).toBe(openDwg(seed).container.sections['AcDb:SummaryInfo'].length - 2 * name.length);
  });
});

/** AutoLISP with its comments and the insides of its strings taken out, to count what is left. */
function lispCode(source: string): string {
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === ';') {
      while (i < source.length && source[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '"') {
      out += '"';
      for (i++; source[i] !== '"'; i++) if (source[i] === '\\') i++;
      out += '"';
    } else out += ch;
  }
  return out;
}

describe('the library for Civil 3D', () => {
  const rows = codeRows();
  const lisp = civil3dLisp();
  const prefixes = figurePrefixList();

  it('names a style as OFLSETUP does: OFL, then the block or linetype in plain words', () => {
    expect(civilStyleName('OFL_CHAIN_LINK_FENCE')).toBe('OFL Chain link fence');
    expect(civilStyleName('Continuous')).toBe('OFL Continuous');
    // One style for each block and for each linetype, and none shares the name of the style a shot on a line gets.
    const styles = [...new Set(rows.map((r) => civilStyleName(r.kind === 'point' ? r.block : r.linetype)))];
    expect(styles).toHaveLength(new Set(rows.map((r) => r.block || r.linetype)).size);
    expect(styles).not.toContain(LINE_POINT_STYLE);
    expect(lisp).toContain(`(setq ofl:line-style-name "${LINE_POINT_STYLE}")`);
  });

  it('writes every code into the AutoLISP file as OFLSETUP reads it', () => {
    expect(lisp).toMatch(/^[\x20-\x7e\r\n]+$/);
    expect(lisp.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    const code = lispCode(lisp);
    expect(code.split('(').length).toBe(code.split(')').length);
    const list = lisp.slice(lisp.indexOf("(setq ofl:codes '("), lisp.indexOf(';; -----'));
    const entries = [...list.matchAll(/^ \((.+)\)\r$/gm)].map((m) => m[1]);
    expect(entries).toHaveLength(LIB.features.length);
    entries.forEach((entry, i) => {
      const r = rows[i];
      // Sizes and scales are reals, which is what a style's size has to be given as.
      const real = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));
      expect(entry).toBe(`"${r.code}" "${r.name}" "${r.kind}" "${r.layer}" "${r.block}" ${real(r.size)} "${r.linetype}" ${real(r.linetypeScale)} "${r.surface}"`);
    });
    for (const name of ['c:OFLSETUP', 'ofl:point-styles', 'ofl:keys', 'ofl:figure-styles', 'ofl:missing-blocks']) expect(lisp).toContain(`(defun ${name} `);
    // A point's full description is its code's name and the words typed after the code.
    expect(lisp).toContain('(setq ofl:after-name " $+")');
  });

  it('gives a description key no chance to take another code: no code is another one and a number', () => {
    // A line or an area has the keys CODE and CODE#*, where # is a digit.
    const codes = new Set(rows.map((r) => r.code));
    for (const r of rows) expect(r.code, r.code).toMatch(/^[A-Z]+$/);
    expect(codes.size).toBe(rows.length);
  });

  it('has a figure prefix for each line and area code, on its layer, in the figure style of its linetype', () => {
    const lines = rows.filter((r) => r.kind !== 'point');
    expect(prefixes.map((p) => p.name)).toEqual(lines.map((r) => r.code));
    const layers = new Set(standards.layers.map((l) => l.name));
    const linetypes = new Set(['Continuous', ...standards.linetypes.map((l) => l.name)]);
    lines.forEach((r, i) => {
      expect(layers.has(prefixes[i].layer), r.code).toBe(true);
      expect(linetypes.has(r.linetype), r.code).toBe(true);
      expect(prefixes[i].style).toBe(civilStyleName(r.linetype));
      // Only a line shot on the ground is a breakline of the surface.
      expect(prefixes[i].breakline).toBe(r.surface === 'Ground');
    });
    expect(prefixes.some((p) => p.breakline)).toBe(true);
    expect(prefixes.some((p) => !p.breakline)).toBe(true);
  });

  it('writes the figure prefix database as Civil 3D reads one', () => {
    const file = figurePrefixes();
    expect(file).toMatch(/^[\x20-\x7e\r\n]+$/);
    expect(file.startsWith('<?xml version="1.0" encoding="utf-8"?>\r\n<tableRoot className="AeccSvFigurePrefixMemDb" ')).toBe(true);
    expect(file.endsWith('    </Table>\r\n</tableRoot>\r\n')).toBe(true);
    const doc = new DOMParser().parseFromString(file, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    const columns = [...doc.querySelectorAll('RecordDesc > ColumnDesc')].map((c) => c.getAttribute('name'));
    expect(columns).toEqual(['kId', 'kRevision', 'kName', 'kBreakline', 'kLotLine', 'kLayer', 'kStyle', 'kSite']);
    const records = [...doc.querySelectorAll('Table > Record')];
    expect(records).toHaveLength(prefixes.length);
    records.forEach((record, i) => {
      // Each record has every column, in the columns' order.
      expect([...record.children].map((c) => c.tagName)).toEqual(columns);
      const value = (name: string) => record.querySelector(name)!.textContent;
      expect([value('kId'), value('kName'), value('kBreakline'), value('kLotLine'), value('kLayer'), value('kStyle')]).toEqual([String(i + 1), prefixes[i].name, prefixes[i].breakline ? '1' : '0', '0', prefixes[i].layer, prefixes[i].style]);
    });
  });
});
