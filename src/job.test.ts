// @vitest-environment jsdom
//
// The JOB reader on a small made-up job, built record by record here so the
// test documents the layout (see docs/job-format.md). Real jobs are checked
// against their JobXML in job.compare.test.ts.

import { describe, expect, it } from 'vitest';
import { readGgf } from './geoid';
import { crc16, decodePoint, groundUnderAntenna, isJob, jobGeoidFile, jobToJxl, JobParseError, parseJob, prismCorrected, readJob } from './job';
import { combinedScaleAt, gridScaleAt } from './projection';

const NULL = new Uint8Array([0xa0, 0xc8, 0xeb, 0x85, 0xf3, 0xcc, 0xe1, 0x7f]);
const RAD = Math.PI / 180;

/** Little-endian byte builder. */
class Bytes {
  parts: number[] = [];
  u8(...v: number[]) {
    this.parts.push(...v);
    return this;
  }
  u16(v: number) {
    return this.u8(v & 0xff, v >> 8);
  }
  u32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    return this.u8(...b);
  }
  i32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, true);
    return this.u8(...b);
  }
  f64(v: number | null) {
    if (v === null) return this.u8(...NULL);
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    return this.u8(...b);
  }
  str(s: string) {
    return this.u8(...new TextEncoder().encode(s), 0);
  }
  chars(s: string) {
    return this.u8(...new TextEncoder().encode(s));
  }
  zeros(n: number) {
    return this.u8(...new Array(n).fill(0));
  }
  get bytes() {
    return new Uint8Array(this.parts);
  }
}

// 2026-03-02T09:30:00 local, PST (UTC-8), as seconds since 1980-01-01.
const T = (Date.UTC(2026, 2, 2, 9, 30) - Date.UTC(1980, 0, 1)) / 1000;

function record(kind: number, parent: number, type: number, id: number, payload: Uint8Array, seconds = T) {
  const body = new Bytes().u8(0).u16(kind).u32(parent).u16(type).u32(id).f64(seconds).u16(480).u8(...payload).bytes;
  const crc = crc16(body);
  return new Bytes().u32(body.length + 2).u8(...body).u16(crc).bytes;
}
const NEW = 0x2a30;
const REPLACE = 0x2a31;
const STAKED = 0x2a32;
const CHILD = 0x2a33;
const REMOVED = 0x2a36;

/** The file header. It ends with the database version: 26.10.15 is Trimble Access 2026.10. */
function header(version = [26, 10, 15]) {
  const b = new Bytes().chars('Trimble General Survey Journal').zeros(12).u8(1, 4, 0, ...version);
  return b.bytes;
}

interface Feature {
  name: string;
  /** Trimble Access's string number for the code: "EL" with "1" is EL1. */
  stringNumber?: string;
  attrs?: [type: number, name: string, value: string | number | null, index?: number][];
}

/** `older`: as Trimble Access wrote them before 2025.10, a byte shorter after each code. */
function features(list: Feature[], older = false) {
  const b = new Bytes().u8(0).u32(list.length);
  for (const f of list) {
    b.str(f.stringNumber ?? '').str(f.name).u8(3).zeros(older ? 1 : 2).u32(f.attrs?.length ?? 0);
    for (const [type, name, value, index] of f.attrs ?? []) {
      b.u16(type).str(name);
      if (type === 0) b.f64(value as number | null);
      else if (type === 2) b.u16(index ?? 0).str(value as string);
      else b.str(value as string);
    }
  }
  return b;
}

function point(name: string, list: Feature[], source: string, method: number, survey: number, cls: number, description = '', older = false) {
  return features(list, older).str(description).zeros(7).str(name).chars(source).u16(method).u16(survey).u16(cls).u16(0).u16(1).bytes;
}

function wgs84(lat: number, lon: number, h: number) {
  return new Bytes().u8(0).f64(lat * RAD).f64(lon * RAD).f64(h).bytes;
}

const BASE = [37.3, -121.9, -10] as const;
const DELTA = [12.5, -3.25, 4] as const;
const ATTITUDE = { yaw: -30 * RAD, pitch: 5 * RAD, roll: -2 * RAD };

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function sampleJob(more?: (add: (r: Uint8Array) => void) => void, version?: number[]): Uint8Array {
  const parts: Uint8Array[] = [header(version)];
  const add = (r: Uint8Array) => parts.push(r);
  // Job created as "Template", renamed to "Synthetic".
  add(record(NEW, 0, 0, 1, new Bytes().u8(0).str('Template').u8(0).str('SN123').str('2026.11 (26.10.313)').str('Trimble Access').u8(0).bytes));
  add(record(CHILD, 0, 1003, 2, new Bytes().u8(0, 2).str('Synthetic').bytes));
  add(record(NEW, 0, 51, 3, new Bytes().u8(0).u16(6).u16(6).bytes));
  add(record(NEW, 0, 41, 4, new Bytes().zeros(16).u8(2).zeros(18).bytes));
  add(record(NEW, 0, 36, 5, new Bytes().u8(0).chars('KI').f64(6378137).f64(1 / 298.257222101).u32(0xffffffff).i32(7019).bytes));
  // California zone 3, angles in radians.
  const proj = new Bytes().u8(0).chars('KI').u16(7).f64(36.5 * RAD).f64(-120.5 * RAD).f64(null).f64(500000).f64(2000000);
  proj.f64(null).f64(null).u8(0, 0).f64((38 + 26 / 60) * RAD).f64((37 + 4 / 60) * RAD).zeros(16).f64(1).f64(null).f64(null).f64(30).zeros(33);
  add(record(NEW, 0, 38, 6, proj.bytes));
  add(record(NEW, 0, 87, 7, new Bytes().u8(0).str('United States/NAD83/CA SRS').str('California Zone 3').str('NAD83').bytes));
  // An older job gets the coordinate system only: its points are laid out differently.
  if (version) {
    more?.(add);
    return join(parts);
  }
  // Base: keyed-in point, a null antenna at the base and a reference record.
  add(record(NEW, 0, 2, 10, point('BASE', [], 'SI', 60, 0, 4)));
  add(record(CHILD, 10, 15, 11, wgs84(...BASE)));
  const equipment = (receiver: string, method: string, vertical: number) =>
    new Bytes().u8(0).str(receiver).str('').str('S1').f64(6.5).str(`${receiver} Internal`).str('').str(method).str('').u16(720).u8(1).u8(0).f64(0).f64(0).f64(vertical).chars('NM').u8(1, 0, 0, 0).f64(null).f64(null).bytes;
  add(record(NEW, 0, 45, 12, equipment('', 'Antenna Phase Center', 0)));
  add(record(NEW, 0, 46, 13, new Bytes().u8(0).f64(0.5).u8(3, 0).u32(12).u32(0).f64(null).bytes));
  add(record(NEW, 0, 70, 14, new Bytes().u8(0).str('BASE').u32(13).chars('KI').bytes));
  // Rover: 2 m pole to the bottom of the quick release, 0.18106 m to the phase center.
  add(record(NEW, 0, 45, 15, equipment('R980', 'Bottom of quick release', 0.18106)));
  add(record(NEW, 0, 46, 16, new Bytes().u8(0).f64(2).u8(3, 0).u32(15).u32(0).f64(null).bytes));
  // A tilted GNSS shot with a feature code, its attributes edited later.
  const wall: Feature = {
    name: 'WALB',
    attrs: [
      [2, 'Material', 'Concrete', 2],
      [0, 'Height', 3.3],
      [1, 'Desc_1', 'old'],
      [8, 'Photo_1', 'wall.jpg'],
    ],
  };
  add(record(NEW, 0, 2, 20, point('100', [wall, { name: 'BL' }], 'TP', 11, 15, 4, 'top of wall')));
  const vector = new Bytes().u8(0).f64(DELTA[0]).f64(DELTA[1]).f64(DELTA[2]).u32(14).u32(16).u8(3);
  vector.f64(ATTITUDE.yaw).f64(ATTITUDE.pitch).f64(ATTITUDE.roll).f64(0.03).f64(0.001).f64(0.001);
  add(record(CHILD, 20, 9, 21, vector.bytes));
  add(record(NEW, 0, 35, 22, new Bytes().u8(0).f64(0.008).f64(0.012).bytes));
  add(record(NEW, 0, 31, 23, new Bytes().u8(0).bytes));
  const edited = { ...wall, attrs: wall.attrs!.map((a) => (a[1] === 'Desc_1' ? ([1, 'Desc_1', 'new'] as typeof a) : a)) };
  add(record(CHILD, 20, 1004, 24, features([edited, { name: 'BL' }]).bytes));
  // A point 0.5 m due east of the base, then deleted, with a note.
  add(record(NEW, 0, 2, 30, point('101', [{ name: 'TREE' }], 'TP', 6, 15, 4)));
  add(record(CHILD, 30, 19, 31, new Bytes().u8(0).str('BASE').f64(90 * RAD).f64(0.5).f64(0).u8(0x49, 4).bytes));
  add(record(CHILD, 30, 1000, 32, new Bytes().u8(0, 0).bytes));
  add(record(CHILD, 30, 1, 33, new Bytes().str('Deleted 9:31:00 AM 3/2/2026\r\n').bytes));
  // A keyed-in grid point.
  add(record(NEW, 0, 2, 40, point('CP1', [{ name: 'CTRLP' }], 'KI', 1, 0, 9)));
  add(record(CHILD, 40, 17, 41, new Bytes().u8(0).f64(600000).f64(1900000).f64(25).bytes));
  more?.(add);
  return join(parts);
}

describe('decodePoint', () => {
  it('reads a code with a string number', () => {
    // Trimble Access stores "EL1" as the code EL with string number 1.
    const p = decodePoint(point('261209558', [{ name: 'AC' }, { name: 'ACBK' }, { name: 'EL', stringNumber: '1' }], 'TP', 13, 15, 4));
    expect(p.name).toBe('261209558');
    expect(p.features.map((f) => f.name)).toEqual(['AC', 'ACBK', 'EL1']);
    expect(p.source).toBe('TP');
  });
});

describe('decodePoint on other versions', () => {
  it('reads an integer attribute, and one left empty', () => {
    const b = new Bytes().u8(0).u32(1).str('').str('MH').u8(3).zeros(2).u32(2);
    b.u16(7).str('Pipes').i32(4).u16(7).str('Lids').i32(-0x7fffffff);
    const p = decodePoint(b.str('').zeros(7).str('7').chars('TP').u16(11).u16(15).u16(4).u16(0).u16(1).bytes);
    expect(p.name).toBe('7');
    expect(p.features[0].attributes).toEqual([
      { name: 'Pipes', type: 'Integer', value: '4' },
      { name: 'Lids', type: 'Integer', value: '' },
    ]);
  });

  it('reads the features a check carries along from the office', () => {
    // The code, 03 00, the ID that links it to the office's feature, its attributes.
    const b = features([{ name: 'CP1' }]).str('').str('').zeros(2).u32(1).str('').str('CTRLP').u16(3).str('70001').u32(2);
    b.u16(1).str('Type').str('Horizontal').u16(1).str('Desc_1').str('brass disc');
    const p = decodePoint(b.str('CP1-CHK').chars('TP').u16(39).u16(3).u16(0).u16(0).u16(1).bytes);
    expect(p.name).toBe('CP1-CHK');
    expect(p.classification).toBe('Check');
    expect(p.features.map((f) => f.name)).toEqual(['CP1']);
    expect(p.extended).toEqual([
      {
        name: 'CTRLP',
        attributes: [
          { name: 'Type', type: 'Text', value: 'Horizontal' },
          { name: 'Desc_1', type: 'Text', value: 'brass disc' },
        ],
      },
    ]);
  });

  it('reads points as Trimble Access 2021 and 2022 wrote them', () => {
    // No bytes between a code and its attribute count, and in 2021 no office features.
    const old = (tail: number) =>
      new Bytes().u8(0).u32(1).str('').str('EP').u32(1).u16(1).str('Desc_1').str('edge').str('').str('').zeros(tail).str('12').chars('TP').u16(11).u16(15).u16(4).u16(0).u16(1).bytes;
    for (const [version, tail] of [[[21, 0, 2], 2], [[22, 10, 19], 6]] as const) {
      const xml = jobToJxl(sampleJob((add) => add(record(NEW, 0, 2, 60, old(tail))), [...version]));
      expect(xml).toMatch(/<Name>12<\/Name>\s*<Code>EP<\/Code>/);
      expect(xml).toMatch(/<Name>Desc_1<\/Name>\s*<Value>edge<\/Value>/);
    }
  });
});

describe('readJob', () => {
  it('recognizes a job file and splits it into records', () => {
    const bytes = sampleJob();
    expect(isJob(bytes)).toBe(true);
    expect(isJob(new TextEncoder().encode('<?xml version="1.0"?><JOBFile/>'))).toBe(false);
    const job = readJob(bytes);
    expect(job.version).toBe('26.10.15');
    expect(job.records.map((r) => r.id).slice(0, 3)).toEqual([1, 2, 3]);
    expect(job.records[0].time).toBe('2026-03-02T09:30:00');
    expect(job.records[0].utcOffset).toBe(480);
  });

  it('rejects a damaged record', () => {
    const bytes = sampleJob();
    bytes[0x30 + 10] ^= 0xff;
    expect(() => readJob(bytes)).toThrow(JobParseError);
    const good = sampleJob();
    expect(() => readJob(good.subarray(0, good.length - 3))).toThrow(/truncated/);
  });

  it('computes CRC-16/ARC', () => {
    expect(crc16(new TextEncoder().encode('123456789'))).toBe(0xbb3d);
  });
});

describe('parseJob', () => {
  const doc = parseJob(sampleJob());
  const byName = new Map(doc.points.map((p) => [p.name, p]));

  it('reads the job name, units and coordinate system', () => {
    expect(doc.job.jobName).toBe('Synthetic');
    expect(doc.job.controllerSerialNumber).toBe('SN123');
    expect(doc.crs.systemName).toBe('United States/NAD83/CA SRS');
    expect(doc.crs.distanceUnits).toBe('USSurveyFeet');
    expect(doc.crs.projection?.proj4).toContain('+proj=lcc +lat_0=36.5 +lon_0=-120.5');
    expect(doc.crs.scaleFactor?.value).toBeCloseTo(0.99995, 4);
    expect(doc.format).toBe('job');
  });

  it('reads points, codes, edited attributes and deletes', () => {
    expect(doc.points.map((p) => p.name)).toEqual(['BASE', '100', 'CP1']);
    const p = byName.get('100')!;
    expect(p.code).toBe('WALB BL');
    expect(p.method).toBe('GNSS observation');
    expect(p.surveyMethod).toBe('Network RTK');
    expect(p.type).toBe('GNSS');
    expect(p.attributes['FieldBook.Description1']).toBe('top of wall');
    expect(p.features).toEqual([
      { name: 'WALB', attributes: { Material: 'Concrete', Height: '3.3', Desc_1: 'new', Photo_1: 'Synthetic Files/wall.jpg' } },
    ]);
    expect(p.stored).toBe('2026-03-02T09:30:00');
  });

  it('keeps deleted points out of the reductions', () => {
    const xml = jobToJxl(sampleJob());
    expect(xml).toContain('<Name>101</Name>');
    expect(xml).toContain('<Deleted>true</Deleted>');
    expect(xml).toContain('Deleted 9:31:00 AM 3/2/2026');
    expect(byName.has('101')).toBe(false);
  });

  it('reduces a tilted GNSS shot to the ground', () => {
    const c = byName.get('100')!.coords;
    // Same reduction by hand: base mark + base antenna, + vector, then down the pole.
    const base = up(BASE, 0.5);
    const apc = addEcef(base, DELTA);
    const [lat, lon, h] = groundUnderAntenna(apc, 2.18106, ATTITUDE);
    expect(c.lat).toBeCloseTo(lat / RAD, 10);
    expect(c.lon).toBeCloseTo(lon / RAD, 10);
    expect(c.height).toBeCloseTo(h, 6);
    // The pole is 2.18 m long and leans about 5.4°, so the mark is ~0.2 m from under the antenna.
    expect(apc[2] - h).toBeCloseTo(2.18106 * Math.cos(5 * RAD) * Math.cos(2 * RAD), 3);
    expect(c.north).toBeDefined();
    expect(c.east).toBeDefined();
  });

  it('keeps keyed-in grid coordinates', () => {
    const c = byName.get('CP1')!.coords;
    expect([c.north, c.east, c.elevation]).toEqual([600000, 1900000, 25]);
    expect(byName.get('CP1')!.classification).toBe('Control');
    expect(doc.gridOnlyCount).toBe(1);
  });
});

describe('more of what a job holds', () => {
  const staked = (id: number, name: string, end: number, children: [type: number, payload: Uint8Array][], add: (r: Uint8Array) => void) => {
    add(record(NEW, 0, 2, id, point(name, [], 'ST', 11, 15, 2)));
    add(record(CHILD, id, 9, id + 1, new Bytes().u8(0).f64(DELTA[0]).f64(DELTA[1]).f64(DELTA[2]).u32(14).u32(16).u8(3).f64(0).f64(0).f64(0).f64(0.03).f64(0.001).f64(0.001).u8(3).bytes));
    add(record(NEW, 0, 31, end, new Bytes().u8(0).bytes));
    for (const [type, payload] of children) add(record(STAKED, end, type, end + 1, payload));
  };
  const job = sampleJob((add) => {
    // A position with no base to measure from ends at the antenna's phase center too.
    const apc = toEcef(BASE[0] * RAD, BASE[1] * RAD, 20);
    add(record(NEW, 0, 2, 60, point('AUTO', [], 'TP', 21, 1, 4)));
    add(record(CHILD, 60, 10, 61, new Bytes().u8(0).f64(apc[0]).f64(apc[1]).f64(apc[2]).u32(16).bytes));
    // A check of CP1, and a stake along a road.
    staked(70, 'CP1-CHK', 72, [
      [94, new Bytes().u8(0).f64(0.01).f64(-0.02).f64(0.03).bytes],
      [96, new Bytes().u8(0).str('Default').str('CP1').u16(0).str('CTRLP').f64(25).f64(25).bytes],
    ], add);
    staked(80, 'S1', 82, [
      [94, new Bytes().u8(0).f64(0.5).f64(0.5).f64(-0.25).bytes],
      [95, new Bytes().u8(0).f64(0.1).f64(0.2).f64(-0.25).bytes],
      [98, new Bytes().u8(0).str('Default').u16(6).u16(20).str('C Line').f64(1000).f64(1000).i32(-1).u32(1).f64(-3.5).f64(26).bytes],
    ], add);
    // The position a resection had after its first shots, taken back, then the one it ended with.
    const setup = (id: number, method: number, north: number) => {
      add(record(NEW, 0, 2, id, point('RS1', [], 'RS', method, 0, 4)));
      add(record(CHILD, id, 17, id + 1, new Bytes().u8(0).f64(north).f64(1900000).f64(25).bytes));
    };
    setup(90, 57, 600001);
    add(record(REMOVED, 90, 2, 90, point('RS1', [], 'RS', 57, 0, 4)));
    setup(95, 56, 600002);
    // A note written over a point is a note about it.
    add(record(NEW, 0, 2, 100, point('CP9', [], 'KI', 1, 0, 4)));
    add(record(CHILD, 100, 17, 101, new Bytes().u8(0).f64(600050).f64(1900000).f64(25).bytes));
    add(record(REPLACE, 100, 1, 100, new Bytes().str('under a leaf').bytes));
  });
  const doc = parseJob(job);
  const byName = new Map(doc.points.map((p) => [p.name, p]));
  const shown = (name: string, title: string) => Object.fromEntries((byName.get(name)!.observation.find((g) => g.title === title)?.props ?? []).map((p) => [p.label, p.value]));

  it('moves a GNSS shot by the vertical offset noted with it', () => {
    const shot = (offset?: Uint8Array[]) =>
      parseJob(
        sampleJob((add) => {
          add(record(NEW, 0, 2, 150, point('culvert', [], 'TP', 11, 15, 4)));
          add(record(CHILD, 150, 9, 151, new Bytes().u8(0).f64(DELTA[0]).f64(DELTA[1]).f64(DELTA[2]).u32(14).u32(16).u8(0).bytes));
          offset?.forEach(add);
          add(record(NEW, 0, 31, 153, new Bytes().u8(0).bytes));
        }),
      ).points.find((p) => p.name === 'culvert')!.coords.height!;
    const down = record(NEW, 0, 197, 152, new Bytes().u8(0).f64(-0.6).bytes);
    expect(shot([down]) - shot()).toBeCloseTo(-0.6, 9);
    // Corrected later: the edit opens with a note of the old value.
    const corrected = record(REPLACE, 152, 197, 154, new Bytes().str('Old value 0.600m').f64(-1.2).bytes);
    expect(shot([down, corrected]) - shot()).toBeCloseTo(-1.2, 9);
  });

  it('places a point measured without a base', () => {
    const p = byName.get('AUTO')!;
    expect(p.method).toBe('Gps single autonomous point');
    expect(p.coords.lat).toBeCloseTo(BASE[0], 9);
    expect(p.coords.height).toBeCloseTo(20 - 2.18106, 5);
  });

  it('names a point computed to replace a deleted shot', () => {
    const p = parseJob(
      sampleJob((add) => {
        add(record(NEW, 0, 2, 150, point('corner', [], 'KI', 32, 0, 4)));
        add(record(CHILD, 150, 17, 151, new Bytes().u8(0).f64(600010).f64(1900000).f64(25).bytes));
      }),
    ).points.find((q) => q.name === 'corner')!;
    expect([p.method, p.coords.north]).toEqual(['Cogo calculated', 600010]);
  });

  it('shows how well the IMU was aligned', () => {
    expect(shown('S1', 'Tilt')['IMU alignment']).toBe('Fine');
  });

  it('tells a check of control from a road stake', () => {
    expect(doc.calibration!.checkshots.map((c) => [c.name, c.design, c.north, c.east, c.elevation])).toEqual([['CP1-CHK', 'CP1', 0.01, -0.02, 0.03]]);
    expect(shown('CP1-CHK', 'Stakeout')).toEqual({ 'Design point': 'CP1', 'Design elevation': 25, 'North to design': 0.01, 'East to design': -0.02, Fill: 0.03 });
    expect(shown('S1', 'Stakeout')).toEqual({ Road: 'C Line', 'Design station': 1000, 'Design offset': -3.5, 'Design elevation': 26, 'Station to design': 0.1, 'Offset to design': 0.2, Cut: 0.25 });
  });

  it('leaves out what was taken back', () => {
    expect(doc.points.filter((p) => p.name === 'RS1').map((p) => [p.method, p.coords.north])).toEqual([['Resection', 600002]]);
  });

  it('keeps a point whose note was added later', () => {
    expect(byName.get('CP9')!.coords.north).toBe(600050);
    expect(shown('CP9', 'Notes')).toEqual({ 'Note 1': 'under a leaf' });
  });
});

/** Mean radius of the earth the reduction uses for the curve of a line of sight. */
const EARTH = 6_371_000;

/**
 * A shot's offset from the instrument, the way Trimble Access reduces it: the
 * atmospheric correction on the slope distance, refraction on the zenith
 * angle, and the earth curving away under the line.
 */
function reduce(slopeDistance: number, zenithDegrees: number, ppm: number, refraction: number) {
  const slope = slopeDistance * (1 + ppm * 1e-6);
  const zenith = zenithDegrees * RAD + (refraction * slope * Math.sin(zenithDegrees * RAD)) / (2 * EARTH);
  const level = slope * Math.sin(zenith);
  return { level, rise: slope * Math.cos(zenith) + (level * level) / (2 * EARTH) };
}

const station = (name: string, height: number, atmosphere: number) =>
  new Bytes().u8(0).str(name).f64(height).zeros(18).u32(0).u32(atmosphere).u32(1).u32(1).zeros(2).f64(1).f64(null).u32(1).f64(null).f64(null).f64(null).bytes;
/** Pressure (mbar), temperature (°C), ppm, curvature and refraction on, the refraction coefficient. */
const atmosphere = (ppm: number) => new Bytes().u8(0).f64(1013).f64(20).f64(ppm).u8(1, 1).f64(0.142).u8(1, 0).bytes;
/** Station, backsight point, then the circle reading to the backsight on face 1 and on face 2. */
const backsight = (from: string, to: string, face1: number | null, face2: number | null = null) =>
  new Bytes().u8(0).str(from).str(to).f64(face1 === null ? null : face1 * RAD).f64(face2 === null ? null : face2 * RAD).f64(null).bytes;

// A setup on CP1 backsighting CP2, 100 m due north, with the circle reading
// 30° on the backsight, and a topo shot on each face.
function totalStationJob(more?: (add: (r: Uint8Array) => void) => void): Uint8Array {
  const observation = (ha: number, va: number, sd: number, target: number) =>
    new Bytes().u8(0).f64(ha * RAD).f64(va * RAD).f64(sd).u16(va > 180 ? 2 : 1).f64(1e-5).f64(1e-5).f64(0.002).u16(2).f64(null).u32(50).u32(target).u32(51).u16(0x854).bytes;
  return sampleJob((add) => {
    more?.(add);
    add(record(NEW, 0, 2, 45, point('CP2', [], 'KI', 1, 0, 4)));
    add(record(CHILD, 45, 17, 46, new Bytes().u8(0).f64(600100).f64(1900000).f64(24).bytes));
    add(record(NEW, 0, 26, 49, atmosphere(10)));
    // Station: name, instrument height, the instrument's and the atmosphere's records, flags, the station scale factor.
    add(record(NEW, 0, 29, 50, station('CP1', 1.5, 49)));
    add(record(NEW, 0, 27, 51, backsight('CP1', 'CP2', 30)));
    // Targets: name, number, height, then the prism constant.
    const target = (name: string, n: number, height: number, pc: number) =>
      new Bytes().u8(0).str(name).u16(n).u8(0).f64(height).zeros(53).f64(pc).zeros(19).bytes;
    add(record(NEW, 0, 135, 52, target('Target 1', 1, 0, 0)));
    add(record(NEW, 0, 135, 53, target('Target 2', 2, 1.8, 0.01)));
    // The backsight observation, classified BackSight.
    add(record(NEW, 0, 2, 54, point('CP2', [], 'F1', 39, 3, 1)));
    add(record(CHILD, 54, 21, 55, observation(30, 90, 100, 52)));
    add(record(NEW, 0, 2, 56, point('200', [{ name: 'TOC' }], 'F1', 39, 3, 4)));
    add(record(CHILD, 56, 21, 57, observation(120, 80, 50, 53)));
    // The same direction and distance with the telescope plunged.
    add(record(NEW, 0, 2, 58, point('201', [{ name: 'TOC' }], 'F2', 39, 3, 4)));
    add(record(CHILD, 58, 21, 59, observation(300, 280, 50, 53)));
  });
}

describe('a total station setup', () => {
  const doc = parseJob(totalStationJob());
  const xml = jobToJxl(totalStationJob());

  it('writes the setup as JobXML station, atmosphere, backsight and target records', () => {
    expect(xml).toMatch(/<StationRecord ID="00000032"[^>]*>\s*<StationName>CP1<\/StationName>\s*<TheodoliteHeight>1.5<\/TheodoliteHeight>\s*<AtmosphereID>00000031<\/AtmosphereID>\s*<ScaleFactor>1<\/ScaleFactor>/);
    expect(xml).toMatch(/<AtmosphereRecord ID="00000031"[^>]*>\s*<Pressure>1013<\/Pressure>\s*<Temperature>20<\/Temperature>\s*<PPM>10<\/PPM>\s*<ApplyEarthCurvatureCorrection>true<\/ApplyEarthCurvatureCorrection>\s*<ApplyRefractionCorrection>true<\/ApplyRefractionCorrection>\s*<RefractionCoefficient>0.142<\/RefractionCoefficient>/);
    // The azimuth to the backsight isn't stored, so neither is an orientation correction.
    expect(xml).toMatch(/<BackSight>CP2<\/BackSight>\s*<Face1HorizontalCircle>30<\/Face1HorizontalCircle>\s*<\/BackBearingRecord>/);
    expect(xml).toMatch(/<TargetRecord ID="00000035"[^>]*>\s*<TargetHeight>1.8<\/TargetHeight>\s*<PrismConstant>0.01<\/PrismConstant>/);
    expect(xml).toMatch(/<HorizontalCircle>120<\/HorizontalCircle>\s*<VerticalCircle>80<\/VerticalCircle>\s*<EDMDistance>50<\/EDMDistance>\s*<Face>Face1<\/Face>/);
    expect(xml).toContain('<Method>DirectReading</Method>');
    expect(xml).toContain('<SurveyMethod>Fix</SurveyMethod>');
  });

  it('reduces the shot from the keyed-in setup the way Trimble Access does', () => {
    const p = doc.points.find((x) => x.name === '200')!;
    expect(p.type).toBe('Total station');
    // The prism constant, then 10 ppm for the atmosphere.
    const { level, rise } = reduce(50.01, 80, 10, 0.142);
    // Brought to the grid half way along the line, at the prism's height.
    const k = combinedScaleAt(doc.crs.projection!.proj4, undefined, 600000, 1900000 + level / 2, 25 + 1.5 + rise);
    // Circle 120° less the 30° backsight reading, from a backsight due north: due east.
    expect(p.coords.north).toBeCloseTo(600000, 6);
    expect(p.coords.east).toBeCloseTo(1900000 + level * k, 6);
    expect(p.coords.elevation).toBeCloseTo(25 + 1.5 + rise - 1.8, 6);
    expect(k).toBeGreaterThan(0.9999);
    expect(k).toBeLessThan(1);
    // The corrections are small but there: 0.5 mm of distance, 0.25 mm of height.
    expect(level - 50.01 * Math.sin(80 * RAD)).toBeCloseTo(0.00049, 4);
    expect(rise - 50.01 * Math.cos(80 * RAD)).toBeCloseTo(0.00025, 4);
  });

  it("takes the geoid height into the scale along the shot when the job's geoid model is at hand", () => {
    // The same job with a vertical adjustment naming the plane geoid model below (about -29 m here).
    const vertical = new Bytes().u8(0).chars('CB').u16(3).f64(null).f64(null).f64(0).f64(0).f64(0).str('plane').i32(-1);
    const bytes = totalStationJob((add) => add(record(NEW, 0, 40, 44, vertical.bytes)));
    const geoid = readGgf(planeGgf());
    const p = parseJob(bytes, { geoid }).points.find((x) => x.name === '200')!;
    const { level, rise } = reduce(50.01, 80, 10, 0.142);
    const def = doc.crs.projection!.proj4;
    const half = { north: 600000, east: 1900000 + level / 2 };
    const { lat, lon } = gridScaleAt(def, undefined, half.north, half.east);
    const n = geoid.height(lat, lon)!;
    expect(n).toBeCloseTo(-28.9, 1);
    // The prism is 25 + 1.5 + rise above the geoid, so n less than that above the ellipsoid.
    const k = combinedScaleAt(def, undefined, half.north, half.east, 25 + n + 1.5 + rise);
    expect(p.coords.east).toBeCloseTo(1900000 + level * k, 6);
    // 4.5 parts per million longer than with the elevation standing in.
    const before = doc.points.find((x) => x.name === '200')!;
    expect(((p.coords.east! - before.coords.east!) / level) * 1e6).toBeCloseTo(4.5, 1);
    expect(p.coords.elevation).toBeCloseTo(before.coords.elevation!, 9);
  });

  it('puts a face 2 shot on the same side of the instrument as its face 1 twin', () => {
    const [a, b] = ['200', '201'].map((name) => doc.points.find((x) => x.name === name)!);
    expect(b.coords.north).toBeCloseTo(a.coords.north!, 6);
    expect(b.coords.east).toBeCloseTo(a.coords.east!, 6);
    expect(b.coords.elevation).toBeCloseTo(a.coords.elevation!, 6);
  });

  it('keeps the keyed-in backsight point over its observation', () => {
    const cp2 = doc.points.find((x) => x.name === 'CP2')!;
    expect([cp2.coords.north, cp2.coords.east]).toEqual([600100, 1900000]);
    expect(xml).toContain('<Classification>BackSight</Classification>');
  });
});

// A traverse leg measured in rounds by Trimble Access 2024.10, whose records
// are laid out a little differently (see "Older versions" in the format
// notes): both faces to the backsight and to a new point, the mean turned
// angles Trimble Access stores after the round, an edited target height, a
// second setup that measures the same points again, and a traverse adjustment.
function roundsJob(): Uint8Array {
  const [STATION_1, BACKSIGHT_1, STATION_2, BACKSIGHT_2, ATMOSPHERE, TARGET, RAISED] = [111, 112, 140, 141, 110, 113, 119];
  // No empty double before the record IDs in this version.
  const observation = (ha: number, va: number, sd: number | null, setup: [number, number]) =>
    new Bytes().u8(0).f64(ha * RAD).f64(va * RAD).f64(sd).u16(va > 180 ? 2 : 1).f64(1e-5).f64(1e-5).f64(0.002).u16(2).u32(setup[0]).u32(TARGET).u32(setup[1]).u16(0x854).bytes;
  // The mean angle turned from the backsight, the mean zenith angle and slope
  // distance, their standard errors, and how many of each went in.
  const mean = (angle: number, va: number, sd: number | null, counts: [number, number, number], setup: [number, number]) =>
    new Bytes().u8(0).f64(angle * RAD).f64(va * RAD).f64(sd).f64(2e-6).f64(3e-6).f64(sd === null ? null : 0.0005).u32(counts[0]).u32(counts[1]).u32(counts[2]).u32(setup[0]).u32(TARGET).u32(setup[1]).u16(0x854).bytes;
  const target = (height: number) => new Bytes().u8(0).str('Target 1').u16(1).u8(0).f64(height).zeros(18).u32(9).f64(-0.03).zeros(9).u8(1, 0).f64(null).bytes;
  const grid = (n: number, e: number, z: number) => new Bytes().u8(0).f64(n).f64(e).f64(z).bytes;
  const first: [number, number] = [STATION_1, BACKSIGHT_1];
  const second: [number, number] = [STATION_2, BACKSIGHT_2];
  return sampleJob(
    (add) => {
      const shot = (id: number, name: string, source: string, method: number, cls: number, child: Uint8Array, type = 21) => {
        add(record(NEW, 0, 2, id, point(name, [{ name: 'CTRLP', attrs: [[1, 'Desc_1', 'hub']] }], source, method, 3, cls, '', true)));
        add(record(CHILD, id, type, id + 1, child));
      };
      add(record(NEW, 0, 2, 100, point('CP1', [], 'KI', 1, 0, 9, '', true)));
      add(record(CHILD, 100, 17, 101, grid(600000, 1900000, 25)));
      // Copied from a control file; the backsight, 100 m due north.
      add(record(NEW, 0, 2, 102, point('CP2', [{ name: 'CTRLP', attrs: [[1, 'Desc_1', 'hub']] }], 'CC', 59, 0, 4, '', true)));
      add(record(CHILD, 102, 17, 103, grid(600100, 1900000, 24)));
      add(record(NEW, 0, 26, ATMOSPHERE, atmosphere(10)));
      add(record(NEW, 0, 29, STATION_1, station('CP1', 1.5, ATMOSPHERE)));
      // The circle set to the azimuth on face 1. The face 2 reading arrives as
      // a replacement of the record, 7" off half a turn.
      add(record(NEW, 0, 27, BACKSIGHT_1, backsight('CP1', 'CP2', 0)));
      add(record(REPLACE, BACKSIGHT_1, 27, BACKSIGHT_1, backsight('CP1', 'CP2', 0, 180.002)));
      add(record(NEW, 0, 135, TARGET, target(1.6)));
      // The round: backsight on both faces (angles only), then the new point.
      shot(120, 'CP2', 'F1', 37, 1, observation(0, 90, null, first));
      shot(122, 'CP2', 'F2', 37, 1, observation(180.002, 270, null, first));
      shot(124, '300', 'F1', 39, 4, observation(45, 88, 60, first));
      shot(126, '300', 'F2', 39, 4, observation(225.004, 272, 60.002, first));
      // Two more points on one face each, in the same direction.
      shot(128, '301', 'F1', 39, 4, observation(90, 90, 40, first));
      shot(160, '302', 'F2', 39, 4, observation(270.002, 270, 40, first));
      shot(130, 'CP2', 'MA', 54, 5, mean(0, 90, null, [1, 1, 0], first), 23);
      shot(132, '300', 'MA', 54, 5, mean(45.001, 88, 60.001, [1, 1, 2], first), 23);
      // The target height of that mean was corrected afterward.
      add(record(NEW, 0, 135, RAISED, target(1.7)));
      add(record(CHILD, 132, 1001, 134, new Bytes().u8(0).u32(RAISED).bytes));
      // A second setup, on CP2 looking back at CP1, measures both points again.
      add(record(NEW, 0, 29, STATION_2, station('CP2', 1.5, ATMOSPHERE)));
      add(record(NEW, 0, 27, BACKSIGHT_2, backsight('CP2', 'CP1', 180)));
      shot(142, 'CP1', 'F1', 39, 1, observation(180, 90, 100, second));
      shot(144, '300', 'F1', 39, 4, observation(143.6, 90, 71.5, second));
      shot(146, '300', 'MA', 54, 5, mean(323.6, 90, 71.5, [1, 1, 2], second), 23);
      shot(148, '301', 'MA', 54, 5, mean(304, 90, 72, [1, 1, 2], second), 23);
      // A point shot once, then given coordinates by a traverse adjustment.
      shot(150, 'CP3', 'F1', 39, 4, observation(200, 90, 30, second));
      add(record(NEW, 0, 2, 152, point('CP3', [], 'AJ', 61, 0, 6, '', true)));
      add(record(CHILD, 152, 17, 153, grid(600070, 1899990, 24.5)));
    },
    [24, 10, 2],
  );
}

describe('heights and prisms', () => {
  const observation = (ha: number, va: number, sd: number) =>
    new Bytes().u8(0).f64(ha * RAD).f64(va * RAD).f64(sd).u16(va > 180 ? 2 : 1).f64(1e-5).f64(1e-5).f64(0.002).u16(2).f64(null).u32(210).u32(212).u32(211).u16(0x854).bytes;
  const xml = jobToJxl(
    sampleJob((add) => {
      add(record(NEW, 0, 2, 200, point('CP2', [], 'KI', 1, 0, 4)));
      add(record(CHILD, 200, 17, 201, new Bytes().u8(0).f64(600100).f64(1900000).f64(24).bytes));
      add(record(NEW, 0, 26, 209, atmosphere(0)));
      // 1.5 m up the side to the notch, 0.091 m out and 0.158 m below the axis.
      const notch = new Bytes().u8(0).str('CP1').f64(1.5).u16(1).f64(0.091).f64(0.158).u32(0).u32(209).u32(1).u32(1).zeros(2).f64(1).f64(null).u32(1).f64(null).f64(null).f64(null).bytes;
      add(record(NEW, 0, 29, 210, notch));
      add(record(NEW, 0, 27, 211, backsight('CP1', 'CP2', 0)));
      // A 360° prism whose center is 15 mm behind the pole.
      const prism = new Bytes().u8(0).str('360').u16(1).u8(0).f64(1.8).zeros(18).u32(1).f64(0.01).u32(4).u32(3).zeros(1).u8(1, 0).f64(null).bytes;
      add(record(NEW, 0, 135, 212, prism));
      add(record(NEW, 0, 2, 213, point('300', [], 'TP', 39, 3, 4)));
      add(record(CHILD, 213, 21, 214, observation(90, 80, 9.99)));
    }),
  );

  it('works out an instrument height measured up to a notch', () => {
    expect(Number(/<TheodoliteHeight>([^<]*)/.exec(xml)![1])).toBeCloseTo(Math.sqrt(1.5 ** 2 - 0.091 ** 2) + 0.158, 9);
  });

  it('reads a target height corrected later, past the note of the old one', () => {
    const target = (note: string, height: number) =>
      new Bytes().str(note).str('360').u16(1).u8(0).f64(height).zeros(18).u32(1).f64(0.01).u32(4).u32(3).zeros(1).u8(1, 0).f64(null).bytes;
    const edited = jobToJxl(
      sampleJob((add) => {
        add(record(NEW, 0, 135, 212, target('', 2.1)));
        add(record(REPLACE, 212, 135, 212, target('Modified 8:45:02 AM 3/2/2026\r\nOld target values 2.100m +10mm\r\n', 2.5)));
      }),
    );
    expect(edited).toMatch(/<TargetHeight>2.5</);
  });

  it('corrects a steep shot for the shape of the prism, and keeps what was read', () => {
    // 15 mm behind the pole, seen from 10° below: 2.6 mm over 10 m.
    const va = Number(/<VerticalCircle>([^<]*)/.exec(xml)![1]);
    expect(va - 80).toBeCloseTo((0.015 * Math.sin(10 * RAD)) / 10 / RAD, 6);
    expect(Number(/<EDMDistance>([^<]*)/.exec(xml)![1])).toBeCloseTo(9.99 - 0.0242 * (1 - Math.cos(10 * RAD)), 6);
    expect(xml).toMatch(/<RawVerticalCircle>80<\/RawVerticalCircle>\s*<RawEDMDistance>9.99<\/RawEDMDistance>\s*<Face>Face1<\/Face>/);
  });

  it('corrects face 2 the same way, and leaves other prisms alone', () => {
    const one = prismCorrected(80 * RAD, 10, { behind: 0.022 });
    const two = prismCorrected(280 * RAD, 10, { behind: 0.022 });
    expect(one.va + two.va).toBeCloseTo(2 * Math.PI, 12);
    expect(two.sd).toBeCloseTo(one.sd, 12);
    expect(prismCorrected(80 * RAD, 10, { behind: 0 })).toEqual({ va: 80 * RAD, sd: 10 });
  });
});

describe('rounds in a job from Trimble Access 2024.10', () => {
  const xml = jobToJxl(roundsJob());
  const doc = parseJob(roundsJob());
  const byName = new Map(doc.points.map((p) => [p.name, p]));
  const record = (id: number) => xml.slice(xml.indexOf(`<PointRecord ID="${id.toString(16).padStart(8, '0')}"`)).split('</PointRecord>')[0];

  it('reads points and feature attributes in the older layout', () => {
    expect(xml).toContain('productVersion="24.10"');
    expect(doc.points.map((p) => p.name).sort()).toEqual(['300', '301', '302', 'CP1', 'CP2', 'CP3']);
    expect(byName.get('CP2')!.features).toEqual([{ name: 'CTRLP', attributes: { Desc_1: 'hub' } }]);
    expect(byName.get('CP2')!.method).toBe('Copied point');
    expect(record(120)).toContain('<Method>AngleOnly</Method>');
    expect(record(152)).toMatch(/<Method>TraverseAdjusted<\/Method>\s*<SurveyMethod>KeyedIn<\/SurveyMethod>\s*<Classification>Adjusted<\/Classification>/);
  });

  it('reads a shot of angles alone, and both faces of the backsight reading', () => {
    expect(record(122)).toMatch(/<HorizontalCircle>180.002<\/HorizontalCircle>\s*<VerticalCircle>270<\/VerticalCircle>\s*<Face>Face2<\/Face>\s*<\/Circle>\s*<StationID>0000006f<\/StationID>\s*<BackBearingID>00000070<\/BackBearingID>\s*<TargetID>00000071<\/TargetID>/);
    expect(xml).toMatch(/<BackSight>CP2<\/BackSight>\s*<Face1HorizontalCircle>0<\/Face1HorizontalCircle>\s*<Face2HorizontalCircle>180.002<\/Face2HorizontalCircle>/);
    expect(xml).toMatch(/<TargetRecord ID="00000071"[^>]*>\s*<TargetHeight>1.6<\/TargetHeight>\s*<PrismConstant>-0.03<\/PrismConstant>/);
  });

  it('writes a mean turned angle with its counts and its corrected target', () => {
    const r = record(132);
    expect(r).toMatch(/<Method>MeanTurnedAngle<\/Method>\s*<SurveyMethod>Fix<\/SurveyMethod>\s*<Classification>MTA<\/Classification>/);
    expect(r).toMatch(/<MTA>\s*<HorizontalCircle>45.001<\/HorizontalCircle>\s*<VerticalCircle>88<\/VerticalCircle>\s*<EDMDistance>60.001<\/EDMDistance>/);
    expect(r).toMatch(/<EDMDistanceStandardError>0.0005<\/EDMDistanceStandardError>\s*<NumberOfHorizontalAngles>1<\/NumberOfHorizontalAngles>\s*<NumberOfVerticalAngles>1<\/NumberOfVerticalAngles>\s*<NumberOfDistances>2<\/NumberOfDistances>\s*<\/MTA>/);
    expect(r).toMatch(/<StationID>0000006f<\/StationID>\s*<BackBearingID>00000070<\/BackBearingID>\s*<TargetID>00000077<\/TargetID>/);
    const shown = byName.get('300')!.observation.find((g) => g.title === 'Total station')!.props;
    expect(shown.find((p) => p.label === 'Angle from backsight')?.value).toBeCloseTo(45.001, 9);
    expect(shown.find((p) => p.label === 'Mean of')?.value).toBe('1 horizontal angle, 1 vertical angle, 2 distances');
    expect(shown.find((p) => p.label === 'Target height')?.value).toBe(1.7);
  });

  it('picks the point of each name by the search rules of Trimble Access', () => {
    const id = (name: string) => parseInt(byName.get(name)!.id, 16);
    // Stored coordinates before anything measured, whatever came first.
    expect(id('CP1')).toBe(100);
    expect(id('CP2')).toBe(102);
    expect(id('CP3')).toBe(152);
    expect(byName.get('CP3')!.coords).toMatchObject({ north: 600070, east: 1899990, elevation: 24.5 });
    // A setup's mean turned angle before its own single shots, and before a later setup's mean.
    expect(id('300')).toBe(132);
    expect(byName.get('300')!.classification).toBe('MTA');
    // A later setup's mean doesn't displace an earlier setup's shot.
    expect(id('301')).toBe(128);
  });

  it('reduces a mean turned angle from the azimuth to the backsight', () => {
    const p = byName.get('300')!;
    const { level, rise } = reduce(60.001 - 0.03, 88, 10, 0.142);
    const az = 45.001 * RAD;
    const k = combinedScaleAt(doc.crs.projection!.proj4, undefined, 600000 + (level * Math.cos(az)) / 2, 1900000 + (level * Math.sin(az)) / 2, 25 + 1.5 + rise);
    expect(p.coords.north).toBeCloseTo(600000 + level * k * Math.cos(az), 6);
    expect(p.coords.east).toBeCloseTo(1900000 + level * k * Math.sin(az), 6);
    // Under the corrected target height.
    expect(p.coords.elevation).toBeCloseTo(25 + 1.5 + rise - 1.7, 6);
  });

  it('turns each face from the backsight reading on that face', () => {
    const [a, b] = [byName.get('301')!, byName.get('302')!];
    // 90° on face 1 from a backsight at 0°; 270.002° on face 2 from one at 180.002°: both due east.
    expect(a.coords.north).toBeCloseTo(600000, 6);
    expect(b.coords.north).toBeCloseTo(600000, 6);
    expect(b.coords.east).toBeCloseTo(a.coords.east!, 6);
    expect(a.coords.east! - 1900000).toBeGreaterThan(39.9);
  });
});

// Small helpers for the hand reduction, in radians and meters.
const A = 6378137;
const E2 = (1 / 298.257223563) * (2 - 1 / 298.257223563);
function toEcef(lat: number, lon: number, h: number) {
  const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  return [(n + h) * Math.cos(lat) * Math.cos(lon), (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - E2) + h) * Math.sin(lat)];
}
function fromEcef([x, y, z]: number[]): [number, number, number] {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 10; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + h)));
  }
  return [lat, lon, h];
}
function up(p: readonly [number, number, number], d: number): [number, number, number] {
  return [p[0] * RAD, p[1] * RAD, p[2] + d];
}
function addEcef(p: [number, number, number], d: readonly number[]): [number, number, number] {
  const x = toEcef(...p);
  return fromEcef([x[0] + d[0], x[1] + d[1], x[2] + d[2]]);
}

// A geoid grid file whose surface is a plane: -30 m at 37°N 122°W, rising
// 1 m per degree north and 2 m per degree east.
function planeGgf(): Uint8Array {
  const [south, west, step, rows, cols] = [37, 237.5, 0.1, 11, 11];
  const b = new Bytes().u8(0, 0).chars('TNL GRID FILE').u8(0).chars('Plane').zeros(27);
  b.f64(south).f64(south + step * (rows - 1)).f64(west).f64(west + step * (cols - 1)).f64(step).f64(step).i32(rows).i32(cols).zeros(42);
  const cells = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells[r * cols + c] = -30 + r * step + 2 * (west + c * step - 238);
  return new Uint8Array([...b.bytes, ...new Uint8Array(cells.buffer)]);
}

/** A second day's work on the sample job: a calibration, edits and repeat shots. */
function busyJob(): Uint8Array {
  return sampleJob((add) => {
    // Vertical adjustment: geoid model "plane" and a calibration constant.
    const vertical = new Bytes().u8(0).chars('CB').u16(4).f64(600000).f64(1900000).f64(0).f64(0).f64(-0.02).str('plane').i32(-1);
    add(record(NEW, 0, 40, 50, vertical.bytes));
    add(record(NEW, 0, 54, 51, new Bytes().u8(0).str('Lib').str('/files/Lib.fxl').str('Lib.fxl').u8(0, 0, 0, 1).bytes));
    add(record(NEW, 0, 49, 52, new Bytes().u8(0, 1, 0).bytes));
    add(record(NEW, 0, 151, 53, new Bytes().u8(0).str('MOUNT').str('CMRx').str('Network').str('10.0.0.1').u16(2101).zeros(21).bytes));
    const pair = new Bytes().u8(0).str('CP1').str('100').u8(3, 0).f64(-0.01).f64(0.02).f64(0.0224).f64(600000).f64(1900000).f64(25);
    add(record(NEW, 0, 44, 54, pair.f64(0.012).f64(-0.016).f64(0.01).u32(20).bytes));
    // An untilted shot whose attributes were edited before it was stored, so
    // the point record opens with a note. Later renamed from 200 to 201.
    const noted = new Bytes().str('Modified 9:40:00 AM 3/2/2026\r\nOld values TREE\r\n').u8(...features([{ name: 'TREE' }]).bytes.subarray(1));
    noted.str('').zeros(7).str('200').chars('TP').u16(13).u16(15).u16(4).u16(0).u16(1);
    add(record(NEW, 0, 2, 60, noted.bytes));
    add(record(CHILD, 60, 8, 61, new Bytes().u8(0).f64(DELTA[0]).f64(DELTA[1]).f64(DELTA[2]).u32(14).u32(16).bytes));
    add(record(NEW, 0, 172, 62, new Bytes().u8(0, 1).f64(0.5 * RAD).f64(-0.25 * RAD).bytes));
    add(record(NEW, 0, 33, 63, new Bytes().u8(0).u16(19).f64(0.01).f64(1e-5).f64(2e-6).f64(-3e-6).f64(4e-5).f64(5e-6).f64(6e-5).f64(1).bytes));
    add(record(NEW, 0, 31, 64, new Bytes().u8(0).bytes));
    add(record(CHILD, 60, 1003, 65, new Bytes().u8(0, 0).str('201').bytes));
    // A point copied from a control file.
    const copied = new Bytes().u8(...features([{ name: 'CTRL' }]).bytes).str('').zeros(7).str('CP2').chars('CC').u16(59).u16(0).u16(4).u8(0).str('/files/control.csv').u16(0);
    add(record(NEW, 0, 2, 70, copied.bytes));
    add(record(CHILD, 70, 17, 71, new Bytes().u8(0).f64(600100).f64(1900100).f64(26).bytes));
    // Point 100 measured again as a check, then the average of both.
    add(record(NEW, 0, 2, 80, point('100', [], 'TP', 13, 15, 0)));
    add(record(CHILD, 80, 8, 81, new Bytes().u8(0).f64(DELTA[0]).f64(DELTA[1]).f64(DELTA[2] + 1).u32(14).u32(16).bytes));
    add(record(NEW, 0, 31, 82, new Bytes().u8(0).bytes));
    add(record(NEW, 0, 2, 90, point('100', [], 'AV', 1, 0, 7)));
    add(record(CHILD, 90, 15, 91, wgs84(37.3001, -121.9001, -8)));
    add(record(NEW, 0, 144, 92, new Bytes().u8(0).f64(0.001).f64(0.002).f64(0.003).bytes));
    const residuals = new Bytes().u8(0).u32(1).zeros(17).u32(20).u8(1).f64(0.004).f64(-0.005).f64(0.006).f64(null).f64(null).f64(null).zeros(2);
    add(record(NEW, 0, 155, 93, residuals.bytes));
    add(record(NEW, 0, 31, 94, new Bytes().u8(0).bytes));
  });
}

describe('a job with a calibration, edits and repeat shots', () => {
  const bytes = busyJob();
  const geoid = readGgf(planeGgf());
  const xml = jobToJxl(bytes, { geoid });
  const doc = parseJob(bytes, { geoid });
  const byName = new Map(doc.points.map((p) => [p.name, p]));
  const record = (id: number) => xml.slice(xml.indexOf(`ID="${id.toString(16).padStart(8, '0')}"`)).split(/<\/\w+Record>/)[0];

  it('names the geoid model the job needs', () => {
    expect(jobGeoidFile(bytes)).toBe('plane');
    expect(jobGeoidFile(sampleJob())).toBeUndefined();
    expect(record(50)).toContain('<GeoidName>Plane</GeoidName>');
  });

  it('works out elevations from the geoid model and the vertical adjustment', () => {
    const c = byName.get('201')!.coords;
    // The job's ellipsoid is GRS80, so the height above it is found first.
    const n = -30 + (c.lat! - 37) + 2 * (c.lon! + 122);
    expect(c.elevation).toBeCloseTo(c.height! - n - 0.02, 3);
    expect(record(60)).toContain('<ComputedGrid>');
    expect(parseJob(bytes).points.find((p) => p.name === '201')!.coords.elevation).toBeUndefined();
  });

  it('reads a point that opens with a note, and its rename', () => {
    expect(record(60)).toContain('<Name>201</Name>');
    expect(record(60)).toContain('<Note>Old values TREE</Note>');
    expect(byName.get('201')!.code).toBe('TREE');
    expect(byName.has('200')).toBe(false);
  });

  it('reads bubble tilt and the vector covariance', () => {
    expect(record(60)).toMatch(/<Type>VerticalTiltError<\/Type>\s*<Attitude>\s*<Pitch>0.5<\/Pitch>\s*<Roll>-0.25<\/Roll>/);
    expect(record(60)).toMatch(/<QualityControl2>\s*<NumberOfSatellites>19<\/NumberOfSatellites>\s*<ErrorScale>0.01</);
    expect(record(60)).toContain('<VCVzz>0.00006</VCVzz>');
  });

  it('reads a copied point and the file it came from', () => {
    expect(record(70)).toContain('<Method>CopiedPoint</Method>');
    expect(record(70)).toContain('<Source>/files/control.csv</Source>');
    expect(byName.get('CP2')!.coords.elevation).toBe(26);
  });

  it('keeps one point per name, by class', () => {
    expect(doc.points.filter((p) => p.name === '100')).toHaveLength(1);
    const p = byName.get('100')!;
    expect(p.id).toBe('0000005a');
    expect(p.classification).toBe('Averaged');
    expect(p.coords.lat).toBeCloseTo(37.3001, 9);
    expect(record(90)).toMatch(/<EastStandardDeviation>0.002</);
    expect(record(90)).toMatch(/<ObservationID>00000014<\/ObservationID>\s*<IncludedInAverageComputation>true</);
    expect(record(90)).toMatch(/<DeltaElevation>0.006</);
  });

  it('reads the calibration, its residuals and the RTK data source', () => {
    expect(doc.calibration?.vertical).toMatchObject({ type: 'GeoidModelAndInclinedPlane', constant: -0.02 });
    expect(doc.calibration?.pairs).toEqual([
      {
        gridPoint: 'CP1',
        gnssPoint: '100',
        dimension: '3D',
        residual: { north: 0.012, east: -0.016, elevation: 0.01, horizontal: 0.02, vertical: -0.01 },
        residualSource: 'File',
      },
    ]);
    expect(doc.calibration?.bases[0]).toMatchObject({ base: 'BASE' });
    expect(record(53)).toMatch(/<MountPoint>MOUNT<\/MountPoint>\s*<DataFormat>CMRx<\/DataFormat>\s*<Solution>Network<\/Solution>\s*<IPAddress>10.0.0.1<\/IPAddress>\s*<IPPort>2101</);
    expect(record(51)).toMatch(/<LibraryName>Lib<\/LibraryName>\s*<SourceFilename>Lib.fxl</);
    expect(record(52)).toContain('<Event>StartRoverSurvey</Event>');
  });
});
