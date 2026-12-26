// A freeway interchange surveyed as a highway department would: Exit 333 of
// Interstate 80 near Deeth, Nevada.
//
// Real: the road. Its stripes, ramps, edges and guardrail are where the
// aerial photo shows them, the ground is the USGS's lidar, and A 423 is a
// federal bench mark that stands beside the ramp.
//
// Made up: the field work, the bridge's piers and clearance, the posts and
// heights of the guardrail, the right-of-way markers, the signs' places, the
// paving in May and every measurement.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dwg, uprightAlong } from '../lib/dwg.ts';
import { fetchDatasheets } from '../lib/fetch.ts';
import { FT, RAD, ZONES, angleDiff, azimuth, bearing, combinedScale, dist, dms, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type StoredPoint, type Target } from '../lib/job.ts';
import { levelRun } from '../lib/level.ts';
import { along, clip, insideRing, lengthOf, offset, project, rectangle, side, smooth, spline, thin, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { Raster, breaklines, contours } from '../lib/terrain.ts';

const ft = (feet: number) => feet * FT;
const zone = ZONES.nvEast;
export const LAT = 41.0722;
export const LON = -115.294;
type P = [number, number];

/** Everything of the interchange that does not depend on a crew, in meters on the grid. */
export function scene(site: Site) {
  const O = site.fromWgs(LAT, LON);
  const L = (pts: P[]): Line => pts.map(([e, n]) => ({ e: O.e + e, n: O.n + n }));
  const at = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });

  // ---------------------------------------------------------------- the freeway: straight, both roadways side by side
  const A = at(-370, -210.5);
  const AZ = azimuth(A, at(380, 249.5));
  // How far the paint is from a straight line on the photo, along it. Meters.
  const BOW: P[] = [[0, 0.1], [70, 0.1], [190, -0.1], [310, 0], [460, 0.8], [560, 0.4], [680, 0], [805, -0.9], [880, -1.2]];
  const bow = (s: number) => {
    const i = Math.max(1, BOW.findIndex((b) => b[0] >= s));
    const [a, b] = [BOW[i - 1], BOW[i]];
    const t = Math.min(1, Math.max(0, (s - a[0]) / (b[0] - a[0])));
    return a[1] + ((b[1] - a[1]) * (1 - Math.cos(Math.PI * t))) / 2;
  };
  /** A place by distance along the freeway, going east, and to the right of the reference line. */
  const main = (s: number, o: number) => polar(polar(A, AZ, s), AZ + 90, o + bow(s));
  const where = (p: Grid) => {
    const [d, a] = [dist(A, p), azimuth(A, p) - AZ];
    const s = d * Math.cos((a * Math.PI) / 180);
    return { s, o: d * Math.sin((a * Math.PI) / 180) - bow(s) };
  };
  const mainLine = (o: number, from: number, to: number): Line => Array.from({ length: Math.ceil((to - from) / 4) + 1 }, (_, i) => main(Math.min(to, from + i * 4), o));
  /** Offsets of the paint and the edges, measured on the photo. */
  const WB = { edge: -7.85, white: -4.8, lane: -1, yellow: 2.8, median: 4.75 };
  const EB = { median: 33.3, yellow: 35.2, lane: 39.05, white: 42.9, edge: 45.8 };

  // ---------------------------------------------------------------- the ramps, each from the freeway to the crossroad
  const ramp = (pts: P[], yellow: number, white: number, inner: number, outer: number) => {
    const line = smooth(spline(L(pts), 2), 3);
    return { line, yellow: offset(line, yellow), white: offset(line, white), inner: offset(line, inner), outer: offset(line, outer) };
  };
  const ramps = {
    nw: ramp([[-262, -132.5], [-240, -113.5], [-200, -83], [-160, -53.5], [-120, -24.5], [-80, 2.5], [-62, 16.5]], 0, -5, 1.5, -6.2),
    ne: ramp([[100, 115], [140, 132.6], [180, 150], [200, 158.5], [240, 178.5], [280, 200], [306, 214.5]], -0.9, -4.5, 0.3, -6.1),
    se: ramp([[104, -7], [120, 6], [140, 21], [160, 36.5], [180, 53], [200, 68.2], [220, 83.5], [240, 97.6], [262, 112]], 0.7, 4.9, -0.8, 7),
    sw: ramp([[-288, -213.5], [-240, -196], [-200, -179.3], [-160, -158.2], [-120, -135.5], [-80, -111.5], [-50, -96]], -1, 3.2, -2.2, 5.2),
  };

  // ---------------------------------------------------------------- the crossroad, its corners and the bridge
  const DECK = { nw: at(15.7, 53.7), ne: at(23.7, 57.7), se: at(66.8, -14.3), sw: at(59.8, -19.3) };
  const deck: Line = [DECK.nw, DECK.ne, DECK.se, DECK.sw];
  const join = (...parts: Line[]): Line => parts.flat();
  const edges = {
    /** Outside the ramps on the north, from the west end to the cattle guard, and on to the east end. */
    northWest: join(mainLine(WB.edge, 20, 32), L([[-320, -167], [-280, -137.4]]), ramps.nw.outer, L([[-40, 42], [-30, 50.3], [-20, 59], [-12, 67], [-7, 74], [-5, 80.5], [-6.6, 87.5]])),
    northEast: join(L([[2.4, 91.5], [6, 87], [12, 84.4], [18, 84.4], [25, 87.3], [40, 93.6], [60, 103]]), ramps.ne.outer, L([[318, 225.6], [338, 237.6]])),
    /** Between the ramps and the freeway. */
    gapNorthWest: join(ramps.nw.inner, L([[-40, 35], [-20, 50.4], [-10, 57.6], [-2, 62.2], [4, 62.4], [10, 60], [13.4, 56.6]]), [DECK.nw]),
    gapNorthEast: join([DECK.ne], L([[21, 62], [20.8, 68], [22.4, 74], [26, 79], [30, 82.4], [44, 88.6], [70, 100]]), ramps.ne.inner),
    gapSouthEast: join([DECK.se], L([[69, -17.6], [74, -19.8], [80, -20.4], [86, -19.2], [93, -15.8]]), ramps.se.inner, L([[280, 126], [290, 133.5]])),
    gapSouthWest: join(ramps.sw.inner, L([[-10, -73], [20, -58.6], [40, -49.6], [50, -44.6], [56, -41.2], [60.2, -36.6], [62.2, -30], [62.4, -25]]), [DECK.sw]),
    /** Outside the ramps on the south. */
    southWest: join(L([[-330, -240]]), ramps.sw.outer, L([[-10, -83], [20, -68.5], [40, -58], [52, -51.6], [62, -47.8], [70, -47.4], [77, -49.6], [82, -54], [87, -61], [97, -76]])),
    southEast: join(L([[106, -72], [98.4, -61], [92.6, -52], [89.6, -45], [89.4, -39], [91.4, -32], [96, -25.6], [104, -18]]), ramps.se.outer, L([[280, 118], [300, 132.5], [330, 153.5], [352, 170]])),
  };
  const crossroad = L([[-1.5, 89], [6, 78], [19.2, 55.4], [62.8, -17.1], [76, -38], [101.5, -74]]);
  const cattleGuard = { north: rectangle(at(-3, 92.2), azimuth(at(-7.4, 88.4), at(2.6, 93.8)), 11.2, 2.4), south: rectangle(at(102.3, -75.4), azimuth(at(97, -76.6), at(106, -72)), 10.4, 2.4) };
  /** The top of the deck: the lidar leaves bridges out, so it runs between the ends of the road, a little high in its middle. */
  const deckLine: Line = [at(19.2, 55.4), at(62.8, -17.1)];
  const [endN, endS] = [site.z(at(17.4, 58.6)), site.z(at(64.8, -20.4))];
  const deckZ = (p: Grid) => {
    const q = project(deckLine, p);
    const t = Math.min(1, Math.max(0, q.s / lengthOf(deckLine)));
    return endN + (endS - endN) * t + 0.32 * 4 * t * (1 - t) - Math.abs(q.o) * 0.02;
  };
  const onDeck = (p: Grid) => insideRing(deck, p);
  /** What someone up on the crossroad stands on, and what someone under the bridge does. */
  const top = (p: Grid) => (onDeck(p) ? deckZ(p) : site.z(p));
  /** The lidar is unsure of the pavement below the deck, so it runs straight there from one side of the bridge to the other. */
  const under = (p: Grid) => {
    const w = where(p);
    const mid = 470.8;
    if (Math.abs(w.s - mid) > 9 || w.o < WB.edge - 1 || w.o > EB.edge + 1) return site.z(p);
    const beside = (s: number) => (site.z(main(s - 1.5, w.o)) + site.z(main(s, w.o)) + site.z(main(s + 1.5, w.o))) / 3;
    const [a, b] = [beside(mid - 11), beside(mid + 11)];
    return a + ((b - a) * (w.s - mid + 11)) / 22;
  };

  // ---------------------------------------------------------------- guardrail, where the photo shows it
  const rails = [
    { key: 'A', name: 'Westbound, right side', line: mainLine(-6.75, 436, 640).reverse(), road: 'WB' },
    { key: 'B', name: 'Westbound, median side', line: mainLine(5.15, 446, 586).reverse(), road: 'WB' },
    { key: 'C', name: 'Eastbound, right side', line: mainLine(46.5, 300, 632), road: 'EB' },
  ];

  // ---------------------------------------------------------------- the right of way: its fence, and the line it should be on
  const fence = {
    northWest: L([[-346, -166], [-280, -121], [-200, -60], [-120, -1], [-50, 53], [-24, 76], [-7.8, 88.2]]),
    northEast: L([[2.9, 94], [21, 93.2], [42, 104.5], [100, 131], [180, 169.5], [260, 208.5], [345, 249]]),
    southEast: L([[108.5, -73], [124, -42], [140, -4], [160, 19.5], [185, 38.5], [220, 63], [260, 94.5], [300, 125.5], [345, 159]]),
    southWest: L([[-346, -262], [-240, -217], [-160, -181], [-60, -127], [20, -88], [94.5, -78]]),
  };
  return { O, L, at, AZ, main, where, mainLine, WB, EB, ramps, edges, crossroad, cattleGuard, deck, deckLine, deckZ, onDeck, top, under, rails, fence };
}

// ---------------------------------------------------------------- the crew's marks, where they really are

/** The traverse, clockwise from the north-west corner, meters from the origin. Each point sees the one before and the one after. */
const TRAVERSE: Record<string, { at: P; mark: string; where: string }> = {
  101: { at: [-22.4, 67.9], mark: 'Rebar and cap', where: 'Outside the westbound entrance ramp, 30 ft off its edge, near the cattle guard' },
  102: { at: [175.4, 163.7], mark: 'Rebar and cap', where: 'North of the westbound exit ramp, half way down it' },
  103: { at: [335.9, 239.5], mark: 'Rebar and cap', where: 'North of the westbound lanes, past the nose of the exit ramp' },
  104: { at: [341.8, 170.5], mark: 'Rebar and cap', where: 'South of the eastbound lanes, across from 103' },
  105: { at: [194.2, 39.1], mark: 'Rebar and cap', where: 'South of the eastbound entrance ramp, half way up it' },
  106: { at: [103.9, -50.2], mark: 'Rebar and cap', where: 'South-east corner of the crossroad and the ramps' },
  107: { at: [-5.2, -89.5], mark: 'Rebar and cap', where: 'South of the eastbound exit ramp, near its top' },
  108: { at: [-250, -212], mark: 'Rebar and cap', where: 'South of the eastbound exit ramp, near its nose' },
  109: { at: [-290.1, -148.3], mark: 'Rebar and cap', where: 'North of the westbound lanes, across from 108' },
  110: { at: [-155.3, -21.7], mark: 'Rebar and cap', where: 'North of the westbound entrance ramp, half way down it' },
};
const STATIONS = Object.keys(TRAVERSE);
/** NGS A 423, from what its description measures it from: the crossroad, the bridge, the ramp and the fence. */
const BENCH = { name: 'A 423', pid: 'MT0715', at: [19.3, 97] as P, published: 1649.541 };

/** Which corners of the right of way the crew looks for, by quadrant and place in the fence, from which point, and what it finds. */
const MARKERS: { name: string; quadrant: keyof ReturnType<typeof scene>['fence']; i: number; from: string; found: boolean }[] = [
  { name: '501', quadrant: 'northWest', i: 4, from: '101', found: true },
  { name: '502', quadrant: 'northEast', i: 2, from: '102', found: true },
  { name: '503', quadrant: 'northEast', i: 3, from: '102', found: true },
  { name: '504', quadrant: 'northEast', i: 4, from: '103', found: false },
  { name: '505', quadrant: 'northEast', i: 5, from: '103', found: true },
  { name: '506', quadrant: 'southEast', i: 8, from: '104', found: true },
  { name: '507', quadrant: 'southEast', i: 6, from: '105', found: false },
  { name: '508', quadrant: 'southEast', i: 5, from: '105', found: true },
  { name: '509', quadrant: 'southEast', i: 3, from: '105', found: true },
  { name: '510', quadrant: 'southEast', i: 1, from: '106', found: true },
  { name: '511', quadrant: 'southWest', i: 4, from: '107', found: true },
  { name: '512', quadrant: 'southWest', i: 3, from: '107', found: true },
  { name: '513', quadrant: 'southWest', i: 1, from: '108', found: true },
  { name: '514', quadrant: 'northWest', i: 1, from: '109', found: true },
  { name: '515', quadrant: 'northWest', i: 2, from: '110', found: false },
  { name: '516', quadrant: 'northWest', i: 3, from: '110', found: true },
];

/** The overlay of May, feet, and how far either side of the bridge it was left out. */
const OVERLAY = 0.15;
const BRIDGE_S = 470.8;

export async function build(): Promise<Book> {
  const site = await Site.open({ zone, lat: LAT, lon: LON, halfN: 330, halfE: 430, pixel: 1, seed: 'deeth', osm: false });
  const S = scene(site);
  const root = new Rng('deeth interchange');
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const rms = (list: number[]) => Math.sqrt(mean(list.map((v) => v * v)));
  const signed = (v: number, places = 2) => (Number(v.toFixed(places)) === 0 ? (0).toFixed(places).padStart(places + 3) : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(places)}`);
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
  const station = (s: number) => {
    const v = 1000 + s / FT;
    return `${Math.floor(v / 100)}+${(v % 100).toFixed(0).padStart(2, '0')}`.replace('+100', '+99');
  };

  // ---------------------------------------------------------------- what is seen from where
  /** How far the line of sight clears the ground, and that it does not run through the bridge. Meters. */
  const clear = (a: Grid3, b: Grid3) => {
    let least = 99;
    for (let t = 0.02; t < 0.985; t += 0.01) {
      const p = { e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t };
      const z = a.z + (b.z - a.z) * t;
      least = Math.min(least, z - site.z(p));
      if (S.onDeck(p) && z > S.deckZ(p) - 1.4 && z < S.deckZ(p) + 0.9) least = Math.min(least, -1);
    }
    return least;
  };
  const sees = (from: Grid3, to: Grid3) => clear({ ...from, z: from.z + 1.55 }, { ...to, z: to.z + 2 }) > 0.05;

  // ---------------------------------------------------------------- marks
  const marks = new Map<string, Grid3>();
  for (const [k, m] of Object.entries(TRAVERSE)) marks.set(k, { ...S.at(...m.at), z: site.z(S.at(...m.at)) + ft(0.08) });
  marks.set(BENCH.name, { ...S.at(...BENCH.at), z: BENCH.published });
  const O3: Grid3 = { ...S.O, z: site.z(S.O) };

  // ---------------------------------------------------------------- the right of way of the plan, and as it is marked
  /** The plan's corners: near the fence, and never quite where the markers went in. */
  const rowRng = root.fork('right of way');
  const plan = Object.fromEntries(Object.entries(S.fence).map(([k, f]) => [k, f.map((p) => ({ n: p.n + rowRng.normal(0, 0.12), e: p.e + rowRng.normal(0, 0.12) }))])) as Record<keyof typeof S.fence, Line>;
  const turn = rowRng.normal(0, 0.008);
  const asMarked = (p: Grid): Grid => {
    const [n, e] = [p.n - S.O.n, p.e - S.O.e];
    return { n: S.O.n + n - e * turn * RAD + rowRng.normal(0, 0.018), e: S.O.e + e + n * turn * RAD + rowRng.normal(0, 0.018) };
  };
  const markers = MARKERS.map((m) => {
    const planned = plan[m.quadrant][m.i];
    const p = asMarked(planned);
    return { ...m, planned, pos: { ...p, z: site.z(p) + ft(0.1) } };
  });
  for (const m of markers) marks.set(m.name, m.pos);
  /** Everything between the fences. */
  const inside: Line = [...S.fence.northWest, ...S.fence.northEast, ...[...S.fence.southEast].reverse(), ...[...S.fence.southWest].reverse()];

  // ---------------------------------------------------------------- the pavement, and what May put on it
  const between = (a: Line, b: Line, p: Grid) => {
    const [x, y] = [project(a, p), project(b, p)];
    return x.o * y.o < 0 && x.s > 0 && x.s < lengthOf(a);
  };
  const paved = (p: Grid) => {
    const w = S.where(p);
    if ((w.o > S.WB.edge - 0.8 && w.o < S.WB.median + 0.8) || (w.o > S.EB.median - 0.8 && w.o < S.EB.edge + 0.8)) return true;
    if (Object.values(S.ramps).some((r) => between(r.inner, r.outer, p))) return true;
    if (S.onDeck(p)) return true;
    return Math.abs(project(S.crossroad, p).o) < 7 || dist(p, S.at(5, 76)) < 17 || dist(p, S.at(76, -36)) < 17;
  };
  const overlay = (p: Grid) => {
    const { s } = S.where(p);
    return ft(OVERLAY) * Math.min(1, Math.max(0, (Math.abs(s - BRIDGE_S) - 30) / 15));
  };
  /** The bottom of the girders. */
  const soffit = (p: Grid) => S.deckZ(p) - 1.1 - 0.02 * Math.abs(project(S.deckLine, p).o);
  const PIERS = [-9.8, 19.6, 49.2];

  // ---------------------------------------------------------------- the rails, post by post
  /** Rail height over the pavement at its face, feet, as it stood in April. */
  const railRng = root.fork('rails');
  const NOMINAL: Record<string, number> = { A: 2.57, B: 2.46, C: 2.42 };
  /** Rail C stood 100 ft of its length low, where the shoulder had been built up before. */
  const sag = (key: string, d: number) => (key === 'C' ? -0.13 * Math.exp(-(((d - 205) / 22) ** 2)) : 0);
  const HIT = { rail: 'C', from: 96, to: 107 };
  const POSTS = ft(12.5);
  const rails = S.rails.map((r) => {
    const n = Math.floor(lengthOf(r.line) / POSTS);
    const wave = railRng.uniform(0, 6);
    return {
      ...r,
      posts: Array.from({ length: n + 1 }, (_, i) => {
        const d = i * POSTS;
        const a = along(r.line, d);
        const height = NOMINAL[r.key] + 0.045 * Math.sin(d / 23 + wave) + sag(r.key, d) + railRng.normal(0, 0.018);
        const hit = r.key === HIT.rail && d >= HIT.from && d <= HIT.to;
        return { i, d, p: a.p, az: a.az, top: S.under(a.p) + ft(height), hit };
      }),
    };
  });

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'nv-deeth-interchange',
    name: 'Deeth Interchange, Interstate 80',
    blurb: 'A freeway interchange in Nevada, surveyed the way a highway department would: a right-of-way traverse, topography of the ramps and the bridge, two nights on the lanes, and the guardrail measured before and after paving.',
    about: `Exit 333 is where a ranch road crosses Interstate 80 near Deeth, Nevada: two roadways, four ramps, a bridge, and very little else. This book follows a made-up crew over it. They carry control round the interchange with a closed traverse, look for the markers of the right of way, map the ramps and the ground, and come back for two nights when the traffic is sent over the ramps and the lanes are theirs. In June they measure the guardrail a second time, after the lanes were paved, to see how high it still stands.

The road is real. Its stripes, edges, ramps and guardrail are where an aerial photo shows them, the ground is public lidar, and A 423 is a federal bench mark that stands beside the exit ramp. The survey is not real, and nothing here says that work on this interchange was done or is planned. The crew, its days, every measurement, the right-of-way markers, the bridge's piers and clearance, the height of the rail, the signs, the culverts and the paving in May are all made up.

What to look at: the traverse closes on itself after ten setups and most of a mile. The lanes are mapped every 50 ft. And each stretch of rail can be tapped in April and again in June, to see what 1.8 inches of new pavement does to its height.`,
    kind: 'Interchange topography with a right-of-way traverse',
    state: 'Nevada',
    place: 'Interstate 80 at Exit 333, Deeth, Elko County',
    zone,
    sources: [
      'Stripes, pavement edges, ramps and guardrail: aerial photo, Esri World Imagery',
      'Ground: USGS 3D Elevation Program, 1 meter lidar',
      'Bench mark A 423 (MT0715): National Geodetic Survey',
      'Rail heights after paving: Federal Highway Administration memorandum of June 26, 2012, on the AASHTO Roadside Design Guide',
      'Geoid: NGS GEOID18',
    ],
    tour: [
      'Turn on satellite. The lines of DI 0415 RAMPS.jxl and DI 0416 RAMPS.jxl lie on the pavement of the photo.',
      'Open DI 0414 TRAVERSE.jxl and tap 105: a mean of angles turned on both faces. DI TRAVERSE SHEET.txt has how it closed.',
      'Tap 501, a right-of-way marker by the cattle guard, then 504, which was looked for and not found.',
      'Open DI 0428 LANES EB.jxl: the lanes at night, a shot on each stripe every 50 ft. Tap a CLR point under the bridge for its clearance.',
      'Tap a point on the rail in DI 0417 RAILS.jxl, then the one beside it in DI 0609 RAILS.jxl. The height is in the attributes.',
      'Open DI RAIL REPORT.txt: which rail is too low since the paving, and where a rail was hit.',
    ],
  });

  // ---------------------------------------------------------------- how the jobs are run
  const kit = { gps: 'DAC240700318', gun: 'DAC235200846', rover: RECEIVERS.r12i('6418R00274'), s7: INSTRUMENTS.s7('37580963', 'S7 37580963') };
  const caster = { mount: 'VRS_RTCM32_NVE', host: '10.44.18.6', port: 2101 };
  const CONTROL_FILE = 'DI CONTROL.csv';
  const START_FILE = 'DI START 0413.csv';
  const rod: Target = { name: 'Rod', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562) };
  const control = new Map<string, Grid3>();
  const start = (o: { name: string; created: string; controller: string; note: string; linked?: string[] }) => {
    const job = new Job({ name: o.name, zone, project: 'DEETH INTERCHANGE', created: o.created, controllerSerial: o.controller, projectHeight: ft(5400), geoidN: site.geoidN, description: SIMULATED, note: SIMULATED, linked: o.linked, rng: root.fork(o.name) });
    job.wait(180);
    job.note(o.note);
    return job;
  };
  const bring = (job: Job, names: string[], file = CONTROL_FILE) => {
    for (const k of names) {
      job.keyIn({ name: k, code: k === BENCH.name ? 'BM' : 'CP', pos: control.get(k)!, from: file });
      job.wait(2);
    }
  };
  const rover = (job: Job, next: number, at: Grid) => {
    job.wait(job.rng.uniform(420, 700)).startNetworkRtk({ rover: kit.rover, ...caster, near: O3 });
    const crew = new Crew({ job, ground: S.top, mode: 'rtk', next, rng: root.fork(`crew ${job.opts.name}`), marks, sky: (p) => (S.onDeck(p) ? 0.05 : 0.02), walk: 1.2, blunder: 0.004, endCodes: true });
    crew.standAt(at);
    job.wait(80);
    return crew;
  };
  const gun = (job: Job, next: number, stations: string[], o: { ground?: (p: Grid) => number; reach?: number; settle?: [number, number] } = {}) =>
    new Crew({ job, ground: o.ground ?? S.top, mode: 'ts', next, rng: root.fork(`${job.opts.name} ${stations[0]} ${next}`), marks, control: stations, rod, reach: o.reach ?? 190, settle: o.settle ?? [8, 18], walk: 1.2, blunder: 0.004, endCodes: true, sees });

  // ============================================================ 4/13: satellites and levels
  const first = new Map<string, StoredPoint>();
  const second = new Map<string, StoredPoint>();
  const levels = levelRun({ name: 'DI LEVELS 0413', stops: [BENCH.name, ...STATIONS].map((name) => ({ name, at: marks.get(name)!, z: marks.get(name)!.z })), given: BENCH.published, rng: root.fork('levels'), sight: 34 });
  {
    const day = '2026-04-13';
    book.add(day, 'NGS A 423.ds', await fetchDatasheets([BENCH.pid], '2026-04-09'));
    const job = start({
      name: 'DI 0413 GPS', created: `${day}T07:42:11`, controller: kit.gps,
      note: 'Clear, 34 F, wind from the south-west by noon. Crew of three.\nTen rebars set last week round the interchange, 101 to 110, each in sight of the next. Three minutes on each now and three minutes after noon, on the state network.\nThe other two carry levels from A 423 round all ten and back.',
    });
    const crew = rover(job, 1, marks.get('101')!);
    const bm = crew.shot('BM', marks.get(BENCH.name)!, { name: BENCH.name, kind: 'observed', attrs: { Mark: 'Other', Stamping: 'A 423 1984', Agency: 'NGS', Designation: 'A 423', 'Published elev': '5411.87', Condition: 'Good' }, note: 'Stainless rod in a sleeve with a lid. Lid stamped A 423 1984. Flush, clean, solid. NGS gives its position only as scaled from a map: that plots about 100 ft off.' });
    first.set(BENCH.name, bm);
    for (const k of STATIONS) first.set(k, { ...crew.shot('CP', marks.get(k)!, { name: k, kind: 'observed', attrs: { Mark: TRAVERSE[k].mark, 'Set in': 'Ground', Condition: 'Good' }, note: `${TRAVERSE[k].where}.` }) });
    job.at(`${day}T12:55:00`);
    job.note('Second round, the other way about. Rover started over.');
    for (const k of [...STATIONS].reverse()) {
      job.wait(185);
      second.set(k, { ...crew.shot('CP', marks.get(k)!, { name: k, kind: 'check', epochs: 180 }) });
    }
    job.wait(240).endSurvey();
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
    book.add(day, 'DI LEVELS 0413.dat', levels.text);
  }
  const gnss = new Map(STATIONS.map((k) => {
    const [a, b] = [first.get(k)!, second.get(k)!];
    return [k, { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2, z: (a.z + b.z) / 2 }];
  }));
  for (const k of ['101', '110']) control.set(k, { ...gnss.get(k)!, z: levels.leveled.get(k)! });
  book.add('2026-04-13', START_FILE, `${['101', '110'].map((k) => `${k},${usft(control.get(k)!.n, 3)},${usft(control.get(k)!.e, 3)},${usft(control.get(k)!.z, 3)},CP mean of two GNSS sessions with leveled elevation`).join('\r\n')}\r\n`);

  // ============================================================ 4/14: the traverse
  const next = (k: string) => STATIONS[(STATIONS.indexOf(k) + 1) % STATIONS.length];
  const before = (k: string) => STATIONS[(STATIONS.indexOf(k) + STATIONS.length - 1) % STATIONS.length];
  const ran = new Map<string, Grid3>();
  const tied = new Map<string, { p: Grid3; from: string }>();
  {
    const day = '2026-04-14';
    const job = start({
      name: 'DI 0414 TRAVERSE', created: `${day}T07:05:36`, controller: kit.gun, linked: [START_FILE],
      note: 'High cloud, 38 F, calm. Crew of three: one on the instrument, one behind, one ahead.\nClosed traverse round the interchange, clockwise from 101, sighting 110 first. Two sets on both faces at every point. The last sight goes back to 101 as 101C.\nFrom each point: the right-of-way markers of the plan, and the fence beside them.',
    });
    bring(job, ['101', '110'], START_FILE);
    job.connect(kit.s7, { pressure: 836.2, temperature: 4 });
    const crew = gun(job, 551, ['101']);
    const tripod = (name: string): Target => ({ name, prism: 'SSeriesTraversePrism', constant: 0, height: ft(Number(crew.rng.uniform(4.8, 5.7).toFixed(2))) });
    crew.standAt(marks.get('101')!);
    ran.set('110', { ...control.get('110')! });
    ran.set('101', { ...control.get('101')! });
    for (const k of STATIONS) {
      crew.setup(k, before(k));
      const goal = next(k);
      const closing = goal === '101';
      const [got] = job.turnSets({
        backsight: { target: tripod('Tripod back'), truth: marks.get(before(k))! },
        to: [{ name: closing ? '101C' : goal, code: closing ? 'CP' : 'TRV', pos: marks.get(goal)!, target: tripod('Tripod ahead'), attrs: closing ? undefined : { Mark: 'Rebar and cap' } }],
        sets: 2,
      });
      ran.set(closing ? '101C' : goal, { n: got.n, e: got.e, z: got.z });
      job.wait(crew.rng.uniform(60, 140));
      for (const m of markers.filter((x) => x.from === k)) {
        const shot = m.found
          ? crew.shot('FND', m.pos, { name: m.name, linger: 260, attrs: { Monument: 'Rebar with cap', Size: '5/8 in.', Marking: 'R/W', 'Set in': 'Ground', Height: 0.1, Condition: m.name === '509' ? 'Leaning' : 'Good', Origin: 'Unknown surveyor', Corner: 'Right of way' }, note: m.name === '501' ? 'By the brace post at the cattle guard. Cap plain but for R/W, no number on it.' : undefined })
          : crew.shot('SNF', { ...m.planned, z: site.z(m.planned) }, { name: m.name, linger: 1000, attrs: { Corner: 'Right of way', Search: 'Dug and metal detector', 'Dug to': 1.0, 'Found instead': m.name === '504' ? 'Nothing. Ground bladed along the fence' : 'Nothing. Fence staples on the locator' }, note: 'Searched 15 minutes round the place the plan gives.' });
        tied.set(m.name, { p: shot, from: k });
        const post = S.fence[m.quadrant][m.i];
        const wood = crew.shot('POST', { ...post, z: site.z(post) }, { attrs: { Material: m.i % 2 ? 'Wood' : 'Steel', For: 'Right-of-way fence' } });
        tied.set(`${m.name} post`, { p: wood, from: k });
      }
    }
    job.note('Closed on 101C. Thirteen markers found of the sixteen on the plan.');
    job.wait(300);
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the office that evening: closure, compass rule, and the fit to GNSS
  const angles = STATIONS.map((k) => {
    const goal = next(k) === '101' ? '101C' : next(k);
    return { k, right: wrap360(azimuth(ran.get(k)!, ran.get(goal)!) - azimuth(ran.get(k)!, ran.get(before(k))!)), d: dist(ran.get(k)!, ran.get(goal)!) };
  });
  const sum = angles.reduce((a, x) => a + x.right, 0);
  const whole = Math.round(sum / 180) * 180;
  const angular = (sum - whole) * 3600;
  const perimeter = angles.reduce((a, x) => a + x.d, 0);
  const balanced: Grid[] = [{ ...ran.get('101')! }];
  {
    let az = azimuth(ran.get('101')!, ran.get('110')!);
    for (const [i, x] of angles.entries()) {
      az = wrap360(az + x.right - (sum - whole) / angles.length);
      balanced.push(polar(balanced[i], az, x.d));
      az = wrap360(az + 180);
    }
  }
  const closed = { n: balanced[10].n - balanced[0].n, e: balanced[10].e - balanced[0].e };
  const linear = Math.hypot(closed.n, closed.e);
  const compass = new Map<string, Grid>();
  {
    let run = 0;
    STATIONS.forEach((k, i) => {
      compass.set(k, { n: balanced[i].n - (closed.n * run) / perimeter, e: balanced[i].e - (closed.e * run) / perimeter });
      run += angles[i].d;
    });
  }
  /** Turn and move one set of points onto another, by least squares. The scale is found and reported, not used. */
  const fitTo = (from: Grid[], to: Grid[]) => {
    const [a, b] = [from, to].map((l) => ({ n: mean(l.map((p) => p.n)), e: mean(l.map((p) => p.e)) }));
    let [c, s, q] = [0, 0, 0];
    from.forEach((p, i) => {
      const [x, y, u, v] = [p.n - a.n, p.e - a.e, to[i].n - b.n, to[i].e - b.e];
      c += x * u + y * v;
      s += x * v - y * u;
      q += x * x + y * y;
    });
    const t = Math.atan2(s, c);
    const put = (p: Grid): Grid => ({ n: b.n + (p.n - a.n) * Math.cos(t) - (p.e - a.e) * Math.sin(t), e: b.e + (p.n - a.n) * Math.sin(t) + (p.e - a.e) * Math.cos(t) });
    return { put, turn: t / RAD, scale: Math.hypot(c, s) / q };
  };
  const onSky = fitTo(STATIONS.map((k) => compass.get(k)!), STATIONS.map((k) => gnss.get(k)!));
  for (const k of STATIONS) control.set(k, { ...onSky.put(compass.get(k)!), z: levels.leveled.get(k)! });
  control.set(BENCH.name, { n: first.get(BENCH.name)!.n, e: first.get(BENCH.name)!.e, z: BENCH.published });
  /** A side shot goes with the point it was measured from, and turns with it. */
  const settled = (name: string): Grid3 => {
    const t = tied.get(name)!;
    const [old, now] = [ran.get(t.from)!, control.get(t.from)!];
    const swing = angleDiff(azimuth(now, control.get(before(t.from))!), azimuth(old, ran.get(before(t.from))!));
    return { ...polar(now, azimuth(old, t.p) + swing, dist(old, t.p)), z: t.p.z + now.z - old.z };
  };
  const off = STATIONS.map((k) => ({ k, n: gnss.get(k)!.n - control.get(k)!.n, e: gnss.get(k)!.e - control.get(k)!.e, z: gnss.get(k)!.z - control.get(k)!.z }));
  const scale = combinedScale(zone, S.O.n, S.O.e, O3.z + site.geoidN(LAT, LON));
  book.add('2026-04-14', CONTROL_FILE, `${[...STATIONS, BENCH.name].map((k) => `${k},${usft(control.get(k)!.n, 3)},${usft(control.get(k)!.e, 3)},${usft(control.get(k)!.z, 3)},${k === BENCH.name ? 'BM NGS published elevation' : 'CP rebar and cap'}`).join('\r\n')}\r\n`);
  book.add('2026-04-14', 'DI TRAVERSE SHEET.txt', crlf([
    'DEETH INTERCHANGE: THE TRAVERSE OF APRIL 14, 2026',
    SIMULATED,
    '',
    wrapText(`Ten points, clockwise, two sets on both faces at each. Nevada State Plane, East Zone, NAD 83 (2011), US survey feet. Distances are on the grid: divide by ${scale.toFixed(8)} for the ground.`),
    '',
    '  at     angle right       to      grid distance',
    ...angles.map((x) => `  ${x.k}    ${dms(x.right, 1).padStart(12)}     ${next(x.k)}     ${usft(x.d, 3).padStart(9)}`),
    '',
    `  Angles add up to ${dms(sum, 1)}, and should to ${whole} degrees: ${signed(angular, 1)} seconds, ${Math.abs(angular / 10).toFixed(1)} a setup.`,
    `  Length ${usft(perimeter)} ft. After the angles are balanced it misses 101 by ${signed(closed.n / FT, 3)} north and ${signed(closed.e / FT, 3)} east,`,
    `  ${(linear / FT).toFixed(3)} ft in all: 1 part in ${(Math.round(perimeter / linear / 1000) * 1000).toLocaleString('en-US')}.`,
    '',
    wrapText('Adjusted by the compass rule, then turned and moved as one piece to fit the GNSS positions of April 13, without stretching it. The fit says what GNSS thinks of the traverse:', '  '),
    `  turned ${signed(onSky.turn * 3600, 1)} seconds. Scale found ${signed((onSky.scale - 1) * 1e6, 0)} parts per million, not used.`,
    '',
    '  GNSS less traverse, and GNSS less levels, feet:',
    '  point     north     east       up',
    ...off.map((x) => `  ${x.k}     ${signed(x.n / FT, 3)}   ${signed(x.e / FT, 3)}   ${signed(x.z / FT, 3)}`),
    `  rms       ${rms(off.map((x) => x.n / FT)).toFixed(3)}    ${rms(off.map((x) => x.e / FT)).toFixed(3)}    ${rms(off.map((x) => x.z / FT)).toFixed(3)}`,
    '',
    wrapText(`Levels: from A 423 (${usft(BENCH.published)} ft, NAVD 88, NGS) round all ten and back, ${levels.setups} setups, ${(levels.length / FT).toFixed(0)} ft, closed ${Math.abs(levels.misclosure / FT).toFixed(3)} ft. GNSS made A 423 itself ${signed((first.get(BENCH.name)!.z - BENCH.published) / FT)} ft from its published elevation.`),
    '',
    '  point     northing         easting       elevation',
    ...STATIONS.map((k) => `  ${k}   ${usft(control.get(k)!.n, 3).padStart(13)}   ${usft(control.get(k)!.e, 3).padStart(12)}   ${usft(control.get(k)!.z, 3).padStart(9)}   ${TRAVERSE[k].where}`),
    '',
  ]));

  // ============================================================ 4/15 and 4/16: the ramps with the instrument, the ground with the rover
  const topo: StoredPoint[] = [];
  const RAMP_AC = { Part: 'Ramp or connector' };
  const yellow = { Stripe: 'Edge line', Color: 'Yellow', Pattern: 'Solid', Width: '4 in' };
  const white = { Stripe: 'Edge line', Color: 'White', Pattern: 'Solid', Width: '4 in' };
  /** The paint of one ramp, measured every 25 ft. */
  const paint = (k: keyof typeof S.ramps): LineWork[] => [
    { code: 'STR', line: S.ramps[k].yellow, spacing: ft(25), fuzz: 0.012, attrs: yellow },
    { code: 'STR', line: S.ramps[k].white, spacing: ft(25), fuzz: 0.012, attrs: white },
  ];
  const edge = (line: Line, attrs: LineWork['attrs'] = RAMP_AC): LineWork => ({ code: 'AC', line, spacing: ft(25), bend: 11, fuzz: 0.025, attrs });
  /** Delineators along the outside of a ramp. */
  const posts = (k: keyof typeof S.ramps, right: number): PointWork[] => {
    const line = S.ramps[k].outer;
    return Array.from({ length: Math.floor(lengthOf(line) / ft(100)) }, (_, i) => {
      const a = along(line, ft(50 + 100 * i));
      return { code: 'DLN', pos: side(a.p, a.az, right), attrs: { Kind: 'Delineator' } };
    });
  };
  const sign = (e: number, n: number, kind: string, reads: string, faces: string, o: { posts?: string; post?: string; note?: string } = {}): PointWork => ({ code: 'SGN', pos: S.at(e, n), attrs: { Sign: kind, Reads: reads, Posts: o.posts ?? 'One', Post: o.post ?? 'Square tube', Faces: faces }, note: o.note });
  {
    const day = '2026-04-15';
    const job = start({
      name: 'DI 0415 RAMPS', created: `${day}T07:18:22`, controller: kit.gun, linked: [CONTROL_FILE],
      note: 'Clear, 31 F, 58 by three. Crew of two with the robot, on the traverse points.\nNorth half: both westbound ramps, the crossroad, the cattle guard and the bridge from on top. Shoulder closed signs on both ramps, traffic light: a truck every few minutes.\nPavement edges, paint, signs and delineators. The freeway itself waits for the night work.',
    });
    bring(job, ['109', '110', '101', '102', '103']);
    job.connect(kit.s7, { pressure: 838.4, temperature: 1 });
    const crew = gun(job, 1001, ['109', '110', '101', '102', '103']);
    crew.standAt(marks.get('110')!);
    crew.survey([
      edge(S.edges.northWest), edge(S.edges.gapNorthWest), edge(S.edges.northEast), edge(S.edges.gapNorthEast), ...paint('nw'), ...paint('ne'),
      { code: 'CTG', line: S.cattleGuard.north, closed: true, corners: true, fuzz: 0.01, note: 'Steel rails on concrete, 8 ft deep, clean' },
      { code: 'ABT', line: [S.deck[0], S.deck[1]], corners: true, fuzz: 0.01, attrs: { 'Shot at': 'Top of backwall', Material: 'Concrete' }, note: 'Joint at the north end of the deck' },
      ...[[S.deck[0], S.deck[3]], [S.deck[1], S.deck[2]]].map((l): LineWork => ({ code: 'BDK', line: l, z: S.deckZ, spacing: ft(35), fuzz: 0.01 })),
    ], [
      ...posts('nw', -0.9), ...posts('ne', -0.9),
      sign(19.5, 87, 'Regulatory', 'STOP', 'E'), sign(27.5, 77.2, 'Regulatory', 'DO NOT ENTER', 'W'), sign(24, 90, 'Regulatory', 'DO NOT ENTER', 'W'), sign(64, 107.2, 'Regulatory', 'WRONG WAY', 'W'),
      sign(-12.6, 74.8, 'Guide', '80 WEST', 'E', { posts: 'Two' }), sign(-24, 45, 'Regulatory', 'NO PEDESTRIANS BICYCLES', 'E'), sign(291, 206.2, 'Guide', 'EXIT 333', 'E', { posts: 'Two', post: 'Breakaway', note: 'In the gore' }), sign(236, 183.6, 'Warning', 'RAMP 25 MPH', 'E'),
      sign(-9.6, 86.4, 'Warning', 'CATTLE GUARD', 'S'),
      { code: 'DLN', pos: S.at(13.6, 55.2), attrs: { Kind: 'Object marker' } }, { code: 'DLN', pos: S.at(24.4, 59.6), attrs: { Kind: 'Object marker' } },
    ], { pickUp: 3 });
    job.wait(200);
    topo.push(...crew.taken);
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  // Ditches and slopes, from the ground itself.
  const box = { n0: Math.min(...inside.map((p) => p.n)) - 6, n1: Math.max(...inside.map((p) => p.n)) + 6, e0: Math.min(...inside.map((p) => p.e)) - 6, e1: Math.max(...inside.map((p) => p.e)) + 6 };
  let bare = new Raster(box, 1, (p) => site.z(p));
  for (let k = 0; k < 3; k++) {
    const old = bare;
    bare = new Raster(box, 1, (p) => (old.at(p) * 2 + old.at(side(p, 0, 1)) + old.at(side(p, 0, -1)) + old.at(side(p, 90, 1)) + old.at(side(p, 90, -1))) / 6);
  }
  const deep = (p: Grid) => insideRing(inside, p);
  /** The lowest line along the freeway, looking from one offset out to another and never over a ramp. */
  const ditch = (s0: number, s1: number, o0: number, o1: number): Line => {
    const out: Line = [];
    for (let s = s0; s <= s1; s += 5) {
      let best: { z: number; p: Grid } | undefined;
      for (let o = o0; Math.abs(o - o0) <= Math.abs(o1 - o0); o += 0.4 * Math.sign(o1 - o0)) {
        const p = S.main(s, o);
        if (paved(p)) break;
        const z = bare.at(p);
        if (Number.isFinite(z) && z < (best?.z ?? Infinity)) best = { z, p };
      }
      if (best) out.push(best.p);
    }
    return smooth(out, 4);
  };
  const N1 = ditch(215, 425, -9.2, -24);
  const N2 = ditch(515, 690, -9.2, -24);
  const S1 = ditch(150, 420, 47, 56);
  const S2 = ditch(520, 650, 47, 55);
  const M1 = ditch(45, 800, 6, 14);
  const M2 = ditch(45, 800, 31, 20);
  const DITCHES = [N1, N2, S1, S2, M1, M2];
  const flow = (line: Line): LineWork => ({ code: 'FL', line, spacing: ft(50), fuzz: 0.06, attrs: { Channel: 'Ditch', Lining: 'Earth' } });
  const banks = breaklines(bare, { steep: 0.24, height: 1.3, minLength: 32, inside: (p) => deep(p) && !paved(p) });
  const bank = (code: string, l: Line): LineWork => ({ code, line: smooth(l, 5), spacing: ft(45), bend: 24, fuzz: 0.12, meets: 8, attrs: { Ground: 'Dirt' } });
  const northSide = (l: Line) => S.where(along(l, lengthOf(l) / 2).p).o < 0;
  const wire = { Wire: 'Barbed wire', Strands: 4, Height: 4, Condition: 'Good' };
  const fence = (l: Line, note?: string): LineWork => ({ code: 'FBW', line: l, spacing: ft(110), bend: 4, fuzz: 0.03, attrs: wire, note });
  const CULVERTS: { a: P; b: P }[] = [{ a: [-187, -69], b: [-178, -83] }, { a: [-179, -160], b: [-172, -181] }];
  const ends = (c: { a: P; b: P }): PointWork[] => [c.a, c.b].map((p, i) => ({ code: 'CUE', pos: S.at(...p), z: site.z(S.at(...p)) - 0.12, linger: 60, attrs: { End: 'Flared end section', Material: 'Corrugated metal', Size: '24 in.', Condition: 'Good', 'Shot at': 'Invert' }, note: i ? 'A third full of silt' : undefined }));
  const ground = (crew: Crew, where: (p: Grid) => boolean, az: number) => crew.ground({
    inside: (p) => deep(p) && where(p), box, spacing: 12.5, code: 'GND', az, skip: (p) => paved(p),
  });
  {
    const day = '2026-04-15';
    const job = start({
      name: 'DI 0415 GROUND', created: `${day}T07:31:40`, controller: kit.gps, linked: [CONTROL_FILE],
      note: 'One with the rover on the state network, north of the westbound lanes: fence, ditches, tops and toes, a shot about every 40 ft between.\nSagebrush, rabbitbrush and cheatgrass, open sky everywhere but under the bridge.',
    });
    bring(job, [BENCH.name, '101', '102', '110']);
    const crew = rover(job, 3001, marks.get('101')!);
    crew.check('101');
    crew.survey([
      fence(S.fence.northWest, 'Four strands on steel posts, wood braces at the corners'), fence(S.fence.northEast), flow(N1), flow(N2),
      ...banks.crests.filter(northSide).map((l) => bank('TOP', l)), ...banks.toes.filter(northSide).map((l) => bank('TOE', l)),
    ], [
      ...ends(CULVERTS[0]),
      { code: 'PP', pos: S.at(17.6, 95.4), attrs: { Material: 'Wood', Carries: 'Communication', Equipment: 'None' }, note: '7.5 ft from A 423' },
      { code: 'POST', pos: S.at(20.2, 97.6), attrs: { Material: 'Fiberglass', For: 'Witness post at A 423' } },
    ], { pickUp: 3 });
    crew.check('102');
    ground(crew, (p) => S.where(p).o < S.WB.edge, 62);
    crew.check('110');
    job.wait(240).endSurvey();
    topo.push(...crew.taken.filter((p) => /^\d{4}$/.test(p.name)));
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }
  {
    const day = '2026-04-16';
    const job = start({
      name: 'DI 0416 RAMPS', created: `${day}T07:09:04`, controller: kit.gun, linked: [CONTROL_FILE],
      note: 'Clear, 36 F, breeze from the west. South half with the robot: both eastbound ramps, the south leg of the crossroad and the south end of the bridge.\nSame signs out as yesterday.',
    });
    bring(job, ['108', '107', '106', '105', '104']);
    job.connect(kit.s7, { pressure: 837.1, temperature: 3 });
    const crew = gun(job, 2001, ['108', '107', '106', '105', '104']);
    crew.standAt(marks.get('106')!);
    crew.survey([
      edge(S.edges.southWest), edge(S.edges.gapSouthWest), edge(S.edges.southEast), edge(S.edges.gapSouthEast), ...paint('sw'), ...paint('se'),
      { code: 'CTG', line: S.cattleGuard.south, closed: true, corners: true, fuzz: 0.01, note: 'East rail bent, still tight' },
      { code: 'ABT', line: [S.deck[3], S.deck[2]], corners: true, fuzz: 0.01, attrs: { 'Shot at': 'Top of backwall', Material: 'Concrete' }, note: 'Joint at the south end of the deck' },
    ], [
      ...posts('sw', 0.9), ...posts('se', 0.9),
      sign(58, -51.8, 'Regulatory', 'STOP', 'W'), sign(53.4, -40.6, 'Regulatory', 'DO NOT ENTER', 'E'), sign(50.5, -54.5, 'Regulatory', 'DO NOT ENTER', 'E'), sign(8, -75.6, 'Regulatory', 'WRONG WAY', 'E'),
      sign(94.8, -29.4, 'Guide', '80 EAST', 'W', { posts: 'Two' }), sign(112, -14.6, 'Regulatory', 'NO PEDESTRIANS BICYCLES', 'W'), sign(-279, -202, 'Guide', 'EXIT 333', 'W', { posts: 'Two', post: 'Breakaway', note: 'In the gore. Struck once and set again: new bolts' }), sign(-222, -196.6, 'Warning', 'RAMP 25 MPH', 'W'),
      sign(107.6, -68.6, 'Warning', 'CATTLE GUARD', 'N'),
      { code: 'DLN', pos: S.at(57.8, -21.4), attrs: { Kind: 'Object marker' } }, { code: 'DLN', pos: S.at(67.9, -16.4), attrs: { Kind: 'Object marker' } },
    ], { pickUp: 3 });
    job.wait(200);
    topo.push(...crew.taken);
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }
  {
    const day = '2026-04-16';
    const job = start({
      name: 'DI 0416 GROUND', created: `${day}T07:22:51`, controller: kit.gps, linked: [CONTROL_FILE],
      note: 'The rover south of the eastbound lanes first, then the median from end to end. A truck with its lights on follows along the median shoulder; nobody crosses the lanes on foot.',
    });
    bring(job, ['104', '105', '107', '108']);
    const crew = rover(job, 4001, marks.get('107')!);
    crew.check('107');
    const middle = (l: Line) => { const { o } = S.where(along(l, lengthOf(l) / 2).p); return o >= 0 && o < S.EB.edge; };
    const southern = (l: Line) => !northSide(l) && !middle(l);
    crew.survey([
      fence(S.fence.southWest), fence(S.fence.southEast), flow(S1), flow(S2),
      ...banks.crests.filter(southern).map((l) => bank('TOP', l)), ...banks.toes.filter(southern).map((l) => bank('TOE', l)),
    ], ends(CULVERTS[1]), { pickUp: 3 });
    crew.check('105');
    ground(crew, (p) => S.where(p).o > S.EB.edge, 56);
    job.note('Into the median by the crossover west of the interchange.');
    job.wait(900);
    crew.standAt(S.main(20, 15));
    crew.survey([flow(M1), flow(M2), ...banks.crests.filter(middle).map((l) => bank('TOP', l)), ...banks.toes.filter(middle).map((l) => bank('TOE', l))]);
    ground(crew, (p) => { const { o } = S.where(p); return o > S.WB.median && o < S.EB.median; }, 58);
    crew.check('104');
    job.wait(240).endSurvey();
    topo.push(...crew.taken.filter((p) => /^\d{4}$/.test(p.name)));
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 4/17: the rails, the first time
  interface RailShot { rail: string; i: number; d: number; p: Grid3; height: number; name: string }
  const RAIL_ATTRS = { Rail: 'W-beam', Posts: 'Wood', 'Shot at': 'Face of rail' };
  /** One rail, a shot on the pavement at its face beside every other post, with the height taped there. */
  const railRun = (crew: Crew, key: string, r: { road: (p: Grid) => number; bent: boolean; string: number }): RailShot[] => {
    const rail = rails.find((x) => x.key === key)!;
    const tape = crew.rng.fork(`tape ${key}`);
    return rail.posts.map((q, i) => {
      // A rail that was hit leans away from the road and a little down.
      const lean = r.bent && q.hit ? 1 : 0;
      const p = side(q.p, q.az, 0.14 * lean + crew.rng.normal(0, 0.008), crew.rng.normal(0, 0.06));
      const z = r.road(p);
      const height = Number(((q.top - 0.05 * lean - z) / FT + tape.normal(0, 0.008)).toFixed(2));
      const last = i === rail.posts.length - 1;
      const got = crew.shot(`GR${r.string}${i === 0 ? ' BL' : last ? ' EL' : ''}`, { ...p, z }, {
        attrs: { ...RAIL_ATTRS, Height: height }, quick: i > 0,
        note: i === 0 ? `${rail.name}, going with the traffic. Every other post, 12.5 ft.` : lean && !rail.posts[i - 1].hit ? 'Rail pushed back and scraped from here on, bolts pulled at two posts' : undefined,
      });
      return { rail: key, i, d: q.d, p: got, height, name: got.name };
    });
  };
  const END: Record<string, [string, string]> = { A: ['Tangent terminal', 'Anchor block'], B: ['Flared terminal', 'Anchor block'], C: ['Tangent terminal', 'Anchor block'] };
  const railEnds = (crew: Crew, key: string, which: 0 | 1, road: (p: Grid) => number) => {
    const { line } = rails.find((x) => x.key === key)!;
    const a = along(line, which ? lengthOf(line) : 0);
    const p = side(a.p, a.az, 0, which ? 0.6 : -0.6);
    crew.shot('GRE', { ...p, z: road(p) }, { attrs: { End: END[key][which] } });
  };
  const free = (job: Job, name: string, s: number, o: number, from: string[], n: number, note: string, settle: [number, number] = [7, 15], ground: (p: Grid) => number = S.under) => {
    const spot = S.main(s, o);
    const at3 = { ...spot, z: ground(spot) + 0.01 };
    for (const k of from) if (!sees(at3, marks.get(k)!)) throw new Error(`${name} does not see ${k}, only ${STATIONS.filter((x) => sees(at3, marks.get(x)!)).map((x) => `${x} ${dist(at3, marks.get(x)!).toFixed(0)}`).join(', ')}`);
    const crew = new Crew({ job, ground, mode: 'ts', next: n, rng: root.fork(`${job.opts.name} ${name}`), marks, control: [name], rod, reach: 260, settle, walk: 1.2, blunder: 0.003, checkSetups: false, endCodes: true });
    crew.standAt(spot);
    crew.resect(name, at3, from, { code: 'CP', sets: 2, note });
    return crew;
  };
  const measureRails = (job: Job, o: { names: [string, string]; at: [number, number][]; next: number; road: (p: Grid) => number; bent: boolean }) => {
    const out: RailShot[] = [];
    const one = free(job, o.names[0], ...o.at[0], ['102', '105', '107'], o.next, 'Free station in the median behind the rail. Nothing set.', [20, 44]);
    railEnds(one, 'A', 0, o.road);
    out.push(...railRun(one, 'A', { ...o, string: 1 }));
    railEnds(one, 'A', 1, o.road);
    job.note('Over to the median side of the same lanes, round by the ramps.');
    job.wait(1100);
    one.standAt(rails[1].posts[0].p);
    railEnds(one, 'B', 0, o.road);
    out.push(...railRun(one, 'B', { ...o, string: 2 }));
    railEnds(one, 'B', 1, o.road);
    const two = free(job, o.names[1], ...o.at[1], ['102', '109', '101'], one.nextNumber, 'Free station on the slope behind the eastbound rail. Nothing set.', [20, 44]);
    railEnds(two, 'C', 0, o.road);
    out.push(...railRun(two, 'C', { ...o, string: 3 }));
    railEnds(two, 'C', 1, o.road);
    two.check('101');
    job.wait(200);
    return out;
  };
  let april: RailShot[];
  {
    const day = '2026-04-17';
    const job = start({
      name: 'DI 0417 RAILS', created: `${day}T08:11:27`, controller: kit.gun, linked: [CONTROL_FILE],
      note: 'Overcast, 44 F. Shoulders closed one at a time behind a truck with a crash cushion.\nThe three stretches of guardrail at the bridge: a shot on the pavement at the face of the rail beside every other post, and the height from there to the top of the rail, taped to a hundredth. Asked for before the lanes are paved.',
    });
    bring(job, ['101', '102', '105', '107', '109']);
    job.connect(kit.s7, { pressure: 834.9, temperature: 7 });
    april = measureRails(job, { names: ['FS 1', 'FS 2'], at: [[520, 9], [436, 51]], next: 5001, road: S.under, bent: false });
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 4/28 and 4/29: two nights on the lanes
  const lanes: { road: string; name: string; feet: number; over: string }[] = [];
  const LANES = { from: 100, to: 762 };
  /** Everything on one roadway, cut at the places where the instrument is moved. */
  const roadway = (road: 'WB' | 'EB', from: number, to: number): LineWork[] => {
    const every = { spacing: ft(50), fuzz: 0.012 };
    const l = (o: number) => (road === 'WB' ? S.mainLine(o, from, to).reverse() : S.mainLine(o, from, to));
    const k = road === 'WB' ? { inner: S.WB.median, yellow: S.WB.yellow, lane: S.WB.lane, white: S.WB.white, outer: S.WB.edge } : { inner: S.EB.median, yellow: S.EB.yellow, lane: S.EB.lane, white: S.EB.white, outer: S.EB.edge };
    return [
      { code: 'AC', line: l(k.outer), ...every, fuzz: 0.025, attrs: { Part: 'Shoulder' } },
      { code: 'STR', line: l(k.white), ...every, attrs: { ...white, Width: '6 in' } },
      { code: 'STR', line: l(k.lane), ...every, attrs: { Stripe: 'Lane line', Color: 'White', Pattern: 'Broken', Width: '6 in' } },
      { code: 'STR', line: l(k.yellow), ...every, attrs: { ...yellow, Width: '6 in' } },
      { code: 'AC', line: l(k.inner), ...every, fuzz: 0.025, attrs: { Part: 'Median' } },
    ];
  };
  const clearances = (crew: Crew, road: 'WB' | 'EB') => {
    const k = road === 'WB' ? S.WB : S.EB;
    for (const [face, s] of [['West face', BRIDGE_S - 3.9], ['East face', BRIDGE_S + 3.9]] as const) {
      for (const [over, o] of [['right edge line', k.white], ['lane line', k.lane], ['left edge line', k.yellow]] as const) {
        const p = S.main(s, o);
        let feet = 0;
        const got = crew.shot('CLR', { ...p, z: soffit(p) }, { reflectorless: true, quick: lanes.length > 0, attrs: { Under: 'Bridge', Surface: 'Soffit' }, attrsOf: (m) => ({ Clearance: (feet = Math.round(((m.z - S.under(p)) / FT + crew.rng.normal(0, 0.01)) * 100) / 100) }), note: `${face}, over the ${over}` });
        lanes.push({ road, name: got.name, feet, over: `${face.toLowerCase()}, ${over}` });
      }
    }
  };
  /** What stands under the bridge beside one roadway: piers and the edges of the girders. */
  const beneath = (road: 'WB' | 'EB'): LineWork[] => [
    ...PIERS.filter((o) => (road === 'WB' ? o < 10 : o > 10)).map((o): LineWork => ({ code: 'PIER', line: [S.main(BRIDGE_S - 3.4, o), S.main(BRIDGE_S + 3.4, o)], corners: true, fuzz: 0.01, reflectorless: true, attrs: { 'Shot at': 'At ground', Shape: 'Wall pier' } })),
    ...[-4.1, 4.1].map((d): LineWork => ({ code: 'SOF', line: road === 'WB' ? S.mainLine(0, 0, 4).map((_, i) => S.main(BRIDGE_S + d, i ? 6 : -9)) : [S.main(BRIDGE_S + d, 32), S.main(BRIDGE_S + d, 48)], z: soffit, spacing: 5, fuzz: 0.01, reflectorless: true, attrs: { Member: 'Girder bottom', Material: 'Concrete' } })),
  ];
  const night = (road: 'EB' | 'WB', o: { day: string; next: number; note: string; weather: { pressure: number; temperature: number }; setups: { name: string; s: number; o: number; from: string[]; part: [number, number] }[] }) => {
    const job = start({ name: `DI ${o.day.slice(5).replace('-', '')} LANES ${road}`, created: `${o.day}T21:34:10`, controller: kit.gun, linked: [CONTROL_FILE], note: o.note });
    bring(job, [...new Set(o.setups.flatMap((x) => x.from))]);
    job.connect(kit.s7, o.weather);
    job.at(`${o.day}T22:20:00`);
    job.note('Traffic is on the ramps, 10:16 PM. Lanes swept with the lights: empty.');
    let n = o.next;
    for (const x of o.setups) {
      const crew = free(job, x.name, x.s, x.o, x.from, n, 'Free station off the right shoulder, on three traverse points with lit prisms. Nothing set.');
      crew.survey(roadway(road, ...x.part));
      if (BRIDGE_S > x.part[0] && BRIDGE_S < x.part[1]) {
        crew.survey(beneath(road));
        clearances(crew, road);
      }
      crew.check(x.from[0]);
      n = crew.nextNumber;
      topo.push(...crew.taken.filter((p) => /^\d{4}$/.test(p.name)));
    }
    job.note('Last cone picked up, lanes open.');
    job.wait(300);
    book.add(o.day, `${job.opts.name}.jxl`, job.toJxl());
    return job;
  };
  night('EB', {
    day: '2026-04-28', next: 6001, weather: { pressure: 839.0, temperature: 6 },
    note: 'Night work, clear, 43 F falling to 35. Crew of three with lit vests and head lamps.\nEastbound traffic goes up the exit ramp, across the ranch road and down the entrance ramp from 10 PM to 3 AM, so the lanes between the ramps are empty.\nEvery 50 ft: both edges of the pavement, the two edge lines and the lane line. Clearance under the bridge.',
    setups: [
      { name: 'EN 1', s: 130, o: 49.5, from: ['108', '109', '107'], part: [LANES.from, 288] },
      { name: 'EN 2', s: 440, o: 51, from: ['102', '109', '101'], part: [288, 592] },
      { name: 'EN 3', s: 740, o: 49.5, from: ['104', '102', '105'], part: [592, LANES.to] },
    ],
  });
  night('WB', {
    day: '2026-04-29', next: 7001, weather: { pressure: 837.7, temperature: 8 },
    note: 'Second night, high cloud, 46 F. The same for the westbound lanes: traffic up the exit ramp on the east side and down the entrance ramp on the west.\nWorked from the west end to the east.',
    setups: [
      { name: 'WN 1', s: 150, o: -10, from: ['109', '108', '107'], part: [LANES.from, 330] },
      { name: 'WN 2', s: 505, o: -10.5, from: ['105', '106', '107'], part: [330, 622] },
      { name: 'WN 3', s: 740, o: -10.5, from: ['102', '103', '105'], part: [622, LANES.to] },
    ],
  });

  // ============================================================ 6/9: the rails again, after the paving of May
  let june: RailShot[];
  const newRoad = (p: Grid) => S.under(p) + overlay(p);
  {
    const day = '2026-06-09';
    const job = start({
      name: 'DI 0609 RAILS', created: `${day}T07:52:03`, controller: kit.gun, linked: [CONTROL_FILE],
      note: 'Clear, 55 F, 81 by noon. The lanes and shoulders were paved in May, 1.8 in. on top of the old, and left as they were for 100 ft each side of the bridge.\nThe same three rails, the same way round: every other post, the pavement at the face and the height to the top of the rail. Post counts from the same ends as in April.',
    });
    bring(job, ['101', '102', '105', '107', '109']);
    job.connect(kit.s7, { pressure: 838.8, temperature: 14 });
    june = measureRails(job, { names: ['FS 3', 'FS 4'], at: [[526, 9.6], [430, 51.2]], next: 8001, road: newRoad, bent: true });
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ the office: right of way, lanes, rails
  const OFFICE = '2026-06-12';
  const found = markers.filter((m) => m.found);
  const rowFit = fitTo(found.map((m) => m.planned), found.map((m) => settled(m.name)));
  const rowAt = Object.fromEntries(Object.entries(plan).map(([k, l]) => [k, l.map(rowFit.put)])) as Record<keyof typeof plan, Line>;
  const QUADRANTS: Record<keyof typeof plan, string> = { northWest: 'North-west', northEast: 'North-east', southEast: 'South-east', southWest: 'South-west' };
  const courses = (Object.keys(QUADRANTS) as (keyof typeof plan)[]).flatMap((k) => {
    const on = found.filter((m) => m.quadrant === k).sort((a, b) => a.i - b.i);
    return on.slice(1).map((b, j) => {
      const a = on[j];
      return { k, a: a.name, b: b.name, record: dist(a.planned, b.planned) / scale, got: dist(settled(a.name), settled(b.name)) / scale };
    });
  });
  const spare = found.map((m) => ({ m, off: dist(rowFit.put(m.planned), settled(m.name)) }));
  /** How far the fence stands from the line, toward the road or away from it: a post against the line through its corner. */
  const fences = found.map((m) => ({ m, off: dist(settled(`${m.name} post`), settled(m.name)) }));
  book.add(OFFICE, 'DI RIGHT OF WAY.txt', crlf([
    'DEETH INTERCHANGE: THE RIGHT OF WAY',
    SIMULATED,
    '',
    wrapText('The plan this is held to, its markers and everything measured from them are made up. The fence is where an aerial photo seems to show one. Nothing here says where the right of way of the real interchange is.'),
    '',
    'MARKERS FOUND, AND THE PLAN',
    wrapText(`The plan has sixteen corners round the interchange. ${found.length} have a rebar with a cap marked R/W. Distances along the line from one found marker to the next, on the ground, feet:`, '  '),
    '  quadrant      from   to        plan     measured   measured less plan',
    ...courses.map((c) => `  ${QUADRANTS[c.k].padEnd(12)}  ${c.a}    ${c.b}   ${usft(c.record).padStart(9)}  ${usft(c.got).padStart(9)}   ${signed((c.got - c.record) / FT)}`),
    '',
    wrapText(`The plan was turned and moved to fit the markers, not stretched. It had to turn ${dms(Math.abs(rowFit.turn), 0)} ${rowFit.turn > 0 ? 'clockwise' : 'counterclockwise'}. After that the markers stand ${usft(rms(spare.map((x) => x.off)))} ft from their places (rms), ${usft(Math.max(...spare.map((x) => x.off)))} at worst, at ${[...spare].sort((a, b) => b.off - a.off)[0].m.name}.`, '  '),
    '',
    'NOT FOUND',
    wrapText('Three corners had nothing in the ground. Their places by the plan, from the markers either side, to be set if someone needs them:', '  '),
    ...markers.filter((m) => !m.found).map((m) => { const p = rowFit.put(m.planned); return `  ${m.name}   ${usft(p.n).padStart(12)}   ${usft(p.e).padStart(11)}   ${QUADRANTS[m.quadrant].toLowerCase()}`; }),
    '',
    'THE FENCE',
    wrapText(`A post stands beside every marker, ${usft(Math.min(...fences.map((x) => x.off)))} to ${usft(Math.max(...fences.map((x) => x.off)))} ft from it. The fence follows the line, but it is not the line.`, '  '),
    '',
  ]));

  // The lanes, from what the crew stored on the two nights.
  const strip = (road: 'WB' | 'EB') => {
    const k = road === 'WB' ? S.WB : S.EB;
    const of = (o: number) => topo.filter((p) => /^STR/.test(p.code) && /^[67]\d{3}$/.test(p.name)).map((p) => ({ ...S.where(p), z: p.z })).filter((p) => Math.abs(p.o - o) < 0.5);
    const [w, l, y] = [of(k.white), of(k.lane), of(k.yellow)];
    const o = (list: { o: number }[]) => mean(list.map((p) => p.o));
    const falls = w.flatMap((p) => { const q = y.find((x) => Math.abs(x.s - p.s) < 1.5); return q ? [((q.z - p.z) / Math.abs(q.o - p.o)) * 100] : []; });
    const grade = [...l].sort((a, b) => a.s - b.s);
    return { right: Math.abs(o(w) - o(l)) / FT, left: Math.abs(o(l) - o(y)) / FT, fall: mean(falls), sections: w.length, grade: ((grade[grade.length - 1].z - grade[0].z) / (grade[grade.length - 1].s - grade[0].s)) * 100 };
  };
  const roads = { WB: strip('WB'), EB: strip('EB') };
  const least = (road: string) => [...lanes].filter((x) => x.road === road).sort((a, b) => a.feet - b.feet)[0];

  // The rails, April against June, post by post.
  const inches = (feet: number) => feet * 12;
  const WAY: Record<string, string> = { A: 'Westbound right', B: 'Westbound median', C: 'Eastbound right' };
  const posts2 = april.map((a) => {
    const b = june.find((x) => x.rail === a.rail && x.i === a.i)!;
    const [p, q] = [S.where(a.p), S.where(b.p)];
    return { a, b, s: p.s, from: inches(a.height), to: inches(b.height), top: b.p.z / FT + b.height - a.p.z / FT - a.height, back: ((a.rail === 'A' ? -1 : 1) * (q.o - p.o)) / FT };
  });
  const LOW = 26.5;
  const NEW = 27.75;
  const moved = posts2.filter((x) => x.back > 0.25);
  const steady = posts2.filter((x) => x.back <= 0.25);
  const low = posts2.filter((x) => x.to < LOW);
  book.add(OFFICE, 'DI RAIL HEIGHTS.csv', `${['Post,Rail,Station,April point,June point,April height (in.),June height (in.),Change (in.),Top of rail moved (ft),Rail pushed back (ft),Under 26.5 in.',
    ...posts2.map((x) => [`${x.a.rail}${x.a.i * 2 + 1}`, WAY[x.a.rail], station(x.s), x.a.name, x.b.name, x.from.toFixed(1), x.to.toFixed(1), signed(x.to - x.from, 1), signed(x.top), signed(x.back), x.to < LOW ? 'LOW' : ''].join(',')),
  ].join('\r\n')}\r\n`);
  const runs = (list: typeof posts2) => {
    const out: (typeof posts2)[] = [];
    for (const x of list) {
      const last = out[out.length - 1];
      if (last && last[0].a.rail === x.a.rail && x.a.i - last[last.length - 1].a.i <= 2) last.push(x);
      else out.push([x]);
    }
    return out.map((r) => `${WAY[r[0].a.rail].toLowerCase()} rail, station ${station(r[0].s)}${r.length > 1 ? ` to ${station(r[r.length - 1].s)}` : ''}, ${r.length} ${r.length > 1 ? 'posts' : 'post'} measured, lowest ${Math.min(...r.map((x) => x.to)).toFixed(1)} in.`);
  };
  book.add(OFFICE, 'DI RAIL REPORT.txt', crlf([
    'DEETH INTERCHANGE: THE GUARDRAIL, APRIL 17 AND JUNE 9, 2026',
    SIMULATED,
    'No one should judge the real rail by a number in it. The paving in May is made up as well.',
    '',
    wrapText('Three stretches of W-beam guardrail stand at the bridge. Each was measured before the lanes were paved and again after, at every other post: the pavement at the face of the rail, and the height from there to the top of the rail by tape. The new pavement is 1.8 in. thick. It stops 100 ft short of the bridge on both sides, and tapers over 50 ft.'),
    '',
    'HEIGHT OF THE RAIL, INCHES',
    '  rail                 posts   April mean  least    June mean  least   under 27-3/4  under 26-1/2',
    ...Object.keys(WAY).map((k) => {
      const l = posts2.filter((x) => x.a.rail === k);
      return `  ${WAY[k].padEnd(20)} ${String(l.length).padStart(4)}   ${mean(l.map((x) => x.from)).toFixed(1).padStart(8)}  ${Math.min(...l.map((x) => x.from)).toFixed(1).padStart(6)}   ${mean(l.map((x) => x.to)).toFixed(1).padStart(8)}  ${Math.min(...l.map((x) => x.to)).toFixed(1).padStart(6)}   ${String(l.filter((x) => x.to < NEW).length).padStart(8)}  ${String(l.filter((x) => x.to < LOW).length).padStart(12)}`;
    }),
    '',
    wrapText('Why those two heights: a federal memorandum of June 26, 2012 says that W-beam rail lower than 26-1/2 in. after an overlay should be raised, reset or rebuilt, and that new rail must be at least 27-3/4 in. high.', '  '),
    '',
    'TOO LOW SINCE THE PAVING',
    ...(low.length ? runs(low).map((r) => `  ${r}`) : ['  None.']),
    '',
    'PUSHED BACK SINCE APRIL',
    ...(moved.length ? runs(moved).map((r) => `  ${r}`) : ['  None.']),
    wrapText(`The face of the rail is up to ${Math.max(...moved.map((x) => x.back)).toFixed(1)} ft farther from the lane than it was, and it is scraped. Something hit it between the two surveys.`, '  '),
    '',
    'CAN THE TWO SURVEYS BE COMPARED?',
    wrapText(`Yes. The top of the rail should not have moved, whatever was paved below it. Pavement elevation and taped height added together agree between April and June to ${rms(steady.map((x) => x.top)).toFixed(3)} ft (rms) at the ${steady.length} places where the rail was not hit, and the face of it to ${rms(steady.map((x) => x.back)).toFixed(3)} ft across.`, '  '),
    '',
    'Stations run along the freeway from west to east, in feet, from 10+00 at the west end of the work. DI RAIL HEIGHTS.csv has every post.',
    '',
  ]));
  book.add(OFFICE, 'DI REPORT.txt', crlf([
    'DEETH INTERCHANGE, INTERSTATE 80 AT EXIT 333, ELKO COUNTY, NEVADA: WHAT WAS SURVEYED, APRIL TO JUNE 2026',
    SIMULATED,
    '',
    wrapText('No such survey was made or ordered, and nothing here says that work on the interchange was done or is planned. The road, the ground and the bench mark are real. The measurements are not, least of all the clearances.'),
    '',
    'IN WHAT',
    wrapText(`Nevada State Plane, East Zone, NAD 83 (2011) epoch 2010.00, US survey feet, on the grid. Divide by ${scale.toFixed(8)} for distances on the ground: over the ${Math.round((LANES.to - LANES.from) / FT / 10) * 10} ft of lanes that is ${(((LANES.to - LANES.from) / scale - (LANES.to - LANES.from)) / FT).toFixed(2)} ft. Elevations are NAVD 88, from the federal bench mark A 423 by digital level.`, '  '),
    '',
    'CONTROL',
    wrapText(`Ten rebars round the interchange. A closed traverse of ${usft(perimeter, 0)} ft misses by ${(linear / FT).toFixed(3)} ft, 1 part in ${(Math.round(perimeter / linear / 1000) * 1000).toLocaleString('en-US')}. It agrees with two rounds of GNSS to ${rms(off.flatMap((x) => [x.n / FT, x.e / FT])).toFixed(3)} ft in north and east. DI TRAVERSE SHEET.txt has all of it.`, '  '),
    '',
    'TOPOGRAPHY',
    wrapText(`April 15 and 16: the four ramps, the ranch road, its cattle guards and the top of the bridge with a robotic instrument from the traverse points, a shot every 25 ft on each edge and stripe. The ground, ditches, slopes and fences with a rover. ${topo.filter((p) => /^[1-4]\d{3}$/.test(p.name)).length} points.`, '  '),
    '',
    'THE LANES',
    wrapText('Nights of April 28 and 29, with the traffic sent over the ramps. A section every 50 ft.', '  '),
    '  road         sections   right lane   left lane   fall to the right   grade going east',
    ...(['EB', 'WB'] as const).map((k) => `  ${(k === 'EB' ? 'Eastbound' : 'Westbound').padEnd(12)} ${String(roads[k].sections).padStart(5)}      ${roads[k].right.toFixed(1)} ft      ${roads[k].left.toFixed(1)} ft       ${roads[k].fall.toFixed(1).padStart(4)} %              ${signed(roads[k].grade, 2)} %`),
    '',
    'UNDER THE BRIDGE',
    wrapText('Straight down from the bottom of the outside girders to the pavement, before the paving. The lanes were not paved under the bridge, so this still holds.', '  '),
    ...lanes.map((x) => `  ${x.name}   ${x.road === 'EB' ? 'eastbound' : 'westbound'}   ${x.over.padEnd(28)} ${x.feet.toFixed(2)} ft`),
    wrapText(`Least: ${least('EB').feet.toFixed(2)} ft eastbound at ${least('EB').name}, ${least('WB').feet.toFixed(2)} ft westbound at ${least('WB').name}.`, '  '),
    '',
    'RIGHT OF WAY AND GUARDRAIL',
    '  DI RIGHT OF WAY.txt and DI RAIL REPORT.txt.',
    '',
    'WHAT IS NOT HERE',
    wrapText('Nothing buried was located. The approach slabs and the inside of the bridge were not looked at. No name of a surveyor, a client or a crew is given, because there were none.', '  '),
    '',
  ]));

  // ---------------------------------------------------------------- the drawing
  {
    const dwg = new Dwg(FT)
      .layer('CONT-INDEX', 30, 'Continuous', 0.3).layer('CONT', 8).layer('CONT-TEXT', 30).layer('PAVEMENT', 7, 'Continuous', 0.35).layer('STRIPE-WHITE', 9).layer('STRIPE-LANE', 9, 'Dashed').layer('STRIPE-YELLOW', 2).layer('GUARDRAIL', 6, 'Continuous', 0.5).layer('GUARDRAIL-LOW', 1, 'Continuous', 0.7)
      .layer('BRIDGE', 1, 'Continuous', 0.5).layer('PIER', 1, 'Dashed').layer('DITCH', 5, 'Dashed').layer('SLOPE', 34, 'Dashed').layer('FENCE', 3).layer('RIGHT-OF-WAY', 4, 'Center', 0.35).layer('ROW-MARKER', 4).layer('CULVERT', 150).layer('CONTROL', 1).layer('NOTE', 7);
    const feet = new Raster(box, 1, (p) => bare.at(p) / FT);
    const heights = Array.from(feet.v).filter(Number.isFinite);
    const [bottom, peak] = heights.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
    const open = (p: Grid) => deep(p) && !paved(p);
    for (let level = Math.ceil(bottom / 2) * 2; level <= peak; level += 2) {
      const index = level % 10 === 0;
      for (const l of contours((p) => feet.at(p), level, box, 2).flatMap((c) => clip(c, open, 1))) {
        if (lengthOf(l) < 9) continue;
        dwg.polyline(index ? 'CONT-INDEX' : 'CONT', thin(l, 0.08));
        if (index && lengthOf(l) > 42) {
          const a = along(l, lengthOf(l) * 0.45);
          dwg.text('CONT-TEXT', a.p, 4, String(level), uprightAlong(a.p, polar(a.p, a.az, 1)), 1);
        }
      }
    }
    for (const l of Object.values(S.edges)) dwg.polyline('PAVEMENT', thin(l, 0.02));
    for (const o of [S.WB.edge, S.WB.median, S.EB.median, S.EB.edge]) dwg.polyline('PAVEMENT', thin(S.mainLine(o, LANES.from, LANES.to), 0.01));
    for (const o of [S.WB.white, S.EB.white]) dwg.polyline('STRIPE-WHITE', thin(S.mainLine(o, LANES.from, LANES.to), 0.01));
    for (const o of [S.WB.lane, S.EB.lane]) dwg.polyline('STRIPE-LANE', thin(S.mainLine(o, LANES.from, LANES.to), 0.01));
    for (const o of [S.WB.yellow, S.EB.yellow]) dwg.polyline('STRIPE-YELLOW', thin(S.mainLine(o, LANES.from, LANES.to), 0.01));
    for (const r of Object.values(S.ramps)) dwg.polyline('STRIPE-YELLOW', thin(r.yellow, 0.02)).polyline('STRIPE-WHITE', thin(r.white, 0.02));
    for (const r of rails) dwg.polyline('GUARDRAIL', thin(r.line, 0.01));
    for (const k of Object.keys(WAY)) {
      const list = low.filter((x) => x.a.rail === k);
      for (const [i, x] of list.entries()) if (i && x.a.i - list[i - 1].a.i <= 2) dwg.line('GUARDRAIL-LOW', list[i - 1].b.p, x.b.p);
    }
    dwg.polyline('BRIDGE', S.deck, true);
    for (const o of PIERS) dwg.line('PIER', S.main(BRIDGE_S - 3.4, o), S.main(BRIDGE_S + 3.4, o));
    dwg.polyline('PAVEMENT', S.cattleGuard.north, true).polyline('PAVEMENT', S.cattleGuard.south, true);
    for (const l of DITCHES) dwg.polyline('DITCH', thin(l, 0.05));
    for (const l of [...banks.crests, ...banks.toes]) dwg.polyline('SLOPE', thin(smooth(l, 5), 0.05));
    for (const c of CULVERTS) dwg.line('CULVERT', S.at(...c.a), S.at(...c.b));
    for (const l of Object.values(S.fence)) dwg.polyline('FENCE', l);
    for (const l of Object.values(rowAt)) {
      dwg.polyline('RIGHT-OF-WAY', l);
      l.slice(1).forEach((b, i) => {
        const a = l[i];
        const d = dist(a, b);
        if (d < 30) return;
        const m = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
        const [dir, up] = [uprightAlong(a, b), S.where(m).o < 0 ? -1 : 1];
        dwg.text('RIGHT-OF-WAY', polar(m, S.AZ + 90, up * ft(up < 0 ? 5 : 10)), 5, `${bearing(azimuth(a, b))}   ${usft(d)}'`, dir, 1);
      });
    }
    for (const m of markers) {
      const p = m.found ? settled(m.name) : rowFit.put(m.planned);
      dwg.circle('ROW-MARKER', p, m.found ? 2 : 1).text('ROW-MARKER', { n: p.n + ft(3), e: p.e + ft(4) }, 4.5, `${m.name} ${m.found ? 'FD. REBAR, CAP R/W' : 'NOT FOUND'}`);
    }
    for (const [k, p] of control) dwg.circle('CONTROL', p, 2.5).text('CONTROL', { n: p.n - ft(6), e: p.e + ft(4) }, 5, `${k}  EL. ${usft(p.z)}`);
    const label = (s: number, o: number, h: number, text: string) => dwg.text('NOTE', S.main(s, o), h, text, 90 - S.AZ, 1);
    label(300, 1.4, 6, 'I-80 WESTBOUND');
    label(300, 41.5, 6, 'I-80 EASTBOUND');
    dwg.text('NOTE', S.at(41, 18), 6, 'STARR VALLEY ROAD', uprightAlong(S.crossroad[3], S.crossroad[2]), 1);
    const corner = S.at(-345, 250);
    ['DEETH INTERCHANGE, INTERSTATE 80 AT EXIT 333', 'ELKO COUNTY, NEVADA. TOPOGRAPHY AND RIGHT OF WAY', '', 'SIMULATED. NOT A SURVEY. MADE FOR THE OPENFIELDVIEW SHOWCASE.', 'NEVADA STATE PLANE, EAST ZONE, NAD 83 (2011), US SURVEY FEET', 'NAVD 88 FROM A 423. CONTOURS EVERY 2 FT', 'RED RAIL: LOWER THAN 26-1/2 IN. SINCE THE PAVING'].forEach((text, i) => {
      if (text) dwg.text('NOTE', { n: corner.n - ft(i * 16), e: corner.e }, i ? 8 : 12, text);
    });
    book.add(OFFICE, 'DEETH INTERCHANGE.dwg', dwg.bytes());
  }
  return book;
}
