// OpenFeatureLibrary for Civil 3D. What draws a surveyed point or line in
// Civil 3D is kept in objects that only Civil 3D writes: point styles, a
// description key set, survey figure styles. So the library goes there as
// two files made from its codes:
//
// - an AutoLISP file whose command OFLSETUP makes those objects in a drawing
//   started from the template, through Civil 3D's own COM interface;
// - a figure prefix database, the plain XML file a survey database reads to
//   turn coded shots into figures on the library's layers.
//
// Both were run in Civil 3D 2027 (docs in src/cad/oflsetup.ts).

import { OPEN_FEATURE_LIBRARY } from '../ofl/index.ts';
import type { LibrarySrc } from '../ofl/model.ts';
import { OFLSETUP } from './oflsetup.ts';
import { cadStandards, codeRows, SHAPE_FILE, type CadStandards, type CodeRow } from './standards.ts';

export const CIVIL3D_LISP = 'OpenFeatureLibrary-Civil3D.lsp';
export const FIGURE_PREFIX_FILE = 'OpenFeatureLibrary.fdb_xdef';
/** The description key set OFLSETUP makes, and the figure prefix database's name in Civil 3D's list. */
export const KEY_SET = 'OpenFeatureLibrary';
/** The point style of a shot on a line or an area. */
export const LINE_POINT_STYLE = 'OFL Line point';

/**
 * A block's or a linetype's name as its Civil 3D style: OFL_CHAIN_LINK_FENCE
 * is "OFL Chain link fence". OFLSETUP names its styles the same way
 * (ofl:nice), and the figure prefixes have to name the styles it made.
 */
export function civilStyleName(cadName: string): string {
  const s = (cadName.toUpperCase().startsWith('OFL_') ? cadName.slice(4) : cadName).replace(/_/g, ' ');
  return `OFL ${s[0]}${s.slice(1).toLowerCase()}`;
}

const lispString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** A number AutoLISP reads as a real: 1 is 1.0. */
const lispReal = (n: number) => (/[.e]/.test(String(n)) ? String(n) : `${n}.0`);

const windows = (lines: string[]) => `${lines.join('\r\n')}\r\n`;

function rows(lib: LibrarySrc, s: CadStandards): CodeRow[] {
  const all = codeRows(lib, s);
  // OFLSETUP makes one figure style for a linetype, at one scale.
  const scales = new Map<string, number>();
  for (const r of all) {
    if (r.kind === 'point') continue;
    const had = scales.get(r.linetype);
    if (had !== undefined && had !== r.linetypeScale) throw new Error(`${r.code} draws ${r.linetype} at ${r.linetypeScale} and another code at ${had}: a figure style holds one scale.`);
    scales.set(r.linetype, r.linetypeScale);
  }
  return all;
}

/**
 * The AutoLISP file: the library's codes as a list, and OFLSETUP, which
 * makes a point style for each symbol, the description key set and a figure
 * style for each linetype from that list.
 */
export function civil3dLisp(lib: LibrarySrc = OPEN_FEATURE_LIBRARY, s: CadStandards = cadStandards(lib)): string {
  const entry = (r: CodeRow) =>
    ` (${[lispString(r.code), lispString(r.name), lispString(r.kind), lispString(r.layer), lispString(r.block), lispReal(r.size), lispString(r.linetype), lispReal(r.linetypeScale), lispString(r.surface)].join(' ')})`;
  return windows([
    `;; ${s.library} ${s.version} for Civil 3D`,
    ';; https://openfieldview.org/docs/feature-library',
    ';; Apache License 2.0. Made by OpenFieldView from the library itself; change the library, not this file.',
    ';;',
    `;; Load this file (APPLOAD) into a drawing started from OpenFeatureLibrary.dwt, then type OFLSETUP.`,
    `;; It makes a point style for each symbol, the description key set "${KEY_SET}" and a survey`,
    ';; figure style for each linetype, from the codes below, and running it again changes nothing.',
    `;; Keep ${SHAPE_FILE} and OpenFeatureLibrary.lin in a support folder. Tested in Civil 3D 2027.`,
    '',
    '(vl-load-com)',
    '',
    "(setq ofl:codes '(",
    ' ;; code, name, kind, layer, block, symbol size in inches on paper, linetype, linetype scale, surface',
    ...rows(lib, s).map(entry),
    '))',
    '',
    ...OFLSETUP.trimEnd().split('\n'),
  ]);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A figure prefix: the code that starts a figure's name, and how its figure is drawn. */
export interface FigurePrefix {
  name: string;
  /** Whether the figure is a breakline of the surface: only where the code's shots are on the ground. */
  breakline: boolean;
  layer: string;
  style: string;
}

/** A figure prefix for each line and area code. Civil 3D takes the longest prefix a figure's name begins with. */
export function figurePrefixList(lib: LibrarySrc = OPEN_FEATURE_LIBRARY, s: CadStandards = cadStandards(lib)): FigurePrefix[] {
  return rows(lib, s)
    .filter((r) => r.kind !== 'point')
    .map((r) => ({ name: r.code, breakline: r.surface === 'Ground', layer: r.layer, style: civilStyleName(r.linetype) }));
}

/**
 * The figure prefix database, as Civil 3D keeps one in its survey folder
 * (Seen: Civil 3D 2027 read this layout and listed every record; its own
 * writer puts the same elements on one line, counts kId from 1, and stamps
 * the local time of the save). No figure makes a lot line: a parcel is the
 * surveyor's to make.
 */
export function figurePrefixes(lib: LibrarySrc = OPEN_FEATURE_LIBRARY, s: CadStandards = cadStandards(lib)): string {
  const column = (name: string, type: string) => `        <ColumnDesc name="${name}" dataType="${type}"/>`;
  const record = (p: FigurePrefix, i: number) => [
    '        <Record>',
    `            <kId>${i + 1}</kId>`,
    '            <kRevision>1</kRevision>',
    `            <kName>${xml(p.name)}</kName>`,
    `            <kBreakline>${p.breakline ? 1 : 0}</kBreakline>`,
    '            <kLotLine>0</kLotLine>',
    `            <kLayer>${xml(p.layer)}</kLayer>`,
    `            <kStyle>${xml(p.style)}</kStyle>`,
    '            <kSite>Survey Site</kSite>',
    '        </Record>',
  ];
  return windows([
    '<?xml version="1.0" encoding="utf-8"?>',
    // Both identifiers are the ones in every figure prefix database Civil 3D writes, its sample included.
    '<tableRoot className="AeccSvFigurePrefixMemDb" classGuid="{7818F5BE-8FE3-41DA-AADC-0B4C32B0552C}">',
    '    <Properties>',
    '        <TableName>AeccSvFigurePrefixMemDb</TableName>',
    '        <TableDescription>Figure Prefix database</TableDescription>',
    '        <TableGuid>{D61D1EEF-2D1B-4CE8-AFFA-ABDCF34E7D23}</TableGuid>',
    // When Civil 3D last saved it. This file was never saved there, and a date that moved would change the file each time it is made.
    '        <DateTimeStamp>2026-12-24T00:00:00</DateTimeStamp>',
    '    </Properties>',
    '    <RecordDesc revision="1">',
    column('kId', 'dtInt32'),
    column('kRevision', 'dtInt32'),
    column('kName', 'dtString'),
    column('kBreakline', 'dtBoolean'),
    column('kLotLine', 'dtBoolean'),
    column('kLayer', 'dtString'),
    column('kStyle', 'dtString'),
    column('kSite', 'dtString'),
    '    </RecordDesc>',
    '    <Table>',
    ...figurePrefixList(lib, s).flatMap(record),
    '    </Table>',
    '</tableRoot>',
  ]);
}
