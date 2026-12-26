// State Route 9 at Big Basin Way (State Route 236), Boulder Creek, California:
// a topographic survey of a downtown intersection for new curb ramps, the
// staking of the ramps, and the check of them once they are built. A state
// control disk at the south-west corner is in the way of the work: it is
// tied out before the concrete is cut and set again afterward.
//
// The place is real. Curbs, walks, crosswalks, buildings and trees are where
// Santa Cruz County's 2025 aerial photo shows them. The two state control
// marks and the highway centerline are those of Corner Record 779, Santa
// Cruz County, at the coordinates that record gives. Everything measured is
// made up, and so are the ramp design and its construction: nothing here says
// such work is planned or was done.

import { writeFileSync } from 'node:fs';
import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, azimuth, bearing, dist, polar, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint } from '../lib/job.ts';
import { levelRun } from '../lib/level.ts';
import { along, clip, lengthOf, offset, part, project, shotStations, side, spline, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { curbReturn, makeCurb, streetGround, type Curb } from '../lib/street.ts';

type Pair = [number, number];

const usft = (m: number, places = 3) => (m / FT).toFixed(places);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
const pct = (slope: number) => `${(Math.abs(slope) * 100).toFixed(1)} percent`;
const col = (text: string, width: number) => text.padStart(width);

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('boulder creek ramps');
  const site = await Site.open({ zone, lat: 37.125331, lon: -122.122324, halfN: 90, halfE: 70, seed: 'bc-ramps', pixel: 1 });
  const O = site.center;
  const P = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  const L = (pairs: Pair[]): Line => pairs.map(([e, n]) => P(e, n));
  const local = (p: Grid): Pair => [Number((p.e - O.e).toFixed(2)), Number((p.n - O.n).toFixed(2))];
  /** The street as the elevation model has it, without its one-meter bumps: pavement has none. */
  const pave = (p: Grid) => {
    let sum = 0;
    for (const dn of [-1.5, 0, 1.5]) for (const de of [-1.5, 0, 1.5]) sum += site.z({ n: p.n + dn, e: p.e + de });
    return sum / 9;
  };

  // ------------------------------------------------------------ the record: Corner Record 779
  // Coordinates on the California Coordinate System of 1983 (1992), zone 3, US survey feet.
  const REC = {
    d900: { n: 1872168.68 * FT, e: 6088685.254 * FT },
    d901: { n: 1872372.623 * FT, e: 6088706.249 * FT },
  };
  /** Ahead on the "A" line, N 12°06'18" W, and on the "B" line north of the angle point, N 17°02'29" W. */
  const AZ_A = 360 - (12 + 6 / 60 + 18 / 3600);
  const AZ_B = 360 - (17 + 2 / 60 + 29 / 3600);
  const STA_AP = 67012.93;
  // The disk is at 669+73.69, 38.09 ft left: the angle point is across to the line and on up it.
  const REC_AP = polar(polar(REC.d900, AZ_A + 90, 38.09 * FT), AZ_A, (STA_AP - 66973.69) * FT);
  // What 26 years have done: the ground here rides north-west against the datum, and the
  // record's coordinates are of 1991. An estimate, about 33 mm a year, not a measurement.
  const SHIFT = { n: 0.578, e: -0.652 };

  // ------------------------------------------------------------ the street as it is
  const nwLine: Line = [P(-17.45, 36), ...curbReturn(P(-17.1, 34), P(-10.41, 6.54), P(-41, 1.2), 4.5)];
  const swLine: Line = curbReturn(P(-42, -12.2), P(-5.7, -5.81), P(-0.64, -33), 3.0);
  const eLine: Line = spline(L([[3.77, 36], [5.0, 32], [7.4, 16], [8.6, 8], [9.7, 2], [10.6, -6], [12.2, -18], [14.5, -30], [15.0, -33]]), 1);
  const sNw = (p: Grid) => project(nwLine, p).s;
  const sSw = (p: Grid) => project(swLine, p).s;
  const sE = (p: Grid) => project(eLine, p).s;
  const APEX_NW = P(-12.15, 7.68);
  const APEX_SW = P(-6.4, -6.81);
  const PT_SW = P(-5.16, -8.73);
  // Where the old ramps are, and the driveways.
  const OLD = { nw: P(-11.6, 8.6), sw: P(-8.0, -6.2), e: P(10.75, -3.4) };
  const DRIVE = { lot: P(-19.5, -8.3), parking: P(8.9, 8.75) };
  // Where the new ones go.
  const NEW = { a: APEX_NW, b: P(-11.0, -6.77), c: along(swLine, sSw(PT_SW) + 0.9).p, d: OLD.e };
  const walkNw = (s: number) => (s < sNw(APEX_NW) ? 4.2 : 3.7);
  const walkSw = (s: number) => (s < sSw(APEX_SW) ? 1.45 : s < sSw(PT_SW) + 3.6 ? 3.3 : 2.5);
  const walkE = (s: number) => (s < sE(P(8.3, 13)) ? 2.6 : 3.9);
  const driveLot = { at: DRIVE.lot, half: 4.0, taper: 0.8, lip: 0.025, run: 1.3 };
  const driveParking = { at: DRIVE.parking, half: 3.6, taper: 0.9, lip: 0.025, run: 1.4 };
  const cNw = makeCurb(nwLine, pave, { street: -1, walk: walkNw, phase: 0.6, fall: 0.022, cuts: [{ at: OLD.nw, half: 0.61, taper: 0.9, lip: 0.012, run: 1.45 }] });
  const cSw = makeCurb(swLine, pave, { street: -1, walk: walkSw, phase: 2.1, fall: 0.015, cuts: [driveLot, { at: OLD.sw, half: 0.61, taper: 0.8, lip: 0.02, run: 1.35 }] });
  const cE = makeCurb(eLine, pave, { street: 1, walk: walkE, phase: 4.0, fall: 0.018, cuts: [driveParking, { at: OLD.e, half: 0.61, taper: 0.9, lip: 0.008, run: 1.7 }] });
  const before = streetGround([cNw, cSw, cE], pave);

  /** A square frame at a place on a curb: u along the curb, v back from its face. */
  const frameAt = (c: Curb, s0: number) => {
    const a = along(c.tc, s0);
    const [sin, cos] = [Math.sin(a.az * RAD), Math.cos(a.az * RAD)];
    const at = (u: number, v: number): Grid => side(a.p, a.az, -c.street * v, u);
    const uv = (p: Grid) => {
      const [de, dn] = [p.e - a.p.e, p.n - a.p.n];
      return { u: de * sin + dn * cos, v: -c.street * (de * cos - dn * sin) };
    };
    /** How far back the curb's face is, this far along the frame: nothing on a straight curb, more round a return. */
    const face = (u: number) => {
      let v = 0;
      for (let i = 0; i < 5; i++) v += project(c.tc, at(u, v)).o * c.street;
      return v;
    };
    return { c, s0, az: a.az, at, uv, face };
  };
  type Frame = ReturnType<typeof frameAt>;
  const box = (f: Frame, u0: number, u1: number, v0: (u: number) => number, v1: (u: number) => number): Line => [f.at(u0, v0(u0)), f.at(u1, v0(u1)), f.at(u1, v1(u1)), f.at(u0, v1(u0))];

  interface OldRamp {
    id: string;
    where: string;
    f: Frame;
    half: number;
    run: number;
    /** How deep the strip of domes is. */
    dws: number;
    kind: string;
    box: Line;
    domes: Line;
    landing: [Grid, Grid];
  }
  const oldRamp = (id: string, where: string, c: Curb, at: Grid, run: number, dws: number, kind: string): OldRamp => {
    const f = frameAt(c, project(c.tc, at).s);
    const half = 0.61;
    return {
      id,
      where,
      f,
      half,
      run,
      dws,
      kind,
      box: box(f, -half, half, (u) => f.face(u) + 0.04, () => run),
      domes: box(f, -half + 0.04, half - 0.04, (u) => f.face(u) + 0.17, (u) => f.face(u) + 0.17 + dws),
      landing: [f.at(0, run + 0.2), f.at(0, run + 1.3)],
    };
  };
  const oldRamps = [
    oldRamp('1', 'North-west corner', cNw, OLD.nw, 1.45, 0.61, 'Diagonal'),
    oldRamp('2', 'South-west corner', cSw, OLD.sw, 1.35, 0.91, 'Diagonal'),
    oldRamp('3', 'East side, at the Highway 9 crosswalk', cE, OLD.e, 1.7, 0.61, 'Perpendicular'),
  ];

  // ------------------------------------------------------------ the design
  const HALF = ft(2.5);
  const LANDING = ft(4.17);
  const FLARE = ft(5);
  const JOIN = 0.6;
  const RAMP_GRADE = 0.075;
  const LANDING_GRADE = 0.015;
  interface DesignPoint {
    name: string;
    ramp: string;
    /** What it is, for the list: TOP OF RAMP SW. */
    what: string;
    short: string;
    pos: Grid;
    /** Its grade on the ground as it really is, and on the survey's elevations: those are a little off, all by the same amount. */
    z0: number;
    z: number;
    u: number;
    v: number;
    /** For a point that matches what is there: the top of curb there. */
    existing?: number;
    /** Where its stake goes, and how that is said. */
    stake: Grid;
    offset: string;
    /** What the stake is, by what it is driven into. */
    mark: 'Nail and washer' | 'Hub and tack' | 'Paint mark';
    purpose: 'Curb' | 'Finish grade';
  }
  interface NewRamp {
    id: string;
    where: string;
    kind: 'Perpendicular' | 'Diagonal' | 'Parallel';
    f: Frame;
    run: number;
    /** The finished surface, where this ramp changes the ground. */
    surface: (p: Grid) => number | undefined;
    points: DesignPoint[];
    outline: Line[];
    domes: Line;
    limit: Line;
  }
  const cNw1 = makeCurb(nwLine, pave, { street: -1, walk: walkNw, phase: 0.6, fall: 0.022 });
  // The parallel ramp's two runs: the gutter falls east here, so the west one has further to climb.
  const gutterB = (cSw.flow(sSw(NEW.b) - 2) - cSw.flow(sSw(NEW.b) + 2)) / 4;
  const PARALLEL_RUN: [number, number] = [ft(Math.ceil(0.139 / (RAMP_GRADE - gutterB) / FT / 0.5) * 0.5), ft(Math.ceil(0.139 / (RAMP_GRADE + gutterB) / FT / 0.5) * 0.5)];
  const cSw1 = makeCurb(swLine, pave, { street: -1, walk: walkSw, phase: 2.1, fall: 0.015, cuts: [driveLot, { at: NEW.b, half: HALF, taper: PARALLEL_RUN, lip: 0.011, run: 99 }] });
  const cE1 = makeCurb(eLine, pave, { street: 1, walk: walkE, phase: 4.0, fall: 0.018, cuts: [driveParking] });
  const base1 = streetGround([cNw1, cSw1, cE1], pave);
  const hundredth = (m: number) => Math.round(m / FT / 0.01) * 0.01 * FT;

  /** A ramp square to the curb: up from the gutter to a landing, flared to the walk each side. */
  const perpendicular = (id: string, where: string, c: Curb, old: Curb, at: Grid, o: { run: number; kind?: NewRamp['kind']; stakeSide?: 1 | -1 }): NewRamp => {
    const f = frameAt(c, project(c.tc, at).s);
    const run = Math.round(o.run / FT / 0.05) * 0.05 * FT;
    const flowAt = (u: number) => {
      const [a, b] = [c.flow(f.s0 - HALF), c.flow(f.s0 + HALF)];
      return a + ((b - a) * (u + HALF)) / (2 * HALF);
    };
    const top = RAMP_GRADE * (run + 0.15);
    const inside = (u: number, v: number) => {
      const bottom = f.face(u) - 0.15;
      return v <= run ? flowAt(u) + (top * (v - bottom)) / (run - bottom) : flowAt(u) + top + LANDING_GRADE * (v - run);
    };
    const surface = (p: Grid) => {
      const { u, v } = f.uv(p);
      if (Math.abs(u) > HALF + FLARE || v > run + LANDING + JOIN) return undefined;
      const uc = Math.max(-HALF, Math.min(HALF, u));
      if (v < f.face(uc) - 0.17) return undefined;
      const vc = Math.min(v, run + LANDING);
      let z = inside(uc, vc);
      if (Math.abs(u) > HALF + 0.001) {
        const t = (Math.abs(u) - HALF) / FLARE;
        z = z * (1 - t) + base1(f.at(Math.sign(u) * (HALF + FLARE), vc)) * t;
      }
      // Behind the landing a short panel comes back to the walk that stays.
      const back = Math.max(0, (v - run - LANDING - 0.01) / JOIN);
      return z * (1 - back) + base1(p) * back;
    };
    const sideName = (u: number) => compass(f.az + (u > 0 ? 0 : 180));
    const rows: { short: string; what: string; v: (u: number) => number; purpose: DesignPoint['purpose'] }[] = [
      { short: 'FL', what: 'FLOWLINE MATCH EXISTING', v: (u) => f.face(u) - 0.15, purpose: 'Curb' },
      { short: 'BC', what: 'BACK OF CURB AT RAMP', v: (u) => f.face(u) + 0.15, purpose: 'Curb' },
      { short: 'TR', what: 'TOP OF RAMP', v: () => run, purpose: 'Finish grade' },
      { short: 'BL', what: 'BACK OF LANDING', v: () => run + LANDING, purpose: 'Finish grade' },
    ];
    const points: DesignPoint[] = [];
    const add = (short: string, what: string, u: number, v: number, purpose: DesignPoint['purpose'], away: number) => {
      const pos = f.at(u, v);
      // Stakes go beside the work, clear of the concrete that is coming out.
      const reach = o.stakeSide && Math.sign(u) !== o.stakeSide ? away + 2 * HALF : away;
      const to = (o.stakeSide ?? Math.sign(u)) as number;
      const stake = away ? f.at(u + to * reach, v) : pos;
      const existing = away ? undefined : old.top(project(old.tc, pos).s);
      const z0 = existing ?? surface(pos) ?? base1(pos);
      points.push({
        name: `${id}${points.length + 1}`,
        ramp: id,
        what: `${what} ${sideName(u)}`,
        short,
        pos,
        z0,
        z: hundredth(z0),
        u,
        v,
        existing,
        stake,
        offset: away ? `${usft(reach, 2)} ft ${sideName(to)}` : 'On the point',
        mark: away ? 'Nail and washer' : 'Paint mark',
        purpose,
      });
    };
    for (const r of rows) for (const u of [-HALF, HALF]) add(r.short, r.what, u, r.v(u), r.purpose, ft(6));
    for (const u of [-(HALF + FLARE), HALF + FLARE]) add('TC', 'TOP OF CURB END OF FLARE MATCH EXISTING', u, f.face(u), 'Curb', 0);
    const edge = (u: number) => [f.at(u, f.face(u) - 0.15), f.at(u, run + LANDING)];
    return {
      id,
      where,
      kind: o.kind ?? 'Perpendicular',
      f,
      run,
      surface,
      points,
      outline: [box(f, -HALF, HALF, (u) => f.face(u) + 0.15, () => run), box(f, -HALF, HALF, () => run, () => run + LANDING), edge(-HALF), edge(HALF), [f.at(-HALF - FLARE, f.face(-HALF - FLARE)), f.at(-HALF, run)], [f.at(HALF + FLARE, f.face(HALF + FLARE)), f.at(HALF, run)]],
      domes: box(f, -HALF, HALF, (u) => f.face(u) + 0.15, (u) => f.face(u) + 0.15 + ft(3)),
      limit: box(f, -HALF - FLARE, HALF + FLARE, (u) => f.face(u) - 0.61, () => run + LANDING),
    };
  };
  /** A ramp along the curb: the walk comes down to a landing at the street from each side. */
  const parallel = (id: string, where: string, c: Curb, at: Grid, wide: number): NewRamp => {
    const f = frameAt(c, project(c.tc, at).s);
    const far: [number, number] = [HALF + PARALLEL_RUN[0], HALF + PARALLEL_RUN[1]];
    const points: DesignPoint[] = [];
    const sideName = (u: number) => compass(f.az + (u > 0 ? 0 : 180));
    for (const [u, what] of [[-far[0], 'TOP OF RAMP'], [-HALF, 'LANDING'], [HALF, 'LANDING'], [far[1], 'TOP OF RAMP']] as [number, string][]) {
      for (const [v, short, toStreet] of [[0.15, 'BC', true], [wide, 'BW', false]] as [number, string, boolean][]) {
        const pos = f.at(u, v);
        points.push({
          name: `${id}${points.length + 1}`,
          ramp: id,
          what: `${what} ${sideName(u)} AT ${short === 'BC' ? 'BACK OF CURB' : 'BACK OF WALK'}`,
          short,
          pos,
          z0: base1(pos),
          z: hundredth(base1(pos)),
          u,
          v,
          stake: f.at(u, toStreet ? v - ft(3) : v + ft(2)),
          offset: toStreet ? '3.00 ft into the street' : '2.00 ft behind the walk',
          mark: toStreet ? 'Nail and washer' : 'Hub and tack',
          purpose: short === 'BC' ? 'Curb' : 'Finish grade',
        });
      }
    }
    return {
      id,
      where,
      kind: 'Parallel',
      f,
      run: PARALLEL_RUN[0],
      surface: () => undefined,
      points,
      outline: [box(f, -HALF, HALF, () => 0.15, () => wide), box(f, -far[0], -HALF, () => 0.15, () => wide), box(f, HALF, far[1], () => 0.15, () => wide)],
      domes: box(f, -HALF, HALF, () => 0.15, () => 0.15 + ft(3)),
      limit: box(f, -far[0] - 0.3, far[1] + 0.3, () => -0.76, () => wide),
    };
  };
  const tieIn = (c: Curb, room: number) => Math.min((0.15 + (c.fall - LANDING_GRADE) * LANDING - RAMP_GRADE * 0.15) / (RAMP_GRADE - c.fall), room - LANDING);
  const rampA = perpendicular('A', 'North-west corner, for the crossing of Big Basin Way', cNw1, cNw, NEW.a, { run: tieIn(cNw1, 4.2), kind: 'Diagonal' });
  const rampB = parallel('B', 'South-west corner, for the crossing of Big Basin Way', cSw1, NEW.b, 1.35);
  const rampC = perpendicular('C', 'South-west corner, for the crossing of Highway 9', cSw1, cSw, NEW.c, { run: tieIn(cSw1, 3.3), stakeSide: 1 });
  const rampD = perpendicular('D', 'East side, for the crossing of Highway 9', cE1, cE, NEW.d, { run: tieIn(cE1, 3.9) });
  const newRamps = [rampA, rampB, rampC, rampD];
  const designPoints = newRamps.flatMap((r) => r.points);
  /** The ground as designed, and as the contractor left it. */
  const design = (p: Grid) => {
    for (const r of newRamps) {
      const z = r.surface(p);
      if (z !== undefined) return z;
    }
    return base1(p);
  };
  const inWork = (p: Grid) => newRamps.some((r) => r.surface(p) !== undefined) || (rampB.f.uv(p).u > -HALF - PARALLEL_RUN[0] - 0.3 && rampB.f.uv(p).u < HALF + PARALLEL_RUN[1] + 0.3 && rampB.f.uv(p).v > -0.2 && rampB.f.uv(p).v < 1.6);
  const built = (p: Grid) => {
    if (!inWork(p)) return before(p);
    // Concrete is finished by hand: it waves a few millimeters.
    let z = design(p) + 0.003 * Math.sin(p.n * 2.1 + 1) * Math.cos(p.e * 1.7) + 0.002 * Math.sin((p.n + p.e) * 3.3);
    const c = rampC.f.uv(p);
    // Ramp C's landing was struck off high at the back.
    if (rampC.surface(p) !== undefined && Math.abs(c.u) <= HALF + 0.2 && c.v > rampC.run) z += (0.012 * (c.v - rampC.run)) / LANDING;
    const d = rampD.f.uv(p);
    // Ramp D runs a little steeper than drawn, and its landing is that much higher.
    if (rampD.surface(p) !== undefined && Math.abs(d.u) <= HALF + 0.2) z += 0.005 * (Math.min(d.v, rampD.run) + 0.15);
    if (rampA.surface(p) !== undefined && rampA.f.uv(p).v > rampA.run) z -= 0.004;
    return z;
  };

  // ------------------------------------------------------------ marks
  const noise = rng.fork('marks');
  const jitter = (p: Grid, sd: number): Grid => ({ n: p.n + noise.normal(0, sd), e: p.e + noise.normal(0, sd) });
  const g900 = jitter({ n: REC.d900.n + SHIFT.n, e: REC.d900.e + SHIFT.e }, 0.003);
  const g901 = jitter({ n: REC.d901.n + SHIFT.n, e: REC.d901.e + SHIFT.e }, 0.003);
  const m900: Grid3 = { ...g900, z: before(g900) };
  const m901: Grid3 = { ...g901, z: pave(g901) + 0.16 };
  const nails: { name: string; at: Grid; setIn: string; where: string }[] = [
    { name: '1', at: P(8.9, 11.2), setIn: 'Concrete', where: 'driveway apron, east side of Highway 9' },
    { name: '2', at: P(-4.05, -17.0), setIn: 'Sidewalk', where: 'west walk of Highway 9, south of Big Basin Way' },
    { name: '3', at: P(6.3, 27.0), setIn: 'Sidewalk', where: 'east walk of Highway 9, north end' },
    { name: '4', at: P(-27.0, -10.6), setIn: 'Sidewalk', where: 'south walk of Big Basin Way' },
    { name: '5', at: P(13.5, -21.0), setIn: 'Sidewalk', where: 'east walk of Highway 9, south end' },
  ];
  const marks = new Map<string, Grid3>([['900', m900], ['901', m901], ...nails.map((c): [string, Grid3] => [c.name, { ...c.at, z: before(c.at) }])]);
  const controlAttrs = (name: string): Attrs => {
    if (name === '900') return { Mark: 'Brass disk', Agency: 'Caltrans', Designation: 'SCR 9 PM 13.00', 'Set in': 'Sidewalk', Condition: 'Good' };
    if (name === '901') return { Mark: 'Nail and washer', Agency: 'Caltrans', Designation: 'SCR 9 PM 13.04', 'Set in': 'Curb', Condition: 'Good' };
    return { Mark: 'Mag nail', Stamping: `CP ${name}`, 'Set in': nails.find((c) => c.name === name)!.setIn, Condition: 'Good' };
  };

  // ------------------------------------------------------------ what is there to measure
  const TREES: { at: Pair; trunk: number; canopy: number }[] = [
    { at: [-4.9, -20.5], trunk: 14, canopy: 22 },
    { at: [-3.4, -30.4], trunk: 11, canopy: 18 },
    { at: [12.9, -10.6], trunk: 16, canopy: 24 },
    { at: [16.9, -30.6], trunk: 13, canopy: 20 },
  ];
  /** Where the porch roof at the north-west corner hangs over the walk, and where trees and walls close the sky. */
  const sky = (p: Grid) => {
    const [e, n] = local(p);
    const porch = project(nwLine, p).o * -cNw.street;
    let s = 0.12;
    if (n > 3 && e < -8 && porch > 0.5) s += 0.6;
    for (const t of TREES) s += 0.5 * Math.max(0, 1 - dist(p, P(...t.at)) / 5);
    if (e > 9 && project(eLine, p).o * -cE.street > 1.8) s += 0.3;
    return Math.min(0.9, s);
  };

  const CG = { Curb: 'Curb and gutter' };
  const curbWork = (c: Curb, name: string): LineWork[] => {
    const g = rng.fork(`curb ${name}`);
    // A shot wherever the top of curb changes grade, and between those every 20 ft or so and round the return.
    const stations = [...c.breaks];
    for (const s of shotStations(c.tc, { spacing: 7, bend: 20, rng: g })) if (stations.every((b) => Math.abs(b - s) > 0.9)) stations.push(s);
    stations.sort((a, b) => a - b);
    const pts = (out: number) =>
      stations.map((s) => {
        const a = along(c.tc, s);
        return side(a.p, a.az, c.street * out);
      });
    return [
      { code: 'TC', line: pts(0), z: (p) => c.top(project(c.tc, p).s), corners: true, fuzz: 0.01, attrs: { ...CG, 'Shot at': 'Front' } },
      { code: 'GFL', line: pts(0.15), z: (p) => c.flow(project(c.tc, p).s), corners: true, fuzz: 0.01, attrs: { ...CG, 'Curb height': 0.5 } },
      { code: 'LIP', line: offset(c.tc, c.street * 0.61), z: (p) => c.flow(project(c.tc, p).s) + 0.03, spacing: 11, bend: 25, fuzz: 0.02 },
    ];
  };
  const walkBack = { Material: 'Concrete', 'Shot at': 'Back' };
  const stripe = (kind: string, color: string, pattern: string, width: string): Attrs => ({ Stripe: kind, Color: color, Pattern: pattern, Width: width });
  const crosswalk = stripe('Crosswalk', 'White', 'Solid', '12 in');
  const PLANTER = L([[-13.9, -8.75], [-9.1, -7.75], [-8.35, -8.6], [-8.45, -11.3], [-10.9, -12.15], [-13.6, -11.5]]);
  const lines: LineWork[] = [
    ...curbWork(cNw, 'nw'),
    ...curbWork(cSw, 'sw'),
    ...curbWork(cE, 'e'),
    // Backs of walk that are not a building's face.
    { code: 'SW', line: L([[-42, -14.03], [-13.9, -8.75]]), spacing: 9, fuzz: 0.015, attrs: walkBack },
    { code: 'SW', line: offset(part(swLine, sSw(PT_SW) + 4.2, lengthOf(swLine)), 2.5), spacing: 9, fuzz: 0.015, attrs: walkBack, note: 'Joint between the walk and the lot paving' },
    { code: 'SW', line: L([[6.85, 36], [8.75, 25.3]]), spacing: 9, fuzz: 0.015, attrs: walkBack },
    { code: 'SW', line: L([[10.05, 15.7], [13.4, 3.3]]), spacing: 9, fuzz: 0.015, attrs: walkBack, note: 'Back of walk across the parking lot driveway' },
    // Building faces along the walks.
    { code: 'BLD', line: L([[-41, 5.06], [-15.6, 9.5], [-21.82, 35]]), corners: true, fuzz: 0.02, reflectorless: true, attrs: { Use: 'Commercial' }, note: 'Wall under the porch roof' },
    { code: 'BLD', line: L([[-32.6, -16.4], [-33.3, -13.2], [-25.3, -11.9], [-24.6, -15.2]]), corners: true, fuzz: 0.02, reflectorless: true, attrs: { Use: 'Commercial' } },
    { code: 'BLD', line: L([[-12.9, -22.3], [-8.0, -21.4], [-6.5, -28.4], [-11.4, -29.4]]), corners: true, fuzz: 0.02, reflectorless: true, attrs: { Use: 'Commercial' } },
    { code: 'BLD', line: L([[14.0, 15.2], [10.05, 15.7], [8.75, 25.3], [12.6, 25.8]]), corners: true, fuzz: 0.02, reflectorless: true, attrs: { Use: 'Commercial' } },
    { code: 'BLD', line: L([[18.0, 3.9], [13.4, 3.3], [15.55, -11.6], [17.4, -11.9], [20.6, -32]]), corners: true, fuzz: 0.02, reflectorless: true, attrs: { Use: 'Commercial' } },
    { code: 'PLN', line: PLANTER, closed: true, corners: true, fuzz: 0.05, attrs: { Edging: 'Rock' }, note: 'Boulders and a carving. Planter is higher than the walk' },
    // Paint.
    { code: 'STR', line: L([[-9.2, 11.4], [0.5, 13.5]]), corners: true, fuzz: 0.03, attrs: stripe('Stop bar', 'White', 'Solid', '12 in') },
    { code: 'STR', line: L([[-12.87, 6.6], [-10.3, -5.9]]), corners: true, fuzz: 0.03, attrs: crosswalk, note: 'Ladder crosswalk, west edge' },
    { code: 'STR', line: L([[-9.5, 6.95], [-7.3, -5.4]]), corners: true, fuzz: 0.03, attrs: crosswalk },
    { code: 'STR', line: L([[-5.5, -5.4], [9.9, -2.0]]), corners: true, fuzz: 0.03, attrs: crosswalk, note: 'Ladder crosswalk, north edge' },
    { code: 'STR', line: L([[-5.0, -8.6], [10.3, -5.15]]), corners: true, fuzz: 0.03, attrs: crosswalk },
    { code: 'STR', line: L([[1.95, -7.7], [7.25, -32]]), spacing: 12, fuzz: 0.03, attrs: stripe('Centerline', 'Yellow', 'Double solid', '4 in') },
    { code: 'STR', line: L([[5.6, -7], [11.5, -32]]), spacing: 12, fuzz: 0.03, attrs: stripe('Edge line', 'White', 'Solid', '4 in') },
    { code: 'STR', line: L([[-42, -6.4], [-28, -3.7]]), spacing: 12, fuzz: 0.03, attrs: stripe('Centerline', 'Yellow', 'Double solid', '4 in') },
    { code: 'STR', line: L([[-31.5, -8.5], [-11.5, -3.7]]), spacing: 12, fuzz: 0.03, attrs: stripe('Lane line', 'White', 'Solid', '4 in') },
    { code: 'STR', line: L([[-8.1, 34], [-3.4, 14], [-4.0, 34]]), corners: true, fuzz: 0.03, attrs: stripe('Channelizing', 'Yellow', 'Solid', '4 in'), note: 'Painted median, hatched' },
    // The ramps that are there, and the driveways.
    ...oldRamps.flatMap((r): LineWork[] => {
      const slope = (before(r.f.at(0, r.run)) - before(r.f.at(0, 0.04))) / (r.run - 0.04);
      return [
        { code: 'RAMP', line: r.box, closed: true, corners: true, fuzz: 0.012, attrs: { Ramp: r.kind, 'Warning surface': 'Yes', Slope: `${(slope * 100 + rng.normal(0, 0.15)).toFixed(1)}%` }, note: 'Slope by 2 ft digital level, middle of ramp' },
        { code: 'DWS', line: r.domes, closed: true, corners: true, fuzz: 0.012 },
      ];
    }),
    { code: 'RAMP', line: box(frameAt(cSw, sSw(DRIVE.lot)), -4.0, 4.0, () => 0.04, () => 1.3), closed: true, corners: true, fuzz: 0.02, attrs: { Ramp: 'Driveway apron', 'Warning surface': 'No' } },
    { code: 'RAMP', line: box(frameAt(cE, sE(DRIVE.parking)), -3.6, 3.6, () => 0.04, () => 1.4), closed: true, corners: true, fuzz: 0.02, attrs: { Ramp: 'Driveway apron', 'Warning surface': 'No' } },
  ];
  const stop = (faces: string): Attrs => ({ Sign: 'Regulatory', Reads: 'STOP', Posts: 'One', Post: 'Square tube', Faces: faces });
  const porchPost = (s: number): PointWork => ({ code: 'POST', pos: side(along(nwLine, s).p, along(nwLine, s).az, 0.45), attrs: { Material: 'Wood', For: 'Porch roof' }, fuzz: 0.02 });
  const points: PointWork[] = [
    { code: 'SGN', pos: P(-12.9, 14.2), attrs: stop('N'), linger: 10 },
    { code: 'SGN', pos: P(-14.6, -7.85), attrs: stop('W'), linger: 10 },
    { code: 'SGN', pos: P(11.45, -7.4), attrs: stop('S'), linger: 10 },
    ...[3.5, 6.5, 9.5, 12.5, 15.5, 18.5, 21.2, 23.6].map((s) => porchPost(s)),
    porchPost(sNw(P(-12.15, 9.25))),
    ...TREES.map((t): PointWork => ({ code: 'TRD', pos: P(...t.at), attrs: { Trunk: t.trunk, Canopy: t.canopy }, fuzz: 0.08, linger: 18, note: 'Street tree in a well' })),
    { code: 'PMK', pos: P(-6, 16), attrs: { Marking: 'Stop legend', Reads: 'STOP' } },
    { code: 'PMK', pos: P(5, -11), attrs: { Marking: 'Stop legend', Reads: 'STOP' } },
    { code: 'PMK', pos: P(8.5, -10), attrs: { Marking: 'Stop legend', Reads: 'STOP' } },
    { code: 'PMK', pos: P(6.5, -21), attrs: { Marking: 'Left arrow' } },
    { code: 'PMK', pos: P(-20.4, -2.6), attrs: { Marking: 'Combined arrow' } },
    { code: 'PMK', pos: P(-30.3, -4.6), attrs: { Marking: 'Combined arrow' } },
    { code: 'PMK', pos: P(-18.8, -5.4), attrs: { Marking: 'Right arrow' } },
    { code: 'PMK', pos: P(-30.4, -7.8), attrs: { Marking: 'Right arrow' } },
    // Lids and boxes: the photo is too coarse for these, and they are made up.
    { code: 'SMH', pos: P(1.3, -2.4), attrs: { Diameter: 2, 'Lid reads': 'SANITARY SEWER' }, linger: 30 },
    { code: 'SMH', pos: P(-24.6, -2.9), attrs: { Diameter: 2, 'Lid reads': 'SANITARY SEWER' }, linger: 30 },
    { code: 'WV', pos: P(-3.3, 3.8), attrs: { Valve: 'Gate' } },
    { code: 'WV', pos: P(-4.2, 0.9), attrs: { Valve: 'Gate' } },
    { code: 'WV', pos: P(-15.8, 1.2), attrs: { Valve: 'Gate' } },
    { code: 'FH', pos: P(10.55, 1.5), dz: 0.74, attrs: { Hydrant: 'Wet barrel', Outlets: 2, 'Shot at': 'Top nut' }, linger: 15 },
    { code: 'INL', pos: along(eLine, sE(P(6.5, 22))).p, z: cE.flow(sE(P(6.5, 22))) - 0.03, attrs: { Inlet: 'Curb opening', Size: '3.5 ft', 'Shot at': 'Flowline at opening', Material: 'Concrete' }, linger: 30 },
    { code: 'WM', pos: P(-13.9, 20.6), attrs: { Box: 'Concrete box' } },
    { code: 'WM', pos: P(-20.6, 5.6), attrs: { Box: 'Concrete box' } },
    { code: 'WM', pos: P(7.2, 21.5), attrs: { Box: 'Concrete box' } },
  ];
  const behind = (c: Curb, p: Grid) => {
    const q = project(c.tc, p);
    return { s: q.s, back: -q.o * c.street };
  };
  const curbs = [cNw, cSw, cE];
  const inStreet = (p: Grid) => curbs.every((c) => behind(c, p).back < -0.9);
  const onWalk = (p: Grid) => !PLANTER_HAS(p) && curbs.some((c) => {
    const b = behind(c, p);
    return b.s > 0.5 && b.s < c.length - 0.5 && b.back > 0.4 && b.back < c.walk(b.s) - 0.35;
  });
  function PLANTER_HAS(p: Grid) {
    let inside = false;
    for (let i = 0, j = PLANTER.length - 1; i < PLANTER.length; j = i++) {
      const [a, b] = [PLANTER[i], PLANTER[j]];
      if (a.n > p.n !== b.n > p.n && p.e < ((b.e - a.e) * (p.n - a.n)) / (b.n - a.n) + a.e) inside = !inside;
    }
    return inside;
  }
  const corners = [...oldRamps.map((r) => r.f.at(0, 0)), NEW.b, NEW.c];
  const nearRamp = (p: Grid, within: number) => corners.some((c) => dist(c, p) < within);
  const spots: PointWork[] = [];
  {
    const g = rng.fork('spots');
    // Pavement every 16 ft, walks every 20 ft, and both closer where the ramps are to go.
    for (let i = 0; i <= 23; i++)
      for (let j = 0; j <= 27; j++) {
        const coarse = i % 2 === 0 && j % 2 === 0;
        const p = P(-40 + i * 2.5 + g.normal(0, 0.35), -31.5 + j * 2.5 + g.normal(0, 0.35));
        if (inStreet(p) && (coarse || nearRamp(p, 8.5))) spots.push({ code: 'ACP', pos: p, fuzz: 0 });
      }
    for (let i = 0; i <= 37; i++)
      for (let j = 0; j <= 42; j++) {
        const coarse = i % 3 === 0 && j % 3 === 0;
        const p = P(-40 + i * 1.6 + g.normal(0, 0.2), -31.5 + j * 1.6 + g.normal(0, 0.2));
        if (onWalk(p) && (coarse || nearRamp(p, 5.5))) spots.push({ code: 'PCP', pos: p, fuzz: 0 });
      }
    // Behind each old ramp, where a landing should be.
    for (const r of oldRamps) if (onWalk(r.landing[1])) for (const p of r.landing) spots.push({ code: 'PCP', pos: p, fuzz: 0.01 });
  }

  // The highway's centerline as CR 779 has it, moved to where its marks are now: the line between this day's two parties.
  const AP = { n: REC_AP.n + SHIFT.n, e: REC_AP.e + SHIFT.e };
  const westOf9 = (p: Grid) => {
    const up = p.n > AP.n;
    const d = up ? polar(AP, AZ_B, 1) : polar(AP, AZ_A + 180, 1);
    return (d.n - AP.n) * (p.e - AP.e) - (d.e - AP.e) * (p.n - AP.n) < 0 === up;
  };

  if (process.env.SHOWCASE_OVERLAY) {
    writeFileSync(
      process.env.SHOWCASE_OVERLAY,
      JSON.stringify({
        lines: [
          ...lines.map((l) => ({ pts: (l.closed ? [...l.line, l.line[0]] : l.line).map(local), color: l.code === 'STR' ? '#ffffff' : l.closed ? '#ffe14d' : l.code === 'BLD' ? '#ff8a3d' : '#35e0ff' })),
          ...newRamps.flatMap((r) => [...r.outline, [...r.domes, r.domes[0]], [...r.limit, r.limit[0]]].map((l) => ({ pts: l.map(local), color: '#ff3df2' }))),
          { pts: [polar(AP, AZ_A + 180, 40), AP, polar(AP, AZ_B, 35)].map(local), color: '#ffa53d' },
        ],
        points: [
          ...[...marks].map(([name, m]) => ({ at: local(m), label: name, color: '#7dff7a' })),
          ...points.map((x) => ({ at: local(x.pos), label: x.code, color: '#ffffff' })),
          ...spots.map((x) => ({ at: local(x.pos), color: x.code === 'ACP' ? '#c9a36b' : '#9ad1ff' })),
          ...designPoints.map((d) => ({ at: local(d.stake), color: '#ff3df2' })),
        ],
      }),
    );
    console.log(`${lines.length} lines, ${points.length} things, ${spots.length} spot shots (${spots.filter((x) => x.code === 'ACP').length} pavement), ${designPoints.length} design points`);
    for (const r of newRamps) console.log(`ramp ${r.id}: run ${usft(r.run, 2)} ft, ${r.points.map((d) => `${d.name} ${usft(d.z, 2)}`).join('  ')}`);
    for (const r of oldRamps) console.log(`old ramp ${r.id}: ${(((before(r.f.at(0, r.run)) - before(r.f.at(0, 0.04))) / (r.run - 0.04)) * 100).toFixed(1)}% over ${usft(r.run, 2)} ft, walk behind ${(((before(r.landing[1]) - before(r.landing[0])) / 1.1) * 100).toFixed(1)}%`);
  }

  /** Where the record's centerline falls among the marks as found: worked out with the control. */
  const centerline = { ap: AP, turn: 0 };
  /** Ramp C has to stand south of the curb return, which puts it outside the crosswalk as painted: the south line is painted again to take it in. */
  const newStripe = [
    { name: 'X1', pos: rampC.f.at(HALF + 0.3, -0.6), what: 'NEW SOUTH LINE OF CROSSWALK W END' },
    { name: 'X2', pos: P(10.3, -5.15), what: 'NEW SOUTH LINE OF CROSSWALK E END MATCH EXISTING' },
  ];

  const book = new Book({
    key: 'ca-boulder-creek-ramps',
    name: 'Highway 9 at Big Basin Way, Boulder Creek: curb ramps and a control monument',
    blurb: 'A downtown intersection surveyed for new curb ramps, the ramps staked and checked once built, and a state control disk tied out and set again.',
    about:
      'Survey work for new curb ramps where Big Basin Way (State Route 236) meets Highway 9 in downtown Boulder Creek. Control is set by GNSS and leveled. Two days with a total station pick up the curbs, gutters, walks, crosswalks, building faces and the three ramps that are there, which a report then measures against the slope limits. Four new ramps are staked from a list of design points, each stake stored with its offset and its cut or fill, and after the concrete is poured the finished ramps are measured against the design. A state control disk at the south-west corner is inside the work: it is tied to four reference marks before the corner is cut, and set again from them afterward.\n\n' +
      'The place is real. Curbs, walks, crosswalks, buildings and trees are where Santa Cruz County\'s 2025 aerial photo shows them, and the ground is from USGS lidar. The two state control marks and the highway centerline are those of Corner Record 779, Santa Cruz County, at the coordinates that record gives; the 2.9 ft the crew finds between those 1992 coordinates and today\'s is an estimate of how far the ground here has moved against the datum since, not a measurement. Every measurement in the book is made up. So are the ramp design, its construction, the lids and boxes in the street, and what the photo cannot show under porch roofs and trees. Nothing here says such work is planned or was done, that a ramp at this corner does or does not meet any standard, or that either of the state\'s marks was touched.',
    kind: 'Topographic survey and construction staking',
    state: 'California',
    place: 'Boulder Creek, Santa Cruz County',
    zone,
    sources: ['Corner Record 779, Santa Cruz County Surveyor', 'Santa Cruz County aerial photo of 2025', 'USGS 3D Elevation Program lidar'],
    tour: [
      'Open the staking day and pick a stake: it shows its design point, how far the stake is from it, and the cut or fill written on it',
      'Find the level run in the Files list: the app reads the digital level\'s file and shows how the loop closed',
      'Open point 900R on the last day: the control disk set again where the old one was, with its ties in the report beside it',
    ],
  });

  const kit = { controller: 'DAC231800544', rover: RECEIVERS.r12i('6209R00317'), gun: INSTRUMENTS.s7('37418266', 'S7 37418266') };
  const caster = { mount: 'VRS_RTCM32_N83', host: '10.72.118.4', port: 2101 };
  const PROJECT = 'BC RAMPS';
  const RECORD_FILE = 'CR779 COORDINATES 1992.csv';
  const CONTROL_FILE = 'BC CONTROL.csv';
  const STAKE_FILE = 'BC RAMP STAKEOUT.csv';
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${usft(p.n)},${usft(p.e)},${usft(p.z)},${code}`;
  const heading = (title: string) => [SIMULATED, '', 'HIGHWAY 9 AT BIG BASIN WAY (STATE ROUTE 236), BOULDER CREEK', title, ''];
  const report = (rows: string[]) => `${rows.join('\r\n')}\r\n`;

  // ============================================================ from the office: the request and the record
  const day0 = '2026-08-17';
  book.add(
    day0,
    RECORD_FILE,
    [
      `900-92,${usft(REC.d900.n)},${usft(REC.d900.e)},,PM 13.00 BRASS DISK PER CR 779`,
      `901-92,${usft(REC.d901.n)},${usft(REC.d901.e)},,PM 13.04 PK NAIL PER CR 779`,
      `AP-92,${usft(REC_AP.n)},${usft(REC_AP.e)},,CALC CL ANGLE PT 670+12.93 A = 0+00 B PER CR 779`,
      '',
    ].join('\r\n'),
  );
  book.add(
    day0,
    'BC SURVEY REQUEST.txt',
    report([
      ...heading('SURVEY REQUEST'),
      'Asked for 2026-08-10. Wanted by 2026-08-28.',
      '',
      'For: design of curb ramps at the three corners where people cross: the north-west corner, the',
      'south-west corner, and the east side of Highway 9 at the crosswalk.',
      '',
      'Limits: Highway 9 from 110 ft south of Big Basin Way to 110 ft north of it, back of walk to back',
      'of walk. Big Basin Way from Highway 9 to 130 ft west.',
      '',
      'Wanted:',
      '  1. Control on the California Coordinate System of 1983, zone 3, and NAVD 88. Tie the two state',
      '     marks that Corner Record 779 shows at this corner, and say how they sit against that record.',
      '  2. Top of curb, flowline and lip of gutter, with a shot wherever the curb changes grade.',
      '  3. Backs of walk, building faces and door sills that a ramp or landing could reach.',
      '  4. The ramps that are there: their corners, their warning surfaces, the walk behind them.',
      '  5. Crosswalks, stop bars and lane lines. Signs, poles, posts, trees, lids and boxes.',
      '  6. Pavement and walk shots about every 16 ft, and every 8 ft within 25 ft of a ramp.',
      '  7. A drawing, and the slopes of the ramps that are there against the limits.',
      '',
      'Elevations to the hundredth of a foot. Use the instrument for everything but control.',
      '',
    ]),
  );

  // ============================================================ day 1: control by GNSS, then levels
  const day1 = '2026-08-18';
  const published = new Map<string, Grid3>();
  const order = ['1', '3', '901', '4', '900', '2', '5'];
  {
    const job = new Job({ name: 'BC CONTROL 0818', zone, project: PROJECT, created: '2026-08-17T15:42:18', controllerSerial: kit.controller, projectHeight: 150, geoidN: site.geoidN, rng: rng.fork('job1'), linked: [RECORD_FILE] });
    job.open(`${day1}T07:26:40`);
    job.note('Control for the curb ramp topo. Find the two state marks of CR 779 first, then set nails.');
    const crew = new Crew({ job, ground: before, mode: 'rtk', next: 9000, rng: rng.fork('crew1'), marks, blunder: 0, sky });
    job.wait(410).startNetworkRtk({ rover: kit.rover, ...caster, near: m900 });
    crew.standAt(marks.get('2')!);
    const first = new Map<string, StoredPoint>();
    const second = new Map<string, StoredPoint>();
    const observe = (name: string) => first.set(name, crew.shot('CP', marks.get(name)!, { name, kind: 'observed', attrs: controlAttrs(name) }));
    job.wait(280);
    observe('900');
    job.wait(crew.rng.uniform(420, 700));
    observe('901');
    const moved = (name: string, rec: Grid) => ({ d: dist(rec, first.get(name)!), az: azimuth(rec, first.get(name)!) });
    const [mv900, mv901] = [moved('900', REC.d900), moved('901', REC.d901)];
    job.note(`900 is ${usft(mv900.d, 2)} ft and 901 is ${usft(mv901.d, 2)} ft from the CR 779 coordinates, both to the north-west. The inverse between them fits the record. Hold what the network gives today.`);
    for (const name of ['3', '1', '5', '2', '4']) {
      // Drill, set the nail, paint it.
      job.wait(crew.rng.uniform(240, 420));
      observe(name);
    }
    job.wait(50).endSurvey();
    job.note('Level loop 1, 3, 901, 4, 900, 2, 5, 1 with the digital level while the satellites move. File BC LEVELS 0818.');
    job.wait(crew.rng.uniform(5000, 5600)).startNetworkRtk({ rover: kit.rover, ...caster, near: m900 });
    for (const name of ['4', '900', '2', '5', '1', '3', '901']) {
      job.wait(crew.rng.uniform(50, 130));
      second.set(name, crew.check(name));
    }
    job.wait(60).endSurvey();
    book.add(day1, `${job.opts.name}.jxl`, job.toJxl());

    // The level carries point 1's GNSS elevation to the rest.
    const given = (Math.round((first.get('1')!.z / FT) * 1000) / 1000) * FT;
    const level = levelRun({ name: 'BCLEV818', stops: order.map((name) => ({ name, at: marks.get(name)!, z: marks.get(name)!.z })), given, rng: rng.fork('levels'), sight: 28 });
    book.add(day1, 'BC LEVELS 0818.dat', level.text);
    for (const name of order) {
      const [a, b] = [first.get(name)!, second.get(name)!];
      published.set(name, { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2, z: level.leveled.get(name)! });
    }
    // The designer works from this survey: every grade carries what the survey's elevations are off by.
    const datum = published.get('1')!.z - marks.get('1')!.z;
    for (const d of designPoints) d.z = hundredth(d.z0 + datum);
    const what = (name: string) => (name === '900' ? 'CP STATE DISK PM 13.00' : name === '901' ? 'CP STATE NAIL PM 13.04' : `CP MAG NAIL ${nails.find((c) => c.name === name)!.setIn.toUpperCase()}`);
    const sorted = [...published].sort((a, b) => Number(a[0]) - Number(b[0]));
    book.add(day1, CONTROL_FILE, `${sorted.map(([name, p]) => csvRow(name, p, what(name))).join('\r\n')}\r\n`);

    // The control report.
    const spread = sorted.map(([name]) => ({ name, h: dist(first.get(name)!, second.get(name)!), v: Math.abs(first.get(name)!.z - second.get(name)!.z) }));
    const worstH = [...spread].sort((a, b) => b.h - a.h)[0];
    const worstV = [...spread].sort((a, b) => b.v - a.v)[0];
    const signed = (m: number, places = 2) => `${Number(usft(Math.abs(m), places)) === 0 ? ' ' : m < 0 ? '-' : '+'}${usft(Math.abs(m), places)}`;
    const found = (name: string, rec: Grid) => {
      const p = published.get(name)!;
      return `${name.padEnd(5)}${col(usft(rec.n, 3), 14)}${col(usft(rec.e, 3), 14)}${col(usft(p.n, 3), 14)}${col(usft(p.e, 3), 14)}   N ${signed(p.n - rec.n)}  E ${signed(p.e - rec.e)}   ${usft(dist(rec, p), 2)} ft ${bearing(azimuth(rec, p))}`;
    };
    const [p900, p901] = [published.get('900')!, published.get('901')!];
    // The record's centerline, moved and turned to fit the two marks as found.
    const turn = azimuth(p900, p901) - azimuth(REC.d900, REC.d901);
    const fit = (p: Grid) => polar(p900, azimuth(REC.d900, p) + turn, dist(REC.d900, p));
    const apFit = fit(REC_AP);
    Object.assign(centerline, { ap: apFit, turn });
    book.add(
      '2026-08-24',
      'BC CONTROL REPORT.txt',
      report([
        ...heading('CONTROL'),
        'Coordinates: California Coordinate System of 1983, zone 3, epoch 2017.50, from the real-time',
        'network. US survey feet. Elevations: NAVD 88. Point 1 by GNSS, the others by levels from it.',
        '',
        'Point      Northing        Easting     Elev  What',
        ...sorted.map(([name, p]) => `${name.padEnd(5)}${col(usft(p.n, 3), 14)}${col(usft(p.e, 3), 15)}${col(usft(p.z, 2), 9)}  ${name === '900' ? 'State brass disk, PM 13.00 of CR 779, south-west corner' : name === '901' ? 'State nail and washer, PM 13.04 of CR 779, east curb north of Big Basin Way' : `Mag nail, ${nails.find((c) => c.name === name)!.where}`}`),
        '',
        `Each point was observed by GNSS for three minutes and checked about an hour and a half later.`,
        `Largest difference between the two: ${usft(worstH.h, 3)} ft horizontal at ${worstH.name}, ${usft(worstV.v, 3)} ft vertical at ${worstV.name}.`,
        'The coordinates above are the mean of the two.',
        '',
        `Levels: 1, 3, 901, 4, 900, 2, 5 and back to 1. ${level.setups} setups, ${usft(level.length, 0)} ft of sights, closed ${usft(Math.abs(level.misclosure), 4)} ft.`,
        `GNSS elevation less leveled elevation: ${sorted.filter(([name]) => name !== '1').map(([name, p]) => `${name} ${signed((first.get(name)!.z + second.get(name)!.z) / 2 - p.z)}`).join(', ')} ft.`,
        '',
        'THE STATE MARKS AND CORNER RECORD 779',
        '',
        'CR 779 gives both marks coordinates on the 1992 adjustment of the datum:',
        '',
        'Mark       Record N      Record E       Found N       Found E   Found less record',
        found('900', REC.d900),
        found('901', REC.d901),
        '',
        'Both marks are that far north-west of their 1992 coordinates, and the same way. Neither survey is',
        'wrong: the ground here has been moving against the datum all the years between, and a coordinate',
        'is only good for its date. Between the two marks nothing has changed:',
        '',
        `  Found   ${bearing(azimuth(p900, p901))}  ${usft(dist(p900, p901), 2)} ft`,
        `  Record  ${bearing(azimuth(REC.d900, REC.d901))}  ${usft(dist(REC.d900, REC.d901), 2)} ft`,
        '',
        'The centerline of Highway 9 in the topo drawing is the one on CR 779, moved and turned to fit the',
        `two marks as found. Its angle point, 670+12.93 "A" = 0+00 "B", falls at N ${usft(apFit.n, 2)}, E ${usft(apFit.e, 2)}.`,
        'CR 779 shows no monument at the angle point, and none was looked for.',
        '',
      ]),
    );
  }

  // ============================================================ days 2 and 3: the topo, by total station
  const rod = { name: 'MT1000', prism: 'VXSSeriesMultiTrack' as const, constant: 0.01, height: ft(5.0), remoteId: 3 };
  const stations = ['1', '2', '3', '4', '5', '900'];
  const keyInControl = (job: Job) => {
    for (const [name, pos] of [...published].sort((a, b) => Number(a[0]) - Number(b[0]))) job.keyIn({ name, code: 'CP', pos, from: CONTROL_FILE });
  };
  const topo: StoredPoint[] = [];
  /** The instrument stays on the side of the highway that is the day's work; any mark will do to sight back on. */
  const isMark = (p: Grid) => [...marks.values()].some((m) => dist(m, p) < 0.02);
  const topoDay = (o: { day: string; name: string; created: string; start: string; mine: (p: Grid) => boolean; from: string[]; begin: string; first: number; weather: { pressure: number; temperature: number }; note: string }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: 150, geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE] });
    keyInControl(job);
    job.open(o.start);
    job.note(o.note);
    job.wait(480).connect(kit.gun, o.weather);
    const crew = new Crew({ job, ground: before, mode: 'ts', next: o.first, rng: rng.fork(`crew ${o.name}`), marks, control: stations, reach: 130, rod, settle: [10, 22], sees: (station, to) => isMark(to) || o.from.some((name) => dist(marks.get(name)!, station) < 0.02) });
    crew.standAt(marks.get(o.begin)!);
    crew.setup(o.begin);
    // The second day takes up each line at the first day's last shot.
    const second = topo.length > 0;
    const myLines = lines.flatMap((l): LineWork[] => {
      if (l.closed) return o.mine(l.line[0]) ? [l] : [];
      if (!l.corners) return clip(l.line, o.mine, 0.5, second).filter((piece) => lengthOf(piece) > 1.5).map((piece) => ({ ...l, line: piece }));
      // A line shot at its own points goes to each day in the runs of points that are that day's.
      const runs: Line[] = [];
      let run: Line = [];
      for (const [i, p] of l.line.entries()) {
        if (o.mine(p)) run.push(...(second && !run.length && i ? [l.line[i - 1], p] : [p]));
        else {
          if (second && run.length) run.push(p);
          if (run.length > 1) runs.push(run);
          run = [];
        }
      }
      if (run.length > 1) runs.push(run);
      return runs.map((line) => ({ ...l, line }));
    });
    crew.survey(myLines, [...points, ...spots].filter((x) => o.mine(x.pos)), { pickUp: 3 });
    topo.push(...crew.taken);
    book.add(o.day, `${o.name}.jxl`, job.toJxl());
  };
  const southWest = (p: Grid) => westOf9(p) && local(p)[1] < 12.5;
  topoDay({ day: '2026-08-19', name: 'BC TOPO 0819', created: '2026-08-19T06:58:22', start: '2026-08-19T07:14:05', mine: southWest, from: ['4', '900', '2'], begin: '4', first: 1000, weather: { pressure: 1001, temperature: 14 }, note: 'Big Basin Way and both west corners today. Cones out on 236, flagger at the crosswalk.' });
  topoDay({ day: '2026-08-20', name: 'BC TOPO 0820', created: '2026-08-20T07:01:47', start: '2026-08-20T07:16:30', mine: (p) => !southWest(p), from: ['3', '1', '5'], begin: '3', first: 2000, weather: { pressure: 1003, temperature: 13 }, note: 'Highway 9 north of the stop bar and the east side today. One lane at a time, a flagger at each end.' });

  const kindOf = (p: StoredPoint) => p.code.split(' ')[0].replace(/\d+$/, '');
  const lineOf = (p: StoredPoint) => (/\d$/.test(p.code.split(' ')[0]) ? p.code.split(' ')[0] : '');
  /** The stored shot of a kind nearest a place. */
  const shotAt = (list: StoredPoint[], kind: string, at: Grid) => [...list].filter((p) => kindOf(p) === kind).sort((a, b) => dist(a, at) - dist(b, at))[0];
  const slopeOf = (a: Grid3, b: Grid3) => (b.z - a.z) / dist(a, b);
  const OFFICE = '2026-08-24';

  // What the ramps that are there measure.
  {
    const rows = [...heading('THE CURB RAMPS THAT ARE THERE, from the topo of 19 and 20 August 2026')];
    rows.push(
      'These slopes are made up. No ramp here was measured, and nothing below says whether a real one',
      'meets any standard.',
      '',
      'Worked out from the shots at the corners of each ramp and of its warning surface. Limits used:',
      'ramp 8.33 percent, cross slope 2.0 percent, a landing at the top 48 in deep and no steeper than',
      '2.0 percent either way, warning surface 36 in deep.',
      '',
    );
    for (const r of oldRamps) {
      const [b0, b1, t1, t0] = r.box.map((p) => shotAt(topo, 'RAMP', p));
      const dome = r.domes.map((p) => shotAt(topo, 'DWS', p));
      const run = ((slopeOf(b0, t0) + slopeOf(b1, t1)) / 2) * 1;
      const cross = Math.abs(slopeOf(t0, t1));
      const depth = (dist(dome[0], dome[3]) + dist(dome[1], dome[2])) / 2;
      const lip = [-r.half, r.half].map((u) => shotAt(topo, 'TC', r.f.at(u, r.f.face(u))).z - shotAt(topo, 'GFL', r.f.at(u, r.f.face(u) - 0.15)).z);
      const flag = (bad: boolean, word = 'OVER') => (bad ? `   ${word}` : '');
      rows.push(
        `${r.where} (shots ${[b0, b1, t1, t0].map((p) => p.name).join(', ')})`,
        `  Width              ${usft((dist(b0, b1) + dist(t0, t1)) / 2, 2)} ft`,
        `  Length             ${usft((dist(b0, t0) + dist(b1, t1)) / 2, 2)} ft`,
        `  Running slope      ${pct(run)}${flag(run > 0.0833)}`,
        `  Cross slope        ${pct(cross)}${flag(cross > 0.02)}`,
        `  Lip at the gutter  ${usft((lip[0] + lip[1]) / 2, 2)} ft`,
        `  Warning surface    ${usft(depth, 2)} ft deep${flag(depth < ft(2.95), 'SHORT')}`,
      );
      if (spots.some((x) => x.pos === r.landing[0])) {
        const [l0, l1] = r.landing.map((p) => shotAt(topo, 'PCP', p));
        const fall = slopeOf(l0, l1);
        rows.push(`  Landing            none built. The walk behind the ramp falls ${pct(fall)} toward the street${flag(fall > 0.02)} (shots ${l0.name}, ${l1.name})`);
      } else rows.push('  Landing            none. The planter is 0.3 ft behind the top of the ramp');
      rows.push('');
    }
    rows.push('All three ramps are steeper than the limit, and none has a landing. The one at the south-west corner', 'is a single ramp for two crosswalks, and points into the middle of the intersection.', '');
    book.add(OFFICE, 'BC EXISTING RAMPS.txt', report(rows));
  }

  // The topo drawing: every line as it was coded, a symbol and a code at every single thing, spot elevations.
  const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
  const drawCenterline = (dxf: Dxf, layer: string) => {
    const { ap, turn } = centerline;
    const south = (station: number) => polar(ap, AZ_A + turn + 180, (STA_AP - station) * FT);
    const north = (station: number) => polar(ap, AZ_B + turn, station * FT);
    dxf.polyline(layer, [xy(south(66900)), xy(ap), xy(north(110))]);
    const tick = (at: Grid, az: number, text: string) => {
      dxf.line(layer, xy(polar(at, az + 90, ft(2))), xy(polar(at, az - 90, ft(2))));
      dxf.text(layer, xy(polar(at, az + 90, ft(3.5))), 1.2, text, 90 - (az + 90), 0);
    };
    for (const s of [66900, 66950, 67000]) tick(south(s), AZ_A + turn, `${Math.floor(s / 100)}+${String(s % 100).padStart(2, '0')} "A"`);
    tick(ap, AZ_A + turn, '670+12.93 "A" = 0+00 "B"');
    for (const s of [50, 100]) tick(north(s), AZ_B + turn, `${Math.floor(s / 100)}+${String(s % 100).padStart(2, '0')} "B"`);
  };
  {
    const LAYER: Record<string, [string, number]> = { TC: ['TOPO-CURB', 7], GFL: ['TOPO-FLOWLINE', 5], LIP: ['TOPO-LIP', 8], SW: ['TOPO-WALK', 9], BLD: ['TOPO-BLDG', 30], STR: ['TOPO-STRIPE', 2], RAMP: ['TOPO-RAMP', 6], DWS: ['TOPO-RAMP', 6], PLN: ['TOPO-PLANTER', 3] };
    const dxf = new Dxf().layer('CONTROL', 1).layer('CL-CR779', 1, 'CENTER').layer('TOPO-SPOT', 8).layer('TOPO-POINT', 4).layer('NOTE', 7);
    for (const [name, color] of Object.values(LAYER)) dxf.layer(name, color);
    const strings: { kind: string; pts: StoredPoint[]; closed: boolean }[] = [];
    const open = new Map<string, { kind: string; pts: StoredPoint[]; closed: boolean }>();
    for (const p of topo) {
      const id = lineOf(p);
      if (!id) continue;
      if (/ BL\b/.test(p.code) || !open.has(id)) {
        const s = { kind: kindOf(p), pts: [], closed: false };
        strings.push(s);
        open.set(id, s);
      }
      const s = open.get(id)!;
      s.pts.push(p);
      if (/ CL\b/.test(p.code)) s.closed = true;
    }
    for (const s of strings) if (LAYER[s.kind] && s.pts.length > 1) dxf.polyline(LAYER[s.kind][0], s.pts.map(xy), s.closed);
    for (const p of topo) {
      if (lineOf(p)) continue;
      const k = kindOf(p);
      if (k === 'ACP' || k === 'PCP') dxf.point('TOPO-SPOT', xy(p), p.z / FT).text('TOPO-SPOT', [p.e / FT + 0.3, p.n / FT - 0.25], 0.55, usft(p.z, 2));
      else dxf.circle('TOPO-POINT', xy(p), 0.4).text('TOPO-POINT', [p.e / FT + 0.7, p.n / FT + 0.3], 0.8, k);
    }
    for (const [name, p] of published) dxf.circle('CONTROL', xy(p), 0.6).line('CONTROL', [p.e / FT - 0.9, p.n / FT], [p.e / FT + 0.9, p.n / FT]).line('CONTROL', [p.e / FT, p.n / FT - 0.9], [p.e / FT, p.n / FT + 0.9]).text('CONTROL', [p.e / FT + 1.1, p.n / FT + 0.9], 1.2, `${name}  ${usft(p.z, 2)}`);
    drawCenterline(dxf, 'CL-CR779');
    const noteAt = P(-40, -36);
    const notes = [
      'HIGHWAY 9 AT BIG BASIN WAY (STATE ROUTE 236), BOULDER CREEK. FIELD WORK 18 TO 20 AUGUST 2026.',
      'CCS 1983 ZONE 3, EPOCH 2017.50, BY REAL-TIME NETWORK. NAVD 88 BY GNSS AT POINT 1 AND LEVELS. U.S. SURVEY FEET.',
      'CENTERLINE AND STATIONS ARE THOSE OF CORNER RECORD 779, FITTED TO STATE MARKS 900 AND 901 AS FOUND.',
      'SPOT ELEVATIONS ARE ON PAVEMENT AND ON WALKS. CURB SHOTS ARE AT EVERY CHANGE OF GRADE.',
      SIMULATED.toUpperCase(),
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [noteAt.e / FT, noteAt.n / FT - i * 2.2], 1.2, text);
    book.add(OFFICE, 'BC TOPO 2026-08.dxf', dxf.toString());
  }

  // ============================================================ the design comes back: what to stake
  const designDay = '2026-11-09';
  const stakeName = (d: DesignPoint) => (d.stake === d.pos ? d.name : `${d.name}OS`);
  {
    const rows = designPoints.flatMap((d) => {
      const point = `${d.name},${usft(d.pos.n)},${usft(d.pos.e)},${usft(d.z, 2)},${d.what}`;
      return d.stake === d.pos ? [point] : [point, `${d.name}OS,${usft(d.stake.n)},${usft(d.stake.e)},${usft(d.z, 2)},OS ${d.offset.toUpperCase()} OF ${d.name}`];
    });
    rows.push(...newStripe.map((x) => `${x.name},${usft(x.pos.n)},${usft(x.pos.e)},,${x.what}`));
    book.add(designDay, STAKE_FILE, `${rows.join('\r\n')}\r\n`);
    const dxf = new Dxf().layer('RAMP', 6).layer('RAMP-DWS', 2).layer('RAMP-LIMIT', 1, 'DASHED').layer('RAMP-POINT', 4).layer('RAMP-STAKE', 3).layer('RAMP-TEXT', 7).layer('STRIPE-NEW', 2).layer('CL-CR779', 1, 'CENTER').layer('NOTE', 7);
    for (const r of newRamps) {
      for (const l of r.outline) dxf.polyline('RAMP', l.map(xy), l.length > 2);
      dxf.polyline('RAMP-DWS', r.domes.map(xy), true).polyline('RAMP-LIMIT', r.limit.map(xy), true);
      const mid = r.f.at(0, r.kind === 'Parallel' ? 0.7 : r.run / 2);
      dxf.text('RAMP-TEXT', xy(mid), 1.6, `RAMP ${r.id}`, 0, 1);
      for (const d of r.points) {
        dxf.circle('RAMP-POINT', xy(d.pos), 0.25).text('RAMP-POINT', [d.pos.e / FT + 0.4, d.pos.n / FT + 0.2], 0.6, `${d.name} ${usft(d.z, 2)}`);
        if (d.stake !== d.pos) dxf.circle('RAMP-STAKE', xy(d.stake), 0.18).line('RAMP-STAKE', xy(d.pos), xy(d.stake));
      }
    }
    dxf.polyline('STRIPE-NEW', newStripe.map((x) => xy(x.pos)));
    for (const x of newStripe) dxf.circle('RAMP-POINT', xy(x.pos), 0.25).text('RAMP-POINT', [x.pos.e / FT + 0.4, x.pos.n / FT - 0.9], 0.6, x.name);
    dxf.text('STRIPE-NEW', xy(P(1.2, -8.6)), 0.8, 'NEW SOUTH LINE OF CROSSWALK', 90 - azimuth(newStripe[0].pos, newStripe[1].pos), 1);
    drawCenterline(dxf, 'CL-CR779');
    const noteAt = P(-40, -36);
    const notes = [
      'CURB RAMPS A TO D, HIGHWAY 9 AT BIG BASIN WAY. DESIGN POINTS AND GRADES FOR STAKING.',
      'RAMPS 7.5 PERCENT OR FLATTER, LANDINGS 1.5 PERCENT, RAMPS AND LANDINGS 5.00 FT WIDE, WARNING SURFACE 3.00 FT DEEP.',
      'DASHED LINE IS THE LIMIT OF CONCRETE REMOVAL. SMALL CIRCLES ARE WHERE THE OFFSET STAKES GO.',
      'FLOWLINE AND TOP OF CURB MATCH WHAT IS THERE AT THE ENDS OF THE WORK. CONTROL DISK 900 IS INSIDE THE LIMIT AT RAMP C.',
      'RAMP C IS SOUTH OF THE CROSSWALK AS PAINTED: THE SOUTH LINE IS PAINTED AGAIN FROM X1 TO X2. THE PORCH POST AT RAMP A STAYS, IN THE FLARE.',
      SIMULATED.toUpperCase(),
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [noteAt.e / FT, noteAt.n / FT - i * 2.2], 1.2, text);
    book.add(designDay, 'BC RAMP DESIGN.dxf', dxf.toString());
    book.add(
      designDay,
      'BC STAKING REQUEST.txt',
      report([
        ...heading('STAKING REQUEST'),
        'Asked for 2026-11-05. Stakes wanted 2026-11-10: the concrete is cut on 2026-11-12.',
        '',
        `Stake the ${designPoints.length} design points of curb ramps A to D in ${STAKE_FILE}, at the offsets listed there.`,
        'The drawing is BC RAMP DESIGN.dxf.',
        '',
        ...newRamps.map((r) => `  Ramp ${r.id}  ${r.where}. ${r.kind}. ${r.points.length} points.`),
        '',
        'Marks: a nail and washer in concrete or pavement, a hub and tack in the planter. Paint the point,',
        'the offset and the cut or fill beside each. Grades to the hundredth of a foot.',
        'Where a point is marked "match existing", paint it on the curb and say what it reads against the design.',
        '',
        'Control disk 900 is inside the limit of removal at ramp C. Tie it out before the corner is cut,',
        'and set it again when the new walk has cured.',
        '',
        'The crosswalk on Highway 9 gets a new south line, to take in ramp C: paint its two ends, X1 and X2.',
        '',
        'Wanted the same day: a cut sheet.',
        '',
      ]),
    );
  }

  // ============================================================ staking day
  const stakeDay = '2026-11-10';
  const cutFill = (designZ: number, z: number) => {
    const d = Number(((designZ - z) / FT).toFixed(2));
    return d === 0 ? 'GRADE' : `${d < 0 ? 'C' : 'F'} ${Math.abs(d).toFixed(2)}`;
  };
  const TIES = [
    { name: 'RM1', at: P(-4.33, -14.2), monument: 'Nail and washer', where: 'top of curb' },
    { name: 'RM2', at: P(-9.4, -13.4), monument: 'Lead and tack', where: 'lot paving south of the planter' },
    { name: 'RM3', at: P(-6.3, -15.6), monument: 'Nail and washer', where: 'walk' },
    { name: 'RM4', at: P(-3.3, -14.8), monument: 'Mag nail', where: 'pavement at the lip of gutter' },
  ];
  const tape = rng.fork('tape');
  const taped = (a: Grid, b: Grid) => Number(usft(dist(a, b) + tape.normal(0, 0.002), 2));
  const tiesBefore = TIES.map((t) => taped(t.at, m900));
  const tiePoints: StoredPoint[] = [];
  const stakes: { d: DesignPoint; p: StoredPoint }[] = [];
  const stripeStakes: StoredPoint[] = [];
  let checked900: StoredPoint;
  {
    const job = new Job({ name: 'BC STAKE 1110', zone, project: PROJECT, created: '2026-11-09T16:05:31', controllerSerial: kit.controller, projectHeight: 150, geoidN: site.geoidN, rng: rng.fork('stake job'), linked: [CONTROL_FILE, STAKE_FILE] });
    keyInControl(job);
    job.open(`${stakeDay}T07:41:12`);
    job.note('Stake ramps A to D from BC RAMP STAKEOUT. Tie out disk 900 first: it comes out with the corner at ramp C.');
    job.wait(520).connect(kit.gun, { pressure: 1004, temperature: 9 });
    const crew = new Crew({ job, ground: before, mode: 'ts', next: 5000, rng: rng.fork('stake crew'), marks, control: stations, reach: 130, rod, settle: [10, 22], blunder: 0 });
    crew.standAt(marks.get('2')!);
    crew.setup('2');
    checked900 = crew.check('900');
    for (const [i, t] of TIES.entries()) {
      // Set the mark, then tape it to the disk.
      job.wait(crew.rng.uniform(200, 340));
      tiePoints.push(crew.shot('RFM', { ...t.at, z: before(t.at) + 0.002 }, { name: t.name, attrs: { Monument: t.monument, Marking: t.name, 'Corner ID': 'Control disk 900', 'Record call': `${tiesBefore[i].toFixed(2)} ft to the disk, taped` }, note: i ? undefined : 'Reference marks for 900, all outside the limit of removal' }));
    }
    const stakeRamp = (r: NewRamp) => {
      job.note(`Ramp ${r.id}`);
      for (const d of r.points) {
        // Turn to the point, mark it, drill and drive the nail, then store what was set.
        job.wait(crew.rng.uniform(75, 160));
        const at = { n: d.stake.n + crew.rng.normal(0, 0.0025), e: d.stake.e + crew.rng.normal(0, 0.0025) };
        const p = crew.shot('STK', { ...at, z: d.existing ?? before(at) + (d.mark === 'Hub and tack' ? 0.035 : 0.002) }, {
          kind: 'stake',
          design: { name: stakeName(d), code: d.short, pos: { ...d.stake, z: d.z } },
          attrs: { Stake: d.mark, For: d.purpose, Offset: d.stake === d.pos ? 'On the point' : d.offset },
          attrsOf: (m) => ({ 'Cut or fill': cutFill(d.z, m.z) }),
        });
        stakes.push({ d, p });
      }
    };
    const stakeStripe = (x: (typeof newStripe)[number]) => {
      job.wait(crew.rng.uniform(60, 130));
      const at = { n: x.pos.n + crew.rng.normal(0, 0.004), e: x.pos.e + crew.rng.normal(0, 0.004) };
      stripeStakes.push(crew.shot('STK', { ...at, z: before(at) }, { kind: 'stake', design: { name: x.name, code: 'STR', pos: { ...x.pos, z: 0 }, noElevation: true }, attrs: { Stake: 'Paint mark', For: 'Other', Offset: 'On the point' }, note: 'End of the new south line of the crosswalk' }));
    };
    stakeRamp(rampC);
    stakeStripe(newStripe[0]);
    stakeRamp(rampB);
    crew.setup('1');
    stakeRamp(rampD);
    stakeStripe(newStripe[1]);
    stakeRamp(rampA);
    job.note('All stakes painted with point, offset and grade. Told the foreman which nails are the ties for 900 and to leave them be.');
    book.add(stakeDay, `${job.opts.name}.jxl`, job.toJxl());

    const rows = [...heading(`CUT SHEET, staked ${stakeDay}`)];
    rows.push('Elevations in US survey feet. C is a cut from the stake down to the design grade, F a fill up to it.', 'Offsets are from the design point to the stake.', '');
    for (const r of newRamps) {
      rows.push(`RAMP ${r.id}: ${r.where}. ${r.kind}.`, 'Stake  Point  What                                            Offset                    Design    Stake   Grade');
      for (const s of stakes.filter((x) => x.d.ramp === r.id)) {
        rows.push(`${s.p.name.padEnd(7)}${s.d.name.padEnd(7)}${s.d.what.padEnd(48)}${(s.d.stake === s.d.pos ? 'On the point' : s.d.offset).padEnd(24)}${col(usft(s.d.z, 2), 8)}${col(usft(s.p.z, 2), 9)}   ${cutFill(s.d.z, s.p.z)}`);
      }
      rows.push('');
    }
    rows.push('CROSSWALK ON HIGHWAY 9: the ends of its new south line. Paint marks on the pavement, no grade.', 'Stake  Point  What', ...newStripe.map((x, i) => `${stripeStakes[i].name.padEnd(7)}${x.name.padEnd(7)}${x.what}`), '');
    const off = stakes.map((s) => dist(s.p, s.d.stake));
    rows.push(`${stakes.length} ramp stakes. They are within ${usft(Math.max(...off), 2)} ft of where they were meant to go; ${usft(off.reduce((a, b) => a + b, 0) / off.length, 3)} ft on average.`, `Instrument on 2 for ramps C and B, on 1 for ramps D and A. Disk 900 checked from 2 before the ties were set: ${usft(dist(checked900, published.get('900')!), 3)} ft horizontal, ${usft(Math.abs(checked900.z - published.get('900')!.z), 3)} ft vertical.`, '');
    book.add(stakeDay, 'BC CUT SHEET 1110.txt', report(rows));
  }

  // ============================================================ after the pour: the ramps checked, the disk set again
  const asDay = '2026-12-08';
  {
    const job = new Job({ name: 'BC ASBUILT 1208', zone, project: PROJECT, created: '2026-12-07T14:22:40', controllerSerial: kit.controller, projectHeight: 150, geoidN: site.geoidN, rng: rng.fork('asbuilt job'), linked: [CONTROL_FILE, STAKE_FILE] });
    keyInControl(job);
    job.open(`${asDay}T08:12:26`);
    job.note('Ramps A to D were poured 11/19 to 11/24. Check them against the design, then set 900 again and check its ties.');
    job.wait(540).connect(kit.gun, { pressure: 1011, temperature: 7 });
    const crew = new Crew({ job, ground: built, mode: 'ts', next: 7000, rng: rng.fork('asbuilt crew'), marks, control: ['1', '2', '3', '4', '5'], reach: 130, rod, settle: [10, 22], blunder: 0 });
    crew.standAt(marks.get('2')!);
    crew.setup('2');
    const asBuilt = new Map<string, StoredPoint>();
    let string = 0;
    const checkRamp = (r: NewRamp) => {
      job.note(`Ramp ${r.id}`);
      for (const d of r.points) {
        // The rod goes on the point; the concrete under it is what is just inside the edge.
        const inside = r.f.at(d.u - Math.sign(d.u) * 0.02, d.short === 'BL' || d.short === 'BW' ? d.v - 0.03 : d.v + 0.02);
        const pos = { n: d.pos.n + crew.rng.normal(0, 0.004), e: d.pos.e + crew.rng.normal(0, 0.004) };
        asBuilt.set(d.name, crew.shot('ASB', { ...pos, z: d.existing ?? built(inside) }, { kind: 'stake', design: { name: d.name, code: d.short, pos: { ...d.pos, z: d.z } }, attrs: { Of: `${d.name} ${d.what.toLowerCase()}`, Design: usft(d.z, 2) } }));
      }
      // The ramp and its warning surface as they are now, for the map.
      string++;
      const outline = r.kind === 'Parallel' ? [r.outline[1][0], r.outline[2][1], r.outline[2][2], r.outline[1][3]] : r.outline[0];
      const middle = r.kind === 'Parallel' ? (built(r.f.at(-HALF - r.run + 0.1, 0.7)) - built(r.f.at(-HALF, 0.7))) / (r.run - 0.1) : (built(r.f.at(0, r.run)) - built(r.f.at(0, 0.15))) / (r.run - 0.15);
      outline.forEach((p, i) => crew.shot(`RAMP${string}${i === 0 ? ' BL' : i === outline.length - 1 ? ' CL' : ''}`, { ...p, z: built(p) }, { attrs: i ? undefined : { Ramp: r.kind, 'Warning surface': 'Yes', Slope: `${(middle * 100 + crew.rng.normal(0, 0.12)).toFixed(1)}%` }, note: i ? undefined : 'Slope by 2 ft digital level' }));
      r.domes.forEach((p, i) => crew.shot(`DWS${string}${i === 0 ? ' BL' : i === r.domes.length - 1 ? ' CL' : ''}`, { ...p, z: built(p) }));
    };
    checkRamp(rampC);
    checkRamp(rampB);
    // The crosswalk's new south line, as painted.
    newStripe.forEach((x, i) => {
      const at = { n: x.pos.n + crew.rng.normal(0, 0.012), e: x.pos.e + crew.rng.normal(0, 0.012) };
      crew.shot(`STR1${i ? '' : ' BL'}`, { ...at, z: built(at) }, { attrs: crosswalk, quick: i > 0, note: i ? undefined : 'New south line of the crosswalk, painted 12/03' });
    });
    // The disk: staked from control where the old one was, drilled and set in the new walk.
    job.note('Set 900 again. Staked from 2 to the control coordinates, drilled the new walk, disk in epoxy.');
    job.wait(crew.rng.uniform(1300, 1700));
    const at900 = { n: m900.n + crew.rng.normal(0, 0.003), e: m900.e + crew.rng.normal(0, 0.003) };
    const set900 = crew.shot('SET', { ...at900, z: built(at900) + 0.002 }, {
      name: '900R',
      kind: 'stake',
      design: { name: '900', code: 'CP', pos: published.get('900')!, noElevation: true },
      attrs: { Action: 'Reset', Monument: 'Brass disk', Size: '2 in', Marking: 'CONTROL 900 RESET 2026', 'Set in': 'Sidewalk', 'Position from': 'Stakeout of computed point', Record: 'CR 779' },
      note: 'Old disk went out with the walk on 11/12. Elevation is new: the walk is new.',
    });
    const tiesAfter = TIES.map((t) => taped(t.at, at900));
    crew.setup('1');
    checkRamp(rampD);
    checkRamp(rampA);
    job.note('Ramp C landing reads steep toward the street. Told the inspector on site.');
    book.add(asDay, `${job.opts.name}.jxl`, job.toJxl());

    // The ramps against the limits.
    const rows = [...heading(`THE NEW CURB RAMPS AS BUILT, measured ${asDay}`)];
    rows.push(
      'No such ramps were built. These slopes are made up and say nothing about the real ones.',
      '',
      'Worked out from the as-built shots at the design points. Limits used: ramp 8.33 percent, cross',
      'slope 2.0 percent, landing 2.0 percent either way and 48 in deep, ramp 48 in wide.',
      'The drawings call for ramps of 7.5 percent or flatter and landings of 1.5 percent.',
      '',
    );
    const M = (name: string) => asBuilt.get(name)!;
    const flag = (bad: boolean) => (bad ? '   OVER' : '');
    const worst: string[] = [];
    for (const r of newRamps) {
      const id = r.id;
      const off = r.points.map((d) => M(d.name).z - d.z);
      rows.push(`RAMP ${id}: ${r.where}. ${r.kind}.`);
      if (r.kind === 'Parallel') {
        const west = (slopeOf(M(`${id}3`), M(`${id}1`)) + slopeOf(M(`${id}4`), M(`${id}2`))) / 2;
        const east = (slopeOf(M(`${id}5`), M(`${id}7`)) + slopeOf(M(`${id}6`), M(`${id}8`))) / 2;
        const alongIt = Math.abs((slopeOf(M(`${id}3`), M(`${id}5`)) + slopeOf(M(`${id}4`), M(`${id}6`))) / 2);
        const across = Math.abs((slopeOf(M(`${id}3`), M(`${id}4`)) + slopeOf(M(`${id}5`), M(`${id}6`))) / 2);
        rows.push(
          `  West ramp          ${pct(west)} over ${usft(dist(M(`${id}1`), M(`${id}3`)), 2)} ft${flag(west > 0.0833)}`,
          `  East ramp          ${pct(east)} over ${usft(dist(M(`${id}5`), M(`${id}7`)), 2)} ft${flag(east > 0.0833)}`,
          `  Landing            ${usft(dist(M(`${id}3`), M(`${id}5`)), 2)} ft long, ${usft(dist(M(`${id}3`), M(`${id}4`)), 2)} ft from back of curb to back of walk`,
          `  Landing slopes     ${pct(alongIt)} along the curb${flag(alongIt > 0.02)}, ${pct(across)} toward the street${flag(across > 0.02)}`,
        );
        if (west > 0.0833 || east > 0.0833 || alongIt > 0.02 || across > 0.02) worst.push(id);
      } else {
        const run = (slopeOf(M(`${id}3`), M(`${id}5`)) + slopeOf(M(`${id}4`), M(`${id}6`))) / 2;
        const cross = Math.abs(slopeOf(M(`${id}5`), M(`${id}6`)));
        const back = (slopeOf(M(`${id}5`), M(`${id}7`)) + slopeOf(M(`${id}6`), M(`${id}8`))) / 2;
        const side = Math.abs(slopeOf(M(`${id}7`), M(`${id}8`)));
        rows.push(
          `  Ramp               ${pct(run)} over ${usft((dist(M(`${id}3`), M(`${id}5`)) + dist(M(`${id}4`), M(`${id}6`))) / 2, 2)} ft, ${usft(dist(M(`${id}5`), M(`${id}6`)), 2)} ft wide${flag(run > 0.0833)}`,
          `  Cross slope        ${pct(cross)} at the top of the ramp${flag(cross > 0.02)}`,
          `  Landing            ${usft((dist(M(`${id}5`), M(`${id}7`)) + dist(M(`${id}6`), M(`${id}8`))) / 2, 2)} ft deep`,
          `  Landing slopes     ${pct(back)} toward the street${flag(Math.abs(back) > 0.02)}, ${pct(side)} across${flag(side > 0.02)}`,
        );
        if (run > 0.0833 || cross > 0.02 || Math.abs(back) > 0.02 || side > 0.02) worst.push(id);
      }
      rows.push(`  Against the design ${r.points.length} points, from ${(Math.min(...off) / FT).toFixed(2)} to ${(Math.max(...off) / FT >= 0 ? '+' : '') + (Math.max(...off) / FT).toFixed(2)} ft. Plus is high.`, '');
    }
    rows.push(worst.length ? `Over a limit: ramp ${worst.join(', ramp ')}. The inspector was told on site the same day.` : 'Nothing is over a limit.', 'The instrument is good to about 0.01 ft on a shot, which is 0.2 percent over a landing this size:', 'a slope within that of a limit wants a digital level laid on it before anyone is told to break concrete.', '');
    book.add(asDay, 'BC RAMP CHECK 1208.txt', report(rows));

    // The disk and its ties.
    const old900 = published.get('900')!;
    book.add(
      asDay,
      'BC CONTROL 900 TIES.txt',
      report([
        ...heading('CONTROL DISK 900: TIED OUT AND SET AGAIN'),
        '900 is the state brass disk that Corner Record 779 calls PM 13.00, in the walk at the south-west',
        'corner. It stood inside the limit of removal for ramp C.',
        '',
        `Before the work, ${stakeDay}. Four reference marks set outside the limit and taped to the disk:`,
        '',
        'Mark  What                                                Taped    By coordinates',
        ...TIES.map((t, i) => `${t.name.padEnd(6)}${`${t.monument} in ${t.where}`.padEnd(50)}${col(tiesBefore[i].toFixed(2), 7)} ft${col(usft(dist(tiePoints[i], old900), 2), 12)} ft`),
        '',
        `After the work, ${asDay}. A new 2 in brass disk, stamped CONTROL 900 RESET 2026, set in the new walk at the`,
        'coordinates of the old one, staked from point 2. The same four marks taped to it:',
        '',
        'Mark   Before     After   Difference',
        ...TIES.map((t, i) => `${t.name.padEnd(6)}${col(tiesBefore[i].toFixed(2), 7)}${col(tiesAfter[i].toFixed(2), 10)}${col((tiesAfter[i] - tiesBefore[i] >= 0 ? '+' : '') + (tiesAfter[i] - tiesBefore[i]).toFixed(2), 11)} ft`),
        '',
        `As stored, the new disk (900R) is ${usft(dist(set900, old900), 3)} ft from the coordinates of the old one.`,
        `Its elevation is ${usft(set900.z, 2)} ft. The old disk was at ${usft(old900.z, 2)} ft: the walk is new, and the old elevation is gone with it.`,
        'The horizontal coordinates of 900 stand. Level the new disk from point 2 before using its elevation.',
        'Still to do: the corner record for the reset.',
        '',
      ]),
    );
  }

  if (process.env.SHOWCASE_QA) {
    const kinds = new Map<string, number>();
    for (const p of topo) kinds.set(kindOf(p), (kinds.get(kindOf(p)) ?? 0) + 1);
    console.log(`topo shots: ${topo.length}  ${[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' ')}`);
  }
  return book;
}
