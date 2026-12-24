// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { PRESETS } from './crs';
import { isPointCsv, parseCsv, splitRow } from './csv';
import { parseJxl } from './jxl';
import { gridFitsProjection, projectGrid } from './projection';

const sample = readFileSync(resolve(__dirname, '../public/sample.csv'), 'utf8');
const sampleJob = parseJxl(readFileSync(resolve(__dirname, '../public/sample.jxl'), 'utf8'), {});
const FT = 1200 / 3937;

/** The sample with its northings and eastings changed places. */
const swapped = sample
  .trim()
  .split(/\r?\n/)
  .map((l) => {
    const [p, n, e, ...rest] = l.split(',');
    return [p, e, n, ...rest].join(',');
  })
  .join('\n');

describe('splitting a row', () => {
  it('splits on the delimiter and trims', () => {
    expect(splitRow('1, 5000.00 ,5000.00,100,CP', ',')).toEqual(['1', '5000.00', '5000.00', '100', 'CP']);
    expect(splitRow('1\t5000\t5000\t\tCP', '\t')).toEqual(['1', '5000', '5000', '', 'CP']);
    expect(splitRow('  1   5000  5000 100  EP  ', ' ')).toEqual(['1', '5000', '5000', '100', 'EP']);
  });

  it('keeps a quoted field whole', () => {
    expect(splitRow('7,1,2,3,"FENCE, CHAIN LINK"', ',')).toEqual(['7', '1', '2', '3', 'FENCE, CHAIN LINK']);
    expect(splitRow('7,1,2,3,"6"" PINE"', ',')).toEqual(['7', '1', '2', '3', '6" PINE']);
  });
});

describe('reading a points file', () => {
  it('reads the sample as PNEZD in US survey feet, the order worked out from the zone', () => {
    const doc = parseCsv(sample);
    expect(doc.format).toBe('csv');
    expect(doc.csv).toEqual({ order: 'PNEZD', source: 'fit', skipped: 0 });
    expect(doc.points).toHaveLength(29);
    expect(doc.gridOnlyCount).toBe(29);
    const cp1 = doc.points[0];
    expect(cp1).toMatchObject({ name: 'CP1', code: 'CP', type: 'Keyed in', id: '1' });
    expect(cp1.coords.north).toBeCloseTo(2156241.884 * FT, 6);
    expect(cp1.coords.east).toBeCloseTo(6110168.699 * FT, 6);
    expect(cp1.coords.elevation).toBeCloseTo(135.334 * FT, 6);
    expect(doc.crs.projection?.id).toBe('EPSG:6419');
    expect(doc.crs.nad83).toBe(true);
    expect(doc.crs.distanceUnits).toBe('US survey feet');
  });

  it('lands on the job the sample was made from', () => {
    const doc = parseCsv(sample);
    for (const p of doc.points) {
      const from = sampleJob.points.find((q) => q.name === p.name)!;
      // The file is written to a thousandth of a foot.
      expect(Math.abs(p.coords.north! - from.coords.north!)).toBeLessThan(0.0002);
      expect(Math.abs(p.coords.east! - from.coords.east!)).toBeLessThan(0.0002);
    }
    expect(projectGrid(doc.points, doc.crs.projection!.proj4)).toBe(29);
    expect(doc.points[0].coords.lat).toBeGreaterThan(37.9);
    expect(doc.points[0].coords.lon).toBeLessThan(-122.06);
  });

  it('finds the other order when eastings come first', () => {
    const doc = parseCsv(swapped);
    expect(doc.csv).toMatchObject({ order: 'PENZD', source: 'fit' });
    expect(doc.points[0].coords.north).toBeCloseTo(2156241.884 * FT, 6);
    expect(doc.points[0].coords.east).toBeCloseTo(6110168.699 * FT, 6);
  });

  it('takes the order from a header row before anything else', () => {
    const doc = parseCsv('Point,Easting,Northing,Elevation,Description\n1,5000,6000,100,CP\n2,5100,6200,101,EP');
    expect(doc.csv).toEqual({ order: 'PENZD', source: 'header', skipped: 0 });
    expect(doc.points).toHaveLength(2);
    expect(doc.points[0].coords.east).toBeCloseTo(5000 * FT, 9);
    expect(doc.points[0].coords.north).toBeCloseTo(6000 * FT, 9);
    expect(parseCsv('Name,Y,X,Z,Code\n1,6000,5000,100,CP').csv).toMatchObject({ order: 'PNEZD', source: 'header' });
    // A header that names neither doesn't settle it.
    expect(parseCsv('Name,A,B,C,Code\n1,6000,5000,100,CP').csv).toMatchObject({ order: 'PNEZD', source: 'default' });
  });

  it("assumes PNEZD, or the order chosen last time, when the file can't say", () => {
    const assumed = '1,5000,5000,100,CP\n2,5300,5000,101.2,CP\n3,5150,5210,99.8,EP';
    expect(parseCsv(assumed).csv).toMatchObject({ order: 'PNEZD', source: 'default' });
    const usual = parseCsv(assumed, { usual: 'PENZD' });
    expect(usual.csv).toMatchObject({ order: 'PENZD', source: 'usual' });
    expect(usual.points[1].coords.east).toBeCloseTo(5300 * FT, 9);
    // Assumed coordinates belong to no zone, so they stay off the map.
    expect(gridFitsProjection(usual.points, PRESETS[0].proj4)).toBe(false);
  });

  it('lets a chosen order overrule the header and the zone', () => {
    expect(parseCsv(sample, { order: 'PENZD' }).csv).toMatchObject({ order: 'PENZD', source: 'chosen' });
    expect(parseCsv('P,N,E,Z,D\n1,6000,5000,100,CP', { order: 'PENZD' }).points[0].coords.east).toBeCloseTo(6000 * FT, 9);
    // What was chosen last time doesn't: the zone knows better.
    expect(parseCsv(sample, { usual: 'PENZD' }).csv).toMatchObject({ order: 'PNEZD', source: 'fit' });
  });

  it('reads the units it is told', () => {
    const line = '1,1000,2000,10,CP';
    expect(parseCsv(line, { units: 'm' }).points[0].coords).toMatchObject({ north: 1000, east: 2000, elevation: 10 });
    expect(parseCsv(line, { units: 'ift' }).points[0].coords.north).toBeCloseTo(304.8, 9);
    expect(parseCsv(line, { units: 'usft' }).points[0].coords.north).toBeCloseTo(304.8006096, 6);
    expect(parseCsv(line, { units: 'm' }).crs.distanceUnits).toBe('Meters');
  });

  it('works out the order in meters and in UTM too', () => {
    const utm = PRESETS.find((p) => p.id === 'EPSG:6339')!;
    const [e, n] = proj4('EPSG:4326', utm.proj4).forward([-122.06, 37.9]);
    const rows = [0, 1, 2].map((i) => `${i + 1},${(n + i * 10).toFixed(3)},${(e + i * 7).toFixed(3)},12.5,GND`).join('\n');
    const projection = { label: utm.label, proj4: utm.proj4, id: utm.id };
    expect(parseCsv(rows, { projection, units: 'm' }).csv).toMatchObject({ order: 'PNEZD', source: 'fit' });
    const flipped = rows.split('\n').map((l) => l.split(',')).map(([p, a, b, ...r]) => [p, b, a, ...r].join(',')).join('\n');
    const doc = parseCsv(flipped, { projection, units: 'm' });
    expect(doc.csv).toMatchObject({ order: 'PENZD', source: 'fit' });
    expect(projectGrid(doc.points, utm.proj4)).toBe(3);
    expect(doc.points[0].coords.lat).toBeCloseTo(37.9, 6);
    expect(doc.points[0].coords.lon).toBeCloseTo(-122.06, 6);
  });

  it('reads tabs, semicolons and spaces', () => {
    for (const d of ['\t', ';', ' ', '   ']) {
      const doc = parseCsv(['1', '5000.5', '6000.25', '100.1', 'TOP', 'CURB'].join(d) + '\n' + ['2', '5001', '6001', '100.2', 'EP'].join(d));
      expect(doc.points).toHaveLength(2);
      expect(doc.points[0].coords.north).toBeCloseTo(5000.5 * FT, 9);
      expect(doc.points[0].coords.east).toBeCloseTo(6000.25 * FT, 9);
      expect(doc.points[0].code.replace(/[;\t]\s*/, ' ')).toBe('TOP CURB');
      expect(doc.points[1].code).toBe('EP');
    }
  });

  it('copes with what real files hold', () => {
    const doc = parseCsv(
      [
        '\uFEFF# exported 2026-12-19',
        '',
        '101,5000,6000,,"FENCE, CHAIN LINK"',
        '102,5001,6001',
        '103,5002,6002,EP1 B',
        '104,5003,6003,-1.25,',
        'A-7,5.004e3,+6004,98.6,TREE 12',
        'note,this is not a point',
        '105,north,6005,1,CP',
        ',5006,6006,1,CP',
      ].join('\r\n'),
    );
    expect(doc.points.map((p) => p.name)).toEqual(['101', '102', '103', '104', 'A-7']);
    expect(doc.csv.skipped).toBe(3);
    expect(doc.points[0].code).toBe('FENCE, CHAIN LINK');
    expect(doc.points[0].coords.elevation).toBeUndefined();
    expect(doc.points[1].code).toBe('');
    // Words in the fourth column are a description in a file without elevations.
    expect(doc.points[2]).toMatchObject({ code: 'EP1 B' });
    expect(doc.points[2].coords.elevation).toBeUndefined();
    expect(doc.points[3].coords.elevation).toBeCloseTo(-1.25 * FT, 9);
    expect(doc.points[4].coords.north).toBeCloseTo(5004 * FT, 9);
    // The line in the file, for finding the point again.
    expect(doc.points[0].id).toBe('3');
    expect(doc.points[4].observation[0].props[0]).toMatchObject({ label: 'Line 7', value: 'A-7,5.004e3,+6004,98.6,TREE 12' });
    const section = doc.metadata.find((m) => m.title === 'Points file')!;
    expect(section.entries).toContainEqual(['Points', '5']);
    expect(section.entries).toContainEqual(['With an elevation', '2']);
    expect(section.entries).toContainEqual(['Lines that are not points', '3']);
  });

  it('says why a file has nothing to draw', () => {
    expect(() => parseCsv('Date,Crew,Hours\n2026-12-19,Two,8')).toThrow(/No points found/);
    expect(() => parseCsv('')).toThrow(/No points found/);
  });

  it('reads latitudes and longitudes by their headings, and works out the grid', () => {
    const doc = parseCsv('Name,Latitude,Longitude,Height\nCP1,37.9,-122.06,40');
    expect(doc.csv).toMatchObject({ latLong: true, source: 'header' });
    expect(doc.points[0].coords).toMatchObject({ lat: 37.9, lon: -122.06, height: 40 });
    const [e, n] = proj4('EPSG:4326', PRESETS[0].proj4).forward([-122.06, 37.9]);
    expect(doc.points[0].coords.north).toBeCloseTo(n, 6);
    expect(doc.points[0].coords.east).toBeCloseTo(e, 6);
    expect(doc.gridOnlyCount).toBe(0);
  });

  it('takes numbers that can only be latitudes and longitudes as those, without a heading', () => {
    const doc = parseCsv('ab01,38.41650,-121.80420,21.375,\nab02,38.50010,-121.70022,12.5,roof');
    expect(doc.csv).toMatchObject({ latLong: true, source: 'fit' });
    expect(doc.points[1]).toMatchObject({ name: 'ab02', code: 'roof', coords: { lat: 38.5001, lon: -121.70022, height: 12.5 } });
    // One that ends in zeros is a latitude all the same.
    expect(parseCsv('a,38.41650,-121.80420,1\nb,38.50000,-121.70000,2\nc,38.41653,-121.80423,3').csv.latLong).toBe(true);
    // Assumed coordinates are not.
    expect(parseCsv('1,37.42,-22.2,5,CP').csv.latLong).toBeUndefined();
  });

  it('reads angles in degrees, minutes and seconds, and with their hemispheres', () => {
    const doc = parseCsv('Name,Latitude,Longitude,Height\nCP1,37 54 00.00000,-122 03 36.00000,40\nCP2,37.9N,122.06W,41');
    for (const p of doc.points) {
      expect(p.coords.lat).toBeCloseTo(37.9, 10);
      expect(p.coords.lon).toBeCloseTo(-122.06, 10);
    }
    // A code can be numbers with spaces between them, and stays one.
    expect(parseCsv('1,2050000,6100000,53.4,12 30 10').points[0].code).toBe('12 30 10');
  });

  it('reads columns wherever the headings say they are, and each row in its own unit', () => {
    const doc = parseCsv('Location,Point,Northing,Easting,Elevation,Comments,Epoch,Units\nMain St,CP1,1000,2000,10,"DISK, 3 in",2017.5,F\nElm St,CP2,300,600,,IP,1991.35,M');
    expect(doc.points.map((p) => p.name)).toEqual(['CP1', 'CP2']);
    expect(doc.points[0].coords.north).toBeCloseTo((1000 * 1200) / 3937, 6);
    expect(doc.points[0].code).toBe('DISK, 3 in');
    expect(doc.points[1].coords).toEqual({ north: 300, east: 600 });
    expect(doc.points[0].observation[0].props).toContainEqual({ label: 'Epoch', value: '2017.5' });
  });
});

describe('telling a points file from other text', () => {
  it('goes by the name and by what the lines hold', () => {
    expect(isPointCsv('sample.csv', sample)).toBe(true);
    expect(isPointCsv('TOPO.TXT', '1 5000 5000 100 CP\n2 5100 5000 101 EP\n')).toBe(true);
    expect(isPointCsv('points.csv', 'Point,Northing,Easting,Elevation,Code\n1,5000,5000,100,CP')).toBe(true);
    expect(isPointCsv('sample.jxl', sample)).toBe(false);
    expect(isPointCsv('notes.txt', 'Set up on CP1 at 7:40.\nBacksight CP2, checked 0.01.\n')).toBe(false);
    expect(isPointCsv('hours.csv', 'Date,Crew,Hours\n2026-12-19,Two,8\n2026-12-20,Two,7.5')).toBe(false);
    expect(isPointCsv('job.txt', '<?xml version="1.0"?><JOBFile/>')).toBe(false);
  });

  it('is not thrown by a long file cut mid-line', () => {
    const long = Array.from({ length: 2000 }, (_, i) => `${i + 1},${2156000 + i}.123,${6110000 + i}.456,${100 + (i % 7)}.5,GND`).join('\n');
    expect(long.length).toBeGreaterThan(16384);
    expect(isPointCsv('big.csv', long)).toBe(true);
    expect(parseCsv(long).points).toHaveLength(2000);
  });
});

describe('the coordinate systems on offer', () => {
  it('lists the six California zones and the two UTM zones, each once', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['EPSG:6419', 'EPSG:6415', 'EPSG:6417', 'EPSG:6421', 'EPSG:6423', 'EPSG:6425', 'EPSG:6339', 'EPSG:6340']);
    expect(new Set(PRESETS.map((p) => p.label)).size).toBe(PRESETS.length);
  });

  it("puts each California zone's origin at 2,000,000 m east and 500,000 m north", () => {
    // Origins from California Public Resources Code section 8802.
    const origins: Record<string, [number, number]> = {
      'EPSG:6415': [39 + 20 / 60, -122],
      'EPSG:6417': [37 + 40 / 60, -122],
      'EPSG:6419': [36.5, -120.5],
      'EPSG:6421': [35 + 20 / 60, -119],
      'EPSG:6423': [33.5, -118],
      'EPSG:6425': [32 + 10 / 60, -116.25],
    };
    for (const [id, [lat, lon]] of Object.entries(origins)) {
      const [e, n] = proj4('EPSG:4326', PRESETS.find((p) => p.id === id)!.proj4).forward([lon, lat]);
      expect(e).toBeCloseTo(2_000_000, 2);
      expect(n).toBeCloseTo(500_000, 2);
    }
  });

  it('names a job by its zone', () => {
    const named = (text: string) => PRESETS.find((p) => p.match.test(text))?.id;
    expect(named('US State Plane 1983 California Zone 3 0403')).toBe('EPSG:6419');
    expect(named('US State Plane 1983 California Zone 1 0401')).toBe('EPSG:6415');
    expect(named('US State Plane 1983 California Zone 2 0402')).toBe('EPSG:6417');
    expect(named('US State Plane 1983 California Zone 4 0404')).toBe('EPSG:6421');
    expect(named('US State Plane 1983 California Zone 5 0405')).toBe('EPSG:6423');
    expect(named('US State Plane 1983 California Zone 6 0406')).toBe('EPSG:6425');
    expect(named('California Zone II')).toBe('EPSG:6417');
    expect(named('California Zone IV')).toBe('EPSG:6421');
    expect(named('California Zone VI')).toBe('EPSG:6425');
    expect(named('CA III')).toBe('EPSG:6419');
    expect(named('NAD83 UTM zone 10N')).toBe('EPSG:6339');
    expect(named('NAD 1983 UTM Zone 11 North')).toBe('EPSG:6340');
    // A UTM job that doesn't say NAD83 may be WGS84: it keeps its own parameters and name.
    expect(named('UTM 10 North')).toBeUndefined();
    expect(named('US State Plane 1983 Oregon North 3601')).toBeUndefined();
  });
});
