// A gravel pit on Tract C of Alaska State Land Survey 84-12, near the Kings
// River off the Glenn Highway east of Sutton: older site control found and
// measured, a GNSS site calibration onto it, the tract's corners found, the
// pit and its stockpiles measured, and a limit of digging staked.
//
// The tract is real and is state land, and the state's own data shows a
// material site on it. The pit's rim, its floors, its haul road and the
// places of its stockpiles were read off an aerial photo; the ground around
// it is the USGS elevation model. The older control, what the piles are and
// how high they stand, every monument and every measurement are made up.

import { buildSurface, contours as tinContours, type BreaklineInput, type SurfaceVertex } from '../../src/surface';
import { Book, SIMULATED } from '../lib/book.ts';
import { applyCalibration, frameOf, type Frame, type SiteCalibration } from '../lib/calibration.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, ZONES, azimuth, bearing, dist, polar, type Grid, type Grid3 } from '../lib/geo.ts';
import { lookFrame } from '../lib/image.ts';
import { Job, RECEIVERS, type Attrs, type StoredPoint } from '../lib/job.ts';
import { along, insideRing, lengthOf, offset, part, project, rectangle, resample, smooth, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { Raster, breaklines, contours, smoothValues } from '../lib/terrain.ts';

/** The aerial photo the scene was read off: 1500 pixels wide, 0.4 m to the pixel. */
const PHOTO = { lat: 61.7385, lon: -148.7594, halfN: 235, halfE: 300, width: 1500 };

/** A stockpile as the photo shows it: where, how big across, and what the scene says it is. */
interface Pile {
  id: string;
  material: string;
  /** Center and half lengths, pixels of the photo. */
  at: [number, number];
  half: [number, number];
  /** Degrees its long side is turned from the photo's x axis. */
  turn: number;
  /** How high it stands, meters. */
  high: number;
  /** Built by a conveyor: a cone. Otherwise a loader's pile with a flat, rutted top. */
  cone?: boolean;
  /** A bite a loader has taken out of it: where, and how far across, pixels. */
  bite?: [number, number, number];
  /** Already in the elevation model, and still where it was. */
  old?: boolean;
}

const PILES: Pile[] = [
  { id: 'SP-1', material: 'D-1 base course', at: [770, 508], half: [72, 62], turn: 8, high: 8.4 },
  { id: 'SP-2', material: 'Pit run', at: [915, 640], half: [50, 46], turn: -12, high: 5.8 },
  { id: 'SP-3', material: 'E-1 surface course', at: [690, 752], half: [64, 44], turn: 14, high: 5.2 },
  { id: 'SP-4', material: 'Washed sand', at: [476, 728], half: [68, 58], turn: -6, high: 6.6 },
  { id: 'SP-5', material: '3/4 in. crushed', at: [1014, 866], half: [62, 58], turn: 0, high: 12.2, cone: true, bite: [974, 846, 34] },
  { id: 'SP-6', material: 'Recycled asphalt', at: [1150, 556], half: [36, 112], turn: 2, high: 4.3 },
  { id: 'SP-7', material: 'Reject sand', at: [893, 374], half: [44, 31], turn: 4, high: 0, old: true },
  { id: 'SP-8', material: 'Topsoil', at: [1028, 410], half: [22, 34], turn: -6, high: 0, old: true },
];

/** Smooth made-up roughness: a number from -1 to 1 that changes over about `size` meters. */
function roughness(seed: number, size: number): (p: Grid) => number {
  const hash = (i: number, j: number) => {
    let h = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (p) => {
    const [x, y] = [p.e / size, p.n / size];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [ease(x - i), ease(y - j)];
    return hash(i, j) * (1 - fx) * (1 - fy) + hash(i + 1, j) * fx * (1 - fy) + hash(i, j + 1) * (1 - fx) * fy + hash(i + 1, j + 1) * fx * fy;
  };
}

/** The lesser of two heights, rounded where they meet. */
const softMin = (a: number, b: number, k: number) => -k * Math.log(Math.exp(-a / k) + Math.exp(-b / k));

/**
 * The ground of the pit as it is on the day of the survey, on the grid of
 * the older site control, with the lines a crew would walk on it.
 */
export async function scene() {
  const zone = ZONES.ak4;
  const site = await Site.open({ zone, lat: PHOTO.lat + 0.0001, lon: PHOTO.lon - 0.0001, halfN: 330, halfE: 340, seed: 'ak-king-pit', pixel: 1, osm: true });
  const c = site.center;
  // The older survey's grid: a fifth of a meter off today's, turned a second and a half, and its
  // elevations a quarter meter under today's geoid model, a little more to the north.
  const frame: Frame = frameOf({
    horizontal: { originNorth: c.n, originEast: c.e, translationNorth: 0.118, translationEast: -0.171, rotation: 1.5 / 3600, scale: 1.0000041 },
    vertical: { originNorth: c.n, originEast: c.e, constant: -0.262, slopeNorth: -16e-6, slopeEast: 9e-6 },
  });
  const flat = (p: Grid3): Grid => ({ n: p.n, e: p.e });
  /** A place on the projection, on the job's grid. */
  const toJob = (p: Grid): Grid => flat(frame.fromProjection({ ...p, z: 0 }));
  const toSite = (p: Grid): Grid => flat(frame.toProjection({ ...p, z: 0 }));
  const look = lookFrame(PHOTO.lat, PHOTO.lon, PHOTO.halfN, PHOTO.halfE, PHOTO.width);
  /** A place read off the photo, by pixel. */
  const px = (x: number, y: number): Grid => {
    const w = look(x, y);
    return toJob(site.fromWgs(w.lat, w.lon));
  };
  const line = (pts: [number, number][]): Line => pts.map(([x, y]) => px(x, y));
  /** The elevation model, as the older survey would have had the elevation. */
  const lidar = (p: Grid): number => {
    const s = toSite(p);
    return frame.fromProjection({ ...s, z: site.bare(s) }).z;
  };

  const mid = px(750, 560);
  const box = { n0: mid.n - 262, n1: mid.n + 262, e0: mid.e - 262, e1: mid.e + 262 };
  const before = new Raster(box, 1, lidar);

  // ---------------------------------------------------------------- what has changed since the elevation model
  // The old deep end of the pit held water when the elevation model was flown. It has been filled
  // with strippings since, and a dozer keeps it graded.
  const fill = line([[452, 372], [520, 352], [612, 366], [640, 420], [622, 486], [540, 500], [462, 470]]);
  const fillRough = roughness(11, 9);
  // The digging has gone south and west since then: this is the ground it has taken, the rim of it
  // where the photo has the trees ending.
  const dug = line([
    [343, 468], [301, 479], [299, 600], [301, 750], [303, 900], [308, 962], [332, 975], [450, 977], [600, 975], [700, 971], [770, 963],
    [850, 951], [950, 947], [1040, 950], [1085, 936], [1090, 872], [1106, 850], [1132, 880], [1170, 925], [1196, 962],
    [1228, 962], [1219, 900], [1215, 800], [1214, 655],
    [1060, 655], [1000, 655], [940, 660], [880, 640], [760, 612], [600, 600], [505, 598], [430, 540],
  ]);
  const dugClosed = [...dug, dug[0]];
  const rimStep = 2;
  const rimZ = smoothValues(
    Array.from({ length: Math.ceil(lengthOf(dugClosed) / rimStep) + 1 }, (_, i) => before.at(along(dugClosed, i * rimStep).p)),
    3,
  );
  const wobble = roughness(23, 14);
  const steep = roughness(29, 40);
  // Two floors: the working floor, and the yard and plant six meters above it to the east.
  const floorRough = roughness(31, 12);
  const step = line([[1005, 630], [992, 700], [960, 745], [870, 735], [800, 720], [790, 762], [782, 850], [770, 966]]);
  const [low0, high0] = [px(500, 600), px(1100, 716)];
  const lower = (p: Grid) => 174.36 + 0.0048 * Math.hypot(p.n - low0.n, p.e - low0.e) + 0.11 * floorRough(p);
  const upper = (p: Grid) => 179.62 + 0.011 * Math.max(0, high0.n - p.n) + 0.07 * floorRough(p);
  // The haul road down from the yard to the working floor, and the way in from the gate.
  const way = line([[1210, 962], [1200, 915], [1180, 880], [1150, 850], [1110, 815]]);
  const haul = line([[950, 752], [870, 735], [800, 716], [760, 700], [700, 652]]);
  const ramps = [
    { line: way, z: [before.at(way[0]), upper(way[way.length - 1])], half: 5, berm: 0 },
    // Where the haul road runs out on fill, a berm on its open side keeps the trucks on it.
    { line: haul, z: [upper(haul[0]), 174.82], half: 6.5, berm: 0.95 },
  ];
  const shaped = (p: Grid): number => {
    let z = before.at(p);
    if (insideRing(fill, p)) z = Math.max(z, 170.42 + 0.16 * fillRough(p));
    if (!insideRing(dug, p)) return z;
    const rim = project(dugClosed, p);
    const d = Math.max(0, Math.abs(rim.o) + 0.9 * wobble(p));
    const run = 1.32 + 0.22 * steep(p);
    const wall = rimZ[Math.min(rimZ.length - 1, Math.round(rim.s / rimStep))] - d / run;
    const over = project(step, p);
    const t = Math.min(1, Math.max(0, 0.5 + (over.o * -1) / 7.6));
    // East of the step is the yard.
    let floor = lower(p) + (upper(p) - lower(p)) * (t * t * (3 - 2 * t));
    let z1 = Math.max(floor, wall);
    for (const r of ramps) {
      const at = project(r.line, p);
      const along1 = Math.min(1, at.s / lengthOf(r.line));
      const zr = r.z[0] + (r.z[1] - r.z[0]) * along1;
      const out = Math.max(0, Math.abs(at.o) - r.half);
      const under = z1;
      z1 = Math.min(zr + out / 1.5, Math.max(z1, zr - out / 1.5));
      // The berm: on the right going down, where the road stands more than a meter over what is beside it.
      if (r.berm && at.o > 0 && at.s > 4 && at.s < lengthOf(r.line) - 4 && zr - under > 1) z1 += r.berm * Math.max(0, 1 - Math.abs(at.o - r.half + 1.3) / 1.4);
    }
    void floor;
    return Math.min(z, z1);
  };
  const bare = new Raster(box, 0.5, shaped);

  // ---------------------------------------------------------------- the stockpiles
  const rng = new Rng('ak-king-pit scene');
  const piles = PILES.map((pile, k) => {
    const r = rng.fork(pile.id);
    const [a, b, cc] = [r.uniform(0, 6.28), r.uniform(0, 6.28), r.uniform(0, 6.28)];
    const turn = (pile.turn * Math.PI) / 180;
    const ring: Line = [];
    for (let i = 0; i < 96; i++) {
      const t = (i / 96) * 2 * Math.PI;
      const lump = pile.cone ? 1 + 0.03 * Math.sin(3 * t + a) : 1 + 0.1 * Math.sin(2 * t + a) + 0.07 * Math.sin(3 * t + b) + 0.04 * Math.sin(5 * t + cc);
      const [u, v] = [pile.half[0] * lump * Math.cos(t), pile.half[1] * lump * Math.sin(t)];
      ring.push(px(pile.at[0] + u * Math.cos(turn) - v * Math.sin(turn), pile.at[1] + u * Math.sin(turn) + v * Math.cos(turn)));
    }
    const closed = [...ring, ring[0]];
    const rough = roughness(41 + k, 5);
    const lean = roughness(61 + k, 30);
    const bite = pile.bite ? { at: px(pile.bite[0], pile.bite[1]), across: pile.bite[2] * 0.4 } : undefined;
    // The ground the pile stands on, round its toe, and the level its top was built to.
    const toeZ = smoothValues(
      Array.from({ length: Math.ceil(lengthOf(closed) / 2) + 1 }, (_, i) => bare.at(along(closed, i * 2).p)),
      2,
    );
    const footing = [...toeZ].sort((x, y) => x - y)[Math.floor(toeZ.length / 2)];
    /** How far the pile stands above its footing at a place: nothing outside its toe. */
    const rise = (p: Grid): number => {
      if (pile.old || !insideRing(ring, p)) return 0;
      const at = project(closed, p);
      const d = Math.abs(at.o);
      const toe = toeZ[Math.min(toeZ.length - 1, Math.round(at.s / 2))] - footing;
      // Gravel lies at about 34 degrees; a loader's pile is flat on top where the trucks tip.
      const side = toe + d * (0.66 + 0.04 * lean(p));
      if (pile.cone) return toe + softMin(side - toe, pile.high - toe, 0.5) * (bite ? 1 - 0.82 * Math.max(0, 1 - Math.hypot(p.n - bite.at.n, p.e - bite.at.e) / bite.across) ** 0.8 : 1);
      return softMin(side, pile.high * (1 + 0.05 * lean(p)), 0.3) + 0.14 * rough(p) * Math.min(1, d / 6);
    };
    /** How much of the pile is over the ground at a place. */
    const height = (p: Grid): number => (pile.old || !insideRing(ring, p) ? 0 : Math.max(0, footing + rise(p) - bare.at(p)));
    return { ...pile, ring, closed, height, rise, center: px(pile.at[0], pile.at[1]) };
  });
  // Truck loads tipped in rows and not yet pushed up: by the west face and along the south face.
  const loads: Grid[] = [];
  for (let y = 786; y <= 900; y += 19) for (const x of [338, 362]) loads.push(px(x + rng.uniform(-3, 3), y + rng.uniform(-3, 3)));
  for (let x = 556; x <= 740; x += 20) for (const y of [896, 920]) loads.push(px(x + rng.uniform(-3, 3), y + rng.uniform(-3, 3)));
  const load = (p: Grid) => loads.reduce((s, q) => s + Math.max(0, 1.5 - Math.hypot(p.n - q.n, p.e - q.e) * 0.62), 0);
  const surface = new Raster(box, 0.5, (p) => bare.at(p) + piles.reduce((s, pile) => s + pile.height(p), 0) + load(p));

  /** The ground on the day, on the job's grid and its elevations. */
  const ground = (p: Grid): number => (surface.holds(p, 1) ? surface.at(p) : lidar(p));

  // ---------------------------------------------------------------- the lines of the pit
  const cleared = line([
    [333, 225], [450, 221], [560, 222], [660, 224], [750, 234], [790, 280], [830, 310], [900, 330], [1000, 332], [1050, 340], [1100, 360], [1130, 385], [1165, 410], [1184, 432],
    [1210, 446], [1213, 600], [1214, 655], [1215, 800], [1219, 900], [1228, 962],
    [1196, 962], [1170, 925], [1132, 880], [1106, 850], [1090, 872], [1085, 936], [1040, 950], [950, 947], [850, 951], [770, 963], [700, 971], [600, 975], [450, 977], [332, 975],
    [308, 962], [303, 900], [301, 750], [299, 600], [301, 479], [343, 468], [338, 350],
  ]);
  const trees = [line([[560, 236], [640, 232], [745, 240], [748, 300], [700, 330], [600, 326], [556, 290]]), line([[852, 440], [944, 444], [946, 524], [850, 522]])];
  const banks = breaklines(bare, { steep: 0.42, height: 1.2, minLength: 18, inside: (p) => insideRing(cleared, p) || Math.abs(project([...cleared, cleared[0]], p).o) < 12 });
  const tidy = (l: Line) => smooth(resample(l, 3), 2);

  return { zone, site, frame, px, line, toJob, toSite, lidar, ground, before, bare, surface, piles, loads, cleared, trees, dug, fill, ramps, way, haul, step, lower, upper, crests: banks.crests.map(tidy), toes: banks.toes.map(tidy), box };
}

/** A tract corner the crew looks for, as the borough's parcel map has it. */
interface Corner {
  name: string;
  what: string;
  lat: number;
  lon: number;
  /** A corner of the tract itself, with the larger monument; the rest are lot corners on its west line. */
  primary: boolean;
  stamp: string;
  found: boolean;
  condition?: string;
}

const CORNERS: Corner[] = [
  { name: '201', what: 'SE cor. Tract C', lat: 61.736807, lon: -148.755742, primary: true, stamp: 'TR C SE 1984', found: true },
  { name: '202', what: 'SW cor. Tract C', lat: 61.736783, lon: -148.763387, primary: true, stamp: 'TR C SW 1984', found: true },
  { name: '203', what: 'Cor. Tract A and Lot 17 Blk 1, on W line Tract C', lat: 61.738289, lon: -148.76338, primary: false, stamp: 'TR A L17 B1', found: true },
  { name: '204', what: 'Cor. Lots 16 and 17 Blk 1, on W line Tract C', lat: 61.739032, lon: -148.763377, primary: false, stamp: 'L16 L17 B1', found: true, condition: 'Bent' },
  { name: '205', what: 'Cor. Lots 15 and 16 Blk 1, on W line Tract C', lat: 61.739967, lon: -148.763373, primary: false, stamp: '', found: false },
  { name: '206', what: 'NW cor. Tract C', lat: 61.7402, lon: -148.763373, primary: true, stamp: 'TR C NW 1984', found: true },
  { name: '207', what: 'NE cor. Tract C', lat: 61.740229, lon: -148.755765, primary: true, stamp: 'TR C NE 1984', found: true },
];

/** Where two lines cross. */
function crossing(a1: Grid, a2: Grid, b1: Grid, b2: Grid): Grid {
  const [dn1, de1, dn2, de2] = [a2.n - a1.n, a2.e - a1.e, b2.n - b1.n, b2.e - b1.e];
  const t = ((b1.n - a1.n) * de2 - (b1.e - a1.e) * dn2) / (dn1 * de2 - de1 * dn2);
  return { n: a1.n + t * dn1, e: a1.e + t * de1 };
}

export async function build(): Promise<Book> {
  const s = await scene();
  const { zone, site, frame, px, ground } = s;
  const rng = new Rng('ak-king-pit');
  const on = (p: Grid, above = 0): Grid3 => ({ n: p.n, e: p.e, z: ground(p) + above });
  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid & { z?: number }, code: string) => `${name},${usft(p.n)},${usft(p.e)},${p.z === undefined ? '' : usft(p.z)},${code}`;
  const clearedClosed = [...s.cleared, s.cleared[0]];
  const inClump = (p: Grid) => s.trees.some((t) => insideRing(t, p));
  /** How much of the sky the trees take at a place. */
  const sky = (p: Grid) => {
    if (!insideRing(s.cleared, p) || inClump(p)) return 0.5;
    const edge = Math.abs(project(clearedClosed, p).o);
    return edge < 12 ? 0.3 - 0.02 * edge : 0.04;
  };

  // ---------------------------------------------------------------- the older control
  // Six marks set around the pit years ago, with coordinates on that survey's grid. One has been dug
  // out since, and frost has lifted another.
  const older = rng.fork('older control');
  const control = (
    [
      { name: '101', xy: [1221, 992], sky: 0.2, where: 'East shoulder of the pit road, south of the gate' },
      { name: '102', xy: [1203, 604], sky: 0.2, where: 'East side of the yard, at the toe of the bank' },
      { name: '103', xy: [962, 342], sky: 0.14, where: 'North side of the yard' },
      { name: '104', xy: [343, 234], sky: 0.2, where: 'North-west corner of the clearing' },
      { name: '105', xy: [640, 815], sky: 0.04, where: 'South bench', gone: true },
      { name: '106', xy: [432, 1083], sky: 0.18, where: 'North shoulder of Kings River Drive' },
      { name: '107', xy: [330, 462], sky: 0.28, where: 'West rim, at the jog', lifted: 0.049 },
    ] as { name: string; xy: [number, number]; sky: number; where: string; gone?: boolean; lifted?: number }[]
  ).map((c) => {
    const at = px(c.xy[0], c.xy[1]);
    // Where the cap is today: a dug-out mark is nowhere, and stands in here at the old ground.
    const mark: Grid3 = c.gone ? { ...at, z: s.before.at(at) + 0.03 } : on(at, 0.03);
    const published = { n: mark.n + older.normal(0, 0.005), e: mark.e + older.normal(0, 0.005), z: mark.z + older.normal(0, 0.008) - (c.lifted ?? 0) };
    return { ...c, mark, published, attrs: { Mark: 'Rebar and cap', Stamping: `CP ${c.name}`, 'Set in': 'Ground' } as Attrs };
  });
  const cp = (name: string) => control.find((c) => c.name === name)!;
  const base = on(px(1118, 394), 0.02);
  const baseAttrs: Attrs = { Mark: 'Rebar and cap', Stamping: 'CP 100', 'Set in': 'Ground', Condition: 'Good' };

  // ---------------------------------------------------------------- the tract's corners
  // The borough's parcel map has the tract a few feet from where its monuments are, all of it the same way.
  const miss = rng.fork('parcel map');
  const gis = new Map(CORNERS.map((c) => [c.name, s.toJob(site.fromWgs(c.lat, c.lon))]));
  const shift = { n: 2.63, e: -1.84 };
  const corners = new Map<string, Grid3>();
  for (const c of CORNERS.filter((x) => x.primary)) {
    const g = gis.get(c.name)!;
    corners.set(c.name, on({ n: g.n + shift.n + miss.normal(0, 0.3), e: g.e + shift.e + miss.normal(0, 0.3) }, miss.uniform(0.04, 0.16)));
  }
  // The lot corners were set on the tract's west line.
  const [sw, nw] = [corners.get('202')!, corners.get('206')!];
  for (const c of CORNERS.filter((x) => !x.primary)) {
    const g = gis.get(c.name)!;
    const t = (g.n - gis.get('202')!.n) / (gis.get('206')!.n - gis.get('202')!.n);
    const onLine = { n: sw.n + (nw.n - sw.n) * t + miss.normal(0, 0.25), e: sw.e + (nw.e - sw.e) * t };
    const off = c.condition === 'Bent' ? 0.062 : miss.normal(0, 0.008);
    corners.set(c.name, on(polar(onLine, azimuth(sw, nw) + 90, off), miss.uniform(0.02, 0.1)));
  }
  const marks = new Map<string, Grid3>([['100', base], ...control.map((c): [string, Grid3] => [c.name, c.mark]), ...corners]);

  const book = new Book({
    key: 'ak-kings-river-pit',
    name: 'Kings River material site: site calibration, pit topo and stockpiles',
    blurb: 'A gravel pit on state land off the Glenn Highway: older control tied in with a GNSS site calibration, the pit and eight stockpiles measured, and the limit of digging staked.',
    about:
      "A three day survey of a working gravel pit near the Kings River, off the Glenn Highway east of Sutton, Alaska. The pit has site control from an earlier survey, on that survey's own grid and elevations. So that this work fits the earlier maps, the crew sets a base station on a new mark, measures the old control with GNSS, and works out a site calibration in the controller: five points hold it in all three directions, a sixth with a frost lifted cap is held for position only, and a seventh has been dug out. Every later job starts from that calibration.\n\n" +
      'Day one also finds three of the tract corners. Day two finds the rest along the west line, where one lot corner is bent and one is not found, then measures the pit: the crests and toes of its faces, the haul road and its berm, the yard and the floor. Day three measures eight stockpiles, toe and top, for volumes, and stakes a limit of digging 50 feet inside the west and south lines of the tract. The office files give the calibration, the stockpile volumes, a contour drawing and how close the faces stand to the staked limit.\n\n' +
      "The tract is real: Tract C of Alaska State Land Survey 84-12 is state land, and the state's public data shows a material site on it. The pit's shape was read off an aerial photo and the ground around it is the USGS elevation model. The older control, the monuments and their markings, what the piles are made of and how big they are, the 50 foot limit and every measurement are made up. Nobody made this survey.",
    kind: 'Mine and material site survey',
    state: 'Alaska',
    place: 'Off the Glenn Highway east of Sutton, Matanuska-Susitna Borough',
    zone,
    sources: ['Matanuska-Susitna Borough parcel data: Tract C and the lots along its west line', 'Alaska Department of Natural Resources open data: material site outline', 'USGS 3D Elevation Program', 'Esri World Imagery', 'OpenStreetMap contributors'],
    tour: [
      "Open the first day's job and look at its site calibration: six control points, what each is out by, and the turn, scale and tilt that fit them",
      'Open point 102CK, a check on old control staked after the calibration, and read how close it came',
      'Open any SPT or SPS shot to see which stockpile it belongs to, then turn on the Satellite basemap and compare the pile toes with the photo',
      'Open L7, a stake on the limit of digging, then find the crest shots beside it to see how much ground is left',
      'Open the drawing under Layers for the contours, the tract lines and the stockpile volumes',
    ],
  });

  const kit = { controller: 'DAC232400913', rover: RECEIVERS.r12i('6402R00731'), base: RECEIVERS.r10('5823R10446') };
  const PROJECT = 'KINGS RIVER PIT';
  const CONTROL_FILE = 'KRP CONTROL 2011.csv';
  const SEARCH_FILE = 'KRP CORNER SEARCH.csv';
  const FOUND_FILE = 'KRP CORNERS FOUND.csv';
  const LIMIT_FILE = 'KRP LIMIT 50FT.csv';
  const days = ['2026-09-15', '2026-09-16', '2026-09-17'];
  const OFFICE = '2026-09-21';
  const height = ground(px(750, 560));

  const start = (o: { name: string; created: string; open: string; linked: string[]; next: number; note?: string; calibration?: SiteCalibration }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork(o.name), linked: o.linked, frame, calibration: o.calibration });
    for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE, attrs: c.attrs });
    job.keyInGlobal({ name: '100', code: 'CP', pos: base, attrs: baseAttrs });
    job.open(o.open);
    if (o.note) job.note(o.note);
    const crew = new Crew({ job, ground, mode: 'rtk', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, sky, blunder: 0.003, walk: 1.3 });
    return { job, crew };
  };
  /** Tripod up over 100, the radio on its mast, then the rover. */
  const baseUp = (job: Job, crew: Crew, baseHeight: number) => {
    job.wait(crew.rng.uniform(900, 1300)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: '100', baseHeight, short: true });
    crew.standAt(base);
    job.wait(90);
  };
  /** A check on old control: staked out, so the job keeps what it was out by. */
  const prove = (crew: Crew, name: string) => {
    const again = crew.taken.filter((p) => p.name.startsWith(`${name}CK`)).length;
    return crew.shot('CP', cp(name).mark, { name: `${name}CK${again ? again + 1 : ''}`, kind: 'stake', sky: cp(name).sky, design: { name, code: 'CP', pos: cp(name).published }, quick: true });
  };
  const down = (job: Job, crew: Crew) => {
    crew.standAt(base);
    job.wait(crew.rng.uniform(380, 520)).endSurvey();
  };

  const found: { name: string; pos: Grid3; attrs: Attrs }[] = [];
  const cornerAttrs = (c: Corner): Attrs => ({
    Monument: c.primary ? 'Aluminum post with cap' : 'Rebar with cap',
    Size: c.primary ? '3-1/4 in. cap on 2-1/2 in. pipe' : '5/8 in. rebar, 2 in. cap',
    Marking: c.stamp,
    'Set in': 'Ground',
    Height: Number(((corners.get(c.name)!.z - ground(corners.get(c.name)!)) / FT).toFixed(1)),
    Condition: c.condition ?? 'Good',
    Origin: 'Licensed surveyor of record',
    Corner: c.primary ? 'Tract or subdivision boundary' : 'Lot corner',
    'Corner ID': c.what,
    Record: 'ASLS 84-12',
  });
  const corner = (name: string) => CORNERS.find((c) => c.name === name)!;
  const search = (job: Job, crew: Crew, name: string, o: { note?: string; sky?: number; long?: boolean } = {}) => {
    const c = corner(name);
    const r = crew.rng;
    job.wait(r.uniform(o.long ? 1100 : 420, o.long ? 1900 : 900));
    const p = crew.shot('FND', corners.get(name)!, { name, kind: 'observed', sky: o.sky ?? 0.45, attrs: cornerAttrs(c), note: o.note });
    found.push({ name, pos: p, attrs: cornerAttrs(c) });
  };

  const banks = (lines: Line[], code: string): LineWork[] =>
    lines
      .filter((l) => lengthOf(l) >= 24 && l.filter((p) => inClump(p) || s.piles.some((pile) => pile.old && (insideRing(pile.ring, p) || Math.abs(project(pile.closed, p).o) < 5))).length < l.length * 0.3)
      .map((l) => ({ code, line: l, spacing: 13, fuzz: 0.3, bend: 28, meets: 8, attrs: { Area: Math.max(...l.map(ground)) < 177.6 ? 'Bench' : 'Pit' } }));
  const road = [...s.way, ...s.line([[1060, 790], [1000, 770]]), ...s.haul];
  const turnIn = lengthOf([...s.way, ...s.line([[1060, 790], [1000, 770]]), s.haul[0]]);
  const roadHalf = (d: number) => (d < turnIn ? 5 : 6.5);
  const pitRoad = s.line([[1204, 1087], [1207, 1040], [1209, 1000], [1210, 962]]);
  const drive = s.line([[1000, 1093], [1100, 1092], [1204, 1090]]);
  const pond = (() => {
    const ring: Line = [];
    for (let i = 0; i < 24; i++) ring.push(px(692 + 24 * Math.cos((i / 24) * 2 * Math.PI) * (1 + 0.12 * Math.sin(i)), 284 + 9 * Math.sin((i / 24) * 2 * Math.PI)));
    return ring;
  })();
  const pondLevel = Math.min(...pond.map(ground)) + 0.05;
  const azOf = (a: [number, number], b: [number, number]) => azimuth(px(a[0], a[1]), px(b[0], b[1]));
  const scaleAz = azOf([1088, 768], [1140, 800]);
  const box = (at: [number, number], az: number, length: number, width: number) => rectangle(px(at[0], at[1]), az, length, width);
  let topo: StoredPoint[] = [];

  // ============================================================ day 1: the base, the old control, the calibration
  let calibration: SiteCalibration;
  {
    const { job, crew } = start({
      name: 'KRP CAL 0915',
      created: '2026-09-14T15:52:20',
      open: `${days[0]}T08:14:30`,
      linked: [CONTROL_FILE, SEARCH_FILE],
      next: 1000,
      note: 'Base on CP 100, rebar and cap set 9/10 on the north side of the yard. Position from a 5 hr static session that day. Old pit control 101 to 107 is on the 2011 site grid: calibrating to it so this work fits the earlier maps.',
    });
    const pairs = control.filter((c) => !c.gone);
    job.planCalibration(pairs.map((c) => ({ grid: c.name, gnss: `${c.name}G`, truth: c.mark, dimension: c.lifted ? ('Horizontal' as const) : undefined })));
    baseUp(job, crew, 1.512);
    const tie = (name: string, hunt: [number, number], note?: string) => {
      const c = cp(name);
      job.wait(crew.rng.uniform(hunt[0], hunt[1]));
      crew.shot('CP', c.mark, { name: `${name}G`, kind: 'observed', sky: c.sky, measured: job.plannedShot(`${name}G`), attrs: { ...c.attrs, Condition: c.lifted ? 'Disturbed' : 'Good' }, note });
    };
    tie('103', [240, 420], 'Found flush, lath beside it. Bipod, 3 min.');
    tie('102', [300, 600]);
    tie('101', [300, 560], 'Cap is scuffed, mark is firm.');
    // Round by the road to the south side.
    tie('106', [700, 1100], 'Under 0.2 ft of road gravel. Dug out.');
    tie('107', [900, 1500], 'Cap stands 0.3 ft out of the ground with bare bar showing under it. Looks frost jacked. Rebar is still plumb.');
    tie('104', [500, 900]);
    // 105 was on ground that is not there any more.
    job.wait(crew.rng.uniform(500, 800));
    crew.shot('NOTE', on(px(640, 815)), { note: 'CP 105 was about here by its 2011 coordinates. Dug out: the floor is 20 ft under where the mark was.' });
    // Lunch at the truck, then the calibration on the tailgate.
    crew.standAt(base);
    job.wait(2700);
    calibration = job.calibrate();
    // How far the frost has lifted 107, as the calibration from the other five sees it.
    const lift = applyCalibration(calibration, frame.toProjection(job.plannedShot('107G'))).z - cp('107').published.z;
    const worst = [...calibration.pairs].sort((a, b) => Math.hypot(b.north, b.east) - Math.hypot(a.north, a.east))[0];
    const tall = calibration.pairs.filter((p) => p.dimension !== 'Horizontal').sort((a, b) => Math.abs(b.elevation) - Math.abs(a.elevation))[0];
    job.note(`Site calibration on 6 points. 107 held horizontal only: with the other five held it reads ${usft(lift, 2)} ft above its 2011 elevation, frost. Largest residuals: ${usft(Math.hypot(worst.north, worst.east), 3)} ft horizontal at ${worst.grid}, ${usft(Math.abs(tall.elevation), 3)} ft vertical at ${tall.grid}. 105 is gone.`);
    job.wait(240);
    prove(crew, '103');
    prove(crew, '102');
    // Out by the gate and along the road for the two south corners, then up the hill for the north-east one.
    prove(crew, '101');
    search(job, crew, '201', { note: 'In the alders 12 ft north of the road ditch. Cap is clear.', sky: 0.42 });
    search(job, crew, '202', { note: 'Found with the detector under moss, 9 ft from the borough map position.', sky: 0.48 });
    // The way in, the yard and the plant, while the afternoon lasts.
    job.note('Pit road, gate, scale, plant and yard buildings.');
    {
      const z = (p: Grid) => ground(p);
      const lines: LineWork[] = [
      { code: 'DRD', line: offset(pitRoad, -3.4), spacing: 18, fuzz: 0.3, attrs: { 'Shot at': 'Left edge', Material: 'Gravel', Use: 'Mine' } },
      { code: 'DRD', line: offset(pitRoad, 3.4), spacing: 18, fuzz: 0.3, attrs: { 'Shot at': 'Right edge', Material: 'Gravel', Use: 'Mine' } },
      { code: 'DRD', line: offset(drive, -3.6), spacing: 22, fuzz: 0.3, attrs: { 'Shot at': 'Left edge', Material: 'Gravel', Use: 'Local' }, note: 'Kings River Drive, north edge, at the pit road.' },
      { code: 'GATE', line: [px(1203, 970), px(1218, 970)], corners: true, dz: 0.05, attrs: { Gate: 'Double swing', Width: 20, Height: 4.5 }, note: 'Pipe gate, chained open.' },
      { code: 'EQP', line: box([1114, 784], scaleAz, 24.4, 3.4), closed: true, corners: true, dz: 0.35, attrs: { What: 'Truck scale, 80 ft deck' } },
      { code: 'BLD', line: box([1148, 800], scaleAz, 4.9, 2.5), closed: true, corners: true, attrs: { Use: 'Commercial', Stories: 1, Material: 'Metal' }, note: 'Scale house.' },
      { code: 'TNK', line: box([1122, 850], azOf([1110, 842], [1135, 858]), 7.4, 2.7), closed: true, corners: true, attrs: { Holds: 'Fuel', Where: 'Above ground', Capacity: '5000 gal' }, note: 'Double wall fuel tank on skids.' },
      { code: 'EQP', line: box([965, 781], azOf([940, 781], [990, 781]), 18.5, 3.6), closed: true, corners: true, attrs: { What: 'Screen plant' } },
      { code: 'EQP', line: box([990, 802], azOf([960, 801], [1020, 804]), 21.5, 3.8), closed: true, corners: true, attrs: { What: 'Cone crusher on a trailer' } },
      { code: 'CONV', line: [px(996, 806), px(1006, 826)], corners: true, dz: 0.4, note: 'Stacker, 100 ft. Tail and first leg. The head is over the peak of SP-5.' },
      { code: 'BLD', line: box([1090, 447], azOf([1080, 447], [1100, 447]), 12.2, 2.44), closed: true, corners: true, attrs: { Use: 'Shed or outbuilding', Stories: 1, Material: 'Metal' }, note: '40 ft container.' },
      { code: 'BLD', line: box([1085, 490], azOf([1070, 496], [1100, 484]), 12.2, 2.44), closed: true, corners: true, attrs: { Use: 'Shed or outbuilding', Stories: 1, Material: 'Metal' }, note: '40 ft container, parts.' },
      ];
      for (const l of lines) if (!l.z && l.dz === undefined) l.z = z;
      const points: PointWork[] = [
      { code: 'SGN', pos: px(1221, 974), attrs: { Sign: 'Private or commercial', Reads: 'AUTHORIZED VEHICLES ONLY. HARD HAT AND VEST BEYOND THIS POINT', Posts: 'One', Post: 'Wood' } },
      { code: 'SGN', pos: px(1196, 1079), attrs: { Sign: 'Warning', Reads: 'TRUCKS', Posts: 'One', Post: 'U channel' } },
      { code: 'SGN', pos: px(1128, 812), attrs: { Sign: 'Regulatory', Reads: 'SPEED LIMIT 10', Posts: 'One', Post: 'U channel' } },
      ];
      const from = crew.taken.length;
      crew.survey(lines, points, { pickUp: 45 });
      topo = crew.taken.slice(from);
    }
    job.wait(900);
    search(job, crew, '207', { note: 'On the side hill in big spruce. Two 3 min occupations agreed to 0.06 ft, second one stored.', sky: 0.56, long: true });
    job.wait(1300);
    prove(crew, '103');
    down(job, crew);
    book.add(days[0], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[0], CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
    book.add(days[0], SEARCH_FILE, `${CORNERS.map((c) => csvRow(`G${c.name}`, site.fromWgs(c.lat, c.lon), c.primary ? 'TRC' : 'LOTC')).join('\n')}\n`);
    book.add(
      days[0],
      'KRP CALIBRATION.txt',
      [
        'KINGS RIVER PIT: GNSS SITE CALIBRATION, 15 SEPTEMBER 2026',
        SIMULATED,
        '',
        'Base on CP 100. Projection: Alaska zone 4, NAD 83. Geoid model: GEOID12B (Alaska).',
        'Control: 2011 site grid, U.S. survey feet. Residuals are control less GNSS, feet.',
        '',
        'Point  GNSS    Used        North    East     Elev',
        ...calibration.pairs.map((p) => `${p.grid.padEnd(6)} ${p.gnss.padEnd(7)} ${(p.dimension === '3D' ? '3D' : 'Horizontal').padEnd(11)} ${usft(p.north).padStart(7)}  ${usft(p.east).padStart(7)}  ${p.dimension === 'Horizontal' ? '      -' : usft(p.elevation).padStart(7)}`),
        '105    not found: dug out',
        '',
        `Horizontal: shift ${usft(calibration.horizontal.translationNorth)} ft north, ${usft(calibration.horizontal.translationEast)} ft east, turn ${(calibration.horizontal.rotation * 3600).toFixed(2)} seconds, scale ${calibration.horizontal.scale.toFixed(8)}.`,
        `Vertical: ${usft(calibration.vertical.constant)} ft at the middle, tilted ${(calibration.vertical.slopeNorth * 1e6).toFixed(1)} parts in a million north and ${(calibration.vertical.slopeEast * 1e6).toFixed(1)} east.`,
        '',
        `107: with the other five held, it reads ${usft(lift, 2)} ft above its 2011 elevation (frost). Held for position only.`,
        'Checks staked after the calibration: 103, 102, 101, and 103 again at the end of the day.',
        '',
      ].join('\r\n'),
    );
  }

  // ============================================================ day 2: the west line, then the pit
  {
    const { job, crew } = start({ name: 'KRP TOPO 0916', created: '2026-09-15T17:31:05', open: `${days[1]}T07:52:10`, linked: [CONTROL_FILE, SEARCH_FILE, FOUND_FILE], next: 2000, calibration, note: 'Calibration from KRP CAL 0915. West line corners first, then the pit.' });
    for (const f of found) job.keyIn({ name: f.name, code: 'FND', pos: f.pos, from: FOUND_FILE, control: false, attrs: f.attrs });
    baseUp(job, crew, 1.497);
    prove(crew, '103');
    prove(crew, '104');
    search(job, crew, '206', { note: 'In birch and spruce, 60 ft north-west of the clearing.', sky: 0.52, long: true });
    // The lot corner between 15 and 16 should be 85 ft down the line.
    {
      const c = corner('205');
      const at = corners.get('205')!;
      job.wait(crew.rng.uniform(1700, 2400));
      crew.shot('SNF', on(polar(at, crew.rng.uniform(0, 360), crew.rng.uniform(0.15, 0.4))), {
        name: '205',
        sky: 0.5,
        attrs: { Corner: 'Lot corner', 'Corner ID': c.what, Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Nothing', Record: 'ASLS 84-12' },
        note: 'Searched on line between 206 and 204 at the map distance and 15 ft each way. Old windfall and a dozer track across the spot. Nothing.',
      });
    }
    search(job, crew, '204', { note: 'Rebar is bent over to the east, cap 0.2 ft off the base of the bar. Shot the base of the bar.', sky: 0.5 });
    search(job, crew, '203', { sky: 0.46 });
    prove(crew, '107');
    job.note('Pit topo. Crests and toes walked, the floor and the yard from the side-by-side.');
    const z = (p: Grid) => ground(p);
    const lines: LineWork[] = [
      ...banks(s.crests, 'CRST'),
      ...banks(s.toes, 'BTOE'),
      { code: 'HRD', line: offset(road, (d) => -roadHalf(d)), spacing: 16, fuzz: 0.35, attrs: { Width: 38 }, note: 'Haul road, south edge. In from the gate, across the yard and down to the floor.' },
      { code: 'HRD', line: offset(road, (d) => roadHalf(d)), spacing: 16, fuzz: 0.35, attrs: { Width: 38 } },
      { code: 'SBM', line: part(offset(s.haul, 6.8), 9, 80), spacing: 14, fuzz: 0.2, attrs: { Height: 3 }, note: 'Berm on the open side of the ramp.' },
      { code: 'WDS', line: s.line([[792, 284], [830, 312], [900, 332], [1000, 334], [1050, 342], [1100, 362], [1130, 387], [1165, 412], [1184, 434]]), spacing: 20, fuzz: 0.6 },
      { code: 'EW', line: pond, z: () => pondLevel, closed: true, spacing: 7, fuzz: 0.15, attrs: { 'Water body': 'Pond', Observed: '9/16/2026' }, note: 'Settling pond on the old north bench. About 1 ft deep.' },
    ];
    for (const l of lines) if (!l.z && l.dz === undefined) l.z = z;
    const points: PointWork[] = [
      { code: 'MSP', pos: px(636, 452), attrs: { What: 'Edge of the strippings fill' }, note: 'Old deep end of the pit, filled with strippings and graded. Dozer working. Was open water on the 2011 map.' },
    ];
    crew.survey(lines, points, { pickUp: 45 });
    const steep = (p: Grid) => Math.hypot(ground({ n: p.n + 1.5, e: p.e }) - ground({ n: p.n - 1.5, e: p.e }), ground({ n: p.n, e: p.e + 1.5 }) - ground({ n: p.n, e: p.e - 1.5 })) / 3 > 0.2;
    const taken = (p: Grid) => s.piles.some((pile) => insideRing(pile.ring, p) || Math.abs(project(pile.closed, p).o) < 3) || s.loads.some((q) => dist(p, q) < 4) || insideRing(pond, p);
    crew.ground({ inside: (p) => insideRing(s.cleared, p) && !inClump(p) && Math.abs(project(clearedClosed, p).o) > 4, box: s.box, spacing: 23, az: 8, skip: (p) => steep(p) || taken(p) });
    job.wait(200);
    prove(crew, '102');
    prove(crew, '103');
    down(job, crew);
    topo = [...topo, ...crew.taken];
    book.add(days[1], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[1], FOUND_FILE, `${found.map((f) => csvRow(f.name, f.pos, 'FND')).join('\n')}\n`);
  }

  // ============================================================ the office that evening: the limit of digging
  const at = (name: string): Grid => found.find((f) => f.name === name)!.pos;
  const [azWest, azSouth] = [azimuth(at('202'), at('206')), azimuth(at('202'), at('201'))];
  const BUFFER = ft(50);
  const westLimit = [polar(at('202'), azWest + 90, BUFFER), polar(at('206'), azWest + 90, BUFFER)];
  const southLimit = [polar(at('202'), azSouth - 90, BUFFER), polar(at('201'), azSouth - 90, BUFFER)];
  const limitCorner = crossing(westLimit[0], westLimit[1], southLimit[0], southLimit[1]);
  const northEnd = crossing(westLimit[0], westLimit[1], polar(at('206'), azimuth(at('206'), at('207')) + 90, BUFFER), polar(at('207'), azimuth(at('206'), at('207')) + 90, BUFFER));
  const station = (feet: number) => `${Math.floor(feet / 100)}+${(feet % 100).toFixed(0).padStart(2, '0')}`;
  const limit: { name: string; pos: Grid; station: string }[] = [];
  {
    const westFeet = dist(limitCorner, northEnd) / FT;
    const stops = [...Array.from({ length: Math.floor(westFeet / 100) + 1 }, (_, i) => i * 100), westFeet].reverse();
    // Numbered the way they are walked: down the west line from the north, round the corner and east.
    for (const feet of stops) limit.push({ name: `L${limit.length + 1}`, pos: polar(limitCorner, azWest, ft(feet)), station: `W ${station(feet)}` });
    for (let feet = 100; feet <= 700; feet += 100) limit.push({ name: `L${limit.length + 1}`, pos: polar(limitCorner, azSouth, ft(feet)), station: `S ${station(feet)}` });
    book.add(days[2], LIMIT_FILE, `${limit.map((d) => `${d.name},${usft(d.pos.n, 2)},${usft(d.pos.e, 2)},,LIM`).join('\n')}\n`);
  }

  // ============================================================ day 3: the stockpiles, then the limit
  const pileShots = new Map<string, StoredPoint[]>();
  let staked: StoredPoint[] = [];
  {
    const { job, crew } = start({ name: 'KRP PILES 0917', created: '2026-09-16T18:12:44', open: `${days[2]}T07:48:20`, linked: [CONTROL_FILE, FOUND_FILE, LIMIT_FILE], next: 3000, calibration, note: 'Calibration from KRP CAL 0915. Stockpiles for the September inventory, then the 50 ft limit on the west and south sides.' });
    for (const f of found) job.keyIn({ name: f.name, code: 'FND', pos: f.pos, from: FOUND_FILE, control: false, attrs: f.attrs });
    baseUp(job, crew, 1.503);
    prove(crew, '103');
    const order = ['SP-8', 'SP-7', 'SP-6', 'SP-2', 'SP-1', 'SP-4', 'SP-3', 'SP-5'];
    for (const id of order) {
      const pile = s.piles.find((p) => p.id === id)!;
      const from = crew.taken.length;
      const attrs: Attrs = { 'Pile ID': pile.id, Material: pile.material };
      const r = crew.rng;
      const toeLength = lengthOf(pile.closed);
      const hull = { n0: Math.min(...pile.ring.map((p) => p.n)) - 2, n1: Math.max(...pile.ring.map((p) => p.n)) + 2, e0: Math.min(...pile.ring.map((p) => p.e)) - 2, e1: Math.max(...pile.ring.map((p) => p.e)) + 2 };
      const shoot = (p: Grid) => crew.shot('SPS', on(p), { attrs, quick: true });
      const ring = (share: number, spacing: number) => {
        const loop = contours((p) => pile.rise(p), pile.high * share, hull, 0.5)[0];
        if (!loop || lengthOf(loop) < spacing) return;
        const start = r.uniform(0, spacing);
        for (let d = start; d < lengthOf(loop) - spacing * 0.4; d += spacing * r.uniform(0.85, 1.15)) shoot(along(loop, d).p);
      };
      const over = (inside: (p: Grid) => boolean, spacing: number) => {
        const rows: Grid[][] = [];
        for (let n = hull.n0; n <= hull.n1; n += spacing) {
          const row: Grid[] = [];
          for (let e = hull.e0; e <= hull.e1; e += spacing) {
            const p = { n: n + r.normal(0, spacing * 0.15), e: e + r.normal(0, spacing * 0.15) };
            if (inside(p)) row.push(p);
          }
          if (row.length) rows.push(rows.length % 2 ? row.reverse() : row);
        }
        for (const p of rows.flat()) shoot(p);
      };
      if (pile.id === 'SP-5') job.note('SP-5 is under the stacker. Plant is down until 1. Climbed it from the east side, loader has been taking from the west.');
      crew.line({ code: 'SPT', line: part(pile.closed, 0, toeLength - 7), z: (p) => ground(p), closed: true, spacing: pile.old ? 8 : 11, bend: 75, fuzz: 0.3, attrs });
      if (pile.old) {
        // A low heap the elevation model already had: a few shots over it.
        over((p) => insideRing(pile.ring, p) && Math.abs(project(pile.closed, p).o) > 3, 5.5);
      } else if (pile.cone) {
        ring(0.3, 11);
        ring(0.62, 9);
        ring(0.9, 6);
        // The peak, and the hole the loader has dug in the side.
        let peak = pile.center;
        for (let n = hull.n0; n <= hull.n1; n += 1) for (let e = hull.e0; e <= hull.e1; e += 1) if (pile.rise({ n, e }) > pile.rise(peak)) peak = { n, e };
        shoot(peak);
        const bite = px(pile.bite![0], pile.bite![1]);
        shoot(bite);
        for (const az of [20, 140, 260]) shoot(polar(bite, az + r.uniform(-15, 15), 5.5));
      } else {
        const top = contours((p) => pile.rise(p), pile.high * 0.86, hull, 0.5)[0];
        crew.line({ code: 'CRST', line: part(top, 0, lengthOf(top) - 7), z: (p) => ground(p), closed: true, spacing: 12, bend: 75, fuzz: 0.35, attrs: { Area: 'Stockpile' } });
        ring(0.45, pile.high > 6 ? 13 : 16);
        over((p) => insideRing(top, p) && Math.abs(project(top, p).o) > 3, 8.5);
      }
      pileShots.set(pile.id, crew.taken.slice(from));
      if (id === 'SP-2') job.wait(2300);
    }
    job.note('Limit of digging: lath on the line 50.00 ft inside the west and south lines of Tract C, from KRP LIMIT 50FT. Pink flagging, marked LIMIT.');
    prove(crew, '104');
    const from = crew.taken.length;
    for (const [i, d] of limit.entries()) {
      const r = crew.rng;
      // Through the trees to the place, drive the lath, flag it.
      job.wait(r.uniform(200, 420));
      const tree = i === 5;
      // The lath goes in where the controller reads nothing left to move; where that really is depends on the sky.
      const set = { n: d.pos.n + r.normal(0, 0.03), e: d.pos.e + r.normal(0, 0.03) };
      crew.shot('STK', on(set), {
        name: d.name,
        kind: 'stake',
        sky: i < 13 ? r.uniform(0.42, 0.56) : r.uniform(0.38, 0.5),
        design: { name: d.name, code: 'LIM', pos: on(d.pos), noElevation: true },
        measured: { n: d.pos.n + r.normal(0, 0.007), e: d.pos.e + r.normal(0, 0.007), z: ground(set) + r.normal(0, 0.035) },
        attrs: { Stake: 'Lath', For: 'Limit of work', Station: d.station },
        note: tree ? 'Point is 1 ft from a 20 in. spruce. Lath driven at the point, flagging tied round the tree as well.' : undefined,
      });
    }
    staked = crew.taken.slice(from);
    job.wait(240);
    prove(crew, '107');
    prove(crew, '103');
    down(job, crew);
    topo = [...topo, ...crew.taken.slice(0, from)];
    book.add(days[2], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ the office: volumes, how close the faces are, the drawing
  const lineOf = (p: StoredPoint) => /^([A-Z]+\d+)/.exec(p.code)?.[1];
  const kindOf = (p: StoredPoint) => /^([A-Z]+)/.exec(p.code)?.[1] ?? '';
  const volumes: { id: string; material: string; area: number; volume: number; high: number; shots: number }[] = [];
  for (const pile of s.piles) {
    const shots = pileShots.get(pile.id)!;
    const toe = shots.filter((p) => kindOf(p) === 'SPT');
    // The base under a pile: the plane that best fits its toe.
    const [mn, me, mz] = [toe.reduce((a, p) => a + p.n, 0) / toe.length, toe.reduce((a, p) => a + p.e, 0) / toe.length, toe.reduce((a, p) => a + p.z, 0) / toe.length];
    let [snn, see, sne, snz, sez] = [0, 0, 0, 0, 0];
    for (const p of toe) {
      const [dn, de, dz] = [p.n - mn, p.e - me, p.z - mz];
      snn += dn * dn;
      see += de * de;
      sne += dn * de;
      snz += dn * dz;
      sez += de * dz;
    }
    const det = snn * see - sne * sne;
    const [gn, ge] = [(snz * see - sez * sne) / det, (sez * snn - snz * sne) / det];
    const floor = (p: Grid) => mz + gn * (p.n - mn) + ge * (p.e - me);
    const vertices: SurfaceVertex[] = shots.map((p) => ({ x: p.e, y: p.n, z: p.z, id: p.name }));
    const tin = buildSurface(vertices, [{ id: 1, code: 'SPT', nodes: shots.map((p, i) => (kindOf(p) === 'SPT' ? i : -1)).filter((i) => i >= 0), closed: true }], { maxEdge: 200 });
    let [area, volume] = [0, 0];
    for (let i = 0; i < tin.triangles.length; i += 3) {
      const [a, b, c] = [tin.vertices[tin.triangles[i]], tin.vertices[tin.triangles[i + 1]], tin.vertices[tin.triangles[i + 2]]];
      const tri = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      area += tri;
      volume += (tri * [a, b, c].reduce((sum, v) => sum + Math.max(0, v.z - floor({ n: v.y, e: v.x })), 0)) / 3;
    }
    volumes.push({ id: pile.id, material: pile.material, area, volume, high: Math.max(...shots.map((p) => p.z - floor(p))), shots: shots.length });
  }
  const CY = 0.764554857984;
  const commas = (v: number) => Math.round(v).toLocaleString('en-US');
  const yards = (v: { volume: number }) => Math.round(v.volume / CY / 10) * 10;
  book.add(
    OFFICE,
    'KRP STOCKPILES 2026-09-17.txt',
    [
      'KINGS RIVER PIT: STOCKPILE INVENTORY, MEASURED 17 SEPTEMBER 2026',
      SIMULATED,
      '',
      'Each pile was walked with the rover: its toe, the edge of its top and shots over it.',
      'Volume is from a surface through those shots, above a plane fitted to the toe.',
      '',
      'Pile   Material             Shots   Toe area, sq ft   Height, ft   Volume, cu yd',
      ...volumes.map((v) => `${v.id.padEnd(6)} ${v.material.padEnd(20)} ${String(v.shots).padStart(5)}   ${commas(v.area / FT / FT).padStart(15)}   ${(v.high / FT).toFixed(1).padStart(10)}   ${commas(yards(v)).padStart(13)}`),
      '',
      `Total ${commas(volumes.reduce((a, v) => a + yards(v), 0))} cu yd in ${volumes.length} piles.`,
      'Loads tipped along the west and south faces and not yet pushed up are not counted.',
      '',
    ].join('\r\n'),
  );

  // How much ground is left between the faces and the staked limit.
  const crestShots = topo.filter((p) => kindOf(p) === 'CRST');
  const room = (p: Grid) => {
    const west = project([limitCorner, northEnd], p);
    const south = project([limitCorner, polar(limitCorner, azSouth, 400)], p);
    // East of the west limit and north of the south limit is the pit's side.
    return { west: west.o, south: -south.o };
  };
  const westFace = crestShots.map((p) => ({ p, d: room(p).west })).filter((x) => x.d > 0 && x.d < 45 && room(x.p).south > 30);
  const southFace = crestShots.map((p) => ({ p, d: room(p).south })).filter((x) => x.d > 0 && x.d < 45 && room(x.p).west > 30);
  const least = (list: { p: StoredPoint; d: number }[]) => [...list].sort((a, b) => a.d - b.d)[0];
  const line = (x: { p: StoredPoint; d: number }) => `${x.p.name.padEnd(6)} ${(x.d / FT).toFixed(1).padStart(6)}`;
  book.add(
    OFFICE,
    'KRP LIMIT CHECK.txt',
    [
      'KINGS RIVER PIT: CREST OF THE FACES AGAINST THE 50 FT LIMIT',
      SIMULATED,
      '',
      `Limit staked 17 September 2026, L1 to L${limit.length}: 50.00 ft inside the west and south lines of Tract C,`,
      'ASLS 84-12, between the corners found (202 to 206 and 202 to 201). Distances are from',
      'each crest shot of 16 September to the limit line, feet. All are on the pit side of it.',
      '',
      `West face: ${westFace.length} crest shots. Least ${(least(westFace).d / FT).toFixed(1)} ft at ${least(westFace).p.name}.`,
      'Shot   To limit',
      ...westFace.sort((a, b) => b.p.n - a.p.n).map(line),
      '',
      `South face: ${southFace.length} crest shots. Least ${(least(southFace).d / FT).toFixed(1)} ft at ${least(southFace).p.name}.`,
      'Shot   To limit',
      ...southFace.sort((a, b) => a.p.e - b.p.e).map(line),
      '',
      'Lot corner 205 (Lots 15 and 16, Block 1) was searched for and not found. 204 is bent.',
      '',
    ].join('\r\n'),
  );

  // The drawing: contours from the shots, the faces, the piles, the tract and the limit.
  {
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const ground3 = topo.filter((p) => ['CRST', 'BTOE', 'GND', 'HRD', 'SBM', 'SPT', 'SPS', 'EW', 'DRD', 'WDS', 'MSP'].includes(kindOf(p)));
    // Each line as it was coded: a new one wherever a shot says so.
    const strings: { code: string; nodes: number[] }[] = [];
    const open = new Map<string, number[]>();
    ground3.forEach((p, i) => {
      const id = lineOf(p);
      if (!id || ['GND', 'SPS', 'MSP'].includes(kindOf(p))) return;
      if (/ BL\b/.test(p.code) || !open.has(id)) {
        const nodes: number[] = [];
        strings.push({ code: kindOf(p), nodes });
        open.set(id, nodes);
      }
      open.get(id)!.push(i);
    });
    const ring = (code: string) => code === 'SPT' || code === 'EW';
    const breaks: BreaklineInput[] = strings.filter((l) => l.nodes.length > 1).map((l, i) => ({ id: i, code: l.code, nodes: l.nodes, closed: ring(l.code) }));
    const tin = buildSurface(ground3.map((p) => ({ x: p.e, y: p.n, z: p.z, id: p.name })), breaks, { maxEdge: 45 });
    const dxf = new Dxf().layer('TRACT', 1).layer('TRACT-TEXT', 1).layer('LIMIT', 6, 'DASHED').layer('CONT-MAJOR', 30).layer('CONT-MINOR', 8).layer('CREST', 3).layer('TOE', 5).layer('ROAD', 7).layer('PILES', 2).layer('PILES-TEXT', 2).layer('WATER', 4).layer('NOTE', 7);
    for (const c of tinContours(tin, 2, FT, 5)) dxf.polyline(c.index ? 'CONT-MAJOR' : 'CONT-MINOR', c.coords.map(([x, y]): Xy => [x / FT, y / FT]));
    const layerOf: Record<string, string> = { CRST: 'CREST', BTOE: 'TOE', HRD: 'ROAD', DRD: 'ROAD', SBM: 'ROAD', SPT: 'PILES', EW: 'WATER' };
    for (const l of strings) {
      const layer = layerOf[l.code];
      if (layer && l.nodes.length > 1) dxf.polyline(layer, l.nodes.map((i) => xy(ground3[i])), ring(l.code));
    }
    for (const v of volumes) {
      const pile = s.piles.find((p) => p.id === v.id)!;
      dxf.text('PILES-TEXT', xy(pile.center), 9, v.id, 0, 1).text('PILES-TEXT', [pile.center.e / FT, pile.center.n / FT - 13], 6, `${commas(yards(v))} CY`, 0, 1);
    }
    const label = (layer: string, a: Grid, b: Grid, text: string, heightFt: number, above = 1) => {
      const az = azimuth(a, b);
      const rot = az <= 180 ? 90 - az : 270 - az;
      const mid = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
      const up = above * heightFt * 0.9 * FT;
      dxf.text(layer, xy({ n: mid.n + up * Math.cos(rot * (Math.PI / 180)), e: mid.e - up * Math.sin(rot * (Math.PI / 180)) }), heightFt, text, rot, 1);
    };
    const course = (a: string, b: string) => {
      dxf.line('TRACT', xy(at(a)), xy(at(b)));
      label('TRACT-TEXT', at(a), at(b), `${bearing(azimuth(at(a), at(b)))}  ${usft(dist(at(a), at(b)), 2)}'`, 9);
    };
    for (const [a, b] of [['201', '202'], ['202', '203'], ['203', '204'], ['204', '206'], ['206', '207'], ['207', '201']]) course(a, b);
    for (const f of found) dxf.circle('TRACT', xy(f.pos), 4).text('TRACT-TEXT', [f.pos.e / FT + 7, f.pos.n / FT + 5], 7, f.name);
    dxf.text('TRACT-TEXT', xy(px(735, 150)), 14, 'TRACT C, ASLS 84-12', 0, 1);
    dxf.polyline('LIMIT', [xy(northEnd), xy(limitCorner), xy(polar(limitCorner, azSouth, ft(700)))]);
    label('LIMIT', limitCorner, northEnd, "LIMIT OF DIGGING, 50.00' FROM TRACT LINE", 7, -1.5);
    // Stake names go on the tract line's side of the limit, clear of the pit and of the line's own label.
    for (const [i, p] of staked.entries()) dxf.circle('LIMIT', xy(p), 2).text('LIMIT', i < 12 ? [p.e / FT - 19, p.n / FT - 2] : i === 12 ? [p.e / FT - 19, p.n / FT - 11] : [p.e / FT - 6, p.n / FT - 12], 5, p.name);
    const noteAt = px(240, 1130);
    const notes = [
      'KINGS RIVER PIT, TRACT C, ASLS 84-12. FIELD WORK 15 TO 17 SEPTEMBER 2026.',
      'COORDINATES AND ELEVATIONS ARE ON THE 2011 SITE GRID BY GNSS SITE CALIBRATION, U.S. SURVEY FEET.',
      'CONTOUR INTERVAL 2 FT. BEARINGS ARE GRID. TRACT LINES ARE BETWEEN MONUMENTS FOUND.',
      'CORNER 205 WAS SEARCHED FOR AND NOT FOUND. THE TRACT LINE THERE RUNS 204 TO 206.',
      SIMULATED.toUpperCase(),
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [noteAt.e / FT, noteAt.n / FT - i * 14], 8, text);
    book.add(OFFICE, 'KRP PIT 2026-09.dxf', dxf.toString());
  }

  // What the scene knows and the crew does not: how good the volumes came out.
  if (process.env.SHOWCASE_QA) {
    for (const v of volumes) {
      const pile = s.piles.find((p) => p.id === v.id)!;
      let truth = 0;
      for (let n = s.box.n0; n < s.box.n1; n += 0.5) for (let e = s.box.e0; e < s.box.e1; e += 0.5) truth += pile.height({ n, e }) * 0.25;
      console.log(`${v.id}: measured ${Math.round(v.volume)} m3, scene ${Math.round(truth)} m3, ${v.shots} shots, ${(v.high / FT).toFixed(1)} ft high`);
    }
    console.log(`west face least ${(least(westFace).d / FT).toFixed(1)} ft, south face least ${(least(southFace).d / FT).toFixed(1)} ft`);
  }
  return book;
}
