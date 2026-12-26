// The OpenFieldView Worker: accounts, the admin page's API and field books.
// Accounts and the list of files live in D1; the files themselves live in R2.
// Everything that isn't under /api is the built app in dist/.

import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { ToolError } from '../src/pointtable';
import { checkPassword, hashPassword, hex, hmacHex, needsRehash, randomId, randomToken, sameSecret, sha256, sha256Hex } from './crypto';
import { SOURCE } from '../src/toolspec';
import { answerLink, guideResponse, handleMcp, type McpBackend, type McpFile } from './mcp';
import { bookText, PAGE_POINTS, PAGE_TABLE_BYTES, partOfTable, tablesToRead, type TextTable } from './booktext';
import { linkPreview, type PreviewBook } from './linkpreview';
import { AI_BYTES_OF_SITE, AI_BYTES_OF_USER, aiRoutes, aiStore, bookLayers, forgetBook, forgetUser, keyOpens, type AiHelpers } from './ailayers';
import { fileArrived, readReport, reportBody, reportTitle } from './report';
import { ensureSchema } from './schema';
import { accountId, listBuckets, validBucket } from './r2s3';
import { checkFolder, choosePlace, deletePrefix, forgetPlace, lazyStore, onOwnServer, placeJson, places, storeFor, tryPlace, type Place, type Store } from './storage';
import { decide, kindOf, packSignature, safeFileName, slugify, unpackSignature, type Existing } from './versions';

export interface Env {
  DB: D1Database;
  /** The bucket the files are in, on Cloudflare (wrangler.jsonc). */
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  /**
   * Only on a server of your own (docs/own-server.md): the folders of the
   * machine the site runs on. There the admin chooses where files are kept,
   * and BUCKET is not used (worker/storage.ts).
   */
  LOCAL_FILES?: Fetcher;
  /** Only on a server of your own: the folder files are kept in until the admin chooses another place. */
  FILES_FOLDER?: string;
  /** The one account that gets the admin page. Set as a secret, not in the repo. */
  ADMIN_EMAIL?: string;
  /** Creates the admin account the first time it signs in with this password. */
  ADMIN_PASSWORD?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  /** Set on a pull request's preview, which is a separate copy of the site (scripts/preview-storage.mjs). */
  PREVIEW?: string;
  /** Only on a preview whose database and bucket couldn't be made. */
  PREVIEW_STORAGE_ERROR?: string;
  /**
   * Files problem reports as issues: a GitHub token that may write issues on
   * GITHUB_REPO and nothing else. A secret. Without it reports are only kept
   * for the admin page.
   */
  GITHUB_TOKEN?: string;
  /** owner/name of the repository reports are filed on. Left out: the project's own. */
  GITHUB_REPO?: string;
  /** Where GitHub's API is. Only the tests set it. */
  GITHUB_API?: string;
}

interface UserRow {
  id: number;
  email: string;
  pass_hash: string;
  is_admin: number;
  disabled: number;
  limit_bytes: number | null;
  keep_originals: number;
  /** The unit lengths are shown in, 'sft' or 'm'; null until they choose. */
  units: string | null;
  created_at: string;
  last_login_at: string | null;
}

interface BookRow {
  id: string;
  user_id: number;
  name: string;
  slug: string;
  view_pass_hash: string | null;
  view_pass: string | null;
  crs: string | null;
  summary: string | null;
  has_thumb: number;
  /** When the owner's page last drew the book's link card (link-card.jpg beside its files); null before then. */
  link_card_at: string | null;
  /** 1: whoever can open the book can add files to it. 0: only its owner. */
  crew_uploads: number;
  /** What the showcase page says about the book, as JSON; null for a book that isn't in the showcase. */
  showcase: string | null;
  created_at: string;
  updated_at: string;
}

interface FileRow {
  id: number;
  book_id: string;
  logical_id: string;
  name: string;
  kind: string;
  size: number;
  src_size: number | null;
  sha256: string;
  r2_key: string;
  stamp: string;
  day: string;
  signature: string | null;
  ready: number;
  created_at: string;
  /** The size of its table of points in the bucket; null when it has none. */
  points_size: number | null;
}

interface ReportRow {
  id: number;
  created_at: string;
  user_id: number | null;
  kind: string;
  title: string;
  body: string;
  issue_number: number | null;
  issue_url: string | null;
  upload_hash: string | null;
  file_name: string | null;
  file_wanted: number | null;
  file_size: number | null;
  r2_key: string | null;
}

interface LibraryRow {
  name: string;
  size: number;
  sha256: string;
  r2_key: string;
  features: number | null;
  updated_at: string;
}

type App = { Bindings: Env; Variables: { user?: UserRow; files?: Store } };
type Ctx = Context<App>;

const MB = 1024 * 1024;
const DEFAULTS = {
  /** What a new account may store. */
  default_limit_bytes: 100 * MB,
  /**
   * What the whole site may store. R2's first 10 GB are free; filled to this
   * cap it costs under 2 dollars a month (docs/cloudflare-hosting.md).
   */
  site_cap_bytes: 100 * 1024 * MB,
  signups_paused: 0,
  /** The admin's switch for the Report a problem form. */
  reports_paused: 0,
};
/** Cloudflare caps a request body at 100 MB on the free and pro plans. */
const MAX_FILE_BYTES = 95 * MB;
const MAX_THUMB_BYTES = 400 * 1024;
/**
 * The picture a link to a book shows in a chat or a post. Kept small, as
 * some chat apps leave a big one out; the owner's page saves it to fit.
 */
const MAX_LINK_CARD_BYTES = 400 * 1024;
/** The file someone sends with a problem report. */
const MAX_REPORT_FILE_BYTES = 50 * MB;
/** Reports from one network in an hour, and from everyone in a day: each is an issue on GitHub in the project's name. */
const MAX_REPORTS_AN_HOUR = 5;
const MAX_REPORTS_A_DAY = 60;
/** Where the files sent with problem reports are kept in the bucket. Only the admin can read them. */
const REPORT_PREFIX = 'reports/';
/** A survey file's points as a table: about 80 bytes a point. */
const MAX_POINTS_BYTES = 4 * MB;
/** The kinds of file that hold points: jobs and points files, and drawings with COGO points. */
const POINT_KINDS = ['survey', 'drawing'];
/**
 * Where the feature libraries the admin shares with everyone are kept in the
 * bucket. Every account's folder is an email address, so has an @: this can
 * never be one.
 */
const LIBRARY_PREFIX = 'shared/feature-libraries/';
/** The big agency libraries are a few megabytes. */
const MAX_LIBRARY_BYTES = 20 * MB;
const MAX_LIBRARIES = 50;
const MAX_BOOKS = 200;
/**
 * Letters in a new field book's code, which is its whole address: /b/k7m2xq.
 * Books are public unless they have a password, so the code is all that
 * keeps a stranger from opening one: 6 letters is about 890 million addresses.
 */
const BOOK_ID_LENGTH = 6;
/** Files in one planning call. The app plans a bigger upload in several. */
const MAX_FILES_PER_UPLOAD = 50;
/**
 * Files one account may add in a day. Far more than a crew's photos, and it
 * keeps a script that uploads and deletes in a loop inside R2's free writes.
 */
const MAX_FILES_PER_DAY = 3000;
/** Point hashes kept per file to recognize a new version of it. */
const MAX_SIGNATURE = 4000;
/** Addresses with no book behind them that one network may ask for in ten minutes. */
const MAX_MISSES = 30;
/**
 * The same for the connector for AI apps, counted apart and set higher: an
 * app's servers ask for all of its users from a few addresses.
 */
const MCP_MAX_MISSES = 60;
/** Wrong passwords for one book from one address in ten minutes. */
const MAX_UNLOCK_TRIES = 20;
const SESSION_COOKIE = 'ofv_session';
const SESSION_DAYS = 30;
/** An upload that was planned but never arrived stops counting after this. */
const PENDING_MINUTES = 60;

const app = new Hono<App>();

// ------------------------------------------------------------------ helpers

const now = () => new Date().toISOString();
const fail = (c: Ctx, status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503 | 507, error: string, extra: Record<string, unknown> = {}) =>
  c.json({ error, ...extra }, status);

async function body(c: Ctx): Promise<Record<string, unknown>> {
  try {
    const v = await c.req.json();
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function cleanEmail(v: unknown): string | undefined {
  const s = str(v, 254)?.trim().toLowerCase();
  // No slashes: the address is the top folder of the account's files in R2.
  return s && EMAIL.test(s) && !/[/\\]/.test(s) ? s : undefined;
}

const passwordProblem = (p: string | undefined) =>
  !p || p.length < 8 ? 'Use a password of at least 8 characters.' : p.length > 200 ? 'That password is too long.' : undefined;

async function setting(db: D1Database, key: keyof typeof DEFAULTS): Promise<number> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) ? n : DEFAULTS[key];
}

const putSetting = (db: D1Database, key: string, value: string | number) =>
  db
    .prepare('INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2')
    .bind(key, String(value))
    .run();

/** Mail domains that can't take mail: a server of your own signs its admin in as admin@openfieldview.local. */
const NO_MAIL = /\.(local|localhost|lan|internal|home\.arpa|test|invalid|example)$/i;

/** The admin's own address from the Worker's secrets, when mail can reach it. */
function adminMailbox(env: Env): string | null {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  return email && EMAIL.test(email) && !NO_MAIL.test(email) ? email : null;
}

/** The address typed on the Admin page for requests for more space; '' when none is. */
async function typedSpaceEmail(db: D1Database): Promise<string> {
  return (await db.prepare("SELECT value FROM settings WHERE key = 'space_email'").first<{ value: string }>())?.value ?? '';
}

/**
 * Where someone's request for more space goes: the address on the Admin
 * page, or else the admin's own. Null for the admin, who sets their own
 * limit, and when there is nowhere to write to.
 */
async function spaceEmailFor(c: Ctx, user: UserRow): Promise<string | null> {
  if (user.is_admin) return null;
  return (await typedSpaceEmail(c.env.DB)) || adminMailbox(c.env);
}

/** The key that signs "this browser knows the book's password" cookies. */
async function cookieSecret(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'cookie_secret'").first<{ value: string }>();
  if (row) return row.value;
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('cookie_secret', ?)").bind(randomToken()).run();
  return (await db.prepare("SELECT value FROM settings WHERE key = 'cookie_secret'").first<{ value: string }>())!.value;
}

/** Count a try (or `by` of them) against a limit. False once there have been too many in the window. */
async function allow(db: D1Database, key: string, limit: number, windowSeconds: number, by = 1): Promise<boolean> {
  const t = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `INSERT INTO rate (key, window_start, count) VALUES (?1, ?2, ?4)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate.window_start + ?3 <= ?2 THEN ?4 ELSE rate.count + ?4 END,
         window_start = CASE WHEN rate.window_start + ?3 <= ?2 THEN ?2 ELSE rate.window_start END
       RETURNING count`,
    )
    .bind(key, t, windowSeconds, by)
    .first<{ count: number }>();
  return (row?.count ?? by) <= limit;
}

/** Whether a limit has already been passed, without counting a try. */
async function over(db: D1Database, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const row = await db.prepare('SELECT window_start, count FROM rate WHERE key = ?').bind(key).first<{ window_start: number; count: number }>();
  return !!row && row.window_start + windowSeconds > Math.floor(Date.now() / 1000) && row.count >= limit;
}

const clientIp = (c: Ctx) => c.req.header('cf-connecting-ip') ?? 'local';
const isHttps = (c: Ctx) => new URL(c.req.url).protocol === 'https:';

async function startSession(c: Ctx, userId: number) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now(), expires.toISOString())
    .run();
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: isHttps(c), sameSite: 'Lax', path: '/', expires });
}

async function usedBytes(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare(`SELECT (SELECT COALESCE(SUM(f.size + COALESCE(f.points_size, 0)), 0) FROM files f JOIN books b ON b.id = f.book_id WHERE b.user_id = ?1) + (${AI_BYTES_OF_USER}) AS n`)
    .bind(userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Everything in the bucket: every account's files, the shared feature libraries and the files sent with problem reports. */
async function siteBytes(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(size + COALESCE(points_size, 0)), 0) FROM files) + (SELECT COALESCE(SUM(size), 0) FROM libraries)
         + (SELECT COALESCE(SUM(file_size), 0) FROM reports) + (${AI_BYTES_OF_SITE}) AS n`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function limitFor(db: D1Database, user: UserRow): Promise<number> {
  return user.limit_bytes ?? (await setting(db, 'default_limit_bytes'));
}

async function publicUser(db: D1Database, u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    isAdmin: !!u.is_admin,
    keepOriginals: !!u.keep_originals,
    units: u.units === 'sft' || u.units === 'm' ? u.units : null,
    usedBytes: await usedBytes(db, u.id),
    limitBytes: await limitFor(db, u),
  };
}

/** The top folder of an account's files in the bucket. */
const userPrefix = (email: string) => `${email.toLowerCase()}/`;
const bookPrefix = (email: string, book: Pick<BookRow, 'id' | 'slug'>) => `${userPrefix(email)}${book.id}-${book.slug}/`;

/** Whether this copy of the site has somewhere to keep files. */
const hasStorage = (env: Env) => !!env.BUCKET || onOwnServer(env);

/** Where the files are kept: the bucket on Cloudflare, or the place a server's admin chose (worker/storage.ts). */
function files(c: Ctx): Store {
  let store = c.get('files');
  if (!store) {
    store = lazyStore(() => storeFor(c.env));
    c.set('files', store);
  }
  return store;
}

async function deleteUser(c: Ctx, user: UserRow) {
  const env = c.env;
  await deletePrefix(files(c), userPrefix(user.email));
  await env.DB.batch([
    ...forgetUser(env.DB, user.id),
    env.DB.prepare('DELETE FROM files WHERE book_id IN (SELECT id FROM books WHERE user_id = ?)').bind(user.id),
    env.DB.prepare('DELETE FROM books WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
}

const bookId = (param: string) => param.toLowerCase();

async function findBook(c: Ctx): Promise<BookRow | null> {
  return c.env.DB.prepare('SELECT * FROM books WHERE id = ?').bind(bookId(c.req.param('book') ?? '')).first<BookRow>();
}

const unlockCookie = (id: string) => `ofv_book_${id}`;
const unlockValue = async (db: D1Database, book: BookRow) => hmacHex(await cookieSecret(db), `${book.id}:${book.view_pass_hash}`);

/** Whether this visitor may see the book: its owner, the admin, or anyone who has its password. */
async function canView(c: Ctx, book: BookRow): Promise<boolean> {
  const user = c.get('user');
  if (user && (user.id === book.user_id || user.is_admin)) return true;
  if (!book.view_pass_hash) return true;
  const cookie = getCookie(c, unlockCookie(book.id));
  return !!cookie && (await sameSecret(cookie, await unlockValue(c.env.DB, book)));
}

const owns = (c: Ctx, book: BookRow) => c.get('user')?.id === book.user_id;

/**
 * The account the files added to a book count for, its owner's, when this
 * visitor may add some: whoever can open the book can, signed in or not,
 * unless its owner turned that off. Its link is what a crew is given, and its
 * password keeps out everyone else.
 */
async function mayAdd(c: Ctx, book: BookRow): Promise<UserRow | undefined> {
  if (owns(c, book)) return c.get('user')!;
  if (!book.crew_uploads || !(await canView(c, book))) return undefined;
  const owner = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(book.user_id).first<UserRow>();
  return owner && !owner.disabled ? owner : undefined;
}

/**
 * What the showcase page says about a book of simulated data. Every book in
 * the showcase is made up, so having this is also what makes a book's own
 * page say so.
 */
interface Showcase {
  /** The kind of survey: Boundary and topographic survey. */
  kind: string;
  state: string;
  place: string;
  /** One line for its card. */
  blurb: string;
  /** A paragraph or two, a blank line between them: what the job is, what is real in it and what is made up. */
  about: string;
  /** The public data it was built on. */
  sources: string[];
  /** Things worth trying in it. */
  tour: string[];
  /** What the guided tour shows in this book. */
  stops: TourStop[];
  /** Where it comes among the others: lowest first. */
  order: number;
  /** Set when its card shows a picture chosen for it, by the picture's checksum: the owner's page then draws no other over it. */
  cover?: string;
}

/** A stop of the guided tour (/tour): the book opened at one thing worth seeing. */
interface TourStop {
  /** Where it comes among the stops of every book: lowest first. */
  n: number;
  title: string;
  text: string;
  /** One thing to do there. */
  try?: string;
  /** The day of the book it opens on, 2026-09-15; the latest without one. */
  day?: string;
  /** What its address asks of the book's page: point=101&basemap=satellite. */
  link?: string;
  /** The control it points at, by the page's own name for it. */
  mark?: string;
  /** What it is an example of, for the home page to link to: civil3d. */
  topic?: string;
}

/** Showcase details as sent by an administrator, tidied; undefined when they can't be used. */
function showcaseOf(v: unknown): Showcase | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const text = (x: unknown, max: number) => (typeof x === 'string' && x.trim() && x.length <= max ? x.replace(/\s+/g, ' ').trim() : undefined);
  const list = (x: unknown, most: number, max: number) => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > most) return undefined;
    const out = x.map((item) => text(item, max));
    return out.every((item): item is string => !!item) ? out : undefined;
  };
  const [kind, state, place, blurb] = [text(o.kind, 80), text(o.state, 40), text(o.place, 120), text(o.blurb, 300)];
  // The about text keeps its paragraphs: a blank line between them.
  const about =
    typeof o.about === 'string' && o.about.length <= 4000
      ? o.about
          .split(/\n\s*\n/)
          .map((p) => p.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join('\n\n')
      : '';
  const [sources, tour, stops] = [list(o.sources, 12, 200), list(o.tour, 8, 300), stopsOf(o.stops)];
  const order = o.order === undefined ? 0 : o.order;
  const cover = text(o.cover, 64);
  if (o.cover !== undefined && (!cover || !/^[0-9a-f]+$/.test(cover))) return undefined;
  if (!kind || !state || !place || !blurb || !about || !sources || !tour || !stops || typeof order !== 'number' || !Number.isFinite(order)) return undefined;
  return { kind, state, place, blurb, about, sources, tour, stops, order, ...(cover ? { cover } : {}) };
}

/** The guided tour's stops in a book, tidied; undefined when one can't be used. */
function stopsOf(v: unknown): TourStop[] | undefined {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 6) return undefined;
  const out = v.map((item): TourStop | undefined => {
    const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const { n } = o;
    const text = (x: unknown, max: number, form = /\S/) => (typeof x === 'string' && x.length <= max && form.test(x) ? x.replace(/\s+/g, ' ').trim() : undefined);
    const [title, words] = [text(o.title, 80), text(o.text, 600)];
    const more = { try: text(o.try, 300), day: text(o.day, 10, /^\d{4}-\d{2}-\d{2}$/), link: text(o.link, 200, /^[\w.,:+%=&-]+$/), mark: text(o.mark, 20, /^[\w-]+$/), topic: text(o.topic, 20, /^[\w-]+$/) };
    // What was sent and can't be used is a mistake worth hearing of.
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 99 || !title || !words) return undefined;
    for (const [key, value] of Object.entries(more)) if (o[key] !== undefined && value === undefined) return undefined;
    return { n, title, text: words, ...Object.fromEntries(Object.entries(more).filter(([, value]) => value !== undefined)) };
  });
  return out.every((s): s is TourStop => !!s) ? out : undefined;
}

function parsed(json: string | null): unknown {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    // Leave out what doesn't parse.
    return null;
  }
}

function bookJson(b: BookRow) {
  const summary = parsed(b.summary);
  return {
    id: b.id,
    name: b.name,
    crs: b.crs,
    summary,
    hasPassword: !!b.view_pass_hash,
    crewUploads: !!b.crew_uploads,
    hasThumb: !!b.has_thumb,
    hasLinkCard: !!b.link_card_at,
    showcase: parsed(b.showcase) as Showcase | null,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };
}

const fileJson = (f: FileRow) => ({
  id: f.id,
  logicalId: f.logical_id,
  name: f.name,
  kind: f.kind,
  size: f.size,
  sourceSize: f.src_size,
  sha256: f.sha256,
  day: f.day,
  stamp: f.stamp,
  createdAt: f.created_at,
  /** Its points are kept as a table too, for the AI connector. */
  hasPoints: f.points_size != null,
});

/** Where a survey file's table of points is kept: beside the file. */
export const pointsKey = (f: Pick<FileRow, 'r2_key'>) => `${f.r2_key}.points.tsv`;

/** A file as the connector and the book's page text see it. */
const mcpFile = (f: FileRow): McpFile => ({ id: f.id, logicalId: f.logical_id, name: f.name, kind: f.kind, size: f.size, day: f.day, stamp: f.stamp, pointsSize: f.points_size });

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date no later than tomorrow (UTC), so any time zone's today fits. */
function validDay(v: unknown): string | undefined {
  const s = str(v, 10);
  if (!s || !DAY.test(s)) return undefined;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) return undefined;
  return t <= Date.now() + 86400_000 ? s : undefined;
}

/** "2026-12-20T01-44-14Z": the folder one upload's files share in the bucket. */
const stampNow = () => new Date().toISOString().slice(0, 19).replace(/:/g, '-') + 'Z';

const STAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z$/;
/** An upload folder's name from the app, if it's one this Worker made in the last few hours. */
function validStamp(v: unknown): string | undefined {
  const s = str(v, 20);
  const m = s ? STAMP.exec(s) : null;
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return !Number.isNaN(t) && t <= Date.now() && t > Date.now() - 6 * 3600_000 ? s! : undefined;
}

const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

// ------------------------------------------------------------------ every API request

app.use('/api/*', async (c, next) => {
  // A preview deployed without its own database and bucket (wrangler.jsonc, "previews").
  if (!c.env.DB || !hasStorage(c.env)) {
    // scripts/preview-storage.mjs leaves the reason here when it couldn't set the storage up.
    const why = c.env.PREVIEW_STORAGE_ERROR ? ` (Setting up the preview's storage failed: ${c.env.PREVIEW_STORAGE_ERROR})` : '';
    return fail(c, 503, `This copy of OpenFieldView has no database, so accounts and field books are switched off here. Opening files on this device still works.${why}`, {
      noStorage: true,
    });
  }
  await ensureSchema(c.env.DB);
  // Changes must come from this site's own pages. An image an assistant sends
  // to the one-time address it was given comes from anywhere: the address is
  // its permission, and it carries no cookie (worker/ailayers.ts).
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !c.req.path.startsWith('/api/ai-uploads/')) {
    const origin = c.req.header('origin');
    let host: string | undefined;
    try {
      host = origin ? new URL(origin).host : undefined;
    } catch {
      // Not a URL: refused below.
    }
    if (!host || host !== (c.req.header('host') ?? new URL(c.req.url).host)) return fail(c, 403, 'That request did not come from this site.');
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const user = await c.env.DB.prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    )
      .bind(await sha256Hex(token), now())
      .first<UserRow>();
    if (user) c.set('user', user);
  }
  // Now and then, clear out what has expired.
  if (Math.random() < 0.02) {
    c.executionCtx.waitUntil(
      c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
        c.env.DB.prepare('DELETE FROM rate WHERE window_start < ?').bind(Math.floor(Date.now() / 1000) - 86400),
      ]),
    );
  }
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  await next();
});

// ------------------------------------------------------------------ accounts

app.get('/api/session', async (c) => {
  const user = c.get('user');
  return c.json({
    user: user ? await publicUser(c.env.DB, user) : null,
    signupsPaused: !!(await setting(c.env.DB, 'signups_paused')),
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY ?? null,
    reportsPaused: !!(await setting(c.env.DB, 'reports_paused')),
    // What a new, free account holds, for the signup and account pages.
    freeLimitBytes: await setting(c.env.DB, 'default_limit_bytes'),
    // Only to someone signed in: the address stays off pages anyone can open.
    spaceEmail: user ? await spaceEmailFor(c, user) : null,
  });
});

/** On a server of your own: its addresses on the network, for a link another device can open. The page at localhost asks. */
app.get('/api/network', async (c) => {
  if (!c.get('user')) return fail(c, 401, 'Sign in first.');
  if (!onOwnServer(c.env)) return c.json({ addresses: [] });
  const res = await c.env.LOCAL_FILES!.fetch('http://files/addresses');
  return c.json(res.ok ? ((await res.json()) as { addresses: string[] }) : { addresses: [] });
});

async function turnstileOk(c: Ctx, token: string | undefined): Promise<boolean> {
  // Without a secret (local development) there is no check to make.
  if (!c.env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const form = new FormData();
  form.set('secret', c.env.TURNSTILE_SECRET);
  form.set('response', token);
  const ip = c.req.header('cf-connecting-ip');
  if (ip) form.set('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

app.post('/api/signup', async (c) => {
  const b = await body(c);
  if (await setting(c.env.DB, 'signups_paused')) return fail(c, 403, 'Signups are paused.', { paused: true });
  const email = cleanEmail(b.email);
  if (!email) return fail(c, 400, 'Enter a valid email address.');
  const password = str(b.password, 1000);
  const problem = passwordProblem(password);
  if (problem) return fail(c, 400, problem);
  if (!(await allow(c.env.DB, `signup:${clientIp(c)}`, 10, 3600))) return fail(c, 429, 'Too many signups from this network. Try again in an hour.');
  if (!(await turnstileOk(c, str(b.turnstile, 4000)))) return fail(c, 400, "The check that you're not a robot didn't pass. Reload the page and try again.");
  const taken = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  // The admin's address is claimed by signing in with the setup password, never by signing up.
  if (taken || email === c.env.ADMIN_EMAIL?.trim().toLowerCase()) return fail(c, 409, 'That email already has an account. Sign in instead.');
  const made = await c.env.DB.prepare('INSERT INTO users (email, pass_hash, created_at, last_login_at) VALUES (?, ?, ?, ?) RETURNING *')
    .bind(email, await hashPassword(password!), now(), now())
    .first<UserRow>();
  await startSession(c, made!.id);
  return c.json({ user: await publicUser(c.env.DB, made!) });
});

/** Whether this is the admin's setup password from the Worker's secrets. */
async function isSetupPassword(c: Ctx, password: string): Promise<boolean> {
  const secret = c.env.ADMIN_PASSWORD;
  if (!secret) return false;
  // A value pasted into the dashboard can carry a stray space or line break.
  return (await sameSecret(password, secret)) || (await sameSecret(password, secret.trim()));
}

/**
 * Why nobody can become the admin, for the person setting a site up: until an
 * admin exists, a failed sign-in names the setup secrets the Worker can't see.
 * It tells a stranger nothing they could use, and stops once there's an admin.
 */
async function setupHint(c: Ctx): Promise<string> {
  const missing = [!c.env.ADMIN_EMAIL?.trim() && 'ADMIN_EMAIL', !c.env.ADMIN_PASSWORD && 'ADMIN_PASSWORD'].filter(Boolean);
  if (!missing.length) return '';
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1').first()) return '';
  if (c.env.PREVIEW) {
    return ` This is a preview: a separate copy of the site with its own accounts, and none of the live site's. To try it, create an account here. The admin signs in on the live site.`;
  }
  return ` Setting this site up? It has no admin yet, and the Worker can't see ${missing.join(' or ')}. In Cloudflare, add ${missing.length > 1 ? 'them' : 'it'} in this Worker's Settings under "Runtime variables and secrets" (not the list under Builds), then deploy.`;
}

app.post('/api/signin', async (c) => {
  const b = await body(c);
  const email = cleanEmail(b.email);
  const password = str(b.password, 1000);
  if (!email || !password) return fail(c, 400, 'Enter your email and password.');
  const db = c.env.DB;
  if (!(await allow(db, `signin:ip:${clientIp(c)}`, 30, 600)) || !(await allow(db, `signin:email:${email}`, 10, 600))) {
    return fail(c, 429, 'Too many tries. Wait ten minutes and try again.');
  }
  let user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first<UserRow>();
  // The admin account is made, or made admin, the first time the admin's
  // address signs in with the setup password kept in the Worker's secrets.
  const adminEmail = c.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (email === adminEmail && !user?.is_admin && (await isSetupPassword(c, password))) {
    const hash = await hashPassword(password);
    user = await db
      .prepare(
        `INSERT INTO users (email, pass_hash, is_admin, created_at) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(email) DO UPDATE SET pass_hash = ?2, is_admin = 1, disabled = 0 RETURNING *`,
      )
      .bind(email, hash, now())
      .first<UserRow>();
  } else if (!user || !(await checkPassword(password, user.pass_hash))) {
    return fail(c, 401, "That email and password don't match an account." + (await setupHint(c)));
  }
  if (!user) return fail(c, 401, "That email and password don't match an account.");
  if (user.disabled) return fail(c, 403, 'This account has been disabled.');
  if (needsRehash(user.pass_hash)) {
    await db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').bind(await hashPassword(password), user.id).run();
  }
  await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now(), user.id).run();
  await startSession(c, user.id);
  return c.json({ user: await publicUser(db, user) });
});

app.post('/api/signout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.post('/api/account/password', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Sign in first.');
  const b = await body(c);
  if (!(await allow(c.env.DB, `password:${user.id}`, 10, 600))) return fail(c, 429, 'Too many tries. Wait ten minutes and try again.');
  if (!(await checkPassword(str(b.current, 1000) ?? '', user.pass_hash))) return fail(c, 403, "That isn't your current password.");
  const next = str(b.next, 1000);
  const problem = passwordProblem(next);
  if (problem) return fail(c, 400, problem);
  // Everywhere else this account is signed in is signed out.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').bind(await hashPassword(next!), user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ]);
  await startSession(c, user.id);
  return c.json({ ok: true });
});

// Photos are shrunk in the app before they upload unless the account says to keep them as they are.
// Lengths are shown in US survey feet unless the account says meters (src/unitpref.ts).
app.post('/api/account/settings', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Sign in first.');
  const b = await body(c);
  if (b.units !== undefined && b.units !== 'sft' && b.units !== 'm') return fail(c, 400, 'Units are sft (US survey feet) or m (meters).');
  if (typeof b.keepOriginals === 'boolean') {
    await c.env.DB.prepare('UPDATE users SET keep_originals = ? WHERE id = ?').bind(b.keepOriginals ? 1 : 0, user.id).run();
    user.keep_originals = b.keepOriginals ? 1 : 0;
  }
  if (b.units === 'sft' || b.units === 'm') {
    await c.env.DB.prepare('UPDATE users SET units = ? WHERE id = ?').bind(b.units, user.id).run();
    user.units = b.units;
  }
  return c.json({ user: await publicUser(c.env.DB, user) });
});

app.post('/api/account/delete', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Sign in first.');
  if (user.is_admin) return fail(c, 403, "The admin account can't be deleted.");
  const b = await body(c);
  if (!(await checkPassword(str(b.password, 1000) ?? '', user.pass_hash))) return fail(c, 403, "That isn't your password.");
  await deleteUser(c, user);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ admin

app.use('/api/admin/*', async (c, next) => {
  if (!c.get('user')?.is_admin) return fail(c, 403, 'Only the admin can do that.');
  await next();
});

app.get('/api/admin/overview', async (c) => {
  const db = c.env.DB;
  const { results } = await db
    .prepare(
      `SELECT u.id, u.email, u.is_admin, u.disabled, u.limit_bytes, u.keep_originals, u.created_at, u.last_login_at,
         (SELECT COUNT(*) FROM books b WHERE b.user_id = u.id) AS books,
         (SELECT COALESCE(SUM(f.size), 0) FROM files f JOIN books b ON b.id = f.book_id WHERE b.user_id = u.id) AS used
       FROM users u ORDER BY u.created_at DESC`,
    )
    .all<UserRow & { books: number; used: number }>();
  return c.json({
    users: results.map((u) => ({
      id: u.id,
      email: u.email,
      isAdmin: !!u.is_admin,
      disabled: !!u.disabled,
      limitBytes: u.limit_bytes,
      keepOriginals: !!u.keep_originals,
      usedBytes: u.used,
      books: u.books,
      createdAt: u.created_at,
      lastLoginAt: u.last_login_at,
    })),
    settings: {
      signupsPaused: !!(await setting(db, 'signups_paused')),
      defaultLimitBytes: await setting(db, 'default_limit_bytes'),
      siteCapBytes: await setting(db, 'site_cap_bytes'),
      reportsPaused: !!(await setting(db, 'reports_paused')),
      spaceEmail: await typedSpaceEmail(db),
    },
    // Where requests for more space go while nothing is typed on the Admin page.
    adminMailbox: adminMailbox(c.env),
    siteBytes: await siteBytes(db),
    turnstile: !!c.env.TURNSTILE_SECRET && !!c.env.TURNSTILE_SITE_KEY,
    libraries: (await db.prepare('SELECT * FROM libraries ORDER BY name').all<LibraryRow>()).results.map(libraryJson),
    reports: (
      await db
        .prepare('SELECT r.*, u.email FROM reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.id DESC LIMIT ?')
        .bind(REPORTS_LISTED)
        .all<ReportRow & { email: string | null }>()
    ).results.map(reportJson),
    reportsToGitHub: !!c.env.GITHUB_TOKEN,
    reportsRepo: reportRepo(c),
    storage: await storageJson(c),
  });
});

const bytesSetting = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1024 * 1024 * MB ? Math.round(v) : undefined;

app.put('/api/admin/settings', async (c) => {
  const b = await body(c);
  const db = c.env.DB;
  if (typeof b.signupsPaused === 'boolean') await putSetting(db, 'signups_paused', b.signupsPaused ? 1 : 0);
  if (typeof b.reportsPaused === 'boolean') await putSetting(db, 'reports_paused', b.reportsPaused ? 1 : 0);
  for (const [field, key] of [
    ['defaultLimitBytes', 'default_limit_bytes'],
    ['siteCapBytes', 'site_cap_bytes'],
  ] as const) {
    if (b[field] === undefined) continue;
    const n = bytesSetting(b[field]);
    if (n === undefined) return fail(c, 400, 'Enter a size of zero or more.');
    await putSetting(db, key, n);
  }
  if (b.spaceEmail !== undefined) {
    // Left empty: requests go to the admin's own address.
    const typed = typeof b.spaceEmail === 'string' ? b.spaceEmail.trim() : undefined;
    if (typed === '') await db.prepare("DELETE FROM settings WHERE key = 'space_email'").run();
    else {
      const email = cleanEmail(typed);
      if (!email) return fail(c, 400, 'Enter a valid email address for requests for more space, or leave it empty.');
      await putSetting(db, 'space_email', email);
    }
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ where a server keeps its files

// Only on a server of your own (docs/own-server.md). On Cloudflare the files
// are in the bucket wrangler.jsonc names, and there is nothing to choose.

/** What the admin page shows about where files are kept. Null on Cloudflare. */
async function storageJson(c: Ctx) {
  if (!onOwnServer(c.env)) return null;
  const now = await places(c.env);
  let freeBytes: number | null = null;
  let problem: string | null = null;
  if (now.place.kind === 'folder') {
    try {
      freeBytes = (await checkFolder(c.env.LOCAL_FILES!, now.place.path)).freeBytes;
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  return { place: placeJson(now.place), earlier: now.earlier.map(placeJson), defaultFolder: c.env.FILES_FOLDER ?? '', freeBytes, problem };
}

const NOT_A_SERVER = 'On Cloudflare the files are kept in the bucket wrangler.jsonc names. Only a copy running on its own server chooses.';

/** The R2 account a form names. The secret is only sent when it is typed: left out, the one saved with that key is used. */
async function r2Account(c: Ctx, b: Record<string, unknown>): Promise<{ account: string; accessKeyId: string; secretAccessKey: string } | string> {
  const account = accountId(str(b.account, 200) ?? '');
  if (!account) return 'Enter the Cloudflare account ID: 32 letters and digits, shown on the R2 page of the Cloudflare dashboard.';
  const accessKeyId = str(b.accessKeyId, 200)?.trim();
  if (!accessKeyId) return "Enter the R2 API token's access key ID.";
  let secretAccessKey = str(b.secretAccessKey, 400)?.trim();
  if (!secretAccessKey) {
    const now = await places(c.env);
    secretAccessKey = [now.place, ...now.earlier].flatMap((p) => (p.kind === 'r2' && p.account === account && p.accessKeyId === accessKeyId ? [p.secretAccessKey] : []))[0];
  }
  if (!secretAccessKey) return "Enter the R2 API token's secret access key.";
  return { account, accessKeyId, secretAccessKey };
}

// Change where new files go. The place is tried first: a small file is written, read back and removed.
app.put('/api/admin/storage', async (c) => {
  if (!onOwnServer(c.env)) return fail(c, 400, NOT_A_SERVER);
  const b = await body(c);
  let place: Place;
  if (b.kind === 'folder') {
    // Left empty, it's the server's own folder again.
    const path = str(b.path, 1000)?.trim() || c.env.FILES_FOLDER;
    if (!path) return fail(c, 400, "Enter the folder's full path.");
    place = { kind: 'folder', path };
  } else if (b.kind === 'r2') {
    const account = await r2Account(c, b);
    if (typeof account === 'string') return fail(c, 400, account);
    const bucket = str(b.bucket, 63)?.trim().toLowerCase() ?? '';
    if (!validBucket(bucket)) return fail(c, 400, "Enter the bucket's name as it is in Cloudflare: small letters, digits and dashes.");
    place = { kind: 'r2', ...account, bucket };
  } else return fail(c, 400, 'Choose a folder on this server or a Cloudflare R2 bucket.');
  try {
    const about = await tryPlace(c.env, place);
    // Kept as the full path, so it means the same folder wherever the server is started from.
    if (place.kind === 'folder' && about.path) place.path = about.path;
  } catch (e) {
    return fail(c, 400, `${place.kind === 'folder' ? "That folder can't be used" : "That bucket can't be used"}, so nothing was changed. ${(e as Error).message}`);
  }
  await choosePlace(c.env, place);
  return c.json({ storage: await storageJson(c) });
});

// The buckets of an account, for the admin to pick from.
app.post('/api/admin/storage/buckets', async (c) => {
  if (!onOwnServer(c.env)) return fail(c, 400, NOT_A_SERVER);
  const account = await r2Account(c, await body(c));
  if (typeof account === 'string') return fail(c, 400, account);
  try {
    return c.json({ buckets: await listBuckets(account) });
  } catch (e) {
    const message = (e as Error).message;
    // A token made for one bucket is a good token that can't do this.
    return fail(c, 400, /isn't allowed/.test(message) ? "That token can't list the account's buckets, as one made for a single bucket can't. Type the bucket's name instead." : message);
  }
});

// Stop reading from a place files were kept in before.
app.delete('/api/admin/storage/earlier/:index', async (c) => {
  if (!onOwnServer(c.env)) return fail(c, 400, NOT_A_SERVER);
  await forgetPlace(c.env, Number(c.req.param('index')));
  return c.json({ storage: await storageJson(c) });
});

app.patch('/api/admin/users/:id', async (c) => {
  const db = c.env.DB;
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(Number(c.req.param('id'))).first<UserRow>();
  if (!target) return fail(c, 404, 'No such user.');
  const b = await body(c);
  const self = target.id === c.get('user')!.id;
  if (typeof b.disabled === 'boolean') {
    if (self && b.disabled) return fail(c, 400, "You can't disable your own account.");
    await db.prepare('UPDATE users SET disabled = ? WHERE id = ?').bind(b.disabled ? 1 : 0, target.id).run();
    if (b.disabled) await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
  }
  if (typeof b.keepOriginals === 'boolean') {
    await db.prepare('UPDATE users SET keep_originals = ? WHERE id = ?').bind(b.keepOriginals ? 1 : 0, target.id).run();
  }
  if (b.limitBytes !== undefined) {
    // null puts the account back on the site's default.
    const n = b.limitBytes === null ? null : bytesSetting(b.limitBytes);
    if (n === undefined) return fail(c, 400, 'Enter a size of zero or more.');
    await db.prepare('UPDATE users SET limit_bytes = ? WHERE id = ?').bind(n, target.id).run();
  }
  if (b.password !== undefined) {
    const password = str(b.password, 1000);
    const problem = passwordProblem(password);
    if (problem) return fail(c, 400, problem);
    await db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').bind(await hashPassword(password!), target.id).run();
    // Sign the account out everywhere, except the admin changing their own.
    if (!self) await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
  }
  return c.json({ ok: true });
});

app.delete('/api/admin/users/:id', async (c) => {
  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(Number(c.req.param('id'))).first<UserRow>();
  if (!target) return fail(c, 404, 'No such user.');
  if (target.id === c.get('user')!.id) return fail(c, 400, "You can't delete your own account.");
  await deleteUser(c, target);
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ shared feature libraries

// Feature libraries (.fxl) the admin adds for everyone. The map page offers
// them beside the ones a person keeps on their own device, and a job that
// names one as the library it was coded with is drawn with it. They live in
// the bucket only, so a library that isn't ours to publish never has to be
// in the repo.

const libraryJson = (l: LibraryRow) => ({ name: l.name, size: l.size, sha256: l.sha256, features: l.features, updatedAt: l.updated_at });

/** "CSAC 2024.09" from "CSAC 2024.09.fxl": what jobs and the map page call the library. */
function libraryName(v: string | undefined): string | undefined {
  const typed = (v ?? '').replace(/\.fxl$/i, '').trim();
  return typed ? safeFileName(typed).slice(0, 120).trim() : undefined;
}

const findLibrary = (c: Ctx) =>
  c.env.DB.prepare('SELECT * FROM libraries WHERE name = ?').bind(libraryName(c.req.param('name')) ?? '').first<LibraryRow>();

// Anyone may list and read them: a public field book is opened by people with no account.
app.get('/api/libraries', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM libraries ORDER BY name').all<LibraryRow>();
  return c.json({ libraries: results.map(libraryJson) });
});

app.get('/api/libraries/:name', async (c) => {
  const library = await findLibrary(c);
  const object = library ? await files(c).get(library.r2_key) : null;
  if (!library || !object) return fail(c, 404, "That feature library isn't here. It may have been removed.");
  // The page asks for the version it was told about (?v= the start of its
  // hash), so those bytes never change and a browser can keep them for good.
  const current = !!c.req.query('v') && library.sha256.startsWith(c.req.query('v')!);
  return new Response(object.body, {
    headers: {
      // Read by the page's own code, never shown as a page.
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${library.name}.fxl`)}`,
      'Content-Length': String(object.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': current ? 'public, max-age=31536000, immutable' : 'no-store',
    },
  });
});

// Add a library, or replace the one of the same name. The body is the file.
app.put('/api/admin/libraries/:name', async (c) => {
  const name = libraryName(c.req.param('name'));
  if (!name) return fail(c, 400, 'Give the library a name.');
  const tooBig = () => fail(c, 413, `A feature library can be up to ${MAX_LIBRARY_BYTES / MB} MB.`);
  if (Number(c.req.header('content-length')) > MAX_LIBRARY_BYTES) return tooBig();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > MAX_LIBRARY_BYTES) return tooBig();
  // The admin page reads the whole library before sending it. This only
  // keeps anything that plainly isn't one out of the bucket.
  const start = new TextDecoder().decode(bytes.subarray(0, 64 * 1024));
  if (!start.includes('<FeatureCodingDefinitions')) return fail(c, 400, "That isn't a Trimble feature library (.fxl).");
  const db = c.env.DB;
  const existing = await db.prepare('SELECT * FROM libraries WHERE name = ?').bind(name).first<LibraryRow>();
  if (!existing) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM libraries').first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_LIBRARIES) return fail(c, 400, `The site can share ${MAX_LIBRARIES} feature libraries. Remove one first.`);
  }
  const features = Number(c.req.query('features'));
  const row: LibraryRow = {
    // A replacement keeps the name as it was first written, capitals and all.
    name: existing?.name ?? name,
    size: bytes.length,
    sha256: hex(await sha256(bytes)),
    r2_key: existing?.r2_key ?? `${LIBRARY_PREFIX}${name}.fxl`,
    features: Number.isInteger(features) && features >= 0 ? features : null,
    updated_at: now(),
  };
  await files(c).put(row.r2_key, bytes, { replaces: true, httpMetadata: { contentType: 'application/xml' } });
  await db
    .prepare(
      `INSERT INTO libraries (name, size, sha256, r2_key, features, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(name) DO UPDATE SET size = ?2, sha256 = ?3, r2_key = ?4, features = ?5, updated_at = ?6`,
    )
    .bind(row.name, row.size, row.sha256, row.r2_key, row.features, row.updated_at)
    .run();
  return c.json({ library: libraryJson(row), replaced: !!existing });
});

app.delete('/api/admin/libraries/:name', async (c) => {
  const library = await findLibrary(c);
  if (!library) return fail(c, 404, "That feature library isn't here.");
  await files(c).delete(library.r2_key);
  await c.env.DB.prepare('DELETE FROM libraries WHERE name = ?').bind(library.name).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ problem reports

const REPORTS_LISTED = 100;
const REPORT_LABEL = 'user report';

/** owner/name of the repository problem reports are filed on. */
const reportRepo = (c: Ctx) => c.env.GITHUB_REPO?.trim() || SOURCE.repository.replace('https://github.com/', '');

function reportJson(r: ReportRow & { email?: string | null }) {
  return {
    id: r.id,
    createdAt: r.created_at,
    kind: r.kind,
    title: r.title,
    body: r.body,
    /** Who sent it, when they were signed in. Never part of the issue. */
    email: r.email ?? null,
    issueNumber: r.issue_number,
    issueUrl: r.issue_url,
    fileName: r.file_name,
    /** Null when no file was sent, or it never arrived. */
    fileSize: r.file_size,
  };
}

/** One POST to GitHub's API about the reports repository. Undefined when there is no token to use, or GitHub can't be reached. */
async function github(c: Ctx, path: string, payload: unknown): Promise<{ status: number; data: Record<string, unknown> } | undefined> {
  // A pull request's preview is a copy for trying things out: what is reported there stays there.
  if (!c.env.GITHUB_TOKEN || c.env.PREVIEW) return undefined;
  const api = (c.env.GITHUB_API ?? 'https://api.github.com').replace(/\/+$/, '');
  try {
    const res = await fetch(`${api}/repos/${reportRepo(c)}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${c.env.GITHUB_TOKEN.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'OpenFieldView',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // Not JSON: the status has to do.
    }
    if (res.status >= 400) console.error('GitHub refused', path, res.status, data.message);
    return { status: res.status, data };
  } catch (e) {
    console.error('GitHub unreachable', e);
    return undefined;
  }
}

/** File a report as an issue and remember where it is. Undefined when it couldn't be filed: the report is still kept for the admin. */
async function fileIssue(c: Ctx, report: Pick<ReportRow, 'id' | 'title' | 'body'>): Promise<{ number: number; url: string } | undefined> {
  const res = await github(c, '/issues', { title: report.title, body: report.body, labels: [REPORT_LABEL] });
  if (res?.status !== 201 || typeof res.data.number !== 'number' || typeof res.data.html_url !== 'string') return undefined;
  const issue = { number: res.data.number, url: res.data.html_url };
  await c.env.DB.prepare('UPDATE reports SET issue_number = ?, issue_url = ? WHERE id = ?').bind(issue.number, issue.url, report.id).run();
  return issue;
}

// Anyone can send a report, signed in or not: the person it matters most to
// is the one whose file wouldn't open before they had a reason to sign up.
app.post('/api/reports', async (c) => {
  const db = c.env.DB;
  if (await setting(db, 'reports_paused')) return fail(c, 403, 'Reports are switched off just now.', { paused: true });
  const b = await body(c);
  let report;
  try {
    report = readReport(b);
  } catch (e) {
    return fail(c, 400, (e as Error).message);
  }
  if (report.file && report.file.size > MAX_REPORT_FILE_BYTES) {
    return fail(c, 413, `A file sent with a report can be up to ${MAX_REPORT_FILE_BYTES / MB} MB. Send the report without it.`);
  }
  const user = c.get('user');
  // An account was checked when it was made. Anyone else is, here.
  if (!user && !(await turnstileOk(c, str(b.turnstile, 4000)))) return fail(c, 400, "The check that you're not a robot didn't pass. Reload the page and try again.");
  if (!(await allow(db, `report:${clientIp(c)}`, MAX_REPORTS_AN_HOUR, 3600))) return fail(c, 429, "That's a lot of reports from one place. Try again in an hour.");
  if (!(await allow(db, 'report:all', MAX_REPORTS_A_DAY, 86400))) return fail(c, 429, 'OpenFieldView has had as many reports as it takes in a day. Try again tomorrow.');

  const key = report.file ? randomToken() : undefined;
  const title = reportTitle(report);
  const row = await db
    .prepare(`INSERT INTO reports (created_at, user_id, kind, title, body, upload_hash, file_name, file_wanted) VALUES (?, ?, ?, ?, '', ?, ?, ?) RETURNING id`)
    .bind(now(), user?.id ?? null, report.kind, title, key ? await sha256Hex(key) : null, report.file?.name ?? null, report.file?.size ?? null)
    .first<{ id: number }>();
  const id = row!.id;
  const text = reportBody(report, { id, signedIn: !!user, site: new URL(c.req.url).host });
  await db.prepare('UPDATE reports SET body = ? WHERE id = ?').bind(text, id).run();
  const issue = await fileIssue(c, { id, title, body: text });
  return c.json({ id, issue: issue ?? null, ...(key ? { upload: key } : {}) });
});

// The file for a report, sent by the browser that made the report, once.
// It goes into the bucket where only the admin can read it.
app.put('/api/reports/:id/file', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const key = c.req.query('key') ?? '';
  const row = Number.isInteger(id) && id > 0 ? await db.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first<ReportRow>() : null;
  // The same answer for a wrong number and a wrong key: nothing to learn by guessing.
  if (!row?.upload_hash || !row.file_name || !key || !(await sameSecret(await sha256Hex(key), row.upload_hash))) return fail(c, 404, "That report isn't waiting for a file.");
  if (Number(c.req.header('content-length')) !== row.file_wanted || !c.req.raw.body) return fail(c, 400, "That isn't the size the report said the file has.");
  if ((await siteBytes(db)) + row.file_wanted > (await setting(db, 'site_cap_bytes'))) {
    return fail(c, 507, "OpenFieldView's storage is full, so the file wasn't kept. The report itself was sent.");
  }
  const r2 = `${REPORT_PREFIX}${id}/${row.file_name}`;
  try {
    await files(c).put(r2, c.req.raw.body, { size: row.file_wanted ?? undefined, customMetadata: { report: String(id) } });
  } catch (e) {
    console.error('report file failed', e);
    return fail(c, 400, "The file didn't arrive intact. The report itself was sent.");
  }
  // The key works once.
  await db.prepare('UPDATE reports SET file_size = ?, r2_key = ?, upload_hash = NULL WHERE id = ?').bind(row.file_wanted, r2, id).run();
  if (row.issue_number) await github(c, `/issues/${row.issue_number}/comments`, { body: fileArrived(id, row.file_wanted) });
  return c.json({ ok: true });
});

app.get('/api/admin/reports/:id/file', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(Number(c.req.param('id'))).first<ReportRow>();
  const object = row?.r2_key ? await files(c).get(row.r2_key) : null;
  if (!row || !object) return fail(c, 404, 'That report has no file.');
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name ?? `report-${row.id}`)}`,
      'Content-Length': String(object.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
    },
  });
});

// File a report that isn't on GitHub yet: one sent before the token was set, or while GitHub couldn't be reached.
app.post('/api/admin/reports/:id/issue', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(Number(c.req.param('id'))).first<ReportRow>();
  if (!row) return fail(c, 404, "That report isn't here.");
  if (row.issue_url) return c.json({ issue: { number: row.issue_number, url: row.issue_url } });
  if (!c.env.GITHUB_TOKEN) return fail(c, 400, 'There is no GitHub token on the Worker, so reports are only kept here.');
  const issue = await fileIssue(c, row);
  if (!issue) return fail(c, 503, "GitHub didn't take it. Check that the token can write issues on the repository, and try again.");
  if (row.file_size) await github(c, `/issues/${issue.number}/comments`, { body: fileArrived(row.id, row.file_size) });
  return c.json({ issue });
});

// Takes the report and its file off this site. An issue on GitHub is left alone.
app.delete('/api/admin/reports/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(Number(c.req.param('id'))).first<ReportRow>();
  if (!row) return fail(c, 404, "That report isn't here.");
  if (row.r2_key) await files(c).delete(row.r2_key);
  await c.env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(row.id).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ field books

app.get('/api/books', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Sign in first.');
  const { results } = await c.env.DB.prepare(
    `SELECT b.*,
       (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS bytes,
       (SELECT COUNT(DISTINCT f.logical_id) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS file_count,
       (SELECT COUNT(DISTINCT f.day) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS day_count,
       (SELECT MAX(f.day) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS last_day
     FROM books b WHERE b.user_id = ? ORDER BY b.updated_at DESC`,
  )
    .bind(user.id)
    .all<BookRow & { bytes: number; file_count: number; day_count: number; last_day: string | null }>();
  return c.json({
    books: results.map((b) => ({ ...bookJson(b), bytes: b.bytes, files: b.file_count, days: b.day_count, lastDay: b.last_day })),
  });
});

// The showcase: field books of simulated data that anyone can open, to see
// what the site does without an account or a job of their own. A book with
// a password is left out, since a visitor could not open it.
app.get('/api/showcase', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.*,
       (SELECT COUNT(DISTINCT f.logical_id) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS file_count,
       (SELECT COUNT(DISTINCT f.day) FROM files f WHERE f.book_id = b.id AND f.ready = 1) AS day_count
     FROM books b WHERE b.showcase IS NOT NULL AND b.view_pass_hash IS NULL`,
  ).all<BookRow & { file_count: number; day_count: number }>();
  const books = results
    .map((b) => ({ ...bookJson(b), files: b.file_count, days: b.day_count }))
    .filter((b) => b.showcase)
    .sort((a, b) => a.showcase!.order - b.showcase!.order || a.name.localeCompare(b.name));
  return c.json({ books });
});

const bookName = (v: unknown) => str(v, 120)?.replace(/\s+/g, ' ').trim() || undefined;

app.post('/api/books', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Sign in first.');
  const name = bookName((await body(c)).name);
  if (!name) return fail(c, 400, 'Give the field book a name.');
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM books WHERE user_id = ?').bind(user.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_BOOKS) return fail(c, 400, `An account can hold ${MAX_BOOKS} field books. Delete one first.`);
  // A code that's taken is tried again; if that keeps happening, codes of this
  // length are running out, so the next ones are a letter longer.
  let book: BookRow | null = null;
  for (let length = BOOK_ID_LENGTH, tries = 0; !book; tries++) {
    if (tries && tries % 4 === 0) length++;
    book = await c.env.DB.prepare('INSERT OR IGNORE INTO books (id, user_id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .bind(randomId(length), user.id, name, slugify(name), now(), now())
      .first<BookRow>();
  }
  return c.json({ book: bookJson(book) });
});

app.get('/api/books/:book', async (c) => {
  // Someone asking for one address after another that doesn't exist is
  // looking for other people's books: make them wait.
  const misses = `miss:${clientIp(c)}`;
  if (await over(c.env.DB, misses, MAX_MISSES, 600)) return fail(c, 429, 'Too many tries. Wait ten minutes and try again.');
  const book = await findBook(c);
  if (!book) {
    await allow(c.env.DB, misses, MAX_MISSES, 600);
    return fail(c, 404, "That field book doesn't exist. It may have been deleted.");
  }
  if (!(await canView(c, book))) return fail(c, 401, 'This field book needs a password.', { locked: true });
  const { results } = await c.env.DB.prepare('SELECT * FROM files WHERE book_id = ? AND ready = 1 ORDER BY day, stamp, id').bind(book.id).all<FileRow>();
  const user = await mayAdd(c, book);
  const owner = owns(c, book);
  return c.json({
    // The password too: whoever got this far can open the book, and Share shows it to the crew.
    book: { ...bookJson(book), owner, viewPassword: book.view_pass ?? null },
    files: results.map(fileJson),
    // What AI assistants added: kept apart from the files, and shown apart.
    aiLayers: await bookLayers(c.env.DB, book.id),
    // Whether files can be added from here, and whether photos go in as they were taken.
    canAdd: !!user,
    keepOriginals: !!user?.keep_originals,
    usage:
      owner && user
        ? {
            usedBytes: await usedBytes(c.env.DB, user.id),
            limitBytes: await limitFor(c.env.DB, user),
            keepOriginals: !!user.keep_originals,
            // For the owner's Request more space email.
            email: user.email,
            spaceEmail: await spaceEmailFor(c, user),
          }
        : null,
  });
});

app.post('/api/books/:book/unlock', async (c) => {
  const book = await findBook(c);
  if (!book) return fail(c, 404, "That field book doesn't exist.");
  if (!book.view_pass_hash) return c.json({ ok: true });
  if (!(await allow(c.env.DB, `unlock:${book.id}:${clientIp(c)}`, MAX_UNLOCK_TRIES, 600))) return fail(c, 429, 'Too many tries. Wait ten minutes and try again.');
  const password = str((await body(c)).password, 200) ?? '';
  if (!(await checkPassword(password, book.view_pass_hash))) return fail(c, 403, "That isn't the password for this field book.");
  setCookie(c, unlockCookie(book.id), await unlockValue(c.env.DB, book), {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: 90 * 86400,
  });
  return c.json({ ok: true });
});

app.patch('/api/books/:book', async (c) => {
  const book = await findBook(c);
  const b = await body(c);
  const db = c.env.DB;
  const admin = !!c.get('user')?.is_admin;
  // The showcase is the site's own shop window: what goes in it is the
  // administrator's choice, whoever the book belongs to. That is all an
  // administrator can change in someone else's book.
  const showcaseAlone = admin && b.showcase !== undefined && Object.keys(b).length === 1;
  if (!book || !(owns(c, book) || showcaseAlone)) return fail(c, 404, "That field book isn't yours to change.");
  // Checked before anything is changed.
  if (b.showcase !== undefined && !admin) return fail(c, 403, 'Only an administrator can put a field book in the showcase.');
  const showcase = b.showcase === undefined ? undefined : b.showcase === null ? null : showcaseOf(b.showcase);
  if (b.showcase !== undefined && showcase === undefined) {
    return fail(c, 400, 'The showcase needs a kind, a state, a place, a blurb and an about text, with lists of sources, things to try and stops of the tour.');
  }
  if (b.name !== undefined) {
    const name = bookName(b.name);
    if (!name) return fail(c, 400, 'Give the field book a name.');
    await db.prepare('UPDATE books SET name = ? WHERE id = ?').bind(name, book.id).run();
  }
  if (b.viewPassword !== undefined) {
    // null or an empty password makes the book public again.
    const password = b.viewPassword === null ? '' : str(b.viewPassword, 200);
    if (password === undefined) return fail(c, 400, 'That password is too long.');
    await db
      .prepare('UPDATE books SET view_pass_hash = ?, view_pass = ? WHERE id = ?')
      .bind(password ? await hashPassword(password) : null, password || null, book.id)
      .run();
  }
  if (b.crewUploads !== undefined) {
    if (typeof b.crewUploads !== 'boolean') return fail(c, 400, 'Say whether others can add files: true or false.');
    await db.prepare('UPDATE books SET crew_uploads = ? WHERE id = ?').bind(b.crewUploads ? 1 : 0, book.id).run();
  }
  if (b.crs !== undefined) {
    const crs = b.crs === null ? null : str(b.crs, 2000);
    if (crs === undefined) return fail(c, 400, 'That coordinate system is too long.');
    await db.prepare('UPDATE books SET crs = ? WHERE id = ?').bind(crs || null, book.id).run();
    if ((crs || null) !== book.crs) {
      // The tables of points were made with the old coordinate system and units. The owner's page makes them again.
      const { results } = await db.prepare('SELECT * FROM files WHERE book_id = ? AND points_size IS NOT NULL').bind(book.id).all<FileRow>();
      for (let i = 0; i < results.length; i += 1000) await files(c).delete(results.slice(i, i + 1000).map(pointsKey));
      if (results.length) await db.prepare('UPDATE files SET points_size = NULL WHERE book_id = ?').bind(book.id).run();
    }
  }
  if (b.summary !== undefined) {
    const summary = JSON.stringify(b.summary);
    if (summary.length > 4000) return fail(c, 400, 'That summary is too long.');
    await db.prepare('UPDATE books SET summary = ? WHERE id = ?').bind(summary, book.id).run();
  }
  if (showcase !== undefined) await db.prepare('UPDATE books SET showcase = ? WHERE id = ?').bind(showcase && JSON.stringify(showcase), book.id).run();
  await db.prepare('UPDATE books SET updated_at = ? WHERE id = ?').bind(now(), book.id).run();
  const updated = await db.prepare('SELECT * FROM books WHERE id = ?').bind(book.id).first<BookRow>();
  return c.json({ book: { ...bookJson(updated!), owner: owns(c, book), viewPassword: updated!.view_pass ?? null } });
});

/** The email of the account a book belongs to: the top folder of its files. */
async function ownerEmail(db: D1Database, book: BookRow): Promise<string> {
  return (await db.prepare('SELECT email FROM users WHERE id = ?').bind(book.user_id).first<{ email: string }>())!.email;
}

app.delete('/api/books/:book', async (c) => {
  const book = await findBook(c);
  if (!book || !(owns(c, book) || c.get('user')?.is_admin)) return fail(c, 404, "That field book isn't yours to delete.");
  await deletePrefix(files(c), bookPrefix(await ownerEmail(c.env.DB, book), book));
  await c.env.DB.batch([
    ...forgetBook(c.env.DB, book.id),
    c.env.DB.prepare('DELETE FROM files WHERE book_id = ?').bind(book.id),
    c.env.DB.prepare('DELETE FROM books WHERE id = ?').bind(book.id),
  ]);
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ uploads

interface PlannedFile {
  name: string;
  size: number;
  /** The file's size on the device, when the app shrank it before sending. */
  sourceSize?: number;
  sha256: string;
  signature?: number[];
}

function plannedFile(v: unknown): PlannedFile | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const f = v as Record<string, unknown>;
  const name = str(f.name, 300);
  const sha = str(f.sha256, 64)?.toLowerCase();
  if (!name || !sha || !/^[0-9a-f]{64}$/.test(sha)) return undefined;
  if (typeof f.size !== 'number' || !Number.isInteger(f.size) || f.size < 0) return undefined;
  const signature = unpackSignature(str(f.signature, MAX_SIGNATURE * 6))?.slice(0, MAX_SIGNATURE);
  const sourceSize = typeof f.sourceSize === 'number' && Number.isInteger(f.sourceSize) && f.sourceSize > 0 ? f.sourceSize : undefined;
  return { name: safeFileName(name), size: f.size, sourceSize, sha256: sha, signature };
}

/** The newest version of each of a book's files. */
async function latestVersions(db: D1Database, book: string): Promise<Existing[]> {
  const { results } = await db.prepare('SELECT * FROM files WHERE book_id = ? ORDER BY day, stamp, id').bind(book).all<FileRow>();
  const latest = new Map<string, FileRow>();
  for (const f of results) latest.set(f.logical_id, f);
  return [...latest.values()].map((f) => ({
    logicalId: f.logical_id,
    name: f.name,
    kind: kindOf(f.name),
    sha256: f.sha256,
    signature: unpackSignature(f.signature),
  }));
}

// Step one of an upload: say what is coming. The answer says, file by file,
// whether the book already has it, it's a newer version of a file, or it's
// new, and gives an id to send the bytes to.
app.post('/api/books/:book/uploads', async (c) => {
  const book = await findBook(c);
  if (!book) return fail(c, 404, "That field book doesn't exist. It may have been deleted.");
  if (!(await canView(c, book))) return fail(c, 401, 'This field book needs a password.', { locked: true });
  const user = await mayAdd(c, book);
  if (!user) return fail(c, 403, book.crew_uploads ? "Files can't be added to this field book now." : 'Only the owner can add files to this field book.');
  const owner = owns(c, book);
  const b = await body(c);
  const day = validDay(b.day);
  if (!day) return fail(c, 400, "That isn't a date files can be filed under.");
  if (!Array.isArray(b.files) || !b.files.length || b.files.length > MAX_FILES_PER_UPLOAD) {
    return fail(c, 400, `Send between 1 and ${MAX_FILES_PER_UPLOAD} files at a time.`);
  }
  const files = b.files.map(plannedFile);
  if (files.some((f) => !f)) return fail(c, 400, "One of those files couldn't be described.");
  const db = c.env.DB;
  // Uploads that were planned but never arrived stop counting.
  await db
    .prepare('DELETE FROM files WHERE ready = 0 AND created_at < ? AND book_id IN (SELECT id FROM books WHERE user_id = ?)')
    .bind(new Date(Date.now() - PENDING_MINUTES * 60_000).toISOString(), user.id)
    .run();

  const existing = await latestVersions(db, book.id);
  // A big upload is planned in several calls: the later ones name the first one's folder.
  const stamp = validStamp(b.stamp) ?? stampNow();
  const prefix = `${bookPrefix(user.email, book)}${stamp}/`;
  const plan: { file: PlannedFile; action: string; of?: string; reason?: string; logicalId: string; key?: string }[] = [];
  const names = new Set<string>();
  // The folder can hold files already: from an earlier call of the same upload, or from
  // another upload in the same second. A name taken there is taken here too, or the
  // second file's bytes would land on the first's.
  const there = await db.prepare('SELECT r2_key FROM files WHERE book_id = ? AND stamp = ?').bind(book.id, stamp).all<{ r2_key: string }>();
  for (const f of there.results) if (f.r2_key.startsWith(prefix)) names.add(f.r2_key.slice(prefix.length).toLowerCase());
  for (const file of files as PlannedFile[]) {
    const d = decide(existing, file);
    if (d.action === 'duplicate') {
      plan.push({ file, action: 'duplicate', of: d.of, logicalId: d.logicalId });
      continue;
    }
    // Two files of the same name in one upload share a folder: keep both.
    let keyName = file.name;
    for (let n = 2; names.has(keyName.toLowerCase()); n++) keyName = file.name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
    names.add(keyName.toLowerCase());
    const logicalId = d.action === 'version' ? d.logicalId : randomId(10);
    plan.push({ file, action: d.action, of: d.action === 'version' ? d.of : undefined, reason: d.action === 'version' ? d.reason : undefined, logicalId, key: prefix + keyName });
    // Later files in the same upload are compared with this one too.
    const at = existing.findIndex((e) => e.logicalId === logicalId);
    const entry: Existing = { logicalId, name: file.name, kind: kindOf(file.name), sha256: file.sha256, signature: file.signature };
    if (at >= 0) existing[at] = entry;
    else existing.push(entry);
  }

  const incoming = plan.filter((p) => p.key);
  const tooBig = incoming.find((p) => p.file.size > MAX_FILE_BYTES);
  if (tooBig) return fail(c, 413, `${tooBig.file.name} is over the ${MAX_FILE_BYTES / MB} MB a single file can be.`);
  const adding = incoming.reduce((n, p) => n + p.file.size, 0);
  const [used, limit] = [await usedBytes(db, user.id), await limitFor(db, user)];
  // How full the owner's account is stays between them and the site.
  if (used + adding > limit && !owner) return fail(c, 413, "There isn't room for that in this field book. Its owner can make room by deleting files, or ask for a bigger limit.");
  if (used + adding > limit) {
    return fail(c, 413, "That would go over your account's upload limit.", { quota: true, usedBytes: used, limitBytes: limit, addingBytes: adding });
  }
  if ((await siteBytes(db)) + adding > (await setting(db, 'site_cap_bytes'))) {
    return fail(c, 507, 'OpenFieldView is out of storage space for now. Your files are still on your device.', { siteFull: true });
  }
  // Counted apart, so nobody with a link can use up the owner's own day.
  if (incoming.length && !(await allow(db, owner ? `files:${user.id}` : `crew:${book.id}`, MAX_FILES_PER_DAY, 86_400, incoming.length))) {
    return fail(c, 429, `${owner ? 'An account can add' : 'The crew can add'} ${MAX_FILES_PER_DAY} files in a day, and this would go over. Try again tomorrow.`);
  }

  const created = now();
  // One batch, so a big upload is still a single call to the database.
  const rows = incoming.length
    ? await db.batch<{ id: number }>(
        incoming.map((p) =>
          db
            .prepare(
              `INSERT INTO files (book_id, logical_id, name, kind, size, src_size, sha256, r2_key, stamp, day, signature, ready, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?) RETURNING id`,
            )
            .bind(book.id, p.logicalId, p.file.name, kindOf(p.file.name), p.file.size, p.file.sourceSize ?? null, p.file.sha256, p.key!, stamp, day, p.file.signature?.length ? packSignature(p.file.signature) : null, created),
        ),
      )
    : [];
  const ids = plan.map((p) => (p.key ? rows[incoming.indexOf(p)].results[0].id : undefined));
  return c.json({
    stamp,
    day,
    files: plan.map((p, i) => ({ name: p.file.name, action: p.action, of: p.of ?? null, reason: p.reason ?? null, logicalId: p.logicalId, fileId: ids[i] ?? null })),
  });
});

async function findFile(c: Ctx, book: BookRow): Promise<FileRow | null> {
  return c.env.DB.prepare('SELECT * FROM files WHERE id = ? AND book_id = ?').bind(Number(c.req.param('file')), book.id).first<FileRow>();
}

// Step two: the bytes of one planned file.
app.put('/api/books/:book/files/:file', async (c) => {
  const book = await findBook(c);
  if (!book || !(await mayAdd(c, book))) return fail(c, 404, "That field book isn't open to add to.");
  const file = await findFile(c, book);
  if (!file) return fail(c, 404, "That upload wasn't planned, or it took too long. Try again.");
  if (file.ready) return c.json({ file: fileJson(file) });
  if (Number(c.req.header('content-length')) !== file.size || !c.req.raw.body) return fail(c, 400, "That isn't the size the upload was planned as.");
  try {
    // R2 checks the bytes against the hash the app computed, and refuses a mismatch.
    await files(c).put(file.r2_key, c.req.raw.body, {
      sha256: file.sha256,
      size: file.size,
      customMetadata: { book: book.name, day: file.day },
    });
  } catch (e) {
    console.error('upload failed', e);
    return fail(c, 400, "The file didn't arrive intact. Try again.");
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE files SET ready = 1 WHERE id = ?').bind(file.id),
    c.env.DB.prepare('UPDATE books SET updated_at = ? WHERE id = ?').bind(now(), book.id),
  ]);
  return c.json({ file: fileJson({ ...file, ready: 1 }) });
});

app.get('/api/books/:book/files/:file', async (c) => {
  const book = await findBook(c);
  if (!book) return fail(c, 404, "That field book doesn't exist.");
  if (!(await canView(c, book))) return fail(c, 401, 'This field book needs a password.', { locked: true });
  const file = await findFile(c, book);
  const object = file?.ready ? await files(c).get(file.r2_key) : null;
  if (!file || !object) return fail(c, 404, "That file isn't in this field book.");
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const image = IMAGE_TYPES[ext];
  return new Response(object.body, {
    headers: {
      // Only pictures are shown in the page; everything else is a download.
      'Content-Type': image ?? 'application/octet-stream',
      'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Content-Length': String(object.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      // A version's bytes never change. Private, because a book can be behind a password.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

app.delete('/api/books/:book/files/:file', async (c) => {
  const book = await findBook(c);
  const file = book && (await findFile(c, book));
  // Whoever planned an upload can call it off before its bytes are sent. What is in the book is its owner's to delete.
  if (!book || !(owns(c, book) || (file && !file.ready && c.req.query('versions') !== 'all' && (await mayAdd(c, book))))) return fail(c, 404, "That field book isn't yours to change.");
  if (!file) return fail(c, 404, "That file isn't in this field book.");
  // ?versions=all removes every version of the file, not only this one.
  const all = c.req.query('versions') === 'all';
  const { results } = all
    ? await c.env.DB.prepare('SELECT * FROM files WHERE book_id = ? AND logical_id = ?').bind(book.id, file.logical_id).all<FileRow>()
    : { results: [file] };
  await files(c).delete(results.flatMap((f) => (f.points_size != null ? [f.r2_key, pointsKey(f)] : [f.r2_key])));
  await c.env.DB.batch([
    ...results.map((f) => c.env.DB.prepare('DELETE FROM files WHERE id = ?').bind(f.id)),
    c.env.DB.prepare('UPDATE books SET updated_at = ? WHERE id = ?').bind(now(), book.id),
  ]);
  return c.json({ ok: true, deleted: results.length });
});

// Correct a guess: make a version its own file, or a file a version of another.
app.patch('/api/books/:book/files/:file', async (c) => {
  const book = await findBook(c);
  if (!book || !owns(c, book)) return fail(c, 404, "That field book isn't yours to change.");
  const file = await findFile(c, book);
  if (!file) return fail(c, 404, "That file isn't in this field book.");
  const target = str((await body(c)).versionOf, 20);
  let logicalId: string;
  if (target === 'none') logicalId = randomId(10);
  else {
    const other = target ? await c.env.DB.prepare('SELECT logical_id FROM files WHERE book_id = ? AND logical_id = ? LIMIT 1').bind(book.id, target).first() : null;
    if (!other) return fail(c, 400, "That file isn't in this field book.");
    logicalId = target!;
  }
  await c.env.DB.prepare('UPDATE files SET logical_id = ? WHERE id = ?').bind(logicalId, file.id).run();
  return c.json({ file: fileJson({ ...file, logical_id: logicalId }) });
});

// ------------------------------------------------------------------ a file's points as a table

// The owner's browser reads the job formats; the Worker can't. So the page
// sends each survey file's points as a small table, and the connector for AI
// chat apps (worker/mcp.ts) answers from that.
app.put('/api/books/:book/files/:file/points', async (c) => {
  const book = await findBook(c);
  const user = c.get('user');
  if (!book || !user || !owns(c, book)) return fail(c, 404, "That field book isn't yours to add to.");
  const file = await findFile(c, book);
  if (!file || !file.ready) return fail(c, 404, "That file isn't in this field book.");
  if (!POINT_KINDS.includes(file.kind)) return fail(c, 400, "That kind of file doesn't hold points.");
  const size = Number(c.req.header('content-length'));
  // A table is smaller than the job it came from, though a short points file's can be a little larger.
  const most = Math.min(MAX_POINTS_BYTES, Math.max(64 * 1024, file.size * 3));
  if (!Number.isInteger(size) || size <= 0 || size > most || !c.req.raw.body) return fail(c, 413, 'That table of points is too large.');
  const db = c.env.DB;
  const adding = size - (file.points_size ?? 0);
  const [used, limit] = [await usedBytes(db, user.id), await limitFor(db, user)];
  if (used + adding > limit) return fail(c, 413, "That would go over your account's upload limit.", { quota: true });
  if ((await siteBytes(db)) + adding > (await setting(db, 'site_cap_bytes'))) return fail(c, 507, 'OpenFieldView is out of storage space for now.', { siteFull: true });
  // Counted with the day's uploads, so sending tables in a loop runs into the same limit.
  if (!(await allow(db, `files:${user.id}`, MAX_FILES_PER_DAY, 86_400))) return fail(c, 429, 'Too many uploads today. Try again tomorrow.');
  await files(c).put(pointsKey(file), c.req.raw.body, { size, replaces: true, httpMetadata: { contentType: 'text/tab-separated-values; charset=utf-8' } });
  await db.prepare('UPDATE files SET points_size = ? WHERE id = ?').bind(size, file.id).run();
  return c.json({ file: fileJson({ ...file, points_size: size }) });
});

app.get('/api/books/:book/files/:file/points', async (c) => {
  const book = await findBook(c);
  if (!book) return fail(c, 404, "That field book doesn't exist.");
  if (!(await canView(c, book))) return fail(c, 401, 'This field book needs a password.', { locked: true });
  const file = await findFile(c, book);
  const object = file?.ready && file.points_size != null ? await files(c).get(pointsKey(file)) : null;
  if (!file || !object) return fail(c, 404, "That file's points haven't been made into a table yet.");
  return new Response(object.body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${file.name}.points.tsv`)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-cache',
    },
  });
});

// ------------------------------------------------------------------ the connector for AI chat apps

// Where worker/mcp.ts gets books and files. It is given no cookies: an
// assistant sees what anyone with the book's address sees, and a book with a
// view password needs the password each time (or the value that stands for
// it, the same one a browser keeps after unlocking the book).
function mcpBackend(c: Ctx): McpBackend {
  const db = c.env.DB;
  const url = new URL(c.req.url);
  const origin = url.origin;
  const rows = new Map<number, FileRow>();
  // An app can send the book's AI key with every request instead of in each tool's arguments.
  const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
  return {
    origin,
    headerKey: bearer ?? url.searchParams.get('key') ?? undefined,
    ai: aiStore(c, aiHelpers, { DB: c.env.DB, BUCKET: files(c) }, origin, (p) => c.executionCtx.waitUntil(p)),
    async open(code, password, key) {
      // As on the book's own page: asking for one address after another is looking for other people's books.
      const misses = `mcp-miss:${clientIp(c)}`;
      if (await over(db, misses, MCP_MAX_MISSES, 600)) {
        throw new ToolError("Too many field book addresses that don't exist were asked for from this app in the last few minutes. Wait ten minutes, then try again with the address checked.");
      }
      const book = await db.prepare('SELECT * FROM books WHERE id = ?').bind(code).first<BookRow>();
      if (!book) {
        await allow(db, misses, MCP_MAX_MISSES, 600);
        throw new ToolError(`There is no field book at ${origin}/b/${code}. Check the address with the person: the code is the six letters and digits after /b/. The book may also have been deleted.`);
      }
      // What stands in for the password from here on: also what lets the map window in the chat fetch the book's AI images.
      const access = book.view_pass_hash ? await unlockValue(db, book) : undefined;
      // The book's AI key opens it as its view password does.
      if (access && book.view_pass_hash && !(await keyOpens(db, book.id, key))) {
        if (!password) throw new ToolError('This field book has a view password. Ask the person for it and pass it as `password`.');
        if (!(await sameSecret(password, access))) {
          // Only wrong passwords are counted, so an assistant that passes the right one every time is never held up.
          const tries = `unlock:${book.id}:${clientIp(c)}`;
          if (await over(db, tries, MAX_UNLOCK_TRIES, 600)) throw new ToolError('Too many wrong passwords for this field book. Wait ten minutes before trying again.');
          if (!(await checkPassword(password, book.view_pass_hash))) {
            await allow(db, tries, MAX_UNLOCK_TRIES, 600);
            throw new ToolError("That isn't the view password for this field book. Ask the person to check it.");
          }
        }
      }
      const { results } = await db.prepare('SELECT * FROM files WHERE book_id = ? AND ready = 1 ORDER BY day, stamp, id').bind(book.id).all<FileRow>();
      for (const f of results) rows.set(f.id, f);
      const shown = bookJson(book);
      return {
        id: book.id,
        name: book.name,
        hasPassword: !!book.view_pass_hash,
        ...(access ? { access } : {}),
        summary: shown.summary && typeof shown.summary === 'object' ? (shown.summary as Record<string, unknown>) : null,
        ...(shown.showcase ? { simulated: shown.showcase.blurb } : {}),
        updatedAt: book.updated_at,
        files: results.map(mcpFile),
      };
    },
    async points(file) {
      const row = rows.get(file.id);
      const object = row && row.points_size != null ? await files(c).get(pointsKey(row)) : null;
      return object ? object.text() : undefined;
    },
    async bytes(file, offset, length) {
      const row = rows.get(file.id);
      const object = row ? await files(c).get(row.r2_key, { range: { offset, length } }) : null;
      return object ? new Uint8Array(await object.arrayBuffer()) : undefined;
    },
  };
}

app.all('/mcp', async (c) => {
  if (c.req.method === 'POST') {
    if (!c.env.DB || !hasStorage(c.env)) {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'This copy of OpenFieldView has no database, so it has no field books to read.' } }, 503);
    }
    await ensureSchema(c.env.DB);
  }
  return handleMcp(c.req.raw, mcpBackend(c));
});

// ------------------------------------------------------------------ AI layers

// What assistants add to a book, kept apart from its files: worker/ailayers.ts.
const aiHelpers: AiHelpers<Ctx> = {
  findBook,
  canView,
  accessOk: async (db, book, access) => {
    const row = await db.prepare('SELECT * FROM books WHERE id = ?').bind(book.id).first<BookRow>();
    return !!row?.view_pass_hash && (await sameSecret(access, await unlockValue(db, row)));
  },
  owns: (c, book) => owns(c, book as BookRow),
  async bookFolder(db, book) {
    const row = (await db.prepare('SELECT * FROM books WHERE id = ?').bind(book.id).first<BookRow>())!;
    return bookPrefix(await ownerEmail(db, row), row);
  },
  async room(db, book, adding) {
    if (adding <= 0) return undefined;
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(book.user_id).first<UserRow>();
    if (!user || user.disabled) return "This field book's owner can't add to it now.";
    if ((await usedBytes(db, user.id)) + adding > (await limitFor(db, user))) return "That would go over the field book owner's storage limit. They can make room by deleting files or AI layers.";
    if ((await siteBytes(db)) + adding > (await setting(db, 'site_cap_bytes'))) return 'OpenFieldView is out of storage space for now.';
    return undefined;
  },
  allow,
  over,
  clientIp,
  files,
};
aiRoutes(app, aiHelpers);

// The same tools as plain links under a book's address, for an assistant that
// can open web pages but has no connector added (worker/mcp.ts, answerLink).
// The book's page links to them with its own days, files and codes filled in.
const BOOK_CODE = /^[a-z0-9]{3,32}$/;

app.get('/b/:code/tools', (c) => {
  const code = bookId(c.req.param('code'));
  if (!BOOK_CODE.test(code)) return c.text('There is no field book at that address.', 404);
  return guideResponse(new URL(c.req.url).origin, code);
});

app.get('/b/:code/tools/:tool', async (c) => {
  if (!c.env.DB || !hasStorage(c.env)) return c.json({ error: 'This copy of OpenFieldView has no database, so it has no field books to read.' }, 503);
  await ensureSchema(c.env.DB);
  const url = new URL(c.req.url);
  return answerLink(url.origin, bookId(c.req.param('code')), c.req.param('tool'), url.searchParams, mcpBackend(c));
});

// ------------------------------------------------------------------ thumbnails

const thumbKey = (email: string, book: BookRow) => `${bookPrefix(email, book)}thumbnail.jpg`;

app.put('/api/books/:book/thumbnail', async (c) => {
  const book = await findBook(c);
  const user = c.get('user');
  if (!book || !user || !owns(c, book)) return fail(c, 404, "That field book isn't yours to change.");
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  // A JPEG starts FF D8 FF.
  if (bytes.length > MAX_THUMB_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail(c, 400, 'Send a small JPEG.');
  await files(c).put(thumbKey(user.email, book), bytes, { replaces: true, httpMetadata: { contentType: 'image/jpeg' } });
  await c.env.DB.prepare('UPDATE books SET has_thumb = 1 WHERE id = ?').bind(book.id).run();
  return c.json({ ok: true });
});

app.get('/api/books/:book/thumbnail', async (c) => {
  const book = await findBook(c);
  if (!book || !(await canView(c, book))) return fail(c, 404, 'No picture.');
  const object = book.has_thumb ? await files(c).get(thumbKey(await ownerEmail(c.env.DB, book), book)) : null;
  if (!object) return fail(c, 404, 'No picture.');
  return new Response(object.body, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff' },
  });
});

// ------------------------------------------------------------------ link cards

// The picture a link to the book shows when it's texted or posted: the map
// of its data beside its name and what it holds (src/linkcard.ts). Drawn by
// the owner's page, since a Worker on the free plan has too little time to
// draw a map, and named in the book page's tags (bookPage, below).

const linkCardKey = (email: string, book: BookRow) => `${bookPrefix(email, book)}link-card.jpg`;

app.put('/api/books/:book/link-card.jpg', async (c) => {
  const book = await findBook(c);
  const user = c.get('user');
  if (!book || !user || !owns(c, book)) return fail(c, 404, "That field book isn't yours to change.");
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > MAX_LINK_CARD_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return fail(c, 400, 'Send a small JPEG.');
  await files(c).put(linkCardKey(user.email, book), bytes, { replaces: true, httpMetadata: { contentType: 'image/jpeg' } });
  const at = now();
  await c.env.DB.prepare('UPDATE books SET link_card_at = ? WHERE id = ?').bind(at, book.id).run();
  return c.json({ ok: true, linkCardAt: at });
});

// Anyone may see it, a book with a password too: chat apps fetch it without the password (Nick, 2026-12-22).
app.get('/api/books/:book/link-card.jpg', async (c) => {
  const book = await findBook(c);
  if (!book) return fail(c, 404, 'No picture.');
  const object = book.link_card_at ? await files(c).get(linkCardKey(await ownerEmail(c.env.DB, book), book)) : null;
  if (!object) return fail(c, 404, 'No picture.');
  return new Response(object.body, {
    headers: {
      'Content-Type': 'image/jpeg',
      // Its address changes with each new picture (?v=).
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// ------------------------------------------------------------------ pages

app.all('/api/*', (c) => fail(c, 404, 'No such API.'));

// A field book's page and the local viewer are the map page; every other
// address is the app shell (sign in, your field books, admin).
const mapPage = (c: Ctx) => c.env.ASSETS.fetch(new Request(new URL('/book', c.req.url), { headers: c.req.raw.headers }));

const BOOK_ADDRESS = /^\/b\/([a-z0-9]+)(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/i;

/** What a book's page needs: the book, and every version of its files, oldest first. Null when there's no such book. */
async function pageBook(db: D1Database, id: string): Promise<{ row: BookRow; files: FileRow[] } | null> {
  // One trip to the database for both: the page waits on it before it starts.
  const [books, files] = await db.batch([db.prepare('SELECT * FROM books WHERE id = ?').bind(id), db.prepare('SELECT * FROM files WHERE book_id = ? AND ready = 1 ORDER BY day, stamp, id').bind(id)]);
  const row = (books.results as BookRow[])[0];
  return row ? { row, files: files.results as FileRow[] } : null;
}

/** What a link to the book shows. */
function previewOf(row: BookRow, files: FileRow[]): PreviewBook {
  const days = [...new Set(files.map((f) => f.day))].sort();
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    locked: !!row.view_pass_hash,
    linkCardAt: row.link_card_at,
    hasThumb: !!row.has_thumb,
    updatedAt: row.updated_at,
    files: new Set(files.map((f) => f.logical_id)).size,
    days: days.length,
    lastDay: days[days.length - 1] ?? null,
    simulated: !!row.showcase,
  };
}

/**
 * The points that go in the page's text: the start of each survey file's
 * table, newest file first, up to PAGE_TABLE_BYTES read in all and
 * PAGE_POINTS kept. Read side by side, since each is a trip to the bucket.
 */
async function pageTables(bucket: Store, rows: FileRow[], files: McpFile[]): Promise<TextTable[]> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let left = PAGE_TABLE_BYTES;
  const plan: { file: McpFile; length: number }[] = [];
  for (const file of files) {
    if (left < 4096) break;
    const length = Math.min(file.pointsSize!, left);
    plan.push({ file, length });
    left -= length;
  }
  const texts = await Promise.all(
    plan.map(async ({ file, length }) => {
      const whole = length >= file.pointsSize!;
      const object = await bucket.get(pointsKey(byId.get(file.id)!), whole ? undefined : { range: { offset: 0, length } });
      return object ? object.text() : undefined;
    }),
  );
  const tables: TextTable[] = [];
  let points = PAGE_POINTS;
  plan.forEach(({ file, length }, i) => {
    const text = texts[i];
    if (text === undefined || points <= 0) return;
    const table = partOfTable(file, text, length, file.pointsSize!, points);
    if (!table) return;
    tables.push(table);
    points -= table.count;
  });
  return tables;
}

/**
 * A book's page: the map page, with what makes it readable without running
 * it. In <head>, the tags that make a link to it show the book's card, name
 * and what it holds when it's texted or posted (worker/linkpreview.ts). At
 * the top of <body>, the book as text, for an AI assistant given the link
 * (worker/booktext.ts). Anything that goes wrong leaves the page as it is.
 */
async function bookPage(c: Ctx): Promise<Response> {
  const page = await mapPage(c);
  const at = BOOK_ADDRESS.exec(new URL(c.req.url).pathname);
  if (!at || page.status !== 200 || !c.env.DB) return page;
  const origin = new URL(c.req.url).origin;
  let tags: { title: string; tags: string };
  let text = '';
  try {
    await ensureSchema(c.env.DB);
    // The tags name the book, so a run of addresses with no book behind them is
    // someone looking for other people's books, as in GET /api/books/:book.
    const misses = `page-miss:${clientIp(c)}`;
    if (await over(c.env.DB, misses, MAX_MISSES, 600)) return page;
    const found = await pageBook(c.env.DB, bookId(at[1]));
    if (!found) {
      await allow(c.env.DB, misses, MAX_MISSES, 600);
      return page;
    }
    const { row, files: rows } = found;
    tags = linkPreview(previewOf(row, rows), origin, at[2]);
    try {
      const open = await canView(c, row);
      const shown = rows.map(mcpFile);
      const { summary, showcase } = bookJson(row);
      const book = {
        id: row.id,
        name: row.name,
        summary: summary && typeof summary === 'object' ? (summary as Record<string, unknown>) : null,
        hasPassword: !!row.view_pass_hash,
        ...(showcase ? { simulated: showcase.blurb } : {}),
        files: shown,
      };
      const tables = open && hasStorage(c.env) ? await pageTables(files(c), rows, tablesToRead(book, at[2])) : [];
      const aiLayers = open ? (await bookLayers(c.env.DB, row.id)).filter((l) => l.ready) : [];
      text = bookText({ origin, book, open, day: at[2], tables, aiLayers });
    } catch (e) {
      console.warn('No text for this page', e);
    }
  } catch (e) {
    console.warn('No link tags for this page', e);
    return page;
  }
  let out = new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(tags.title) })
    .on('head', { element: (el) => void el.append(tags.tags, { html: true }) });
  if (text) out = out.on('body', { element: (el) => void el.prepend(text, { html: true }) });
  const shown = out.transform(page);
  const headers = new Headers(shown.headers);
  // The page is no longer the file the tag was made for, and what it says
  // depends on the visitor: a book with a password shows its points only to a
  // browser that has unlocked it.
  headers.delete('etag');
  headers.delete('last-modified');
  headers.set('Cache-Control', 'private, no-cache');
  return new Response(shown.body, { status: shown.status, headers });
}

app.get('/b/*', bookPage);
app.get('/viewer', mapPage);
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: 'Something went wrong on the server. Try again.' }, 500);
});

export default app;
