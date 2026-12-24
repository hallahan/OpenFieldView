// What goes into the zip of a field book: the latest version of each of its
// files, side by side in one folder, with a page that says what is what.
// Unzipped on the data collector, that folder is the job's files, ready to use.

import type { BookFile } from './api';
import { formatBytes } from './util';

export interface BookZipPlan {
  /** The archive's own name. */
  name: string;
  /** Each file with its path in the archive. */
  entries: { file: BookFile; path: string }[];
  /** The page that lists them, and its path. */
  about: { path: string; text: string };
  bytes: number;
}

export interface BookZipOptions {
  /** The field book's address. */
  url: string;
  /** The day the download is made, YYYY-MM-DD, for the archive's name. */
  today: string;
  /** An earlier day's page: the book as it stood at the end of that day. */
  upTo?: string;
  /** The book's coordinate system, where it has one. */
  system?: string;
  /** What kind of file one is, in words. */
  kindOf: (f: BookFile) => string;
  /** How many AI layers go in the archive too, in their own folder (src/aiexport.ts). */
  aiLayers?: number;
}

/** A name a file system takes, from one a person typed. */
export function safeName(name: string, fallback = 'Field book'): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    // No gap left before the ending where a character was taken out.
    .replace(/ +(\.[^. ]+)$/, '$1')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  // Windows keeps a few names for itself, whatever follows the dot.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned)) return `_${cleaned}`;
  return cleaned || fallback;
}

/** The latest version of each file, as the book stood at the end of `upTo` when given. */
export function latestVersions(files: BookFile[], upTo?: string): BookFile[] {
  const latest = new Map<string, BookFile>();
  const byAge = [...files].filter((f) => !upTo || f.day <= upTo).sort((a, b) => a.day.localeCompare(b.day) || a.stamp.localeCompare(b.stamp) || a.id - b.id);
  for (const f of byAge) latest.set(f.logicalId, f);
  return [...latest.values()];
}

/** Lay out a field book's files for one archive. */
export function planBookZip(book: { name: string }, files: BookFile[], options: BookZipOptions): BookZipPlan {
  const folder = safeName(book.name);
  const wanted = latestVersions(files, options.upTo).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id - b.id);
  // Two different files of one name would land on the same path: the later ones say which they are.
  const taken = new Set<string>();
  const entries = wanted.map((file) => {
    const name = safeName(file.name, 'file');
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let path = `${folder}/${name}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}/${stem} (${n})${ext}`;
    taken.add(path.toLowerCase());
    return { file, path };
  });
  const bytes = wanted.reduce((sum, f) => sum + f.size, 0);

  const lines = [
    book.name,
    `A field book from OpenFieldView: ${options.url}`,
    options.upTo ? `As it stood at the end of ${options.upTo}. Downloaded ${options.today}.` : `Downloaded ${options.today}.`,
    `${wanted.length === 1 ? '1 file' : `${wanted.length} files`}, ${formatBytes(bytes)}.`,
    ...(options.system ? [`Coordinate system: ${options.system}`] : []),
    '',
    'The latest version of each file in the field book. Earlier versions stay in the field book. Times are UTC.',
    '',
  ];
  for (const { file, path } of entries) {
    const added = file.createdAt.replace('T', ' ').replace(/(\.\d+)?Z$/, '');
    lines.push(`  ${path.slice(folder.length + 1)}  (${options.kindOf(file)}, ${formatBytes(file.size)}, added ${added})`);
  }
  lines.push('');
  if (options.aiLayers) {
    lines.push(
      `The folder "AI layers" holds ${options.aiLayers === 1 ? '1 layer' : `${options.aiLayers} layers`} an AI assistant added to the field book. They are not field data,`,
      'and no field file was changed to make them: see "About these AI layers.txt" in that folder.',
      '',
    );
  }
  return {
    name: `${folder} ${options.upTo ?? options.today}.zip`,
    entries,
    // Windows line ends, so the page reads right in any editor there.
    about: { path: `${folder}/About this field book.txt`, text: lines.join('\r\n') },
    bytes,
  };
}

/** Files that are compressed already: a zip stores them as they are. */
export const STORED = /\.(jpe?g|png|gif|webp|heic|heif|kmz|zip|dwg|pdf|mp4|mov|gz|7z|xlsx|docx|pptx)$/i;
