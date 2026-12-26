// A design drawing that Civil 3D itself makes. A book says what is in it; the
// list goes to the work folder, make.mjs has Civil 3D draw it, and the drawing
// is kept in this folder, so the books build on computers without Civil 3D.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORK } from '../lib/fetch.ts';
import { FT, type Grid, type Grid3 } from '../lib/geo.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

export class Base {
  private readonly rows: (string | number)[][] = [];

  /** `scale` is feet to the inch, `crs` the coordinate system by Autodesk's code for it. */
  constructor(private readonly of: { name: string; scale: number; crs: string; title: string }) {
    this.rows.push(['SCALE', of.scale], ['CRS', of.crs], ['TITLE', of.title]);
  }

  private xy(p: Grid): string[] {
    return [(p.e / FT).toFixed(4), (p.n / FT).toFixed(4)];
  }

  layer(name: string, color: number, linetype = 'Continuous'): this {
    this.rows.push(['LAYER', name, color, linetype]);
    return this;
  }

  surface(name: string, style: string, points: Grid3[]): this {
    this.rows.push(['SURFACE', name, style], ...points.map((p) => ['V', ...this.xy(p), (p.z / FT).toFixed(3)]));
    return this;
  }

  /** Two tangents and the curve between them, by the corner they meet at. */
  alignment(o: { name: string; style: string; labels: string; station: number; radius: number; corners: Grid[] }): this {
    this.rows.push(['ALIGNMENT', o.name, o.style, o.labels, (o.station / FT).toFixed(4), (o.radius / FT).toFixed(4), ...o.corners.flatMap((p) => this.xy(p))]);
    return this;
  }

  /** A COGO point. */
  point(number: number, p: Grid3, description: string): this {
    this.rows.push(['POINT', number, ...this.xy(p), (p.z / FT).toFixed(3), description]);
    return this;
  }

  polyline(layer: string, points: Grid[], closed = false): this {
    this.rows.push(['PLINE', layer, closed ? 1 : 0, ...points.flatMap((p) => this.xy(p))]);
    return this;
  }

  /** `height` in feet, `turn` in degrees counterclockwise. */
  text(layer: string, at: Grid, height: number, words: string, turn = 0): this {
    this.rows.push(['TEXT', layer, ...this.xy(at), height, turn.toFixed(3), words]);
    return this;
  }

  /** The drawing Civil 3D made of this, or a stop when it was made of something else. */
  drawing(): Uint8Array {
    const list = `${this.rows.map((r) => r.join('\t')).join('\n')}\n`;
    const dir = resolve(WORK, 'civil3d');
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, `${this.of.name}.list.txt`), list);
    const [file, sum] = [resolve(HERE, `${this.of.name}.dwg`), resolve(HERE, `${this.of.name}.sha1`)];
    const made = existsSync(sum) ? readFileSync(sum, 'utf8').trim() : '';
    if (made !== createHash('sha1').update(list).digest('hex')) throw new Error(`${this.of.name}.dwg was made from something else: run node showcase/civil3d/make.mjs, then build again`);
    return new Uint8Array(readFileSync(file));
  }
}
