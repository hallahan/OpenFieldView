// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { arcPoints, FxlParseError, jobLibraryName, lookupControl, lookupFeature, parseColor, parseFxl, textCorners, type Stroke } from './fxl';
import { dashArray, patternUnit } from './linestyle';

const text = readFileSync(resolve(__dirname, 'fixtures/library.fxl'), 'utf8');
const lib = parseFxl(text, 'Test_Library.fxl');

describe('parseFxl', () => {
  it('reads line, polygon and point features with their styles', () => {
    expect(lib.name).toBe('Test_Library');
    const pcc = lib.features.get('PCC')!;
    expect(pcc).toMatchObject({ kind: 'line', name: 'Concrete_Edge', category: 'Roadbed', layer: 'Roadbed' });
    expect(pcc.style).toMatchObject({ color: '#ffffff', lineStyle: 'Dashed 3-1', lineStyleScale: 2.35, fieldLineStyle: 'Solid' });
    // The Caltrans "Feature" attribute is a better description than the name.
    expect(pcc.description).toBe('Concrete edge');
    expect(lib.features.get('FENCL')!.description).toBe('Fence Line');

    const bldg = lib.features.get('BLDG')!;
    expect(bldg.kind).toBe('polygon');
    expect(bldg.style).toMatchObject({ color: '#a52a2a', fill: '#a52a2a', fillOpacity: 0.5 });

    const tree = lib.features.get('TREE')!;
    expect(tree.kind).toBe('point');
    expect(tree.style.symbol).toBe('Circle');
  });

  it('takes "by layer" colors and line styles from the layer', () => {
    const egl = lib.features.get('EGL')!;
    expect(egl.style.color).toBe('#00ff00');
    expect(egl.style.lineStyle).toBe('Solid');
    expect(lib.features.get('TREE')!.style.color).toBe('#008000');
  });

  it('reads offset lines', () => {
    expect(lib.features.get('GUT')!.offsets).toEqual([{ name: 'Back of Curb', offset: -0.5, color: '#ffffff', lineStyle: 'Solid' }]);
  });

  it('reads attribute definitions', () => {
    const attrs = lib.features.get('PCC')!.attributes;
    expect(attrs.get('DTM_Type')).toEqual({
      name: 'DTM_Type',
      type: 'List',
      description: 'Identifies the type of surface',
      entryMethod: 'Required',
      items: ['Ground', 'None'],
      // From DefaultItemIndex.
      defaultItem: 'Ground',
    });
    expect(attrs.get('Desc_1')!.type).toBe('String');
    expect(lib.features.get('TREE')!.attributes.get('Diameter')).toMatchObject({ type: 'Double', decimals: 2 });
  });

  it('reads control codes by type, and keeps unknown ones aside', () => {
    expect(lookupControl(lib, 'BL')!.action).toBe('start');
    expect(lookupControl(lib, 'BC')!.action).toBe('curveStart');
    expect(lookupControl(lib, 'R3')!.action).toBe('rectangle');
    expect(lookupControl(lib, 'C2')!.action).toBe('circleCenter');
    expect(lookupControl(lib, 'TP')).toBeUndefined();
    expect(lib.unknownControls.get('TP')).toBe('Teleport');
  });

  it('falls back from a string number to the base code', () => {
    expect(lookupFeature(lib, 'PCC1')!.code).toBe('PCC');
    expect(lookupFeature(lib, 'pcc')!.code).toBe('PCC');
    expect(lookupFeature(lib, 'XYZ1')).toBeUndefined();
  });

  it('rejects files that are not feature libraries', () => {
    expect(() => parseFxl('<JOBFile/>')).toThrow(FxlParseError);
    expect(() => parseFxl('<Something/>')).toThrow(/FeatureCodingDefinitions/);
    expect(() => parseFxl('not xml')).toThrow(FxlParseError);
  });
});

describe('line styles', () => {
  it('turns runs along the line into dashes', () => {
    expect(lib.lineStyles.get('Dashed 3-1')!.base).toEqual([1.5, 0.5]);
    expect(lib.lineStyles.get('Solid')!.base).toBe('solid');
    expect(dashArray(lib.lineStyles.get('Solid'), 1)).toBe('solid');
    expect(dashArray(undefined, 1)).toBe('solid');
  });

  it('starts the pattern on a dash and shifts the decorations to match', () => {
    const notched = lib.lineStyles.get('Notched')!;
    // The run 5.5–10 continues into 0–4.5 of the next repeat.
    expect(notched.base).toEqual([9, 1]);
    const v = notched.decorations[0];
    expect(v.kind === 'line' && v.points[0][0]).toBeCloseTo(-1);
  });

  it('keeps ticks and text as decorations over a solid line', () => {
    const fence = lib.lineStyles.get('Fence')!;
    expect(fence.base).toBe('solid');
    expect(fence.decorations.map((d) => d.kind)).toEqual(['line', 'text']);
  });

  it('reads the arcs of a line style as azimuths, and those of a symbol from the x axis', () => {
    // A row of scallops, like a vegetation line: half a circle up from the line, then half a circle down.
    const arc = (x: number, start: number, delta: number) =>
      `<Arc Color="Empty"><Location X="${x}" Y="0" /><Radius>1</Radius><StartAngle>${start}</StartAngle><DeltaAngle>${delta}</DeltaAngle></Arc>`;
    const arcs = arc(1, 270, 180) + arc(3, 270, -180);
    const pattern = `<LineStyleDefinition Name="Scallops"><Pattern TotalLength="4" EndLength="0">${arcs}</Pattern></LineStyleDefinition>`;
    const symbol = `<SymbolDefinition Name="Cup"><Component Number="1">${arc(0, 180, 180)}</Component></SymbolDefinition>`;
    const styled = parseFxl(text.replace('<LineStyleDefinition ', `${pattern}<LineStyleDefinition `).replace('<SymbolDefinition ', `${symbol}<SymbolDefinition `));
    const at = (s: Stroke, part: number) => {
      if (s.kind !== 'arc') throw new Error('not an arc');
      const a = ((s.start + s.delta * part) * Math.PI) / 180;
      return [s.x + s.radius * Math.cos(a), s.y + s.radius * Math.sin(a)].map((v) => Math.round(v * 1e6) / 1e6 + 0);
    };
    const [up, down] = styled.lineStyles.get('Scallops')!.decorations;
    expect([at(up, 0), at(up, 0.5), at(up, 1)]).toEqual([[0, 0], [1, 1], [2, 0]]);
    expect([at(down, 0), at(down, 0.5), at(down, 1)]).toEqual([[2, 0], [3, -1], [4, 0]]);
    const [cup] = styled.symbols.get('Cup')!.strokes;
    expect([at(cup, 0), at(cup, 0.5), at(cup, 1)]).toEqual([[-1, 0], [0, -1], [1, 0]]);
  });

  it('scales patterns to a whole number of pixels per repeat', () => {
    const dashed = lib.lineStyles.get('Dashed 3-1')!;
    expect((dashed.period * patternUnit(dashed, 2.35)) % 1).toBe(0);
    const dashes = dashArray(dashed, 2.35) as number[];
    expect(dashes[0] / dashes[1]).toBeCloseTo(3);
  });
});

describe('helpers', () => {
  it('parses Trimble colors', () => {
    expect(parseColor('FF00FF00')).toBe('#00ff00');
    expect(parseColor('FE000000')).toBeUndefined();
    expect(parseColor('Empty')).toBeUndefined();
    expect(parseColor('#A52A2A')).toBe('#a52a2a');
  });

  it("finds the library a job was coded with", () => {
    expect(jobLibraryName('<FeatureCodingRecord><LibraryName>CSAC</LibraryName><SourceFilename>CSAC_FCL_v2024.09.fxl</SourceFilename>')).toBe(
      'CSAC_FCL_v2024.09',
    );
    expect(jobLibraryName('<FeatureCodeLibrary>C:\\Trimble\\Global.fxl</FeatureCodeLibrary>')).toBe('Global');
    expect(jobLibraryName('<JOBFile/>')).toBeUndefined();
  });
});

describe('how far a stroke reaches', () => {
  const reach = (points: [number, number][]) => Math.max(...points.map(([x, y]) => Math.hypot(x, y)));

  it('follows only the part of a circle that an arc draws', () => {
    // A door swing: a quarter circle hinged at one corner of the symbol, far from its center.
    const swing = { x: -0.38, y: -0.34, radius: 0.72, start: 0, delta: 90 };
    expect(reach(arcPoints(swing))).toBeCloseTo(Math.hypot(0.38, 0.38));
    expect(reach(arcPoints({ x: 0, y: 0, radius: 0.5, start: 0, delta: 360 }))).toBeCloseTo(0.5);
    expect(arcPoints({ x: 1, y: 0, radius: 1, start: 180, delta: -90 }).at(-1)).toEqual([expect.closeTo(1), expect.closeTo(1)]);
  });

  it('boxes text from its lower left corner, each letter a little narrower than it is tall', () => {
    expect(textCorners({ x: -0.445, y: -0.5, height: 1, text: 'E', angle: 0 })).toEqual([
      [-0.445, -0.5],
      [expect.closeTo(0.445), -0.5],
      [expect.closeTo(0.445), 0.5],
      [-0.445, 0.5],
    ]);
    // Turned a quarter turn, the box stands up from the same corner.
    expect(textCorners({ x: 0, y: 0, height: 1, text: 'AB', angle: 90 })[2]).toEqual([expect.closeTo(-1), expect.closeTo(1.78)]);
  });
});
