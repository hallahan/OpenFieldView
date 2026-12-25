// Draft a made-up job with every code of OpenFeatureLibrary on it, to open
// in a CAD program and look at beside the PDF of the same sheet:
//
//   npm run cad-sample -- <folder>
//
// It writes "OpenFeatureLibrary sample" as a .pdf, a .dxf and a .dwg, the
// last two with the template in them, as Draft a plan saves them. Every
// line and area code is a line with two bends, named at its start, and every
// point code is a point named by its code.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { cadStandards } from '../src/cad/standards';
import { planDxf } from '../src/export/drawing';
import { planDwg } from '../src/export/dwgout';
import type { SheetOptions } from '../src/export/layout';
import type { Plan } from '../src/export/plantypes';
import { drawSheet } from '../src/export/sheet';
import { parseFxl } from '../src/fxl';
import { OPEN_FEATURE_LIBRARY as LIB } from '../src/ofl/index.ts';

const folder = process.argv[2];
if (!folder) throw new Error('Name the folder to write to: npm run cad-sample -- <folder>');

const root = resolve(import.meta.dirname, '..');
(globalThis as { DOMParser?: unknown }).DOMParser = new JSDOM('').window.DOMParser;
const library = parseFxl(readFileSync(resolve(root, 'public/libraries/OpenFeatureLibrary.fxl'), 'utf8'), 'OpenFeatureLibrary.fxl');

/** A made-up corner of California zone 3, in US survey feet. */
const E = 6_000_000;
const N = 2_000_000;
const color = (layer: string) => `#${LIB.layers.find((l) => l.name === layer)!.color}`;

const points: Plan['points'] = [];
const mark = (name: string, code: string, x: number, y: number, layer: string, symbol?: string) =>
  points.push({ index: points.length, name, code, x: E + x, y: N + y, z: 100, color: color(layer), symbol, layer, onLine: !symbol });

// Lines and areas in six columns below, each 120 ft long and 8 ft under the last.
const strung = LIB.features.filter((f) => f.kind !== 'point');
const rows = Math.ceil(strung.length / 6);
const lines: Plan['lines'] = strung.map((f, i) => {
  const x = Math.floor(i / rows) * 150;
  const y = -(i % rows) * 8;
  mark(f.code, '', x, y + 2.5, f.layer);
  const pts: [number, number][] = f.kind === 'area' ? [[x, y], [x + 120, y], [x + 120, y - 5], [x, y - 5], [x, y]] : [[x, y], [x + 70, y], [x + 95, y - 4], [x + 120, y - 4]];
  return { code: f.code, description: f.name, color: color(f.layer), polygon: f.kind === 'area', style: library.lineStyles.get(f.style), styleScale: f.scale, layer: f.layer, pts: pts.map(([a, b]) => [E + a, N + b]) };
});

// Points above them, 27 to a row.
LIB.features.filter((f) => f.kind === 'point').forEach((f, i) => mark(f.code, f.code, (i % 27) * 32, 40 + Math.floor(i / 27) * 28, f.layer, f.style));

const plan: Plan = { unit: { label: 'sft', meters: 1200 / 3937 }, frame: 'grid', points, lines, fitted: { count: 0, worst: 0 } };
const options: SheetOptions = {
  sheet: 'archd',
  title: '12-345 Every code',
  subtitle: [`A made-up job with each of ${LIB.name}'s ${LIB.features.length} codes`],
  system: 'NAD83(2011) / California zone 3',
  date: 'December 24, 2026',
  labels: { name: true },
  library,
  rotation: 'north',
  block: { firm: ['Elm Court Surveying'], job: '12-345' },
};

const standards = cadStandards();
const seed = new Uint8Array(readFileSync(resolve(root, 'src/dwg/seed/blank-2018.dwg')));
const out = resolve(folder);
mkdirSync(out, { recursive: true });
const files: [string, Uint8Array][] = [
  ['pdf', await (await drawSheet(plan, options)).pdf.bytes()],
  ['dxf', planDxf(plan, options, { standards }).bytes],
  ['dwg', planDwg(plan, options, seed, { standards }).bytes],
];
for (const [kind, bytes] of files) {
  writeFileSync(resolve(out, `OpenFeatureLibrary sample.${kind}`), bytes);
  console.log(`OpenFeatureLibrary sample.${kind}: ${bytes.length.toLocaleString('en-US')} bytes`);
}
