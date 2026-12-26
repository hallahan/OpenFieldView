// A survey that was never made, of a place that is real: Gordon's Wharf in
// West Sullivan, Maine, an old granite wharf above a reversing falls. The town
// owns it and anyone may walk on it.
//
// Real: the wharf's place and outline, picked from the state's low tide photo
// of 2025; the ground, from public lidar; the bottom near it, from NOAA's
// elevation model of the coast; the water levels at Bar Harbor, NOAA's own for
// June and July 2026; how much later slack water comes above the falls, which
// the Coast Pilot gives; the federal bench mark M 170 and its elevation; the
// flood zone.
//
// Made up: everything the crew does, sees and measures. The tide at the wharf
// is worked out from the two real things above, and no gauge has ever stood
// there for this. That the bench mark was found, how the wall stands and that
// it does not move are made up too. Nothing here is about a boundary.

import { buildSurface, contours as tinContours, type BreaklineInput } from '../../src/surface';
import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { NOAA_COAST, boxAround, fetchDem } from '../lib/fetch.ts';
import { FT, RAD, ZONES, azimuth, combinedScale, dist, gridScale, toGeo, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type StoredPoint, type Target } from '../lib/job.ts';
import { levelRun, type LevelStop } from '../lib/level.ts';
import { along, clip, insideRing, lengthOf, part, project, rectangle, side, smooth, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { Raster, contours } from '../lib/terrain.ts';
import { behindNarrows, compared, levelAt, meansOf, noaaLevels, turnsOf, type Level } from '../lib/tide.ts';

type P = [number, number];

// ---------------------------------------------------------------- the wharf, meters east and north of the site's origin, picked from the photo
/** The outer edge of the cap stones, from the shore of the north-west cove round the south-west corner to the south-east one. */
const WEST_WALL: P[] = [[-22.5, -12], [-25, -14], [-30, -18.8], [-35, -23.5], [-40, -28], [-45, -32.5], [-50, -38], [-55, -43.5], [-61, -49], [-63.2, -53.4]];
const SOUTH_WALL: P[] = [[-63.2, -53.4], [-60, -54.3], [-55, -56], [-50, -57], [-45, -58.2], [-40, -59.6], [-35, -61.2], [-30, -62.6], [-25, -64.2], [-20, -65.6], [-14.6, -66.9]];
/** The outer edge of the fallen stone along the foot of the south wall. */
const RUBBLE: P[] = [[-60.5, -57], [-60, -60.2], [-55, -60.4], [-51, -61.5], [-47, -62], [-42, -64], [-37, -65.5], [-31, -67], [-25, -69], [-20, -70.2], [-16, -69.5], [-13.8, -67.4]];
const RIPRAP_TOP: P[] = [[-12, -60], [-10, -55], [-7, -49.5], [-5, -45], [-2, -41], [0, -37], [2, -32], [4, -28], [5.5, -24.5], [8, -20.5], [10, -17], [12.5, -14], [16, -12]];
const RIPRAP_TOE: P[] = [[-9.5, -60], [-7, -56], [-4, -52.5], [-2, -48], [1, -44], [3, -40.5], [6, -37.5], [7, -33], [10.5, -30], [11.5, -26], [13, -23], [15, -20], [16.5, -16], [18.5, -12.5]];
const GRAVEL_WEST: P[] = [[-3, -4], [-7, -11.5], [-9.5, -14.8], [-15, -18], [-22, -22.3], [-26, -22.5], [-27.5, -26], [-32, -29.5], [-37, -33.5], [-42, -37], [-44.5, -41], [-45, -48], [-43.5, -52.5], [-38, -55.5], [-32, -57], [-25, -57], [-20, -55.5], [-16.5, -51], [-15, -46], [-12.5, -41], [-10, -34], [-8, -29], [-4.5, -23.5], [-2, -18], [-0.5, -13], [1.5, -10]];
const ISLAND: P[] = [[-15, -28], [-19, -29.5], [-23, -31.2], [-27, -34.5], [-31, -38.5], [-34, -42], [-34, -45], [-32, -48], [-29, -49.6], [-25, -48.5], [-21.5, -44.5], [-19, -40], [-17.5, -36], [-16, -31.5]];
const DRIVE_WEST: P[] = [[-3, -4], [0, 0], [3, 4], [6, 8.5], [10, 14], [14, 20], [18, 27], [22, 33], [26, 38], [29, 42], [33, 47], [36, 51.5], [40, 57], [45, 64], [49, 70], [52, 75], [55, 79], [58, 83.5], [61, 88], [64, 94], [67, 99]];
const DRIVE_EAST: P[] = [[1.5, -10], [4, -4], [7, 1], [10, 4.5], [15, 10], [19, 15], [24, 21], [27, 27], [30, 34], [33, 41], [37, 48], [41, 54], [45, 60], [48.5, 65.5], [52, 71], [56, 77], [60, 84], [64, 90], [67, 95], [70, 99]];
const PAVEMENT: P[] = [[60, 102.7], [70, 101.5], [75, 100.3], [80, 99]];
const BUILDING: P[] = [[-4.5, 24.2], [6, 17], [11, 25.3]];
const PORCH: P[] = [[-6.3, 22.5], [6.3, 13], [14, 23.5]];
const LEDGES: P[][] = [
  [[21, -11], [25, -9.5], [30, -11], [32, -14], [27, -15.5], [22.5, -14]],
  [[20, -26], [24, -25.2], [26, -27.5], [23.5, -30], [20.5, -29]],
];
/** The lot as the state's map of public land has it. Drawn from a survey map, and only as good as that drawing. */
const LOT: P[] = [
  [-31.84, -17.44], [-25.53, -2.37], [-0.8, 38.5], [18.97, 26.97], [62.63, 101.36], [75.21, 100.87], [17.52, -4.9], [32.81, -17.33], [24.33, -24.78], [7.35, -49.69], [-1.2, -58.14],
  [-5.09, -60.93], [-16.71, -63.04], [-29.79, -61.96], [-39.58, -56.4], [-48.82, -43.85], [-29.37, -24.46],
];

const LAT = 44.52978636778984;
const LON = -68.23264089729908;
/** NOAA's gauge at Bar Harbor: its mean lower low water in NAVD 88, and its published datums above that, feet. */
const GAUGE = { id: '8413320', mllw: -5.945, mhhw: 11.37, mhw: 10.95, mtl: 5.66, mlw: 0.38 };
/** Zero of the tide staff, feet NAVD 88: what the crew works out has to come close to it. */
const STAFF_ZERO = -5.02;
const FLOOD = 13;
const HAT = 7.9;

export async function build(): Promise<Book> {
  const zone = ZONES.meEast;
  const site = await Site.open({ zone, lat: LAT, lon: LON, halfN: 190, halfE: 170, pixel: 1, seed: 'gordons wharf' });
  const O: Grid = { e: 321250, n: 95930 };
  const at = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  const ring = (list: P[]): Line => list.map(([e, n]) => at(e, n));
  const root = new Rng('gordons wharf');
  const where = root.fork('where things are');
  const here = gridScale(zone, O.n, O.e);
  const mapScale = combinedScale(zone, O.n, O.e, ft(8) + site.geoidN(here.lat, here.lon));
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);

  // ---------------------------------------------------------------- the tide
  const outside = [...(await noaaLevels(GAUGE.id, '20260605', '20260630')), ...(await noaaLevels(GAUGE.id, '20260701', '20260725'))];
  const barHarbor: Level[] = outside.map((l) => ({ t: l.t, z: l.z + GAUGE.mllw }));
  const wharfTide = behindNarrows(barHarbor, { rate: 0.75, deep: 0.06, middle: -0.29 });
  /** Water at the wharf at a local time, feet NAVD 88. */
  const water = (t: string) => levelAt(wharfTide, t);

  // ---------------------------------------------------------------- the ground, the wall and the bottom
  const westWall = ring(WEST_WALL);
  const southWall = ring(SOUTH_WALL);
  const wall = [...westWall, ...southWall.slice(1)];
  const corner = lengthOf(westWall);
  const wallLength = lengthOf(wall);
  const rubble = ring(RUBBLE);
  const riprapTop = ring(RIPRAP_TOP);
  const riprapToe = ring(RIPRAP_TOE);
  const driveWest = ring(DRIVE_WEST);
  const driveEast = ring(DRIVE_EAST);
  /** Everything that is dry on the lot: inside it the ground is walked, outside it is beach or water. */
  const dry: Line = [...wall, at(-12.6, -62), ...riprapToe, at(24, -4), at(30, 14), ...driveEast.slice(8).map((p) => side(p, 27, 3)), at(74, 104), at(58, 104), ...driveWest.slice(6).reverse().map((p) => side(p, 27, -2)), at(15, 32), at(-2, 37), at(-15, 14), at(-19, 0)];
  const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const bed = await (async () => {
    const sea = await fetchDem(boxAround(LAT, LON, 230, 210), 3, NOAA_COAST);
    const box = { n0: O.n - 165, n1: O.n + 30, e0: O.e - 150, e1: O.e + 75 };
    const lidar = new Raster(box, 1, (p) => site.bare(p) / FT);
    // How far each place is from ground the lidar saw above the water it was flown over.
    const away = new Raster(box, 1);
    const [cols, rows] = [away.cols, away.rows];
    for (let i = 0; i < away.v.length; i++) away.v[i] = lidar.v[i] > -3.2 ? 0 : 999;
    const pass = (from: number, step: number) => {
      for (let i = from; i >= 0 && i < away.v.length; i += step) {
        const [r, c] = [Math.floor(i / cols), i % cols];
        for (const [dr, dc, d] of [[0, -step, 1], [-step, 0, 1], [-step, -step, 1.414], [-step, step, 1.414]]) {
          const [rr, cc] = [r + dr, c + dc];
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) away.v[i] = Math.min(away.v[i], away.v[rr * cols + cc] + d);
        }
      }
    };
    pass(0, 1);
    pass(away.v.length - 1, -1);
    // Off the shore the bottom falls away until it meets NOAA's.
    let out = new Raster(box, 1, (p) => {
      const dryland = lidar.at(p);
      if (dryland > -3.2) return dryland;
      const g = toGeo(zone, p.n, p.e);
      return Math.max(sea.at(g.lat, g.lon) / FT, -3.4 - 0.42 * away.at(p));
    });
    for (let k = 0; k < 3; k++) {
      const old = out;
      out = new Raster(box, 1, (p) => (lidar.at(p) > -3.2 ? lidar.at(p) : (old.at(p) * 2 + old.at(side(p, 0, 1)) + old.at(side(p, 0, -1)) + old.at(side(p, 90, 1)) + old.at(side(p, 90, -1))) / 6));
    }
    return out;
  })();
  /** Bottom right at the foot of the west wall, by distance along it, feet. */
  const footWest: [number, number][] = [[0, 0.4], [10, -1.2], [22, -2.9], [34, -4.4], [46, -5.7], [corner, -6.4]];
  const foot = (s: number) => {
    const k = Math.max(1, Math.min(footWest.length - 1, footWest.findIndex((x) => x[0] >= s)));
    const [a, b] = [footWest[k - 1], footWest[k]];
    return a[1] + ((b[1] - a[1]) * Math.min(1, Math.max(0, (s - a[0]) / (b[0] - a[0])))) + 0.25 * Math.sin(s / 3.1) + 0.15 * Math.sin(s / 1.3);
  };
  const rubbleRing: Line = [...southWall, ...[...rubble].reverse()];
  /** The top of the wharf at a distance along the wall. The lidar rounds the edge off: the deck a few steps in is what the stones hold up. */
  const deckAt = (s: number): number => {
    // At the corner a step in from one face is a step out through the other: go by the wall on either side of it.
    const [from, to] = [corner - 6, corner + 6];
    if (s > from && s < to) return deckAt(from) + ((deckAt(to) - deckAt(from)) * (s - from)) / (to - from);
    const a = along(wall, Math.max(4, Math.min(wallLength - 4, s)));
    return Math.max(...[-3, -4.2, -5.5].map((o) => site.z(side(a.p, a.az, o))));
  };
  /** What is really there, meters: the deck behind the wall, and outside it the foot, the fallen stone and the bottom. */
  const truth = (p: Grid): number => {
    const w = project(wall, p);
    const beyond = w.s < 0.01 || w.s > wallLength - 0.01;
    if (w.o <= 0 && w.o > -4 && !beyond) return deckAt(w.s);
    if (w.o <= 0 || beyond) return insideRing(dry, p) || site.bare(p) > ft(-3.2) ? site.z(p) : ft(bed.at(p));
    if (w.s > corner) {
      const edge = Math.abs(project(rubble, p).o);
      if (insideRing(rubbleRing, p)) {
        const t = w.o / (w.o + edge + 0.01);
        return ft(-0.4 - 3 * t + 0.35 * Math.sin(p.e * 2.1) * Math.cos(p.n * 1.7));
      }
      return ft(-3.5 + (Math.min(-4.5, bed.at(p)) + 3.5) * ease(edge / 9));
    }
    return ft(foot(w.s) + (bed.at(p) - foot(w.s)) * ease(w.o / 9));
  };
  /** The top of the cap stones nearest a place, a little above the deck behind them. */
  const cap = (p: Grid) => deckAt(project(wall, p).s) + ft(0.3);

  // ---------------------------------------------------------------- marks
  const M170 = 3.605;
  const marks = new Map<string, Grid3>();
  const mark = (name: string, e: number, n: number, above: number) => {
    const p = at(e, n);
    marks.set(name, { ...p, z: truth(p) + ft(above) });
  };
  mark('1', -21, -53.6, -0.05);
  mark('2', 8, -2, 0.02);
  mark('3', 68.3, 101.9, 0);
  mark('A', -8.2, -7.6, 2.35);
  marks.set('M 170', { ...at(103, -64), z: M170 });
  const staffAt = along(westWall, 40.6);
  {
    const b = side(staffAt.p, staffAt.az, -0.35, 1.1);
    marks.set('B', { ...b, z: cap(b) });
    marks.set('STAFF', { ...side(staffAt.p, staffAt.az, 0.12), z: ft(STAFF_ZERO + 12) });
  }
  /** Studs in the cap stones: 0.35 m back from the outer face. */
  const STONES: [string, number, string][] = [
    ['M1', 5, 'west wall, near the shore'], ['M2', 19, 'west wall'], ['M3', 32, 'west wall'], ['M4', 47, 'west wall'], ['M5', corner - 2.2, 'west wall, last sound stone before the corner'],
    ['M6', corner + 14, 'south wall'], ['M7', corner + 30, 'south wall'], ['M8', corner + 46, 'south wall, near the south-east corner'],
  ];
  for (const [n, s] of STONES) {
    const a = along(wall, s);
    const p = side(a.p, a.az, -0.35);
    marks.set(n, { ...p, z: cap(p) + ft(0.03) });
  }

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'me-gordons-wharf',
    name: "Gordon's Wharf, West Sullivan",
    blurb: 'An old granite wharf above a reversing falls in Maine: low tide topography, echo soundings, a month of tide against Bar Harbor, and studs in the wall measured to a few thousandths of a foot.',
    about: `Gordon's Wharf was built to ship granite. It stands just above the falls at Sullivan, where the tide runs in and out through a narrows and turns more than an hour later than it does below. The town owns it and the public is welcome on it. The wharf is where it is in the state's aerial photo, taken at low tide in 2025. The ground is public lidar and the bottom is NOAA's. The water levels for Bar Harbor in June and July 2026 are the real ones, and so is the elevation of the federal bench mark M 170.

The survey in this book was never made. The crew, its days, every measurement, the finding of the bench mark, the state of the wall and the tide at the wharf itself are made up. The tide was worked out from the record at Bar Harbor and from how late the Coast Pilot says slack water comes above the falls. Do not use any of it for navigation, for a permit or for a boundary.

What to look at: levels from the bench mark to the wharf, a tide staff and a logger that ran for five weeks, the foot of the wall and the fallen stone measured in the two hours around a very low tide, soundings from a skiff at slack water, and angles turned in sets to eight studs in the wall, in June and again in October. The report turns the month of record into high and low water lines for this side of the falls.`,
    kind: 'Shorefront and hydrographic survey',
    state: 'Maine',
    place: "Gordon's Wharf, West Sullivan, Hancock County",
    zone,
    sources: [
      'Aerial photo at low tide, 2025, and the map of public land: Maine GeoLibrary',
      'Ground: USGS 3D Elevation Program lidar',
      'Bottom: NOAA National Centers for Environmental Information, coastal elevation models',
      'Water levels and datums at Bar Harbor, station 8413320: NOAA Tides and Currents',
      'Slack water above the falls: U.S. Coast Pilot 1, chapter 6',
      'Bench mark M 170 (PE0089): National Geodetic Survey',
      'Flood zone: FEMA National Flood Hazard Layer',
      'Geoid: NGS GEOID18',
    ],
    tour: [
      'Open the drawing and follow the high and low water lines around the wharf: on the wall they run together, on the east side they are 20 to 70 ft apart.',
      'In GW 0616.jxl find the wrack line the night tide left on the deck, then look up 12:54 AM that night in GW WATER LEVELS.txt.',
      'Tap a sounding to see its time, its depth and the water level it was taken from.',
      'Tap M5 in GW 0618 MONITOR.jxl and again in GW 1027 MONITOR.jxl: the mean of 4 sets on both faces, four months apart.',
      'Turn on the 3D view with GW 0616.jxl to see the wall and the fallen stone at its foot.',
    ],
  });

  const wrapText = (text: string, indent = '') => {
    const out: string[] = [];
    let line = indent;
    for (const w of text.split(' ')) {
      if (line.length + w.length > 92 && line.trim()) {
        out.push(line.trimEnd());
        line = indent;
      }
      line += `${w} `;
    }
    out.push(line.trimEnd());
    return out.join('\n');
  };
  const crlf = (text: string[]) => text.join('\n').replace(/\n/g, '\r\n');
  const signed = (v: number, places = 2) => (Number(v.toFixed(places)) === 0 ? (0).toFixed(places).padStart(places + 3) : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(places)}`);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const clock = (t: string) => {
    const [h, m] = [Number(t.slice(11, 13)), t.slice(14, 16)];
    return `${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const csv = (rows: [string, Grid3, string][]) => `${rows.map(([n, p, d]) => `${n},${usft(p.n, 3)},${usft(p.e, 3)},${usft(p.z, 3)},${d}`).join('\r\n')}\r\n`;

  /** What someone reads on the staff, to the half tenth, with a little chop. */
  const eye = root.fork('staff');
  const readings: { t: string; staff: number }[] = [];
  const readStaff = (t: string) => {
    const staff = Math.round((water(t) - STAFF_ZERO + eye.normal(0, 0.022)) * 20) / 20;
    readings.push({ t, staff });
    return staff.toFixed(2);
  };

  // ---------------------------------------------------------------- the field days
  const kit = { controller: 'DAC233107215', rover: RECEIVERS.r12i('6318R01193'), gun: INSTRUMENTS.s7one('37910462', 'S7 37910462') };
  const caster = { mount: 'VRS_RTCM32', host: '10.40.12.6', port: 2101 };
  const start = (o: { name: string; created: string; note: string; description?: string }) => {
    const job = new Job({ name: o.name, zone, project: 'GORDONS WHARF', created: o.created, controllerSerial: kit.controller, projectHeight: ft(8), geoidN: site.geoidN, description: SIMULATED, note: SIMULATED, rng: root.fork(o.name) });
    job.wait(240);
    job.note(o.note);
    return job;
  };
  const sky = (p: Grid) => {
    const n = p.n - O.n;
    if (n > 97) return 0.14;
    if (n > 2) return 0.5;
    if (n > -9) return 0.2;
    // The wall and a boat are low: only the pole's own lean and some splash.
    return 0.03;
  };
  const rover = (job: Job, next: number, o: { walk?: number; ground?: (p: Grid) => number; blunder?: number } = {}) => new Crew({ job, ground: o.ground ?? truth, mode: 'rtk', next, rng: root.fork(`${job.opts.name} crew`), marks, sky, walk: o.walk, blunder: o.blunder ?? 0.006, endCodes: true });
  const ATTRS: Record<string, Record<string, string>> = {
    '1': { Mark: 'Rebar and cap', 'Set in': 'Ground', Condition: 'Good' },
    '2': { Mark: 'Aluminum disk', 'Set in': 'Ground', Condition: 'Good' },
    '3': { Mark: 'Mag nail', 'Set in': 'Pavement', Condition: 'Good' },
    'M 170': { Mark: 'Brass disk', Stamping: 'M 170 1966', Agency: 'Coast and Geodetic Survey', Designation: 'M 170 (PE0089)', 'Published elev': '11.83 ft NAVD 88', 'Set in': 'Rock', Condition: 'Good' },
    A: { Mark: 'Drill hole', 'Set in': 'Rock', Condition: 'Good' },
    B: { Mark: 'Drill hole', 'Set in': 'Wall', Condition: 'Good' },
  };
  const NOTES: Record<string, string> = {
    '1': '5/8 in. rebar and plastic cap, flush, in the grass at the south end of the turnaround. On the fill of the wharf: not for monitoring.',
    '2': '3/4 in. aluminum rod driven 9 ft to refusal, flush cap, at the east edge of the gravel. On old ground, off the wharf.',
    '3': 'Mag nail and washer in the edge of the pavement of Route 1, at the top of the drive.',
    'M 170': 'Federal bench mark, disk in ledge above the shore north of the bridge. Published 3.605 m.',
  };
  const CONTROL = ['1', '2', '3', 'M 170'];
  const occupied = new Map<string, StoredPoint[]>();
  const topo: StoredPoint[] = [];

  // ============================================================ 6/9: control, levels, the top of the wharf
  {
    const job = start({
      name: 'GW 0609', created: '2026-06-09T07:52:31',
      note: 'Crew of three. Clear, light wind from the north-west, 58 F.\nOne sets marks and measures the top of the wharf by network RTK. Two carry levels from bench mark M 170 up to Route 1, down the drive to the wharf and back: GW LEVELS 0609.dat.\nMaine State Plane, East Zone, NAD 83 (2011), US survey feet. Elevations NAVD 88 by GEOID18 until the levels are in.',
    });
    job.wait(500).startNetworkRtk({ rover: kit.rover, ...caster, near: marks.get('2')! });
    const crew = rover(job, 101);
    crew.standAt(marks.get('2')!);
    const observe = (name: string, again = false) => {
      job.wait(crew.rng.uniform(150, 300) + (again ? 180 : 0));
      const code = name === 'M 170' ? 'BM' : 'CP';
      const p = again ? crew.shot(code, marks.get(name)!, { name, kind: 'check', epochs: 180 }) : crew.shot(code, marks.get(name)!, { name, kind: 'observed', epochs: 180, attrs: ATTRS[name], note: NOTES[name] });
      occupied.set(name, [...(occupied.get(name) ?? []), p]);
    };
    for (const n of ['2', '3', 'M 170', '1']) observe(n);
    const stone = { Wall: 'Seawall or bulkhead', Material: 'Stone', Surface: 'Ground' };
    const lines: LineWork[] = [
      { code: 'WLT', line: wall.map((_, i) => side(along(wall, Math.min(wallLength - 0.05, lengthOf(wall.slice(0, i + 1)))).p, along(wall, lengthOf(wall.slice(0, i + 1))).az, -1.2)).slice(1, -1), z: cap, spacing: 9, fuzz: 0.05, attrs: { ...stone, Face: 'Back' }, note: 'Back edge of the cap stones. Dry-laid granite, stones about 4 ft wide and 3 to 9 ft long.' },
      { code: 'RRP', line: riprapTop, z: truth, spacing: 7, fuzz: 0.15, attrs: { 'Rock size': '1 to 4 ft' }, note: 'Top of the riprap on the east side' },
      { code: 'DRD', line: smooth(ring(GRAVEL_WEST), 1), z: truth, spacing: 8, fuzz: 0.12, attrs: { 'Shot at': 'Right edge', Material: 'Gravel', Use: 'Local' }, note: 'Edge of the gravel around the turnaround' },
      { code: 'VGE', line: ring(ISLAND), z: truth, spacing: 7, fuzz: 0.1, closed: true, attrs: { Cover: 'Grass' }, note: 'Grass island in the turnaround' },
      ...[at(-4, 5), at(-1, 8.5)].map((c): LineWork => ({ code: 'PLN', line: rectangle(c, 36, 4, 1), z: (p) => truth(p) + ft(0.9), corners: true, closed: true, attrs: { Edging: 'Header board' }, note: 'Raised bed' })),
    ];
    const points: PointWork[] = [
      { code: 'FURN', pos: at(-27.5, -41.5), attrs: { Item: 'Kiosk' }, note: 'Roofed sign board, about 8 by 6 ft' },
      { code: 'POST', pos: at(-29, -43.5), note: 'Wood post, 6 by 6' },
      { code: 'BDR', pos: at(-37.5, -31), dz: ft(2.6), attrs: { Size: '5 by 4 ft, 2.6 ft high' } },
      { code: 'BDR', pos: at(-7.4, -10.2), dz: ft(2.1), attrs: { Size: 'Pile of cut blocks, 3 to 6 ft' } },
      { code: 'BDR', pos: at(-10.6, -5.4), dz: ft(1.8), attrs: { Size: 'Pile of cut blocks, 3 to 6 ft' } },
      { code: 'SGN', pos: at(3.4, -8.2), attrs: { Sign: 'Informational', Posts: 'Two', Post: 'Wood' } },
    ];
    // The open ground: rows across the deck and the landing.
    const island = ring(ISLAND);
    const gravel = ring([...GRAVEL_WEST, ...DRIVE_EAST.slice(0, 3)]);
    const rows = where.fork('ground');
    for (let n = -64; n < 12; n += 7) {
      const row: PointWork[] = [];
      for (let e = -62; e < 20; e += 7) {
        const p = at(e + rows.normal(0, 1), n + rows.normal(0, 1) + (e + 20) * -0.25);
        if (!insideRing(dry, p) || Math.abs(project(wall, p).o) < 2 || project(riprapTop, p).o > -1.2 || p.n - O.n > 11 || Math.abs(project(gravel, p).o) < 1 || Math.abs(project(island, p).o) < 0.8) continue;
        row.push({ code: 'GND', pos: p, attrs: { Ground: insideRing(gravel, p) && !insideRing(island, p) ? 'Gravel' : 'Grass' } });
      }
      points.push(...(Math.round(n) % 2 ? row : row.reverse()));
    }
    crew.survey(lines, points, { pickUp: 3 });
    job.at('2026-06-09T13:22:00');
    job.note('Second occupations, four hours and more after the first.');
    for (const n of ['1', '2', '3', 'M 170']) observe(n, true);
    job.wait(240);
    topo.push(...crew.taken.filter((p) => !CONTROL.includes(p.name)));
    book.add('2026-06-09', `${job.opts.name}.jxl`, job.toJxl());
  }

  // The levels: from the bench mark by the street to the top of the drive, down it to the wharf, and back the same way.
  const stop = (name: string): LevelStop => ({ name, at: marks.get(name)!, z: marks.get(name)!.z });
  const bend = (e: number, n: number): LevelStop => ({ name: '', at: at(e, n), z: truth(at(e, n)), turn: true });
  const levels = levelRun({
    name: 'GW LEVELS 0609',
    stops: [stop('M 170'), bend(127, -58), bend(150, -30), bend(157, 60), bend(151, 98), stop('3'), stop('2'), stop('A'), stop('1'), stop('B'), stop('STAFF'), bend(-6, -9), bend(9, -1), bend(67, 100.6), bend(150, 99), bend(156.6, 58), bend(149.4, -32), bend(126, -57)],
    given: M170, rng: root.fork('levels'), sight: 26,
  });
  book.add('2026-06-09', 'GW LEVELS 0609.dat', levels.text);
  /** The control as the office gives it out: positions from both occupations, elevations from the levels. */
  const control = new Map<string, Grid3>();
  for (const n of CONTROL) {
    const seen = occupied.get(n)!;
    control.set(n, { n: mean(seen.map((p) => p.n)), e: mean(seen.map((p) => p.e)), z: levels.leveled.get(n)! });
  }
  book.add('2026-06-09', 'GW CONTROL.csv', csv(CONTROL.map((n) => [n, control.get(n)!, n === 'M 170' ? 'BM' : 'CP'])));

  const LOGGER = { from: '2026-06-10 09:00', to: '2026-07-17 10:00' };
  const tieOf = (name: string) => ({ name, attrs: ATTRS[name] });
  // ============================================================ 6/10: the total station, the staff and the logger
  const benches = new Map<string, StoredPoint>();
  {
    const job = start({
      name: 'GW 0610 TS', created: '2026-06-10T07:31:08',
      note: 'Crew of two. Overcast, 55 F. Total station for the drive under the trees, the building, and the edge of the wall.\nControl from GW CONTROL.csv: positions by network RTK, elevations by levels from M 170.',
    });
    for (const n of CONTROL) job.keyIn({ name: n, code: n === 'M 170' ? 'BM' : 'CP', pos: control.get(n)! });
    job.wait(700);
    job.connect(kit.gun, { pressure: 1012, temperature: 13 });
    const rng = root.fork('GW 0610 crew');
    const crew = new Crew({ job, ground: truth, mode: 'ts', next: 501, rng, marks, control: ['1', '2', '3'], reach: 95, blunder: 0.006, endCodes: true });
    crew.setup('2', '3');
    const tideShot = (note: string) => {
      const t = job.time;
      const staff = readStaff(t);
      crew.shot('TID', { ...side(staffAt.p, staffAt.az, 0.12), z: ft(water(t)) }, { reflectorless: true, attrs: { Observed: `${clock(t)}, by eye`, 'Gauge reading': `${staff} ft` }, note });
    };
    benches.set('B', crew.shot('BM', marks.get('B')!, { ...tieOf('B'), note: 'Drill hole in a cap stone of the west wall, a yard north of the staff. For the staff and the logger.' }));
    crew.shot('GGE', marks.get('STAFF')!, { name: 'STAFF', attrs: { Gauge: 'Staff gauge', 'Shot at': 'Top' }, note: 'Tide staff, 12 ft, on a timber bolted to the west wall. Its top is the 12.00 mark, leveled on 6/9.' });
    crew.shot('GGE', { ...side(along(westWall, 41.4).p, along(westWall, 41.4).az, 0.14), z: cap(marks.get('B')!) }, { attrs: { Gauge: 'Pressure logger', 'Shot at': 'Reference mark' }, note: 'Pressure logger in a slotted pipe beside the staff, vented cable to a box on the wall. Reads every 6 minutes on the same minutes as NOAA at Bar Harbor. Started 9:00 AM.' });
    job.at('2026-06-10T09:06:00');
    tideShot('First check of the logger');
    benches.set('A', crew.shot('BM', marks.get('A')!, { ...tieOf('A'), note: 'Drill hole in the top of a cut block, 5 by 3 ft, bedded in the ground by the pile west of the drive.' }));
    const trees: [number, number, string, 'TRD' | 'TRC', number][] = [[-12.6, 2.4, 'Red spruce', 'TRC', 13], [-15.8, -1.6, 'Paper birch', 'TRD', 8], [14.6, -7.4, 'White ash', 'TRD', 10], [18.6, 2.6, 'Red spruce', 'TRC', 11], [23.4, 8.8, 'Red spruce', 'TRC', 15], [33.6, 32.6, 'Red maple', 'TRD', 12], [44.2, 52, 'Northern white cedar', 'TRC', 9]];
    const lines: LineWork[] = [
      { code: 'DRD', line: smooth(driveWest, 1), z: truth, spacing: 13, fuzz: 0.1, attrs: { 'Shot at': 'Left edge', Material: 'Gravel', Use: 'Local' }, note: 'West edge of the drive' },
      { code: 'DRD', line: smooth(driveEast, 1), z: truth, spacing: 13, fuzz: 0.1, attrs: { 'Shot at': 'Right edge', Material: 'Gravel', Use: 'Local' }, note: 'East edge of the drive' },
      { code: 'DRD', line: driveWest.map((p) => ({ n: (p.n + along(driveEast, Math.max(0, project(driveEast, p).s)).p.n) / 2, e: (p.e + along(driveEast, Math.max(0, project(driveEast, p).s)).p.e) / 2 })).slice(3), z: (p) => truth(p) + ft(0.12), spacing: 15, fuzz: 0.12, attrs: { 'Shot at': 'Centerline', Material: 'Gravel', Use: 'Local' } },
      { code: 'AC', line: ring(PAVEMENT), z: truth, spacing: 9, fuzz: 0.03, attrs: { Part: 'Shoulder' }, note: 'Edge of the pavement of Route 1' },
      { code: 'BLD', line: ring(BUILDING), z: () => truth(at(8, 12)) + ft(3), corners: true, first: 'R3', reflectorless: true, attrs: { Stories: '1', Material: 'Wood siding' }, note: 'Three corners, 3 ft up the siding' },
      { code: 'DECK', line: ring(PORCH), z: () => truth(at(8, 12)) + ft(1.4), corners: true, reflectorless: true, attrs: { Kind: 'Deck', Material: 'Wood' } },
      { code: 'WLT', line: wall, z: cap, spacing: 4.2, fuzz: 0.03, bend: 14, attrs: { Wall: 'Seawall or bulkhead', Material: 'Stone', Face: 'Front', Surface: 'Ground' }, note: 'Outer edge of the cap stones, dry-laid granite. The stones at the south-west corner have shifted: the edge is taken as it is.' },
    ];
    // The way down to the float, at whatever height the tide has it.
    const deckEnd = at(-12.6, -61.6);
    const floatTop = () => ft(water(job.time) + 1.3);
    const gang = azimuth(deckEnd, at(-3, -66.4));
    const gangway: Line = [side(deckEnd, gang, -0.6), side(at(-3, -66.4), gang, -0.6), side(at(-3, -66.4), gang, 0.6), side(deckEnd, gang, 0.6)];
    lines.push(
      { code: 'DOCK', line: gangway, corners: true, closed: true, z: (p) => (dist(p, deckEnd) < 2 ? cap(deckEnd) : floatTop() + ft(0.3)), attrs: { Kind: 'Gangway' }, note: 'Aluminum gangway, 4 ft wide, hinged at the wall' },
      { code: 'DOCK', line: ring([[-3.3, -64.7], [1.7, -68], [0, -70.5], [-4.5, -67.5]]), corners: true, closed: true, z: floatTop, attrs: { Kind: 'Floating dock' }, note: 'Wood float. Its height goes with the tide.' },
    );
    crew.survey(lines, trees.map(([e, n, species, code, trunk]): PointWork => ({ code, pos: at(e, n), attrs: { Species: species, Trunk: trunk, Health: 'Good' } })), { pickUp: 4 });
    crew.check('2');
    tideShot('Second check of the logger');
    job.wait(500);
    tideShot('Third check of the logger');
    job.wait(300);
    topo.push(...crew.taken);
    book.add('2026-06-10', `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 6/16: everything the low tide uncovers
  const NIGHT = { t: '2026-06-16 00:54', z: 0 };
  {
    const night = turnsOf(wharfTide).find((x) => x.high && x.t.startsWith('2026-06-16 0'))!;
    NIGHT.t = night.t;
    NIGHT.z = night.z;
  }
  let wrack: StoredPoint[] = [];
  const lotRing = ring(LOT);
  {
    const job = start({
      name: 'GW 0616', created: '2026-06-16T05:58:47',
      note: `Crew of three. Fog until eight, calm, 54 F. New moon was yesterday and the tides are big: low water at the wharf about 8 this morning.\nThe riprap, the fallen stone and the flats on foot, the foot of the west wall from the skiff with the pole run out. Control from GW CONTROL.csv.`,
    });
    for (const n of CONTROL) job.keyIn({ name: n, code: n === 'M 170' ? 'BM' : 'CP', pos: control.get(n)! });
    job.wait(420).startNetworkRtk({ rover: kit.rover, ...caster, near: marks.get('1')! });
    const crew = rover(job, 701, { walk: 0.7 });
    crew.standAt(marks.get('1')!);
    crew.check('1');
    // What the night left on the deck.
    const line = contours((p) => (insideRing(dry, p) ? truth(p) : NaN), ft(NIGHT.z), { n0: O.n - 66, n1: O.n - 10, e0: O.e - 62, e1: O.e + 10 }, 1)[0];
    const from = crew.taken.length;
    crew.line({ code: 'MHW', line: smooth(line, 2), z: () => ft(NIGHT.z + where.normal(0, 0.05)), spacing: 6, fuzz: 0.12, attrs: { Line: 'Wrack line', 'Fixed by': 'Seen on the ground' }, note: 'Fresh rockweed and straw across the deck, wet below it: the high tide of last night. Everything south and west of here was under water.' });
    wrack = crew.taken.slice(from);
    crew.line({ code: 'RRP', line: riprapToe, z: truth, spacing: 6, fuzz: 0.2, attrs: { 'Rock size': '1 to 4 ft' }, note: 'Toe of the riprap on the mud' });
    for (const l of LEDGES) crew.line({ code: 'RKO', line: ring(l), z: (p) => truth(p) + ft(0.5), spacing: 4, fuzz: 0.2, closed: true, note: 'Ledge with rockweed on it' });
    // The flat between the riprap and the water, on the lot's side of the cove.
    const flat: PointWork[] = [];
    for (let k = 0; k < 9; k++) {
      const row: PointWork[] = [];
      for (let q = 0; q < 6; q++) {
        const a = along(riprapToe, 6 + k * 6);
        const p = side(a.p, a.az, 3.5 + q * 5.2 + where.normal(0, 0.6), where.normal(0, 0.7));
        if (truth(p) < ft(-3.6) || project(lotRing, p).o > 6 && !insideRing(lotRing, p) || LEDGES.some((l) => insideRing(ring(l), p)) || p.n - O.n > -9) continue;
        row.push({ code: 'GND', pos: p, dz: ft(where.normal(-0.05, 0.05)), attrs: { Ground: where.chance(0.8) ? 'Mud' : 'Rock' } });
      }
      flat.push(...(k % 2 ? row.reverse() : row));
    }
    crew.survey([], flat);
    job.at('2026-06-16T07:46:00');
    // The edge of the water at the bottom of the tide.
    const low = ft(water('2026-06-16T08:00:00'));
    const cove = contours((p) => (project(wall, p).o < 0 || p.e > O.e - 13 ? bed.at(p) * FT : NaN), low, { n0: O.n - 72, n1: O.n - 14, e0: O.e - 11, e1: O.e + 44 }, 1)[0];
    crew.line({ code: 'EW', line: smooth(cove, 3), z: () => ft(water(job.time)), spacing: 7, fuzz: 0.2, attrs: { 'Water body': 'Bay or ocean', Observed: 'Low water, 6/16/2026' }, note: 'Edge of the water in the east cove at the bottom of the tide' });
    const tide = (p: Grid) => {
      const t = job.time;
      const staff = readStaff(t);
      crew.shot('TID', { ...p, z: ft(water(job.time)) }, { attrs: { Observed: `${clock(t)}, still water`, 'Gauge reading': `${staff} ft` }, note: 'Pole on the edge of the water while the staff was read' });
    };
    tide(along(cove, 5).p);
    crew.line({ code: 'RRP', line: rubble, z: truth, spacing: 5, fuzz: 0.25, attrs: { 'Rock size': 'Cut blocks, 2 to 5 ft' }, note: 'Outer edge of the stone lying along the foot of the south wall, weed on it' });
    crew.line({ code: 'WLB', line: part(wall, corner + 4, wallLength - 0.5).map((p, i, l) => side(p, azimuth(l[Math.max(0, i - 1)], l[Math.min(l.length - 1, i + 1)]), 0.5)), z: truth, spacing: 6, fuzz: 0.06, meets: 2.5, attrs: { Wall: 'Seawall or bulkhead', Material: 'Stone', Face: 'Front' }, note: 'South wall, where its face goes into the fallen stone' });
    job.wait(420);
    tide(side(along(wall, 6).p, along(wall, 6).az, 3));
    job.setPole(ft(11.5));
    job.note('In the skiff along the west wall. Pole run out to 11.50 ft, its foot on the bottom against the stones.');
    crew.line({ code: 'WLB', line: part(wall, 1.5, corner + 2.6).map((p, i, l) => side(p, azimuth(l[Math.max(0, i - 1)], l[Math.min(l.length - 1, i + 1)]), 0.5)), z: truth, spacing: 5.5, fuzz: 0.07, meets: 2.5, attrs: { Wall: 'Seawall or bulkhead', Material: 'Stone', Face: 'Front' }, note: 'Foot of the west wall under water, on cobble and mud, and round the corner to the fallen stone' });
    job.setPole(2);
    job.wait(500);
    crew.check('2');
    crew.check('1');
    job.wait(240);
    topo.push(...crew.taken.filter((p) => !p.code.startsWith('MHW') && !p.code.startsWith('TID')));
    book.add('2026-06-16', `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 6/17: soundings at slack water
  interface Sounding extends Grid3 {
    name: string;
    line: string;
    time: string;
    depth: number;
    level: number;
  }
  const soundings: Sounding[] = [];
  const turns = turnsOf(wharfTide);
  const slack = turns.find((x) => x.high && x.t.startsWith('2026-06-17 1'))!;
  {
    const face = azimuth(southWall[0], southWall[southWall.length - 1]);
    const outward = face + 90;
    const r = root.fork('soundings');
    const area = ring([[-34, -8], [-74, -12], [-104, -44], [-116, -92], [-76, -130], [18, -130], [44, -100], [44, -46], [30, -25], [19, -24], [14, -34], [4, -52], [-8, -64]]);
    const lines: { id: string; pts: Grid[] }[] = [];
    const mid = along(southWall, lengthOf(southWall) / 2).p;
    const take = (id: string | undefined, from: Grid, az: number, length: number, gap: number) => {
      const pts: Grid[] = [];
      for (let s = r.uniform(0, gap); s < length; s += gap * r.uniform(0.8, 1.2)) {
        // A skiff steers to a foot or three of its line.
        const p = side(from, az, 0.5 * Math.sin(s / 11 + from.e) + r.normal(0, 0.1), s);
        const w = project(wall, p);
        if (!insideRing(area, p) || (w.o < 3 && w.o > -60 && insideRing(dry, p)) || Math.abs(w.o) < 3 || insideRing(dry, p) || truth(p) > ft(1.6)) continue;
        pts.push(p);
      }
      if (pts.length > 3) lines.push({ id: id ?? String(lines.length + 1), pts });
    };
    for (let across = -11; across <= 11; across++) take(undefined, side(side(mid, face, 0, across * 25 * FT), outward, 0, -62), outward, 150, 4);
    lines.forEach((l, i) => i % 2 && l.pts.reverse());
    for (const [i, o] of [11, 32, 54].entries()) take(`X${i + 1}`, side(side(mid, face, 0, -90), outward, 0, o), face, 190, 4.5);
    let t = Date.parse('2026-06-17T14:13:20Z');
    let last: Grid | undefined;
    let n = 1001;
    for (const l of lines) {
      if (last) t += (dist(last, l.pts[0]) / 1.2 + r.uniform(25, 60)) * 1000;
      for (const p of l.pts) {
        if (last) t += Math.min(12, dist(last, p) / 1.25) * 1000;
        last = p;
        const time = new Date(t).toISOString().slice(0, 19);
        const bottom = truth(p) / FT + r.normal(0, 0.09);
        // The water under the antenna, a wave's width from still.
        const level = water(time) + r.normal(0, 0.03) + 0.015;
        const depth = Math.round((level - bottom) * 10) / 10;
        soundings.push({ name: String(n++), n: p.n, e: p.e, z: ft(level - depth), depth, level, time, line: l.id });
      }
    }
    const job = start({
      name: 'GW 0617', created: '2026-06-17T13:09:15',
      note: `Crew of two in a 16 ft skiff. Sun, light wind from the south, 66 F. High water at the wharf about ${clock(slack.t.replace(' ', 'T'))}, and the current turns with it.\nSingle beam echo sounder, 200 kHz, on a pole under the rover: antenna 7.42 ft above the transducer face. Soundings are in GW SOUNDINGS 0617.csv.`,
    });
    for (const n of CONTROL) job.keyIn({ name: n, code: n === 'M 170' ? 'BM' : 'CP', pos: control.get(n)! });
    job.wait(300).startNetworkRtk({ rover: kit.rover, ...caster, near: marks.get('1')! });
    const crew = rover(job, 901, { blunder: 0 });
    crew.standAt(marks.get('1')!);
    crew.check('1');
    crew.check('2');
    const tide = (e: number, n: number, note: string) => {
      const t = job.time;
      const staff = readStaff(t);
      crew.shot('WSE', { ...at(e, n), z: ft(water(job.time)) }, { attrs: { 'Water body': 'Bay or ocean', Observed: `${clock(t)}. Staff ${staff} ft` }, note });
    };
    job.wait(500);
    tide(-52, -34, 'Pole held at the surface from the skiff, beside the staff');
    job.wait(300);
    job.note('Bar check beside the wall at 1:50 PM. Bar at 5.00, 10.00 and 12.00 ft: read 4.98, 9.97, 11.98. Water 55 F and 31 parts per thousand of salt: sound at 4,906 ft/s.');
    const end = soundings[soundings.length - 1].time;
    job.note(`Soundings from ${clock(soundings[0].time)} to ${clock(end)}: ${lines.length - 3} lines 25 ft apart, square to the south wall, and three across them.`);
    job.at(end);
    job.wait(400);
    tide(-53, -35, 'Pole held at the surface from the skiff, beside the staff');
    job.wait(200);
    job.note('Second bar check at the end: 5.00 read 4.99, 10.00 read 9.98.');
    crew.check('1');
    job.wait(200);
    book.add('2026-06-17', `${job.opts.name}.jxl`, job.toJxl());
    book.add('2026-06-17', 'GW SOUNDINGS 0617.csv', `${['Point,Time,Northing,Easting,Elevation,Depth,Water level,Line,Code', ...soundings.map((s) => `${s.name},${s.time.slice(11)},${usft(s.n)},${usft(s.e)},${usft(s.z)},${s.depth.toFixed(1)},${s.level.toFixed(2)},${s.line},SND`)].join('\r\n')}\r\n`);
  }

  // ============================================================ 6/18 and 10/27: the studs in the wall
  interface Epoch {
    day: string;
    seen: Map<string, StoredPoint>;
    leveled: Map<string, number>;
    miss: number;
    length: number;
    back: number;
  }
  const monitor = (o: { day: string; name: string; created: string; levels: string; note: string; pressure: number; temperature: number; }): Epoch => {
    const job = start({ name: o.name, created: o.created, note: o.note });
    for (const n of CONTROL) job.keyIn({ name: n, code: n === 'M 170' ? 'BM' : 'CP', pos: control.get(n)! });
    job.wait(900);
    const r = root.fork(o.name);
    job.connect(kit.gun, { pressure: o.pressure, temperature: o.temperature });
    const near = (name: string, sd: number): Grid3 => {
      const p = marks.get(name)!;
      return { n: p.n + r.normal(0, sd), e: p.e + r.normal(0, sd), z: p.z + r.normal(0, sd) };
    };
    const tripod: Target = { name: 'Tripod', prism: 'SSeriesTraversePrism', constant: 0, height: ft(Number(r.uniform(4.9, 5.6).toFixed(2))) };
    const mini: Target = { name: 'Mini prism', prism: 'CustomPrism', constant: 0.0175, height: ft(0.328) };
    const [station, backsight] = [near('2', 0.0005), near('3', 0.0007)];
    job.stationSetup({ station: '2', hi: ft(Number(r.uniform(4.9, 5.4).toFixed(2))), backsight: '3', target: tripod, truth: { station, backsight } });
    job.wait(300);
    const seen = new Map<string, StoredPoint>();
    const groups = [STONES.slice(0, 5), STONES.slice(5)];
    for (const g of groups) {
      for (const p of job.turnSets({ backsight: { target: tripod, truth: backsight }, to: g.map(([name, , text]) => ({ name, code: 'CP', pos: near(name, 0.0002), target: mini, note: `Stainless stud in a cap stone, ${text}. Mini prism screwed on.` })), sets: 4 })) seen.set(p.name, { ...p });
      job.wait(240);
    }
    job.ts({ name: '1', code: 'CP', pos: marks.get('1')!, target: { ...tripod, name: 'Rod', prism: 'VXSSeriesMultiTrack', height: ft(6.5) }, classification: 'Check' });
    job.wait(300);
    book.add(o.day, `${o.name}.jxl`, job.toJxl());
    const run = levelRun({ name: o.levels, stops: [stop('2'), ...STONES.map(([n]) => stop(n)), stop('B'), stop('A')], given: control.get('2')!.z, rng: root.fork(o.levels), sight: 26 });
    book.add(o.day, `${o.levels}.dat`, run.text);
    return { day: o.day, seen, leveled: run.leveled, miss: run.misclosure, length: run.length, back: dist(job.points.get('3')!, job.points.get('2')!) };
  };
  const june = monitor({
    day: '2026-06-18', name: 'GW 0618 MONITOR', levels: 'GW LEVELS 0618', created: '2026-06-18T07:44:52', pressure: 1016, temperature: 14,
    note: 'Crew of two. Clear, calm, 57 F. First measurement of eight studs set in the cap stones on 6/10: 3/8 in. stainless, in epoxy, about 14 in. back from the face.\nFrom 2, sighting 3, neither of them on the wharf. Four sets on both faces, mini prism on each stud. Then levels over the studs from 2.',
  });

  // ============================================================ 7/17: the end of the record
  {
    const job = start({
      name: 'GW 0717', created: '2026-07-17T08:36:20',
      note: 'Crew of two. Haze, 71 F. Last checks of the staff, logger out at 10:06 AM. Staff left up for the fall.',
    });
    for (const n of CONTROL) job.keyIn({ name: n, code: n === 'M 170' ? 'BM' : 'CP', pos: control.get(n)! });
    job.wait(300).startNetworkRtk({ rover: kit.rover, ...caster, near: marks.get('1')! });
    const crew = rover(job, 951, { blunder: 0 });
    crew.standAt(marks.get('1')!);
    crew.check('1');
    crew.check('2');
    const shore = along(riprapToe, 24);
    for (const wait of [200, 900, 900]) {
      job.wait(wait);
      const t = job.time;
      const staff = readStaff(t);
      const z = water(t);
      // Out over the flat to where the water is.
      let p = shore.p;
      for (let o = 0; o < 30; o += 0.25) {
        p = side(shore.p, shore.az, o);
        if (truth(p) < ft(z)) break;
      }
      crew.shot('TID', { ...p, z: ft(water(job.time)) }, { attrs: { Observed: `${clock(t)}, still water`, 'Gauge reading': `${staff} ft` }, note: 'Pole on the edge of the water while the staff was read' });
    }
    job.at('2026-07-17T10:06:00');
    crew.shot('BM', marks.get('B')!, { name: 'B', attrs: ATTRS.B, note: 'By RTK, to see that nothing has changed at the staff' });
    job.wait(200);
    book.add('2026-07-17', `${job.opts.name}.jxl`, job.toJxl());
  }
  const october = monitor({
    day: '2026-10-27', name: 'GW 1027 MONITOR', levels: 'GW LEVELS 1027', created: '2026-10-27T09:12:05', pressure: 1021, temperature: 6,
    note: 'Crew of two. Clear, 42 F, wind dropping. The eight studs again, four months after the first time, in the same way with the same instrument. All eight are in place and tight.',
  });

  // ---------------------------------------------------------------- the record
  const drift = (t: string) => (-0.02 * (Date.parse(`${t.slice(0, 10)}T00:00:00Z`) - Date.parse('2026-06-10T00:00:00Z'))) / (37 * 86_400_000);
  const sensor = root.fork('logger');
  const record: Level[] = wharfTide.filter((l) => l.t >= LOGGER.from && l.t <= LOGGER.to).map((l) => ({ t: l.t, z: Math.round((l.z + drift(l.t) + sensor.normal(0, 0.012)) * 100) / 100 }));
  const outsideNow = new Map(outside.map((l) => [l.t, l.z]));
  {
    const warm = root.fork('water temperature');
    let slow = 0;
    const rows = record.map((l, i) => {
      slow = slow * 0.995 + warm.normal(0, 0.02);
      const f = 51.5 + (6.5 * i) / record.length + 1.1 * Math.sin(((Number(l.t.slice(11, 13)) - 11) / 24) * 2 * Math.PI) - 0.25 * l.z + slow;
      return `${l.t}   ${l.z.toFixed(2).padStart(7)}   ${f.toFixed(1).padStart(7)}   ${(outsideNow.get(l.t) ?? NaN).toFixed(2).padStart(10)}`;
    });
    book.add('2026-07-17', 'GW WATER LEVELS.txt', crlf([
      "GORDON'S WHARF: WATER LEVELS EVERY SIX MINUTES",
      SIMULATED,
      '',
      wrapText('The second column is made up: worked out from the third, which is real, and from how late slack water comes above the falls. The third is the record of the NOAA gauge at Bar Harbor, station 8413320, in the public domain.'),
      '',
      'Time is Eastern Daylight. Wharf: feet, NAVD 88. Water: degrees F, made up. Bar Harbor: feet above mean lower low water there.',
      '',
      'date       time    wharf ft   water F   Bar Harbor ft',
      ...rows,
      '',
    ]));
  }

  // ---------------------------------------------------------------- the office
  const OFFICE = '2026-07-24';
  const DRAWING = 'GW EXISTING.dxf';
  const month = (list: Level[]) => turnsOf(list).filter((x) => x.t >= '2026-06-10 12:00' && x.t < '2026-07-10 00:00');
  const [atWharf, atGauge] = [meansOf(month(record)), meansOf(month(barHarbor))];
  const accepted = { mhhw: GAUGE.mhhw + GAUGE.mllw, mhw: GAUGE.mhw + GAUGE.mllw, mtl: GAUGE.mtl + GAUGE.mllw, mlw: GAUGE.mlw + GAUGE.mllw, mllw: GAUGE.mllw };
  const datum = compared(atWharf, atGauge, accepted);
  const lag = (high: boolean) => {
    const [a, b] = [month(record).filter((x) => x.high === high), month(barHarbor).filter((x) => x.high === high)];
    const minutes = (t: string) => Date.parse(`${t.replace(' ', 'T')}Z`) / 60_000;
    return mean(a.flatMap((x) => {
      const before = b.filter((y) => minutes(y.t) < minutes(x.t) && minutes(x.t) - minutes(y.t) < 240).at(-1);
      return before ? [minutes(x.t) - minutes(before.t)] : [];
    }));
  };

  // One surface through everything measured, above water and below it.
  const kindOf = (p: { code: string }) => /^([A-Z]+)/.exec(p.code)?.[1] ?? '';
  const ground: { n: number; e: number; z: number; code: string; name: string }[] = [
    ...topo.filter((p) => ['WLT', 'WLB', 'RRP', 'DRD', 'VGE', 'GND', 'RKO', 'AC', 'EW'].includes(kindOf(p))),
    ...soundings.map((s) => ({ ...s, code: 'SND' })),
  ];
  const strings: { code: string; nodes: number[]; closed: boolean; front?: boolean }[] = [];
  {
    const open = new Map<string, (typeof strings)[number]>();
    ground.forEach((p, i) => {
      const id = /^([A-Z]+\d+)/.exec(p.code)?.[1];
      if (!id) return;
      if (/ BL\b/.test(p.code) || !open.has(id)) {
        const s = { code: kindOf(p), nodes: [] as number[], closed: false };
        strings.push(s);
        open.set(id, s);
      }
      open.get(id)!.nodes.push(i);
      if (/ CL\b/.test(p.code)) open.get(id)!.closed = true;
    });
  }
  const breaks: BreaklineInput[] = strings.filter((l) => l.nodes.length > 1).map((l, i) => ({ id: i, code: l.code, nodes: l.nodes, closed: l.closed }));
  const tin = buildSurface(ground.map((p) => ({ x: p.e, y: p.n, z: p.z, id: p.name })), breaks, { maxEdge: 24 });
  const levelLines = (feet: number): Line[] => tinContours(tin, Math.abs(feet), FT, 1).filter((c) => Math.abs(c.level - feet) < 1e-4).map((c) => c.coords.map(([x, y]) => ({ e: x, n: y })));

  // How the soundings of the cross lines sit with those of the others: each against its nearest neighbor.
  const crossed = soundings.filter((s) => s.line.startsWith('X')).flatMap((s) => {
    const near = soundings.filter((x) => !x.line.startsWith('X')).map((x) => ({ x, d: dist(x, s) })).sort((a, b) => a.d - b.d)[0];
    return near.d < 1.6 ? [(s.z - near.x.z) / FT] : [];
  });
  const rms = (list: number[]) => Math.sqrt(mean(list.map((v) => v * v)));
  const front = ground.filter((p, i) => p.code.startsWith('WLT') && strings.some((s) => s.nodes.includes(i)) && Math.abs(project(wall, p).o) < 0.4);
  const lowest = [...front].sort((a, b) => a.z - b.z)[0];
  const highs = month(record).filter((x) => x.high);
  const over = highs.filter((x) => x.z > lowest.z / FT);
  const longest = Math.max(...topo.filter((p) => p.code.startsWith('WLB')).map((p) => {
    const w = project(wall, p);
    return (cap(side(along(wall, w.s).p, along(wall, w.s).az, -0.05)) - p.z) / FT;
  }));

  const staffTop = levels.leveled.get('STAFF')! / FT;
  const zero = staffTop - 12;
  const vs = readings.map((x) => ({ ...x, elev: x.staff + zero, log: levelAt(record, x.t) })).filter((x) => x.t >= '2026-06-10T09:00');
  book.add(OFFICE, 'GW REPORT.txt', crlf([
    "GORDON'S WHARF, WEST SULLIVAN: SURVEY OF THE WHARF, THE BOTTOM AND THE TIDE, JUNE AND JULY 2026",
    SIMULATED,
    '',
    wrapText('No such survey was made or ordered, and no one should lean on a number in it: not for a permit, not for a boat, not for a boundary. What is real in it is said where it comes up.'),
    '',
    'WHERE AND IN WHAT',
    wrapText(`Maine State Plane, East Zone, NAD 83 (2011) epoch 2010.00, US survey feet. Elevations are NAVD 88. Distances on the drawing are grid: divide by ${mapScale.toFixed(8)} for the ground.`, '  '),
    '',
    'CONTROL',
    wrapText('Network RTK, two occupations of three minutes, more than four hours apart. Elevations are from the levels. The last two columns are how far apart the two occupations were, and what GEOID18 gave over what was leveled.', '  '),
    '  point     northing        easting       elevation   apart    GNSS less level',
    ...CONTROL.map((n) => {
      const seen = occupied.get(n)!;
      const c = control.get(n)!;
      return `  ${n.padEnd(6)} ${usft(c.n).padStart(11)}   ${usft(c.e).padStart(12)}   ${usft(c.z).padStart(9)}    ${usft(dist(seen[0], seen[1]))}     ${signed((mean(seen.map((p) => p.z)) - c.z) / FT)}`;
    }),
    '',
    'LEVELS',
    wrapText(`Digital level, two readings back and two ahead at each setup. From the federal bench mark M 170 (PE0089, published 3.605 m, 11.83 ft) up to Route 1, down the drive to the wharf and back: ${levels.setups} setups, ${(levels.length / FT).toFixed(0)} ft, closed ${Math.abs(levels.misclosure / FT).toFixed(3)} ft. The mark and its elevation are real. That it was found is not.`, '  '),
    `  A   drill hole in a cut block west of the drive          ${usft(levels.leveled.get('A')!, 3)}`,
    `  B   drill hole in a cap stone beside the staff           ${usft(levels.leveled.get('B')!, 3)}`,
    `  top of the staff, its 12.00 mark                         ${staffTop.toFixed(3)}`,
    `  zero of the staff                                        ${zero.toFixed(3)}`,
    '',
    'THE STAFF AND THE LOGGER',
    '  date     time       staff    elevation   logger    difference',
    ...vs.map((x) => `  ${Number(x.t.slice(5, 7))}/${x.t.slice(8, 10)}    ${clock(x.t).padStart(8)}   ${x.staff.toFixed(2).padStart(5)}    ${x.elev.toFixed(2).padStart(7)}   ${x.log.toFixed(2).padStart(7)}      ${signed(x.log - x.elev)}`),
    '',
    'THE TIDE ON THIS SIDE OF THE FALLS',
    wrapText(`The falls hold the tide back. In this record high water at the wharf comes ${Math.round(lag(true))} minutes after high water at Bar Harbor and low water ${Math.round(lag(false))} minutes after, and the range is ${(((atWharf.mhw - atWharf.mlw) / (atGauge.mhw - atGauge.mlw)) * 100).toFixed(0)} percent of the range there. (The Coast Pilot gives slack water above the falls as 80 and 105 minutes late. The record was made to agree with it.)`, '  '),
    wrapText(`Datums of the 1983 to 2001 epoch, by comparison with Bar Harbor over ${atWharf.highs} high and ${atWharf.lows} low waters, June 10 to July 9, modified range ratio method. The mean level at Bar Harbor in that month was ${(atGauge.mtl - accepted.mtl).toFixed(2)} ft above its mean for the epoch, and that is taken off. All in feet, NAVD 88:`, '  '),
    '',
    '                             month at    month at     epoch at      epoch at    NOAA model',
    '                             the wharf   Bar Harbor   Bar Harbor    the wharf   at the wharf',
    ...([['mean higher high water', 'mhhw', 5.74], ['mean high water', 'mhw', 5.32], ['mean tide level', 'mtl', undefined], ['mean low water', 'mlw', -5.53], ['mean lower low water', 'mllw', -5.89]] as [string, keyof typeof datum, number | undefined][]).map(
      ([label, k, model]) => `  ${label.padEnd(24)} ${atWharf[k].toFixed(2).padStart(8)}    ${atGauge[k].toFixed(2).padStart(8)}     ${accepted[k].toFixed(2).padStart(8)}      ${datum[k].toFixed(2).padStart(8)}      ${model === undefined ? '' : model.toFixed(2).padStart(8)}`.trimEnd(),
    ),
    '',
    wrapText('The last column is what NOAA\'s datum model, VDatum, gives for the same place. It has the same range above the falls as below them. A month of record is good to a tenth or two of a foot, and this one is made up.', '  '),
    wrapText(`The state's table of the highest annual tide gives ${HAT.toFixed(1)} ft for this reach. That is the line a shoreland permit goes by, whatever a gauge says, and it is on the drawing. The highest water in this record was ${Math.max(...record.map((l) => l.z)).toFixed(2)} ft.`, '  '),
    '',
    'THE WHARF',
    wrapText(`The cap stones run from ${usft(lowest.z, 1)} ft at ${lowest.name} to ${usft(Math.max(...front.map((p) => p.z)), 1)} ft by the shore. ${over.length} of the ${highs.length} high waters from June 10 to July 9 stood above the lowest of them. The night tide of June 16 reached ${NIGHT.z.toFixed(2)} ft by the logger, and the wrack it left across the deck was measured that morning at ${usft(mean(wrack.map((p) => p.z)))} ft.`, '  '),
    wrapText(`The west wall is highest at the south-west corner, about ${longest.toFixed(0)} ft from the bottom to the top of the cap stones. Along the south wall cut stone lies at its foot, 10 to 20 ft wide, and dries at low water.`, '  '),
    wrapText(`Flood zone VE, base flood elevation ${FLOOD} ft (FEMA, Hancock County). The whole deck is ${(FLOOD - 8.5).toFixed(0)} to ${(FLOOD - lowest.z / FT).toFixed(0)} ft below it.`, '  '),
    '',
    'THE BOTTOM',
    wrapText(`${soundings.length} soundings between ${clock(soundings[0].time)} and ${clock(soundings[soundings.length - 1].time)} on June 17, around slack water at ${clock(slack.t.replace(' ', 'T'))}. Each is taken from the water under the rover, not from the staff. Where the three cross lines come within 5 ft of another sounding (${crossed.length} places) they differ by ${rms(crossed).toFixed(2)} ft, root mean square, and ${signed(mean(crossed))} on average. Deepest: ${usft(Math.min(...soundings.map((s) => s.z)), 1)} ft NAVD 88, which is ${(datum.mllw - Math.min(...soundings.map((s) => s.z)) / FT).toFixed(1)} ft at mean lower low water.`, '  '),
    wrapText(`At mean lower low water there is ${(() => {
      const list = soundings.filter((s) => dist(s, at(1, -69.4)) < 4).map((s) => datum.mllw - s.z / FT);
      return `${Math.min(...list).toFixed(1)} to ${Math.max(...list).toFixed(1)}`;
    })()} ft of water at the outer end of the float.`, '  '),
    '',
    'WHAT THIS IS NOT',
    wrapText('Not a boundary survey. The lot lines on the drawing are the state\'s map of public land laid under the work: no deed was read, no corner looked for. In Maine a shore lot often goes to low water, so where low water is matters to more than boats. That is for a surveyor with the deeds.', '  '),
    '',
  ]));

  // ============================================================ 10/30: did the wall move
  {
    const row = (n: string) => {
      const [a, b] = [june.seen.get(n)!, october.seen.get(n)!];
      const w = project(wall, a);
      const az = along(wall, w.s).az;
      const d = { n: (b.n - a.n) / FT, e: (b.e - a.e) / FT };
      return { n, out: -d.n * Math.sin(az * RAD) + d.e * Math.cos(az * RAD), alongWall: d.n * Math.cos(az * RAD) + d.e * Math.sin(az * RAD), up: (october.leveled.get(n)! - june.leveled.get(n)!) / FT };
    };
    const rows = STONES.map(([n]) => row(n));
    const most = Math.max(...rows.flatMap((r) => [Math.abs(r.out), Math.abs(r.alongWall)]));
    const mostUp = Math.max(...rows.map((r) => Math.abs(r.up)));
    book.add('2026-10-30', 'GW WALL REPORT.txt', crlf([
      "GORDON'S WHARF: EIGHT STUDS IN THE WALL, JUNE 18 AND OCTOBER 27, 2026",
      SIMULATED,
      '',
      wrapText('Made up from end to end. No one has put studs in this wall for this, and nothing here says whether the real wall moves.'),
      '',
      'HOW',
      wrapText('Total station with a standard error of 1 second, on 2, sighting 3. Neither is on the wharf: 2 is a rod driven to refusal in old ground by the drive, 3 a nail in the pavement of Route 1. Four sets on both faces to a mini prism screwed to each stud. Then a level loop over all eight from 2.', '  '),
      `  level loop   June ${(june.length / FT).toFixed(0)} ft, closed ${Math.abs(june.miss / FT).toFixed(4)} ft     October ${(october.length / FT).toFixed(0)} ft, closed ${Math.abs(october.miss / FT).toFixed(4)} ft`,
      '',
      'JUNE',
      '  stud     northing        easting      elevation   where',
      ...STONES.map(([n, , text]) => `  ${n}    ${usft(june.seen.get(n)!.n, 3).padStart(12)}   ${usft(june.seen.get(n)!.e, 3).padStart(13)}   ${usft(june.leveled.get(n)!, 3).padStart(8)}    ${text}`),
      '',
      'OCTOBER LESS JUNE, FEET',
      '  stud    toward the water    along the wall      up',
      ...rows.map((r) => `  ${r.n}          ${signed(r.out, 3)}              ${signed(r.alongWall, 3)}         ${signed(r.up, 3)}`),
      '',
      'WHAT IT SAYS',
      wrapText(`Nothing moved that these measurements could see. The most is ${most.toFixed(3)} ft across and ${mostUp.toFixed(3)} ft up or down. Setting up over a mark twice and pointing at a prism 280 ft off can do as much by itself: a move would have to be more than about 0.010 ft across or 0.004 ft up or down to stand out. The next time worth measuring is after a winter of ice.`, '  '),
      '',
    ]));
  }

  // ---------------------------------------------------------------- the drawing
  {
    const dxf = new Dxf()
      .layer('CONT-MAJOR', 30).layer('CONT-MINOR', 8).layer('CONT-WATER', 5).layer('CONT-TEXT', 30).layer('WALL', 7).layer('RIPRAP', 9).layer('GRAVEL', 40, 'DASHED').layer('GRASS', 3).layer('BUILDING', 6).layer('DOCK', 6).layer('LEDGE', 9).layer('SOUNDING', 5)
      .layer('TIDE-HAT', 1, 'DASHED').layer('TIDE-MHW', 4).layer('TIDE-MLLW', 4, 'DASHED').layer('FLOOD-VE', 1, 'CENTER').layer('LOT-APPROX', 8, 'DASHED').layer('CONTROL', 2).layer('MONITOR', 1).layer('TEXT', 7).layer('TEXT-SMALL', 7).layer('NOTE', 7);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    // Between the edge of the cap stones and the foot of the wall every contour runs on top of the next: they are left out there.
    // Nor past the wall's north end, where nothing was measured between its top and the cove.
    const clear = (p: Grid) => {
      const w = project(wall, p);
      return !(w.o > -0.25 && w.o < 0.8) && !(p.n > O.n - 15 && p.e < O.e - 19 && !insideRing(dry, p));
    };
    const upright = (az: number) => {
      const a = (((90 - az) % 360) + 360) % 360;
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    const label = (layer: string, line: Line, text: string, height: number, share = 0.5, lift = 0) => {
      const a = along(line, lengthOf(line) * share);
      const turn = upright(a.az);
      const up = (lift - height * 0.45) * FT;
      dxf.text(layer, xy({ n: a.p.n + up * Math.cos(turn * RAD), e: a.p.e - up * Math.sin(turn * RAD) }), height, text, turn, 1);
    };
    for (const c of tinContours(tin, 1, FT, 1)) {
      if (c.level < -4 && c.level % 2) continue;
      const major = c.level % 5 === 0 && (c.level >= 0 || c.level % 10 === 0);
      for (const l of clip(c.coords.map(([x, y]) => ({ e: x, n: y })), clear, 0.4)) {
        if (lengthOf(l) < 2) continue;
        dxf.polyline(c.level < -4 ? (major ? 'CONT-MAJOR' : 'CONT-WATER') : major ? 'CONT-MAJOR' : 'CONT-MINOR', l.map(xy));
        if ((major || (c.level < -4 && c.level % 4 === 0)) && lengthOf(l) > 24) label('CONT-TEXT', l, String(c.level), 3, 0.42);
      }
    }
    const layerOf: Record<string, string> = { WLT: 'WALL', WLB: 'WALL', RRP: 'RIPRAP', DRD: 'GRAVEL', VGE: 'GRASS', RKO: 'LEDGE', AC: 'GRAVEL' };
    for (const l of strings) if (layerOf[l.code] && l.nodes.length > 1) dxf.polyline(layerOf[l.code], l.nodes.map((i) => xy(ground[i])), l.closed);
    const others = (code: string) => {
      const out: StoredPoint[][] = [];
      for (const p of topo.filter((x) => kindOf(x) === code)) {
        if (/ BL\b/.test(p.code)) out.push([]);
        out[out.length - 1].push(p);
      }
      return out;
    };
    for (const l of others('DOCK')) dxf.polyline('DOCK', l.map(xy), true);
    for (const l of others('PLN')) dxf.polyline('GRASS', l.map(xy), true);
    for (const l of others('DECK')) dxf.polyline('BUILDING', l.map(xy));
    for (const [a, b, c] of others('BLD')) dxf.polyline('BUILDING', [a, b, c, { n: a.n + c.n - b.n, e: a.e + c.e - b.e }].map(xy), true);
    // Tide and flood lines, from the same surface.
    const tideLine = (feet: number, layer: string, text: string, share: number, least = 8) => {
      const lines = levelLines(feet).filter((l) => lengthOf(l) > least).sort((a, b) => lengthOf(b) - lengthOf(a));
      for (const l of lines) dxf.polyline(layer, l.map(xy));
      if (lines[0]) label(layer, lines[0], text, 3.2, share, 4);
      return lines;
    };
    tideLine(HAT, 'TIDE-HAT', `HIGHEST ANNUAL TIDE ${HAT.toFixed(1)} (STATE)`, 0.3);
    tideLine(Number(datum.mhw.toFixed(2)), 'TIDE-MHW', `MEAN HIGH WATER ${datum.mhw.toFixed(1)}`, 0.1);
    tideLine(Number(datum.mllw.toFixed(2)), 'TIDE-MLLW', `MEAN LOWER LOW WATER ${datum.mllw.toFixed(1)}`, 0.12);
    tideLine(FLOOD, 'FLOOD-VE', `ZONE VE, ELEVATION ${FLOOD}`, 0.5, 4);
    dxf.polyline('LOT-APPROX', lotRing.map(xy), true);
    soundings.forEach((s, i) => {
      if (i % 2 === 0) dxf.text('SOUNDING', xy(s), 2.2, usft(s.z, 1), 0, 1);
    });
    for (const n of [...CONTROL, 'A', 'B']) {
      const [x, y] = xy(control.get(n) ?? benches.get(n)!);
      dxf.polyline('CONTROL', [[x, y + 3.4], [x - 3, y - 1.7], [x + 3, y - 1.7]], true);
      dxf.text('CONTROL', [x + 5, y + 2], 3.2, `${n}  EL. ${usft(levels.leveled.get(n)!)}`);
    }
    for (const [n] of STONES) {
      const p = june.seen.get(n)!;
      const w = along(wall, project(wall, p).s);
      dxf.circle('MONITOR', xy(p), 1.2).text('MONITOR', xy(side(w.p, w.az, -2.6)), 3, n, 0, 1);
    }
    dxf.text('TEXT', xy(at(-33, -53.5)), 5, "GORDON'S WHARF", upright(azimuth(southWall[0], southWall[southWall.length - 1])), 1);
    dxf.text('TEXT', xy(at(30, 46)), 4, 'GRAVEL DRIVE', upright(37), 1);
    dxf.text('TEXT', xy(at(66, 106)), 5, 'U.S. ROUTE 1', upright(97), 1);
    dxf.text('TEXT-SMALL', xy(at(-38, -65.2)), 2.6, 'FALLEN STONE', upright(106), 1);
    dxf.text('TEXT-SMALL', xy(at(9.6, -37)), 2.6, 'RIPRAP', upright(30), 1);
    const staff = xy(marks.get('STAFF')!);
    dxf.text('TEXT-SMALL', [staff[0] - 6, staff[1] - 5], 2.8, 'TIDE STAFF', 0, 1);
    const notes = [
      "GORDON'S WHARF, WEST SULLIVAN, MAINE: EXISTING CONDITIONS (MADE UP)",
      SIMULATED.toUpperCase(),
      'NO SUCH SURVEY WAS MADE OR ORDERED. NOT FOR NAVIGATION, NOT FOR A PERMIT, NOT FOR A BOUNDARY.',
      '',
      'MAINE STATE PLANE, EAST ZONE, NAD 83 (2011), US SURVEY FEET. ELEVATIONS, CONTOURS AND SOUNDINGS ARE NAVD 88, FROM BENCH MARK M 170.',
      `SOUNDINGS OF JUNE 17, 2026 ARE BOTTOM ELEVATIONS. FOR THE DEPTH AT MEAN LOWER LOW WATER TAKE THEM FROM ${datum.mllw.toFixed(1)}. HALF ARE SHOWN.`,
      'CONTOURS EVERY 1 FT DOWN TO -4 AND EVERY 2 FT BELOW. ON THE FACE OF THE WALL THEY RUN TOGETHER AND ARE LEFT OUT.',
      'MEAN HIGH AND LOW WATER ARE FROM A MONTH OF RECORD AT THE WHARF COMPARED WITH BAR HARBOR. THE HIGHEST ANNUAL TIDE IS THE STATE\'S, FOR PERMITS.',
      `FLOOD ZONE VE, BASE FLOOD ELEVATION ${FLOOD}: FEMA. THE LINE IS WHERE THE GROUND MEASURED IS AT THAT ELEVATION.`,
      "LIGHT DASHED OUTLINE: THE LOT AS THE STATE'S MAP OF PUBLIC LAND DRAWS IT. APPROXIMATE. NOT SURVEYED.",
      'FIELD WORK: JUNE 9, 10, 16, 17 AND 18 AND JULY 17, 2026. THE SURVEYOR, THE CLIENT AND THE LICENSE NUMBER ARE LEFT OUT.',
    ];
    const [x, y] = xy(at(-112, -142));
    notes.forEach((text, i) => text && dxf.text('NOTE', [x, y - i * 8], i === 0 ? 6.5 : 4, text));
    book.add(OFFICE, DRAWING, dxf.toString());
  }

  return book;
}
