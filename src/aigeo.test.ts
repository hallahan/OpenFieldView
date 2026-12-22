import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { applyAffine, cleanFeatures, cornersFrom, cornersOf, dayIn, editedCopy, fitAffine, fitSimilarity, gridFromCorners, gridToMap, imageInfo, makeBridge, mapToGrid, pixelToPlane, placeByControl, type Affine } from './aigeo';
import type { PointRow, PointTable } from './pointtable';

// California zone 3 in US survey feet, the working system of the made-up job.
const ZONE3 = '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000.0001016 +y_0=500000.0001016 +ellps=GRS80 +units=us-ft +no_defs';
const grid = proj4('EPSG:4326', ZONE3);
const toMap = (east: number, north: number) => grid.inverse([east, north]) as [number, number];
const feetBetween = (a: [number, number], b: [number, number]) => {
  const [p, q] = [grid.forward(a), grid.forward(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

/** A made-up job: points on a 2,000-foot square near Walnut Creek, each with where it is drawn on the map. */
function job(): PointTable {
  const rows: PointRow[] = [];
  let n = 100;
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      const [east, north] = [6_120_000 + i * 500, 2_150_000 + j * 500];
      const [lon, lat] = toMap(east, north);
      rows.push({ name: String(n++), code: i === 2 && j === 2 ? 'CP' : 'TOPO', north, east, elevation: 100 + i, lat, lon, type: 'Total station' });
    }
  }
  return { unit: 'sft', system: 'California zone 3', rows };
}

describe('fitting', () => {
  it('finds a turn, a scale and a shift, the image read the right way round', () => {
    // Pixels to the ground: half a foot a pixel, turned 20 degrees, y down on the image.
    const turn = (20 * Math.PI) / 180;
    const truth = (x: number, y: number): [number, number] => [1000 + 0.5 * (x * Math.cos(turn) + y * Math.sin(turn)), 5000 + 0.5 * (x * Math.sin(turn) - y * Math.cos(turn))];
    const pixels: [number, number][] = [[10, 20], [900, 40], [400, 700], [800, 650]];
    const t = fitSimilarity(pixels, pixels.map(([x, y]) => truth(x, y)), true);
    for (const [x, y] of [[0, 0], [1000, 1000], [123, 456]]) {
      const [a, b] = applyAffine(t, x, y);
      const [c, d] = truth(x, y);
      expect(Math.hypot(a - c, b - d)).toBeLessThan(1e-6);
    }
  });

  it('fits skew with three spots or more, and refuses spots in a line', () => {
    const truth: Affine = [0.5, 0.1, 100, 0.05, -0.6, 900];
    const pixels: [number, number][] = [[0, 0], [100, 0], [0, 100], [70, 30]];
    const t = fitAffine(pixels, pixels.map(([x, y]) => applyAffine(truth, x, y)));
    t.forEach((v, i) => expect(v).toBeCloseTo(truth[i], 9));
    expect(() => fitAffine([[0, 0], [1, 1], [2, 2]], [[0, 0], [1, 1], [2, 2]])).toThrow(/in a line/);
  });
});

describe('carrying the grid onto the map', () => {
  it('puts northings and eastings where the projection does, inside the job and two miles out', () => {
    const bridge = makeBridge(job());
    expect(bridge.worst).toBeLessThan(0.002);
    for (const [east, north] of [[6_121_000, 2_151_000], [6_131_000, 2_160_000], [6_110_000, 2_140_000]]) {
      expect(feetBetween(gridToMap(bridge, east, north), toMap(east, north))).toBeLessThan(0.02);
      const [e, n] = mapToGrid(bridge, ...toMap(east, north));
      expect(Math.hypot(e - east, n - north)).toBeLessThan(0.02);
    }
  });

  it('refuses a file whose points are all in one spot', () => {
    const t = job();
    t.rows = t.rows.slice(0, 1).concat({ ...t.rows[0], name: 'X' });
    expect(() => makeBridge(t)).toThrow(/within a few meters/);
  });
});

describe('placing an image', () => {
  // A scanned record map, 0.4 feet a pixel, turned 12 degrees, its top left near point 100.
  const turn = (12 * Math.PI) / 180;
  const at = (x: number, y: number): [number, number] => [6_119_800 + 0.4 * (x * Math.cos(turn) + y * Math.sin(turn)), 2_152_400 + 0.4 * (x * Math.sin(turn) - y * Math.cos(turn))];
  const pixelOf = (east: number, north: number): [number, number] => {
    const [dx, dy] = [(east - 6_119_800) / 0.4, (north - 2_152_400) / 0.4];
    return [dx * Math.cos(turn) + dy * Math.sin(turn), dx * Math.sin(turn) - dy * Math.cos(turn)];
  };

  it('ties spots to point names and gives the misfit at each in the job unit', () => {
    const table = job();
    const bridge = makeBridge(table);
    const named = ['100', '104', '120', '124'].map((name) => {
      const r = table.rows.find((p) => p.name === name)!;
      const [x, y] = pixelOf(r.east!, r.north!);
      // Half a foot of slop on one, as a hand-picked spot would have.
      return { x: name === '124' ? x + 1.25 : x, y, point: name };
    });
    const placed = placeByControl(named, 'similarity', table, bridge);
    expect(placed.frame).toBe('grid');
    expect(placed.placement.unit).toBe('sft');
    expect(placed.placement.pixel).toBeCloseTo(0.4, 2);
    expect(placed.placement.turned).toBeCloseTo(360 - 12, 0);
    expect(placed.placement.worst!).toBeGreaterThan(0.2);
    expect(placed.placement.worst!).toBeLessThan(0.5);
    const corners = cornersOf(5000, 4000, pixelToPlane(placed.toGround, placed.frame, bridge), placed.plane);
    // Within a few hundredths of a foot of the truth at every corner, 2,000 feet across.
    expect(feetBetween(corners[0], toMap(...at(0, 0)))).toBeLessThan(0.3);
    expect(feetBetween(corners[2], toMap(...at(5000, 4000)))).toBeLessThan(0.3);
  });

  it('places by latitude and longitude, and says when a point name is unknown', () => {
    const spots = [[0, 0], [5000, 0], [0, 4000]].map(([x, y]) => {
      const [lon, lat] = toMap(...at(x, y));
      return { x, y, lat, lon };
    });
    const placed = placeByControl(spots, 'similarity', undefined, undefined);
    expect(placed.frame).toBe('plane');
    expect(placed.placement.rms!).toBeLessThan(0.01);
    const corners = cornersOf(5000, 4000, placed.toGround, placed.plane);
    expect(feetBetween(corners[2], toMap(...at(5000, 4000)))).toBeLessThan(0.05);
    expect(() => placeByControl([{ x: 0, y: 0, point: 'NOPE' }, { x: 1, y: 1, point: '100' }], 'similarity', job(), makeBridge(job()))).toThrow(/no point named "NOPE"/);
  });

  it('takes corners on the grid, makes the fourth, and a world file from them', () => {
    const bridge = makeBridge(job());
    const spot = (x: number, y: number) => ({ east: at(x, y)[0], north: at(x, y)[1] });
    const given = { top_left: spot(0, 0), top_right: spot(5000, 0), bottom_right: spot(5000, 4000) };
    const { corners, grid: onGrid } = cornersFrom(given, bridge);
    expect(onGrid).toBe(true);
    expect(feetBetween(corners[3], toMap(...at(0, 4000)))).toBeLessThan(0.05);
    const world = gridFromCorners(given, 5000, 4000)!;
    const [e, n] = applyAffine(world, 2500, 2000);
    expect(Math.hypot(e - at(2500, 2000)[0], n - at(2500, 2000)[1])).toBeLessThan(1e-6);
  });
});

describe('image headers', () => {
  it('reads PNG, JPEG and WebP sizes', () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.set([0, 0, 0x0b, 0xb8, 0, 0, 0x07, 0xd0], 16);
    expect(imageInfo(png)).toEqual({ type: 'png', width: 3000, height: 2000 });
    // SOI, an APP0 of 16 bytes, then SOF0 with height 600, width 800.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0x02, 0x58, 0x03, 0x20, 3, 0, 0, 0, 0, 0, 0]);
    expect(imageInfo(jpeg)).toEqual({ type: 'jpeg', width: 800, height: 600 });
    const webp = new Uint8Array(30);
    webp.set([...'RIFF'].map((c) => c.charCodeAt(0)));
    webp.set([...'WEBPVP8X'].map((c) => c.charCodeAt(0)), 8);
    webp.set([0x1f, 0x03, 0, 0x57, 0x02, 0], 24);
    expect(imageInfo(webp)).toEqual({ type: 'webp', width: 800, height: 600 });
    expect(imageInfo(new TextEncoder().encode('%PDF-1.7 not a picture at all'))).toBeUndefined();
  });
});

describe('GeoJSON from an assistant', () => {
  const near: [number, number, number, number] = [-122.1, 37.8, -122.0, 37.95];

  it('keeps it plain and rounds positions', () => {
    const { collection, bounds } = cleanFeatures(
      JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-122.0512345678912, 37.9] }, properties: { label: 'Gate', nested: { a: 1 } } }] }),
      undefined,
      near,
    );
    expect(collection.features[0].geometry.coordinates).toEqual([-122.05123457, 37.9]);
    expect(collection.features[0].properties).toEqual({ label: 'Gate', nested: '{"a":1}' });
    expect(bounds).toEqual([-122.05123457, 37.9, -122.05123457, 37.9]);
  });

  it('says when latitude and longitude are the wrong way round', () => {
    expect(() => cleanFeatures({ type: 'Point', coordinates: [37.9, -122.05] }, undefined, near)).toThrow(/longitude first/);
  });

  it('carries positions given on the grid onto the map', () => {
    const bridge = makeBridge(job());
    const { collection } = cleanFeatures({ type: 'LineString', coordinates: [[6_120_000, 2_150_000], [6_122_000, 2_152_000]] }, (e, n) => gridToMap(bridge, e, n));
    const [a] = collection.features[0].geometry.coordinates as [number, number][];
    expect(feetBetween(a, toMap(6_120_000, 2_150_000))).toBeLessThan(0.01);
  });

  it('refuses what is not GeoJSON', () => {
    expect(() => cleanFeatures('{not json', undefined)).toThrow(/doesn't parse/);
    expect(() => cleanFeatures({ type: 'GeometryCollection', geometries: [] }, undefined)).toThrow(/GeoJSON/);
    expect(() => cleanFeatures({ type: 'LineString', coordinates: [[1, 2]] }, undefined)).toThrow(/one position/);
  });
});

describe('an AI copy of the points', () => {
  it('changes the copy, lists each change, and leaves the field data as it was', () => {
    const table = job();
    const before = JSON.stringify(table);
    const bridge = makeBridge(table);
    const { table: copy, changes } = editedCopy(
      table,
      [
        { point: '100', code: 'IP', why: 'Shot on an iron pipe' },
        { point: '101', north: 2_150_510 },
        { point: '102', delete: true },
      ],
      [{ name: 'AI1', north: 2_151_000, east: 6_121_000, code: 'COR' }],
      bridge,
    );
    expect(JSON.stringify(table)).toBe(before);
    expect(copy.rows.length).toBe(table.rows.length);
    expect(changes.map((c) => [c.point, c.kind])).toEqual([
      ['100', 'changed'],
      ['101', 'moved'],
      ['102', 'deleted'],
      ['AI1', 'added'],
    ]);
    expect(changes[0].fields).toEqual({ code: ['TOPO', 'IP'] });
    const moved = copy.rows.find((r) => r.name === '101')!;
    expect(feetBetween([moved.lon!, moved.lat!], toMap(moved.east!, 2_150_510))).toBeLessThan(0.01);
    expect(changes[1].wasLat).toBe(table.rows[1].lat);
    expect(() => editedCopy(table, [{ point: '100', code: 'TOPO' }], [], bridge)).toThrow(/already says/);
  });
});

describe("the owner's day", () => {
  it("is the date where the owner is", () => {
    const evening = new Date('2026-12-22T02:30:00Z');
    expect(dayIn('America/Los_Angeles', evening)).toBe('2026-12-21');
    expect(dayIn(undefined, evening)).toBe('2026-12-22');
    expect(dayIn('Not/AZone', evening)).toBe('2026-12-22');
  });
});
