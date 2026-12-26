// Record of Survey 136 Maps 19, Santa Cruz County, California: part of the
// boundary of Big Basin Redwoods State Park in sections 13 and 24, Township 9
// South, Range 4 West, Mount Diablo Meridian. The book is that survey made
// over again by a made-up crew: a search in March 2022 that finds what the
// map shows as found, and three days in April that set what it shows as set.
//
// The map is real and public, and it is the county's own copy this book
// points to. Every corner, description, bearing and distance below was read
// off its two sheets, and the positions are worked out from those figures,
// starting at the one coordinate the map prints. The field work is made up:
// its days, crew, equipment and control, where each monument is found to
// within the noise of a measurement, and every measurement. It is not the
// work of the map's surveyor, who had no part in this. The surveyor, the
// owners the map names and the license number on what was set are left out
// on purpose. The older records are known here only as the map tells of them.

import { Book, SIMULATED } from '../lib/book.ts';
import { Crew, ft, type LineWork } from '../lib/crew.ts';
import { Dxf, type Xy } from '../lib/dxf.ts';
import { cachedBytes } from '../lib/fetch.ts';
import { FT, ZONES, azimuth, bearing, dist, polar, type Grid, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS, type Attrs, type StoredPoint, type Target } from '../lib/job.ts';
import { along, offset, part, project } from '../lib/poly.ts';
import { Rng } from '../lib/rng.ts';
import { Site } from '../lib/site.ts';

const COUNTY_COPY = 'https://sczftp.co.santa-cruz.ca.us/public/folder/5etncsud4kkl6exxtlr6ca/Record%20of%20Surveys/VOL136/136M19.pdf';
const MAP = '136 M 19';
/** The county's scan as the book files it, the one thing in it that isn't simulated. It is downloaded when the book is built, not kept in the repository. */
const SCAN = '136M19 RECORDED MAP - COUNTY SCAN.pdf';
const RECORDED = '2022-12-09';

/** A bearing as the map prints it, as a grid azimuth: S 89°58'23" E is B('S', 89, 58, 23, 'E'). */
const B = (ns: 'N' | 'S', d: number, m: number, s: number, ew: 'E' | 'W'): number => {
  const a = d + m / 60 + s / 3600;
  return ns === 'N' ? (ew === 'E' ? a : 360 - a) : ew === 'E' ? 180 - a : 180 + a;
};

/** Where two lines cross. */
function crossing(a1: Grid, a2: Grid, b1: Grid, b2: Grid): Grid {
  const [dn1, de1, dn2, de2] = [a2.n - a1.n, a2.e - a1.e, b2.n - b1.n, b2.e - b1.e];
  const t = ((b1.n - a1.n) * de2 - (b1.e - a1.e) * dn2) / (dn1 * de2 - de1 * dn2);
  return { n: a1.n + t * dn1, e: a1.e + t * de1 };
}

// The lines of the map, as it prints them.
const S13 = B('S', 89, 58, 23, 'E');
const E13 = B('N', 2, 39, 45, 'E');
const N13 = B('N', 85, 19, 34, 'W');
const CL13 = B('S', 2, 15, 16, 'W');
const CL24 = B('S', 1, 57, 16, 'W');
const N400 = B('S', 88, 36, 26, 'E');
const L316 = B('N', 2, 21, 16, 'E');

/**
 * Every position on the map, worked out from its figures. The numbers 1 to 19
 * are the map's own circled numbers. 20 to 32 are this book's numbers for
 * monuments the map shows without one.
 */
function figures(): Map<string, Grid> {
  const P = new Map<string, Grid>();
  const set = (k: string, p: Grid) => (P.set(k, p), p);
  const go = (from: Grid, az: number, feet: number) => polar(from, az, feet * FT);
  const back = (from: Grid, az: number, feet: number) => polar(from, az + 180, feet * FT);
  const mid = (a: Grid, b: Grid): Grid => ({ n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 });
  // Sheet 1. The one coordinate the map prints is for the pipe at (3).
  const p3 = set('3', { n: 1880637.6 * FT, e: 6051959.7 * FT });
  const p2 = set('2', back(p3, S13, 700.52));
  const p4 = set('4', go(p2, S13, 2480.95));
  const p1 = set('1', go(p2, B('N', 88, 58, 21, 'W'), 2683.78));
  const p5 = set('5', go(p4, E13, 5209.79));
  const p8 = set('8', go(p5, N13, 5036.83));
  const p7 = set('7', mid(p5, p8));
  const w4 = set('W4', mid(p8, p1));
  const e4 = set('E4', mid(p5, p4));
  const c = set('C', crossing(p7, p2, w4, e4));
  set('9', go(p8, B('N', 88, 28, 35, 'W'), 723.83));
  set('6', go(p4, B('N', 5, 14, 8, 'W'), 5302.54));
  const p10 = set('10', go(p2, CL24, 5117.5));
  set('C24', go(p2, CL24, 2536.81));
  const p11 = set('11', go(p10, B('N', 47, 8, 52, 'E'), 1826.65));
  const p12 = set('12', go(p11, B('N', 45, 42, 2, 'E'), 1822.04));
  set('13', go(p12, B('S', 0, 6, 12, 'W'), 330.57));
  // Sheet 2: the south half of the section.
  const cs16 = set('CS16', go(c, CL13, 1357.82));
  const b = set('21', go(cs16, CL13, 399.99));
  set('20', go(b, B('N', 88, 12, 23, 'W'), 1326.82));
  const e = set('22', go(back(b, CL13, 2.28), N400, 584.72));
  const p16 = set('16', go(e, N400, 117));
  const p18 = set('18', go(p16, N400, 385.67));
  const p17 = set('17', go(p18, N400, 64.35));
  const p19 = set('19', go(p17, N400, 432.73));
  set('X8', go(p19, N400, 101.14));
  const t3 = set('25', go(p3, L316, 288.99));
  const t2 = set('24', go(t3, B('N', 66, 6, 0, 'W'), 39.06));
  set('23', go(t2, B('N', 61, 29, 28, 'W'), 87.98));
  const s17 = set('26', go(p3, S13, 450.33));
  const p15 = set('15', go(s17, S13, 89.63));
  set('27', go(p2, CL24, 212.04));
  set('W16', mid(p1, p2));
  set('S8', back(p4, S13, 800.81));
  set('ES16', go(p4, E13, 1302.44));
  // Around the north-east corner, and the pipe beside the sixteenth corner.
  const pipe = set('28', back(p5, E13, 26));
  set('29', go(pipe, B('N', 3, 40, 26, 'E'), 14.56));
  set('30', go(p5, B('N', 13, 31, 46, 'E'), 29.39));
  set('31', go(p5, B('N', 53, 9, 29, 'E'), 67.43));
  set('32', go(p15, B('N', 89, 58, 23, 'W'), 1.13));
  return P;
}

/** A monument the map shows as found or set. */
interface Monument {
  id: string;
  /** Set by the survey. Without it, found by the survey. */
  set?: true;
  /** What it marks, in the words a crew types. */
  what: string;
  corner: string;
  attrs: Attrs;
  /** The record that calls for it, if there is one. */
  record?: string;
  /** For what is set: how its position was fixed. */
  from?: string;
  /** How far its top stands out of the ground, feet. */
  up: number;
  /** How much of the sky the trees and the slope take, 0 to 1. */
  sky: number;
  /** Seconds at the place before the shot: to find it, or to stake and set it. */
  look: [number, number];
  note?: string;
  /** What the map says of it. */
  says?: string;
}

/** The license number on what was set in 2022 is on the map. It is not repeated in made-up field data. */
const NO_LS = 'LS no. left out here';
const CAP: Attrs = { Monument: 'Iron pipe with cap', Size: '1-1/4 in. pipe, 2 in. brass cap', Marking: 'CAL. B.&P. T9S R4W LS 2716', Origin: 'Licensed surveyor of record' };
const TAG: Attrs = { Monument: 'Iron pipe', Size: '3/4 in.', Marking: 'Nail and tag, LS 4234', Origin: 'Licensed surveyor of record' };
const PIPE22: Attrs = { Monument: 'Iron pipe with cap', Size: '3/4 in. pipe, 2 in. flat aluminum cap', Marking: NO_LS };
const alum = (stamp: string): Attrs => ({ Monument: 'Aluminum post with cap', Size: '30 in. post, 3-1/4 in. domed cap', Marking: `${stamp} 2022, ${NO_LS}` });
const POST: [number, number] = [1700, 2500];
const PIPE: [number, number] = [900, 1500];

const MONUMENTS: Monument[] = [
  // ---- found
  { id: '1', what: 'SW cor. sec. 13', corner: 'Section corner', attrs: CAP, record: '34 M 22', up: 0.4, sky: 0.68, look: [1300, 2300], note: 'On the west-facing slope, in a gully. Slow to fix here.', says: 'Found and accepted: 1-1/4 in. iron pipe with 2 in. threaded brass cap per 34 M 22, on a west-facing slope. Charred redwood post bears west 2.3 ft. Charred witness tree, no scribing: 18 in. redwood (10 in. per 38 M 25) bears S 26°30\' E 27.5 ft, in a gully.' },
  { id: '3', what: 'On S line sec. 13: E line of the W 700 ft, S 1/2 SE 1/4', corner: 'Property corner', attrs: TAG, record: 'O.R. 3002-586', up: 0.3, sky: 0.42, look: [500, 1000], note: 'The tagged pipe of the deed, O.R. 3002-586.', says: 'Found 3/4 in. iron pipe with nail and tag LS 4234 per O.R. 3002-586. Held for the east line of the west 700 ft of the south half of the south-east quarter. The map gives its coordinates: N 1880637.60, E 6051959.70, elevation 664.37.' },
  { id: '4', what: 'SE cor. sec. 13', corner: 'Section corner', attrs: { ...CAP, Marking: 'Stamping incomplete' }, record: '34 M 22', up: 0.5, sky: 0.5, look: [600, 1200], note: 'In the middle of a 3 ft mound of rock.', says: 'Found and accepted: 1-1/4 in. pipe with 2 in. brass cap in the center of a 3 ft rock mound per 34 M 22, stamping incomplete. Charred witness trees: 48 in. redwood stump bears S 10°15\' W 29.7 ft; 40 in. redwood (22 in. per 38 M 25) bears S 18° E 36.7 ft.' },
  { id: '6', what: 'Brass cap W of NE cor. sec. 13', corner: 'Other', attrs: CAP, record: '34 M 22', up: 0.5, sky: 0.45, look: [900, 1500], note: 'In a 3 ft mound of rock. About 700 ft west of the 2 in. pipe F28: the two records do not agree here. Tied for the office.', says: 'Found 1-1/4 in. pipe with 2 in. brass cap in a 3 ft rock mound per 34 M 22. Charred redwood post bears S 8° E 5.5 ft. Rejected (38 M 25 and the decree, O.R. 1880-510).' },
  { id: 'M7', what: 'Mound of rock at the N 1/4 cor. sec. 13', corner: 'Quarter corner', attrs: { Monument: 'Stone mound', Size: '3 ft across', Marking: 'None', Origin: 'Unknown surveyor' }, up: 0.6, sky: 0.5, look: [1500, 2400], note: 'Old mound of rock on the wooded west-facing slope, a little below the trail. Rod at the middle of it.' },
  { id: '9', what: 'Brass cap W of NW cor. sec. 13', corner: 'Other', attrs: CAP, record: '34 M 22', up: 0.45, sky: 0.55, look: [900, 1700], note: 'In a 3 ft mound of rock.', says: 'Found 1-1/4 in. pipe with 2 in. brass cap in a 3 ft rock mound per 34 M 22. Charred wood post bears S 23° E 2.4 ft. Rejected (38 M 25, 49 M 24 and the decree).' },
  { id: '10', what: 'S 1/4 cor. sec. 24', corner: 'Quarter corner', attrs: { Monument: 'Iron pipe', Size: '1/2 in., open', Marking: 'None, tag gone', Origin: 'Licensed surveyor of record' }, record: 'Unrecorded maps A80-650 and 3A94W24-1', up: 0.3, sky: 0.82, look: [1200, 2100], note: 'On the north-east-facing slope, about 20 ft from the middle of the creek. Open pipe, no tag left. Poor sky under the redwoods: two occupations.', says: 'Found open 1/2 in. iron pipe on a north-east-facing slope, 20 ft from the center line of the creek. Accepted as the quarter corner pipe formerly tagged LS 478, shown on unrecorded maps A80-650 and 3A94W24-1. Charred witness trees: 36 in. redwood, now a stump, bears S 76°43\' W 30.4 ft; 48 in. redwood (42 in. per the 1949 sketch) bears S 20°15\' E 23.3 ft.' },
  { id: '11', what: 'SE cor. NW 1/4 SE 1/4 sec. 24', corner: 'Sixteenth corner', attrs: TAG, record: 'Unrecorded map A80-650', up: 0.25, sky: 0.55, look: [800, 1500], note: 'On the steep west-facing slope below the road. Witness tree gone.', says: 'Found 3/4 in. pipe with nail and tag LS 4234 on a steep west-facing slope: the south-east corner of the north-west quarter of the south-east quarter per unrecorded map A80-650. Witness tree gone.' },
  { id: '12', what: 'E 1/4 cor. sec. 24', corner: 'Quarter corner', attrs: { Monument: 'Iron pipe', Size: '2 in.', Marking: 'None, no tag', Origin: 'Unknown surveyor' }, record: 'Unrecorded map A80-650', up: 0.6, sky: 0.4, look: [500, 1000], note: 'No tag. A80-650 shows a 4x4 redwood post in a mound of rocks here.', says: 'Found 2 in. iron pipe, no tag (a 4x4 redwood post in a mound of rocks per unrecorded map A80-650).' },
  { id: '13', what: 'On E line sec. 24, S of the E 1/4 cor.', corner: 'Property corner', attrs: TAG, record: 'Unrecorded map A80-650', up: 0.3, sky: 0.4, look: [500, 1100], says: 'Found 3/4 in. pipe with nail and tag LS 4234 on the east line of section 24 per unrecorded map A80-650, 330.57 ft south of the quarter corner.' },
  { id: '16', what: 'S line of N 400 ft at E line of W 700 ft, S 1/2 SE 1/4 sec. 13', corner: 'Property corner', attrs: TAG, record: 'Unrecorded map A80-649', up: 0.3, sky: 0.35, look: [400, 900], says: 'Found 3/4 in. pipe with nail and tag LS 4234 per unrecorded map A80-649. Held for the south line of the north 400 ft and the east line of the west 700 ft of the south half of the south-east quarter.' },
  { id: '17', what: 'Parcel corner on S line of N 400 ft', corner: 'Property corner', attrs: TAG, record: 'Unrecorded map A80-649', up: 0.25, sky: 0.45, look: [500, 1000], says: 'Found 3/4 in. pipe with nail and tag LS 4234 per unrecorded map A80-649. Held for a parcel corner.' },
  { id: '18', what: 'On S line of N 400 ft, between F16 and F17', corner: 'Point on line', attrs: TAG, record: 'Unrecorded map A80-649', up: 0.2, sky: 0.4, look: [500, 1100], says: 'Found 3/4 in. pipe with nail and tag LS 4234 per unrecorded map A80-649, on the line between (16) and (17).' },
  { id: '19', what: 'On S line of N 400 ft, E of F17', corner: 'Property corner', attrs: TAG, record: 'Unrecorded map A80-649', up: 0.3, sky: 0.5, look: [600, 1200], says: 'Found 3/4 in. pipe with nail and tag LS 4234 per unrecorded map A80-649.' },
  { id: '28', what: '2 in. pipe at the corner of 1889, NE cor. sec. 13', corner: 'Other', attrs: { Monument: 'Iron pipe', Size: '2 in.', Marking: 'None. Redwood remnants inside', Origin: 'Unknown surveyor' }, record: '38 M 25', up: 0.6, sky: 0.3, look: [300, 600], note: 'South of the road, at the top of the cut. Redwood remnants inside the pipe.', says: 'Found 2 in. iron pipe with redwood remnants inside, 26 ft south of the corner: the place of the 1889 corner as perpetuated per 38 M 25. The corner of 1914, which the decree calls for, is held 26.00 ft north of it.' },
  { id: '29', what: 'Old open pipe near NE cor. sec. 13', corner: 'Other', attrs: { Monument: 'Iron pipe', Size: '2 in., threaded female end, open', Marking: 'None', Origin: 'Unknown' }, up: 0.4, sky: 0.3, look: [100, 300], note: 'No record of it. An old 1 in. pipe lies on the ground near it.', says: 'Old 2 in. threaded female-end open iron pipe bears N 3°40\'26" E 14.56 ft from the 2 in. pipe. An old 1 in. pipe lies on the ground nearby.' },
  { id: '32', what: 'Tagged pipe on S line sec. 13 near the E 1/16 cor.', corner: 'Other', attrs: TAG, up: 0.2, sky: 0.45, look: [700, 1300], note: 'No record of it.', says: 'Found 3/4 in. pipe with nail and tag LS 4234, no record, N 89°58\'23" W 1.13 ft from the 1/16 corner.' },
  // ---- set
  { id: '2', set: true, what: 'S 1/4 cor. sec. 13', corner: 'Quarter corner', attrs: alum('1/4 S13 S24 T9S R4W'), record: 'O.R. 3002-586; 34 M 22', from: 'Record measurements', up: 0.35, sky: 0.9, look: POST, note: 'On the bench above the creek, where the deed puts the corner. Nothing was found here on 3/11.', says: 'Searched for the 1-1/4 in. pipe and brass cap of 34 M 22 and unrecorded map A80-650: not found. Witness trees charred, no scribing. Position re-established per O.R. 3002-586. Set an aluminum monument.' },
  { id: '7', set: true, what: 'N 1/4 cor. sec. 13', corner: 'Quarter corner', attrs: alum('1/4 S12 S13 T9S R4W'), from: 'Midpoint', up: 0.4, sky: 0.5, look: POST, note: 'Midway between the section corners, which falls inside the old mound of rock F7.', says: 'Found an old 3 ft rock mound on a wooded west-facing slope, believed to be of 1914. The midpoint between (5) and (8) falls within the mound and is accepted. Set an aluminum monument.' },
  { id: '15', set: true, what: 'E 1/16 cor. on S line sec. 13', corner: 'Sixteenth corner', attrs: alum('E 1/16 S13 S24 T9S R4W'), from: 'Midpoint', up: 0.35, sky: 0.45, look: POST, note: 'The tagged pipe F32 is beside it, to the west.', says: 'Set the 1/16 corner, an aluminum monument, from which a found 3/4 in. pipe with nail and tag LS 4234 (no record) bears N 89°58\'23" W 1.13 ft.' },
  { id: '20', set: true, what: 'On W 1/16 line, SW 1/4 sec. 13, 976.00 ft N of the S line', corner: 'Property corner', attrs: PIPE22, up: 0.3, sky: 0.58, look: [1500, 2300], note: 'On the canyon wall below the ridge trail. Very steep: the rod man is on a rope.', says: 'Set 3/4 in. pipe with aluminum cap on the west 1/16 line, N 3°07\'25" E 976.00 ft from the south line of the section and 400.09 ft south of the north line of the south half of the south-west quarter.' },
  { id: '21', set: true, what: 'On N-S center line sec. 13, 957.83 ft N of the S 1/4 cor.', corner: 'Property corner', attrs: PIPE22, up: 0.3, sky: 0.62, look: PIPE, note: 'Down the slope west of the track, under second growth.', says: 'Set 3/4 in. pipe with aluminum cap on the north-south center line, 957.83 ft north of (2) and 399.99 ft south of the center-south 1/16 corner.' },
  { id: '22', set: true, what: 'On S line of N 400 ft, 117.00 ft W of F16', corner: 'Point on line', attrs: PIPE22, up: 0.25, sky: 0.35, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap on the south line of the north 400 ft, 117.00 ft (held) west of (16), at the north end of the line from the logging trail.' },
  { id: '23', set: true, what: 'Angle point at the logging trail, N end', corner: 'Angle point', attrs: PIPE22, up: 0.25, sky: 0.45, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap: N 61°29\'28" W 87.98 ft along the logging trail from the next pipe, and S 2°11\'37" W 599.36 ft from the pipe west of (16).' },
  { id: '24', set: true, what: 'Angle point on the logging trail', corner: 'Angle point', attrs: PIPE22, up: 0.2, sky: 0.45, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap on the logging trail, N 66°06\'00" W 39.06 ft from the pipe on the line (3) to (16).' },
  { id: '25', set: true, what: 'On line F3 to F16 at the logging trail, 288.99 ft from F3', corner: 'Angle point', attrs: PIPE22, up: 0.25, sky: 0.45, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap on the line from (3) to (16), N 2°21\'16" E 288.99 ft from (3), at the logging trail.' },
  { id: '26', set: true, what: 'On S line sec. 13, 450.33 ft E of F3', corner: 'Property corner', attrs: PIPE22, up: 0.3, sky: 0.45, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap on the south line of the section, 450.33 ft east of (3) and 89.63 ft west of (15). From it the line to (17) runs N 2°21\'16" E 932.70 ft.' },
  { id: '27', set: true, what: 'On N-S center line sec. 24, 212.04 ft S of the S 1/4 cor. sec. 13', corner: 'Property corner', attrs: PIPE22, up: 0.3, sky: 0.9, look: PIPE, says: 'Set 3/4 in. pipe with aluminum cap on the north-south center line of section 24, 212.04 ft south of (2). From it the line to (3) runs N 73°21\'20" E 738.70 ft.' },
  { id: '31', set: true, what: 'W.C. to NE cor. sec. 13', corner: 'Witness corner', attrs: { ...PIPE22, Marking: `W.C., ${NO_LS}` }, from: 'Other', up: 0.3, sky: 0.3, look: PIPE, note: 'Witness corner, north-east of the corner and clear of the road.', says: 'Set 3/4 in. pipe with 2 in. flat aluminum cap stamped W.C., N 53°09\'29" E 67.43 ft from the corner.' },
];
/** The point a monument is stored as: F for found, S for set. */
const pointName = (m: Monument) => `${m.set ? 'S' : 'F'}${m.id.replace('M', '')}`;

/** What the crew carries for the search: what each record calls for, as the map tells it. */
const RECORDS: [string, string, string][] = [
  ['1', 'SW cor. sec. 13', '34 M 22: 1-1/4 in. iron pipe with 2 in. threaded brass cap. 38 M 25: a 10 in. redwood witness tree.'],
  ['2', 'S 1/4 cor. sec. 13', '34 M 22 and unrecorded map A80-650: 1-1/4 in. pipe with brass cap, and witness trees. The deed O.R. 3002-586 is tied to this corner.'],
  ['3', 'On the S line of sec. 13', 'O.R. 3002-586: 3/4 in. iron pipe with nail and tag LS 4234, at the east line of the west 700 ft of the south half of the south-east quarter.'],
  ['4', 'SE cor. sec. 13', '34 M 22: 1-1/4 in. pipe with 2 in. brass cap in a mound of rock. 38 M 25: a 22 in. redwood witness tree.'],
  ['5', 'NE cor. sec. 13', '38 M 25: the corner of 1889, perpetuated by a 2 in. iron pipe, with a 14 in. pine. The decree, O.R. 1880-510, calls for the corner of 1914.'],
  ['6', 'Near the NE cor. sec. 13', '34 M 22: 1-1/4 in. pipe with 2 in. brass cap in a mound of rock.'],
  ['7', 'N 1/4 cor. sec. 13', 'No monument of record. Look near the middle of the north line for a mound of rock from the survey of 1914.'],
  ['8', 'NW cor. sec. 13', 'The post of 1914. 34 M 22 ties the corner from its brass cap at (9): an angle of 85°01\'10" from the line to (1), and 723.86 ft.'],
  ['9', 'West of the NW cor. sec. 13', '34 M 22: 1-1/4 in. pipe with 2 in. brass cap in a mound of rock.'],
  ['10', 'S 1/4 cor. sec. 24', 'Unrecorded maps A80-650 and 3A94W24-1: a 1/2 in. iron pipe tagged LS 478, near the creek. A sketch of 1949: a 42 in. redwood witness tree.'],
  ['11', 'SE cor. of the NW 1/4 of the SE 1/4, sec. 24', 'Unrecorded map A80-650: 3/4 in. pipe with nail and tag LS 4234, and a witness tree.'],
  ['12', 'E 1/4 cor. sec. 24', 'Unrecorded map A80-650: a 4x4 redwood post in a mound of rocks.'],
  ['13', 'On the E line of sec. 24, south of the E 1/4 cor.', 'Unrecorded map A80-650: 3/4 in. pipe with nail and tag LS 4234.'],
  ['16 to 19', 'S line of the N 400 ft, S 1/2 SE 1/4 sec. 13', 'Unrecorded map A80-649: 3/4 in. pipes with nail and tag LS 4234 along the line, the west one at the east line of the west 700 ft.'],
];

export async function build(): Promise<Book> {
  const zone = ZONES.ca3;
  const rng = new Rng('ca-big-basin');
  const site = await Site.open({ zone, lat: 37.1473, lon: -122.2518, halfN: 1830, halfE: 1080, seed: 'bb', pixel: 3 });
  const ground = (p: Grid) => site.z(p);
  const on = (p: Grid, above = 0): Grid3 => ({ ...p, z: ground(p) + above });
  /** A place by its feet east and north of the middle of the site, as read off the ground model and the map of roads and trails. */
  const rel = (eastFt: number, northFt: number): Grid => ({ n: site.center.n + northFt * FT, e: site.center.e + eastFt * FT });
  const usft = (m: number, places = 3) => (m / FT).toFixed(places);
  /** Height above the ellipsoid, which is what the job's scale factor goes by: the geoid is 33 m under it here. */
  const ellipsoidal = (p: Grid3) => p.z + site.geoidN(site.toWgs(p).lat, site.toWgs(p).lon);
  const csvRow = (name: string, p: Grid & { z?: number }, code: string) => `${name},${usft(p.n)},${usft(p.e)},${p.z === undefined ? '' : usft(p.z)},${code}`;

  const R = figures();
  // The old mound of rock at the north quarter corner: the midpoint falls inside it, not at its middle.
  R.set('M7', { n: R.get('7')!.n + 0.11, e: R.get('7')!.e - 0.16 });
  const rec = (id: string): Grid => {
    const p = R.get(id);
    if (!p) throw new Error(`The map has no position ${id}`);
    return p;
  };
  const mon = (id: string) => MONUMENTS.find((m) => m.id === id)!;
  /** The point at each of the map's positions: found, set, a corner with nothing set, or searched and not found. */
  const nameOf = (id: string) => (id === '5' ? 'C5' : id === '8' ? 'X8' : id === '30' ? 'S30' : pointName(mon(id)));

  // ---------------------------------------------------------------- where the monuments really are
  // The map's figures come out of what its surveyor measured, so what was
  // found is within a measurement of them, a little more under trees. What is
  // set is driven within a hundredth or two of the place staked.
  const where = rng.fork('where');
  const marks = new Map<string, Grid3>();
  for (const m of MONUMENTS) {
    const sd = m.id === 'M7' ? 0 : m.set && m.id !== '31' ? 0.004 : m.sky > 0.6 ? 0.013 : 0.007;
    const p = { n: rec(m.id).n + where.normal(0, sd), e: rec(m.id).e + where.normal(0, sd) };
    marks.set(pointName(m), on(p, m.up * FT));
  }
  // The one elevation the map prints.
  marks.get('F3')!.z = 664.37 * FT + where.normal(0, 0.012);
  // The nail in the fir is a foot up the trunk.
  marks.set('S30', on({ n: rec('30').n + where.normal(0, 0.008), e: rec('30').e + where.normal(0, 0.008) }, 0.35));

  // ---------------------------------------------------------------- control
  // Base marks where a truck or a pack frame gets a tripod under open sky:
  // the ridge road, the ridge trail, the knoll and the road above the creek.
  interface Control {
    name: string;
    mark: Grid3;
    attrs: Attrs;
    code?: string;
    published?: Grid3;
  }
  const rebar = (name: string): Attrs => ({ Mark: 'Rebar and cap', Stamping: `CP ${name}`, 'Set in': 'Ground', Condition: 'Good' });
  const spike = (): Attrs => ({ Mark: 'Spike', 'Set in': 'Ground', Condition: 'Good' });
  const trail = site
    .ways((t) => t.name === 'Howard King Trail')
    .map((w) => w.pts)
    .sort((a, b) => Math.abs(project(a, rel(409, 5150)).o) - Math.abs(project(b, rel(409, 5150)).o))[0];
  if (!trail) throw new Error('The trail above the north quarter corner is not on the map');
  const control: Control[] = [
    // From the static sessions.
    { name: '500', mark: on(rel(3032, 5022), 0.02), attrs: rebar('500') },
    { name: '501', mark: on(rel(2606, 4864), 0.02), attrs: rebar('501') },
    { name: '503', mark: on(rel(-1712, 486), 0.02), attrs: rebar('503') },
    { name: '504', mark: on(rel(-1865, 952), 0.02), attrs: rebar('504') },
    { name: '510', mark: on(rel(957, 611), 0.02), attrs: rebar('510') },
    { name: '511', mark: on(rel(1226, 516), 0.02), attrs: rebar('511') },
    { name: '520', mark: on(rel(2584, -2667), 0.02), attrs: rebar('520') },
    { name: '521', mark: on(rel(2468, -2775), 0.02), attrs: rebar('521') },
    // Set by the crew as it goes.
    { name: '502', mark: on(rel(409, 5150), 0.03), attrs: spike() },
    { name: '505', mark: on(along(trail, project(trail, rel(409, 5150)).s + 46).p, 0.03), attrs: spike() },
    { name: '512', mark: on(rel(152, 22), 0.03), attrs: spike() },
    { name: '513', mark: on(rel(377, 6), 0.03), attrs: spike() },
    { name: '514', mark: on(rel(148, -62), 0.03), attrs: { Mark: 'Hub and tack' }, code: 'TRV' },
    { name: '515', mark: on(rel(166, -332), 0.03), attrs: { Mark: 'Hub and tack' }, code: 'TRV' },
    { name: '522', mark: on(rel(400, -5416), 0.03), attrs: spike() },
    { name: '523', mark: on(rel(413, -4960), 0.03), attrs: spike() },
  ];
  const cp = (name: string) => control.find((c) => c.name === name)!;
  const office = rng.fork('static');
  for (const c of control.slice(0, 8)) {
    // The base marks are good to what a long static session gives; their pairs were shot by RTK from them.
    const sd = ['500', '503', '510', '520'].includes(c.name) ? 0.005 : 0.008;
    c.published = { n: c.mark.n + office.normal(0, sd), e: c.mark.e + office.normal(0, sd), z: c.mark.z + office.normal(0, sd * 2) };
  }
  for (const c of control) marks.set(c.name, c.mark);

  const book = new Book({
    key: 'ca-big-basin-boundary',
    name: 'Big Basin Redwoods boundary: the field work of Record of Survey 136 Maps 19, recreated',
    blurb: 'Sections 13 and 24 above Waddell Creek as a crew might have surveyed them in 2022: old corners searched for and tied, two not found, then thirteen monuments staked and set, by RTK from six base setups and a total station in the creek bottom.',
    about:
      'A recorded map, turned back into field work that could have made it. Record of Survey 136 Maps 19, filed in Santa Cruz County in 2022, retraced part of the boundary of Big Basin Redwoods State Park in sections 13 and 24, Township 9 South, Range 4 West: section corners of 1889 and 1914, brass caps from a later survey that the map does not accept, pipes tagged by a surveyor of the 1970s and 1980s, and witness trees and posts that it found charred.\n\n' +
      'In this simulation a crew makes that survey. Five days in March 2022 go to the search: sixteen old monuments and a mound of rock are found and tied, and the post of 1914 at the north-west corner and the brass cap at the south quarter corner are looked for and not found. The base moves between six places because no one radio reaches across the canyons, and where the redwoods in the creek bottom leave no sky a total station is carried down from two points on an old track. Then the office draws the boundary, and three days in April go to staking and setting the thirteen monuments the map shows as set. Each monument is described as the map describes it.\n\n' +
      `The map is real and public. The county's own scan of it is filed here on the day it was recorded, December 9, 2022, as ${SCAN}, and the county keeps it at ${COUNTY_COPY}. Every corner, description, bearing and distance here was read off it, and the positions were worked out from its figures, which close on themselves to two hundredths of a foot. The field work is made up: its days, crew, equipment, control and every measurement. It is not the work of the surveyor who made and signed the map, who had no part in this, and nothing here says where the boundary is.`,
    kind: 'Boundary retracement and record of survey',
    state: 'California',
    place: 'Santa Cruz County, Big Basin Redwoods State Park',
    zone,
    sources: [
      'Record of Survey 136 Maps 19, Santa Cruz County Records: every corner, description, bearing and distance',
      'The older records it cites (34 M 22, 38 M 25, 49 M 24, two deeds and three unrecorded maps): only as that map tells of them',
      'USGS 3D Elevation Program lidar',
      'OpenStreetMap: roads, trails and creeks',
    ],
    tour: [
      'Open F4, the south-east corner of section 13, and read how the brass cap, its rock mound and its two charred witness trees are described',
      'Open X8 and X2: two corners searched for and not found, each staked from what the records say',
      'Open S21, or any S point: a monument set in April, with how far the finished pipe is from the place staked',
      'Open C5: the north-east corner falls in a dirt road, so nothing is set there. S31 and S30 beside it are the witness corner and the nail in the fir',
      'Open BB 0413 TS: the quarter corner S2 was set by total station from two points an RTK rover put on the old track in March',
      `Download ${SCAN}, the county's scan of the real map, and find the same corners on it`,
      'Open the drawing under Layers to see the map redrawn from its own bearings and distances, and BB MEASURED AND 136M19.txt for how each monument compares',
    ],
  });

  const kit = { controller: 'DAC234200519', rover: RECEIVERS.r12i('6402R00733'), base: RECEIVERS.r10('5912R10461'), gun: INSTRUMENTS.s7('37641127', 'S7 37641127') };
  // Jobs of 2022, as the current software writes them out again: it keeps the version each job was made with.
  const SOFTWARE: [string, string, string, string] = ['25.20', '2520-12', '2021.21 (21.20.221)', '6.33'];
  const PROJECT = 'BIG BASIN SEC 13-24';
  const CONTROL_FILE = 'BB CONTROL.csv';
  const DRAWING_FILE = 'BB BOUNDARY 0408.dxf';
  const FOUND_FILE = 'BB FOUND.csv';
  const days = ['2022-03-07', '2022-03-08', '2022-03-09', '2022-03-10', '2022-03-11'];
  const DRAWN = '2022-04-08';
  const setting = ['2022-04-12', '2022-04-13', '2022-04-14'];
  const WRITTEN = '2022-04-15';
  /** What has been tied so far, by the map's number: found, then set. */
  const tied = new Map<string, StoredPoint>();
  const controlFile = () => `${control.filter((c) => c.published).map((c) => csvRow(c.name, c.published!, c.code ?? 'CP')).join('\n')}\n`;
  const foundFile = () => `${[...tied].filter(([id]) => mon(id) && !mon(id).set).map(([id, p]) => csvRow(nameOf(id), p, 'FND')).join('\n')}\n`;
  const wrap = (text: string, indent: string) => text.replace(/(.{1,74})(\s+|$)/g, `${indent}$1\n`).trimEnd();

  // ---------------------------------------------------------------- what the crew carries
  {
    const lines = [
      'RECORDS FOR THE SEARCH: SECTIONS 13 AND 24, T. 9 S., R. 4 W., M.D.M.',
      SIMULATED,
      '',
      wrap('What each record calls for at each corner. The older records were not read for this simulation: every line below is what Record of Survey 136 Maps 19, the real map this book follows, says of them. The numbers are the numbers that map gives the corners.', ''),
      '',
    ];
    for (const [id, what, calls] of RECORDS) lines.push(`(${id})  ${what}`, wrap(calls, '      '), '');
    book.add(days[0], 'BB RECORDS FOR THE SEARCH.txt', lines.join('\n').replace(/\n/g, '\r\n'));
  }

  // ---------------------------------------------------------------- how a day goes
  const start = (o: { name: string; created: string; open: string; next: number; base: string; check: string; baseHeight: number; note: string; keyed?: string[]; setting?: boolean }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: ellipsoidal(cp(o.base).mark), geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE, ...(o.keyed?.length ? [FOUND_FILE] : [])], mapFiles: o.setting ? [DRAWING_FILE] : [], software: SOFTWARE });
    for (const c of control) if (c.published) job.keyIn({ name: c.name, code: c.code ?? 'CP', pos: c.published, from: CONTROL_FILE, attrs: c.attrs });
    for (const id of o.keyed ?? []) job.keyIn({ name: nameOf(id), code: 'FND', pos: tied.get(id)!, from: FOUND_FILE, control: false, attrs: foundAttrs(mon(id)) });
    job.open(o.open);
    job.note(o.note);
    const crew = new Crew({ job, ground, mode: 'rtk', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, blunder: 0.002, walk: 0.8, sky: () => 0.4 });
    // Tripod over the mark, the radio and its antenna on the mast, then the rover.
    job.wait(rng.fork(`setup ${o.name}`).uniform(1000, 1400)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: o.base, baseHeight: o.baseHeight });
    crew.standAt(cp(o.base).mark);
    job.wait(150);
    crew.check(o.check);
    return { job, crew };
  };
  function foundAttrs(m: Monument): Attrs {
    return { ...m.attrs, 'Set in': 'Ground', Height: m.up, Condition: 'Good', Corner: m.corner, 'Corner ID': m.what, ...(m.record ? { Record: m.record } : {}) };
  }
  function setAttrs(m: Monument): Attrs {
    return { Action: 'Set new', ...m.attrs, 'Set in': 'Ground', Height: m.up, Corner: m.corner, 'Corner ID': m.what, 'Position from': m.from ?? 'Stakeout of computed point', ...(m.record ? { Record: m.record } : {}) };
  }
  /** A place on the drawing or in the records, to stake to. */
  const place = (id: string) => ({ name: `P${id}`, code: 'CALC', pos: on(rec(id)), noElevation: true });
  /** Find a monument and measure it. */
  const tie = (job: Job, crew: Crew, id: string, o: { note?: string; climb?: number } = {}): StoredPoint => {
    const m = mon(id);
    // A hard climb or a drop off the trail that the walking pace does not cover.
    if (o.climb) job.wait(o.climb);
    job.wait(crew.rng.uniform(m.look[0], m.look[1]));
    const p = crew.shot('FND', marks.get(pointName(m))!, { name: pointName(m), kind: 'observed', attrs: foundAttrs(m), note: o.note ?? m.note, sky: m.sky });
    tied.set(id, p);
    return p;
  };
  /** Stake a place from the drawing, set the monument there, and store where its top ended up. */
  const setAt = (job: Job, crew: Crew, id: string, o: { note?: string; climb?: number } = {}): StoredPoint => {
    const m = mon(id);
    if (o.climb) job.wait(o.climb);
    // Stake it, drive the pipe or dig in the post, check the top against the stake-out, cap and stamp.
    // Then half a minute on the finished monument, which is what gets stored.
    job.wait(crew.rng.uniform(m.look[0], m.look[1]));
    const p = crew.shot('SET', marks.get(pointName(m))!, { name: pointName(m), kind: 'stake', epochs: 30, design: place(id), attrs: setAttrs(m), note: o.note ?? m.note, sky: m.sky });
    tied.set(id, p);
    return p;
  };
  /** Something measured from a monument with a compass and a tape, and then shot: about where the tie puts it. */
  const called = (crew: Crew, from: string, az: number, feet: number, loose: number): Grid => {
    const p = polar(marks.get(from)!, az, feet * FT);
    return { n: p.n + crew.rng.normal(0, loose), e: p.e + crew.rng.normal(0, loose) };
  };
  const post = (crew: Crew, from: string, az: number, feet: number, wood: string, how: string, sky: number) =>
    crew.shot('ACC', on(called(crew, from, az, feet, 0.03), 0.25), { attrs: { Accessory: 'Witness post', Marks: 'None left, charred', 'Corner ID': mon(from.slice(1)).what, Condition: 'Remains only' }, note: `Charred ${wood} post, ${how} from the cap by compass and tape.`, sky, linger: 90 });
  const observe = (job: Job, crew: Crew, name: string, sky: number, note?: string) => {
    job.wait(crew.rng.uniform(300, 500));
    cp(name).published = crew.shot('CP', cp(name).mark, { name, kind: 'observed', attrs: cp(name).attrs, note, sky });
  };

  // ============================================================ 3/7: the ridge road and the north line
  {
    const { job, crew } = start({
      name: 'BB 0307',
      created: '2022-03-04T14:52:40',
      open: `${days[0]}T08:31:10`,
      next: 1000,
      base: '500',
      check: '501',
      baseHeight: 1.648,
      note: 'Search for the corners of sections 13 and 24. Base on 500, Hihn Hammond Road on the ridge. 500 to 521 are from the static sessions of 2/28 to 3/2: CCS83 zone 3, epoch 2017.50, through CORS P220 and P534.',
    });
    const r = crew.rng;
    // The north-east corner: 38 M 25 has a 2 in. pipe at the corner of 1889.
    job.wait(r.uniform(900, 1500));
    tie(job, crew, '28');
    tie(job, crew, '29');
    crew.shot('BRT', on(called(crew, 'F28', B('N', 12, 15, 0, 'E'), 20.2, 0.06), -0.2), { attrs: { Species: 'Pine', Trunk: 16, Evidence: 'Stump hole', 'Corner ID': 'NE cor. sec. 13 (1889)', 'Record call': '14 in. pine, 38 M 25' }, note: 'Middle of a stump hole 16 in. across. N 12°15\' E, 20.2 ft from the 2 in. pipe by compass and tape.', sky: 0.3, linger: 120 });
    job.wait(r.uniform(1500, 2100));
    job.note('Looked north of the pipe, both sides of the road cut, for the bearing trees of the 1914 corner: not located. The road is cut through what was the ridge top.');
    // West along the road, then up through the brush to the brass cap of 34 M 22.
    job.wait(r.uniform(500, 700));
    crew.standAt(rel(2122, 4781));
    tie(job, crew, '6', { climb: 500 });
    post(crew, 'F6', B('S', 8, 0, 0, 'E'), 5.5, 'redwood', 'S 8° E, 5.5 ft', 0.45);
    // Back to the truck, on to where the trail leaves the road, and in on foot.
    job.wait(r.uniform(1300, 1700));
    crew.standAt(rel(761, 4719));
    job.wait(r.uniform(300, 500));
    observe(job, crew, '502', 0.35, 'Spike in the trail above the quarter corner. A base for the north-west corner.');
    observe(job, crew, '505', 0.35);
    tie(job, crew, 'M7');
    job.wait(r.uniform(300, 500));
    crew.check('502');
    // Out to the truck and back to the base.
    job.wait(r.uniform(1500, 1900));
    crew.standAt(cp('501').mark);
    crew.check('501');
    crew.standAt(cp('500').mark);
    job.wait(420).endSurvey();
    book.add(days[0], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[0], CONTROL_FILE, controlFile());
  }

  // ============================================================ 3/8: the west ridge
  {
    const { job, crew } = start({
      name: 'BB 0308',
      created: `${days[0]}T16:40:22`,
      open: `${days[1]}T09:42:40`,
      next: 1100,
      base: '503',
      check: '504',
      baseHeight: 1.534,
      note: 'Packed in on the McCrary Ridge Trail. Base on 503 on the ridge. The south-west corner of section 13 is down the west side.',
    });
    const r = crew.rng;
    crew.standAt(rel(-1917, -268));
    tie(job, crew, '1', { climb: 700 });
    post(crew, 'F1', 270, 2.3, 'redwood', 'west, 2.3 ft', 0.68);
    crew.shot('BRT', on(called(crew, 'F1', B('S', 26, 30, 0, 'E'), 27.5, 0.07), 1.3), { attrs: { Species: 'Redwood', Trunk: 18, Marks: 'None seen, charred', Evidence: 'Standing, no marks seen', 'Corner ID': mon('1').what, 'Record call': '10 in. redwood, 38 M 25' }, note: 'In the gully. S 26°30\' E, 27.5 ft from the cap by compass and tape. Rod at the face of the trunk toward the corner.', sky: 0.72, linger: 150 });
    job.wait(r.uniform(2000, 2500));
    crew.standAt(rel(-1838, 788));
    crew.check('504');
    crew.standAt(cp('503').mark);
    job.wait(400).endSurvey();
    book.add(days[1], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 3/9: the north-west corner
  {
    const { job, crew } = start({
      name: 'BB 0309',
      created: `${days[1]}T15:58:10`,
      open: `${days[2]}T08:51:30`,
      next: 1200,
      base: '502',
      check: '505',
      baseHeight: 1.582,
      note: 'Base carried in to 502 on the Howard King Trail, checked on 505. West along the trail, then down the ridge to the brass cap of 34 M 22 and the north-west corner.',
    });
    const r = crew.rng;
    // Along the trail, then off it and down through burned timber.
    job.wait(r.uniform(900, 1300));
    crew.standAt(rel(-990, 5264));
    job.wait(r.uniform(1300, 1700));
    tie(job, crew, '9', { climb: 900 });
    post(crew, 'F9', B('S', 23, 0, 0, 'E'), 2.4, 'wood', 'S 23° E, 2.4 ft', 0.55);
    // 34 M 22 ties the corner from this cap: an angle from the line to the south-west corner, and a distance.
    job.wait(r.uniform(700, 1000));
    job.note('P8 worked out here: from F9, 85°01\'10" from the line to F1 and 723.86 ft on the ground, as 34 M 22 ties the corner. Staking to it to search for the post of 1914.');
    job.wait(r.uniform(2700, 3300));
    const x8 = { n: rec('8').n + r.normal(0, 0.09), e: rec('8').e + r.normal(0, 0.09) };
    crew.shot('SNF', on(x8), {
      name: 'X8',
      kind: 'stake',
      design: place('8'),
      attrs: { Corner: 'Section corner', 'Corner ID': 'NW cor. sec. 13', Search: 'Dug and metal detector', 'Dug to': 1, 'Found instead': 'Nothing', Record: 'The post of 1914; 34 M 22' },
      note: 'Dug at the staked place and went 30 ft around it with the detector, on a slope near 80 percent: no post, no mound, no iron. Lath left. Rod at the middle of the dig.',
      sky: 0.6,
    });
    // The climb back to the trail and out along it.
    job.wait(r.uniform(3900, 4500));
    crew.standAt(cp('505').mark);
    crew.check('505');
    crew.standAt(cp('502').mark);
    job.wait(380).endSurvey();
    book.add(days[2], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 3/10: the knoll and the south line of section 13
  {
    const { job, crew } = start({
      name: 'BB 0310',
      created: `${days[2]}T17:05:48`,
      open: `${days[3]}T07:48:20`,
      next: 1300,
      base: '510',
      check: '511',
      baseHeight: 1.671,
      note: 'Base on 510 by the track on the knoll. The tagged pipes of A80-649 along the south line of the north 400 ft, then the south-east corner of the section and west along its south line. Last, two points on the old track above the south quarter corner, for the total station tomorrow.',
    });
    const r = crew.rng;
    tie(job, crew, '16');
    tie(job, crew, '18');
    tie(job, crew, '17');
    tie(job, crew, '19');
    // Round by Last Chance Road to the section corner.
    job.wait(r.uniform(1500, 2000));
    crew.standAt(rel(2360, -130));
    tie(job, crew, '4');
    crew.shot('BRT', on(called(crew, 'F4', B('S', 10, 15, 0, 'W'), 29.7, 0.08), 0.6), { attrs: { Species: 'Redwood', Trunk: 48, Marks: 'None seen, charred', Evidence: 'Stump', 'Corner ID': mon('4').what }, note: 'Charred stump. S 10°15\' W, 29.7 ft from the cap by compass and tape. Rod on the stump at the side toward the corner.', sky: 0.5, linger: 150 });
    crew.shot('BRT', on(called(crew, 'F4', B('S', 18, 0, 0, 'E'), 36.7, 0.08), 1.3), { attrs: { Species: 'Redwood', Trunk: 40, Marks: 'None seen, charred', Evidence: 'Standing, no marks seen', 'Corner ID': mon('4').what, 'Record call': '22 in. redwood, 38 M 25' }, note: 'Charred, no scribing left. S 18° E, 36.7 ft from the cap by compass and tape. Rod at the face of the trunk toward the corner.', sky: 0.55, linger: 150 });
    // Lunch, then west along the south line by the tracks.
    job.wait(r.uniform(2300, 2700));
    crew.standAt(rel(1445, -350));
    tie(job, crew, '32');
    tie(job, crew, '3');
    // Down the old track toward the creek, as far as the rover still fixes.
    job.wait(r.uniform(900, 1300));
    crew.standAt(rel(535, -180));
    job.note('Two spikes on the old track for the total station. No fix on the bench below: redwoods.');
    observe(job, crew, '513', 0.5);
    observe(job, crew, '512', 0.6);
    job.wait(r.uniform(500, 700));
    crew.check('513');
    crew.check('512');
    // Back up to the knoll.
    job.wait(r.uniform(1500, 1900));
    crew.standAt(cp('511').mark);
    crew.check('511');
    crew.standAt(cp('510').mark);
    job.wait(420).endSurvey();
    book.add(days[3], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[3], CONTROL_FILE, controlFile());
  }

  // ---------------------------------------------------------------- the total station in the creek bottom
  const rod: Target = { name: 'MT1000', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.0), remoteId: 3 };
  const station = (o: { name: string; created: string; open: string; next: number; keyed: string[]; note: string; pressure: number; temperature: number; setting?: boolean }) => {
    const job = new Job({ name: o.name, zone, project: PROJECT, created: o.created, controllerSerial: kit.controller, projectHeight: ellipsoidal(cp('512').mark), geoidN: site.geoidN, rng: rng.fork(o.name), linked: [CONTROL_FILE], mapFiles: o.setting ? [DRAWING_FILE] : [], software: SOFTWARE });
    for (const name of o.keyed) job.keyIn({ name, code: cp(name).code ?? 'CP', pos: cp(name).published!, from: CONTROL_FILE, attrs: cp(name).attrs });
    const crew = new Crew({ job, ground, mode: 'ts', next: o.next, rng: rng.fork(`crew ${o.name}`), marks, rod, settle: [18, 36], blunder: 0.003, checkSetups: false, walk: 0.8 });
    job.open(o.open);
    job.note(o.note);
    job.wait(900).connect(kit.gun, { pressure: o.pressure, temperature: o.temperature });
    const hub = (name: string) => {
      // Clear the sight, drive the hub, tack it, set the prism over it.
      job.wait(crew.rng.uniform(900, 1500));
      const target: Target = { name: 'Target 3', prism: 'SSeriesTraversePrism', constant: -0.035, height: ft(Number(crew.rng.uniform(4.6, 5.4).toFixed(2))) };
      cp(name).published = job.ts({ name, code: 'TRV', pos: cp(name).mark, target, attrs: cp(name).attrs });
      job.wait(crew.rng.uniform(60, 140));
    };
    const occupy = (at: string, backsight: string) => {
      crew.standAt(marks.get(at)!);
      crew.setup(at, backsight);
    };
    return { job, crew, hub, occupy };
  };

  // ============================================================ 3/11, morning: the south quarter corner of section 13
  {
    const { job, crew, hub, occupy } = station({
      name: 'BB 0311 TS',
      created: `${days[3]}T17:22:05`,
      open: `${days[4]}T07:58:30`,
      next: 5000,
      keyed: ['512', '513'],
      note: 'Total station from 512, backsight 513, both set by RTK yesterday. One hub at the top of the drop, then down to the bench above East Waddell Creek to search for the south quarter corner of section 13.',
      pressure: 996,
      temperature: 9,
    });
    const r = crew.rng;
    occupy('512', '513');
    hub('514');
    occupy('514', '512');
    job.note('P2 is where the deed, O.R. 3002-586, puts the quarter corner from its tagged pipe F3: worked out last night. Staking to it to search for the pipe and brass cap of 34 M 22.');
    job.wait(r.uniform(2700, 3300));
    const x2 = { n: rec('2').n + r.normal(0, 0.08), e: rec('2').e + r.normal(0, 0.08) };
    crew.shot('SNF', on(x2), {
      name: 'X2',
      design: place('2'),
      attrs: { Corner: 'Quarter corner', 'Corner ID': 'S 1/4 cor. sec. 13', Search: 'Dug and metal detector', 'Dug to': 1.5, 'Found instead': 'Nothing', Record: '34 M 22; unrecorded map A80-650; O.R. 3002-586' },
      note: 'Dug at the staked place and went 40 ft around it with the detector: no pipe, no cap. The witness trees are charred, with no scribing left. Rod at the middle of the dig.',
    });
    job.wait(r.uniform(300, 500));
    crew.check('512');
    job.wait(600);
    book.add(days[4], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 3/11, afternoon: section 24
  {
    const { job, crew } = start({
      name: 'BB 0311',
      created: `${days[3]}T17:26:40`,
      open: `${days[4]}T11:08:10`,
      next: 1400,
      base: '520',
      check: '521',
      baseHeight: 1.615,
      note: 'Section 24. Base on 520 by the track near the east quarter corner. Then the base moves to the road above the creek for the pipes of A80-650 below it.',
    });
    const r = crew.rng;
    tie(job, crew, '12');
    tie(job, crew, '13');
    // Round by road to the far side of Last Chance Creek, with the base still up.
    job.wait(r.uniform(1100, 1400));
    crew.standAt(rel(409, -4963));
    observe(job, crew, '523', 0.4);
    observe(job, crew, '522', 0.4, 'Spike at the edge of the road above the quarter corner. The base moves here.');
    // Back for the base, and set it up on 522.
    job.endSurvey();
    job.wait(r.uniform(2300, 2700));
    job.note('Base moved to 522. 522 and 523 were shot from 520 an hour ago.');
    job.wait(r.uniform(900, 1200)).startBaseRtk({ rover: kit.rover, pole: 2, base: kit.base, basePoint: '522', baseHeight: 1.59 });
    crew.standAt(cp('522').mark);
    job.wait(150);
    crew.check('523');
    // Up the road to the pipe below it.
    job.wait(r.uniform(500, 700));
    crew.standAt(rel(1404, -4105));
    tie(job, crew, '11', { climb: 200 });
    // Back down the road, and down to the creek.
    job.wait(r.uniform(600, 800));
    crew.standAt(cp('522').mark);
    tie(job, crew, '10', { climb: 900 });
    crew.shot('BRT', on(called(crew, 'F10', B('S', 76, 43, 0, 'W'), 30.4, 0.08), 0.5), { attrs: { Species: 'Redwood', Trunk: 36, Marks: 'None seen, charred', Evidence: 'Stump', 'Corner ID': mon('10').what }, note: 'Charred stump. S 76°43\' W, 30.4 ft from the pipe by compass and tape. Rod on the stump at the side toward the pipe.', sky: 0.82, linger: 150 });
    crew.shot('BRT', on(called(crew, 'F10', B('S', 20, 15, 0, 'E'), 23.3, 0.08), 1.3), { attrs: { Species: 'Redwood', Trunk: 48, Marks: 'None seen, charred', Evidence: 'Standing, no marks seen', 'Corner ID': mon('10').what, 'Record call': '42 in. redwood, sketch of 1949' }, note: 'Charred, no scribing left. S 20°15\' E, 23.3 ft from the pipe by compass and tape. Rod at the face of the trunk toward the pipe.', sky: 0.85, linger: 150 });
    // A second look at the pipe once the satellites have moved.
    job.wait(r.uniform(1200, 1500));
    crew.check('F10');
    job.wait(r.uniform(1300, 1600));
    crew.standAt(cp('522').mark);
    crew.check('523');
    crew.standAt(cp('522').mark);
    job.wait(400).endSurvey();
    book.add(days[4], `${job.opts.name}.jxl`, job.toJxl());
    book.add(days[4], CONTROL_FILE, controlFile());
    book.add(days[4], FOUND_FILE, foundFile());
  }

  // ============================================================ 4/12: setting, from the knoll
  {
    const { job, crew } = start({
      name: 'BB 0412',
      created: `${DRAWN}T15:31:20`,
      open: `${setting[0]}T07:52:40`,
      next: 2000,
      base: '510',
      check: '511',
      baseHeight: 1.655,
      keyed: ['16', '3'],
      setting: true,
      note: `Setting. Places are staked from the drawing, ${DRAWING_FILE}. Base on 510 on the knoll, checked on 511 and on the tagged pipe F16.`,
    });
    const r = crew.rng;
    job.wait(r.uniform(200, 400));
    crew.check('F16');
    setAt(job, crew, '22');
    setAt(job, crew, '21', { climb: 400 });
    // Back up the slope, and round by the tracks to the south line.
    job.wait(r.uniform(2300, 2900));
    crew.standAt(rel(1445, -350));
    setAt(job, crew, '15');
    setAt(job, crew, '26');
    job.wait(r.uniform(200, 400));
    crew.check('F3');
    setAt(job, crew, '25');
    setAt(job, crew, '24');
    setAt(job, crew, '23');
    // Back up to the knoll.
    job.wait(r.uniform(1500, 1900));
    crew.standAt(cp('511').mark);
    crew.check('511');
    crew.standAt(cp('510').mark);
    job.wait(420).endSurvey();
    book.add(setting[0], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 4/13, morning: setting in the creek bottom
  {
    const { job, crew, hub, occupy } = station({
      name: 'BB 0413 TS',
      created: `${setting[0]}T16:48:15`,
      open: `${setting[1]}T07:44:50`,
      next: 5100,
      keyed: ['512', '513', '514'],
      setting: true,
      note: 'Total station from 512, backsight 513, and the hub 514 of 3/11. The aluminum post for the south quarter corner of section 13, then the pipe south of it on the center line of section 24.',
      pressure: 999,
      temperature: 11,
    });
    const r = crew.rng;
    occupy('512', '513');
    job.wait(r.uniform(200, 400));
    crew.check('514');
    occupy('514', '512');
    setAt(job, crew, '2');
    hub('515');
    occupy('515', '514');
    job.wait(r.uniform(200, 400));
    crew.check('S2');
    setAt(job, crew, '27');
    job.note('Second tie to S2 from 515 agrees.');
    job.wait(700);
    book.add(setting[1], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 4/13, afternoon: the pipe on the west sixteenth line
  {
    const { job, crew } = start({
      name: 'BB 0413',
      created: `${setting[0]}T16:52:30`,
      open: `${setting[1]}T12:58:20`,
      next: 2100,
      base: '503',
      check: '504',
      baseHeight: 1.561,
      setting: true,
      note: 'Packed in on the McCrary Ridge Trail again. Base on 503. One pipe to set, on the west 1/16 line down the east side of the ridge.',
    });
    const r = crew.rng;
    crew.standAt(rel(-1724, 533));
    setAt(job, crew, '20', { climb: 900 });
    // Back up to the trail.
    job.wait(r.uniform(1500, 1900));
    crew.standAt(rel(-1838, 788));
    crew.check('504');
    crew.standAt(cp('503').mark);
    job.wait(400).endSurvey();
    book.add(setting[1], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ 4/14: the north-east corner and the north quarter corner
  {
    const { job, crew } = start({
      name: 'BB 0414',
      created: `${setting[1]}T16:20:05`,
      open: `${setting[2]}T08:14:30`,
      next: 2200,
      base: '500',
      check: '501',
      baseHeight: 1.63,
      keyed: ['28'],
      setting: true,
      note: 'Base on 500. The north-east corner of section 13 is held 26.00 ft north of the 2 in. pipe F28, where the decree puts the corner of 1914. Then the post for the north quarter corner.',
    });
    const r = crew.rng;
    job.wait(r.uniform(200, 400));
    crew.check('F28');
    // The corner itself, in the road.
    job.wait(r.uniform(300, 500));
    const c5 = on({ n: rec('5').n + r.normal(0, 0.012), e: rec('5').e + r.normal(0, 0.012) });
    crew.shot('CALC', c5, {
      name: 'C5',
      kind: 'stake',
      design: place('5'),
      attrs: { Corner: 'Section corner', 'Corner ID': 'NE cor. sec. 13', Why: 'Witness set instead' },
      note: 'Falls in the traveled way of Hihn Hammond Road, a 12 ft dirt road in a cut through what was the ridge top. Nothing set at the corner.',
    });
    // The road through the cut, to show where the corner falls in it.
    {
      const way = site.ways((t) => t.name === 'Hihn Hammond Road').map((w) => w.pts).sort((a, b) => Math.abs(project(a, rec('5')).o) - Math.abs(project(b, rec('5')).o))[0];
      const at = project(way, rec('5'));
      const a = along(way, at.s);
      // The map of roads is good to a few meters: the road is where the corner says it is.
      const shift = { n: rec('5').n - a.p.n + 0.5 * Math.sin((a.az * Math.PI) / 180), e: rec('5').e - a.p.e - 0.5 * Math.cos((a.az * Math.PI) / 180) };
      const road = part(way, at.s - 48, at.s + 52).map((p) => ({ n: p.n + shift.n, e: p.e + shift.e }));
      const edge = (right: number, shotAt: string): LineWork => ({ code: 'DRD', line: offset(road, (s) => right + 0.15 * Math.sin(s / 11 + right)), z: ground, spacing: 14, fuzz: 0.1, sky: 0.3, attrs: { 'Shot at': shotAt, Material: 'Dirt', Use: 'Fire road' } });
      crew.survey([edge(-1.85, 'Left edge'), edge(1.8, 'Right edge')], [], { pickUp: 25 });
    }
    // A witness corner clear of the road, and a nail in the fir beside it.
    {
      const m = mon('31');
      job.wait(r.uniform(m.look[0], m.look[1]));
      tied.set('31', crew.shot('SET', marks.get('S31')!, { name: 'S31', kind: 'observed', attrs: setAttrs(m), note: m.note, sky: m.sky }));
      job.wait(r.uniform(400, 700));
      tied.set('30', crew.shot('RFM', marks.get('S30')!, { name: 'S30', kind: 'observed', attrs: { Monument: 'Nail and washer', Size: '60d nail, aluminum washer', Marking: NO_LS, 'Corner ID': 'NE cor. sec. 13' }, note: 'Set in the 22 in. fir north of the road. Rod held against the nail.', sky: 0.45 }));
    }
    // Back to the truck, on to where the trail leaves the road, and in on foot with the post.
    job.wait(r.uniform(1600, 2000));
    crew.standAt(rel(761, 4719));
    job.wait(r.uniform(500, 700));
    crew.check('502');
    setAt(job, crew, '7');
    // Out to the truck and back to the base.
    job.wait(r.uniform(1500, 1900));
    crew.standAt(cp('501').mark);
    crew.check('501');
    crew.standAt(cp('500').mark);
    job.wait(420).endSurvey();
    book.add(setting[2], `${job.opts.name}.jxl`, job.toJxl());
  }

  // ============================================================ the office: the map and what was measured, and the map redrawn
  const fb = (az: number) => bearing(az);
  /** The map's positions that carry a monument or a corner, in the order the lists go. */
  const PLACES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32'];
  {
    const inv = (a: Grid, b: Grid) => ({ az: azimuth(a, b), d: dist(a, b) / FT });
    const rows = PLACES.filter((id) => tied.has(id)).map((id) => {
      const [r0, p] = [rec(id), tied.get(id)!];
      return `${nameOf(id).padEnd(5)} ${usft(r0.n, 2).padStart(11)} ${usft(r0.e, 2).padStart(11)}  ${usft(p.n, 2).padStart(11)} ${usft(p.e, 2).padStart(11)}  ${usft(p.n - r0.n, 2).padStart(6)} ${usft(p.e - r0.e, 2).padStart(6)} ${usft(dist(p, r0), 2).padStart(6)}  ${id === '30' ? 'Nail and washer in the fir, NE cor. sec. 13' : mon(id).what}`;
    });
    // Lines the map gives a bearing and a distance for, between monuments that were measured.
    const COURSES: [string, string, number, number][] = [
      ['2', '1', B('N', 88, 58, 21, 'W'), 2683.78],
      ['2', '3', S13, 700.52],
      ['3', '26', S13, 450.33],
      ['26', '15', S13, 89.63],
      ['2', '4', S13, 2480.95],
      ['7', '2', CL13, 5412.39],
      ['21', '2', CL13, 957.83],
      ['21', '20', B('N', 88, 12, 23, 'W'), 1326.82],
      ['1', '9', B('N', 3, 27, 25, 'W'), 5594.72],
      ['4', '6', B('N', 5, 14, 8, 'W'), 5302.54],
      ['4', '28', E13, 5183.79],
      ['2', '27', CL24, 212.04],
      ['2', '10', CL24, 5117.5],
      ['10', '11', B('N', 47, 8, 52, 'E'), 1826.65],
      ['11', '12', B('N', 45, 42, 2, 'E'), 1822.04],
      ['12', '13', B('S', 0, 6, 12, 'W'), 330.57],
      ['22', '16', N400, 117],
      ['16', '18', N400, 385.67],
      ['18', '17', N400, 64.35],
      ['17', '19', N400, 432.73],
      ['3', '25', L316, 288.99],
      ['3', '16', L316, 943.43],
      ['25', '24', B('N', 66, 6, 0, 'W'), 39.06],
      ['24', '23', B('N', 61, 29, 28, 'W'), 87.98],
      ['23', '22', B('N', 2, 11, 37, 'E'), 599.36],
      ['26', '17', L316, 932.7],
      ['27', '3', B('N', 73, 21, 20, 'E'), 738.7],
    ];
    const courses = COURSES.map(([a, b, az, feet]) => {
      const m = inv(tied.get(a)!, tied.get(b)!);
      const turn = ((m.az - az + 540) % 360) - 180;
      return `${nameOf(a).padEnd(4)} to ${nameOf(b).padEnd(4)}  ${fb(az).padEnd(15)} ${feet.toFixed(2).padStart(8)}   ${fb(m.az).padEnd(15)} ${m.d.toFixed(2).padStart(8)}   ${`${turn < 0 ? '-' : '+'}${Math.abs(turn * 3600).toFixed(0)}"`.padStart(6)} ${(m.d - feet).toFixed(2).padStart(6)}`;
    });
    const mound = dist(tied.get('M7')!, tied.get('7')!) / FT;
    const text = [
      `RECORD OF SURVEY ${MAP.toUpperCase()} AND WHAT THE SIMULATED CREW MEASURED`,
      SIMULATED,
      '',
      'California Coordinate System of 1983, zone 3, epoch 2017.50. US survey feet, grid.',
      'Map positions are worked out from the bearings and distances on the map, starting',
      'at its coordinate for the pipe at (3). Measured positions are single RTK',
      'occupations of three minutes on what was found (F), the shot stored on the',
      'finished monument for what was set (S), or total station ties (S2 and S27).',
      '',
      'A real map comes out of its own survey\'s measurements. Here the map came first',
      'and the measurements were made up around it, so the two differ by what a',
      'measurement is off by, and by nothing else.',
      '',
      'MONUMENTS',
      'Point       Map N       Map E   Measured N  Measured E      dN     dE   Dist  What',
      ...rows,
      '',
      'LINES BETWEEN MONUMENTS',
      'From    To     Map bearing     distance   Measured bearing distance   Differ by',
      ...courses,
      '',
      'F4 to F28 is the map\'s 5209.79 ft from (4) to the corner (5), less the 26.00 ft',
      'it holds from the 2 in. pipe to the corner.',
      '',
      `ELEVATION AT (3): the map gives 664.37 ft, NAVD 88. Measured ${usft(tied.get('3')!.z, 2)} ft.`,
      '',
      `THE NORTH QUARTER CORNER: S7, midway between the section corners, is ${mound.toFixed(2)} ft from`,
      'the middle of the old mound of rock F7, and inside it.',
      '',
      'NOTHING SET: at the corners (5) and (8). C5 is the place of (5) as staked, in the',
      'road. X8 is where the post of 1914 was searched for at (8). X2 is where the brass',
      'cap was searched for at (2) on 3/11, before S2 was set there on 4/13.',
      '(14) on the map, the quarter corner between sections 23 and 24, is not part of',
      'this simulation.',
      '',
    ].join('\r\n');
    book.add(WRITTEN, 'BB MEASURED AND 136M19.txt', text);
  }
  {
    // What the map shows at each place, for reading beside the points.
    const lines = [
      `WHAT RECORD OF SURVEY ${MAP.toUpperCase()}, SANTA CRUZ COUNTY, SHOWS AT EACH PLACE`,
      SIMULATED,
      '',
      wrap(`The map is real: ${COUNTY_COPY}`, ''),
      wrap('The positions are worked out from its bearings and distances, starting at its coordinate for the pipe at (3). California Coordinate System of 1983, zone 3, epoch 2017.50, US survey feet, grid. Numbers 1 to 19 are the map\'s own circled numbers. Numbers 20 to 32 are ours, for what the map shows without a number. Each place is listed under the point the simulated crew stored there. What follows is our reading of the map, in our words.', ''),
      '',
    ];
    const says = new Map<string, string>([
      ['5', 'NE cor. sec. 13, the corner of 1914. Re-established 26.00 ft north of the found 2 in. pipe (F28). The corner falls in Hihn Hammond Road, a 12 ft dirt road in a cut through what was the ridge top. Nothing set at the corner. Center of a 16 in. stump hole (14 in. pine per 38 M 25) bears N 12°15\' E 20.2 ft from the pipe. Bearing trees not located.'],
      ['8', 'NW cor. sec. 13. Searched for the post of 1914: not found. Position re-established per 34 M 22, holding its angle of 85°01\'10" and distance of 723.86 ft from (9), and accepted by the decree. Nothing set.'],
      ['30', 'Set 60d nail and aluminum washer in a 22 in. fir, N 13°31\'46" E 29.39 ft from the corner (5).'],
    ]);
    for (const id of PLACES) {
      const m = MONUMENTS.find((x) => x.id === id);
      lines.push(`${nameOf(id).padEnd(4)} ${Number(id) <= 19 ? `(${id})`.padEnd(5) : '     '} N ${usft(rec(id).n, 2)}   E ${usft(rec(id).e, 2)}`, wrap(m ? `${m.what}. ${m.says}` : says.get(id)!, '    '), '');
    }
    book.add(WRITTEN, '136M19 WHAT THE MAP SHOWS.txt', lines.join('\n').replace(/\n/g, '\r\n'));
    const scan = await cachedBytes(COUNTY_COPY, 'pdf', undefined, (bytes) => {
      if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error("The county's copy of the map is not a PDF");
    });
    book.add(RECORDED, SCAN, scan);
  }
  {
    const xy = (p: Grid): Xy => [p.e / FT, p.n / FT];
    const dxf = new Dxf().layer('SECTION', 7).layer('SECTION-CL', 7, 'CENTER').layer('NOT-ACCEPTED', 8, 'DASHED').layer('PARCEL', 3).layer('MON-FOUND', 1).layer('MON-SET', 5).layer('TEXT', 7).layer('TEXT-SMALL', 7).layer('NOTE', 2);
    const label = (layer: string, a: Grid, b: Grid, text: string, heightFt: number, above = 1) => {
      const az = azimuth(a, b);
      const rot = az <= 180 ? 90 - az : 270 - az;
      const m = { n: (a.n + b.n) / 2, e: (a.e + b.e) / 2 };
      const up = above * heightFt * 0.9 * FT;
      dxf.text(layer, xy({ n: m.n + up * Math.cos(rot * (Math.PI / 180)), e: m.e - up * Math.sin(rot * (Math.PI / 180)) }), heightFt, text, rot, 1);
    };
    const course = (layer: string, a: string, b: string, az: number, feet: number, small = false, above = 1) => {
      dxf.line(layer, xy(rec(a)), xy(rec(b)));
      label(small ? 'TEXT-SMALL' : 'TEXT', rec(a), rec(b), `${fb(az)}  ${feet.toFixed(2)}'`, small ? 7 : 36, above);
    };
    // Sheet 1: the section, its center lines, and the lines the map does not accept.
    course('SECTION', '2', '4', S13, 2480.95, false, -1.3);
    course('SECTION', '2', '1', B('N', 88, 58, 21, 'W'), 2683.78);
    course('SECTION', '4', '5', E13, 5209.79);
    course('SECTION', '5', '8', N13, 5036.83);
    course('SECTION', '8', '1', B('S', 3, 58, 12, 'W'), 5578.67);
    course('SECTION-CL', '7', '2', CL13, 5412.39);
    course('SECTION-CL', 'W4', 'E4', B('S', 87, 24, 55, 'E'), 5097.37);
    course('NOT-ACCEPTED', '9', '8', B('S', 88, 28, 35, 'E'), 723.83);
    course('NOT-ACCEPTED', '1', '9', B('N', 3, 27, 25, 'W'), 5594.72, false, -1.3);
    course('NOT-ACCEPTED', '4', '6', B('N', 5, 14, 8, 'W'), 5302.54, false, -1.3);
    course('SECTION-CL', '2', '10', CL24, 5117.5);
    course('PARCEL', '10', '11', B('N', 47, 8, 52, 'E'), 1826.65);
    course('PARCEL', '11', '12', B('N', 45, 42, 2, 'E'), 1822.04);
    course('SECTION', '12', '13', B('S', 0, 6, 12, 'W'), 330.57, true);
    // Sheet 2: the south half.
    course('PARCEL', '21', '20', B('N', 88, 12, 23, 'W'), 1326.82, true);
    course('PARCEL', 'W16', '20', B('N', 3, 7, 25, 'E'), 976, true);
    course('PARCEL', '22', '16', N400, 117, true);
    course('PARCEL', '16', '18', N400, 385.67, true);
    course('PARCEL', '18', '17', N400, 64.35, true);
    course('PARCEL', '17', '19', N400, 432.73, true);
    course('PARCEL', '19', 'X8', N400, 101.14, true);
    course('PARCEL', '3', '16', L316, 943.43, true);
    course('PARCEL', '25', '24', B('N', 66, 6, 0, 'W'), 39.06, true);
    course('PARCEL', '24', '23', B('N', 61, 29, 28, 'W'), 87.98, true);
    course('PARCEL', '23', '22', B('N', 2, 11, 37, 'E'), 599.36, true);
    course('PARCEL', '26', '17', L316, 932.7, true, -1.3);
    course('PARCEL', '27', '3', B('N', 73, 21, 20, 'E'), 738.7, true);
    course('PARCEL', 'S8', 'X8', E13, 920.18, true);
    dxf.line('PARCEL', xy(rec('21')), xy(rec('22')));
    // Monuments: one ring for what is found, two for what is to be set, a cross where nothing is set.
    const numbered = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '15', '16', '17', '18', '19']);
    const big = new Set(['1', '2', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13']);
    for (const id of PLACES) {
      const p = rec(id);
      const [x, y] = xy(p);
      const size = big.has(id) ? 12 : 3;
      if (id === '5' || id === '8') dxf.line('TEXT', [x - size, y], [x + size, y]).line('TEXT', [x, y - size], [x, y + size]);
      else if (id === '30' || mon(id).set) dxf.circle('MON-SET', [x, y], size).circle('MON-SET', [x, y], size * 0.55);
      else dxf.circle('MON-FOUND', [x, y], size);
      dxf.text(big.has(id) ? 'TEXT' : 'TEXT-SMALL', [x + size * 1.4, y + size * 0.8], big.has(id) ? 16 : 4.5, numbered.has(id) ? `(${id}) ${nameOf(id)}` : nameOf(id));
    }
    for (const id of ['W4', 'E4', 'C', 'C24', 'CS16']) dxf.line('TEXT', [rec(id).e / FT - 14, rec(id).n / FT], [rec(id).e / FT + 14, rec(id).n / FT]).line('TEXT', [rec(id).e / FT, rec(id).n / FT - 14], [rec(id).e / FT, rec(id).n / FT + 14]);
    dxf.text('TEXT', [rec('C').e / FT - 1300, rec('C').n / FT + 1200], 120, 'SEC. 13', 0, 1).text('TEXT', [rec('C24').e / FT + 1300, rec('C24').n / FT + 900], 120, 'SEC. 24', 0, 1);
    const notes = [
      `REDRAWN FROM RECORD OF SURVEY ${MAP.toUpperCase()}, SANTA CRUZ COUNTY RECORDS, FOR THIS SIMULATION. NOT THE RECORDED MAP.`,
      'PART OF THE BOUNDARY OF BIG BASIN REDWOODS STATE PARK IN SECS. 13 AND 24, T. 9 S., R. 4 W., M.D.M.',
      'BEARINGS AND DISTANCES ARE THE MAP\'S: GRID, CALIFORNIA COORDINATE SYSTEM OF 1983, ZONE 3, EPOCH 2017.50, U.S. SURVEY FEET.',
      'THE MAP GIVES A COMBINED FACTOR OF 0.9999578354 AT (3). DIVIDE A GRID DISTANCE BY IT FOR GROUND.',
      'POSITIONS ARE WORKED OUT FROM THE MAP\'S FIGURES, STARTING AT ITS COORDINATE FOR THE PIPE AT (3).',
      'ONE RING: FOUND. TWO RINGS: SET IN 2022. CROSS: A CORNER WHERE NOTHING IS SET. DASHED: LINES AND BRASS CAPS THE MAP DOES NOT ACCEPT.',
      'F, S, C AND X NUMBERS ARE THE POINTS OF THE SIMULATED JOB: FOUND, SET, A CORNER WITH NOTHING SET, SEARCHED FOR AND NOT FOUND. NUMBERS IN ( ) ARE THE MAP\'S.',
      SIMULATED.toUpperCase(),
    ];
    const at = { e: rec('9').e / FT, n: rec('10').n / FT - 300 };
    for (const [i, text] of notes.entries()) dxf.text('NOTE', [at.e, at.n - i * 64], 36, text);
    // Drawn in the office between the search and the setting: the crew stakes from it.
    book.add(DRAWN, DRAWING_FILE, dxf.toString());
  }
  return book;
}
