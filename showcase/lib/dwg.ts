// The same drawings as dxf.ts, saved as AutoCAD's own .dwg: what an office
// that works in AutoCAD or Civil 3D sends to the field. The app's own writer
// makes the file (src/dwg/author.js), from the same blank drawing.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Drawing } from '../../src/dwg/author.js';
import { textStart } from '../../src/export/dxf.ts';
import type { Xy } from './dxf.ts';
import { RAD, azimuth, type Grid } from './geo.ts';
import type { Figure } from './figure.ts';

const SEED = fileURLToPath(new URL('../../src/dwg/seed/blank-2018.dwg', import.meta.url));

export class Dwg {
  private d = new Drawing(new Uint8Array(readFileSync(SEED)));
  private box = [Infinity, Infinity, -Infinity, -Infinity];

  /** Coordinates are given in meters on the job's grid, and written in the drawing's own unit of so many meters. */
  constructor(private unit: number) {
    this.d.linetype({ name: 'Dashed', description: 'Dashed __ __ __', elements: [12, -6] });
    this.d.linetype({ name: 'Center', description: 'Center ____ _ ____', elements: [30, -5, 6, -5] });
  }
  private xy(p: Grid): Xy {
    const at: Xy = [p.e / this.unit, p.n / this.unit];
    this.box = [Math.min(this.box[0], at[0]), Math.min(this.box[1], at[1]), Math.max(this.box[2], at[0]), Math.max(this.box[3], at[1])];
    return at;
  }
  /** A layer, with an AutoCAD color number: 1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 white. */
  layer(name: string, color = 7, ltype: 'Continuous' | 'Dashed' | 'Center' = 'Continuous', lineweight = 0.25): this {
    this.d.layer({ name, color, ltype, lineweight });
    return this;
  }
  line(layer: string, a: Grid, b: Grid): this {
    this.d.model.line(this.xy(a), this.xy(b), { layer });
    return this;
  }
  polyline(layer: string, pts: Grid[], closed = false): this {
    this.d.model.polyline(pts.map((p) => this.xy(p)), { layer, closed });
    return this;
  }
  /** Radius in the drawing's unit. */
  circle(layer: string, at: Grid, radius: number): this {
    this.d.model.circle(this.xy(at), radius, { layer });
    return this;
  }
  /** A figure's lines and arcs, each as what it is. */
  figure(layer: string, f: Figure): this {
    for (const p of f) {
      if (p.kind === 'line') {
        this.line(layer, p.a, p.b);
        continue;
      }
      // CAD's arcs run counterclockwise, in degrees from east.
      const [from, to] = p.cw ? [p.b, p.a] : [p.a, p.b];
      const east = (q: Grid) => (90 - azimuth(p.center, q) + 360) % 360;
      this.xy(p.a);
      this.xy(p.b);
      this.d.model.arc(this.xy(p.center), p.radius / this.unit, east(from), east(to), { layer });
    }
    return this;
  }
  /** Text of a height in the drawing's unit, turned counterclockwise from east. `align` 1 centers it on the place. */
  text(layer: string, at: Grid, height: number, text: string, rotation = 0, align: 0 | 1 = 0): this {
    const [x, y] = this.xy(at);
    const angle = ((rotation % 360) + 360) % 360;
    this.d.model.text(text.replace(/°/g, '%%d'), textStart(x, y, text, { height, angle, align: align ? 'center' : 'left' }), { layer, height, rotation: angle, align: align ? 'center' : 'left', alignTo: [x, y] });
    return this;
  }

  bytes(): Uint8Array {
    const [x0, y0, x1, y1] = this.box;
    this.d.setVars({ EXTMIN: { x: x0, y: y0, z: 0 }, EXTMAX: { x: x1, y: y1, z: 0 }, LIMMIN: { x: x0, y: y0 }, LIMMAX: { x: x1, y: y1 }, LUNITS: 2, LUPREC: 2, LTSCALE: 1, INSUNITS: this.unit === 1 ? 6 : 21 });
    return this.d.save();
  }
}

/** The way text runs along a line from west to east, so that it is never upside down: degrees counterclockwise from east. */
export function uprightAlong(a: Grid, b: Grid): number {
  const turn = 90 - Math.atan2(b.e - a.e, b.n - a.n) / RAD;
  const t = ((turn % 360) + 360) % 360;
  return t > 90 && t <= 270 ? t - 180 : t;
}
