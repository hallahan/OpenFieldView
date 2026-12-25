// A GNSS site calibration: how a job's own grid sits on the map projection.
//
// A job on an older survey's control does not match what GNSS gives today:
// the datum has been realized again, the ground has moved, the geoid model
// was replaced. A crew measures the old control points with GNSS and Trimble
// Access fits a plane adjustment (a shift, a turn and a scale) and a vertical
// adjustment (a constant and a tilt on top of the geoid model) that carry
// GNSS positions onto the old control.
//
// The same shape describes two things here: where the old grid really is
// (the Frame a scene is built on) and what a job works out from its own
// measurements of it (the SiteCalibration written to the file). They differ
// by the errors of those measurements.
//
// The formulas are the ones OpenFieldView reads a job with (src/datum.ts and
// src/job.ts): calibration.test.ts holds the two together.
import { RAD, type Grid3 } from './geo.ts';

export interface PlaneAdjustment {
  originNorth: number;
  originEast: number;
  translationNorth: number;
  translationEast: number;
  /** Degrees. */
  rotation: number;
  scale: number;
}

export interface VerticalPlane {
  originNorth: number;
  originEast: number;
  /** Meters, added to the elevation the geoid model gives. */
  constant: number;
  /** Meters for each meter north and east of the origin. */
  slopeNorth: number;
  slopeEast: number;
}

export interface CalibrationPair {
  /** The control point, with the coordinates the job holds. */
  grid: string;
  /** The GNSS measurement of the same mark. */
  gnss: string;
  dimension: '3D' | 'Horizontal' | 'Vertical';
  /** Control less computed, meters. */
  north: number;
  east: number;
  elevation: number;
}

export interface SiteCalibration {
  horizontal: PlaneAdjustment;
  vertical: VerticalPlane;
  pairs: CalibrationPair[];
}

/** A place on the projection (with its elevation from the geoid model) on the job's grid. */
export function applyCalibration(c: Pick<SiteCalibration, 'horizontal' | 'vertical'>, p: Grid3): Grid3 {
  const a = c.horizontal;
  const [dn, de] = [p.n - a.originNorth, p.e - a.originEast];
  const [cos, sin] = [Math.cos(a.rotation * RAD), Math.sin(a.rotation * RAD)];
  const n = a.originNorth + a.translationNorth + a.scale * (dn * cos - de * sin);
  const e = a.originEast + a.translationEast + a.scale * (dn * sin + de * cos);
  const v = c.vertical;
  return { n, e, z: p.z + v.constant + v.slopeNorth * (n - v.originNorth) + v.slopeEast * (e - v.originEast) };
}

/** A place on the job's grid on the projection. */
export function removeCalibration(c: Pick<SiteCalibration, 'horizontal' | 'vertical'>, p: Grid3): Grid3 {
  const a = c.horizontal;
  const dn = (p.n - a.originNorth - a.translationNorth) / a.scale;
  const de = (p.e - a.originEast - a.translationEast) / a.scale;
  const [cos, sin] = [Math.cos(a.rotation * RAD), Math.sin(a.rotation * RAD)];
  const v = c.vertical;
  return {
    n: a.originNorth + dn * cos + de * sin,
    e: a.originEast - dn * sin + de * cos,
    z: p.z - v.constant - v.slopeNorth * (p.n - v.originNorth) - v.slopeEast * (p.e - v.originEast),
  };
}

/** Where a grid really is: the truth a scene is built on, and what a calibration tries to find. */
export interface Frame {
  /** A place on the job's grid, on the projection. */
  toProjection(p: Grid3): Grid3;
  fromProjection(p: Grid3): Grid3;
}

export function frameOf(c: Pick<SiteCalibration, 'horizontal' | 'vertical'>): Frame {
  return { toProjection: (p) => removeCalibration(c, p), fromProjection: (p) => applyCalibration(c, p) };
}

/**
 * The calibration that best carries GNSS positions onto control, by least
 * squares: a shift, turn and scale about the middle of the GNSS points, then
 * a constant and tilt for the elevations left over.
 */
export function fitCalibration(pairs: { grid: string; gnss: string; dimension?: CalibrationPair['dimension']; control: Grid3; measured: Grid3 }[]): SiteCalibration {
  const flat = pairs.filter((p) => p.dimension !== 'Vertical');
  const tall = pairs.filter((p) => p.dimension !== 'Horizontal');
  if (flat.length < 2) throw new Error('A calibration needs two horizontal pairs or more');
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const [on, oe] = [mean(flat.map((p) => p.measured.n)), mean(flat.map((p) => p.measured.e))];
  const [cn, ce] = [mean(flat.map((p) => p.control.n)), mean(flat.map((p) => p.control.e))];
  let [a, b, d] = [0, 0, 0];
  for (const p of flat) {
    const [dn, de] = [p.measured.n - on, p.measured.e - oe];
    const [ln, le] = [p.control.n - cn, p.control.e - ce];
    a += dn * ln + de * le;
    b += dn * le - de * ln;
    d += dn * dn + de * de;
  }
  const horizontal: PlaneAdjustment = { originNorth: on, originEast: oe, translationNorth: cn - on, translationEast: ce - oe, rotation: Math.atan2(b, a) / RAD, scale: Math.hypot(a, b) / d };

  const level: VerticalPlane = { originNorth: 0, originEast: 0, constant: 0, slopeNorth: 0, slopeEast: 0 };
  const onGrid = (p: Grid3) => applyCalibration({ horizontal, vertical: level }, p);
  const vertical: VerticalPlane = { ...level };
  if (tall.length) {
    const at = tall.map((p) => ({ g: onGrid(p.measured), dz: p.control.z - p.measured.z }));
    vertical.originNorth = mean(at.map((x) => x.g.n));
    vertical.originEast = mean(at.map((x) => x.g.e));
    vertical.constant = mean(at.map((x) => x.dz));
    // One point gives a constant; a tilt needs three that are not in a line.
    if (tall.length >= 3) {
      let [snn, see, sne, snz, sez] = [0, 0, 0, 0, 0];
      for (const x of at) {
        const [dn, de, dz] = [x.g.n - vertical.originNorth, x.g.e - vertical.originEast, x.dz - vertical.constant];
        snn += dn * dn;
        see += de * de;
        sne += dn * de;
        snz += dn * dz;
        sez += de * dz;
      }
      const det = snn * see - sne * sne;
      if (Math.abs(det) > 1e-6 * snn * see) {
        vertical.slopeNorth = (snz * see - sez * sne) / det;
        vertical.slopeEast = (sez * snn - snz * sne) / det;
      }
    }
  }
  const out: SiteCalibration = { horizontal, vertical, pairs: [] };
  out.pairs = pairs.map((p) => {
    const g = applyCalibration(out, p.measured);
    const dimension = p.dimension ?? '3D';
    return { grid: p.grid, gnss: p.gnss, dimension, north: dimension === 'Vertical' ? 0 : p.control.n - g.n, east: dimension === 'Vertical' ? 0 : p.control.e - g.e, elevation: dimension === 'Horizontal' ? 0 : p.control.z - g.z };
  });
  return out;
}
