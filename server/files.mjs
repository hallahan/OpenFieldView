// The folders of the machine a server of your own runs on (docs/own-server.md).
//
// The site's code runs in the Workers runtime, which can't open a file. This
// runs beside it in Node and is handed to it as LOCAL_FILES: the only caller
// is the Worker, and nothing here listens on the network. A file's key
// (<email>/<book>/<upload time>/<file>) is its path under the folder the admin
// chose, so the folder can be read, copied and backed up like any other.

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir, stat, statfs, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Where a file is written before it is whole, inside the folder so the move into place is on one disk. */
const TEMP = '.openfieldview-incoming';
const DAY_MS = 86_400_000;

// What Windows won't have in a name: these characters, a name that is one of
// its devices (CON, NUL, COM1...), and a dot or space at the end. Each is
// written as % and its code, on every system, so a folder copied from one to
// another still reads the same. % itself is written that way too, which is
// what lets the name be read back.
// eslint-disable-next-line no-control-regex
const NOT_IN_A_NAME = /[<>:"\\|?*%\u0000-\u001f\u007f]/g;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;
const coded = (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;

/** One part of a key as the name of a file or folder. */
export function nameOf(part) {
  let name = part.replace(NOT_IN_A_NAME, coded);
  if (DEVICE.test(name)) name = coded(name[0]) + name.slice(1);
  if (/[. ]$/.test(name)) name = name.slice(0, -1) + coded(name[name.length - 1]);
  return name;
}

/** The part of a key a file or folder's name stands for. */
export const partOf = (name) => name.replace(/%([0-9A-F]{2})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));

/** A problem to tell the admin about, with the status the answer carries. */
class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The folder as a full path. */
export function rootOf(typed) {
  const root = (typed ?? '').trim();
  if (!root || !isAbsolute(root)) throw new Problem(400, `Give the folder's full path, such as ${process.platform === 'win32' ? 'D:\\OpenFieldView\\files' : '/srv/openfieldview/files'}.`);
  return resolve(root);
}

/** Where a key's file is under the folder. */
export function pathOf(root, key) {
  const parts = String(key).split('/');
  if (!key || parts.some((p) => !p || p === '.' || p === '..')) throw new Problem(400, `"${key}" can't be a file's place in the folder.`);
  const path = join(root, ...parts.map(nameOf));
  // Belt and braces: nothing a key holds may lead out of the folder.
  if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Problem(400, `"${key}" can't be a file's place in the folder.`);
  return path;
}

/** What went wrong with the disk, in words for the admin. */
function explain(e, root) {
  if (e instanceof Problem) return e;
  const where = e.path ?? root;
  switch (e.code) {
    case 'ENOSPC':
      return new Problem(507, `The disk ${root} is on is full.`);
    case 'EACCES':
    case 'EPERM':
      return new Problem(403, `The server isn't allowed to write to ${where}. Check the folder's permissions for the account the server runs as.`);
    case 'ENOENT':
      return new Problem(404, `${where} isn't there. Check that the drive is connected.`);
    case 'ENOTDIR':
    case 'EEXIST':
      return new Problem(400, `${where} is a file, not a folder.`);
    case 'ENAMETOOLONG':
      return new Problem(400, `That makes a path longer than the disk allows: ${where}`);
    default:
      return new Problem(500, `The server couldn't use ${where}: ${e.message}`);
  }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** Every file under a folder as a key, given the key of the folder itself ('' or ending in /). */
async function keysUnder(dir, prefix, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return out;
    throw e;
  }
  for (const entry of entries) {
    if (!prefix && entry.name === TEMP) continue;
    const key = prefix + partOf(entry.name);
    if (entry.isDirectory()) await keysUnder(join(dir, entry.name), `${key}/`, out);
    else if (entry.isFile()) out.push(key);
  }
  return out;
}

/** Remove the folders a deleted file leaves empty, up to but not including the root. */
async function tidy(root, dir) {
  while (dir.length > root.length && dir.startsWith(root)) {
    try {
      await rmdir(dir);
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

/** Uploads that never finished, left behind by a server that was stopped mid-way. Cleared once for each folder. */
const cleared = new Set();
async function clearStale(root) {
  if (cleared.has(root)) return;
  cleared.add(root);
  try {
    for (const name of await readdir(join(root, TEMP))) {
      const path = join(root, TEMP, name);
      if (Date.now() - (await stat(path)).mtimeMs > DAY_MS) await rm(path, { force: true });
    }
  } catch {
    // Nothing there to clear.
  }
}

async function getObject(root, key, request) {
  const path = pathOf(root, key);
  let info;
  try {
    info = await stat(path);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return json({ error: 'No such file.' }, 404);
    throw e;
  }
  if (!info.isFile()) return json({ error: 'No such file.' }, 404);
  const headers = { 'x-size': String(info.size), 'content-type': 'application/octet-stream' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!info.size) return new Response(null, { headers });
  if (!range) return new Response(Readable.toWeb(createReadStream(path)), { headers });
  const start = Number(range[1]);
  const end = Math.min(range[2] ? Number(range[2]) : info.size - 1, info.size - 1);
  // Past the end: there is such a file, and this part of it is empty.
  if (start > end) return new Response(null, { status: 206, headers });
  return new Response(Readable.toWeb(createReadStream(path, { start, end })), { status: 206, headers });
}

async function putObject(root, key, request) {
  const path = pathOf(root, key);
  const wanted = request.headers.get('x-sha256');
  await mkdir(join(root, TEMP), { recursive: true });
  void clearStale(root);
  const incoming = join(root, TEMP, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  try {
    const hashing = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(request.body ? Readable.fromWeb(request.body) : Readable.from([]), hashing, createWriteStream(incoming));
    if (wanted && hash.digest('hex') !== wanted) throw new Problem(400, "The file didn't arrive intact.");
    await mkdir(dirname(path), { recursive: true });
    // The file appears whole or not at all, and takes the place of one already there.
    await rename(incoming, path);
  } catch (e) {
    await rm(incoming, { force: true });
    throw e;
  }
  return json({ ok: true });
}

async function deleteObjects(root, request) {
  const { keys } = await request.json();
  if (!Array.isArray(keys)) throw new Problem(400, 'Say which files to delete.');
  for (const key of keys) {
    const path = pathOf(root, key);
    try {
      await unlink(path);
    } catch (e) {
      // Deleting what isn't there is not an error.
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
    }
    await tidy(root, dirname(path));
  }
  return json({ ok: true });
}

async function listObjects(root, params) {
  const prefix = params.get('prefix') ?? '';
  const cursor = params.get('cursor') ?? '';
  const limit = Math.max(1, Math.min(Number(params.get('limit')) || 1000, 1000));
  // Start in the deepest folder the prefix names whole: "a@b.c/book-" starts in a@b.c.
  const folder = prefix.slice(0, prefix.lastIndexOf('/') + 1);
  const parts = folder.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) throw new Problem(400, `"${prefix}" can't be a place in the folder.`);
  const keys = (await keysUnder(join(root, ...parts.map(nameOf)), folder, [])).filter((key) => key.startsWith(prefix) && key > cursor).sort();
  const page = keys.slice(0, limit);
  const truncated = keys.length > limit;
  return json({ objects: page.map((key) => ({ key })), truncated, ...(truncated ? { cursor: page[page.length - 1] } : {}) });
}

async function checkFolder(root) {
  await mkdir(root, { recursive: true });
  if (!(await stat(root)).isDirectory()) throw new Problem(400, `${root} is a file, not a folder.`);
  let freeBytes = null;
  try {
    const disk = await statfs(root);
    freeBytes = Number(disk.bavail) * Number(disk.bsize);
  } catch {
    // Not every disk says how much room it has.
  }
  return json({ path: root, freeBytes });
}

/**
 * The file service, as a function from a request to its answer:
 *   GET    /object?root=&key=      a file (Range: bytes=a-b for a part of it)
 *   PUT    /object?root=&key=      write one (x-sha256: refuse bytes that don't match)
 *   POST   /delete?root=           {keys: [...]}
 *   GET    /list?root=&prefix=&cursor=&limit=
 *   POST   /check?root=            make the folder if it isn't there
 *   GET    /addresses              this machine's addresses on its networks
 */
export function fileService({ addresses = () => [] } = {}) {
  return async (request) => {
    const url = new URL(request.url);
    let root = '';
    try {
      // Asked each time: a laptop changes networks while the server runs.
      if (url.pathname === '/addresses') return json({ addresses: addresses() });
      root = rootOf(url.searchParams.get('root'));
      const action = `${request.method} ${url.pathname}`;
      if (action === 'GET /object') return await getObject(root, url.searchParams.get('key'), request);
      if (action === 'PUT /object') return await putObject(root, url.searchParams.get('key'), request);
      if (action === 'POST /delete') return await deleteObjects(root, request);
      if (action === 'GET /list') return await listObjects(root, url.searchParams);
      if (action === 'POST /check') return await checkFolder(root);
      return json({ error: 'No such action.' }, 404);
    } catch (e) {
      const problem = explain(e, root);
      if (problem.status >= 500) console.error('files:', e);
      return json({ error: problem.message }, problem.status);
    }
  };
}
