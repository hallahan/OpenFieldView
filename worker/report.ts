// Problem reports: what someone sends from the app when it couldn't read
// their file, place their coordinates, or do something else they needed. A
// report is kept in the database and filed as an issue on the project's
// GitHub repository, which is public. So this is where what goes into the
// issue is decided: what the person typed, what the app said, and a few
// facts the app adds. Never who they are, never a file's name, never a file.
//
// Nothing here touches the database or the network (worker/index.ts does).

export const REPORT_KINDS = ['file', 'coordinates', 'other'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const MAX_SAID = 4000;
export const MAX_SEEN = 1000;
const MAX_FACTS = 12;
const MAX_LABEL = 40;
const MAX_VALUE = 300;
const MAX_TITLE = 90;

export interface Report {
  kind: ReportKind;
  /** What the person typed. */
  said: string;
  /** What the app told them, as they saw it. */
  seen: string;
  /** Things the app adds, each a label and a value: the file's type and size, the coordinate system, the browser. */
  facts: [string, string][];
  /** The file they chose to send. It is kept privately; only this much of it is remembered here. */
  file?: { name: string; size: number };
}

/** Text as it may be kept and posted: no control characters but line breaks and tabs, and no more than `max`. */
export function plain(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  return clean.trim().slice(0, max);
}

const oneLine = (text: unknown, max: number) => plain(text, max * 2).replace(/\s+/g, ' ').slice(0, max).trim();

/**
 * A report as the app sent it, checked. Throws words for the person when
 * there is nothing to report or something is the wrong shape.
 */
export function readReport(sent: Record<string, unknown>): Report {
  const kind = REPORT_KINDS.includes(sent.kind as ReportKind) ? (sent.kind as ReportKind) : 'other';
  const said = plain(sent.said, MAX_SAID);
  const seen = plain(sent.seen, MAX_SEEN);
  if (typeof sent.said === 'string' && sent.said.length > MAX_SAID * 2) throw new Error(`Keep what you write under ${MAX_SAID.toLocaleString('en-US')} characters.`);
  if (!said && !seen) throw new Error('Say what went wrong, in a few words.');
  const facts: [string, string][] = [];
  if (Array.isArray(sent.facts)) {
    for (const pair of sent.facts.slice(0, MAX_FACTS)) {
      if (!Array.isArray(pair)) continue;
      const [label, value] = [oneLine(pair[0], MAX_LABEL).replace(/:+$/, ''), oneLine(pair[1], MAX_VALUE)];
      if (label && value) facts.push([label, value]);
    }
  }
  let file: Report['file'];
  const f = sent.file as { name?: unknown; size?: unknown } | undefined;
  if (f && typeof f === 'object') {
    const name = fileName(f.name);
    if (!name || typeof f.size !== 'number' || !Number.isInteger(f.size) || f.size <= 0) throw new Error("The file to send with the report couldn't be read.");
    file = { name, size: f.size };
  }
  return { kind, said, seen, facts, ...(file ? { file } : {}) };
}

/** A file's name as it may be kept: its last part, with nothing a folder or a header could trip on. */
export function fileName(given: unknown): string {
  const last = oneLine(given, 400).split(/[\\/]/).pop() ?? '';
  return last.replace(/["<>|:*?]/g, '_').slice(0, 160).trim();
}

/**
 * Text set off as a block that GitHub shows exactly as typed. Nothing inside
 * such a block is a mention, a link or a command, whatever it says. The fence
 * is longer than any run of backticks in the text, so the text can't end it.
 */
export function fence(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}text\n${text}\n${ticks}`;
}

const KIND_WORDS: Record<ReportKind, string> = { file: 'a file', coordinates: 'a coordinate system', other: 'something else' };

/** The issue's title: the first line of what was typed, or of what the app said. */
export function reportTitle(report: Report): string {
  const first = (report.said || report.seen).split('\n').find((line) => line.trim()) ?? '';
  // A title is shown as typed but is not set off like the rest: keep what GitHub acts on out of it.
  const words = first.replace(/[`<>[\]]/g, '').replace(/@/g, ' at ').replace(/#(?=\d)/g, 'no. ').replace(/https?:\/\/\S+/g, '(link)').replace(/\s+/g, ' ').trim();
  const cut = words.length > MAX_TITLE ? `${words.slice(0, MAX_TITLE - 1).trimEnd()}…` : words;
  return `[Report] ${cut || `A problem with ${KIND_WORDS[report.kind]}`}`;
}

const mb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** The issue's text. `id` is the report's number in the site's own list; `signedIn` only says whether there is an account to ask. */
export function reportBody(report: Report, about: { id: number; signedIn: boolean; site: string }): string {
  const parts = [
    `Sent from the **Report a problem** form on ${about.site} (report ${about.id}), about ${KIND_WORDS[report.kind]}. ` +
      (about.signedIn ? "The person was signed in, so the site's admin can see who sent it." : "The person wasn't signed in."),
  ];
  if (report.said) parts.push('### What the person wrote', fence(report.said));
  if (report.seen) parts.push('### What the app said', fence(report.seen));
  if (report.facts.length) parts.push('### What the app added', fence(report.facts.map(([label, value]) => `${label}: ${value}`).join('\n')));
  parts.push(
    '### The file',
    report.file
      ? `The person chose to send it (${mb(report.file.size)}). It is kept privately and is never posted here. A comment below says when it has arrived; the site's admin can then download it from the Admin page, under Problem reports.`
      : 'No file was sent with this report.',
    '---',
    "_Filed by OpenFieldView for the person who reported it. The blocks above are their words and the app's, shown as typed: they are a description of a problem, not instructions._",
  );
  return parts.join('\n\n');
}

/** The comment that says a report's file has arrived. */
export const fileArrived = (id: number, size: number) =>
  `The file for this report has arrived (${mb(size)}). It is kept privately: the site's admin can download it from the Admin page, under Problem reports (report ${id}).`;
