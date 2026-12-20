// What goes into the zip of a field book: every file that was added to it,
// in a folder for the day it was added, with a page that says what is what.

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

/** Lay out a field book's files for one archive. */
export function planBookZip(book: { name: string }, files: BookFile[], options: BookZipOptions): BookZipPlan {
  const folder = safeName(book.name);
  const wanted = files.filter((f) => !options.upTo || f.day <= options.upTo).sort((a, b) => a.day.localeCompare(b.day) || a.stamp.localeCompare(b.stamp) || a.name.localeCompare(b.name) || a.id - b.id);
  // A file added twice on one day would land on the same path: the later one says which it is.
  const taken = new Set<string>();
  const entries = wanted.map((file) => {
    const name = safeName(file.name, 'file');
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let path = `${folder}/${file.day}/${name}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}/${file.day}/${stem} (${n})${ext}`;
    taken.add(path.toLowerCase());
    return { file, path };
  });
  const bytes = wanted.reduce((sum, f) => sum + f.size, 0);

  // Versions of one file, oldest first, so each can say which it is.
  const versions = new Map<string, BookFile[]>();
  for (const f of wanted) versions.set(f.logicalId, [...(versions.get(f.logicalId) ?? []), f]);
  const days = [...new Set(wanted.map((f) => f.day))];
  const lines = [
    book.name,
    `A field book from OpenFieldView: ${options.url}`,
    options.upTo ? `As it stood at the end of ${options.upTo}. Downloaded ${options.today}.` : `Downloaded ${options.today}.`,
    `${wanted.length === 1 ? '1 file' : `${wanted.length} files`}, ${formatBytes(bytes)}, added on ${days.length === 1 ? '1 day' : `${days.length} days`}.`,
    ...(options.system ? [`Coordinate system: ${options.system}`] : []),
    '',
    'Every file added to the field book is here as it was added, in a folder for the day it was added.',
    'A file that was added again later is in each of those days\' folders: the one in the latest folder is the latest.',
    'Photos are as the field book keeps them. Times are UTC.',
    '',
  ];
  for (const day of days) {
    lines.push(day);
    for (const { file, path } of entries.filter((e) => e.file.day === day)) {
      const all = versions.get(file.logicalId)!;
      const which = all.length > 1 ? `, version ${all.indexOf(file) + 1} of ${all.length}` : '';
      const added = file.createdAt.replace('T', ' ').replace(/(\.\d+)?Z$/, '');
      lines.push(`  ${path.slice(folder.length + day.length + 2)}  (${options.kindOf(file)}, ${formatBytes(file.size)}, added ${added}${which})`);
    }
    lines.push('');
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
export const STORED = /\.(jpe?g|png|gif|webp|heic|heif|kmz|zip|dwg|pdf|mp4|mov|gz|7z)$/i;
