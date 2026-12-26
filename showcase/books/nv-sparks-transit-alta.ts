// A land title survey that was never made, of a parcel that is real: Parcel 2
// of Parcel Map 4728 in Sparks, Nevada, 2.67 acres of public land between
// Victorian Avenue, 14th Street and Interstate 80, with a bus station on it.
//
// The parcel map is real and public (Official Records of Washoe County, file
// no. 3505893, 2007), and the book points to the county's own copy. Every
// bearing, distance, curve and coordinate of record below was read off it, and
// the figure closes on itself within 0.02 ft. The people and the firm it names
// are left out on purpose. The outlines of the buildings and canopies are the
// county's public building footprints. The flood zone is FEMA's.
//
// Everything else is made up: the crew, its days, equipment and control, which
// monuments are still in the ground, every measurement, the fence, the curbs,
// the lids, poles and trees, the parking count, what is held and why, and the
// drawing. No sale, loan or title order stands behind it, and no monument was
// set.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, angleDiff, azimuth, bearing, combinedScale, dist, dms, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { along, areaOf, lengthOf, offset, part as cut, project } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const MAP_COPY = 'https://gis.washoecounty.us/webservices/gisdataservice/DocumentFiles/RecordedParcelMaps/BFEA88DFCEE34832A0FC6059A86C1FCC/P4728.tif';
/** How the parcel map is cited. */
const PM = 'PM 4728';
/** The map prints ground coordinates: "to convert from ground to grid, divide the coordinates by" this. */
const F = 1.000197939;

const pad2 = (v: number) => String(v).padStart(2, '0');
type Qb = ['N' | 'S', number, number, number, 'E' | 'W'];
type Dms = [number, number, number];
const deg = ([d, m, s]: Dms) => d + m / 60 + s / 3600;
/** A bearing as the map prints it, as an azimuth. The map's bearings are Nevada West grid bearings. */
const B = ([ns, d, m, s, ew]: Qb): number => {
  const a = deg([d, m, s]);
  return ns === 'N' ? (ew === 'E' ? a : 360 - a) : ew === 'E' ? 180 - a : 180 + a;
};
const printed = ([ns, d, m, s, ew]: Qb) => `${ns} ${d}°${pad2(m)}'${pad2(s)}" ${ew}`;
const printedDelta = ([d, m, s]: Dms) => `${d}°${pad2(m)}'${pad2(s)}"`;

// ---------------------------------------------------------------- the figure of the parcel map
type Course = { tag: string; along: string; length: number } & ({ line: Qb } | { turn: 'right' | 'left'; radius: number; delta: Dms; start?: number });
/**
 * Parcel 2, clockwise from its north-west corner on Victorian Avenue. A curve
 * starts on the bearing the course before it ends on, unless a start is given:
 * the first curve ends tangent to the line after it, the bulb of A Street
 * starts square to its printed radial (N 13°11'03" W), the long curve along
 * Parcel 1 ends tangent to the line after it, and the last curve starts square
 * to its printed radial (S 72°53'01" E), eight minutes off that line.
 */
const COURSES: Course[] = [
  { tag: 'C1', turn: 'right', radius: 150, delta: [21, 14, 11], length: 55.6, along: 'Victorian Avenue', start: B(['S', 58, 23, 52, 'E']) - deg([21, 14, 11]) },
  { tag: 'L1', line: ['S', 58, 23, 52, 'E'], length: 189.59, along: 'Victorian Avenue' },
  { tag: 'C2', turn: 'left', radius: 350, delta: [30, 17, 5], length: 185.0, along: 'Victorian Avenue' },
  { tag: 'L2', line: ['S', 88, 40, 57, 'E'], length: 111.78, along: 'Victorian Avenue' },
  { tag: 'C3', turn: 'right', radius: 20, delta: [68, 24, 7], length: 23.88, along: 'the return to 14th Street' },
  { tag: 'C4', turn: 'left', radius: 775, delta: [4, 0, 14], length: 54.16, along: '14th Street' },
  { tag: 'C5', turn: 'right', radius: 225, delta: [25, 35, 2], length: 100.47, along: '14th Street' },
  { tag: 'L3', line: ['S', 1, 17, 58, 'W'], length: 17.57, along: '14th Street' },
  { tag: 'L4', line: ['N', 88, 40, 57, 'W'], length: 454.99, along: 'Interstate 80' },
  // 56.78 on the map, and a sliver of a 50.00 ft curve, 0.39 long, at its east end.
  { tag: 'L5', line: ['N', 51, 21, 24, 'W'], length: 57.17, along: 'Interstate 80' },
  { tag: 'L6', line: ['N', 88, 45, 49, 'W'], length: 55.07, along: 'Interstate 80' },
  { tag: 'C6', turn: 'left', radius: 47.5, delta: [158, 49, 5], length: 131.67, along: 'the bulb of A Street', start: 90 - deg([13, 11, 3]) },
  { tag: 'C7', turn: 'right', radius: 147.42, delta: [38, 20, 55], length: 98.67, along: 'Parcel 1', start: B(['N', 16, 58, 42, 'E']) - deg([38, 20, 55]) },
  { tag: 'L7', line: ['N', 16, 58, 42, 'E'], length: 71.2, along: 'Parcel 1' },
  { tag: 'C8', turn: 'left', radius: 41, delta: [73, 56, 53], length: 52.92, along: 'Parcel 1', start: 90 - deg([72, 53, 1]) },
];

/** A place on the map, in ground feet east and north of the north-west corner. */
type P = [number, number];
const go = (p: P, az: number, d: number): P => [p[0] + d * Math.sin(az * RAD), p[1] + d * Math.cos(az * RAD)];
const FIG = (() => {
  let p: P = [0, 0];
  let az = 0;
  const corners: P[] = [p];
  const legs: { at: (t: number) => P; steps: number }[] = [];
  for (const c of COURSES) {
    const from = p;
    if ('line' in c) {
      const a = (az = B(c.line));
      legs.push({ at: (t) => go(from, a, c.length * t), steps: 1 });
    } else {
      if (c.start !== undefined) az = c.start;
      const sign = c.turn === 'right' ? 1 : -1;
      const [d, a0] = [deg(c.delta), az - 90 * sign];
      const center = go(from, az + 90 * sign, c.radius);
      legs.push({ at: (t) => go(center, a0 + sign * d * t, c.radius), steps: Math.max(4, Math.ceil(d / 3)) });
      az += sign * d;
    }
    p = legs[legs.length - 1].at(1);
    corners.push(p);
  }
  return { corners, legs, misclosure: Math.hypot(p[0], p[1]) };
})();
/** The part of the outline from one corner to another, going clockwise. */
const outline = (from: number, to: number): P[] => {
  const out: P[] = [];
  for (let k = from; k < to; k++) for (let i = 0; i < FIG.legs[k].steps; i++) out.push(FIG.legs[k].at(i / FIG.legs[k].steps));
  out.push(FIG.corners[to]);
  return out;
};
/** What the map prints in ground coordinates. Corner 1 is the end of the first curve. */
const PRINTED = {
  corner1: { n: 14870564.14, e: 2292644.01 },
  corner6: { n: 14870347.25, e: 2293131.44 },
  gps2064: { n: 14870448.71, e: 2295253.93 },
  gps2001: { n: 14870502.15, e: 2290069.66 },
};
/** The tie the map gives from the quarter corner of sections 5 and 8 to the corner at the beginning of the last curve. */
const QC_TIE: Qb = ['N', 42, 6, 55, 'W'];
const QC_FEET = 114.25;
const QC: P = go(FIG.corners[14], B(QC_TIE) + 180, QC_FEET);
const ACRES = 2.67;

// ---------------------------------------------------------------- the county's building footprints
// Meters east and north of the site origin, from Washoe County's public building footprints.
type M = [number, number];
const NORTH_CANOPY: M[] = [[-50.2, 26.7], [-27.8, 14.34], [-17.89, 9.2], [-0.14, 1.98], [20.06, -2.8], [50.66, -5.61], [49.8, -12.59], [19.45, -9.77], [-1.12, -5.12], [-13.97, 0.51], [-23.15, 4.42], [-41.51, 13.36], [-53.39, 19.97]];
const SOUTH_CANOPY: M[] = [[-72.73, 16.05], [-65.02, 17.77], [-59.75, -3.04], [-48.86, -14.79], [-33.92, -23.12], [-15.2, -28.63], [3.9, -31.07], [22.14, -30.71], [39.64, -27.16], [57.76, -16.14], [61.19, -22.02], [41.85, -34.38], [22.14, -37.81], [3.17, -37.68], [-16.42, -34.75], [-36.37, -29.85], [-53.39, -19.81], [-66.73, -5.12]];
const STATION: M[] = [[-38.94, 10.06], [-17.89, -1.08], [-18.99, -4.39], [-18.38, -8.31], [-15.81, -11.24], [-12.38, -12.35], [-8.22, -12.47], [-4.91, -9.77], [-3.2, -6.47], [18.96, -11.12], [12.47, -24.34], [10.02, -22.99], [-0.02, -30.22], [-1.98, -27.52], [-12.87, -28.63], [-12.87, -25.57], [-21.93, -23.48], [-23.52, -24.71], [-31.11, -16.87], [-34.05, -17.98], [-36.74, -5.74], [-42.86, -5.74]];
const SHED_A: M[] = [[-45.68, -36.21], [-40.29, -38.54], [-43.2, -45.27], [-48.58, -42.94]];
const SHED_B: M[] = [[-31.72, -41.85], [-26.09, -43.19], [-26.76, -45.99], [-32.39, -44.65]];
// Picked from the aerial photo, like everything else on the ground that is not a building.
/** The curb of the bus lane round the planted bed at the north-east corner and along 14th Street. */
const EAST_BED: M[] = [[36.4, 5.1], [45, 4.8], [51, 4.4], [57, 3.4], [60.5, 1.3], [64, -1.4], [67.5, -5], [70, -8.5], [71.8, -12.2], [72.8, -17], [72.3, -21], [70.8, -26], [70.6, -31], [72.5, -34], [76, -35], [79.5, -34], [81.6, -31.2], [82.2, -27]];
/** The curb on the freeway side of the south bus lane, from the way out to 14th Street to the yard. */
const SOUTH_CURB: M[] = [[79, -47.3], [70, -45.7], [62, -43.6], [52, -42.8], [43, -43.4], [38, -44.6], [25, -44.9], [10, -44.7], [-5, -44.3], [-15, -43.8], [-24, -43.4]];
/** The curb on the west side of the way in, from Victorian Avenue to the yard. */
const WEST_CURB: M[] = [[-77, 45.5], [-79.6, 36], [-82.6, 24], [-84.6, 14], [-85.3, 5], [-83.6, -3.5]];
/** The edge of the plaza at the mouth of the bus entrance. */
const PLAZA_EDGE: M[] = [[-72, 53.2], [-75.2, 50.3], [-77, 45.9]];
/** The two crosswalks over the bus entrance, as far as the parcel goes. */
const CROSSWALKS: M[][] = [
  [[-75.7, 46.6], [-73.1, 48.2], [-64.4, 35.8], [-67, 34.4]],
  [[-63.5, 34.6], [-61, 33], [-53.6, 42.2], [-56.3, 43.9]],
];

/** The license number of whoever sets a monument goes on it. A made-up one would be a real person's, so there is none. */
const NO_LS = 'LS no. left out here';

export async function build(): Promise<Book> {
  const zone = ZONES.nvWest;
  const rng = new Rng('nv-sparks-transit-alta');
  const site = await Site.open({ zone, lat: 39.534608, lon: -119.761382, halfN: 120, halfE: 140, seed: 'sta', pixel: 1 });
  // The places picked from the aerial photo and the footprints are in meters east and north of this point.
  const O: Grid = { e: 2292420 * FT, n: 14867450 * FT };
  const at = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  const flat = site.z(O);
  /** The city's control points are half a mile off, beyond the elevation model: the valley floor is flat. */
  const ground = (p: Grid): number => (Math.abs(p.e - O.e) < 135 && Math.abs(p.n - O.n) < 115 ? site.z(p) : flat);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const ellipsoidal = (p: Grid3) => p.z + site.geoidN(site.toWgs(O).lat, site.toWgs(O).lon);
  /** Ground feet to meters on the grid, by the map's own factor. */
  const G = (feet: number) => (feet * FT) / F;
  /** What this job's own factor would be, for the report. */
  const OWN_FACTOR = 1 / combinedScale(zone, O.n, O.e, ellipsoidal(on(O)));

  /** A place on the map, on the grid as the map has it: the city's NAD 83/94. */
  const rec = (p: P): Grid => ({ e: ((PRINTED.corner1.e + p[0] - FIG.corners[1][0]) / F) * FT, n: ((PRINTED.corner1.n + p[1] - FIG.corners[1][1]) / F) * FT });
  const recGround = (g: { n: number; e: number }): Grid => ({ e: (g.e / F) * FT, n: (g.n / F) * FT });
  // Today's network is NAD 83 (2011) epoch 2010.00. The same marks have other coordinates in it, by about this much.
  const SHIFT = { e: 0.021, n: -0.034 };
  const today = (p: Grid): Grid => ({ e: p.e + SHIFT.e, n: p.n + SHIFT.n });

  // ---------------------------------------------------------------- where the marks really are
  const where = rng.fork('where');
  const near = (p: Grid, sd: number): Grid => ({ n: p.n + where.normal(0, sd), e: p.e + where.normal(0, sd) });
  const marks = new Map<string, Grid3>();
  type Mon = { name: string; corner: number; what: string; tag: boolean; setIn: string; found: boolean; height: number; condition?: string; instead?: string; note: string };
  const MONS: Mon[] = [
    { name: '101', corner: 0, what: 'North-west corner, Victorian Avenue at Parcel 1', tag: true, setIn: 'Sidewalk', found: true, height: 0, note: 'Nail and brass tag at the edge of the plaza walk.' },
    { name: '102', corner: 1, what: 'Victorian Avenue, end of the 150.00 ft curve', tag: true, setIn: 'Concrete', found: true, height: 0, note: `Nail and brass tag in the concrete at the west side of the bus entrance. ${PM} prints coordinates for this corner.` },
    { name: '103', corner: 2, what: 'Victorian Avenue, beginning of the 350.00 ft curve', tag: false, setIn: 'Ground', found: false, height: 0, instead: 'Irrigation line and wire', note: 'The planted strip has been dug over here for a newer irrigation line. Dug to 1.5 ft at the place staked and went 6 ft along the strip with the detector: the wire of the valves, no rebar.' },
    { name: '104', corner: 3, what: 'Victorian Avenue, end of the 350.00 ft curve', tag: true, setIn: 'Concrete', found: true, height: 0, note: 'Nail and brass tag in the concrete beside the bus lane. The tag is worn but there.' },
    { name: '105', corner: 4, what: 'Victorian Avenue, beginning of the return to 14th Street', tag: true, setIn: 'Sidewalk', found: true, height: 0, note: 'Nail and brass tag in the walk at the start of the return.' },
    { name: '106', corner: 5, what: '14th Street, end of the return', tag: true, setIn: 'Sidewalk', found: false, height: 0, instead: 'Nothing', note: 'The place staked is in the landing of the corner ramp, newer than the map by its warning surface. Nothing in the concrete, and the detector reads the mesh in it everywhere.' },
    { name: '107', corner: 6, what: '14th Street, point of reverse curve', tag: false, setIn: 'Ground', found: true, height: -0.2, note: `5/8 in. rebar with plastic cap, 0.2 ft down in the planted bed. ${PM} prints coordinates for this corner.` },
    { name: '108', corner: 7, what: '14th Street, end of the 225.00 ft curve', tag: true, setIn: 'Concrete', found: true, height: 0, condition: 'Disturbed', note: 'Nail and brass tag in a slab of the way out that has been jacked up: four grouted holes in it, and the joint on its north side is open.' },
    { name: '109', corner: 8, what: 'South-east corner, 14th Street at Interstate 80', tag: false, setIn: 'Ground', found: true, height: 0.1, condition: 'Leaning', note: '5/8 in. rebar with plastic cap, leaning to the east. Dug to where it is plumb, 0.5 ft down, and tied there.' },
    { name: '110', corner: 9, what: 'Interstate 80, angle point', tag: false, setIn: 'Ground', found: true, height: -0.3, note: '5/8 in. rebar with plastic cap, 0.3 ft down under the shrubs, inside the fence.' },
    { name: '111', corner: 10, what: 'Interstate 80, angle point at highway station "M" 861+29.03', tag: false, setIn: 'Ground', found: false, height: 0, instead: 'Fill with pieces of asphalt in it', note: 'Dug to 2.0 ft at the place staked. The ground is fill, with pieces of asphalt in it. Detector quiet 10 ft around.' },
    { name: '112', corner: 11, what: 'Interstate 80 at the bulb of A Street', tag: false, setIn: 'Ground', found: true, height: 0, note: '5/8 in. rebar with plastic cap, flush, behind the curb of the bulb.' },
    { name: '113', corner: 12, what: 'Bulb of A Street at Parcel 1', tag: true, setIn: 'Sidewalk', found: true, height: 0, note: 'Nail and brass tag in the walk behind the curb of the bulb.' },
    { name: '114', corner: 13, what: 'Line with Parcel 1, end of the 147.42 ft curve', tag: true, setIn: 'Sidewalk', found: false, height: 0, instead: 'Nothing', note: 'The walk beside the way in is newer here than on either side, by its color and its joints. No nail, no tag, no hole. Detector quiet.' },
    { name: '115', corner: 14, what: 'Line with Parcel 1, beginning of the 41.00 ft curve', tag: true, setIn: 'Concrete', found: true, height: 0, note: 'Nail and brass tag in the concrete at the edge of the plaza.' },
  ];
  const mon = (name: string) => MONS.find((m) => m.name === name)!;
  for (const m of MONS) if (m.found) marks.set(m.name, on(near(today(rec(FIG.corners[m.corner])), 0.007), m.height * FT));
  // The slab 108 is in was jacked up, and moved.
  marks.set('108', on(polar(today(rec(FIG.corners[7])), 207, 0.052)));
  // The quarter corner of sections 5 and 8 falls in the plaza. The map says a monument goes there when the station is built.
  marks.set('120', on(near(today(rec(QC)), 0.01)));
  const foundAttrs = (m: Mon): Attrs => ({ Monument: m.tag ? 'Nail and tag' : 'Rebar with cap', ...(m.tag ? {} : { Size: '5/8 in.' }), Marking: m.tag ? 'Brass tag, license number left out here' : 'Plastic cap, license number left out here', 'Set in': m.setIn, Height: m.height, Condition: m.condition ?? 'Good', Origin: 'Licensed surveyor of record', Corner: 'Property corner', 'Corner ID': m.what, Record: `${PM}, set` });
  const qcAttrs: Attrs = { Monument: 'Brass disk', Size: '3 in.', Marking: 'Quarter corner of sections 5 and 8, T19N R20E', 'Set in': 'Concrete', Height: 0, Condition: 'Good', Origin: 'Licensed surveyor of record', Corner: 'Quarter corner', 'Corner ID': 'Quarter corner common to sections 5 and 8, T19N R20E, MDM', Record: `${PM}: a monument to be placed here when the station is built` };
  const newAttrs = (m: Mon): Attrs => ({ Action: 'Replaced', ...(m.tag ? { Monument: 'Nail and washer', Size: '1 1/2 in. brass washer', Marking: NO_LS } : { Monument: 'Rebar with cap', Size: '5/8 in.', Marking: `Plastic cap, ${NO_LS}` }), 'Set in': m.setIn, Height: 0, Corner: 'Property corner', 'Corner ID': m.what, 'Position from': 'Record measurements', Record: PM });

  // The parcel's own line on Victorian Avenue, from 101 to 105, as it really lies. Places in the planted strip are given along it.
  const northLine = outline(0, 4).map((p) => today(rec(p)));
  const beside = (s: number, right: number): Grid => {
    const { p, az } = along(northLine, s);
    return polar(p, az + 90, right);
  };
  // Control, off the bus lanes. With how much of its sky the canopies and buildings take.
  const CONTROL: [string, Grid, number, Attrs['Mark'], string][] = [
    ['1', at(-84.2, 24), 0.12, 'Chiseled cross', 'Sidewalk'],
    ['2', beside(52.2, 0.6), 0.1, 'Rebar and cap', 'Ground'],
    ['3', beside(101.5, 0.6), 0.14, 'Rebar and cap', 'Ground'],
    ['4', at(71.5, -7.5), 0.08, 'Rebar and cap', 'Ground'],
    ['5', at(40, -45.6), 0.16, 'Rebar and cap', 'Ground'],
    ['6', at(-55.2, -31.4), 0.14, 'Mag nail', 'Pavement'],
    ['7', at(-5, -45.3), 0.18, 'Rebar and cap', 'Ground'],
  ];
  for (const [name, p] of CONTROL) marks.set(name, on(p, 0.005));
  const cpAttrs = (name: string): Attrs => {
    const c = CONTROL.find((x) => x[0] === name)!;
    return { Mark: c[3], ...(c[3] === 'Rebar and cap' ? { Stamping: `CP ${name}` } : {}), 'Set in': c[4], Condition: 'Good' };
  };
  // The two city control points the map prints, each half a mile along Victorian Avenue.
  const CITY: [string, string, Grid][] = [
    ['GPS2001', '16th Street', recGround(PRINTED.gps2001)],
    ['GPS2064', '14th Street', recGround(PRINTED.gps2064)],
  ];
  for (const [name, , p] of CITY) marks.set(name, on(near(today(p), 0.006), -0.25));
  const cityAttrs = (name: string): Attrs => ({ Mark: 'Brass disk', Agency: 'City of Sparks', Designation: name.replace('GPS', 'GPS point '), 'Set in': 'Monument well', Condition: 'Good' });

  const book = new Book({
    key: 'nv-sparks-transit-alta',
    name: 'Sparks transit station: a made-up land title survey of a real parcel',
    blurb: 'An ALTA/NSPS land title survey of 2.67 acres between Victorian Avenue and Interstate 80: GNSS control tied to two city points, eleven corners found and four replaced, the record figure fitted to them, and a bus station, its canopies, curbs, fence, striping and utility lids located.',
    about:
      `A land title survey that was never made, of a parcel that is real. Parcel 2 of Parcel Map 4728 in Sparks, Nevada, is 2.67 acres of public land between Victorian Avenue, 14th Street and Interstate 80 (1421 Victorian Avenue, Assessor's parcel 032-171-33), with a bus station on it. The parcel map, filed in 2007 before the station was built, gives the parcel eight curves and seven lines, prints state plane coordinates for two of its corners and for two city control points, and grants the easements that cross it.\n\n` +
      'In this simulation a crew makes the kind of survey a buyer or a lender orders, to the ALTA/NSPS standard, in October and November 2026. A day with a network rover sets seven control points and ties the two city points half a mile away. Two days with a total station find eleven of the fifteen corners the map set, search for the other four where the ground has been dug or the walks are newer, find the quarter corner in the plaza, and locate what is on the ground: the station building, two long canopies and their columns, curbs, the fence along the freeway, stall striping, light poles, signs, lids and trees. The office fits the figure of the map to the corners found, and a last day replaces the four that are gone.\n\n' +
      `The parcel map is real and public, and the county keeps it at ${MAP_COPY}. Every bearing, distance, curve and coordinate of record here was read off it. The people and the firm it names are left out. The outlines of the building and canopies are the county's public building footprints, and the flood zone is from FEMA's public map. Everything the crew does and finds is made up: which corners are still there, every measurement, the fence, curbs, stripes, poles, lids and trees, the parking count, and the drawing. No sale, loan or title order stands behind it: the easements shown are the ones the parcel map itself shows, not the result of a title search. No monument was set, and nothing here says where any real line or improvement is.`,
    kind: 'ALTA/NSPS land title survey',
    state: 'Nevada',
    place: 'Sparks, Victorian Avenue at 14th Street',
    zone,
    sources: [
      'Parcel Map 4728, Official Records of Washoe County, file no. 3505893 (2007): the parcel, every bearing, distance, curve and coordinate, the easements and notes',
      "Washoe County's public open data: building footprints, the drawn parcel as a check on the figure, the address",
      'FEMA National Flood Hazard Layer: the flood zone and map panel',
      'An aerial photo: where the lanes, curbs, island and yard are',
      'USGS 3D Elevation Program lidar',
    ],
    tour: [
      'Open 102 on Victorian Avenue: a corner the map prints coordinates for, found as a nail and tag in the walk',
      'Open X103 down the street from it: a corner dug for and not found, and 103, the rebar that replaces it',
      'Open 108 on 14th Street: a nail in a slab that was jacked up, found but not held',
      'Open 120 in the plaza: the quarter corner of sections 5 and 8',
      'Turn on the drawing under Layers, then read STA FOUND AND HELD.txt for how the map was fitted to the corners found',
    ],
  });

  const kit = { controller: 'DAC241200418', rover: RECEIVERS.r12i('6412R01337'), gun: INSTRUMENTS.s7one('37904416', 'S7 37904416') };
  // Made-up values for a made-up correction service.
  const caster = { mount: 'VRS_RTCM32_NVW', host: '10.44.18.6', port: 2101 };
  const PROJECT = 'SPARKS TRANSIT ALTA';
  const CONTROL_FILE = 'STA CONTROL.csv';
  const DRAWING = 'STA LAND TITLE SURVEY.dxf';
  const RESEARCH_DAY = '2026-10-13';
  const GNSS_DAY = '2026-10-15';
  const NORTH_DAY = '2026-10-20';
  const SOUTH_DAY = '2026-10-21';
  const OFFICE_DAY = '2026-10-28';
  const SET_DAY = '2026-11-03';
  const FINAL_DAY = '2026-11-06';
  const wrap = (text: string, indent = '') => text.replace(/(.{1,76})(\s+|$)/g, `${indent}$1\n`).trimEnd();
  const crlf = (lines: string[]) => lines.join('\n').replace(/\n/g, '\r\n');
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${(p.n / FT).toFixed(3)},${(p.e / FT).toFixed(3)},${(p.z / FT).toFixed(3)},${code}`;
  const coords = (p: Grid) => `N ${(p.n / FT).toFixed(2)}  E ${(p.e / FT).toFixed(2)}`;
  const signed = (v: number, places = 2) => `${Number(v.toFixed(places)) >= 0 ? '+' : '-'}${Math.abs(v).toFixed(places)}`;
  const mean = (all: Grid3[]): Grid3 => ({ n: all.reduce((t, p) => t + p.n, 0) / all.length, e: all.reduce((t, p) => t + p.e, 0) / all.length, z: all.reduce((t, p) => t + p.z, 0) / all.length });

  // ---------------------------------------------------------------- the office, before the field
  {
    const course = (c: Course) => ('line' in c ? `  ${c.tag}  ${printed(c.line).padEnd(19)} ${c.length.toFixed(2).padStart(7)}                                  ${c.along}` : `  ${c.tag}  curve to the ${c.turn.padEnd(5)}  ${c.length.toFixed(2).padStart(7)}   R ${c.radius.toFixed(2).padStart(7)}   delta ${printedDelta(c.delta).padEnd(11)}  ${c.along}`);
    const text = [
      'SPARKS TRANSIT STATION PARCEL: WHAT IS OF RECORD',
      SIMULATED,
      '',
      wrap(`The parcel is Parcel 2 of Parcel Map 4728, a merger and resubdivision parcel map filed in the Official Records of Washoe County in March 2007 as file no. 3505893, three sheets. The county's copy is at ${MAP_COPY}. What follows was read off it for this simulation. The people and the firm it names are left out on purpose. No title commitment was ordered: nobody is buying or lending on this land, and the items listed are only the ones the map itself shows.`),
      '',
      'THE FIGURE (sheet 2), clockwise from the north-west corner on Victorian Avenue',
      ...COURSES.map(course),
      wrap(`${ACRES} acres. The figure closes on itself within ${FIG.misclosure.toFixed(2)} ft. L5 is 56.78 ft on the map, with a sliver of a 50.00 ft curve, 0.39 ft long, at its east end.`, '  '),
      '',
      'COORDINATES AND BEARINGS',
      wrap(`Basis of bearings: Nevada State Plane Coordinate System, West Zone, NAD 83/94, from City of Sparks GPS points 2063 and 2064. The coordinates on the map are ground coordinates: divide by ${F} for grid. It prints them for two corners of the parcel and for the city's points:`, '  '),
      `    end of C1 (corner 102)              N ${PRINTED.corner1.n.toFixed(2)}  E ${PRINTED.corner1.e.toFixed(2)}`,
      `    end of C4 (corner 107)              N ${PRINTED.corner6.n.toFixed(2)}  E ${PRINTED.corner6.e.toFixed(2)}`,
      `    GPS 2001, 16th Street               N ${PRINTED.gps2001.n.toFixed(2)}  E ${PRINTED.gps2001.e.toFixed(2)}   2 1/2 in. brass cap in a monument well`,
      `    GPS 2064, 14th Street               N ${PRINTED.gps2064.n.toFixed(2)}  E ${PRINTED.gps2064.e.toFixed(2)}`,
      wrap('GPS 2063 was inside the parcel, where the station now stands. The map says a new monument is to carry its position on, in Parcel 1.', '  '),
      '',
      'MONUMENTS',
      wrap('The map sets a 5/8 in. rebar or a nail and tag at each corner of the parcel: fifteen places. It shows the quarter corner common to sections 5 and 8, T19N R20E, inside the parcel, "record calc\'d" from an older record of survey, with a note that a commemorative monument is to be placed there when the station is built and a corner record filed. Its tie from the quarter corner to the corner at the beginning of C8: ' + `${printed(QC_TIE)} ${QC_FEET.toFixed(2)} ft.`, '  '),
      '',
      'EASEMENTS AND DEDICATIONS THE MAP SHOWS',
      wrap('1. A public utility easement, 6,467 sq ft, along the line with Parcel 1 (sheet 3).', '  '),
      wrap('2. A sanitary sewer easement, 20 ft wide, along the Interstate 80 line from 14th Street west, and a water and sanitary sewer easement on from it toward the bulb of A Street: 10,854 sq ft together (sheet 3).', '  '),
      wrap('3. A public utility easement at the bulb of A Street, by a separate document the map cites.', '  '),
      wrap('4. Strips along Victorian Avenue and 14th Street dedicated to the city by the map, with an exclusive transportation easement reserved over them. They lie outside Parcel 2, between its line and the curb.', '  '),
      wrap('5. The bulb at the end of A Street, 4,143 sq ft, dedicated to the city by the map. A 20 ft alley west of it was abandoned by an earlier document.', '  '),
      wrap('6. Note 1 of the map: a public utility easement within each parcel for the service to that parcel, at a place the owner and the utility agree.', '  '),
      wrap('The south line is the north line of Interstate 80, with highway stations at its angle points: "M" 861+73.29, 91.19 ft left, and "M" 861+29.03, 125.96 ft left. Access to a freeway is controlled: none is shown and none was seen.', '  '),
      '',
      'WHAT THE FIELD IS TO DO (Table A of the standard)',
      wrap('Item 1, monuments at the corners. Item 2, the address. Item 3, the flood zone. Item 4, the area. Item 7(a) and (b)(1), the outside dimensions and the area of the buildings at the ground. Item 8, substantial features. Item 9, parking spaces. Item 11(a), utilities by what can be seen. Item 13, the adjoiners. Item 16, signs of earth moving or building.', '  '),
      '',
    ];
    book.add(RESEARCH_DAY, 'STA RECORD ITEMS.txt', crlf(text));
  }

  // ============================================================ 10/15: GNSS control
  /** Every GNSS occupation of a mark, and their mean. */
  const occupied = new Map<string, StoredPoint[]>();
  const gnss = new Map<string, Grid3>();
  const AGREE = 0.08 * FT;
  {
    const job = new Job({ name: 'STA 1015', zone, project: PROJECT, created: '2026-10-14T14:22:10', controllerSerial: kit.controller, projectHeight: ellipsoidal(on(O)), geoidN: site.geoidN, rng: rng.fork('STA 1015') });
    job.open(`${GNSS_DAY}T07:48:30`);
    job.note(`Land title survey of Parcel 2 of ${PM}, the bus station at Victorian Avenue and 14th Street. Today: control with the network rover. Seven points on the site, each occupied twice three hours apart, and the two city points the map prints coordinates for.`);
    const crew = new Crew({ job, ground, mode: 'rtk', next: 1000, rng: rng.fork('crew STA 1015'), marks, blunder: 0, walk: 1.0 });
    const r = crew.rng;
    job.wait(420).startNetworkRtk({ rover: kit.rover, ...caster, near: on(O) });
    const control = (name: string) => {
      const c = CONTROL.find((x) => x[0] === name)!;
      // Pick the place, set the mark.
      job.wait(r.uniform(300, 560));
      occupied.set(name, [crew.shot('CP', marks.get(name)!, { name, kind: 'observed', attrs: cpAttrs(name), sky: c[2] })]);
    };
    const again = (name: string) => {
      job.wait(r.uniform(40, 100));
      const all = occupied.get(name)!;
      all.push(crew.check(name));
      return dist(all[0], all[all.length - 1]);
    };
    crew.standAt(at(-80, 30));
    for (const name of ['1', '2', '3', '4', '5', '7', '6']) control(name);
    // By truck to the city's points.
    const city = (name: string, street: string) => {
      job.wait(r.uniform(500, 760));
      crew.standAt(polar(marks.get(name)!, 200, 6));
      job.wait(r.uniform(200, 320));
      occupied.set(name, [crew.shot('CP', marks.get(name)!, { name, kind: 'observed', attrs: cityAttrs(name), sky: 0.08, note: `City control point in a monument well in ${street}, lid off, rod on the disk 0.8 ft down. Coordinates on ${PM}.` })]);
    };
    city('GPS2064', '14th Street');
    city('GPS2001', '16th Street');
    job.wait(r.uniform(520, 700));
    crew.standAt(at(70, -20));
    // Round the lines on foot with the map, nothing stored.
    job.wait(r.uniform(5200, 6000));
    job.note('Back on the site. Walked the lines with the map: the corners on Victorian Avenue and 14th Street are in concrete or in the planted strip, the ones on the freeway side under the shrubs. Second occupations now.');
    const apart: string[] = [];
    for (const name of ['4', '5', '7', '6', '1', '2', '3']) if (again(name) > AGREE) apart.push(name);
    if (apart.length) {
      job.note(`Second occupation more than ${usft(AGREE)} ft from the first on ${apart.join(', ')}. A third after a wait.`);
      job.wait(r.uniform(1100, 1500));
      for (const name of apart) again(name);
    }
    for (const name of ['GPS2064', 'GPS2001']) {
      job.wait(r.uniform(500, 760));
      crew.standAt(polar(marks.get(name)!, 200, 6));
      job.wait(r.uniform(160, 260));
      again(name);
    }
    job.wait(120).endSurvey();
    for (const [name, all] of occupied) gnss.set(name, mean(all));
    book.add(GNSS_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }
  book.add(GNSS_DAY, CONTROL_FILE, `${CONTROL.map(([n]) => csvRow(n, gnss.get(n)!, 'CP')).join('\n')}\n`);

  // ---------------------------------------------------------------- what is on the ground
  const jitter = rng.fork('improvements');
  const wobble = (p: Grid, sd = 0.012): Grid => ({ n: p.n + jitter.normal(0, sd), e: p.e + jitter.normal(0, sd) });
  const ring = (m: M[]) => m.map(([e, n]) => at(e, n));
  /** Places along a line, this far apart, give or take. */
  const every = (line: Grid[], spacing: number, from = 0, to = lengthOf(line)): Grid[] => {
    const out: Grid[] = [];
    for (let s = from; s < to - spacing * 0.4; s += spacing * jitter.uniform(0.85, 1.15)) out.push(along(line, s).p);
    out.push(along(line, to).p);
    return out;
  };
  const freewayLine = [8, 9, 10].map((k) => today(rec(FIG.corners[k])));
  const canopyNorthEdge = ring(NORTH_CANOPY.slice(0, 6));
  // The outer edge of the south canopy, from the east end round to the west.
  const canopySouthOuter = ring([...SOUTH_CANOPY.slice(10), SOUTH_CANOPY[0]]);
  // The planted strip between Victorian Avenue and the north bus lane runs along the line from the bus entrance for
  // about 240 ft. Then the concrete is bare for 70 ft, and past that is the bed at the corner.
  const [STRIP_WEST, STRIP_EAST, BED_WEST, BED_EAST] = [39.5, 112, 134.5, 159];
  const LINES = {
    streetCurb: every(offset(cut(northLine, STRIP_WEST, STRIP_EAST), (s) => -0.42 - 0.12 * Math.sin(s / 19)), 12),
    laneCurb: every(offset(cut(northLine, STRIP_WEST, STRIP_EAST), (s) => 1.48 + 0.1 * Math.sin(s / 13)), 12),
    bedStreetCurb: every(offset(cut(northLine, BED_WEST, BED_EAST), -1.45), 9),
    platformNorth: every(offset(canopyNorthEdge, -1.4), 10, 1),
    platformSouth: every(offset(canopySouthOuter, -1.4), 10, 2),
    fence: every(offset(freewayLine, (s) => -(0.12 + 0.1 * (1 + Math.sin(s / 23)))), 17, 1.5, lengthOf(freewayLine) - 1),
  };
  const columns = (edge: Grid[], inside: number) => every(offset(edge, inside), 9.2, 3, lengthOf(edge) - 3);
  const COLUMNS_NORTH = columns(canopyNorthEdge, 3.5);
  const COLUMNS_SOUTH = columns(ring(SOUTH_CANOPY.slice(1, 10)), 3.4).reverse();
  // Four stalls in the yard, backed up to the freeway line where it runs north-west, their stripes square to it.
  const yardAz = azimuth(today(rec(FIG.corners[10])), today(rec(FIG.corners[9])));
  const yard = (alongLine: number, into: number) => polar(polar(at(-63.5, -37.2), yardAz, alongLine), yardAz - 90, into);
  const STALLS = Array.from({ length: 5 }, (_, i) => [yard(1.2 + i * 2.75, 0.9), yard(1.2 + i * 2.75, 6.3)]);
  type Thing = { code: string; p: Grid; attrs: Attrs; note?: string };
  const lum = (p: Grid): Thing => ({ code: 'LUM', p, attrs: { Light: 'Parking lot light', Heads: 2, Height: 30, Lamp: 'LED' } });
  const sign = (p: Grid, kind: string, reads: string): Thing => ({ code: 'SGN', p, attrs: { Sign: kind, Reads: reads, Posts: 'One', Post: 'Square tube' } });
  const tree = (p: Grid, trunk: number): Thing => ({ code: 'TRD', p, attrs: { Trunk: trunk, Health: 'Good' } });
  const inlet = (p: Grid): Thing => ({ code: 'INL', p, attrs: { Inlet: 'Combination', 'Shot at': 'Top of grate', Material: 'Metal' } });
  const lightBox = (p: Grid): Thing => ({ code: 'PBX', p, attrs: { Utility: 'Street lighting', Size: '13 x 24 in.', 'Lid reads': 'STREET LIGHTING' } });
  const waterValve = (p: Grid): Thing => ({ code: 'WV', p, attrs: { Valve: 'Gate' }, note: 'Lid reads WATER. Not opened.' });
  const hydrant = (p: Grid): Thing => ({ code: 'FH', p, attrs: { Hydrant: 'Dry barrel', Outlets: 3, 'Shot at': 'Top nut' } });
  const stormManhole = (p: Grid): Thing => ({ code: 'DMH', p, attrs: { Diameter: 2, 'Lid reads': 'STORM' }, note: 'In the bus lane. Not opened.' });
  const sewerManhole = (p: Grid, note: string): Thing => ({ code: 'SMH', p, attrs: { Diameter: 2, 'Lid reads': 'SANITARY SEWER' }, note });
  const NORTH_THINGS: Thing[] = [
    lum(at(-86.4, 12)),
    sign(at(-80.5, 35.6), 'Regulatory', 'BUSES ONLY'),
    hydrant(at(-77.6, 52.2)),
    waterValve(at(-71.5, 46.8)),
    tree(at(-52, 2.2), 8),
    tree(at(-49.6, 9), 7),
    tree(at(-46.4, -5.6), 9),
    inlet(beside(47, 1.9)),
    lum(beside(66, 0.7)),
    lightBox(beside(67.4, 0.7)),
    stormManhole(at(-12, 11.6)),
    lum(beside(99, 0.6)),
    inlet(beside(108.5, 1.95)),
    stormManhole(at(40, 1.6)),
    lum(at(45, 6)),
    sign(at(65.6, 2.2), 'Regulatory', 'STOP'),
    waterValve(at(69.6, 3.2)),
    lum(at(74.2, -20.5)),
    lightBox(at(74.6, -22.3)),
    hydrant(at(78.4, -31.5)),
  ];
  const SOUTH_THINGS: Thing[] = [
    sign(at(79.8, -47.9), 'Regulatory', 'DO NOT ENTER'),
    sewerManhole(at(61, -44.7), 'In the planted strip by the freeway fence, inside the sewer easement of the map. Not opened.'),
    lum(at(50, -44.1)),
    tree(at(36, -21.4), 6),
    tree(at(28, -22.6), 7),
    tree(at(24.5, -16.6), 8),
    inlet(at(30, -44.4)),
    sewerManhole(at(12, -45.8), 'In line with the one to the east, inside the sewer easement of the map. Not opened.'),
    lum(at(4, -45.5)),
    inlet(at(-20, -43.2)),
    lum(at(-23.6, -45.4)),
    { code: 'TRF', p: at(-36.6, -41.9), attrs: { Kind: 'Pad transformer' }, note: 'Green pad transformer beside the yard, with a utility tag. Tag number left out.' },
    sewerManhole(at(-34.5, -39.3), 'In the asphalt at the edge of the yard. Not opened.'),
    { code: 'PBX', p: at(-51, -31.8), attrs: { Utility: 'Communication', Size: '17 x 30 in.', 'Lid reads': 'COMMUNICATION' } },
    sign(at(-65.2, -35), 'Parking', 'AUTHORIZED VEHICLES ONLY'),
  ];

  // ---------------------------------------------------------------- the total station
  const rod: Target = { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(5.5), remoteId: 3 };
  const held = new Map<string, Grid3>(CONTROL.map(([n]) => [n, gnss.get(n)!]));
  const tie = new Map<string, StoredPoint>();
  const checks: { from: string; to: string; p: StoredPoint }[] = [];
  /** What was measured of each line and ring, for the drawing and the report. */
  const drawn = new Map<string, Grid[]>();
  const lineAttrs = new Map<string, Attrs>();
  const located: { code: string; p: Grid }[] = [];
  const searched = new Map<string, StoredPoint>();
  const station = (o: { name: string; created: string; open: string; next: number; note: string; pressure: number; temperature: number }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: ellipsoidal(on(O)), geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE] });
    for (const [name] of CONTROL) job.keyIn({ name, code: 'CP', pos: held.get(name)!, from: CONTROL_FILE, attrs: cpAttrs(name) });
    const crew = new Crew({ job, ground, mode: 'ts', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, rod, settle: [9, 22], blunder: 0, checkSetups: false, walk: 1.0 });
    const r = crew.rng;
    job.open(o.open);
    job.note(o.note);
    job.wait(700).connect(kit.gun, { pressure: o.pressure, temperature: o.temperature });
    let here = '';
    const occupy = (name: string, backsight: string) => {
      crew.standAt(marks.get(name)!);
      crew.setup(name, backsight);
      here = name;
      job.wait(r.uniform(80, 180));
    };
    const check = (name: string) => {
      const p = crew.check(name);
      checks.push({ from: here, to: name, p });
      return p;
    };
    const found = (name: string, minutes: number) => {
      const m = mon(name);
      job.wait(r.uniform(minutes * 50, minutes * 70));
      tie.set(name, crew.shot('FND', marks.get(name)!, { name, attrs: foundAttrs(m), note: m.note }));
    };
    /** Part of a line: the first shot of a code begins it, and the last one ends or closes it. */
    const part = (code: string, pts: Grid[], q: { attrs?: Attrs; note?: string; last?: 'EL' | 'CL'; reflectorless?: boolean; sd?: number } = {}) => {
      const sofar = drawn.get(code) ?? [];
      // Every shot of a line has its attributes, on the days it goes on as well.
      const attrs = q.attrs ?? lineAttrs.get(code);
      if (attrs) lineAttrs.set(code, attrs);
      pts.forEach((p, i) => {
        const first = sofar.length === 0;
        const end = q.last && i === pts.length - 1 ? ` ${q.last}` : '';
        sofar.push(crew.shot(`${code}${first ? ' BL' : end}`, on(wobble(p, q.sd)), { attrs, quick: !first, note: first ? q.note : undefined, reflectorless: q.reflectorless }));
      });
      drawn.set(code, sofar);
    };
    const things = (list: Thing[]) => {
      for (const t of list) {
        job.wait(r.uniform(15, 50));
        located.push({ code: t.code, p: crew.shot(t.code, on(t.p), { attrs: t.attrs, note: t.note }) });
      }
    };
    return { job, crew, r, occupy, check, found, part, things };
  };
  /** The part of a list of places that lies between two eastings, in meters from the origin. */
  const between = <T extends Grid>(list: T[], west: number, east: number) => list.filter((p) => p.e - O.e >= west && p.e - O.e < east);
  const thingsBetween = (list: Thing[], west: number, east: number) => list.filter((t) => t.p.e - O.e >= west && t.p.e - O.e < east);
  /** The map's coordinates carried to today's by what the corners found so far show. */
  let fieldShift = { e: 0, n: 0 };
  const stakeAt = (corner: number): Grid => {
    const p = rec(FIG.corners[corner]);
    return { e: p.e + fieldShift.e, n: p.n + fieldShift.n };
  };
  const learnShift = () => {
    const have = MONS.filter((m) => tie.has(m.name) && m.name !== '108');
    fieldShift = { e: have.reduce((t, m) => t + tie.get(m.name)!.e - rec(FIG.corners[m.corner]).e, 0) / have.length, n: have.reduce((t, m) => t + tie.get(m.name)!.n - rec(FIG.corners[m.corner]).n, 0) / have.length };
  };
  const dig = (p: Grid, sd = 0.03) => on({ n: p.n + where.normal(0, sd), e: p.e + where.normal(0, sd) });
  const search = (crew: Crew, job: Job, name: string) => {
    const m = mon(name);
    const dug = m.setIn === 'Ground';
    learnShift();
    job.wait(crew.rng.uniform(dug ? 900 : 500, dug ? 1400 : 800));
    searched.set(name, crew.shot('SNF', dig(stakeAt(m.corner)), { name: `X${name}`, design: { name: `S${name}`, code: 'CALC', pos: on(stakeAt(m.corner)), noElevation: true }, attrs: { Corner: 'Property corner', 'Corner ID': m.what, Search: dug ? 'Dug and metal detector' : 'Metal detector', ...(dug ? { 'Dug to': name === '111' ? 2 : 1.5 } : {}), 'Found instead': m.instead ?? 'Nothing', Record: `${PM}, set` }, note: m.note }));
  };
  /** A small building by three corners: two along one side and one on the far side. The fourth is out of sight. */
  const shed = (crew: Crew, code: string, corners: Grid[]) => {
    const three = corners.map((p, i) => crew.shot(`${code}${i ? '' : ' R3'}`, on(wobble(p, 0.015)), { attrs: { Use: 'Shed or outbuilding', Stories: 1, Material: 'Metal' }, quick: i > 0, note: i ? undefined : 'Three corners. The fourth is out of sight behind it.' }));
    drawn.set(code, [...three, { n: three[0].n + three[2].n - three[1].n, e: three[0].e + three[2].e - three[1].e }]);
  };
  /** A crosswalk by its outline. */
  const crosswalk = (crew: Crew, code: string, corners: Grid[]) => {
    drawn.set(code, corners.map((p, i) => crew.shot(`${code}${i ? (i === corners.length - 1 ? ' CL' : '') : ' BL'}`, on(wobble(p, 0.02)), { attrs: { Stripe: 'Crosswalk', Color: 'White', Pattern: 'Solid', Width: '24 in' }, quick: i > 0, note: i ? undefined : 'Outline of the crosswalk, not each bar.' })));
  };
  const canopyAttrs: Attrs = { Kind: 'Canopy', Height: 16 };
  const columnAttrs: Attrs = { Shape: 'Round', Size: '12 in. steel', 'Shot at': 'Face' };

  // ============================================================ 10/20: Victorian Avenue and 14th Street
  {
    const { job, crew, r, occupy, check, found, part, things } = station({
      name: 'STA 1020 TS',
      created: '2026-10-19T15:40:05',
      open: `${NORTH_DAY}T07:34:10`,
      next: 3000,
      note: `Total station, set on the control of 10/15. Today the north and east sides: the corners along Victorian Avenue and 14th Street and the line with Parcel 1, the quarter corner, the curbs of the planted strip and of both sides of the north bus lane, the north canopy and its columns, the north side of the station building, and the bed along 14th Street. Stake-out for the corners uses the coordinates of ${PM} divided by its factor, moved by what the corners found so far show.`,
      pressure: 866,
      temperature: 7,
    });
    const WEST = -58;
    const MID = -8;
    const EAST = 48;
    occupy('1', '2');
    check('6');
    found('101', 9);
    found('115', 6);
    found('113', 8);
    job.wait(r.uniform(300, 500));
    tie.set('120', crew.shot('FND', marks.get('120')!, { name: '120', attrs: qcAttrs, note: `Brass disk set flush in the concrete of the plaza, west of the north canopy. ${PM} shows the quarter corner here, by record, and says a monument is to be placed when the station is built.`, linger: 200 }));
    part('SW1', ring(PLAZA_EDGE), { attrs: { Material: 'Concrete', 'Shot at': 'Side' }, note: 'Edge of the plaza at the mouth of the bus entrance.', last: 'EL' });
    part('BOC1', ring(WEST_CURB), { attrs: { Curb: 'Vertical curb' }, note: 'West curb of the way in, back of curb.', last: 'EL' });
    crosswalk(crew, 'STR11', ring(CROSSWALKS[0]));
    things(thingsBetween(NORTH_THINGS, -200, WEST));
    occupy('2', '1');
    check('3');
    found('102', 7);
    search(crew, job, '103');
    crosswalk(crew, 'STR12', ring(CROSSWALKS[1]));
    part('BOC2', between(LINES.streetCurb, WEST, MID), { attrs: { Curb: 'Curb and gutter' }, note: 'South curb of Victorian Avenue, back of curb, along the planted strip.' });
    part('BOC3', between(LINES.laneCurb, WEST, MID), { attrs: { Curb: 'Vertical curb' }, note: 'North curb of the north bus lane, on the other side of the planted strip.' });
    part('BOC4', between(LINES.platformNorth, -200, MID), { attrs: { Curb: 'Vertical curb' }, note: 'Platform curb under the north canopy.' });
    for (const p of between(COLUMNS_NORTH, -200, MID)) located.push({ code: 'COL', p: crew.shot('COL', on(wobble(p)), { attrs: columnAttrs }) });
    things(thingsBetween(NORTH_THINGS, WEST, MID));
    occupy('3', '2');
    check('4');
    found('104', 6);
    found('105', 6);
    part('BOC2', between(LINES.streetCurb, MID, 200), { last: 'EL' });
    part('BOC3', between(LINES.laneCurb, MID, 200), { last: 'EL' });
    part('BOC4', between(LINES.platformNorth, MID, 200), { last: 'EL' });
    part('BOC5', LINES.bedStreetCurb, { attrs: { Curb: 'Curb and gutter' }, note: 'South curb of Victorian Avenue, back of curb, along the planted bed at the corner.', last: 'EL' });
    part('BOC6', between(ring(EAST_BED), 0, 58.5), { attrs: { Curb: 'Vertical curb' }, note: 'Curb of the bus lane round the planted bed at the corner and along 14th Street. Ramps down at the walk from the corner.' });
    for (const p of between(COLUMNS_NORTH, MID, 200)) located.push({ code: 'COL', p: crew.shot('COL', on(wobble(p)), { attrs: columnAttrs }) });
    job.wait(r.uniform(200, 400));
    part('OVH1', ring(NORTH_CANOPY), { attrs: canopyAttrs, note: 'North canopy, at its roof edge, by reflectorless shots to the fascia. Open below, on steel columns.', last: 'CL', reflectorless: true, sd: 0.02 });
    part('BLD1', ring(STATION.slice(0, 10)), { attrs: { Use: 'Public', Stories: 1, Material: 'Block' }, note: 'Station building, north side at the ground and into the court, by reflectorless shots. The rest is BLD2, from the other side.', last: 'EL', reflectorless: true, sd: 0.015 });
    things(thingsBetween(NORTH_THINGS, MID, EAST));
    occupy('4', '3');
    check('5');
    search(crew, job, '106');
    found('107', 12);
    found('108', 6);
    part('BOC6', between(ring(EAST_BED), 58.5, 200), { last: 'EL' });
    things(thingsBetween(NORTH_THINGS, EAST, 200));
    learnShift();
    job.wait(r.uniform(200, 400));
    job.note(`End of the day at 14th Street. Corners found today sit N ${signed(fieldShift.n / FT)}, E ${signed(fieldShift.e / FT)} ft from the coordinates of ${PM} divided by its factor, all within a few hundredths of one another except 108, which is in a slab that has been jacked up.`);
    job.wait(500);
    book.add(NORTH_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 10/21: the freeway side
  {
    const { job, crew, r, occupy, check, found, part, things } = station({
      name: 'STA 1021 TS',
      created: '2026-10-20T15:55:40',
      open: `${SOUTH_DAY}T07:31:45`,
      next: 4000,
      note: 'The south side: the corners on the Interstate 80 line and at the bulb of A Street, the fence along the freeway, both curbs of the south bus lane, the south canopy and its columns, the south and west sides of the station building, the two sheds and the stalls in the yard, and the lids, poles and signs. Then back to control point 1 for the corner beside the way in.',
      pressure: 868,
      temperature: 6,
    });
    const EAST = 18;
    const WEST = -32;
    occupy('5', '4');
    check('7');
    found('109', 14);
    part('FCL1', between(LINES.fence, EAST, 200), { attrs: { Top: 'Plain', Height: 6, Condition: 'Good', 'Shot at': 'Post' }, note: 'Chain link fence along the freeway, at its posts.' });
    part('BOC7', between(ring(SOUTH_CURB), EAST, 200), { attrs: { Curb: 'Vertical curb' }, note: 'South curb of the south bus lane, back of curb, at the planted strip.' });
    part('BLD2', ring(STATION.slice(9, 11)), { attrs: { Use: 'Public', Stories: 1, Material: 'Block' }, note: 'Station building, east, south and west sides at the ground, by reflectorless shots from three setups. Joins BLD1 at both ends.', reflectorless: true, sd: 0.015 });
    part('BOC8', between(LINES.platformSouth, EAST, 200), { attrs: { Curb: 'Vertical curb' }, note: 'Platform curb under the south canopy.' });
    for (const p of between(COLUMNS_SOUTH, EAST, 200)) located.push({ code: 'COL', p: crew.shot('COL', on(wobble(p)), { attrs: columnAttrs }) });
    things(thingsBetween(SOUTH_THINGS, EAST, 200));
    occupy('7', '5');
    check('6');
    part('FCL1', between(LINES.fence, WEST, EAST));
    part('BOC7', between(ring(SOUTH_CURB), WEST, EAST), { last: 'EL' });
    part('BOC8', between(LINES.platformSouth, WEST, EAST));
    for (const p of between(COLUMNS_SOUTH, WEST, EAST)) located.push({ code: 'COL', p: crew.shot('COL', on(wobble(p)), { attrs: columnAttrs }) });
    job.wait(r.uniform(200, 400));
    part('OVH2', ring(SOUTH_CANOPY.slice(4, 15)), { attrs: canopyAttrs, note: 'South canopy, at its roof edge, by reflectorless shots to the fascia. Open below, on steel columns. Its west end is from the next setup.', reflectorless: true, sd: 0.02 });
    part('BLD2', ring(STATION.slice(11, 19)), { reflectorless: true, sd: 0.015 });
    shed(crew, 'BLD4', ring([SHED_B[2], SHED_B[1], SHED_B[0]]));
    things(thingsBetween(SOUTH_THINGS, WEST, EAST));
    occupy('6', '7');
    check('1');
    found('110', 11);
    search(crew, job, '111');
    found('112', 7);
    part('FCL1', between(LINES.fence, -200, WEST), { last: 'EL' });
    part('BOC8', between(LINES.platformSouth, -200, WEST), { last: 'EL' });
    part('OVH2', ring([...SOUTH_CANOPY.slice(15), ...SOUTH_CANOPY.slice(0, 4)]), { last: 'CL', reflectorless: true, sd: 0.02 });
    part('BLD2', ring([...STATION.slice(19), STATION[0]]), { last: 'EL', reflectorless: true, sd: 0.015 });
    for (const p of between(COLUMNS_SOUTH, -200, WEST)) located.push({ code: 'COL', p: crew.shot('COL', on(wobble(p)), { attrs: columnAttrs }) });
    shed(crew, 'BLD3', ring([SHED_A[1], SHED_A[0], SHED_A[3]]));
    const stall = { Stripe: 'Parking stall', Color: 'White', Pattern: 'Solid', Width: '4 in' };
    STALLS.forEach(([a, b], i) => {
      crew.shot(`STR${i + 1} BL`, on(wobble(a)), { attrs: stall, quick: i > 0 });
      crew.shot(`STR${i + 1} EL`, on(wobble(b)), { attrs: stall, quick: true });
      drawn.set(`STR${i + 1}`, [a, b]);
    });
    located.push({ code: 'PKC', p: crew.shot('PKC', on(yard(6.7, 3.6)), { attrs: { Stalls: STALLS.length - 1, Stall: 'Standard' }, note: 'Four stalls in the yard, striped, none marked accessible. No other striped parking on the parcel: the rest of the pavement is bus lane.' }) });
    things(thingsBetween(SOUTH_THINGS, -200, WEST));
    occupy('1', '6');
    check('2');
    search(crew, job, '114');
    job.wait(r.uniform(200, 400));
    job.note('Field work for the survey done. Eleven corners found of the fifteen, and the quarter corner. Nothing found at 103, 106, 111 and 114. No sign of earth moving or building under way. No access to the freeway.');
    job.wait(500);
    book.add(SOUTH_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the office: the map fitted to the corners found
  const HELD = MONS.filter((m) => m.found && m.name !== '108');
  /** The turn and shift that put the figure of the map on the corners held, by least squares, with no change of scale. */
  const FIT = (() => {
    const from = HELD.map((m) => rec(FIG.corners[m.corner]));
    const to = HELD.map((m) => tie.get(m.name)! as Grid);
    const c = (list: Grid[]): Grid => ({ e: list.reduce((t, p) => t + p.e, 0) / list.length, n: list.reduce((t, p) => t + p.n, 0) / list.length });
    const [cf, ct] = [c(from), c(to)];
    let [cross, dot] = [0, 0];
    from.forEach((p, i) => {
      const [a, b] = [{ e: p.e - cf.e, n: p.n - cf.n }, { e: to[i].e - ct.e, n: to[i].n - ct.n }];
      cross += a.e * b.n - a.n * b.e;
      dot += a.e * b.e + a.n * b.n;
    });
    const turn = Math.atan2(cross, dot);
    return { cf, ct, turn };
  })();
  /** Where a place on the map is, by the fit. */
  const fit = (p: Grid): Grid => {
    const [a, cos, sin] = [{ e: p.e - FIT.cf.e, n: p.n - FIT.cf.n }, Math.cos(FIT.turn), Math.sin(FIT.turn)];
    return { e: FIT.ct.e + a.e * cos - a.n * sin, n: FIT.ct.n + a.e * sin + a.n * cos };
  };
  /** How far the fit turns a bearing, degrees clockwise. */
  const fitTurn = -FIT.turn / RAD;
  const corner = (k: number) => fit(rec(FIG.corners[k]));
  const fittedOutline = outline(0, 15).slice(0, -1).map((p) => fit(rec(p)));
  const acres = (ringOf: Grid[]) => (Math.abs(areaOf(ringOf)) / FT / FT / 43560) * F * F;
  const sqft = (ringOf: Grid[]) => (Math.abs(areaOf(ringOf)) / FT / FT) * F * F;
  const stationRing = [...drawn.get('BLD1')!, ...drawn.get('BLD2')!.slice(1, -1)];
  const fromLine = (line: Grid[], p: Grid) => project(line, p).o;
  const fittedNorth = outline(0, 4).map((p) => fit(rec(p)));
  const fittedFreeway = [8, 9, 10].map(corner);
  const fenceOff = drawn.get('FCL1')!.map((p) => -fromLine(fittedFreeway, p) / FT);
  /** How far north of the line the curb of Victorian Avenue is, feet: along the strip, and at the bed by the corner. */
  const curbOff = ['BOC2', 'BOC5'].map((code) => drawn.get(code)!.map((p) => -fromLine(fittedNorth, p) / FT));
  const siteShift = { e: fit(O).e - O.e, n: fit(O).n - O.n };
  const g = (a: Grid, b: Grid) => (dist(a, b) / FT) * F;
  const NEW = MONS.filter((m) => !m.found);
  {
    const spread = (name: string) => `${occupied.get(name)!.length} occupations, ${occupied.get(name)!.map((p) => usft(dist(p, gnss.get(name)!))).join(', ')} ft from their mean`;
    const looks = checks.map((c) => `    from ${c.from} to ${c.to}:  ${usft(dist(c.p, gnss.get(c.to)!))} ft`);
    const residual = (m: Mon) => {
      const [t, c] = [tie.get(m.name)! as Grid, corner(m.corner)];
      return `  ${m.name}  ${m.what.padEnd(58)} ${coords(t)}   ${usft(dist(t, c))} ft ${dist(t, c) > 0.004 ? bearing(Math.round(azimuth(c, t))).replace(/°00'00"/, '°') : ''}`;
    };
    const cityRow = ([name, street]: [string, string, Grid]) => {
      const [now, then] = [gnss.get(name)!, recGround(name === 'GPS2001' ? PRINTED.gps2001 : PRINTED.gps2064)];
      return `    ${name.replace('GPS', 'GPS ')}, ${street.padEnd(12)} today ${coords(now)}   map ${coords(then)}   N ${signed((now.n - then.n) / FT)}  E ${signed((now.e - then.e) / FT)}`;
    };
    const pair = (a: string, b: string, k1: number, k2: number) => {
      const [m, r] = [g(tie.get(a)!, tie.get(b)!), Math.hypot(FIG.corners[k1][0] - FIG.corners[k2][0], FIG.corners[k1][1] - FIG.corners[k2][1])];
      const [mb, rb] = [azimuth(tie.get(a)!, tie.get(b)!), Math.atan2(FIG.corners[k2][0] - FIG.corners[k1][0], FIG.corners[k2][1] - FIG.corners[k1][1]) / RAD];
      return `    ${a} to ${b}:  ${m.toFixed(2).padStart(7)} ft  ${bearing(mb).padEnd(15)}  map ${r.toFixed(2).padStart(7)} ft  ${bearing(wrap360(rb)).padEnd(15)}  ${signed(m - r)} ft  ${signed(angleDiff(mb, rb) * 3600, 0)}"`;
    };
    const qc = { feet: g(tie.get('120')!, tie.get('115')!), az: azimuth(tie.get('120')!, tie.get('115')!) };
    const count = (code: string) => located.filter((t) => t.code === code).length;
    const text = [
      'SPARKS TRANSIT STATION PARCEL: WHAT WAS FOUND, WHAT IS HELD, AND WHY',
      SIMULATED,
      '',
      wrap(`Coordinates are Nevada State Plane, West Zone, NAD 83 (2011) epoch 2010.00, US survey feet, as the network gave them on 10/15/2026. Bearings are grid bearings. Distances are on the ground by the factor of ${PM}: grid distance times ${F}. (This job's own factor at the site would be ${OWN_FACTOR.toFixed(7)}: over the longest line of the parcel the two differ by ${(Math.abs(OWN_FACTOR - F) * 455).toFixed(3)} ft. The map's is used so that distances compare with it directly.)`),
      '',
      'CONTROL',
      ...CONTROL.map(([n]) => `  ${n}   ${coords(gnss.get(n)!)}  elev ${usft(gnss.get(n)!.z)}   ${spread(n)}`),
      wrap(`The instrument was set on these and sighted another of them for a backsight. From each setup it looked at a third. How far each look was from the GNSS coordinates:`, '  '),
      ...looks,
      '',
      "THE MAP'S COORDINATES AGAINST TODAY'S",
      wrap(`${PM} prints ground coordinates on NAD 83/94 for two city control points. Both were found and occupied twice. Divided by the map's factor, against today's:`, '  '),
      ...CITY.map(cityRow),
      wrap(`The two agree with each other and with what the corners of the parcel show below: the same marks have coordinates about N ${signed(siteShift.n / FT)}, E ${signed(siteShift.e / FT)} ft different in today's frame. That is a difference between two realizations of the datum, not movement of the corners, and it does not touch the bearings.`, '  '),
      '',
      'CORNERS FOUND, with how far each is from its place by the fit below',
      ...MONS.filter((m) => m.found).map(residual),
      '',
      'THE FIT',
      wrap(`The figure of ${PM} closes within ${FIG.misclosure.toFixed(2)} ft and the corners found agree with it, so the record is held: the figure is laid on the ${HELD.length} corners held by least squares, turned and moved as one piece with no change of scale. It moves N ${signed(siteShift.n / FT)}, E ${signed(siteShift.e / FT)} ft at the middle of the site and turns ${dms(Math.abs(fitTurn))} ${fitTurn >= 0 ? 'clockwise' : 'counterclockwise'}. No corner held is more than ${Math.max(...HELD.map((m) => dist(tie.get(m.name)!, corner(m.corner)) / FT)).toFixed(2)} ft from its place by the fit, inside what a nail in concrete and this survey's own ties can show. Every bearing and distance of the map therefore stands as measured, and the drawing shows one set of figures, marked record and measured.`, '  '),
      wrap(`108 is not held. The nail is ${usft(dist(tie.get('108')!, corner(7)))} ft from its place by the fit, ${bearing(Math.round(azimuth(corner(7), tie.get('108')!))).replace(/°00'00"/, '°')}, in a slab of the way out that has been jacked up. It is shown as found, with that offset, and left alone.`, '  '),
      '  Between corners found, straight across, against the same from the map:',
      pair('102', '107', 1, 6),
      pair('101', '109', 0, 8),
      pair('104', '112', 3, 11),
      pair('113', '105', 12, 4),
      '',
      'SEARCHED FOR, NOT FOUND',
      ...NEW.map((m) => `  X${m.name}  ${m.what}`),
      wrap('Each was staked from the map before it was looked for. The strip at 103 has been dug over for irrigation, the walks at 106 and 114 are newer than the map, and 111 is in fill. Their places by the fit:', '  '),
      ...NEW.map((m) => `  ${m.name}  to be replaced   ${coords(corner(m.corner))}`),
      '',
      'THE QUARTER CORNER',
      wrap(`120, a brass disk in the plaza, at the quarter corner common to sections 5 and 8. ${PM} ties it to corner 115: ${printed(QC_TIE)} ${QC_FEET.toFixed(2)} ft. Measured: ${bearing(qc.az)} ${qc.feet.toFixed(2)} ft. The section line through it crosses the parcel: the map has it N 88°40'57" W, 2607.58 ft, to the section corner to the east and S 88°55'09" W, 2616.58 ft, to the one to the west, neither of which was visited.`, '  '),
      `  120  ${coords(tie.get('120')!)}`,
      '',
      'THE PARCEL',
      `  Area by the fit: ${sqft(fittedOutline).toFixed(0)} sq ft, ${acres(fittedOutline).toFixed(3)} acres. ${PM}: ${ACRES} acres.`,
      wrap('Bounded by Victorian Avenue and 14th Street, both public, on the north and east; by Interstate 80 on the south; by the bulb at the end of A Street, public, and by Parcel 1 of the same map on the west. The parcel is at the corner of Victorian Avenue and 14th Street, and buses reach it from both.', '  '),
      '',
      'WHAT IS ON IT',
      `  Station building, one story, block:   ${sqft(stationRing).toFixed(0)} sq ft at the ground, ${stationRing.length} corners`,
      `  North canopy, open, on ${count('COL') - COLUMNS_SOUTH.length} columns:    ${sqft(drawn.get('OVH1')!).toFixed(0)} sq ft under its roof edge`,
      `  South canopy, open, on ${COLUMNS_SOUTH.length} columns:   ${sqft(drawn.get('OVH2')!).toFixed(0)} sq ft under its roof edge`,
      `  Two metal sheds by the yard:          ${sqft(drawn.get('BLD3')!).toFixed(0)} and ${sqft(drawn.get('BLD4')!).toFixed(0)} sq ft`,
      wrap(`Parking: ${STALLS.length - 1} striped stalls in the yard at the south-west, none marked accessible. The rest of the pavement is bus lane and platform.`, '  '),
      wrap(`Along Interstate 80 a chain link fence, 6 ft, runs ${Math.min(...fenceOff).toFixed(1)} to ${Math.max(...fenceOff).toFixed(1)} ft south of the line at the ${fenceOff.length} posts tied: outside the parcel all the way.`, '  '),
      wrap(`Along Victorian Avenue the back of the street curb is north of the line: ${Math.min(...curbOff[0]).toFixed(1)} to ${Math.max(...curbOff[0]).toFixed(1)} ft along the planted strip, and ${Math.max(...curbOff[1]).toFixed(1)} ft at the bed by the corner. There is no walk on this side of the street between the bus entrance and the corner.`, '  '),
      wrap(`Utilities, by what can be seen and nothing else: ${count('SMH')} sewer manholes, ${count('DMH')} storm drain manholes, ${count('INL')} inlets, ${count('WV')} water valves, ${count('FH')} fire hydrants, ${count('TRF')} pad transformer, ${count('PBX')} pull boxes and ${count('LUM')} light poles. No lid was opened, nothing was marked out by the utilities, and no plans were had. The sewer manholes along the freeway are inside the sewer easement of the map.`, '  '),
      wrap('No sign of earth moving, building or street work under way. No building or canopy on the parcel reaches a line of it.', '  '),
      '',
      'FLOOD ZONE',
      wrap('Zone X, area of minimal flood hazard, by scaling from FEMA Flood Insurance Rate Map panel 32031C3045G, effective March 16, 2009.', '  '),
      '',
    ];
    book.add(OFFICE_DAY, 'STA FOUND AND HELD.txt', crlf(text));
  }

  // ============================================================ 11/3: the four corners replaced
  const stored = new Map<string, StoredPoint>();
  const second = new Map<string, StoredPoint>();
  {
    /** Where a mark really ends up when it is staked: the setup carries what its station and backsight are off by. */
    const staked = (stationName: string, backsight: string, want: Grid): Grid => {
      const [s, b] = [held.get(stationName)!, held.get(backsight)!];
      const [ts, tb] = [marks.get(stationName)!, marks.get(backsight)!];
      return polar(ts, azimuth(s, want) - (azimuth(s, b) - azimuth(ts, tb)), dist(s, want));
    };
    const { job, crew, r, occupy, check } = station({
      name: 'STA 1103 TS',
      created: '2026-11-02T16:08:20',
      open: `${SET_DAY}T08:02:30`,
      next: 5000,
      note: `Replacing the four corners not found, at their places by the fit of 10/28: ${NEW.map((m) => m.name).join(', ')}. A 5/8 in. rebar with a plastic cap where there is ground, a nail and a 1 1/2 in. brass washer where there is concrete. Rod down to 2.00 ft for setting. Each gets a second tie from another setup.`,
      pressure: 862,
      temperature: 4,
    });
    const low: Target = { ...rod, height: ft(2) };
    const walk = (to: Grid) => {
      job.wait(dist(crew.position ?? to, to) / 1.0 + r.uniform(20, 50));
      crew.standAt(to);
    };
    const set = (name: string, from: string, backsight: string) => {
      const m = mon(name);
      const want = corner(m.corner);
      // Stake it, drill or drive, check it.
      marks.set(name, on(staked(from, backsight, near(want, 0.002))));
      walk(marks.get(name)!);
      job.wait(r.uniform(600, 1000));
      stored.set(name, job.ts({ name, code: 'SET', pos: marks.get(name)!, target: low, design: { name: `C${name}`, code: 'CALC', pos: on(want), noElevation: true }, attrs: newAttrs(m), note: `Replaces the monument of ${PM}, not found on ${name === '111' || name === '114' ? '10/21' : '10/20'}.` }));
    };
    const again = (name: string) => {
      walk(marks.get(name)!);
      job.wait(r.uniform(50, 120));
      second.set(name, job.ts({ name, code: 'SET', pos: marks.get(name)!, target: low, classification: 'Check' }));
    };
    occupy('2', '1');
    check('3');
    set('103', '2', '1');
    set('114', '2', '1');
    occupy('1', '2');
    again('114');
    occupy('3', '2');
    again('103');
    check('4');
    occupy('4', '3');
    set('106', '4', '3');
    occupy('3', '4');
    again('106');
    job.wait(r.uniform(500, 800));
    occupy('6', '7');
    check('1');
    set('111', '6', '7');
    occupy('7', '6');
    again('111');
    const worst = Math.max(...[...second].map(([name, p]) => dist(p, stored.get(name)!)));
    job.wait(r.uniform(200, 400));
    job.note(`Two rebar and two nails set. Second ties agree with the first within ${usft(worst)} ft. The control stays in the ground.`);
    job.wait(500);
    book.add(SET_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the drawing
  const draw = () => {
    const dxf = new Dxf().layer('BOUNDARY', 7).layer('SECTION', 6, 'PHANTOM').layer('EASEMENT', 30, 'DASHED').layer('BUILDING', 4).layer('CANOPY', 4, 'DASHED').layer('CURB', 8).layer('FENCE', 3).layer('STRIPE', 8).layer('SITE', 8).layer('UTILITY', 5).layer('MON-FOUND', 1).layer('MON-SET', 5).layer('CONTROL', 4).layer('TEXT', 7).layer('TEXT-SMALL', 7).layer('NOTE', 2);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const cad = (az: number) => wrap360(90 - az);
    const upright = (az: number) => {
      const a = cad(az);
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    const mid = (a: Grid, b: Grid): Grid => ({ n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 });
    type Side = 'E' | 'W' | 'N' | 'S' | 'NE' | 'NW' | 'SE' | 'SW';
    const tag = (p: Grid, text: string, side: Side, height = 2.6) => {
      const [x, y] = xy(p);
      const wide = text.length * height * 0.62;
      const place: Record<Side, Xy> = { E: [x + 4, y - height / 2], W: [x - 4 - wide, y - height / 2], N: [x - wide / 2, y + 4], S: [x - wide / 2, y - 4 - height], NE: [x + 3, y + 3], NW: [x - 3 - wide, y + 3], SE: [x + 3, y - 3 - height], SW: [x - 3 - wide, y - 3 - height] };
      dxf.text('TEXT-SMALL', place[side], height, text);
    };
    dxf.polyline('BOUNDARY', fittedOutline.map(xy), true);
    // Each course gets its tag at its middle, inside the parcel.
    const inward = (k: number) => {
      const [a, b] = [fit(rec(FIG.legs[k].at(0.45))), fit(rec(FIG.legs[k].at(0.55)))];
      return { p: polar(mid(a, b), azimuth(a, b) + 90, G(7)), az: azimuth(a, b) };
    };
    COURSES.forEach((c, k) => {
      const { p, az } = inward(k);
      dxf.text('TEXT', xy(p), 3.4, c.tag, upright(az), 1);
    });
    // The section line through the quarter corner, and the tie to 115.
    const q = tie.get('120')! as Grid;
    dxf.line('SECTION', xy(polar(q, B(['S', 88, 40, 57, 'E']) + fitTurn, G(330))), xy(q)).line('SECTION', xy(q), xy(polar(q, B(['S', 88, 55, 9, 'W']) + fitTurn, G(150))));
    dxf.line('SECTION', xy(q), xy(corner(14)));
    dxf.text('TEXT-SMALL', xy(polar(q, 95, G(120))), 2.6, 'SECTION LINE (R)', upright(91.3), 1);
    // The easements of the map, in outline: the strip along the freeway and the band along Parcel 1.
    const stripSouth = [corner(8), polar(corner(8), azimuth(corner(8), corner(9)), G(292.15))];
    const strip = [stripSouth[0], ...offset(stripSouth, G(20)), stripSouth[1]];
    dxf.polyline('EASEMENT', strip.map(xy), true);
    dxf.text('TEXT-SMALL', xy(polar(mid(strip[0], strip[3]), 0, G(8))), 2.4, "20' SANITARY SEWER EASEMENT (R), IN OUTLINE", upright(azimuth(corner(9), corner(8))), 1);
    const westBand = outline(12, 14).map((p) => fit(rec(p)));
    dxf.polyline('EASEMENT', offset(westBand, G(10)).map(xy));
    dxf.text('TEXT-SMALL', xy(polar(along(westBand, lengthOf(westBand) * 0.5).p, 100, G(16))), 2.4, 'PUBLIC UTILITY EASEMENT (R), IN OUTLINE', 80, 0);
    // What was located.
    dxf.polyline('BUILDING', stationRing.map(xy), true);
    for (const code of ['BLD3', 'BLD4']) dxf.polyline('BUILDING', drawn.get(code)!.map(xy), true);
    for (const code of ['OVH1', 'OVH2']) dxf.polyline('CANOPY', drawn.get(code)!.map(xy), true);
    for (const code of ['BOC1', 'BOC2', 'BOC3', 'BOC4', 'BOC5', 'BOC6', 'BOC7', 'BOC8', 'SW1']) dxf.polyline('CURB', drawn.get(code)!.map(xy));
    dxf.polyline('FENCE', drawn.get('FCL1')!.map(xy));
    for (const [code, line] of drawn) if (code.startsWith('STR')) dxf.polyline('STRIPE', line.map(xy), line.length > 2);
    const SHORT: Record<string, string> = { SMH: 'SSMH', DMH: 'SDMH', INL: 'INLET', WV: 'WV', FH: 'FH', TRF: 'TRANS', PBX: 'PB', LUM: 'LIGHT', SGN: 'SIGN' };
    for (const t of located) {
      const [x, y] = xy(t.p);
      if (t.code === 'COL') dxf.circle('CANOPY', [x, y], 0.6);
      else if (t.code === 'TRD') dxf.circle('SITE', [x, y], 3);
      else if (t.code === 'PKC') dxf.text('TEXT-SMALL', [x, y], 2.4, `${STALLS.length - 1} STALLS`, upright(yardAz), 1);
      else {
        dxf.circle('UTILITY', [x, y], 1.1);
        dxf.text('UTILITY', [x + 4, y + 2.6], 1.8, SHORT[t.code] ?? t.code);
      }
    }
    dxf.text('TEXT', xy(at(-12, -17)), 4, 'STATION BUILDING', 0, 1).text('TEXT-SMALL', xy(at(-12, -19.2)), 2.6, `ONE STORY, BLOCK, ${sqft(stationRing).toFixed(0)} SQ FT`, 0, 1);
    dxf.text('TEXT-SMALL', xy(at(14, -6.4)), 2.6, 'CANOPY, OPEN', -8, 1).text('TEXT-SMALL', xy(at(12, -34.6)), 2.6, 'CANOPY, OPEN', 1, 1);
    dxf.text('TEXT', xy(at(-12, 34)), 5, 'VICTORIAN AVENUE', upright(B(['S', 58, 23, 52, 'E'])), 1);
    dxf.text('TEXT', xy(at(92, -22)), 5, '14TH STREET', 100, 1);
    dxf.text('TEXT', xy(at(10, -58)), 5, 'INTERSTATE 80', upright(B(['S', 88, 40, 57, 'E'])), 1);
    dxf.text('TEXT-SMALL', xy(at(-97, -18)), 2.8, 'A STREET', 0, 1).text('TEXT-SMALL', xy(at(-96, 30)), 2.8, 'PARCEL 1', 0, 1);
    dxf.text('TEXT', xy(at(34, -15.5)), 4.4, `PARCEL 2   ${acres(fittedOutline).toFixed(2)} AC.`, 0, 1);
    // Monuments.
    const SIDES: Record<string, Side> = { '101': 'NW', '102': 'NE', '103': 'NE', '104': 'N', '105': 'N', '106': 'E', '107': 'E', '108': 'E', '109': 'SE', '110': 'S', '111': 'SW', '112': 'S', '113': 'W', '114': 'W', '115': 'W' };
    for (const m of MONS) {
      if (m.found) {
        const p = tie.get(m.name)! as Grid;
        dxf.circle('MON-FOUND', xy(p), 1.6).circle('MON-FOUND', xy(p), 0.5);
        tag(p, `${m.name} FD ${m.tag ? 'NAIL & TAG' : '5/8" REBAR & CAP'}${m.name === '108' ? `, ${usft(dist(p, corner(7)))}' OFF, NOT HELD` : ''}`, SIDES[m.name]);
      } else {
        const p = stored.get(m.name)! as Grid;
        dxf.circle('MON-SET', xy(p), 1.6).circle('MON-SET', xy(p), 1);
        tag(p, `${m.name} SET ${m.tag ? 'NAIL & WASHER' : '5/8" REBAR & CAP'}`, SIDES[m.name]);
      }
    }
    dxf.circle('MON-FOUND', xy(q), 2.2).circle('MON-FOUND', xy(q), 0.5);
    tag(q, '120 FD 3" BRASS DISK, 1/4 COR. S5/S8', 'SW');
    for (const [n] of CONTROL) {
      const [x, y] = xy(held.get(n)!);
      dxf.polyline('CONTROL', [[x, y + 2.2], [x - 1.9, y - 1.1], [x + 1.9, y - 1.1]], true);
      dxf.text('TEXT-SMALL', [x + 4.4, y + 2.4], 2.2, `CP ${n}`);
    }
    const table = COURSES.map((c) => ('line' in c ? `${c.tag}  ${printed(c.line)}  ${c.length.toFixed(2)}'` : `${c.tag}  R=${c.radius.toFixed(2)}'  D=${printedDelta(c.delta)}  L=${c.length.toFixed(2)}'`));
    const notes = [
      'ALTA/NSPS LAND TITLE SURVEY (MADE UP) OF PARCEL 2 OF PARCEL MAP 4728, SPARKS, WASHOE COUNTY, NEVADA',
      SIMULATED.toUpperCase(),
      'NO SUCH SURVEY WAS MADE OR ORDERED. NO MONUMENT WAS SET. NOTHING HERE SAYS WHERE ANY REAL LINE OR IMPROVEMENT IS.',
      '',
      `BASIS OF BEARINGS: NEVADA STATE PLANE, WEST ZONE, NAD 83 (2011) EPOCH 2010.00, BY GNSS ON CP 1 TO CP 7. THE BEARINGS OF (R) ARE ${dms(Math.abs(fitTurn))} ${fitTurn >= 0 ? 'COUNTERCLOCKWISE' : 'CLOCKWISE'} OF THESE.`,
      `DISTANCES ARE GROUND, US SURVEY FEET: GRID x ${F}, THE FACTOR OF (R). (R) IS PARCEL MAP 4728, FILE NO. 3505893.`,
      `THE FIGURE OF (R) IS HELD, FITTED TO ${HELD.length} CORNERS FOUND: RECORD AND MEASURED ARE THE SAME, AS TABLED.`,
      ...table.map((row) => `   ${row}`),
      `AREA: ${sqft(fittedOutline).toFixed(0)} SQ FT, ${acres(fittedOutline).toFixed(2)} ACRES. ADDRESS: 1421 VICTORIAN AVENUE. PARKING: ${STALLS.length - 1} STALLS, NONE ACCESSIBLE.`,
      'FLOOD ZONE X, MINIMAL HAZARD, BY SCALING FROM FEMA PANEL 32031C3045G, EFFECTIVE MARCH 16, 2009.',
      'EASEMENTS ARE THOSE (R) ITSELF GRANTS, DRAWN IN OUTLINE: SEE SHEET 3 OF (R) FOR THEIR COURSES. NO TITLE COMMITMENT WAS USED.',
      'UTILITIES ARE SHOWN BY WHAT CAN BE SEEN AT THE SURFACE ONLY. NO ACCESS TO INTERSTATE 80.',
      'RING AND DOT: FOUND AS NOTED. TWO RINGS: SET, 5/8 IN. REBAR AND CAP OR NAIL AND 1 1/2 IN. BRASS WASHER. TRIANGLE: CONTROL POINT.',
      'FIELD WORK: OCTOBER 15, 20 AND 21 AND NOVEMBER 3, 2026. THE SURVEYOR, THE CLIENT AND THE LICENSE NUMBER ARE LEFT OUT.',
    ];
    const start = xy(at(-100, -68));
    for (const [i, text] of notes.entries()) if (text) dxf.text('NOTE', [start[0], start[1] - i * 7.4], i === 0 ? 6 : 3.8, text);
    return dxf.toString();
  };
  {
    const text = [
      'SPARKS TRANSIT STATION PARCEL: WHAT WAS SET ON 11/3/2026',
      SIMULATED,
      '',
      wrap(`103 and 111 are 5/8 in. rebar with plastic caps, driven flush. 106 and 114 are nails with 1 1/2 in. brass washers, in the concrete. Each was staked from a control point at its place by the fit in STA FOUND AND HELD.txt. "Off" is how far the finished monument is from that place. "Again" is how far a second tie, from another setup, is from the first. The license number that would be on them is left out on purpose.`),
      '',
      `  ${'pt'.padEnd(5)}${'what'.padEnd(60)}${'north'.padEnd(13)}${'east'.padEnd(12)}off   again`,
      ...NEW.map((m) => `  ${m.name.padEnd(5)}${m.what.padEnd(60)}${(stored.get(m.name)!.n / FT).toFixed(2).padEnd(13)}${(stored.get(m.name)!.e / FT).toFixed(2).padEnd(12)}${usft(dist(stored.get(m.name)!, corner(m.corner)))}  ${usft(dist(second.get(m.name)!, stored.get(m.name)!))}`),
      '',
      wrap(`With these the parcel has a monument at every corner but one: 108, on 14th Street, is the nail in the slab that was jacked up, ${usft(dist(tie.get('108')!, corner(7)))} ft from its corner. It was left as found.`),
      '',
      wrap(`The drawing, ${DRAWING}, shows the parcel as fitted, the corners found and set, the easements of the map in outline, and what was located on the ground.`),
      '',
    ];
    book.add(FINAL_DAY, 'STA SET 1103.txt', crlf(text));
    book.add(FINAL_DAY, DRAWING, draw());
  }

  return book;
}
