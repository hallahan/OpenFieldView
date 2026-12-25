// Types for the parts of the DWG writer (author.js) that the app uses.

type XY = readonly [number, number] | { x: number; y: number };
type Color = number | { r: number; g: number; b: number } | 'bylayer' | 'byblock';

export interface EntityProps {
  layer?: string;
  color?: Color;
  /** Millimeters, or 'bylayer', 'byblock', 'default'. */
  lineweight?: number | 'bylayer' | 'byblock' | 'default';
  ltype?: string;
  ltscale?: number;
}

export interface AuthorSpace {
  line(a: XY, b: XY, props?: EntityProps): number;
  circle(c: XY, r: number, props?: EntityProps): number;
  /** Counterclockwise from start to end, in degrees. */
  arc(c: XY, r: number, start: number, end: number, props?: EntityProps): number;
  point(p: readonly [number, number, number?], props?: EntityProps): number;
  polyline(points: XY[], props?: EntityProps & { closed?: boolean; plinegen?: boolean }): number;
  text(str: string, at: XY, props?: EntityProps & { height?: number; style?: string; rotation?: number; align?: 'left' | 'center' | 'right'; alignTo?: XY }): number;
  hatch(loops: XY[][], props?: EntityProps): number;
  insert(name: string, at: XY, props?: EntityProps & { scale?: number; rotation?: number }): number;
  /** In a layout: a window onto the model. Sizes in paper inches; scale is model units per paper inch. */
  viewport(v: { center: XY; size: [number, number]; viewCenter: XY; scale: number; twist?: number; layer?: string; locked?: boolean }): number;
}

export class Drawing {
  constructor(seed: Uint8Array);
  readonly model: AuthorSpace;
  vars: Record<string, unknown>;
  setVars(v: Record<string, unknown>): this;
  /** A setting kept by name in the drawing's variable dictionary, such as MSLTSCALE. False when the drawing has no such dictionary to put it in. */
  variable(name: string, value: string | number): boolean;
  /** What such a setting is set to, or undefined when the drawing does not say. */
  variableValue(name: string): string | undefined;
  layer(o: { name: string; color?: Color; ltype?: string; lineweight?: number | 'default'; plot?: boolean; off?: boolean; description?: string }): number;
  /** A text or shape element belongs to the number after it, and is drawn from where that dash or gap ends. */
  linetype(o: {
    name: string;
    description?: string;
    elements: (number | { text: string; style?: string; scale?: number; rotation?: number; x?: number; y?: number } | { shape: number; file: string; scale?: number; rotation?: number; x?: number; y?: number })[];
  }): number;
  textStyle(o: { name: string; font: string; family?: string; bold?: boolean; italic?: boolean }): number;
  block(name: string, opts?: { base?: XY; description?: string; units?: number }): AuthorSpace;
  /** A paper space layout, paper in inches. */
  layout(name: string, opts?: { paper?: [number, number] }): AuthorSpace;
  hasLayer(name: string): boolean;
  hasStyle(name: string): boolean;
  hasBlock(name: string): boolean;
  save(o?: { template?: string; measurement?: 0 | 1 }): Uint8Array;
}
