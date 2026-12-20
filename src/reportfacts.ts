// What a problem report says besides the person's own words (report.ts shows
// the form). A report is filed as a public issue on GitHub, so nothing here
// may name the job, the client or the person: a file is described by its type,
// its size and how it starts, never by its name, and a field book by the fact
// that it is one, never by its address.
//
// Nothing is imported here but the project's address.

import { SOURCE } from './toolspec';

export type ReportKind = 'file' | 'coordinates' | 'other';

/** The most a file sent with a report may be (worker/index.ts holds the same). */
export const MAX_REPORT_FILE = 50 * 1024 * 1024;

export const sizeWords = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * A file by what kind of thing it is: ".dwg, 1.2 MB, starts with 41 43 31 30
 * 33 32 (AC1032)". How a file starts is what tells one format from another.
 * A text file's first bytes are somebody's data, so those are not given.
 */
export function fileFacts(name: string, size: number, head?: Uint8Array): string {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase();
  const parts = [ext ? `.${ext}` : 'no extension', sizeWords(size)];
  if (head?.length) {
    const start = [...head.subarray(0, 16)];
    const utf16 = (start[0] === 0xff && start[1] === 0xfe) || (start[0] === 0xfe && start[1] === 0xff);
    const text = utf16 || start.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b !== 127));
    if (text) parts.push('text');
    else {
      // The name a format writes at its very start, when it has one: letters and digits before the first other byte.
      let magic = '';
      for (const b of start) {
        if (!((b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122))) break;
        magic += String.fromCharCode(b);
      }
      parts.push(`starts with ${start.map((b) => b.toString(16).padStart(2, '0')).join(' ')}${magic.length >= 3 ? ` (${magic})` : ''}`);
    }
  }
  return parts.join(', ');
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What the app said, with the file's name taken out of it: a job is often named for the client or the site. */
export function withoutName(text: string, name?: string): string {
  let out = text;
  if (name) {
    const base = name.replace(/\.[^.]+$/, '');
    for (const part of [name, base]) if (part.trim().length >= 3) out = out.replace(new RegExp(escapeRegExp(part), 'gi'), 'the file');
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Where in the app it happened, without saying which field book. */
export function pageName(path: string): string {
  if (/^\/b\//.test(path)) return 'a field book';
  if (/^\/viewer\/?$/.test(path)) return 'the viewer';
  const first = path.split('/').filter(Boolean)[0];
  return first && /^[a-z]{1,12}$/.test(first) ? `the ${first} page` : 'the start page';
}

export interface ReportDraft {
  kind: ReportKind;
  /** What the person typed. */
  said: string;
  /** What the app said. */
  seen: string;
  facts: [string, string][];
}

/**
 * An address that opens GitHub's own new issue form with the report written
 * in, for someone who would rather file it from their own account, and for
 * when this copy of the app can't take reports.
 */
export function issueLink(draft: ReportDraft): string {
  const first = (draft.said || draft.seen).split('\n').find((l) => l.trim()) ?? '';
  const body = [
    draft.said,
    draft.seen ? `What the app said:\n\n    ${draft.seen.replace(/\n/g, '\n    ')}` : '',
    draft.facts.length ? draft.facts.map(([label, value]) => `- ${label}: ${value}`).join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const query = new URLSearchParams({ title: first.slice(0, 90), body: body.slice(0, 5000) });
  return `${SOURCE.repository}/issues/new?${query}`;
}
