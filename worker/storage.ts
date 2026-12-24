// Where the uploaded files are kept.
//
// On Cloudflare that is the R2 bucket wrangler.jsonc binds, and nothing here
// changes it. A copy running on its own server (docs/own-server.md) has no
// such bucket: its admin chooses a folder on the server, which is where it
// starts out, or a Cloudflare R2 bucket reached with an API token. The keys
// are the same everywhere (<email>/<book>/<upload time>/<file>), so a folder
// reads like the bucket does.

import { r2Store, type R2Place } from './r2s3';

export interface StoredObject {
  /** The size of the whole file, also when only a part of it was asked for. */
  size: number;
  body: ReadableStream;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface PutOptions {
  /** The bytes' SHA-256 in hex. Bytes that don't match it are refused. */
  sha256?: string;
  /** The length of a stream, when it is known. */
  size?: number;
  /** The key is one that is written again and again (a thumbnail, not an upload). */
  replaces?: boolean;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

/** The part of an R2 bucket OpenFieldView uses. */
export interface Store {
  get(key: string, options?: { range?: { offset: number; length?: number } }): Promise<StoredObject | null>;
  put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string, options?: PutOptions): Promise<unknown>;
  delete(keys: string | string[]): Promise<unknown>;
  list(options: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  /** Every place this store reads from, when it is more than one (see `layered`). */
  everywhere?(): Promise<Store[]>;
}

/** A place the admin of a server can keep files in. */
export type Place = { kind: 'folder'; path: string } | ({ kind: 'r2' } & R2Place);

export interface StorageEnv {
  DB: D1Database;
  /** On Cloudflare: the bucket from wrangler.jsonc. */
  BUCKET?: R2Bucket;
  /** On a server of your own: the folders of the machine it runs on (server/files.mjs). */
  LOCAL_FILES?: Fetcher;
  /** On a server of your own: the folder files go in until the admin chooses another place. */
  FILES_FOLDER?: string;
}

/** Whether this copy runs on a server of its own, where the admin chooses the place. */
export const onOwnServer = (env: Pick<StorageEnv, 'LOCAL_FILES'>) => !!env.LOCAL_FILES;

// ------------------------------------------------------------------ the bucket from wrangler.jsonc

function boundBucket(bucket: R2Bucket): Store {
  return {
    get: (key, options) => bucket.get(key, options?.range ? { range: options.range } : undefined),
    put: (key, value, options = {}) => bucket.put(key, value as ArrayBuffer, { sha256: options.sha256, httpMetadata: options.httpMetadata, customMetadata: options.customMetadata }),
    delete: (keys) => bucket.delete(keys),
    list: (options) => bucket.list(options),
  };
}

// ------------------------------------------------------------------ a folder on the server

/** The same error the server's file service gave, to show the admin. */
async function folderProblem(res: Response): Promise<Error> {
  let message = `The server's files answered ${res.status}.`;
  try {
    const data = (await res.json()) as { error?: string };
    if (data.error) message = data.error;
  } catch {
    // Not JSON: the status has to do.
  }
  return new Error(message);
}

const filesUrl = (action: string, params: Record<string, string>) => `http://files/${action}?${new URLSearchParams(params)}`;

export function folderStore(files: Fetcher, root: string): Store {
  return {
    async get(key, options) {
      const range = options?.range;
      const res = await files.fetch(filesUrl('object', { root, key }), {
        headers: range ? { range: `bytes=${range.offset}-${range.length === undefined ? '' : range.offset + range.length - 1}` } : {},
      });
      if (res.status === 404) {
        await res.body?.cancel();
        return null;
      }
      if (!res.ok) throw await folderProblem(res);
      return { size: Number(res.headers.get('x-size') ?? 0), body: res.body ?? new Response('').body!, text: () => res.text(), arrayBuffer: () => res.arrayBuffer() };
    },
    async put(key, value, options = {}) {
      const res = await files.fetch(filesUrl('object', { root, key }), { method: 'PUT', body: value as BodyInit, headers: options.sha256 ? { 'x-sha256': options.sha256.toLowerCase() } : {} });
      if (!res.ok) throw await folderProblem(res);
      await res.body?.cancel();
    },
    async delete(keys) {
      const res = await files.fetch(filesUrl('delete', { root }), { method: 'POST', body: JSON.stringify({ keys: typeof keys === 'string' ? [keys] : keys }) });
      if (!res.ok) throw await folderProblem(res);
      await res.body?.cancel();
    },
    async list(options) {
      const res = await files.fetch(filesUrl('list', { root, prefix: options.prefix ?? '', cursor: options.cursor ?? '', limit: String(options.limit ?? 1000) }));
      if (!res.ok) throw await folderProblem(res);
      return (await res.json()) as { objects: { key: string }[]; truncated: boolean; cursor?: string };
    },
  };
}

/** Make the folder if it isn't there and try writing to it. Gives the folder's full path and the room left on its disk. */
export async function checkFolder(files: Fetcher, root: string): Promise<{ path: string; freeBytes: number | null }> {
  const res = await files.fetch(filesUrl('check', { root }), { method: 'POST' });
  if (!res.ok) throw await folderProblem(res);
  return (await res.json()) as { path: string; freeBytes: number | null };
}

// ------------------------------------------------------------------ the place in use, and the ones before it

/**
 * Files go into the first place. They are read from it, then from the places
 * the admin used before, so changing the place leaves every file that was
 * already uploaded where it is, and still there to open. A delete is made in
 * all of them.
 */
export function layered(stores: Store[]): Store {
  const [first, ...earlier] = stores;
  if (!earlier.length) return first;
  /** A place that can't be reached (a drive unplugged, a token revoked) counts as not having the file. */
  const quietly = async <T>(what: Promise<T>, otherwise: T): Promise<T> => {
    try {
      return await what;
    } catch (e) {
      console.warn('An earlier place for files could not be used', e);
      return otherwise;
    }
  };
  return {
    async get(key, options) {
      const found = await first.get(key, options);
      if (found) return found;
      for (const store of earlier) {
        const object = await quietly(store.get(key, options), null);
        if (object) return object;
      }
      return null;
    },
    async put(key, value, options) {
      await first.put(key, value, options);
      // An older copy elsewhere would otherwise come back if the admin returned to that place.
      if (options?.replaces) await Promise.all(earlier.map((store) => quietly(store.delete(key), undefined)));
    },
    async delete(keys) {
      await first.delete(keys);
      await Promise.all(earlier.map((store) => quietly(store.delete(keys), undefined)));
    },
    // Only the first: deletePrefix (below) goes through each place in turn.
    list: (options) => first.list(options),
    everywhere: async () => stores,
  };
}

/** Delete everything under a prefix, in every place files have been kept. */
export async function deletePrefix(store: Store, prefix: string) {
  const all = (await store.everywhere?.()) ?? [store];
  for (const [i, one] of all.entries()) {
    try {
      let cursor: string | undefined;
      do {
        const page = await one.list({ prefix, cursor, limit: 1000 });
        if (page.objects.length) await one.delete(page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    } catch (e) {
      // The place in use has to work. One from before may be gone for good.
      if (i === 0) throw e;
      console.warn('An earlier place for files could not be cleared', e);
    }
  }
}

// ------------------------------------------------------------------ the admin's choice

const PLACE_KEY = 'storage';
const EARLIER_KEY = 'storage_before';
/** Places remembered after the admin moves on from them. */
const MAX_EARLIER = 6;

function readPlace(v: unknown): Place | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const p = v as Record<string, unknown>;
  if (p.kind === 'folder' && typeof p.path === 'string' && p.path) return { kind: 'folder', path: p.path };
  if (p.kind === 'r2' && [p.account, p.bucket, p.accessKeyId, p.secretAccessKey].every((s) => typeof s === 'string' && s)) {
    return { kind: 'r2', account: p.account as string, bucket: p.bucket as string, accessKeyId: p.accessKeyId as string, secretAccessKey: p.secretAccessKey as string };
  }
  return undefined;
}

const samePlace = (a: Place, b: Place) =>
  a.kind === 'folder' ? b.kind === 'folder' && a.path.toLowerCase() === b.path.toLowerCase() : b.kind === 'r2' && a.account === b.account && a.bucket === b.bucket;

async function saved(db: D1Database): Promise<{ place?: Place; earlier: Place[]; text: string }> {
  const { results } = await db.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(PLACE_KEY, EARLIER_KEY).all<{ key: string; value: string }>();
  const values = new Map(results.map((r) => [r.key, r.value]));
  let place: Place | undefined;
  let earlier: Place[] = [];
  try {
    place = readPlace(JSON.parse(values.get(PLACE_KEY) ?? 'null'));
    const list = JSON.parse(values.get(EARLIER_KEY) ?? '[]') as unknown[];
    earlier = Array.isArray(list) ? list.flatMap((v) => readPlace(v) ?? []) : [];
  } catch {
    // Settings that don't parse are as good as none: the server's own folder is used.
  }
  return { place, earlier, text: `${values.get(PLACE_KEY) ?? ''}\n${values.get(EARLIER_KEY) ?? ''}` };
}

/** Where a server keeps files now, and where it did before. */
export async function places(env: StorageEnv): Promise<{ place: Place; earlier: Place[]; chosen: boolean }> {
  const s = await saved(env.DB);
  return { place: s.place ?? { kind: 'folder', path: env.FILES_FOLDER ?? '' }, earlier: s.earlier, chosen: !!s.place };
}

function storeAt(env: StorageEnv, place: Place): Store {
  return place.kind === 'folder' ? folderStore(env.LOCAL_FILES!, place.path) : r2Store(place);
}

/** The store made for the settings as they were last read, kept while they stay the same. */
let made: { text: string; folder: string; store: Store } | undefined;

/** Where this copy of the site keeps its files. */
export async function storeFor(env: StorageEnv): Promise<Store> {
  if (!onOwnServer(env)) return boundBucket(env.BUCKET!);
  const s = await saved(env.DB);
  const folder = env.FILES_FOLDER ?? '';
  if (made?.text === s.text && made.folder === folder) return made.store;
  const stores = [s.place ?? ({ kind: 'folder', path: folder } as Place), ...s.earlier].map((p) => storeAt(env, p));
  const store = layered(stores);
  made = { text: s.text, folder, store };
  return store;
}

/** A store that is only looked up when it is first used: most requests touch no file. */
export function lazyStore(find: () => Promise<Store>): Store {
  let found: Promise<Store> | undefined;
  const store = () => (found ??= find());
  return {
    get: async (key, options) => (await store()).get(key, options),
    put: async (key, value, options) => (await store()).put(key, value, options),
    delete: async (keys) => (await store()).delete(keys),
    list: async (options) => (await store()).list(options),
    everywhere: async () => {
      const real = await store();
      return (await real.everywhere?.()) ?? [real];
    },
  };
}

/** Try a place out: write a small file, read it back and remove it. Throws what is wrong, in words for the admin. */
export async function tryPlace(env: StorageEnv, place: Place): Promise<{ path?: string; freeBytes?: number | null }> {
  const about = place.kind === 'folder' ? await checkFolder(env.LOCAL_FILES!, place.path) : {};
  const store = storeAt(env, place.kind === 'folder' ? { kind: 'folder', path: (about as { path: string }).path } : place);
  const key = `openfieldview-check-${crypto.randomUUID()}.txt`;
  const text = 'OpenFieldView wrote this file to check that it can keep files here, and removes it straight after.';
  await store.put(key, text);
  const back = await store.get(key);
  const same = back ? (await back.text()) === text : false;
  await store.delete(key);
  if (!same) throw new Error("A file written there didn't read back the same.");
  return about;
}

/** Make a place the one files go to. The place in use until now is still read from. */
export async function choosePlace(env: StorageEnv, place: Place) {
  const now = await places(env);
  // The server's own folder counts as a place before, also when it was never chosen: files may have gone there.
  const earlier = [now.place, ...now.earlier].filter((p) => !samePlace(p, place) && (p.kind !== 'folder' || p.path));
  const unique = earlier.filter((p, i) => earlier.findIndex((q) => samePlace(p, q)) === i).slice(0, MAX_EARLIER);
  const put = 'INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2';
  await env.DB.batch([env.DB.prepare(put).bind(PLACE_KEY, JSON.stringify(place)), env.DB.prepare(put).bind(EARLIER_KEY, JSON.stringify(unique))]);
}

/** Stop reading from an earlier place. Files that are only there no longer open. */
export async function forgetPlace(env: StorageEnv, index: number) {
  const now = await places(env);
  const earlier = now.earlier.filter((_, i) => i !== index);
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2').bind(EARLIER_KEY, JSON.stringify(earlier)).run();
}

/** A place as the admin page shows it: never with the secret. */
export function placeJson(place: Place) {
  return place.kind === 'folder' ? { kind: 'folder' as const, path: place.path } : { kind: 'r2' as const, account: place.account, bucket: place.bucket, accessKeyId: place.accessKeyId };
}
