// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyPlaneAdjustment } from '../../src/datum';
import { parseJxl } from '../../src/jxl';
import { projectGrid } from '../../src/projection';
import { applyCalibration, fitCalibration, frameOf, removeCalibration, type SiteCalibration } from './calibration.ts';
import { ZONES, toGeo, toGrid, type Grid3 } from './geo.ts';
import { Job, RECEIVERS } from './job.ts';
import { Rng } from './rng.ts';

// A made-up older grid near Palmer, Alaska: a quarter meter off the projection, turned two seconds,
// three parts in a million long, and 0.18 m low with a little tilt.
const ORIGIN = toGrid(ZONES.ak4, 61.6, -149.1);
const truth: Pick<SiteCalibration, 'horizontal' | 'vertical'> = {
  horizontal: { originNorth: ORIGIN.n, originEast: ORIGIN.e, translationNorth: 0.214, translationEast: -0.127, rotation: 2 / 3600, scale: 1.000003 },
  vertical: { originNorth: ORIGIN.n, originEast: ORIGIN.e, constant: -0.18, slopeNorth: 12e-6, slopeEast: -7e-6 },
};
const frame = frameOf(truth);
// Four marks around a site, where they really are on the projection.
const marks: Record<string, Grid3> = {
  '1': { n: ORIGIN.n + 180, e: ORIGIN.e - 210, z: 71.2 },
  '2': { n: ORIGIN.n + 160, e: ORIGIN.e + 190, z: 74.9 },
  '3': { n: ORIGIN.n - 200, e: ORIGIN.e + 170, z: 69.3 },
  '4': { n: ORIGIN.n - 170, e: ORIGIN.e - 220, z: 68.0 },
};

describe('a site calibration', () => {
  it('goes there and back', () => {
    const p = { n: ORIGIN.n + 321, e: ORIGIN.e - 123, z: 70 };
    const back = removeCalibration(truth, applyCalibration(truth, p));
    expect(Math.hypot(back.n - p.n, back.e - p.e, back.z - p.z)).toBeLessThan(1e-9);
  });

  it('puts a place where the app puts it', () => {
    const p = { n: ORIGIN.n + 321, e: ORIGIN.e - 123, z: 70 };
    const ours = applyCalibration(truth, p);
    const [north, east] = applyPlaneAdjustment(truth.horizontal, p.n, p.e);
    expect(Math.hypot(ours.n - north, ours.e - east)).toBeLessThan(1e-9);
  });

  it('is found again from control measured without error', () => {
    const fit = fitCalibration(Object.entries(marks).map(([name, m]) => ({ grid: name, gnss: `${name}G`, control: frame.fromProjection(m), measured: m })));
    for (const p of fit.pairs) expect(Math.hypot(p.north, p.east, p.elevation)).toBeLessThan(1e-6);
    const far = { n: ORIGIN.n + 400, e: ORIGIN.e + 400, z: 80 };
    const [a, b] = [applyCalibration(fit, far), applyCalibration(truth, far)];
    expect(Math.hypot(a.n - b.n, a.e - b.e, a.z - b.z)).toBeLessThan(1e-5);
    expect(fit.horizontal.scale).toBeCloseTo(1.000003, 8);
    expect(fit.horizontal.rotation * 3600).toBeCloseTo(2, 3);
  });
});

describe('a job with a site calibration', () => {
  const rng = new Rng('calibration test');
  // The older survey's values for the marks: where they are on its grid, less what that survey was out by.
  const published = Object.fromEntries(Object.entries(marks).map(([name, m]) => [name, { ...frame.fromProjection(m), n: frame.fromProjection(m).n + rng.normal(0, 0.006), e: frame.fromProjection(m).e + rng.normal(0, 0.006) }]));
  const geoidN = () => 9.2;
  const job = new Job({ name: 'CAL TEST', zone: ZONES.ak4, project: 'TEST', created: '2026-09-14T15:00:00', controllerSerial: 'TEST', projectHeight: 70, geoidN, rng: rng.fork('job'), frame });
  job.open('2026-09-15T08:00:00');
  for (const [name, p] of Object.entries(published)) job.keyIn({ name, code: 'CP', pos: p });
  // The base, where it really is on the older grid.
  const baseAt = frame.fromProjection({ n: ORIGIN.n + 20, e: ORIGIN.e + 40, z: 72 });
  job.keyInGlobal({ name: '100', code: 'CP', pos: baseAt });
  job.planCalibration(Object.entries(marks).map(([name, m]) => ({ grid: name, gnss: `${name}G`, truth: frame.fromProjection(m) })));
  job.startBaseRtk({ rover: RECEIVERS.r12i('0000R00001'), base: RECEIVERS.r12('0000R00002'), basePoint: '100', baseHeight: 1.6 });
  for (const name of Object.keys(marks)) {
    job.wait(400);
    job.rtk({ name: `${name}G`, code: 'CP', pos: frame.fromProjection(marks[name]), kind: 'observed', measured: job.plannedShot(`${name}G`) });
  }
  job.wait(60);
  const cal = job.calibrate();
  // A shot after it, somewhere else on the site.
  const spot = frame.fromProjection({ n: ORIGIN.n - 60, e: ORIGIN.e + 15, z: 70.5 });
  job.wait(300);
  const shot = job.rtk({ name: '1000', code: 'GND', pos: spot });
  const doc = parseJxl(job.toJxl());

  it('is read by the app with the adjustment the job computed', () => {
    const read = doc.calibration!;
    expect(read.horizontalType).toBe('PlaneAdjustment');
    expect(read.horizontal!.scale).toBeCloseTo(cal.horizontal.scale, 12);
    expect(read.horizontal!.rotation).toBeCloseTo(cal.horizontal.rotation, 12);
    expect(read.vertical!.type).toBe('GeoidModelAndInclinedPlane');
    expect(read.vertical!.constant).toBeCloseTo(cal.vertical.constant, 9);
    // The base is named twice: once when the controller starts it, once when the rover hears it.
    expect([...new Set(read.bases.map((b) => b.base))]).toEqual(['100']);
    expect(read.bases.reduce((n, b) => n + b.points, 0)).toBe(5);
  });

  it('has each pair with the residual the points show', () => {
    const read = doc.calibration!;
    expect(read.pairs.map((p) => `${p.gridPoint}=${p.gnssPoint}`)).toEqual(['1=1G', '2=2G', '3=3G', '4=4G']);
    for (const pair of read.pairs) {
      expect(pair.residualSource).toBe('File');
      const control = doc.points.find((p) => p.name === pair.gridPoint)!.coords;
      const gnss = doc.points.find((p) => p.name === pair.gnssPoint)!.coords;
      expect(pair.residual!.north).toBeCloseTo(control.north! - gnss.north!, 6);
      expect(pair.residual!.east).toBeCloseTo(control.east! - gnss.east!, 6);
      expect(pair.residual!.elevation).toBeCloseTo(control.elevation! - gnss.elevation!, 6);
      // Old control and three minutes of GNSS: a centimeter or two, not a decimeter.
      expect(pair.residual!.horizontal).toBeLessThan(0.03);
      expect(Math.abs(pair.residual!.elevation!)).toBeLessThan(0.04);
    }
  });

  it('holds a shot within its own error of where the scene has it', () => {
    expect(Math.hypot(shot.n - spot.n, shot.e - spot.e)).toBeLessThan(0.06);
    expect(Math.abs(shot.z - spot.z)).toBeLessThan(0.1);
  });

  it('is drawn by the app where the marks really are', () => {
    // A keyed-in control point has grid coordinates only: the app takes the calibration off and un-projects.
    const control = doc.points.filter((p) => ['1', '2', '3', '4'].includes(p.name));
    expect(doc.crs.adjustment).toBeDefined();
    projectGrid(control, doc.crs.projection!.proj4, doc.crs.adjustment);
    for (const p of control) {
      const real = toGeo(ZONES.ak4, marks[p.name].n, marks[p.name].e);
      const off = Math.hypot((p.coords.lat! - real.lat) * 111_400, (p.coords.lon! - real.lon) * 111_320 * Math.cos((real.lat * Math.PI) / 180));
      expect(off).toBeLessThan(0.03);
    }
  });
});
