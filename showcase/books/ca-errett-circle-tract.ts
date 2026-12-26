// Tract No. 1611, Errett Circle, in the City of Santa Cruz, California: the
// subdivision map filed in Volume 139 of Maps at page 33, Santa Cruz County
// Records. A round block 300 ft across, ringed by its street, cut into twelve
// wedge lots around a round common lot. The book is the field work that could
// have made that map, by a made-up crew: a day in June 2020 that ties the two
// nails the map's bearings rest on and digs for the pipe at the center, and a
// day in November 2022 that sets the 26 lot corner pipes from an instrument
// at the center.
//
// The map is real and public, and it is the county's own copy this book
// points to. Every bearing, distance, curve and description below was read
// off its five sheets. The tract is placed on the ground from the county's
// public parcel map; turned by what that map gives Woodrow Avenue, the two
// nails fall on the north ends of two islands in the avenue, where the aerial
// photo shows curb for them. The field work is made up: its days, crew,
// equipment and control, where each mark is found to within the noise of a
// measurement, and every measurement. It is not the work of the map's
// surveyor, who had no part in this. The surveyor, the owner the map names
// and the license number on what was set are left out on purpose. The older
// map it cites, 107 M 08, is known here only as this map tells of it.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, azimuth, bearing, combinedScale, dist, dms, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const COUNTY_COPY = 'https://sczftp.co.santa-cruz.ca.us/public/folder/5etncsud4kkl6exxtlr6ca/Record%20of%20Surveys/VOL139/139M33.pdf';
const MAP = '139 M 33';
const OLDER = '107 M 08';

type Quadrant = ['N' | 'S', number, number, number, 'E' | 'W'];
/** A bearing as the map prints it, as an azimuth on the map's own basis. */
const B = ([ns, d, m, s, ew]: Quadrant): number => {
  const a = d + m / 60 + s / 3600;
  return ns === 'N' ? (ew === 'E' ? a : 360 - a) : ew === 'E' ? 180 - a : 180 + a;
};
const two = (v: number) => String(v).padStart(2, '0');
const printed = ([ns, d, m, s, ew]: Quadrant) => `${ns} ${two(d)}°${two(m)}'${two(s)}" ${ew}`;

// ---------------------------------------------------------------- the map's figures
/** The outer circle is the tract line, the inner one the common lot. */
const OUTER = 150;
const INNER = 50;
/** The lot lines, each radial from the center, going round clockwise from the west side of the stem of lot 13. */
const RADIALS: Quadrant[] = [
  ['S', 0, 40, 50, 'W'],
  ['S', 29, 19, 42, 'W'],
  ['S', 57, 58, 34, 'W'],
  ['S', 86, 37, 26, 'W'],
  ['N', 64, 43, 43, 'W'],
  ['N', 36, 4, 51, 'W'],
  ['N', 7, 26, 0, 'W'],
  ['N', 21, 12, 52, 'E'],
  ['N', 49, 51, 43, 'E'],
  ['N', 78, 30, 35, 'E'],
  ['S', 72, 50, 34, 'E'],
  ['S', 44, 11, 43, 'E'],
  ['S', 15, 32, 51, 'E'],
];
/** The lot between each line and the next. */
const LOTS = ['4', '5', '6', '7', '8', '9', '10', '11', '12', '1', '2', '3'];
/** The lots a line parts: the stem of lot 13 is on the far side of the first line and of the last. */
const parts = (k: number): [string, string] => (k === 0 ? ['13', '4'] : k === 12 ? ['3', '13'] : [LOTS[k - 1], LOTS[k]]);
/** The nails of the older map lie on this bearing from the center, and the map's bearings rest on the line between them. */
const BASIS: Quadrant = ['N', 7, 26, 0, 'W'];
const CENTER_TO_NAIL = 420.36;
const NAIL_TO_NAIL = 195.69;
/** The points a pipe is stored as: 101 to 113 on the tract line, 201 to 213 on the inner circle. */
const outerName = (k: number) => String(101 + k);
const innerName = (k: number) => String(201 + k);

/** The license number on what was set is on the map. It is not repeated in made-up field data. */
const NO_LS = 'LS no. left out here';

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('ca-errett-circle');
  const site = await Site.open({ zone, lat: 36.95873, lon: -122.03805, halfN: 160, halfE: 85, seed: 'ec', pixel: 1 });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const ellipsoidal = (p: Grid3) => p.z + site.geoidN(site.toWgs(p).lat, site.toWgs(p).lon);

  // Where the county's parcel map puts the middle of the block, and how far its
  // lines along Woodrow Avenue are turned from the bearing the map gives them.
  const MIDDLE: Grid = { n: 1811420.97 * FT, e: 6112231.53 * FT };
  const TURN = 0.769;
  /** Ground feet to meters on the grid: the tract is 60 ft above the sea, south of the zone's standard parallel. */
  const FACTOR = combinedScale(zone, MIDDLE.n, MIDDLE.e, ellipsoidal(on(MIDDLE)));
  const G = (feet: number) => feet * FT * FACTOR;
  /** Meters on the grid as feet on the ground. */
  const gft = (m: number, places = 2) => (m / FT / FACTOR).toFixed(places);

  // ---------------------------------------------------------------- where the marks really are
  const where = rng.fork('where');
  const near = (p: Grid, sd: number): Grid => ({ n: p.n + where.normal(0, sd), e: p.e + where.normal(0, sd) });
  const marks = new Map<string, Grid3>();
  // The nails are within a measurement of where the older map has them.
  marks.set('50', on(near(polar(MIDDLE, B(BASIS) + 180 + TURN, G(CENTER_TO_NAIL)), 0.005), 0.15));
  marks.set('51', on(near(polar(MIDDLE, B(BASIS) + 180 + TURN, G(CENTER_TO_NAIL + NAIL_TO_NAIL)), 0.005), 0.15));
  // Four spikes inside the tract line, a quarter of the way round from each other, clear of the trees at the rim.
  const SPIKES: [string, number][] = [
    ['1', 200],
    ['2', 97],
    ['3', 15],
    ['4', 290],
  ];
  for (const [name, az] of SPIKES) marks.set(name, on(polar(MIDDLE, az, 43), 0.02));
  const spike: Attrs = { Mark: 'Spike', 'Set in': 'Ground', Condition: 'Good' };
  // The back of the curb round the block, as the aerial photo shows it: a circle a little out of round, about 12 ft outside the tract line.
  const curbMiddle: Grid = { n: MIDDLE.n - 0.06, e: MIDDLE.e + 0.09 };
  const curb: Grid[] = [];
  for (let a = 0; a < 360; a += 3) curb.push(polar(curbMiddle, a, 49.4 + 0.04 * Math.sin((2 * a + 40) * RAD) + 0.025 * Math.sin((5 * a + 200) * RAD)));

  const book = new Book({
    key: 'ca-errett-circle-tract',
    name: 'Errett Circle: the field work of the subdivision map of Tract 1611, 139 Maps 33, recreated',
    blurb: 'A round city block cut into twelve wedge lots around a round common lot, as a crew might have surveyed it: two nails tied in the avenue, a search at the center of the circle, then 26 lot corner pipes set by total station from the center and tied again from the rim.',
    about:
      'A recorded subdivision map, turned back into field work that could have made it. Tract 1611, filed in Volume 139 of Maps at page 33 in Santa Cruz County in 2024, divides the round block inside Errett Circle, in the Circles neighborhood of Santa Cruz, into twelve wedge lots of 5,000 square feet around a round common lot with a stem out to the street. All of it is a circle of 150 ft radius, a circle of 50 ft radius and thirteen radial lines. Its bearings rest on two nails in the curb of Woodrow Avenue that an older map, 107 Maps 08, shows, and that older map had an iron pipe at the center of the circle.\n\n' +
      'In this simulation a crew makes that survey. On a day in June 2020 it sets four spikes round the lot with a network rover, ties the two nails, works out the center from them and digs for the pipe, which is not found, and walks the back of the curb round the block. On a day in November 2022 it checks the old spikes by GNSS, puts a total station on a hub at the center, and sets the 26 half-inch pipes the map shows, thirteen on each circle. Then it ties every pipe on the tract line again from two spikes at the rim.\n\n' +
      `The map is real and public, and the county keeps it at ${COUNTY_COPY}. Every bearing, distance, curve and description here was read off it. The tract is placed on the ground from the county's public parcel map and an aerial photo. The field work is made up: its days, crew, equipment, control and every measurement. It is not the work of the surveyor who made the map, who had no part in this and is not named, and nothing here says where any lot line is.`,
    kind: 'Subdivision map',
    state: 'California',
    place: 'Santa Cruz, Errett Circle',
    zone,
    sources: [
      'Subdivision map of Tract 1611, 139 Maps 33, Santa Cruz County Records: every bearing, distance, curve and description',
      'The older map it cites, 107 Maps 08: only as that map tells of it',
      'Santa Cruz County\'s public parcel map and an aerial photo: where the tract sits on the ground',
      'USGS 3D Elevation Program lidar',
    ],
    tour: [
      'Open 50 and 51 in Woodrow Avenue: the two nails in the curb that the bearings of the map rest on',
      'Open 52: the center of the circle, staked from the nails and dug for the iron pipe of the older map, which was not found',
      'Open 205, or any point from 201 to 213: a pipe on the inner circle, set from the hub at the center, with how far the finished pipe is from the place staked',
      'Open 108 on the tract line: set from the hub in the morning. Its second tie, from spike 2 in the afternoon, is in EC SET AND 139M33.txt',
      'Open the drawing under Layers to see the tract drawn from the map\'s own figures, and EC SET AND 139M33.txt for how every line between the pipes measures against the map',
    ],
  });

  const kit = { controller: 'DAB193800417', rover: RECEIVERS.r12('6011R00842'), gun: INSTRUMENTS.s5('37652208', 'S5 37652208') };
  // Made-up values for a made-up correction service.
  const caster = { mount: 'NEAR_CMRX_N83', host: '10.44.6.21', port: 2101 };
  // Jobs of 2020 and 2022, as the current software writes them out again: it keeps the version each job was made with.
  const SOFTWARE_2020: [string, string, string, string] = ['25.20', '2520-12', '2020.00 (20.00.153)', '6.33'];
  const SOFTWARE_2022: [string, string, string, string] = ['25.20', '2520-12', '2022.01 (22.00.127)', '6.33'];
  const PROJECT = 'ERRETT CIRCLE';
  const CONTROL_FILE = 'EC CONTROL.csv';
  const DRAWING_FILE = 'EC TRACT 1611.dxf';
  const SEARCH_DAY = '2020-06-02';
  const TIES_WRITTEN = '2020-06-04';
  const DRAWN = '2022-09-07';
  const SET_DAY = '2022-11-15';
  const SET_WRITTEN = '2022-11-17';
  const wrap = (text: string, indent = '') => text.replace(/(.{1,76})(\s+|$)/g, `${indent}$1\n`).trimEnd();
  const crlf = (lines: string[]) => lines.join('\n').replace(/\n/g, '\r\n');
  const csvRow = (name: string, p: Grid3, code: string) => `${name},${(p.n / FT).toFixed(3)},${(p.e / FT).toFixed(3)},${(p.z / FT).toFixed(3)},${code}`;

  const nailAttrs = (feet: string): Attrs => ({ Monument: 'Other', Size: 'Nail', Marking: 'None', 'Set in': 'Curb', Height: 0, Condition: 'Good', Origin: 'Licensed surveyor of record', Corner: 'Other', 'Corner ID': `Nail in Woodrow Avenue, ${feet} ft from the center of the circle`, Record: OLDER });
  const NAILS: [string, string][] = [
    ['50', CENTER_TO_NAIL.toFixed(2)],
    ['51', (CENTER_TO_NAIL + NAIL_TO_NAIL).toFixed(2)],
  ];

  // ============================================================ 6/2/2020: spikes, the two nails, the center, the curb
  /** Every occupation of a spike or a nail on 6/2/2020, and the mean of them, which is what the office holds. */
  const occupied = new Map<string, StoredPoint[]>();
  const published = new Map<string, Grid3>();
  let curbShots: StoredPoint[] = [];
  /** Two occupations of a mark that are farther apart than this get a third. */
  const AGREE = 0.1 * FT;
  /** The center and the turn of the map's bearings, from the two nails. */
  const fromNails = (n50: Grid, n51: Grid) => {
    const line = azimuth(n51, n50);
    return { center: polar(n50, line, G(CENTER_TO_NAIL)), turn: wrap360(line - B(BASIS) + 180) - 180 };
  };
  let fieldCenter: Grid;
  {
    const job = new Job({ name: 'EC 0602', zone, project: PROJECT, created: '2020-06-01T15:22:40', controllerSerial: kit.controller, projectHeight: ellipsoidal(on(MIDDLE)), geoidN: site.geoidN, rng: rng.fork('EC 0602'), software: SOFTWARE_2020 });
    job.open(`${SEARCH_DAY}T08:06:20`);
    job.note(`Field survey for a subdivision map of the round block inside Errett Circle. Network rover. Four spikes round the lot for the instrument later, then the two nails of ${OLDER} in Woodrow Avenue, then the center of the circle, where ${OLDER} has an iron pipe.`);
    const crew = new Crew({ job, ground, mode: 'rtk', next: 1000, rng: rng.fork('crew EC 0602'), marks, blunder: 0.002, walk: 1.1, sky: () => 0.15 });
    const r = crew.rng;
    job.wait(430).startNetworkRtk({ rover: kit.rover, ...caster, near: on(MIDDLE) });
    crew.standAt(polar(MIDDLE, 185, 52));
    for (const name of ['1', '2', '3', '4']) {
      // Pick the place, drive the spike, flag it.
      job.wait(r.uniform(240, 420));
      occupied.set(name, [crew.shot('CP', marks.get(name)!, { name, kind: 'observed', attrs: spike })]);
    }
    // Out of the circle and down the avenue to the islands.
    for (const [name, feet] of NAILS) {
      job.wait(r.uniform(240, 480));
      occupied.set(name, [crew.shot('FND', marks.get(name)!, { name, kind: 'observed', attrs: nailAttrs(feet), note: name === '50' ? 'In the top of the curb at the north end of the island in the middle of the avenue.' : 'In the top of the curb at the north end of the next island south.' })]);
    }
    const [n50, n51] = [occupied.get('50')![0], occupied.get('51')![0]];
    fieldCenter = fromNails(n50, n51).center;
    job.wait(r.uniform(600, 900));
    job.note(`51 to 50 inverses ${gft(dist(n51, n50))} ft on the ground against ${NAIL_TO_NAIL.toFixed(2)} of record. PCTR worked out here: on that line produced, ${CENTER_TO_NAIL.toFixed(2)} ft past 50, where ${OLDER} has the center of the circle.`);
    // Back up the avenue and into the lot.
    job.wait(r.uniform(1500, 2100));
    crew.shot('SNF', on(near(fieldCenter, 0.04)), {
      name: '52',
      kind: 'stake',
      design: { name: 'PCTR', code: 'CALC', pos: on(fieldCenter), noElevation: true },
      attrs: { Corner: 'Curve point', 'Corner ID': 'Center of the circle', Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Nothing', Record: OLDER },
      note: 'Dug at the staked place and went 25 ft around it with the detector: no pipe. Lath left. Rod at the middle of the dig.',
    });
    job.wait(r.uniform(200, 400));
    job.note('Back of curb round the block, about every 25 ft, to see how the street sits against the circle of record.');
    const before = new Set(job.points.keys());
    crew.survey([{ code: 'TC', line: curb, closed: true, spacing: 7.6, fuzz: 0.012, dz: 0.12, attrs: { 'Shot at': 'Back' } }]);
    curbShots = [...job.points.values()].filter((p) => !before.has(p.name) && p.code.startsWith('TC'));
    // A second occupation of everything, an hour and more after the first.
    job.wait(r.uniform(500, 800));
    const occupyAgain = (name: string) => {
      job.wait(r.uniform(60, 140));
      const all = occupied.get(name)!;
      all.push(crew.check(name));
      return dist(all[0], all[all.length - 1]);
    };
    const apart = ['50', '51', '2', '3', '4', '1'].filter((name) => occupyAgain(name) > AGREE);
    if (apart.length) {
      // Wait for the satellites to move, and go round those again.
      job.note(`Second occupation more than ${usft(AGREE)} ft from the first on ${apart.join(', ')}. A third on ${apart.length > 1 ? 'those' : 'it'} after a wait.`);
      job.wait(r.uniform(1300, 1700));
      for (const name of apart) occupyAgain(name);
    }
    job.wait(120).endSurvey();
    for (const [name, all] of occupied) published.set(name, { n: all.reduce((t, p) => t + p.n, 0) / all.length, e: all.reduce((t, p) => t + p.e, 0) / all.length, z: all.reduce((t, p) => t + p.z, 0) / all.length });
    book.add(SEARCH_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }
  // The office holds the mean of each mark's occupations, and the controller carries those from here on.
  book.add(TIES_WRITTEN, CONTROL_FILE, `${['1', '2', '3', '4'].map((n) => csvRow(n, published.get(n)!, 'CP')).join('\n')}\n`);
  const { center, turn } = fromNails(published.get('50')!, published.get('51')!);

  // ---------------------------------------------------------------- the tract, worked out from the nails as measured
  /** A place on the map: its bearing from the center, turned to the grid, and its ground distance. */
  const at = (q: Quadrant, feet: number): Grid => polar(center, B(q) + turn, G(feet));
  const design = new Map<string, Grid>();
  for (const [k, q] of RADIALS.entries()) {
    design.set(outerName(k), at(q, OUTER));
    design.set(innerName(k), at(q, INNER));
  }
  design.set('CTR', center);
  const place = (name: string) => ({ name: `P${name}`, code: 'CALC', pos: on(design.get(name)!), noElevation: true });
  const cornerId = (name: string) => {
    const k = (Number(name) % 100) - 1;
    const [a, b] = parts(k);
    if (name.startsWith('1')) return `Lots ${a} and ${b}, on the tract line`;
    return k === 0 || k === 12 ? `Lots ${a} and ${b}, on the inner circle` : `Lots ${a}, ${b} and 13`;
  };
  /** How far each pipe's top is left out of the ground, feet. */
  const up = rng.fork('up');
  const pipeUp = new Map<string, number>();
  for (const name of design.keys()) if (name !== 'CTR') pipeUp.set(name, Math.round(up.uniform(0, 0.25) * 20) / 20);
  /**
   * Where a mark really ends up when it is staked from an instrument until the
   * controller shows it on its place: the setup carries what its station and
   * backsight are off by, and the mark goes in the ground with that.
   */
  const staked = (station: string, backsight: string, held: Map<string, Grid>, want: Grid): Grid => {
    const [s, b] = [held.get(station)!, held.get(backsight)!];
    const [ts, tb] = [marks.get(station)!, marks.get(backsight)!];
    return polar(ts, azimuth(s, want) - (azimuth(s, b) - azimuth(ts, tb)), dist(s, want));
  };
  const setAttrs = (name: string): Attrs => ({ Action: 'Set new', Monument: 'Iron pipe', Size: '1/2 in.', Marking: `Tagged, ${NO_LS}`, 'Set in': 'Ground', Height: pipeUp.get(name)!, Corner: name.startsWith('1') ? 'Tract or subdivision boundary' : 'Lot corner', 'Corner ID': cornerId(name), 'Position from': 'Stakeout of computed point', Record: MAP });

  // ---------------------------------------------------------------- the office, June 2020
  /** The circle that fits a set of shots best. */
  const fitCircle = (pts: Grid[]) => {
    const mn = pts.reduce((s, p) => s + p.n, 0) / pts.length;
    const me = pts.reduce((s, p) => s + p.e, 0) / pts.length;
    let [suu, svv, suv, suuu, svvv, suvv, svuu] = [0, 0, 0, 0, 0, 0, 0];
    for (const p of pts) {
      const [u, v] = [p.e - me, p.n - mn];
      suu += u * u;
      svv += v * v;
      suv += u * v;
      suuu += u * u * u;
      svvv += v * v * v;
      suvv += u * v * v;
      svuu += v * u * u;
    }
    const [a, b, det] = [0.5 * (suuu + suvv), 0.5 * (svvv + svuu), suu * svv - suv * suv];
    const [uc, vc] = [(a * svv - b * suv) / det, (b * suu - a * suv) / det];
    return { at: { n: mn + vc, e: me + uc }, radius: Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length) };
  };
  const coords = (p: Grid) => `N ${(p.n / FT).toFixed(2)}  E ${(p.e / FT).toFixed(2)}`;
  const turned = dms(Math.abs(turn));
  {
    const [n50, n51] = [published.get('50')!, published.get('51')!];
    const spread = (name: string) => {
      const all = occupied.get(name)!;
      return `${all.length} occupations, ${all.map((p) => usft(dist(p, published.get(name)!))).join(' and ')} ft from their mean`;
    };
    const ring = fitCircle(curbShots);
    const gaps = curbShots.map((p) => dist(p, center) / FT / FACTOR - OUTER);
    const lines = [
      'ERRETT CIRCLE, TRACT 1611: THE TIES AND THE SEARCH OF 6/2/2020',
      SIMULATED,
      '',
      wrap(`Coordinates are California Coordinate System of 1983, zone 3, US survey feet, as the network gave them on 6/2/2020. Every spike and nail was occupied twice, more than an hour apart, and a third time where the two were more than ${usft(AGREE)} ft apart. The mean is held. Distances are on the ground: the grid distance divided by the combined factor ${FACTOR.toFixed(7)}, which is ${(Math.abs(FACTOR - 1) * 100).toFixed(4)} ft in 100 ft here.`),
      '',
      `THE TWO NAILS OF ${OLDER}`,
      ...NAILS.map(([name]) => `  ${name}   ${coords(published.get(name)!)}   ${spread(name)}`),
      `  51 to 50, measured:  ${bearing(azimuth(n51, n50))} on the grid,  ${gft(dist(n51, n50))} ft`,
      `  51 to 50, ${MAP}:   ${printed(BASIS)},  ${NAIL_TO_NAIL.toFixed(2)} ft`,
      wrap(`The nails are ${Math.abs(dist(n51, n50) / FT / FACTOR - NAIL_TO_NAIL).toFixed(2)} ft ${dist(n51, n50) / FT / FACTOR > NAIL_TO_NAIL ? 'farther apart' : 'closer together'} than the record. Both are held, and the bearing between them is held as ${printed(BASIS)}: a bearing of the map is ${turned} ${turn > 0 ? 'west' : 'east'} of the same line's grid bearing.`, '  '),
      '',
      'THE CENTER OF THE CIRCLE',
      `  PCTR  ${coords(center)}`,
      wrap(`On the line from 51 through 50, ${CENTER_TO_NAIL.toFixed(2)} ft past 50, as ${MAP} gives it from ${OLDER}. Worked out again here from the means: ${usft(dist(center, fieldCenter))} ft from the place staked on 6/2, which was dug to 1.5 ft, with the detector 25 ft around. No iron pipe (point 52). The center is held where the two nails put it.`, '  '),
      '',
      'THE BACK OF THE CURB',
      wrap(`${curbShots.length} shots round the block fit a circle of ${gft(ring.radius)} ft radius whose center is ${gft(dist(ring.at, center))} ft from PCTR. The tract line, the circle of ${OUTER.toFixed(2)} ft radius, is ${Math.min(...gaps).toFixed(1)} to ${Math.max(...gaps).toFixed(1)} ft inside the back of the curb all the way round.`, '  '),
      '',
      'THE SPIKES',
      ...['1', '2', '3', '4'].map((name) => `  ${name}    ${coords(published.get(name)!)}  elev ${usft(published.get(name)!.z)}   ${spread(name)}`),
      '',
    ];
    book.add(TIES_WRITTEN, 'EC TIES AND SEARCH 0604.txt', crlf(lines));
  }

  // ---------------------------------------------------------------- the drawing the pipes are staked from
  {
    const dxf = new Dxf().layer('TRACT', 7).layer('LOT', 3).layer('EASEMENT', 8, 'DASHED').layer('BASIS', 8, 'CENTER').layer('MON-FOUND', 1).layer('MON-SET', 5).layer('TEXT', 7).layer('TEXT-SMALL', 7).layer('NOTE', 2);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const c = xy(center);
    /** The angle CAD draws at, counterclockwise from east, for a grid azimuth. */
    const cad = (az: number) => wrap360(90 - az);
    /** Text that reads along a direction without being upside down. */
    const upright = (az: number) => {
      const a = cad(az);
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    /** A place for text to stand beside a line: a little off it, on the side the top of the text faces. */
    const beside = (p: Grid, along: number, gap: number) => polar(p, -upright(along), G(gap));
    const az = (k: number) => B(RADIALS[k]) + turn;
    dxf.circle('TRACT', c, OUTER * FACTOR);
    dxf.circle('EASEMENT', c, (OUTER - 10) * FACTOR);
    // The inner circle stops at the stem of lot 13.
    dxf.arc('LOT', c, INNER * FACTOR, cad(az(12)), cad(az(0)) + 360);
    for (const [k, q] of RADIALS.entries()) {
      dxf.line('LOT', xy(design.get(innerName(k))!), xy(design.get(outerName(k))!));
      const mid = beside(polar(center, az(k), G(100)), az(k), 0.9);
      dxf.text('TEXT-SMALL', xy(mid), 2.2, `${printed(q)} 100.00' (R)`, upright(az(k)), 1);
    }
    for (const [k, lot] of LOTS.entries()) {
      const mid = (az(k) + az(k + 1) + (az(k + 1) < az(k) ? 360 : 0)) / 2;
      dxf.text('TEXT', xy(polar(center, mid, G(104))), 5, `LOT ${lot}`, 0, 1);
      dxf.text('TEXT-SMALL', xy(polar(center, mid, G(154))), 2.2, "R=150.00' L=75.00'", upright(mid + 90), 1);
      dxf.text('TEXT-SMALL', xy(polar(center, mid, G(45.5))), 1.6, "L=25.00'", upright(mid + 90), 1);
    }
    const stem = (az(12) + az(0)) / 2;
    dxf.text('TEXT', xy(polar(center, stem - 90, G(14))), 5, 'LOT 13', 0, 1);
    dxf.text('TEXT-SMALL', xy(polar(center, stem, G(154))), 2.2, "L=42.49'", upright(stem + 90), 1);
    // The line the bearings rest on.
    const [n50, n51] = [published.get('50')!, published.get('51')!];
    dxf.line('BASIS', c, xy(n51));
    dxf.text('TEXT-SMALL', xy(beside(polar(center, stem, G(285)), stem, 0.9)), 2.2, `${printed(BASIS)} 420.36' (${OLDER})`, upright(stem), 1);
    dxf.text('TEXT-SMALL', xy(beside(polar(n50, stem, G(98)), stem, 0.9)), 2.2, `${printed(BASIS)} 195.69' (${OLDER})  BASIS OF BEARINGS`, upright(stem), 1);
    for (const n of [n50, n51]) dxf.circle('MON-FOUND', xy(n), 1.2);
    dxf.text('TEXT-SMALL', [n50.e / FT + 3, n50.n / FT], 2, '50  FD NAIL IN TOP OF CURB').text('TEXT-SMALL', [n51.e / FT + 3, n51.n / FT], 2, '51  FD NAIL IN TOP OF CURB');
    dxf.line('TEXT', [c[0] - 3, c[1]], [c[0] + 3, c[1]]).line('TEXT', [c[0], c[1] - 3], [c[0], c[1] + 3]);
    dxf.text('TEXT-SMALL', [c[0] + 4, c[1] + 3], 2, 'PCTR  NOT FOUND');
    for (const k of RADIALS.keys())
      for (const name of [outerName(k), innerName(k)]) {
        const p = xy(design.get(name)!);
        dxf.circle('MON-SET', p, 0.9).circle('MON-SET', p, 0.5);
        dxf.text('TEXT-SMALL', xy(polar(design.get(name)!, az(k) + (name.startsWith('1') ? 0 : 180), G(name.startsWith('1') ? 3 : 6))), 1.8, `P${name}`, 0, 1);
      }
    const notes = [
      `TRACT NO. 1611, ERRETT CIRCLE, ${MAP}, DRAWN FROM THE MAP'S OWN FIGURES FOR STAKING`,
      SIMULATED.toUpperCase(),
      `HELD: THE TWO NAILS OF ${OLDER} AS TIED 6/2/2020. A BEARING OF THE MAP IS ${turned} ${turn > 0 ? 'WEST' : 'EAST'} OF ITS GRID BEARING.`,
      'ONE RING: FOUND. TWO RINGS: TO BE SET, 1/2 IN. IRON PIPE. CROSS: SEARCHED FOR, NOT FOUND.',
      'DASHED: 10 FT PUBLIC UTILITY AND PRIVATE STORM DRAIN EASEMENT.',
    ];
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [c[0] + 175, c[1] + 140 - i * 7], 3.6, text);
    book.add(DRAWN, DRAWING_FILE, dxf.toString());
  }

  // ============================================================ 11/15/2022, first thing: are the spikes where they were
  const again = new Map<string, StoredPoint>();
  {
    const job = new Job({ name: 'EC 1115', zone, project: PROJECT, created: '2022-11-14T16:10:35', controllerSerial: kit.controller, projectHeight: ellipsoidal(on(MIDDLE)), geoidN: site.geoidN, rng: rng.fork('EC 1115'), linked: [CONTROL_FILE], mapFiles: [DRAWING_FILE], software: SOFTWARE_2022 });
    for (const name of ['1', '2', '3', '4']) job.keyIn({ name, code: 'CP', pos: published.get(name)!, from: CONTROL_FILE, attrs: spike });
    job.open(`${SET_DAY}T07:34:50`);
    job.note('Setting the lot corners of Tract 1611 today. First a look at the spikes of 6/2/2020 with the network rover, before the instrument goes on them.');
    const crew = new Crew({ job, ground, mode: 'rtk', next: 2000, rng: rng.fork('crew EC 1115'), marks, blunder: 0, walk: 1.1, sky: () => 0.15 });
    const r = crew.rng;
    job.wait(400).startNetworkRtk({ rover: kit.rover, ...caster, near: on(MIDDLE) });
    crew.standAt(polar(MIDDLE, 185, 52));
    for (const name of ['1', '4', '3', '2']) {
      // The spikes are under two winters of grass.
      job.wait(r.uniform(150, 420));
      again.set(name, crew.check(name));
    }
    const worst = Math.max(...[...again].map(([name, p]) => dist(p, published.get(name)!)));
    job.wait(r.uniform(120, 240));
    job.note(`All four spikes found. The most any of them differs from 2020 is ${usft(worst)} ft. Holding the 2020 values.`);
    job.wait(60).endSurvey();
    book.add(SET_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 11/15/2022: the pipes, from the center
  const stored = new Map<string, StoredPoint>();
  const tie2 = new Map<string, StoredPoint>();
  {
    const rod: Target = { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(5.0), remoteId: 3 };
    const job = new Job({ name: 'EC 1115 TS', zone, project: PROJECT, created: '2022-11-14T16:14:20', controllerSerial: kit.controller, projectHeight: ellipsoidal(on(MIDDLE)), geoidN: site.geoidN, rng: rng.fork('EC 1115 TS'), linked: [CONTROL_FILE], mapFiles: [DRAWING_FILE], software: SOFTWARE_2022 });
    for (const name of ['1', '2', '3', '4']) job.keyIn({ name, code: 'CP', pos: published.get(name)!, from: CONTROL_FILE, attrs: spike });
    const crew = new Crew({ job, ground, mode: 'ts', next: 5000, rng: rng.fork('crew EC 1115 TS'), marks, rod, settle: [18, 36], blunder: 0, checkSetups: false, walk: 1.0 });
    const r = crew.rng;
    job.open(`${SET_DAY}T08:38:10`);
    job.note('Total station on spike 1, backsight 3 across the lot. A hub at the center first, staked from the drawing, then the instrument goes on the hub and every pipe is turned off from there: 50.00 ft and 150.00 ft out on each of the thirteen lot lines.');
    job.wait(840).connect(kit.gun, { pressure: 1018, temperature: 9 });
    const occupy = (station: string, backsight: string) => {
      crew.standAt(marks.get(station)!);
      crew.setup(station, backsight);
    };
    occupy('1', '3');
    job.wait(r.uniform(120, 240));
    crew.check('2');
    crew.check('4');
    // Stake the center, drive the hub, tack it, and measure the tack.
    const held = new Map<string, Grid>(published);
    job.wait(r.uniform(700, 1000));
    marks.set('5', on(staked('1', '3', held, near(center, 0.002)), 0.03));
    held.set('5', crew.shot('TRV', marks.get('5')!, { name: '5', design: place('CTR'), attrs: { Mark: 'Hub and tack' }, note: 'Hub and tack at the center of the circle. The lath of 2020 is gone.' }));
    // A pipe is driven and checked until the controller has its top within a hundredth or so of the place staked.
    for (const [name, high] of pipeUp) marks.set(name, on(staked('5', '1', held, near(design.get(name)!, 0.0025)), high * FT));
    occupy('5', '1');
    job.wait(r.uniform(120, 240));
    crew.check('3');
    crew.check('2');
    const setPipe = (name: string, note?: string) => {
      // Stake it, drive the pipe, check the top against the stake-out, tag it.
      job.wait(r.uniform(300, 520));
      stored.set(name, crew.shot('SET', marks.get(name)!, { name, kind: 'stake', design: place(name), attrs: setAttrs(name), note }));
    };
    // Round the inner circle, then out to the tract line and back round the other way.
    for (const k of RADIALS.keys()) setPipe(innerName(k), k === 0 ? 'West side of the stem of lot 13.' : k === 12 ? 'East side of the stem of lot 13.' : undefined);
    job.wait(r.uniform(120, 240));
    crew.check('1');
    job.note('Inner circle done. Backsight checked. Out to the tract line.');
    for (const k of [...RADIALS.keys()].reverse()) setPipe(outerName(k), k === 12 ? 'East side of the stem of lot 13, on the tract line.' : k === 6 ? `On the line between lots 9 and 10, which is ${printed(BASIS)}, the bearing the map rests on.` : k === 0 ? 'West side of the stem of lot 13, on the tract line.' : undefined);
    job.wait(r.uniform(120, 240));
    crew.check('1');
    crew.check('3');
    // Lunch, then the instrument goes out to the rim for a second look at the tract line.
    job.wait(r.uniform(2100, 2700));
    job.note('Every pipe on the tract line tied again from the rim: the east half from spike 2, the west half from spike 4.');
    occupy('2', '4');
    job.wait(r.uniform(120, 240));
    crew.check('3');
    for (const k of [7, 8, 9, 10, 11, 12]) {
      job.wait(r.uniform(40, 110));
      tie2.set(outerName(k), crew.check(outerName(k)));
    }
    occupy('4', '2');
    job.wait(r.uniform(120, 240));
    crew.check('1');
    for (const k of [0, 1, 2, 3, 4, 5, 6]) {
      job.wait(r.uniform(40, 110));
      tie2.set(outerName(k), crew.check(outerName(k)));
    }
    const worst = Math.max(...[...tie2].map(([name, p]) => dist(p, stored.get(name)!)));
    job.wait(r.uniform(200, 400));
    job.note(`Second ties agree with the first within ${usft(worst)} ft. 26 pipes set and tagged. Hub pulled.`);
    job.wait(600);
    book.add(SET_DAY, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- what was set, against the map
  {
    const g = (a: string, b: string) => dist(stored.get(a)!, stored.get(b)!) / FT / FACTOR;
    const chord = (radius: number, arc: number) => 2 * radius * Math.sin(arc / radius / 2);
    const off = (name: string) => dist(stored.get(name)!, design.get(name)!) / FT;
    const row = (name: string) => `  ${name}  ${cornerId(name).padEnd(38)} ${(stored.get(name)!.n / FT).toFixed(2)}  ${(stored.get(name)!.e / FT).toFixed(2)}   ${off(name).toFixed(2)}${tie2.has(name) ? `    ${usft(dist(tie2.get(name)!, stored.get(name)!))}` : ''}`;
    interface Line {
      what: string;
      measured: number;
      record: number;
    }
    const lines: Line[] = [];
    for (const [k, q] of RADIALS.entries()) lines.push({ what: `${innerName(k)} to ${outerName(k)}  ${printed(q)}`, measured: g(innerName(k), outerName(k)), record: 100 });
    const arcs: Line[] = [];
    for (const [k, lot] of LOTS.entries()) {
      arcs.push({ what: `${outerName(k)} to ${outerName(k + 1)}  lot ${lot}, tract line, arc 75.00`, measured: g(outerName(k), outerName(k + 1)), record: chord(OUTER, 75) });
      arcs.push({ what: `${innerName(k)} to ${innerName(k + 1)}  lot ${lot}, inner circle, arc 25.00`, measured: g(innerName(k), innerName(k + 1)), record: chord(INNER, 25) });
    }
    arcs.push({ what: `${outerName(12)} to ${outerName(0)}  stem of lot 13, tract line, arc 42.49`, measured: g(outerName(12), outerName(0)), record: chord(OUTER, 42.49) });
    const show = (l: Line) => `  ${l.what.padEnd(50)} ${l.measured.toFixed(2).padStart(7)}  ${l.record.toFixed(2).padStart(7)}  ${(l.measured - l.record >= 0 ? '+' : '') + (l.measured - l.record).toFixed(2)}`;
    const worstLine = Math.max(...[...lines, ...arcs].map((l) => Math.abs(l.measured - l.record)));
    const text = [
      `ERRETT CIRCLE, TRACT 1611: WHAT WAS SET ON 11/15/2022, AGAINST ${MAP}`,
      SIMULATED,
      '',
      wrap(`Coordinates are California Coordinate System of 1983, zone 3, US survey feet, on the spikes of 6/2/2020. Distances are on the ground: the grid distance divided by the combined factor ${FACTOR.toFixed(7)}. Each pipe is a 1/2 in. iron pipe with a tag. "Off" is how far the finished pipe is from the place staked. "Again" is how far the second tie, from spike 2 or 4 at the rim, is from the first, from the hub at the center.`),
      '',
      'THE SPIKES, 29 MONTHS ON',
      ...[...again].map(([name, p]) => `  ${name.padEnd(3)} by GNSS on 11/15/2022: ${usft(dist(p, published.get(name)!))} ft from its value of 6/2/2020`),
      '',
      'THE PIPES',
      `  ${'pt'.padEnd(4)} ${'corner'.padEnd(38)} ${'north'.padEnd(11)} ${'east'.padEnd(11)}  off   again`,
      '  On the tract line',
      ...[...RADIALS.keys()].map((k) => row(outerName(k))),
      '  On the inner circle',
      ...[...RADIALS.keys()].map((k) => row(innerName(k))),
      '',
      'THE LOT LINES: PIPE TO PIPE, MEASURED, AGAINST THE MAP',
      `  ${'line'.padEnd(50)} ${'meas.'.padStart(7)}  ${'map'.padStart(7)}`,
      ...lines.map(show),
      '',
      'THE CURVES: CHORD FROM PIPE TO PIPE, MEASURED, AGAINST THE CHORD OF THE MAP\'S ARC',
      `  ${'chord'.padEnd(50)} ${'meas.'.padStart(7)}  ${'map'.padStart(7)}`,
      ...arcs.map(show),
      '',
      wrap(`No line between two pipes differs from the map's figure by more than ${worstLine.toFixed(2)} ft.`),
      '',
    ];
    book.add(SET_WRITTEN, 'EC SET AND 139M33.txt', crlf(text));
  }

  // ---------------------------------------------------------------- what the map shows
  {
    const text = [
      'TRACT NO. 1611, ERRETT CIRCLE: WHAT THE MAP SHOWS',
      SIMULATED,
      '',
      wrap(`The subdivision map in Volume 139 of Maps at page 33, Santa Cruz County Records: five sheets dated September 7, 2022, filed in July 2024. In the City of Santa Cruz. It divides what was Assessor's parcel 004-151-01. The county's copy is at ${COUNTY_COPY}. What follows was read off it for this simulation. The surveyor, the owner and the license number on the pipes are left out on purpose.`),
      '',
      'BASIS OF BEARINGS',
      wrap(`${printed(BASIS)} between points shown on the map and on the map in Volume 107 of Maps at page 08 (${OLDER}).`, '  '),
      '',
      'FOUND',
      wrap(`Two nails in the top of the curb per ${OLDER}, in Woodrow Avenue (100 ft wide, previously Garfield Avenue), ${NAIL_TO_NAIL.toFixed(2)} ft apart on that bearing. Points 50 and 51 here.`, '  '),
      '',
      'SEARCHED FOR, NOT FOUND',
      wrap(`The iron pipe of ${OLDER} at the center of the circle, ${CENTER_TO_NAIL.toFixed(2)} ft ${printed(BASIS)} from the northern nail. Point 52 here.`, '  '),
      '',
      'THE TRACT',
      wrap('A whole circle of 150.00 ft radius, 942.478 ft round. Errett Circle, the street, rings it. Woodrow Avenue (100 ft) meets the circle from the south, and California, Younglove and Pendegast Avenues (75 ft each) from the north-east, north-west and west.', '  '),
      '',
      'LOTS 1 TO 12',
      wrap('Each has 75.00 ft of the tract line (a delta of 28°38\'51" or 52"), 25.00 ft of the inner circle of 50.00 ft radius, and two radial lines of 100.00 ft. 5,000 sq ft each.', '  '),
      '',
      'LOT 13',
      wrap('The inner circle and a stem out to the tract line, 42.49 ft wide there (a delta of 16°13\'41"), between the first and last of the radial lines below. 10,686 sq ft. The map says the homeowners\' association is to own it.', '  '),
      '',
      'THE RADIAL LINES, FROM THE CENTER, GOING ROUND FROM THE WEST SIDE OF THE STEM',
      ...RADIALS.map((q, k) => `  ${printed(q)}   between lot ${parts(k)[0]} and lot ${parts(k)[1]}${k === 0 || k === 12 ? ' (the stem)' : ''}   pipes ${innerName(k)} and ${outerName(k)}`),
      '',
      'SET',
      wrap('A 1/2 in. iron pipe, tagged, at each end of each radial line: 26 pipes.', '  '),
      '',
      'EASEMENTS',
      wrap('A 10 ft public utility and private storm drain easement inside the tract line. A 5 ft private storm drain easement along the line between lots 5 and 6. Public sidewalk easements across the fronts of lots 12, 1 and 2, with their own courses on sheet 4. None of these is staked here.', '  '),
      '',
    ];
    book.add(SET_WRITTEN, '139M33 WHAT THE MAP SHOWS.txt', crlf(text));
  }

  return book;
}
