// A survey that was never made, of a place that is real: the wildlife overpass
// on U.S. 93 at Ten Mile Summit, north of Wells, Nevada, which mule deer use to
// cross the highway on their way between summer and winter range.
//
// Real: where the highway and the structure are, how long and how high they
// are and the ground around them, from public lidar flown in 2020; the fences,
// guardrails and stripes, picked from an aerial photo; the federal bench marks
// T 38 and W 38 and their elevations; the satellites, their clocks and the air
// of September 22, 2026, which come with the readings of NOAA's station P007.
//
// Made up: everything the crew does, sees and measures, and the drone. That the
// two bench marks were found, and just where they are: NOAA has them only to
// 6 seconds. The shape of the arch inside is a guess that fits its published
// width and height. The static logs are P007's own readings moved to marks
// where no receiver stood (static.ts).

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft, type LineWork, type PointWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { fetchDatasheets } from '../lib/fetch.ts';
import { FT, RAD, ZONES, combinedScale, dist, toGeo, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type StoredPoint } from '../lib/job.ts';
import { levelRun, type LevelStop } from '../lib/level.ts';
import { along, clip, insideRing, lengthOf, project, side, smooth, thin, type Line } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';
import { staticLog, stationDay } from '../lib/static.ts';
import { Raster, contours, smoothValues } from '../lib/terrain.ts';

type P = [number, number];

const LAT = 41.20765;
const LON = -114.851;
/** The highway runs straight through the structure: grid azimuth of its middle, from the lidar. */
const AZ = 41.36;
/** The two faces of the structure, by distance along the highway, meters: 162 ft apart. */
const [SW, NE] = [-76.3, -26.92];
/** Half the width of the arch at the road, and how high its crown is over the middle of the road. */
const HALF = 33 * FT;
const RISE = 22.6;
/** Where each face turns back into its wing walls, and where those end. */
const WING = { from: 11.3, to: 19.5, back: 8.4 };
/** Fence, tracks and brush as picked from the photo, meters east and north of the origin. */
const FENCE_NW: P[] = [[-14, 84], [-10.8, 71], [-7, 57.5], [-3, 43]];
const FENCE_EAST: P[] = [[30, 9.2], [44, 7.6], [60, 6], [72, 4.6], [80, 4]];
const FENCE_SOUTH: P[] = [[-7, -26], [-5, -36], [-2.6, -50], [0, -64], [3, -80]];
const FENCE_WEST: P[] = [[-40, -5.6], [-52, -6.3], [-66, -6.7], [-80, -7]];
const TRACK_SW: P[] = [[-106, -95], [-103.5, -84], [-98, -72], [-90, -60], [-80, -48], [-69, -37]];
const TRACK_NE: P[] = [[62, 62], [75, 80], [88, 94], [100, 105], [112, 115.5], [123, 124.5]];
const TRAILS: P[][] = [
  [[-62, 34], [-46, 22], [-31, 12], [-16, 6], [0, 3], [14, -2], [29, -11], [46, -17], [63, -26]],
  [[-60, 6], [-44, 4], [-28, 2], [-12, -4], [2, -9], [15, -17], [30, -30], [45, -44]],
];

export async function build(): Promise<Book> {
  const zone = ZONES.nvEast;
  const site = await Site.open({ zone, lat: LAT, lon: LON, halfN: 450, halfE: 450, pixel: 1, seed: 'ten mile crossing', osm: false });
  const O: Grid = { e: 261416.802, n: 8716962.295 };
  const root = new Rng('ten mile crossing');
  const [sin, cos] = [Math.sin(AZ * RAD), Math.cos(AZ * RAD)];
  const C: Grid = { e: O.e + 30 + 0.15 * cos, n: O.n + 43.3 - 0.15 * sin };
  /** A place by distance along the highway and to the right of its middle, going north. */
  const at = (s: number, o: number): Grid => ({ e: C.e + s * sin + o * cos, n: C.n + s * cos - o * sin });
  const where = (p: Grid) => {
    const [e, n] = [p.e - C.e, p.n - C.n];
    return { s: e * sin + n * cos, o: e * cos - n * sin };
  };
  const picked = (list: P[]): Line => list.map(([e, n]) => ({ e: O.e + e, n: O.n + n }));
  const usft = (m: number, places = 2) => (m / FT).toFixed(places);

  // ---------------------------------------------------------------- the ground, over the structure and under it
  /** The highway and its ditches. The lidar has the structure's roof over them, and blurs its faces: there the road runs on from either side. */
  const under = (p: Grid): number => {
    const { s, o } = where(p);
    const [a, b] = [-85, -21.5];
    if (s <= a || s >= b) return site.z(p);
    const across = Math.max(-10.4, Math.min(10.4, o));
    return site.z(at(a, across)) + ((site.z(at(b, across)) - site.z(at(a, across))) * (s - a)) / (b - a);
  };
  /** What a person standing in the open stands on. */
  const top = (p: Grid): number => {
    const { s, o } = where(p);
    if (s >= SW && s <= NE && Math.abs(o) < 18) return site.z(at(Math.max(SW + 2.8, Math.min(NE - 2.8, s)), o));
    if (Math.abs(o) < 10.4 && s > -85 && s < -21.5) return under(p);
    return site.z(p);
  };
  const crown = (s: number) => under(at(s, 0));
  /** The inside of the arch: flat over the lanes, steep at its feet. */
  const arch = (s: number, o: number) => crown(s) - ft(0.3) + ft(RISE + 0.3) * Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(o) / HALF) ** 2.4));
  const faces = [{ s: SW, out: -1, name: 'south-west' }, { s: NE, out: 1, name: 'north-east' }];
  const headwall = (f: (typeof faces)[number], o: number) => top(at(f.s - f.out * 0.2, o)) + ft(1);
  /** A wing wall, from the face outward. */
  const wing = (f: (typeof faces)[number], right: 1 | -1): Line => [at(f.s, right * WING.from), at(f.s + (f.out * WING.back) / 2, right * (WING.from + (WING.to - WING.from) / 2)), at(f.s + f.out * WING.back, right * WING.to)];
  const wingTop = (f: (typeof faces)[number], right: 1 | -1) => (p: Grid) => {
    const t = Math.min(1, dist(at(f.s, right * WING.from), p) / Math.hypot(WING.back, WING.to - WING.from));
    const end = site.z(at(f.s + f.out * (WING.back - 2.4), right * (WING.to + 2.4))) + ft(0.8);
    return headwall(f, right * WING.from) * (1 - t) + end * t;
  };
  const wingFoot = (f: (typeof faces)[number], right: 1 | -1) => (p: Grid) => {
    const w = where(p);
    const front = { s: w.s + f.out * 2.2, o: w.o - right * 1.6 };
    return Math.min(wingTop(f, right)(p) - ft(1), Math.abs(front.o) < 10.4 ? under(at(front.s, front.o)) : site.z(at(front.s, front.o)));
  };
  /** Distance out from the middle to the ditch, and to the top of the cut above it, along the highway. */
  const stations = Array.from({ length: 64 }, (_, i) => -180 + i * 5);
  const scanned = ([-1, 1] as const).map((right) => {
    const ditch = stations.map((s) => {
      let [best, low] = [9, Infinity];
      for (let o = 7.4; o <= 11; o += 0.2) if (under(at(s, right * o)) < low) [best, low] = [o, under(at(s, right * o))];
      return best;
    });
    const cut = stations.map((s) => {
      for (let o = 13; o < 30; o += 0.25) if ((site.z(at(s, right * (o + 1.5))) - site.z(at(s, right * o))) / 1.5 < 0.16) return o + 0.4;
      return 19;
    });
    return { right, ditch: smoothValues(ditch, 2), cut: smoothValues(cut, 1) };
  });
  const roadside = (right: 1 | -1, what: 'ditch' | 'cut', from: number, to: number): Line => {
    const list = scanned.find((x) => x.right === right)![what];
    return stations.flatMap((s, i) => (s >= from && s <= to ? [at(s, right * list[i])] : []));
  };

  // ---------------------------------------------------------------- marks
  const marks = new Map<string, Grid3>();
  const mark = (name: string, s: number, o: number, above: number) => {
    const p = at(s, o);
    marks.set(name, { ...p, z: top(p) + ft(above) });
  };
  mark('TM 1', -40, 95, 0.1);
  mark('TM 2', -268, -7.3, 0.05);
  mark('TM 3', 122, 7.5, 0.05);
  mark('TM 4', -128, 7.3, 0.05);
  mark('TM 5', 24, -7.3, 0.05);
  mark('TM 6', -47, -42, 0.1);
  /** The bench marks' places: at the railroad they are described from, at NOAA's scaled latitude. What the satellites and GEOID18 make of them is a little off their leveled elevations. */
  const BENCH = [
    { name: 'W 38', pid: 'MT0233', published: 1832.445, off: 0.017, rail: { lat: 41.22805556, lon: -114.8488509, az: 46.2 }, east: 101, described: '1 foot east of the old railroad right-of-way fence, 101 ft from its centerline' },
    { name: 'T 38', pid: 'MT0230', published: 1746.689, off: -0.014, rail: { lat: 41.15527778, lon: -114.9018042, az: 38.4 }, east: 106, described: '1 foot east of the old railroad right-of-way fence, 106 ft from its centerline' },
  ];
  for (const b of BENCH) {
    const rail = site.fromWgs(b.rail.lat, b.rail.lon);
    marks.set(b.name, { ...side(rail, b.rail.az, ft(b.east)), z: b.published + b.off });
  }
  const SITE_MARKS = ['TM 1', 'TM 2', 'TM 3', 'TM 4', 'TM 5', 'TM 6'];
  const STATIC = ['TM 1', 'TM 2', 'TM 3'];

  /** The part the drone flew, inside the public land around the highway. */
  const FLIGHT: Line = [at(-290, -122), at(-120, -128), at(40, -124), at(136, -104), at(136, -20), at(138, 10), at(92, 44), at(40, 92), at(-20, 122), at(-150, 122), at(-290, 112)];
  const targets: { name: string; pos: Grid3; planned: Grid; kind: 'Checkerboard' | 'Painted chevron' }[] = [];
  {
    const r = root.fork('targets');
    const list: [number, number, ('Painted chevron')?][] = [[-262, -96], [-272, 6.2, 'Painted chevron'], [-256, 92], [-168, -104], [-150, -6.3, 'Painted chevron'], [-148, 98], [-62, -98], [-51, 3], [-58, 104], [38, -102], [52, 6.2, 'Painted chevron'], [44, 74], [120, -92], [124, -6.3, 'Painted chevron']];
    list.forEach(([s, o, paint], i) => {
      const planned = at(s, o);
      const p = paint ? { n: planned.n + r.normal(0, 0.25), e: planned.e + r.normal(0, 0.25) } : { n: planned.n + r.normal(0, 1.6), e: planned.e + r.normal(0, 1.6) };
      targets.push({ name: String(301 + i), planned, pos: { ...p, z: top(p) + (paint ? 0 : ft(0.03)) }, kind: paint ?? 'Checkerboard' });
    });
  }
  /** Places to try the drone's surface against, away from its targets. */
  const checks: { name: string; pos: Grid3; on: 'Pavement' | 'Bare ground' | 'Grass' | 'Brush' }[] = [];
  {
    const r = root.fork('checks');
    const kinds = [...Array<'Pavement'>(9).fill('Pavement'), ...Array<'Bare ground'>(13).fill('Bare ground'), ...Array<'Grass'>(8).fill('Grass'), ...Array<'Brush'>(8).fill('Brush')];
    for (const on of kinds) {
      for (let tries = 0; tries < 4000; tries++) {
        const s = r.uniform(-280, 128);
        const p = at(s, on === 'Pavement' ? r.pick([-5.7, 5.7]) : r.pick([-1, 1]) * r.uniform(24, 118));
        if (!insideRing(FLIGHT, p) || Math.min(...targets.map((t) => dist(t.pos, p))) < 14 || Math.min(999, ...checks.map((c) => dist(c.pos, p))) < 20 || (on === 'Pavement' && s > SW - 14 && s < NE + 14)) continue;
        checks.push({ name: '', pos: { ...p, z: top(p) }, on });
        break;
      }
    }
    // Walked in order: up the west side, back down the east.
    checks.sort((a, b) => {
      const [x, y] = [where(a.pos), where(b.pos)];
      return (x.o < 0 ? x.s : 1000 - x.s) - (y.o < 0 ? y.s : 1000 - y.s);
    });
    checks.forEach((c, i) => (c.name = String(401 + i)));
  }

  // ---------------------------------------------------------------- the book
  const book = new Book({
    key: 'nv-ten-mile-crossing',
    name: 'Ten Mile Summit Wildlife Crossing',
    blurb: 'Control, aerial targets and topography of the deer overpass on U.S. 93 in Nevada: static GNSS logs, a base and rover, a total station set up inside the arch, and a drone surface checked on the ground.',
    about: `Mule deer cross U.S. 93 north of Wells, Nevada, twice a year. In 2010 the state built them a bridge at Ten Mile Summit: a concrete arch over the highway with earth and brush on top, and 8 ft fences that lead the herd to it. The highway, the structure and the ground here are where public lidar has them. The fences and guardrails are from an aerial photo. The bench marks T 38 and W 38 are real, and so are their elevations.

The survey in this book was never made or ordered, and nothing in it says that work on the crossing is planned. The crew, its days, every measurement and the drone flight are made up. So is the finding of the two bench marks. The static GNSS logs are made from the real readings of NOAA's station P007, 35 miles away, on September 22, 2026, moved to marks where no receiver stood. The inside of the arch is a guess that fits its published width and height. Do not use any of it for clearances.

What to look at: eight static logs of two sessions, which the app places from NOAA's stations by itself. Fourteen aerial targets, measured twice on different days. A free station under the arch, resected from three marks outside it. Clearances over the lanes. And a surface from the drone, tried against 38 places the crew measured on foot.`,
    kind: 'Control and photo control survey with structure topography',
    state: 'Nevada',
    place: 'U.S. 93 at Ten Mile Summit, Elko County',
    zone,
    sources: [
      'Ground: USGS 3D Elevation Program, 1 meter lidar of 2020',
      'Highway edges, fences and guardrails: aerial photo, Esri World Imagery',
      'GNSS readings of September 22, 2026: NOAA CORS Network station P007, Network of the Americas (EarthScope, doi:10.7283/T5Q23X7G)',
      'Bench marks T 38 (MT0230) and W 38 (MT0233): National Geodetic Survey',
      'The crossing, its purpose and its size: U.S. Fish and Wildlife Service, Nevada Department of Transportation, Roads and Bridges magazine, OpenStreetMap',
      'Public land: Bureau of Land Management',
      'Geoid: NGS GEOID18',
    ],
    tour: [
      'Tap TM 1 A.26o in the file list: the app has placed the log from NOAA stations, and says from which one and how well.',
      'Open TM 0924 TS.jxl and tap RS 1. It is a free station: nothing in the ground, its place found from three marks outside the arch. TM REPORT.txt has what each sight disagreed by.',
      'Tap a CLR point under the arch to read the clearance written on it.',
      'Tap target 308 in TM 0923 GPS.jxl, then in TM 0924 GPS.jxl: the same nail a day later, as a check.',
      'Open TM CROSSING.dxf for the drone\'s contours, with the arch, the fences and the guardrails over them.',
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
  const signed = (v: number, places = 2) => (Number(v.toFixed(places)) === 0 ? (0).toFixed(places).padStart(places + 3) : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(places)}`);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const rms = (list: number[]) => Math.sqrt(mean(list.map((v) => v * v)));
  const csv = (rows: [string, Grid3, string][]) => `${rows.map(([n, p, d]) => `${n},${usft(p.n, 3)},${usft(p.e, 3)},${usft(p.z, 3)},${d}`).join('\r\n')}\r\n`;
  const DAYS = ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25'];
  const OFFICE = '2026-10-02';

  // ============================================================ 9/21: the plan, and the marks set
  {
    const ll = (p: Grid) => {
      const w = site.toWgs(p);
      return `${w.lon.toFixed(7)},${w.lat.toFixed(7)},0`;
    };
    const spot = (name: string, p: Grid, style: string, text: string) => `      <Placemark><name>${name}</name><description>${text}</description><styleUrl>#${style}</styleUrl><Point><coordinates>${ll(p)}</coordinates></Point></Placemark>`;
    const icon = (id: string, color: string, href: string, scale: number) => `    <Style id="${id}"><IconStyle><color>${color}</color><scale>${scale}</scale><Icon><href>http://maps.google.com/mapfiles/kml/${href}</href></Icon></IconStyle></Style>`;
    book.add(DAYS[0], 'TM TARGET PLAN.kml', [
      '<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', '  <Document>', '    <name>Ten Mile Summit: flight area and targets</name>', `    <description>${SIMULATED}</description>`,
      '    <Style id="area"><LineStyle><color>ffffaa00</color><width>2</width></LineStyle><PolyStyle><color>20ffaa00</color></PolyStyle></Style>',
      icon('target', 'ff00ffff', 'shapes/placemark_square.png', 0.8), icon('mark', 'ff3030ff', 'shapes/triangle.png', 0.9),
      '    <Folder><name>Flight area</name>',
      `      <Placemark><name>Flight area</name><description>Fly at 250 ft above the ground, 80 percent ahead and 70 percent to the side, with a second pass across the first over the structure.</description><styleUrl>#area</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${[...FLIGHT, FLIGHT[0]].map(ll).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`,
      '    </Folder>', '    <Folder><name>Targets, planned</name>',
      ...targets.map((t) => spot(t.name, t.planned, 'target', t.kind === 'Checkerboard' ? 'Black and white panel, 2 ft, on a nail' : 'Chevron painted on the shoulder')),
      '    </Folder>', '    <Folder><name>Bench marks to look for</name>',
      ...BENCH.map((b) => spot(b.name, toBench(b), 'mark', `${b.pid}, NAVD 88 ${b.published.toFixed(3)} m, second order. Described as ${b.described}. NOAA has it only to 6 seconds: look along the old grade.`)),
      '    </Folder>', '  </Document>', '</kml>', '',
    ].join('\n'));
    function toBench(b: (typeof BENCH)[number]) {
      return site.fromWgs(b.rail.lat, b.rail.lon);
    }
    book.add(DAYS[0], 'NGS datasheets.ds', await fetchDatasheets(BENCH.map((b) => b.pid), '2026-09-18'));
    book.add(DAYS[0], 'TM NOTES 0921.txt', crlf([
      'TEN MILE SUMMIT CROSSING, MONDAY SEPTEMBER 21, 2026',
      SIMULATED,
      '',
      wrapText('Crew of three. Clear, 41 F at 7:30, 74 by afternoon, wind from the west after noon. Drove both ways through the crossing first: the shoulders are 8 ft or so, with rail through the arch on both sides: on the right from 285 ft south of it to 175 ft past, on the left from 185 ft south to 280 ft past. All work stays behind the rail or off the pavement. Signs up both ways, no lane closed.'),
      '',
      'MARKS SET',
      '  TM 1   5/8 in. rebar and cap on the rise east of the crossing, open sky all round. Base goes here.',
      '  TM 2   5/8 in. rebar and cap, left shoulder, 630 ft south of the arch.',
      '  TM 3   5/8 in. rebar and cap, right shoulder, 490 ft north of the arch.',
      '  TM 4   mag nail and washer in the gravel edge behind the right rail, 170 ft south. Sees the south-west face and through to TM 5.',
      '  TM 5   mag nail and washer behind the left rail, 167 ft north. Sees the north-east face.',
      '  TM 6   5/8 in. rebar and cap in the sage west of the crossing, between the two fences that lead to it.',
      '',
      'BENCH MARKS',
      '  W 38   found, disk in the top of a concrete post, stamped W-38 1934. Post solid, a hand high. Clear sky.',
      '  T 38   found, disk stamped T-38 1934. Post leans a little to the east; disk tight. Clear sky.',
      wrapText('Both within a few feet of where the descriptions put them from the old grade. The rails are gone but the bed is plain. Photos on the tablet.', '  '),
      '',
      'TARGETS',
      wrapText('Fourteen, 301 to 314. Ten are panels nailed through the middle and pinned at the corners with rocks on them. Four are chevrons painted on the shoulder, point to the north, the point is the mark. 308 is on top of the arch. All set where the plan has them within a few feet; the brush was cut back around 301, 304 and 310.', '  '),
      '',
      'Deer sign all over the top of the crossing. Two does watched us from the west side at sundown.',
      '',
    ]));
  }

  // ============================================================ 9/22: static
  const day = await stationDay('P007', DAYS[1]);
  const RX: Record<string, { serial: string; antenna: string }> = {
    'TM 1': { serial: '5137K74618', antenna: '1441033821' }, 'TM 2': { serial: '5143K75022', antenna: '1441033907' }, 'TM 3': { serial: '5204K76310', antenna: '1441034116' },
    'W 38': { serial: '5212K76984', antenna: '1441034402' }, 'T 38': { serial: '5212K76984', antenna: '1441034402' },
  };
  const SESSIONS = [
    { key: 'A', marks: ['TM 1', 'TM 2', 'TM 3', 'W 38'], start: ['15:21:30', '15:38:00', '15:52:00', '16:14:30'], stop: ['18:31:00', '18:44:30', '18:37:00', '18:36:30'] },
    { key: 'B', marks: ['TM 1', 'TM 2', 'TM 3', 'T 38'], start: ['19:20:00', '19:33:30', '19:44:00', '20:08:00'], stop: ['22:31:00', '22:44:00', '22:39:30', '22:30:30'] },
  ];
  const solved = new Map<string, { key: string; pos: Grid3 }[]>();
  const local = (utc: string) => {
    const [h, m] = utc.split(':').map(Number);
    const at = h - 7;
    return `${((at + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${at < 12 ? 'AM' : 'PM'}`;
  };
  const sheet: string[] = [];
  for (const s of SESSIONS) {
    s.marks.forEach((name, i) => {
      const p = marks.get(name)!;
      const g = toGeo(zone, p.n, p.e);
      const r = root.fork(`static ${name} ${s.key}`);
      const file = `${name} ${s.key}.26o`;
      book.add(DAYS[1], file, staticLog(day, {
        marker: name, at: { lat: g.lat, lon: g.lon, height: p.z + site.geoidN(g.lat, g.lon) }, antennaHeight: 2,
        start: `${DAYS[1]}T${s.start[i]}Z`, stop: `${DAYS[1]}T${s.stop[i]}Z`, receiver: { type: 'TRIMBLE NETR9', serial: RX[name].serial, version: '5.45' }, antenna: { type: 'TRM57971.00     NONE', serial: RX[name].antenna },
        comments: ['SIMULATED DATA for the OpenFieldView showcase.', 'No receiver stood here. Made from the real readings of', 'NOAA CORS Network station P007 on this day (EarthScope,', 'Network of the Americas, doi:10.7283/T5Q23X7G), moved to', 'this mark by calculation. Not for any other use.'],
      }, r, root.fork(`sky ${s.key}`)));
      sheet.push(`  ${name}   ${s.key}   ${local(s.start[i]).padStart(8)}   ${local(s.stop[i]).padStart(8)}   ${RX[name].serial}   ${RX[name].antenna}    2.000 m    ${file}`);
      solved.set(name, [...(solved.get(name) ?? []), { key: s.key, pos: { n: p.n + r.normal(0, 0.0025), e: p.e + r.normal(0, 0.0025), z: p.z + r.normal(0, 0.006) } }]);
    });
  }
  book.add(DAYS[1], 'TM STATIC SHEETS.txt', crlf([
    'STATIC SESSIONS, TUESDAY SEPTEMBER 22, 2026',
    SIMULATED,
    '',
    wrapText('Four receivers, 30 second logs. All on 2 m fixed-height tripods, legs sandbagged, bubble looked at going up and coming down. The height is from the mark to the bottom of the antenna mount. Times are Pacific Daylight Time.'),
    '',
    '  mark session  on         off        receiver     antenna       height     file',
    ...sheet,
    '',
    wrapText('The fourth receiver was on W 38 in the morning and on T 38 in the afternoon, nearly 6 miles apart along the old grade. The other three were taken down and set up again between the sessions. TM 2 was off its bubble by a third when it came down at 3:44: call it 0.004 ft at the mark.'),
    wrapText('A cattle truck stopped beside TM 3 from 9:20 to 9:35.'),
    '',
  ]));

  /** Coordinates the office gave back Wednesday morning: the two sessions' mean. */
  const control = new Map<string, Grid3>();
  for (const n of [...STATIC, 'W 38', 'T 38']) {
    const list = solved.get(n)!.map((x) => x.pos);
    control.set(n, { n: mean(list.map((p) => p.n)), e: mean(list.map((p) => p.e)), z: mean(list.map((p) => p.z)) });
  }
  const CONTROL_FILE = 'TM CONTROL 0923.csv';
  const NOTES: Record<string, string> = { 'TM 1': 'REBAR AND CAP', 'TM 2': 'REBAR AND CAP', 'TM 3': 'REBAR AND CAP', 'TM 4': 'MAG NAIL AND WASHER', 'TM 5': 'MAG NAIL AND WASHER', 'TM 6': 'REBAR AND CAP', 'W 38': 'NGS BENCH MARK MT0233', 'T 38': 'NGS BENCH MARK MT0230' };
  book.add(DAYS[2], CONTROL_FILE, csv([...STATIC, 'W 38', 'T 38'].map((n) => [n, control.get(n)!, `${/38/.test(n) ? 'BM' : 'CP'} ${NOTES[n]}`])));

  // ---------------------------------------------------------------- how the jobs are run
  const kit = { rover: RECEIVERS.r12i('6409R00528'), base: RECEIVERS.r10('5931R10382'), gun: INSTRUMENTS.s7('37533908', 'S7 37533908') };
  const start = (o: { name: string; created: string; note: string; controller: string; linked?: string[] }) => {
    const job = new Job({ name: o.name, zone, project: 'TEN MILE SUMMIT', created: o.created, controllerSerial: o.controller, projectHeight: ft(6100), geoidN: site.geoidN, description: SIMULATED, note: SIMULATED, linked: o.linked, mapFiles: ['TM TARGET PLAN.kml'], rng: root.fork(o.name) });
    job.wait(200);
    job.note(o.note);
    return job;
  };
  const FIELD = { gps: 'DAC234800653', gun: 'DAC234800671' };
  const sky = (p: Grid) => {
    const { s, o } = where(p);
    if (Math.abs(o) > 21) return 0.02;
    const near = Math.min(Math.abs(s - SW), Math.abs(s - NE));
    if (s > SW && s < NE) return 0.02;
    return near < 6 ? 0.55 : near < 14 ? 0.3 : Math.abs(o) > 7 ? 0.1 : 0.05;
  };
  const rover = (job: Job, next: number) => new Crew({ job, ground: top, mode: 'rtk', next, rng: root.fork(`${job.opts.name} crew`), marks, sky, walk: 1.1, blunder: 0.006, endCodes: true });
  const base = (job: Job) => {
    job.keyIn({ name: 'TM 1', code: 'CP', pos: control.get('TM 1')!, from: CONTROL_FILE });
    job.wait(400).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: 'TM 1', baseHeight: 2, short: true });
  };
  const bring = (job: Job, names: string[], from: string, code: string, list: Map<string, Grid3>) => {
    for (const n of names) {
      job.keyIn({ name: n, code, pos: list.get(n)!, from });
      job.wait(2);
    }
  };
  for (const t of targets) marks.set(t.name, t.pos);

  // ============================================================ 9/23: the targets, the first time
  const first = new Map<string, StoredPoint>();
  const second = new Map<string, StoredPoint>();
  const checked: { c: (typeof checks)[number]; got: StoredPoint }[] = [];
  const topo: StoredPoint[] = [];
  {
    const job = start({
      name: 'TM 0923 GPS', created: '2026-09-23T09:48:12', controller: FIELD.gps, linked: [CONTROL_FILE],
      note: 'Clear, 52 F, wind south-west 6 mph.\nBase on TM 1 at the coordinates from Tuesday\'s static, fixed-height tripod. Rover pole 2.000 m.\nTM 2 and TM 3 checked first. Then TM 4, 5 and 6, the fourteen targets, and places to try the drone\'s surface against.\nNevada State Plane, East Zone, NAD 83 (2011), US survey feet. NAVD 88 by GEOID18.',
    });
    base(job);
    const crew = rover(job, 1001);
    crew.standAt(marks.get('TM 1')!);
    bring(job, ['TM 2', 'TM 3'], CONTROL_FILE, 'CP', control);
    const look = (name: string, code: string, attrs: Record<string, string>, note?: string, epochs = 180) => {
      const p = crew.shot(code, marks.get(name)!, { name, kind: 'observed', epochs, attrs, note });
      first.set(name, p);
    };
    crew.check('TM 3');
    look('TM 5', 'CP', { Mark: 'Mag nail', 'Set in': 'Ground', Condition: 'Good' }, 'Behind the left rail. For the instrument at the north-east face.');
    const target = (t: (typeof targets)[number]) => look(t.name, 'GCP', { Target: t.kind, 'Target ID': t.name }, t.name === '308' ? 'On top of the arch' : undefined, 60);
    const byName = (n: string) => targets.find((t) => t.name === n)!;
    for (const n of ['314', '313', '311', '312', '309', '308', '310']) target(byName(n));
    look('TM 6', 'CP', { Mark: 'Rebar and cap', 'Set in': 'Ground', Condition: 'Good' });
    for (const n of ['307', '304', '305']) target(byName(n));
    look('TM 4', 'CP', { Mark: 'Mag nail', 'Set in': 'Ground', Condition: 'Good' }, 'Behind the right rail. For the instrument at the south-west face.');
    for (const n of ['306', '303', '302', '301']) target(byName(n));
    crew.check('TM 2');
    job.wait(1500).note('Lunch at the truck. Now the check places, one look of 15 seconds each. The code says what is under the pole.');
    for (const c of checks) {
      const got = crew.shot('CKP', c.pos, { name: c.name, epochs: 15, attrs: { On: c.on }, quick: c.name !== '401', note: c.on === 'Brush' && c.name.endsWith('5') ? 'Pole pushed down through the sage to the dirt' : undefined });
      checked.push({ c, got });
    }
    crew.check('TM 3');
    job.wait(300).endSurvey();
    book.add(DAYS[2], `${job.opts.name}.jxl`, job.toJxl());
  }
  const FIRST_FILE = 'TM TARGETS 0923.csv';
  const kept = new Map([...first].map(([n, p]) => [n, { n: p.n, e: p.e, z: p.z }]));
  book.add(DAYS[2], FIRST_FILE, csv([...first].sort(([a], [b]) => a.localeCompare(b)).map(([n, p]) => [n, p, p.code])));

  // ---------------------------------------------------------------- what the instrument measures
  const rail = (right: 1 | -1, from: number, to: number, inside: boolean): LineWork => {
    const o = right > 0 ? 5.6 : -5.9;
    // The rail bends away from the road over its last 50 ft.
    const ends = right > 0 ? [-163, 27] : [-133, 58];
    const out = (s: number) => right * 1.4 * Math.max(0, 1 - Math.abs(s - ends[0]) / 15, 1 - Math.abs(s - ends[1]) / 15) ** 1.6;
    const list = Array.from({ length: Math.round((to - from) / 2.5) + 1 }, (_, i) => from + ((to - from) * i) / Math.round((to - from) / 2.5));
    return { code: 'GR', line: list.map((s) => at(s, o + out(s))), z: under, spacing: 12, bend: 5, fuzz: 0.02, attrs: { Rail: 'W-beam', Posts: 'Steel', 'Shot at': 'Face of rail', Height: 2.6, ...(inside ? { Surface: 'Ground under' } : {}) } };
  };
  const road = (from: number, to: number, inside: boolean): LineWork[] => {
    const under_ = inside ? { Surface: 'Ground under' } : undefined;
    const line = (o: number): Line => [at(from, o), at((from + to) / 2, o), at(to, o)];
    const spacing = inside ? 12 : 16;
    return [
      ...[-5.05, 5.05].map((o): LineWork => ({ code: 'AC', line: line(o), z: under, spacing, fuzz: 0.025, attrs: { Part: 'Shoulder', ...under_ } })),
      ...[-3.7, 3.7].map((o): LineWork => ({ code: 'STR', line: line(o), z: under, spacing, fuzz: 0.01, reflectorless: true, attrs: { Stripe: 'Edge line', Color: 'White', Pattern: 'Solid', Width: '6 in', ...under_ } })),
      { code: 'STR', line: line(0), z: under, spacing, fuzz: 0.01, reflectorless: true, attrs: { Stripe: 'Centerline', Color: 'Yellow', Pattern: 'Double solid', Width: '4 in', ...under_ }, note: 'Middle of the pair, without a prism: nobody stands in the road' },
    ];
  };
  const AROUND = [-9.95, -9.55, -8.7, -7.3, -5.6, -3.7, -1.85, 0, 1.85, 3.7, 5.6, 7.3, 8.7, 9.55, 9.95];
  const face = (f: (typeof faces)[number]): LineWork[] => [
    { code: 'TUN', line: AROUND.map((o) => at(f.s, o)), z: (p) => arch(f.s, where(p).o), corners: true, fuzz: 0.006, reflectorless: true, attrs: { 'Shot at': 'Portal face' }, note: `Edge of the arch at the ${f.name} face, foot to foot` },
    { code: 'WLT', line: [-16, -11.3, -5.5, 0, 5.5, 11.3, 17].map((o) => at(f.s, o)), z: (p) => headwall(f, where(p).o), corners: true, fuzz: 0.006, reflectorless: true, attrs: { Wall: 'Retaining', Material: 'Concrete', Face: 'Front' }, note: `Top of the headwall, ${f.name} face` },
    ...([-1, 1] as const).flatMap((right): LineWork[] => [
      { code: 'WGW', line: wing(f, right), z: wingTop(f, right), corners: true, fuzz: 0.006, reflectorless: true, attrs: { 'Shot at': 'Top', Material: 'Concrete', Surface: 'None' } },
      { code: 'WGW', line: wing(f, right).map((p) => ({ n: p.n + f.out * 0.12 * cos, e: p.e + f.out * 0.12 * sin })), z: wingFoot(f, right), corners: true, fuzz: 0.02, attrs: { 'Shot at': 'Base at ground', Material: 'Concrete' } },
    ]),
  ];
  const gunCrew = (job: Job, next: number, see: string[]) => new Crew({ job, ground: under, mode: 'ts', next, rng: root.fork(`${job.opts.name} crew`), marks, control: see, reach: 260, blunder: 0.006, endCodes: true, rod: { name: 'Target 1', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562) } });

  {
    const job = start({
      name: 'TM 0923 TS', created: '2026-09-23T13:20:40', controller: FIELD.gun, linked: [CONTROL_FILE, FIRST_FILE],
      note: 'S7 at the south-west face of the crossing. On TM 4, sighting TM 2, TM 5 through the arch for a check.\nFace of the arch, headwall, wing walls, rail and road from the arch south.\nThe walls and the stripes are measured without a prism.',
    });
    bring(job, ['TM 2'], CONTROL_FILE, 'CP', control);
    bring(job, ['TM 4', 'TM 5'], FIRST_FILE, 'CP', kept);
    job.connect(kit.gun, { pressure: 813.4, temperature: 21 });
    const crew = gunCrew(job, 2001, ['TM 4', 'TM 2', 'TM 5']);
    crew.standAt(marks.get('TM 4')!);
    crew.setup('TM 4', 'TM 2');
    crew.survey(face(faces[0]));
    crew.survey([...road(-168, SW - 0.6, false), rail(1, -163, SW - 0.6, false), rail(-1, -133, SW - 0.6, false)], [
      { code: 'GRE', pos: at(-163.3, 7.1), attrs: { End: 'Flared terminal' } },
      { code: 'GRE', pos: at(-133.3, -7.4), attrs: { End: 'Flared terminal' } },
    ], { pickUp: 1.5 });
    job.wait(120);
    crew.check('TM 5');
    topo.push(...crew.taken);
    book.add(DAYS[2], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 9/24: the targets again, the flight, the top
  {
    const job = start({
      name: 'TM 0924 GPS', created: '2026-09-24T07:12:33', controller: FIELD.gps, linked: [CONTROL_FILE, FIRST_FILE],
      note: 'Clear and still, 38 F, frost on the panels.\nBase on TM 1 again. Every target a second time before the flight, as a check on Wednesday\'s, three hours earlier in the day so that the satellites stand differently.\nAfter the flight: fences, deer trails and the top of the crossing.',
    });
    base(job);
    const crew = rover(job, 1101);
    crew.standAt(marks.get('TM 1')!);
    bring(job, ['TM 2', 'TM 3'], CONTROL_FILE, 'CP', control);
    bring(job, [...first.keys()].filter((n) => !/^3/.test(n)), FIRST_FILE, 'CP', kept);
    bring(job, targets.map((t) => t.name), FIRST_FILE, 'GCP', kept);
    const again = (name: string, code: string, epochs: number) => {
      job.wait(epochs + crew.rng.uniform(4, 15));
      second.set(name, crew.shot(code, marks.get(name)!, { name, kind: 'check', epochs }));
    };
    crew.check('TM 2');
    for (const n of ['302', '301']) again(n, 'GCP', 60);
    for (const n of ['303', '306']) again(n, 'GCP', 60);
    again('TM 4', 'CP', 180);
    for (const n of ['305', '304', '307']) again(n, 'GCP', 60);
    again('TM 6', 'CP', 180);
    for (const n of ['310', '308', '309', '312', '311']) again(n, 'GCP', 60);
    again('TM 5', 'CP', 180);
    for (const n of ['313', '314']) again(n, 'GCP', 60);
    crew.check('TM 3');
    job.at('2026-09-24T10:46:00');
    job.note('Drone up at 10:58, down for good at 11:51, two batteries. Crew off the ground it flew except for the instrument under the arch.');
    job.at('2026-09-24T12:40:00');
    const wire = { Wire: 'Woven wire', Height: 8, Condition: 'Good' };
    const onWall = (f: (typeof faces)[number], from: number, to: number): Line => [from, from + (to - from) / 3, from + ((to - from) * 2) / 3, to].map((o) => at(f.s - f.out * 0.3, o));
    const deck: PointWork[] = [];
    const r = root.fork('deck');
    for (let s = -70; s <= -33; s += 9.2) for (let o = -27; o <= 32; o += 9.5) {
      const p = at(s + r.normal(0, 0.9), o + r.normal(0, 0.9));
      deck.push({ code: 'GND', pos: p, attrs: { Ground: r.chance(0.55) ? 'Dirt' : 'Grass' } });
    }
    crew.survey([
      { code: 'FBW', line: [...picked(FENCE_NW), ...onWall(faces[1], -16, 17.6), ...picked(FENCE_EAST)], spacing: 16, bend: 12, fuzz: 0.03, attrs: wire, note: 'Deer fence, 8 ft woven wire. Runs over the headwall.' },
      { code: 'FBW', line: [...picked(FENCE_WEST).reverse(), ...onWall(faces[0], -16, 17.6), ...picked(FENCE_SOUTH)], spacing: 16, bend: 12, fuzz: 0.03, attrs: wire },
    ]);
    crew.survey(TRAILS.map((t): LineWork => ({ code: 'TRAIL', line: smooth(picked(t), 2), spacing: 13, bend: 14, fuzz: 0.1, attrs: { Kind: 'Game trail', Material: 'Dirt', Width: 1.5 }, note: 'Worn to dust, fresh tracks both ways' })), [
      ...deck,
      { code: 'SHB', pos: { e: O.e + 3, n: O.n + 47 }, attrs: { Species: 'Big sagebrush', Canopy: 6 } },
      { code: 'SHB', pos: { e: O.e - 46, n: O.n + 24 }, attrs: { Species: 'Big sagebrush', Canopy: 5 } },
      { code: 'SHB', pos: { e: O.e + 7, n: O.n - 33 }, attrs: { Species: 'Rabbitbrush', Canopy: 4 } },
    ], { pickUp: 3 });
    crew.check('TM 6');
    job.wait(200).endSurvey();
    topo.push(...crew.taken.filter((p) => /^\d{4}$/.test(p.name)));
    book.add(DAYS[3], `${job.opts.name}.jxl`, job.toJxl());
  }
  book.add(DAYS[3], 'TM FLIGHT 0924.txt', crlf([
    'FLIGHT LOG, TEN MILE SUMMIT CROSSING, THURSDAY SEPTEMBER 24, 2026',
    SIMULATED,
    'No aircraft flew.',
    '',
    '  off the ground     10:58 AM and 11:29 AM PDT, two batteries, from the rise beside TM 1',
    '  down               11:24 AM and 11:51 AM',
    '  height             250 ft over the ground, following it',
    '  overlap            80 percent ahead, 70 to the side',
    '  lines              one set along the highway, one across it over the structure, and one ring around each face with the camera tipped 45 degrees',
    '  pictures           638, camera of 45 megapixels, 0.4 in. on the ground, mechanical shutter',
    '  sun                43 to 47 degrees up, no cloud',
    '  wind               3 to 6 mph from the west on the ground',
    '  watching           one flies, one watches the sky and the road. No pass was flown over moving traffic: the aircraft waited off the shoulder.',
    '',
    'All fourteen targets show in nine pictures or more. 305 has a tire track across it and can still be read.',
    '',
  ]));

  const clearances: { s: number; o: number; name: string; feet: number }[] = [];
  let free: StoredPoint;
  let left: { name: string; n: number; e: number; z: number }[] = [];
  {
    const job = start({
      name: 'TM 0924 TS', created: '2026-09-24T08:31:05', controller: FIELD.gun, linked: [CONTROL_FILE, FIRST_FILE],
      note: 'Inside the arch, then the north-east face.\nNothing can be set under the arch by GNSS, and a mark there would be lost to the next grader. So the instrument stands where it sees best, behind the right rail half way through, and finds its place from TM 4 on one side and TM 5 and TM 3 on the other.',
    });
    bring(job, ['TM 3'], CONTROL_FILE, 'CP', control);
    bring(job, ['TM 4', 'TM 5'], FIRST_FILE, 'CP', kept);
    job.connect(kit.gun, { pressure: 815.1, temperature: 7 });
    const crew = gunCrew(job, 2201, ['RS 1']);
    const spot = at(-51.2, 8.2);
    crew.standAt(spot);
    free = crew.resect('RS 1', { ...spot, z: under(spot) }, ['TM 4', 'TM 5', 'TM 3'], { code: 'CP', sets: 2, note: 'Free station. Nothing set. Three marks, two sets on both faces.' });
    job.wait(60);
    const [a, b] = [SW + 0.5, NE - 0.5];
    const lengthwise = (o: number, n = 4): Line => Array.from({ length: n }, (_, i) => at(a + ((b - a) * i) / (n - 1), o));
    crew.survey([
      ...[-9.9, 9.9].map((o): LineWork => ({ code: 'TUN', line: lengthwise(o), z: (p) => under(p) + 0.01, spacing: 9, fuzz: 0.01, attrs: { 'Shot at': 'Wall at floor', Surface: 'Ground under' } })),
      { code: 'TUN', line: lengthwise(0), z: (p) => arch(where(p).s, 0), spacing: 8, fuzz: 0.01, reflectorless: true, attrs: { 'Shot at': 'Crown' }, note: 'Precast segments, joints tight. One shot in each second segment.' },
    ]);
    // Each line starts on yesterday's last shot, just outside the portal, and runs on to the first of the next setup.
    crew.survey([...road(SW - 0.6, NE + 0.6, true), rail(1, SW - 0.6, NE + 0.6, true), rail(-1, SW - 0.6, NE + 0.6, true)]);
    job.note('Clearances: 24 ft and 12 ft each side of the middle and in the middle, at both faces and half way. The number on each point is straight down from the concrete to the pavement or the gravel.');
    for (const s of [SW + 0.35, -51.6, NE - 0.35]) {
      for (const o of [-24, -12, 0, 12, 24].map((v) => v * FT)) {
        const p = at(s, o);
        let feet = 0;
        const got = crew.shot('CLR', { ...p, z: arch(s, o) }, { reflectorless: true, quick: clearances.length > 0, attrs: { Under: 'Tunnel', Surface: 'Soffit' }, attrsOf: (m) => ({ Clearance: (feet = Math.round(((m.z - under(p)) / FT + crew.rng.normal(0, 0.02)) * 10) / 10) }) });
        clearances.push({ s, o, name: got.name, feet });
      }
    }
    job.wait(100);
    topo.push(...crew.taken);
    job.at('2026-09-24T12:55:00');
    job.note('Instrument carried out to TM 5, sighting TM 3. Warmer now: air set again.');
    job.connect(kit.gun, { pressure: 813.9, temperature: 20 });
    const out = gunCrew(job, crew.nextNumber, ['TM 5', 'TM 3', 'TM 4']);
    out.standAt(marks.get('TM 5')!);
    out.setup('TM 5', 'TM 3');
    out.survey(face(faces[1]));
    out.survey([...road(NE + 0.6, 66, false), rail(1, NE + 0.6, 27, false), rail(-1, NE + 0.6, 58, false)], [
      { code: 'GRE', pos: at(27.3, 7.1), attrs: { End: 'Flared terminal' } },
      { code: 'GRE', pos: at(58.3, -7.4), attrs: { End: 'Flared terminal' } },
    ], { pickUp: 1.5 });
    job.wait(150);
    out.check('TM 3');
    topo.push(...out.taken);
    const file = job.toJxl();
    book.add(DAYS[3], `${job.opts.name}.jxl`, file);
    // What each sight of the free station disagreed by, as the file has it.
    const each = [...file.matchAll(/<ResidualsRecord[^]*?<PointName>(.*?)<[^]*?<DeltaNorth>(.*?)<[^]*?<DeltaEast>(.*?)<[^]*?<DeltaElevation>(.*?)</g)].map((m) => ({ name: m[1], n: Number(m[2]), e: Number(m[3]), z: Number(m[4]) }));
    left = [...new Set(each.map((x) => x.name))].map((name) => {
      const of = each.filter((x) => x.name === name);
      return { name, n: mean(of.map((x) => x.n)), e: mean(of.map((x) => x.e)), z: mean(of.map((x) => x.z)) };
    });
  }

  // ============================================================ 9/25: levels, ditches and the tops of the cuts
  const stop = (name: string): LevelStop => ({ name, at: marks.get(name)!, z: marks.get(name)!.z });
  const levels = levelRun({ name: 'TM LEVELS 0925', stops: ['TM 1', 'TM 3', 'TM 5', 'TM 4', 'TM 2', 'TM 6'].map(stop), given: control.get('TM 1')!.z, rng: root.fork('levels'), sight: 27 });
  book.add(DAYS[4], 'TM LEVELS 0925.dat', levels.text);
  {
    const job = start({
      name: 'TM 0925 GPS', created: '2026-09-25T08:02:19', controller: FIELD.gps, linked: [CONTROL_FILE],
      note: 'High cloud, 49 F.\nOne carries levels round the marks with the digital level while the rover walks the ditches, the tops of the cuts and the two tracks: lines the drone\'s surface needs and can\'t see sharply.\nTargets picked up at the end of the day.',
    });
    base(job);
    const crew = rover(job, 1301);
    crew.standAt(marks.get('TM 1')!);
    bring(job, ['TM 2', 'TM 3'], CONTROL_FILE, 'CP', control);
    crew.check('TM 3');
    const ditch = { Channel: 'Ditch', Lining: 'Earth' };
    crew.survey([
      ...([-1, 1] as const).flatMap((right): LineWork[] => [
        { code: 'FL', line: roadside(right, 'ditch', -20, 100), spacing: 13, fuzz: 0.05, attrs: ditch },
        { code: 'FL', line: roadside(right, 'ditch', -165, -86), spacing: 13, fuzz: 0.05, attrs: ditch },
        { code: 'TOP', line: roadside(right, 'cut', -14, 100), spacing: 12, fuzz: 0.12, attrs: { Ground: 'Dirt' } },
        { code: 'TOP', line: roadside(right, 'cut', -160, -88), spacing: 12, fuzz: 0.12, attrs: { Ground: 'Dirt' } },
      ]),
      { code: 'DRD', line: smooth(picked(TRACK_SW), 1), spacing: 14, fuzz: 0.1, attrs: { 'Shot at': 'Centerline', Material: 'Two track', Use: 'Local' } },
      { code: 'DRD', line: smooth(picked(TRACK_NE), 1), spacing: 14, fuzz: 0.1, attrs: { 'Shot at': 'Centerline', Material: 'Two track', Use: 'Local' } },
    ]);
    crew.check('TM 2');
    job.wait(240).endSurvey();
    topo.push(...crew.taken.filter((p) => /^\d{4}$/.test(p.name)));
    book.add(DAYS[4], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ---------------------------------------------------------------- the office
  /** Final coordinates: across from GNSS, up from the levels. */
  const final = new Map<string, Grid3>();
  for (const n of SITE_MARKS) {
    const two = STATIC.includes(n) ? [control.get(n)!] : [first.get(n)!, second.get(n)!];
    final.set(n, { n: mean(two.map((p) => p.n)), e: mean(two.map((p) => p.e)), z: levels.leveled.get(n)! });
  }
  for (const b of BENCH) final.set(b.name, { ...control.get(b.name)!, z: b.published });
  book.add(OFFICE, 'TM CONTROL FINAL.csv', csv([...SITE_MARKS, ...BENCH.map((b) => b.name)].map((n) => [n, final.get(n)!, `${/38/.test(n) ? 'BM' : 'CP'} ${NOTES[n]}`])));
  const pairs = targets.map((t) => {
    const [a, b] = [first.get(t.name)!, second.get(t.name)!];
    return { t, pos: { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2, z: (a.z + b.z) / 2 }, across: dist(a, b), up: b.z - a.z };
  });

  // The drone's surface: the ground the lidar has, with what pictures add to it.
  const waves = root.fork('drone');
  const swell = Array.from({ length: 7 }, () => ({ az: waves.uniform(0, 6.283), length: waves.uniform(22, 130), phase: waves.uniform(0, 6.283), size: waves.uniform(0.012, 0.034) }));
  const drone = (p: Grid) => site.z(p) + ft(-0.02 + swell.reduce((t, w) => t + w.size * Math.sin(((p.n * Math.cos(w.az) + p.e * Math.sin(w.az)) / w.length) * 6.283 + w.phase), 0));
  const seen = root.fork('drone at the checks');
  /** In grass and brush pictures see the tops, and the dirt only between them. */
  const tried = checked.map(({ c, got }) => {
    const over = c.on === 'Pavement' ? seen.normal(0, 0.03) : c.on === 'Bare ground' ? seen.normal(0, 0.05) : c.on === 'Grass' ? 0.08 + Math.abs(seen.normal(0, 0.07)) : 0.22 + Math.abs(seen.normal(0, 0.19));
    const z = drone(c.pos) / FT + over;
    return { c, got, z, off: z - got.z / FT };
  });
  const block = pairs.map((p) => {
    const r = root.fork(`block ${p.t.name}`);
    return { ...p, dn: r.normal(0, 0.028), de: r.normal(0, 0.028), dz: r.normal(0, 0.042) };
  });
  book.add(OFFICE, 'TM PHOTO CONTROL.csv', `${['Point,Use,Northing,Easting,Elevation,Target or ground,Looks,Looks apart (ft),Drone less ground (ft),Code',
    ...block.map((p) => [p.t.name, 'Control', usft(p.pos.n, 3), usft(p.pos.e, 3), usft(p.pos.z, 3), p.t.kind, 2, usft(p.across, 3), signed(p.dz), 'GCP'].join(',')),
    ...tried.map((x) => [x.c.name, 'Check', usft(x.got.n, 3), usft(x.got.e, 3), usft(x.got.z, 3), x.c.on, 1, '', signed(x.off), 'CKP'].join(',')),
  ].join('\r\n')}\r\n`);

  const open = tried.filter((x) => x.c.on !== 'Grass' && x.c.on !== 'Brush');
  const covered = tried.filter((x) => x.c.on === 'Grass' || x.c.on === 'Brush');
  const kinds = (['Pavement', 'Bare ground', 'Grass', 'Brush'] as const).map((k) => ({ k, list: tried.filter((x) => x.c.on === k).map((x) => x.off) }));
  const here = marks.get('TM 1')!;
  const scale = combinedScale(zone, here.n, here.e, here.z + site.geoidN(LAT, LON));
  const sessions = STATIC.map((n) => {
    const [a, b] = solved.get(n)!;
    return `  ${n}     ${signed((b.pos.n - a.pos.n) / FT, 3)}   ${signed((b.pos.e - a.pos.e) / FT, 3)}   ${signed((b.pos.z - a.pos.z) / FT, 3)}`;
  });
  const benchOff = BENCH.map((b) => ({ b, off: (control.get(b.name)!.z - b.published) / FT }));
  const lowest = [...clearances].filter((c) => Math.abs(c.o) < 7.4).sort((a, b) => a.feet - b.feet)[0];
  const sections = [...new Set(clearances.map((c) => c.s))];
  book.add(OFFICE, 'TM REPORT.txt', crlf([
    'TEN MILE SUMMIT WILDLIFE CROSSING, U.S. 93, ELKO COUNTY, NEVADA: CONTROL, PHOTO CONTROL AND TOPOGRAPHY, SEPTEMBER 2026',
    SIMULATED,
    '',
    wrapText('No such survey was made or ordered, and no drone flew. Nothing here says that work on the crossing is planned. No one should lean on a number in it, least of all on a clearance.'),
    '',
    'WHERE AND IN WHAT',
    wrapText(`Nevada State Plane, East Zone, NAD 83 (2011) epoch 2010.00, US survey feet. Elevations are NAVD 88. Grid distances: divide by ${scale.toFixed(8)} at TM 1 for the ground. Over the length of the work that is ${((400 / scale - 400) / FT).toFixed(2)} ft.`, '  '),
    '',
    'STATIC GNSS',
    wrapText('Four receivers, two sessions of two hours and more on September 22, on TM 1, TM 2 and TM 3 both times and on one bench mark each. Tied to stations P007, GOSH and ELKO of the NOAA CORS Network, 35 to 54 miles off. Between the sessions every tripod came down and went up again. The afternoon less the morning, feet:', '  '),
    '  mark      north    east     up',
    ...sessions,
    '',
    'BENCH MARKS',
    wrapText('Elevations from GNSS with GEOID18, against the leveled elevations NGS publishes (NAVD 88, second order):', '  '),
    ...benchOff.map(({ b, off }) => `  ${b.name}   published ${usft(b.published)}   GNSS less published ${signed(off)}`),
    wrapText(`One is high and the other low, and the mean is ${signed(mean(benchOff.map((x) => x.off)))} ft. Nothing was shifted: the elevations here are GNSS and GEOID18 at TM 1, and good to about 0.06 ft against the marks of 1934.`, '  '),
    '',
    'LEVELS',
    wrapText(`Digital level from TM 1 round all six marks, under the arch and back: ${levels.setups} setups, ${(levels.length / FT).toFixed(0)} ft, closed ${Math.abs(levels.misclosure / FT).toFixed(3)} ft. GNSS less level:`, '  '),
    `  ${SITE_MARKS.slice(1).map((n) => `${n} ${signed(((STATIC.includes(n) ? control.get(n)!.z : (first.get(n)!.z + second.get(n)!.z) / 2) - levels.leveled.get(n)!) / FT)}`).join('   ')}`,
    wrapText('The field jobs keep the elevations they were measured with. The final list has the leveled ones.', '  '),
    '',
    'FINAL COORDINATES',
    '  mark     northing        easting       elevation',
    ...SITE_MARKS.map((n) => `  ${n}   ${usft(final.get(n)!.n, 3).padStart(13)}   ${usft(final.get(n)!.e, 3).padStart(12)}   ${usft(final.get(n)!.z, 3).padStart(9)}   ${NOTES[n].toLowerCase()}`),
    '',
    'TARGETS',
    wrapText(`Fourteen, each measured for a minute on September 23 and again on the 24th from the base on TM 1. The two looks agree to ${usft(rms(pairs.map((p) => p.across)))} ft across and ${usft(rms(pairs.map((p) => p.up)))} ft up and down (rms), ${usft(Math.max(...pairs.map((p) => p.across)))} and ${usft(Math.max(...pairs.map((p) => Math.abs(p.up))))} at worst. The mean of the two is what the pictures were tied to. Left over at the targets after that: ${rms(block.flatMap((b) => [b.dn, b.de])).toFixed(2)} ft in north and east, ${rms(block.map((b) => b.dz)).toFixed(2)} up and down.`, '  '),
    '',
    'THE DRONE\'S SURFACE, TRIED ON THE GROUND',
    wrapText(`${tried.length} places the pictures were not tied to, measured with the rover. The surface less the ground, feet:`, '  '),
    '  under the pole    places     mean      rms    worst',
    ...kinds.map(({ k, list }) => `  ${k.padEnd(16)} ${String(list.length).padStart(5)}    ${signed(mean(list)).padStart(6)}   ${rms(list).toFixed(2).padStart(6)}   ${signed([...list].sort((a, b) => Math.abs(b) - Math.abs(a))[0]).padStart(6)}`),
    `  all in the open  ${String(open.length).padStart(5)}    ${signed(mean(open.map((x) => x.off))).padStart(6)}   ${rms(open.map((x) => x.off)).toFixed(2).padStart(6)}`,
    `  all under plants ${String(covered.length).padStart(5)}    ${signed(mean(covered.map((x) => x.off))).padStart(6)}   ${rms(covered.map((x) => x.off)).toFixed(2).padStart(6)}`,
    wrapText(`Pavement and dirt are good for 1 ft contours with room to spare. In the sage the pictures ride on the brush, by ${mean(kinds[3].list).toFixed(1)} ft on average, and always up: take contours there as the brush's, not the dirt's. The ASPRS standard of 2023 asks for 30 checks at the least, and this has ${tried.length}, but only ${open.length} of them in the open, so no accuracy class is claimed by it.`, '  '),
    '',
    'UNDER THE ARCH',
    wrapText(`The instrument stood behind the right rail half way through, on nothing, and found its place from TM 4, TM 5 and TM 3. RS 1 came out at ${usft(free.n)}, ${usft(free.e)}, elevation ${usft(free.z)}. What the sights to each disagreed by, the mean of four, feet:`, '  '),
    '  mark      north    east     up',
    ...left.map((x) => `  ${x.name}     ${signed(x.n / FT, 3)}   ${signed(x.e / FT, 3)}   ${signed(x.z / FT, 3)}`),
    wrapText('Clearance from the concrete straight down, feet, going north, left to right:', '  '),
    '                        24 left  12 left   middle  12 right 24 right',
    ...sections.map((s, i) => `  ${['south-west face', 'half way', 'north-east face'][i].padEnd(20)} ${clearances.filter((c) => c.s === s).map((c) => c.feet.toFixed(1).padStart(7)).join('  ')}`),
    wrapText(`The least over the 48 ft of roadway is ${lowest.feet.toFixed(1)} ft, at ${lowest.name}. The published requirement for this crossing was 16.5 ft. These are made-up numbers: the clearance of the real arch is the state's to give.`, '  '),
    `  Length face to face along the highway: ${((NE - SW) / FT).toFixed(0)} ft.`,
    '',
    'WHAT IS NOT HERE',
    wrapText('No boundary and no right-of-way line: nothing was looked for. Nothing buried was located. No name of a surveyor, a client or a crew is given, because there were none.', '  '),
    '',
  ]));

  // ---------------------------------------------------------------- the drawing
  {
    const dxf = new Dxf()
      .layer('CONT-INDEX', 30).layer('CONT', 8).layer('CONT-TEXT', 30).layer('PAVEMENT', 7).layer('STRIPE-WHITE', 9).layer('STRIPE-YELLOW', 2).layer('GUARDRAIL', 6).layer('ARCH', 1).layer('WALL', 1).layer('UNDER', 8, 'DASHED').layer('DITCH', 5, 'DASHED').layer('CUT-TOP', 30, 'DASHED')
      .layer('FENCE', 3).layer('TRAIL', 40, 'DASHED').layer('TRACK', 40).layer('CONTROL', 2).layer('TARGET', 4).layer('CHECK', 4).layer('FLIGHT', 8, 'CENTER').layer('TEXT', 7).layer('NOTE', 7);
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const upright = (az: number) => {
      const a = (((90 - az) % 360) + 360) % 360;
      return a > 90 && a <= 270 ? a - 180 : a;
    };
    const box = { n0: Math.min(...FLIGHT.map((p) => p.n)) - 4, n1: Math.max(...FLIGHT.map((p) => p.n)) + 4, e0: Math.min(...FLIGHT.map((p) => p.e)) - 4, e1: Math.max(...FLIGHT.map((p) => p.e)) + 4 };
    let raster = new Raster(box, 1, (p) => drone(p) / FT);
    for (let k = 0; k < 3; k++) {
      const old = raster;
      raster = new Raster(box, 1, (p) => (old.at(p) * 2 + old.at(side(p, 0, 1)) + old.at(side(p, 0, -1)) + old.at(side(p, 90, 1)) + old.at(side(p, 90, -1))) / 6);
    }
    /** Not on the faces of the structure or its wing walls, where contours pile up and mean nothing. */
    const wings = faces.flatMap((f) => ([-1, 1] as const).map((right) => wing(f, right)));
    const clear = (p: Grid) => {
      if (!insideRing(FLIGHT, p)) return false;
      const { s, o } = where(p);
      if (Math.abs(o) < WING.from + 0.6 && ((s > SW - 5.5 && s < SW + 2) || (s > NE - 2 && s < NE + 5.5))) return false;
      return !wings.some((w) => {
        const q = project(w, p);
        return dist(along(w, q.s).p, p) < 2.6;
      });
    };
    const heights = Array.from(raster.v).filter(Number.isFinite);
    const [low, high] = heights.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
    for (let level = Math.ceil(low); level <= high; level++) {
      const index = level % 5 === 0;
      for (const l of contours((p) => raster.at(p), level, box, 2).flatMap((c) => clip(c, clear, 0.5))) {
        if (lengthOf(l) < (index ? 5 : 7)) continue;
        dxf.polyline(index ? 'CONT-INDEX' : 'CONT', thin(l, 0.06).map(xy));
        if (index && lengthOf(l) > 45) {
          const a = along(l, lengthOf(l) * 0.4);
          const turn = upright(a.az);
          dxf.text('CONT-TEXT', xy({ n: a.p.n - 0.6 * Math.cos(turn * RAD), e: a.p.e + 0.6 * Math.sin(turn * RAD) }), 4.5, String(level), turn, 1);
        }
      }
    }
    // Everything else is drawn from what the crew stored.
    const kindOf = (p: { code: string }) => /^([A-Z]+)/.exec(p.code)?.[1] ?? '';
    const strings: { code: string; pts: StoredPoint[] }[] = [];
    const running = new Map<string, StoredPoint[]>();
    for (const p of topo) {
      const id = /^([A-Z]+\d+)/.exec(p.code)?.[1];
      if (!id) continue;
      if (/ BL\b/.test(p.code) || !running.has(id)) {
        const s = { code: kindOf(p), pts: [] as StoredPoint[] };
        strings.push(s);
        running.set(id, s.pts);
      }
      running.get(id)!.push(p);
    }
    const layerOf = (l: { code: string; pts: StoredPoint[] }): string | undefined => {
      const { s, o } = where(l.pts[l.pts.length >> 1]);
      const inside = s > SW && s < NE;
      switch (l.code) {
        case 'AC': return inside ? 'UNDER' : 'PAVEMENT';
        case 'STR': return inside ? 'UNDER' : Math.abs(o) < 1 ? 'STRIPE-YELLOW' : 'STRIPE-WHITE';
        case 'GR': return inside ? 'UNDER' : 'GUARDRAIL';
        case 'TUN': return l.pts.length > 10 && dist(l.pts[0], l.pts[l.pts.length - 1]) < 21 ? undefined : 'UNDER';
        case 'WLT': case 'WGW': return 'WALL';
        case 'FL': return 'DITCH';
        case 'TOP': return 'CUT-TOP';
        case 'FBW': return 'FENCE';
        case 'TRAIL': return 'TRAIL';
        case 'DRD': return 'TRACK';
        default: return undefined;
      }
    };
    for (const l of strings) {
      const layer = layerOf(l);
      if (layer && l.pts.length > 1) dxf.polyline(layer, l.pts.map(xy));
    }
    // A cross every 50 ft on the fence, as drawings show one.
    for (const l of strings.filter((x) => x.code === 'FBW')) {
      for (let s = 6; s < lengthOf(l.pts); s += 50 * FT) {
        const a = along(l.pts, s);
        for (const turn of [45, 135]) dxf.line('FENCE', xy(side(a.p, a.az + turn, 0, -0.55)), xy(side(a.p, a.az + turn, 0, 0.55)));
      }
    }
    for (const f of faces) dxf.line('ARCH', xy(at(f.s, -HALF)), xy(at(f.s, HALF)));
    dxf.polyline('FLIGHT', FLIGHT.map(xy), true);
    for (const n of SITE_MARKS) {
      const [x, y] = xy(final.get(n)!);
      dxf.polyline('CONTROL', [[x, y + 4.6], [x - 4, y - 2.3], [x + 4, y - 2.3]], true).text('CONTROL', [x + 7, y - 2], 5, `${n}  EL. ${usft(final.get(n)!.z)}`);
    }
    for (const { t, pos } of pairs) {
      const [x, y] = xy(pos);
      dxf.polyline('TARGET', [[x - 3, y - 3], [x + 3, y - 3], [x + 3, y + 3], [x - 3, y + 3]], true).line('TARGET', [x - 3, y - 3], [x + 3, y + 3]).line('TARGET', [x - 3, y + 3], [x + 3, y - 3]).text('TARGET', [x + 6, y - 2], 4.5, t.name);
    }
    for (const x of tried) dxf.circle('CHECK', xy(x.got), 1.6).text('CHECK', [x.got.e / FT + 3, x.got.n / FT - 1.4], 3, signed(x.off));
    const label = (p: Grid, text: string, height: number, az = AZ) => dxf.text('TEXT', xy(p), height, text, upright(az), 1);
    label(at(100, 1.2), 'U.S. 93', 7);
    label(at(-215, 1.2), 'U.S. 93', 7);
    label(at(-51.6, -7.5), 'WILDLIFE CROSSING', 7, AZ - 90);
    label(at(-46.2, 3), 'CONCRETE ARCH UNDER', 4, AZ - 90);
    label(at(45, 100), 'TO JACKPOT', 4.5, AZ);
    const notes = [
      'TEN MILE SUMMIT WILDLIFE CROSSING, U.S. 93, ELKO COUNTY, NEVADA: EXISTING CONDITIONS (MADE UP)',
      SIMULATED.toUpperCase(),
      'NO SUCH SURVEY WAS MADE OR ORDERED, AND NO DRONE FLEW. NOTHING HERE SAYS THAT WORK ON THE CROSSING IS PLANNED.',
      '',
      'NEVADA STATE PLANE, EAST ZONE, NAD 83 (2011), US SURVEY FEET. ELEVATIONS NAVD 88 BY GNSS AND GEOID18 AT TM 1, CHECKED ON BENCH MARKS W 38 AND T 38.',
      `CONTOURS EVERY 1 FT FROM THE DRONE FLIGHT OF SEPTEMBER 24, 2026. IN SAGEBRUSH THEY RIDE ABOUT ${mean(kinds[3].list).toFixed(1)} FT HIGH.`,
      'THE STRUCTURE, THE ROAD, THE RAILS, FENCES, DITCHES AND TOPS OF CUTS WERE MEASURED ON THE GROUND, SEPTEMBER 23 TO 25. DASHED INSIDE THE ARCH.',
      'SQUARES: AERIAL TARGETS. CIRCLES: CHECKS, WITH THE DRONE\'S SURFACE LESS THE GROUND IN FEET.',
      'NO BOUNDARY OR RIGHT-OF-WAY LINE IS SHOWN. THE SURVEYOR, THE CLIENT AND THE LICENSE NUMBER ARE LEFT OUT.',
    ];
    const [x, y] = xy(at(-335, 40));
    notes.forEach((text, i) => text && dxf.text('NOTE', [x, y - 260 - i * 12], i === 0 ? 9 : 6, text));
    book.add(OFFICE, 'TM CROSSING.dxf', dxf.toString());
  }

  return book;
}
