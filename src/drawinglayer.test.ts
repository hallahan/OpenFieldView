import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { MultiLineString, MultiPolygon, Point } from 'geojson';
import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { drawingFrom } from './c3d';
import { drawingExtent, drawingFeatures, drawingStyleLayers, entityName, textStrokes, trimmedRange, type ToMap } from './drawinglayer';
import { madeUpDrawing } from './dwg/fixture.js';
import type { Model, Prim } from './dwg/draw/model.js';

/** A flat stand-in for a projection: a meter is a hundred-thousandth of a degree each way. */
const toMap: ToMap = (north, east) => [east / 1e5, north / 1e5];
const placing = { toMap, meters: 1 };

const paint = { color: '#ff0000', fg: false, layer: 'C-ROAD', src: 'LINE' };
const model = (prims: Prim[]): Model => ({ layers: [], prims, stats: { drawn: {}, skipped: {}, hiddenLayer: 0 } });
const line = (d: [number, number][], more: Partial<Prim> = {}): Prim => ({ ...paint, k: 'line', d: [d], closed: false, dashed: false, lw: 25, ...more }) as Prim;
const text = (more: Partial<Extract<Prim, { k: 'text' }>> = {}): Extract<Prim, { k: 'text' }> => ({
  ...paint,
  src: 'TEXT',
  k: 'text',
  at: [100, 200],
  height: 2,
  rotation: 0,
  text: 'EP',
  h: 'left',
  v: 'bottom',
  ...more,
});

describe('a drawing as map features', () => {
  it('puts a line where its coordinates go, in its color and weight', () => {
    const { line: lines, fill, text: texts } = drawingFeatures(model([line([[1000, 2000], [1100, 2000]])]), placing, 'satellite');
    expect(fill.features).toEqual([]);
    expect(texts.features).toEqual([]);
    const [f] = lines.features;
    expect((f.geometry as MultiLineString).coordinates).toEqual([[[0.01, 0.02], [0.011, 0.02]]]);
    expect(f.properties).toMatchObject({ kind: 'line', color: '#ff0000', layer: 'C-ROAD', src: 'LINE', dashed: false, fid: 0 });
    expect(f.properties?.w).toBeGreaterThan(0.8);
  });

  it("scales by the drawing's unit: feet are not meters", () => {
    const ft = 1200 / 3937;
    const { line: lines } = drawingFeatures(model([line([[1000, 2000], [1100, 2000]])]), { toMap, meters: ft }, 'satellite');
    const [a, b] = (lines.features[0].geometry as MultiLineString).coordinates[0];
    expect(a[0]).toBeCloseTo((1000 * ft) / 1e5, 12);
    expect(b[0] - a[0]).toBeCloseTo((100 * ft) / 1e5, 12);
  });

  it('closes a closed line', () => {
    const { line: lines } = drawingFeatures(model([line([[0, 0], [10, 0], [10, 10]], { closed: true } as Partial<Prim>)]), placing, 'streets');
    const ring = (lines.features[0].geometry as MultiLineString).coordinates[0];
    expect(ring).toHaveLength(4);
    expect(ring[3]).toEqual(ring[0]);
  });

  it('turns color 7 dark on the street map and leaves it white on imagery', () => {
    const white = line([[0, 0], [1, 1]], { fg: true, color: '#000000' } as Partial<Prim>);
    expect(drawingFeatures(model([white]), placing, 'streets').line.features[0].properties?.color).toBe('#2b2b2b');
    expect(drawingFeatures(model([white]), placing, 'satellite').line.features[0].properties?.color).toBe('#ffffff');
  });

  it('leaves out the CAD layers switched off', () => {
    const prims = [line([[0, 0], [1, 1]]), line([[0, 0], [2, 2]], { layer: 'C-TOPO' } as Partial<Prim>)];
    const { line: lines } = drawingFeatures(model(prims), placing, 'streets', new Set(['C-ROAD']));
    expect(lines.features.map((f) => f.properties?.layer)).toEqual(['C-TOPO']);
    // The number a feature carries is its place in the drawing, whatever is switched off.
    expect(lines.features[0].properties?.fid).toBe(1);
  });

  it('leaves out what the coordinate system cannot place', () => {
    const nowhere: ToMap = (north) => (north > 500 ? undefined : [0, 0]);
    const prims = [line([[0, 0], [1, 1000]]), line([[0, 0], [1, 1]]), text({ at: [0, 900] })];
    const out = drawingFeatures(model(prims), { toMap: nowhere, meters: 1 }, 'streets');
    expect(out.line.features).toHaveLength(1);
    expect(out.text.features).toEqual([]);
  });

  it('makes a hatch one shape with its islands cut out, and a solid fill stronger than a pattern', () => {
    const outer: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const island: [number, number][] = [[40, 40], [60, 40], [60, 60], [40, 60]];
    const hatch = { ...paint, src: 'HATCH', k: 'fill', d: [island, outer], pattern: true } as Prim;
    const solid = { ...paint, src: 'SOLID', k: 'fill', d: [outer, island], pattern: false } as Prim;
    const { fill } = drawingFeatures(model([hatch, solid]), placing, 'streets');
    const [h, s] = fill.features;
    const polygons = (h.geometry as MultiPolygon).coordinates;
    expect(polygons).toHaveLength(1);
    // The outline first, whichever order the drawing gave the loops in.
    expect(polygons[0][0][1][0]).toBeCloseTo(100 / 1e5, 12);
    expect(polygons[0]).toHaveLength(2);
    expect((s.geometry as MultiPolygon).coordinates).toHaveLength(2);
    expect(h.properties?.opacity).toBeLessThan(s.properties?.opacity);
    // An arrowhead is solid.
    expect(drawingFeatures(model([{ ...solid, src: 'DIMENSION' } as Prim]), placing, 'streets').fill.features[0].properties?.opacity).toBe(1);
  });

  it('gives text a size that is true on the ground, and the zoom it becomes readable at', () => {
    const { text: texts } = drawingFeatures(model([text({ height: 2 })]), placing, 'streets');
    const label = texts.features.find((f) => f.properties?.kind === 'text')!;
    expect((label.geometry as Point).coordinates).toEqual([100 / 1e5, 200 / 1e5]);
    expect(label.properties).toMatchObject({ text: 'EP', anchor: 'bottom-left', justify: 'left' });
    // A capital 2 m tall: at zoom z the font is size * 2^z pixels, and a capital is 0.714 of that.
    const metersPerPixelAtZoom0 = 40075016.686 / 512;
    expect(label.properties?.size * 0.714 * metersPerPixelAtZoom0).toBeCloseTo(2, 3);
    const z = label.properties?.minzoom;
    expect(label.properties?.size * 2 ** z).toBeGreaterThanOrEqual(6.5);
    expect(label.properties?.size * 2 ** (z - 1)).toBeLessThan(6.5);
  });

  it('turns text the way its baseline runs on the map: counterclockwise in a drawing is negative on the map', () => {
    const turn = (rotation: number) => drawingFeatures(model([text({ rotation })]), placing, 'streets').text.features[0].properties?.rotate;
    expect(turn(0)).toBeCloseTo(0, 6);
    expect(turn(Math.PI / 2)).toBeCloseTo(-90, 3);
    expect(turn(Math.PI / 6)).toBeCloseTo(-30, 3);
  });

  it('follows a placing that turns the drawing', () => {
    // North in the drawing is east on the map.
    const turned: ToMap = (north, east) => [north / 1e5, -east / 1e5];
    const { text: texts } = drawingFeatures(model([text({ rotation: 0 })]), { toMap: turned, meters: 1 }, 'streets');
    expect(texts.features[0].properties?.rotate).toBeCloseTo(90, 3);
  });

  it('anchors text by how it is justified in the drawing', () => {
    const anchor = (h: 'left' | 'center' | 'right', v: 'bottom' | 'middle' | 'top') => drawingFeatures(model([text({ h, v })]), placing, 'streets').text.features[0].properties?.anchor;
    expect(anchor('center', 'middle')).toBe('center');
    expect(anchor('left', 'middle')).toBe('left');
    expect(anchor('center', 'top')).toBe('top');
    expect(anchor('right', 'top')).toBe('top-right');
  });

  it('stands a stroke in for each line of text too small to read', () => {
    const { text: texts } = drawingFeatures(model([text({ text: 'TOP OF CURB\nFL 101.25', v: 'top' })]), placing, 'streets');
    const [label, greek] = texts.features;
    expect(greek.properties).toMatchObject({ kind: 'greek', minzoom: label.properties?.minzoom, text: 'TOP OF CURB\nFL 101.25' });
    expect((greek.geometry as MultiLineString).coordinates).toHaveLength(2);
  });

  it('gives an AutoCAD point a dot', () => {
    const { text: texts } = drawingFeatures(model([{ ...paint, src: 'POINT', k: 'point', at: [5, 6] } as Prim]), placing, 'streets');
    expect(texts.features[0].properties?.kind).toBe('point');
    expect((texts.features[0].geometry as Point).coordinates).toEqual([5 / 1e5, 6 / 1e5]);
  });

  it('carries a whole made-up drawing through', () => {
    const d = drawingFrom(
      madeUpDrawing({
        layers: [{ name: 'C-ROAD', color: 1 }, { name: 'C-ANNO', color: 7 }],
        entities: [
          { type: 'polyline', layer: 'C-ROAD', points: [[0, 0], [50, 0], [50, 30]], bulges: [0, 0.4, 0] },
          { type: 'circle', layer: 'C-ROAD', c: [10, 10], r: 2 },
          { type: 'text', layer: 'C-ANNO', at: [5, 5], height: 1.5, text: 'CL' },
        ],
      }),
    );
    const out = drawingFeatures(d.model(), placing, 'streets');
    expect(out.line.features).toHaveLength(2);
    expect(out.text.features.map((f) => f.properties?.kind)).toEqual(['text', 'greek']);
    expect(out.text.features[0].properties).toMatchObject({ text: 'CL', layer: 'C-ANNO', color: '#2b2b2b' });
  });
});

describe('strokes standing in for small text', () => {
  const ends = (t: Extract<Prim, { k: 'text' }>) => textStrokes(t).map((s) => s.map(([x, y]) => [Number(x.toFixed(3)), Number(y.toFixed(3))]));

  it('runs along the baseline direction from the anchor, half a letter up', () => {
    const [[a, b]] = ends(text({ at: [0, 0], height: 1, text: 'ABCDE' }));
    expect(a).toEqual([0, 0.5]);
    expect(b[1]).toBe(0.5);
    expect(b[0]).toBeGreaterThan(2);
    expect(b[0]).toBeLessThan(5);
  });

  it('centers and right-justifies', () => {
    const [[a, b]] = ends(text({ at: [0, 0], height: 1, text: 'ABCD', h: 'center' }));
    expect(a[0]).toBeCloseTo(-b[0], 6);
    const [[, e]] = ends(text({ at: [0, 0], height: 1, text: 'ABCD', h: 'right' }));
    expect(e[0]).toBe(0);
  });

  it('turns with the text', () => {
    const [[a, b]] = ends(text({ at: [10, 10], height: 1, text: 'ABCD', rotation: Math.PI / 2 }));
    expect(a).toEqual([9.5, 10]);
    expect(b[0]).toBe(9.5);
    expect(b[1]).toBeGreaterThan(10);
  });

  it('stacks the lines of a paragraph downward from a top anchor and upward from a bottom one', () => {
    const down = ends(text({ at: [0, 0], height: 1, text: 'ONE\nTWO\nTHREE', v: 'top' }));
    expect(down.map((s) => s[0][1])).toEqual([-0.5, -2.167, -3.833]);
    const up = ends(text({ at: [0, 0], height: 1, text: 'ONE\nTWO', v: 'bottom' }));
    expect(up.map((s) => s[0][1])).toEqual([2.167, 0.5]);
  });

  it('skips blank lines and stops at a few lines of a long note', () => {
    expect(textStrokes(text({ text: 'A\n\nB' }))).toHaveLength(2);
    expect(textStrokes(text({ text: Array(40).fill('NOTE').join('\n') })).length).toBeLessThanOrEqual(8);
    expect(textStrokes(text({ text: '   ' }))).toEqual([]);
  });
});

describe('the part of a drawing worth framing', () => {
  it('is the range of the values when none are strays', () => {
    expect(trimmedRange([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([1, 9]);
  });

  it('drops a few values farther from the rest than the rest is wide, at either end', () => {
    const body = Array.from({ length: 100 }, (_, i) => 6_000_000 + i * 10);
    expect(trimmedRange([0, 0, ...body])).toEqual([6_000_000, 6_000_990]);
    expect(trimmedRange([...body, 9_000_000])).toEqual([6_000_000, 6_000_990]);
    expect(trimmedRange([-2_000_000, 0, ...body, 6_010_000])).toEqual([6_000_000, 6_000_990]);
  });

  it('keeps two halves of a drawing that are far apart: neither is a stray', () => {
    const west = Array.from({ length: 50 }, (_, i) => i);
    const east = Array.from({ length: 50 }, (_, i) => 100_000 + i);
    expect(trimmedRange([...west, ...east])).toEqual([0, 100_049]);
  });

  it('leaves a handful of values alone, and values that are all the same', () => {
    expect(trimmedRange([0, 1000])).toEqual([0, 1000]);
    expect(trimmedRange([0, 5, 5, 5, 5, 5, 5, 5, 5])).toEqual([0, 5]);
  });

  it('frames a drawing on its linework, not on a block left at 0,0', () => {
    const prims: Prim[] = [line([[0, 0], [1, 1]])];
    for (let i = 0; i < 40; i++) prims.push(line([[6_001_000 + i * 10, 2_109_000 + i * 5], [6_001_005 + i * 10, 2_109_002 + i * 5]]));
    prims.push(text({ at: [6_001_200, 2_109_100] }));
    expect(drawingExtent(model(prims))).toEqual([6_001_000, 2_109_000, 6_001_395, 2_109_197]);
  });

  it('counts a stray once, however many corners it has, and never a line that runs through the rest', () => {
    const prims: Prim[] = Array.from({ length: 60 }, (_, i) => line([[6_001_000 + i, 2_109_000], [6_001_001 + i, 2_109_050]]));
    // A hatch drawn in meters among feet.
    const ring = Array.from({ length: 500 }, (_, i): [number, number] => [1_829_000 + Math.cos(i), 642_000 + Math.sin(i)]);
    expect(drawingExtent(model([...prims, line(ring)]))).toEqual([6_001_000, 2_109_000, 6_001_060, 2_109_050]);
    const road = Array.from({ length: 50 }, (_, i): [number, number] => [6_001_030, 2_109_025 + i * 1000]);
    expect(drawingExtent(model([...prims, line(road)]))![3]).toBe(2_158_025);
  });

  it('has none for a drawing with nothing in it', () => {
    expect(drawingExtent(model([]))).toBeUndefined();
  });
});

describe("a drawing's map layers", () => {
  it('are layers MapLibre accepts, on streets and on imagery, shown and hidden', () => {
    for (const basemap of ['streets', 'satellite', 'topo']) {
      for (const visible of [true, false]) {
        const layers = drawingStyleLayers('dwg-1', basemap, visible);
        const empty: StyleSpecification['sources'][string] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
        const style: StyleSpecification = {
          version: 8,
          glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
          sources: { 'dwg-1-fill': empty, 'dwg-1-line': empty, 'dwg-1-text': empty },
          layers,
        };
        expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
        expect(layers.every((l) => l.layout?.visibility === (visible ? 'visible' : 'none'))).toBe(true);
      }
    }
  });

  it('draws fills under lines under text, and small text as strokes only until it can be read', () => {
    const layers = drawingStyleLayers('dwg-7', 'streets', true);
    expect(layers.map((l) => l.id)).toEqual(['dwg-7-fill', 'dwg-7-casing', 'dwg-7-solid', 'dwg-7-dash', 'dwg-7-greek', 'dwg-7-point', 'dwg-7-text']);
    const filter = (id: string) => JSON.stringify((layers.find((l) => l.id === id) as { filter?: unknown }).filter);
    expect(filter('dwg-7-text')).toContain('[">=",["zoom"],["get","minzoom"]]');
    expect(filter('dwg-7-greek')).toContain('["<",["zoom"],["get","minzoom"]]');
  });

  it('doubles the text size with each zoom level, so it stays one size on the ground', () => {
    const symbol = drawingStyleLayers('d', 'streets', true).find((l) => l.type === 'symbol')!;
    const [how, base, by, ...stops] = symbol.layout?.['text-size'] as unknown[];
    expect([how, base, by]).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
    // A stop at each level: MapLibre cuts a stop's size off at 255 pixels, which would shrink the text at every level below it.
    expect(stops.filter((_, i) => i % 2 === 0)).toEqual(Array.from({ length: 25 }, (_, z) => z));
    expect(stops[2 * 19 + 1]).toEqual(['*', ['get', 'size'], 2 ** 19]);
  });
});

describe('what an object in a drawing is called', () => {
  it('uses plain names', () => {
    expect(entityName('LWPOLYLINE')).toBe('Polyline');
    expect(entityName('INSERT')).toBe('Block');
    expect(entityName('MTEXT')).toBe('Text');
    expect(entityName('AECC_TIN_SURFACE')).toBe('Civil 3D tin surface');
    expect(entityName('TANGENT')).toBe('Straight');
    expect(entityName('PLAN_FEATURE')).toBe('Line');
    expect(entityName('')).toBe('Object');
    expect(entityName(undefined)).toBe('Object');
  });
});
