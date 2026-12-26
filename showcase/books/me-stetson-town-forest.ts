// The town forest on Wolfboro Road in Stetson, Penobscot County, Maine: a
// woodlot boundary retraced by a total station traverse through the woods
// from GNSS control on the road.
//
// The lot, the road and the ground are real. The outline starts from the one
// the state's conserved lands data shows for the town's forest, and the
// lidar ground model shows a stone wall at its north-west corner, an old
// field edge along its north line and the gravel road bed in front of it.
// What a crew would find there (pipes, wire, blazes), the record and the
// survey itself are made up. Nobody traversed it, and the corners here are
// not the lot's corners.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, azimuth, bearing, dist, gridScale, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { along, areaOf, crossings, offset, part, project, resample, side, spline, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const ROD = 16.5 * FT;
const ACRE = 43560 * FT * FT;
/** Half the width the road is taken to have: three rods in all. */
const HALF_ROAD = 24.75 * FT;
const ft = (feet: number) => feet * FT;
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Where a line from p on azimuth a1 meets a line from q on azimuth a2. */
function meet(p: Grid, a1: number, q: Grid, a2: number): Grid {
  const [s1, c1, s2, c2] = [Math.sin(a1 * RAD), Math.cos(a1 * RAD), Math.sin(a2 * RAD), Math.cos(a2 * RAD)];
  const t = (-(q.n - p.n) * s2 + c2 * (q.e - p.e)) / (-c1 * s2 + c2 * s1);
  return { n: p.n + t * c1, e: p.e + t * s1 };
}

export async function build(): Promise<Book> {
  const zone = ZONES.meEast;
  const rng = new Rng('stetson');
  const site = await Site.open({ zone, lat: 44.8953, lon: -69.1394, halfN: 330, halfE: 330, seed: 'stetson', pixel: 1 });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  const g = (lat: number, lon: number) => site.fromWgs(lat, lon);
  /** How far the ground at a place stands above the ground around it. */
  const relief = (p: Grid, r = 3) => {
    let [sum, n] = [0, 0];
    for (let dn = -r; dn <= r; dn++) for (let de = -r; de <= r; de++) (sum += ground({ n: p.n + dn, e: p.e + de })), n++;
    return ground(p) - sum / n;
  };

  // ---------------------------------------------------------------- the road
  // OpenStreetMap's line, moved onto the middle of the road bed the ground model shows. South to north.
  const osm = site.road('Wolfboro Road');
  const drawn = resample(osm[0].n < osm[osm.length - 1].n ? osm : [...osm].reverse(), 10).filter((p) => site.inside(p, 16));
  const drawnAz = (i: number) => azimuth(drawn[Math.max(0, i - 1)], drawn[Math.min(drawn.length - 1, i + 1)]);
  const bed = drawn.map((p, i) => {
    const az = drawnAz(i) + 90;
    let best = { score: -Infinity, o: 0 };
    for (let o = -3; o <= 3; o += 0.25) {
      const across: number[] = [];
      for (let d = -2.5; d <= 2.5; d += 0.5) across.push(ground(polar(p, az, o + d)));
      // A road bed stands a little above its ditches.
      const score = mean(across) - (ground(polar(p, az, o - 5.5)) + ground(polar(p, az, o + 5.5))) / 2 - Math.abs(o) * 0.01;
      if (score > best.score) best = { score, o };
    }
    return best.o;
  });
  const steady = bed.map((_, i) => median(bed.slice(Math.max(0, i - 2), i + 3)));
  const shift = steady.map((_, i) => mean(steady.slice(Math.max(0, i - 2), i + 3)));
  const cl: Line = spline(drawn.map((p, i) => side(p, drawnAz(i), shift[i])), 1);
  const sideline = offset(cl, -HALF_ROAD);

  // ---------------------------------------------------------------- the lot as it really lies
  // Corners of the outline in the state's conserved lands data, which is drawn from tax maps and is no survey.
  const mapped = { ne: g(44.89667, -69.136926), nw: g(44.895981, -69.14199), sw: g(44.893904, -69.141372), bend: g(44.8943, -69.138529), se: g(44.894211, -69.137908) };
  // The north end of the stone wall in the ground model, and the way the wall runs.
  const NW: Grid = { n: mapped.nw.n + 1.5, e: mapped.nw.e + 7.35 };
  const WALL_AZ = 163.74;
  const BEND = mapped.bend;
  const NE = crossings([NW, polar(NW, azimuth(NW, mapped.ne), 480)], sideline)[0].p;
  const SW = meet(NW, WALL_AZ, BEND, azimuth(mapped.bend, mapped.sw));
  const SE = crossings([BEND, polar(BEND, azimuth(mapped.bend, mapped.se), 120)], sideline)[0].p;
  const frontage = (from: Grid, to: Grid, line: Line) => part(line, project(line, from).s, project(line, to).s);
  const lot: Line = [NE, NW, SW, BEND, SE, ...frontage(SE, NE, sideline).slice(1, -1)];
  const [northAz, westAz, southAz, lastAz] = [azimuth(NE, NW), azimuth(NW, SW), azimuth(SW, BEND), azimuth(BEND, SE)];

  // ---------------------------------------------------------------- what is on the lines
  interface Item {
    code: string;
    pos: Grid3;
    attrs?: Attrs;
    note?: string;
    name?: string;
    linger?: number;
  }
  const items: Item[] = [];
  const woods = rng.fork('woods');
  const SPECIES = ['White pine', 'Red maple', 'Red oak', 'Eastern hemlock', 'Paper birch', 'American beech', 'Balsam fir', 'Red spruce', 'Sugar maple', 'White ash', 'Yellow birch'];
  /** Blazed trees along a line, a foot or less to either side of it. */
  const lineTrees = (from: Grid, to: Grid, o: { skip?: (d: number) => boolean; wire?: (d: number) => boolean } = {}) => {
    const az = azimuth(from, to);
    for (let d = woods.uniform(12, 22); d < dist(from, to) - 9; d += woods.uniform(20, 38)) {
      if (o.skip?.(d)) continue;
      const marks = woods.weighted([['Blazed', 5], ['Blazed and hacked', 2], ['Painted', 3]] as const);
      const note = o.wire?.(d) ? 'Barbed wire grown into the trunk.' : marks === 'Painted' ? 'Orange paint over an old blaze, faded.' : woods.chance(0.35) ? 'Blaze healed over, faces both ways along the line.' : undefined;
      items.push({ code: 'LTR', pos: on(side(polar(from, az, d), az, woods.normal(0, 0.2))), attrs: { Species: woods.pick(SPECIES), Trunk: Math.round(woods.uniform(9, 27)), Marks: marks, ...(note ? { Note: note } : {}) } });
    }
  };
  /** Remains of a wire fence along a line: posts, and wire on the ground. */
  const wire = (code: string, from: Grid, az: number, d0: number, d1: number) => {
    for (let d = d0; d <= d1; d += woods.uniform(24, 36)) items.push({ code, pos: on(side(polar(from, az, d), az, woods.normal(0, 0.18)), 0.05), attrs: { Wire: 'Barbed wire', Strands: 3, Condition: 'Abandoned', 'Shot at': 'Post' } });
  };
  // North line: an old field's fence row for the first 500 feet from the road, woods beyond.
  wire('FBW1', NE, northAz, 7, 152);
  lineTrees(NE, NW, { wire: (d) => d < 150 });
  // West line: the wall, then wire to the corner.
  const wallShots: Grid3[] = [];
  for (const d of [0.9, 8, 15.5, 22.5, 29.5, 36.4]) {
    let best = { v: -Infinity, p: NW };
    for (let o = -1.2; o <= 1.2; o += 0.2) {
      const p = side(polar(NW, WALL_AZ, d), WALL_AZ, o);
      if (relief(p) > best.v) best = { v: relief(p), p };
    }
    wallShots.push(on(best.p, 0.35));
  }
  for (const [i, pos] of wallShots.entries()) items.push({ code: 'WLT1', pos, attrs: { Wall: 'Freestanding', Material: 'Stone', Face: 'Center', Height: 2, ...(i === wallShots.length - 1 ? { Note: 'Wall ends. Wire goes on south.' } : i === 0 ? { Note: 'Dry stone wall, tumbled in places.' } : {}) } });
  wire('FBW2', NW, westAz, 44, dist(NW, SW) - 18);
  lineTrees(NW, SW, { skip: (d) => d < 40, wire: () => woods.chance(0.4) });
  lineTrees(SW, BEND);
  lineTrees(BEND, SE, { skip: (d) => d > 44 });
  // The corners. The one at the road was not found: a plow berm and a ditch are where it should be.
  const corner = (name: string, pos: Grid, up: number, attrs: Attrs, linger = 240) => items.push({ code: 'FND', name, pos: on(pos, up), attrs: { ...attrs, Corner: 'Property corner', Origin: 'Unknown' }, linger });
  corner('101', NE, 0.12, { Monument: 'Iron pipe', Size: '1 in.', 'Set in': 'Ground', Height: 0.4, Condition: 'Leaning', Note: 'At the foot of an old cedar post with wire on it. Tied at the ground.' });
  corner('102', NW, 0.2, { Monument: 'Iron pipe', Size: '3/4 in.', 'Set in': 'Wall', Height: 0.7, Condition: 'Good', Note: 'In a pile of stones at the north end of the wall.' });
  corner('103', SW, 0.03, { Monument: 'Iron rod', Size: '5/8 in.', 'Set in': 'Ground', Height: 0.1, Condition: 'Bent', Note: 'Bent over to the east. Tied at the ground.' });
  corner('104', BEND, 0.05, { Monument: 'Rebar with cap', Size: '5/8 in.', Marking: 'Red plastic cap', 'Set in': 'Ground', Height: 0.2, Condition: 'Good' }, 150);

  // ---------------------------------------------------------------- control and the traverse
  const eastAz = wrap360(northAz + 180);
  const onShoulder = (s: number) => {
    const a = along(cl, s);
    return on(side(a.p, a.az, -3.3));
  };
  const cp1 = on(side(polar(NE, eastAz, 4.3), eastAz, 3.6));
  const cp3 = on(side(polar(SE, lastAz, 4.3), lastAz, -3.2));
  const spike: Attrs = { Mark: 'Spike', 'Set in': 'Ground', Condition: 'Good' };
  const controlMarks: [string, Grid3][] = [
    ['1', cp1],
    ['2', onShoulder(project(cl, cp1).s + 150)],
    ['3', cp3],
    ['4', onShoulder(project(cl, cp3).s - 118)],
  ];
  const marks = new Map<string, Grid3>(controlMarks);
  // Hubs a little inside the lines, where a sight can be cut along them.
  const hubs = rng.fork('hubs');
  const hub = (from: Grid, az: number, d: number, inside: number) => on(side(polar(from, az, d + hubs.uniform(-4, 4)), az, -inside), 0.03);
  const [lenN, lenW, lenS] = [dist(NE, NW), dist(NW, SW), dist(SW, BEND)];
  const hubMarks: [string, Grid3][] = [
    ...[0.16, 0.36, 0.57, 0.78].map((f, i): [string, Grid3] => [String(10 + i), hub(NE, northAz, lenN * f, hubs.uniform(3, 5))]),
    ['14', on(side(polar(NE, northAz, lenN - 6), northAz, -5), 0.03)],
    ['15', hub(NW, westAz, lenW * 0.35, hubs.uniform(3.5, 5))],
    ['16', hub(NW, westAz, lenW * 0.68, hubs.uniform(3.5, 5))],
    ['17', on(side(polar(NW, westAz, lenW - 6), westAz, -4.5), 0.03)],
    ['18', hub(SW, southAz, lenS * 0.37, hubs.uniform(3.5, 5))],
    ['19', hub(SW, southAz, lenS * 0.7, hubs.uniform(3.5, 5))],
    ['20', on(side(polar(SW, southAz, lenS - 8), southAz, -4), 0.03)],
  ];
  /** Every place the instrument stands, in the order of the traverse. */
  const route = ['1', ...hubMarks.map(([name]) => name), '3'];
  const routeMarks = new Map<string, Grid3>([...controlMarks, ...hubMarks]);
  // Everything is shot from the nearest place the instrument stands.
  const work = new Map<string, Item[]>(route.map((name) => [name, []]));
  for (const item of items) work.get([...route].sort((a, b) => dist(routeMarks.get(a)!, item.pos) - dist(routeMarks.get(b)!, item.pos))[0])!.push(item);

  const book = new Book({
    key: 'me-stetson-town-forest',
    name: 'Town forest on Wolfboro Road, Stetson: woodlot boundary retraced by traverse',
    blurb: 'Twenty acres of Maine woods: GNSS control on a gravel road, a total station traverse past iron pipes, a stone wall, old wire and blazed trees, then a lost corner set.',
    about:
      'A boundary retracement of a town-owned woodlot ahead of a timber harvest. GNSS will not hold a fix under the trees, so the crew sets two pairs of control points on the road and runs a total station traverse along the three wooded lines, tying everything that marks them: two iron pipes, a bent rod, a capped rebar, a stone wall, the remains of a wire fence and the blazed trees along each line.\n\n' +
      'The traverse is one job, sent in at the end of each of its two days, so the field book shows what the second day added. It closes on the far control pair; the closure, the adjustment and a comparison of record and measured lines are in the text files. A fourth day sets the one corner that was not found, at the road, and line stakes for the paint crew.\n\n' +
      'The lot, the road and the ground are real: the outline starts from the state\'s conserved lands data, and the stone wall, the old field edge and the road bed are in the public lidar ground model. The monuments, wire and blazes, the record in rods and magnetic bearings, and the survey are made up. These are not the lot\'s corners.',
    kind: 'Boundary retracement by traverse',
    state: 'Maine',
    place: 'Stetson, Penobscot County',
    zone,
    sources: ['Maine GeoLibrary conserved lands and town boundaries', 'USGS 3D Elevation Program (lidar ground model)', 'OpenStreetMap', 'Esri World Imagery'],
    tour: [
      'Tick "Show what changed since" and pick Nov 17: the second day of the traverse lights up',
      'In the traverse job, open hub 15: it was measured from hub 14, with its angles and distance',
      'Open corner 102, the pipe at the end of the stone wall, and the line trees south of it',
      'Open the last day: the lost corner at the road was set from the traverse, with how far the rebar is from its computed place',
    ],
  });

  const kit = { controller: 'DAC233100648', rover: RECEIVERS.r12i('6318R00417'), gun: INSTRUMENTS.s7('37620883', 'S7 37620883') };
  const caster = { mount: 'VRS_RTCM32', host: '10.40.12.6', port: 2101 };
  const PROJECT = 'STETSON TOWN FOREST';
  const CONTROL_FILE = 'STETSON TF CONTROL.csv';
  const FINAL_FILE = 'STETSON TF FINAL.csv';
  const height = ground(cp1);
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-12-02'];
  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid & { z?: number }, code: string) => `${name},${usft(p.n)},${usft(p.e)},${p.z === undefined ? '' : usft(p.z)},${code}`;

  // ============================================================ day 1: control on the road
  const control: { name: string; published: Grid3; attrs: Attrs }[] = [];
  {
    const job = new Job({ name: 'STETSON TF CONTROL', zone, project: PROJECT, created: '2026-11-13T14:08:31', controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork('control job') });
    job.open(`${days[0]}T07:38:20`);
    job.note('Town forest, Wolfboro Road. Control pairs on the road at each end of the frontage for a traverse of the back lines. Network RTK, three minutes on each, twice.');
    const crew = new Crew({ job, ground, mode: 'rtk', next: 1000, rng: rng.fork('control crew'), marks, sky: () => 0.3, blunder: 0.003 });
    job.wait(700).startNetworkRtk({ rover: kit.rover, ...caster, near: cp1 });
    crew.standAt(cp1);
    job.wait(1500);
    for (const [name, mark] of controlMarks) {
      // Drive the spike, flag it, then sit on it.
      job.wait(woodsWait(rng, 240, 420));
      crew.shot('CP', mark, { kind: 'observed', name, attrs: spike, sky: 0.26 });
    }
    // The road through the frontage, while the satellites move on.
    const [s0, s1] = [project(cl, SE).s - 40, project(cl, NE).s + 40];
    const road = part(cl, s0, s1);
    const gravel = (right: number, edge: string): LineWork => ({ code: 'DRD', line: offset(road, (s) => right + 0.12 * Math.sin(s / 19) + 0.08 * Math.sin(s / 7.3 + right)), z: ground, spacing: 28, fuzz: 0.06, attrs: { 'Shot at': edge, Material: 'Gravel', Use: 'Local' } });
    const poles: PointWork[] = [];
    for (let s = s0 + 22; s < s1; s += 61) {
      const a = along(cl, s);
      poles.push({ code: 'PP', pos: side(a.p, a.az, 4.6), attrs: { Material: 'Wood', Carries: 'Power and communication' } });
    }
    crew.survey([gravel(-2.7, 'Left edge'), gravel(2.75, 'Right edge')], poles, { pickUp: 30 });
    job.note('Iron pipe found at the north line, west side of the road, 25 ft from the middle of the gravel. No fix under the hemlocks there. Will tie it from the traverse.');
    // Walk the frontage and both back corners with the locator before the second look at the control.
    job.wait(5200);
    for (const [name] of [...controlMarks].reverse()) crew.check(name);
    job.wait(300).endSurvey();
    for (const [name] of controlMarks) control.push({ name, published: job.points.get(name)!, attrs: spike });
    book.add(days[0], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[0], CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
  }

  // ============================================================ days 2 and 3: the traverse, one job
  const job = new Job({ name: 'STETSON TF TRAVERSE', zone, project: PROJECT, created: `${days[0]}T15:52:20`, controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork('traverse job'), linked: [CONTROL_FILE] });
  for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE, attrs: c.attrs });
  const rod: Target = { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.0), remoteId: 5 };
  const crew = new Crew({ job, ground, mode: 'ts', next: 500, rng: rng.fork('traverse crew'), marks, rod, settle: [16, 34], blunder: 0.004, checkSetups: false });
  const legs = rng.fork('legs');
  /** Which place each point was measured from, to move it with that place when the traverse is adjusted. */
  const shotFrom = new Map<string, string>();
  let closing: StoredPoint | undefined;
  const occupy = (i: number) => {
    const here = route[i];
    crew.standAt(marks.get(here)!);
    crew.setup(here, i === 0 ? '2' : route[i - 1]);
    const next = route[i + 1];
    if (next) {
      // Cut the sight to the next hub, set it, and measure it before anything else.
      job.wait(legs.uniform(i === 0 ? 1200 : 2000, 3500));
      const target: Target = { name: 'Target 3', prism: 'SSeriesTraversePrism', constant: -0.035, height: ft(Number(legs.uniform(4.7, 5.7).toFixed(2))) };
      if (next === '3') closing = job.ts({ name: '3', code: 'CP', pos: marks.get('3')!, target, classification: 'Check' });
      else {
        job.ts({ name: next, code: 'TRV', pos: routeMarks.get(next)!, target, attrs: { Mark: 'Hub and tack' } });
        marks.set(next, routeMarks.get(next)!);
        shotFrom.set(next, here);
      }
      job.wait(legs.uniform(60, 150));
    }
    // Then the rod goes to everything this setup is for, working forward.
    const ahead = azimuth(marks.get(here)!, routeMarks.get(next ?? route[i - 1])!) + (next ? 0 : 180);
    const forward = (p: Grid) => (p.n - marks.get(here)!.n) * Math.cos(ahead * RAD) + (p.e - marks.get(here)!.e) * Math.sin(ahead * RAD);
    for (const item of [...work.get(here)!].sort((a, b) => forward(a.pos) - forward(b.pos))) {
      const p = crew.shot(item.code, item.pos, { name: item.name, attrs: item.attrs, note: item.note, linger: item.linger });
      shotFrom.set(p.name, here);
    }
  };
  job.open(`${days[1]}T07:14:40`);
  job.note('Traverse of the north, west and south lines from 1 (backsight 2), to close on 3. Hubs and tacks, a little inside the lines. Tie all line evidence.');
  job.wait(800).connect(kit.gun, { pressure: 1011, temperature: 2 });
  for (let i = 0; i <= 5; i++) occupy(i);
  job.note('Stopped at 14, hub 15 set and measured. Pipe 102 at the end of the wall is the north-west corner.');
  job.wait(600);
  book.add(days[1], `${job.opts.name}.jxl`, job.toJxl());

  job.open(`${days[2]}T07:06:15`);
  job.wait(700).connect(kit.gun, { pressure: 1004, temperature: 5 });
  for (let i = 6; i < route.length - 1; i++) occupy(i);
  // On 3, sighting 4: look back at the last hub, search for the corner at the road, tie the capped rebar a second time.
  crew.standAt(marks.get('3')!);
  crew.setup('3', '4');
  crew.check('20');
  marks.set('104', on(BEND, 0.05));
  crew.check('104');
  const searched = crew.shot('SNF', on(polar(SE, lastAz, woods.uniform(-0.4, 0.3)), 0), {
    name: '105',
    attrs: { Corner: 'Property corner', Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Plow berm and ditch spoil', Note: 'Where the line from 104 meets the west side of the road. Nothing found with the locator or the shovel.' },
    linger: 1500,
  });
  shotFrom.set(searched.name, '3');
  job.note('Closed on 3. Nothing found at the corner on the road, searched 20 minutes. Compute it and set it.');
  job.wait(500);
  book.add(days[2], `${job.opts.name}.jxl`, job.toJxl());

  // ============================================================ the office: closure, adjustment, the lines
  if (!closing) throw new Error('The traverse did not close');
  const stored = (name: string) => job.points.get(name)!;
  const known = (name: string) => control.find((c) => c.name === name)!.published;
  const miss = { n: closing.n - known('3').n, e: closing.e - known('3').e, z: closing.z - known('3').z };
  // Compass rule: each hub takes a share of the misclosure by how far along the traverse it is.
  const run = new Map<string, number>([['1', 0]]);
  let length = 0;
  for (let i = 1; i < route.length; i++) {
    const [a, b] = [route[i - 1] === '1' ? known('1') : stored(route[i - 1]), route[i] === '3' ? closing : stored(route[i])];
    length += dist(a, b);
    run.set(route[i], length);
  }
  const fix = (station: string) => ({ n: (-miss.n * run.get(station)!) / length, e: (-miss.e * run.get(station)!) / length, z: (-miss.z * run.get(station)!) / length });
  const adjusted = (name: string): Grid3 => {
    if (control.some((c) => c.name === name)) return known(name);
    const p = stored(name);
    // A hub moves by its own share; a side shot moves with the hub it was measured from.
    const f = fix(route.includes(name) ? name : shotFrom.get(name)!);
    return { n: p.n + f.n, e: p.e + f.e, z: p.z + f.z };
  };
  const found = { ne: adjusted('101'), nw: adjusted('102'), sw: adjusted('103'), bend: adjusted('104') };

  // The record, made up: a compass survey of its day, in rods, turned from what is really there.
  const record = rng.fork('record');
  const DECLINATION = 17.5;
  const convergence = gridScale(zone, NW.n, NW.e).convergence;
  const quarter = (deg: number) => {
    const q = Math.round(deg * 4);
    const [whole, part4] = [Math.floor(q / 4), q % 4];
    return `${whole}${part4 ? ` ${['', '1/4', '1/2', '3/4'][part4]}` : ''}`;
  };
  const recordLeg = (from: Grid, to: Grid) => {
    const magnetic = wrap360(Math.round((azimuth(from, to) - convergence + DECLINATION + record.normal(0, 0.3)) * 4) / 4);
    const [ns, ew, q] = magnetic <= 90 ? ['N', 'E', magnetic] : magnetic <= 180 ? ['S', 'E', 180 - magnetic] : magnetic <= 270 ? ['S', 'W', magnetic - 180] : ['N', 'W', 360 - magnetic];
    const rods = Math.round((dist(from, to) / ROD) * (1 + record.normal(0, 0.004)) * 2) / 2;
    return { magnetic, rods, text: `${ns} ${quarter(q)} deg ${ew}, ${quarter(rods)} rods` };
  };
  const rec = { north: recordLeg(NE, NW), west: recordLeg(NW, SW), south: recordLeg(SW, BEND), last: recordLeg(BEND, SE) };
  const acresOf = (ring: Line) => Math.abs(areaOf(ring)) / ACRE;
  const recordAcres = Math.round(acresOf(lot));

  // The lost corner: the record's angle at the capped rebar, turned from the line found, to the side of the road as it lies.
  const lastFound = azimuth(found.sw, found.bend) + (rec.last.magnetic - rec.south.magnetic);
  const apparentSideline = sideline.map((p) => ({ n: p.n + 0.05, e: p.e - 0.04 }));
  const seSet: Grid = crossings([found.bend, polar(found.bend, lastFound, 120)], apparentSideline)[0].p;
  const finalLot: Line = [found.ne, found.nw, found.sw, found.bend, seSet, ...frontage(seSet, found.ne, apparentSideline).slice(1, -1)];
  // Stakes on the lines for the paint crew, every 200 feet from the corner each line starts at.
  const linePoints: { name: string; pos: Grid; on: string }[] = [];
  for (const [from, to, what] of [[found.ne, found.nw, 'north'], [found.nw, found.sw, 'west'], [found.sw, found.bend, 'south']] as const)
    for (let d = ft(200); d < dist(from, to) - ft(60); d += ft(200)) linePoints.push({ name: `L${linePoints.length + 1}`, pos: polar(from, azimuth(from, to), d), on: what });

  const cols = (cells: (string | number)[], widths: number[]) => cells.map((c, i) => (i ? String(c).padStart(widths[i]) : String(c).padEnd(widths[i]))).join('');
  {
    const total = Math.hypot(miss.n, miss.e);
    const widths = [8, 8, 16, 12, 12, 12];
    const rows = route.slice(1).map((name, i) => {
      const [a, b] = [route[i] === '1' ? known('1') : stored(route[i]), name === '3' ? closing! : stored(name)];
      const f = name === '3' ? { n: -miss.n, e: -miss.e } : fix(name);
      return cols([route[i], name, bearing(azimuth(a, b)), usft(dist(a, b), 2), usft(f.n, 3), usft(f.e, 3)], widths);
    });
    book.add(
      days[2],
      'STETSON TF CLOSURE.txt',
      [
        'STETSON TOWN FOREST: TRAVERSE CLOSURE',
        SIMULATED,
        '',
        'From 1 (backsight 2) through hubs 10 to 20, closing on 3. Control 1 to 4 by network RTK.',
        'Grid bearings, Maine East zone. Grid distances in US survey feet.',
        '',
        cols(['FROM', 'TO', 'BEARING', 'DISTANCE', 'FIX N', 'FIX E'], widths),
        ...rows,
        '',
        `Traverse length     ${usft(length, 2)} ft, ${route.length - 1} legs`,
        `Came in at 3        ${usft(miss.n, 3)} ft north, ${usft(miss.e, 3)} ft east of its control value`,
        `Misclosure          ${usft(total, 3)} ft, or 1 in ${Math.round(length / total / 100) * 100}`,
        `Elevation           ${usft(miss.z, 3)} ft`,
        '',
        'Adjusted by the compass rule. Each hub takes the fix shown, and every side shot moves with',
        'the hub it was measured from. Looking back from 3 to hub 20 and to rebar 104 agrees with this.',
        'Adjusted values are in STETSON TF FINAL.csv.',
        '',
      ].join('\r\n'),
    );

    const measured = (a: Grid, b: Grid) => `${bearing(azimuth(a, b))}  ${usft(dist(a, b), 2)} ft`;
    const acres = acresOf(finalLot);
    const lineRow = (what: string, r: { text: string; rods: number }, a: Grid, b: Grid) => `${what.padEnd(22)}${r.text.padEnd(30)}${(r.rods * 16.5).toFixed(1).padStart(8)} ft   ${measured(a, b)}`;
    book.add(
      days[3],
      'STETSON TF RECORD AND MEASURED.txt',
      [
        'STETSON TOWN FOREST: RECORD AND MEASURED',
        SIMULATED,
        'The record below is made up for this book. No deed or plan of the lot was read for it.',
        '',
        'THE RECORD',
        'Beginning at an iron pipe on the westerly side of the road; thence',
        `  ${rec.north.text} to a stake and stones at the end of a stone wall; thence`,
        `  ${rec.west.text} by the wall and a wire fence to a stake; thence`,
        `  ${rec.south.text} to a stake; thence`,
        `  ${rec.last.text} to the road; thence`,
        '  northerly by the road to the place of beginning.',
        `Containing ${recordAcres} acres, more or less. Bearings by the compass, of a date not given.`,
        '',
        'WHAT WAS FOUND',
        '  101  North line at the road: 1 in. iron pipe at an old cedar post. Held.',
        '  102  North-west corner: 3/4 in. iron pipe in stones at the end of the wall. Held.',
        '  103  South-west corner: 5/8 in. iron rod, bent. Held at the ground.',
        '  104  Bend in the south line: 5/8 in. rebar, red plastic cap. Held.',
        '  105  South line at the road: nothing found. Computed, and set on the last day.',
        '',
        'LINE BY LINE',
        `${'LINE'.padEnd(22)}${'RECORD'.padEnd(30)}${''.padStart(11)}   MEASURED (GRID)`,
        lineRow('North, 101 to 102', rec.north, found.ne, found.nw),
        lineRow('West, 102 to 103', rec.west, found.nw, found.sw),
        lineRow('South, 103 to 104', rec.south, found.sw, found.bend),
        lineRow('South, 104 to road', rec.last, found.bend, seSet),
        '',
        `The record bearings turn ${(DECLINATION - convergence).toFixed(1)} degrees or so from the grid, the compass of its day.`,
        'The corner at the road is where a line from 104, turned from the line 103 to 104 by the',
        'angle the record gives, meets the west side of the road. The road is taken as three rods',
        'wide, centered on the gravel as it lies: no layout of the road was looked for.',
        `Area inside the lines as marked: ${acres.toFixed(2)} acres. The record calls for ${recordAcres}, more or less.`,
        '',
      ].join('\r\n'),
    );

    const final = [
      ...control.map((c) => csvRow(c.name, c.published, 'CP')),
      ...route.slice(1, -1).map((name) => csvRow(name, adjusted(name), 'TRV')),
      ...['101', '102', '103', '104'].map((name) => csvRow(name, adjusted(name), 'FND')),
      csvRow('106', seSet, 'CALC'),
      ...linePoints.map((l) => csvRow(l.name, l.pos, 'CALC')),
    ];
    book.add(days[3], FINAL_FILE, `${final.join('\n')}\n`);

    // The worksheet the lines were worked out on.
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const dxf = new Dxf().layer('BOUNDARY', 1).layer('BOUNDARY-TEXT', 1).layer('ROAD', 8).layer('ROAD-SIDE', 6, 'DASHED').layer('WALL', 30).layer('WIRE', 3, 'DASHED').layer('LINE-TREE', 3).layer('TRAVERSE', 4, 'DASHED').layer('MONUMENT', 2).layer('NOTE', 7);
    dxf.polyline('BOUNDARY', finalLot.map(xy), true);
    const label = (a: Grid, b: Grid, text: string) => {
      let rot = 90 - azimuth(a, b);
      while (rot > 90) rot -= 180;
      while (rot <= -90) rot += 180;
      const mid = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
      dxf.text('BOUNDARY-TEXT', xy({ n: mid.n + ft(5) * Math.cos(rot * RAD), e: mid.e - ft(5) * Math.sin(rot * RAD) }), 9, text, rot, 1);
    };
    for (const [a, b] of [[found.ne, found.nw], [found.nw, found.sw], [found.sw, found.bend], [found.bend, seSet]]) label(a, b, `${bearing(azimuth(a, b))}  ${usft(dist(a, b), 2)}'`);
    const [r0, r1] = [project(cl, SE).s - 60, project(cl, NE).s + 60];
    for (const right of [-2.7, 2.75]) dxf.polyline('ROAD', offset(part(cl, r0, r1), right).map(xy));
    for (const right of [-HALF_ROAD, HALF_ROAD]) dxf.polyline('ROAD-SIDE', offset(part(cl, r0, r1), right).map(xy));
    const shots = (code: string) => job.list().filter((p) => p.code === code).map((p) => adjusted(p.name));
    dxf.polyline('WALL', shots('WLT1').map(xy));
    dxf.polyline('WIRE', shots('FBW1').map(xy));
    dxf.polyline('WIRE', shots('FBW2').map(xy));
    for (const p of shots('LTR')) dxf.circle('LINE-TREE', xy(p), 1.5);
    dxf.polyline('TRAVERSE', route.map((name) => xy(adjusted(name))));
    // Each label sits where no line runs through it.
    const monument = (p: Grid, text: string, dn: number, de: number) => {
      dxf.circle('MONUMENT', xy(p), 3);
      dxf.text('MONUMENT', xy({ n: p.n + ft(dn), e: p.e + ft(de) }), 7, text);
    };
    monument(found.ne, '101 FND 1" IRON PIPE', 14, -95);
    monument(found.nw, '102 FND 3/4" IRON PIPE AT END OF WALL', 12, -170);
    monument(found.sw, '103 FND 5/8" IRON ROD, BENT', -18, -40);
    monument(found.bend, '104 FND 5/8" REBAR, RED CAP', -30, -60);
    monument(seSet, '106 SET 5/8" REBAR AND CAP', -44, -110);
    const noteAt = polar(found.ne, 90, ft(120));
    const notes = [
      'STETSON TOWN FOREST, WOLFBORO ROAD: BOUNDARY WORKSHEET',
      `AREA ${acresOf(finalLot).toFixed(2)} ACRES`,
      'GRID BEARINGS, MAINE EAST ZONE. GRID DISTANCES, US SURVEY FEET.',
      'ROAD TAKEN AS THREE RODS WIDE, CENTERED ON THE GRAVEL.',
      'CIRCLES ON THE LINES ARE BLAZED TREES. DASHED GREEN IS OLD WIRE.',
      SIMULATED.toUpperCase(),
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [noteAt.e / FT, noteAt.n / FT - i * 16], 9, text);
    book.add(days[3], 'STETSON TF WORKSHEET.dxf', dxf.toString());
  }

  // ============================================================ day 4: set the corner at the road, stake the lines
  {
    const set = new Job({ name: 'STETSON TF SET', zone, project: PROJECT, created: '2026-12-01T16:20:05', controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork('set job'), linked: [FINAL_FILE] });
    for (const c of control) set.keyIn({ name: c.name, code: 'CP', pos: c.published, from: FINAL_FILE, attrs: c.attrs });
    for (const name of route.slice(1, -1)) set.keyIn({ name, code: 'TRV', pos: adjusted(name), from: FINAL_FILE, attrs: { Mark: 'Hub and tack' } });
    const flat = (p: Grid): Grid3 => ({ ...p, z: 0 });
    set.keyIn({ name: '106', code: 'CALC', pos: flat(seSet), from: FINAL_FILE, control: false, noElevation: true });
    for (const l of linePoints) set.keyIn({ name: l.name, code: 'CALC', pos: flat(l.pos), from: FINAL_FILE, control: false, noElevation: true });
    set.open(`${days[3]}T07:31:50`);
    set.note('Set the corner at the road from 3, then line stakes every 200 ft from the hubs, for the paint crew. Adjusted values from STETSON TF FINAL.');
    set.wait(700).connect(kit.gun, { pressure: 1018, temperature: -3 });
    const setCrew = new Crew({ job: set, ground, mode: 'ts', next: 3000, rng: rng.fork('set crew'), marks, rod, settle: [20, 40], blunder: 0, checkSetups: false });
    const stakes = rng.fork('stakes');
    /** Where a stake driven at a design place really is: the hub it was set from is not quite where the job has it. */
    const driven = (design: Grid, station: string): Grid3 => {
      const [truth, has] = [marks.get(station)!, set.points.get(station)!];
      return on({ n: design.n + truth.n - has.n + stakes.normal(0, 0.008), e: design.e + truth.e - has.e + stakes.normal(0, 0.008) }, 0.05);
    };
    setCrew.standAt(marks.get('3')!);
    setCrew.setup('3', '4');
    setCrew.check('20');
    set.wait(1100);
    setCrew.shot('SET', driven(seSet, '3'), {
      kind: 'stake',
      design: { name: '106', code: 'CALC', pos: on(seSet), noElevation: true },
      attrs: { Action: 'Set new', Monument: 'Rebar with cap', Size: '5/8 in. by 30 in.', Marking: 'Orange plastic cap, no number (simulated)', 'Set in': 'Ground', Height: 0.2, Corner: 'Property corner', 'Position from': 'Intersection', Note: 'Line from 104 by the record angle, at the west side of the road.' },
    });
    // Back along the traverse, each hub sighting the one before it.
    const order = [...route.slice(1, -1)].reverse();
    for (const here of order) {
      const mine = linePoints.filter((l) => [...order].sort((a, b) => dist(adjusted(a), l.pos) - dist(adjusted(b), l.pos))[0] === here);
      if (!mine.length) continue;
      setCrew.standAt(marks.get(here)!);
      setCrew.setup(here, route[route.indexOf(here) - 1]);
      for (const l of mine) {
        set.wait(stakes.uniform(150, 320));
        setCrew.shot('STK', driven(l.pos, here), { kind: 'stake', design: { name: l.name, code: 'CALC', pos: on(l.pos), noElevation: true }, attrs: { Stake: 'Lath', For: 'Boundary line', Note: `On the ${l.on} line. Flagged orange.` } });
      }
    }
    set.wait(500);
    book.add(days[3], `${set.opts.name}.jxl`, set.toJxl());
  }
  return book;
}

/** Time spent on a small job between shots, seconds. */
function woodsWait(rng: Rng, least: number, most: number): number {
  return rng.uniform(least, most);
}
