// A retracement that was never made, of federal lots that are real: lots 2, 3,
// 4, 5 and 7 of U.S. Survey No. 4644, Alaska, on an arm of Hourglass Lake west
// of Big Lake. The lots belong to the Matanuska-Susitna Borough. The crew works
// with Carlson equipment, so the field files are SurvCE raw data (.rw5).
//
// The plat and field notes are real and in the public domain (Bureau of Land
// Management, surveyed 1963, accepted 1965). Every bearing, distance, monument,
// cap marking and bearing tree of record below was read off them, and the
// figure closes on itself within a link. The people they name are left out on
// purpose. The shore, the stream and the edge of the timber are traced from an
// aerial photo, and the ground is the public lidar.
//
// Everything else is made up: the crew, its days, equipment and control, which
// posts are still in the ground and how far frost has moved them, what is left
// of the bearing trees, every measurement and sounding, what is held and why,
// and the drawing. No one ordered such a survey and no monument was set.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, angleDiff, azimuth, bearing, combinedScale, dist, gridScale, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { DR, Job, type StoredPoint, type Target } from '../lib/job.ts';
import { along, areaOf, crossings, insideRing, lengthOf, project, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { CARLSON, toRw5 } from '../lib/rw5.ts';
import { Site } from '../lib/site.ts';

const USS = 'U.S. Survey 4644';
/** A chain, in US survey feet. A link is a hundredth of it. */
const CHAIN = 66;

// ---------------------------------------------------------------- the figure of the plat, in chains
type P = [number, number];
/** A bearing of the plat, S 89 56 W, as an azimuth from true north. */
const B = (text: string): number => {
  const m = /^([NS]) (\d+(?:\.\d+)?)(?: (\d+))? ([EW])$/.exec(text);
  if (!m) throw new Error(`Not a bearing: ${text}`);
  const a = Number(m[2]) + Number(m[3] ?? 0) / 60;
  return m[1] === 'N' ? (m[4] === 'E' ? a : 360 - a) : m[4] === 'E' ? 180 - a : 180 + a;
};
const go = (p: P, b: string, chains: number): P => [p[0] + chains * Math.sin(B(b) * RAD), p[1] + chains * Math.cos(B(b) * RAD)];

const REC = (() => {
  const c1L2: P = [0, 0];
  const south = (chains: number) => go(c1L2, 'S 89 54 E', chains);
  const c2L2 = go(c1L2, 'N 0 07 W', 9.96);
  const north = (chains: number) => go(c2L2, 'N 89 56 E', chains);
  const c3L5 = north(20);
  const c6L5 = south(20);
  const mc4L5 = go(c3L5, 'S 0 07 E', 3.18);
  const mc5L5 = go(c6L5, 'N 0 07 W', 3.65);
  const c4L3 = south(10);
  return {
    quarter: go(c1L2, 'N 89 54 W', 5.32), c1L2, wc1: go(c1L2, 'N 0 07 W', 1.45), c2L2, c3L2: north(5), c3L3: north(10), c3L4: north(15), c3L5,
    c4L2: south(5), c4L3, wc4L3: go(c4L3, 'S 89 54 E', 0.8), c4L4: south(15), c6L5, mc4L5, wcmc4: go(mc4L5, 'N 0 07 W', 2.65), mc5L5, wcmc5: go(mc5L5, 'S 0 07 E', 3.31), mc6: south(29.06),
  };
})();
type Corner = keyof typeof REC;
/** The meanders of the arm that bound lots 5 and 7: from the north bank round the head of the arm to the meander corner on the section line. */
const MEANDERS: { b: string; chains: number }[] = [
  { b: 'N 39 15 W', chains: 2.37 }, { b: 'S 34 17 W', chains: 0.89 }, { b: 'S 25 09 E', chains: 4.73 },
  { b: 'S 24 32 E', chains: 1.96 }, { b: 'S 69 41 E', chains: 3.7 }, { b: 'N 77 38 E', chains: 4.4 }, { b: 'S 17 23 E', chains: 1.62 },
];
const MEANDER = MEANDERS.reduce((line, m) => [...line, go(line[line.length - 1], m.b, m.chains)], [REC.mc4L5]);
/** Acres on the plat. */
const ACRES: Record<string, number> = { '2': 4.99, '3': 4.99, '4': 5.0, '5': 4.58, '7': 1.14 };

// ---------------------------------------------------------------- what the notes say was set, and what is made up about it now
interface Mon {
  /** Number in the job. The place computed from the plat is 100 less. */
  id: string;
  at: Corner;
  /** What the corner is. */
  what: string;
  post: 'iron' | 'rod';
  /** Marks on the cap. */
  cap: string;
  found: boolean;
  /** Feet of it above the ground. */
  up?: number;
  /** A leaning rod: where the cap is from where the rod goes into the ground. */
  lean?: { az: number; feet: number };
  note: string;
}
const MONS: Mon[] = [
  { id: '201', at: 'wc1', what: 'Witness corner to cor. 1, lot 2', post: 'iron', cap: 'S4644 | C1 L2 C1 | WC 1963, arrow S', found: true, up: 0.3, note: 'At the south edge of the timber. Moss over it, firm, cap clean.' },
  { id: '202', at: 'c2L2', what: 'Cor. 2, lot 2 and cor. 1, lot 1', post: 'iron', cap: 'S4644 | C1 L1 | C2 L2 | 1963', found: true, up: 0.4, note: 'Firm in the ground, cap struck on its north side, marks good.' },
  { id: '203', at: 'c3L2', what: 'Cor. 3, lot 2 and cor. 2, lot 3', post: 'iron', cap: 'S4644 | L1 | C3 L2 C2 L3 | 1963', found: true, up: -0.3, note: 'Under 4 in. of moss, found with the locator. Firm.' },
  { id: '204', at: 'c3L3', what: 'Cor. 3, lot 3 and cor. 2, lot 4', post: 'rod', cap: 'S4644 | L1 | C3 L3 C2 L4 | 1963', found: true, up: 1.7, lean: { az: 318, feet: 0.62 }, note: 'Copper-coated rod, jacked up by frost and leaning north-west.' },
  { id: '205', at: 'c3L4', what: 'Cor. 3, lot 4 and cor. 2, lot 5', post: 'rod', cap: 'S4644 | L1 | C3 L4 C2 L5 | 1963', found: false, note: 'Swept 10 ft around with the locator and probed through 5 ft of peat. Standing water. Nothing.' },
  { id: '206', at: 'c3L5', what: 'Cor. 3, lot 5 and cor. 2, lot 6', post: 'iron', cap: 'S4644 | L1 | C3 L5 C2 L6 | 1963', found: true, up: 0.2, note: 'In spruce on dry ground. Firm, all marks plain.' },
  { id: '207', at: 'wcmc4', what: 'Witness to meander cor. 4, lot 5 and 1, lot 6', post: 'iron', cap: 'S4644 | C4 L5 C1 L6 | WCMC 1963', found: true, up: 0.3, note: 'At the edge of the timber. Firm.' },
  { id: '208', at: 'wcmc5', what: 'Witness to meander cor. 5, lot 5 and 2, lot 7', post: 'rod', cap: 'WCMC S4644 | C5 L5 C2 L7 | 1963', found: true, up: 1.2, lean: { az: 95, feet: 0.28 }, note: 'Copper-coated rod in open swamp, raised by frost, a little out of plumb.' },
  { id: '209', at: 'c6L5', what: 'Cor. 6, lot 5 and cor. 1, lot 7', post: 'rod', cap: 'gone', found: true, up: 0.8, note: 'Copper-coated rod with no cap, bright ring where the cap was. In the line of 210 and 213 and 22 ft from 208, where the notes put it.' },
  { id: '210', at: 'c4L4', what: 'Cor. 4, lot 4 and cor. 1, lot 5', post: 'rod', cap: 'S4644 | C4 L4 C1 L5 | 1963', found: true, up: 2.3, lean: { az: 232, feet: 1.05 }, note: 'Copper-coated rod, jacked 2 ft out of the peat and leaning south-west.' },
  { id: '211', at: 'wc4L3', what: 'Witness corner to cor. 4, lot 3 and cor. 1, lot 4', post: 'rod', cap: 'S4644 | C4 L3 C1 L4 | WC 1963, arrow W', found: false, note: 'Swept and probed from the edge of the stream to 20 ft east of the place. Soft bank with ice scars. Nothing.' },
  { id: '212', at: 'c4L2', what: 'Cor. 4, lot 2 and cor. 1, lot 3', post: 'rod', cap: 'S4644 | C4 L2 C1 L3 | 1963', found: true, up: 0.5, note: 'Copper-coated rod in open swamp, plumb and firm.' },
  { id: '213', at: 'mc6', what: 'Meander cor. of secs. 15 and 22, and of lots 1 and 7', post: 'iron', cap: 'T17N R4W | S15 S22 | MC 1950 | S4644 C6 L7 C3', found: true, up: 0.7, note: 'Iron post of 1950 with the marks of 1963 added. Firm, in brush at the edge of the spruce. The water is now north and east of it.' },
  { id: '214', at: 'quarter', what: '1/4 cor. of secs. 15 and 22', post: 'iron', cap: '1/4 | S15 S22', found: true, up: 0.5, note: 'Iron post, brass cap, in spruce west of the lots. Firm.' },
];
const POST = { iron: '2 1/2 in. iron post, brass cap', rod: '9/16 in. copper-coated rod, 1 1/2 in. brass cap' };
const mon = (id: string): Mon => MONS.find((m) => m.id === id)!;

/** The bearing trees of the posts that had them, by the notes, and what is left of each. A link is 0.66 ft. */
interface Tree {
  id: string;
  of: string;
  species: string;
  then: number;
  b: string;
  links: number;
  marks: string;
  /** Trunk in inches now, and what was seen. Left out where there was nothing to measure. */
  now?: { trunk: number; seen: string; far?: boolean };
  gone?: string;
}
const TREES: Tree[] = [
  { id: '301', of: '201', species: 'spruce', then: 6, b: 'S 21.25 E', links: 31.5, marks: 'S4644 WC1 L2C1 BT', now: { trunk: 10, seen: 'standing dead, beetle holes, a long healed scar facing the post' } },
  { id: '302', of: '201', species: 'spruce', then: 4, b: 'S 36 W', links: 23, marks: 'X BT', gone: 'no trace' },
  { id: '303', of: '202', species: 'spruce', then: 6, b: 'N 8.25 E', links: 45, marks: 'S4644 C1 L1 BT', now: { trunk: 13, seen: 'alive, blaze healed over, seam facing the post', far: true } },
  { id: '304', of: '202', species: 'spruce', then: 6, b: 'S 54.75 E', links: 74.5, marks: 'S4644 C2 L2 BT', now: { trunk: 11, seen: 'down, tied at the root hole, scribing read on the log: L2 BT' } },
  { id: '305', of: '203', species: 'spruce', then: 6, b: 'S 47.5 E', links: 24, marks: 'S4644 C2 L3 BT', now: { trunk: 8, seen: 'rotten stump, no marks' } },
  { id: '306', of: '203', species: 'spruce', then: 4, b: 'S 61 W', links: 7, marks: 'X BT', gone: 'no trace' },
  { id: '307', of: '206', species: 'spruce', then: 8, b: 'S 48.5 E', links: 35, marks: 'S4644 C2 L6 BT', now: { trunk: 16, seen: 'alive, blaze healed over, seam facing the post', far: true } },
  { id: '308', of: '206', species: 'spruce', then: 4, b: 'N 10.75 W', links: 20.5, marks: 'X BT', gone: 'no trace' },
  { id: '309', of: '207', species: 'birch', then: 6, b: 'S 85 E', links: 63, marks: 'S4644 WCMC1 L6 BT', gone: 'no trace' },
  { id: '310', of: '207', species: 'spruce', then: 4, b: 'S 5 E', links: 34, marks: 'X BT', now: { trunk: 9, seen: 'alive, no marks seen, right place and species', far: true } },
];

// ---------------------------------------------------------------- the site, traced from the aerial photo: meters east and north of the site's origin
/** The north and east bank of the arm, from the outlet round to the lake. */
const NORTH_BANK: P[] = [
  [79.5, 77.4], [85, 72], [90, 66], [94.5, 60], [98, 53], [101.5, 48.5], [104.6, 43.5], [106.6, 38.5], [108.4, 33], [109, 25], [108.7, 15], [111, 8], [118, 3], [126, -2], [130, -10], [131.4, -18], [136, -26], [145, -31], [155, -35],
  [166, -36.5], [178, -37], [189, -41], [201, -41.6], [211, -38.5], [222, -31], [231, -23], [246, -11], [262, 1], [280, 14], [300, 22], [330, 40],
];
/** The south and west bank, from the outlet to past the section line. */
const SOUTH_BANK: P[] = [
  [68.4, 65], [71, 58], [74.5, 51], [79, 43], [84, 36], [87, 31], [88.7, 25], [88, 18], [87.4, 12], [88, 6], [89.3, 1], [92.5, -4], [97, -8.5], [100.5, -13.5], [104.8, -18], [108, -24.5], [110.5, -33], [113.5, -41.5], [117, -48], [121.5, -53.3],
  [128, -58.3], [135.5, -63.4], [143, -67.2], [152, -70], [163, -74], [175, -77.4], [185, -80.2], [192, -80.2], [198, -77.2], [205, -75.4], [213, -75], [222, -70.8], [231, -69], [240, -66], [248, -63], [258, -62], [266, -60.3], [275, -60],
  [279.4, -62], [282, -67], [284.4, -74], [287, -80.6], [291, -83], [296.5, -83.6], [302, -85.4], [307, -89.2], [312.5, -92.6], [317, -95.8], [319.8, -100],
];
/** The stream that leaves the arm: right bank and left bank, going down. */
const RIGHT_BANK: P[] = [
  [79.5, 77.4], [72, 78.4], [62, 80.2], [50, 82.4], [41, 80], [35, 74.5], [31, 70.4], [25.5, 69.4], [20, 67], [17.8, 62], [15.6, 57], [12.5, 54], [9, 52.4], [6, 55], [3.5, 58.4], [-1, 60.2], [-9, 61], [-18, 60.2], [-22.5, 61.3], [-25, 56.5],
  [-25.6, 51.8], [-30, 49], [-37, 47.4], [-45, 45.6], [-53, 44.4], [-60.5, 43.8], [-62.6, 40], [-64.4, 34.5], [-64.6, 29], [-62.4, 23], [-59, 17.4], [-57, 11], [-57.2, 4.5], [-59, -1], [-64, -5.4], [-70, -9], [-73.6, -12.6], [-77, -17.4],
  [-84, -20.4], [-92, -21.8], [-100, -23], [-103.8, -27], [-103.2, -33.5], [-104.4, -40.5], [-107.2, -47.4], [-107.8, -55], [-104.8, -62], [-102.2, -68.5], [-104.4, -75.5], [-108.6, -81.5], [-109, -89], [-107.4, -95.6], [-111.5, -99],
];
const LEFT_BANK: P[] = [
  [68.4, 65], [64.6, 70.4], [58, 73.4], [51.5, 73.6], [46.5, 70.2], [42.4, 65], [37.5, 60.8], [31, 57.4], [26, 52.6], [22, 47.4], [17, 45.2], [11.5, 45.8], [5.5, 42.8], [-0.5, 41], [-4, 43], [-7.4, 48.6], [-11, 50], [-14.8, 46.6], [-21, 43.2],
  [-29, 41], [-37, 38.8], [-45, 36], [-52, 33.6], [-53.6, 30.2], [-50, 26.4], [-47.4, 21], [-47, 14.4], [-46, 7.5], [-45, 0], [-45.2, -7.6], [-47.4, -13.6], [-50.6, -19.4], [-55, -24], [-61, -27.6], [-68, -29.6], [-77, -30.8], [-86, -30.4],
  [-92.6, -31.6], [-95, -38], [-95.8, -45.6], [-92.6, -52.6], [-90.4, -60], [-89.2, -68], [-88.6, -76], [-90.4, -82.6], [-92.6, -88.6], [-92.2, -95], [-94.6, -101],
];
/** The edge of the timber west of the arm, and north of its head. */
const TIMBER_WEST: P[] = [
  [-130, 112], [-139, 107], [-149, 101], [-157, 92], [-160.5, 81], [-168, 70.5], [-181, 61], [-189.5, 53], [-186, 44], [-178, 35], [-168, 24.5], [-160, 14], [-152, 6], [-146.4, -1], [-143.6, -8.5], [-146.4, -17], [-153, -23.4], [-164, -28],
  [-178.5, -34.4], [-195, -42.4], [-215, -52], [-235, -59.4], [-258, -65.4], [-279, -69.2], [-300, -72.4], [-329, -80], [-349, -90],
];
const TIMBER_EAST: P[] = [[74, 109], [83.5, 101.5], [92.5, 95.4], [102.5, 88.4], [107, 84]];
const TIMBER_RINGS: P[][] = [
  [...TIMBER_WEST, [-362, -100], [-374, -122], [-374, -200], [-460, -200], [-460, 200], [-130, 200]],
  [[-130, 126], [40, 126], [62, 119], ...TIMBER_EAST, [125, 66], [146, 48], [166, 32], [190, 18], [230, 12], [262, 26], [300, 60], [340, 90], [340, 200], [-130, 200]],
  [[270, -200], [272, -116], [283, -99], [296, -93], [306, -98], [322, -110], [345, -118], [345, -200]],
];

const O_LAT = 61.556889963;
const O_LON = -149.971967365;
/** Water in the lake and the stream, and the ordinary high water mark, feet NAVD 88. */
const WATER = 160.38;
const HIGH = 160.86;

export async function build(): Promise<Book> {
  const zone = ZONES.ak4;
  const site = await Site.open({ zone, lat: O_LAT, lon: O_LON, halfN: 190, halfE: 450, pixel: 1, seed: 'uss 4644' });
  const O = site.center;
  const at = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  const ring = (list: P[]): Grid[] => list.map(([e, n]) => at(e, n));
  const on = (p: Grid, above = 0): Grid3 => ({ n: p.n, e: p.e, z: site.z(p) + above });
  const root = new Rng('hourglass lake');
  const where = root.fork('where things are');
  const here = gridScale(zone, O.n, O.e);
  const mapScale = combinedScale(zone, O.n, O.e, site.z(O) + site.geoidN(here.lat, here.lon));
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  /** Ground feet between two places on the grid. */
  const g = (a: Grid, b: Grid) => dist(a, b) / FT / mapScale;
  /** The true bearing from one place to another, as the plat gives its bearings. */
  const trueAz = (a: Grid, b: Grid) => azimuth(a, b) + here.convergence;
  /** A bearing to the minute, as the plat writes them. */
  const minutes = (az: number) => bearing(Math.round(az * 60) / 60).replace(/00" ([EW])$/, ' $1');

  // ---------------------------------------------------------------- where the posts of 1963 really are
  /**
   * The figure of the plat on the ground: the borough's drawing of the lots
   * puts it here within a few meters, and the shore in the photo agrees. The
   * crew of 1963 ran its lines a minute off true and its tape a little long,
   * and set each post a few hundredths of a foot to some tenths off its line.
   */
  const anchor = { rec: [9.99, 4.98] as P, p: at(-95.65, 4.4) };
  const laid = (p: P): Grid => {
    const [x, y] = [p[0] - anchor.rec[0], p[1] - anchor.rec[1]];
    return polar(anchor.p, Math.atan2(x, y) / RAD - here.convergence + 1.1 / 60, Math.hypot(x, y) * CHAIN * FT * mapScale * 1.00032);
  };
  const posts = new Map<string, Grid>();
  {
    const r = root.fork('1963');
    for (const m of MONS) {
      const p = laid(REC[m.at]);
      const loose = m.at === 'quarter' || m.at === 'mc6' ? 0.09 : 0.055;
      posts.set(m.id, { n: p.n + r.bounded(0, loose, 2), e: p.e + r.bounded(0, loose, 2) });
    }
  }
  const capOf = (m: Mon): Grid => (m.lean ? polar(posts.get(m.id)!, m.lean.az, ft(m.lean.feet)) : posts.get(m.id)!);

  // ---------------------------------------------------------------- the crew's control
  const marks = new Map<string, Grid3>();
  const CONTROL: [string, number, number, string][] = [
    ['1', 22, -34, 'Base. 5/8 in. rebar, 6 ft long, driven through the peat, in the middle of lot 4.'],
    ['2', -132, -58, '5/8 in. rebar, 6 ft, in open swamp west of the stream.'],
    ['3', -285, -88, '5/8 in. rebar, 6 ft, in the swamp south of the timber.'],
    ['4', -352, -107, '5/8 in. rebar, 6 ft, at the west end of the swamp.'],
    ['5', -130, 90, '5/8 in. rebar, 4 ft, in the bog north of the stream.'],
    ['6', -48, 86, '5/8 in. rebar, 6 ft, in the bog north of the stream.'],
    ['7', 60, 94, '5/8 in. rebar, 4 ft, north of the head of the arm.'],
  ];
  for (const [n, e, north] of CONTROL) marks.set(n, on(at(e, north), ft(0.1)));
  // Traverse stations in the timber: hubs on the line of lot 2 and across its north end.
  for (const [n, e, north] of [['T1', -292.6, -44], ['T2', -293.4, 11], ['T3', -291.8, 65], ['T4', -243, 95.5], ['T5', -189.6, 96.4]] as [string, number, number][]) marks.set(n, on(at(e, north), ft(0.05)));

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'ak-hourglass-lake-lots',
    name: 'Hourglass Lake lots, U.S. Survey 4644',
    blurb: 'A Carlson crew looks for the posts of a 1963 federal survey in an Alaska swamp: witness corners, frost-jacked rods, bearing trees, and a lake that has moved since.',
    about: `In 1963 the federal government laid out seven lots along an arm of a lake west of Big Lake. The plat and its field notes, ${USS}, are real and in the public domain, and all that is said here of the record comes from them: distances in chains, bearings from the sun, iron posts where the ground was firm, copper-coated rods in the swamp, witness corners where a corner fell in water, and trees marked to point back to them. Lots 2, 3, 4, 5 and 7 belong to the Matanuska-Susitna Borough. The shore and the timber are drawn from an aerial photo and the ground from public lidar.

The survey in this book was never made. The crew, its September days, which posts are left, how far frost has pushed them, and every measurement and sounding are made up, and nothing here says where any real line is.

What to look at: the field files are Carlson SurvCE raw data, so each point keeps its raw lines. On the 14th the crew works by GNSS from its own base. On the 15th it carries a traverse in sets through the timber where GNSS is no good, and closes it on two GNSS points. On the 16th it measures the shore and the stream and sounds them from a canoe. On the 25th it sets two monuments, for a corner and a witness corner that are gone, by proportion between the posts that are left. The report says what is held at each corner and why, and what the lots measure to the water of today.`,
    kind: 'Federal lot retracement',
    state: 'Alaska',
    place: 'Hourglass Lake, near Big Lake, Matanuska-Susitna Borough',
    zone,
    sources: [
      `${USS}, plat and field notes, surveyed 1963, accepted 1965: Bureau of Land Management, public domain (sdms.ak.blm.gov)`,
      'Lots and their public ownership: Matanuska-Susitna Borough open data',
      'Ground: USGS 3D Elevation Program lidar',
      'Name of the lake: OpenStreetMap contributors',
      'Geoid: NGS GEOID12B',
    ],
    tour: [
      'Open 4644 0914.rw5 and tap 210: a rod that frost has pushed 2 ft out of the peat. 210G is where it goes into the ground, and that is what is held.',
      'Tap 202 in 4644 0915.rw5, then 303 and 304 beside it: a post of 1963 and what is left of its two bearing trees.',
      'Turn on the shot lines in 4644 0915.rw5 to see the traverse go through the timber.',
      'Compare the dashed line of 1963 on the drawing with the shore the crew measured on the 16th.',
    ],
  });

  const wrap = (text: string, indent = '') => {
    const words = text.split(' ');
    const out: string[] = [];
    let line = indent;
    for (const w of words) {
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
  const coords = (p: Grid) => `N ${usft(p.n)}  E ${usft(p.e)}`;
  const csv = (rows: [string, Grid | Grid3, string][]) => `${rows.map(([n, p, d]) => `${n},${usft(p.n, 3)},${usft(p.e, 3)},${'z' in p ? usft(p.z, 3) : ''},${d}`).join('\r\n')}\r\n`;
  const mean = (list: Grid3[]): Grid3 => ({ n: list.reduce((t, p) => t + p.n, 0) / list.length, e: list.reduce((t, p) => t + p.e, 0) / list.length, z: list.reduce((t, p) => t + p.z, 0) / list.length });

  // ---------------------------------------------------------------- the field days
  const geoid = 'g12bak.gsf';
  const raw = (job: Job) => toRw5(job, { system: 'USA/NAD83(2011)/Alaska Zone 4', at: on(O), geoid });
  const rover = CARLSON.brx7('BR7-31866');
  const base = CARLSON.brx7('BR7-31859');
  const timber = TIMBER_RINGS.map(ring);
  const sky = (p: Grid) => {
    if (timber.some((t) => insideRing(t, p))) return 0.7;
    const edge = Math.min(...timber.map((t) => Math.abs(project(t, p).o)));
    return edge < 6 ? 0.32 : 0.04;
  };
  const start = (o: { name: string; created: string; open: string; seed: string; note: string }) => {
    const job = new Job({ name: o.name, zone, project: '4644', created: o.created, controllerSerial: 'SV2-10427', projectHeight: site.z(O) + 8, geoidN: site.geoidN, rng: root.fork(o.seed) });
    job.at(o.open);
    job.note(o.note);
    return job;
  };
  const gnssDay = (o: { name: string; created: string; open: string; note: string; next: number; height: number; /** Meters a second: slow in a swamp. */ walk?: number }) => {
    const job = start({ ...o, seed: o.name });
    const r = root.fork(`${o.name} crew`);
    job.keyIn({ name: '1', code: 'CP', pos: marks.get('1')! });
    job.wait(r.uniform(700, 1100));
    job.startBaseRtk({ rover, base, basePoint: '1', baseHeight: ft(o.height), pole: ft(6.562), short: true });
    const crew = new Crew({ job, ground: (p) => site.z(p), mode: 'rtk', next: o.next, rng: r, marks, sky, walk: o.walk ?? 0.45, blunder: 0, endCodes: true });
    crew.standAt(marks.get('1')!);
    return { job, crew, r };
  };

  const occupied = new Map<string, StoredPoint[]>();
  const add = (name: string, p: StoredPoint) => occupied.set(name, [...(occupied.get(name) ?? []), p]);
  /** A position averaged for some seconds: the time passes before it is stored. */
  const averaged = (crew: Crew, code: string, p: Grid3, seconds: number, o: { name: string; check?: boolean; note?: string }) => {
    crew.job.wait(seconds + crew.rng.uniform(4, 15));
    return crew.shot(code, p, { name: o.name, kind: o.check ? 'check' : 'topo', epochs: seconds, note: o.note });
  };
  const observe = (crew: Crew, name: string, again = false, note?: string) => add(name, again ? averaged(crew, 'CP', marks.get(name)!, 180, { name, check: true, note }) :  crew.shot('CP', marks.get(name)!, { name, kind: 'observed', epochs: 180, note }));
  /** A found post: its cap, and for a leaning rod the place where it goes into the ground. */
  const tie = (crew: Crew, id: string, minutesLooking: number) => {
    const m = mon(id);
    crew.job.wait(crew.rng.uniform(minutesLooking * 48, minutesLooking * 72));
    const cap = { ...capOf(m), z: site.z(capOf(m)) + ft(m.up ?? 0) };
    const p = averaged(crew, 'FND', cap, 60, { name: id, note: `${m.what}\n${POST[m.post]}${m.up !== undefined ? (m.up >= 0 ? `, ${m.up.toFixed(1)} ft above the ground` : `, ${(-m.up).toFixed(1)} ft under the moss`) : ''}\nCap: ${m.cap}\n${m.note}` });
    if (m.lean) {
      add(id, averaged(crew, 'FND', on(posts.get(id)!), 60, { name: `${id}G`, note: `${id} where the rod goes into the ground, ${m.lean.feet.toFixed(2)} ft from under its cap. Held for the corner.` }));
    } else add(id, p);
  };
  const again = (crew: Crew, id: string) => {
    const m = mon(id);
    add(id, averaged(crew, 'FND', m.lean ? on(posts.get(id)!) : { ...posts.get(id)!, z: site.z(posts.get(id)!) + ft(m.up ?? 0) }, 60, { name: m.lean ? `${id}G` : id, check: true }));
  };
  const search = new Map<string, Grid>();
  const lookFor = (crew: Crew, id: string) => {
    const m = mon(id);
    crew.job.wait(crew.rng.uniform(1300, 1900));
    averaged(crew, 'SNF', on(search.get(id)!), 10, { name: `X${id}`, note: `Searched, not found: ${m.what}\n${m.note}` });
  };

  // ============================================================ 9/14: base, control, and the posts in the open
  {
    const { job, crew, r } = gnssDay({
      name: '4644 0914', created: '2026-09-14T08:12:40', open: '2026-09-14T08:40:00', next: 1000, height: 5.31,
      note: 'Crew of two. Fog on the lake until ten, then clear, 48 F.\nPoint 1 set 9/10. Its position is from six hours of static that day, worked out to the CORS stations.\nLooking for the posts of U.S. Survey 4644 that stand in the open. Record distances are chains: 1 chain is 66 ft, 1 link is 0.66 ft.',
    });
    tie(crew, '213', 16);
    crew.job.wait(400);
    tie(crew, '210', 25);
    // Two posts found: the plat is laid on them, and every other corner computed.
    const [a, b] = [occupied.get('210')![0], occupied.get('213')![0]];
    const [ra, rb] = [REC.c4L4, REC.mc6];
    const turn = azimuth(a, b) - Math.atan2(rb[0] - ra[0], rb[1] - ra[1]) / RAD;
    const scale = dist(a, b) / Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
    const byTwo = (p: P): Grid => polar(a, Math.atan2(p[0] - ra[0], p[1] - ra[1]) / RAD + turn, Math.hypot(p[0] - ra[0], p[1] - ra[1]) * scale);
    for (const m of MONS) search.set(m.id, byTwo(REC[m.at]));
    job.wait(r.uniform(1100, 1500));
    job.note(`Laid the plat on 210G and 213 and computed the rest: 4644 SEARCH.csv. Between them 14.06 chains of record, 927.96 ft. Measured ${g(a, b).toFixed(2)} ft.`);
    book.add('2026-09-14', '4644 SEARCH.csv', csv([
      ...MONS.map((m): [string, Grid, string] => [String(Number(m.id) - 100), search.get(m.id)!, `CALC ${m.what.toUpperCase()}`]),
      ['115', byTwo(REC.c1L2), 'CALC COR. 1, LOT 2, NEVER SET, SWAMP'],
      ['116', byTwo(REC.c4L3), 'CALC COR. 4, LOT 3 AND COR. 1, LOT 4, NEVER SET, IN THE STREAM'],
      ['117', byTwo(REC.mc4L5), 'CALC MEANDER COR. 4, LOT 5, NEVER SET, ICE'],
      ['118', byTwo(REC.mc5L5), 'CALC MEANDER COR. 5, LOT 5, NEVER SET, ICE'],
    ]));
    tie(crew, '209', 14);
    tie(crew, '208', 5);
    lookFor(crew, '211');
    job.wait(r.uniform(900, 1300));
    job.wait(1900);
    job.note('Lunch. Over the stream by canoe.');
    observe(crew, '2');
    tie(crew, '212', 11);
    observe(crew, '3');
    observe(crew, '4');
    observe(crew, '5', false, 'Clear to 6. The traverse through the timber will close on these two.');
    observe(crew, '6');
    tie(crew, '204', 14);
    lookFor(crew, '205');
    observe(crew, '7');
    job.wait(300);
    job.note('201, 202, 203, 206, 207 and 214 are in timber, for the total station tomorrow.');
    job.wait(400);
    book.add('2026-09-14', `${job.opts.name}.rw5`, raw(job));
  }

  // ============================================================ 9/15: the timber
  const first = (name: string): Grid3 => occupied.get(name)![0];
  const side = new Map<string, { from: string; p: StoredPoint }>();
  const looks: { from: string; to: string; off: number }[] = [];
  const TRAVERSE = ['3', 'T1', 'T2', 'T3', 'T4', 'T5', '5T', '6T'];
  marks.set('5T', marks.get('5')!);
  marks.set('6T', marks.get('6')!);
  let turned!: { raw: Map<string, Grid3> };
  {
    const job = start({
      name: '4644 0915', created: '2026-09-15T07:51:15', open: '2026-09-15T08:20:00', seed: '4644 0915',
      note: 'Crew of two. Total station in the timber. Overcast, calm, 45 F.\nCoordinates of 1 to 7 are from yesterday. Traverse 3 to T5 up the west line of lot 2 and across its north end, two sets at each station, closing on 5 and 6 as 5T and 6T.',
    });
    const r = root.fork('4644 0915 crew');
    for (const n of ['3', '4', '5', '6', '7']) job.keyIn({ name: n, code: 'CP', pos: first(n) });
    job.wait(1500);
    job.connect(CARLSON.crx2('CX2-20938'), { pressure: 1006, temperature: 7 });
    const tripod: Target = { name: 'Tripod', prism: 'SSeriesTraversePrism', constant: 0, height: ft(5.24) };
    const rod = (feet: number): Target => ({ name: 'Rod', prism: 'VXSSeriesMultiTrack', constant: 0, height: ft(feet) });
    let last = '';
    /** Where a tripod really stands over a mark, and how well its height was taped. */
    const centered = (name: string): Grid3 => {
      const p = marks.get(name)!;
      return { n: p.n + r.normal(0, 0.0014), e: p.e + r.normal(0, 0.0014), z: p.z + r.normal(0, 0.0018) };
    };
    const occupy = (station: string, backsight: string) => {
      job.wait(last ? r.uniform(700, 1000) + dist(marks.get(last)!, marks.get(station)!) * 1.4 : 300);
      last = station;
      job.stationSetup({ station, backsight, hi: ft(Number(r.uniform(4.7, 5.5).toFixed(2))), target: { ...tripod, height: ft(Number(r.uniform(4.9, 5.7).toFixed(2))) }, truth: { station: centered(station), backsight: centered(backsight) } });
      job.wait(r.uniform(50, 110));
    };
    const ahead = (backsight: string, name: string) => {
      const target = { ...tripod, height: ft(Number(r.uniform(4.9, 5.7).toFixed(2))) };
      job.turnSets({ backsight: { target, truth: centered(backsight) }, to: [{ name, code: 'CP', pos: centered(name), target }], sets: 2 });
      job.wait(r.uniform(60, 120));
    };
    const shoot = (id: string, lookingFor: number, height = 6.5) => {
      const m = mon(id);
      job.wait(r.uniform(lookingFor * 48, lookingFor * 72));
      const p = posts.get(id)!;
      side.set(id, { from: last, p: job.ts({ name: id, code: 'FND', pos: { ...p, z: site.z(p) + ft(m.up!) }, target: rod(height), note: `${m.what}\n${POST[m.post]}, ${m.up! >= 0 ? `${m.up!.toFixed(1)} ft above the ground` : `${(-m.up!).toFixed(1)} ft under the moss`}\nCap: ${m.cap}\n${m.note}` }) });
      for (const t of TREES.filter((x) => x.of === id && x.now)) {
        const now = t.now!;
        const reach = t.links * 0.01 * CHAIN * FT;
        const center = polar(p, B(t.b) - here.convergence + where.normal(0, 0.5), reach + where.normal(0, 0.03));
        // From the line, with no prism, to the near face. Otherwise the rod is held beside the trunk at its center.
        const spot = now.far ? polar(center, azimuth(center, marks.get(last)!), ft(now.trunk / 24)) : center;
        job.wait(r.uniform(120, 260));
        side.set(t.id, { from: last, p: job.ts({ name: t.id, code: 'BRT', pos: on(spot, now.far ? ft(3.6) : 0), target: now.far ? DR : rod(height), note: `Bearing tree of ${id}. Then: ${t.species} ${t.then} in., ${t.marks}\nNow: ${now.trunk} in., ${now.seen}${now.far ? '\nNear face, no prism, from the line' : ''}` }) });
      }
    };
    const checkOn = (name: string) => {
      job.wait(r.uniform(90, 200));
      const p = job.ts({ name, code: 'CP', pos: marks.get(name)!, target: rod(6.5), classification: 'Check' });
      looks.push({ from: last, to: name, off: dist(p, job.points.get(name)!) });
    };
    occupy('4', '3');
    shoot('214', 12);
    occupy('3', '4');
    ahead('4', 'T1');
    shoot('201', 9);
    occupy('T1', '3');
    ahead('3', 'T2');
    const lineTree = (n: number, off: number, name: string, note: string) => {
      const [a, b] = [posts.get('201')!, posts.get('202')!];
      const p = polar(polar(a, azimuth(a, b), n), azimuth(a, b) + 90, off);
      job.wait(r.uniform(60, 140));
      job.ts({ name, code: 'LTR', pos: on(p), target: rod(6.5), note });
    };
    lineTree(40, 0.42, '1201', 'Spruce 9 in., old blaze healed on two sides, a foot east of the line');
    occupy('T2', 'T1');
    ahead('T1', 'T3');
    lineTree(96, -0.55, '1202', 'Spruce 11 in., old blaze healed on two sides, west of the line');
    occupy('T3', 'T2');
    ahead('T2', 'T4');
    lineTree(141, 0.2, '1203', 'Spruce 8 in., dead, old blaze on the south side');
    shoot('202', 13, 8);
    occupy('T4', 'T3');
    ahead('T3', 'T5');
    occupy('T5', 'T4');
    ahead('T4', '5T');
    shoot('203', 17);
    job.wait(2100);
    occupy('5T', 'T5');
    ahead('T5', '6T');
    job.note('5T and 6T are 5 and 6 as the traverse brings them.');
    turned = { raw: new Map(TRAVERSE.map((n) => [n, { ...job.points.get(n)! }])) };
    job.wait(1200);
    occupy('7', '6');
    checkOn('5');
    shoot('206', 10, 8);
    shoot('207', 6);
    job.wait(300);
    job.note('Trees of 302, 306, 308 and 309 looked for at their record bearings and distances: no trace.');
    job.wait(500);
    book.add('2026-09-15', `${job.opts.name}.rw5`, raw(job));
  }

  // ============================================================ 9/16: the water
  const northBank = ring(NORTH_BANK);
  const southBank = ring(SOUTH_BANK);
  const rightBank = ring(RIGHT_BANK);
  const leftBank = ring(LEFT_BANK);
  const measured = new Map<string, StoredPoint[]>();
  const soundings: { p: StoredPoint; depth: number }[] = [];
  let level = 0;
  {
    const { job, crew, r } = gnssDay({
      name: '4644 0916', created: '2026-09-16T08:05:22', open: '2026-09-16T08:30:00', next: 2000, height: 5.46,
      note: 'Crew of two. The shore, the stream and the edge of the timber. Light rain until eleven, 47 F.\nSecond occupations of everything tied on the 14th first.',
    });
    for (const id of ['210', '209', '208', '213']) again(crew, id);
    const line = (key: string, code: string, pts: Line, z: () => number, spacing: number, note: string, fuzz = 0.1) => {
      const from = crew.taken.length;
      crew.standAt(pts[0]);
      job.wait(r.uniform(120, 300));
      crew.line({ code, line: pts, z, spacing, fuzz, note, bend: 26 });
      measured.set(key, crew.taken.slice(from));
    };
    const high = () => ft(HIGH + where.normal(0, 0.05));
    const water = () => ft(WATER + where.normal(0, 0.02));
    job.wait(600);
    level = averaged(crew, 'WSE', { ...at(289, -79), z: ft(WATER) }, 10, { name: crew.name(), note: 'Water in the lake, still, at 10 in the morning' }).z;
    // From past the section line, west along the south shore of the arm to its head.
    line('south', 'OHW', [...southBank].reverse(), high, 8, 'Ordinary high water of the lake: foot of the cut bank, where sedge gives way to grass. Water stain on the sedge.');
    // The canoe crosses at the outlet.
    const lotLine = [posts.get('206')!, polar(posts.get('206')!, azimuth(posts.get('206')!, posts.get('207')!), 140)];
    const cross = crossings(northBank, lotLine)[0];
    if (!cross) throw new Error('The line of lots 5 and 6 does not reach the north bank');
    const upTo = [...northBank.slice(0, project(northBank, along(northBank, cross.sa + 2.5).p).i + 1), along(northBank, cross.sa + 2.5).p];
    line('north', 'OHW', upTo, high, 6, 'Ordinary high water, north side of the arm, from the outlet to the line of lots 5 and 6.');
    line('right', 'EW', rightBank, water, 9, 'Right edge of the stream, from the head of the arm down to the section line.');
    averaged(crew, 'WSE', { ...at(-101, -94), z: ft(WATER - 0.05) }, 10, { name: crew.name(), note: 'Water in the stream at the section line. Hardly any current.' });
    line('left', 'EW', [...leftBank].reverse(), water, 9, 'Left edge of the stream, going back up.');
    // Soundings, the pole run out to stand on the bottom.
    job.wait(2700);
    job.setPole(ft(11.5));
    job.note('Soundings from the canoe, pole on the bottom, run out to 11.50 ft. Soft bottom: the point sinks a tenth or two.');
    const banks = [northBank, southBank, rightBank, leftBank];
    const sound = (p: Grid, deepest: number) => {
      const off = Math.min(...banks.map((b) => Math.abs(project(b, p).o)));
      const depth = Math.max(0.6, deepest * (1 - Math.exp(-off / 2.6)) + where.normal(0, 0.18));
      job.wait(r.uniform(8, 30));
      const s = crew.shot('SND', { ...p, z: ft(WATER - depth) }, { note: `${depth.toFixed(1)} ft of water on the pole` });
      soundings.push({ p: s, depth: (level - s.z) / FT });
    };
    const ARM = ring([[74, 71], [83, 58], [92, 44], [98.5, 30], [98, 15], [100, 3], [109, -10], [119, -22], [126, -36], [139, -48], [156, -54], [176, -58], [196, -60], [216, -57], [236, -51], [256, -47], [274, -48], [292, -62], [304, -74]]);
    const STREAM = ring([[66, 75.5], [52, 78], [42, 73], [34, 66], [25, 60], [18, 52], [8, 49], [-3, 52], [-14, 55], [-24, 47.5], [-38, 43], [-54, 38.5], [-59, 31], [-55, 22], [-52, 11], [-51.4, 1], [-53, -9], [-61, -18], [-73, -23], [-87, -26], [-98.4, -29], [-99.6, -40], [-101.4, -51], [-97.4, -62], [-95.6, -73], [-99, -83], [-100.4, -93]]);
    const [down, up] = [lengthOf(STREAM), lengthOf(ARM)];
    for (let s = down - 3; s > 2; s -= r.uniform(10, 14)) sound(along(STREAM, s).p, 4.1 + 1.7 * (1 - s / down));
    for (let s = 2; s < up; s += r.uniform(11, 15)) {
      const a = along(ARM, s);
      const deep = 6 + 1.6 * (s / up);
      sound(a.p, deep);
      sound(polar(a.p, a.az + 90, r.uniform(4, 5.5)), deep);
    }
    job.setPole(ft(6.562));
    job.wait(900);
    const ground = (p: Grid) => site.z(p);
    const edge = (key: string, pts: Line, note: string) => {
      const from = crew.taken.length;
      crew.standAt(pts[0]);
      crew.line({ code: 'WDS', line: pts, z: ground, spacing: 15, fuzz: 0.5, note, bend: 30 });
      measured.set(key, crew.taken.slice(from));
    };
    edge('timber east', ring(TIMBER_EAST), 'Edge of the timber in the north-east corner of lot 5.');
    observe(crew, '7', true);
    again(crew, '204');
    observe(crew, '6', true);
    observe(crew, '5', true);
    edge('timber west', ring(TIMBER_WEST), 'Edge of the timber, black spruce, from the north line of the lots round to the swamp on the south.');
    observe(crew, '4', true);
    observe(crew, '3', true);
    again(crew, '212');
    observe(crew, '2', true);
    job.wait(500);
    book.add('2026-09-16', `${job.opts.name}.rw5`, raw(job));
  }

  // ---------------------------------------------------------------- the office: control, the traverse, the posts
  const control = new Map<string, Grid3>([['1', marks.get('1')!]]);
  for (const n of ['2', '3', '4', '5', '6', '7']) control.set(n, mean(occupied.get(n)!));
  const T = (() => {
    const pts = TRAVERSE.map((n) => turned.raw.get(n)!);
    const legs = pts.slice(1).map((p, i) => ({ az: azimuth(pts[i], p), d: dist(pts[i], p) }));
    // The job started on the first day's coordinates: the start is moved to the means.
    const swing = angleDiff(azimuth(control.get('4')!, control.get('3')!), azimuth(first('4'), first('3')));
    const known = azimuth(control.get('5')!, control.get('6')!);
    const stations = legs.length;
    const w = angleDiff(legs[stations - 1].az + swing, known);
    const run = legs.slice(0, -1).map((l, i) => ({ az: l.az + swing - (w * (i + 1)) / stations, d: l.d }));
    const open = [control.get('3')! as Grid];
    for (const l of run) open.push(polar(open[open.length - 1], l.az, l.d));
    const end = control.get('5')!;
    const miss = { n: end.n - open[open.length - 1].n, e: end.e - open[open.length - 1].e };
    const total = run.reduce((t, l) => t + l.d, 0);
    let s = 0;
    const adjusted = new Map<string, Grid3>();
    open.forEach((p, i) => {
      if (i) s += run[i - 1].d;
      adjusted.set(TRAVERSE[i], { n: p.n + (miss.n * s) / total, e: p.e + (miss.e * s) / total, z: pts[i].z });
    });
    return { w, miss: Math.hypot(miss.n, miss.e), total, adjusted, swing, stations, rise: (pts[6].z - end.z) / FT };
  })();
  /** A shot from a traverse station or a control point, carried to where the adjustment puts the station. */
  const place = (id: string): Grid3 => {
    const s = side.get(id)!;
    const k = TRAVERSE.indexOf(s.from);
    if (k > 0) {
      const from = turned.raw.get(s.from)!;
      const p = polar(T.adjusted.get(s.from)!, azimuth(from, s.p) + T.swing - (T.w * (k + 0.5)) / T.stations, dist(from, s.p));
      return { ...p, z: s.p.z };
    }
    const [then, now] = [first(s.from), control.get(s.from)!];
    return { n: s.p.n + now.n - then.n, e: s.p.e + now.e - then.e, z: s.p.z };
  };
  const held = new Map<string, Grid3>();
  for (const m of MONS) if (m.found) held.set(m.id, side.has(m.id) ? place(m.id) : mean(occupied.get(m.id)!));
  const H = (id: string) => held.get(id)!;

  // The figure of 1963 on the posts found, by least squares: how it is turned and how long its chain was.
  const FIT = (() => {
    const list = MONS.filter((m) => m.found);
    const from = list.map((m) => ({ e: REC[m.at][0], n: REC[m.at][1] }));
    const to = list.map((m) => H(m.id) as Grid);
    const c = (l: Grid[]): Grid => ({ e: l.reduce((t, p) => t + p.e, 0) / l.length, n: l.reduce((t, p) => t + p.n, 0) / l.length });
    const [cf, ct] = [c(from), c(to)];
    let [cross, dot, len] = [0, 0, 0];
    from.forEach((p, i) => {
      const [a, b] = [{ e: p.e - cf.e, n: p.n - cf.n }, { e: to[i].e - ct.e, n: to[i].n - ct.n }];
      cross += a.e * b.n - a.n * b.e;
      dot += a.e * b.e + a.n * b.n;
      len += a.e * a.e + a.n * a.n;
    });
    const turn = Math.atan2(cross, dot);
    const scale = Math.hypot(cross, dot) / len;
    const put = ([x, y]: P): Grid => {
      const [e, n] = [(x - cf.e) * scale, (y - cf.n) * scale];
      return { e: ct.e + e * Math.cos(turn) - n * Math.sin(turn), n: ct.n + e * Math.sin(turn) + n * Math.cos(turn) };
    };
    return { put, turn: -turn / RAD + here.convergence, chain: scale / FT / mapScale };
  })();
  const off = (id: string) => ({ d: g(FIT.put(REC[mon(id).at]), H(id)), az: trueAz(FIT.put(REC[mon(id).at]), H(id)) });

  /** Single proportion along a straight line between two posts. */
  const proportion = (a: Grid, b: Grid, part: number): Grid => ({ n: a.n + (b.n - a.n) * part, e: a.e + (b.e - a.e) * part });
  const lost205 = proportion(H('204'), H('206'), 0.5);
  const stream116 = proportion(H('212'), H('210'), 0.5);
  const lost211 = proportion(H('212'), H('210'), 5.8 / 10);
  // Corner 1 of lot 2 was never set: from its witness corner, by the record course on the bearings of the line it is on.
  const corner115 = (() => {
    const back = wrap360(azimuth(H('202'), H('201')));
    return polar(H('201'), back, (1.45 * CHAIN * FT * mapScale * dist(H('201'), H('202'))) / (8.51 * CHAIN * FT * mapScale));
  })();
  const onSection = project([H('214'), H('212')], corner115).o / FT;

  // The water of today and the lots to it.
  const south = measured.get('south')!;
  const north = measured.get('north')!;
  const meet = (bank: Grid[], a: Grid, b: Grid, name: string) => {
    const x = crossings(bank, [a, polar(b, azimuth(a, b), 80)])[0];
    if (!x) throw new Error(`${name} does not reach the water`);
    return x;
  };
  const at57 = meet(south, H('209'), H('208'), 'The line of lots 5 and 7');
  const at56 = meet(north, H('206'), H('207'), 'The line of lots 5 and 6');
  const atSection = meet(south, H('209'), H('213'), 'The section line');
  const upTo = (bank: Grid[], a: number, b: number): Grid[] => {
    const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
    let s = 0;
    const out: Grid[] = [along(bank, lo).p];
    bank.forEach((p, i) => {
      if (i) s += dist(bank[i - 1], p);
      if (s > lo && s < hi) out.push({ n: p.n, e: p.e });
    });
    out.push(along(bank, hi).p);
    return a > b ? out.reverse() : out;
  };
  const c205 = (): Grid => lost205;
  const LOTS: Record<string, Grid[]> = {
    '2': [corner115, H('202'), H('203'), H('212')],
    '3': [H('212'), H('203'), H('204'), stream116],
    '4': [stream116, H('204'), c205(), H('210')],
    '5': [H('210'), c205(), H('206'), ...upTo(north, at56.sa, 0), ...upTo(south, lengthOf(south), at57.sa), H('209')],
    '7': [H('209'), ...upTo(south, at57.sa, atSection.sa), H('213')],
  };
  const acres = (lot: Grid[]) => Math.abs(areaOf(lot)) / FT / FT / mapScale / mapScale / 43560;
  const meanderNow = MEANDER.map(FIT.put);

  // ============================================================ 9/25: two monuments
  const SET_DAY = '2026-09-25';
  const NEW: { id: string; want: Grid; what: string; cap: string; from: string }[] = [
    { id: '205', want: lost205, what: 'Cor. 3, lot 4 and cor. 2, lot 5', cap: 'S4644 | L1 | C3 L4 C2 L5 | 2026', from: 'halfway between 204 and 206, by single proportion: 5.00 and 5.00 chains of record' },
    { id: '211', want: lost211, what: 'Witness corner to cor. 4, lot 3 and cor. 1, lot 4', cap: 'S4644 | C4 L3 C1 L4 | WC 2026, arrow W', from: 'on the line of 212 and 210, 5.80 of their 10.00 chains of record from 212. The corner itself is in the edge of the stream, 0.80 chain west' },
  ];
  const stored = new Map<string, StoredPoint>();
  const second = new Map<string, StoredPoint>();
  {
    const { job, crew, r } = gnssDay({
      name: '4644 0925', created: '2026-09-25T09:02:18', open: '2026-09-25T09:30:00', next: 3000, height: 5.38,
      note: 'Crew of two. Clear, ice on the puddles, 31 F at nine.\nTwo monuments to set, for 205 and 211, at the places in 4644 FOUND AND HELD.txt.\nEach is a 3/4 in. aluminum rod in 3 ft sections, driven to refusal, with a 2 1/2 in. aluminum cap. License number left out here.',
    });
    crew.standAt(marks.get('2')!);
    const set = (id: string, depth: string) => {
      const x = NEW.find((n) => n.id === id)!;
      const spot = { n: x.want.n + where.normal(0, 0.004), e: x.want.e + where.normal(0, 0.004) };
      marks.set(id, on(spot, ft(0.4)));
      job.wait(r.uniform(2400, 3200));
      stored.set(id, averaged(crew, 'SET', marks.get(id)!, 180, { name: id, note: `${x.what}\n3/4 in. aluminum rod, ${depth}, 2 1/2 in. aluminum cap, 0.4 ft above the peat\nCap: ${x.cap}\nPlaced ${x.from}` }));
    };
    observe(crew, '7', true);
    set('205', '15 ft to refusal');
    observe(crew, '2', true);
    set('211', '18 ft to refusal');
    job.wait(r.uniform(1500, 2400));
    again(crew, '210');
    job.wait(900);
    for (const id of ['205', '211'] as const) second.set(id, averaged(crew, 'SET', marks.get(id)!, 180, { name: id, check: true }));
    job.wait(400);
    job.note('Base mark 1 and marks 2 to 7 left in the ground. Hubs in the timber pulled.');
    job.wait(300);
    book.add(SET_DAY, `${job.opts.name}.rw5`, raw(job));
  }

  // ---------------------------------------------------------------- what the office files
  book.add('2026-09-18', '4644 CONTROL.csv', csv([
    ...CONTROL.map(([n]): [string, Grid3, string] => [n, control.get(n)!, 'CP']),
    ...['T1', 'T2', 'T3', 'T4', 'T5'].map((n): [string, Grid3, string] => [n, T.adjusted.get(n)!, 'CP HUB']),
  ]));
  {
    const spread = (list: Grid3[]) => Math.max(...list.map((p) => dist(p, mean(list)))) / FT;
    const pair = (a: string, b: string, chains: number, bearingOf: string) => {
      const [m, rec] = [g(H(a), H(b)), chains * CHAIN];
      return `  ${a} to ${b}   ${chains.toFixed(2).padStart(5)} ch ${rec.toFixed(2).padStart(8)} ft   ${bearingOf.padEnd(13)}  ${m.toFixed(2).padStart(8)} ft   ${minutes(trueAz(H(a), H(b))).padEnd(14)} ${signed(m - rec)}`;
    };
    const deepest = [...soundings].sort((a, b) => b.depth - a.depth)[0];
    const inStream = soundings.filter((s) => s.p.e - O.e < 70);
    const strip = (() => {
      // Dry land between the last course of the meanders and the water, east of 213.
      const x = LOTS['7'];
      return acres(x) - ACRES['7'];
    })();
    const treeRow = (t: Tree) => {
      const rec = `${t.b.replace(/(\d+)\.25/, "$1°15'").replace(/(\d+)\.5 /, "$1°30' ").replace(/(\d+)\.75/, "$1°45'").replace(/^([NS]) (\d+) /, '$1 $2° ')} ${(t.links * 0.66).toFixed(1)} ft`;
      if (!t.now) return `  ${t.id}  ${t.of}  ${`${t.species} ${t.then} in.`.padEnd(13)} ${rec.padEnd(22)} ${t.gone}`;
      const p = place(t.id);
      const d = g(H(t.of), p) + (t.now.far ? t.now.trunk / 24 : 0);
      return `  ${t.id}  ${t.of}  ${`${t.species} ${t.then} in.`.padEnd(13)} ${rec.padEnd(22)} ${`${minutes(Math.round(trueAz(H(t.of), p) * 4) / 4)} ${d.toFixed(1)} ft`.padEnd(22)} ${t.now.trunk} in., ${t.now.seen}`;
    };
    const text = [
      'LOTS 2, 3, 4, 5 AND 7, U.S. SURVEY 4644: WHAT WAS FOUND, WHAT IS HELD, AND WHY',
      SIMULATED,
      '',
      wrap(`Coordinates are Alaska State Plane, Zone 4, NAD 83 (2011) epoch 2010.00, US survey feet. Distances below are on the ground: grid divided by ${mapScale.toFixed(8)}. Bearings are true, as the plat's are: grid plus ${(here.convergence * 60).toFixed(1)} minutes. Record distances are in chains of 66 ft.`),
      '',
      'CONTROL',
      wrap('Point 1 is from six hours of static on 9/10. The others are the mean of two occupations of three minutes from it, on 9/14 and 9/16:', '  '),
      ...CONTROL.map(([n]) => `  ${n}   ${coords(control.get(n)!)}  elev ${usft(control.get(n)!.z)}${n === '1' ? '   held' : `   ${spread(occupied.get(n)!.slice(0, 2)).toFixed(2)} ft from their mean`}`),
      wrap(`The traverse through the timber runs from 3, sighting 4, by T1 to T5 to 5 and 6: ${(T.total / FT / mapScale).toFixed(0)} ft in six legs, two sets at each station. It closed ${Math.abs(T.w * 3600).toFixed(0)}" in angle over ${T.stations} stations and ${usft(T.miss)} ft in position after the angles were balanced, 1 in ${(Math.round(T.total / T.miss / 1000) * 1000).toLocaleString('en-US')}. Adjusted by the compass rule. Elevations closed ${Math.abs(T.rise).toFixed(2)} ft. From 7, sighting 6, the look at 5 was off ${usft(looks[0].off)} ft.`, '  '),
      '',
      'THE POSTS',
      ...MONS.map((m) => `  ${m.id}  ${m.what.padEnd(52)} ${m.found ? `${POST[m.post].replace(/ in\. brass cap/, ' in. cap')}` : 'NOT FOUND'}`),
      wrap(`Twelve of fourteen are still there after 63 years. Each iron post stands firm. Four of the rods in the swamp do not: frost has lifted them, and three lean. A leaning rod was tied twice, at its cap and where it goes into the ground (the G points), and the ground is held, since the cap of 210 is a foot from there. 209 has lost its cap. It is held because it stands in line and at the distances of the notes from 208, 210 and 213.`, '  '),
      '',
      'THE NOTES OF 1963 AGAINST TODAY',
      `  ${''.padEnd(12)}${'record'.padEnd(37)}${'measured'.padEnd(29)}diff.`,
      pair('201', '202', 8.51, "N 0°07' W"),
      pair('202', '203', 5, "N 89°56' E"),
      pair('203', '204', 5, "N 89°56' E"),
      pair('204', '206', 10, "N 89°56' E"),
      pair('206', '207', 0.53, "S 0°07' E"),
      pair('214', '212', 10.32, "S 89°54' E"),
      pair('212', '210', 10, "S 89°54' E"),
      pair('210', '209', 5, "S 89°54' E"),
      pair('209', '208', 0.34, "N 0°07' W"),
      pair('209', '213', 9.06, "S 89°54' E"),
      pair('212', '203', 9.98, "N 0°07' W"),
      wrap(`The figure of the plat laid on the twelve posts by least squares is turned ${Math.abs(FIT.turn * 60).toFixed(1)} minutes ${FIT.turn >= 0 ? 'clockwise' : 'counterclockwise'} of its own bearings, and its chain comes out ${FIT.chain.toFixed(3)} ft. No post is more than ${Math.max(...[...held.keys()].map((id) => off(id).d)).toFixed(2)} ft from its place in it.`, '  '),
      '',
      'THE CORNERS THAT ARE NOT AT A POST',
      wrap(`Corner 1 of lot 2 was never set: the notes say swamp, and it still is. It is held at the end of the line from 202 through its witness corner 201, 1.45 chains on. That is ${Math.abs(onSection).toFixed(2)} ft ${onSection > 0 ? 'south' : 'north'} of the straight line from the quarter corner to 212.`, '  '),
      `    115  ${coords(corner115)}`,
      wrap('205, corner 3 of lot 4 and 2 of lot 5, is gone with its rod. Its two bearing trees were small spruce in the swamp and nothing is left of them. Set by single proportion between 204 and 206.', '  '),
      `    205  ${coords(lost205)}`,
      wrap('Corner 4 of lot 3 and 1 of lot 4 fell in the stream in 1963 and still does, at its left edge. Its witness corner, 211, is gone. Both are placed on the line of 212 and 210 by single proportion, and the witness corner is set again on the bank.', '  '),
      `    116  ${coords(stream116)}   not set`,
      `    211  ${coords(lost211)}`,
      '',
      'BEARING TREES',
      `  tree of   1963          record                 measured               now`,
      ...TREES.map(treeRow),
      '',
      'THE WATER',
      wrap(`Ordinary high water of the lake was followed where the bank breaks and sedge gives way to grass, about ${(HIGH - WATER).toFixed(1)} ft above the water of 9/16, which stood at ${usft(level)}. A meander line is not a boundary: the lots go to the water. Lots 5 and 7 are taken to the shore of today, along their side lines carried on straight.`, '  '),
      wrap(`The line of lots 5 and 6 meets the shore ${g(H('206'), at56.p).toFixed(1)} ft from 206, by the notes 209.9. The line of lots 5 and 7 meets it ${g(H('209'), at57.p).toFixed(1)} ft from 209, by the notes 240.9. The meander corner on the section line, 213, stood at the shore in 1950 and 1963. The water is now ${g(H('213'), atSection.p).toFixed(0)} ft east of it along the section line. Whether that is new land or a course the old crew cut short, the measurements do not say.`, '  '),
      `    lot    1963      to the water of today`,
      ...Object.keys(LOTS).map((k) => `     ${k}    ${ACRES[k].toFixed(2)} ac.   ${acres(LOTS[k]).toFixed(2)} ac.  ${signed(acres(LOTS[k]) - ACRES[k])}`),
      wrap(`Lots 2, 3 and 4 are to their lines, with the stream in them. Lot 7 is ${Math.abs(strip).toFixed(2)} acre ${strip >= 0 ? 'more' : 'less'} than on the plat, most of it east of 213.`, '  '),
      '',
      'SOUNDINGS',
      wrap(`${soundings.length} soundings with the pole on the bottom. Deepest in the arm: ${deepest.depth.toFixed(1)} ft at ${deepest.p.name}. In the stream: ${Math.min(...inStream.map((s) => s.depth)).toFixed(1)} to ${Math.max(...inStream.map((s) => s.depth)).toFixed(1)} ft. The notes of 1963 give 6 ft at the outlet and 4 ft at the south line of the lots.`, '  '),
      '',
    ];
    book.add('2026-09-18', '4644 FOUND AND HELD.txt', crlf(text));
  }

  // ---------------------------------------------------------------- the drawing
  const FINAL_DAY = '2026-09-28';
  const DRAWING = '4644 RETRACEMENT.dxf';
  const draw = () => {
    const dxf = new Dxf().layer('LOT-LINE', 7).layer('SECTION', 6, 'PHANTOM').layer('MEANDER-1963', 30, 'DASHED').layer('HIGH-WATER', 5).layer('STREAM', 4).layer('TIMBER', 3, 'DASHED').layer('SOUNDING', 8).layer('MON-FOUND', 2).layer('MON-SET', 1).layer('BEARING-TREE', 3).layer('CONTROL', 8).layer('TEXT', 7).layer('TEXT-SMALL', 8).layer('NOTE', 7);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const upright = (az: number) => {
      const a = wrap360(90 - az);
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    const mid = (a: Grid, b: Grid): Grid => ({ n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 });
    // Lot lines.
    const lines: [Grid, Grid][] = [
      [corner115, H('201')], [H('201'), H('202')], [H('202'), H('203')], [H('203'), H('204')], [H('204'), lost205], [lost205, H('206')], [H('206'), at56.p], [H('212'), H('203')], [stream116, H('204')], [H('210'), lost205], [H('209'), at57.p],
    ];
    for (const [a, b] of lines) dxf.line('LOT-LINE', xy(a), xy(b));
    for (const [a, b] of [[H('214'), corner115], [corner115, H('212')], [H('212'), stream116], [stream116, lost211], [lost211, H('210')], [H('210'), H('209')], [H('209'), H('213')], [H('213'), atSection.p]] as [Grid, Grid][]) dxf.line('SECTION', xy(a), xy(b));
    dxf.polyline('MEANDER-1963', meanderNow.map(xy));
    dxf.polyline('HIGH-WATER', south.map(xy)).polyline('HIGH-WATER', north.map(xy));
    dxf.polyline('STREAM', measured.get('right')!.map(xy)).polyline('STREAM', measured.get('left')!.map(xy));
    dxf.polyline('TIMBER', measured.get('timber west')!.map(xy)).polyline('TIMBER', measured.get('timber east')!.map(xy));
    // Each side: record over measured, beside its middle.
    const label = (a: Grid, b: Grid, record: string, sideOf: 1 | -1, gap = 9) => {
      const az = azimuth(a, b);
      const m = mid(a, b);
      const turnTo = upright(az);
      const rows = [record, `${minutes(trueAz(a, b))} ${g(a, b).toFixed(1)}' (M)`];
      rows.forEach((t, i) => dxf.text('TEXT-SMALL', xy(polar(m, az + 90 * sideOf, ft(gap + (sideOf === 1 ? i : 1 - i) * 9))), 6, t, turnTo, 1));
    };
    label(H('202'), H('203'), "N 89°56' E 5.00 CH (R)", 1);
    label(H('203'), H('204'), "N 89°56' E 5.00 CH (R)", 1);
    label(H('204'), lost205, "N 89°56' E 5.00 CH (R)", 1);
    label(lost205, H('206'), "N 89°56' E 5.00 CH (R)", 1);
    label(corner115, H('202'), "N 0°07' W 9.96 CH (R)", 1);
    label(H('212'), H('203'), "N 0°07' W 9.98 CH (R)", 1);
    label(stream116, H('204'), "N 0°07' W 9.99 CH (R)", 1);
    label(H('210'), lost205, "N 0°07' W 10.00 CH (R)", 1);
    label(H('214'), corner115, "S 89°54' E 5.32 CH (R)", 1);
    label(corner115, H('212'), "S 89°54' E 5.00 CH (R)", 1);
    label(H('212'), stream116, "S 89°54' E 5.00 CH (R)", 1);
    label(stream116, H('210'), "S 89°54' E 5.00 CH (R)", 1);
    label(H('210'), H('209'), "S 89°54' E 5.00 CH (R)", 1);
    label(H('209'), H('213'), "S 89°54' E 9.06 CH (R)", 1);
    const lotText = (k: string, e: number, n: number) => {
      dxf.text('TEXT', xy(at(e, n)), 13, `LOT ${k}`, 0, 1).text('TEXT-SMALL', xy(at(e, n - 5)), 7, `${acres(LOTS[k]).toFixed(2)} AC.  (${ACRES[k].toFixed(2)} R)`, 0, 1);
    };
    lotText('2', -245, 10);
    lotText('3', -128, 26);
    lotText('4', -20, 0);
    lotText('5', 52, 15);
    lotText('7', 180, -87);
    dxf.text('TEXT', xy(at(196, -58)), 9, 'HOURGLASS LAKE', 0, 1).text('TEXT-SMALL', xy(at(196, -62.5)), 6, 'UNNAMED ON THE PLAT', 0, 1);
    dxf.text('TEXT-SMALL', xy(at(-320, -106)), 7, 'SECTION LINE 15 / 22', 0, 1);
    dxf.text('TEXT-SMALL', xy(at(-222, -47)), 6, 'EDGE OF TIMBER', 22, 1);
    dxf.text('TEXT-SMALL', xy(at(162, -69)), 6, 'MEANDER LINE OF 1963', -17, 1);
    dxf.text('TEXT-SMALL', xy(at(-52, 6)), 6, 'STREAM', 90, 1);
    for (const s of soundings) dxf.text('SOUNDING', xy({ n: s.p.n - ft(1.6), e: s.p.e + ft(4) }), 4, s.depth.toFixed(1));
    // Posts.
    const NOTES: Record<string, [string, number, number]> = {
      '201': ['201 FD IRON POST, WC', 8, 4], '202': ['202 FD IRON POST', -84, 8], '203': ['203 FD IRON POST', 8, -16], '204': ['204 FD ROD, LEANING', 8, -16], '206': ['206 FD IRON POST', 8, 10], '207': ['207 FD IRON POST, WCMC', 8, -6],
      '208': ['208 FD ROD, WCMC', 8, 8], '209': ['209 FD ROD, NO CAP', 8, -26], '210': ['210 FD ROD, LEANING', 8, -26], '212': ['212 FD ROD', 8, 8], '213': ['213 FD IRON POST OF 1950, MC', 8, -16], '214': ['214 FD IRON POST, 1/4 COR.', -60, 12],
    };
    for (const m of MONS) {
      const p = m.found ? H(m.id) : stored.get(m.id)!;
      const [x, y] = xy(p);
      if (m.found) dxf.circle('MON-FOUND', [x, y], 4).circle('MON-FOUND', [x, y], 1.2);
      else dxf.circle('MON-SET', [x, y], 4).circle('MON-SET', [x, y], 2.6);
      const [text, dx, dy] = NOTES[m.id] ?? (m.id === '205' ? ['205 SET ROD AND CAP', 8, -16] : ['211 SET ROD AND CAP, WC', 8, 8]);
      dxf.text('TEXT-SMALL', [x + dx, y + dy], 5.6, text);
    }
    for (const [p, text, dy] of [[corner115, 'COR. 1, LOT 2, IN SWAMP, NOT SET', -26], [stream116, 'COR. IN STREAM, NOT SET', -26]] as [Grid, string, number][]) {
      const [x, y] = xy(p);
      dxf.line('LOT-LINE', [x - 4, y - 4], [x + 4, y + 4]).line('LOT-LINE', [x - 4, y + 4], [x + 4, y - 4]);
      dxf.text('TEXT-SMALL', [x + 8, y + dy], 5.6, text);
    }
    for (const t of TREES) if (t.now) dxf.circle('BEARING-TREE', xy(place(t.id)), 2);
    for (const [n] of CONTROL) {
      const [x, y] = xy(control.get(n)!);
      dxf.polyline('CONTROL', [[x, y + 4.6], [x - 4, y - 2.3], [x + 4, y - 2.3]], true);
    }
    const notes = [
      `RETRACEMENT (MADE UP) OF LOTS 2, 3, 4, 5 AND 7, U.S. SURVEY NO. 4644, ALASKA`,
      SIMULATED.toUpperCase(),
      'NO SUCH SURVEY WAS MADE OR ORDERED. NO MONUMENT WAS SET. NOTHING HERE SAYS WHERE ANY REAL LINE, POST OR SHORE IS.',
      '',
      'SECTION 15, T. 17 N., R. 4 W., SEWARD MERIDIAN. (R) IS THE PLAT AND FIELD NOTES ACCEPTED JANUARY 19, 1965. ONE CHAIN IS 66 FEET.',
      `BEARINGS ARE TRUE, BY GNSS: ALASKA STATE PLANE, ZONE 4, NAD 83 (2011), PLUS ${(here.convergence * 60).toFixed(1)} MINUTES. DISTANCES ARE GROUND, US SURVEY FEET: GRID DIVIDED BY ${mapScale.toFixed(8)}.`,
      'RING AND DOT: POST OR ROD OF 1963 (213: 1950) FOUND AND HELD. TWO RINGS: 3/4 IN. ALUMINUM ROD AND 2 1/2 IN. CAP SET. CROSS: CORNER COMPUTED, NOT SET.',
      'A LEANING ROD IS HELD WHERE IT GOES INTO THE GROUND. 205 AND 211 ARE BY SINGLE PROPORTION BETWEEN THE POSTS ON EITHER SIDE.',
      `LOTS 5 AND 7 GO TO ORDINARY HIGH WATER AS MEASURED SEPTEMBER 16, 2026. THE DASHED LINE IS THE MEANDER LINE OF 1963. DEPTHS ARE FEET BELOW WATER AT ${usft(level)} (NAVD 88).`,
      'FIELD WORK: SEPTEMBER 14, 15, 16 AND 25, 2026. THE SURVEYOR, THE CLIENT AND THE LICENSE NUMBER ARE LEFT OUT.',
    ];
    const startAt = xy(at(-300, -140));
    for (const [i, text] of notes.entries()) if (text) dxf.text('NOTE', [startAt[0], startAt[1] - i * 17], i === 0 ? 14 : 8, text);
    return dxf.toString();
  };
  {
    const rows = NEW.map((x) => {
      const p = mean([stored.get(x.id)!, second.get(x.id)!]);
      return `  ${x.id}  ${coords(p)}   ${g(p, x.want).toFixed(2)} ft from its place   two occupations ${g(stored.get(x.id)!, second.get(x.id)!).toFixed(2)} ft apart`;
    });
    book.add(FINAL_DAY, '4644 SET.txt', crlf([
      'U.S. SURVEY 4644: WHAT WAS SET ON 9/25/2026',
      SIMULATED,
      '',
      wrap('Two monuments, each a 3/4 in. aluminum rod driven to refusal through the peat, so that frost has less to lift, with a 2 1/2 in. aluminum cap. The license number is left out here.'),
      '',
      ...NEW.flatMap((x) => [`  ${x.id}  ${x.what}`, `       cap: ${x.cap}`, wrap(`placed ${x.from}.`, '       ')]),
      '',
      ...rows,
      '',
      wrap(`The leaning rods were left as found. 209 still has no cap. The drawing, ${DRAWING}, shows the lots by the posts held, the meander line of 1963 and the shore of today.`),
      '',
    ]));
    book.add(FINAL_DAY, DRAWING, draw());
  }

  return book;
}
