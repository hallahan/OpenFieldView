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
  /** What the file says about it beyond its shape, for the box a tap opens. */
  props?: Record<string, string>;
}

export type Prim = Painted &
  (
    | { k: 'line'; d: [number, number][][]; closed: boolean; dashed: boolean; /** Hundredths of a millimeter. */ lw: number }
    | {
        k: 'fill';
        d: [number, number][][];
        /** A patterned hatch, as against a solid one. */
        pattern: boolean;
        /** A polyline's width, filled solid as AutoCAD draws it. */
        wide?: boolean;
        /** A patterned hatch whose pattern is drawn too, as lines beside it: the fill itself is clear, there for a tap. */
        stroked?: boolean;
      }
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
/** The same tables from another kind of file, with `decode` giving an entity in the shapes decode.js does. */
export interface LoadedDrawing {
  dwg: { objects: { get(handle: unknown): unknown } };
  ver: number;
  layers: Map<unknown, unknown>;
  ltypes: Map<unknown, unknown>;
  blocks: Map<unknown, unknown>;
  byName: Map<string, unknown>;
  layerOrder: unknown[];
  ltypeOrder: unknown[];
  decode(o: unknown): unknown;
}
/** Everything in model space as lines, fills, text and points in the drawing's own coordinates. */
export function modelSpace(
  drawing: Dwg | Uint8Array | ArrayBuffer | { dwg: Dwg } | LoadedDrawing,
  options?: {
    /** Draw each COGO point's label as Civil 3D last drew it, beside its marker. True unless false. */
    cogoLabels?: boolean;
  },
): Model;
/** MTEXT with its formatting codes taken out. */
export function plainText(text: string): string;
/** Points along an arc, counterclockwise from `sa` to `ea` in radians, or the other way when `ccw` is false. */
export function arcPts(cx: number, cy: number, r: number, sa: number, ea: number, ccw?: boolean): { x: number; y: number }[];
/** Points along an ellipse from its center, its long half axis as a vector, and the short one as a share of it. */
export function ellPts(c: { x: number; y: number }, maj: { x: number; y: number }, ratio: number, sa: number, ea: number): { x: number; y: number }[];
/** Points along a B-spline. */
export function deBoor(degree: number, knots: number[], ctrl: { x: number; y: number }[], weights: number[], n?: number): { x: number; y: number }[];
/** AutoCAD's color index as red, green, blue. */
export function aci(index: number): [number, number, number];
