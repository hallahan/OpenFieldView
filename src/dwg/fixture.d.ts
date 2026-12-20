import type { Dwg } from './index.js';

export interface MadeUpPoint {
  number: number;
  easting: number;
  northing: number;
  /** null for a point with no elevation. */
  elevation?: number | null;
  /** Left out: a point the drawing holds no description text for. */
  rawDescription?: string;
  /** Description-key format, such as `$*`. */
  format?: string;
  layer?: string;
  pointStyle?: string;
  markerRotation?: number;
}

export type MadeUpEntity = { layer?: string } & (
  | { type: 'line'; a: [number, number]; b: [number, number] }
  | { type: 'polyline'; points: [number, number][]; bulges?: number[]; closed?: boolean }
  | { type: 'circle'; c: [number, number]; r: number }
  | { type: 'arc'; c: [number, number]; r: number; start: number; end: number }
  | { type: 'text'; at: [number, number]; height: number; rotation?: number; text: string }
  | { type: 'mtext'; at: [number, number]; height: number; rotation?: number; width?: number; attach?: number; text: string }
  | { type: 'insert'; block: string; at: [number, number]; rotation?: number; scale?: number }
);

/** A made-up drawing, as `openDwg()` would return it. It is not a file AutoCAD could open. */
export function madeUpDrawing(parts?: {
  layers?: { name: string; color?: number; off?: boolean; frozen?: boolean }[];
  points?: MadeUpPoint[];
  entities?: MadeUpEntity[];
  blocks?: { name: string; base?: [number, number]; entities: MadeUpEntity[] }[];
}): Dwg;
