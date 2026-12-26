// Highway 1 at Scott Creek, Santa Cruz County, California: a site survey
// for a bridge, of the kind a transportation crew makes before design.
// Four field days: control by network RTK tied to a published mark, the
// road and the bridge by total station, the channel and lagoon by RTK, and
// under the deck by total station again.
//
// The road, its stripes, the bridge deck and the water are where the aerial
// photo and the USGS elevation model have them. What a camera and lidar
// cannot see (the bed under the water, the underside of the bridge, signs,
// rail, a culvert) is made up to fit.

import { Book } from '../lib/book.ts';
import { Corridor } from '../lib/corridor.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { fetchDatasheets } from '../lib/fetch.ts';
import { FT, ZONES, dist, toGrid, type Grid, type Grid3 } from '../lib/geo.ts';
import { fetchPicture } from '../lib/image.ts';
import { INSTRUMENTS, Job, RECEIVERS } from '../lib/job.ts';
import { clip, lengthOf, smooth, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { contours, waterBed } from '../lib/terrain.ts';
import { brightRuns, onStripe, pavementEdge, stripeOffsets } from '../lib/trace.ts';

/** The yellow centerline, picked roughly off the aerial photo from north to south. */
const ROUGH: [number, number][] = [
  [37.0420174, -122.2306064],
  [37.041721, -122.2302688],
  [37.0414192, -122.2299379],
  [37.0410796, -122.2295733],
  [37.0407342, -122.2291526],
  [37.0404086, -122.2287474],
  [37.0400637, -122.2283423],
  [37.039742, -122.2280794],
  [37.039424, -122.2277823],
  [37.0391275, -122.227546],
  [37.0388419, -122.2273637],
];

/** The lagoon as the lidar found it, and as the crew found it on the day in the channel. */
const LIDAR_WATER = 1.22;
const WATER = 1.46;

const CONTROL_FILE = 'SCOTT CR CONTROL.csv';
const RECORD_FILE = 'HPGN.csv';

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('scott-creek');
  const site = await Site.open({ zone, lat: 37.0405, lon: -122.229, halfN: 330, halfE: 330, seed: 'scott', pixel: 1 });
  const pic = await fetchPicture(site.bbox, 0.12);

  // ------------------------------------------------------------ the road, off the photo
  const cl = onStripe(site, pic, ROUGH.map(([la, lo]) => site.fromWgs(la, lo)).reverse());
  const total = lengthOf(cl);
  const [b0, b1] = brightRuns(site, pic, cl)[0];
  const [S0, S1] = [38, total - 12];
  const wl = stripeOffsets(site, pic, cl, { paint: 'white', near: -3.6, window: 1.3 });
  const wr = stripeOffsets(site, pic, cl, { paint: 'white', near: 3.6, window: 1.3 });
  const acLeft = pavementEdge(site, pic, cl, { start: (s) => wl(s) - 0.3, dir: -1, max: 10 });
  const acRight = pavementEdge(site, pic, cl, { start: (s) => wr(s) + 0.3, dir: 1, max: 7 });
  // The deck is 8.84 m between the faces of its barriers; the pavement meets it there.
  const HALF = 4.42;
  const nearBridge = (s: number) => Math.max(0, 1 - Math.max(0, s < b0 ? b0 - s : s > b1 ? s - b1 : 0) / 9);
  const acL = (s: number) => acLeft(s) + (-HALF - acLeft(s)) * nearBridge(s);
  const acR = (s: number) => acRight(s) + (HALF - acRight(s)) * nearBridge(s);

  // ------------------------------------------------------------ the ground
  const box = { n0: site.center.n - 322, n1: site.center.n + 322, e0: site.center.e - 322, e1: site.center.e + 322 };
  const cor = new Corridor(cl, { ground: (p) => site.bare(p), bridges: [[b0, b1]] });
  const bed = waterBed({ z: (p) => site.bare(p), level: LIDAR_WATER + 0.04, box, depth: 0.9, scale: 4.5, seed: 11 });
  const base = (p: Grid) => bed(p, site.bare(p));
  const seat = (end: 0 | 1) => cor.zPave(end ? b1 : b0, 0) - 1.6;
  /** The ground, with a bed under the lagoon and the fill sloping down under each end of the bridge. */
  const ground = (p: Grid): number => {
    const z = base(p);
    const { s, o } = cor.sOf(p);
    if (Math.abs(o) > 6 || s < b0 - 0.5 || s > b1 + 0.5) return z;
    for (const end of [0, 1] as const) {
      const face = end ? b1 - 1.2 : b0 + 1.2;
      const toe = end ? b1 - 8.5 : b0 + 8.5;
      if (end ? s >= face : s <= face) return seat(end);
      if (end ? s >= toe : s <= toe) return seat(end) + ((base(cor.pt(toe, o)) - seat(end)) * Math.abs(s - face)) / 7.3;
    }
    return z;
  };
  /** What a line of sight has to clear. */
  const surface = (p: Grid): number => {
    const { s, o } = cor.sOf(p);
    if (s >= b0 && s <= b1 && Math.abs(o) <= HALF + 0.5) return cor.zPave(s, o) + (Math.abs(o) > HALF ? 0.81 : 0);
    return ground(p);
  };
  const sees = (from: Grid3, to: Grid3): boolean => {
    const d = dist(from, to);
    const [h0, h1] = [from.z + 1.55, to.z + 1.9];
    for (let x = 2; x < d - 1.5; x += 1.5) {
      const t = x / d;
      if (surface({ n: from.n + (to.n - from.n) * t, e: from.e + (to.e - from.e) * t }) + 0.1 > h0 + (h1 - h0) * t) return false;
    }
    return true;
  };
  const paved = (s: number, o: number) => (s < b0 || s > b1 ? o >= acL(s) && o <= acR(s) : Math.abs(o) <= HALF);
  /** The top of whatever is there: pavement where there is pavement. */
  const top = (p: Grid): number => {
    const { s, o } = cor.sOf(p);
    return paved(s, o) ? cor.zPave(s, o) : ground(p);
  };
  const paveZ = (p: Grid) => cor.zAt(p);
  const at3 = (s: number, o: number): Grid3 => {
    const p = cor.pt(s, o);
    return { ...p, z: top(p) };
  };

  // The fill slopes: where each starts and where it meets the beach or the marsh.
  const edgeW = (s: number) => acL(s) - 0.4;
  const edgeE = (s: number) => acR(s) + 0.4;
  const breaks = (sideSign: 1 | -1, from: number, to: number) => {
    const b = cor.sideBreaks({ from, to, start: (s) => Math.abs(sideSign > 0 ? edgeE(s) : edgeW(s)), reach: 26, sideSign, every: 4, steep: 0.27 });
    const tidy = (lines: Line[]) => lines.filter((l) => lengthOf(l) > 14).map((l) => smooth(l, 2));
    return { tops: tidy(b.tops), toes: tidy(b.toes) };
  };
  const slopes = { ws: breaks(-1, S0, b0 - 7), es: breaks(1, S0, b0 - 7), wn: breaks(-1, b1 + 7, S1), en: breaks(1, b1 + 7, S1) };

  // ------------------------------------------------------------ control
  interface Control {
    name: string;
    mark: Grid3;
    published: Grid3;
    attrs: Record<string, string>;
  }
  const control: Control[] = [];
  const addControl = (name: string, s: number, o: number, nail: boolean) => {
    const mark = at3(s, o);
    const noise = rng.fork(`cp${name}`);
    control.push({
      name,
      mark,
      // The office adjustment lands within a few millimeters of the mark, never on it.
      published: { n: mark.n + noise.normal(0, 0.003), e: mark.e + noise.normal(0, 0.003), z: mark.z + noise.normal(0, 0.005) },
      attrs: nail ? { Mark: 'Nail and washer', Stamping: `CP ${name}`, 'Set in': 'Pavement', Condition: 'Good' } : { Mark: 'Rebar and cap', Stamping: `CP ${name}`, 'Set in': 'Ground', Condition: 'Good' },
    });
  };
  // Along both shoulders, so each side's slope is seen from its own side.
  addControl('101', 48, acR(48) - 0.45, true);
  addControl('102', 64, acL(64) + 0.9, true);
  addControl('103', 128, acR(128) - 0.45, true);
  addControl('104', 151, acL(151) + 0.7, true);
  addControl('105', 211, acR(211) - 0.4, true);
  addControl('106', 221, acL(221) + 0.4, true);
  addControl('107', 297, acR(297) - 0.4, true);
  addControl('108', 303, acL(303) + 0.4, true);
  addControl('109', 363, acR(363) - 0.45, true);
  addControl('110', 371, acL(371) + 0.4, true);
  addControl('111', 431, acR(431) - 0.45, true);
  addControl('112', 425, acL(425) + 0.4, true);
  // Down at the water, to see under the deck.
  addControl('113', 258, -31, false);
  addControl('114', 228, 20, false);
  addControl('115', 288, 20, false);
  const marks = new Map<string, Grid3>(control.map((c) => [c.name, c.mark]));
  const roadControl = control.filter((c) => Number(c.name) <= 112).map((c) => c.name);

  // The published mark the control is tied to: NGS HT3666, 1.7 km down the highway.
  // Its datasheet position is at epoch 2010.00; the job's system is at 2017.50,
  // and this coast moves about 37 mm a year against the plate the datum rides on.
  const hpgnSheet = toGrid(zone, 37 + 1 / 60 + 41.65214 / 3600, -(122 + 12 / 60 + 58.1782 / 3600));
  const hpgn: Grid3 = { n: hpgnSheet.n + 0.0245 * 7.5, e: hpgnSheet.e - 0.0275 * 7.5, z: 27.192 };
  const hpgnMark: Grid3 = { n: hpgn.n + 0.006, e: hpgn.e - 0.004, z: hpgn.z + 0.009 };
  marks.set('HPGN CA 04 02', hpgnMark);

  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${usft(p.n)},${usft(p.e)},${usft(p.z)},${code}`;

  const book = new Book({
    key: 'ca-scott-creek-bridge',
    name: 'Highway 1 at Scott Creek: bridge site survey',
    blurb: 'Control, road, bridge and channel survey for a coastal highway bridge, over four field days.',
    about:
      'A design survey for a highway bridge over a coastal lagoon in Santa Cruz County. The road, the creek and the ground are real, taken from public elevation data and aerial photos. The field measurements are simulated: nobody made this survey.\n\nDay one sets twelve control points along the shoulders and three at the water by network RTK, tied to a published NGS mark. Days two and three measure the road, its stripes, guardrail, the deck and the fill slopes by total station. Day four is in the water: the lagoon edge, the bed, wetland flags and high water marks by RTK, then the underside of the bridge from the beach.\n\nThe state has a public project of its own to replace this bridge and restore the lagoon. This book is no part of it and uses nothing from it. The wetland flags, the high water marks, the bed of the lagoon and every clearance under the bridge are made up, and say nothing about the real ones.',
    kind: 'Bridge site survey',
    state: 'California',
    place: 'Scott Creek, Santa Cruz County',
    zone,
    sources: ['USGS 3D Elevation Program lidar', 'Esri World Imagery', 'OpenStreetMap contributors', 'NOAA National Geodetic Survey datasheets'],
    tour: ['Turn on the line work and follow the stripes across the bridge', 'Open point 113 and look at the setups made on it', 'Compare the lagoon edge on day four with the aerial photo'],
  });

  const crewKit = { controller: 'DAC212300417', rover: RECEIVERS.r12i('6142R00388'), gun: INSTRUMENTS.s7('37411126', 'S7 37411126') };
  const caster = { mount: 'VRS_RTCM32', host: '10.48.12.30', port: 2101 };

  // ============================================================ day 1: control
  {
    const day = '2026-10-06';
    const job = new Job({ name: 'SCOTT CR CONTROL', zone, project: 'SCR 1 SCOTT CREEK', created: '2026-10-05T15:12:40', controllerSerial: crewKit.controller, projectHeight: 9, geoidN: site.geoidN, rng: rng.fork('job1'), linked: [RECORD_FILE] });
    job.keyIn({ name: 'HPGN CA 04 02', code: 'CP', pos: hpgn, from: RECORD_FILE });
    job.open(`${day}T07:26:10`);
    const crew = new Crew({ job, ground, mode: 'rtk', next: 9000, rng: rng.fork('crew1'), marks, blunder: 0 });
    // Prove the network on the published mark before anything is set from it.
    job.wait(420).startNetworkRtk({ rover: crewKit.rover, ...caster, near: hpgnMark });
    job.wait(150);
    crew.standAt(hpgnMark);
    crew.check('HPGN CA 04 02');
    job.wait(200);
    crew.check('HPGN CA 04 02');
    job.wait(40).endSurvey();
    // Down the highway to the bridge.
    job.wait(780).startNetworkRtk({ rover: crewKit.rover, ...caster, near: control[5].mark });
    job.note('Searched for NGS BM 24.85=269 (HT3652) at the bridge. Not found.');
    const order = ['106', '105', '104', '103', '102', '101', '114', '113', '115', '107', '108', '110', '109', '111', '112'];
    crew.standAt(marks.get('106')!);
    for (const name of order) {
      const c = control.find((x) => x.name === name)!;
      // Drive the rebar or set the nail, stamp it, paint it up.
      job.wait(crew.rng.uniform(c.attrs.Mark === 'Rebar and cap' ? 380 : 170, c.attrs.Mark === 'Rebar and cap' ? 640 : 330));
      crew.shot('CP', c.mark, { name, kind: 'observed', attrs: c.attrs });
    }
    // A second time on every point, with the satellites somewhere else in the sky.
    job.wait(1500);
    for (const name of [...order].reverse()) {
      job.wait(crew.rng.uniform(100, 170));
      crew.check(name);
    }
    job.wait(120).endSurvey();
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
    book.add(day, RECORD_FILE, `${csvRow('HPGN CA 04 02', hpgn, 'CP')}\n`);
    book.add(day, CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
    book.add(day, 'NGS datasheets.ds', await fetchDatasheets(['HT3666', 'HT3652', 'HT1563', 'HT1562'], '2026-10-05'));
  }

  // ============================================================ what is there to measure
  const STRIPE = { Stripe: 'Centerline', Color: 'Yellow', Pattern: 'Double solid', Width: '4 in' };
  const EDGE = { Stripe: 'Edge line', Color: 'White', Pattern: 'Solid', Width: '6 in' };

  /** The road between two stations: everything a crew walks as a line. */
  const roadLines = (sa: number, sb: number): LineWork[] => {
    const lines: LineWork[] = [
      { code: 'STR', line: cor.line(0, sa, sb, 2), z: paveZ, spacing: 15, fuzz: 0.012, attrs: STRIPE },
      { code: 'STR', line: cor.line(wl, sa, sb, 2), z: paveZ, spacing: 15, fuzz: 0.012, attrs: EDGE },
      { code: 'STR', line: cor.line(wr, sa, sb, 2), z: paveZ, spacing: 15, fuzz: 0.012, attrs: EDGE },
    ];
    // Pavement edges stop at the bridge, where the deck takes over.
    for (const [a, b] of [[sa, Math.min(sb, b0 - 0.3)], [Math.max(sa, b1 + 0.3), sb]]) {
      if (b - a < 5) continue;
      lines.push({ code: 'AC', line: cor.line(acL, a, b, 2), z: paveZ, spacing: 12, fuzz: 0.03, attrs: { Part: b < b0 ? 'Parking' : 'Shoulder' }, note: b < b0 ? 'Beach parking, paved and gravel' : undefined });
      lines.push({ code: 'AC', line: cor.line(acR, a, b, 2), z: paveZ, spacing: 12, fuzz: 0.03, attrs: { Part: 'Shoulder' } });
    }
    return lines;
  };

  const inRange = (l: Line, sa: number, sb: number) => {
    const s = cor.sOf(l[Math.floor(l.length / 2)]).s;
    return s >= sa && s <= sb;
  };
  const slopeLines = (sa: number, sb: number): LineWork[] => {
    const out: LineWork[] = [];
    for (const [key, b] of Object.entries(slopes)) {
      const west = key.startsWith('w');
      for (const l of b.tops) if (inRange(l, sa, sb)) out.push({ code: 'HNG', line: l, spacing: 12, fuzz: 0.12, attrs: { Material: west ? 'Rock' : 'Grass' } });
      // The ocean side is armored with rock down to the sand; the lagoon side is brush on fill.
      for (const l of b.toes) if (inRange(l, sa, sb)) out.push(west ? { code: 'RRP', line: l, spacing: 11, fuzz: 0.2, attrs: { 'Rock size': '1/4 ton' } } : { code: 'TOE', line: l, spacing: 12, fuzz: 0.15 });
    }
    return out;
  };

  /** W-beam on each approach, flaring off the barrier's end. */
  const rail = (west: boolean, far: number, near: number): { line: LineWork; ends: PointWork[] } => {
    const off = (s: number) => {
      const edge = west ? acL(s) - 0.45 : acR(s) + 0.45;
      const k = Math.max(0, 1 - Math.abs(s - near) / 7);
      return edge + ((west ? -1 : 1) * (HALF + 0.24) - edge) * k;
    };
    const line = cor.line(off, Math.min(far, near), Math.max(far, near), 1.905);
    const z = (p: Grid) => cor.zAt(p) + 0.71;
    const [a, b] = far < near ? [line[0], line[line.length - 1]] : [line[line.length - 1], line[0]];
    return {
      line: { code: 'GR', line, z, spacing: 7.62, fuzz: 0.02, attrs: { Rail: 'W-beam', Posts: 'Wood', 'Shot at': 'Face of rail', Height: 2.33 } },
      ends: [
        { code: 'GRE', pos: a, z: z(a) - 0.4, attrs: { End: 'Flared terminal' } },
        { code: 'GRE', pos: b, z: z(b), attrs: { End: 'Bridge connection' } },
      ],
    };
  };
  const rails = { se: rail(false, b0 - 41, b0 - 0.3), sw: rail(true, b0 - 30, b0 - 0.3), ne: rail(false, b1 + 38, b1 + 0.3), nw: rail(true, b1 + 34, b1 + 0.3) };

  const deckLines: LineWork[] = [
    { code: 'BDK', line: cor.line(-HALF, b0, b1, 1), z: paveZ, spacing: 9, fuzz: 0.01, note: 'Gutter line at face of barrier' },
    { code: 'BDK', line: cor.line(HALF, b0, b1, 1), z: paveZ, spacing: 9, fuzz: 0.01 },
    { code: 'BRL', line: cor.line(-HALF - 0.23, b0, b1, 1), z: (p) => paveZ(p) + 0.81, spacing: 12, fuzz: 0.015, attrs: { Rail: 'Concrete barrier', 'Shot at': 'Top', Height: 2.67 } },
    { code: 'BRL', line: cor.line(HALF + 0.23, b0, b1, 1), z: (p) => paveZ(p) + 0.81, spacing: 12, fuzz: 0.015, attrs: { Rail: 'Concrete barrier', 'Shot at': 'Top', Height: 2.67 } },
    { code: 'BJT', line: [cor.pt(b0, -HALF), cor.pt(b0, 0), cor.pt(b0, HALF)], z: paveZ, corners: true, fuzz: 0.01, attrs: { Joint: 'Begin bridge', Material: 'Rubber' } },
    { code: 'BJT', line: [cor.pt(b1, -HALF), cor.pt(b1, 0), cor.pt(b1, HALF)], z: paveZ, corners: true, fuzz: 0.01, attrs: { Joint: 'End bridge', Material: 'Rubber' } },
  ];
  const span = (b1 - b0) / 4;
  const deckPoints: PointWork[] = [0.5, 1.5, 2.5, 3.5].flatMap((k) => [-1, 1].map((sign) => ({ code: 'SCP', pos: cor.pt(b0 + k * span, sign * (HALF - 0.14)), dz: 0, z: undefined as number | undefined })));
  for (const p of deckPoints) p.z = paveZ(p.pos) - 0.02;
  const corners: PointWork[] = [
    [b0 - 0.7, -1],
    [b0 - 0.7, 1],
    [b1 + 0.7, -1],
    [b1 + 0.7, 1],
  ].map(([s, sign]) => ({ code: 'DLN', pos: cor.pt(s, sign * (HALF + 0.7)), attrs: { Kind: 'Object marker' } }));

  const signs: PointWork[] = [
    { code: 'SGN', pos: cor.pt(112, acR(112) + 1.7), attrs: { Sign: 'Guide', Reads: 'SCOTT CREEK', Posts: 'One', Post: 'Wood', Faces: 'S' } },
    { code: 'SGN', pos: cor.pt(322, acL(322) - 1.5), attrs: { Sign: 'Guide', Reads: 'SCOTT CREEK', Posts: 'One', Post: 'Wood', Faces: 'N' } },
    { code: 'SGN', pos: cor.pt(84, acL(84) - 0.9), attrs: { Sign: 'Parking', Reads: 'NO OVERNIGHT PARKING', Posts: 'One', Post: 'Square tube', Faces: 'E' } },
    { code: 'SGN', pos: cor.pt(398, acR(398) + 1.4), attrs: { Sign: 'Regulatory', Reads: 'NO PARKING ANY TIME', Posts: 'One', Post: 'Square tube', Faces: 'N' } },
  ];

  /** Ground shots on the slopes and the flats beside them, in rows across the road. */
  const groundShots = (sa: number, sb: number, r: Rng): PointWork[] => {
    const out: PointWork[] = [];
    for (let s = sa + 3; s < sb - 2; s += r.uniform(7, 10)) {
      if (s > b0 - 3 && s < b1 + 3) continue;
      for (const sign of [-1, 1]) {
        const edge = Math.abs(sign < 0 ? edgeW(s) : edgeE(s)) + 0.8;
        for (let o = edge + r.uniform(1.5, 3.5); o < 27; o += r.uniform(4, 6.5)) {
          const p = cor.pt(s + r.normal(0, 1.2), sign * o);
          const z = ground(p);
          if (!Number.isFinite(z) || z < WATER + 0.25) break;
          out.push({ code: 'GND', pos: p, fuzz: 0.05 });
        }
      }
    }
    return out;
  };

  // The culvert that lets the marsh north of the bridge drain to the beach.
  const lowest = (sFrom: number, sTo: number, oFrom: number, oTo: number): Grid3 => {
    let best: Grid3 | undefined;
    for (let s = sFrom; s <= sTo; s += 1) {
      for (let o = oFrom; o <= oTo; o += 1) {
        const p = cor.pt(s, o);
        const z = site.bare(p);
        if (z > LIDAR_WATER + 0.3 && (!best || z < best.z)) best = { ...p, z };
      }
    }
    return best!;
  };
  const culvertEast = lowest(372, 394, 15, 22);
  const culvertS = cor.sOf(culvertEast).s;
  const culvertWest = lowest(culvertS - 3, culvertS + 3, -22, -17);
  const culvert: PointWork[] = [
    { code: 'CULV1 BL', pos: culvertEast, z: culvertEast.z - 0.28, attrs: { Material: 'Corrugated metal', Size: '36 in', Shape: 'Round', Barrels: 1, 'Shot at': 'Invert' }, linger: 150, fuzz: 0.01, note: 'Inlet, marsh side. Half full of silt.' },
    { code: 'CULV1', pos: culvertWest, z: Math.min(culvertWest.z - 0.2, culvertEast.z - 0.62), linger: 120, fuzz: 0.01, note: 'Outlet at toe of rock, flap gate missing' },
  ];

  /** One day with the instrument on the road. */
  const topoDay = (o: { day: string; name: string; created: string; start: string; from: number; to: number; first: number; weather: { pressure: number; temperature: number }; lines: LineWork[]; points: PointWork[]; begin: string }) => {
    const job = new Job({ name: o.name, zone, project: 'SCR 1 SCOTT CREEK', created: o.created, controllerSerial: crewKit.controller, projectHeight: 9, geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE] });
    for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE });
    job.open(o.start);
    job.wait(540).connect(crewKit.gun, o.weather);
    const crew = new Crew({ job, ground, mode: 'ts', next: o.first, rng: rng.fork(`crew ${o.name}`), marks, control: roadControl, sees, reach: 150, rod: { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562), remoteId: 3 } });
    crew.standAt(marks.get(o.begin)!);
    crew.setup(o.begin);
    crew.survey([...roadLines(o.from, o.to), ...slopeLines(o.from, o.to), ...o.lines], [...o.points, ...groundShots(o.from, o.to, rng.fork(`gnd ${o.name}`))], { pickUp: 4 });
    book.add(o.day, `${job.opts.name}.jxl`, job.toJxl());
    return job;
  };

  // ============================================================ day 2: the road south of the bridge, and the deck
  topoDay({
    day: '2026-10-07',
    name: 'SCOTT CR TOPO 1',
    created: '2026-10-06T16:40:12',
    start: '2026-10-07T07:18:30',
    from: S0,
    to: b1,
    first: 1000,
    weather: { pressure: 1017, temperature: 13 },
    begin: '101',
    lines: [rails.se.line, rails.sw.line, ...deckLines],
    points: [...rails.se.ends, ...rails.sw.ends, ...deckPoints, ...corners.slice(0, 2), ...signs.filter((x) => cor.sOf(x.pos).s < b0)],
  });

  // ============================================================ day 3: north of the bridge
  topoDay({
    day: '2026-10-08',
    name: 'SCOTT CR TOPO 2',
    created: '2026-10-08T07:09:55',
    start: '2026-10-08T07:24:05',
    from: b1,
    to: S1,
    first: 2000,
    weather: { pressure: 1014, temperature: 14 },
    begin: '107',
    lines: [rails.ne.line, rails.nw.line],
    points: [...rails.ne.ends, ...rails.nw.ends, ...corners.slice(2), ...signs.filter((x) => cor.sOf(x.pos).s > b1), ...culvert],
  });

  // ============================================================ day 4: the channel, then under the deck
  {
    const day = '2026-10-13';
    const job = new Job({ name: 'SCOTT CR CHANNEL', zone, project: 'SCR 1 SCOTT CREEK', created: '2026-10-12T14:55:31', controllerSerial: crewKit.controller, projectHeight: 9, geoidN: site.geoidN, rng: rng.fork('job4'), linked: [CONTROL_FILE] });
    for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE });
    job.open(`${day}T07:41:20`);
    job.note('Lagoon closed at the beach. Water still, no flow under the bridge.');
    const underDeck = (p: Grid) => {
      const { s, o } = cor.sOf(p);
      return s > b0 - 1 && s < b1 + 1 && Math.abs(o) < HALF + 1.2;
    };
    const sky = (p: Grid) => {
      const { s, o } = cor.sOf(p);
      return s > b0 - 3 && s < b1 + 3 && Math.abs(o) < HALF + 6 ? 0.5 : 0.03;
    };
    const crew = new Crew({ job, ground, mode: 'rtk', next: 3000, rng: rng.fork('crew4'), marks, sky });
    job.wait(600).startNetworkRtk({ rover: crewKit.rover, ...caster, near: marks.get('113')! });
    job.wait(90);
    crew.standAt(marks.get('106')!);
    crew.check('106');
    crew.check('114');

    // The piece of lagoon and beach the bridge design needs.
    const reach = (p: Grid) => {
      const { s, o } = cor.sOf(p);
      return s > b0 - 62 && s < b1 + 66 && Math.abs(o) < 68 && !underDeck(p);
    };
    const corner = (s: number, o: number) => cor.pt(s, o);
    const all = [corner(b0 - 62, -68), corner(b0 - 62, 68), corner(b1 + 66, -68), corner(b1 + 66, 68)];
    const area = { n0: Math.min(...all.map((p) => p.n)), n1: Math.max(...all.map((p) => p.n)), e0: Math.min(...all.map((p) => p.e)), e1: Math.max(...all.map((p) => p.e)) };
    const shore = contours(ground, WATER, area, 1)
      .flatMap((l) => clip(l, reach, 1))
      .filter((l) => lengthOf(l) > 14)
      .map((l) => smooth(l, 1));
    const observed = `WSE ${usft(WATER, 2)} ft, 10/13 AM`;
    const water: LineWork[] = shore.map((l) => ({ code: 'EW', line: l, z: () => WATER, spacing: 7, fuzz: 0.12, attrs: { 'Water body': 'Marsh', Observed: observed } }));

    // Wetland flags the biologist hung along the lagoon side of the fill.
    const flags: LineWork[] = [...slopes.es.toes, ...slopes.en.toes]
      .filter((l) => lengthOf(l) > 30)
      .map((l) => {
        const pts: Grid[] = [];
        const cut = clip(l, reach, 1)[0] ?? [];
        for (let i = 0; i < cut.length; i += crew.rng.int(5, 8)) {
          const { s, o } = cor.sOf(cut[i]);
          pts.push(cor.pt(s, o + crew.rng.uniform(1.5, 3.5)));
        }
        return { code: 'WET', line: pts, corners: true, fuzz: 0.03, attrs: { Type: 'Wetland', 'Delineated by': 'Project biologist' }, note: 'Pink flags, numbered from the south' } as LineWork;
      })
      .filter((l) => l.line.length > 2);

    // The bed, waded: rows across the water wherever it is not over the waders.
    const bedShots: PointWork[] = [];
    const r = rng.fork('bed');
    for (let s = b0 - 58; s < b1 + 62; s += r.uniform(6, 8.5)) {
      for (let o = -64; o < 66; o += r.uniform(5.5, 8)) {
        const p = cor.pt(s + r.normal(0, 1), o + r.normal(0, 1));
        const z = ground(p);
        if (!reach(p) || !(z < WATER - 0.08) || z < WATER - 1.12) continue;
        bedShots.push({ code: 'BED', pos: p, fuzz: 0.1, attrs: bedShots.length ? undefined : { Bed: 'Sand' } });
      }
    }
    // Beach and marsh ground around it.
    const flats: PointWork[] = [];
    for (let s = b0 - 56; s < b1 + 60; s += r.uniform(8, 11)) {
      for (let o = -62; o < 64; o += r.uniform(7, 10)) {
        const p = cor.pt(s + r.normal(0, 1.5), o + r.normal(0, 1.5));
        const z = ground(p);
        if (!reach(p) || !(z > WATER + 0.12) || z > 4.6 || Math.abs(o) < 20) continue;
        flats.push({ code: 'GND', pos: p, fuzz: 0.1, attrs: flats.length ? undefined : { Ground: o < 0 ? 'Sand' : 'Mud' } });
      }
    }
    const surfacePts: PointWork[] = [
      { code: 'WSE', pos: corner(b0 - 4, 14), z: WATER, attrs: { 'Water body': 'Marsh', Observed: '08:20' }, fuzz: 0.3 },
      { code: 'WSE', pos: corner(b1 + 2, -19), z: WATER + 0.004, attrs: { 'Water body': 'Marsh', Observed: '10:55' }, fuzz: 0.3 },
    ];
    // Last winter's drift line, on the lagoon side of the fill.
    const drift = contours(ground, 3.34, area, 1)
      .flatMap((l) => clip(l, (p) => reach(p) && cor.sOf(p).o > 9 && cor.sOf(p).o < 30, 1))
      .filter((l) => lengthOf(l) > 8)
      .slice(0, 3);
    const highWater: PointWork[] = drift.map((l, i) => ({ code: 'HWM', pos: l[Math.floor(l.length / 2)], attrs: { Mark: 'Debris line', Event: 'Winter 2025-26' }, fuzz: 0.2, linger: 60, note: i ? undefined : 'Drift and kelp caught in the brush' }));
    crew.survey([...water, ...flags], [...bedShots, ...flats, ...surfacePts, ...highWater], { pickUp: 3 });
    crew.check('113');
    job.wait(150).endSurvey();

    // Lunch, then the instrument on the beach to see under the deck.
    job.wait(2700).connect(crewKit.gun, { pressure: 1016, temperature: 16 });
    const gun = new Crew({ job, ground, mode: 'ts', next: 3600, rng: rng.fork('crew4b'), marks, control: ['113', '114', '115'], reach: 120, checkSetups: false, rod: { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562), remoteId: 3 } });
    gun.standAt(marks.get('113')!);
    gun.setup('113', '114');
    const soffit = (p: Grid) => paveZ(p) - 1.37;
    const piers = [1, 2, 3].map((k) => b0 + k * span);
    const under: LineWork[] = [
      ...[-1, 1].map((sign): LineWork => ({ code: 'SOF', line: cor.line(sign * (HALF + 0.3), b0 + 1.3, b1 - 1.3, 1), z: soffit, spacing: 6.2, fuzz: 0.04, reflectorless: true, attrs: { Member: 'Girder bottom', Material: 'Concrete' } })),
      ...[0, 1].map((end): LineWork => {
        const s = end ? b1 - 1.2 : b0 + 1.2;
        return { code: 'ABT', line: [cor.pt(s, -HALF), cor.pt(s, 0), cor.pt(s, HALF)], z: () => seat(end as 0 | 1), corners: true, fuzz: 0.03, reflectorless: true, attrs: { 'Shot at': 'Top of seat', Material: 'Concrete' } };
      }),
      // Both noses of each pier wall, at the water.
      ...piers.flatMap((s) => [-1, 1].map((sign): LineWork => ({ code: 'PIER', line: [cor.pt(s - 0.3, sign * (HALF + 0.25)), cor.pt(s + 0.3, sign * (HALF + 0.25))], z: () => WATER + 0.06, corners: true, fuzz: 0.02, reflectorless: true, attrs: { 'Shot at': 'At ground', Shape: 'Wall pier' }, note: sign < 0 && s === piers[0] ? 'At water line' : undefined }))),
      ...[0, 1].flatMap((end) =>
        [-1, 1].map((sign): LineWork => {
          const s = end ? b1 : b0;
          const out = end ? 1 : -1;
          const line = [cor.pt(s - out * 0.3, sign * (HALF + 0.55)), cor.pt(s + out * 2.2, sign * (HALF + 1.6)), cor.pt(s + out * 4.4, sign * (HALF + 2.9))];
          const len = lengthOf(line);
          const zTop = cor.zPave(s, sign * HALF) - 0.35;
          return { code: 'WGW', line, z: (_p, d) => zTop - (zTop - (ground(line[2]) + 0.3)) * (d / len), corners: true, fuzz: 0.03, reflectorless: true, attrs: { 'Shot at': 'Top', Material: 'Concrete' } };
        }),
      ),
    ];
    const underGround: PointWork[] = [];
    for (let s = b0 + 1.6; s < b1 - 1.2; s += r.uniform(3.6, 5.2)) {
      for (const o of [-3.6, 0, 3.6]) {
        const p = cor.pt(s + r.normal(0, 0.4), o + r.normal(0, 0.4));
        if (ground(p) < WATER - 1.12) continue;
        underGround.push({ code: 'UGS', pos: p, fuzz: 0.08 });
      }
    }
    const lowChord: PointWork[] = [0.5, 1.5, 2.5, 3.5].map((k) => {
      const p = cor.pt(b0 + k * span, 0);
      return { code: 'LOWC', pos: p, z: soffit(p), reflectorless: true, fuzz: 0.3, attrs: { Clearance: Number(((soffit(p) - WATER) / FT).toFixed(1)), Over: 'Water' } };
    });
    gun.survey(under, [...underGround, ...lowChord], { pickUp: 2 });
    book.add(day, `${job.opts.name}.jxl`, job.toJxl());
  }

  return book;
}
