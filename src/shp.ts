// Esri shapefiles: the shapes (.shp), the table of what is known about each
// (.dbf) and the coordinate system they are in (.prj). A shapefile holds one
// kind of thing, so a survey is exported as a folder of them, one for each
// feature code. Here a zip of any number of them is one drawing with a layer
// for each, and a .shp on its own is a drawing with one layer.
//
// From Esri's "Shapefile Technical Description" (1998), and the dBASE III
// table layout.

import { LAYER_COLORS, type Drawing } from './c3d';
import type { Model, Prim } from './dwg/draw/model.js';
import { wktToProj4 } from './wkt';
import { readZip } from './zip';

const KINDS: Record<number, 'point' | 'line' | 'polygon' | 'multipoint'> = { 1: 'point', 11: 'point', 21: 'point', 3: 'line', 13: 'line', 23: 'line', 5: 'polygon', 15: 'polygon', 25: 'polygon', 8: 'multipoint', 18: 'multipoint', 28: 'multipoint' };


/** Column names the ten letters of a .dbf cut short, as Business Center writes them. */
const LABELS: Record<string, string> = {
  Descriptio: 'Description', PointID: 'Point ID', H_Prec_Obs: 'Horizontal precision', V_Prec_Obs: 'Vertical precision', Date_Obs: 'Date observed', Time_Obs: 'Time observed',
  GlobalLati: 'Global latitude', GlobalLong: 'Global longitude', GlobalElli: 'Global ellipsoid height', LocalLatit: 'Local latitude', LocalLongi: 'Local longitude', LocalEllip: 'Local ellipsoid height',
  VersionFXL: 'Feature library version', IgnoreElev: 'Ignore elevation', DTM_Type: 'DTM type',
};

export interface Shape {
  kind: 'point' | 'line' | 'polygon' | 'multipoint';
  /** Each part's vertices. Points have one part. */
  parts: { x: number; y: number; z?: number }[][];
  props: Record<string, string>;
}

/** True for the bytes of a .shp. */
export const isShp = (bytes: Uint8Array): boolean => bytes.length >= 100 && new DataView(bytes.buffer, bytes.byteOffset, 100).getInt32(0) === 9994 && new DataView(bytes.buffer, bytes.byteOffset, 100).getInt32(28, true) === 1000;

/** The rows of a .dbf, as text. */
export function readDbf(bytes: Uint8Array, encoding?: string): Record<string, string>[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33) return [];
  const [count, start, size] = [v.getUint32(4, true), v.getUint16(8, true), v.getUint16(10, true)];
  const latin = new TextDecoder('latin1');
  const fields: { name: string; type: string; at: number; size: number }[] = [];
  let at = 1;
  for (let o = 32; o + 32 <= start && bytes[o] !== 0x0d; o += 32) {
    const name = latin.decode(bytes.subarray(o, o + 11)).replace(/\0.*$/s, '');
    fields.push({ name, type: String.fromCharCode(bytes[o + 11]), at, size: bytes[o + 16] });
    at += bytes[o + 16];
  }
  const text = (b: Uint8Array) => {
    if (encoding) return new TextDecoder(encoding).decode(b);
    // Nothing says which code page: UTF-8 when it reads as that, else the one Windows uses.
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      return new TextDecoder('windows-1252').decode(b);
    }
  };
  const rows: Record<string, string>[] = [];
  for (let i = 0; i < count; i++) {
    const o = start + i * size;
    if (o + size > bytes.length) break;
    const row: Record<string, string> = {};
    for (const f of fields) {
      let value = text(bytes.subarray(o + f.at, o + f.at + f.size)).replace(/\0/g, '').trim();
      if (!value || /^\*+$/.test(value)) continue;
      if (f.type === 'D' && /^\d{8}$/.test(value)) value = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
      else if (f.type === 'L') value = /^[YyTt]$/.test(value) ? 'Yes' : /^[NnFf]$/.test(value) ? 'No' : '';
      else if ((f.type === 'F' || f.type === 'N') && Number.isFinite(Number(value))) value = String(Number(Number(value).toFixed(9)));
      if (value) row[f.name] = value;
    }
    rows.push(row);
  }
  return rows;
}

/** The shapes of one shapefile, with what its table says of each. */
export function readShapes(shp: Uint8Array, dbf?: Uint8Array, encoding?: string): Shape[] {
  const v = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const rows = dbf ? readDbf(dbf, encoding) : [];
  const out: Shape[] = [];
  let o = 100;
  for (let n = 0; o + 12 <= shp.length; n++) {
    const end = o + 8 + v.getInt32(o + 4) * 2;
    const at = o + 8;
    o = end;
    if (end > shp.length) break;
    const type = v.getInt32(at, true);
    const kind = KINDS[type];
    if (!kind) continue;
    const props = rows[n] ?? {};
    const withZ = type > 10 && type < 20;
    const xy = (p: number) => ({ x: v.getFloat64(p, true), y: v.getFloat64(p + 8, true) });
    if (kind === 'point') {
      const z = withZ ? v.getFloat64(at + 20, true) : undefined;
      out.push({ kind, props, parts: [[{ ...xy(at + 4), ...(real(z) ? { z } : {}) }]] });
      continue;
    }
    const parts = kind === 'multipoint' ? 1 : v.getInt32(at + 36, true);
    const count = v.getInt32(at + (kind === 'multipoint' ? 36 : 40), true);
    const starts = kind === 'multipoint' ? [0] : Array.from({ length: parts }, (_, i) => v.getInt32(at + 44 + i * 4, true));
    const from = at + (kind === 'multipoint' ? 40 : 44 + parts * 4);
    const zs = from + count * 16 + 16;
    const has = withZ && zs + count * 8 <= end;
    const all = Array.from({ length: count }, (_, i) => {
      const z = has ? v.getFloat64(zs + i * 8, true) : undefined;
      return { ...xy(from + i * 16), ...(real(z) ? { z } : {}) };
    });
    out.push({ kind, props, parts: starts.map((s, i) => all.slice(s, starts[i + 1] ?? count)) });
  }
  return out;
}
/** Esri writes "no value" as anything below -1e38. */
const real = (z: number | undefined): z is number => z !== undefined && Number.isFinite(z) && z > -1e38;

const area = (r: { x: number; y: number }[]) => r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0) / 2;

function primsOf(shape: Shape, layer: string, color: string): Prim[] {
  const props: Record<string, string> = {};
  for (const [name, value] of Object.entries(shape.props)) props[LABELS[name] ?? name.replace(/_/g, ' ')] = value;
  const zs = shape.parts.flat().flatMap((p) => (p.z === undefined ? [] : [p.z]));
  if (zs.length && !('Elevation' in props)) {
    let [lo, hi] = [zs[0], zs[0]];
    for (const z of zs) [lo, hi] = [Math.min(lo, z), Math.max(hi, z)];
    // A shapefile without heights has a zero for each.
    if (lo || hi) props.Elevation = lo === hi ? lo.toFixed(3) : `${lo.toFixed(3)} to ${hi.toFixed(3)}`;
  }
  const paint = { color, fg: false, layer, ...(Object.keys(props).length ? { props } : {}) };
  const flat = (p: { x: number; y: number }): [number, number] => [p.x, p.y];
  if (shape.kind === 'point' || shape.kind === 'multipoint') return shape.parts.flat().map((p) => ({ ...paint, src: 'POINT', k: 'point', at: flat(p) }));
  if (shape.kind === 'line') return [{ ...paint, src: 'LINE', k: 'line', d: shape.parts.map((r) => r.map(flat)), closed: false, dashed: false, lw: 35 }];
  // Outer rings run clockwise and holes the other way: a hole goes with the outer ring before it.
  const groups: [number, number][][][] = [];
  for (const r of shape.parts) {
    if (area(r) <= 0 || !groups.length) groups.push([r.map(flat)]);
    else groups[groups.length - 1].push(r.map(flat));
  }
  return groups.flatMap((d): Prim[] => [
    { ...paint, src: 'POLYGON', k: 'fill', d, pattern: true },
    { ...paint, src: 'POLYGON', k: 'line', d, closed: true, dashed: false, lw: 35 },
  ]);
}

interface Set { name: string; shp: Uint8Array; dbf?: Uint8Array; prj?: string; cpg?: string }

function drawingOf(sets: Set[], packed: boolean): Drawing {
  const model: Model = { layers: [], prims: [], stats: { drawn: {}, skipped: {}, hiddenLayer: 0 } };
  sets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  sets.forEach((s, i) => {
    const color = LAYER_COLORS[i % LAYER_COLORS.length];
    const shapes = readShapes(s.shp, s.dbf, /^(utf-?8|65001)/i.test(s.cpg?.trim() ?? '') ? 'utf-8' : undefined);
    model.layers.push({ name: s.name, color, fg: false, off: false });
    for (const shape of shapes) {
      model.prims.push(...primsOf(shape, s.name, color));
      model.stats.drawn[shape.kind.toUpperCase()] = (model.stats.drawn[shape.kind.toUpperCase()] ?? 0) + 1;
    }
  });
  const wkt = sets.find((s) => s.prj?.trim())?.prj;
  const system = wkt ? wktToProj4(wkt) : undefined;
  const others = sets.filter((s) => s.prj?.trim() && s.prj.trim() !== wkt?.trim() && wktToProj4(s.prj)?.proj4 !== system?.proj4);
  const notes = [
    wkt && !system ? `Its coordinate system (${/"([^"]+)"/.exec(wkt)?.[1] ?? 'named in its .prj'}) isn't one that can be worked out here, so it is placed by the job's.` : '',
    others.length ? `${others.length} of its shapefiles ${others.length === 1 ? 'is' : 'are'} in another coordinate system and may be out of place.` : '',
    !packed && !sets[0].dbf ? "It has its shapes only. What is known about each is in the .dbf beside it, and the coordinate system in the .prj: add them together, or zipped." : '',
  ].filter(Boolean);
  return {
    what: sets.length === 1 ? 'Shapefile' : `${sets.length} shapefiles`,
    version: 'shp',
    format: 'Esri shapefile',
    civil3d: false,
    points: [],
    ...(system ? { system: { proj4: system.proj4, label: system.label }, unit: { meters: system.meters } } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
    model: () => model,
  };
}

/** A .shp by itself: its shapes, with nothing known about them. */
export function readShpAlone(bytes: Uint8Array, name: string): Drawing {
  return drawingOf([{ name: name.replace(/^.*[\\/]/, '').replace(/\.shp$/i, ''), shp: bytes }], false);
}

/** True for a zip with a shapefile in it. */
export function isShpZip(names: string[]): boolean {
  return names.some((n) => /\.shp$/i.test(n) && !/(^|\/)__MACOSX\//.test(n));
}

/** Every shapefile in a zip as one drawing, a layer for each. */
export async function readShpZip(bytes: Uint8Array): Promise<Drawing> {
  const entries = readZip(bytes).filter((e) => !/(^|\/)__MACOSX\//.test(e.name));
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const sets: Set[] = [];
  const used = new Map<string, number>();
  for (const e of entries) {
    if (!/\.shp$/i.test(e.name)) continue;
    const stem = e.name.slice(0, -4);
    const part = (ext: string) => byName.get(`${stem}.${ext}`.toLowerCase())?.read();
    const text = async (ext: string) => {
      const b = await part(ext);
      return b && new TextDecoder().decode(b);
    };
    const shp = await e.read();
    if (!isShp(shp)) continue;
    // Two folders can each have a shapefile of one name.
    const base = stem.replace(/^.*\//, '');
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    sets.push({ name: n > 1 ? `${base} (${n})` : base, shp, dbf: await part('dbf'), prj: await text('prj'), cpg: await text('cpg') });
  }
  if (!sets.length) throw new Error('This zip has no shapefile that can be read.');
  return drawingOf(sets, true);
}
