// Measuring between two places: a bearing the way a surveyor writes it, the
// distance on the grid, and the distance on the ground.
//
// Ground is grid ÷ the combined scale factor, and the factor is worked out
// for the line itself, not taken from the job as one number:
//
//   combined scale factor = grid scale factor × elevation factor
//
// - The grid scale factor is the projection's own scale at a place
//   (projection.ts gridScaleAt), times the scale of a site calibration.
// - The elevation factor is R / (R + h): R the ellipsoid's mean radius at the
//   place, h the height above the ellipsoid (not the elevation).
// - Along a line the factor changes, so the line takes the factors at its two
//   ends and its middle, weighted 1 : 4 : 1 (Simpson's rule), as the State
//   Plane manuals give for long lines. On a short line it is the mean.
//
// The height h is the one thing a tap on the map doesn't have. heightAt()
// finds the best there is: the point's own measured ellipsoid height; else
// its elevation plus the separation of geoid and ellipsoid, which the job's
// own GNSS points give (each has both heights); else the height of the
// nearest point; else the job's project height. A meter of height is 0.16
// parts per million, so across a site any of these is closer than the
// distance can be read.

import type { PlaneAdjustment } from './datum';
import type { JxlPoint } from './jxl';
import { gridScaleAt } from './projection';

const RAD = Math.PI / 180;

export interface Place {
  /** Where it is on the map. */
  lon: number;
  lat: number;
  /** On the grid, in meters, where there is a grid. */
  north?: number;
  east?: number;
  /** A survey point's name, when the place is one. */
  name?: string;
  elevation?: number;
  /** Height above the ellipsoid, when the point was measured with one. */
  height?: number;
}

/** The projection the grid is in. */
export interface GridSystem {
  def: string;
  adjustment?: PlaneAdjustment;
}

export interface HeightSample {
  north: number;
  east: number;
  h: number;
  name: string;
  /** Measured above the ellipsoid, or an elevation with the job's separation: not a bare elevation. */
  sure: boolean;
}

/** What a job knows of heights above the ellipsoid. */
export interface Heights {
  /** Ellipsoid height minus elevation, from the job's points that have both. */
  separation?: number;
  samples: HeightSample[];
  /** The height the job gives for the project as a whole. */
  project?: number;
}

export type HeightFrom = 'measured' | 'elevation and separation' | 'elevation' | 'nearest' | 'project';

export interface FoundHeight {
  h: number;
  from: HeightFrom;
  /** The point it was borrowed from. */
  name?: string;
  /** A bare elevation stood in for the ellipsoid height somewhere on the way. */
  rough: boolean;
}

/** A latitude, longitude and ellipsoid height from the field, not worked out from the grid or placed by hand. */
function surveyed(c: JxlPoint['coords']): boolean {
  return c.height !== undefined && (c.source === 'WGS84' || c.source === 'ECEF');
}

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** What a job's points say of heights above the ellipsoid. */
export function heightsOf(points: JxlPoint[], project?: number): Heights {
  const live = points.filter((p) => !p.deleted);
  // The middle one, so a point with a wrong antenna height doesn't move it.
  const separation = median(live.filter((p) => surveyed(p.coords) && p.coords.elevation !== undefined).map((p) => p.coords.height! - p.coords.elevation!));
  const samples: HeightSample[] = [];
  for (const p of live) {
    const c = p.coords;
    if (c.north === undefined || c.east === undefined) continue;
    if (surveyed(c)) samples.push({ north: c.north, east: c.east, h: c.height!, name: p.name, sure: true });
    else if (c.elevation !== undefined) samples.push({ north: c.north, east: c.east, h: c.elevation + (separation ?? 0), name: p.name, sure: separation !== undefined });
  }
  return { separation, samples, project };
}

/** The best height above the ellipsoid there is for a place. */
export function heightAt(place: Place, heights: Heights | undefined): FoundHeight | undefined {
  if (place.height !== undefined) return { h: place.height, from: 'measured', rough: false };
  if (place.elevation !== undefined) {
    const known = heights?.separation !== undefined;
    return { h: place.elevation + (heights?.separation ?? 0), from: known ? 'elevation and separation' : 'elevation', rough: !known };
  }
  if (!heights) return undefined;
  if (place.north !== undefined && place.east !== undefined && heights.samples.length) {
    let best = heights.samples[0];
    let least = Infinity;
    for (const s of heights.samples) {
      const d = (s.north - place.north) ** 2 + (s.east - place.east) ** 2;
      if (d < least) [best, least] = [s, d];
    }
    return { h: best.h, from: 'nearest', name: best.name, rough: !best.sure };
  }
  if (heights.project !== undefined) return { h: heights.project, from: 'project', rough: false };
  return undefined;
}

export interface LineScale {
  /** Grid distance ÷ ground distance along the line. */
  combined: number;
  /** Where it came from: worked out from the projection and heights, the job's own one number, or a ground coordinate system. */
  from: 'projection' | 'job' | 'ground system';
  /** The projection's scale along the line, with a site calibration's. */
  grid?: number;
  /** R / (R + h) along the line. */
  elevation?: number;
  /** The height above the ellipsoid it used: the mean of the two ends'. */
  height?: number;
  /** How the height of each end was found. */
  ends?: [FoundHeight | undefined, FoundHeight | undefined];
  /** The site calibration's own scale, when it isn't 1. */
  calibration?: number;
  /** What the job calls its factor. */
  name?: string;
}

export interface Leg {
  /** `grid`: on the job's grid. `ellipsoid`: between map positions, where there is no grid. */
  on: 'grid' | 'ellipsoid';
  /** Horizontal, in meters. */
  distance: number;
  /** Clockwise from grid north, or from true north on the ellipsoid, in degrees. Missing for no distance. */
  azimuth?: number;
  ground?: number;
  scale?: LineScale;
  dNorth?: number;
  dEast?: number;
  /** Between two points with elevations. */
  dElevation?: number;
  /** Along the slope between them, from the ground distance. */
  slope?: number;
}

export interface MeasureOptions {
  system?: GridSystem;
  heights?: Heights;
  /** The job's own factor, for a job with no projection to work one out from. */
  jobScale?: { value: number; name: string };
  /** The job's coordinates are ground already. */
  ground?: boolean;
}

/** One place's factors. */
function factorsAt(system: GridSystem, north: number, east: number, h: number) {
  const { k, radius } = gridScaleAt(system.def, system.adjustment, north, east);
  const grid = k * (system.adjustment?.scale ?? 1);
  const elevation = radius / (radius + h);
  return { grid, elevation, combined: grid * elevation };
}

const simpson = (a: number, mid: number, b: number) => (a + 4 * mid + b) / 6;

/** The combined scale factor along a line on the grid, from the projection and the best heights there are. */
export function lineScale(a: Place, b: Place, system: GridSystem, heights?: Heights): LineScale | undefined {
  if (a.north === undefined || a.east === undefined || b.north === undefined || b.east === undefined) return undefined;
  const ends: [FoundHeight | undefined, FoundHeight | undefined] = [heightAt(a, heights), heightAt(b, heights)];
  // One end with no height takes the other's; with none at all the elevation factor is left at 1.
  const ha = ends[0]?.h ?? ends[1]?.h;
  const hb = ends[1]?.h ?? ends[0]?.h;
  try {
    const at = [
      factorsAt(system, a.north, a.east, ha ?? 0),
      factorsAt(system, (a.north + b.north) / 2, (a.east + b.east) / 2, ((ha ?? 0) + (hb ?? 0)) / 2),
      factorsAt(system, b.north, b.east, hb ?? 0),
    ];
    if (!at.every((f) => Number.isFinite(f.combined) && f.combined > 0.9 && f.combined < 1.1)) return undefined;
    const calibration = system.adjustment?.scale;
    return {
      combined: simpson(at[0].combined, at[1].combined, at[2].combined),
      from: 'projection',
      grid: simpson(at[0].grid, at[1].grid, at[2].grid),
      elevation: ha === undefined ? undefined : simpson(at[0].elevation, at[1].elevation, at[2].elevation),
      height: ha === undefined ? undefined : (ha + hb!) / 2,
      ends,
      calibration: calibration !== undefined && Math.abs(calibration - 1) > 1e-12 ? calibration : undefined,
    };
  } catch {
    // A definition proj4 can't use: no factor, and so no ground distance.
    return undefined;
  }
}

/** The bearing and distances from one place to the next. */
export function measureLeg(a: Place, b: Place, options: MeasureOptions = {}): Leg {
  const onGrid = a.north !== undefined && a.east !== undefined && b.north !== undefined && b.east !== undefined;
  if (!onGrid) {
    const g = inverse(a.lat, a.lon, b.lat, b.lon);
    return { on: 'ellipsoid', distance: g.distance, azimuth: g.distance > 0 ? g.azimuth : undefined };
  }
  const dNorth = b.north! - a.north!;
  const dEast = b.east! - a.east!;
  const distance = Math.hypot(dNorth, dEast);
  const leg: Leg = { on: 'grid', distance, dNorth, dEast };
  if (distance > 0) leg.azimuth = ((Math.atan2(dEast, dNorth) / RAD) % 360 + 360) % 360;
  if (options.ground) leg.scale = { combined: 1, from: 'ground system' };
  else if (options.system) leg.scale = lineScale(a, b, options.system, options.heights);
  if (!leg.scale && !options.ground && options.jobScale) leg.scale = { combined: options.jobScale.value, from: 'job', name: options.jobScale.name };
  if (leg.scale) leg.ground = distance / leg.scale.combined;
  if (a.elevation !== undefined && b.elevation !== undefined) {
    leg.dElevation = b.elevation - a.elevation;
    leg.slope = Math.hypot(leg.ground ?? distance, leg.dElevation);
  }
  return leg;
}

/**
 * A bearing as a surveyor writes it, from an azimuth clockwise from north:
 * 284.80258 → N 75°11'51" W. Rounded before the quadrant is chosen, so a
 * line a hair off east is N 90°00'00" E and never N 89°59'60" E.
 */
export function quadrantBearing(azimuth: number, places = 0): string {
  const unit = 10 ** places;
  const turn = 360 * 3600 * unit;
  const total = ((Math.round(azimuth * 3600 * unit) % turn) + turn) % turn;
  const quarter = 90 * 3600 * unit;
  const quadrant = Math.floor(total / quarter);
  const within = total - quadrant * quarter;
  // From north in the first and last quadrants, from south in the middle two.
  const angle = quadrant === 0 || quadrant === 2 ? within : quarter - within;
  // Due east is N 90° E, as it is usually written, and due west N 90° W; due south is S 0° W.
  const ns = quadrant === 0 || quadrant === 3 || (quadrant === 1 && within === 0) ? 'N' : 'S';
  const ew = quadrant < 2 ? 'E' : 'W';
  const d = Math.floor(angle / (3600 * unit));
  const m = Math.floor((angle - d * 3600 * unit) / (60 * unit));
  const s = (angle - d * 3600 * unit - m * 60 * unit) / unit;
  return `${ns} ${String(d).padStart(2, '0')}°${String(m).padStart(2, '0')}'${s.toFixed(places).padStart(places ? places + 3 : 2, '0')}" ${ew}`;
}

/**
 * Distance and forward azimuth between two positions on the GRS80 ellipsoid
 * (Vincenty's inverse), for measuring where there is no grid.
 */
export function inverse(lat1: number, lon1: number, lat2: number, lon2: number): { distance: number; azimuth: number } {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const b = a * (1 - f);
  const L = (lon2 - lon1) * RAD;
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * RAD));
  const U2 = Math.atan((1 - f) * Math.tan(lat2 * RAD));
  const [sinU1, cosU1, sinU2, cosU2] = [Math.sin(U1), Math.cos(U1), Math.sin(U2), Math.cos(U2)];
  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 1;
  let sigma = 0;
  let cos2Alpha = 1;
  let cos2SigmaM = 0;
  for (let i = 0; i < 100; i++) {
    const [sinL, cosL] = [Math.sin(lambda), Math.cos(lambda)];
    sinSigma = Math.hypot(cosU2 * sinL, cosU1 * sinU2 - sinU1 * cosU2 * cosL);
    if (sinSigma === 0) return { distance: 0, azimuth: 0 };
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinL) / sinSigma;
    cos2Alpha = 1 - sinAlpha ** 2;
    cos2SigmaM = cos2Alpha ? cosSigma - (2 * sinU1 * sinU2) / cos2Alpha : 0;
    const C = (f / 16) * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha));
    const next = L + (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
    const moved = Math.abs(next - lambda);
    lambda = next;
    if (moved < 1e-13) break;
  }
  const u2 = (cos2Alpha * (a * a - b * b)) / (b * b);
  const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dSigma =
    B * sinSigma * (cos2SigmaM + (B / 4) * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
  const azimuth = Math.atan2(cosU2 * Math.sin(lambda), cosU1 * sinU2 - sinU1 * cosU2 * Math.cos(lambda)) / RAD;
  return { distance: b * A * (sigma - dSigma), azimuth: (azimuth + 360) % 360 };
}

// ---------------------------------------------------------------- in words

/** A factor to the eight places a controller shows. */
export const factor = (v: number) => v.toFixed(8);

function heightSource(f: FoundHeight): string {
  switch (f.from) {
    case 'measured':
      return 'its measured height';
    case 'elevation and separation':
      return "its elevation and the job's geoid separation";
    case 'elevation':
      return 'its elevation, with no geoid separation known';
    case 'nearest':
      return `the height of ${f.name ?? 'the nearest point'}, the nearest point`;
    case 'project':
      return "the job's project height";
  }
}

/** Where one place's height came from: "measured", "the height of 105, the nearest point"… */
export function placeHeightNote(found: FoundHeight | undefined): string {
  if (!found) return '';
  return found.from === 'measured' ? 'measured' : heightSource(found);
}

/** Where the height under a line's elevation factor came from: "measured at both ends", "the height of 105, the nearest point"… */
export function heightNote(ends: LineScale['ends']): string {
  const [a, b] = ends ?? [];
  if (!a && !b) return '';
  if (a && b && a.from === b.from && a.name === b.name) {
    switch (a.from) {
      case 'measured':
        return 'measured at both ends';
      case 'elevation and separation':
        return "from both ends' elevations and the job's geoid separation";
      case 'elevation':
        return "from both ends' elevations, with no geoid separation known";
      case 'nearest':
        return `the height of ${a.name ?? 'the nearest point'}, the nearest point`;
      case 'project':
        return "the job's project height";
    }
  }
  // One end with no height of its own takes the other's.
  if (!a || !b) return `from one end: ${heightSource((a ?? b)!)}`;
  return `one end from ${heightSource(a)}, the other from ${heightSource(b)}`;
}

/**
 * How the ground distance was got, in a sentence or two. `length` writes a
 * height in the unit the page shows.
 */
export function scaleNote(leg: Leg, length: (meters: number) => string): string {
  if (leg.on === 'ellipsoid') return '';
  const s = leg.scale;
  if (!s) return "No ground distance: this grid has no projection to work a scale factor out from, and the job doesn't give one.";
  if (s.from === 'ground system') return 'The job is in a ground coordinate system, so its grid distances are ground distances.';
  if (s.from === 'job') return `Combined scale factor ${factor(s.combined)}, the job's own${s.name && s.name !== 'combined scale factor' ? ` (${s.name})` : ''}: this grid has no projection to work one out from along the line.`;
  const calibration = s.calibration !== undefined ? ` The grid factor includes the site calibration's scale, ${factor(s.calibration)}.` : '';
  if (s.elevation === undefined || s.height === undefined) {
    return `Scale factor ${factor(s.combined)}, the projection's alone: there are no heights here for the elevation factor, so this is the distance on the ellipsoid.${calibration}`;
  }
  const rough = s.ends?.some((e) => e?.rough) ? ' An elevation is standing in for the height above the ellipsoid, which can be a few parts in a million out.' : '';
  return `Combined scale factor ${factor(s.combined)} = grid ${factor(s.grid!)} × elevation ${factor(s.elevation)}, at ${length(s.height)} above the ellipsoid (${heightNote(s.ends)}).${calibration}${rough}`;
}
