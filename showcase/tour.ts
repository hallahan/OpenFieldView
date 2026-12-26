// The guided tour (/tour on the site): what OpenFieldView does, one thing at
// a stop, each in a showcase book opened at the place it is about. The seeder
// files each stop with its book's showcase details, and the site puts them in
// order by `n` (src/tourstops.ts). `link` is what the book's address asks for
// (src/pagelink.ts and ?point=, ?since=, ?plan=1), `day` the day it opens on
// where that isn't the latest, `mark` the control to put
// a ring round (src/tourcard.ts), `topic` what the home page links to it for.

import type { TourStop } from '../src/api.ts';

export const TOUR: ({ book: string } & TourStop)[] = [
  {
    n: 1,
    book: 'ca-scott-creek-bridge',
    title: 'This is a field book',
    text: 'One job, at one web address. Under Files is what the crew sent in, day by day: two total station jobs, two GNSS jobs, control. Everything in them is on the map, and the lines are joined up from the codes the crew typed as they went.',
    try: 'Use the day list at the top to step back to October 6, when there was only control.',
    mark: 'days',
  },
  {
    n: 2,
    book: 'nv-deeth-interchange',
    title: 'Tap a point for all there is about it',
    text: 'This is the face of a guardrail beside Interstate 80. The panel has its coordinates, how it was measured, which setup saw it, and what the crew noted: here the kind of rail, and its height above the pavement, taped at the post.',
    try: 'Tap another orange point along the rail, or the ground between the lanes.',
    link: 'point=8120&basemap=satellite',
    topic: 'trimble',
  },
  {
    n: 3,
    book: 'me-stetson-town-forest',
    title: 'What came in since yesterday',
    text: 'A crew is running a traverse round a town forest in Maine. This is November 18, and what came in since the 17th has a ring round it: the office sees how far they got without asking.',
    try: 'Under Files, pick November 16 instead: the rings go back over the day before.',
    day: '2026-11-18',
    link: 'since=2026-11-17',
    mark: 'changes',
  },
  {
    n: 4,
    book: 'nv-shadscale-bench',
    title: 'Stakes, with their cuts and fills',
    text: 'A hub set for the curb of a new street. It has the station and offset it was staked to, the cut or fill written on the lath, and how far the hub is from where the design has it.',
    try: 'Tap the hubs along the street one by one, and read the grade climb.',
    link: 'point=5005&at=40.934057,-117.744169,19.4&basemap=satellite',
  },
  {
    n: 5,
    book: 'ak-kings-river-pit',
    title: 'Can you trust the control?',
    text: 'At a gravel pit in Alaska the crew fitted GNSS to an old local grid. The Calibration tab has what each control point misses by, the turn and scale that came out, and every check they made afterwards.',
    try: 'Under Point pairs, tap a row to go to that control point.',
    day: '2026-09-15',
    link: 'show=calibration',
    mark: 'calibration',
  },
  {
    n: 6,
    book: 'ca-errett-circle-tract',
    title: 'The map, over the ground it is of',
    text: 'A recorded tract map in Santa Cruz, redrawn from its own bearings and distances and laid on the aerial photo, with the pipes set at its corners. Drawings keep their layers.',
    try: 'Open Layers and switch parts of the drawing off and on.',
    link: 'at=36.9595,-122.03825,18.3&basemap=satellite',
    mark: 'layers',
  },
  {
    n: 7,
    book: 'ca-sr198-widening',
    title: 'A Civil 3D drawing, as it is',
    text: "This is the designer's own Civil 3D file, opened with no Autodesk software. The contours are its surface, the stations are its alignment's labels, and its COGO points are in the list with the crew's. This is one of them, on the right of way.",
    try: 'Open Layers, and switch the surface or the alignment off and on.',
    link: 'point=9005&at=36.18492,-120.7024,18.4',
    mark: 'layers',
    topic: 'civil3d',
  },
  {
    n: 8,
    book: 'ak-hourglass-lake-lots',
    title: 'A Carlson raw file, worked out',
    text: 'These lots on a lake were found again with SurvCE. The site reads the raw file itself and works each shot out from the setup, the rod and the angles in it. This one is a post of 1963.',
    try: 'Tap 303 and 304 beside it: what is left of its two bearing trees.',
    link: 'point=202',
    topic: 'carlson',
  },
  {
    n: 9,
    book: 'nv-ten-mile-crossing',
    title: 'Tilt it',
    text: 'A bridge for deer and elk over a highway in Nevada, surveyed for a drone flight. The land is in 3D from public elevation data, and the points stand on it.',
    try: 'Drag with the right button, or with two fingers, to look at it from the other side.',
    link: 'at=41.20765,-114.851,17,62,35&basemap=satellite',
    mark: '3d',
  },
  {
    n: 10,
    book: 'nv-sparks-transit-alta',
    title: 'A plan to print, or to take into CAD',
    text: "Draft a plan puts the job on a sheet at an engineer's scale, in its own coordinates, as a PDF, a DXF or a DWG. This one is a land title survey of a bus station.",
    try: 'Pick another sheet or scale, and see the sheet change.',
    link: 'plan=1',
    mark: 'plan',
  },
  {
    n: 11,
    book: 'me-gordons-wharf',
    title: 'Send one link',
    text: 'Share has the link and a code to scan from a phone. Whoever has it sees all of this: the crew, the office, the client. An AI assistant can open it too, and answer questions about what was measured.',
    try: 'Press Share.',
    mark: 'share',
  },
];
