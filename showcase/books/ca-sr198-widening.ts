// State Route 198 in Priest Valley, Monterey County, California: a shoulder
// widening staked from a road alignment by base and rover RTK.
//
// The highway and the ground are real. The centerline below was fitted to
// the road bed in the public lidar ground model: a tangent, a 2200 foot
// curve to the left and a long tangent south-east. Everything a designer
// would add is made up: the stationing, the profile, the wider section, the
// right of way width and the fenced area. There is no such project, and no
// crew staked it.

import { Alignment, RoadDesign, type Pvi, type RoadSection } from '../lib/alignment.ts';
import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, type LineWork, type PointWork } from '../lib/crew.ts';
import { Base } from '../civil3d/base.ts';
import { FT, ZONES, bearing, dms, type Grid, type Grid3 } from '../lib/geo.ts';
import { Job, RECEIVERS, type Attrs, type StoredPoint } from '../lib/job.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

/** The limits of the work, in feet of station: 418+00 to 432+00, which stops short of the Priest Valley Road intersection. */
const BEGIN = 41800;
const END = 43200;
const ROAD = '198 A LINE';

export async function build(): Promise<Book> {
  const zone = ZONES.ca4;
  const rng = new Rng('sr198');
  const site = await Site.open({ zone, lat: 36.18425, lon: -120.7012, halfN: 340, halfE: 410, seed: 'sr198', pixel: 1, osm: false });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  const ll = (lat: number, lon: number) => site.fromWgs(lat, lon);

  // ---------------------------------------------------------------- the design
  // Station 400+00 is the beginning of the line, well before the work.
  const START = 40000 * FT;
  const pis = [{ p: ll(36.1902601, -120.7067006) }, { p: ll(36.1865027, -120.7049628), radius: 2200 * FT }, { p: ll(36.1791154, -120.6930913) }];
  const sOf = (feet: number) => feet * FT - START;
  // The profile follows the road that is there, an overlay's thickness above it.
  const OVERLAY = 0.15 * FT;
  const bare = new Alignment('A', START, pis);
  const there = (s: number) => {
    let sum = 0;
    for (let d = -8; d <= 8; d += 2) sum += ground(bare.pt(s + d, 0));
    return sum / 9 + OVERLAY;
  };
  const pvis: Pvi[] = [];
  for (let feet = BEGIN - 200; feet <= END + 200; feet += 200) pvis.push({ s: sOf(feet), z: there(sOf(feet)), length: feet === BEGIN - 200 || feet === END + 200 ? 0 : 160 * FT });
  for (let pass = 0; pass < 10; pass++) {
    const trial = new Alignment('A', START, pis, pvis);
    for (const v of pvis) {
      let [sum, n] = [0, 0];
      for (let s = Math.max(pvis[0].s, v.s - 30); s <= Math.min(pvis[pvis.length - 1].s, v.s + 30); s += 5) (sum += there(s) - trial.pg(s)), n++;
      v.z += sum / n;
    }
  }
  // A designer's grades are in hundredths of a foot.
  for (const v of pvis) v.z = (Math.round((v.z / FT) * 100) / 100) * FT;
  const line = new Alignment('A', START, pis, pvis);
  const curve = line.pieces[1];
  const PT = line.pieces[2].s0;
  const section: RoadSection = {
    lane: 12 * FT,
    shoulder: 8 * FT,
    crown: 0.02,
    shoulderFall: 0.05,
    fill: 4,
    cut: 2,
    // Banked six percent to the left through the curve, run out to the crown over 460 feet past its end.
    superelevation: (s) => (s > PT + 135 ? undefined : { low: -1, rate: s <= PT - 5 ? 0.06 : 0.06 - (0.08 * (s - (PT - 5))) / 140 }),
  };
  const road = new RoadDesign(line, section);
  const steep = new RoadDesign(line, { ...section, fill: 2 });
  const HINGE = road.hinge;
  // The ground model the designer had is not quite the ground the crew stands on.
  const designGround = (p: Grid) => ground(p) + 0.035 * Math.sin(p.n / 6.1) * Math.cos(p.e / 7.7) + 0.025 * Math.sin((p.n - p.e) / 3.3);
  const lt = (right: number) => `${(Math.abs(right) / FT).toFixed(1)} ${right < 0 ? 'LT' : 'RT'}`;
  const locate = (p: Grid) => {
    const q = line.locate(p);
    return { station: line.station(q.s), offset: q.o };
  };

  interface SlopeStake {
    s: number;
    side: -1 | 1;
    hingeZ: number;
    right: number;
    z: number;
    cut: boolean;
    slope: number;
  }
  const slopeStakes: SlopeStake[] = [];
  for (let feet = BEGIN; feet <= END; feet += 50)
    for (const side of [-1, 1] as const) {
      const s = sOf(feet);
      let c = road.catchPoint(s, side, designGround);
      let slope = c.cut ? section.cut : section.fill;
      if (!c.cut && Math.abs(c.right) > 46 * FT) (c = steep.catchPoint(s, side, designGround)), (slope = 2);
      slopeStakes.push({ s, side, hingeZ: road.z(s, side * HINGE), right: c.right, z: c.z, cut: c.cut, slope });
    }
  const RW = 50 * FT;
  const rwStations = [...Array.from({ length: (END - BEGIN) / 200 + 1 }, (_, i) => sOf(BEGIN + i * 200)), PT].sort((a, b) => a - b);
  // A fenced-off area on the left where a draw runs out from under the road.
  const esa = [41840, 41875, 41910, 41945, 41980, 42015].map((feet, i) => ({ name: `ESA${i + 1}`, pos: line.pt(sOf(feet), -(i === 0 || i === 5 ? 30 : 36) * FT) }));

  // ---------------------------------------------------------------- control
  const control = [
    { name: '501', feet: 41840, off: 44 },
    { name: '502', feet: 42450, off: -45 },
    { name: '503', feet: 42980, off: 46 },
    { name: '504', feet: 43260, off: -45 },
  ].map((c) => {
    const mark = on(line.pt(sOf(c.feet), c.off * FT), 0.02);
    const pub = rng.fork(`cp${c.name}`);
    return { ...c, mark, published: { n: mark.n + pub.normal(0, 0.004), e: mark.e + pub.normal(0, 0.004), z: mark.z + pub.normal(0, 0.005) }, attrs: { Mark: 'Rebar and cap', Stamping: `CONTROL ${c.name}`, 'Set in': 'Ground', Condition: 'Good' } as Attrs };
  });
  const cp = (name: string) => control.find((c) => c.name === name)!;
  const marks = new Map<string, Grid3>(control.map((c): [string, Grid3] => [c.name, c.mark]));

  // ---------------------------------------------------------------- what is there now
  const wobble = (s: number, a: number, k: number) => a * Math.sin(s / k) + a * 0.6 * Math.sin(s / (k * 0.37) + 1.3);
  const edge = (from: number, to: number, right: number, a = 0.06) => {
    const out: Grid[] = [];
    for (let s = from; s <= to; s += 5) out.push(line.pt(s, right + wobble(s, a, 23)));
    return out;
  };
  /** The bottom of the roadside ditch on one side, where there is one. */
  const ditch = (from: number, to: number, side: -1 | 1) => {
    const out: Grid[] = [];
    for (let s = from; s <= to; s += 10) {
      let best = { z: Infinity, o: 0 };
      for (let o = 24 * FT; o <= 40 * FT; o += 0.25) if (ground(line.pt(s, side * o)) < best.z) best = { z: ground(line.pt(s, side * o)), o };
      out.push(line.pt(s, side * best.o));
    }
    return out;
  };
  const low = (s: number, from: number, to: number) => {
    let best = { z: Infinity, o: from };
    for (let o = from; from < to ? o <= to : o >= to; o += from < to ? 0.25 : -0.25) if (ground(line.pt(s, o)) < best.z) best = { z: ground(line.pt(s, o)), o };
    return line.pt(s, best.o);
  };
  const culvert = { inlet: low(sOf(41905), 44 * FT, 58 * FT), outlet: low(sOf(41902), -38 * FT, -46 * FT) };

  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  const csvRow = (name: string, p: Grid & { z?: number }, code: string) => `${name},${usft(p.n)},${usft(p.e)},${p.z === undefined ? '' : usft(p.z)},${code}`;
  const col = (text: string, width: number) => text.padStart(width);

  const book = new Book({
    key: 'ca-sr198-widening',
    name: 'State Route 198 in Priest Valley: shoulder widening staked from an alignment',
    blurb: 'A two-lane highway in the Monterey County hills: slope stakes, right of way and a fence limit set by station and offset, then the finished shoulders checked.',
    about:
      'Construction staking for a shoulder widening on a two-lane state highway, from station 418+00 on a banked curve to 432+00 on the tangent beyond it. The crew is handed the designer\'s alignment as a LandXML file, the Civil 3D base drawing and a list of slope stakes, and works by base and rover RTK from four control points.\n\n' +
      'Day one checks the control and picks up what is there: pavement edges, ditches, fences and a culvert. Day two sets 58 slope stakes, each stored with its station, its offset and how far the stake is from its design, then stakes the right of way and the limit of a fenced-off area. Three weeks later the finished shoulders are checked against the design.\n\n' +
      'The highway and the ground are real: the centerline was fitted to the road bed in the public lidar ground model. The stationing, the profile, the wider section, the right of way and the fenced area are made up, and there is no such project. Nobody staked it.',
    kind: 'Construction staking from a road alignment',
    state: 'California',
    place: 'Priest Valley, Monterey County',
    zone,
    sources: ['USGS 3D Elevation Program (lidar ground model)', 'OpenStreetMap', 'Esri World Imagery'],
    tour: [
      'Open the alignment under Layers: the curve, its stations and the profile the crew staked from',
      'Under Layers, open the layers of 198 BASE, a drawing made in Civil 3D: its surface, its alignment and the right of way. Its COGO points, 9001 and up, are in the points list',
      'Open any stake set on the second day and read its station, offset and cut or fill',
      'Compare a slope stake on the inside of the curve with one on the outside: the road is banked there',
      'Open the last day and see how close the finished shoulder came to its design elevation',
    ],
  });

  const kit = { controller: 'DAC224500862', rover: RECEIVERS.r12i('6247R01193'), base: RECEIVERS.r12('5912R10477') };
  const PROJECT = '198 WIDEN';
  const CONTROL_FILE = '198 CONTROL.csv';
  const ESA_FILE = '198 ESA.csv';
  const height = ground(line.pt(sOf(42500), 0));
  const days = ['2026-10-13', '2026-10-14', '2026-11-05'];

  /** A day's job, with the base started on 502 and proved on its neighbors. */
  const start = (o: { name: string; created: string; open: string; next: number; baseHeight: number; note?: string; linked?: string[] }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: height, geoidN: site.geoidN, rng: rng.fork(o.name), linked: o.linked ?? [CONTROL_FILE] });
    for (const c of control) job.keyIn({ name: c.name, code: 'CP', pos: c.published, from: CONTROL_FILE, attrs: c.attrs });
    job.open(o.open);
    if (o.note) job.note(o.note);
    const crew = new Crew({ job, ground, mode: 'rtk', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, blunder: 0.003 });
    job.wait(rng.fork(`setup ${o.name}`).uniform(800, 1200)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: '502', baseHeight: o.baseHeight });
    crew.standAt(cp('502').mark);
    job.wait(100);
    crew.check('501');
    return { job, crew };
  };
  const finish = (job: Job, crew: Crew, last: string) => {
    job.wait(150);
    crew.check(last);
    crew.standAt(cp('502').mark);
    job.wait(360).endSurvey();
  };
  /** What a stake was set to and where it ended up, for the day's cut sheet. */
  interface Staked {
    p: StoredPoint;
    station: string;
    offset: number;
    design?: number;
    what: string;
  }
  const cutSheet = (title: string, rows: Staked[]) =>
    [
      title,
      SIMULATED,
      `Road ${ROAD}. Elevations and distances in US survey feet. Cut is down from the stake to the design, fill is up.`,
      '',
      `${'POINT'.padEnd(7)}${'STATION'.padEnd(12)}${col('OFFSET', 9)}${col('DESIGN EL', 11)}${col('STAKE EL', 10)}${col('CUT/FILL', 10)}  FOR`,
      ...rows.map((r) => {
        const d = r.design === undefined ? undefined : (r.design - r.p.z) / FT;
        return `${r.p.name.padEnd(7)}${r.station.padEnd(12)}${col(lt(r.offset), 9)}${col(r.design === undefined ? '' : usft(r.design, 2), 11)}${col(usft(r.p.z, 2), 10)}${col(d === undefined ? '' : `${d < 0 ? 'C' : 'F'} ${Math.abs(d).toFixed(2)}`, 10)}  ${r.what}`;
      }),
      '',
    ].join('\r\n');

  // ============================================================ day 1: control, and what is there
  {
    const { job, crew } = start({ name: '198 WIDEN 1013', created: '2026-10-12T14:26:40', open: `${days[0]}T07:21:10`, next: 1000, baseHeight: 1.712, note: 'Base on 502. Control by static GNSS and levels, values from 198 CONTROL. Existing conditions through the limits before staking.' });
    crew.check('503');
    crew.check('504');
    const z = (p: Grid) => ground(p);
    const [from, to] = [sOf(BEGIN), sOf(END)];
    // The road bed is wider through the curve than on the tangent.
    const shoulderEdge = (side: -1 | 1) => {
      const out: Grid[] = [];
      for (let s = from; s <= to; s += 5) out.push(line.pt(s, side * ((s < PT - 30 ? 19 : s > PT + 60 ? 14.5 : 19 - (4.5 * (s - (PT - 30))) / 90) * FT + wobble(s, 0.1, 17))));
      return out;
    };
    const lines: LineWork[] = [
      { code: 'AC', line: edge(from, to, -12.3 * FT), z, spacing: 30, fuzz: 0.03, attrs: { Part: 'Traveled way' } },
      { code: 'AC', line: edge(from, to, 12.4 * FT), z, spacing: 30, fuzz: 0.03, attrs: { Part: 'Traveled way' } },
      { code: 'CRN', line: edge(from, to, 0.4 * FT, 0.03), z, spacing: 30, fuzz: 0.03, note: 'Crown at the double yellow.' },
      { code: 'ES', line: shoulderEdge(-1), z, spacing: 30, fuzz: 0.08, attrs: { Material: 'Gravel' } },
      { code: 'ES', line: shoulderEdge(1), z, spacing: 30, fuzz: 0.08, attrs: { Material: 'Gravel' } },
      { code: 'FBW', line: edge(sOf(BEGIN - 40), sOf(END + 40), -49.4 * FT, 0.12), z, spacing: 55, fuzz: 0.05, attrs: { Wire: 'Barbed wire', Strands: 5, Height: 4, Condition: 'Fair', 'Shot at': 'Post' }, note: 'Fence about on the right of way.' },
      { code: 'FBW', line: edge(sOf(BEGIN - 40), sOf(END + 40), 48.7 * FT, 0.12), z, spacing: 55, fuzz: 0.05, attrs: { Wire: 'Barbed wire', Strands: 5, Height: 4, Condition: 'Fair', 'Shot at': 'Post' } },
      { code: 'FL', line: ditch(sOf(42400), to, 1), z, spacing: 32, fuzz: 0.12, attrs: { Channel: 'Ditch', Lining: 'Earth' } },
      { code: 'FL', line: ditch(sOf(42400), to, -1), z, spacing: 32, fuzz: 0.12, attrs: { Channel: 'Ditch', Lining: 'Grass' } },
    ];
    const pipe: Attrs = { End: 'Projecting', Material: 'Corrugated metal', Size: '24 in.', 'Shot at': 'Invert' };
    const points: PointWork[] = [
      { code: 'CUE', pos: culvert.inlet, attrs: { ...pipe, Condition: 'Good' }, note: 'Inlet. Protect in place per plans.', linger: 150 },
      { code: 'CUE', pos: culvert.outlet, attrs: { ...pipe, Condition: 'Rusted through' }, note: 'Outlet. Invert rusted through at the end, rock below.', linger: 180 },
      { code: 'DLN', pos: line.pt(sOf(41903), 22 * FT), attrs: { Kind: 'Culvert marker' } },
      { code: 'DLN', pos: line.pt(sOf(41903), -22 * FT), attrs: { Kind: 'Culvert marker' } },
      ...[41800, 42000, 42100].map((feet): PointWork => ({ code: 'DLN', pos: line.pt(sOf(feet), 14.6 * FT), attrs: { Kind: 'Delineator' } })),
    ];
    crew.survey(lines, points, { pickUp: 45 });
    finish(job, crew, '503');
    book.add(days[0], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[0], CONTROL_FILE, `${control.map((c) => csvRow(c.name, c.published, 'CP')).join('\n')}\n`);
  }

  // ============================================================ what the office sends: the line, a drawing, the stake list
  {
    const rw = (side: -1 | 1) => line.line(sOf(BEGIN - 200), sOf(END + 200), 10, side * RW);
    book.add(
      days[0],
      `${ROAD}.xml`,
      line.toLandXml({ project: 'State Route 198 shoulder widening', profileName: 'A PG', desc: 'Centerline of State Route 198, stations in feet', figures: [{ name: 'RW LT', line: rw(-1) }, { name: 'RW RT', line: rw(1) }] }),
    );

    // The design drawing is a Civil 3D drawing: the designer's ground as a surface, the line as an alignment,
    // the points that go with it as COGO points, and the design's edges around them.
    const base = new Base({ name: '198 BASE', scale: 50, crs: 'CA83-IVF', title: `State Route 198 shoulder widening. ${SIMULATED}` });
    base.layer('C-ROAD-CNTR', 1, 'CENTER').layer('C-ROAD-ETW', 7).layer('C-ROAD-SHLD', 4).layer('C-ROAD-SLOPE', 3, 'DASHED').layer('C-ROAD-RW', 6, 'PHANTOM').layer('C-ESA', 30).layer('C-NOTE', 2);
    const [from, to] = [sOf(BEGIN - 200), sOf(END + 200)];
    const surface: Grid3[] = [];
    for (let s = sOf(BEGIN - 100); s <= sOf(END + 100); s += 3) for (let o = -42; o <= 42; o += 3) surface.push({ ...line.pt(s, o), z: designGround(line.pt(s, o)) });
    base.surface('EG', "Contours 1' and 5' (Background)", surface);
    base.alignment({ name: 'A', style: 'Proposed', labels: 'Major Minor and Geometry Points', station: START, radius: curve.radius!, corners: pis.map((q) => q.p) });
    let number = 9001;
    for (const side of [-1, 1]) for (const s of rwStations) base.point(number++, on(line.pt(s, side * RW)), 'RW');
    base.point(9101, on(line.pt(PT, 0)), 'EC');
    base.point(9201, on(culvert.inlet), 'CULV').point(9202, on(culvert.outlet), 'CULV');
    for (const side of [-1, 1]) {
      base.polyline('C-ROAD-ETW', line.line(sOf(BEGIN), sOf(END), 5, side * section.lane));
      base.polyline('C-ROAD-SHLD', line.line(sOf(BEGIN), sOf(END), 5, side * HINGE));
      base.polyline('C-ROAD-SLOPE', slopeStakes.filter((k) => k.side === side).map((k) => line.pt(k.s, k.right)));
      base.polyline('C-ROAD-RW', line.line(from, to, 5, side * RW));
    }
    base.polyline('C-ESA', [...esa.map((p) => p.pos), line.pt(sOf(42015), -62 * FT), line.pt(sOf(41840), -62 * FT)], true);
    base.text('C-ESA', line.pt(sOf(41930), -52 * FT), 5, 'ESA', 90 - line.at(sOf(41930)).az);
    const delta = (curve.length / curve.radius!) * (180 / Math.PI);
    const tangent = curve.radius! * Math.tan((delta * Math.PI) / 360);
    const data = [
      `CURVE DATA  R = ${usft(curve.radius!, 2)}'  DELTA = ${dms(delta)} LT  T = ${usft(tangent, 2)}'  L = ${usft(curve.length, 2)}'`,
      `BC ${line.label(curve.s0)}   EC ${line.label(PT)}   TANGENT AHEAD ${bearing(line.pieces[2].az0)}`,
      'STATE ROUTE 198 SHOULDER WIDENING, STA 418+00 TO 432+00.',
      '12 FT LANES, 8 FT SHOULDERS, 4:1 FILL, 2:1 CUT.',
      'GRID BEARINGS AND DISTANCES, CALIFORNIA ZONE 4, US SURVEY FEET.',
      SIMULATED.toUpperCase(),
    ];
    // North-east of the road, where a line of text runs away from it.
    const noteAt = line.pt(sOf(42350), -170 * FT);
    for (const [i, text] of data.entries()) base.text('C-NOTE', { e: noteAt.e, n: noteAt.n - i * 14 * FT }, 8, text);
    book.add(days[0], '198 BASE.dwg', base.drawing());

    book.add(
      days[1],
      'STAKING REQUEST 3.txt',
      [
        'STAKING REQUEST NO. 3',
        SIMULATED,
        '',
        'Job:        State Route 198 shoulder widening, Sta 418+00 to 432+00',
        'Requested:  Monday 10/12, for Wednesday 10/14',
        '',
        '1. Slope stakes, both sides, every 50 ft, Sta 418+00 to 432+00. Per 198 SLOPE STAKE LIST.',
        '   Mark each: station, offset, cut or fill to hinge point, slope.',
        '2. Right of way, both sides, every 200 ft and at the end of curve. Lath, flagged.',
        '3. ESA fence line, Sta 418+40 to 420+15 left, points ESA1 to ESA6 in 198 ESA.csv.',
        '',
        `Line and grade from ${ROAD}.xml. Control 501 to 504 per 198 CONTROL.csv.`,
        'Contractor starts clearing left side Monday 10/19.',
        '',
      ].join('\r\n'),
    );
    book.add(
      days[1],
      '198 SLOPE STAKE LIST.txt',
      [
        'STATE ROUTE 198 SHOULDER WIDENING: SLOPE STAKE LIST',
        SIMULATED,
        `Road ${ROAD}. Hinge point (HP) is the edge of shoulder, 20.00 ft from centerline. US survey feet.`,
        '',
        `${'STATION'.padEnd(11)}${'SIDE'.padEnd(6)}${col('HP ELEV', 10)}${col('SLOPE', 8)}${col('CATCH OFF', 11)}${col('CATCH EL', 10)}${col('TO HP', 9)}`,
        ...slopeStakes.map((k) => `${line.label(k.s).padEnd(11)}${(k.side < 0 ? 'LT' : 'RT').padEnd(6)}${col(usft(k.hingeZ, 2), 10)}${col(`${k.slope}:1`, 8)}${col(usft(Math.abs(k.right), 1), 11)}${col(usft(k.z, 2), 10)}${col(`${k.cut ? 'C' : 'F'} ${usft(Math.abs(k.hingeZ - k.z), 1)}`, 9)}`),
        '',
      ].join('\r\n'),
    );
    book.add(days[1], ESA_FILE, `${esa.map((p) => csvRow(p.name, p.pos, 'ESA')).join('\n')}\n`);
  }

  // ============================================================ day 2: slope stakes, right of way and the fenced area
  {
    const { job, crew } = start({ name: '198 WIDEN 1014', created: '2026-10-13T15:40:02', open: `${days[1]}T07:05:35`, next: 2000, baseHeight: 1.688, linked: [CONTROL_FILE, ESA_FILE], note: `Slope stakes per request 3, road ${ROAD}. Lath at the catch, marked to the hinge point.` });
    crew.check('503');
    const staked: Staked[] = [];
    const order = [...slopeStakes.filter((k) => k.side < 0), ...slopeStakes.filter((k) => k.side > 0).reverse()];
    for (const [i, k] of order.entries()) {
      const r = crew.rng;
      // Walk it in, drive the lath, write it up.
      job.wait(r.uniform(95, 210));
      const at = line.pt(k.s + r.normal(0, 0.03), k.right + r.normal(0, 0.03));
      const here = ground(at);
      const toHinge = k.hingeZ - here;
      const p = crew.shot('STK', { ...at, z: here }, {
        kind: 'stake',
        design: { name: `${line.label(k.s, 0)} ${k.side < 0 ? 'L' : 'R'}`, code: '', pos: { ...line.pt(k.s, k.right), z: k.z }, road: { name: ROAD, station: line.station(k.s), offset: k.right, locate } },
        attrs: { Stake: 'Lath', For: 'Slope stake', Station: line.label(k.s), Offset: lt(k.right), 'Cut or fill': `${toHinge < 0 ? 'C' : 'F'} ${(Math.abs(toHinge) / FT).toFixed(1)} to HP at 20.0, ${k.slope}:1` },
      });
      staked.push({ p, station: line.label(k.s), offset: k.right, design: k.z, what: `Slope stake, ${toHinge < 0 ? 'C' : 'F'} ${(Math.abs(toHinge) / FT).toFixed(1)} to HP` });
      // A look at the control when the left side is done, before starting back.
      if (i === order.length / 2 - 1) crew.check('504');
    }
    // Lunch at the truck, then the right of way and the fenced area.
    job.wait(2400);
    crew.check('501');
    job.note('Right of way at 50.00 each side, then the ESA fence line from 198 ESA.');

    {
    const order = [...rwStations.map((s) => ({ s, side: -1 })), ...[...rwStations].reverse().map((s) => ({ s, side: 1 }))];
    for (const k of order) {
      const r = crew.rng;
      job.wait(r.uniform(110, 230));
      const right = k.side * RW;
      const at = line.pt(k.s + r.normal(0, 0.02), right + r.normal(0, 0.02));
      const p = crew.shot('STK', on(at), {
        kind: 'stake',
        design: { name: `${line.label(k.s, 0)} RW`, code: '', pos: on(line.pt(k.s, right)), noElevation: true, road: { name: ROAD, station: line.station(k.s), offset: right, locate } },
        attrs: { Stake: 'Lath', For: 'Right of way', Station: line.label(k.s), Offset: lt(right) },
        note: Math.abs(k.s - PT) < 0.01 ? 'End of curve.' : undefined,
      });
      staked.push({ p, station: line.label(k.s), offset: right, what: 'Right of way' });
    }
    for (const e of esa) {
      const r = crew.rng;
      job.wait(r.uniform(120, 220));
      const at = { n: e.pos.n + r.normal(0, 0.03), e: e.pos.e + r.normal(0, 0.03) };
      const where = line.locate(e.pos);
      const p = crew.shot('STK', on(at), { kind: 'stake', design: { name: e.name, code: 'ESA', pos: on(e.pos), noElevation: true }, attrs: { Stake: 'Lath', For: 'Limit of work', Station: line.label(where.s), Offset: lt(where.o), Note: 'ESA fence line' } });
      staked.push({ p, station: line.label(where.s), offset: where.o, what: `ESA fence, ${e.name}` });
    }
    }
    finish(job, crew, '503');
    book.add(days[1], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[1], '198 CUT SHEET 1014.txt', cutSheet('STATE ROUTE 198 SHOULDER WIDENING: STAKES SET 10/14', staked));
  }

  // ============================================================ day 3, three weeks on: the finished shoulders
  {
    const { job, crew } = start({ name: '198 WIDEN 1105', created: '2026-11-04T13:15:09', open: `${days[2]}T08:03:45`, next: 3000, baseHeight: 1.694, note: 'Edge of the new shoulder against the design, every 100 ft. Paved 10/30.' });
    crew.check('503');
    const built = rng.fork('built');
    const staked: Staked[] = [];
    const stations = Array.from({ length: (END - BEGIN) / 100 + 1 }, (_, i) => sOf(BEGIN + i * 100));
    for (const k of [...stations.map((s) => ({ s, side: -1 })), ...[...stations].reverse().map((s) => ({ s, side: 1 }))]) {
      const right = k.side * HINGE;
      // The paver's edge is not the designer's line, and the mat is not the designer's grade.
      const at = line.pt(k.s + built.normal(0, 0.04), right + built.normal(0, 0.025));
      const design = road.z(k.s, right);
      // Each side is its own line.
      const p = crew.shot(k.side < 0 ? 'AC1' : 'AC2', { ...at, z: design + built.normal(0, 0.009) }, {
        kind: 'stake',
        design: { name: `${line.label(k.s, 0)} ${k.side < 0 ? 'L' : 'R'} ES`, code: '', pos: { ...line.pt(k.s, right), z: design }, road: { name: ROAD, station: line.station(k.s), offset: right, locate } },
        attrs: { Part: 'Shoulder' },
      });
      staked.push({ p, station: line.label(k.s), offset: right, design, what: 'Edge of shoulder, as built' });
    }
    finish(job, crew, '504');
    book.add(days[2], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[2], '198 SHOULDER CHECK 1105.txt', cutSheet('STATE ROUTE 198 SHOULDER WIDENING: FINISHED SHOULDER CHECK 11/05', staked));
  }
  return book;
}
