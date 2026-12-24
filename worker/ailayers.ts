// AI layers in storage: what assistants add to a field book, apart from its
// files. Each layer is a row in ai_layers and one object in the bucket under
// the book's folder, at ai/<layer id>/<name>.<ending>. The files table, the
// points tables, versions, the day comparison and the plan never see them.
//
// Who may write: whoever holds one of the book's AI keys (made by the owner
// on the book's AI tab, kept here only as a hash), through the connector
// (worker/aitools.ts). The owner, signed in, may delete layers and keys but
// adds none here: layers come from assistants.

import type { Context, Hono } from 'hono';
import { checkImage, MAX_AI_IMAGE, MAX_AI_LAYERS, type AiSave, type AiStore, type AiWriter } from './aitools';
import { cleanName, finishImage, IMAGE_MIME, type AiLayer, type AiMeta, type ImageType } from '../src/aigeo';
import { ToolError } from '../src/pointtable';
import { randomId, randomToken, sha256Hex } from './crypto';
import { dayIn } from '../src/aigeo';
import { draftingItems, nextDraftingFile, readDrafting, readDraftingFile, undoDraftingFile, type DraftingFile } from '../src/export/drafting';
import type { McpBook } from './mcp';
import type { Store } from './storage';

/** What this file needs from worker/index.ts, handed over so the two don't import each other. */
export interface AiHelpers<C extends Context = Context> {
  /** The book named in the address, or null. */
  findBook(c: C): Promise<AiBookRow | null>;
  canView(c: C, book: AiBookRow): Promise<boolean>;
  /** Whether `access` is what the connector gave for this book in place of its view password. */
  accessOk(db: D1Database, book: AiBookRow, access: string): Promise<boolean>;
  owns(c: C, book: AiBookRow): boolean;
  /** The bucket folder of a book's own files. */
  bookFolder(db: D1Database, book: AiBookRow): Promise<string>;
  /** Whether the owner may store `adding` more bytes; a message that says why not. */
  room(db: D1Database, book: AiBookRow, adding: number): Promise<string | undefined>;
  /** Count a try against a limit, as index.ts's allow() does. */
  allow(db: D1Database, key: string, limit: number, windowSeconds: number, by?: number): Promise<boolean>;
  over(db: D1Database, key: string, limit: number, windowSeconds: number): Promise<boolean>;
  clientIp(c: C): string;
  /** Where the files are kept (worker/storage.ts). */
  files(c: C): Store;
}

export interface AiBookRow {
  id: string;
  user_id: number;
  name: string;
  summary: string | null;
}

interface LayerRow {
  id: string;
  book_id: string;
  name: string;
  kind: string;
  notes: string;
  made_by: string;
  key_id: number | null;
  day: string;
  r2_key: string | null;
  size: number;
  meta: string;
  ready: number;
  upload_hash: string | null;
  upload_until: string | null;
  created_at: string;
  updated_at: string;
}

interface KeyRow {
  id: number;
  book_id: string;
  key_hash: string;
  key_text: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

/** Keys one book may have at once. */
const MAX_KEYS = 10;
/** Wrong keys from one address in ten minutes. */
const MAX_KEY_MISSES = 20;
/** How long an address to send an image to lasts. */
const UPLOAD_MINUTES = 60;
/** Writes one account may make in a day, counted with its uploads (index.ts). */
const MAX_WRITES_A_DAY = 3000;
const KEY_PREFIX = 'ofv_';

const now = () => new Date().toISOString();

export function layerJson(r: LayerRow): AiLayer {
  let meta: AiMeta = {};
  try {
    meta = JSON.parse(r.meta) as AiMeta;
  } catch {
    // Left empty.
  }
  // Where a placement still waits for the image's size, it isn't the page's business.
  if (meta.image?.placement?.pending) meta = { ...meta, image: { ...meta.image, placement: { ...meta.image.placement, pending: undefined } } };
  return {
    id: r.id,
    name: r.name,
    kind: r.kind as AiLayer['kind'],
    notes: r.notes,
    madeBy: r.made_by,
    day: r.day,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    size: r.size,
    ready: !!r.ready,
    meta,
  };
}

const keyJson = (k: KeyRow) => ({ id: k.id, label: k.label, key: k.key_text, createdAt: k.created_at, lastUsedAt: k.last_used_at });

export async function bookLayers(db: D1Database, bookId: string): Promise<AiLayer[]> {
  const { results } = await db.prepare('SELECT * FROM ai_layers WHERE book_id = ? ORDER BY created_at, id').bind(bookId).all<LayerRow>();
  return results.map(layerJson);
}

/** The bytes a book's AI layers take, for its owner's limit. */
export const AI_BYTES_OF_USER = 'SELECT COALESCE(SUM(a.size), 0) FROM ai_layers a JOIN books b ON b.id = a.book_id WHERE b.user_id = ?1';
export const AI_BYTES_OF_SITE = 'SELECT COALESCE(SUM(size), 0) FROM ai_layers';

/** The day the owner is in, from the time zone their page saved with the book. */
function ownersDay(book: AiBookRow): string {
  try {
    const summary = book.summary ? (JSON.parse(book.summary) as { timeZone?: unknown }) : null;
    return dayIn(typeof summary?.timeZone === 'string' ? summary.timeZone : undefined);
  } catch {
    return dayIn(undefined);
  }
}

/** The key's row, if `key` is one of this site's AI keys. */
async function keyRow(db: D1Database, key: string): Promise<KeyRow | null> {
  if (!key.startsWith(KEY_PREFIX) || key.length > 200) return null;
  return db.prepare('SELECT * FROM ai_keys WHERE key_hash = ?').bind(await sha256Hex(key)).first<KeyRow>();
}

/** Whether `key` is a key of this book: it opens a book with a view password, as the password does. */
export async function keyOpens(db: D1Database, bookId: string, key: string | undefined): Promise<boolean> {
  if (!key) return false;
  const row = await keyRow(db, key);
  return !!row && row.book_id === bookId;
}

const MIME_OF_EXT: Record<string, string> = { json: 'application/json', geojson: 'application/geo+json', tsv: 'text/tab-separated-values; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** Where AI layers are kept, for the connector. */
export function aiStore<C extends Context>(c: C, h: AiHelpers<C>, env: { DB: D1Database; BUCKET: Store }, origin: string, waitUntil: (p: Promise<unknown>) => void): AiStore {
  const db = env.DB;
  const rowOf = async (book: McpBook) => (await db.prepare('SELECT * FROM books WHERE id = ?').bind(book.id).first<AiBookRow>())!;
  return {
    layers: (book) => bookLayers(db, book.id),

    async writer(book, key) {
      if (!key) {
        throw new ToolError(
          "Adding to a field book needs its AI key. Ask the person for it: as the book's owner they make one on the book's page, on the AI tab (the sparkle), and it starts ofv_. Never ask for their account password.",
        );
      }
      const misses = `aikey:${h.clientIp(c)}`;
      if (await h.over(db, misses, MAX_KEY_MISSES, 600)) throw new ToolError('Too many wrong AI keys from this app in the last few minutes. Wait ten minutes, then try again with the key checked.');
      const row = await keyRow(db, key);
      if (!row || row.book_id !== book.id) {
        await h.allow(db, misses, MAX_KEY_MISSES, 600);
        throw new ToolError(row ? 'That AI key is for another field book. Check the address and the key with the person.' : "That AI key isn't right, or the book's owner turned it off. Ask them for the key again, or a new one.");
      }
      waitUntil(db.prepare('UPDATE ai_keys SET last_used_at = ? WHERE id = ?').bind(now(), row.id).run());
      return { keyId: row.id, label: row.label, day: ownersDay(await rowOf(book)) };
    },

    async save(book, writer, s) {
      const row = await rowOf(book);
      const old = s.id ? await db.prepare('SELECT * FROM ai_layers WHERE id = ? AND book_id = ?').bind(s.id, book.id).first<LayerRow>() : null;
      if (s.id && !old) throw new ToolError(`This field book has no AI layer "${s.id}".`);
      if (!old) {
        const n = await db.prepare('SELECT COUNT(*) AS n FROM ai_layers WHERE book_id = ?').bind(book.id).first<{ n: number }>();
        if ((n?.n ?? 0) >= MAX_AI_LAYERS) throw new ToolError(`A field book holds at most ${MAX_AI_LAYERS} AI layers. Replace or delete one.`);
      }
      // Placed again only: the image and its address stay.
      const keepData = s.upload === false && !s.data && old;
      const size = s.data ? s.data.length : keepData ? old.size : 0;
      const why = await h.room(db, row, size - (old?.size ?? 0));
      if (why) throw new ToolError(why);
      if (!(await h.allow(db, `files:${row.user_id}`, MAX_WRITES_A_DAY, 86_400))) throw new ToolError('The owner of this field book has made too many changes today. Try again tomorrow.');
      const id = old?.id ?? randomId(10);
      const folder = await h.bookFolder(db, row);
      let r2Key = keepData ? old.r2_key : null;
      if (s.data) {
        r2Key = `${folder}ai/${id}/${cleanName(s.name)}.${s.ext}`;
        await env.BUCKET.put(r2Key, s.data, { httpMetadata: { contentType: MIME_OF_EXT[s.ext] ?? 'application/octet-stream' }, customMetadata: { madeBy: s.madeBy, aiLayer: id } });
        if (old?.r2_key && old.r2_key !== r2Key) await env.BUCKET.delete(old.r2_key);
      }
      let token: string | undefined;
      let until: string | undefined;
      if (!s.data && !keepData) {
        token = randomToken(24);
        until = new Date(Date.now() + UPLOAD_MINUTES * 60_000).toISOString();
      }
      if (s.meta.image) finishImage(s.meta.image);
      const stamp = now();
      const ready = s.data ? 1 : keepData ? old.ready : 0;
      const saved = await db
        .prepare(
          `INSERT INTO ai_layers (id, book_id, name, kind, notes, made_by, key_id, day, r2_key, size, meta, ready, upload_hash, upload_until, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)
           ON CONFLICT(id) DO UPDATE SET name = ?3, notes = ?5, made_by = ?6, key_id = ?7, day = ?8, r2_key = ?9, size = ?10, meta = ?11, ready = ?12,
             upload_hash = ?13, upload_until = ?14, updated_at = ?15
           RETURNING *`,
        )
        .bind(
          id,
          book.id,
          s.name,
          s.kind,
          s.notes,
          s.madeBy,
          writer.keyId,
          writer.day,
          r2Key,
          size,
          JSON.stringify(s.meta),
          ready,
          token ? await sha256Hex(token) : keepData ? old.upload_hash : null,
          until ?? (keepData ? old.upload_until : null),
          stamp,
        )
        .first<LayerRow>();
      return { layer: layerJson(saved!), ...(token ? { uploadUrl: `${origin}/api/ai-uploads/${token}`, uploadUntil: until } : {}) };
    },

    async data(book, layer) {
      const r = await db.prepare('SELECT r2_key FROM ai_layers WHERE id = ? AND book_id = ?').bind(layer.id, book.id).first<{ r2_key: string | null }>();
      const object = r?.r2_key ? await env.BUCKET.get(r.r2_key) : null;
      return object ? new Uint8Array(await object.arrayBuffer()) : undefined;
    },

    async remove(book, _writer, id) {
      await removeLayers(env, book.id, 'id = ?', [id]);
    },

    async fetchImage(url) {
      let res: Response;
      try {
        res = await fetch(url, { headers: { 'User-Agent': 'OpenFieldView (+https://openfieldview.org/ai)', Accept: 'image/png,image/jpeg,image/webp,*/*;q=0.5' }, redirect: 'follow' });
      } catch {
        throw new ToolError(`That image couldn't be fetched from ${url}. Check the address, or send the image with upload true.`);
      }
      if (!res.ok) throw new ToolError(`Fetching ${url} answered ${res.status}. Check the address, or send the image with upload true.`);
      const said = Number(res.headers.get('content-length'));
      if (said > MAX_AI_IMAGE) throw new ToolError('That image is over 25 MB. Make it smaller and send it again.');
      // Read no more than the limit, whatever the server says.
      const reader = res.body?.getReader();
      if (!reader) throw new ToolError(`${url} sent nothing.`);
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_AI_IMAGE) {
          await reader.cancel();
          throw new ToolError('That image is over 25 MB. Make it smaller and send it again.');
        }
        parts.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const p of parts) {
        bytes.set(p, at);
        at += p.length;
      }
      return bytes;
    },
  };
}

/** Delete AI layers of a book, their objects first. */
async function removeLayers(env: { DB: D1Database; BUCKET: Store }, bookId: string, where: string, binds: unknown[]): Promise<number> {
  const { results } = await env.DB.prepare(`SELECT id, r2_key FROM ai_layers WHERE book_id = ? AND ${where}`)
    .bind(bookId, ...binds)
    .all<{ id: string; r2_key: string | null }>();
  const keys = results.flatMap((r) => (r.r2_key ? [r.r2_key] : []));
  for (let i = 0; i < keys.length; i += 1000) await env.BUCKET.delete(keys.slice(i, i + 1000));
  if (results.length) await env.DB.prepare(`DELETE FROM ai_layers WHERE book_id = ? AND ${where}`).bind(bookId, ...binds).run();
  return results.length;
}

/** Remove a deleted book's AI rows (its objects go with its folder). */
export const forgetBook = (db: D1Database, bookId: string) => [db.prepare('DELETE FROM ai_layers WHERE book_id = ?').bind(bookId), db.prepare('DELETE FROM ai_keys WHERE book_id = ?').bind(bookId)];
export const forgetUser = (db: D1Database, userId: number) => [
  db.prepare('DELETE FROM ai_layers WHERE book_id IN (SELECT id FROM books WHERE user_id = ?)').bind(userId),
  db.prepare('DELETE FROM ai_keys WHERE book_id IN (SELECT id FROM books WHERE user_id = ?)').bind(userId),
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ------------------------------------------------------------------ the routes

type AnyApp = Hono<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function aiRoutes<C extends Context>(app: AnyApp, h: AiHelpers<C>) {
  const fail = (c: Context, status: 400 | 401 | 403 | 404 | 413 | 429 | 507, error: string, extra: Record<string, unknown> = {}) => c.json({ error, ...extra }, status);
  const env = (c: Context) => ({ DB: (c.env as { DB: D1Database }).DB, BUCKET: h.files(c as C) });

  // The book's AI layers, and for its owner, its keys.
  app.get('/api/books/:book/ai', async (c) => {
    const book = await h.findBook(c as C);
    if (!book) return fail(c, 404, "That field book doesn't exist.");
    if (!(await h.canView(c as C, book))) return fail(c, 401, 'This field book needs a password.', { locked: true });
    const db = env(c).DB;
    const keys = h.owns(c as C, book)
      ? (await db.prepare('SELECT * FROM ai_keys WHERE book_id = ? ORDER BY id').bind(book.id).all<KeyRow>()).results.map(keyJson)
      : undefined;
    return c.json({ layers: await bookLayers(db, book.id), ...(keys ? { keys } : {}) });
  });

  // A layer's GeoJSON, copied points or image.
  app.get('/api/books/:book/ai/:layer', async (c) => {
    const book = await h.findBook(c as C);
    if (!book) return fail(c, 404, "That field book doesn't exist.");
    // The map window in a chat app (worker/mapview.ts) has no cookie: it shows a book with a password by the value the connector gave it.
    const access = c.req.query('access');
    if (!(await h.canView(c as C, book)) && !(access && (await h.accessOk(env(c).DB, book, access)))) return fail(c, 401, 'This field book needs a password.', { locked: true });
    const row = await env(c).DB.prepare('SELECT * FROM ai_layers WHERE id = ? AND book_id = ?').bind(c.req.param('layer'), book.id).first<LayerRow>();
    const object = row?.ready && row.r2_key ? await env(c).BUCKET.get(row.r2_key) : null;
    if (!row || !object) return fail(c, 404, "That AI layer isn't in this field book.");
    const ext = row.r2_key!.split('.').pop()!;
    return new Response(object.body, {
      headers: {
        'Content-Type': MIME_OF_EXT[ext] ?? 'application/octet-stream',
        'Content-Length': String(object.size),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        // A layer can be replaced under the same id: the page asks again when it was updated (?v=).
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });

  // The owner deletes one layer, or every layer filed under a day.
  app.delete('/api/books/:book/ai/:layer', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    const n = await removeLayers(env(c), book.id, 'id = ?', [c.req.param('layer')]);
    return n ? c.json({ ok: true, deleted: n }) : fail(c, 404, "That AI layer isn't in this field book.");
  });
  app.delete('/api/books/:book/ai', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    // One day (?day=), or a run of them (?from=&to=, either end open): a book's
    // page for a day stands for every day until its next upload.
    const day = c.req.query('day');
    const from = day ?? c.req.query('from') ?? '0000-00-00';
    const to = day ?? c.req.query('to') ?? '9999-99-99';
    if ((day === undefined && c.req.query('from') === undefined && c.req.query('to') === undefined) || !DAY.test(from) || !DAY.test(to)) return fail(c, 400, 'Say which day or days, YYYY-MM-DD.');
    return c.json({ ok: true, deleted: await removeLayers(env(c), book.id, 'day >= ? AND day <= ?', [from, to]) });
  });

  // The plan's drafting, which an assistant writes with draft_plan: its owner
  // can take an item off it (PUT with the drafting less that item) or go back
  // one change (undo). It stays the assistant's work, marked as edited.
  // A drafting kept on the owner's device (pasted from an assistant's answer)
  // is saved with a PUT too: it makes the book's drafting when there is none.
  const saveDrafting = async (c: Context, book: AiBookRow, change: (file: DraftingFile) => DraftingFile | undefined, madeBy?: string) => {
    const store = aiStore(c as C, h, env(c), new URL(c.req.url).origin, (p) => c.executionCtx.waitUntil(p));
    const ref = { id: book.id } as McpBook;
    const layers = await bookLayers(env(c).DB, book.id);
    const layer = layers.filter((l) => l.kind === 'drafting').pop();
    if (!layer && madeBy === undefined) return fail(c, 404, 'This field book has no drafting.');
    const bytes = layer ? await store.data(ref, layer) : undefined;
    const next = change(readDraftingFile(bytes ? new TextDecoder().decode(bytes) : undefined));
    if (!next) return fail(c, 400, 'There is no earlier drafting to go back to.');
    try {
      const { layer: saved } = await store.save(ref, { keyId: null, label: 'Owner', day: layer?.day ?? ownersDay(book) }, {
        id: layer?.id,
        name: layer?.name ?? 'Plan drafting',
        kind: 'drafting',
        notes: layer?.notes ?? '',
        madeBy: layer?.madeBy ?? madeBy ?? 'Owner',
        meta: { drafting: { items: draftingItems(next.drafting).length, undo: next.history.length, editedByOwner: now() } },
        data: new TextEncoder().encode(JSON.stringify(next)),
        ext: 'json',
      });
      return c.json({ layer: saved, file: next });
    } catch (e) {
      if (e instanceof ToolError) return fail(c, 400, e.message);
      throw e;
    }
  };
  app.put('/api/books/:book/drafting', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    let drafting;
    let madeBy: string | undefined;
    try {
      const body = (await c.req.json()) as { drafting?: unknown; madeBy?: unknown };
      drafting = readDrafting(body.drafting);
      // Who made a drafting the owner saves from their device, for a book that has none yet.
      if (typeof body.madeBy === 'string' && body.madeBy.trim()) madeBy = body.madeBy.trim().slice(0, 80);
    } catch (e) {
      return fail(c, 400, (e as Error).message);
    }
    return saveDrafting(c, book, (file) => nextDraftingFile(file, drafting), madeBy);
  });
  app.post('/api/books/:book/drafting/undo', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    return saveDrafting(c, book, undoDraftingFile);
  });

  // Keys: made and turned off by the owner, who can see them again on the AI tab.
  app.post('/api/books/:book/ai-keys', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    const db = env(c).DB;
    const count = await db.prepare('SELECT COUNT(*) AS n FROM ai_keys WHERE book_id = ?').bind(book.id).first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_KEYS) return fail(c, 400, `A field book can have ${MAX_KEYS} AI keys at once. Turn one off first.`);
    let label = 'AI assistant';
    try {
      const b = (await c.req.json()) as { label?: unknown };
      if (typeof b.label === 'string' && b.label.trim()) label = b.label.replace(/\s+/g, ' ').trim().slice(0, 40);
    } catch {
      // No label given.
    }
    const key = `${KEY_PREFIX}${book.id}_${randomToken(24)}`;
    await db
      .prepare('INSERT INTO ai_keys (book_id, key_hash, key_text, label, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(book.id, await sha256Hex(key), key, label, now())
      .run();
    const { results } = await db.prepare('SELECT * FROM ai_keys WHERE book_id = ? ORDER BY id').bind(book.id).all<KeyRow>();
    return c.json({ key, keys: results.map(keyJson) });
  });
  app.delete('/api/books/:book/ai-keys/:id', async (c) => {
    const book = await h.findBook(c as C);
    if (!book || !h.owns(c as C, book)) return fail(c, 404, "That field book isn't yours to change.");
    await env(c).DB.prepare('DELETE FROM ai_keys WHERE id = ? AND book_id = ?').bind(Number(c.req.param('id')), book.id).run();
    return c.json({ ok: true });
  });

  // An image an assistant sends to the address add_ai_image gave it. The
  // address is the permission: no cookie, from any app or command line.
  app.options('/api/ai-uploads/:token', () => new Response(null, { status: 204, headers: UPLOAD_CORS }));
  app.put('/api/ai-uploads/:token', async (c) => {
    const answer = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...UPLOAD_CORS } });
    const db = env(c).DB;
    if (await h.over(db, `aiup:${h.clientIp(c as C)}`, MAX_KEY_MISSES, 600)) return answer(429, { error: 'Too many tries. Wait ten minutes.' });
    const row = await db.prepare('SELECT * FROM ai_layers WHERE upload_hash = ?').bind(await sha256Hex(c.req.param('token'))).first<LayerRow>();
    if (!row || !row.upload_until || row.upload_until < now()) {
      await h.allow(db, `aiup:${h.clientIp(c as C)}`, MAX_KEY_MISSES, 600);
      return answer(404, { error: 'That upload address has expired or has been used. Ask for a new one: add_ai_image (or place_ai_image) with upload true.' });
    }
    if (Number(c.req.header('content-length') ?? 0) > MAX_AI_IMAGE) return answer(413, { error: 'That image is over 25 MB.' });
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    let info: { type: ImageType; width: number; height: number };
    try {
      info = checkImage(bytes);
    } catch (e) {
      return answer(400, { error: (e as Error).message });
    }
    const book = (await db.prepare('SELECT * FROM books WHERE id = ?').bind(row.book_id).first<AiBookRow>())!;
    const why = await h.room(db, book, bytes.length - row.size);
    if (why) return answer(413, { error: why });
    const meta = JSON.parse(row.meta) as AiMeta;
    const image = { ...(meta.image ?? {}), type: info.type, width: info.width, height: info.height } as NonNullable<AiMeta['image']>;
    finishImage(image);
    const ext = info.type === 'jpeg' ? 'jpg' : info.type;
    const r2Key = `${await h.bookFolder(db, book)}ai/${row.id}/${cleanName(row.name)}.${ext}`;
    await env(c).BUCKET.put(r2Key, bytes, { httpMetadata: { contentType: IMAGE_MIME[info.type] }, customMetadata: { madeBy: row.made_by, aiLayer: row.id } });
    if (row.r2_key && row.r2_key !== r2Key) await env(c).BUCKET.delete(row.r2_key);
    const saved = await db
      .prepare('UPDATE ai_layers SET r2_key = ?, size = ?, meta = ?, ready = 1, upload_hash = NULL, upload_until = NULL, updated_at = ? WHERE id = ? RETURNING *')
      .bind(r2Key, bytes.length, JSON.stringify({ ...meta, image }), now(), row.id)
      .first<LayerRow>();
    const layer = layerJson(saved!);
    return answer(200, {
      ok: true,
      layer: layer.id,
      name: layer.name,
      width: info.width,
      height: info.height,
      placed: !!image.corners,
      ...(image.corners ? {} : { note: 'The image is in, but has no place yet: call place_ai_image with its corners or control points.' }),
    });
  });
}

const UPLOAD_CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };

export type { AiSave, AiWriter };
