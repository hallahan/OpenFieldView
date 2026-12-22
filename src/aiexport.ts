// AI layers as files, for the zip of a field book: its own folder, "AI
// layers", beside the field files and never among them. Each layer comes in
// forms other programs read: shapes as GeoJSON and KML, an image with a world
// file on the job's grid (which Trimble Access and CAD place it by) and a
// KML for Google Earth, an AI copy of points as a PNEZD points file.

import { UNIT_WORDS, cleanColor, type Affine, type AiLayer, type FeatureCollectionLike, type LonLat } from './aigeo';
import type { PointTable } from './pointtable';

/** The folder AI layers go in, inside the book's own. */
export const AI_FOLDER = 'AI layers';

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

/** #rrggbb and an opacity as KML's aabbggrr. */
function kmlColor(color: string | undefined, opacity: number, fallback: string): string {
  let c = (cleanColor(color) ?? fallback).slice(1);
  if (c.length === 3) c = [...c].map((ch) => ch + ch).join('');
  const a = Math.round(Math.min(1, Math.max(0, opacity)) * 255).toString(16).padStart(2, '0');
  return (a + c.slice(4, 6) + c.slice(2, 4) + c.slice(0, 2)).toLowerCase();
}

const position = (c: number[]) => `${c[0]},${c[1]}${c.length > 2 ? `,${c[2]}` : ''}`;
const ring = (r: number[][]) => r.map(position).join(' ');

function geometryKml(type: string, coordinates: unknown): string {
  const c = coordinates as never;
  switch (type) {
    case 'Point':
      return `<Point><coordinates>${position(c)}</coordinates></Point>`;
    case 'LineString':
      return `<LineString><tessellate>1</tessellate><coordinates>${ring(c)}</coordinates></LineString>`;
    case 'Polygon':
      return `<Polygon><tessellate>1</tessellate>${(c as number[][][])
        .map((r, i) => `<${i ? 'inner' : 'outer'}BoundaryIs><LinearRing><coordinates>${ring(r)}</coordinates></LinearRing></${i ? 'inner' : 'outer'}BoundaryIs>`)
        .join('')}</Polygon>`;
    case 'MultiPoint':
      return `<MultiGeometry>${(c as number[][]).map((p) => geometryKml('Point', p)).join('')}</MultiGeometry>`;
    case 'MultiLineString':
      return `<MultiGeometry>${(c as number[][][]).map((l) => geometryKml('LineString', l)).join('')}</MultiGeometry>`;
    case 'MultiPolygon':
      return `<MultiGeometry>${(c as number[][][][]).map((p) => geometryKml('Polygon', p)).join('')}</MultiGeometry>`;
    default:
      return '';
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

/** A layer of shapes as KML, for Google Earth and for the data collector's map. */
export function featuresKml(layer: Pick<AiLayer, 'name' | 'notes' | 'madeBy'>, collection: FeatureCollectionLike, fallback: string): string {
  const marks = collection.features.map((f) => {
    const p = f.properties ?? {};
    const name = text(p.name) || text(p.title) || text(p.label);
    const description = [text(p.description), ...Object.entries(p).filter(([k]) => !STYLE_KEYS.has(k) && !['name', 'title', 'description'].includes(k)).map(([k, v]) => `${k}: ${text(v)}`)].filter(Boolean).join('\n');
    const stroke = kmlColor(text(p.stroke) || text(p['marker-color']), Number(p['stroke-opacity'] ?? 1), fallback);
    const fill = kmlColor(text(p.fill) || text(p.stroke), Number(p['fill-opacity'] ?? 0.25), fallback);
    return [
      '<Placemark>',
      name ? `<name>${xml(name)}</name>` : '',
      description ? `<description>${xml(description)}</description>` : '',
      `<Style><LineStyle><color>${stroke}</color><width>${Number(p['stroke-width']) || 2}</width></LineStyle><PolyStyle><color>${fill}</color></PolyStyle><IconStyle><color>${stroke}</color></IconStyle></Style>`,
      geometryKml(f.geometry.type, f.geometry.coordinates),
      '</Placemark>',
    ].join('');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(layer.name)}</name><description>${xml(`An AI layer made by ${layer.madeBy}. Not field data.\n${layer.notes}`)}</description>${marks.join('\n')}</Document></kml>\n`;
}

/** The properties that say how a feature is drawn, not what it is. */
export const STYLE_KEYS = new Set(['stroke', 'stroke-width', 'stroke-opacity', 'fill', 'fill-opacity', 'marker-color', 'marker-size', 'marker-symbol', 'label']);

/** An image on the ground as KML: its four corners, as Google Earth takes them. */
export function imageKml(layer: Pick<AiLayer, 'name' | 'notes' | 'madeBy'>, fileName: string, corners: [LonLat, LonLat, LonLat, LonLat]): string {
  // KML wants them counter-clockwise from the lower left; ours are clockwise from the top left.
  const [tl, tr, br, bl] = corners;
  const quad = [bl, br, tr, tl].map((c) => `${c[0]},${c[1]}`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><GroundOverlay><name>${xml(layer.name)}</name><description>${xml(`An AI layer made by ${layer.madeBy}. Not field data.\n${layer.notes}`)}</description><Icon><href>${xml(fileName)}</href></Icon><gx:LatLonQuad><coordinates>${quad}</coordinates></gx:LatLonQuad></GroundOverlay></kml>\n`;
}

/**
 * A world file: where the image sits on the job's grid, for programs that
 * place a picture by one (CAD, GIS, a data collector's background map). Six
 * lines: x size of a pixel, two turns, y size (negative: down the image is
 * south), then the easting and northing of the middle of the top left pixel.
 */
export function worldFile(grid: Affine): string {
  const [a, b, c, d, e, f] = grid;
  const middle = [c + a / 2 + b / 2, f + d / 2 + e / 2];
  return [a, d, b, e, middle[0], middle[1]].map((v) => (Math.abs(v) < 1e-12 ? '0' : String(Number(v.toPrecision(15))))).join('\r\n') + '\r\n';
}

/** The ending of an image's world file: the first and last letters of its own, then w. */
export const worldFileExt = (imageExt: string) => ({ png: 'pgw', jpg: 'jgw', jpeg: 'jgw', webp: 'wpw' })[imageExt.toLowerCase()] ?? 'wld';

const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Points as a PNEZD file: name, northing, easting, elevation, code. What a data collector loads. */
export function pointsCsv(table: PointTable): string {
  return (
    table.rows
      .filter((r) => !r.deleted && r.north !== undefined && r.east !== undefined)
      .map((r) => [csvCell(r.name), r.north, r.east, r.elevation ?? '', csvCell(r.code)].join(','))
      .join('\r\n') + '\r\n'
  );
}

const when = (iso: string) => iso.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC');

/** What an AI copy changed, a line a point. */
export function changesText(layer: AiLayer): string {
  const copy = layer.meta.copy;
  if (!copy) return '';
  const lines = [
    layer.name,
    `An AI copy of the points of ${copy.file} (the version uploaded ${copy.fileDay}), made by ${layer.madeBy} on ${when(layer.createdAt)}.`,
    `${copy.file} itself is unchanged. Coordinates are in ${UNIT_WORDS[copy.unit] ?? copy.unit}${copy.system ? ` on ${copy.system}` : ''}.`,
    '',
    `${copy.changes.length} change${copy.changes.length === 1 ? '' : 's'}:`,
  ];
  for (const c of copy.changes) {
    const what =
      c.kind === 'added'
        ? 'added'
        : c.kind === 'deleted'
          ? 'left out'
          : Object.entries(c.fields ?? {})
              .map(([k, [was, now]]) => `${k} ${was ?? '(none)'} -> ${now ?? '(none)'}`)
              .join('; ');
    lines.push(`  ${c.point}: ${what}${c.why ? `  (${c.why})` : ''}`);
  }
  return lines.join('\r\n') + '\r\n';
}

export interface AiZipEntry {
  layer: AiLayer;
  /** The layer's own folder, under the book's. */
  folder: string;
}

/** A folder each for the layers, by name, numbered where two share one. */
export function planAiZip(bookFolder: string, layers: AiLayer[], safeName: (name: string, fallback?: string) => string): AiZipEntry[] {
  const taken = new Set<string>();
  return layers
    .filter((l) => l.ready)
    .map((layer) => {
      const name = safeName(layer.name, 'AI layer');
      let folder = `${bookFolder}/${AI_FOLDER}/${name}`;
      for (let n = 2; taken.has(folder.toLowerCase()); n++) folder = `${bookFolder}/${AI_FOLDER}/${name} (${n})`;
      taken.add(folder.toLowerCase());
      return { layer, folder };
    });
}

const KIND_WORDS: Record<string, string> = { features: 'Shapes and notes', image: 'An image placed on the ground', points: 'An AI copy of survey points, with changes', drafting: "How the plan is drafted (Draft a plan): line weights, symbols, labels, notes and leaders. It changes how the plan is drawn, never the survey data" };

/** The page that says what the AI layers are, at the top of their folder. */
export function aboutAiLayers(bookName: string, entries: AiZipEntry[], bookFolder: string): string {
  const lines = [
    `AI layers of ${bookName}`,
    '',
    'Everything in this folder was made by an AI assistant, not measured in the field. It is kept apart from',
    'the field files on purpose: an assistant can add to a field book, but it can never change the survey data.',
    'Where an assistant was asked to fix survey data, it made a copy with its changes; the original is beside',
    'this folder, as it was uploaded. Check AI work before you rely on it.',
    '',
  ];
  for (const { layer, folder } of entries) {
    lines.push(`${folder.slice(bookFolder.length + 1 + AI_FOLDER.length + 1)}`, `  ${KIND_WORDS[layer.kind] ?? layer.kind}. Made by ${layer.madeBy} on ${when(layer.createdAt)}${when(layer.updatedAt) !== when(layer.createdAt) ? `, changed ${when(layer.updatedAt)}` : ''}.`);
    const p = layer.meta.image?.placement;
    if (p?.method === 'control points' && p.rms !== undefined) lines.push(`  Placed by ${p.residuals?.length ?? 0} control points (${p.fit}). Misfit: ${p.rms} rms, ${p.worst} at worst, in ${UNIT_WORDS[p.unit] ?? p.unit}.`);
    if (p?.method === 'corners') lines.push('  Placed by its corners.');
    if (p?.grid) lines.push(`  The world file places it on ${p.system ?? "the job's grid"}${p.file ? ` (as in ${p.file})` : ''}, in ${UNIT_WORDS[p.unit] ?? p.unit}.`);
    if (layer.meta.image?.source) lines.push(`  Image from: ${layer.meta.image.source}`);
    if (layer.meta.copy) lines.push(`  ${layer.meta.copy.changes.length} change(s) to the points of ${layer.meta.copy.file}; that file is unchanged.`);
    for (const line of layer.notes.split(/\r?\n/)) if (line.trim()) lines.push(`  ${line.trim()}`);
    lines.push('');
  }
  return lines.join('\r\n');
}
