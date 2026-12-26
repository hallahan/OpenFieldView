// Longview Drive at Main Street (State Route 152), Watsonville, California:
// a boundary and topographic survey of a strip of city land, of the kind made
// before a sidewalk or small park is designed.
//
// The land is real, and its lines are taken from a real map: Record of
// Survey, Volume 141 of Maps, page 40, Santa Cruz County Records, filed in
// 2025, maps this strip and the monuments along it. The license numbers on
// their caps and tags are left out on purpose. The dimensions below are read from that map,
// and the simulated crew finds the monuments where the map puts them. Curbs,
// walks, poles and trees are where the aerial photo shows them. No field
// measurement here was made by anyone: the survey itself is made up.

import { writeFileSync } from 'node:fs';
import { Book } from '../lib/book.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { fetchDatasheets } from '../lib/fetch.ts';
import { FT, ZONES, azimuth, dist, toGrid, type Grid, type Grid3 } from '../lib/geo.ts';
import { fetchPicture } from '../lib/image.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs } from '../lib/job.ts';
import { along, clip, lengthOf, offset, project, resample, side, spline, stationsOf, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { smoothValues } from '../lib/terrain.ts';
import { onEdge } from '../lib/trace.ts';

type Pair = [number, number];
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- the recorded map
// Bearings and distances as Volume 141 of Maps, page 40 shows them measured,
// in feet. One bearing on the map (the 44.32 ft line at the west end) reads
// northwest where the drawing and the closure show northeast.

type Quad = 'NE' | 'SE' | 'SW' | 'NW';
const bearing = (q: Quad, d: number, m: number, s: number) => {
  const a = d + m / 60 + s / 3600;
  return q === 'NE' ? a : q === 'SE' ? 180 - a : q === 'SW' ? 180 + a : 360 - a;
};
interface Ft {
  n: number;
  e: number;
}
const go = (p: Ft, az: number, d: number): Ft => ({ n: p.n + d * Math.cos(az * RAD), e: p.e + d * Math.sin(az * RAD) });

function recordOfSurvey() {
  const p1: Ft = { n: 0, e: 0 };
  const pipe = go(p1, bearing('NE', 12, 47, 5), 44.32);
  const p2 = go(pipe, bearing('SE', 69, 54, 34), 42.3);
  const conc = go(p2, bearing('SE', 69, 54, 34), 96.84);
  const ne = go(conc, bearing('SE', 78, 27, 54), 334.26);
  const se = go(ne, bearing('SW', 11, 32, 6), 33.94);
  const p4 = go(se, bearing('NW', 77, 12, 55), 88.83);
  const tagE = go(p4, bearing('SW', 12, 47, 5), 22.97);
  const tagW = go(tagE, bearing('NW', 77, 12, 55), 308.51);
  const p3 = go(tagW, bearing('NE', 12, 47, 5), 22.97);
  const tagged = go(p2, bearing('NW', 37, 11, 26), 61.62);
  const axle = go(pipe, bearing('NW', 69, 39, 4), 30.83);
  // The centerline monuments. The disk in Pennsylvania Drive is 29.77 ft up
  // that street's centerline from the strip's north line. The map does not
  // say how far along the north line the centerline crosses: 30.2 ft from
  // the corner nail fits its drawing, and puts the old right-of-way line
  // through the tagged pipe 25.00 ft from the centerline it runs beside.
  const foot = go(ne, bearing('NW', 78, 27, 54), 30.2);
  const m3 = go(foot, bearing('NE', 11, 32, 6), 29.77);
  const m2 = go(m3, bearing('NW', 78, 22, 47), 380.08);
  const m1 = go(m2, bearing('NW', 37, 11, 26), 91.21);
  return { p1, pipe, p2, conc, ne, se, p4, tagE, tagW, p3, tagged, axle, m1, m2, m3 };
}

/** Where the median disk is on the photo, in meters east and north of the site's middle. */
const DISK: Pair = [Number(process.env.SHOWCASE_M3E ?? 11.4), Number(process.env.SHOWCASE_M3N ?? -2.2)];

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('longview');
  const site = await Site.open({ zone, lat: 36.9169, lon: -121.7717, halfN: 100, halfE: 175, seed: 'longview', pixel: 1 });
  const pic = await fetchPicture(site.bbox, 0.12);
  const O = site.center;
  /** A place picked off the photo, in meters east and north of the site's middle. */
  const P = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  const L = (pairs: Pair[]): Line => pairs.map(([e, n]) => P(e, n));
  const local = (p: Grid): Pair => [Number((p.e - O.e).toFixed(2)), Number((p.n - O.n).toFixed(2))];

  // The map's bearings are on the grid, and it shows the curbs and walks
  // beside its lines. With the median disk put here, the photo's curbs lie
  // against the boundary as the map draws them: the highway's line along the
  // back of its curb, Longview's centerline 5 ft inside its south edge of
  // pavement, the west line 3 ft behind the walk of the short street.
  const rec = recordOfSurvey();
  const M3 = P(...DISK);
  const onGrid = (p: Ft): Grid => ({ n: M3.n + (p.n - rec.m3.n) * FT, e: M3.e + (p.e - rec.m3.e) * FT });
  const R = Object.fromEntries(Object.entries(rec).map(([k, p]) => [k, onGrid(p)])) as Record<keyof typeof rec, Grid>;

  // ------------------------------------------------------------ what the photo shows
  const join = (...lines: Line[]): Line => lines.flatMap((l, i) => (i ? l.slice(1) : l));
  // Longview Drive: a curb and walk on the north side, a bare pavement edge on the south.
  const northCurb = join(
    L([[-99, 28.6], [-65, 21.9], [-20, 12.2], [-9.5, 10.0]]),
    spline(L([[-9.5, 10.0], [-6, 9.4], [-3, 9.1], [-1, 9.2], [1, 9.8], [3, 11], [4.5, 12.4], [5.6, 14.9], [6.2, 20], [6.9, 25]]), 0.75),
  );
  const lvEdge = resample(onEdge(site, pic, L([[-99.5, 20.4], [-77, 16.5], [-50, 9.6], [-30, 5.3], [-18, 2.6], [-10, 0.6], [-5.6, -0.4]]), { window: 0.9 }), 3);
  // The short street from Longview down to the highway, at the west end.
  const westCurb = spline(L([[-118.6, 21], [-119.8, 14.2], [-121.0, 10], [-121.7, 6], [-122.1, 3.6], [-123.2, 1.7], [-125.6, 0.7], [-128, 0.4]]), 0.75);
  const westWalk = spline(L([[-120.5, 21], [-121.5, 14.5], [-122.7, 10], [-123.5, 6], [-124.1, 3.9]]), 0.75);
  // The curb that starts on Longview's south side, turns down the short street,
  // runs along the highway and turns up Pennsylvania Drive: one curb, with its walk.
  const southCurb = join(
    spline(L([[-100.3, 20.3], [-104.5, 20.4], [-107.6, 19.2], [-109.6, 17], [-110.6, 14.5], [-110.9, 12], [-111.0, 8], [-110.8, 4], [-110.2, 1.2], [-108.6, -1.3], [-106, -3.3]]), 0.75),
    L([[-106, -3.3], [-99, -5.0], [-24, -22.0], [-18, -23.3]]),
    spline(L([[-18, -23.3], [-11, -24.6], [-9.5, -24.6], [-7.5, -24.2], [-5.5, -23.3], [-3.8, -21.9], [-2.4, -20.1], [-1.3, -18], [-0.6, -16], [0, -14], [0.5, -12], [0.8, -10], [0.9, -8], [0.7, -6], [0.2, -4], [-1, -2.3]]), 0.6),
  );
  const southWalk = join(
    spline(L([[-100.3, 18.2], [-103, 18.3], [-105.5, 17.6], [-107.3, 16], [-108.3, 14], [-108.6, 12], [-108.8, 8], [-108.7, 4], [-108.5, 1], [-108.4, -0.9]]), 0.75),
    L([[-108.4, -0.9], [-95, -4.0], [-24, -20.2], [-18, -21.3]]),
    spline(L([[-18, -21.3], [-12, -22.0], [-8, -21.8], [-6, -21], [-4.5, -19.8], [-3.3, -18], [-2.5, -16], [-1.9, -14], [-1.4, -12], [-1.1, -10], [-1.0, -8], [-1.3, -6], [-2.2, -4.5]]), 0.6),
  );
  // The narrow median in Pennsylvania Drive. The street's centerline runs up
  // its west edge, which is where the map shows the disk.
  const upStreet = bearing('NE', 11, 32, 6);
  const median: Line = [side(M3, upStreet, -0.15, -11), side(M3, upStreet, -0.15, 7.6), side(M3, upStreet, 0.4, 8.2), side(M3, upStreet, 0.95, 7.6), side(M3, upStreet, 0.95, -11)];

  const TREES: { at: Pair; code: 'TRD' | 'TRC'; species: string; trunk: number; canopy: number }[] = [
    { at: [-106.0, 2.4], code: 'TRD', species: 'Eucalyptus', trunk: 34, canopy: 38 },
    { at: [-100.4, -0.6], code: 'TRD', species: 'Eucalyptus', trunk: 28, canopy: 34 },
    { at: [-93.2, 0.2], code: 'TRC', species: 'Cypress', trunk: 30, canopy: 30 },
    { at: [-86.5, -2.6], code: 'TRC', species: 'Cypress', trunk: 36, canopy: 36 },
    { at: [-79.3, -3.9], code: 'TRC', species: 'Cypress', trunk: 26, canopy: 28 },
    { at: [-68.2, -6.1], code: 'TRD', species: 'Eucalyptus', trunk: 22, canopy: 26 },
    { at: [-53.6, -10.4], code: 'TRC', species: 'Pine', trunk: 14, canopy: 18 },
    { at: [-46.1, -5.2], code: 'TRC', species: 'Cypress', trunk: 32, canopy: 30 },
    { at: [-36.4, -9.3], code: 'TRC', species: 'Cypress', trunk: 40, canopy: 40 },
    { at: [-31.2, -13.2], code: 'TRC', species: 'Cypress', trunk: 24, canopy: 26 },
    { at: [-26.8, -16.6], code: 'TRD', species: 'Eucalyptus', trunk: 20, canopy: 24 },
  ];
  const underTrees = (p: Grid) => TREES.reduce((m, t) => Math.max(m, 1 - dist(p, P(...t.at)) / (t.canopy * FT * 0.62)), 0);

  // ------------------------------------------------------------ the ground
  const soft = (p: Grid, r = 0.8) => (2 * site.z(p) + site.z({ n: p.n + r, e: p.e }) + site.z({ n: p.n - r, e: p.e }) + site.z({ n: p.n, e: p.e + r }) + site.z({ n: p.n, e: p.e - r })) / 6;
  /**
   * A curb is too small for the elevation model to show. The model is good
   * out in the street, so the gutter is put where the pavement runs down to
   * it from there, the curb's top is a curb's height above that, and the walk
   * behind falls gently to the curb.
   */
  interface Curb {
    tc: Line;
    /** Which side of the line the street is on: 1 right, -1 left. */
    street: 1 | -1;
    /** How wide the walk behind it is, meters. */
    walk: number;
    /** The walk's level behind the curb, were it not cut down for a ramp. */
    base: (s: number) => number;
    flow: (s: number) => number;
    top: (s: number) => number;
  }
  /** How far out from a curb the elevation model is taken as the pavement, meters. */
  const OUT = 2.2;
  const makeCurb = (tc: Line, street: 1 | -1, walk: number, phase: number, ramps: Grid[] = []): Curb => {
    const pts = resample(tc, 1);
    const st = stationsOf(pts);
    const zs = smoothValues(
      pts.map((_, i) => {
        const a = along(pts, st[i]);
        return soft(side(a.p, a.az, street * OUT)) - 0.03 - 0.02 * (OUT - 0.61);
      }),
      9,
    );
    const flow = (s: number) => {
      let i = 0;
      while (i < st.length - 2 && st[i + 1] < s) i++;
      const f = Math.max(0, Math.min(1, (s - st[i]) / (st[i + 1] - st[i])));
      return zs[i] * (1 - f) + zs[i + 1] * f;
    };
    const height = (s: number) => 0.148 + 0.011 * Math.sin(s / 13 + phase);
    const base = (s: number) => flow(s) + height(s);
    const at = ramps.map((p) => project(tc, p).s);
    /** How far the curb is cut down for a ramp here, 0 to 1. */
    const drop = (s: number) => at.reduce((m, r) => Math.max(m, Math.max(0, Math.min(1, (2.6 - Math.abs(s - r)) / 1.5))), 0);
    return { tc, street, walk, base, flow, top: (s) => flow(s) + Math.max(0.012, height(s) * (1 - drop(s))) };
  };
  const RAMPS = { main: P(-8.4, -24.4), longview: P(-1.0, -2.6) };
  const cNorth = makeCurb(northCurb, 1, 1.5, 0.4);
  const cSouth = makeCurb(southCurb, 1, 1.9, 2.1, [RAMPS.main, RAMPS.longview]);
  const cWest = makeCurb(westCurb, -1, 1.9, 4.0);
  const curbs = [cNorth, cSouth, cWest];
  const mix = (a: number, b: number, w: number) => a + (b - a) * Math.max(0, Math.min(1, w));
  const ground = (p: Grid): number => {
    const dem = soft(p);
    let best: { d: number; z: number } | undefined;
    for (const c of curbs) {
      const q = project(c.tc, p);
      const d = q.o * c.street;
      if ((q.s < 0.05 || q.s > lengthOf(c.tc) - 0.05) && Math.abs(d) > 1) continue;
      if (d > OUT + 1.5 || d < -c.walk - 1) continue;
      const f = c.flow(q.s);
      let z: number;
      if (d >= 0.15) z = mix(d <= 0.61 ? f + (0.03 * (d - 0.15)) / 0.46 : f + 0.03 + 0.02 * (d - 0.61), dem, (d - OUT) / 1.5);
      else if (d >= 0) z = f;
      else {
        // The walk rises from a cut-down curb to its own level, and falls a little toward the street.
        const walk = c.top(q.s) + (c.base(q.s) - c.top(q.s)) * Math.min(1, -d / 1.5) + 0.015 * -d;
        z = mix(walk, dem, -d - c.walk);
      }
      if (!best || Math.abs(d) < best.d) best = { d: Math.abs(d), z };
    }
    return best ? best.z : dem;
  };
  const at3 = (p: Grid, dz = 0): Grid3 => ({ ...p, z: ground(p) + dz });
  // West of the short street's walk the neighboring lot is under trees.
  const sky = (p: Grid) => Math.min(0.85, 0.08 + 0.9 * underTrees(p) + (local(p)[0] < -122.6 ? 0.6 : 0));

  // ------------------------------------------------------------ monuments and control
  interface Monument {
    name: string;
    key: keyof typeof rec;
    truth: Grid3;
    attrs: Attrs;
    what: string;
  }
  const noise = rng.fork('monuments');
  const found = (name: string, key: keyof typeof rec, dz: number, what: string, attrs: Attrs): Monument => {
    const p = R[key];
    // A monument is never quite where the map's arithmetic puts it.
    const q = { n: p.n + noise.normal(0, 0.004), e: p.e + noise.normal(0, 0.004) };
    return { name, key, truth: at3(q, dz), attrs: { ...attrs, Condition: 'Good' }, what };
  };
  const well = { Monument: 'Monument in well', Size: '2-1/2 in brass disk', Marking: 'Tagged, number left out', 'Set in': 'Monument well', Origin: 'Licensed surveyor of record', Record: '67 M 11' };
  const pipe = { Monument: 'Iron pipe with cap', Size: '1/2 in', Marking: 'Cap, number left out', 'Set in': 'Ground', Origin: 'Licensed surveyor of record', Corner: 'Property corner', Record: '141 M 40' };
  const tag = { Monument: 'Nail and tag', Marking: 'CALIF DOT', Origin: 'Agency', Corner: 'Right of way', Record: '115 M 13' };
  const monuments: Monument[] = [
    found('101', 'm1', -0.21, 'FD 2.5" BRASS DISK IN WELL', { ...well, Corner: 'Centerline intersection', 'Corner ID': 'Longview Dr at Progress Ave' }),
    found('102', 'm2', -0.19, 'FD 2.5" BRASS DISK IN WELL', { ...well, Corner: 'Angle point', 'Corner ID': 'Longview Dr centerline' }),
    found('103', 'm3', 0.15, 'FD 2.5" BRASS DISK IN MEDIAN', { ...well, Monument: 'Brass disk', Size: '2-1/2 in', 'Set in': 'Concrete', Corner: 'Centerline intersection', 'Corner ID': 'Longview Dr at Pennsylvania Dr' }),
    found('104', 'tagged', 0.03, 'FD 1/2" IP AND TAG', { Monument: 'Iron pipe', Size: '1/2 in', Marking: 'Tagged, number left out', 'Set in': 'Ground', Height: 0.1, Origin: 'Unknown surveyor', Corner: 'Right of way', Record: '141 M 40' }),
    found('105', 'pipe', -0.02, 'FD 1" IP PLASTIC PLUG CALIF DOT', { Monument: 'Iron pipe with cap', Size: '1 in', Marking: 'CALIF DOT', 'Set in': 'Ground', Origin: 'Agency', Corner: 'Right of way', Record: '115 M 13' }),
    found('106', 'p1', 0.02, 'FD 1/2" IP AND CAP', { ...pipe, 'Corner ID': 'Parcel 1 southwest' }),
    found('107', 'p2', 0.0, 'FD 1/2" IP AND CAP', { ...pipe, 'Set in': 'Curb', 'Corner ID': 'Parcel 1 and Parcel 2', Note: 'At back of curb' }),
    found('108', 'conc', 0.06, 'FD 6X6 CONC MON DIV OF HWYS', { Monument: 'Concrete monument', Size: '6 x 6 in', 'Set in': 'Ground', Height: 0.2, Origin: 'Agency', Corner: 'Right of way', Record: '29 M 38' }),
    found('109', 'ne', 0.0, 'FD PK NAIL BRASS WASHER CALIF DOT', { ...tag, Monument: 'Nail and washer', 'Set in': 'Concrete' }),
    found('110', 'se', 0.0, 'FD NAIL BRASS TAG CALIF DOT', { ...tag, 'Set in': 'Sidewalk' }),
    found('111', 'p4', 0.03, 'FD 1/2" IP AND CAP', { ...pipe, 'Corner ID': 'Parcel 1 east jog' }),
    found('112', 'tagE', 0.0, 'FD NAIL BRASS TAG CALIF DOT', { ...tag, 'Set in': 'Curb' }),
    found('113', 'tagW', 0.0, 'FD NAIL BRASS TAG CALIF DOT', { ...tag, 'Set in': 'Sidewalk' }),
    found('114', 'p3', 0.02, 'FD 1/2" IP AND CAP', { ...pipe, 'Corner ID': 'Parcel 1 west jog' }),
    found('115', 'axle', -0.76, 'FD AXLE 2.5 FT DEEP', { Monument: 'Axle or scrap iron', 'Set in': 'Ground', Height: -2.5, Origin: 'Unknown', Corner: 'Property corner', 'Corner ID': 'Parcel 2 west', Record: '141 M 40' }),
  ];
  /** Too much tree over these for the receiver: they wait for the instrument. */
  const shaded = new Set(['106', '113', '114', '115']);

  interface Control {
    name: string;
    mark: Grid3;
    published: Grid3;
    attrs: Attrs;
  }
  const control: Control[] = [];
  const addControl = (name: string, at: Grid, kind: 'nail' | 'rebar', setIn: string) => {
    const mark = at3(at, kind === 'rebar' ? 0.02 : 0);
    const n = rng.fork(`cp${name}`);
    control.push({
      name,
      mark,
      published: { n: mark.n + n.normal(0, 0.003), e: mark.e + n.normal(0, 0.003), z: mark.z + n.normal(0, 0.005) },
      attrs: kind === 'nail' ? { Mark: 'Mag nail', Stamping: `CP ${name}`, 'Set in': setIn, Condition: 'Good' } : { Mark: 'Rebar and cap', Stamping: `CONTROL ${name}`, 'Set in': 'Ground', Condition: 'Good' },
    });
  };
  /** A nail just inside the pavement's south edge, about this far east. */
  const onPavement = (e: number, inside: number) => {
    const a = along(lvEdge, project(lvEdge, P(e, 30 + (e + 99.5) * -0.22)).s);
    return side(a.p, a.az, -inside);
  };
  addControl('1', onPavement(-88, 0.45), 'nail', 'Pavement');
  addControl('2', onPavement(-52, 0.45), 'nail', 'Pavement');
  addControl('3', onPavement(-14, 0.5), 'nail', 'Pavement');
  addControl('4', P(-0.2, -11.2), 'nail', 'Sidewalk');
  addControl('5', P(-58.4, -13.3), 'nail', 'Sidewalk');
  addControl('6', P(-107.3, 17.3), 'nail', 'Sidewalk');
  addControl('7', P(-120.3, 16.4), 'nail', 'Sidewalk');
  addControl('8', P(-67.5, 4.6), 'rebar', 'Ground');
  addControl('9', P(-17.6, -7.4), 'rebar', 'Ground');
  const marks = new Map<string, Grid3>([...control.map((c): [string, Grid3] => [c.name, c.mark]), ...monuments.map((m): [string, Grid3] => [m.name, m.truth])]);

  // The published mark the control is tied to: NGS GU2250, T 738 RESET, 1.2 km
  // to the northeast. Its datasheet position is at epoch 2010.00 and the job's
  // system is at 2017.50; this valley moves about 35 mm a year against the
  // plate the datum rides on.
  const sheet = toGrid(zone, 36.9253801444, -121.76377325);
  const t738: Grid3 = { n: sheet.n + 0.0245 * 7.5, e: sheet.e - 0.0275 * 7.5, z: 28.338 };
  const t738Mark: Grid3 = { n: t738.n - 0.005, e: t738.e + 0.007, z: t738.z - 0.011 };
  marks.set('T 738 RESET', t738Mark);
  // The county's benchmark 161, a brass cap on a catch basin a kilometer west: 30.30 ft.
  const bm161 = site.fromWgs(36.91498, -121.78234);
  const bm161Mark: Grid3 = { ...bm161, z: 30.3 * FT + 0.014 };

  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${usft(p.n)},${usft(p.e)},${usft(p.z)},${code}`;
  const CONTROL_FILE = 'LONGVIEW CONTROL.csv';
  const PUBLISHED_FILE = 'NGS T 738 RESET.csv';
  const SEARCH_FILE = '141M40 SEARCH.csv';

  // Longview's pavement falls one way, north to its gutter, and the bare
  // ground south of it stands a foot higher: the top of that low bank.
  const bankTops: Line[] = [];
  {
    const st = stationsOf(lvEdge);
    const out = st.map((s0) => {
      const a = along(lvEdge, s0);
      const z0 = soft(a.p, 0.4);
      for (let d = 1; d <= 4.5; d += 0.25) {
        const z = soft(side(a.p, a.az, d), 0.4);
        if (z - z0 > 0.14 && soft(side(a.p, a.az, d + 0.75), 0.4) - z < 0.03) return d;
      }
      return NaN;
    });
    let run: Grid[] = [];
    const flush = () => {
      if (run.length >= 5) bankTops.push(spline(run, 1.5));
      run = [];
    };
    out.forEach((d, i) => {
      if (Number.isNaN(d)) return flush();
      const near = out.slice(Math.max(0, i - 2), i + 3).filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
      const a = along(lvEdge, st[i]);
      run.push(side(a.p, a.az, near[near.length >> 1]));
    });
    flush();
  }

  // ------------------------------------------------------------ what is there to measure
  const CG = { Curb: 'Curb and gutter' };
  const curbLines = (c: Curb, o: { lip?: boolean; back?: Line; spacing?: number } = {}): LineWork[] => {
    const spacing = o.spacing ?? 9;
    const out: LineWork[] = [
      { code: 'TC', line: c.tc, z: (p) => c.top(project(c.tc, p).s), spacing, bend: 7, fuzz: 0.012, attrs: { ...CG, 'Shot at': 'Front' } },
      { code: 'GFL', line: offset(c.tc, c.street * 0.15), z: (p) => c.flow(project(c.tc, p).s), spacing, bend: 7, fuzz: 0.012, attrs: { ...CG, 'Curb height': 0.5 } },
    ];
    if (o.lip) out.push({ code: 'LIP', line: offset(c.tc, c.street * 0.61), z: (p) => c.flow(project(c.tc, p).s) + 0.03, spacing: spacing * 1.3, bend: 9, fuzz: 0.02 });
    out.push({ code: 'SW', line: o.back ?? offset(c.tc, -c.street * c.walk), spacing: spacing * 1.2, bend: 8, fuzz: 0.015, attrs: { Material: 'Concrete', 'Shot at': 'Back' } });
    return out;
  };
  /** A curb ramp and its strip of yellow domes, squared to the curb where it is cut down. */
  const ramp = (c: Curb, where: Grid, kind: string, atEnd = false): LineWork[] => {
    const a = along(c.tc, atEnd ? lengthOf(c.tc) : project(c.tc, where).s);
    // Across the curb where it is cut down, or down the end of a walk that stops at the pavement.
    const box = (near: number, far: number, from: number, to: number): Line => [side(a.p, a.az, -c.street * near, from), side(a.p, a.az, -c.street * near, to), side(a.p, a.az, -c.street * far, to), side(a.p, a.az, -c.street * far, from)];
    return [
      { code: 'RAMP', line: atEnd ? box(0.1, 1.75, -1.85, 0) : box(0.02, 1.85, -0.76, 0.76), closed: true, corners: true, fuzz: 0.015, attrs: { Ramp: kind, 'Warning surface': 'Yes' } },
      { code: 'DWS', line: atEnd ? box(0.2, 1.65, -0.95, -0.04) : box(0.17, 1.08, -0.61, 0.61), closed: true, corners: true, fuzz: 0.012 },
    ];
  };
  const stopBar = { Stripe: 'Stop bar', Color: 'White', Pattern: 'Solid', Width: '12 in' };
  const lines: LineWork[] = [
    ...curbLines(cNorth, { lip: true }),
    ...curbLines(cSouth, { lip: true, back: southWalk }),
    ...curbLines(cWest, { back: westWalk }),
    { code: 'AC', line: lvEdge, spacing: 11, fuzz: 0.04, attrs: { Part: 'Traveled way' }, note: 'No curb this side' },
    ...bankTops.map((line): LineWork => ({ code: 'TOP', line, spacing: 12, fuzz: 0.12, attrs: { Ground: 'Dirt' } })),
    { code: 'STR', line: L([[-121.5, 5.2], [-117.2, 4.0]]), corners: true, fuzz: 0.03, attrs: stopBar },
    { code: 'STR', line: L([[-2.3, 3.6], [-2.7, -1.0]]), corners: true, fuzz: 0.03, attrs: stopBar },
    { code: 'STR', line: spline(L([[-113.6, 20], [-114.6, 16], [-115.6, 12], [-116.4, 8], [-116.8, 5]]), 1), spacing: 6, fuzz: 0.03, attrs: { Stripe: 'Centerline', Color: 'Yellow', Pattern: 'Double solid', Width: '4 in' } },
    { code: 'MED', line: median, corners: true, fuzz: 0.02, dz: 0.15, attrs: { Kind: 'Raised concrete' } },
    ...ramp(cSouth, RAMPS.main, 'Perpendicular'),
    ...ramp(cSouth, RAMPS.longview, 'Parallel', true),
  ];
  const points: PointWork[] = [
    { code: 'LUM', pos: P(-49.7, 8.1), attrs: { Light: 'Street light', Heads: 1, Lamp: 'LED' }, linger: 20 },
    { code: 'LUM', pos: P(-95.0, 13.2), attrs: { Light: 'Street light', Heads: 1, Lamp: 'LED' } },
    { code: 'PP', pos: P(-55.0, 2.2), attrs: { Material: 'Wood', Carries: 'Power and communication', Equipment: 'Transformer' }, linger: 25 },
    { code: 'SGN', pos: P(-122.5, 5.9), attrs: { Sign: 'Regulatory', Reads: 'STOP', Posts: 'One', Post: 'Square tube', Faces: 'N' } },
    { code: 'SGN', pos: P(-109.1, 15.3), attrs: { Sign: 'Regulatory', Reads: 'RIGHT TURN ONLY', Posts: 'One', Post: 'Square tube', Faces: 'N' } },
    { code: 'SGN', pos: P(-4.4, -15.9), attrs: { Sign: 'Regulatory', Reads: 'NO PARKING ANY TIME', Posts: 'One', Post: 'Square tube', Faces: 'N' } },
    { code: 'POST', pos: P(-3.2, -9.4) },
    { code: 'SIG', pos: P(-2.9, -20.8), attrs: { Pole: 'Mast arm', Arm: 35 }, linger: 30 },
    { code: 'SIG', pos: P(-9.2, -22.5), attrs: { Pole: 'Push button post', 'Button height': 3.5 } },
    { code: 'PBX', pos: P(-10.4, -23.4), attrs: { Utility: 'Traffic signal', Size: 'No. 5', 'Lid reads': 'TRAFFIC SIGNAL' } },
    { code: 'PBX', pos: P(-13.7, -21.6), attrs: { Utility: 'Traffic signal', Size: 'No. 5', 'Lid reads': 'TRAFFIC SIGNAL' } },
    { code: 'CAB', pos: P(-12.5, -20.9), attrs: { Cabinet: 'Signal controller', Size: '2 x 4 ft' }, linger: 20 },
    { code: 'SMH', pos: P(-13.8, 4.4), attrs: { Diameter: 2, 'Lid reads': 'SANITARY SEWER' }, linger: 35 },
    { code: 'INL', pos: P(-8.6, 9.68), z: cNorth.flow(project(northCurb, P(-8.6, 9.68)).s) - 0.03, attrs: { Inlet: 'Curb opening', Size: '4 ft', 'Shot at': 'Flowline at opening', Material: 'Concrete' }, linger: 30 },
    { code: 'FH', pos: P(-11.2, 12.2), dz: 0.76, attrs: { Hydrant: 'Wet barrel', Outlets: 2, 'Shot at': 'Top nut' }, linger: 15 },
    { code: 'VLT', pos: P(-96.8, -0.2), attrs: { Utility: 'Electric', Size: '3 x 5 ft', 'Lid reads': 'ELECTRIC' }, linger: 20 },
    { code: 'WV', pos: P(-10.6, 0.95), attrs: { Valve: 'Gate' } },
    { code: 'PMK', pos: P(-118.0, 8.2), attrs: { Marking: 'Stop legend', Reads: 'STOP' } },
    { code: 'PMK', pos: P(-116.5, 13.5), attrs: { Marking: 'Right arrow' } },
    ...TREES.map((t): PointWork => ({ code: t.code, pos: P(...t.at), attrs: { Species: t.species, Trunk: t.trunk, Canopy: t.canopy }, fuzz: 0.08, linger: 18 })),
  ];
  // Ground over the bare strip, between the pavement and the walk.
  const dirt = (p: Grid) => {
    const [e] = local(p);
    if (e < -106 || e > -4) return false;
    return project(lvEdge, p).o > 0.9 && project(southWalk, p).o < -0.9 && TREES.every((t) => dist(p, P(...t.at)) > 1.6);
  };
  const allGround: PointWork[] = [];
  {
    const g = rng.fork('ground');
    for (let i = 0; i < 21; i++)
      for (let j = 0; j < 10; j++) {
        const p = P(-104 + i * 5 + g.normal(0, 0.8), -24 + j * 5 + (i % 2 ? 2.5 : 0) + g.normal(0, 0.8));
        if (dirt(p)) allGround.push({ code: 'GND', pos: p, attrs: allGround.length ? undefined : { Ground: 'Dirt' }, fuzz: 0 });
      }
    // Pavement: three shots across Longview every ten paces, and a few in the other streets.
    const st = stationsOf(lvEdge);
    for (let s0 = 4, row = 0; s0 < st[st.length - 1]; s0 += 9, row++) {
      const a = along(lvEdge, s0 + g.normal(0, 0.8));
      const wide = project(northCurb, a.p).o - 0.9;
      for (const f of row % 2 ? [0.3, 0.72] : [0.14, 0.5, 0.86]) allGround.push({ code: 'ACP', pos: side(a.p, a.az, -wide * f + g.normal(0, 0.25), g.normal(0, 0.5)), fuzz: 0 });
    }
    const streets: Pair[] = [[-118.2, 16], [-114, 15.5], [-118.9, 11], [-114.2, 10.5], [-119.3, 6.2], [-114.3, 5.8], [-118.5, 1.5], [-113.5, 1.2], [3.5, -4], [6.5, -9], [3.2, -14], [6, -19], [3, 3], [7, 5], [-108, 22.5], [-112, 24]];
    for (const [e, n] of streets) allGround.push({ code: 'ACP', pos: P(e + g.normal(0, 0.3), n + g.normal(0, 0.3)), fuzz: 0 });
  }

  if (process.env.SHOWCASE_OVERLAY) {
    const drawn = { northCurb, lvEdge, westCurb, westWalk, southCurb, southWalk, median, ...Object.fromEntries(bankTops.map((l, i) => [`bank${i}`, l])) };
    const boundary = [R.p1, R.pipe, R.axle, R.tagged, R.p2, R.conc, R.ne, R.se, R.p4, R.tagE, R.tagW, R.p3, R.p1];
    writeFileSync(
      process.env.SHOWCASE_OVERLAY,
      JSON.stringify({
        lines: [...Object.values(drawn).map((l) => ({ pts: l.map(local) })), ...lines.filter((l) => l.closed).map((l) => ({ pts: [...l.line, l.line[0]].map(local), color: '#ffe14d' })), { pts: boundary.map(local), color: '#ff3df2' }, { pts: [R.m1, R.m2, R.m3].map(local), color: '#ffa53d' }],
        points: [
          ...monuments.map((m) => ({ at: local(m.truth), label: m.name })),
          ...control.map((c) => ({ at: local(c.mark), label: `CP${c.name}`, color: '#7dff7a' })),
          ...points.map((x) => ({ at: local(x.pos), label: x.code, color: '#ffffff' })),
          ...allGround.map((x) => ({ at: local(x.pos), color: '#c9a36b' })),
        ],
      }),
    );
  }

  const book = new Book({
    key: 'ca-watsonville-longview',
    name: 'Longview Drive at Main Street, Watsonville: boundary and topographic survey',
    blurb: 'A strip of city land beside State Route 152: the monuments of a recorded map found and tied, then curbs, walks, utilities and trees for design.',
    about:
      'A boundary and topographic survey of a strip of city land between Longview Drive and Main Street (State Route 152) in Watsonville, of the kind made before a sidewalk or small park is designed. The lines are taken from a real map, the Record of Survey filed in Volume 141 of Maps, page 40, Santa Cruz County Records: the search positions and the record drawing in this book are worked up from it and placed by eye on an aerial photo.\n\nDay one sets control by network RTK, tied to a published NGS mark and a county benchmark, and finds the centerline disks, right-of-way tags and corner pipes the map shows. Days two and three measure the curbs, walks, pavement, signal equipment, utilities and trees by total station, and tie the monuments a second time.\n\nNobody made this survey, and no sidewalk or park is planned here that we know of. The crew, every measurement, and which monuments it finds and in what condition are made up. The positions are good to about a meter on the ground, and nothing here says where any real line is or whether a real monument is still there. The surveyor who made the map had no part in this and is not named, and license numbers are left out.',
    kind: 'Boundary and topographic survey',
    state: 'California',
    place: 'Watsonville, Santa Cruz County',
    zone,
    sources: ['Record of Survey, Volume 141 of Maps, page 40, Santa Cruz County Records', 'USGS 3D Elevation Program lidar', 'Esri World Imagery', 'NOAA National Geodetic Survey datasheets', 'Santa Cruz County benchmark list'],
    tour: ['Open the record drawing with the points and compare the found monuments with the recorded lines', 'Open point 108, a highway right-of-way monument, and read its description', 'Compare a monument measured by RTK on day one with the same monument by total station on day two'],
  });

  const kit = { controller: 'DAC220700912', rover: RECEIVERS.r12('6027R01204'), gun: INSTRUMENTS.s5('37261093', 'S5 37261093') };
  const caster = { mount: 'RTCM3_VRS', host: '10.112.40.8', port: 2101 };
  const PROJECT = 'WATSONVILLE LONGVIEW';

  // ============================================================ from the office: the record, worked up
  const day1 = '2026-11-03';
  {
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const dxf = new Dxf().layer('REC-BNDY', 6).layer('REC-CL', 1, 'CENTER').layer('REC-MON', 2).layer('REC-TEXT', 7);
    const label = (a: Grid, b: Grid, text: string, above = true) => {
      let rot = 90 - azimuth(a, b);
      while (rot > 90) rot -= 180;
      while (rot <= -90) rot += 180;
      const mid = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
      const up = (above ? 1.2 : -3.4) * FT;
      dxf.text('REC-TEXT', xy({ n: mid.n + up * Math.cos(rot * RAD), e: mid.e - up * Math.sin(rot * RAD) }), 2, text, rot, 1);
    };
    const legs: [keyof typeof rec, keyof typeof rec, string][] = [
      ['p1', 'pipe', `N12%%d47'05"E 44.32'`],
      ['pipe', 'p2', `S69%%d54'34"E 42.30'`],
      ['p2', 'conc', `S69%%d54'34"E 96.84'`],
      ['conc', 'ne', `S78%%d27'54"E 334.26'`],
      ['ne', 'se', `S11%%d32'06"W 33.94'`],
      ['se', 'p4', `N77%%d12'55"W 88.83'`],
      ['p4', 'tagE', `S12%%d47'05"W 22.97'`],
      ['tagE', 'tagW', `N77%%d12'55"W 308.51' BASIS OF BEARINGS`],
      ['tagW', 'p3', `N12%%d47'05"E 22.97'`],
      ['p3', 'p1', `N77%%d12'55"W 75.46'`],
    ];
    dxf.polyline('REC-BNDY', legs.map(([a]) => xy(R[a])), true);
    for (const [a, b, text] of legs) label(R[a], R[b], text, !/^[NS]1[12]/.test(text));
    dxf.polyline('REC-CL', [xy(R.m1), xy(R.m2), xy(R.m3)]);
    label(R.m2, R.m3, `S78%%d22'47"E 380.08'`);
    label(R.m1, R.m2, `S37%%d11'26"E 91.21'`);
    dxf.polyline('REC-BNDY', [xy(R.p2), xy(R.tagged), xy(R.axle), xy(R.pipe)]);
    label(R.tagged, R.p2, `S37%%d11'26"E 61.62'`);
    label(R.axle, R.tagged, `N52%%d46'11"E 39.41'`);
    label(R.axle, R.pipe, `S69%%d39'04"E 30.83'`, false);
    for (const m of monuments) {
      dxf.circle('REC-MON', xy(R[m.key]), 0.75);
      dxf.text('REC-TEXT', [R[m.key].e / FT + 1.5, R[m.key].n / FT - 3.2], 1.6, m.name);
    }
    const mid = xy({ n: (R.conc.n + R.tagE.n) / 2, e: (R.conc.e + R.tagE.e) / 2 });
    dxf.text('REC-TEXT', [mid[0], mid[1] + 4], 3, 'PARCEL 1  141 M 40', -12.785, 1);
    dxf.text('REC-TEXT', [mid[0] - 1, mid[1] - 3], 2, 'RECORD BOUNDARY  22,120 SQ FT', -12.785, 1);
    // The drawing says what it is, wherever the file ends up.
    dxf.layer('REC-NOTE', 1);
    dxf.text('REC-NOTE', [mid[0] - 3.5, mid[1] - 66], 2.2, 'DRAWN FROM 141 M 40 FOR A SIMULATED FIELD BOOK (OPENFIELDVIEW SHOWCASE). NOT A SURVEY.', -12.785, 1);
    book.add(day1, '141M40 RECORD.dxf', dxf.toString());
    book.add(day1, SEARCH_FILE, `${monuments.map((m) => `${m.name},${usft(R[m.key].n, 2)},${usft(R[m.key].e, 2)},,CALC ${m.what.replace(/^FD /, '')}`).join('\n')}\n`);
    book.add(day1, 'NGS datasheets.ds', await fetchDatasheets(['GU2250', 'GU2251', 'GU4019'], '2026-11-02'));
  }

  // ============================================================ day 1: control and the monuments, by RTK
  {
    const job = new Job({ name: 'LONGVIEW BNDY', zone, project: PROJECT, created: '2026-11-02T16:21:05', controllerSerial: kit.controller, projectHeight: 11, geoidN: site.geoidN, rng: rng.fork('job1'), linked: [PUBLISHED_FILE, SEARCH_FILE] });
    job.keyIn({ name: 'T 738 RESET', code: 'CP', pos: t738, from: PUBLISHED_FILE });
    job.open(`${day1}T07:38:40`);
    const crew = new Crew({ job, ground, mode: 'rtk', next: 9000, rng: rng.fork('crew1'), marks, blunder: 0, sky });
    // Prove the network on the published mark before anything is set from it.
    job.wait(380).startNetworkRtk({ rover: kit.rover, ...caster, near: t738Mark });
    job.wait(130);
    crew.standAt(t738Mark);
    crew.check('T 738 RESET');
    job.wait(170);
    crew.check('T 738 RESET');
    job.wait(45).endSurvey();
    // Across town to the site.
    job.wait(840).startNetworkRtk({ rover: kit.rover, ...caster, near: control[1].mark });
    crew.standAt(marks.get('2')!);
    for (const name of ['2', '8', '1', '6', '7', '5', '9', '3', '4']) {
      const c = control.find((x) => x.name === name)!;
      job.wait(crew.rng.uniform(c.attrs.Mark === 'Rebar and cap' ? 360 : 150, c.attrs.Mark === 'Rebar and cap' ? 600 : 300));
      crew.shot('CP', c.mark, { name, kind: 'observed', attrs: c.attrs });
    }
    // Now the monuments: walk to each search position, look, dig, clean it off, measure it.
    job.note('Start monument search from 141 M 40. Metal detector and shovel.');
    for (const name of ['112', '111', '109', '110', '103', '108', '102', '107', '105', '104', '101']) {
      const m = monuments.find((x) => x.name === name)!;
      const buried = m.attrs['Set in'] === 'Ground';
      job.wait(crew.rng.uniform(buried ? 420 : 150, buried ? 1100 : 420));
      crew.shot('FND', m.truth, { name, kind: 'observed', attrs: m.attrs });
    }
    job.note('113 and 114 are under the trees along the highway, 106 and the axle under the trees west of the walk. No fix at any of them. Tie with the instrument.');
    // Lunch, then every point a second time with the satellites somewhere else.
    job.wait(2900);
    for (const name of ['101', '104', '105', '107', '102', '1', '6', '7', '8', '2', '108', '5', '9', '3', '103', '109', '110', '4', '111', '112']) {
      job.wait(crew.rng.uniform(70, 150));
      crew.check(name);
    }
    job.wait(90).endSurvey();
    // The county benchmark, for the elevations.
    job.wait(700).startNetworkRtk({ rover: kit.rover, ...caster, near: bm161Mark });
    job.wait(160);
    crew.standAt(bm161Mark);
    crew.shot('BM', bm161Mark, { name: 'BM161', kind: 'observed', attrs: { Mark: 'Brass disk', Agency: 'Santa Cruz County', Designation: '161', 'Published elev': '30.30 ft NAVD 88', 'Set in': 'Structure', Condition: 'Good' }, note: 'County BM 161, brass cap in top of catch basin' });
    job.wait(60).endSurvey();
    book.add(day1, `${job.opts.name}.jxl`, job.toJxl());
    book.add(day1, PUBLISHED_FILE, `${csvRow('T 738 RESET', t738, 'CP')}\n`);
    book.add(day1, CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
  }

  // ============================================================ days 2 and 3: the topo, by total station
  const rod = { name: 'MT1000', prism: 'VXSSeriesMultiTrack' as const, constant: 0.01, height: ft(6.0), remoteId: 5 };
  const WEST = -52;
  const topoDay = (o: { day: string; name: string; created: string; start: string; west: boolean; stations: string[]; begin: string; first: number; weather: { pressure: number; temperature: number }; ties: string[]; note?: string }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: 11, geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE] });
    for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE });
    job.open(o.start);
    if (o.note) job.note(o.note);
    job.wait(500).connect(kit.gun, o.weather);
    const crew = new Crew({ job, ground, mode: 'ts', next: o.first, rng: rng.fork(`crew ${o.name}`), marks, control: o.stations, reach: 130, rod, settle: [11, 25] });
    crew.standAt(marks.get(o.begin)!);
    crew.setup(o.begin);
    const mine = (p: Grid) => local(p)[0] < WEST === o.west;
    // The second day starts each line on the last shot of the first.
    const myLines = lines.flatMap((l): LineWork[] => (l.closed || l.corners ? (mine(l.line[0]) ? [l] : []) : clip(l.line, mine, 0.5, !o.west).filter((piece) => lengthOf(piece) > 1.5).map((piece) => ({ ...l, line: piece }))));
    const myPoints = [...points, ...allGround].filter((x) => mine(x.pos));
    const ties = o.ties.map((name): PointWork => {
      const m = monuments.find((x) => x.name === name)!;
      return { code: 'FND', pos: m.truth, z: m.truth.z, name, attrs: m.attrs, fuzz: 0, linger: name === '115' ? 1500 : shaded.has(name) ? 500 : 60 };
    });
    crew.survey(myLines, [...myPoints, ...ties], { pickUp: 3.5 });
    book.add(o.day, `${job.opts.name}.jxl`, job.toJxl());
  };
  topoDay({ day: '2026-11-04', name: 'LONGVIEW TOPO 1', created: '2026-11-04T07:02:11', start: '2026-11-04T07:19:30', west: true, stations: ['7', '8', '5'], begin: '7', first: 1000, weather: { pressure: 1019, temperature: 12 }, ties: ['104', '105', '106', '115', '107', '102', '113', '114', '108'], note: 'West half today. Ties to 106, 113, 114 and the axle under the trees.' });
  topoDay({ day: '2026-11-05', name: 'LONGVIEW TOPO 2', created: '2026-11-05T07:10:44', start: '2026-11-05T07:26:05', west: false, stations: ['9', '4', '2'], begin: '9', first: 2000, weather: { pressure: 1016, temperature: 13 }, ties: ['108', '111', '112', '103', '109', '110'] });

  return book;
}
