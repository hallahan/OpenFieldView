// OpenFeatureLibrary's point symbols and line styles, drawn here from
// scratch with a few lines and arcs each. Symbols fit a box one unit wide,
// centered on the point. Line styles are in paper millimeters along the line
// (x) and across it (y, positive to the left of the direction of travel).

import type { LineStyleSrc, Prim, SymbolSrc } from './model.ts';

type Pt = [number, number];

const seg = (x1: number, y1: number, x2: number, y2: number): Prim => ({ kind: 'line', x1, y1, x2, y2 });
const arc = (x: number, y: number, radius: number, start: number, delta: number): Prim => ({ kind: 'arc', x, y, radius, start, delta });
const ring = (radius: number, x = 0, y = 0): Prim => arc(x, y, radius, 0, 360);

/** Straight lines through the points, joined back to the start when closed. */
function path(points: Pt[], closed = false): Prim[] {
  const out: Prim[] = [];
  for (let i = 1; i < points.length; i++) out.push(seg(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]));
  if (closed && points.length > 2) out.push(seg(points[points.length - 1][0], points[points.length - 1][1], points[0][0], points[0][1]));
  return out;
}

const plus = (r: number, x = 0, y = 0): Prim[] => [seg(x - r, y, x + r, y), seg(x, y - r, x, y + r)];
const saltire = (r: number, x = 0, y = 0): Prim[] => [seg(x - r, y - r, x + r, y + r), seg(x - r, y + r, x + r, y - r)];
const box = (w: number, h: number, x = 0, y = 0): Prim[] =>
  path(
    [
      [x - w / 2, y - h / 2],
      [x + w / 2, y - h / 2],
      [x + w / 2, y + h / 2],
      [x - w / 2, y + h / 2],
    ],
    true,
  );
const square = (r: number, x = 0, y = 0): Prim[] => box(2 * r, 2 * r, x, y);

/** A regular shape with `sides` corners, the first at `turn` degrees. */
function shape(sides: number, r: number, turn = 90, x = 0, y = 0): Prim[] {
  const points: Pt[] = [];
  for (let i = 0; i < sides; i++) {
    const a = ((turn + (360 * i) / sides) * Math.PI) / 180;
    points.push([round(x + r * Math.cos(a)), round(y + r * Math.sin(a))]);
  }
  return path(points, true);
}
const triangle = (r: number, x = 0, y = 0): Prim[] => shape(3, r, 90, x, y);
const triangleDown = (r: number, x = 0, y = 0): Prim[] => shape(3, r, 270, x, y);
const diamond = (r: number, x = 0, y = 0): Prim[] => shape(4, r, 90, x, y);

/** Rings inside one another, which read as a filled dot at symbol size. */
const solid = (r: number, x = 0, y = 0): Prim[] => [ring(r, x, y), ring(r * 0.62, x, y), ring(r * 0.25, x, y)];

/**
 * How wide one letter is, as a share of the text height. Trimble draws text
 * from its lower left corner, in a cell as tall as the height given.
 */
export const TEXT_ADVANCE = 0.89;

/** A letter or two, centered on the point. */
function letters(text: string, height = 0.5, x = 0, y = 0): Prim {
  return { kind: 'text', x: round(x - (TEXT_ADVANCE / 2) * height * text.length), y: round(y - 0.5 * height), height, text };
}

/** Short strokes from one radius out to another, evenly around the point. */
function rays(count: number, from: number, to: number, turn = 0, x = 0, y = 0): Prim[] {
  const out: Prim[] = [];
  for (let i = 0; i < count; i++) {
    const a = ((turn + (360 * i) / count) * Math.PI) / 180;
    out.push(seg(round(x + from * Math.cos(a)), round(y + from * Math.sin(a)), round(x + to * Math.cos(a)), round(y + to * Math.sin(a))));
  }
  return out;
}

/** A ring of bumps, like the outline of a tree seen from above. */
function scallops(count: number, r: number, bump: number): Prim[] {
  const out: Prim[] = [];
  for (let i = 0; i < count; i++) {
    const a = (360 * i) / count;
    const rad = (a * Math.PI) / 180;
    out.push(arc(round(r * Math.cos(rad)), round(r * Math.sin(rad)), bump, round(a - 100), 200));
  }
  return out;
}

/** An arrow from one point to another, with a head at the far end. */
function arrow(x1: number, y1: number, x2: number, y2: number, head = 0.18): Prim[] {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const wing = (turn: number): Prim => seg(x2, y2, round(x2 - head * Math.cos(a + turn)), round(y2 - head * Math.sin(a + turn)));
  return [seg(x1, y1, x2, y2), wing(0.5), wing(-0.5)];
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

const symbol = (name: string, ...prims: (Prim | Prim[])[]): SymbolSrc => ({ name, prims: prims.flat() });

export const SYMBOLS: SymbolSrc[] = [
  // Control
  symbol('Control point', triangle(0.5), ring(0.09)),
  symbol('Benchmark', square(0.42), ring(0.24), ring(0.07)),
  symbol('Temporary benchmark', square(0.42), plus(0.42)),
  symbol('Traverse point', triangle(0.5), triangle(0.2)),
  symbol('Ground target', ring(0.44), plus(0.5), ring(0.16)),
  symbol('Check shot', diamond(0.46), ring(0.09)),
  symbol('Scan target', square(0.44), saltire(0.44)),
  symbol('Azimuth mark', ring(0.22, 0, -0.26), arrow(0, -0.04, 0, 0.5)),
  symbol('Turning point', ring(0.28), seg(-0.5, 0, 0.5, 0)),

  // Boundary
  symbol('Found monument', ring(0.5), ring(0.13)),
  symbol('Set monument', solid(0.5)),
  symbol('Searched not found', ring(0.5), saltire(0.3)),
  symbol('Calculated position', arc(0, 0, 0.48, 20, 50), arc(0, 0, 0.48, 110, 50), arc(0, 0, 0.48, 200, 50), arc(0, 0, 0.48, 290, 50), plus(0.16)),
  symbol('Bearing tree', scallops(6, 0.3, 0.17), seg(0, 0, 0.5, 0.5), seg(0.32, 0.5, 0.5, 0.5), seg(0.5, 0.32, 0.5, 0.5)),
  symbol('Corner accessory', triangle(0.46), ring(0.08, 0, -0.04)),
  symbol('Reference monument', ring(0.5), ring(0.32), plus(0.12)),
  symbol('Tie point', plus(0.5), ring(0.2)),
  symbol('Line tree', scallops(6, 0.26, 0.15), seg(-0.5, 0, 0.5, 0)),
  symbol('Boundary post', seg(0, -0.5, 0, 0.12), box(0.56, 0.36, 0, 0.3)),
  symbol('Line call', seg(-0.5, -0.2, 0.5, -0.2), seg(0, -0.2, 0, 0.34), ring(0.1, 0, 0.44)),
  symbol('Encroachment', triangle(0.5), seg(0, 0.18, 0, -0.06), ring(0.035, 0, -0.16)),
  symbol('Access point', arrow(0, -0.5, 0, 0.36, 0.26), seg(-0.4, 0.5, 0.4, 0.5)),
  symbol('Recent work', diamond(0.48), plus(0.2)),

  // Terrain
  symbol('Spot shot', plus(0.26)),
  symbol('Concrete shot', plus(0.26), triangle(0.12, 0.2, 0.2)),
  symbol('High point', triangle(0.36), seg(-0.5, -0.3, 0.5, -0.3)),
  symbol('Low point', triangleDown(0.36), seg(-0.5, 0.3, 0.5, 0.3)),
  symbol(
    'Boulder',
    path(
      [
        [-0.46, -0.1],
        [-0.28, 0.3],
        [0.1, 0.42],
        [0.44, 0.16],
        [0.4, -0.26],
        [0.02, -0.4],
        [-0.3, -0.34],
      ],
      true,
    ),
  ),

  // Roadway
  symbol('Sign', seg(0, -0.5, 0, 0.04), diamond(0.24, 0, 0.26)),
  symbol('Signal pole', ring(0.2, -0.26, 0), seg(-0.06, 0, 0.3, 0), box(0.2, 0.5, 0.4, 0)),
  symbol('Light pole', ring(0.17), rays(8, 0.27, 0.5)),
  symbol('Pull box', box(0.9, 0.6), seg(-0.45, -0.3, 0.45, 0.3)),
  symbol('Cabinet', box(0.9, 0.56), seg(0, -0.28, 0, 0.28), ring(0.04, -0.1, 0), ring(0.04, 0.1, 0)),
  symbol('Camera', box(0.56, 0.36, -0.14, 0), path([[0.14, 0], [0.48, 0.2], [0.48, -0.2]], true)),
  symbol('Delineator', seg(0, -0.5, 0, 0.2), ring(0.15, 0, 0.35)),
  symbol('Route marker', seg(0, -0.5, 0, 0.06), box(0.36, 0.44, 0, 0.28)),
  symbol('Guardrail end', path([[-0.42, 0.42], [-0.02, 0], [-0.42, -0.42]]), path([[0.02, 0.42], [0.42, 0], [0.02, -0.42]])),
  symbol('Pavement arrow', seg(0, -0.5, 0, 0.14), path([[-0.24, 0.14], [0, 0.5], [0.24, 0.14]], true)),
  symbol('Pavement marker', square(0.2), square(0.08)),
  symbol('Parking count', ring(0.5), letters('P', 0.6)),
  symbol('Rail switch', seg(-0.5, -0.12, 0.5, -0.12), seg(-0.2, -0.12, 0.5, 0.3), ring(0.07, -0.2, -0.12)),
  symbol('Crossing device', saltire(0.42), ring(0.13)),

  // Structures
  symbol('Column', square(0.42), square(0.2)),
  symbol('Pile', shape(6, 0.46, 0), ring(0.1)),
  symbol('Clearance', arrow(0, 0, 0, 0.5), arrow(0, 0, 0, -0.5), seg(-0.24, 0.5, 0.24, 0.5), seg(-0.24, -0.5, 0.24, -0.5)),
  symbol('Floor elevation', path([[-0.3, 0.5], [0.3, 0.5], [0, 0]], true), seg(-0.5, 0, 0.5, 0)),
  symbol('Roof point', path([[-0.5, -0.24], [0, 0.3], [0.5, -0.24]]), ring(0.07, 0, 0.3)),
  symbol('Door', seg(-0.38, -0.34, -0.38, 0.38), arc(-0.38, -0.34, 0.72, 0, 90), seg(-0.38, -0.34, 0.34, -0.34)),
  symbol('Tower', triangle(0.5), seg(0, 0.5, 0, -0.25), seg(-0.22, 0.12, 0.22, 0.12)),
  symbol('Mechanical unit', square(0.42), ring(0.26), plus(0.26)),
  symbol('Deck drain', square(0.3), ring(0.12)),
  symbol('Tank center', ring(0.5), ring(0.36), plus(0.14)),

  // Site
  symbol('Bollard', ring(0.26), ring(0.08)),
  symbol('Post', square(0.17)),
  symbol('Mailbox', seg(0, -0.5, 0, 0), box(0.64, 0.32, 0, 0.16)),
  symbol('Flagpole', ring(0.13, -0.2, -0.3), seg(-0.2, -0.17, -0.2, 0.5), path([[-0.2, 0.5], [0.4, 0.34], [-0.2, 0.16]])),
  symbol('Furnishing', box(0.92, 0.42), seg(-0.46, 0.08, 0.46, 0.08)),
  symbol('Fence post', square(0.2), saltire(0.2)),
  symbol('Grave', seg(-0.26, -0.44, -0.26, 0.16), arc(0, 0.16, 0.26, 0, 180), seg(0.26, 0.16, 0.26, -0.44), seg(-0.4, -0.44, 0.4, -0.44), plus(0.1, 0, 0.1)),
  symbol('Downspout', ring(0.2, 0, 0.26), arrow(0, 0.06, 0, -0.5)),
  symbol('Vehicle charger', box(0.48, 0.86), path([[0.08, 0.3], [-0.1, -0.02], [0.1, 0.02], [-0.08, -0.3]])),

  // Drainage
  symbol('Inlet', box(0.92, 0.56), seg(-0.23, -0.28, -0.23, 0.28), seg(0, -0.28, 0, 0.28), seg(0.23, -0.28, 0.23, 0.28)),
  symbol('Pipe invert', triangleDown(0.44), ring(0.08, 0, 0.06)),
  symbol('Culvert end', path([[0.34, 0.46], [-0.16, 0.46], [-0.16, -0.46], [0.34, -0.46]]), seg(-0.16, 0.16, -0.5, 0.16), seg(-0.16, -0.16, -0.5, -0.16)),
  symbol('Outfall', ring(0.24, -0.22, 0), arrow(0.02, 0, 0.5, 0, 0.2)),
  symbol('Riser', ring(0.44), square(0.2)),
  symbol('Treatment device', shape(8, 0.48, 22.5), ring(0.14)),
  symbol('Control gate', square(0.36), seg(0, -0.36, 0, 0.5), seg(-0.16, 0.5, 0.16, 0.5)),
  symbol('Pump', ring(0.46), path([[-0.16, 0.24], [0.28, 0], [-0.16, -0.24]], true)),
  symbol('Underdrain', ring(0.2), plus(0.38)),

  // Water
  symbol('Water level', path([[-0.3, 0.5], [0.3, 0.5], [0, 0.04]], true), seg(-0.44, 0.02, 0.44, 0.02), seg(-0.28, -0.18, 0.28, -0.18), seg(-0.12, -0.38, 0.12, -0.38)),
  symbol('High water mark', seg(-0.5, -0.16, 0.5, -0.16), path([[-0.22, -0.1], [0, 0.34], [0.22, -0.1]], true)),
  symbol('Bankfull', arc(0, -0.14, 0.4, 0, 180), seg(-0.5, -0.14, 0.5, -0.14), seg(0, -0.14, 0, 0.26)),
  symbol('Spring', ring(0.2, 0, 0.2), seg(-0.08, 0.02, -0.3, -0.46), seg(0, 0, 0, -0.5), seg(0.08, 0.02, 0.3, -0.46)),
  symbol('Habitat break', diamond(0.46), seg(-0.46, 0, 0.46, 0)),
  symbol('Section pin', ring(0.14), seg(-0.5, 0, -0.14, 0), seg(0.14, 0, 0.5, 0), seg(-0.5, -0.2, -0.5, 0.2), seg(0.5, -0.2, 0.5, 0.2)),
  symbol('Gauge', box(0.28, 1), seg(-0.14, 0.25, 0.04, 0.25), seg(-0.14, 0, 0.14, 0), seg(-0.14, -0.25, 0.04, -0.25)),
  symbol('Sounding', ring(0.12, 0, -0.36), seg(0, -0.24, 0, 0.5), seg(-0.2, 0.5, 0.2, 0.5)),
  symbol('Flag', seg(-0.2, -0.5, -0.2, 0.5), path([[-0.2, 0.5], [0.42, 0.32], [-0.2, 0.14]])),
  symbol('Data point', square(0.42), ring(0.22), plus(0.08)),
  symbol('Buoy', diamond(0.5), ring(0.16)),

  // Utilities
  symbol('Manhole', ring(0.5), ring(0.3)),
  symbol('Sewer manhole', ring(0.5), letters('S')),
  symbol('Storm manhole', ring(0.5), letters('D')),
  symbol('Electric manhole', ring(0.5), letters('E')),
  symbol('Communication manhole', ring(0.5), letters('C')),
  symbol('Cleanout', ring(0.3), ring(0.1)),
  symbol('Valve', path([[-0.5, 0.3], [-0.5, -0.3], [0.5, 0.3], [0.5, -0.3]], true)),
  symbol('Gas valve', ring(0.5), path([[-0.32, 0.2], [-0.32, -0.2], [0.32, 0.2], [0.32, -0.2]], true)),
  symbol('Irrigation valve', square(0.46), path([[-0.3, 0.18], [-0.3, -0.18], [0.3, 0.18], [0.3, -0.18]], true)),
  symbol('Water meter', square(0.42), letters('W')),
  symbol('Gas meter', square(0.42), letters('G')),
  symbol('Electric meter', square(0.42), letters('E')),
  symbol('Fire hydrant', ring(0.26), seg(-0.5, 0, -0.26, 0), seg(0.26, 0, 0.5, 0), seg(0, 0.26, 0, 0.5), seg(-0.5, -0.12, -0.5, 0.12), seg(0.5, -0.12, 0.5, 0.12), seg(-0.12, 0.5, 0.12, 0.5)),
  symbol('Fire connection', seg(0, -0.5, 0, 0), seg(0, 0, -0.3, 0.36), seg(0, 0, 0.3, 0.36), ring(0.1, -0.36, 0.42), ring(0.1, 0.36, 0.42)),
  symbol('Backflow preventer', seg(-0.5, 0, 0.5, 0), path([[-0.4, 0.22], [-0.08, 0], [-0.4, -0.22]], true), path([[0.4, 0.22], [0.08, 0], [0.4, -0.22]], true)),
  symbol('Hose bib', ring(0.15, -0.3, 0.1), seg(-0.15, 0.1, 0.36, 0.1), seg(0.36, 0.1, 0.36, -0.3)),
  symbol('Well', ring(0.28), ring(0.07), rays(4, 0.28, 0.5)),
  symbol('Utility pole', ring(0.24), seg(-0.5, 0, -0.24, 0), seg(0.24, 0, 0.5, 0)),
  symbol('Guy anchor', seg(-0.5, 0, 0.16, 0), path([[0.16, 0.26], [0.5, 0], [0.16, -0.26]], true)),
  symbol('Transformer', square(0.44), triangle(0.3, 0, -0.04)),
  symbol('Pedestal', square(0.3), plus(0.3)),
  symbol('Vault', box(0.92, 0.6), seg(-0.46, -0.3, 0.46, 0.3), seg(-0.46, 0.3, 0.46, -0.3)),
  symbol('Locate mark', seg(-0.5, 0, 0.5, 0), seg(-0.5, -0.2, -0.5, 0.2), seg(0.5, -0.2, 0.5, 0.2), ring(0.12)),
  symbol('Test hole', ring(0.5), ring(0.24), plus(0.5)),
  symbol('Marker post', seg(0, -0.5, 0, 0.1), triangle(0.26, 0, 0.26)),
  symbol('Vent', ring(0.42), letters('V')),
  symbol('Utility riser', ring(0.42), letters('R')),
  symbol('Septic tank', box(0.92, 0.5), ring(0.1, -0.22, 0), ring(0.1, 0.22, 0)),
  symbol('Interceptor', box(0.92, 0.5), seg(-0.15, -0.25, -0.15, 0.25), seg(0.15, -0.25, 0.15, 0.25)),
  symbol('Sprinkler', ring(0.09, 0, -0.3), arc(0, -0.3, 0.4, 30, 120), arc(0, -0.3, 0.7, 55, 70)),
  symbol('Test station', square(0.36), letters('T', 0.46)),
  symbol('Fuel feature', ring(0.42), letters('F')),
  symbol('Utility feature', ring(0.42), letters('U')),
  symbol('Wire height', seg(-0.5, 0.36, 0.5, 0.36), arrow(0, -0.5, 0, 0.36, 0.2), seg(-0.24, -0.5, 0.24, -0.5)),

  // Vegetation
  symbol('Broadleaf tree', scallops(8, 0.36, 0.16), plus(0.07)),
  symbol('Conifer tree', rays(4, 0.1, 0.5), rays(4, 0.1, 0.32, 45), ring(0.1)),
  symbol('Palm tree', rays(6, 0, 0.5, 30), arc(0.25, 0.433, 0.14, 150, 180), arc(-0.25, 0.433, 0.14, 210, 180), arc(-0.5, 0, 0.14, 270, 180), arc(-0.25, -0.433, 0.14, 330, 180), arc(0.25, -0.433, 0.14, 30, 180), arc(0.5, 0, 0.14, 90, 180)),
  symbol('Stump', ring(0.3), ring(0.12), rays(4, 0.3, 0.48, 45)),
  symbol('Shrub', scallops(5, 0.24, 0.17)),
  symbol('Ground cover', seg(0, -0.4, -0.34, 0.3), seg(0, -0.4, 0, 0.46), seg(0, -0.4, 0.34, 0.3), seg(-0.4, -0.4, 0.4, -0.4)),
  symbol('Rare plant', ring(0.48), seg(0, -0.3, -0.22, 0.2), seg(0, -0.3, 0, 0.3), seg(0, -0.3, 0.22, 0.2)),

  // Mining
  symbol('Drill hole', ring(0.26), plus(0.5), ring(0.07)),
  symbol('Blast hole', ring(0.2), ring(0.06)),
  symbol('Sample', triangleDown(0.48), plus(0.1, 0, 0.06)),
  symbol('Mine opening', path([[-0.5, 0.34], [-0.06, 0], [-0.5, -0.34]]), seg(-0.06, 0, 0.5, 0)),
  symbol('Claim post', square(0.18, 0, -0.3), seg(0, -0.12, 0, 0.5), path([[0, 0.5], [0.4, 0.38], [0, 0.26]])),
  symbol('Discovery monument', square(0.22, 0, -0.26), saltire(0.22, 0, -0.26), seg(0, -0.04, 0, 0.5), path([[0, 0.5], [0.4, 0.38], [0, 0.26]])),
  symbol('Underground station', ring(0.48), triangleDown(0.3)),
  symbol('Back shot', triangleDown(0.34), seg(-0.4, 0.34, 0.4, 0.34)),
  symbol('Strike and dip', seg(-0.5, 0, 0.5, 0), seg(0, 0, 0, -0.34)),
  symbol('Ground support', saltire(0.24), ring(0.34)),
  symbol('Underground feature', shape(6, 0.48, 90), plus(0.16)),

  // Environment and geotechnical
  symbol('Boring', ring(0.46), plus(0.46), seg(0.06, 0.4, 0.4, 0.06), seg(0.06, 0.22, 0.22, 0.06), seg(-0.06, -0.4, -0.4, -0.06), seg(-0.06, -0.22, -0.22, -0.06)),
  symbol('Monitoring well', square(0.46), ring(0.3), ring(0.1)),
  symbol('Piezometer', triangle(0.48), seg(0, 0.48, 0, -0.24)),
  symbol('Monitoring point', diamond(0.5), plus(0.24)),
  symbol('Photo point', box(0.86, 0.52, 0, -0.06), ring(0.16, 0, -0.06), box(0.26, 0.12, -0.22, 0.26)),
  symbol('Note', box(0.84, 0.64), seg(-0.26, 0.14, 0.26, 0.14), seg(-0.26, -0.02, 0.26, -0.02), seg(-0.26, -0.18, 0.06, -0.18)),
  symbol('Miscellaneous', plus(0.44), saltire(0.3)),
  symbol('Cultural resource', diamond(0.5), diamond(0.24)),
  symbol('Wildlife', ring(0.2, 0, -0.2), ring(0.09, -0.32, 0.12), ring(0.09, 0, 0.36), ring(0.09, 0.32, 0.12)),
  symbol('Hazard', triangle(0.5), seg(0, 0.2, 0, -0.04), ring(0.035, 0, -0.15)),
  symbol('Sensitive area', shape(8, 0.48, 22.5), seg(0, -0.26, -0.2, 0.2), seg(0, -0.26, 0, 0.28), seg(0, -0.26, 0.2, 0.2)),

  // Construction
  symbol('Stake', path([[-0.16, -0.08], [0.16, -0.08], [0, -0.5]], true), seg(0, -0.08, 0, 0.5), seg(-0.2, 0.5, 0.2, 0.5)),
  symbol('As-built shot', ring(0.44), letters('A')),
  symbol('Grade check', plus(0.3, 0, 0.1), seg(-0.44, -0.4, 0.44, -0.4)),
];

// ---------------------------------------------------------------- line styles

const dot = (x: number): [number, number] => [x, round(x + 0.2)];

function style(name: string, period: number, dashes: LineStyleSrc['dashes'], ...marks: (Prim | Prim[])[]): LineStyleSrc {
  return { name, period, dashes, marks: marks.flat() };
}

/** A dashed line with a letter or two in each gap, as utility lines are drawn. */
function lettered(name: string, text: string, dashes: [number, number][] = [[0, 4]]): LineStyleSrc {
  const height = 1;
  const from = dashes[dashes.length - 1][1] + 0.6;
  const period = round(from + TEXT_ADVANCE * height * text.length + 0.6);
  return style(name, period, dashes, { kind: 'text', x: from, y: -0.5 * height, height, text });
}

/** A wavy mark across the line, from x to x + 2. */
const wave = (x: number): Prim[] => [arc(x + 0.5, 0, 0.5, 180, -180), arc(x + 1.5, 0, 0.5, 180, 180)];
const tooth = (from: number, to: number, depth: number): Prim[] => path([[from, 0], [round((from + to) / 2), depth], [to, 0]]);

export const LINE_STYLES: LineStyleSrc[] = [
  style('Solid', 10000, 'solid'),

  // Plain patterns
  style('Dash', 4, [[0, 2.5]]),
  style('Short dash', 2, [[0, 1]]),
  style('Long dash', 8, [[0, 6]]),
  style('Dot', 1.4, [dot(0)]),
  style('Dash dot', 6, [[0, 3.6], dot(4.7)]),
  style('Dash two dot', 7.2, [[0, 3.6], dot(4.5), dot(5.9)]),

  // Boundaries
  style('Property line', 12, [[0, 6.6], [7.6, 8.8], [9.8, 11]]),
  style('Lot line', 9, [[0, 7.4]]),
  style('Tract boundary', 12, [[0, 7], dot(8.1), dot(9.4), dot(10.7)]),
  style('Right of way', 10, [[0, 6.4], [7.5, 9]]),
  style('Centerline', 12, [[0, 8], [9.4, 10.6]]),
  style('Easement', 3, [[0, 1.8]]),
  style('Setback', 3.2, [[0, 1.3], dot(2.15)]),
  style('Section line', 12.8, [[0, 8], dot(9.5), dot(11.1)]),
  style('Grant line', 14, [[0, 7], dot(8.1), [9.2, 11.4], dot(12.5)]),
  style('Meander line', 8, [[0, 4.6]], wave(5.3)),
  style('Jurisdiction line', 11, [[0, 5], [6, 7.2], dot(8.2), dot(9.6)]),
  style('Tie line', 1.2, [dot(0)]),
  style('Claim line', 9, [[0, 5.2]], saltire(0.5, 7.1, 0)),
  style('Occupation', 5, [[0, 2.2]], seg(3.6, -0.55, 3.6, 0.55)),
  style('Former bank', 6.4, [[0, 2.6]], arc(4.5, 0, 0.6, 0, 180)),
  style('Encroachment', 4, 'solid', tooth(1.4, 2.6, 0.9)),
  style('Limit', 8, [[0, 5.2]], seg(6.3, -0.6, 6.3, 0.6), seg(6.9, -0.6, 6.9, 0.6)),
  style('Sensitive area', 6.4, [[0, 3.6]], diamond(0.6, 5, 0)),

  // Terrain
  style('Top of slope', 4, 'solid', seg(1, 0, 1, -1.4), seg(3, 0, 3, -0.7)),
  style('Toe of slope', 4, [[0, 2.8]], seg(1.4, 0, 1.4, 0.55)),
  style('Ridge', 6.4, [[0, 4]], path([[4.7, -0.5], [5.2, 0.5], [5.7, -0.5]])),
  style('Valley', 6.4, [[0, 4]], path([[4.7, 0.5], [5.2, -0.5], [5.7, 0.5]])),
  style('Cliff', 1.4, 'solid', tooth(0.2, 1.2, -0.9)),
  style('Berm', 3, 'solid', arc(1.5, 0, 0.5, 0, 180)),
  style('Depression', 2, 'solid', seg(1, 0, 1, 0.8)),
  style('Rock edge', 3.2, [], path([[0, 0], [0.7, 0.6], [1.3, -0.1], [2, 0.5], [2.6, -0.5], [3.2, 0]])),
  style('Gully', 4.4, [[0, 2.2]], path([[2.8, 0.5], [3.3, -0.5], [3.8, 0.5]])),
  style('Surface limit', 6.4, [[0, 4.2]], square(0.38, 5.3, 0)),

  // Roadway and rail
  style('Concrete edge', 4, 'solid', triangle(0.3, 1.2, -0.5), seg(2.6, -0.3, 2.9, -0.3), seg(3.2, -0.62, 3.5, -0.62)),
  style('Concrete break', 4, [[0, 2.4]], triangle(0.3, 3.2, 0)),
  style('Stripe', 4.6, [[0, 3]]),
  style('Joint', 1, [dot(0)]),
  style('Rumble strip', 1, [], seg(0.5, -0.45, 0.5, 0.45)),
  style('Guardrail', 3, 'solid', ring(0.3, 1.5, -0.42)),
  style('Barrier', 4, 'solid', seg(0, 0.55, 4, 0.55), seg(2, 0, 2, 0.55)),
  style('Handrail', 4, 'solid', ring(0.26, 2, 0)),
  style('Crash cushion', 1.5, [], path([[0.1, 0.65], [0.9, 0], [0.1, -0.65]])),
  style('Cattle guard', 0.8, [], seg(0, 0.7, 0.8, 0.7), seg(0, -0.7, 0.8, -0.7), seg(0.4, -0.7, 0.4, 0.7)),
  style('Sign line', 5, 'solid', path([[2, 0], [2, 0.9], [3, 0.9], [3, 0]])),
  style('Track', 2, 'solid', seg(1, -0.6, 1, 0.6)),
  style('Rail', 1.6, 'solid', seg(0.8, 0, 0.8, 0.42)),
  style('Trail', 2.6, [[0, 1], dot(1.7)]),
  style('Steps', 0.8, 'solid', seg(0.4, 0, 0.4, 0.8)),

  // Structures
  style('Wall', 1.6, 'solid', seg(0, 0.6, 1.6, 0.6), seg(0.4, 0, 1, 0.6)),
  style('Building', 4, 'solid', seg(0, 0.36, 4, 0.36)),
  style('Solar array', 3, 'solid', square(0.42, 1.5, 0), seg(1.5, -0.42, 1.5, 0.42)),

  // Fences
  style('Fence', 5, 'solid', saltire(0.5, 2.5, 0)),
  style('Chain link fence', 5, 'solid', square(0.42, 2.5, 0)),
  style('Wire fence', 5, 'solid', seg(2.1, -0.5, 2.5, 0.5), seg(2.6, -0.5, 3, 0.5)),
  style('Wood fence', 5, 'solid', seg(2.3, -0.5, 2.3, 0.5), seg(2.7, -0.5, 2.7, 0.5)),
  style('Gate', 3, 'solid', path([[0.9, 0.7], [1.5, 0], [2.1, 0.7]])),
  style('Landscape edge', 3.2, [[0, 1.6]], arc(2.4, 0, 0.36, 0, 180)),

  // Drainage
  style('Flowline', 8, [[0, 5], [5.8, 7]], path([[6.1, 0.5], [7, 0], [6.1, -0.5]])),
  style('Culvert', 3.6, [], seg(0, 0.45, 2.4, 0.45), seg(0, -0.45, 2.4, -0.45)),
  style('Downdrain', 3, 'solid', path([[1, 0.5], [1.6, 0], [1, -0.5]])),
  style('Grate', 0.7, [], seg(0, 0.36, 0.7, 0.36), seg(0, -0.36, 0.7, -0.36), seg(0.35, -0.36, 0.35, 0.36)),
  style('Weir', 2, 'solid', path([[0.5, 0], [0.5, 0.6], [1.5, 0.6], [1.5, 0]])),
  style('Riprap', 3.1, [], arc(0.6, 0, 0.6, 0, 180), arc(1.7, 0, 0.45, 0, 180), arc(2.6, 0, 0.4, 0, 180)),
  style('Silt fence', 3, 'solid', seg(1.5, 0, 1.5, -0.6), seg(1.1, -0.6, 1.9, -0.6)),

  // Water
  style('Water edge', 9, [[0, 5], dot(5.9), dot(6.9), dot(7.9)]),
  style('Thalweg', 10, [[0, 6]], path([[6.9, 0.5], [7.7, 0], [6.9, -0.5]]), path([[8, 0.5], [8.8, 0], [8, -0.5]])),
  style('Top of bank', 3, 'solid', seg(1, 0, 1, -0.9), seg(1.5, 0, 1.5, -0.5)),
  style('High water', 6, [[0, 3]], tooth(4, 5, 0.8)),
  style('Tide line', 6.6, [dot(0.4), dot(1.4), dot(2.4)], wave(3.7)),
  style('Wetland', 7, [[0, 3.6]], seg(4.6, -0.15, 5.8, -0.15), seg(5.2, -0.15, 4.7, 0.7), seg(5.2, -0.15, 5.2, 0.9), seg(5.2, -0.15, 5.7, 0.7)),
  style('Log', 3, [], seg(0, 0.32, 3, 0.32), seg(0, -0.32, 3, -0.32), seg(1.5, -0.32, 1.5, 0.32)),
  style('Scarp', 3, 'solid', tooth(0.6, 1.9, -0.9), seg(1.25, 0, 1.25, -0.9)),
  style('Revetment', 2, 'solid', arc(1, 0, 0.5, 180, 180)),

  // Vegetation
  style('Dripline', 1.5, [], arc(0.75, 0, 0.75, 180, -180)),
  style('Tree line', 3.2, [], arc(1, 0, 1, 180, -180), arc(2.6, 0, 0.6, 180, -180)),
  style('Hedge', 2, [], arc(0.5, 0, 0.5, 180, -180), arc(1.5, 0, 0.5, 180, 180)),
  style('Vegetation edge', 4, [[0, 1.6]], arc(2.8, 0, 0.6, 180, -180)),

  // Underground utilities: a dash, then the utility's letter
  lettered('Electric line', 'E'),
  lettered('Gas line', 'G'),
  lettered('Communication line', 'C'),
  lettered('Fiber optic line', 'FO'),
  lettered('Water line', 'W'),
  lettered('Sewer line', 'S'),
  lettered('Force main', 'FM'),
  lettered('Reclaimed water line', 'RW'),
  lettered('Irrigation line', 'IR'),
  lettered('Heating line', 'H'),
  lettered('Fuel line', 'O'),
  lettered('Lighting line', 'SL'),
  lettered('Storm drain line', 'D'),
  lettered('Unknown utility line', '?'),
  // Overhead wires: two short dashes, then the letters
  lettered('Overhead electric', 'OE', [[0, 1.6], [2.4, 4]]),
  lettered('Overhead communication', 'OC', [[0, 1.6], [2.4, 4]]),
  style('Pipe', 4, [], seg(0, 0.32, 4, 0.32), seg(0, -0.32, 4, -0.32), seg(2, -0.32, 2, 0.32)),
  style('Leach line', 2.6, [[0, 1.2], dot(1.8)]),

  // Mining and geology
  style('Crest', 3, 'solid', tooth(1, 2, -1)),
  style('Stockpile', 4.4, [dot(0.4), dot(1.4)], arc(3.1, 0, 0.55, 0, 180)),
  style('Conveyor', 3, [], seg(0, 0.4, 3, 0.4), seg(0, -0.4, 3, -0.4), saltire(0.4, 1.5, 0)),
  style('Liner', 3, 'solid', seg(0.4, -0.45, 1.9, -0.45)),
  style('Fault', 8, 'solid', seg(4, 0, 4, -0.6), ring(0.22, 4, -0.82)),
  style('Trench', 2, [], seg(0, 0.4, 2, 0.4), seg(0, -0.4, 2, -0.4), seg(0, -0.4, 1, 0.4), seg(1, 0.4, 2, -0.4)),
  style('Crack', 2, [], path([[0, 0], [0.5, 0.36], [1, 0], [1.5, -0.36], [2, 0]])),
  style('Debris', 3.2, [dot(0.3), dot(1.1)], saltire(0.32, 2.3, 0)),
];
