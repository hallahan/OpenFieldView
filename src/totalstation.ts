// Reduce total station observations in a JobXML FieldBook to grid coordinates.
//
// Trimble normally writes the reduced coordinates of every point to the
// <Reductions> section, and those are preferred. This is the fallback for
// files without it, and what a JOB file's shots go through, since a JOB stores
// the readings only. It follows what Trimble Access does, checked against a
// traverse of 540 shots to 0.1 mm when the ellipsoid height is known:
//
// - the slope distance is the EDM distance plus the prism constant, scaled by
//   the setup's atmospheric correction (ppm);
// - the zenith angle is opened by the setup's refraction coefficient, and the
//   earth is taken as curved, unless the setup turns those off;
// - a reading on one face is turned from the backsight reading on that same
//   face, and a mean turned angle from the backsight itself;
// - the horizontal distance is level with the prism, so it is brought to the
//   grid with the combined scale factor at the prism's height, half way along
//   the line.
//
// The ellipsoid height of a setup known only by its elevation needs the geoid
// model, which `scaleAt` brings in (parseJxl's `geoid`). Without it the
// elevation stands in: about 5 parts per million of the distance where the
// geoid is 30 m from the ellipsoid.

import type { RecordIndex } from './properties';
import { child, num, text_ } from './xml';

export interface Grid {
  north: number;
  east: number;
  elevation?: number;
  /** Ellipsoid height, for a point measured by GNSS. */
  height?: number;
}

export interface TsContext {
  /** The FieldBook's records, to follow a shot to its setup, backsight and target. */
  records: RecordIndex;
  /** Grid position of each point name: the Reductions point, else the latest record in file order. */
  gridByName: Map<string, Grid>;
  /** Ground to grid scale at a grid position and height (1 when left out). */
  scaleAt?: (at: Grid) => number;
}

const RAD = Math.PI / 180;
/** Mean radius of the earth, in meters, for the curvature of a line of sight. */
const EARTH_RADIUS = 6_371_000;

/**
 * Grid position of a total station shot, or {} when it can't be reduced. The
 * shot is a single circle reading, or a mean turned angle: the average of a
 * point's rounds, with its horizontal angle turned from the backsight.
 */
export function reduceTotalStation(record: Element, ctx: TsContext): Partial<Grid> & { reduced?: true } {
  const circle = child(record, 'Circle');
  const mean = circle ? undefined : child(record, 'MTA');
  const reading = circle ?? mean;
  if (!reading) return {};
  const ha = num(reading, 'HorizontalCircle');
  const va = num(reading, 'VerticalCircle');
  const edm = num(reading, 'EDMDistance');
  if (ha === undefined || edm === undefined) return {};

  const station = ctx.records.get('StationRecord', text_(record, 'StationID'));
  if (!station) return {};
  const from = ctx.gridByName.get(text_(station, 'StationName'));
  if (!from) return {};
  const backBearing = ctx.records.get('BackBearingRecord', text_(record, 'BackBearingID'));
  if (!backBearing) return {};

  // On face 2 the telescope is plunged: the vertical circle reads 360° less
  // the zenith angle, and the horizontal circle half a turn round.
  const face2 = va !== undefined && va > 180;
  const azimuth = mean ? turnedFromBacksight(ha, backBearing, from, ctx) : azimuthOf(ha, face2, backBearing, from, ctx);
  if (azimuth === undefined) return {};
  // Default to level if the vertical circle is missing.
  let zenith = (va === undefined ? 90 : face2 ? 360 - va : va) * RAD;

  const atmosphere = ctx.records.get('AtmosphereRecord', text_(station, 'AtmosphereID'));
  const ppm = atmosphere && text_(atmosphere, 'ApplyPPMToRawDistances') !== 'false' ? (num(atmosphere, 'PPM') ?? 0) : 0;
  const curved = !!atmosphere && text_(atmosphere, 'ApplyEarthCurvatureCorrection') !== 'false';
  const refraction = curved && text_(atmosphere, 'ApplyRefractionCorrection') !== 'false' ? (num(atmosphere, 'RefractionCoefficient') ?? 0) : 0;

  // The EDM distance doesn't include the prism constant.
  const target = ctx.records.get('TargetRecord', text_(record, 'TargetID'));
  const slope = (edm + ((target && num(target, 'PrismConstant')) ?? 0)) * (1 + ppm * 1e-6);
  // Refraction bends the line of sight down toward the earth, so the target
  // is seen a little higher than it is.
  zenith += (refraction * slope * Math.sin(zenith)) / (2 * EARTH_RADIUS);
  /** Horizontal distance, level with the prism. */
  const level = slope * Math.sin(zenith);
  /** How far the prism is above the instrument: the earth curves away under the line. */
  const rise = slope * Math.cos(zenith) + (curved ? (level * level) / (2 * EARTH_RADIUS) : 0);

  const hi = num(station, 'TheodoliteHeight') ?? 0;
  const base = from.height ?? from.elevation;
  const stationScale = num(station, 'ScaleFactor') ?? 1;
  const end = (scale: number) => {
    const hd = level * stationScale * scale;
    return { north: from.north + hd * Math.cos(azimuth * RAD), east: from.east + hd * Math.sin(azimuth * RAD) };
  };
  let out = end(ctx.scaleAt?.(from) ?? 1);
  if (ctx.scaleAt) {
    const prism = base === undefined ? undefined : base + hi + rise;
    // The prism's height is above the ellipsoid if the setup's is, else an elevation, for scaleAt to turn into one.
    const half = { north: (from.north + out.north) / 2, east: (from.east + out.east) / 2 };
    out = end(ctx.scaleAt(from.height !== undefined ? { ...half, height: prism } : { ...half, elevation: prism }));
  }

  const ht = target ? (num(target, 'TargetHeight') ?? 0) : 0;
  const elevation = from.elevation !== undefined && va !== undefined ? from.elevation + hi + rise - ht : undefined;
  return { ...out, ...(elevation !== undefined && { elevation }), reduced: true };
}

/** A setup's circle readings to its backsight on each face, in degrees. */
function backsightReadings(bb: Element): { face1?: number; face2?: number; mean?: number } {
  const face1 = num(bb, 'Face1HorizontalCircle') ?? num(bb, 'HorizontalCircle');
  const face2 = num(bb, 'Face2HorizontalCircle');
  if (face1 === undefined) return { face2, mean: face2 === undefined ? undefined : wrap(face2 - 180) };
  if (face2 === undefined) return { face1, mean: face1 };
  // Half the way from the face 1 reading to the face 2 one, the short way around.
  return { face1, face2, mean: wrap(face1 + (((face2 - 180 - face1 + 540) % 360) - 180) / 2) };
}

/** Grid azimuth from a setup to its backsight, in degrees. */
function backsightAzimuth(bb: Element, station: Grid, ctx: TsContext): number | undefined {
  const { mean } = backsightReadings(bb);
  // What Trimble worked out, when the file has it.
  const stored = num(bb, 'OrientationCorrection');
  if (stored !== undefined && mean !== undefined) return wrap(mean + stored);
  const bs = ctx.gridByName.get(text_(bb, 'BackSight'));
  if (bs && (bs.north !== station.north || bs.east !== station.east)) {
    return wrap(Math.atan2(bs.east - station.east, bs.north - station.north) / RAD);
  }
  // A backsight without coordinates: the azimuth to it was keyed in and set
  // on the circle.
  return mean;
}

/** Grid azimuth of a circle reading, in degrees. */
function azimuthOf(ha: number, face2: boolean, bb: Element, station: Grid, ctx: TsContext): number | undefined {
  const { face1, face2: plunged } = backsightReadings(bb);
  const azimuth = backsightAzimuth(bb, station, ctx);
  // Turned from the backsight as read on the same face, which takes the
  // instrument's collimation error out of the angle.
  const zero = face2 ? (plunged ?? (face1 === undefined ? undefined : face1 + 180)) : (face1 ?? (plunged === undefined ? undefined : plunged - 180));
  if (zero !== undefined && azimuth !== undefined) return wrap(azimuth + ha - zero);
  const stored = num(bb, 'OrientationCorrection');
  return stored === undefined ? undefined : wrap(ha + stored - (face2 ? 180 : 0));
}

/** Grid azimuth of a mean turned angle, which is turned from the backsight. */
function turnedFromBacksight(angle: number, bb: Element, station: Grid, ctx: TsContext): number | undefined {
  const azimuth = backsightAzimuth(bb, station, ctx);
  return azimuth === undefined ? undefined : wrap(azimuth + angle);
}

/** Degrees in [0, 360). */
function wrap(degrees: number): number {
  const t = degrees % 360;
  return t < 0 ? t + 360 : t;
}
