// What the map shows when a job or a field book opens, and what a plan of it is
// framed on: the work, not all the control it was measured from, which can be
// spread over a county.

import type { JxlPoint } from './jxl';

type Box = [west: number, south: number, east: number, north: number];

/** Sizes are in degrees of latitude; this is about 100 m. */
const SMALLEST = 0.001;
/** Share of the measured points on each side that can be off on their own: a test shot at the yard, a bust. */
const STRAGGLERS = 0.05;
/** A file with nothing measured in it is in the picture unless it would make the picture this many times bigger. */
const MOST_STRETCH = 2;

const lat = (p: JxlPoint) => p.coords.mapLat!;
const lon = (p: JxlPoint) => p.coords.mapLon!;

function boxOf(points: JxlPoint[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    box[0] = Math.min(box[0], lon(p));
    box[1] = Math.min(box[1], lat(p));
    box[2] = Math.max(box[2], lon(p));
    box[3] = Math.max(box[3], lat(p));
  }
  return box;
}

const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** The longer side of a box. */
const sizeOf = ([w, s, e, n]: Box) => Math.max((e - w) * Math.cos((((s + n) / 2) * Math.PI) / 180), n - s, SMALLEST);

/**
 * The items without the few that lie far from all the others: past the middle
 * of them by more than its own size. `at` gives a place on a plane, and
 * `smallest` is about 100 m on it.
 */
export function withoutStrays<T>(items: T[], at: (item: T) => [x: number, y: number], smallest: number): T[] {
  const cut = Math.floor(items.length * STRAGGLERS);
  if (!cut) return items;
  const places = items.map(at);
  const middle = (i: 0 | 1): [number, number] => {
    const values = places.map((p) => p[i]).sort((a, b) => a - b);
    return [values[cut], values[values.length - 1 - cut]];
  };
  const [x0, x1] = middle(0);
  const [y0, y1] = middle(1);
  const near = Math.max(x1 - x0, y1 - y0, smallest);
  return items.filter((_, i) => places[i][0] >= x0 - near && places[i][0] <= x1 + near && places[i][1] >= y0 - near && places[i][1] <= y1 + near);
}

/**
 * The points to frame, given each open file's points: what was measured, less
 * a few stray shots far from the rest. A file with nothing measured in it, a
 * points file or an office project, is framed whole when nothing else is
 * open; beside measured work, only if it doesn't push that into a corner.
 */
export function pointsToFrame(files: JxlPoint[][]): JxlPoint[] {
  const measured: JxlPoint[] = [];
  const rest: JxlPoint[][] = [];
  for (const file of files) {
    const located = file.filter((p) => p.coords.mapLat !== undefined && p.coords.mapLon !== undefined);
    const shots = located.filter((p) => p.type !== 'Keyed in' && !p.deleted);
    if (shots.length) measured.push(...shots);
    else if (located.length) rest.push(located);
  }
  if (!measured.length) return rest.flat();
  // East to west in degrees of latitude too, so distances compare.
  const across = Math.cos((lat(measured[0]) * Math.PI) / 180);
  const work = withoutStrays(measured, (p) => [lon(p) * across, lat(p)], SMALLEST);
  const box = boxOf(work);
  return [...work, ...rest.filter((file) => sizeOf(join(box, boxOf(file))) <= sizeOf(box) * MOST_STRETCH).flat()];
}
