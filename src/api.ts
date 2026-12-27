// Talking to the OpenFieldView Worker (worker/index.ts): accounts and field books.

import type { AiLayer } from './aigeo';

export interface User {
  id: number;
  email: string;
  isAdmin: boolean;
  /** Photos upload as they are, instead of being shrunk first. */
  keepOriginals: boolean;
  /** The unit lengths are shown in (src/unitpref.ts); null until they choose, which shows US survey feet. */
  units: 'sft' | 'm' | null;
  usedBytes: number;
  limitBytes: number;
}

export interface Session {
  user: User | null;
  signupsPaused: boolean;
  turnstileSiteKey: string | null;
  /** The admin has switched the Report a problem form off. */
  reportsPaused?: boolean;
  /** What a new, free account holds. */
  freeLimitBytes?: number;
  /** Where the person signed in can ask for more space (src/morespace.ts); null for the admin, or with nowhere to write to. */
  spaceEmail?: string | null;
}

/** What the map page works out about a book, kept with it for its card. */
export interface BookSummary {
  points?: number;
  /**
   * What the map shows when the book is opened, [west, south, east, north] in
   * degrees: the points measured on the job, without keyed-in control miles
   * away. The page goes there at once, before the files have arrived.
   */
  frame?: [number, number, number, number];
  /** [west, south, east, north] in degrees. */
  bounds?: [number, number, number, number];
  /** Short description of the coordinate system the data is in. */
  crs?: string;
  /**
   * Where the owner is, as their browser names it (America/Los_Angeles): what
   * an assistant adds through the connector is filed under the owner's day.
   */
  timeZone?: string;
}

/**
 * What the showcase page says about a field book of simulated data. Only an
 * administrator can give a book this. A book that has it is listed on the
 * showcase page, and its own page says that its data is made up.
 */
/** A stop of the guided tour (/tour): a showcase book opened at one thing worth seeing. */
export interface TourStop {
  /** Where it comes among the stops of every book: lowest first. */
  n: number;
  title: string;
  text: string;
  /** One thing to do there. */
  try?: string;
  /** The day of the book it opens on, 2026-09-15; the latest without one. */
  day?: string;
  /** What its address asks of the book's page (src/pagelink.ts): point=101&basemap=satellite. */
  link?: string;
  /** The control it points at (src/tourcard.ts). */
  mark?: string;
  /** What it is an example of, for the home page to link to: civil3d. */
  topic?: string;
}

export interface Showcase {
  /** The kind of survey: Boundary and topographic survey. */
  kind: string;
  state: string;
  place: string;
  /** One line for its card. */
  blurb: string;
  /** A paragraph or two, a blank line between them: what the job is, what in it is real and what is made up. */
  about: string;
  /** The public data it was built on. */
  sources: string[];
  /** Things worth trying in it. */
  tour: string[];
  /** What the guided tour shows in this book (src/tourstops.ts). */
  stops?: TourStop[];
  /** Where it comes among the others: lowest first. */
  order: number;
  /** Set when its card shows a picture chosen for it (showcase/covers): the page draws no other over it. */
  cover?: string;
}

export interface Book {
  id: string;
  name: string;
  /** Coordinate system for files that don't say theirs: an EPSG code or proj4 string. */
  crs: string | null;
  summary: BookSummary | null;
  hasPassword: boolean;
  /** Whoever can open the book can add files to it. Off, only its owner can. */
  crewUploads: boolean;
  /**
   * The view password, for Share to show the crew. Sent only with one book,
   * to someone who can already open it; null for a password set before
   * passwords were kept, until the owner sets it again.
   */
  viewPassword?: string | null;
  hasThumb: boolean;
  /** Its link card has been drawn: the picture a link to it shows when it's texted or posted (src/linkcard.ts). */
  hasLinkCard?: boolean;
  /** Set for a book of simulated data that is in the showcase. */
  showcase?: Showcase | null;
  createdAt: string;
  updatedAt: string;
}

/** A field book as the showcase page lists it. */
export interface ShowcaseBook extends Book {
  showcase: Showcase;
  files: number;
  days: number;
}

export interface BookCard extends Book {
  bytes: number;
  files: number;
  days: number;
  lastDay: string | null;
}

export type FileKind = 'survey' | 'overlay' | 'drawing' | 'library' | 'geoid' | 'photo' | 'other';

/** One uploaded version of a file. Versions of the same file share logicalId. */
export interface BookFile {
  id: number;
  logicalId: string;
  name: string;
  kind: FileKind;
  size: number;
  /** Its size on the device, when it was shrunk before upload (photos). */
  sourceSize: number | null;
  sha256: string;
  /** The day it was filed under, YYYY-MM-DD, in the uploader's own time zone. */
  day: string;
  /** When it was uploaded, UTC: also its folder in storage. */
  stamp: string;
  createdAt: string;
  /** The book keeps this survey file's points as a table too, for the AI connector. */
  hasPoints: boolean;
}

/** A key the book's owner gives an assistant to add AI layers with (worker/ailayers.ts). */
export interface AiKey {
  id: number;
  label: string;
  key: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface BookView {
  book: Book & { owner: boolean };
  files: BookFile[];
  /** What AI assistants added to the book: kept, and shown, apart from its files. */
  aiLayers?: AiLayer[];
  /** Whether files can be added from here: by the owner, and by whoever can open the book when `crewUploads` is on. */
  canAdd: boolean;
  /** The owner has photos kept as they were taken. */
  keepOriginals: boolean;
  /** Only for the book's owner. */
  usage: {
    usedBytes: number;
    limitBytes: number;
    keepOriginals: boolean;
    /** The owner's address, for the Request more space email. */
    email?: string;
    /** Where to ask for more space (src/morespace.ts); null for the admin, or with nowhere to write to. */
    spaceEmail?: string | null;
  } | null;
}

export interface PlannedUpload {
  name: string;
  /** duplicate: the book already has these exact bytes. */
  action: 'duplicate' | 'version' | 'new';
  /** The file it duplicates or is a newer version of. */
  of: string | null;
  reason: 'name' | 'content' | null;
  logicalId: string;
  fileId: number | null;
}

export interface AdminUser {
  id: number;
  email: string;
  isAdmin: boolean;
  disabled: boolean;
  /** null: the site's default. */
  limitBytes: number | null;
  keepOriginals: boolean;
  usedBytes: number;
  books: number;
  createdAt: string;
  lastLoginAt: string | null;
}

/** A feature library (.fxl) the site's admin shares with everyone. */
export interface SharedLibrary {
  /** Its file name without ".fxl", which is what a job says it was coded with. */
  name: string;
  size: number;
  sha256: string;
  /** How many feature codes it defines, as counted when it was added. */
  features: number | null;
  updatedAt: string;
}

/** A problem someone reported from the app (worker/report.ts). */
export interface ProblemReport {
  id: number;
  createdAt: string;
  kind: string;
  /** The issue as filed on GitHub, or as it would have been. */
  title: string;
  body: string;
  /** Who sent it, when they were signed in. Never part of the issue. */
  email: string | null;
  issueNumber: number | null;
  issueUrl: string | null;
  fileName: string | null;
  /** Null when no file was sent, or it never arrived. */
  fileSize: number | null;
}

/** A place a server of your own keeps files in: a folder on it, or a Cloudflare R2 bucket. Never with the bucket's secret. */
export type StoragePlace = { kind: 'folder'; path: string } | { kind: 'r2'; account: string; bucket: string; accessKeyId: string };

/** Where a server of your own keeps files (docs/own-server.md). */
export interface AdminStorage {
  /** Where new files go. */
  place: StoragePlace;
  /** Places used before: files uploaded then are still read from them. */
  earlier: StoragePlace[];
  /** The folder the server started out with. */
  defaultFolder: string;
  /** Room left on the folder's disk; null for a bucket, or when the disk doesn't say. */
  freeBytes: number | null;
  /** Why the folder can't be used just now. */
  problem: string | null;
}

/** What the admin types to change the place. The secret can be left out to keep the one saved with the same key. */
export type StorageChange = { kind: 'folder'; path: string } | { kind: 'r2'; account: string; bucket: string; accessKeyId: string; secretAccessKey?: string };

export interface AdminOverview {
  users: AdminUser[];
  settings: {
    signupsPaused: boolean;
    defaultLimitBytes: number;
    siteCapBytes: number;
    reportsPaused: boolean;
    /** The address typed for requests for more space; '' sends them to the admin's own. */
    spaceEmail: string;
  };
  /** The admin's own address from the Worker's secrets, when mail can reach it. */
  adminMailbox: string | null;
  siteBytes: number;
  turnstile: boolean;
  libraries: SharedLibrary[];
  /** The newest hundred. */
  reports: ProblemReport[];
  /** Whether the Worker has a GitHub token to file reports with. */
  reportsToGitHub: boolean;
  /** owner/name of the repository they are filed on. */
  reportsRepo: string;
  /** Null on Cloudflare, where the files are in the bucket wrangler.jsonc names. */
  storage?: AdminStorage | null;
}

/** An answer from the API that isn't a success, with what it said. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/**
 * A reading that failed on the way rather than by the server's choice: the
 * connection dropped (a phone moving between Wi-Fi and cellular, a tab put in
 * the background), or Cloudflare or the database had a moment. Asking again
 * usually works.
 */
const passing = (e: unknown) =>
  e instanceof ApiError &&
  [0, 500, 502, 503, 504].includes(e.status) &&
  // A copy of the site with no database says so with a 503, and always will.
  !e.data.noStorage &&
  // A device that knows it's offline is told so at once.
  !(typeof navigator !== 'undefined' && navigator.onLine === false);

/** How long to wait before each further try of a reading, in ms. */
export const RETRY_DELAYS = [700, 2000];

/** `body` goes as JSON, or as it is when it's a file. A GET that fails on the way is tried again. */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await callOnce<T>(method, path, body);
    } catch (e) {
      if (method !== 'GET' || tries >= RETRY_DELAYS.length || !passing(e)) throw e;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[tries]));
    }
  }
}

async function callOnce<T>(method: string, path: string, body?: unknown): Promise<T> {
  const file = typeof Blob !== 'undefined' && body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined || file ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : file ? (body as Blob) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Couldn't reach OpenFieldView. Check your connection and try again.", 0);
  }
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    // Not JSON: the status has to do.
  }
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `The server answered ${res.status}.`, res.status, data);
  return data as T;
}

export const api = {
  session: () => call<Session>('GET', '/session'),
  /** Where other devices reach a server of your own (worker/index.ts). */
  network: () => call<{ addresses: string[] }>('GET', '/network'),
  signUp: (email: string, password: string, turnstile?: string) => call<{ user: User }>('POST', '/signup', { email, password, turnstile }),
  signIn: (email: string, password: string) => call<{ user: User }>('POST', '/signin', { email, password }),
  signOut: () => call<{ ok: true }>('POST', '/signout', {}),
  changePassword: (current: string, next: string) => call<{ ok: true }>('POST', '/account/password', { current, next }),
  accountSettings: (change: { keepOriginals?: boolean; units?: 'sft' | 'm' }) => call<{ user: User }>('POST', '/account/settings', change),
  deleteAccount: (password: string) => call<{ ok: true }>('POST', '/account/delete', { password }),

  books: () => call<{ books: BookCard[] }>('GET', '/books'),
  createBook: (name: string) => call<{ book: Book }>('POST', '/books', { name }),
  book: (id: string) => call<BookView>('GET', `/books/${id}`),
  unlockBook: (id: string, password: string) => call<{ ok: true }>('POST', `/books/${id}/unlock`, { password }),
  /** The showcase's field books of simulated data, in the order to show them. Needs no account. */
  showcase: () => call<{ books: ShowcaseBook[] }>('GET', '/showcase'),
  updateBook: (
    id: string,
    change: { name?: string; viewPassword?: string | null; crewUploads?: boolean; crs?: string | null; summary?: BookSummary; showcase?: Showcase | null },
  ) =>
    call<{ book: Book & { owner: boolean } }>('PATCH', `/books/${id}`, change),
  deleteBook: (id: string) => call<{ ok: true }>('DELETE', `/books/${id}`),
  /** Up to PLAN_SIZE files at a time. `stamp` puts a later call's files in the first call's folder. */
  planUpload: (id: string, day: string, files: { name: string; size: number; sourceSize?: number; sha256: string; signature?: string }[], stamp?: string) =>
    call<{ stamp: string; day: string; files: PlannedUpload[] }>('POST', `/books/${id}/uploads`, { day, files, stamp }),
  deleteFile: (id: string, file: number, allVersions = false) =>
    call<{ ok: true; deleted: number }>('DELETE', `/books/${id}/files/${file}${allVersions ? '?versions=all' : ''}`),
  /** Keep a survey file's points beside it as a table (src/pointtable.ts), which the AI connector answers from. */
  sendPoints: (id: string, file: number, table: string) =>
    call<{ file: BookFile }>('PUT', `/books/${id}/files/${file}/points`, new Blob([table], { type: 'text/tab-separated-values' })),
  /** Make a version its own file ('none'), or a version of another file. */
  setVersionOf: (id: string, file: number, versionOf: string) => call<{ file: BookFile }>('PATCH', `/books/${id}/files/${file}`, { versionOf }),

  /** The book's AI layers, and for its owner, the keys that let an assistant add them. */
  aiLayers: (id: string) => call<{ layers: AiLayer[]; keys?: AiKey[] }>('GET', `/books/${id}/ai`),
  deleteAiLayer: (id: string, layer: string) => call<{ ok: true; deleted: number }>('DELETE', `/books/${id}/ai/${layer}`),
  /** Delete the AI layers filed under a run of days (either end open). */
  deleteAiLayers: (id: string, from?: string, to?: string) =>
    call<{ ok: true; deleted: number }>('DELETE', `/books/${id}/ai?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(!from && !to ? { from: '0000-00-00' } : {}) })}`),
  /** The owner changes the plan's drafting (an item taken off), or takes the last change back. */
  saveDrafting: (id: string, drafting: unknown, madeBy?: string) => call<{ layer: AiLayer; file: unknown }>('PUT', `/books/${id}/drafting`, { drafting, madeBy }),
  undoDrafting: (id: string) => call<{ layer: AiLayer; file: unknown }>('POST', `/books/${id}/drafting/undo`),
  makeAiKey: (id: string, label?: string) => call<{ key: string; keys: AiKey[] }>('POST', `/books/${id}/ai-keys`, { label }),
  deleteAiKey: (id: string, key: number) => call<{ ok: true }>('DELETE', `/books/${id}/ai-keys/${key}`),

  admin: () => call<AdminOverview>('GET', '/admin/overview'),
  adminSettings: (change: Partial<AdminOverview['settings']>) => call<{ ok: true }>('PUT', '/admin/settings', change),
  adminUser: (id: number, change: { disabled?: boolean; limitBytes?: number | null; password?: string; keepOriginals?: boolean }) =>
    call<{ ok: true }>('PATCH', `/admin/users/${id}`, change),
  adminDeleteUser: (id: number) => call<{ ok: true }>('DELETE', `/admin/users/${id}`),

  /** On a server of your own: change where new files are kept. The place is tried out first. */
  adminStorage: (change: StorageChange) => call<{ storage: AdminStorage }>('PUT', '/admin/storage', change),
  /** The buckets an R2 token can see, to pick one from. */
  adminBuckets: (account: { account: string; accessKeyId: string; secretAccessKey?: string }) => call<{ buckets: string[] }>('POST', '/admin/storage/buckets', account),
  /** Stop reading from a place files were kept in before. */
  adminForgetStorage: (index: number) => call<{ storage: AdminStorage }>('DELETE', `/admin/storage/earlier/${index}`),

  /** The feature libraries the admin shares with everyone. No account needed. */
  libraries: () => call<{ libraries: SharedLibrary[] }>('GET', '/libraries'),
  /** Add a shared library, or replace the one of the same name. */
  adminAddLibrary: (name: string, file: Blob, features: number) =>
    call<{ library: SharedLibrary; replaced: boolean }>('PUT', `/admin/libraries/${encodeURIComponent(name)}?features=${features}`, file),
  adminDeleteLibrary: (name: string) => call<{ ok: true }>('DELETE', `/admin/libraries/${encodeURIComponent(name)}`),

  /** File a report on GitHub that isn't there yet. */
  adminFileReport: (id: number) => call<{ issue: { number: number; url: string } }>('POST', `/admin/reports/${id}/issue`, {}),
  /** Take a report and its file off this site. Its issue on GitHub stays. */
  adminDeleteReport: (id: number) => call<{ ok: true }>('DELETE', `/admin/reports/${id}`),
};

/** Where the admin downloads the file sent with a report. */
export const reportFileUrl = (id: number) => `/api/admin/reports/${id}/file`;

/** The most files the server plans in one call. */
export const PLAN_SIZE = 50;

export const fileUrl = (book: string, file: number) => `/api/books/${book}/files/${file}`;
/** An AI layer's shapes, copied points or image. Its address changes when the layer does, so a browser can keep its copy. */
export const aiLayerUrl = (book: string, layer: Pick<AiLayer, 'id' | 'updatedAt'>) => `/api/books/${book}/ai/${layer.id}?v=${encodeURIComponent(layer.updatedAt)}`;
/** Where a shared library's file is. The address changes when the library is replaced, so a browser can keep its copy. */
export const libraryUrl = (l: Pick<SharedLibrary, 'name' | 'sha256'>) => `/api/libraries/${encodeURIComponent(l.name)}?v=${l.sha256.slice(0, 16)}`;
export const thumbUrl = (book: Book) => `/api/books/${book.id}/thumbnail?v=${encodeURIComponent(book.updatedAt)}`;

/** Send one planned file's bytes. `progress` gets the fraction sent so far. */
export function sendFile(book: string, fileId: number, bytes: Blob, progress?: (fraction: number) => void): Promise<BookFile> {
  // XMLHttpRequest, because fetch can't report upload progress.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', fileUrl(book, fileId));
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && progress?.(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError("Couldn't reach OpenFieldView. Check your connection and try again.", 0));
    xhr.onload = () => {
      const data = (xhr.response ?? {}) as Record<string, unknown>;
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.file as BookFile);
      else reject(new ApiError(typeof data.error === 'string' ? data.error : `The server answered ${xhr.status}.`, xhr.status, data));
    };
    xhr.send(bytes);
  });
}

export async function sendThumbnail(book: string, jpeg: Blob): Promise<void> {
  await fetch(`/api/books/${book}/thumbnail`, { method: 'PUT', body: jpeg, credentials: 'same-origin' });
}

/** Keep the book's link card. True once the server has it. */
export async function sendLinkCard(book: string, jpeg: Blob): Promise<boolean> {
  const res = await fetch(`/api/books/${book}/link-card.jpg`, { method: 'PUT', body: jpeg, credentials: 'same-origin' });
  return res.ok;
}

/** A book's address, /b/k7m2xq, or one day of it, /b/k7m2xq/2026-12-19. */
export function bookPath(book: Pick<Book, 'id'>, day?: string): string {
  return `/b/${book.id}${day ? `/${day}` : ''}`;
}

/** The book id and day in an address like /b/k7m2xq/2026-12-19. */
export function parseBookPath(path: string): { id: string; day?: string } | undefined {
  const m = /^\/b\/([a-z0-9]+)(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/i.exec(path);
  return m ? { id: m[1].toLowerCase(), day: m[2] } : undefined;
}

/** Today's date where the person is, YYYY-MM-DD. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Sat, Dec 19, 2026" for a YYYY-MM-DD day. */
export function formatDay(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}
