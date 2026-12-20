import type { Dwg } from '../index.js';

interface Painted {
  /** `#rrggbb`. */
  color: string;
  /** AutoCAD's color 7: black on paper, white on a dark screen. */
  fg: boolean;
  /** The layer's name. */
  layer: string;
  /** The entity it came from: `LINE`, `LWPOLYLINE`, `AECC_TIN_SURFACE`, ... */
  src?: string;
}

export type Prim = Painted &
  (
    | { k: 'line'; d: [number, number][][]; closed: boolean; dashed: boolean; /** Hundredths of a millimeter. */ lw: number }
    | { k: 'fill'; d: [number, number][][]; /** A patterned hatch, as against a solid one. */ pattern: boolean }
    | {
        k: 'text';
        at: [number, number];
        /** Height of a capital letter, in drawing units. */
        height: number;
        /** Radians, counterclockwise from east. */
        rotation: number;
        text: string;
        h: 'left' | 'center' | 'right';
        v: 'bottom' | 'middle' | 'top';
      }
    | { k: 'point'; at: [number, number] }
  );

export interface Model {
  layers: { name: string; color: string; fg: boolean; /** Off, frozen or not plotted. */ off: boolean }[];
  prims: Prim[];
  stats: { drawn: Record<string, number>; skipped: Record<string, number>; hiddenLayer: number };
}

/** The tables of a drawing that drawing its entities needs. */
export function loadDrawing(source: Dwg | Uint8Array | ArrayBuffer): { dwg: Dwg };
/** Everything in model space as lines, fills, text and points in the drawing's own coordinates. */
export function modelSpace(drawing: Dwg | Uint8Array | ArrayBuffer | { dwg: Dwg }, options?: { cogoLabels?: boolean }): Model;
/** MTEXT with its formatting codes taken out. */
export function plainText(text: string): string;
/** AutoCAD's color index as red, green, blue. */
export function aci(index: number): [number, number, number];
