// Five old lots between Quail Hollow Road and the ridge behind it, near
// Felton in Santa Cruz County, California: today two county parcels with
// county or state land on every side. The book is a record of survey
// that was never made. A made-up crew retraces the lots in September 2026
// from the two old maps that show them, finds some of the old pipes and not
// others, puts the center line of the road of 1912 back from what is left,
// and sets five new pipes.
//
// The two maps are real and public, and the book points to the county's own
// copies: the record of survey in Volume 29 of Maps at page 4 (1948), and
// the unrecorded map A80-164 (1952) in the County Surveyor's files. Every
// bearing, distance and monument of record below was read off them. The
// owners and the surveyor they name are left out on purpose.
//
// Everything else is made up: which pipes are still in the ground, the oak,
// the crew, its days, equipment and control, every measurement, what the
// surveyor holds and why, and the drawing. The lots are placed on the ground
// from the county's public parcel map and an aerial photo, neither of which
// is a survey, so the book says nothing about where any real line is. No
// record of survey like it is filed and no monument was set.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, angleDiff, azimuth, bearing, combinedScale, dist, dms, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { along, areaOf, lengthOf, offset, project, side, spline } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const RS_COPY = 'https://sczftp.co.santa-cruz.ca.us/public/folder/5etncsud4kkl6exxtlr6ca/Record%20of%20Surveys/VOL029/029m04.pdf';
const UM_COPY = 'https://sczftp.co.santa-cruz.ca.us/public/folder/gpzufog-ne-mchxpjucuha/Unrecorded%20Maps/A80/A80-164.pdf';
/** How the two maps are cited. */
const RS = '29 M 4';
const UM = 'A80-164';

type Quadrant = ['N' | 'S', number, number, 'E' | 'W'];
/** A bearing as a map prints it, as an azimuth on the map's own basis. */
const B = ([ns, d, m, ew]: Quadrant): number => {
  const a = d + m / 60;
  return ns === 'N' ? (ew === 'E' ? a : 360 - a) : ew === 'E' ? 180 - a : 180 + a;
};
const printed = ([ns, d, m, ew]: Quadrant) => `${ns} ${d}°${String(m).padStart(2, '0')}' ${ew}`;

// ---------------------------------------------------------------- the figures of the two maps
/** The back line of the lots, from the south corner. */
const BACK: Quadrant = ['N', 36, 0, 'W'];
/** The lot lines, from the back line to the center line of the road. */
const SIDE: Quadrant = ['N', 54, 0, 'E'];
/** The north-west line of the lots. A80-164 letters it N 51°28' W: the line runs north-east. */
const NW_LINE: Quadrant = ['N', 51, 28, 'E'];
/** The center line of the road as the viewers laid it out in 1912: from the hub to the spike, the bearing 29 M 4 rests on. */
const CL_SPIKE: Quadrant = ['N', 21, 15, 'W'];
/** The same center line going the other way from the hub. */
const CL_SOUTH: Quadrant = ['S', 56, 11, 'E'];
/** And past the spike. */
const CL_NORTH: Quadrant = ['N', 39, 28, 'W'];
/** The widths of the five lots along the back line, from the south corner. */
const WIDTHS = [110.0, 114.95, 105.0, 103.0, 80.0];
const SE_LENGTH = 444.8;
const NW_LENGTH = 490.16;
const HUB_TO_SPIKE = 391.0;
/** Along the center line: from the hub to the first lot line, and from there to the south-east line. */
const HUB_TO_LOT_LINE = 39.64;
const LOT_LINE_TO_SE = 117.2;
/** The lot of 0.358 acre that A80-164 sets four pipes for. */
const SMALL = { west: 163.33, westToRoad: 142.65, east: 131.02, eastToRoad: 110.34, back: 122.71, front: 126.9, pastLotLine: 17.0, road: 20.68, acres: 0.358 };
/** The tie 29 M 4 gives from the hub to its witness tree. */
const OAK: Quadrant = ['S', 63, 32, 'W'];
const OAK_FEET = 18.6;

/** A place on the maps, in feet east and north of the south corner of the lots, on the maps' own bearings. */
type P = [number, number];
const go = (p: P, az: number, d: number): P => [p[0] + d * Math.sin(az * RAD), p[1] + d * Math.cos(az * RAD)];
const cross = (a: P, azA: number, b: P, azB: number): P => {
  const [da, db] = [
    [Math.sin(azA * RAD), Math.cos(azA * RAD)],
    [Math.sin(azB * RAD), Math.cos(azB * RAD)],
  ];
  const t = ((b[0] - a[0]) * db[1] - (b[1] - a[1]) * db[0]) / (da[0] * db[1] - da[1] * db[0]);
  return [a[0] + t * da[0], a[1] + t * da[1]];
};
const far = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The figure of A80-164, worked out from its own bearings and distances. It closes on itself within 0.03 ft. */
const REC = (() => {
  const back: P[] = [[0, 0]];
  let run = 0;
  for (const w of WIDTHS) back.push(go(back[0], B(BACK), (run += w)));
  const x0 = go(back[0], B(SIDE), SE_LENGTH);
  const x1 = go(x0, B(CL_SOUTH) + 180, LOT_LINE_TO_SE);
  const hub = go(x1, B(CL_SOUTH) + 180, HUB_TO_LOT_LINE);
  const spike = go(hub, B(CL_SPIKE), HUB_TO_SPIKE);
  const c5 = go(back[5], B(NW_LINE), NW_LENGTH);
  const x4 = cross(back[4], B(SIDE), hub, B(CL_SPIKE));
  const xw = go(x4, B(CL_SPIKE), SMALL.pastLotLine);
  const xe = go(xw, B(CL_SPIKE) + 180, SMALL.front);
  return {
    back,
    x0,
    x1,
    hub,
    spike,
    c5,
    x4,
    xw,
    xe,
    smallWestRoad: go(xw, B(SIDE) + 180, SMALL.road),
    smallWestBack: go(xw, B(SIDE) + 180, SMALL.west),
    smallEastRoad: go(xe, B(SIDE) + 180, SMALL.road),
    smallEastBack: go(xe, B(SIDE) + 180, SMALL.east),
    oak: go(hub, B(OAK), OAK_FEET),
  };
})();
/** From the east line of the small lot to the hub, along the center line: not printed on either map, but fixed by their figures. */
const SMALL_TO_HUB = far(REC.xe, REC.hub);
/** How far past the spike the north-west line meets the center line. */
const PAST_SPIKE = far(REC.spike, REC.c5);

/** The license number of whoever sets a monument goes on it. A made-up one would be a real person's, so there is none. */
const NO_LS = 'LS no. left out here';

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('ca-quail-hollow-lots');
  const site = await Site.open({ zone, lat: 37.0807887, lon: -122.0637917, halfN: 240, halfE: 220, seed: 'qh', pixel: 1 });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const ellipsoidal = (p: Grid3) => p.z + site.geoidN(site.toWgs(p).lat, site.toWgs(p).lon);

  // The places picked from the aerial photo are in meters east and north of this point.
  const O: Grid = { e: 6105500 * FT, n: 1855700 * FT };
  const at = (e: number, n: number): Grid => ({ e: O.e + e, n: O.n + n });
  /** Ground feet to meters on the grid: the lots are 500 to 620 ft above the sea. */
  const FACTOR = combinedScale(zone, O.n, O.e, ellipsoidal(on(O)));
  const G = (feet: number) => feet * FT * FACTOR;
  /** Meters on the grid as feet on the ground. */
  const gft = (m: number, places = 2) => (m / FT / FACTOR).toFixed(places);

  // Where the county's parcel map and the pavement on the aerial photo put the
  // south corner of the lots, and how far the maps' bearings are turned from the grid.
  const SOUTH_CORNER: Grid = { e: 6105634.53 * FT, n: 1855126.54 * FT };
  const TURN = 0.7433;
  /** Where a place on the maps would be if the old surveys had no error in them. */
  const ideal = (p: P): Grid => polar(SOUTH_CORNER, Math.atan2(p[0], p[1]) / RAD + TURN, G(Math.hypot(p[0], p[1])));

  // ---------------------------------------------------------------- where the marks really are
  const where = rng.fork('where');
  const near = (p: Grid, sd: number): Grid => ({ n: p.n + where.normal(0, sd), e: p.e + where.normal(0, sd) });
  const trueHub = ideal(REC.hub);
  // The pipes of the lots are older than both maps, from a survey that hung off the hub with a
  // chain a little short and an angle a few minutes out. The pipes of 1952 are closer work.
  const OLD_TURN = 0.047;
  const OLD_SCALE = 0.99957;
  const old = (p: P): Grid => polar(trueHub, azimuth(trueHub, ideal(p)) + OLD_TURN, dist(trueHub, ideal(p)) * OLD_SCALE);
  const marks = new Map<string, Grid3>();
  marks.set('100', on(near(old(REC.back[0]), 0.02), 0.3 * FT));
  marks.set('102', on(near(old(REC.back[2]), 0.02), -0.4 * FT));
  marks.set('103', on(near(old(REC.back[3]), 0.02), 0));
  marks.set('105', on(near(old(REC.back[5]), 0.02), -0.5 * FT));
  // The pipe on the south-east line at the road, about 30 ft short of the center line. Neither map gives the distance.
  marks.set('110', on(near(polar(old(REC.x0), azimuth(old(REC.x0), old(REC.back[0])), G(30.4)), 0.012), 0.1 * FT));
  marks.set('121', on(near(ideal(REC.smallWestRoad), 0.01), 0.2 * FT));
  marks.set('122', on(near(ideal(REC.smallWestBack), 0.01), 0.1 * FT));
  marks.set('123', on(near(ideal(REC.smallEastBack), 0.01), 0));
  // The oak was 12 in. through when it was blazed. At 28 in. its face is 0.66 ft nearer the hub.
  const OAK_NOW = OAK_FEET - 0.66;
  marks.set('132', on(near(polar(trueHub, B(OAK) + TURN, G(OAK_NOW)), 0.03)));
  // The spike is still under the edge of the pavement.
  const trueSpike = near(ideal(REC.spike), 0.012);

  // Control, each with how much of its sky the trees take: four points in the meadow across the road, three in the open chaparral on the ridge.
  const CONTROL: [string, Grid, number][] = [
    ['1', at(58, -160), 0.1],
    ['2', at(10.5, -127), 0.12],
    ['3', at(-22, -100), 0.22],
    ['4', at(144, 8), 0.08],
    ['5', at(95, 58), 0.12],
    ['6', at(119, -52), 0.25],
    ['7', at(148, -72), 0.3],
  ];
  for (const [name, p] of CONTROL) marks.set(name, on(p, 0.01));
  const isControl = (name: string) => CONTROL.some((c) => c[0] === name);
  const cpAttrs = (name: string): Attrs => ({ Mark: 'Rebar and cap', Stamping: `CP ${name}`, 'Set in': 'Ground', Condition: 'Good' });
  // The south-west edge of the pavement, picked from the aerial photo, from north to south.
  const EDGE = spline(
    [
      [62.9, 60],
      [65.3, 50],
      [68.7, 40],
      [71.7, 30],
      [75, 20],
      [78.9, 10],
      [82.8, 0],
      [86.9, -10],
      [91.2, -20],
      [96.6, -30],
      [101.2, -40],
      [106.5, -50],
      [114.5, -60],
      [124.6, -70],
      [135, -80],
      [145.8, -90],
      [157, -100],
    ].map(([e, n]) => at(e, n)),
    2,
  );
  /** A place for a nail: a hand's width inside the edge of the pavement, this far north of the origin. */
  const nail = (north: number): Grid => {
    const i = EDGE.findIndex((p, k) => k > 0 && p.n <= O.n + north && EDGE[k - 1].n >= O.n + north);
    const [a, b] = [EDGE[i - 1], EDGE[i]];
    const t = (a.n - (O.n + north)) / (a.n - b.n);
    return side({ n: a.n + (b.n - a.n) * t, e: a.e + (b.e - a.e) * t }, azimuth(a, b), -0.25);
  };
  // The traverse: nails in the edge of the pavement along the road, hubs in the woods and on the ridge.
  const HUBS: [string, Grid, 'Mag nail' | 'Hub and tack', string][] = [
    ['12', nail(50), 'Mag nail', 'In the edge of the pavement near where the north-west line of the lots meets the road.'],
    ['13', nail(17.5), 'Mag nail', 'In the edge of the pavement at the west side of the small lot.'],
    ['14', at(52, -20), 'Hub and tack', 'In the woods inside the small lot, to see its two back corners.'],
    ['15', nail(-14), 'Mag nail', 'In the edge of the pavement at the east side of the small lot.'],
    ['16', at(108.3, -66.4), 'Hub and tack', 'On the old road bench in the woods, where the pavement leaves the line of 1912.'],
    ['17', nail(-86), 'Mag nail', 'In the edge of the pavement, short of the south-east line of the lots.'],
    ['21', at(95.1, -133.5), 'Hub and tack', 'Half way up the south-east line, at the top of the woods.'],
    ['20', at(45.5, -168.5), 'Hub and tack', 'In the chaparral by the south corner.'],
    ['19', at(7.9, -115), 'Hub and tack', 'On the ridge, in the open.'],
    ['10', at(-20.5, -76.6), 'Hub and tack', 'At the edge of the pines, between two lot corners.'],
    ['11', at(8, -6.5), 'Hub and tack', 'In the woods beside the north-west line, half way down to the road.'],
  ];
  for (const [name, p, mark] of HUBS) marks.set(name, on(p, mark === 'Mag nail' ? 0 : 0.03));
  const hubAttrs = (name: string): Attrs => ({ Mark: HUBS.find((h) => h[0] === name)![2] });

  const book = new Book({
    key: 'ca-quail-hollow-lots',
    name: 'Quail Hollow Road: a made-up record of survey that follows two old maps',
    blurb: 'Five old lots on a county road in the Santa Cruz Mountains, retraced from maps of 1948 and 1952: GNSS control, a total station traverse through woods and chaparral, old pipes found and lost, the road of 1912 put back from three pipes and a blazed oak, and five new pipes set.',
    about:
      `A record of survey that was never made, of land that is real. Five old lots lie between Quail Hollow Road and the ridge behind it, near Felton in Santa Cruz County: today two county parcels (Assessor's parcels 073-011-03 and 073-011-07) with county park, other county land or state land on every side. Two old maps show them. A record of survey of 1948, in Volume 29 of Maps at page 4, found a spike and a hub in the center line of the road as it was laid out in 1912, 391.00 ft apart, and rests its bearings on them. A map of 1952 in the County Surveyor's files, A80-164, shows the lots, five half-inch pipes found along their back line, and four pipes set for a small lot of 0.358 acre.\n\n` +
      'In this simulation a crew retraces the lots in September 2026. A day with a network rover sets seven control points and finds three of the old pipes on the ridge. Two days with a total station run a traverse along the road and round the lots, through the woods and the chaparral. Most of the old pipes are found again and some are not, and neither the spike nor the hub can be had: the road was rebuilt in 1938, and where the old line bends its pavement lies to one side of it. So the center line is put back from three pipes of 1952, and proved against the oak that the map of 1948 used as a witness to the hub. The lot lines are then run from the old pipes to that center line, and a last day sets five new pipes.\n\n' +
      `The two maps are real and public, and the county keeps them at ${RS_COPY} and ${UM_COPY}. Every bearing, distance and monument of record here was read off them. The owners and the surveyor they name are left out. Everything the crew does and finds is made up: which pipes are still in the ground, the oak, every measurement, what is held and why, and the drawing. The lots are placed on the ground from the county's public parcel map and an aerial photo, which are not surveys. No record of survey like this is filed, no monument was set, and nothing here says where any real line is.`,
    kind: 'Record of survey',
    state: 'California',
    place: 'Felton, Quail Hollow Road',
    zone,
    sources: [
      'Record of survey, 29 Maps 4, Santa Cruz County Records (1948): the center line of the road of 1912, its spike, hub and witness oak, and the outline of the lots',
      'Unrecorded map A80-164, Santa Cruz County Surveyor (1952): the lots, their pipes and the small lot, every bearing and distance',
      "Santa Cruz County's public parcel map and an aerial photo: where the lots sit on the ground, and the edge of the pavement",
      'USGS 3D Elevation Program lidar',
    ],
    tour: [
      'Open 105: a half-inch pipe that the map of 1952 shows as found, found again 74 years on by total station',
      'Open X104 beside it: a lot corner searched for and not found, with how far the dig is from the place worked out',
      'Open 132 by the road: the oak blazed before 1948 as a witness to the hub, and X130, the search for the hub itself',
      'Open 124 in the file QH 0929 TS: a new pipe, with how far it is from the place staked',
      'Read QH FOUND AND HELD.txt for what the surveyor holds and why, and open the drawing under Layers',
    ],
  });

  const kit = { controller: 'DAC240300276', rover: RECEIVERS.r12i('6335R00962'), gun: INSTRUMENTS.s7one('37718843', 'S7 37718843') };
  // Made-up values for a made-up correction service.
  const caster = { mount: 'VRS_CMRX_2017', host: '10.61.27.9', port: 2101 };
  const PROJECT = 'QUAIL HOLLOW RD LOTS';
  const CONTROL_FILE = 'QH CONTROL.csv';
  const TRAVERSE_FILE = 'QH TRAVERSE.csv';
  const ADJUSTED_FILE = 'QH TRAVERSE TURNED.csv';
  const FINAL_DRAWING = 'QH RECORD OF SURVEY.dxf';
  const RESEARCH_DAY = '2026-09-11';
  const GNSS_DAY = '2026-09-15';
  const ROAD_DAY = '2026-09-16';
  const RIDGE_DAY = '2026-09-17';
  const OFFICE_DAY = '2026-09-24';
  const SET_DAY = '2026-09-29';
  const FINAL_DAY = '2026-10-02';
  const wrap = (text: string, indent = '') => text.replace(/(.{1,76})(\s+|$)/g, `${indent}$1\n`).trimEnd();
  const crlf = (lines: string[]) => lines.join('\n').replace(/\n/g, '\r\n');
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${(p.n / FT).toFixed(3)},${(p.e / FT).toFixed(3)},${(p.z / FT).toFixed(3)},${code}`;
  const coords = (p: Grid) => `N ${(p.n / FT).toFixed(2)}  E ${(p.e / FT).toFixed(2)}`;
  const meet = (a: Grid, azA: number, b: Grid, azB: number): Grid => {
    const [da, db] = [
      [Math.sin(azA * RAD), Math.cos(azA * RAD)],
      [Math.sin(azB * RAD), Math.cos(azB * RAD)],
    ];
    const t = ((b.e - a.e) * db[1] - (b.n - a.n) * db[0]) / (da[0] * db[1] - da[1] * db[0]);
    return { e: a.e + t * da[0], n: a.n + t * da[1] };
  };
  /** How far a point is to the right of the line from a to b, meters. */
  const rightOf = (a: Grid, b: Grid, p: Grid) => dist(a, p) * Math.sin(angleDiff(azimuth(a, p), azimuth(a, b)) * RAD);

  // ---------------------------------------------------------------- what the monuments are
  const pipe = (o: { height: number; condition?: string; origin: string; corner: string; id: string; record: string }): Attrs => ({ Monument: 'Iron pipe', Size: '1/2 in.', Marking: 'None', 'Set in': 'Ground', Height: o.height, Condition: o.condition ?? 'Good', Origin: o.origin, Corner: o.corner, 'Corner ID': o.id, Record: o.record });
  const FOUND: Record<string, { attrs: Attrs; note: string; what: string }> = {
    '100': { what: 'South corner of the lots', attrs: pipe({ height: 0.3, origin: 'Unknown surveyor', corner: 'Lot corner', id: 'South corner of the lots: the back line and the south-east line', record: `${UM}, shown found` }), note: 'Half-inch pipe, 0.3 ft up, in chamise. The 1952 map shows it found.' },
    '102': { what: 'Back line, 224.95 ft from the south corner', attrs: pipe({ height: -0.4, condition: 'Leaning', origin: 'Unknown surveyor', corner: 'Lot corner', id: 'Back line, 224.95 ft from the south corner', record: `${UM}, shown found` }), note: 'Leaning to the south-west. Dug to its base, 0.4 ft down, and tied there.' },
    '103': { what: 'Back line, 329.95 ft from the south corner', attrs: pipe({ height: 0, origin: 'Unknown surveyor', corner: 'Lot corner', id: 'Back line, 329.95 ft from the south corner', record: `${UM}, shown found` }), note: 'Flush with the sand under a manzanita.' },
    '105': { what: 'West corner of the lots', attrs: pipe({ height: -0.5, origin: 'Unknown surveyor', corner: 'Lot corner', id: 'West corner of the lots: the back line and the north-west line', record: `${UM}, shown found` }), note: 'Down 0.5 ft in duff at the edge of the pines. Found with the detector.' },
    '110': { what: 'On the south-east line, near the road', attrs: pipe({ height: 0.1, origin: 'Unknown surveyor', corner: 'Point on line', id: 'On the south-east line of the lots, short of the center line of 1912', record: `${UM}, shown found, with no distance to it` }), note: 'In the bank above the road. The 1952 map shows it found on the south-east line but gives no distance to it.' },
    '121': { what: 'Small lot, west corner at the road', attrs: pipe({ height: 0.2, origin: 'Licensed surveyor of record', corner: 'Lot corner', id: 'Small lot, west corner at the road of 1912', record: `${UM}, set 1952` }), note: 'Set in 1952, 20.68 ft from the center line of 1912 along the lot line.' },
    '122': { what: 'Small lot, west back corner', attrs: pipe({ height: 0.1, origin: 'Licensed surveyor of record', corner: 'Lot corner', id: 'Small lot, west back corner', record: `${UM}, set 1952` }), note: 'Set in 1952. In the woods, 142.65 ft of record from 121.' },
    '123': { what: 'Small lot, east back corner', attrs: pipe({ height: 0, origin: 'Licensed surveyor of record', corner: 'Lot corner', id: 'Small lot, east back corner', record: `${UM}, set 1952` }), note: 'Set in 1952. Flush.' },
  };
  const oakAttrs: Attrs = { Monument: 'Tree', Size: '28 in. live oak', Marking: 'Old blaze, healed over, on the north-east face', 'Corner ID': 'Witness to the hub at the angle in the center line of 1912', 'Record call': `${RS}: blaze on 12 in. live oak, ${printed(OAK)} ${OAK_FEET.toFixed(1)} ft from the hub` };
  const NEW: Record<string, { what: string; corner: string; from: string; height: number; action?: string; note: string }> = {
    '104': { what: 'Back line, 432.95 ft from the south corner', corner: 'Lot corner', from: 'Single proportion', height: 0.2, note: 'A corner of the old lots, lost. On the line from 103 to 105, by proportion of the record: 103.00 and 80.00 ft.' },
    '124': { what: 'Small lot, east corner at the road', corner: 'Lot corner', from: 'Record measurements', height: 0.15, note: '110.34 ft from 123 on the bearing of the small lot, where the pipe of 1952 was not found.' },
    '142': { what: 'Witness on the north-west line, at the road', corner: 'Witness corner', from: 'Record measurements', height: 0.2, note: 'On the north-west line, 20 ft square off the center line of 1912. The corner itself, 155, is in the edge of the pavement.' },
    '130': { what: 'Angle point in the center line of 1912', corner: 'Angle point', from: 'Record measurements', height: 0.1, action: 'Remonumented', note: 'Where the hub of the 1948 map was. The oak, 132, is its witness.' },
    '150': { what: 'East corner of the lots, at the center line of 1912', corner: 'Lot corner', from: 'Intersection', height: -0.5, note: '' },
  };
  /** The new pipes, in the order the report lists them. */
  const NEW_PIPES = ['104', '124', '142', '130', '150'];
  const newAttrs = (name: string): Attrs => ({ Action: NEW[name].action ?? 'Set new', Monument: 'Iron pipe', Size: '3/4 in.', Marking: `Plastic plug, ${NO_LS}`, 'Set in': 'Ground', Height: NEW[name].height, Corner: NEW[name].corner, 'Corner ID': NEW[name].what, 'Position from': NEW[name].from, Record: `${UM}; ${RS}` });

  // ---------------------------------------------------------------- the office, before the field: research and search list
  // The search coordinates come from laying the 1952 figure on the county's parcel map: good to a few feet.
  const search = (p: P): Grid => {
    const q = ideal(p);
    return { e: q.e - 1.42, n: q.n + 1.16 };
  };
  {
    const row = (what: string, p: P, shown: string) => `  ${what.padEnd(44)} ${coords(search(p))}   ${shown}`;
    const text = [
      'QUAIL HOLLOW ROAD LOTS: WHAT THE TWO MAPS SHOW, AND WHERE TO LOOK',
      SIMULATED,
      '',
      wrap(`Two maps show the lots. ${RS}: the record of survey in Volume 29 of Maps at page 4, Santa Cruz County Records, filed in 1948. The county's copy is at ${RS_COPY}. ${UM}: a map of May 1952 in the County Surveyor's unrecorded maps, at ${UM_COPY}. What follows was read off them for this simulation. The owners and the surveyor they name are left out on purpose. Other maps of the neighborhood were not used.`),
      '',
      `THE ROAD (${RS})`,
      wrap(`The bearings of ${RS} rest on the center line of Quail Hollow Road as the viewers laid it out and the county adopted it in 1912: S 21°15' E, ${HUB_TO_SPIKE.toFixed(2)} ft, from a spike found to a hub found. A blaze on a 12 in. live oak bears ${printed(OAK)} ${OAK_FEET.toFixed(1)} ft from the hub. Past the spike the center line runs ${printed(CL_NORTH)}; from the hub on it runs ${printed(CL_SOUTH)}. The map says the road as built in 1938 was not run by that survey: the pavement is not on the line of 1912 everywhere.`, '  '),
      '',
      `THE LOTS (${UM})`,
      wrap(`The back line runs ${printed(BACK)} from the south corner: ${WIDTHS.map((w) => w.toFixed(2)).join(', ')} ft, ${WIDTHS.reduce((a, b) => a + b, 0).toFixed(2)} ft in all. Half-inch pipes are shown found at the south corner and at 224.95, 329.95, 432.95 and 512.95 ft. Nothing is shown at 110.00 ft.`, '  '),
      wrap(`The lot lines run ${printed(SIDE)} from the back line to the center line of 1912. The south-east line is ${SE_LENGTH.toFixed(2)} ft. A pipe is shown found on it near the road, and another on the next lot line, with no distance to either.`, '  '),
      wrap(`The north-west line runs ${NW_LENGTH.toFixed(2)} ft from the west corner to the center line. The map letters it N 51°28' W. It can only run ${printed(NW_LINE)}: with that bearing the figure closes on itself within ${far(REC.c5, go(REC.spike, B(CL_NORTH), PAST_SPIKE)).toFixed(2)} ft, and it meets the center line ${PAST_SPIKE.toFixed(2)} ft past the spike.`, '  '),
      wrap(`Along the center line from the hub: ${HUB_TO_LOT_LINE.toFixed(2)} ft the other way to the first lot line and ${LOT_LINE_TO_SE.toFixed(2)} more to the south-east line.`, '  '),
      '',
      `THE SMALL LOT (${UM})`,
      wrap(`${SMALL.acres} acre, not counting what is in the road. Four half-inch pipes set in 1952. Its sides run ${printed(SIDE)}: ${SMALL.westToRoad.toFixed(2)} ft on the west and ${SMALL.eastToRoad.toFixed(2)} on the east from the back corners to the pipes at the road, and ${SMALL.road.toFixed(2)} more to the center line. Its back line runs ${printed(BACK)}, ${SMALL.back.toFixed(2)} ft. Its front is ${SMALL.front.toFixed(2)} ft of the center line, and its west side is ${SMALL.pastLotLine.toFixed(2)} ft along the road past the lot line that comes up from 432.95 ft.`, '  '),
      '',
      'WHERE TO LOOK',
      wrap("Search coordinates, California Coordinate System of 1983, zone 3, US survey feet. They come from laying the 1952 figure on the county's parcel map, which is a drawing and not a survey: good to a few feet, no better. Take the detector.", '  '),
      row('South corner of the lots', REC.back[0], 'pipe, found 1952'),
      row('Back line at 224.95', REC.back[2], 'pipe, found 1952'),
      row('Back line at 329.95', REC.back[3], 'pipe, found 1952'),
      row('Back line at 432.95', REC.back[4], 'pipe, found 1952'),
      row('West corner of the lots, at 512.95', REC.back[5], 'pipe, found 1952'),
      row('South-east line at the road', go(REC.x0, B(SIDE) + 180, 30), 'pipe, found 1952, about 30 ft off the center line'),
      row('Next lot line at the road', go(REC.x1, B(SIDE) + 180, 14), 'pipe, found 1952, about 14 ft off the center line'),
      row('Small lot, west corner at the road', REC.smallWestRoad, 'pipe, set 1952'),
      row('Small lot, west back corner', REC.smallWestBack, 'pipe, set 1952'),
      row('Small lot, east back corner', REC.smallEastBack, 'pipe, set 1952'),
      row('Small lot, east corner at the road', REC.smallEastRoad, 'pipe, set 1952'),
      row('Hub in the center line of 1912', REC.hub, 'hub, found 1948 and 1952'),
      row('Witness oak', REC.oak, 'blazed, 12 in. in 1948'),
      row('Spike in the center line of 1912', REC.spike, 'spike, found 1948'),
      '',
    ];
    book.add(RESEARCH_DAY, 'QH RESEARCH AND SEARCH LIST.txt', crlf(text));
  }

  // ============================================================ 9/15: GNSS control, and the pipes on the ridge
  /** Every GNSS occupation of a mark on 9/15, and their mean. */
  const occupied = new Map<string, StoredPoint[]>();
  const gnss = new Map<string, Grid3>();
  /** Two occupations of a mark that are farther apart than this get a third. */
  const AGREE = 0.1 * FT;
  {
    const job = new Job({ name: 'QH 0915', zone, project: PROJECT, created: '2026-09-14T15:41:20', controllerSerial: kit.controller, projectHeight: ellipsoidal(on(O)), geoidN: site.geoidN, rng: rng.fork('QH 0915') });
    job.open(`${GNSS_DAY}T07:52:40`);
    job.note(`Retracement of the old lots on the south-west side of Quail Hollow Road, from ${RS} and ${UM}. Today: control with the network rover, four points in the meadow across the road and three on the ridge behind the lots, and a first look for the pipes of the back line where the sky is open. Every point gets a second occupation three hours or more after the first.`);
    const crew = new Crew({ job, ground, mode: 'rtk', next: 1000, rng: rng.fork('crew QH 0915'), marks, blunder: 0, walk: 0.9 });
    const r = crew.rng;
    job.wait(480).startNetworkRtk({ rover: kit.rover, ...caster, near: on(O) });
    const sky = (name: string) => CONTROL.find((c) => c[0] === name)?.[2] ?? 0.15;
    const control = (name: string) => {
      // Pick the place, drive the rebar, cap it.
      job.wait(r.uniform(420, 700));
      occupied.set(name, [crew.shot('CP', marks.get(name)!, { name, kind: 'observed', attrs: cpAttrs(name), sky: sky(name) })]);
    };
    const pipeFound = (name: string, minutes: number) => {
      // To the search coordinates, then round them with the detector.
      const off = dist(marks.get(name)!, search(REC.back[Number(name) - 100]));
      job.wait(r.uniform(minutes * 50, minutes * 70));
      occupied.set(name, [crew.shot('FND', marks.get(name)!, { name, kind: 'observed', attrs: FOUND[name].attrs, note: `${FOUND[name].note} ${usft(off, 1)} ft from the search coordinates.`, sky: 0.15 })]);
    };
    crew.standAt(at(124, -50));
    control('6');
    control('7');
    control('4');
    control('5');
    // Up through the woods along the north-west line to the ridge: no fix under the pines.
    job.wait(r.uniform(1300, 1700));
    job.note('No fix in the woods. On the ridge the sky is open from the pines south: chaparral and sand.');
    control('3');
    pipeFound('103', 14);
    control('2');
    pipeFound('102', 22);
    control('1');
    pipeFound('100', 9);
    job.wait(r.uniform(300, 500));
    job.note(`Nothing at 110.00 ft on the back line, where ${UM} shows no pipe either: looked anyway, detector 15 ft around. The two corners north of 103 are under the pines: no fix there. They wait for the instrument.`);
    // The middle of the day on foot, then everything a second time on the way out.
    job.wait(r.uniform(9000, 10200));
    job.note('Walked the lot lines with the search list and flagged a route for the traverse. No fix under the trees, nothing stored. Second occupations now.');
    const again = (name: string) => {
      job.wait(r.uniform(50, 120));
      const all = occupied.get(name)!;
      all.push(crew.check(name));
      return dist(all[0], all[all.length - 1]);
    };
    const apart: string[] = [];
    for (const name of ['100', '1', '102', '2', '103', '3']) if (again(name) > AGREE) apart.push(name);
    // Down the south-east line to the road.
    job.wait(r.uniform(900, 1200));
    for (const name of ['7', '6', '4', '5']) if (again(name) > AGREE) apart.push(name);
    if (apart.length) {
      job.note(`Second occupation more than ${usft(AGREE)} ft from the first on ${apart.join(', ')}. A third after a wait.`);
      job.wait(r.uniform(1200, 1600));
      for (const name of apart) again(name);
    }
    job.wait(120).endSurvey();
    for (const [name, all] of occupied) gnss.set(name, { n: all.reduce((t, p) => t + p.n, 0) / all.length, e: all.reduce((t, p) => t + p.e, 0) / all.length, z: all.reduce((t, p) => t + p.z, 0) / all.length });
    book.add(GNSS_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }
  book.add(GNSS_DAY, CONTROL_FILE, `${CONTROL.map(([n]) => csvRow(n, gnss.get(n)!, 'CP')).join('\n')}\n`);

  // ---------------------------------------------------------------- the total station
  const rod: Target = { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(5.5), remoteId: 3 };
  /** What the controller holds for each point the instrument is set on or sights. */
  const held = new Map<string, Grid3>(CONTROL.map(([n]) => [n, gnss.get(n)!]));
  /** The tie the office uses for each monument, and every look at a point that already has coordinates. */
  const tie = new Map<string, StoredPoint>();
  const checks: { from: string; to: string; p: StoredPoint }[] = [];
  const station = (o: { name: string; created: string; open: string; next: number; hubs: string[]; file?: string; note: string; pressure: number; temperature: number; maps?: string[] }) => {
    const file = o.file ?? TRAVERSE_FILE;
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: ellipsoidal(on(O)), geoidN: site.geoidN, rng: rng.fork(o.name), linked: o.hubs.length ? [CONTROL_FILE, file] : [CONTROL_FILE], mapFiles: o.maps ?? [] });
    for (const [name] of CONTROL) job.keyIn({ name, code: 'CP', pos: held.get(name)!, from: CONTROL_FILE, attrs: cpAttrs(name) });
    for (const name of o.hubs) job.keyIn({ name, code: 'TRV', pos: held.get(name)!, from: file, attrs: hubAttrs(name) });
    const crew = new Crew({ job, ground, mode: 'ts', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, rod, settle: [16, 34], blunder: 0, checkSetups: false, walk: 0.8 });
    const r = crew.rng;
    job.open(o.open);
    job.note(o.note);
    job.wait(780).connect(kit.gun, { pressure: o.pressure, temperature: o.temperature });
    let at = '';
    const occupy = (name: string, backsight: string) => {
      crew.standAt(marks.get(name)!);
      crew.setup(name, backsight);
      at = name;
      job.wait(r.uniform(90, 200));
    };
    /** Drive the next traverse point, put the tripod prism on it and measure it. */
    const hub = (name: string) => {
      const h = HUBS.find((x) => x[0] === name)!;
      job.wait(r.uniform(700, 1200));
      const target: Target = { name: 'Target 3', prism: 'SSeriesTraversePrism', constant: -0.035, height: ft(Number(r.uniform(4.6, 5.4).toFixed(2))) };
      held.set(name, job.ts({ name, code: 'TRV', pos: marks.get(name)!, target, attrs: hubAttrs(name), note: h[3] }));
      job.wait(r.uniform(60, 140));
    };
    const check = (name: string) => {
      const p = crew.check(name);
      checks.push({ from: at, to: name, p });
      return p;
    };
    const found = (name: string, minutes: number, note?: string) => {
      job.wait(r.uniform(minutes * 50, minutes * 70));
      const p = crew.shot('FND', marks.get(name)!, { name, attrs: FOUND[name].attrs, note: note ?? FOUND[name].note });
      if (!tie.has(name)) tie.set(name, p);
      return p;
    };
    return { job, crew, r, occupy, hub, check, found };
  };
  /** The center line of 1912 and the small lot, from the three pipes of 1952 as tied. */
  const road = (p121: Grid, p122: Grid, p123: Grid) => {
    // How far the grid bearing of a line of the small lot is from its bearing on the map: its west side and its back line.
    const turnSide = angleDiff(azimuth(p122, p121), B(SIDE));
    const turnBack = angleDiff(azimuth(p122, p123), B(BACK) + 180);
    const turn = (turnSide * SMALL.westToRoad + turnBack * SMALL.back) / (SMALL.westToRoad + SMALL.back);
    const xw = polar(p121, B(SIDE) + turn, G(SMALL.road));
    const xe = polar(p123, B(SIDE) + turn, G(SMALL.east));
    const middle = { n: (xw.n + xe.n) / 2, e: (xw.e + xe.e) / 2 };
    const hub = polar(middle, B(CL_SPIKE) + 180 + turn, G(SMALL.front / 2 + SMALL_TO_HUB));
    const spike = polar(hub, B(CL_SPIKE) + turn, G(HUB_TO_SPIKE));
    return { turn, turnSide, turnBack, xw, xe, hub, spike, eastRoad: polar(p123, B(SIDE) + turn, G(SMALL.eastToRoad)), c5: polar(spike, B(CL_NORTH) + turn, G(PAST_SPIKE)) };
  };
  const design = (name: string, pos: Grid) => ({ name, code: 'CALC', pos: on(pos), noElevation: true });
  const edgeLength = lengthOf(EDGE);
  /** The edge of the pavement as measured. */
  const edgeShots: Grid[] = [];
  let edgeStarted = false;
  /** Shots along the south-west edge of the pavement, between two distances along it. */
  const pavement = (crew: Crew, from: number, to: number) => {
    for (let s = from; s <= Math.min(to, edgeLength - 0.5); s += crew.rng.uniform(9, 13)) {
      const p = along(EDGE, s).p;
      edgeShots.push(crew.shot(edgeStarted ? 'AC1' : 'AC1 BL', on({ n: p.n + crew.rng.normal(0, 0.02), e: p.e + crew.rng.normal(0, 0.02) }), { attrs: edgeStarted ? undefined : { Part: 'Traveled way' } }));
      edgeStarted = true;
    }
  };
  /** A place searched: the rod goes in the middle of the dig, a few tenths from the place staked. */
  const dig = (p: Grid, sd = 0.05) => on({ n: p.n + where.normal(0, sd), e: p.e + where.normal(0, sd) });

  // ============================================================ 9/16: along the road
  let field: ReturnType<typeof road>;
  let closing13: StoredPoint | undefined;
  {
    const { job, crew, r, occupy, hub, check, found } = station({
      name: 'QH 0916 TS',
      created: '2026-09-15T16:52:10',
      open: `${ROAD_DAY}T07:36:20`,
      next: 2000,
      hubs: [],
      note: `Total station. Start on CP 5 in the meadow with CP 4 for a backsight, ${gft(dist(gnss.get('5')!, gnss.get('4')!), 0)} ft away, and carry a traverse down the road: nails in the edge of the pavement, hubs in the woods. Looking for the four pipes ${UM} sets for the small lot, the hub and the oak of ${RS}, and the pipes on the lot lines at the road. The south-west edge of the pavement gets tied on the way.`,
      pressure: 996,
      temperature: 13,
    });
    occupy('5', '4');
    hub('12');
    occupy('12', '5');
    pavement(crew, 1, 30);
    hub('13');
    occupy('13', '12');
    found('121', 16);
    pavement(crew, 33, 62);
    hub('14');
    hub('15');
    occupy('14', '13');
    found('122', 19);
    found('123', 12);
    check('15');
    // The center line of 1912 from the three pipes, worked out on the controller.
    field = road(tie.get('121')!, tie.get('122')!, tie.get('123')!);
    job.wait(r.uniform(700, 1000));
    job.note(`Three of the four pipes of the small lot found. 122 to 121 is ${gft(dist(tie.get('122')!, tie.get('121')!))} ft against ${SMALL.westToRoad.toFixed(2)}, 122 to 123 is ${gft(dist(tie.get('122')!, tie.get('123')!))} against ${SMALL.back.toFixed(2)}, and the angle between them is ${dms(Math.abs(angleDiff(azimuth(tie.get('122')!, tie.get('121')!), azimuth(tie.get('122')!, tie.get('123')!))))} against 90°00'. Worked out from them: S124, the fourth corner, and the center line of 1912 with its hub, S130, and its spike, S131.`);
    crew.shot('SNF', dig(field.eastRoad), {
      name: 'X124',
      design: design('S124', field.eastRoad),
      attrs: { Corner: 'Lot corner', 'Corner ID': 'Small lot, east corner at the road of 1912', Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'A can', Record: `${UM}, set 1952` },
      note: 'Dug to 1.5 ft at the place staked and went 10 ft around with the detector. One signal, a can. No pipe.',
    });
    occupy('15', '13');
    check('6');
    pavement(crew, 65, 125);
    hub('16');
    occupy('16', '15');
    check('6');
    job.wait(r.uniform(500, 800));
    const oak = crew.shot('RFM', marks.get('132')!, { name: '132', attrs: oakAttrs, note: 'Rod at the foot of the tree, under the middle of the old blaze. The blaze is 4.3 ft up, its scar 0.9 ft wide and grown in from both sides.', linger: 240 });
    tie.set('132', oak);
    job.wait(r.uniform(300, 500));
    crew.shot('SNF', dig(field.hub, 0.03), {
      name: 'X130',
      design: design('S130', field.hub),
      attrs: { Corner: 'Angle point', 'Corner ID': 'Hub at the angle in the center line of 1912', Search: 'Dug', 'Dug to': 0.8, 'Found instead': 'Nothing', Record: `${RS}, found 1948; ${UM}, found 1952` },
      note: `Scraped to mineral soil 3 ft around the place staked: no hub, no tack, no stain of one. The oak is ${gft(dist(oak, field.hub))} ft from the place staked, bearing ${bearing(azimuth(field.hub, oak))} on the grid.`,
    });
    const lotLine = polar(polar(field.hub, B(CL_SOUTH) + field.turn, G(HUB_TO_LOT_LINE)), B(SIDE) + 180 + field.turn, G(14));
    job.wait(r.uniform(300, 500));
    crew.shot('SNF', dig(lotLine, 0.12), {
      name: 'X111',
      design: design('S111', lotLine),
      attrs: { Corner: 'Point on line', 'Corner ID': 'On the lot line that comes up from 110.00 ft, near the road', Search: 'Metal detector', 'Found instead': 'Nothing', Record: `${UM}, shown found, with no distance to it` },
      note: `${UM} shows a pipe here with no distance: it scales 14 ft from the center line. Detector 15 ft around the place staked. Nothing.`,
    });
    hub('17');
    occupy('17', '16');
    check('7');
    found('110', 15);
    pavement(crew, 128, edgeLength);
    job.wait(r.uniform(200, 400));
    job.note('End of the day at the south-east line. Tomorrow up that line to the ridge and back down the north-west line to nail 12.');
    job.wait(500);
    book.add(ROAD_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }
  const traverseFile = (names: string[]) => `${names.map((n) => csvRow(n, held.get(n)!, 'TRV')).join('\n')}\n`;
  const ROAD_HUBS = ['12', '13', '14', '15', '16', '17'];
  const ALL_HUBS = [...ROAD_HUBS, '21', '20', '19', '10', '11'];
  book.add(ROAD_DAY, TRAVERSE_FILE, traverseFile(ROAD_HUBS));

  // ============================================================ 9/17: the ridge, and back to where the traverse began
  let fieldB4: Grid;
  let spikeSignal: Grid = trueSpike;
  {
    const { job, crew, r, occupy, hub, check, found } = station({
      name: 'QH 0917 TS',
      created: '2026-09-16T16:31:45',
      open: `${RIDGE_DAY}T07:29:50`,
      next: 3000,
      hubs: ROAD_HUBS,
      note: 'From nail 17 up the south-east line to the ridge, along the back line through the chaparral and the pines, and down the north-west line to nail 12, where the traverse began. The pipes found by GNSS on 9/15 get tied again from the instrument, and the two corners under the pines get their first look.',
      pressure: 997,
      temperature: 12,
    });
    occupy('17', '16');
    check('7');
    hub('21');
    occupy('21', '17');
    hub('20');
    occupy('20', '21');
    check('1');
    found('100', 3, 'Tied again, from the instrument. Found and described on 9/15.');
    hub('19');
    occupy('19', '20');
    check('2');
    found('102', 3, 'Tied again, from the instrument, at its base. Found and described on 9/15.');
    hub('10');
    occupy('10', '19');
    check('3');
    found('103', 3, 'Tied again, from the instrument. Found and described on 9/15.');
    found('105', 26);
    // The corner between them, by proportion of the record.
    fieldB4 = polar(tie.get('103')!, azimuth(tie.get('103')!, tie.get('105')!), (dist(tie.get('103')!, tie.get('105')!) * WIDTHS[3]) / (WIDTHS[3] + WIDTHS[4]));
    job.wait(r.uniform(500, 800));
    job.note(`103 to 105 is ${gft(dist(tie.get('103')!, tie.get('105')!))} ft against ${(WIDTHS[3] + WIDTHS[4]).toFixed(2)} of record. The corner between them, S104, worked out by proportion: ${WIDTHS[3].toFixed(2)} and ${WIDTHS[4].toFixed(2)}.`);
    crew.shot('SNF', dig(fieldB4), {
      name: 'X104',
      design: design('S104', fieldB4),
      attrs: { Corner: 'Lot corner', 'Corner ID': 'Back line, 432.95 ft from the south corner', Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Nothing', Record: `${UM}, shown found` },
      note: 'Dug to 1.5 ft at the place staked, in duff and roots, and went 15 ft around with the detector. Nothing.',
    });
    hub('11');
    occupy('11', '10');
    job.wait(r.uniform(200, 400));
    // Back on the first nail of the traverse, sighting the hub it has just come from.
    occupy('12', '11');
    closing13 = check('13');
    check('5');
    const spikeAt = on(trueSpike);
    spikeSignal = crew.shot('SNF', spikeAt, {
      name: 'X131',
      design: design('S131', field.spike),
      attrs: { Corner: 'Centerline', 'Corner ID': 'Spike at the angle in the center line of 1912', Search: 'Metal detector', 'Found instead': 'A signal under the pavement, not dug', Record: `${RS}, found 1948` },
      note: `The place worked out on 9/16 from the pipes of the small lot is in the south-west lane. The detector has one sharp signal ${usft(dist(spikeAt, field.spike))} ft from it, under the asphalt. Not dug: traffic, and no permit to cut the road. Rod on the pavement over the signal.`,
      linger: 600,
    });
    job.wait(r.uniform(200, 400));
    job.note(`Closed on nail 13 from nail 12: ${usft(dist(closing13, held.get('13')!))} ft from where yesterday's work has it, after ${ALL_HUBS.length} traverse points round the lots.`);
    job.wait(500);
    book.add(RIDGE_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }
  book.add(RIDGE_DAY, TRAVERSE_FILE, traverseFile(ALL_HUBS));

  // ---------------------------------------------------------------- the office: the traverse against the GNSS points
  // In the field the traverse took its bearing from two GNSS points a couple of hundred feet apart. The office
  // turns it about the first of them to fit every GNSS point it looked at, and changes nothing else.
  const pivot = gnss.get('5')!;
  const looks = checks.filter((c) => isControl(c.to)).map((c) => ({ ...c, field: dist(c.p, gnss.get(c.to)!) }));
  /** The turn that fits best, degrees clockwise. */
  const fitTurn = (() => {
    let [top, bottom] = [0, 0];
    for (const c of looks) {
      const r = { e: c.p.e - pivot.e, n: c.p.n - pivot.n };
      const d = { e: gnss.get(c.to)!.e - c.p.e, n: gnss.get(c.to)!.n - c.p.n };
      top += r.n * d.e - r.e * d.n;
      bottom += r.e * r.e + r.n * r.n;
    }
    return top / bottom / RAD;
  })();
  const turned = <P extends Grid>(p: P): P => ({ ...p, ...polar(pivot, azimuth(pivot, p) + fitTurn, dist(pivot, p)) });
  /** The farthest the turn moves anything that was tied. */
  const turnMoves = Math.max(...[...tie.values()].map((p) => dist(p, turned(p))));
  for (const [name] of HUBS) held.set(name, turned(held.get(name)!));
  for (const [name, p] of tie) tie.set(name, turned(p));
  edgeShots.splice(0, edgeShots.length, ...edgeShots.map(turned));
  spikeSignal = turned(spikeSignal);
  book.add(OFFICE_DAY, ADJUSTED_FILE, traverseFile(ALL_HUBS));

  // ---------------------------------------------------------------- the office: what is held, and what follows from it
  const T = (name: string): Grid => tie.get(name)!;
  const center = road(T('121'), T('122'), T('123'));
  const corner104 = polar(T('103'), azimuth(T('103'), T('105')), (dist(T('103'), T('105')) * WIDTHS[3]) / (WIDTHS[3] + WIDTHS[4]));
  /** The south-east line is held through its two old pipes, and the other lot line that matters is run parallel to it. */
  const seAz = azimuth(T('100'), T('110'));
  const lotTurn = angleDiff(seAz, B(SIDE));
  const x0 = meet(T('100'), seAz, center.hub, B(CL_SOUTH) + center.turn);
  const x4 = meet(corner104, seAz, center.hub, B(CL_SPIKE) + center.turn);
  const nwAz = azimuth(T('105'), center.c5);
  const witness5 = polar(center.c5, nwAz + 180, G(20) / Math.abs(Math.sin(angleDiff(nwAz, B(CL_NORTH) + center.turn) * RAD)));
  /** Where each new pipe goes, and the corners that fall in the pavement. */
  const calc = new Map<string, Grid>([
    ['104', corner104],
    ['124', center.eastRoad],
    ['142', witness5],
    ['130', center.hub],
    ['131', center.spike],
    ['150', x0],
    ['154', x4],
    ['155', center.c5],
  ]);
  const IN_PAVEMENT: Record<string, { what: string; corner: string; why: string }> = {
    '131': { what: 'Angle in the center line of 1912, where the spike of the 1948 map was', corner: 'Angle point', why: 'Falls in pavement left undisturbed' },
    '154': { what: 'Old lot line from 104 at the center line of 1912', corner: 'Lot corner', why: 'Not required' },
    '155': { what: 'North corner of the lots, at the center line of 1912', corner: 'Lot corner', why: 'Witness set instead' },
  };
  /** How far the east corner is from the edge of the pavement, feet. */
  const cornerOffPavement = Math.abs(project(EDGE, x0).o) / FT;
  NEW['150'].note = `Where the south-east line through 100 and 110 meets the center line of 1912. In the shoulder, ${cornerOffPavement.toFixed(1)} ft from the edge of the pavement, driven 0.5 ft below the gravel.`;
  /** Where the edge of the pavement is against the center line between the spike and the hub: feet along from the spike, and feet to the south-west of the line. */
  const edgeAgainstLine = edgeShots
    .map((p) => ({ along: (dist(center.spike, p) * Math.cos(angleDiff(azimuth(center.spike, p), azimuth(center.spike, center.hub)) * RAD)) / FT / FACTOR, off: rightOf(center.spike, center.hub, p) / FT / FACTOR }))
    .filter((x) => x.along >= 0 && x.along <= HUB_TO_SPIKE);
  const acres = (ring: Grid[]) => Math.abs(areaOf(ring)) / FT / FT / FACTOR / FACTOR / 43560;
  const smallRing = [T('122'), T('121'), center.eastRoad, T('123')];
  const AREAS = {
    whole: acres([T('100'), x0, center.hub, center.spike, center.c5, T('105'), corner104, T('103'), T('102')]),
    small: acres(smallRing),
    smallToCenter: acres([T('122'), center.xw, center.xe, T('123')]),
  };
  const signed = (v: number, places = 2) => `${Number(v.toFixed(places)) >= 0 ? '+' : '-'}${Math.abs(v).toFixed(places)}`;
  const g = (a: Grid, b: Grid) => dist(a, b) / FT / FACTOR;
  const oakTie = { feet: g(center.hub, T('132')), az: azimuth(center.hub, T('132')) };
  {
    const gnssAgainst = ['100', '102', '103'].map((n) => [n, dist(gnss.get(n)!, T(n))] as [string, number]);
    const closingMiss = dist(turned(closing13!), held.get('13')!);
    const spread = (name: string) => `${occupied.get(name)!.length} occupations, ${occupied.get(name)!.map((p) => usft(dist(p, gnss.get(name)!))).join(', ')} ft from their mean`;
    const backAz = azimuth(T('100'), T('105'));
    /** A bearing to the minute, for a tie that is no better. */
    const toMinute = (az: number) => bearing(Math.round(az * 60) / 60).replace(/'00"/, "'");
    const straight = edgeAgainstLine.filter((x) => x.along <= 240);
    const last = edgeAgainstLine[edgeAgainstLine.length - 1];
    const pavementText =
      `The south-west edge of the pavement was tied at ${edgeShots.length} places. For the first 240 ft from the spike it is ${Math.min(...straight.map((x) => x.off)).toFixed(0)} to ${Math.max(...straight.map((x) => x.off)).toFixed(0)} ft south-west of the center line of 1912: the pavement still lies on the old line there. Then the pavement swings east. ${last.along.toFixed(0)} ft from the spike its edge is ${Math.abs(last.off).toFixed(0)} ft ${last.off < 0 ? 'north-east' : 'south-west'} of the line, and the old angle is in the woods.`;
    const line = (what: string, measured: number, record: number) => `  ${what.padEnd(46)} ${measured.toFixed(2).padStart(7)}  ${record.toFixed(2).padStart(7)}  ${signed(measured - record)}`;
    const text = [
      'QUAIL HOLLOW ROAD LOTS: WHAT WAS FOUND, WHAT IS HELD, AND WHY',
      SIMULATED,
      '',
      wrap(`Coordinates are California Coordinate System of 1983, zone 3, epoch 2017.50, US survey feet, as the network gave them on 9/15/2026. Bearings are grid bearings. Distances are on the ground: the grid distance divided by the combined factor ${FACTOR.toFixed(7)}. (R1) is ${RS}. (R2) is ${UM}.`),
      '',
      'CONTROL',
      ...CONTROL.map(([n]) => `  ${n}   ${coords(gnss.get(n)!)}  elev ${usft(gnss.get(n)!.z)}   ${spread(n)}`),
      '',
      'THE TRAVERSE',
      wrap(`The traverse starts on 5 with 4 for a backsight, ${gft(dist(gnss.get('5')!, gnss.get('4')!), 0)} ft away, and comes back to its own first nail after ${ALL_HUBS.length} points: closing on nail 13 from nail 12 at the end, ${usft(closingMiss)} ft. On the way round it looked at a GNSS point ${looks.length} times. How far each look was from the GNSS coordinates, as measured in the field and after the turn described below:`, '  '),
      ...looks.map((c) => `    from ${c.from.padEnd(2)} to CP ${c.to}:  ${usft(c.field)} ft in the field   ${usft(dist(turned(c.p), gnss.get(c.to)!))} ft after`),
      wrap(`In the field the misses grow with the distance from CP 5: the traverse is whole but turned, by about what two GNSS points ${gft(dist(gnss.get('5')!, gnss.get('4')!), 0)} ft apart can be out between them. The office turned it ${dms(Math.abs(fitTurn))} ${fitTurn > 0 ? 'clockwise' : 'counterclockwise'} about CP 5, the turn that fits these looks best, and changed nothing else. After the turn nothing is more than ${usft(Math.max(...looks.map((c) => dist(turned(c.p), gnss.get(c.to)!))))} ft. The traverse points as turned are in ${ADJUSTED_FILE}. Every coordinate from here on is after the turn; the job files of 9/16 and 9/17 have the points as the controller had them in the field, up to ${usft(turnMoves)} ft different on the ridge.`, '  '),
      wrap(`The three pipes tied by GNSS on 9/15 are ${gnssAgainst.map(([n, d]) => `${usft(d)} (${n})`).join(', ')} ft from their ties by the instrument.`, '  '),
      '',
      'FOUND',
      ...['100', '102', '103', '105', '110', '121', '122', '123'].map((n) => `  ${n}  ${FOUND[n].what.padEnd(44)} ${coords(T(n))}`),
      `  132  ${'Blazed oak, witness to the hub (R1)'.padEnd(43)} ${coords(T('132'))}`,
      '',
      'SEARCHED FOR, NOT FOUND',
      wrap('X104: the pipe (R2) shows found on the back line at 432.95 ft. X124: the pipe set in 1952 at the east corner of the small lot at the road. X111: the pipe (R2) shows found on the next lot line at the road. X130: the hub of 1912 at the angle in the center line. X131: the spike at the other end of the 391.00 ft, where the detector has a signal under the pavement that was not dug.', '  '),
      '',
      'THE CENTER LINE OF 1912',
      wrap(`Neither the hub nor the spike that (R1) rests on can be had, and the pavement is no guide: (R1) says the road built in 1938 was not run by that survey. What is left of the center line is what was measured from it. The best of that is the small lot of (R2): four pipes set in 1952 at stated distances from the center line, three of them found.`, '  '),
      line('122 to 121, west side of the small lot', g(T('122'), T('121')), SMALL.westToRoad),
      line('122 to 123, its back line', g(T('122'), T('123')), SMALL.back),
      `  angle at 122 between them: ${dms(Math.abs(angleDiff(azimuth(T('122'), T('121')), azimuth(T('122'), T('123')))))} against 90°00'`,
      wrap(`The west side bears ${bearing(azimuth(T('122'), T('121')))} on the grid and (R2) has it ${printed(SIDE)}; the back line bears ${bearing(azimuth(T('122'), T('123')))} against S 36°00' E. Weighted by their lengths, a bearing of the maps is ${dms(Math.abs(center.turn))} ${center.turn > 0 ? 'west' : 'east'} of the same line's grid bearing. With that turn the center line is laid off from the pipes: ${SMALL.road.toFixed(2)} ft past 121 and ${SMALL.east.toFixed(2)} ft past 123 on the bearing of the sides. Those two places are ${gft(dist(center.xw, center.xe))} ft apart against ${SMALL.front.toFixed(2)}, and the line through them bears ${bearing(azimuth(center.xe, center.xw))} against ${printed(CL_SPIKE)} turned, ${bearing(B(CL_SPIKE) + center.turn)}. The center line is held through the point half way between them on the turned bearing.`, '  '),
      wrap(`The hub is then ${SMALL_TO_HUB.toFixed(2)} ft along it past the east side of the small lot, ${(SMALL.front / 2 + SMALL_TO_HUB).toFixed(2)} ft from the half way point. Neither map prints that distance, but the lot widths and bearings of (R2) fix it. The spike is ${HUB_TO_SPIKE.toFixed(2)} ft from the hub (R1).`, '  '),
      `  130  hub, worked out     ${coords(center.hub)}`,
      `  131  spike, worked out   ${coords(center.spike)}`,
      wrap(`The oak proves it. (R1) has the blaze ${printed(OAK)} ${OAK_FEET.toFixed(1)} ft from the hub, on a tree then 12 in. through. Turned to the grid that is ${toMinute(B(OAK) + center.turn)}. The tree is now 28 in. through, so its face has grown about ${(OAK_FEET - OAK_NOW).toFixed(1)} ft toward the hub. From the hub as worked out, the blaze bears ${toMinute(oakTie.az)}, ${oakTie.feet.toFixed(1)} ft. And at the spike as worked out, the detector's signal under the pavement is ${usft(dist(spikeSignal, center.spike))} ft away.`, '  '),
      wrap(pavementText, '  '),
      '',
      'THE BACK LINE',
      wrap('The old pipes of the back line are the corners of the lots and are held where they are. They are older than both maps and (R2) only shows them found.', '  '),
      line('100 to 102', g(T('100'), T('102')), WIDTHS[0] + WIDTHS[1]),
      line('102 to 103', g(T('102'), T('103')), WIDTHS[2]),
      line('103 to 105', g(T('103'), T('105')), WIDTHS[3] + WIDTHS[4]),
      line('100 to 105, end to end', g(T('100'), T('105')), WIDTHS.reduce((a, b) => a + b, 0)),
      wrap(`End to end the line bears ${bearing(backAz)}; (R2) has ${printed(BACK)}, which turned is ${bearing(B(BACK) + center.turn)}. 102 is ${usft(Math.abs(rightOf(T('100'), T('105'), T('102'))))} ft and 103 is ${usft(Math.abs(rightOf(T('100'), T('105'), T('103'))))} ft off the straight line between the ends. The corner at 432.95 ft, not found, goes on the line from 103 to 105 by proportion of the record: ${gft(dist(T('103'), corner104))} and ${gft(dist(corner104, T('105')))} ft.`, '  '),
      `  104  to be set   ${coords(corner104)}`,
      '',
      'THE LOT LINES',
      wrap(`The south-east line is held through its two old pipes, 100 and 110. It bears ${bearing(seAz)}: (R2) has ${printed(SIDE)}, turned ${bearing(B(SIDE) + center.turn)}, so the old lot lines are ${dms(Math.abs(lotTurn - center.turn))} off the small lot's. It meets the center line of 1912 at 150.`, '  '),
      line('100 to 150, the south-east line', g(T('100'), x0), SE_LENGTH),
      line('130 to 150, along the center line', g(center.hub, x0), HUB_TO_LOT_LINE + LOT_LINE_TO_SE),
      wrap(`The lot lines inside are not lines between today's parcels and were not run. One is worked out as a check, because (R2) ties the small lot to it: the old lot line from 104, parallel to the south-east line, meets the center line at 154, ${gft(dist(x4, center.xw))} ft from the west side of the small lot against ${SMALL.pastLotLine.toFixed(2)}.`, '  '),
      wrap(`The north-west line runs from 105 to the center line at 155, ${PAST_SPIKE.toFixed(2)} ft past the spike on the bearing (R1) gives the center line there.`, '  '),
      line('105 to 155, the north-west line', g(T('105'), center.c5), NW_LENGTH),
      `  its bearing: ${bearing(nwAz)} against ${printed(NW_LINE)} turned, ${bearing(B(NW_LINE) + center.turn)}`,
      wrap(`155 is in the traveled way. A pipe goes on the north-west line short of the road instead, 142, 20 ft square off the center line. The east corner, 150, is in the shoulder ${cornerOffPavement.toFixed(1)} ft from the edge of the pavement, and gets a pipe of its own.`, '  '),
      ...['154', '155'].map((n) => `  ${n}  ${coords(calc.get(n)!)}  ${IN_PAVEMENT[n].what}`),
      '',
      'TO BE SET',
      ...NEW_PIPES.map((n) => `  ${n}  ${NEW[n].what.padEnd(52)} ${coords(calc.get(n)!)}`),
      '',
      'AREAS',
      `  The small lot, to its pipes at the road (parcel 073-011-07):   ${AREAS.small.toFixed(3)} acre against ${SMALL.acres} (R2)`,
      `  The same to the center line of 1912:                          ${AREAS.smallToCenter.toFixed(3)} acre`,
      `  The rest of the lots, to the center line (parcel 073-011-03): ${(AREAS.whole - AREAS.smallToCenter).toFixed(3)} acres`,
      '',
    ];
    book.add(OFFICE_DAY, 'QH FOUND AND HELD.txt', crlf(text));
  }

  // ---------------------------------------------------------------- the drawings
  /** How far each new pipe really ends up from where it was wanted is worked out on the day. This is what the drawing shows. */
  const draw = (set: Map<string, Grid>) => {
    const dxf = new Dxf().layer('BOUNDARY', 7).layer('LOT', 3).layer('LOT-OLD', 3, 'DASHED').layer('CENTERLINE', 1, 'CENTER').layer('ROAD-1912', 8, 'DASHED').layer('PAVEMENT', 8).layer('MON-FOUND', 1).layer('MON-SET', 5).layer('MON-NOT-FOUND', 6).layer('CONTROL', 4).layer('TEXT', 7).layer('TEXT-SMALL', 7).layer('NOTE', 2);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    /** The angle CAD draws at, counterclockwise from east, for a grid azimuth. */
    const cad = (az: number) => wrap360(90 - az);
    const upright = (az: number) => {
      const a = cad(az);
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    /** A place for text beside a line: off it, on the side the top of the text faces, or the other side. */
    const beside = (p: Grid, alongAz: number, gap: number) => polar(p, -upright(alongAz), G(gap));
    const mid = (a: Grid, b: Grid): Grid => ({ n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 });
    const label = (a: Grid, b: Grid, record: string, below = false) => {
      const az = azimuth(a, b);
      dxf.text('TEXT-SMALL', xy(beside(mid(a, b), az, below ? -6.4 : 1.6)), 3.2, `${bearing(az)}  ${gft(dist(a, b))}'`, upright(az), 1);
      dxf.text('TEXT-SMALL', xy(beside(mid(a, b), az, below ? -11.2 : 6.2)), 2.6, `(${record})`, upright(az), 1);
    };
    type Side = 'E' | 'W' | 'S' | 'NE' | 'NW' | 'SE' | 'SW';
    /** A monument's label, on the side of it where no line runs. */
    const tag = (p: Grid, text: string, where: Side, height = 3) => {
      const [x, y] = xy(p);
      const wide = text.length * height * 0.62;
      const place: Record<Side, Xy> = { E: [x + 4, y - height / 2], W: [x - 4 - wide, y - height / 2], S: [x - wide / 2, y - 4 - height], NE: [x + 4, y + 2], NW: [x - 3 - wide, y + 3], SE: [x + 3, y - 3 - height], SW: [x - 3 - wide, y - 3 - height] };
      dxf.text('TEXT-SMALL', place[where], height, text);
    };
    const S = (name: string): Grid => set.get(name) ?? calc.get(name)!;
    const p104 = S('104');
    const cornerAt110 = polar(T('100'), azimuth(T('100'), T('102')), (dist(T('100'), T('102')) * WIDTHS[0]) / (WIDTHS[0] + WIDTHS[1]));
    // The outline and the small lot.
    dxf.polyline('BOUNDARY', [T('100'), T('102'), T('103'), p104, T('105')].map(xy));
    dxf.line('BOUNDARY', xy(T('100')), xy(S('150'))).line('BOUNDARY', xy(T('105')), xy(center.c5));
    dxf.polyline('LOT', [center.xw, T('121'), T('122'), T('123'), S('124'), center.xe].map(xy));
    dxf.line('LOT', xy(T('121')), xy(S('124')));
    // The lot lines inside, as the map of 1952 has them: not lines between today's parcels.
    dxf.line('LOT-OLD', xy(cornerAt110), xy(meet(cornerAt110, seAz, center.hub, B(CL_SOUTH) + center.turn)));
    for (const p of [T('102'), T('103'), p104]) dxf.line('LOT-OLD', xy(p), xy(meet(p, seAz, center.hub, B(CL_SPIKE) + center.turn)));
    // The center line of 1912 and the south-west side of its 40 ft road.
    const south = polar(x0, B(CL_SOUTH) + center.turn, G(120));
    const north = polar(center.spike, B(CL_NORTH) + center.turn, G(120));
    dxf.polyline('CENTERLINE', [south, x0, center.hub, center.spike, north].map(xy));
    dxf.polyline('ROAD-1912', offset([north, center.spike, center.hub, south], G(20)).map(xy));
    if (edgeShots.length > 1) dxf.polyline('PAVEMENT', edgeShots.map(xy));
    // Monuments.
    const FOUND_AT: Record<string, Side> = { '100': 'S', '102': 'W', '103': 'W', '105': 'W', '110': 'SE', '121': 'NW', '122': 'W', '123': 'S' };
    for (const [n, where] of Object.entries(FOUND_AT)) {
      dxf.circle('MON-FOUND', xy(T(n)), 2).circle('MON-FOUND', xy(T(n)), 0.6);
      tag(T(n), `${n} FD 1/2" IP`, where);
    }
    dxf.circle('MON-FOUND', xy(T('132')), 3.2);
    tag(T('132'), '132 FD BLAZED 28" OAK', 'SW');
    const SET_AT: Record<string, Side> = { '104': 'W', '124': 'W', '142': 'W', '130': 'NE', '150': 'NE' };
    for (const n of NEW_PIPES) {
      dxf.circle('MON-SET', xy(S(n)), 2).circle('MON-SET', xy(S(n)), 1.2);
      tag(S(n), `${n} SET 3/4" IP`, SET_AT[n]);
    }
    for (const n of ['131', '155']) {
      const [x, y] = xy(calc.get(n)!);
      dxf.line('MON-NOT-FOUND', [x - 2, y - 2], [x + 2, y + 2]).line('MON-NOT-FOUND', [x - 2, y + 2], [x + 2, y - 2]);
      tag(calc.get(n)!, n === '131' ? '131 SPIKE (R1), UNDER THE PAVEMENT' : '155 NOTHING SET', n === '131' ? 'E' : 'NE');
    }
    for (const [n] of CONTROL) {
      const [x, y] = xy(held.get(n)!);
      dxf.polyline('CONTROL', [[x, y + 2.6], [x - 2.3, y - 1.4], [x + 2.3, y - 1.4]], true);
      dxf.text('TEXT-SMALL', [x + 4, y - 1], 2.6, `CP ${n}`);
    }
    label(T('100'), T('102'), `${printed(BACK)} 224.95' R2`);
    label(T('102'), T('103'), "105.00' R2");
    label(T('103'), p104, "103.00' R2");
    label(p104, T('105'), "80.00' R2");
    label(T('100'), S('150'), `${printed(SIDE)} ${SE_LENGTH.toFixed(2)}' R2`);
    label(T('105'), center.c5, `${printed(NW_LINE)} ${NW_LENGTH.toFixed(2)}' R2, LETTERED N 51°28' W`);
    label(T('122'), T('121'), `${SMALL.westToRoad.toFixed(2)}' R2`);
    label(T('122'), T('123'), `S 36°00' E ${SMALL.back.toFixed(2)}' R2`, true);
    label(T('123'), S('124'), `${SMALL.eastToRoad.toFixed(2)}' R2`, true);
    label(S('130'), center.spike, `${printed(CL_SPIKE)} ${HUB_TO_SPIKE.toFixed(2)}' R1`);
    label(S('130'), S('150'), `${printed(CL_SOUTH)} ${(HUB_TO_LOT_LINE + LOT_LINE_TO_SE).toFixed(2)}' R2`, true);
    const oldLine = mid(T('102'), meet(T('102'), seAz, center.hub, B(CL_SPIKE) + center.turn));
    dxf.text('TEXT-SMALL', xy(beside(oldLine, seAz, 1.6)), 2.6, 'OLD LOT LINES (R2), NOT RUN', upright(seAz), 1);
    const lots: [string, Grid][] = [
      [`${(AREAS.whole - AREAS.smallToCenter).toFixed(2)} AC. TO CENTER LINE`, mid(mid(T('100'), T('102')), mid(x0, center.hub))],
      [`${AREAS.small.toFixed(3)} AC.`, mid(T('122'), S('124'))],
    ];
    for (const [text, p] of lots) dxf.text('TEXT', xy(p), 5, text, upright(seAz), 1);
    dxf.text('TEXT', xy(beside(mid(center.hub, center.spike), B(CL_SPIKE) + center.turn, 38)), 5, 'QUAIL HOLLOW ROAD: CENTER LINE AS LAID OUT IN 1912', upright(B(CL_SPIKE) + center.turn), 1);
    const notes = [
          'RECORD OF SURVEY (MADE UP) OF FIVE OLD LOTS ON QUAIL HOLLOW ROAD NEAR FELTON, SANTA CRUZ COUNTY',
          SIMULATED.toUpperCase(),
          'NO SUCH MAP IS FILED. NO MONUMENT WAS SET. NOTHING HERE SAYS WHERE ANY REAL LINE IS.',
          '',
          'BASIS OF BEARINGS: CALIFORNIA COORDINATE SYSTEM OF 1983, ZONE 3, EPOCH 2017.50, BY GNSS ON CP 1 TO CP 7.',
          `DISTANCES ARE GROUND, US SURVEY FEET. GRID DISTANCE = GROUND x ${FACTOR.toFixed(7)}.`,
          `A BEARING OF THE OLD MAPS IS ${dms(Math.abs(center.turn))} ${center.turn > 0 ? 'WEST' : 'EAST'} OF ITS GRID BEARING, FROM THE PIPES OF THE SMALL LOT.`,
          '',
          `(R1) ${RS}, RECORD OF SURVEY, 1948.   (R2) ${UM}, COUNTY SURVEYOR'S UNRECORDED MAPS, 1952.`,
          'RING AND DOT: FOUND AS NOTED. TWO RINGS: SET 3/4 IN. IRON PIPE, PLASTIC PLUG. CROSS: NOTHING SET.',
          'TRIANGLE: CONTROL POINT. RED DASHES: CENTER LINE OF 1912. GRAY DASHES: SOUTH-WEST SIDE OF ITS 40 FT ROAD.',
          'GREEN DASHES: OLD LOT LINES OF (R2). GRAY LINE: SOUTH-WEST EDGE OF THE PAVEMENT, SEPTEMBER 2026.',
          'FIELD WORK: SEPTEMBER 15, 16, 17 AND 29, 2026. THE SURVEYOR, THE CLIENT AND THE LICENSE NUMBER ARE LEFT OUT.',
        ];
    const corner = xy(at(-70, -206));
    for (const [i, text] of notes.entries()) if (text) dxf.text('NOTE', [corner[0], corner[1] - i * 9], i === 0 ? 7 : 4.6, text);
    return dxf.toString();
  };

  // ============================================================ 9/29: the new pipes
  const stored = new Map<string, StoredPoint>();
  const second = new Map<string, StoredPoint>();
  {
    /**
     * Where a mark really ends up when it is staked from an instrument until the
     * controller shows it on its place: the setup carries what its station and
     * backsight are off by, and the mark goes in the ground with that.
     */
    const staked = (stationName: string, backsight: string, want: Grid): Grid => {
      const [s, b] = [held.get(stationName)!, held.get(backsight)!];
      const [ts, tb] = [marks.get(stationName)!, marks.get(backsight)!];
      return polar(ts, azimuth(s, want) - (azimuth(s, b) - azimuth(ts, tb)), dist(s, want));
    };
    const { job, crew, r, occupy, check } = station({
      name: 'QH 0929 TS',
      created: '2026-09-28T15:12:30',
      open: `${SET_DAY}T07:41:15`,
      next: 4000,
      hubs: ALL_HUBS,
      file: ADJUSTED_FILE,
      note: `Setting five pipes from the traverse points of 9/16 and 9/17, with their coordinates as the office turned them, at the places worked out on 9/24: ${NEW_PIPES.join(', ')}. Rod down to 2.00 ft for setting. Each pipe gets a second tie from another setup.`,
      pressure: 994,
      temperature: 11,
    });
    // The corners that fall in the pavement are in the job for the record, with nothing to set.
    for (const [name, c] of Object.entries(IN_PAVEMENT)) job.keyIn({ name, code: 'CALC', pos: on(calc.get(name)!), control: false, noElevation: true, attrs: { Corner: c.corner, 'Corner ID': c.what, Why: c.why } });
    /** The rod is shortened for setting: the less of it there is, the less it leans. */
    const low: Target = { ...rod, height: ft(2) };
    const walk = (to: Grid) => {
      job.wait(dist(crew.position ?? to, to) / 0.8 + r.uniform(20, 50));
      crew.standAt(to);
    };
    const set = (name: string, from: string, backsight: string) => {
      // Stake it, drive the pipe, check the top against the stake-out, plug it.
      marks.set(name, on(staked(from, backsight, near(calc.get(name)!, 0.003)), NEW[name].height * FT));
      walk(marks.get(name)!);
      job.wait(r.uniform(900, 1500));
      stored.set(name, job.ts({ name, code: 'SET', pos: marks.get(name)!, target: low, design: design(`C${name}`, calc.get(name)!), attrs: newAttrs(name), note: NEW[name].note }));
    };
    const again = (name: string) => {
      walk(marks.get(name)!);
      job.wait(r.uniform(60, 140));
      second.set(name, job.ts({ name, code: 'SET', pos: marks.get(name)!, target: low, classification: 'Check' }));
    };
    occupy('12', '11');
    check('5');
    set('142', '12', '11');
    occupy('13', '12');
    again('142');
    occupy('15', '13');
    check('6');
    set('124', '15', '13');
    occupy('16', '15');
    set('130', '16', '15');
    again('124');
    occupy('17', '16');
    check('7');
    again('130');
    set('150', '17', '16');
    occupy('21', '17');
    again('150');
    // On up the south-east line to the ridge for the last one.
    job.wait(r.uniform(700, 1000));
    occupy('10', '19');
    check('3');
    set('104', '10', '19');
    occupy('19', '10');
    check('2');
    again('104');
    const worst = Math.max(...[...second].map(([name, p]) => dist(p, stored.get(name)!)));
    job.wait(r.uniform(200, 400));
    job.note(`Five pipes set and plugged. Second ties agree with the first within ${usft(worst)} ft. Hubs pulled, nails left in the pavement.`);
    job.wait(500);
    book.add(SET_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the record of survey
  {
    const text = [
      'QUAIL HOLLOW ROAD LOTS: WHAT WAS SET ON 9/29/2026',
      SIMULATED,
      '',
      wrap(`Each is a 3/4 in. iron pipe with a plastic plug, staked from a traverse point of 9/16 or 9/17 at the place worked out in QH FOUND AND HELD.txt. "Off" is how far the finished pipe is from that place. "Again" is how far a second tie, from another setup, is from the first. Coordinates as in that file. The license number that would be on the plugs is left out on purpose.`),
      '',
      `  ${'pt'.padEnd(5)}${'what'.padEnd(54)}${'north'.padEnd(12)}${'east'.padEnd(12)}off   again`,
      ...NEW_PIPES.map((n) => `  ${n.padEnd(5)}${NEW[n].what.padEnd(54)}${(stored.get(n)!.n / FT).toFixed(2).padEnd(12)}${(stored.get(n)!.e / FT).toFixed(2).padEnd(12)}${usft(dist(stored.get(n)!, calc.get(n)!))}  ${usft(dist(second.get(n)!, stored.get(n)!))}`),
      '',
      'NOTHING SET',
      ...Object.entries(IN_PAVEMENT).map(([n, c]) => `  ${n.padEnd(5)}${c.what}: ${c.why.toLowerCase()}`),
      '',
      wrap(`The drawing, ${FINAL_DRAWING}, shows the lots as retraced: measured bearings and ground distances, with the figures of the two old maps in parentheses.`),
      '',
    ];
    book.add(FINAL_DAY, 'QH SET 0929.txt', crlf(text));
    book.add(FINAL_DAY, FINAL_DRAWING, draw(new Map([...stored].map(([n, p]) => [n, p as Grid]))));
  }

  return book;
}
