// A subdivision that never was: 28 lots on ten acres of open federal land
// south of Winnemucca, Nevada, staked from bare sagebrush to the last
// monument.
//
// Real: the ground, and the section corners the ten acres are measured from.
//
// Made up: everything else. The lots, the street, the grades, the pipes, the
// crew, its days and every measurement. Nobody we know of plans to build here.

import { Alignment, type Pvi } from '../lib/alignment.ts';
import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dwg, uprightAlong } from '../lib/dwg.ts';
import { FT, ZONES, azimuth, bearing, combinedScale, dist, polar, toGrid, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { levelRun } from '../lib/level.ts';
import { centroid, insideRing, project, rectangle, resample, smooth, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { areaIn, beside, drawn, figureLength, meets, nearest, onFigure, parcelsXml, partOf, reversed, round, straight, type Figure } from '../lib/figure.ts';

const ft = (feet: number) => feet * FT;
const zone = ZONES.nvWest;

/** The NW1/4 of the SE1/4 of section 6, T. 35 N., R. 38 E.: its corners as the Bureau of Land Management publishes them. */
const FORTY = { sw: [40.9335787, -117.7467294], nw: [40.9372234, -117.7466764], ne: [40.9374077, -117.7418523], se: [40.9337535, -117.7418738] } as const;

// ---------------------------------------------------------------- the map

/** From the centerline: the street's half width, the back of its curb, the walk's back. Feet. */
const HALF = 25;
const CURB = 17.5;
const WALK = 22;
/** The cul-de-sac: right-of-way and back of curb. */
const BULB = 50;
const BULB_CURB = 42.5;
const RADIUS = 75;

export interface Lot {
  name: string;
  figure: Figure;
  /** Where its front is: distances along the right-of-way line. */
  front: [number, number];
}

export function layout() {
  const c = Object.fromEntries(Object.entries(FORTY).map(([k, [lat, lon]]) => [k, toGrid(zone, lat, lon)])) as Record<keyof typeof FORTY, Grid>;
  const lerp = (a: Grid, b: Grid, t: number): Grid => ({ n: a.n + (b.n - a.n) * t, e: a.e + (b.e - a.e) * t });
  const part = (u: number, v: number) => lerp(lerp(c.sw, c.se, u), lerp(c.nw, c.ne, u), v);
  const tract = { sw: part(0.25, 0), nw: part(0.25, 0.5), ne: part(0.75, 0.5), se: part(0.75, 0) };
  const boundary: Figure = [straight(tract.sw, tract.nw), straight(tract.nw, tract.ne), straight(tract.ne, tract.se), straight(tract.se, tract.sw)];

  // The street keeps 160 ft inside the south, east and north lines.
  const az = { south: azimuth(tract.sw, tract.se), east: azimuth(tract.se, tract.ne), north: azimuth(tract.ne, tract.nw), west: azimuth(tract.sw, tract.nw) };
  const cross = (p: Grid, a: number, q: Grid, b: number): Grid => {
    const d = dist(p, q);
    const t = azimuth(p, q);
    return polar(p, a, (d * Math.sin(((b - t) * Math.PI) / 180)) / Math.sin(((b - a) * Math.PI) / 180));
  };
  const IN = ft(160);
  const s0 = polar(tract.sw, az.south - 90, IN);
  const e0 = polar(tract.se, az.east - 90, IN);
  const n0 = polar(tract.ne, az.north - 90, IN);
  const begin = cross(s0, az.south, tract.sw, az.west);
  const pi1 = cross(s0, az.south, e0, az.east);
  const pi2 = cross(e0, az.east, n0, az.north);
  const farEnd = cross(n0, az.north, tract.nw, az.west);
  const end = polar(farEnd, az.north + 180, ft(95));
  const line = (pvis: Pvi[] = []) => new Alignment('SHADSCALE DRIVE', ft(1000), [{ p: begin }, { p: pi1, radius: ft(RADIUS) }, { p: pi2, radius: ft(RADIUS) }, { p: end }], pvis);
  const street = line();

  /** The street's edge as one line, the street on its left: out along the south side, round the cul-de-sac and back. */
  const loop = (half: number, bulb: number) => {
    const r = ft(BULB - half);
    const back = Math.sqrt((ft(bulb) + r) ** 2 - ft(BULB) ** 2);
    const turn = street.length - back;
    const right = beside(street, ft(half), 0, turn);
    const left = beside(street, -ft(half), 0, turn);
    // The tract's west line crosses the street at a slant: each edge ends on it.
    for (const side of [right, left]) side[0] = { ...side[0], a: cross(side[0].b, az.south, tract.sw, az.west) };
    const cr = street.pt(turn, ft(BULB));
    const cl = street.pt(turn, -ft(BULB));
    const br = polar(end, azimuth(end, cr), ft(bulb));
    const bl = polar(end, azimuth(end, cl), ft(bulb));
    return [...right, round(right[right.length - 1].b, br, cr, true), round(br, bl, end, false), round(bl, left[left.length - 1].b, cl, true), ...reversed(left)] as Figure;
  };
  const row = loop(HALF, BULB);
  const curb = loop(CURB, BULB_CURB);
  const walk = loop(WALK, BULB_CURB + WALK - CURB);

  // ---------------------------------------------------------------- lots
  const lots: Lot[] = [];
  const hit = (from: Grid, a: number, name: string) => {
    const m = meets(row, from, a);
    if (!m) throw new Error(`Lot line ${name} misses the street`);
    return m;
  };
  /** A lot outside the street: its two side lines, each from the back to the front, and any corner of the tract behind it. */
  type Side = { back: Grid; front: { p: Grid; s: number } };
  const outer = (name: string, one: Side, two: Side, behind: Grid[] = []) => {
    const rear = [two.back, ...behind, one.back];
    lots.push({ name, front: [one.front.s, two.front.s], figure: [...partOf(row, one.front.s, two.front.s), straight(two.front.p, two.back), ...rear.slice(1).map((p, i) => straight(rear[i], p)), straight(one.back, one.front.p)] });
  };
  const onSouth = (u: number): Side => { const back = polar(tract.sw, az.south, ft(u)); return { back, front: hit(back, az.west, `south ${u}`) }; };
  const onNorth = (u: number): Side => { const back = polar(tract.nw, az.north + 180, ft(u)); return { back, front: hit(back, az.west + 180, `north ${u}`) }; };
  const arcs = street.pieces.filter((p) => p.kind === 'curve');
  const middle = (i: number) => onFigure(beside(street, ft(HALF), arcs[i].s0, arcs[i].s0 + arcs[i].length), 0.5 * ((street.pieces[i * 2 + 1].length * (RADIUS + HALF)) / RADIUS)).p;
  const cornerLine = (corner: Grid, i: number): Side => { const m = middle(i); return { back: corner, front: { p: m, s: nearest(row, m).s } }; };
  const legMid = (arcs[0].s0 + arcs[0].length + arcs[1].s0) / 2;
  const onEast = (d: number): Side => {
    const { p, az: a } = street.at(legMid);
    const from = polar(p, a, ft(d));
    const back = cross(from, a + 90, tract.se, az.east);
    return { back, front: hit(back, a - 90, `east ${d}`) };
  };
  const west: Side = (() => { const back = tract.sw; return { back, front: { p: row[0].a, s: 0 } }; })();
  const W = 66;
  const south = [west, ...[1, 2, 3, 4, 5, 6, 7].map((i) => onSouth(i * W))];
  for (let i = 0; i < 7; i++) outer(String(i + 1), south[i], south[i + 1]);
  const se = cornerLine(tract.se, 0);
  const ne = cornerLine(tract.ne, 1);
  const east = [-1.5, -0.5, 0.5, 1.5].map((k) => onEast(k * 81));
  outer('8', south[7], se);
  outer('9', se, east[0]);
  for (let i = 0; i < 3; i++) outer(String(10 + i), east[i], east[i + 1]);
  outer('13', east[3], ne);
  const north = [462, 396, 330, 264, 198].map(onNorth);
  outer('14', ne, north[0]);
  for (let i = 0; i < 4; i++) outer(String(15 + i), north[i], north[i + 1]);
  // Round the cul-de-sac the side lines run to its middle.
  const radial = (toward: number, i: number): Side => { const front = polar(end, toward, ft(BULB)); const back = i ? cross(end, toward, tract.nw, az.west) : cross(end, toward, tract.nw, az.north); return { back, front: { p: front, s: nearest(row, front).s } }; };
  const up = radial(az.north + 90, 0);
  const out = radial(az.north, 1);
  outer('19', north[4], up);
  outer('20', up, out, [tract.nw]);

  // The block inside the street: two rows back to back, and the basin at the low end.
  const mid = (from: Grid) => { const a = meets(row, from, az.west)!; return a; };
  const innerSouth = beside(street, -ft(HALF), 0, arcs[0].s0 + arcs[0].length / 2);
  const eastEdge = beside(street, -ft(HALF), arcs[0].s0 + arcs[0].length, arcs[1].s0);
  const sStart = onFigure(innerSouth, ft(140)).p;
  const eastAt = onFigure(eastEdge, pieceMid(eastEdge)).p;
  const span = dist(sStart, cross(sStart, az.south, eastAt, az.east));
  const cols = [0, 1, 2, 3, 4].map((i) => {
    if (i === 4) return undefined;
    const from = polar(sStart, az.south, (span * i) / 4);
    const s = nearest(row, from).s;
    const n = mid(polar(from, az.west, 0.01));
    return { s: { p: from, s }, n, m: lerp(from, n.p, 0.5) };
  });
  const eastMid = { p: cross(cols[0]!.m, azimuth(cols[0]!.m, cols[3]!.m), eastAt, az.east), s: 0 };
  eastMid.s = nearest(row, eastMid.p).s;
  const inner = (name: string, from: { p: Grid; s: number }, to: { p: Grid; s: number }, back: Grid[]) => {
    const pts = [to.p, ...back, from.p];
    lots.push({ name, front: [from.s, to.s], figure: [...partOf(row, from.s, to.s), ...pts.slice(1).map((p, i) => straight(pts[i], p))] });
  };
  // On the way back the street's edge runs east on the north row, then south, then west.
  for (let i = 0; i < 3; i++) inner(String(21 + i), cols[i]!.n, cols[i + 1]!.n, [cols[i + 1]!.m, cols[i]!.m]);
  inner('24', cols[3]!.n, eastMid, [cols[3]!.m]);
  inner('25', eastMid, cols[3]!.s, [cols[3]!.m]);
  for (let i = 2; i >= 0; i--) inner(String(28 - i), cols[i + 1]!.s, cols[i]!.s, [cols[i]!.m, cols[i + 1]!.m]);
  const total = figureLength(row);
  const basin: Lot = {
    name: 'A', front: [out.front.s, cols[0]!.n.s],
    figure: [...partOf(row, out.front.s, cols[0]!.n.s), straight(cols[0]!.n.p, cols[0]!.m), straight(cols[0]!.m, cols[0]!.s.p), ...partOf(row, cols[0]!.s.s, total), straight(row[row.length - 1].b, out.back), straight(out.back, out.front.p)],
  };
  return { tract, boundary, az, street, line, end, row, curb, walk, lots, basin, arcs, legMid, cross };
}

// ---------------------------------------------------------------- grades

/** The street's grade line: stations and elevations in feet, and the length of the vertical curve at each. */
const PROFILE: [number, number, number][] = [[0, 4399.9, 0], [480, 4415.4, 100], [795, 4413.8, 100], [1149, 4403.36, 50], [1205.1, 4402.6, 0]];
/** Feet over the grade line at the centerline: the lip of the gutter, its flowline and the top of the curb. */
const FALL = 0.02;
const LIP_AT = CURB - 2;
const PAN = 0.1;
const CURB_HIGH = 0.5;

export interface Manhole { name: string; s: number; p: Grid; rim: number; out: number; ins: { from: string; z: number }[]; into?: string }
export interface Pad { lot: string; ring: Grid[]; z: number; az: number; center: Grid }

export function grading(d: ReturnType<typeof layout>) {
  const street = d.line(PROFILE.map(([s, z, l]) => ({ s: ft(s), z: ft(z), length: ft(l) })));
  const turn = street.length - Math.sqrt((ft(BULB_CURB) + ft(BULB - CURB)) ** 2 - ft(BULB) ** 2);
  const curbLength = figureLength(d.curb);
  // Where the curb leaves the straight for the cul-de-sac on each side, and the low point at the far end between them.
  const bcr = nearest(d.curb, street.pt(turn, ft(CURB))).s;
  const ecr = nearest(d.curb, street.pt(turn, -ft(CURB))).s;
  const low = nearest(d.curb, polar(d.end, d.az.north, ft(BULB_CURB))).s;
  const crownToTop = -FALL * LIP_AT - PAN + CURB_HIGH;
  const lowTop = street.pg(turn) + ft(crownToTop) - 0.015 * (low - bcr);
  /** The top of the curb by the distance along it. */
  const top = (s: number): number => {
    if (s <= bcr || s >= ecr) return street.pg(street.locate(onFigure(d.curb, Math.max(0, Math.min(curbLength, s))).p).s) + ft(crownToTop);
    const from = s <= low ? street.pg(turn) + ft(crownToTop) : street.pg(turn) + ft(crownToTop);
    const f = s <= low ? (s - bcr) / (low - bcr) : (ecr - s) / (ecr - low);
    return from + (lowTop - from) * f;
  };
  /** The finished street: pavement, gutter, curb, walk and the strip behind it. */
  const finished = (p: Grid): number => {
    const c = nearest(d.curb, p);
    const t = top(c.s);
    const back = c.o / FT;
    if (back > 0) return t + ft(back <= WALK - CURB ? 0.015 * back : 0.015 * (WALK - CURB) + 0.02 * (back - (WALK - CURB)));
    const inside = -back;
    if (inside <= 0.5) return t;
    const flow = t - ft(CURB_HIGH);
    if (inside <= 2) return flow + (ft(PAN) * (inside - 0.5)) / 1.5;
    const lip = flow + ft(PAN);
    // In the cul-de-sac the pavement rises to its middle from all round.
    const r = dist(p, d.end) / FT;
    const edge = lip + ft(FALL * (inside - 2));
    if (c.s > bcr && c.s < ecr && r < BULB_CURB) return lip + (street.pg(street.length) - lip) * Math.min(1, (inside - 2) / (BULB_CURB - 2));
    return edge;
  };

  /** A place in the tract by its distance along the south line and up the west line, feet. */
  const inTract = (u: number, v: number) => polar(polar(d.tract.sw, d.az.west, ft(v)), d.az.south, ft(u));

  // ---------------------------------------------------------------- pads, 50 ft across the lot and 60 ft deep
  const pads: Pad[] = d.lots.map((l) => {
    const n = Number(l.name);
    const s = n === 24 ? l.front[0] + ft(43) : n === 25 ? l.front[1] - ft(43) : n === 21 ? l.front[1] - ft(41) : n === 19 ? l.front[0] + ft(44) : (l.front[0] + l.front[1]) / 2;
    const at = onFigure(d.row, s);
    // Square to the street, in the middle of the lot: most side lines run with the tract's west line.
    const az = n === 20 ? d.az.west : at.az + 90;
    const slant = n <= 7 ? d.az.west + 180 : n >= 15 && n <= 18 ? d.az.west : n >= 21 && n <= 24 ? d.az.west + 180 : n >= 25 ? d.az.west : az;
    const center = n === 20 ? inTract(46, 600) : polar(at.p, slant, ft(20 + 30));
    const c = nearest(d.curb, at.p).s;
    return { lot: l.name, ring: rectangle(center, az, ft(60), ft(50)), az, center, z: ft(Number((top(c) / FT + 1.6).toFixed(1))) };
  });

  // ---------------------------------------------------------------- the basin: a flat bottom, banks at three to one
  const bottom = { ring: [inTract(30, 215), inTract(30, 400), inTract(78, 402), inTract(78, 217)], z: ft(4394.5) };

  // ---------------------------------------------------------------- sewer
  const arcAt = (i: number, f: number) => d.arcs[i].s0 + d.arcs[i].length * f;
  const north = (u: number) => { const p = polar(d.tract.nw, d.az.north + 180, ft(u)); return street.locate(d.cross(p, d.az.west, d.end, d.az.north)).s; };
  const mh = [['1', ft(12)], ['2', ft(120)], ['3', arcAt(0, 0.25)], ['4', arcAt(0, 0.75)], ['5', arcAt(1, 0.25)], ['6', arcAt(1, 0.75)], ['7', north(120)]] as [string, number][];
  const manholes = new Map<string, Manhole>(mh.map(([k, s]) => [k, { name: `SSMH ${k}`, s, p: street.pt(s, 0), rim: street.pg(s), out: 0, ins: [] }]));
  const m = (k: string) => manholes.get(k)!;
  const run = (from: string, to: string, slope?: number, out?: number) => {
    const [a, b] = [m(from), m(to)];
    a.into = to;
    a.out = out ?? Math.min(...a.ins.map((i) => i.z)) - ft(0.1);
    b.ins.push({ from, z: slope === undefined ? Number.NaN : a.out - slope * dist(a.p, b.p) });
  };
  const inverts = (feet: number) => ft(Number((feet / FT).toFixed(2)));
  run('4', '5', 0.005, inverts(m('4').rim - ft(7)));
  run('5', '6', 0.01);
  // The next run falls with the street and arrives seven feet down.
  run('6', '7');
  m('7').ins[0].z = m('7').rim - ft(6.9);
  run('7', '2', 0.005);
  run('3', '2', undefined, inverts(m('3').rim - ft(7.5)));
  m('2').ins.find((i) => i.from === '3')!.z = m('2').ins.find((i) => i.from === '7')!.z;
  run('2', '1', 0.005);
  m('1').out = m('1').ins[0].z - ft(0.1);
  for (const x of manholes.values()) {
    x.rim = inverts(finished(x.p));
    x.out = inverts(x.out);
    for (const i of x.ins) i.z = inverts(i.z);
  }

  // ---------------------------------------------------------------- storm drain: three inlets and two pipes to the basin
  const onCurb = (s: number, out: number) => { const a = onFigure(d.curb, s); return polar(a.p, a.az + 90, ft(out)); };
  const e = nearest(d.curb, street.pt(ft(20), ft(CURB))).s;
  const w = nearest(d.curb, street.pt(ft(20), -ft(CURB))).s;
  const inlets = [
    { name: 'CB 1', s: e, p: onCurb(e, -1.2), flow: top(e) - ft(CURB_HIGH), out: inverts(top(e) - ft(CURB_HIGH + 3.3)) },
    { name: 'CB 2', s: w, p: onCurb(w, -1.2), flow: top(w) - ft(CURB_HIGH), out: inverts(top(w) - ft(CURB_HIGH + 3.6)) },
    { name: 'CB 3', s: low, p: onCurb(low, -1.2), flow: lowTop - ft(CURB_HIGH), out: inverts(lowTop - ft(CURB_HIGH + 3.4)) },
  ];
  const outfalls = [
    { name: 'FES 1', p: inTract(36, 211), z: ft(4395.2) },
    { name: 'FES 2', p: inTract(50, 406), z: ft(4395.3) },
  ];
  const storm = [
    { name: 'SD 1', from: inlets[0], to: { name: 'CB 2', p: inlets[1].p, z: inlets[1].out + ft(0.1) } },
    { name: 'SD 1', from: inlets[1], to: outfalls[0] },
    { name: 'SD 2', from: inlets[2], to: outfalls[1] },
  ];
  return { street, inTract, top, finished, pads, bottom, manholes, inlets, outfalls, storm, bcr, ecr, low, curbLength };
}
const pieceMid = (f: Figure) => figureLength(f) / 2;

const LAT = 40.9345;
const LON = -117.7445;
const DAY = { topo: '2026-03-10', levels: '2026-03-11', design: '2026-04-20', rough: '2026-05-05', pads: '2026-06-02', sewer: '2026-06-10', curb: '2026-07-14', built: '2026-08-25', corners: '2026-09-15', street: '2026-09-16', office: '2026-09-18' };
const NO_LS = 'license number left out here';
const ROAD = 'SHADSCALE DRIVE';
/** Lots whose pads were not at grade the first time, and by how much. Feet. */
const OFF_GRADE: Record<string, number> = { 9: 0.17, 17: -0.24 };

export async function build(): Promise<Book> {
  const site = await Site.open({ zone, lat: LAT, lon: LON, halfN: 220, halfE: 260, pixel: 1, seed: 'shadscale bench', osm: false });
  const root = new Rng('shadscale bench');
  const d = layout();
  const g = grading(d);
  const street = g.street;
  const { inTract } = g;
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const signed = (v: number, places = 2) => (Number(v.toFixed(places)) === 0 ? (0).toFixed(places).padStart(places + 3) : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(places)}`);
  const cutFill = (design: number, stake: number, places = 2) => {
    const v = Number(((design - stake) / FT).toFixed(places));
    return v === 0 ? 'GRADE' : `${v < 0 ? 'C' : 'F'} ${Math.abs(v).toFixed(places)}`;
  };
  const locate = (p: Grid) => {
    const q = street.locate(p);
    return { station: street.station(q.s), offset: q.o };
  };
  const roadStake = (s: number, right: number) => ({ name: ROAD, station: street.station(s), offset: right, locate });

  // ---------------------------------------------------------------- the ground: as it was, as graded, as finished
  const tractRing = drawn(d.boundary);
  const basinRing = drawn(d.basin.figure);
  const away = (ring: Line, p: Grid) => (insideRing(ring, p) ? 0 : Math.abs(project([...ring, ring[0]], p).o));
  const native = (p: Grid) => site.z(p);
  const bump = (p: Grid, size: number) => (size * (Math.sin(p.n / 3.1 + 1) * Math.cos(p.e / 2.7) + 0.6 * Math.sin((p.n + p.e) / 1.9))) / 1.6;
  const near = (m: number) => 1 / (m + 0.3) ** 2;
  /** The lots between the street, the pads and the tract's lines, before the basin is dug. */
  const slopes = (p: Grid, edge: { s: number; o: number }, pad?: (lot: string) => number): number => {
    const parts = [{ w: near(edge.o), z: g.finished(onFigure(d.row, edge.s).p) }, { w: near(Math.abs(project([...tractRing, tractRing[0]], p).o)), z: native(p) }];
    if (pad)
      for (const x of g.pads) {
        const m = away(x.ring, p);
        if (m === 0) return x.z + ft(pad(x.lot));
        parts.push({ w: near(m), z: x.z + ft(pad(x.lot)) });
      }
    return parts.reduce((s, x) => s + x.w * x.z, 0) / parts.reduce((s, x) => s + x.w, 0);
  };
  const shaped = (o: { paved: boolean; pad: (lot: string) => number }) => (p: Grid): number => {
    if (!insideRing(tractRing, p)) return native(p);
    const edge = nearest(d.row, p);
    if (edge.o <= 0) {
      const z = g.finished(p);
      if (o.paved) return z;
      // Before the curb: subgrade in the street, and the strip behind the curb left a third of a foot low.
      return z - ft(nearest(d.curb, p).o > 0 ? 0.33 : 0.92) + bump(p, ft(0.09));
    }
    if (insideRing(basinRing, p)) return Math.min(slopes(p, edge), g.bottom.z + away(g.bottom.ring, p) / 3) + bump(p, ft(0.05));
    return slopes(p, edge, o.pad) + bump(p, ft(0.03));
  };
  const padSet = root.fork('pads');
  const wander = new Map(g.pads.map((p) => [p.lot, padSet.bounded(0, 0.028, 2)]));
  const firstPads = shaped({ paved: false, pad: (l) => OFF_GRADE[l] ?? wander.get(l)! });
  const graded = shaped({ paved: false, pad: (l) => wander.get(l)! });
  const finished = shaped({ paved: true, pad: (l) => wander.get(l)! });
  /** Earth moved, cubic yards, on a grid of two meters. */
  const earth = (() => {
    let [cut, fill] = [0, 0];
    const flat = shaped({ paved: false, pad: () => 0 });
    for (let u = 3; u < 680; u += 6.5) for (let v = 3; v < 680; v += 6.5) {
      const p = inTract(u, v);
      if (!insideRing(tractRing, p)) continue;
      const dz = (flat(p) - native(p)) * ft(6.5) ** 2;
      if (dz > 0) fill += dz;
      else cut -= dz;
    }
    const yards = (m3: number) => Math.round(m3 / FT ** 3 / 27 / 100) * 100;
    return { cut: yards(cut), fill: yards(fill) };
  })();

  // ---------------------------------------------------------------- marks, where they really are
  const marks = new Map<string, Grid3>();
  const TRACT: Record<string, { p: Grid; what: string }> = { 1: { p: d.tract.sw, what: 'South-west corner of the tract' }, 2: { p: d.tract.nw, what: 'North-west corner of the tract' }, 3: { p: d.tract.ne, what: 'North-east corner of the tract' }, 4: { p: d.tract.se, what: 'South-east corner of the tract' } };
  {
    const r = root.fork('marks');
    const CONTROL_AT: Record<string, [number, number]> = { 101: [712, -35], 102: [-42, -38], 103: [-40, 705], 104: [712, 700], 105: [-42, 330] };
    for (const [k, [u, v]] of Object.entries(CONTROL_AT)) marks.set(k, { ...inTract(u, v), z: native(inTract(u, v)) + ft(0.05) });
    for (const [k, t] of Object.entries(TRACT)) marks.set(k, { n: t.p.n + r.normal(0, 0.003), e: t.p.e + r.normal(0, 0.003), z: native(t.p) + ft(0.2) });
  }

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'nv-shadscale-bench',
    name: 'Shadscale Bench: Staking 28 Lots',
    blurb: 'A made-up subdivision built from bare sagebrush: first topo, pad stakes, sewer and curb with cut sheets, the as-built, and a monument at every lot corner. Eight field days on one design file.',
    about: `Everything a crew does for a small subdivision, from the first shot in the sagebrush in March to the last brass cap in September. Topo and control. Lath for the grading. A check of every building pad. Hubs for the sewer, with a cut sheet. Hubs for the curb, every 25 ft on both sides. What was really built, against the plan. Then the monuments: aluminum caps at the corners of the tract, a rebar at every lot corner, and disks in wells down the middle of the street, as Nevada law asks before a final map is recorded.

There is no such subdivision. The land is open federal land south of Winnemucca, picked because nothing is on it, and nobody we know of plans to build there. The slope of the ground is real, and the ten acres are a real piece of a section by the Bureau of Land Management's published corners. The lots, the street and its name, the design, the crew and every measurement are made up. That includes the monuments: nothing here says what is or is not in the ground at a corner of this section.

What to look at: the design came as an AutoCAD drawing and a LandXML file, the two things an office on Civil 3D sends out, and both open on the map under the field work. Two pads out of 28 were off grade in June and were graded again. And every stake says how far it is from the place it was meant for.`,
    kind: 'Subdivision construction staking',
    state: 'Nevada',
    place: 'Open federal land south of Winnemucca, Humboldt County: T. 35 N., R. 38 E., section 6',
    zone,
    sources: [
      'Section corners: BLM Nevada Public Land Survey System (https://gis.blm.gov/nvarcgis/rest/services/BLM_Nevada_Public_Land_Survey_System)',
      'Who holds the land: BLM Surface Management Agency map (https://gis.blm.gov/arcgis/rest/services/lands)',
      'Ground: USGS 3D Elevation Program, 1 meter lidar',
      'Monuments and final maps: Nevada Revised Statutes 278.371 and 278.372 (https://www.leg.state.nv.us/nrs/nrs-278.html)',
      'The dirt road: aerial imagery, Esri World Imagery',
      'Geoid: NGS GEOID18',
    ],
    tour: [
      'Turn on satellite. The street, the lots and the basin are the design; the land under them is still sagebrush.',
      'Open SB DESIGN.xml from the file list: the street with its curves and grade line, and all 28 lots, from a LandXML file.',
      'Tap a stake along the street in SB 0714 CURB.jxl: its station and offset, the cut or fill to the top of the curb, and how far it is from the design.',
      'Open SB SEWER CUTS 0610.txt: the sheet the pipe crew works from, one line for each hub.',
      'Tap the pad on lot 17 in SB 0602 PADS.jxl, then point 17CK in SB 0610 SEWER.jxl: low in June, and right eight days later.',
      'Tap a lot corner in SB 0915 CORNERS.jxl, then the brass disks in the street in SB 0916 CENTERLINE.jxl.',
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

  // ---------------------------------------------------------------- how the jobs are run
  const kit = { controller: 'DAC236001185', rover: RECEIVERS.r12i('6409R01174'), base: RECEIVERS.r10('5931R10417'), gun: INSTRUMENTS.s7('36918827', 'S7 36918827') };
  const CONTROL_FILE = 'SB CONTROL.csv';
  const DESIGN_FILE = 'SB DESIGN.xml';
  const PAD_FILE = 'SB PADS.csv';
  const CORNER_FILE = 'SB CORNERS.csv';
  const rod: Target = { name: 'Rod', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562) };
  const control = new Map<string, Grid3>([['101', marks.get('101')!]]);
  const start = (o: { name: string; created: string; note: string; linked?: string[] }) => {
    const job = new Job({ name: o.name, zone, project: 'SHADSCALE BENCH', created: o.created, controllerSerial: kit.controller, projectHeight: ft(4410), geoidN: site.geoidN, description: SIMULATED, note: SIMULATED, linked: o.linked, rng: root.fork(o.name) });
    job.wait(200);
    job.note(o.note);
    return job;
  };
  const bring = (job: Job, names: string[]) => {
    for (const k of names) {
      job.keyIn({ name: k, code: 'CP', pos: control.get(k)!, from: CONTROL_FILE });
      job.wait(2);
    }
  };
  const rover = (job: Job, next: number, ground: (p: Grid) => number, height: number) => {
    if (!job.points.has('101')) bring(job, ['101']);
    job.wait(job.rng.uniform(700, 1000)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: '101', baseHeight: height, short: true });
    const crew = new Crew({ job, ground, mode: 'rtk', next, rng: root.fork(`crew ${job.opts.name}`), marks, sky: () => 0.02, walk: 1.2, blunder: 0.004, endCodes: true });
    crew.standAt(marks.get('101')!);
    job.wait(90);
    return crew;
  };
  const down = (job: Job, crew: Crew) => {
    crew.standAt(marks.get('101')!);
    job.wait(crew.rng.uniform(300, 500)).endSurvey();
  };
  /** The instrument in the open, placed from the control round the tract. */
  const free = (job: Job, name: string, at: Grid, from: string[], next: number, ground: (p: Grid) => number, note: string) => {
    const crew = new Crew({ job, ground, mode: 'ts', next, rng: root.fork(`${job.opts.name} ${name}`), marks, control: [name], rod, reach: 200, settle: [8, 17], walk: 1.2, blunder: 0, checkSetups: false, endCodes: true });
    crew.standAt(at);
    crew.resect(name, { ...at, z: ground(at) + 0.01 }, from, { code: 'CP', sets: 2, note });
    return crew;
  };
  const middle = inTract(331, 331);
  const westSide = inTract(133, 305);

  // ============================================================ 3/10: the ground as it is
  const looks = new Map<string, StoredPoint[]>(['102', '103', '104', '105'].map((k) => [k, []]));
  const found = new Map<string, StoredPoint>();
  {
    const job = start({
      name: 'SB 0310 TOPO', created: '2026-03-10T07:36:18',
      note: 'Clear, 31 F, frost on the brush till nine. Crew of two and a side-by-side.\nTen acres of sagebrush: control, the four corners of the tract, and ground shots about every 60 ft and a little past the lines, out to the dirt road on the west.\nNevada Coordinate System of 1983, west zone, US survey feet. Base on 101, set last week, position from a five hour static session.',
    });
    job.keyIn({ name: '101', code: 'CP', pos: control.get('101')!, control: true, attrs: { Mark: 'Rebar and cap', Stamping: 'CP 101', 'Set in': 'Ground', Condition: 'Good' } });
    const crew = rover(job, 1001, native, 1.655);
    const cap = (k: string) => ({ Mark: 'Rebar and cap', Stamping: `CP ${k}`, 'Set in': 'Ground', Condition: 'Good' });
    const WHERE: Record<string, string> = { 102: 'Set today, outside the south-west corner', 103: 'Set today, outside the north-west corner', 104: 'Set today, outside the north-east corner', 105: 'Set today, west line, across from the basin' };
    const NOTE: Record<string, string> = { 1: 'Flush, brushed off. Lath beside it.', 3: 'Leaning to the east. Held where the bar goes into the ground, not the cap.' };
    const corner = (k: string) => found.set(k, crew.shot('FND', marks.get(k)!, { name: k, kind: 'observed', epochs: 180, attrs: { Monument: 'Rebar with cap', Size: '5/8 in. rebar, plastic cap', Marking: NO_LS, 'Set in': 'Ground', Height: 0.2, Condition: k === '3' ? 'Leaning' : 'Good', Origin: 'Licensed surveyor of record', Corner: 'Tract or subdivision boundary', 'Corner ID': TRACT[k].what }, note: NOTE[k] }));
    const mark = (k: string) => { job.wait(crew.rng.uniform(260, 420)); looks.get(k)!.push({ ...crew.shot('CP', marks.get(k)!, { name: k, kind: 'observed', epochs: 180, attrs: cap(k), note: WHERE[k] }) }); };
    corner('4');
    mark('102');
    corner('1');
    mark('105');
    corner('2');
    mark('103');
    mark('104');
    corner('3');
    job.wait(600).note('Coffee. Then the ground: a shot every 60 ft or so in strips across the slope.');
    const O = site.fromWgs(LAT, LON);
    const road = (pts: [number, number][]): Line => smooth(pts.map(([e, n]) => ({ n: O.n + n, e: O.e + e })), 2);
    const dirt = (at: string) => ({ 'Shot at': at, Material: 'Dirt', Use: 'Local' });
    crew.survey([
      { code: 'DRD', line: road([[-144.6, -110], [-142.5, -85], [-140.8, -60], [-138.8, -38], [-138, -20], [-137.2, 0], [-139, 20], [-142.6, 40], [-145.6, 60], [-147.8, 90], [-150.6, 110], [-154.6, 125]]), spacing: 16, fuzz: 0.12, attrs: dirt('Right edge') },
      { code: 'DRD', line: road([[-150.6, -110], [-148.2, -85], [-147.2, -60], [-147, -38], [-147, -20], [-147, 0], [-147.4, 20], [-149.4, 40], [-152, 60], [-153.6, 90], [-155.6, 110], [-160.6, 125]]), spacing: 16, fuzz: 0.12, attrs: dirt('Left edge') },
    ]);
    crew.ground({ inside: (p) => { return away(tractRing, p) < 17 || (p.e < d.tract.sw.e && p.e > O.e - 136 && away(tractRing, p) < 52 && p.n > O.n - 90 && p.n < O.n + 100); }, box: { n0: O.n - 118, n1: O.n + 134, e0: O.e - 136, e1: O.e + 138 }, spacing: 18, az: 3 });
    job.note('Ground done before noon. Lunch, then lath and ribbon down the four lines, so whoever clears the brush can see them.');
    job.at('2026-03-10T14:20:00');
    job.note('Second look at the four marks, six hours after the first.');
    for (const k of ['104', '103', '105', '102']) {
      job.wait(crew.rng.uniform(190, 210));
      looks.get(k)!.push(crew.shot('CP', marks.get(k)!, { name: k, kind: 'check', epochs: 180 }));
    }
    down(job, crew);
    book.add(DAY.topo, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 3/11: levels round the control
  const level = levelRun({ name: 'SBLEV311', stops: ['101', '102', '105', '103', '104'].map((k) => ({ name: k, at: marks.get(k)!, z: marks.get(k)!.z })), given: marks.get('101')!.z, rng: root.fork('levels'), sight: 45 });
  book.add(DAY.levels, 'SB LEVELS 0311.dat', level.text);
  for (const [k, l] of looks) control.set(k, { n: mean(l.map((p) => p.n)), e: mean(l.map((p) => p.e)), z: level.leveled.get(k)! });
  book.add(DAY.levels, CONTROL_FILE, `${[...control].map(([k, p]) => `${k},${usft(p.n, 3)},${usft(p.e, 3)},${usft(p.z, 3)},CP`).join('\r\n')}\r\n`);

  // ---------------------------------------------------------------- what is to be staked
  /** Every corner of a lot, once, with the lots that meet there. */
  interface Corner { name: string; p: Grid; lots: string[]; kind: 'tract' | 'front' | 'rear' }
  const corners: Corner[] = [];
  for (const l of [...d.lots, d.basin]) {
    for (const piece of l.figure) {
      if (piece.kind !== 'line' || Math.abs(nearest(d.row, onFigure([piece], dist(piece.a, piece.b) / 2).p).o) < 0.01) continue;
      for (const p of [piece.a, piece.b]) {
        const had = corners.find((c) => dist(c.p, p) < 0.02);
        if (had) {
          if (!had.lots.includes(l.name)) had.lots.push(l.name);
          continue;
        }
        const tract = Object.values(TRACT).some((t) => dist(t.p, p) < 0.02);
        corners.push({ name: '', p, lots: [l.name], kind: tract ? 'tract' : Math.abs(nearest(d.row, p).o) < 0.01 ? 'front' : 'rear' });
      }
    }
  }
  const lotNames = (c: Corner) => { const n = c.lots.map((l) => (l === 'A' ? 'Parcel A' : l)); const lots = c.lots.filter((l) => l !== 'A'); return `${lots.length > 1 ? 'Lots' : 'Lot'} ${lots.join(', ')}${n.includes('Parcel A') ? ' and Parcel A' : ''}`; };
  const TRACT_NO = new Map(Object.entries(TRACT).map(([k, t]) => [corners.find((c) => dist(c.p, t.p) < 0.02)!, k]));
  const tractNo = (c: Corner) => Number(TRACT_NO.get(c) ?? 9);
  // Numbered on the map the way the lots are: round the outside, then the block in the middle.
  corners.sort((a, b) => tractNo(a) - tractNo(b));
  corners.forEach((c, i) => (c.name = TRACT_NO.get(c) ?? String(700 + i - 3)));
  const arcOf = (i: number) => d.arcs[i];
  const disks = [
    { name: 'CL 1', s: 0, what: 'Centerline and the west line of the tract', corner: 'Right of way' },
    { name: 'CL 2', s: arcOf(0).s0, what: 'Beginning of the curve of 75.00 ft radius', corner: 'Curve point' },
    { name: 'CL 3', s: arcOf(0).s0 + arcOf(0).length, what: 'End of the curve of 75.00 ft radius', corner: 'Curve point' },
    { name: 'CL 4', s: arcOf(1).s0, what: 'Beginning of the second curve of 75.00 ft radius', corner: 'Curve point' },
    { name: 'CL 5', s: arcOf(1).s0 + arcOf(1).length, what: 'End of the second curve of 75.00 ft radius', corner: 'Curve point' },
    { name: 'CL 6', s: street.length, what: 'Center of the cul-de-sac', corner: 'Centerline' },
  ].map((x) => ({ ...x, p: street.pt(x.s, 0) }));

  // ============================================================ 4/20: the design comes from the office
  const pipes = [...g.manholes.values()].filter((m) => m.into).map((m) => {
    const low = g.manholes.get(m.into!)!;
    return { system: 'SS' as const, size: '8 in. PVC', name: `${low.name} to ${m.name}`, low: { name: low.name, p: low.p, z: low.ins.find((i) => i.from === m.name.slice(5))!.z }, high: { name: m.name, p: m.p, z: m.out } };
  });
  const storm = g.storm.map((x) => ({ system: 'SD' as const, size: '18 in. RCP', name: `${x.to.name} to ${x.from.name}`, low: { name: x.to.name, p: x.to.p, z: x.to.z }, high: { name: x.from.name, p: x.from.p, z: x.from.out } }));
  {
    const f = (m: number) => (m / FT).toFixed(4);
    const ne = (p: Grid) => `${f(p.n)} ${f(p.e)}`;
    const struct = (name: string, rim: number, sump: number, p: Grid, inverts: { z: number; flow: 'in' | 'out'; pipe: string }[], feet: number) => [
      `        <Struct name="${name}" elevRim="${f(rim)}" elevSump="${f(sump)}"><Center>${ne(p)}</Center><CircStruct diameter="${feet}"/>${inverts.map((i) => `<Invert elev="${f(i.z)}" flowDir="${i.flow}" refPipe="${i.pipe}"/>`).join('')}</Struct>`,
    ];
    const network = (name: string, type: string, list: (typeof pipes)[number][] | (typeof storm)[number][], structs: string[], inches: number, material: string) => [
      `    <PipeNetwork name="${name}" pipeNetType="${type}">`, '      <Structs>', ...structs, '      </Structs>', '      <Pipes>',
      ...list.map((p) => `        <Pipe name="${p.name}" refStart="${p.high.name}" refEnd="${p.low.name}" length="${f(dist(p.high.p, p.low.p))}" slope="${((-100 * (p.high.z - p.low.z)) / dist(p.high.p, p.low.p)).toFixed(4)}"><CircPipe diameter="${inches}" material="${material}"/></Pipe>`),
      '      </Pipes>', '    </PipeNetwork>',
    ];
    const pipeOut = (list: { name: string; low: { name: string }; high: { name: string } }[], node: string) => list.find((p) => p.high.name === node)?.name ?? 'OFFSITE';
    const sewerStructs = [...g.manholes.values()].flatMap((m) => struct(m.name, m.rim, m.out, m.p, [...m.ins.map((i) => ({ z: i.z, flow: 'in' as const, pipe: `${m.name} to SSMH ${i.from}` })), { z: m.out, flow: 'out', pipe: pipeOut(pipes, m.name) }], 4));
    const stormStructs = [
      ...g.inlets.flatMap((i) => struct(i.name, i.flow + ft(0.5), i.out, i.p, [{ z: i.out, flow: 'out', pipe: pipeOut(storm, i.name) }], 4)),
      ...g.outfalls.flatMap((o) => struct(o.name, o.z + ft(1.5), o.z, o.p, [{ z: o.z, flow: 'in', pipe: storm.find((x) => x.low.name === o.name)!.name }], 2)),
    ];
    book.add(DAY.design, DESIGN_FILE, street.toLandXml({
      project: 'SHADSCALE BENCH', profileName: 'SHADSCALE DRIVE FG', desc: 'Centerline and finished grade',
      more: [
        ...parcelsXml('SHADSCALE BENCH', [...d.lots.map((l) => ({ name: `LOT ${l.name}`, figure: l.figure })), { name: 'PARCEL A', figure: d.basin.figure, desc: 'Drainage basin and sewer easement' }]),
        '  <PipeNetworks name="SHADSCALE BENCH">', ...network('SEWER', 'sanitary', pipes, sewerStructs, 8, 'PVC'), ...network('STORM DRAIN', 'storm', storm, stormStructs, 18, 'RCP'), '  </PipeNetworks>',
      ],
    }));
  }
  const padName = (lot: string, i: number) => `P${lot}-${i + 1}`;
  const WAY = ['front left', 'back left', 'back right', 'front right'];
  book.add(DAY.design, PAD_FILE, ['Point,Lot,Northing,Easting,Elevation,Corner,Code', ...g.pads.flatMap((p) => p.ring.map((c, i) => `${padName(p.lot, i)},${p.lot},${usft(c.n)},${usft(c.e)},${usft(p.z)},${WAY[i]},STK`))].join('\r\n') + '\r\n');
  book.add(DAY.design, CORNER_FILE, ['Point,Corner,Northing,Easting,Elevation,To set,Code', ...corners.map((c) => `${c.name},"${lotNames(c)}${c.kind === 'front' ? ' at the street' : ''}",${usft(c.p.n)},${usft(c.p.e)},,${c.kind === 'tract' ? 'Aluminum cap on 5/8 in. rebar' : '5/8 in. rebar and cap'},CALC`), ...disks.map((c) => `${c.name},${c.what},${usft(c.p.n)},${usft(c.p.e)},,Brass disk in a well,CALC`)].join('\r\n') + '\r\n');
  {
    const dwg = new Dwg(FT)
      .layer('BOUNDARY', 7, 'Continuous', 0.5).layer('LOT', 2).layer('RIGHT-OF-WAY', 3, 'Continuous', 0.35).layer('CENTERLINE', 1, 'Center').layer('CURB', 6).layer('WALK', 8).layer('PAD', 9, 'Dashed').layer('EASEMENT', 8, 'Dashed')
      .layer('SEWER', 94, 'Dashed', 0.35).layer('STORM', 150, 'Dashed', 0.35).layer('BASIN', 4).layer('CONTROL', 1).layer('LOT-TEXT', 7).layer('PAD-TEXT', 9).layer('UTILITY-TEXT', 94).layer('NOTE', 7);
    dwg.figure('BOUNDARY', d.boundary).figure('RIGHT-OF-WAY', d.row).figure('CURB', d.curb).figure('WALK', d.walk);
    const seen: Grid[] = [];
    for (const l of [...d.lots, d.basin])
      for (const p of l.figure) {
        const m = onFigure([p], (p.kind === 'line' ? dist(p.a, p.b) : 0) / 2).p;
        if (p.kind !== 'line' || Math.abs(nearest(d.row, m).o) < 0.01 || Math.abs(nearest(d.boundary, m).o) < 0.01 || seen.some((q) => dist(q, m) < 0.05)) continue;
        seen.push(m);
        dwg.line('LOT', p.a, p.b);
      }
    for (const piece of d.boundary) if (piece.kind === 'line') {
      const m = onFigure([piece], dist(piece.a, piece.b) / 2).p;
      const out = azimuth(piece.a, piece.b) - 90;
      const [a, b] = [piece.a, piece.b];
      const turn = uprightAlong(a, b);
      // The bearing outside the line, reading from the south or the east.
      const down = ((90 - turn + 360) % 360) + 90;
      dwg.text('NOTE', polar(m, out, ft(Math.cos(((down - out) * Math.PI) / 180) > 0 ? 11 : 5)), 6, `${bearing(azimuth(a, b))}   ${usft(dist(a, b))}'`, turn, 1);
    }
    for (const piece of street.pieces) dwg.figure('CENTERLINE', beside(street, 0, piece.s0, piece.s0 + piece.length));
    for (let s = 0; s <= street.length; s += ft(100)) {
      const at = street.at(s);
      dwg.line('CENTERLINE', street.pt(s, ft(2.5)), street.pt(s, -ft(2.5)));
      dwg.text('CENTERLINE', street.pt(s, ft(5.5)), 3, street.label(s, 0), uprightAlong(at.p, polar(at.p, at.az + 90, 1)), 1);
    }
    for (const p of g.pads) {
      const l = d.lots.find((x) => x.name === p.lot)!;
      const east = uprightAlong(d.tract.sw, d.tract.se);
      const put = (layer: string, up: number, h: number, text: string) => dwg.text(layer, polar(p.center, d.az.west, ft(up)), h, text, east, 1);
      dwg.polyline('PAD', p.ring, true);
      put('LOT-TEXT', 6, 9, p.lot);
      put('LOT-TEXT', -4, 3.6, `${(Math.round(areaIn(l.figure) / FT / FT)).toLocaleString('en-US')} SF`);
      put('PAD-TEXT', -12, 3.6, `PAD ${usft(p.z, 1)}`);
    }
    dwg.polyline('BASIN', g.bottom.ring, true);
    dwg.text('LOT-TEXT', inTract(55, 318), 6, 'PARCEL A', 90, 1).text('PAD-TEXT', inTract(65, 318), 4, `BASIN, BOTTOM ${usft(g.bottom.z, 1)}`, 90, 1);
    for (const u of [110, 130]) dwg.line('EASEMENT', inTract(u, 185 + 8), inTract(u, 470));
    dwg.text('EASEMENT', inTract(115.5, 330), 3.6, "20' SEWER EASEMENT", 90, 1);
    for (const p of [...pipes, ...storm]) dwg.line(p.system === 'SS' ? 'SEWER' : 'STORM', p.low.p, p.high.p);
    for (const m of g.manholes.values()) dwg.circle('SEWER', m.p, 2.5).text('UTILITY-TEXT', polar(polar(m.p, d.az.south, ft(5)), d.az.west, ft(3)), 3, `${m.name}  RIM ${usft(m.rim)}  INV ${usft(m.out)}`, uprightAlong(d.tract.sw, d.tract.se));
    for (const i of g.inlets) dwg.circle('STORM', i.p, 2).text('UTILITY-TEXT', polar(i.p, d.az.south, ft(4)), 3, `${i.name}  INV ${usft(i.out)}`, uprightAlong(d.tract.sw, d.tract.se));
    for (const [k, p] of control) dwg.circle('CONTROL', p, 3).text('CONTROL', polar(p, 90, ft(6)), 5, `CP ${k}  ${usft(p.z)}`);
    const notes = [
      'SHADSCALE BENCH, A SUBDIVISION OF PART OF SECTION 6, T. 35 N., R. 38 E.', SIMULATED.toUpperCase(), 'THERE IS NO SUCH SUBDIVISION. OPEN FEDERAL LAND. NOTHING IS PLANNED HERE THAT WE KNOW OF.',
      '28 LOTS, PARCEL A FOR DRAINAGE, SHADSCALE DRIVE 50 FT WIDE.', 'NEVADA COORDINATE SYSTEM OF 1983, WEST ZONE. DISTANCES ARE GRID, US SURVEY FEET.', `GROUND DISTANCE IS GRID TIMES ${(1 / combinedScale(zone, middle.n, middle.e, native(middle) + site.geoidN(LAT, LON))).toFixed(6)}: 0.02 FT IN A LOT, 0.17 FT ACROSS THE TRACT.`,
      'CURB: 6 IN. HIGH, 18 IN. GUTTER, BACK 17.5 FT FROM CENTERLINE. WALK 4.5 FT BEHIND IT.', 'SEWER 8 IN. PVC, STORM DRAIN 18 IN. RCP. PADS 50 BY 60 FT.',
    ];
    notes.forEach((t, i) => dwg.text('NOTE', polar(inTract(0, -72 - i * 12), 0, 0), i ? 5 : 8, t));
    book.add(DAY.design, 'SB PLAN.dwg', dwg.bytes());
  }
  book.add(DAY.design, 'SB STAKING REQUESTS.txt', crlf([
    'SHADSCALE BENCH: WHAT THE CONTRACTOR WILL WANT, AND WHEN', SIMULATED, '',
    wrapText('There is no contractor and no such job. This is the kind of list a crew is given before the work starts.'), '',
    'THE FILES',
    wrapText(`${DESIGN_FILE}: centerline of Shadscale Drive with its grade line, 28 lots and Parcel A, sewer and storm drain. Load it on the controller as the road.`, '  '),
    wrapText(`SB PLAN.dwg: the same as a drawing. ${PAD_FILE}: four corners of each pad. ${CORNER_FILE}: ${corners.length} lot and tract corners and ${disks.length} disks in the street.`, '  '), '',
    'THE ORDER OF WORK',
    '  1  Rough grade    Lath at each corner of each pad, the street every 100 ft, the basin. Tenths.',
    '  2  Pads           Check each pad to 0.10 ft before it is released.',
    '  3  Pipe           Hubs 10 ft off the sewer every 50 ft and at each manhole, the storm drain, a',
    '                    stake for each lateral. Hundredths, with a sheet.',
    '  4  Curb           Hubs 3 ft behind the back of curb, every 25 ft on both sides, and at each',
    '                    change of curve. Hundredths, with a sheet.',
    '  5  As-built       Rims, inverts, curb, walk, water, basin.',
    '  6  Monuments      Lot corners, tract corners, disks in the street.', '',
    `Earth to move, from the plan against the ground of 3/10: ${earth.cut.toLocaleString('en-US')} cubic yards of cut and ${earth.fill.toLocaleString('en-US')} of fill.`, '',
  ]));

  // ============================================================ 5/5: lath for the grading
  const rowsRough: string[] = [];
  const col = (v: string, w: number) => v.padStart(w);
  {
    const job = start({
      name: 'SB 0505 ROUGH', created: '2026-05-05T06:41:07', linked: [CONTROL_FILE, PAD_FILE, DESIGN_FILE],
      note: 'Clear, 44 F, wind by ten. Brush is off and piled. The scrapers come tomorrow.\nLath at the four corners of each pad, cut or fill to the pad in tenths. Then the middle of the street every 100 ft to subgrade, and the bottom of the basin.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    const crew = rover(job, 2001, native, 1.702);
    crew.check('104');
    const lath = (at: Grid, z: number, design: { name: string; pos: Grid3; road?: ReturnType<typeof roadStake> }, to: string, extra: Attrs = {}) => {
      const r = crew.rng;
      job.wait(r.uniform(50, 110));
      const p = { n: at.n + r.normal(0, 0.025), e: at.e + r.normal(0, 0.025) };
      const here = native(p);
      const got = crew.shot('STK', { ...p, z: here }, { kind: 'stake', design: { code: '', ...design }, quick: true, attrs: { Stake: 'Lath', For: 'Rough grade', ...extra, 'Cut or fill': `${cutFill(z, here, 1)} to ${to}` } });
      return { got, text: cutFill(z, here, 1) };
    };
    const pads = [...g.pads];
    for (const p of pads) {
      if (p.lot === '15') { job.wait(1900).note('Lunch at the truck. Checked 103 on the way back.'); crew.check('103'); }
      const at = p.ring.map((c, i) => lath(c, p.z, { name: padName(p.lot, i), pos: { ...c, z: p.z } }, 'pad'));
      rowsRough.push(`  ${p.lot.padStart(2)}  ${col(usft(p.z, 1), 8)}  ${at.map((x) => col(x.text, 8)).join('')}   ${at[0].got.name} to ${at[3].got.name}`);
    }
    job.note('Street, every 100 ft, to subgrade: 0.92 ft under finish at the centerline.');
    rowsRough.push('', 'SHADSCALE DRIVE, CENTERLINE TO SUBGRADE', '  station    subgrade    grade   point');
    for (let s = Math.floor(street.length / ft(100)) * ft(100); s >= 0; s -= ft(100)) {
      const at = street.pt(s, 0);
      const z = street.pg(s) - ft(0.92);
      const x = lath(at, z, { name: `${street.label(s, 0)} CL`, pos: { ...at, z }, road: roadStake(s, 0) }, 'subgrade', { Station: street.label(s, 0), Offset: 'CL' });
      rowsRough.push(`  ${street.label(s, 0).padEnd(9)}${col(usft(z, 2), 10)}${col(x.text, 9)}   ${x.got.name}`);
    }
    rowsRough.push('', `BASIN, CORNERS OF THE BOTTOM, ELEVATION ${usft(g.bottom.z, 1)}. BANKS AT 3 TO 1.`);
    g.bottom.ring.forEach((c, i) => { const x = lath(c, g.bottom.z, { name: `BB${i + 1}`, pos: { ...c, z: g.bottom.z } }, 'bottom of basin'); rowsRough.push(`  corner ${i + 1}  ${col(x.text, 8)}   ${x.got.name}`); });
    crew.check('102');
    down(job, crew);
    book.add(DAY.rough, `${job.opts.name}.jxl`, job.toJxl());
    book.add(DAY.rough, 'SB ROUGH GRADE 0505.txt', crlf(['SHADSCALE BENCH: ROUGH GRADE STAKES, 5/05', SIMULATED, '', 'Lath at each corner of each pad. C is a cut down to the pad, F a fill up to it, in feet and tenths', 'from the ground at the lath.', '', '  lot    pad      front L  back L  back R front R   points', ...rowsRough, '']));
  }

  // ============================================================ 6/2: are the pads at grade
  const TOLERANCE = 0.1;
  const padRows: string[] = [];
  {
    const job = start({
      name: 'SB 0602 PADS', created: '2026-06-02T06:12:44', linked: [CONTROL_FILE, PAD_FILE, DESIGN_FILE],
      note: 'Clear, 52 F, 80 by noon. The grader finished last night.\nEach pad at its four corners and in the middle, against the plan. A tenth is the limit. Then subgrade down the street.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    const crew = rover(job, 3001, firstPads, 1.688);
    crew.check('104');
    const bad: string[] = [];
    for (const p of g.pads) {
      if (p.lot === '15') { job.wait(1500); crew.check('103'); }
      const at = [...p.ring, p.center].map((c, i) => {
        const r = crew.rng;
        // A step in from the edge, where the grader's blade has been.
        const q = i < 4 ? { n: c.n + (p.center.n - c.n) * 0.03 + r.normal(0, 0.05), e: c.e + (p.center.e - c.e) * 0.03 + r.normal(0, 0.05) } : { n: c.n + r.normal(0, 0.08), e: c.e + r.normal(0, 0.08) };
        const design = { name: i < 4 ? padName(p.lot, i) : `P${p.lot} middle`, code: '', pos: { ...(i < 4 ? c : p.center), z: p.z } };
        return i < 4
          ? crew.shot(`PAD${p.lot}${i === 0 ? ' BL' : i === 3 ? ' CL' : ''}`, { ...q, z: firstPads(q) }, { kind: 'stake', design, quick: i > 0, attrs: { 'Pad ID': `Lot ${p.lot}`, 'Shot at': 'Top' } })
          : crew.shot('GRD', { ...q, z: firstPads(q) }, { kind: 'stake', design, quick: true, attrs: { Stage: 'Rough grade' } });
      });
      const off = at.map((x) => (x.z - p.z) / FT);
      const over = Math.abs(mean(off)) > TOLERANCE;
      if (over) { bad.push(p.lot); job.note(`Lot ${p.lot} is ${Math.abs(mean(off)).toFixed(2)} ft ${mean(off) < 0 ? 'low' : 'high'}. Told the grader. Look again before it is released.`); }
      padRows.push(`  ${p.lot.padStart(2)}   ${(over ? (mean(off) < 0 ? 'LOW' : 'HIGH') : 'ok').padEnd(4)} ${col(usft(p.z, 1), 8)}  ${off.map((v) => col(signed(v), 7)).join('')}${col(signed(mean(off)), 9)}${over ? '   grade again' : ''}`);
    }
    job.note('Subgrade, middle of the street.');
    for (let s = Math.floor(street.length / ft(100)) * ft(100); s >= 0; s -= ft(100)) {
      const at = street.pt(s + crew.rng.normal(0, 0.1), crew.rng.normal(0, 0.1));
      crew.shot('GRD', { ...at, z: firstPads(at) }, { kind: 'stake', quick: true, design: { name: `${street.label(s, 0)} CL`, code: '', pos: { ...street.pt(s, 0), z: street.pg(s) - ft(0.92) }, road: roadStake(s, 0) }, attrs: { Stage: 'Subgrade' } });
    }
    crew.check('102');
    down(job, crew);
    if (bad.join() !== Object.keys(OFF_GRADE).join()) throw new Error(`Pads off grade: ${bad.join()}`);
    book.add(DAY.pads, `${job.opts.name}.jxl`, job.toJxl());
    book.add(DAY.pads, 'SB PAD CHECK 0602.txt', crlf(['SHADSCALE BENCH: BUILDING PADS AGAINST THE PLAN, 6/02', SIMULATED, '', 'Feet above (+) or below (-) the plan at each corner and in the middle, by satellites. Good to', 'about 0.05 ft, so the average of the five is what is held to the limit of 0.10 ft.', '', '  lot         plan      front L back L back R front R middle  average', ...padRows, '', `${28 - bad.length} pads are at grade. Lots ${bad.join(' and ')} are not.`, '']));
  }

  // ============================================================ 6/10: the sewer and the storm drain
  const hub = ft(0.1);
  {
    const job = start({
      name: 'SB 0610 SEWER', created: '2026-06-10T06:22:31', linked: [CONTROL_FILE, DESIGN_FILE],
      note: 'Clear, 58 F, 91 by three. The pipe crew starts at the low end on Friday.\nHubs and tacks with the instrument set in the open, so that the cuts are good to a hundredth or two. Sewer 10 ft off the pipe, cut to the flowline. Storm drain the same. Laterals 5 ft inside each lot, on its low side.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    job.wait(500).connect(kit.gun, { pressure: 866, temperature: 15 });
    const rows: string[] = [];
    const r = root.fork('sewer hubs');
    const stake = (crew: Crew, at: Grid, z: number, o: { name: string; For: string; offset: string; station?: string; to: string; road?: ReturnType<typeof roadStake> }) => {
      job.wait(r.uniform(110, 230));
      const p = { n: at.n + r.normal(0, 0.004), e: at.e + r.normal(0, 0.004) };
      const got = crew.shot('STK', { ...p, z: graded(p) + hub }, {
        kind: 'stake', quick: true, design: { name: o.name, code: '', pos: { ...at, z }, road: o.road },
        attrs: { Stake: 'Hub and tack', For: o.For, Offset: o.offset, ...(o.station ? { Station: o.station } : {}) },
        attrsOf: (m) => ({ 'Cut or fill': `${cutFill(z, m.z)} to ${o.to}` }),
      });
      return { got, text: cutFill(z, got.z) };
    };
    const line = (x: { got: StoredPoint; text: string }, where: string, offset: string, z: number) => `  ${x.got.name}  ${where.padEnd(12)}${offset.padEnd(10)}${col(usft(z), 9)}${col(usft(x.got.z), 10)}${col(x.text, 10)}`;
    const HEAD = '  hub   station     offset      flowline       hub       cut';
    /** Hubs beside a pipe, from its low end up: right is the right side looking up the pipe. */
    const beside10 = (crew: Crew, p: { system: string; size: string; name: string; low: { name: string; p: Grid; z: number }; high: { name: string; p: Grid; z: number } }, right: number, lowToo: boolean) => {
      const [length, up] = [dist(p.low.p, p.high.p), azimuth(p.low.p, p.high.p)];
      const at = (s: number) => polar(polar(p.low.p, up, s), up + 90, ft(right));
      const label = (s: number) => { const v = s / FT; return `${Math.floor(v / 100)}+${(v % 100).toFixed(2).padStart(5, '0')}`; };
      const stops = [...(lowToo ? [0] : []), ...Array.from({ length: Math.floor((length / FT - 14) / 50) }, (_, i) => ft(50 * (i + 1))), length];
      rows.push('', `${p.name.toUpperCase()}: ${p.size}, ${usft(length)} FT AT ${((100 * (p.high.z - p.low.z)) / length).toFixed(2)} PERCENT`, HEAD);
      for (const s of stops) {
        const z = p.low.z + ((p.high.z - p.low.z) * s) / length;
        const end = s === 0 ? p.low.name : s === length ? p.high.name : '';
        const x = stake(crew, at(s), z, { name: `${p.name} ${label(s)}`, For: p.system === 'SS' ? 'Sewer' : 'Storm drain', offset: `${Math.abs(right).toFixed(1)} ${right > 0 ? 'RT' : 'LT'}`, station: label(s), to: `flowline${end ? ` at ${end}` : ''}` });
        rows.push(`${line(x, label(s), `${Math.abs(right).toFixed(1)} ${right > 0 ? 'RT' : 'LT'}`, z)}${end ? `   ${end}` : ''}`);
      }
    };
    /** The main a lot is served by, and the end of its lateral, 5 ft inside the lot 10 ft from its low side. */
    const laterals = d.lots.map((l) => {
      const low = g.top(nearest(d.curb, onFigure(d.row, l.front[0] + ft(4)).p).s) < g.top(nearest(d.curb, onFigure(d.row, l.front[1] - ft(4)).p).s);
      const on = onFigure(d.row, low ? l.front[0] + ft(l.name === '24' || l.name === '21' ? 26 : 10) : l.front[1] - ft(l.name === '25' ? 12 : 10));
      const p = polar(on.p, on.az + 90, ft(5));
      const mains = pipes.filter((x) => x.name !== 'SSMH 2 to SSMH 7').map((x) => { const [a, b] = [x.low, x.high]; const len = dist(a.p, b.p); const q = project([a.p, b.p], p); return { away: Math.abs(q.o), z: a.z + ((b.z - a.z) * q.s) / len }; }).sort((a, b) => a.away - b.away)[0];
      return { lot: l.name, p, z: ft(Number(((mains.z + ft(0.5) + 0.02 * mains.away) / FT).toFixed(2))) };
    });
    const lateral = (crew: Crew, lot: string) => {
      const x = laterals.find((q) => q.lot === lot)!;
      const where = street.locate(x.p);
      const got = stake(crew, x.p, x.z, { name: `LAT ${lot}`, For: 'Sewer', offset: '5.0 inside the lot', to: 'end of lateral', ...(where.s < g.street.length - ft(56) ? { station: street.label(where.s), road: roadStake(where.s, where.o) } : {}) });
      return { lot, text: `  ${got.got.name}  lot ${lot.padEnd(4)}${(where.s < g.street.length - ft(56) ? street.label(where.s) : 'cul-de-sac').padEnd(12)}${col(usft(x.z), 9)}${col(usft(got.got.z), 10)}${col(got.text, 10)}` };
    };
    const pipe = (name: string) => [...pipes, ...storm].find((p) => p.name === name)!;
    const lat: { lot: string; text: string }[] = [];
    let crew = free(job, 'FS 1', middle, ['101', '104', '103', '102'], 4001, graded, 'In the middle of the block. Nothing set. Four marks, two sets on both faces.');
    crew.check('105');
    beside10(crew, pipe('SSMH 2 to SSMH 3'), -10, false);
    beside10(crew, pipe('SSMH 5 to SSMH 4'), 10, true);
    beside10(crew, pipe('SSMH 6 to SSMH 5'), 10, true);
    beside10(crew, pipe('SSMH 7 to SSMH 6'), 10, false);
    job.note('Laterals, from lot 18 round to lot 4, and the block inside the street.');
    for (const l of ['18', '17', '16', '15', '14', '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '26', '25', '24', '23']) lat.push(lateral(crew, l));
    // The two pads that were off: the grader has been back.
    job.note('The two pads that were graded again.');
    for (const k of Object.keys(OFF_GRADE).reverse()) {
      const p = g.pads.find((x) => x.lot === k)!;
      const at = { n: p.center.n + r.normal(0, 0.08), e: p.center.e + r.normal(0, 0.08) };
      crew.shot('GRD', { ...at, z: graded(at) }, { name: `${k}CK`, kind: 'stake', design: { name: `P${k} middle`, code: '', pos: { ...p.center, z: p.z } }, attrs: { Stage: 'Rough grade' }, note: `Lot ${k}: graded again since 6/02.` });
    }
    crew.check('104');
    const next = crew.nextNumber;
    job.wait(2000).note('Lunch. Moved to the west side for the low end.');
    crew = free(job, 'FS 2', westSide, ['102', '103', '104', '105'], next, graded, 'East of the basin. Nothing set. Four marks, two sets on both faces.');
    crew.check('101');
    beside10(crew, pipe('SSMH 2 to SSMH 7'), 10, true);
    beside10(crew, pipe('SSMH 1 to SSMH 2'), -10, true);
    for (const l of ['28', '27', '3', '2', '1', '22', '21', '19', '20']) lat.push(lateral(crew, l));
    beside10(crew, pipe('CB 2 to CB 1'), -8, true);
    beside10(crew, pipe('FES 1 to CB 2'), 8, true);
    beside10(crew, pipe('FES 2 to CB 3'), 8, true);
    crew.check('105');
    book.add(DAY.sewer, `${job.opts.name}.jxl`, job.toJxl());
    lat.sort((a, b) => Number(a.lot) - Number(b.lot));
    book.add(DAY.sewer, 'SB SEWER CUTS 0610.txt', crlf([
      'SHADSCALE BENCH: CUT SHEET, SEWER AND STORM DRAIN, 6/10', SIMULATED, '',
      'Hub and tack beside the pipe. Stations run up the pipe from its low end, RT and LT looking up it.', 'C is the cut from the top of the hub down to the flowline. US survey feet.',
      ...rows, '', 'LATERALS: 4 in. PVC AT 2 PERCENT. HUB AT THE END, 5 FT INSIDE THE LOT.', '  hub   lot     station         end       hub       cut', ...lat.map((x) => x.text), '',
    ]));
  }

  // ============================================================ 7/14: the curb
  interface CurbStake { label: string; s: number; p: Grid; z: number; road?: ReturnType<typeof roadStake>; what?: string }
  const curbStakes: CurbStake[] = [];
  {
    const OFF = ft(3);
    const behind = (s: number) => { const a = onFigure(d.curb, s); return polar(a.p, a.az + 90, OFF); };
    const turn = street.locate(onFigure(d.curb, g.bcr).p).s;
    const special = new Map<number, string>([...d.arcs.flatMap((a) => [[a.s0, 'BC'], [a.s0 + a.length, 'EC']] as [number, string][]), [turn, 'BCR']]);
    const stations = [...Array.from({ length: Math.floor(turn / ft(25)) + 1 }, (_, i) => ft(25 * i)).filter((s) => ![...special.keys()].some((k) => Math.abs(k - s) < ft(6))), ...special.keys()].sort((a, b) => a - b);
    const side = (right: 1 | -1) => stations.map((s): CurbStake => {
      const on = street.pt(s, right * ft(CURB));
      return { label: `${street.label(s, special.has(s) ? 2 : 0)} ${right > 0 ? 'RT' : 'LT'}`, s: nearest(d.curb, on).s, p: street.pt(s, right * (ft(CURB) + OFF)), z: g.top(nearest(d.curb, on).s), road: roadStake(s, right * (ft(CURB) + OFF)), what: special.get(s) };
    });
    const ends: number[] = [];
    let run = 0;
    for (const p of d.curb) { run += figureLength([p]); if (run > g.bcr + ft(2) && run < g.ecr - ft(2)) ends.push(run); }
    const round: CurbStake[] = [];
    const marksOn = [g.bcr, ...ends, g.ecr];
    const bulb = [ends[0], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => ends[0] + ((ends[ends.length - 1] - ends[0]) * i) / 13), ends[ends.length - 1]];
    const all = [(marksOn[0] + ends[0]) / 2, ...bulb, (ends[ends.length - 1] + g.ecr) / 2];
    all.forEach((s, i) => round.push({ label: `B${i + 1}`, s, p: behind(s), z: g.top(s), what: i === 1 || i === all.length - 2 ? 'PRC' : Math.abs(s - g.low) < ft(6) ? 'near the low point' : undefined }));
    curbStakes.push(...side(1), ...round, ...side(-1).reverse());
  }
  const curbHeld: { c: CurbStake; got: StoredPoint; text: string }[] = [];
  {
    const job = start({
      name: 'SB 0714 CURB', created: '2026-07-14T05:47:55', linked: [CONTROL_FILE, DESIGN_FILE],
      note: 'Clear, 61 F at six, 97 by three: an early start, before the air shimmers.\nHubs and tacks 3.00 ft behind the back of curb, every 25 ft on both sides, and wherever the curve changes. Cut or fill from the top of the hub to the top of the curb. The curb machine comes Thursday.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    job.wait(500).connect(kit.gun, { pressure: 865, temperature: 17 });
    const r = root.fork('curb hubs');
    const setOne = (crew: Crew, c: CurbStake) => {
      job.wait(r.uniform(95, 190));
      const p = { n: c.p.n + r.normal(0, 0.003), e: c.p.e + r.normal(0, 0.003) };
      const got = crew.shot('STK', { ...p, z: graded(p) + hub }, {
        kind: 'stake', quick: true, design: { name: `TC ${c.label}`, code: '', pos: { ...c.p, z: c.z }, road: c.road },
        attrs: { Stake: 'Hub and tack', For: 'Curb', Offset: '3.0 behind the back of curb', Station: c.road ? c.label : `cul-de-sac, ${c.label}` },
        attrsOf: (m) => ({ 'Cut or fill': `${cutFill(c.z, m.z)} to top of curb` }),
        note: c.what,
      });
      curbHeld.push({ c, got, text: cutFill(c.z, got.z) });
    };
    const nearFirst = (c: CurbStake) => dist(c.p, middle) < dist(c.p, westSide);
    let crew = free(job, 'FS 3', middle, ['101', '104', '103', '102'], 5001, graded, 'In the middle of the block, a few feet from where it was in June. Four marks, two sets.');
    crew.check('105');
    for (const c of curbStakes.filter(nearFirst)) setOne(crew, c);
    crew.check('101');
    const next = crew.nextNumber;
    job.wait(1500).note('Moved to the west side for the entrance and the cul-de-sac. It is 88 F and the hubs are taking a steel pin first.');
    crew = free(job, 'FS 4', westSide, ['102', '103', '104', '105'], next, graded, 'East of the basin. Four marks, two sets.');
    crew.check('104');
    for (const c of curbStakes.filter((x) => !nearFirst(x))) setOne(crew, c);
    crew.check('103');
    book.add(DAY.curb, `${job.opts.name}.jxl`, job.toJxl());
    const by = new Map(curbHeld.map((x) => [x.c, x]));
    const row = (c: CurbStake) => { const x = by.get(c)!; return `  ${x.got.name}  ${c.label.padEnd(14)}${col(usft(c.z), 9)}${col(usft(x.got.z), 10)}${col(x.text, 10)}${c.what ? `   ${c.what}` : ''}`; };
    const head = '  hub   station        top of curb   hub       grade';
    book.add(DAY.curb, 'SB CURB CUTS 0714.txt', crlf([
      'SHADSCALE BENCH: CUT SHEET, CURB AND GUTTER, 7/14', SIMULATED, '',
      'Hub and tack 3.00 ft behind the back of curb. F is the fill from the top of the hub up to the top', 'of the curb, C the cut down to it. The flowline is 0.50 ft under the top of the curb. US survey feet.', '',
      'SHADSCALE DRIVE, RIGHT SIDE, GOING UP STATION', head, ...curbStakes.filter((c) => c.label.endsWith('RT')).map(row), '',
      'CUL-DE-SAC, FROM THE RIGHT SIDE ROUND TO THE LEFT', head, ...curbStakes.filter((c) => c.label.startsWith('B')).map(row), '',
      'SHADSCALE DRIVE, LEFT SIDE, GOING UP STATION', head, ...curbStakes.filter((c) => c.label.endsWith('LT')).reverse().map(row), '',
      `${curbStakes.length} hubs.`, '',
    ]));
  }

  // ============================================================ 8/25: what was built
  const builtRows: string[] = [];
  const curbOff: number[] = [];
  const slopesBuilt: { name: string; plan: number; built: number }[] = [];
  {
    const job = start({
      name: 'SB 0825 ASBUILT', created: '2026-08-25T06:18:09', linked: [CONTROL_FILE, DESIGN_FILE],
      note: 'Hazy, 60 F. Curb, walk and paving are in and the lids are up to grade.\nRims and inverts with the long rod down each manhole, inlets, curb and walk, hydrants, valves, meters, the ends of the laterals, and the basin.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    job.wait(500).connect(kit.gun, { pressure: 867, temperature: 16 });
    const r = root.fork('built');
    const topBuilt = (p: Grid) => { const s = nearest(d.curb, p).s; return g.top(s) + ft(0.012 * Math.sin(s / 9.5) + 0.008 * Math.sin(s / 3.7 + 1)); };
    const inverts = new Map<string, number>();
    const planned = new Map<string, number>();
    const longRod: Target = { name: 'Long rod', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(15) };
    const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const manhole = (crew: Crew, key: string) => {
      const m = g.manholes.get(key)!;
      const rim = { n: m.p.n + r.normal(0, 0.015), e: m.p.e + r.normal(0, 0.015), z: finished(m.p) - ft(0.02) + r.normal(0, 0.003) };
      const at = crew.shot('SMH', rim, { attrs: { Diameter: 4, 'Lid reads': 'SEWER', 'Structure ID': m.name, Depth: Number(usft(rim.z - m.out, 1)) } });
      const list = [...m.ins.map((i) => ({ z: i.z, flow: 'In', other: g.manholes.get(i.from)!.p, label: `${m.name} in from ${i.from}` })), { z: m.out, flow: 'Out', other: m.into ? g.manholes.get(m.into)!.p : polar(m.p, d.az.south + 180, ft(40)), label: `${m.name} out` }];
      job.wait(r.uniform(70, 130));
      builtRows.push('', `  ${m.name.padEnd(28)}${col(usft(m.rim), 9)}${col(usft(at.z), 10)}${col(signed((at.z - m.rim) / FT), 8)}   rim`);
      for (const i of list) {
        const az = azimuth(m.p, i.other);
        const z = i.z + ft(r.bounded(0, 0.02, 2)) + (i.label === 'SSMH 5 in from 4' ? ft(0.06) : 0);
        job.wait(r.uniform(35, 70));
        const got = job.ts({ name: crew.name(), code: 'INV', target: longRod, pos: { ...polar(rim, az, ft(1.6)), z }, attrs: { 'Structure ID': m.name, System: 'Sewer', Material: 'PVC', Size: '8 in.', Runs: COMPASS[Math.round(az / 45) % 8], Flow: i.flow, Measured: 'Direct shot' } });
        inverts.set(i.label, got.z);
        planned.set(i.label, i.z);
        builtRows.push(`  ${`  ${i.label.slice(m.name.length + 1)}`.padEnd(28)}${col(usft(i.z), 9)}${col(usft(got.z), 10)}${col(signed((got.z - i.z) / FT), 8)}`);
      }
    };
    const points = (test: (p: Grid) => boolean): PointWork[] => {
      const out: PointWork[] = [];
      for (const l of d.lots) {
        // The meter on the high side of the lot, the lateral's cleanout on the low side.
        const frontTop = (s: number) => g.top(nearest(d.curb, onFigure(d.row, s).p).s);
        const lowFirst = frontTop(l.front[0] + ft(4)) < frontTop(l.front[1] - ft(4));
        const m = onFigure(d.row, lowFirst ? l.front[1] - ft(l.name === '24' ? 60 : 8) : l.front[0] + ft(l.name === '25' ? 60 : 8));
        const c = onFigure(d.row, lowFirst ? l.front[0] + ft(l.name === '24' || l.name === '21' ? 26 : 10) : l.front[1] - ft(l.name === '25' ? 12 : 10));
        out.push({ code: 'WM', pos: polar(m.p, m.az + 90, -ft(1.6)), attrs: { Size: '3/4 in.', Box: 'Plastic box' }, note: `Lot ${l.name}` });
        out.push({ code: 'SCO', pos: polar(c.p, c.az + 90, ft(5)), attrs: { System: 'Sewer', Size: '4 in.' }, note: `Lot ${l.name}, end of lateral` });
      }
      const lot = (n: string) => d.lots.find((l) => l.name === n)!;
      for (const [n, end] of [['3', 1], ['11', 0], ['18', 0]] as const) {
        const a = onFigure(d.row, lot(n).front[end]);
        const p = polar(a.p, a.az + 90, -ft(1.2));
        out.push({ code: 'FH', pos: p, dz: ft(2.6), attrs: { Hydrant: 'Dry barrel', 'Shot at': 'Top nut' } });
        const s = street.locate(p).s;
        out.push({ code: 'WV', pos: street.pt(s, ft(14)), attrs: { Valve: 'Gate', Size: '6 in.' }, note: 'Hydrant valve' }, { code: 'WV', pos: street.pt(s + ft(4), -ft(10)), attrs: { Valve: 'Gate', Size: '8 in.' } });
      }
      out.push({ code: 'WV', pos: street.pt(ft(14), -ft(10)), attrs: { Valve: 'Gate', Size: '8 in.' }, note: 'At the west line' }, { code: 'WV', pos: street.pt(street.length - ft(4), -ft(10)), attrs: { Valve: 'Blow off', Size: '2 in.' }, note: 'End of the main' });
      return out.filter((p) => test(p.pos));
    };
    const parts = (f: Figure, test: (p: Grid) => boolean): Figure[] => {
      const out: Figure[] = [];
      const total = figureLength(f);
      let from: number | undefined;
      for (let s = 0; s <= total + 0.5; s += 0.5) {
        const yes = s <= total && test(onFigure(f, s).p);
        if (yes && from === undefined) from = s;
        if (!yes && from !== undefined) { out.push(partOf(f, from, Math.min(total, s))); from = undefined; }
      }
      return out;
    };
    const lines = (test: (p: Grid) => boolean): LineWork[] => [
      ...parts(d.curb, test).map((f): LineWork => ({ code: 'TC', line: drawn(f, 0.4), z: topBuilt, spacing: 15, bend: 24, fuzz: 0.006, attrs: { Curb: 'Curb and gutter', 'Shot at': 'Back' } })),
      ...parts(d.walk, test).map((f): LineWork => ({ code: 'SW', line: drawn(f, 0.4), z: (p) => topBuilt(p) + ft(0.07), spacing: 15, bend: 24, fuzz: 0.01, attrs: { Material: 'Concrete', 'Shot at': 'Back' } })),
    ];
    const nearFirst = (p: Grid) => dist(p, middle) < dist(p, westSide);
    let crew = free(job, 'FS 5', middle, ['101', '104', '103', '102'], 6001, finished, 'In the middle of the block. Four marks, two sets.');
    crew.check('105');
    for (const k of ['3', '4', '5', '6']) manhole(crew, k);
    crew.survey(lines(nearFirst), points(nearFirst), { pickUp: 4 });
    crew.check('104');
    const taken = [...crew.taken];
    const next = crew.nextNumber;
    job.wait(1800).note('Moved to the west side.');
    crew = free(job, 'FS 6', westSide, ['102', '103', '104', '105'], next, finished, 'East of the basin. Four marks, two sets.');
    crew.check('101');
    for (const k of ['7', '2', '1']) manhole(crew, k);
    for (const [i, x] of g.inlets.entries()) crew.shot('INL', { ...x.p, z: x.flow + r.normal(0, 0.004) }, { attrs: { Inlet: 'Catch basin', Size: '3 ft', 'Shot at': 'Flowline at opening', Material: 'Concrete', Depth: Number(usft(x.flow - x.out, 1)), 'Asset ID': x.name }, note: i ? undefined : 'Pipe dry.' });
    for (const x of g.outfalls) crew.shot('INV', { ...x.p, z: x.z + r.normal(0, 0.006) }, { attrs: { 'Structure ID': x.name, System: 'Storm', Material: 'Reinforced concrete', Size: '18 in.', Flow: 'Out', Measured: 'Direct shot' }, note: 'Flared end, rock below it' });
    crew.survey(lines((p) => !nearFirst(p)), points((p) => !nearFirst(p)), { pickUp: 4 });
    // The basin: its toe, and the top of its bank where the slope meets the ground.
    const ring = resample([...g.bottom.ring, g.bottom.ring[0]], 9).slice(0, -1);
    const c = centroid(g.bottom.ring);
    const bankTop = ring.map((p) => {
      const az = azimuth(c, p);
      let t = dist(c, p);
      for (let i = 0; i < 200; i++, t += 0.1) {
        const q = polar(c, az, t);
        if (g.bottom.z + away(g.bottom.ring, q) / 3 >= slopes(q, nearest(d.row, q))) break;
      }
      return polar(c, az, t);
    });
    crew.survey([
      { code: 'TOE', line: ring, spacing: 12, bend: 40, fuzz: 0.06, closed: true, attrs: { Ground: 'Dirt' } },
      { code: 'BSN', line: bankTop, spacing: 12, bend: 40, fuzz: 0.08, closed: true, attrs: { Basin: 'Infiltration' } },
    ]);
    crew.check('103');
    taken.push(...crew.taken);
    book.add(DAY.built, `${job.opts.name}.jxl`, job.toJxl());
    for (const p of taken.filter((x) => /^TC/.test(x.code))) curbOff.push((p.z - g.top(nearest(d.curb, p).s)) / FT);
    for (const p of pipes) {
      const [a, b] = [inverts.get(`${p.high.name} out`)!, inverts.get(`${p.low.name} in from ${p.high.name.slice(5)}`)!];
      slopesBuilt.push({ name: p.name, plan: (100 * (p.high.z - p.low.z)) / dist(p.high.p, p.low.p), built: (100 * (a - b)) / dist(p.high.p, p.low.p) });
    }
    book.add(DAY.built, 'SB ASBUILT 0825.txt', crlf([
      'SHADSCALE BENCH: SEWER AND CURB AS BUILT, 8/25', SIMULATED, '', 'MANHOLES                          plan      built     off', ...builtRows, '',
      'PIPES, FALL IN PERCENT                 plan    built', ...slopesBuilt.map((x) => `  ${x.name.padEnd(34)}${col(x.plan.toFixed(2), 7)}${col(x.built.toFixed(2), 9)}`), '',
      `CURB: ${curbOff.length} shots on the back of the curb. On average ${signed(mean(curbOff), 3)} ft from the plan, the worst ${signed(curbOff.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)), 2)} ft.`, '',
    ]));
  }

  // ============================================================ 9/15: the corners
  const setBy = new Map<string, StoredPoint>();
  {
    const job = start({
      name: 'SB 0915 CORNERS', created: '2026-09-15T06:58:40', linked: [CONTROL_FILE, CORNER_FILE],
      note: `Clear, 43 F. Two crews on the ground today and one data collector: one finds the spot, the other drives the bar and stamps the cap.\nA rebar and cap at each of ${corners.filter((c) => c.kind !== 'tract').length} lot corners. At the four corners of the tract the plastic caps come off and aluminum ones go on. Thirty seconds on each when it is set.`,
    });
    bring(job, ['101', '102', '103', '104', '105']);
    const crew = rover(job, 7001, finished, 1.671);
    crew.check('104');
    const left = new Set(corners);
    let here: Grid = marks.get('104')!;
    let n = 0;
    while (left.size) {
      const c = [...left].sort((a, b) => dist(a.p, here) - dist(b.p, here))[0];
      left.delete(c);
      here = c.p;
      const r = crew.rng;
      const old = c.kind === 'tract' ? marks.get(c.name)! : undefined;
      // A bar goes where the first six inches of ground let it.
      const at = old ?? { n: c.p.n + r.normal(0, 0.0045), e: c.p.e + r.normal(0, 0.0045) };
      job.wait(r.uniform(old ? 400 : 130, old ? 700 : 260));
      const pos = { n: at.n, e: at.e, z: finished(at) + ft(old ? 0.2 : 0.05) };
      marks.set(`C${c.name}`, pos);
      const got = crew.shot('SET', pos, {
        name: old ? `${c.name}R` : c.name, kind: 'stake', epochs: 30, quick: true,
        design: { name: c.name, code: '', pos: { ...c.p, z: 0 }, noElevation: true },
        attrs: old
          ? { Action: 'Rehabilitated', Monument: 'Aluminum post with cap', Size: '2 in. aluminum cap on the 5/8 in. rebar', Marking: `PLS, ${NO_LS}`, 'Set in': 'Ground', Height: 0.2, Corner: 'Tract or subdivision boundary', 'Corner ID': TRACT[c.name].what, 'Position from': 'Original monument' }
          : { Action: 'Set new', Monument: 'Rebar with cap', Size: '5/8 in. x 24 in. rebar', Marking: `PLS, ${NO_LS}`, 'Set in': 'Ground', Corner: 'Lot corner', 'Corner ID': `${lotNames(c)}${c.kind === 'front' ? ', at the street' : ''}`, 'Position from': 'Stakeout of computed point' },
        note: c.name === '3' ? 'Bar straightened and driven plumb before the new cap went on. Held where it goes into the ground, as in March.' : undefined,
      });
      setBy.set(c.name, got);
      if (++n === 30) { job.wait(1500); crew.check('102'); }
    }
    crew.check('103');
    down(job, crew);
    book.add(DAY.corners, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 9/16: the disks in the street
  const diskSet = new Map<string, StoredPoint>();
  const second: { name: string; a: StoredPoint; b: StoredPoint }[] = [];
  {
    const job = start({
      name: 'SB 0916 CENTERLINE', created: '2026-09-16T07:09:26', linked: [CONTROL_FILE, CORNER_FILE],
      note: 'Clear, 45 F. The wells were cored and set by the paver last week, open and empty.\nA brass disk in concrete in each, half a foot under the lid, punched where the instrument says. Then a second look at some of yesterday\'s corners, by angle and distance.',
    });
    bring(job, ['101', '102', '103', '104', '105']);
    job.wait(500).connect(kit.gun, { pressure: 868, temperature: 9 });
    const r = root.fork('disks');
    const disk = (crew: Crew, k: string) => {
      const x = disks.find((q) => q.name === k)!;
      job.wait(r.uniform(420, 700));
      const at = { n: x.p.n + r.normal(0, 0.002), e: x.p.e + r.normal(0, 0.002) };
      diskSet.set(k, crew.shot('SET', { ...at, z: finished(at) - ft(0.5) }, {
        name: k, kind: 'stake', quick: true, design: { name: k, code: '', pos: { ...x.p, z: 0 }, noElevation: true, road: roadStake(x.s, 0) },
        attrs: { Action: 'Set new', Monument: 'Monument in well', Size: '2 in. brass disk in concrete', Marking: `PLS, ${NO_LS}`, 'Set in': 'Monument well', Height: -0.5, Corner: x.corner, 'Corner ID': `${x.what}, ${street.label(x.s)}`, 'Position from': 'Stakeout of computed point' },
      }));
    };
    const again = (crew: Crew, list: string[]) => {
      for (const k of list) second.push({ name: k, a: setBy.get(k)!, b: crew.shot('CHK', marks.get(`C${k}`)!, { quick: true, attrs: { Checks: `Lot corner ${k}` }, classification: 'Check' }) });
    };
    const reach = (from: Grid) => corners.filter((c) => c.kind !== 'tract').map((c) => ({ k: c.name, d: dist(c.p, from) })).sort((a, b) => a.d - b.d).map((x) => x.k);
    let crew = free(job, 'FS 7', middle, ['101', '104', '103', '102'], 8001, finished, 'In the middle of the block. Four marks, two sets.');
    crew.check('105');
    for (const k of ['CL 2', 'CL 3', 'CL 4', 'CL 5']) disk(crew, k);
    again(crew, reach(polar(middle, 90, ft(150))).filter((_, i) => i % 3 === 0).slice(0, 7));
    const next = crew.nextNumber;
    job.wait(1200);
    crew = free(job, 'FS 8', westSide, ['102', '103', '104', '105'], next, finished, 'East of the basin. Four marks, two sets.');
    crew.check('101');
    for (const k of ['CL 6', 'CL 1']) disk(crew, k);
    again(crew, reach(polar(westSide, 180, ft(60))).filter((k, i) => i % 3 === 0 && !second.some((x) => x.name === k)).slice(0, 6));
    crew.check('103');
    book.add(DAY.street, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 9/18: the report
  {
    const off = (p: Grid, q: Grid) => dist(p, q) / FT;
    const cornerOff = corners.map((c) => off(setBy.get(c.name)!, c.p));
    const agree = second.map((x) => off(x.a, x.b));
    const hubOff = curbHeld.map((x) => off(x.got, x.c.p));
    const looked = [...looks].map(([k, l]) => ({ k, h: off(l[0], l[1]), v: Math.abs(l[0].z - l[1].z) / FT, up: (mean(l.map((p) => p.z)) - control.get(k)!.z) / FT }));
    const flattest = [...slopesBuilt].sort((a, b) => a.built - b.built)[0];
    book.add(DAY.office, 'SB REPORT.txt', crlf([
      'SHADSCALE BENCH: THE JOB FROM MARCH TO SEPTEMBER', SIMULATED, '',
      wrapText('There is no such subdivision, and none is planned here that we know of. The ground is real, open federal land. The rest was made up by a program.'), '',
      'CONTROL',
      wrapText('101 from a five hour static session. 102 to 105 by satellites from 101, three minutes each, twice on 3/10. Elevations by digital level round all five on 3/11.', '  '),
      '  mark   first and second look      satellites less level', '         level ft  up and down ft    ft', ...looked.map((x) => `  ${x.k}${col(x.h.toFixed(3), 13)}${col(x.v.toFixed(3), 13)}${col(signed(x.up, 3), 15)}`),
      `  Level loop: ${(level.length / 1609.344).toFixed(2)} miles in ${level.setups} setups, closed within ${usft(Math.abs(level.misclosure), 4)} ft.`, '',
      'GRADING', `  Plan against the ground of March: ${earth.cut.toLocaleString('en-US')} cubic yards of cut, ${earth.fill.toLocaleString('en-US')} of fill.`, wrapText(`Of 28 pads two were off by more than a tenth on 6/02, lots ${Object.keys(OFF_GRADE).join(' and ')}. Both were graded again and were right on 6/10.`, '  '), '',
      'PIPE', wrapText(`Seven manholes and ${Math.round(pipes.reduce((s, p) => s + dist(p.low.p, p.high.p), 0) / FT).toLocaleString('en-US')} ft of 8 in. sewer. The flattest run as built is ${flattest.name}, ${flattest.built.toFixed(2)} percent against ${flattest.plan.toFixed(2)} on the plan.`, '  '), '',
      'CURB', wrapText(`${curbStakes.length} hubs, on average ${mean(hubOff).toFixed(3)} ft from where they were meant to be, the worst ${Math.max(...hubOff).toFixed(2)} ft. As built the curb is within ${Math.max(...curbOff.map(Math.abs)).toFixed(2)} ft of the plan in elevation.`, '  '), '',
      'MONUMENTS', wrapText(`${corners.length - 4} lot corners, the four corners of the tract, and ${disks.length} disks in the street. Nevada Revised Statutes 278.371 asks for a nonferrous cap on a 5/8 in. shaft at each corner of the boundary, and for enough marks down the centerlines to lay them out again, in wells where they fall in pavement.`, '  '),
      `  Lot corners are ${mean(cornerOff).toFixed(3)} ft on average from their computed places, the worst ${Math.max(...cornerOff).toFixed(2)} ft.`,
      `  ${second.length} of them were looked at again from the instrument the next day. The two agree within ${Math.max(...agree).toFixed(2)} ft, ${mean(agree).toFixed(3)} on average.`, '',
      '  disk   station     northing       easting        what it marks', ...disks.map((x) => `  ${x.name}   ${street.label(x.s).padEnd(10)}${col(usft(diskSet.get(x.name)!.n), 13)}${col(usft(diskSet.get(x.name)!.e), 14)}     ${x.what}`), '',
      'LOTS', '  lot   square feet    lot   square feet    lot   square feet    lot   square feet',
      ...Array.from({ length: 7 }, (_, i) => [0, 7, 14, 21].map((k) => { const l = d.lots[i + k]; return `${l.name.padStart(5)}${col(Math.round(areaIn(l.figure) / FT / FT).toLocaleString('en-US'), 14)}`; }).join('')),
      `  Parcel A ${Math.round(areaIn(d.basin.figure) / FT / FT).toLocaleString('en-US')} square feet. Street ${Math.round((areaIn(d.boundary) - [...d.lots, d.basin].reduce((s, l) => s + areaIn(l.figure), 0)) / FT / FT).toLocaleString('en-US')} square feet. All of it ${(areaIn(d.boundary) / FT / FT / 43560).toFixed(2)} acres.`, '',
    ]));
  }
  return book;
}
