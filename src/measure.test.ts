import { describe, expect, it } from 'vitest';
import proj4 from 'proj4';
import { PRESETS } from './crs';
import type { JxlPoint } from './jxl';
import { heightAt, heightNote, heightsOf, inverse, lineScale, measureLeg, placeHeightNote, quadrantBearing, scaleNote, type Place } from './measure';
import { combinedScaleAt, gridScaleAt } from './projection';

const ZONE3 = PRESETS.find((p) => p.id === 'EPSG:6419')!.proj4;
const UTM10 = '+proj=utm +zone=10 +ellps=GRS80 +units=m +no_defs';
const RAD = Math.PI / 180;

/** Grid position in California zone 3 of a latitude and longitude. */
function zone3(lat: number, lon: number): { north: number; east: number } {
  const [east, north] = proj4('EPSG:4326', ZONE3).forward([lon, lat]);
  return { north, east };
}

/** The scale of a two-parallel Lambert at a latitude, from the projection's formulas (Snyder 15-4, 15-9, 15-10). */
function lambertScale(lat: number, lat1: number, lat2: number): number {
  const e = Math.sqrt(0.00669438002290);
  const m = (p: number) => Math.cos(p) / Math.sqrt(1 - (e * Math.sin(p)) ** 2);
  const t = (p: number) => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
  const [p, p1, p2] = [lat * RAD, lat1 * RAD, lat2 * RAD];
  const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
  return (m(p1) * t(p) ** n) / (m(p) * t(p1) ** n);
}

describe('a bearing as a surveyor writes it', () => {
  it('names the quadrant and counts from north or south', () => {
    expect(quadrantBearing(45.5)).toBe('N 45°30\'00" E');
    expect(quadrantBearing(134.9875)).toBe('S 45°00\'45" E');
    expect(quadrantBearing(225)).toBe('S 45°00\'00" W');
    expect(quadrantBearing(284.80258182)).toBe('N 75°11\'51" W');
    expect(quadrantBearing(5.0125)).toBe('N 05°00\'45" E');
    expect(quadrantBearing(-15)).toBe('N 15°00\'00" W');
    expect(quadrantBearing(12.3456789, 2)).toBe('N 12°20\'44.44" E');
  });

  it('writes the four ways the usual way, and never sixty seconds', () => {
    expect(quadrantBearing(0)).toBe('N 00°00\'00" E');
    expect(quadrantBearing(90)).toBe('N 90°00\'00" E');
    expect(quadrantBearing(180)).toBe('S 00°00\'00" W');
    expect(quadrantBearing(270)).toBe('N 90°00\'00" W');
    expect(quadrantBearing(360)).toBe('N 00°00\'00" E');
    // A hair either side of east rounds to east, not to 89°59'60".
    expect(quadrantBearing(89.99999)).toBe('N 90°00\'00" E');
    expect(quadrantBearing(90.00001)).toBe('N 90°00\'00" E');
    expect(quadrantBearing(359.99999)).toBe('N 00°00\'00" E');
    expect(quadrantBearing(179.99999)).toBe('S 00°00\'00" W');
    for (let az = 0; az < 360; az += 0.37) expect(quadrantBearing(az)).not.toMatch(/60"|60'/);
  });
});

describe("the projection's scale at a place", () => {
  it('is 1 on the standard parallels of California zone 3 and least between them', () => {
    for (const lat of [37 + 4 / 60, 38 + 26 / 60]) {
      const g = zone3(lat, -121.3);
      expect(gridScaleAt(ZONE3, undefined, g.north, g.east).k).toBeCloseTo(1, 9);
    }
    const middle = zone3(37.75, -122.1);
    const { k, lat, lon, radius } = gridScaleAt(ZONE3, undefined, middle.north, middle.east);
    expect(k).toBeGreaterThan(0.99992);
    expect(k).toBeLessThan(0.99994);
    expect(lat).toBeCloseTo(37.75, 8);
    expect(lon).toBeCloseTo(-122.1, 8);
    expect(radius).toBeGreaterThan(6.37e6);
    expect(radius).toBeLessThan(6.39e6);
    // Outside the parallels the grid is larger than the ellipsoid.
    const north = zone3(38.9, -122);
    expect(gridScaleAt(ZONE3, undefined, north.north, north.east).k).toBeGreaterThan(1);
  });

  it("matches the Lambert projection's own formula to a part in a thousand million", () => {
    for (const lat of [36.6, 37.1, 37.5, 37.9063, 38.2, 38.9]) {
      for (const lon of [-123, -121.9, -120.5]) {
        const g = zone3(lat, lon);
        expect(Math.abs(gridScaleAt(ZONE3, undefined, g.north, g.east).k - lambertScale(lat, 38 + 26 / 60, 37 + 4 / 60))).toBeLessThan(1e-9);
      }
    }
  });

  it('is 0.9996 on the central meridian of a UTM zone and 1 about 180 km out', () => {
    expect(gridScaleAt(UTM10, undefined, 4_200_000, 500_000).k).toBeCloseTo(0.9996, 9);
    expect(gridScaleAt(UTM10, undefined, 4_200_000, 680_000).k).toBeCloseTo(1, 4);
    // In feet the grid position is still given in metres, and the scale is the same.
    expect(gridScaleAt(UTM10.replace('+units=m', '+units=us-ft'), undefined, 4_200_000, 500_000).k).toBeCloseTo(0.9996, 9);
  });

  it("uses the definition's own ellipsoid", () => {
    const clarke = '+proj=tmerc +lat_0=0 +lon_0=-123 +k=0.9996 +x_0=500000 +y_0=0 +ellps=clrk66 +units=m +no_defs';
    expect(gridScaleAt(clarke, undefined, 4_200_000, 500_000).k).toBeCloseTo(0.9996, 9);
  });

  it('takes a site calibration off first, and leaves its scale to the caller', () => {
    const g = zone3(37.9, -122.06);
    const adjustment = { originNorth: g.north, originEast: g.east, translationNorth: 0.5, translationEast: -0.25, rotation: 0.01, scale: 1.00002 };
    const plain = gridScaleAt(ZONE3, undefined, g.north, g.east).k;
    const calibrated = gridScaleAt(ZONE3, adjustment, g.north + 0.5, g.east - 0.25).k;
    expect(calibrated).toBeCloseTo(plain, 10);
    // The combined factor of old still has the calibration's scale in it.
    expect(combinedScaleAt(ZONE3, adjustment, g.north + 0.5, g.east - 0.25, 0)).toBeCloseTo(plain * 1.00002, 10);
  });
});

/** A made-up point of a job. */
function point(name: string, lat: number, lon: number, more: Partial<JxlPoint['coords']> = {}): JxlPoint {
  return { index: 0, name, deleted: false, coords: { lat, lon, ...zone3(lat, lon), ...more } } as unknown as JxlPoint;
}
const place = (p: JxlPoint): Place => ({ lon: p.coords.lon!, lat: p.coords.lat!, north: p.coords.north, east: p.coords.east, name: p.name, elevation: p.coords.elevation, height: p.coords.height });

describe('the height above the ellipsoid of a place', () => {
  // Walnut Creek: the geoid is about 32.5 m under the ellipsoid.
  const gnss = [
    point('100', 37.9063, -122.065, { height: 12.4, elevation: 44.91, source: 'WGS84' }),
    point('101', 37.9071, -122.064, { height: 14.1, elevation: 46.6, source: 'WGS84' }),
    // A bust: the middle value is kept, so this one doesn't move the separation.
    point('102', 37.9068, -122.066, { height: 113.0, elevation: 45.0, source: 'WGS84' }),
    point('200', 37.9066, -122.0655, { elevation: 45.5, source: 'Grid' }),
  ];
  const heights = heightsOf(gnss, 39.6);

  it("finds the separation of geoid and ellipsoid from the job's own points", () => {
    expect(heights.separation).toBeCloseTo(-32.5, 6);
    expect(heights.samples.length).toBe(4);
    expect(heights.samples.find((s) => s.name === '200')).toMatchObject({ h: 13, sure: true });
  });

  it('takes the best there is: measured, then elevation and separation, then the nearest point', () => {
    expect(heightAt(place(gnss[0]), heights)).toEqual({ h: 12.4, from: 'measured', rough: false });
    expect(heightAt(place(gnss[3]), heights)).toEqual({ h: 13, from: 'elevation and separation', rough: false });
    const tapped: Place = { lat: 37.90712, lon: -122.06402, ...zone3(37.90712, -122.06402) };
    expect(heightAt(tapped, heights)).toEqual({ h: 14.1, from: 'nearest', name: '101', rough: false });
  });

  it('says when an elevation had to stand in for it', () => {
    const levelled = heightsOf([point('1', 37.9, -122.06, { elevation: 45, source: 'Grid' }), point('2', 37.901, -122.06, { elevation: 47, source: 'Grid' })]);
    expect(levelled.separation).toBeUndefined();
    expect(heightAt(place(point('1', 37.9, -122.06, { elevation: 45 })), levelled)).toEqual({ h: 45, from: 'elevation', rough: true });
    expect(heightAt({ lat: 37.9009, lon: -122.06, ...zone3(37.9009, -122.06) }, levelled)).toEqual({ h: 47, from: 'nearest', name: '2', rough: true });
  });

  it("falls back on the job's project height, and then on nothing", () => {
    const tapped: Place = { lat: 37.9, lon: -122.06, ...zone3(37.9, -122.06) };
    expect(heightAt(tapped, { samples: [], project: 39.6 })).toEqual({ h: 39.6, from: 'project', rough: false });
    expect(heightAt(tapped, { samples: [] })).toBeUndefined();
    expect(heightAt(tapped, undefined)).toBeUndefined();
  });
});

describe('measuring between two places', () => {
  const a = point('A', 37.9063, -122.065, { height: 12.4, elevation: 44.9, source: 'WGS84' });
  const b = point('B', 37.9072, -122.0638, { height: 15.2, elevation: 47.7, source: 'WGS84' });
  const system = { def: ZONE3 };

  it('gives the grid bearing and distance, and ground from the combined scale factor', () => {
    const leg = measureLeg(place(a), place(b), { system, heights: heightsOf([a, b]) });
    expect(leg.on).toBe('grid');
    expect(leg.distance).toBeCloseTo(Math.hypot(b.coords.north! - a.coords.north!, b.coords.east! - a.coords.east!), 9);
    expect(leg.azimuth).toBeCloseTo((Math.atan2(leg.dEast!, leg.dNorth!) / RAD + 360) % 360, 9);
    const s = leg.scale!;
    expect(s.from).toBe('projection');
    // The projection's scale there, and the elevation factor for 13.8 m: both a little under 1.
    expect(s.grid).toBeCloseTo(lambertScale(37.90675, 38 + 26 / 60, 37 + 4 / 60), 8);
    expect(s.height).toBeCloseTo(13.8, 9);
    expect(s.elevation).toBeCloseTo(1 - 13.8 / 6_372_000, 8);
    expect(s.combined).toBeCloseTo(s.grid! * s.elevation!, 10);
    expect(leg.ground).toBeCloseTo(leg.distance / s.combined, 9);
    expect(leg.ground!).toBeGreaterThan(leg.distance);
    expect(s.ends?.map((e) => e?.from)).toEqual(['measured', 'measured']);
    // Elevations of both ends: the fall, and the slope distance from the ground distance.
    expect(leg.dElevation).toBeCloseTo(2.8, 9);
    expect(leg.slope).toBeCloseTo(Math.hypot(leg.ground!, 2.8), 9);
  });

  it('agrees with the distance on the ellipsoid raised to the mean height, as Trimble Access gives it', () => {
    const leg = measureLeg(place(a), place(b), { system, heights: heightsOf([a, b]) });
    const onEllipsoid = inverse(a.coords.lat!, a.coords.lon!, b.coords.lat!, b.coords.lon!).distance;
    const raised = onEllipsoid * (1 + 13.8 / gridScaleAt(ZONE3, undefined, a.coords.north!, a.coords.east!).radius);
    // 130 m: the two ways agree to a hundredth of a millimetre.
    expect(Math.abs(leg.ground! - raised)).toBeLessThan(1e-5);
  });

  it('weights the ends and the middle of a long line, where the factor changes along it', () => {
    const south = point('S', 37.2, -121.9, { height: 30, source: 'WGS84' });
    const north = point('N', 38.3, -121.9, { height: 30, source: 'WGS84' });
    const s = lineScale(place(south), place(north), system, heightsOf([south, north]))!;
    const at = (p: JxlPoint) => gridScaleAt(ZONE3, undefined, p.coords.north!, p.coords.east!).k;
    const mid = gridScaleAt(ZONE3, undefined, (south.coords.north! + north.coords.north!) / 2, (south.coords.east! + north.coords.east!) / 2).k;
    expect(s.grid).toBeCloseTo((at(south) + 4 * mid + at(north)) / 6, 12);
    // Over 120 km the mean of the ends alone would be 20 parts per million out.
    expect(Math.abs(s.grid! - (at(south) + at(north)) / 2)).toBeGreaterThan(1e-5);
    // The grid distance over the weighted factor is the distance on the ellipsoid, to a few millimetres in 120 km.
    const grid = Math.hypot(north.coords.north! - south.coords.north!, north.coords.east! - south.coords.east!);
    const onEllipsoid = inverse(37.2, -121.9, 38.3, -121.9).distance;
    expect(Math.abs(grid / s.grid! - onEllipsoid)).toBeLessThan(0.01);
  });

  it('borrows a height for a tap on the map, and says where from', () => {
    const tapped: Place = { lat: 37.9071, lon: -122.0639, ...zone3(37.9071, -122.0639) };
    const leg = measureLeg(place(a), tapped, { system, heights: heightsOf([a, b]) });
    expect(leg.scale?.ends?.[1]).toEqual({ h: 15.2, from: 'nearest', name: 'B', rough: false });
    expect(leg.scale?.height).toBeCloseTo(13.8, 9);
    expect(leg.dElevation).toBeUndefined();
    expect(leg.slope).toBeUndefined();
  });

  it('with no heights at all leaves the elevation factor out, and still scales by the projection', () => {
    const [p, q]: Place[] = [
      { lat: 37.9, lon: -122.06, ...zone3(37.9, -122.06) },
      { lat: 37.901, lon: -122.06, ...zone3(37.901, -122.06) },
    ];
    const leg = measureLeg(p, q, { system });
    expect(leg.scale?.elevation).toBeUndefined();
    expect(leg.scale?.height).toBeUndefined();
    expect(leg.scale?.combined).toBeCloseTo(leg.scale!.grid!, 12);
    expect(leg.ground).toBeCloseTo(leg.distance / leg.scale!.grid!, 9);
  });

  it("carries a site calibration's scale in the grid factor", () => {
    const adjustment = { originNorth: a.coords.north!, originEast: a.coords.east!, translationNorth: 0, translationEast: 0, rotation: 0, scale: 1.00003 };
    const plain = measureLeg(place(a), place(b), { system, heights: heightsOf([a, b]) }).scale!;
    const calibrated = measureLeg(place(a), place(b), { system: { def: ZONE3, adjustment }, heights: heightsOf([a, b]) }).scale!;
    expect(calibrated.calibration).toBe(1.00003);
    expect(calibrated.grid! / plain.grid!).toBeCloseTo(1.00003, 7);
    expect(plain.calibration).toBeUndefined();
  });

  it("uses the job's own factor where there is no projection, and none where there is neither", () => {
    const [p, q]: Place[] = [
      { lat: 0, lon: 0, north: 5000, east: 5000 },
      { lat: 0, lon: 0, north: 5100, east: 5100 },
    ];
    const job = measureLeg(p, q, { jobScale: { value: 0.99995, name: 'scale factor (SF in the MO record)' } });
    expect(job.azimuth).toBeCloseTo(45, 9);
    expect(job.distance).toBeCloseTo(141.4213562, 6);
    expect(job.scale).toEqual({ combined: 0.99995, from: 'job', name: 'scale factor (SF in the MO record)' });
    expect(job.ground).toBeCloseTo(141.4213562 / 0.99995, 6);
    const none = measureLeg(p, q);
    expect(none.scale).toBeUndefined();
    expect(none.ground).toBeUndefined();
    // A ground coordinate system: the grid distance is the ground distance.
    const ground = measureLeg(p, q, { ground: true, system, jobScale: { value: 0.9999, name: 'x' } });
    expect(ground.scale).toEqual({ combined: 1, from: 'ground system' });
    expect(ground.ground).toBe(ground.distance);
  });

  it('measures on the ellipsoid, from true north, where there is no grid', () => {
    const leg = measureLeg({ lat: 37.9063, lon: -122.065 }, { lat: 37.9072, lon: -122.0638 });
    expect(leg.on).toBe('ellipsoid');
    expect(leg.ground).toBeUndefined();
    expect(leg.distance).toBeGreaterThan(140);
    expect(leg.distance).toBeLessThan(150);
    expect(leg.azimuth).toBeGreaterThan(40);
    expect(leg.azimuth).toBeLessThan(50);
    // The same place twice: no distance, and no bearing to give.
    for (const same of [measureLeg({ lat: 1, lon: 1, north: 5, east: 5 }, { lat: 1, lon: 1, north: 5, east: 5 }), measureLeg({ lat: 1, lon: 1 }, { lat: 1, lon: 1 })]) {
      expect(same.distance).toBe(0);
      expect(same.azimuth).toBeUndefined();
    }
  });
});

describe('distance on the ellipsoid', () => {
  it('gives a degree of the meridian and of the equator', () => {
    // One degree of latitude from 37° to 38° N on GRS80 (the meridian arc, summed): 110,987.044 m. One of longitude on the equator: 111,319.491 m.
    expect(inverse(37, -122, 38, -122).distance).toBeCloseTo(110_987.044, 3);
    expect(inverse(37, -122, 38, -122).azimuth).toBeCloseTo(0, 9);
    expect(inverse(0, 0, 0, 1).distance).toBeCloseTo(111_319.491, 2);
    expect(inverse(0, 0, 0, 1).azimuth).toBeCloseTo(90, 9);
    expect(inverse(38, -122, 37, -122).azimuth).toBeCloseTo(180, 9);
  });
});

describe('how the ground distance was got, in words', () => {
  const a = point('A', 37.9063, -122.065, { height: 12.4, elevation: 44.9, source: 'WGS84' });
  const b = point('B', 37.9072, -122.0638, { height: 15.2, elevation: 47.7, source: 'WGS84' });
  const system = { def: ZONE3 };
  const metres = (m: number) => `${m.toFixed(1)} m`;

  it('gives the factor and its two parts, and where the height came from', () => {
    const leg = measureLeg(place(a), place(b), { system, heights: heightsOf([a, b]) });
    const s = leg.scale!;
    expect(scaleNote(leg, metres)).toBe(
      `Combined scale factor ${s.combined.toFixed(8)} = grid ${s.grid!.toFixed(8)} × elevation ${s.elevation!.toFixed(8)}, at 13.8 m above the ellipsoid (measured at both ends).`,
    );
    const tapped: Place = { lat: 37.9071, lon: -122.0639, ...zone3(37.9071, -122.0639) };
    expect(scaleNote(measureLeg(place(a), tapped, { system, heights: heightsOf([a, b]) }), metres)).toContain('(one end from its measured height, the other from the height of B, the nearest point)');
    expect(scaleNote(measureLeg(tapped, tapped, { system, heights: heightsOf([a, b]) }), metres)).toContain('(the height of B, the nearest point)');
  });

  it('says so when an elevation stands in for the height, or there is no height at all', () => {
    const bare: Place = { lat: 37.9063, lon: -122.065, ...zone3(37.9063, -122.065), elevation: 44.9 };
    const rough = scaleNote(measureLeg(bare, { ...bare, north: bare.north! + 50 }, { system }), metres);
    expect(rough).toContain("(from both ends' elevations, with no geoid separation known)");
    expect(rough).toContain('An elevation is standing in for the height above the ellipsoid');
    const none: Place = { lat: 37.9063, lon: -122.065, ...zone3(37.9063, -122.065) };
    expect(scaleNote(measureLeg(none, { ...none, north: none.north! + 50 }, { system }), metres)).toMatch(/^Scale factor 0\.9999\d{4}, the projection's alone: there are no heights here/);
  });

  it("names the job's own factor, a ground system, a calibration, and no factor", () => {
    const [p, q]: Place[] = [
      { lat: 0, lon: 0, north: 5000, east: 5000 },
      { lat: 0, lon: 0, north: 5100, east: 5100 },
    ];
    expect(scaleNote(measureLeg(p, q, { jobScale: { value: 0.99995, name: 'combined scale factor' } }), metres)).toBe(
      "Combined scale factor 0.99995000, the job's own: this grid has no projection to work one out from along the line.",
    );
    expect(scaleNote(measureLeg(p, q, { ground: true }), metres)).toBe('The job is in a ground coordinate system, so its grid distances are ground distances.');
    expect(scaleNote(measureLeg(p, q), metres)).toMatch(/^No ground distance/);
    const adjustment = { originNorth: a.coords.north!, originEast: a.coords.east!, translationNorth: 0, translationEast: 0, rotation: 0, scale: 1.00003 };
    expect(scaleNote(measureLeg(place(a), place(b), { system: { def: ZONE3, adjustment }, heights: heightsOf([a, b]) }), metres)).toContain("The grid factor includes the site calibration's scale, 1.00003000.");
    expect(scaleNote(measureLeg({ lat: 1, lon: 1 }, { lat: 1, lon: 1.001 }), metres)).toBe('');
    expect(heightNote(undefined)).toBe('');
    // One place alone: where its own height came from.
    expect(placeHeightNote(heightAt(place(a), heightsOf([a, b])))).toBe('measured');
    expect(placeHeightNote(heightAt({ lat: 0, lon: 0, north: a.coords.north! + 3, east: a.coords.east }, heightsOf([a, b])))).toBe('the height of A, the nearest point');
    expect(placeHeightNote(undefined)).toBe('');
  });
});

describe('a projection defined in feet', () => {
  it('has the same scale as the same projection in metres', () => {
    const feet = ZONE3.replace('+units=m', '+units=us-ft');
    const g = zone3(37.75, -122.1);
    expect(gridScaleAt(feet, undefined, g.north, g.east).k).toBeCloseTo(gridScaleAt(ZONE3, undefined, g.north, g.east).k, 10);
  });
});
