// Sections 14 and 23, Township 4 North, Range 43 East, Mount Diablo Meridian,
// Nye County, Nevada: the corners of two sections of open desert found by
// base and rover RTK, and a block of eight lode mining claims staked from a
// list of design positions.
//
// The township is real, and the land is public land managed by the Bureau of
// Land Management. The positions the simulated crew searches from are the
// BLM's own published coordinates for the township's corners (CadNSDI), which
// that data says are good to between 50 and 230 feet. Where the crew finds
// each monument, what it looks like and how it is stamped are made up, and
// so are the claims: there is no OFV claim block. No field measurement here
// was made by anyone.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, ZONES, azimuth, bearing, combinedScale, dist, gridScale, polar, type Grid, type Grid3 } from '../lib/geo.ts';
import { Job, RECEIVERS, type Attrs } from '../lib/job.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const PLSS_POINTS = 'https://gis.blm.gov/nvarcgis/rest/services/BLM_Nevada_Public_Land_Survey_System/PLSS_Point/MapServer/0';
const TOWNSHIP = 'NV210040N0430E0';

/** A corner of the public land survey that the crew looks for. */
interface Corner {
  /** The corner's number in the BLM's data: 540400 is 40 chains east and no chains north of the corner of sections 15, 14, 22 and 23. */
  id: string;
  /** Its point name in the jobs. */
  name: string;
  what: string;
  kind: 'Section corner' | 'Quarter corner';
  stamp: string;
  found: boolean;
  /** How far the BLM's coordinates are trusted, as its data puts it. */
  loose?: boolean;
}

const CORNERS: Corner[] = [
  { id: '540400', name: '302', what: 'S 1/4 cor. sec. 14', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S14 S23 1962', found: true },
  { id: '500400', name: '301', what: 'Cor. secs. 15, 14, 22 and 23', kind: 'Section corner', stamp: 'T4N R43E S15 S14 S22 S23 1962', found: true },
  { id: '500340', name: '304', what: 'W 1/4 cor. sec. 23', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S22 S23 1962', found: true, loose: true },
  { id: '540300', name: '305', what: 'S 1/4 cor. sec. 23', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S23 S26 1962', found: true, loose: true },
  { id: '600300', name: '306', what: 'Cor. secs. 23, 24, 26 and 25', kind: 'Section corner', stamp: 'T4N R43E S23 S24 S26 S25 1962', found: true },
  { id: '600340', name: '307', what: 'E 1/4 cor. sec. 23', kind: 'Quarter corner', stamp: '', found: false },
  { id: '600400', name: '303', what: 'Cor. secs. 14, 13, 23 and 24', kind: 'Section corner', stamp: 'T4N R43E S14 S13 S23 S24 1962', found: true },
  { id: '500440', name: '308', what: 'W 1/4 cor. sec. 14', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S15 S14 1962', found: true },
  { id: '540500', name: '309', what: 'N 1/4 cor. sec. 14', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S11 S14 1962', found: true, loose: true },
  { id: '600440', name: '310', what: 'E 1/4 cor. sec. 14', kind: 'Quarter corner', stamp: 'T4N R43E 1/4 S14 S13 1962', found: true, loose: true },
];

/** Where two lines cross. */
function crossing(a1: Grid, a2: Grid, b1: Grid, b2: Grid): Grid {
  const [dn1, de1, dn2, de2] = [a2.n - a1.n, a2.e - a1.e, b2.n - b1.n, b2.e - b1.e];
  const t = ((b1.n - a1.n) * de2 - (b1.e - a1.e) * dn2) / (dn1 * de2 - de1 * dn2);
  return { n: a1.n + t * dn1, e: a1.e + t * de1 };
}

export async function build(): Promise<Book> {
  const zone = ZONES.nvCentral;
  const rng = new Rng('nv-claims');
  const site = await Site.open({ zone, lat: 38.1939, lon: -117.1207, halfN: 1830, halfE: 1080, seed: 'nv-claims', pixel: 2, osm: false });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });

  // A place read off the aerial photo of the claim block: pixels of a picture
  // 1400 wide, 0.886 m to the pixel, centered on the altered ground.
  const BLOCK = { lat: 38.1928, lon: -117.125 };
  const px = (x: number, y: number): Grid => {
    const [e, n] = [(x - 700) * 0.886, (700 - y) * 0.886];
    return site.fromWgs(BLOCK.lat + n / 110950, BLOCK.lon + e / (111320 * Math.cos(BLOCK.lat * (Math.PI / 180))));
  };
  /** The highest ground near a place: where a crew puts a control point. */
  const knob = (near: Grid, reach: number): Grid => {
    let best = near;
    for (let dn = -reach; dn <= reach; dn += 4) for (let de = -reach; de <= reach; de += 4) if (Math.hypot(dn, de) <= reach && ground({ n: near.n + dn, e: near.e + de }) > ground(best)) best = { n: near.n + dn, e: near.e + de };
    return best;
  };

  // ---------------------------------------------------------------- the public land survey
  const gcdb = new Map<string, Grid>();
  for (const f of await site.layer(PLSS_POINTS, `PLSSID='${TOWNSHIP}'`)) {
    const id = String(f.attributes.POINTID ?? '').split('_')[1];
    if (id && f.point) gcdb.set(id, f.point);
  }
  for (const c of CORNERS) if (!gcdb.has(c.id)) throw new Error(`The BLM's data has no corner ${c.id} here`);
  // The published coordinates miss the ground by a few meters, mostly all the same way.
  const miss = rng.fork('miss');
  const common = { n: -6.4, e: 10.9 };
  const truth = new Map<string, Grid3>();
  for (const c of CORNERS) {
    const g = gcdb.get(c.id)!;
    const sd = c.loose ? 8 : 3.2;
    // The top of the cap stands a little above the ground.
    truth.set(c.name, on({ n: g.n + common.n + miss.normal(0, sd), e: g.e + common.e + miss.normal(0, sd) }, miss.uniform(0.12, 0.3)));
  }

  // ---------------------------------------------------------------- control
  const control = [
    { name: '100', at: knob(px(700, 640), 60), stamp: 'CP 100' },
    { name: '101', at: knob(px(330, 640), 50), stamp: 'CP 101' },
    { name: '102', at: knob(px(1050, 1000), 50), stamp: 'CP 102' },
    { name: '103', at: knob(px(760, 300), 50), stamp: 'CP 103' },
  ].map((c) => {
    const mark = on(c.at, 0.03);
    const pub = rng.fork(`cp${c.name}`);
    return { ...c, mark, published: { n: mark.n + pub.normal(0, 0.004), e: mark.e + pub.normal(0, 0.004), z: mark.z + pub.normal(0, 0.008) }, attrs: { Mark: 'Rebar and cap', Stamping: c.stamp, 'Set in': 'Ground', Condition: 'Good' } as Attrs };
  });
  const cp = (name: string) => control.find((c) => c.name === name)!;
  const marks = new Map<string, Grid3>([...control.map((c): [string, Grid3] => [c.name, c.mark]), ...truth]);

  // ---------------------------------------------------------------- the claims
  // Eight lode claims in two rows of four, each 1500 feet long and 600 wide
  // on the ground, laid out on true north around the altered ground.
  const blockCenter = px(700, 700);
  const north = gridScale(zone, blockCenter.n, blockCenter.e).convergence;
  const toGrid = combinedScale(zone, blockCenter.n, blockCenter.e, ground(blockCenter));
  const lay = (eastFt: number, northFt: number): Grid => polar(polar(blockCenter, north + 90, ft(eastFt) * toGrid), north, ft(northFt) * toGrid);
  const claimName = (row: number, col: number) => `OFV ${row * 4 + col + 1}`;
  interface Design {
    name: string;
    pos: Grid;
    /** What it is to each claim it belongs to. */
    marking: string;
    claims: string;
    monument: boolean;
  }
  const design: Design[] = [];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 5; i++) {
      const parts: string[] = [];
      const claims: string[] = [];
      for (const r of [j - 1, j]) for (const c of [i - 1, i]) if (r >= 0 && r < 2 && c >= 0 && c < 4) (parts.push(`${claimName(r, c)} ${j === r ? 'S' : 'N'}${i === c ? 'W' : 'E'}`), claims.push(claimName(r, c)));
      design.push({ name: `C${j * 5 + i + 1}`, pos: lay(-1200 + i * 600, -1500 + j * 1500), marking: parts.join(', '), claims: claims.join(', '), monument: false });
    }
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) design.push({ name: `LM${r * 4 + c + 1}`, pos: lay(-900 + c * 600, -750 + r * 1500), marking: `${claimName(r, c)} LOC MON`, claims: claimName(r, c), monument: true });
  // The corner that falls deepest in a wash gets a witness post on the line instead.
  const incised = (p: Grid) => ground(p) - [0, 60, 120, 180, 240, 300].reduce((s, az) => s + ground(polar(p, az, 14)), 0) / 6;
  const inWash = design.filter((d) => !d.monument).sort((a, b) => incised(a.pos) - incised(b.pos))[0];
  const holes = [
    { id: 'OFV-26-01', at: px(640, 700), az: 270, dip: -60, depth: 500 },
    { id: 'OFV-26-02', at: px(722, 762), az: 270, dip: -60, depth: 500 },
    { id: 'OFV-26-03', at: px(803, 822), az: 270, dip: -60, depth: 600 },
    { id: 'OFV-26-04', at: px(884, 764), az: 90, dip: -55, depth: 450 },
    { id: 'OFV-26-05', at: px(946, 852), az: 90, dip: -55, depth: 450 },
    { id: 'OFV-26-06', at: px(1004, 941), az: 270, dip: -70, depth: 700 },
  ];

  // ---------------------------------------------------------------- what else is on the ground
  const mainWash = [[200, 200], [215, 300], [205, 360], [250, 430], [300, 560], [380, 680], [450, 720], [520, 790], [600, 830], [690, 880], [770, 900], [830, 960], [880, 1050], [950, 1180], [1060, 1260], [1090, 1330], [1100, 1400]].map(([x, y]) => px(x, y));
  const northWash = [[905, 60], [915, 140], [895, 260], [890, 400], [870, 500], [830, 580], [800, 640], [790, 760], [780, 895]].map(([x, y]) => px(x, y));
  const ridge = [[470, 150], [476, 230], [484, 310], [498, 400], [512, 470]].map(([x, y]) => px(x, y));
  const pits = [
    { at: px(702, 722), size: '8 ft across, 4 ft deep', note: 'Old prospect pit in red altered rock. Dump on the downhill side.' },
    { at: px(907, 791), size: '10 ft by 6 ft, 5 ft deep', note: 'Old prospect pit. Quartz float on the dump.' },
    { at: px(962, 933), size: '6 ft across, 3 ft deep', note: 'Shallow pit, sloughed in.' },
  ];
  const oldPosts = [
    { at: px(688, 705), note: 'Old 4x4 post lying down by the pit. No notice, no markings left.' },
    { at: px(1012, 868), note: 'Rotted 4x4 post in a mound of stone. Tobacco tin, empty.' },
  ];

  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid & { z?: number }, code: string) => `${name},${usft(p.n)},${usft(p.e)},${p.z === undefined ? '' : usft(p.z)},${code}`;

  const book = new Book({
    key: 'nv-section-claims',
    name: 'Sections 14 and 23, T. 4 N., R. 43 E.: corner search and lode claim staking',
    blurb: 'Open desert north of Tonopah: ten corners of the public land survey searched for by RTK, then a block of eight lode claims staked.',
    about:
      'A survey for a block of eight lode mining claims on public land in the hills north of Tonopah, Nevada. Before the claims can be mapped, the corners of the two sections they lie in have to be found, so the first two days are a search: ten section and quarter corners, each looked for from the BLM\'s published coordinates with a base and rover. Nine are found and one is not, and its place is worked out by proportion between the corners north and south of it.\n\n' +
      'Day two also sets control and aerial targets for a drone flight. Day three stakes the fifteen corner posts and eight location monuments of claims laid out 1500 by 600 feet on true north, with one witness post where a corner falls in a wash. Day four stakes six drill holes and picks up the washes, old prospect pits and old claim posts.\n\n' +
      'The township, the land status and the search coordinates are real and come from the BLM. Where the simulated crew finds each corner, what the monuments look like and how they are stamped are made up, and so are the claims and the drill holes: there is no OFV claim block. Nobody made this survey.',
    kind: 'Public land corner search and mining claim staking',
    state: 'Nevada',
    place: 'Nye County, north of Tonopah',
    zone,
    sources: ['BLM Nevada Public Land Survey System data (CadNSDI): corner coordinates and sections', 'BLM Nevada surface management data', 'USGS 3D Elevation Program', 'Esri World Imagery'],
    tour: [
      'Open point 307, the quarter corner that was searched for and not found, then 311, its position worked out by proportion and searched again on the last day',
      'Open any claim corner, C1 to C15, and read how far the post is from its design position',
      'Turn on the Satellite basemap and follow the washes the crew drove to get around',
      'Open the drawing under Layers to see the claims against the section lines between the found corners',
    ],
  });

  const kit = { controller: 'DAC231800377', rover: RECEIVERS.r12i('6313R00846'), base: RECEIVERS.r10('5741R10228') };
  const PROJECT = 'OFV CLAIMS';
  const CONTROL_FILE = 'OFV CONTROL.csv';
  const SEARCH_FILE = 'BLM SEARCH.csv';
  const FOUND_FILE = 'OFV FOUND.csv';
  const STAKE_FILE = 'OFV STAKING.csv';
  const height = ground(blockCenter);
  const days = ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25'];
  const found: { name: string; pos: Grid3; code: string; attrs: Attrs }[] = [];

  /** A day's job, with the base started on 100 and proved on 101. */
  const start = (o: { name: string; day: string; created: string; open: string; linked: string[]; next: number; baseHeight: number; note?: string }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork(o.name), linked: o.linked });
    for (const c of control.slice(0, days.indexOf(o.day) < 2 ? 2 : 4)) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE, attrs: c.attrs });
    job.open(o.open);
    if (o.note) job.note(o.note);
    const crew = new Crew({ job, ground, mode: 'rtk', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, blunder: 0.002, walk: 2.6 });
    // Tripod up over 100, radio antenna on the mast, then the rover.
    job.wait(rng.fork(`setup ${o.name}`).uniform(900, 1300)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: '100', baseHeight: o.baseHeight });
    crew.standAt(cp('100').mark);
    job.wait(120);
    crew.check('101');
    return { job, crew };
  };
  const monumentAttrs = (c: Corner): Attrs => ({
    Monument: 'Iron post with brass cap',
    Size: '2-1/2 in. cap',
    Marking: c.stamp,
    'Set in': 'Ground',
    Height: Number(((truth.get(c.name)!.z - ground(truth.get(c.name)!)) / FT).toFixed(1)),
    Condition: 'Good',
    Origin: 'Federal resurvey',
    Corner: c.kind,
    'Corner ID': c.what,
    Record: `BLM CadNSDI point ${c.id}`,
  });
  const search = (job: Job, crew: Crew, c: Corner, o: { mound?: boolean; note?: string } = {}) => {
    const r = crew.rng;
    if (!c.found) {
      // An hour with the detector and the shovel before giving it up.
      const g = gcdb.get(c.id)!;
      job.wait(r.uniform(2900, 3900));
      crew.shot('SNF', on(polar(g, r.uniform(0, 360), r.uniform(1.2, 2.6))), { name: c.name, attrs: { Corner: c.kind, 'Corner ID': c.what, Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Tin can and a piece of wire', Record: `BLM CadNSDI point ${c.id}` }, note: 'Searched 150 ft around the BLM position with the detector. Dug at two signals: a can and wire. No post, no mound, no marked stone.' });
      return;
    }
    const t = truth.get(c.name)!;
    job.wait(r.uniform(c.loose ? 1500 : 600, c.loose ? 2900 : 1700));
    const p = crew.shot('FND', t, { name: c.name, kind: 'observed', attrs: monumentAttrs(c), note: o.note });
    found.push({ name: c.name, pos: p, code: 'FND', attrs: monumentAttrs(c) });
    if (o.mound) crew.shot('ACC', on(polar(t, r.uniform(330, 390), r.uniform(0.9, 1.4)), 0.35), { attrs: { Accessory: 'Mound of stone', 'Corner ID': c.what, Condition: 'Good' }, note: 'Mound of stone, 2 ft base, 1.5 ft high, north of the post.' });
  };
  const corner = (name: string) => CORNERS.find((c) => c.name === name)!;

  // ============================================================ day 1: the corners around section 23
  {
    const { job, crew } = start({ name: 'OFV CLAIMS 0922', day: days[0], created: '2026-09-21T15:42:18', open: `${days[0]}T07:04:30`, linked: [CONTROL_FILE, SEARCH_FILE], next: 1000, baseHeight: 1.674, note: 'Base on CP 100. 100 and 101 set 9/15, positions from static sessions that day. Searching from BLM coordinates.' });
    search(job, crew, corner('302'), { mound: true });
    search(job, crew, corner('301'), { mound: true, note: 'Cap is clear. Post leans a little to the east, firm in the ground.' });
    search(job, crew, corner('304'));
    search(job, crew, corner('305'), { mound: true });
    // Lunch at the truck on the way round.
    job.wait(2100);
    search(job, crew, corner('306'), { note: 'On a low ridge. Mound of stone scattered.' });
    search(job, crew, corner('307'));
    search(job, crew, corner('303'), { mound: true });
    job.wait(300);
    crew.check('302');
    job.wait(200);
    crew.check('101');
    crew.standAt(cp('100').mark);
    job.wait(380).endSurvey();
    book.add(days[0], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[0], CONTROL_FILE, `${control.slice(0, 2).map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
    book.add(days[0], SEARCH_FILE, `${CORNERS.map((c) => csvRow(`G${c.id}`, { n: gcdb.get(c.id)!.n, e: gcdb.get(c.id)!.e }, c.kind === 'Section corner' ? 'SC' : 'QC')).join('\n')}\n`);
  }

  // ============================================================ day 2: section 14, the lost corner, control and targets
  const calc: { name: string; pos: Grid3; what: string; note: string; kind: 'Quarter corner' | 'Center quarter corner' }[] = [];
  const targets: { name: string; pos: Grid3 }[] = [];
  {
    const { job, crew } = start({ name: 'OFV CLAIMS 0923', day: days[1], created: '2026-09-22T17:20:41', open: `${days[1]}T06:58:10`, linked: [CONTROL_FILE, SEARCH_FILE, FOUND_FILE], next: 1100, baseHeight: 1.702 });
    for (const f of found) job.keyIn({ name: f.name, code: f.code, pos: f.pos, from: FOUND_FILE, control: false, attrs: f.attrs });
    search(job, crew, corner('308'), { mound: true });
    search(job, crew, corner('309'), { note: 'BLM position is 60 ft off. Found by walking the line north from 302.' });
    search(job, crew, corner('310'), { mound: true, note: 'BLM position is 45 ft off.' });
    // Back at the truck: the lost corner and the centers of the two sections, worked out on the tailgate.
    const at = (name: string) => job.points.get(name)!;
    const g = (id: string) => gcdb.get(id)!;
    const share = dist(g('600400'), g('600340')) / (dist(g('600400'), g('600340')) + dist(g('600340'), g('600300')));
    const lost: Grid = { n: at('303').n + (at('306').n - at('303').n) * share, e: at('303').e + (at('306').e - at('303').e) * share };
    calc.push({ name: '311', pos: on(lost), what: 'E 1/4 cor. sec. 23', kind: 'Quarter corner', note: `Single proportion between 303 and 306, ${(share * 100).toFixed(2)} percent of the way from 303 by the BLM's coordinates. Not set.` });
    calc.push({ name: '312', pos: on(crossing(at('302'), at('305'), at('304'), lost)), what: 'C 1/4 cor. sec. 23', kind: 'Center quarter corner', note: 'Intersection of the lines 302 to 305 and 304 to 311. Not set.' });
    calc.push({ name: '313', pos: on(crossing(at('309'), at('302'), at('308'), at('310'))), what: 'C 1/4 cor. sec. 14', kind: 'Center quarter corner', note: 'Intersection of the lines 309 to 302 and 308 to 310. Not set.' });
    job.wait(3300);
    for (const c of calc) job.keyIn({ name: c.name, code: 'CALC', pos: c.pos, control: false, noElevation: true, attrs: { Corner: c.kind, 'Corner ID': c.what, Why: 'Not required', Note: c.note } });
    job.note('311, 312 and 313 are computed, nothing set at any of them.');
    // Two more control points by the claims, then the targets for the flight.
    for (const name of ['102', '103']) {
      job.wait(crew.rng.uniform(700, 1100));
      cp(name).published = crew.shot('CP', cp(name).mark, { name, kind: 'observed', attrs: cp(name).attrs });
    }
    job.note('Targets for the drone flight: 4 ft checker panels, spiked down at the corners.');
    const spots: [number, number][] = [[330, 215], [1085, 228], [296, 706], [1106, 690], [338, 1186], [1078, 1174], [705, 668]];
    for (const [i, [x, y]] of spots.entries()) {
      const p = on(px(x + crew.rng.normal(0, 6), y + crew.rng.normal(0, 6)), 0.01);
      job.wait(crew.rng.uniform(380, 620));
      const s = crew.shot('GCP', p, { name: `GCP${i + 1}`, kind: 'observed', attrs: { Target: 'Checkerboard', 'Target ID': `GCP${i + 1}` } });
      targets.push({ name: s.name, pos: s });
    }
    for (const [x, y] of [[520, 400], [880, 560], [600, 1010]] as [number, number][]) {
      crew.shot('CKP', on(px(x, y)), { attrs: { On: 'Bare ground' } });
    }
    job.wait(240);
    crew.check('302');
    job.wait(180);
    crew.check('101');
    crew.standAt(cp('100').mark);
    job.wait(420).endSurvey();
    book.add(days[1], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[1], FOUND_FILE, `${[...found.map((f) => csvRow(f.name, f.pos, 'FND')), ...calc.map((c) => csvRow(c.name, { n: c.pos.n, e: c.pos.e }, 'CALC'))].join('\n')}\n`);
    book.add(days[1], 'OFV TARGETS.csv', `${[...control.map((c) => csvRow(c.name, c.published, 'CP')), ...targets.map((t) => csvRow(t.name, t.pos, 'GCP'))].join('\n')}\n`);
  }

  // ============================================================ the office that evening: the claims, as a list and a drawing
  const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
  const at = (name: string): Grid => found.find((f) => f.name === name)?.pos ?? calc.find((c) => c.name === name)!.pos;
  {
    book.add(days[2], STAKE_FILE, `${design.map((d) => `${d.name},${usft(d.pos.n, 2)},${usft(d.pos.e, 2)},,${d.monument ? 'DISC' : 'CLMC'}`).join('\n')}\n${holes.map((h, i) => `DH${i + 1},${usft(h.at.n, 2)},${usft(h.at.e, 2)},,DHC`).join('\n')}\n`);
    book.add(
      days[2],
      'OFV POST TAGS.txt',
      [
        'OFV 1 TO OFV 8 LODE CLAIMS: WHAT GOES ON EACH TAG',
        SIMULATED,
        '',
        'Corner posts',
        ...design.filter((d) => !d.monument).map((d) => `${d.name.padEnd(5)} ${d.marking}`),
        '',
        'Location monuments (notice of location goes in the tube)',
        ...design.filter((d) => d.monument).map((d) => `${d.name.padEnd(5)} ${d.marking}`),
        '',
        'Drill holes (lath and hub)',
        ...holes.map((h, i) => `DH${i + 1}   ${h.id}  az ${h.az}  dip ${h.dip}  ${h.depth} ft`),
        '',
      ].join('\r\n'),
    );
    const dxf = new Dxf().layer('PLSS', 3).layer('PLSS-TEXT', 3).layer('CLAIMS', 1).layer('CLAIMS-CL', 1, 'CENTER').layer('CLAIMS-TEXT', 7).layer('NOTE', 2);
    const label = (layer: string, a: Grid, b: Grid, text: string, heightFt: number, above = 1) => {
      const az = azimuth(a, b);
      const rot = az <= 180 ? 90 - az : 270 - az;
      const mid = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
      const up = above * heightFt * 0.9 * FT;
      dxf.text(layer, xy({ n: mid.n + up * Math.cos(rot * (Math.PI / 180)), e: mid.e - up * Math.sin(rot * (Math.PI / 180)) }), heightFt, text, rot, 1);
    };
    // Section lines between the corners found and worked out, with what was measured along them.
    const course = (a: string, b: string) => {
      dxf.line('PLSS', xy(at(a)), xy(at(b)));
      label('PLSS-TEXT', at(a), at(b), `${bearing(azimuth(at(a), at(b)))}  ${usft(dist(at(a), at(b)) / toGrid, 2)}'`, 28);
    };
    for (const [a, b] of [['301', '302'], ['302', '303'], ['301', '304'], ['303', '311'], ['311', '306'], ['305', '306'], ['301', '308'], ['303', '310'], ['302', '312'], ['312', '305'], ['304', '312'], ['312', '311'], ['302', '313'], ['313', '309'], ['308', '313'], ['313', '310']]) course(a, b);
    for (const c of CORNERS) (c.found ? dxf.circle('PLSS', xy(at(c.name)), 18) : dxf.circle('PLSS', xy(at('311')), 18), dxf.text('PLSS-TEXT', [at(c.found ? c.name : '311').e / FT + 26, at(c.found ? c.name : '311').n / FT + 20], 24, c.found ? c.name : '311 (CALC)'));
    dxf.text('PLSS-TEXT', xy(at('313')), 60, 'SEC. 14', 0, 1).text('PLSS-TEXT', xy(at('312')), 60, 'SEC. 23', 0, 1);
    const cornerAt = (i: number, j: number) => design[j * 5 + i].pos;
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < 4; c++) {
        dxf.polyline('CLAIMS', [cornerAt(c, r), cornerAt(c + 1, r), cornerAt(c + 1, r + 1), cornerAt(c, r + 1)].map(xy), true);
        const [s, n] = [lay(-900 + c * 600, -1500 + r * 1500), lay(-900 + c * 600, r * 1500)];
        dxf.line('CLAIMS-CL', xy(s), xy(n));
        dxf.text('CLAIMS-TEXT', xy(lay(-900 + c * 600, -500 + r * 1500)), 50, claimName(r, c), 0, 1);
      }
    for (const d of design) dxf.text('CLAIMS-TEXT', [d.pos.e / FT + 14, d.pos.n / FT + 12], 20, d.name);
    label('CLAIMS-TEXT', cornerAt(0, 0), cornerAt(1, 0), "600.00' (GROUND)", 22, -1.4);
    label('CLAIMS-TEXT', cornerAt(0, 0), cornerAt(0, 1), "1500.00' (GROUND)", 22, 1);
    const tie = design[0];
    dxf.line('CLAIMS-CL', xy(at('304')), xy(tie.pos));
    label('CLAIMS-TEXT', at('304'), tie.pos, `TIE  ${bearing(azimuth(at('304'), tie.pos))}  ${usft(dist(at('304'), tie.pos) / toGrid, 2)}'`, 22);
    const noteAt = cornerAt(0, 0);
    const notes = [
      'OFV 1 TO OFV 8 LODE CLAIMS, SECS. 14 AND 23, T. 4 N., R. 43 E., M.D.M.',
      'BEARINGS ARE GRID, NEVADA CENTRAL ZONE, NAD 83. DISTANCES ARE GROUND, U.S. SURVEY FEET.',
      `GRID TO GROUND: DIVIDE BY ${toGrid.toFixed(8)}. TRUE NORTH IS ${Math.abs(north).toFixed(4)} DEG ${north < 0 ? 'WEST' : 'EAST'} OF GRID NORTH HERE.`,
      SIMULATED.toUpperCase(),
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [noteAt.e / FT, noteAt.n / FT - 260 - i * 56], 34, text);
    book.add(days[2], 'OFV CLAIMS.dxf', dxf.toString());

    // The same block for the tablet in the side-by-side.
    const ll = (p: Grid) => {
      const w = site.toWgs(p);
      return `${w.lon.toFixed(7)},${w.lat.toFixed(7)},0`;
    };
    const placemarks: string[] = [];
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < 4; c++) {
        const ring = [cornerAt(c, r), cornerAt(c + 1, r), cornerAt(c + 1, r + 1), cornerAt(c, r + 1), cornerAt(c, r)];
        placemarks.push(`    <Placemark><name>${claimName(r, c)}</name><styleUrl>#claim</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.map(ll).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
      }
    for (const h of holes) placemarks.push(`    <Placemark><name>${h.id}</name><description>Planned drill hole. Azimuth ${h.az}, dip ${h.dip}, ${h.depth} ft.</description><Point><coordinates>${ll(h.at)}</coordinates></Point></Placemark>`);
    book.add(
      days[2],
      'OFV CLAIMS.kml',
      ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', '  <Document>', '    <name>OFV claims and planned drill holes</name>', `    <description>${SIMULATED}</description>`, '    <Style id="claim"><LineStyle><color>ff2020ff</color><width>2</width></LineStyle><PolyStyle><color>202020ff</color></PolyStyle></Style>', ...placemarks, '  </Document>', '</kml>', ''].join('\n'),
    );
  }

  // ============================================================ day 3: the claim posts
  {
    const { job, crew } = start({ name: 'OFV CLAIMS 0924', day: days[2], created: '2026-09-23T18:05:12', open: `${days[2]}T06:46:50`, linked: [CONTROL_FILE, STAKE_FILE], next: 1200, baseHeight: 1.688, note: 'Staking claim corners and location monuments from OFV STAKING. 4x4 posts, 4.5 ft out of the ground, aluminum tags.' });
    crew.check('103');
    // South row first, then the middle line and the north row, then back down through the monuments.
    const order = [...design.filter((d) => !d.monument).map((d, i) => ({ d, key: Math.floor(i / 5) * 10 + (Math.floor(i / 5) % 2 ? 4 - (i % 5) : i % 5) })), ...design.filter((d) => d.monument).map((d, i) => ({ d, key: 100 + (i < 4 ? 10 + (3 - i) : i - 4) }))].sort((a, b) => a.key - b.key).map((x) => x.d);
    let posts = 0;
    for (const d of order) {
      const r = crew.rng;
      const witness = d === inWash;
      // Where the post really goes in: a hand's width from the stake, or up on the bank for the one in the wash.
      const set = witness ? polar(d.pos, north, ft(25)) : { n: d.pos.n + r.normal(0, 0.035), e: d.pos.e + r.normal(0, 0.035) };
      // Find the place, dig or drive, plumb the post, tag it.
      job.wait(r.uniform(d.monument ? 500 : 420, d.monument ? 900 : 780));
      const base = { Claim: d.claims, 'Claim type': 'Lode', Post: 'Wood post', Marking: d.marking };
      if (d.monument) {
        crew.shot('DISC', on(set, 0.02), { name: d.name, kind: 'stake', design: { name: d.name, code: 'DISC', pos: on(d.pos), noElevation: true }, attrs: { ...base, Notice: 'Present' }, note: 'Notice of location in a capped tube screwed to the post.' });
      } else {
        crew.shot('CLMC', on(set, 0.02), {
          name: d.name,
          kind: 'stake',
          design: { name: d.name, code: 'CLMC', pos: on(d.pos), noElevation: true },
          attrs: { ...base, Corner: witness ? 'Witness post' : d.claims.includes(',') ? 'Common corner' : 'Corner', Marking: witness ? `WP ${d.marking}` : d.marking },
          note: witness ? 'Corner falls in the bed of the wash. Witness post set on the north bank, 25.0 ft north on the side line. Tagged WP.' : undefined,
        });
      }
      // The truck comes up with more posts at noon.
      if (++posts === 12) job.wait(2500);
    }
    job.wait(260);
    crew.check('102');
    job.wait(200);
    crew.check('101');
    crew.standAt(cp('100').mark);
    job.wait(400).endSurvey();
    book.add(days[2], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[2], CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
  }

  // ============================================================ day 4: drill holes, washes and old workings
  {
    const { job, crew } = start({ name: 'OFV CLAIMS 0925', day: days[3], created: '2026-09-24T17:48:33', open: `${days[3]}T06:52:15`, linked: [CONTROL_FILE, STAKE_FILE, FOUND_FILE], next: 1300, baseHeight: 1.695 });
    for (const f of found) job.keyIn({ name: f.name, code: f.code, pos: f.pos, from: FOUND_FILE, control: false, attrs: f.attrs });
    job.note('Drill hole collars staked with lath and a hub. Then washes, pits and old posts for the map.');
    for (const [i, h] of holes.entries()) {
      const r = crew.rng;
      job.wait(r.uniform(260, 520));
      const set = { n: h.at.n + r.normal(0, 0.03), e: h.at.e + r.normal(0, 0.03) };
      crew.shot('DHC', on(set), { name: `DH${i + 1}`, kind: 'stake', design: { name: `DH${i + 1}`, code: 'DHC', pos: on(h.at), noElevation: true }, attrs: { 'Hole ID': h.id, 'Drilled by': 'Reverse circulation', Azimuth: h.az, Dip: h.dip, Depth: h.depth, Status: 'Staked' } });
    }
    const z = (p: Grid) => ground(p);
    const lines: LineWork[] = [
      { code: 'DRW', line: mainWash, z, spacing: 38, fuzz: 0.8, note: 'Main wash, sand bed 12 to 20 ft wide. Driven by side-by-side from the county road.' },
      { code: 'DRW', line: northWash, z, spacing: 38, fuzz: 0.8, note: 'North fork.' },
      { code: 'RKO', line: ridge, z, spacing: 45, fuzz: 1.2, note: 'Crest of the dark volcanic ridge.' },
    ];
    const points: PointWork[] = [
      ...pits.map((p): PointWork => ({ code: 'MOP', pos: p.at, dz: -0.6, attrs: { Opening: 'Prospect pit', Condition: 'Open', Size: p.size }, note: p.note, linger: 240 })),
      ...oldPosts.map((p): PointWork => ({ code: 'CLMC', pos: p.at, attrs: { 'Claim type': 'Lode', Post: 'Wood post', Notice: 'Missing' }, note: p.note, linger: 300 })),
    ];
    crew.survey(lines, points, { pickUp: 60 });
    // A second look at the corners along the line between the sections, on a different day's satellites.
    for (const name of ['302', '301']) {
      job.wait(crew.rng.uniform(200, 400));
      crew.check(name);
    }
    const lost = calc[0];
    job.keyIn({ name: lost.name, code: 'CALC', pos: lost.pos, from: FOUND_FILE, control: false, noElevation: true, attrs: { Corner: lost.kind, 'Corner ID': lost.what, Why: 'Not required', Note: lost.note } });
    job.wait(crew.rng.uniform(2300, 3100));
    crew.shot('SNF', on(polar(lost.pos, crew.rng.uniform(0, 360), crew.rng.uniform(0.02, 0.06))), {
      kind: 'stake',
      design: { name: lost.name, code: 'CALC', pos: lost.pos, noElevation: true },
      attrs: { Corner: lost.kind, 'Corner ID': lost.what, Search: 'Dug and metal detector', 'Dug to': 2, 'Found instead': 'Nothing' },
      note: 'Second search, at the proportioned position 311. Detector over 50 ft around, dug 3 ft across at the point. Nothing. Left as computed.',
    });
    job.wait(240);
    crew.check('103');
    job.wait(180);
    crew.check('101');
    crew.standAt(cp('100').mark);
    job.wait(360).endSurvey();
    book.add(days[3], `${job.opts.name}.jxl`, job.toJxl());
  }
  return book;
}
