// Street monuments kept through a paving job that never was: seven brass disks
// in the pavement of Mount Hermon Road and Scotts Valley Drive, in Scotts
// Valley, California, tied out before the grinder and set again after it.
//
// Real: the monuments, what each one is and where, from the county's own
// monument preservation map, Volume 122 of Maps, page 27, filed in 2014. The
// curbs, medians and streets, picked from the county's aerial photo of 2025.
//
// Made up: the paving, which nobody has planned, and all that follows from it.
// The crew, its days and nights, every measurement, the marks in the curbs, and
// what is said to have happened to each monument. The map's coordinates are
// moved by about what the ground has moved since, as a crew on today's
// satellite network would find them.

import { Book, SIMULATED } from '../lib/book.ts';
import { cornerSheet, type SheetTie } from '../lib/cornersheet.ts';
import { Crew, ft, type LineWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { FT, RAD, ZONES, azimuth, bearing, combinedScale, dist, polar, wrap360, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { along, arc, lengthOf, project, side, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

type P = [number, number];

/** The origin of the picks below: E 6116640, N 1841880 US survey feet, zone 3. */
const LAT = 37.043342464664924;
const LON = -122.02483792392898;
const O: Grid = { e: 6116640 * FT, n: 1841880 * FT };

const MAP = '122 M 27';
const MAP_LINK = 'https://sczftp.co.santa-cruz.ca.us/public/folder/5etncsud4kkl6exxtlr6ca/Record%20of%20Surveys/VOL122/122M27.pdf';
/** The map's printed coordinates of the punch marks, feet, north and east. */
const PRINTED: Record<string, P> = {
  17: [1842519.43, 6116061.68], 18: [1842154.69, 6116352.05], 19: [1841933.85, 6116493.87], 20: [1841826.93, 6116556.11], 22: [1841459.62, 6116686.98], 23: [1841324.85, 6116726.49],
  24: [1841968.83, 6116738.85], 25: [1842116.12, 6116877.52], 27: [1842209.55, 6116983.84], 28: [1842232.98, 6117018.16],
};
/** How far the ground has gone from the map's coordinates to today's, feet north and east: this side of the San Andreas fault moves north-west. */
const MOVED = { n: 0.39, e: -0.44 };

interface Monument {
  /** Where on the street it is. */
  where: string;
  /** What it marks. */
  role: string;
  corner: string;
  /** How far the disk is from the record centerline, as the map says it. */
  off?: string;
  /** How far the disk is below the pavement, feet. */
  deep: number;
  /** What the made-up paving did to it. */
  after?: 'found' | 'buried' | 'gone' | 'struck';
}
const MONUMENTS: Record<string, Monument> = {
  18: { where: 'Mount Hermon Road, 262 ft north-west of monument 19, along the south-west edge of the raised median', role: 'End of the curve of 2,291.90 ft radius', corner: 'Curve point', off: 'S 53°20\'35" W, 0.06 ft', deep: 0.55, after: 'found' },
  19: { where: 'Mount Hermon Road, north-west leg of the intersection with Scotts Valley Drive, in the left turn lanes', role: 'Beginning of the curve of 1,400.00 ft radius', corner: 'Curve point', deep: 0.62, after: 'gone' },
  20: { where: 'The middle of the intersection of Mount Hermon Road and Scotts Valley Drive', role: 'Where the two centerlines meet', corner: 'Centerline intersection', off: 'N 62°22\'16" E, 0.10 ft', deep: 0.71, after: 'gone' },
  22: { where: 'Mount Hermon Road, in the median, 390 ft south of monument 20', role: 'Where the curves of 1,400.00 and 750.00 ft radius meet', corner: 'Curve point', deep: 0.35 },
  23: { where: 'Mount Hermon Road, at the median, 140 ft south of monument 22', role: 'On the curve of 750.00 ft radius', corner: 'Curve point', off: 'N 17°52\'42" E, 0.12 ft', deep: 0.4 },
  24: { where: 'Scotts Valley Drive, 231 ft north-east of monument 20, on the line of the left turn lane', role: 'End of the curve of 750.00 ft radius', corner: 'Curve point', off: 'N 12°29\'57" W, 0.06 ft', deep: 0.48, after: 'buried' },
  25: { where: 'Scotts Valley Drive, 202 ft north-east of monument 24, in the inside lane', role: 'Beginning of the curve of 750.00 ft radius', corner: 'Curve point', off: 'N 31°41\'42" W, 0.13 ft', deep: 0.58, after: 'gone' },
  27: { where: 'Scotts Valley Drive, in the intersection with Bean Creek Road', role: 'On the curve of 750.00 ft radius', corner: 'Curve point', off: '0.17 ft north-west along the radial line', deep: 0.66, after: 'struck' },
  28: { where: 'Scotts Valley Drive, north-east leg of the intersection with Bean Creek Road, at the edge of the crosswalk', role: 'On the curve of 750.00 ft radius', corner: 'Curve point', off: 'N 24°21\'14" W, 0.20 ft', deep: 0.52, after: 'buried' },
};
const IN_ROAD = ['18', '19', '20', '24', '25', '27', '28'];
const IN_MEDIAN = ['22', '23'];

/** Curbs as picked from the photo, and which side of each the street is on. */
const CURBS: Record<string, { line: P[]; street: 1 | -1 }> = {
  west: { street: -1, line: [[-110.2, 95], [-105.7, 88], [-100.2, 80], [-95, 73], [-90.2, 66], [-86.5, 60], [-79.2, 49], [-71.8, 38], [-66.2, 30], [-62.8, 24], [-58.5, 16], [-54.5, 8], [-52.5, 4], [-50.3, -0.7], [-49.4, -4.7], [-49.4, -7], [-50, -10.7], [-51.3, -13.7], [-53.7, -16.5], [-56.7, -18.6], [-60, -20.6], [-66, -23.6]] },
  north: { street: 1, line: [[-82.3, 102], [-77.3, 95.3], [-72.7, 88.7], [-70, 84.7], [-63.7, 76], [-55, 64], [-49.2, 54], [-42.2, 44], [-36.2, 34], [-33, 28], [-31, 25], [-28.3, 21], [-26.5, 18.3], [-24.3, 16.3], [-21.7, 14.7], [-18.7, 13.3], [-16.3, 12.7], [-13.3, 12.6], [-10.3, 13.3], [-6.7, 15.3], [-2.7, 17.8], [1.3, 20.3], [4, 22.2], [12, 29], [20, 35.6], [25.3, 39.7], [30.7, 43.7], [36, 47.8], [42.3, 53.7], [50, 62.2], [56.3, 68.7], [60, 72.7], [64, 77.3], [68, 81], [73.3, 85.8], [79.7, 91.3], [86, 97], [89.7, 101], [91, 103.7], [91.7, 106], [91.5, 108.3], [90.8, 110.7], [89.4, 113.3], [85.6, 118.9], [80, 126.7]] },
  corner: { street: 1, line: [[89.4, 130], [93.3, 125], [96.7, 121.4], [100, 119.5], [103.3, 118.9], [106.3, 119.5], [110, 122.2], [116.1, 126.1], [122.2, 130]] },
  east: { street: -1, line: [[-4.3, -28], [-4.1, -24], [-3.3, -21.3], [-1.8, -17.7], [0, -14.3], [2.7, -10.8], [6, -8], [10, -5.3], [14.7, -2.3], [18.7, 1], [22, 4], [28, 8.8]] },
  // Under the oaks, where satellites are not to be had.
  trees: { street: -1, line: [[28, 8.8], [39.3, 18], [44, 21.2], [49, 25], [54, 29.2], [60, 34.8], [67, 42.2], [77.9, 53.6], [87.9, 64.8], [98.7, 75.6]] },
  far: { street: -1, line: [[98.7, 75.6], [105.3, 81.3], [109.3, 84.3], [114, 87.6], [118.7, 91], [123, 94], [128.7, 98], [133.3, 101.7], [140, 107]] },
  south: { street: -1, line: [[-62, -41], [-57, -38.8], [-53.3, -37.2], [-49.7, -36.2], [-46, -35.8], [-42, -36.2], [-38.7, -37.3], [-35.7, -39.3], [-33, -41.7], [-30.7, -45], [-29, -48.7], [-27.3, -52.3], [-25.3, -56.7], [-23.3, -61.3]] },
};
const MEDIANS: Record<string, P[]> = {
  'north, west side': [[-103.7, 102], [-100, 95.7], [-95, 91.7], [-89, 86], [-83, 81], [-78.7, 75.7], [-74.7, 70], [-70.8, 64], [-44.8, 22], [-37, 8], [-33.2, 0.4]],
  'north, east side': [[-98.2, 102], [-92, 93.3], [-84, 84.7], [-77.3, 75], [-73.3, 68.7], [-69.7, 64], [-43.8, 22.3], [-35.5, 8], [-32.3, 0.4]],
  island: [[-26.2, 9.8], [-20.3, 6.8], [-17.3, 6.2], [-13.8, 5.8], [-16.7, 3.8], [-19.7, 2], [-22, 0.8], [-22.7, 1.7], [-24, 4.5], [-26.2, 9.8]],
  south: [[-20.3, -47.3], [-22.3, -42], [-24.3, -37], [-24.4, -35.4], [-22.7, -34.2], [-21.5, -35.7], [-20, -38.3], [-17, -46]],
  'drive, south side': [[-9.3, -7.8], [13.2, 7], [22, 14.7], [35.3, 25.3], [50.7, 38.7], [54, 41.5], [60.7, 50], [63.3, 55], [67.3, 60.3], [74, 67.3], [82, 75.7], [88, 81], [92, 84.8], [96.9, 88.6]],
  'drive, north side': [[-9.8, -7], [12.6, 7.9], [21.4, 15.5], [34.7, 26.1], [50, 39.5], [53.3, 42.2], [59.9, 50.6], [62.5, 55.5], [66.6, 61], [73.3, 68], [81.3, 76.4], [87.4, 81.8], [91.4, 85.5], [96.5, 89.2]],
  'drive, far': [[136.7, 120.7], [128, 113.3], [118, 106.3], [116.7, 105.7], [117.3, 105.1], [128.3, 111.8], [138, 118.2]],
};
const CONTROL_AT: Record<string, P> = { 501: [-21.5, 3.6], 502: [-51.3, -3.6], 503: [-62.6, 76.6], 504: [15.2, -2.9], 505: [61.3, 75.7], 506: [127.2, 95.9] };
/** Four marks round each monument, picked where the curbs give wide angles, with what each is cut or set as. */
const KINDS: Record<'lead' | 'nail' | 'cross', { tie: string; what: string }> = {
  lead: { tie: 'Lead and tack', what: 'Lead and tack with brass tag' },
  nail: { tie: 'Nail and tag', what: 'Nail with brass tag' },
  cross: { tie: 'Chiseled cross', what: 'Cross chiseled' },
};
const TIES_AT: Record<string, { on: string; at: P; kind: keyof typeof KINDS; where: string }[]> = {
  18: [{ on: 'west', at: [-107, 90.1], kind: 'lead', where: 'south-west curb' }, { on: 'north', at: [-72.7, 88.7], kind: 'lead', where: 'north-east curb' }, { on: 'north', at: [-63.7, 76], kind: 'cross', where: 'north-east curb, in front of 503' }, { on: 'west', at: [-94.3, 72], kind: 'nail', where: 'south-west curb by the light pole' }],
  19: [{ on: 'west', at: [-62.8, 24], kind: 'lead', where: 'south-west curb' }, { on: 'north', at: [-36.2, 34], kind: 'lead', where: 'north-east curb' }, { on: 'north', at: [-28.3, 21], kind: 'cross', where: 'curb at the start of the return' }, { on: 'west', at: [-52.5, 4], kind: 'nail', where: 'south-west curb' }],
  20: [{ on: 'west', at: [-51.3, -13.7], kind: 'lead', where: 'curb return, west corner' }, { on: 'island', at: [-19.7, 2], kind: 'cross', where: 'curb of the island, north corner' }, { on: 'east', at: [-1.8, -17.7], kind: 'lead', where: 'curb return, east corner' }, { on: 'south', at: [-35.7, -39.3], kind: 'nail', where: 'curb return, south corner' }],
  24: [{ on: 'north', at: [20, 35.6], kind: 'lead', where: 'north-west curb' }, { on: 'north', at: [36, 47.8], kind: 'lead', where: 'north-west curb' }, { on: 'trees', at: [44, 21.2], kind: 'nail', where: 'south-east curb at the driveway' }, { on: 'east', at: [22, 4], kind: 'cross', where: 'south-east curb' }],
  25: [{ on: 'north', at: [60, 72.7], kind: 'lead', where: 'north-west curb, in front of 505' }, { on: 'north', at: [73.3, 85.8], kind: 'nail', where: 'north-west curb' }, { on: 'trees', at: [87.9, 64.8], kind: 'lead', where: 'south-east curb under the oaks' }, { on: 'trees', at: [77.9, 53.6], kind: 'lead', where: 'south-east curb under the oaks' }],
  27: [{ on: 'north', at: [91, 103.7], kind: 'lead', where: 'curb return, west corner of Bean Creek Road' }, { on: 'corner', at: [100, 119.5], kind: 'lead', where: 'curb return, north corner of Bean Creek Road' }, { on: 'far', at: [123, 94], kind: 'cross', where: 'south-east curb at the signal' }, { on: 'far', at: [109.3, 84.3], kind: 'nail', where: 'south-east curb' }],
  28: [{ on: 'corner', at: [106.3, 119.5], kind: 'nail', where: 'curb return, north corner of Bean Creek Road' }, { on: 'corner', at: [116.1, 126.1], kind: 'lead', where: 'north-west curb' }, { on: 'far', at: [133.3, 101.7], kind: 'lead', where: 'south-east curb' }, { on: 'far', at: [118.7, 91], kind: 'cross', where: 'south-east curb' }],
};
/** The mark the made-up paving took with it. */
const LOST = '25B';
/** The disk of 27 after a machine leaned on its well: this many feet, this way. */
const STRUCK = { feet: 0.08, az: 57 };

const DAY = { request: '2026-07-13', gps: '2026-07-14', traverse: '2026-07-15', first: '2026-07-16', second: '2026-07-20', sheets: '2026-07-23', search: '2026-08-31', reset: '2026-09-10', office: '2026-09-16' };
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const NO_LS = 'license number left out here';

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const site = await Site.open({ zone, lat: LAT, lon: LON, halfN: 230, halfE: 200, pixel: 1, seed: 'mount hermon monuments', osm: false });
  const root = new Rng('mount hermon monuments');
  const at = ([e, n]: P): Grid => ({ e: O.e + e, n: O.n + n });
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const signed = (v: number, places = 2) => (Number(v.toFixed(places)) === 0 ? (0).toFixed(places).padStart(places + 3) : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(places)}`);

  // ---------------------------------------------------------------- the street
  const curbs = new Map(Object.entries(CURBS).map(([k, c]) => [k, { line: c.line.map(at), street: c.street }]));
  const medians = new Map(Object.entries(MEDIANS).map(([k, l]) => [k, l.map(at)]));
  /** The top of a curb: half a foot over the gutter, which the lidar has a step out in the street. */
  const curbTop = (line: Line, street: number) => (p: Grid) => {
    const a = along(line, project(line, p).s);
    return site.z(side(a.p, a.az, street * 1.2)) - 0.02 + ft(0.5);
  };
  const medianTop = (p: Grid) => site.z(p) + ft(0.3);

  // ---------------------------------------------------------------- marks, where they really are
  const marks = new Map<string, Grid3>();
  {
    const r = root.fork('monuments');
    for (const k of [...IN_ROAD, ...IN_MEDIAN]) {
      const [n, e] = PRINTED[k];
      const p = { n: (n + MOVED.n) * FT + r.normal(0, 0.003), e: (e + MOVED.e) * FT + r.normal(0, 0.003) };
      marks.set(k, { ...p, z: site.z(p) - ft(MONUMENTS[k].deep) });
    }
    for (const [k, p] of Object.entries(CONTROL_AT)) marks.set(k, { ...at(p), z: site.z(at(p)) + 0.004 });
    for (const [k, list] of Object.entries(TIES_AT))
      list.forEach((t, i) => {
        const curb = curbs.get(t.on);
        const line = curb?.line ?? medians.get(t.on)!;
        const a = along(line, project(line, at(t.at)).s);
        // A hand back from the face of the curb. The island is walked round clockwise: its middle is on the right.
        const p = side(a.p, a.az, (curb ? -curb.street : 1) * 0.08);
        marks.set(`${k}${'ABCD'[i]}`, { ...p, z: curb ? curbTop(line, curb.street)(p) : medianTop(p) });
      });
  }
  const CONTROL = Object.keys(CONTROL_AT);
  const scale = combinedScale(zone, O.n, O.e, site.z(O) + site.geoidN(LAT, LON));
  /** A steel tape held level between two marks, read to the hundredth. A reading that is off is taken again. */
  const taper = root.fork('tape');
  const tape = (a: Grid, b: Grid) => Number((dist(a, b) / scale / FT + taper.bounded(0, 0.006, 2)).toFixed(2));
  interface Tie { name: string; of: string; kind: keyof typeof KINDS; where: string; before: number; after?: number; lost: boolean }
  const ties: Tie[] = Object.entries(TIES_AT).flatMap(([k, list]) => list.map((t, i) => {
    const name = `${k}${'ABCD'[i]}`;
    return { name, of: k, kind: t.kind, where: t.where, before: tape(marks.get(k)!, marks.get(name)!), lost: name === LOST };
  }));

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'ca-mount-hermon-monuments',
    name: 'Mount Hermon Road Street Monuments',
    blurb: 'Seven brass disks in the pavement, tied out before a road is ground and paved and set again after: angles in sets, taped ties to the curbs, a corner record sheet for each one before and after.',
    about: `Under the iron covers in Mount Hermon Road and Scotts Valley Drive are brass disks, each with a punch mark, that hold the centerlines every lot along the street was measured from. In 2014 Santa Cruz County had them found and mapped: Volume 122 of Maps, page 27, with a coordinate for each. When a street in California is ground and paved, the law wants such marks tied out first and set again after, with a record filed both times. This book is what that looks like in the field. The monuments, their descriptions and the map are real, and the curbs are where the county's aerial photo has them.

No paving is planned here that we know of, and no such survey was made or ordered. The paving, the crew, its nights in the closed lanes, every measurement, the marks in the curbs and what happened to each monument are made up. Nothing here says that any monument on this street is lost or disturbed. The corner record sheets say on their face that they are simulated and were never filed. The map's surveyor and firm are not named, and license numbers are left out.

What to look at: a sheet for each monument from July and again from September, with a sketch to scale and four distances that find it again. Angles turned in sets on both faces, and every monument looked at again from a second point. Three disks lost under the grinder, two paved over and dug out, one knocked a tenth of a foot out of place. And 12 years of the Pacific plate, about 0.6 ft, between the map's coordinates and today's.`,
    kind: 'Monument preservation and corner records',
    state: 'California',
    place: 'Mount Hermon Road at Scotts Valley Drive, Scotts Valley, Santa Cruz County',
    zone,
    sources: [
      `The monuments: Record of Survey, 122 Maps 27, Santa Cruz County (${MAP_LINK})`,
      'Curbs, medians and streets: aerial photo of 2025, County of Santa Cruz',
      'Ground: USGS 3D Elevation Program, 1 meter lidar',
      'What the law asks: California Business and Professions Code, section 8771 (https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=BPC&sectionNum=8771)',
      'Geoid: NGS GEOID18',
    ],
    tour: [
      'Open MONUMENT 20 AFTER.pdf from the file list: the sheet a surveyor would hand to the county, with the four distances taped before and after.',
      'Tap 20 on the map in MH 0716 TS.jxl. It was measured in two sets on both faces, and "All attributes" at the end of the card has what the sets scattered by.',
      'Tap 20X in MH 0831 TS.jxl: after the paving, nothing but broken concrete where the disk was.',
      'Tap 20R in MH 0910 TS.jxl: the new disk, how far its punch mark is from the old one\'s place, and what it is a reset of.',
      'Open MH REPORT.txt for the map\'s coordinates against today\'s, and every tie before and after.',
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
  const csv = (rows: [string, Grid3, string][]) => `${rows.map(([n, p, d]) => `${n},${usft(p.n, 3)},${usft(p.e, 3)},${usft(p.z, 3)},${d}`).join('\r\n')}\r\n`;

  // ============================================================ 7/13: what is asked, and what the records have
  book.add(DAY.request, 'MH REQUEST AND RECORDS.txt', crlf([
    'STREET MONUMENTS, MOUNT HERMON ROAD AND SCOTTS VALLEY DRIVE: THE REQUEST AND THE RECORD',
    SIMULATED,
    '',
    wrapText('There is no such request. The paving below was made up so that there would be something to keep the monuments from.'),
    '',
    'THE WORK (MADE UP)',
    wrapText('Grind 0.20 ft and pave the same: Mount Hermon Road from 100 ft north-west of monument 18 to the crosswalk south of Scotts Valley Drive, with the whole intersection, and Scotts Valley Drive from there to 150 ft past Bean Creek Road. Grinding from August 10, paving done by August 21. Curbs and medians stay.', '  '),
    '',
    'WHAT IS ASKED',
    wrapText('Find every survey monument inside the limits, tie each one to marks that will outlast the work, and give a corner record sheet for each before the grinder comes. After the paving find them again, set again what is lost, and give the second sheets.', '  '),
    wrapText('Business and Professions Code section 8771: monuments that control streets are to be located and referenced before a street is resurfaced, with a corner record or record of survey of the references filed; and set again in the new surface, or witnessed, with another filed before the work is certified complete.', '  '),
    '',
    'THE RECORD',
    wrapText(`Record of Survey, Volume 122 of Maps, page 27, filed July 2014, four sheets: "Project #19, monument preservation", for the County of Santa Cruz. The county's copy: ${MAP_LINK}`, '  '),
    wrapText('Twenty-nine monuments with grid coordinates, zone 3, NAD 83 (2011). The map says it shifted them from epoch 2010.00 by N 41°49\'13" W, 0.255 ft. The coordinates are of the punch marks as found, not of the centerline worked out from the older record: the distances between 25 and 26 and between 28 and 29 only fit that way.', '  '),
    '',
    'INSIDE THE LIMITS, IN THE PAVEMENT',
    '  no.   northing       easting        what the map has',
    ...IN_ROAD.map((k) => `  ${k}    ${PRINTED[k][0].toFixed(2)}     ${PRINTED[k][1].toFixed(2)}     found: brass disk with punch hole in street monument${MONUMENTS[k].off ? `\n                                         off the record centerline ${MONUMENTS[k].off}` : ''}`),
    '',
    'JUST OUTSIDE, IN THE MEDIAN SOUTH OF THE INTERSECTION: NOT TOUCHED BY THE WORK, GOOD TO CHECK ON',
    `  22    ${PRINTED['22'][0].toFixed(2)}     ${PRINTED['22'][1].toFixed(2)}     set for this map: county survey monument`,
    `  23    ${PRINTED['23'][0].toFixed(2)}     ${PRINTED['23'][1].toFixed(2)}     found: brass disk with punch hole in street monument\n                                         off the record centerline ${MONUMENTS['23'].off}`,
    '',
    wrapText('Monuments 21, 26 and 29 are pipes, a plug and a concrete post at the back of the right-of-way. They are out of the way of the work and not on the street, so nobody goes to them.', '  '),
    '',
    'PLAN',
    '  Tue 7/14   day     six control points in the walks, satellites, twice. Curbs from the walks, for the sketches.',
    '  Wed 7/15   day     angles between the six. Set the 28 tie marks in the curbs.',
    '  Thu 7/16   night   lanes closed 9 PM to 5 AM. Monuments 18, 19, 20, 22, 23.',
    '  Mon 7/20   night   24, 25, 27, 28.',
    '  Thu 7/23           sheets.',
    '',
  ]));

  // ---------------------------------------------------------------- how the jobs are run
  const kit = { controller: 'DAC235100742', rover: RECEIVERS.r12i('6318R00862'), gun: INSTRUMENTS.s7('37588214', 'S7 37588214') };
  const caster = { mount: 'NET_RTCM32_E17', host: '10.38.142.7', port: 2101 };
  const start = (o: { name: string; created: string; note: string; linked?: string[] }) => {
    const job = new Job({ name: o.name, zone, project: 'MOUNT HERMON MONUMENTS', created: o.created, controllerSerial: kit.controller, projectHeight: ft(560), geoidN: site.geoidN, description: SIMULATED, note: SIMULATED, linked: o.linked, rng: root.fork(o.name) });
    job.wait(200);
    job.note(o.note);
    return job;
  };
  const washer: Attrs = { Mark: 'Nail and washer', 'Set in': 'Sidewalk', Condition: 'Good' };
  const curbShots: StoredPoint[] = [];

  // ============================================================ 7/14: control twice, curbs between
  const looks = new Map<string, StoredPoint[]>(CONTROL.map((k) => [k, []]));
  {
    const job = start({
      name: 'MH 0714 GPS', created: '2026-07-14T07:51:22',
      note: 'Fog till 10, 57 F, then clear. Crew of two, all of it from the walks: nobody steps off a curb today.\nSix nails and washers in the walks, 501 to 506, each three minutes now and three minutes after noon.\nBetween the two: tops of curb round both intersections, for the sketches.\nCalifornia Coordinate System of 1983, zone 3, epoch 2017.50 as the network sends it. US survey feet.',
    });
    job.wait(420).startNetworkRtk({ rover: kit.rover, ...caster, near: { ...O, z: site.z(O) } });
    const crew = new Crew({ job, ground: site.z.bind(site), mode: 'rtk', next: 1001, rng: root.fork('crew 0714'), marks, sky: () => 0.12, walk: 1.1, blunder: 0.006, endCodes: true });
    crew.standAt(marks.get('502')!);
    const WHERE: Record<string, string> = {
      501: 'In the concrete of the island, north corner of Mount Hermon Road and Scotts Valley Drive', 502: 'West corner, back of walk behind the signal cabinet', 503: 'North-east walk, Mount Hermon Road, 84 ft from monument 18 across the lanes',
      504: 'South-east walk, Scotts Valley Drive, by the sign at the driveway', 505: 'North-west walk, Scotts Valley Drive, at the end of the fence', 506: 'South-east walk across from Bean Creek Road',
    };
    for (const k of ['502', '501', '504', '506', '505', '503']) looks.get(k)!.push({ ...crew.shot('CP', marks.get(k)!, { name: k, kind: 'observed', epochs: 180, attrs: k === '501' ? { ...washer, 'Set in': 'Concrete' } : washer, note: WHERE[k] }) });
    job.wait(700).note('Coffee, then curbs. Shot on the top at the front edge.');
    const first = crew.taken.length;
    const curb = (k: string): LineWork => {
      const c = curbs.get(k)!;
      return { code: 'TC', line: c.line, z: curbTop(c.line, c.street), spacing: 9, bend: 14, fuzz: 0.012, attrs: { Curb: 'Curb and gutter', 'Shot at': 'Front' } };
    };
    for (const k of ['west', 'south', 'east', 'far', 'corner', 'north']) crew.survey([curb(k)]);
    curbShots.push(...crew.taken.slice(first));
    job.at('2026-07-14T13:20:00');
    job.note('Second look at the six, the satellites having moved on five hours.');
    for (const k of ['503', '501', '502', '504', '505', '506']) {
      job.wait(180 + crew.rng.uniform(5, 15));
      looks.get(k)!.push(crew.shot('CP', marks.get(k)!, { name: k, kind: 'check', epochs: 180 }));
    }
    job.wait(200).endSurvey();
    book.add(DAY.gps, `${job.opts.name}.jxl`, job.toJxl());
  }
  const gnss = new Map<string, Grid3>([...looks].map(([k, l]) => [k, { n: mean(l.map((p) => p.n)), e: mean(l.map((p) => p.e)), z: mean(l.map((p) => p.z)) }]));

  // ---------------------------------------------------------------- what the instrument does
  const tripod: Target = { name: 'Tripod', prism: 'SSeriesTraversePrism', constant: 0, height: ft(5.15) };
  const mini: Target = { name: 'Mini prism', prism: 'CustomPrism', constant: 0.0175, height: ft(0.328) };
  const rod: Target = { name: 'Rod', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6) };
  /** The marks as a day's tripods and prisms stand over them. */
  const centered = (day: string) => {
    const r = root.fork(`centering ${day}`);
    return new Map([...marks].map(([k, p]) => [k, CONTROL.includes(k) ? { ...p, n: p.n + r.normal(0, 0.0007), e: p.e + r.normal(0, 0.0007) } : p]));
  };
  const setUp = (job: Job, here: Map<string, Grid3>, station: string, backsight: string, next: number) => {
    const crew = new Crew({ job, ground: site.z.bind(site), mode: 'ts', next, rng: root.fork(`${job.opts.name} ${station}`), marks: here, control: [station], backsightTarget: tripod, rod, reach: 140, settle: [9, 20], blunder: 0.003, checkSetups: false, endCodes: true });
    crew.standAt(marks.get(station)!);
    crew.setup(station, backsight);
    return crew;
  };
  const inSets = (job: Job, here: Map<string, Grid3>, backsight: string, list: { name: string; code: string; target: Target; attrs?: Attrs; note?: string }[], sets: number) => {
    job.wait(120);
    const got = job.turnSets({ backsight: { target: tripod, truth: here.get(backsight)! }, to: list.map((t) => ({ ...t, pos: here.get(t.name)! })), sets }).map((p) => ({ ...p }));
    job.wait(60);
    return got;
  };

  // ============================================================ 7/15: angles between the six
  const run = new Map<string, Grid3>();
  {
    const job = start({
      name: 'MH 0715 TRAVERSE', created: '2026-07-15T08:14:05',
      note: 'Clear, 61 F. Angles and distances between the six, three sets on both faces, from the walks.\n501 and 502 typed in from yesterday\'s means to have something to start from. The rest falls where the angles put it, and the office fits it to the satellites tonight.\nThe other two are setting the ties: 28 in the tops of the curbs, drilled for lead or a nail, or a cross cut with a chisel.',
    });
    for (const k of ['501', '502']) job.keyIn({ name: k, code: 'CP', pos: gnss.get(k)! });
    job.connect(kit.gun, { pressure: 994.2, temperature: 16 });
    const here = centered('0715');
    const cp = (name: string) => ({ name, code: 'CP', target: tripod });
    run.set('501', gnss.get('501')!);
    setUp(job, here, '501', '502', 1);
    run.set('502', job.ts({ name: '502', code: 'CP', pos: here.get('502')!, target: tripod, classification: 'Check' }));
    for (const p of inSets(job, here, '502', [cp('503'), cp('504')], 3)) run.set(p.name, p);
    job.wait(1320);
    setUp(job, here, '504', '501', 1);
    for (const p of inSets(job, here, '501', [cp('505')], 3)) run.set(p.name, p);
    job.wait(1500).connect(kit.gun, { pressure: 993.6, temperature: 21 });
    setUp(job, here, '505', '504', 1);
    for (const p of inSets(job, here, '504', [cp('506')], 3)) run.set(p.name, p);
    job.at('2026-07-15T14:44:00').note('Last tie set at 2:40. Marked beside each in white paint: the monument\'s number and A to D.');
    book.add(DAY.traverse, `${job.opts.name}.jxl`, job.toJxl());
  }
  /** The run turned and moved, not stretched, to sit best on the satellites. */
  const fit = (() => {
    const names = [...run.keys()];
    const c = { n: mean(names.map((k) => run.get(k)!.n)), e: mean(names.map((k) => run.get(k)!.e)), z: mean(names.map((k) => run.get(k)!.z)) };
    const g = { n: mean(names.map((k) => gnss.get(k)!.n)), e: mean(names.map((k) => gnss.get(k)!.e)), z: mean(names.map((k) => gnss.get(k)!.z)) };
    let [top, bottom] = [0, 0];
    for (const k of names) {
      const [a, b] = [{ n: run.get(k)!.n - c.n, e: run.get(k)!.e - c.e }, { n: gnss.get(k)!.n - g.n, e: gnss.get(k)!.e - g.e }];
      top += a.n * b.e - a.e * b.n;
      bottom += a.n * b.n + a.e * b.e;
    }
    const turn = Math.atan2(top, bottom) / RAD;
    return { turn, put: (p: Grid3): Grid3 => ({ ...polar(g, azimuth(c, p) + turn, dist(c, p)), z: p.z - c.z + g.z }) };
  })();
  const control = new Map(CONTROL.map((k) => [k, fit.put(run.get(k)!)]));
  const CONTROL_FILE = 'MH CONTROL.csv';
  book.add(DAY.traverse, CONTROL_FILE, csv(CONTROL.map((k) => [k, control.get(k)!, 'CP'])));
  const bring = (job: Job, names: string[], from: string, code: string, list: Map<string, Grid3>) => {
    for (const k of names) {
      job.keyIn({ name: k, code, pos: list.get(k)!, from });
      job.wait(2);
    }
  };

  // ============================================================ the two nights before the paving
  const held = new Map<string, StoredPoint>();
  const from = new Map<string, { first: string; second: string }>();
  const again = new Map<string, Grid3>();
  const tied = new Map<string, StoredPoint>();
  const medianShots: StoredPoint[] = [];
  const foundAttrs = (k: string): Attrs => ({
    Monument: k === '22' ? 'Monument in well' : 'Brass disk', Marking: k === '22' ? 'Punch mark' : 'Punch mark in the disk', ...(k === '22' ? {} : { 'Set in': 'Monument well' }), Height: -MONUMENTS[k].deep, Condition: 'Good',
    Origin: k === '22' ? 'County surveyor' : 'Unknown surveyor', Corner: MONUMENTS[k].corner, 'Corner ID': `Monument ${k}`, Record: MAP,
  });
  const foundNote = (k: string) => (k === '22' ? 'County survey monument, set for 122 M 27. In the median, outside the paving.' : k === '23' ? 'Cover level with the median curb. Outside the paving.' : `Cover lifted, well bailed and brushed. Disk ${MONUMENTS[k].deep.toFixed(2)} ft down, tight.`);
  const monument = (k: string) => ({ name: k, code: 'FND', target: mini, attrs: foundAttrs(k), note: foundNote(k) });
  const uncover = (job: Job, crew: Crew, names: string[]) => {
    for (let i = 0; i < names.length; i++) job.wait(crew.rng.uniform(420, 760));
    return names.map(monument);
  };
  /** Cones moved, tripods moved. */
  const moveOn = (job: Job, crew: Crew) => job.wait(crew.rng.uniform(1300, 1900));
  const lookAgain = (job: Job, crew: Crew, here: Map<string, Grid3>, k: string, name = k, code = 'FND') => {
    job.wait(crew.rng.uniform(70, 150));
    return job.ts({ name, code, pos: here.get(name)!, target: mini, classification: 'Check' });
  };
  const measureTies = (job: Job, crew: Crew, k: string) => {
    job.note(`Ties of ${k}: each one measured from here, then taped to the punch mark, tape level, pulled to 20 lb.`);
    for (const t of ties.filter((x) => x.of === k)) {
      tied.set(t.name, crew.shot('TIE', marks.get(t.name)!, { name: t.name, linger: crew.rng.uniform(170, 290), attrs: { Tie: KINDS[t.kind].tie, Marking: t.kind === 'cross' ? `${t.name} in paint` : `Brass tag, ${NO_LS}`, 'Corner ID': `Monument ${k}`, Distance: t.before }, note: `Top of ${t.where}` }));
    }
  };
  const medianWork = (k: string, keep: (p: Grid) => boolean): LineWork[] => {
    const line = medians.get(k)!.filter(keep);
    return line.length > 1 ? [{ code: 'MED', line, z: medianTop, spacing: 12, bend: 12, fuzz: 0.015, attrs: { Kind: 'Raised concrete' } }] : [];
  };
  {
    const job = start({
      name: 'MH 0716 TS', created: '2026-07-16T20:38:41', linked: [CONTROL_FILE],
      note: 'Night work, lanes closed from 9 PM, two at a time, by the traffic crew. Clear, 58 F, no wind.\nMonuments 18, 19 and 20 in the pavement, 22 and 23 in the median. A mini prism stands on the punch mark, two sets on both faces, and each is looked at again from another point before the cover goes back.',
    });
    bring(job, ['501', '502', '503'], CONTROL_FILE, 'CP', control);
    job.connect(kit.gun, { pressure: 995.1, temperature: 14 });
    const here = centered('0716');
    job.at('2026-07-16T21:02:00');
    let crew = setUp(job, here, '503', '501', 2001);
    const keep = (list: StoredPoint[], first: string, second: string) => {
      for (const p of list) {
        held.set(p.name, p);
        from.set(p.name, { first, second });
      }
    };
    keep(inSets(job, here, '501', uncover(job, crew, ['18']), 2), '503', '501');
    measureTies(job, crew, '18');
    let n = crew.taken.length;
    crew.survey([...medianWork('north, west side', (p) => p.n > O.n + 40), ...medianWork('north, east side', (p) => p.n > O.n + 40)]);
    medianShots.push(...crew.taken.slice(n));
    let next = crew.nextNumber;
    moveOn(job, crew);
    crew = setUp(job, here, '501', '503', next);
    again.set('18', lookAgain(job, crew, here, '18'));
    keep(inSets(job, here, '503', uncover(job, crew, ['19', '20']), 2), '501', '502');
    measureTies(job, crew, '19');
    measureTies(job, crew, '20');
    n = crew.taken.length;
    crew.survey([...medianWork('north, west side', (p) => p.n < O.n + 65), ...medianWork('north, east side', (p) => p.n < O.n + 65), ...medianWork('island', () => true), ...medianWork('south', () => true)]);
    medianShots.push(...crew.taken.slice(n));
    job.note('Down the median to 22 and 23 with the prism. One lane beside it closed.');
    job.wait(500);
    keep(inSets(job, here, '503', uncover(job, crew, ['22', '23']), 2), '501', '502');
    next = crew.nextNumber;
    moveOn(job, crew);
    crew = setUp(job, here, '502', '503', next);
    for (const k of ['23', '22', '20', '19']) again.set(k, lookAgain(job, crew, here, k));
    job.at('2026-07-17T02:52:00').note('Covers back on and tapped down. Lanes open at 2:50.');
    book.add(DAY.first, `${job.opts.name}.jxl`, job.toJxl());
  }
  {
    const job = start({
      name: 'MH 0720 TS', created: '2026-07-20T20:44:18', linked: [CONTROL_FILE],
      note: 'Second night, Scotts Valley Drive. Overcast, 57 F, damp. Lanes closed from 9 PM.\nMonuments 24, 25, 27 and 28. The pavement round 24 and 25 is cracked through and the covers rock, but the wells under them are sound.\nAlso the curb under the oaks, where the rover had no sky.',
    });
    bring(job, ['504', '505', '506'], CONTROL_FILE, 'CP', control);
    job.connect(kit.gun, { pressure: 992.8, temperature: 14 });
    const here = centered('0720');
    job.at('2026-07-20T21:04:00');
    const keep = (list: StoredPoint[], first: string, second: string) => {
      for (const p of list) {
        held.set(p.name, p);
        from.set(p.name, { first, second });
      }
    };
    const oaks = curbs.get('trees')!;
    const underOaks = (keepIt: (p: Grid) => boolean): LineWork => ({ code: 'TC', line: oaks.line.filter(keepIt), z: curbTop(oaks.line, oaks.street), spacing: 9, bend: 14, fuzz: 0.012, attrs: { Curb: 'Curb and gutter', 'Shot at': 'Front' } });
    let crew = setUp(job, here, '504', '505', 2201);
    keep(inSets(job, here, '505', uncover(job, crew, ['24', '25']), 2), '504', '505');
    measureTies(job, crew, '24');
    let n = crew.taken.length;
    crew.survey([underOaks((p) => p.e < O.e + 68)]);
    curbShots.push(...crew.taken.slice(n));
    n = crew.taken.length;
    crew.survey([...medianWork('drive, south side', (p) => p.e < O.e + 61), ...medianWork('drive, north side', (p) => p.e < O.e + 61)]);
    medianShots.push(...crew.taken.slice(n));
    moveOn(job, crew);
    crew = setUp(job, here, '505', '504', crew.nextNumber);
    keep(inSets(job, here, '504', uncover(job, crew, ['27', '28']), 2), '505', '506');
    for (const k of ['24', '25']) again.set(k, lookAgain(job, crew, here, k));
    measureTies(job, crew, '25');
    n = crew.taken.length;
    crew.survey([underOaks((p) => p.e > O.e + 66)]);
    curbShots.push(...crew.taken.slice(n));
    n = crew.taken.length;
    crew.survey([...medianWork('drive, south side', (p) => p.e > O.e + 60), ...medianWork('drive, north side', (p) => p.e > O.e + 59)]);
    medianShots.push(...crew.taken.slice(n));
    moveOn(job, crew);
    crew = setUp(job, here, '506', '505', crew.nextNumber);
    for (const k of ['28', '27']) again.set(k, lookAgain(job, crew, here, k));
    measureTies(job, crew, '27');
    measureTies(job, crew, '28');
    n = crew.taken.length;
    crew.survey(medianWork('drive, far', () => true));
    medianShots.push(...crew.taken.slice(n));
    job.at('2026-07-21T03:16:00').note('All covers back. Lanes open at 3:15.');
    book.add(DAY.second, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the lines the sheets and the drawing are made of
  const stringsOf = (points: StoredPoint[]) => {
    const out: StoredPoint[][] = [];
    const open = new Map<string, StoredPoint[]>();
    for (const p of points) {
      const id = /^([A-Z]+\d+)/.exec(p.code)?.[1];
      if (!id) continue;
      if (/ BL\b/.test(p.code) || !open.has(id)) {
        const l: StoredPoint[] = [];
        out.push(l);
        open.set(id, l);
      }
      open.get(id)!.push(p);
    }
    return out.filter((l) => l.length > 1);
  };
  const curbLines = stringsOf(curbShots);
  const medianLines = stringsOf(medianShots);
  const H = (k: string): Grid => held.get(k)!;
  /** The centerline between two monuments on a curve of the map's radius, bending right or left on the way. */
  const curve = (a: Grid, b: Grid, feet: number, bend: 1 | -1): Line => {
    const radius = feet * FT * scale;
    const half = dist(a, b) / 2;
    const middle = polar(a, azimuth(a, b), half);
    const center = polar(middle, azimuth(a, b) + bend * 90, Math.sqrt(radius * radius - half * half));
    return arc(center, radius, azimuth(center, a), azimuth(center, b), 3, bend > 0);
  };
  const M17: Grid = { n: (PRINTED['17'][0] + MOVED.n) * FT, e: (PRINTED['17'][1] + MOVED.e) * FT };
  const beyond = (() => {
    // On from 28 for 150 ft at the same radius.
    const radius = 750 * FT * scale;
    const half = dist(H('27'), H('28')) / 2;
    const center = polar(polar(H('27'), azimuth(H('27'), H('28')), half), azimuth(H('27'), H('28')) + 90, Math.sqrt(radius * radius - half * half));
    return arc(center, radius, azimuth(center, H('28')), wrap360(azimuth(center, H('28')) + (150 / 750 / RAD)), 3, true);
  })();
  const centerlines: Line[] = [
    curve(M17, H('18'), 2291.9, 1), [H('18'), H('19')], curve(H('19'), H('20'), 1400, 1), curve(H('20'), H('22'), 1400, 1), curve(H('22'), H('23'), 750, -1),
    curve(H('20'), H('24'), 750, -1), [H('24'), H('25')], curve(H('25'), H('27'), 750, 1), curve(H('27'), H('28'), 750, 1), beyond,
  ];
  /** Places for the streets' names, clear of the ties: a sheet takes the first that falls in its sketch. */
  const STREETS: { text: string; at: P; angle: number }[] = [
    { text: 'MOUNT HERMON ROAD', at: [-80.7, 62], angle: -57 }, { text: 'MOUNT HERMON ROAD', at: [-57.5, 38], angle: -57.5 }, { text: 'MOUNT HERMON ROAD', at: [-41, -1.5], angle: -64 },
    { text: 'SCOTTS VALLEY DRIVE', at: [-0.5, -5.6], angle: 34 }, { text: 'SCOTTS VALLEY DRIVE', at: [12, 21], angle: 36 }, { text: 'SCOTTS VALLEY DRIVE', at: [56.2, 62], angle: 46 }, { text: 'SCOTTS VALLEY DRIVE', at: [126.5, 123.2], angle: 33 }, { text: 'SCOTTS VALLEY DRIVE', at: [131, 107.5], angle: 34 },
    { text: 'BEAN CREEK ROAD', at: [90.5, 120.5], angle: -55 }, { text: 'WHISPERING PINES DRIVE', at: [-59, -30], angle: 22 },
  ];
  const facts = (k: string, date: string): [string, string][] => [
    ['Where', `${MONUMENTS[k].where}. City of Scotts Valley, County of Santa Cruz, California`],
    ['What it marks', `Centerline of the street. ${MONUMENTS[k].role}`],
    ['Record', `Record of Survey, Volume 122 of Maps, page 27, Santa Cruz County Records: monument ${k}`],
    ['Coordinates', `N ${usft(H(k).n)}   E ${usft(H(k).e)}   US survey feet, CCS83 zone 3, NAD 83 (2011) epoch 2017.50`],
    ['Date', date],
  ];
  const offText = (k: string) => (MONUMENTS[k].off ? `${MAP} has the disk off the centerline of record: ${MONUMENTS[k].off}. What is tied and kept here is the punch mark, where it is, and not the centerline.` : `${MAP} takes this punch mark as the centerline. It is one end of that map's basis of bearings.`);
  const apart = (k: string) => dist(H(k), again.get(k)!) / FT;
  const sheet = (k: string, stage: 'Before the work' | 'After the work', story: string[], date: string, day: string, spot: Grid) => cornerSheet({
    title: `Monument ${k}`, stage, facts: facts(k, date), story, at: spot, day,
    ties: ties.filter((t) => t.of === k).map((t): SheetTie => ({ name: t.name, what: `${KINDS[t.kind].what}, top of ${t.where}`, at: tied.get(t.name)!, before: t.before, ...(stage === 'After the work' ? { after: t.after, lost: t.lost } : {}) })),
    curbs: curbLines, medians: medianLines, centerlines, streets: STREETS.map((s) => ({ ...s, at: at(s.at) })), others: [...held.keys()].filter((x) => x !== k).map((x) => ({ name: x, at: H(x) })),
  });

  // ============================================================ 7/23: a sheet each, before the work
  for (const k of IN_ROAD) {
    const night = ['18', '19', '20'].includes(k) ? DAY.first : DAY.second;
    book.add(DAY.sheets, `MONUMENT ${k} BEFORE.pdf`, await sheet(k, 'Before the work', [
      `Found ${longDay(night)}: brass disk with a punch hole, in a well with an iron cover, ${MONUMENTS[k].deep.toFixed(2)} ft below the pavement, tight and as ${MAP} describes it. No number or letters could be read on it.`,
      offText(k),
      `Measured in two sets on both faces from control point ${from.get(k)!.first} and again from ${from.get(k)!.second}: ${apart(k).toFixed(2)} ft apart. Four marks were set in the tops of the curbs, which stay, and each was taped to the punch mark.`,
    ], longDay(night), DAY.sheets, H(k)));
  }
  const MONUMENT_FILE = 'MH MONUMENTS.csv';
  book.add(DAY.sheets, MONUMENT_FILE, csv([...held.keys()].sort().map((k) => [k, held.get(k)!, 'FND'])));

  // ============================================================ 8/31: what the paving left
  const later = new Map(marks);
  later.set('27', { ...marks.get('27')!, ...polar(marks.get('27')!, STRUCK.az, ft(STRUCK.feet)) });
  const seen = new Map<string, Grid3>();
  /** Where the rod ends up when the instrument says it is on a point: off by what the setup is off by. */
  const sent = (here: Map<string, Grid3>, station: string, backsight: string, to: Grid): Grid => {
    const [s, b, S, B] = [control.get(station)!, control.get(backsight)!, here.get(station)!, here.get(backsight)!];
    return polar(S, azimuth(s, to) - azimuth(s, b) + azimuth(S, B), dist(s, to));
  };
  {
    const job = start({
      name: 'MH 0831 TS', created: '2026-08-31T20:41:09', linked: [CONTROL_FILE, MONUMENT_FILE],
      note: 'Paving done 8/21. Night, lanes closed from 9 PM. Clear, 60 F.\nEach monument looked for where its coordinates put it and where its ties put it. What is there is measured again; what is not is marked for the paving crew to core a new well.\nAll the ties still in the curbs but 25B: the paver broke that curb and it has been poured new.',
    });
    bring(job, CONTROL, CONTROL_FILE, 'CP', control);
    bring(job, IN_ROAD, MONUMENT_FILE, 'FND', held);
    job.connect(kit.gun, { pressure: 993.9, temperature: 16 });
    const here = centered('0831');
    for (const k of IN_ROAD) here.set(k, later.get(k)!);
    job.at('2026-08-31T21:03:00');
    const lost = (crew: Crew, station: string, backsight: string, k: string, dug: number, instead: string) => {
      job.wait(crew.rng.uniform(900, 1300));
      const p = sent(here, station, backsight, H(k));
      const spot = { n: p.n + crew.rng.normal(0, 0.004), e: p.e + crew.rng.normal(0, 0.004) };
      crew.shot('SNF', { ...spot, z: site.z(spot) }, { name: `${k}X`, design: { name: k, code: 'FND', pos: held.get(k)!, noElevation: true }, attrs: { Corner: MONUMENTS[k].corner, 'Corner ID': `Monument ${k}`, Search: 'Dug and metal detector', 'Dug to': dug, 'Found instead': instead, Record: MAP }, note: 'Coordinates and ties agree on the spot. Painted for a new well.' });
    };
    const look = (crew: Crew, k: string, note: string) => {
      job.wait(crew.rng.uniform(200, 500));
      job.note(note);
      seen.set(k, lookAgain(job, crew, here, k));
    };
    let crew = setUp(job, here, '501', '503', 2401);
    look(crew, '18', '18: cover up through the new pavement, disk clean. Nothing has touched it.');
    lost(crew, '501', '503', '19', 1.6, 'Broken concrete, a piece of the iron ring');
    lost(crew, '501', '503', '20', 1.8, 'Clean sand and asphalt: well pulled whole');
    moveOn(job, crew);
    crew = setUp(job, here, '504', '505', crew.nextNumber);
    look(crew, '24', '24: paved over. The locator sings at 0.2 ft, cover under it, disk as we left it. Hole patched cold, cover to be raised.');
    moveOn(job, crew);
    crew = setUp(job, here, '505', '504', crew.nextNumber);
    lost(crew, '505', '504', '25', 1.5, 'Broken concrete of the well, no disk');
    look(crew, '27', '27: cover cracked, well leaning to the north-east and loose in the ground. Disk still in it. Measured as it stands.');
    look(crew, '28', '28: paved over like 24. Found with the locator, cover under 0.2 ft of new asphalt, disk tight.');
    job.at('2026-09-01T01:21:00').note('19, 20 and 25 are gone. 27 is there but has been moved: it can\'t be left. New wells wanted at all four. Raise the covers of 24 and 28. Lanes open at 1:20.');
    book.add(DAY.search, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 9/10: four set again
  const RESET = ['19', '20', '25', '27'];
  const reset = new Map<string, StoredPoint>();
  const proved = new Map<string, Grid3>();
  {
    const job = start({
      name: 'MH 0910 TS', created: '2026-09-10T20:39:55', linked: [CONTROL_FILE, MONUMENT_FILE],
      note: 'Night, lanes closed from 9 PM. High cloud, 59 F.\nFour new wells cored and set 9/3 with blank brass disks in fresh concrete. Tonight each gets its punch mark, at the coordinates of the old one, then the ties are taped to it.\nThe old disk of 27 came out with its well and is in the truck.',
    });
    bring(job, CONTROL, CONTROL_FILE, 'CP', control);
    bring(job, RESET, MONUMENT_FILE, 'FND', held);
    job.connect(kit.gun, { pressure: 994.8, temperature: 15 });
    const here = centered('0910');
    job.at('2026-09-10T21:01:00');
    const deep: Record<string, number> = { 19: 0.45, 20: 0.47, 25: 0.44, 27: 0.46 };
    const punch = (crew: Crew, station: string, backsight: string, k: string) => {
      // Prism on the blank disk, walked to the place, a light tap, looked at, a hard one.
      job.wait(crew.rng.uniform(380, 620));
      const p = sent(here, station, backsight, H(k));
      const spot = { n: p.n + crew.rng.normal(0, 0.0011), e: p.e + crew.rng.normal(0, 0.0011) };
      const pos = { ...spot, z: site.z(spot) - ft(deep[k]) };
      marks.set(`${k}R`, pos);
      here.set(`${k}R`, pos);
      reset.set(k, job.ts({
        name: `${k}R`, code: 'SET', pos, target: mini, design: { name: k, code: 'FND', pos: held.get(k)!, noElevation: true },
        attrs: { Action: k === '27' ? 'Replaced' : 'Reset', Monument: 'Brass disk', Size: '2 in.', Marking: `Punch mark, ${NO_LS}`, 'Set in': 'Monument well', Height: -deep[k], Corner: MONUMENTS[k].corner, 'Corner ID': `Monument ${k}`, 'Position from': 'Original monument', Record: MAP },
        note: 'New well, iron cover level with the new pavement.',
      }));
      for (const t of ties.filter((x) => x.of === k && !x.lost)) {
        job.wait(crew.rng.uniform(70, 120));
        t.after = tape(pos, marks.get(t.name)!);
      }
      job.note(`${k}R taped to its ties: ${ties.filter((x) => x.of === k && !x.lost).map((t) => `${t.name.slice(-1)} ${t.after!.toFixed(2)}`).join(', ')}.${k === '25' ? ' B is gone.' : ''}`);
    };
    let crew = setUp(job, here, '501', '503', 2501);
    punch(crew, '501', '503', '19');
    punch(crew, '501', '503', '20');
    moveOn(job, crew);
    crew = setUp(job, here, '502', '503', crew.nextNumber);
    for (const k of ['20', '19']) proved.set(k, lookAgain(job, crew, here, k, `${k}R`, 'SET'));
    moveOn(job, crew);
    crew = setUp(job, here, '505', '504', crew.nextNumber);
    punch(crew, '505', '504', '25');
    punch(crew, '505', '504', '27');
    moveOn(job, crew);
    crew = setUp(job, here, '506', '505', crew.nextNumber);
    for (const k of ['27', '25']) proved.set(k, lookAgain(job, crew, here, k, `${k}R`, 'SET'));
    // The three that stayed, taped once more now that their covers are up.
    for (const t of ties.filter((x) => !RESET.includes(x.of))) t.after = tape(marks.get(t.of)!, marks.get(t.name)!);
    job.at('2026-09-11T02:31:00').note('Taped 18, 24 and 28 to their ties again. Covers of 24 and 28 are up to grade. Lanes open at 2:30.');
    book.add(DAY.reset, `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 9/16: the second sheets, the drawing, the report
  const worst = (k: string) => Math.max(...ties.filter((t) => t.of === k && t.after !== undefined).map((t) => Math.abs(t.after! - t.before)));
  const threeTies = (k: string) => (ties.some((t) => t.of === k && t.lost) ? 'The three ties left of the four' : 'The four ties');
  for (const k of IN_ROAD) {
    const m = MONUMENTS[k];
    const offBy = k === '27' ? dist(seen.get('27')!, H('27')) / FT : 0;
    const what: Record<NonNullable<Monument['after']>, string[]> = {
      found: [`Found ${longDay(DAY.search)}, after the paving, as it was left: brass disk with a punch hole in its well. Measured again from control point 501 it is ${(dist(seen.get(k) ?? H(k), H(k)) / FT).toFixed(2)} ft from where it was in July. Left as found.`],
      buried: [`Found ${longDay(DAY.search)}, after the paving, under 0.2 ft of new asphalt, by metal detector. The disk was tight and had not moved: ${(dist(seen.get(k) ?? H(k), H(k)) / FT).toFixed(2)} ft from where it was in July. Left as found, and its cover raised to the new pavement.`],
      gone: [`Looked for on ${longDay(DAY.search)}, after the paving, where its coordinates and its ties both put it, by metal detector and by digging. The disk and its well were gone.`, `Set ${longDay(DAY.reset)}: a new 2 in. brass disk with a punch mark, in concrete in a new well with an iron cover, at the place of the old punch mark as measured in July. A second look from control point ${['19', '20'].includes(k) ? '502' : '506'} has it ${(dist(proved.get(k) ?? H(k), H(k)) / FT).toFixed(2)} ft from there.`],
      struck: [`Found ${longDay(DAY.search)}, after the paving, with its well leaning and loose. The punch mark was ${offBy.toFixed(2)} ft from where it was in July, to the north-east. It was taken out.`, `Set ${longDay(DAY.reset)}: a new 2 in. brass disk with a punch mark, in concrete in a new well with an iron cover, at the place the old punch mark had in July. A second look from control point 506 has it ${(dist(proved.get(k) ?? H(k), H(k)) / FT).toFixed(2)} ft from there.`],
    };
    book.add(DAY.office, `MONUMENT ${k} AFTER.pdf`, await sheet(k, 'After the work', [
      ...what[m.after!],
      `${threeTies(k)} set in July were taped to ${RESET.includes(k) ? 'the new punch mark' : 'it again'} and agree to ${worst(k).toFixed(2)} ft.${ties.some((t) => t.of === k && t.lost) ? ' The fourth went with a piece of curb that was poured new.' : ''} The coordinates are those of July.`,
    ], `${longDay(DAY.search)}${RESET.includes(k) ? ` and ${longDay(DAY.reset)}` : ` and ${longDay(DAY.reset)} (ties)`}`, DAY.office, RESET.includes(k) ? reset.get(k)! : H(k)));
  }

  const all = [...IN_ROAD, ...IN_MEDIAN];
  const against = all.map((k) => ({ k, n: H(k).n / FT - PRINTED[k][0], e: H(k).e / FT - PRINTED[k][1] }));
  const shift = { n: mean(against.map((x) => x.n)), e: mean(against.map((x) => x.e)) };
  const moved = Math.hypot(shift.n, shift.e);
  const residual = Math.max(...against.map((x) => Math.hypot(x.n - shift.n, x.e - shift.e)));
  const fitMiss = CONTROL.map((k) => ({ k, n: (control.get(k)!.n - gnss.get(k)!.n) / FT, e: (control.get(k)!.e - gnss.get(k)!.e) / FT, z: (control.get(k)!.z - gnss.get(k)!.z) / FT }));
  const inverse = (t: Tie, p: Grid) => dist(p, tied.get(t.name)!) / scale / FT;
  const tieOff = ties.map((t) => t.before - inverse(t, H(t.of)));
  const change = ties.filter((t) => t.after !== undefined).map((t) => t.after! - t.before);
  const STATUS: Record<NonNullable<Monument['after']>, string> = { found: 'found, left', buried: 'paved over, found, cover raised', gone: 'gone, set again', struck: 'moved, set again' };
  book.add(DAY.office, 'MH REPORT.txt', crlf([
    'STREET MONUMENTS, MOUNT HERMON ROAD AND SCOTTS VALLEY DRIVE, SCOTTS VALLEY, CALIFORNIA: BEFORE AND AFTER THE PAVING OF AUGUST 2026',
    SIMULATED,
    '',
    wrapText('No such paving was done and no such survey was made or ordered. The monuments are real and are described only as their map describes them. What is said here to have happened to any of them did not happen, as far as we know. No sheet was filed. Do not look for a monument with these numbers.'),
    '',
    'WHERE AND IN WHAT',
    wrapText(`California Coordinate System of 1983, zone 3, NAD 83 (2011) epoch 2017.50, US survey feet. Grid distances: divide by ${scale.toFixed(8)} for the ground, which over the longest tie here is ${((90 / scale - 90)).toFixed(3)} ft. Elevations are NAVD 88 by GNSS and GEOID18 and were only needed for the instrument.`, '  '),
    '',
    'CONTROL',
    wrapText('Six nails and washers in the walks, three minutes on each by network GNSS and three more some hours later. The second look less the first, feet:', '  '),
    '  point     north    east     up',
    ...[...looks].map(([k, [a, b]]) => `  ${k}     ${signed((b.n - a.n) / FT, 3)}   ${signed((b.e - a.e) / FT, 3)}   ${signed((b.z - a.z) / FT, 3)}`),
    wrapText(`Good enough to say where the street is, not good enough to turn angles from: 501 and 504 are only ${usft(dist(control.get('501')!, control.get('504')!), 0)} ft apart, and two hundredths between them swings a monument at 400 ft by more than six. So the six were joined by angles and distances, three sets on both faces, and that figure was turned by ${(Math.abs(fit.turn) * 3600).toFixed(0)}" and moved, but not stretched, to sit best on the satellites. The control used less GNSS, feet:`, '  '),
    '  point     north    east     up',
    ...fitMiss.map((x) => `  ${x.k}     ${signed(x.n, 3)}   ${signed(x.e, 3)}   ${signed(x.z, 3)}`),
    '',
    'THE MONUMENTS BEFORE THE WORK',
    wrapText('Two sets on both faces with a mini prism standing on the punch mark, and a second look from another point the same night. The sets are held. 22 and 23 are the farthest off, 450 and 600 ft from 502, and show it.', '  '),
    '  no.   northing       easting        sets from   second look   apart, ft',
    ...all.map((k) => `  ${k}    ${usft(H(k).n)}     ${usft(H(k).e)}     ${from.get(k)!.first}         ${from.get(k)!.second}           ${apart(k).toFixed(3)}`),
    '',
    'THE MAP OF 2014 AND TODAY',
    wrapText(`Every monument is north-west of where ${MAP} has it, all by about the same: ${signed(shift.n)} ft north and ${signed(shift.e)} ft east, ${moved.toFixed(2)} ft together. With that taken out the map and this survey agree to ${residual.toFixed(2)} ft or better at all nine. Today less the map, feet:`, '  '),
    '  no.    north     east     north and east with the common part taken out',
    ...against.map((x) => `  ${x.k}    ${signed(x.n)}    ${signed(x.e)}         ${signed(x.n - shift.n)}   ${signed(x.e - shift.e)}`),
    wrapText('Neither is wrong. This side of the San Andreas fault moves north-west with the Pacific plate by more than an inch a year, and the two sets of coordinates are of different dates. A crew that staked the map\'s coordinates with today\'s satellites would be more than half a foot off every punch mark, and would set a lost one again that far from its place.', '  '),
    '',
    'AFTER THE WORK',
    '  no.   what became of it                    found in August, from July    new mark, second look, from July',
    ...IN_ROAD.map((k) => `  ${k}    ${STATUS[MONUMENTS[k].after!].padEnd(34)} ${(seen.has(k) ? `${(dist(seen.get(k)!, H(k)) / FT).toFixed(2)} ft` : '').padStart(8)}${(proved.has(k) ? `${(dist(proved.get(k)!, H(k)) / FT).toFixed(2)} ft` : '').padStart(29)}`.trimEnd()),
    wrapText('22 and 23, in the median, were outside the work and stay as they are.', '  '),
    wrapText('Each new punch mark is at the old punch mark\'s place, not on the centerline worked out from the record. The old map says how far the one is from the other, and that stays true.', '  '),
    '',
    'THE TIES',
    wrapText(`Steel tape, level, from the punch mark to a mark in the top of the curb. Against the coordinates the tapes of July are within ${Math.max(...tieOff.map(Math.abs)).toFixed(2)} ft. September agrees with July within ${Math.max(...change.map(Math.abs)).toFixed(2)} ft.`, '  '),
    '  mark   what                           before     after    change   where',
    ...ties.map((t) => `  ${t.name}    ${KINDS[t.kind].what.padEnd(30)} ${t.before.toFixed(2).padStart(6)}   ${t.after === undefined ? '  lost          ' : `${t.after.toFixed(2).padStart(6)}    ${signed(t.after - t.before)}`}   ${t.where}`),
    '',
    'WHAT IS NOT HERE',
    wrapText('No right-of-way line and no lot line: the monuments hold the centerline, and the lines of the street follow from it by the maps. The surveyor and the firm of the 2014 map are not named. License numbers are left out. The sheets have no signature, because nobody stands behind them.', '  '),
    '',
  ]));

  // ---------------------------------------------------------------- the drawing
  {
    const dxf = new Dxf().layer('CURB', 7).layer('MEDIAN', 9).layer('CENTERLINE', 1, 'CENTER').layer('MONUMENT', 2).layer('MONUMENT-RESET', 3).layer('TIE', 4, 'DASHED').layer('TIE-TEXT', 4).layer('CONTROL', 6).layer('STREET', 8).layer('NOTE', 7);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    for (const l of curbLines) dxf.polyline('CURB', l.map(xy));
    for (const l of medianLines) dxf.polyline('MEDIAN', l.map(xy));
    for (const l of centerlines) dxf.polyline('CENTERLINE', l.map(xy));
    const upright = (az: number) => {
      const a = (((90 - az) % 360) + 360) % 360;
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    for (const t of ties) {
      const [a, b] = [H(t.of), tied.get(t.name)!];
      dxf.line('TIE', xy(a), xy(b)).circle('TIE', xy(b), 0.35);
      const turn = upright(azimuth(a, b));
      const p = polar(a, azimuth(a, b), dist(a, b) * 0.6);
      dxf.text('TIE-TEXT', [p.e / FT - Math.sin(turn * RAD) * 0.5, p.n / FT + Math.cos(turn * RAD) * 0.5], 1.6, `${t.name}  ${t.before.toFixed(2)}${t.lost ? ' (LOST)' : ''}`, turn, 1);
    }
    for (const k of all) {
      const layer = RESET.includes(k) ? 'MONUMENT-RESET' : 'MONUMENT';
      dxf.circle(layer, xy(H(k)), 1.5).circle(layer, xy(H(k)), 0.6).text(layer, [H(k).e / FT + 2.4, H(k).n / FT + 1.2], 2.6, `NO. ${k}${RESET.includes(k) ? ' RESET' : ''}`);
    }
    for (const k of CONTROL) {
      const [x, y] = xy(control.get(k)!);
      dxf.polyline('CONTROL', [[x, y + 1.8], [x - 1.6, y - 0.9], [x + 1.6, y - 0.9]], true).text('CONTROL', [x + 2.6, y - 2.8], 2, `CP ${k}`);
    }
    const names: { text: string; at: P; angle: number }[] = [
      { text: 'MOUNT HERMON ROAD', at: [-56.5, 57], angle: -57.5 }, { text: 'MOUNT HERMON ROAD', at: [-3, -73], angle: -70 }, { text: 'SCOTTS VALLEY DRIVE', at: [47.5, 47], angle: 44 }, { text: 'SCOTTS VALLEY DRIVE', at: [134, 110], angle: 34 },
      { text: 'BEAN CREEK ROAD', at: [88.5, 123], angle: -55 }, { text: 'WHISPERING PINES DRIVE', at: [-62, -31.5], angle: 22 },
    ];
    for (const s of names) dxf.text('STREET', xy(at(s.at)), 5, s.text, s.angle, 1);
    const [x, y] = xy(at([-112, -76]));
    const notes = [
      'STREET MONUMENTS, MOUNT HERMON ROAD AND SCOTTS VALLEY DRIVE, SCOTTS VALLEY, CALIFORNIA',
      SIMULATED.toUpperCase(),
      'NO SUCH PAVING WAS DONE AND NO SUCH SURVEY WAS MADE OR ORDERED.',
      '',
      `MONUMENTS PER ${MAP}, SANTA CRUZ COUNTY RECORDS. NOS. 19, 20, 25 AND 27 SET AGAIN SEPTEMBER 10, 2026.`,
      'CCS83 ZONE 3, NAD 83 (2011) EPOCH 2017.50, US SURVEY FEET.',
      `THE MAP'S COORDINATES ARE ${moved.toFixed(2)} FT SOUTH-EAST OF THESE: THE GROUND HAS MOVED SINCE.`,
      'BLUE: TIES, AS TAPED IN JULY, IN FEET ON THE GROUND.',
      'CENTERLINES RUN THROUGH THE PUNCH MARKS WITH THE RADII OF THE MAP. NO RIGHT-OF-WAY LINE IS SHOWN.',
      `BASIS OF BEARINGS: GRID. NO. 19 TO NO. 18 IS ${bearing(azimuth(H('19'), H('18'))).toUpperCase()}, ${usft(dist(H('19'), H('18')))} FT.`,
      'THE SURVEYOR, THE FIRM AND LICENSE NUMBERS ARE LEFT OUT.',
    ];
    notes.forEach((text, i) => text && dxf.text('NOTE', [x, y - i * 6.4], i === 0 ? 4.4 : 3.1, text));
    book.add(DAY.office, 'MH MONUMENTS.dxf', dxf.toString());
  }
  if (lengthOf(curbLines.flat()) === 0) throw new Error('No curbs');
  return book;
}
