// Excel workbooks (.xlsx, and .xls through xls.ts) that hold a list of points:
// the control sheets an office keeps. A workbook is a zip of XML; only the
// values in its cells are read, and only a sheet with names and coordinates
// in it is used.

import { columnsOf, isPointRow } from './csv';
import { isXls, readXls } from './xls';
import { readZip } from './zip';

export interface Sheet {
  name: string;
  rows: string[][];
}

export const isXlsx = (names: string[]): boolean => names.includes('xl/workbook.xml');

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const plain = (s: string) =>
  s
    .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, h, d) => String.fromCodePoint(h ? parseInt(h, 16) : Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
/** The words of a cell or a shared string, without the phonetic guides Excel keeps beside them. */
const wordsOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1])).join('');

/** A cell's column from its address: `C7` is 2. */
function columnOf(address: string): number {
  let n = 0;
  for (const c of /^[A-Z]+/.exec(address)?.[0] ?? 'A') n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

/**
 * The sheets of a workbook as text. Read without a parser for the whole
 * document: a sheet can be tens of megabytes. Empty rows are left out;
 * `limit` stops at that many of the others.
 */
export async function readXlsx(bytes: Uint8Array, limit = 100_000): Promise<Sheet[]> {
  const entries = new Map(readZip(bytes).map((e) => [e.name, e]));
  const read = async (name: string) => {
    const e = entries.get(name);
    return e ? new TextDecoder().decode(await e.read()) : '';
  };
  const strings = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => wordsOf(m[1] ?? ''));
  const targets = new Map([...(await read('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const out: Sheet[] = [];
  for (const [tag] of (await read('xl/workbook.xml')).matchAll(/<sheet\b[^>]*>/g)) {
    const target = targets.get(attr(tag, 'r:id'));
    if (!target) continue;
    const xml = await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    const rows: string[][] = [];
    for (const row of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const cells: string[] = [];
      for (const c of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = attr(c[1], 'r');
        const type = attr(c[1], 't');
        const value = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
        let said = type === 'inlineStr' ? wordsOf(c[2] ?? '') : type === 's' ? (strings[Number(value)] ?? '') : plain(value ?? '');
        // Excel keeps 53.4 as 53.399999999999999.
        if (!type || type === 'n') said = said && Number.isFinite(Number(said)) ? String(Number(Number(said).toPrecision(15))) : said;
        cells[at ? columnOf(at) : cells.length] = said.trim();
      }
      if (cells.some(Boolean)) rows.push(Array.from(cells, (c) => c ?? ''));
      if (rows.length >= limit) break;
    }
    out.push({ name: plain(attr(tag, 'name') ?? ''), rows });
  }
  return out;
}

const quoted = (s: string) => (/[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""').replace(/[\r\n]+/g, ' ')}"` : s);

/**
 * Whether a row's numbers are coordinates, with nothing to say so: a grid's
 * hundreds and more, or a latitude and longitude's decimals, and after them
 * nothing too high to be an elevation. A crew's hours and miles are neither.
 */
const likely = ([, a, b, z]: string[]) => ([a, b].every((n) => Math.abs(Number(n)) >= 500) || [a, b].every((n) => /\.\d{4}/.test(n))) && !(Math.abs(Number(z)) > 30000);

/**
 * The first sheet that is a list of points, as the comma separated text the
 * points reader takes. Its heading may have a title over it.
 */
export async function pointsSheet(bytes: Uint8Array): Promise<string> {
  for (const sheet of isXls(bytes) ? readXls(bytes) : await readXlsx(bytes)) {
    const heading = sheet.rows.slice(0, 40).findIndex((r) => columnsOf(r));
    const rows = sheet.rows.slice(Math.max(0, heading));
    const cols = heading >= 0 ? columnsOf(rows[0]) : undefined;
    const list = heading >= 0 ? rows.slice(1) : rows;
    const good = list.filter((r) => isPointRow(r, cols) && (heading >= 0 || likely(r))).length;
    // Without a heading, most of what has a name has to be a point. Formulas filled down past the end leave rows of zeros.
    if (!good || (heading < 0 && good < list.filter((r) => r[0]).length / 2)) continue;
    if (heading < 0) while (!list.at(-1)![0]) list.pop();
    return (heading < 0 ? list : rows).map((r) => r.map(quoted).join(',')).join('\n');
  }
  throw new Error("This workbook has no sheet that is a list of points: a name, a northing and an easting (or a latitude and longitude) in each row.");
}
