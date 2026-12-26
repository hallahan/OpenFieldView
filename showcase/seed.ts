// Puts the built showcase field books on a copy of the site, through the
// same calls its own pages make:
//
//   npx vite-node showcase/seed.ts -- --url http://localhost:3210 [--only key,key] [--replace] [--signup]
//   npx vite-node showcase/seed.ts -- --url http://localhost:3210 --words [--only key,key]
//
// --words leaves the files alone and only says again what the showcase page
// and the guided tour (tour.ts) say of the books that are already there, and
// sends their cards' pictures again (covers/<key>.jpg).
//
// Every showcase book is under one account, showcase@openfieldview.org, on
// any copy of the site. Its password comes from OFV_PASSWORD, or from
// account.json in the work folder ({ "<url>": { "email": …, "password": … } }),
// which is never in the repository. On a copy of the site on this computer,
// --signup makes the account, and moves there any books an earlier run made
// under another one. On the public site a person makes the account first.
// Which book on the site is which is kept in seeded.json beside account.json,
// so a second run adds to the same books.
//
// Only an administrator can put a book on the showcase page. That sign-in
// comes from OFV_ADMIN_EMAIL and OFV_ADMIN_PASSWORD or, for a server of your
// own on this computer, from its server.json (OFV_SERVER_JSON says where,
// when it isn't in the usual place). Without one the books are still made,
// and a later run with one puts them on the page.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOOKS } from './books.ts';
import { TOUR } from './tour.ts';
import { OUT, WORK } from './lib/fetch.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = (value('url') ?? 'http://localhost:3210').replace(/\/$/, '');
const only = value('only')?.split(',');

const accountsPath = resolve(WORK, 'account.json');
const seededPath = resolve(WORK, 'seeded.json');
const accounts: Record<string, { email: string; password: string }> = existsSync(accountsPath) ? JSON.parse(readFileSync(accountsPath, 'utf8')) : {};
const seeded: Record<string, Record<string, string>> = existsSync(seededPath) ? JSON.parse(readFileSync(seededPath, 'utf8')) : {};
seeded[url] ??= {};

let cookie = '';
async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<T> {
  const headers: Record<string, string> = { origin: new URL(url).origin };
  if (cookie) headers.cookie = cookie;
  if (raw) headers['content-length'] = String(raw.length);
  else if (body !== undefined) headers['content-type'] = 'application/json';
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url + path, { method, headers, body: (raw as BodyInit | undefined) ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) if (c.startsWith('ofv_session=')) cookie = c.split(';')[0];
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : {}) as T;
    if (res.status >= 500 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  }
}

/** The one account every showcase book is under. */
const SHOWCASE_EMAIL = 'showcase@openfieldview.org';

async function signIn() {
  let account: { email: string; password: string } | undefined = process.env.OFV_PASSWORD ? { email: SHOWCASE_EMAIL, password: process.env.OFV_PASSWORD } : accounts[url];
  if (account && account.email !== SHOWCASE_EMAIL) {
    if (!flag('signup') || !LOCAL.test(url)) throw new Error(`The showcase books belong under ${SHOWCASE_EMAIL}, and ${account.email} holds them on ${url}. On a local copy, --signup moves them.`);
    // Books an earlier run made under another account: take them down, and make them again under the right one.
    await call('POST', '/api/signin', account);
    const mine = (await call<{ books: { id: string }[] }>('GET', '/api/books')).books;
    for (const id of Object.values(seeded[url])) if (mine.some((b) => b.id === id)) await call('DELETE', `/api/books/${id}`);
    seeded[url] = {};
    writeFileSync(seededPath, JSON.stringify(seeded, null, 2));
    cookie = '';
    account = undefined;
  }
  if (!account && flag('signup')) {
    // An account for the showcase alone, on a copy of the site that is the builder's own.
    if (!LOCAL.test(url)) throw new Error('--signup is for a local copy of the site only');
    account = { email: SHOWCASE_EMAIL, password: randomBytes(18).toString('base64url') };
    await call('POST', '/api/signup', account);
    accounts[url] = account;
    writeFileSync(accountsPath, JSON.stringify(accounts, null, 2));
    console.log(`Made the account ${account.email} (its password is in ${accountsPath})`);
    return;
  }
  if (!account) throw new Error(`No account for ${url}: set OFV_PASSWORD to the password of ${SHOWCASE_EMAIL}, or pass --signup on a local copy`);
  await call('POST', '/api/signin', account);
}

interface Manifest {
  key: string;
  name: string;
  blurb: string;
  about: string;
  kind: string;
  state: string;
  place: string;
  sources: string[];
  tour?: string[];
  crs: unknown;
  files: { day: string; name: string; bytes: number }[];
}

/** The picture chosen for a book's card: the map from the view that covers.json gives, without the point numbers. */
function coverOf(key: string): { jpeg: Uint8Array; sha: string } | undefined {
  const path = resolve(import.meta.dirname, 'covers', `${key}.jpg`);
  if (!existsSync(path)) return undefined;
  const jpeg = new Uint8Array(readFileSync(path));
  return { jpeg, sha: createHash('sha256').update(jpeg).digest('hex').slice(0, 16) };
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/** The administrator's sign-in, when there is one to be had. */
function adminAccount(): { email: string; password: string } | undefined {
  if (process.env.OFV_ADMIN_EMAIL && process.env.OFV_ADMIN_PASSWORD) return { email: process.env.OFV_ADMIN_EMAIL, password: process.env.OFV_ADMIN_PASSWORD };
  if (!LOCAL.test(url)) return undefined;
  const path = process.env.OFV_SERVER_JSON ?? resolve(process.env.ProgramData ?? 'C:/ProgramData', 'OpenFieldView', 'server.json');
  if (!existsSync(path)) return undefined;
  const { adminEmail, adminPassword } = JSON.parse(readFileSync(path, 'utf8')) as { adminEmail?: string; adminPassword?: string };
  return adminEmail && adminPassword ? { email: adminEmail, password: adminPassword } : undefined;
}

/** Put the books on the showcase page, with what the page says of each. */
async function showOff(books: { id: string; m: Manifest }[]) {
  const admin = adminAccount();
  if (!admin) return console.log('Not put on the showcase page: that takes an administrator (see the top of showcase/seed.ts).');
  cookie = '';
  await call('POST', '/api/signin', admin);
  const order = Object.keys(BOOKS);
  for (const { id, m } of books) {
    const stops = TOUR.filter((s) => s.book === m.key).map(({ book: _, ...stop }) => stop);
    const showcase = { kind: m.kind, state: m.state, place: m.place, blurb: m.blurb, about: m.about, sources: m.sources, tour: m.tour ?? [], stops, order: order.indexOf(m.key), cover: coverOf(m.key)?.sha };
    await call('PATCH', `/api/books/${id}`, { showcase });
  }
  console.log(`On the showcase page: ${url}/showcase  (${books.length} ${books.length === 1 ? 'book' : 'books'})`);
}

async function sendCover(id: string, key: string) {
  const cover = coverOf(key);
  if (cover) await call('PUT', `/api/books/${id}/thumbnail`, undefined, cover.jpeg);
}

async function seedBook(dir: string): Promise<{ id: string; m: Manifest }> {
  const m: Manifest = JSON.parse(readFileSync(resolve(dir, 'book.json'), 'utf8'));
  let id = seeded[url][m.key];
  if (flag('words')) {
    if (!id) throw new Error(`${m.key} is not on ${url} yet`);
    await sendCover(id, m.key);
    return { id, m };
  }
  const mine = (await call<{ books: { id: string; name: string }[] }>('GET', '/api/books')).books;
  if (id && !mine.some((b) => b.id === id)) id = '';
  if (id && flag('replace')) {
    // Only a book this script made, on the showcase's own account.
    await call('DELETE', `/api/books/${id}`);
    id = '';
  }
  if (!id) {
    id = (await call<{ book: { id: string } }>('POST', '/api/books', { name: m.name })).book.id;
    seeded[url][m.key] = id;
    writeFileSync(seededPath, JSON.stringify(seeded, null, 2));
  }
  await call('PATCH', `/api/books/${id}`, { name: m.name, crs: JSON.stringify(m.crs), crewUploads: true });
  const days = [...new Set(m.files.map((f) => f.day))].sort();
  let sent = 0;
  for (const day of days) {
    const files = m.files.filter((f) => f.day === day).map((f) => {
      const data = new Uint8Array(readFileSync(resolve(dir, f.day, f.name)));
      return { name: f.name, data, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    });
    for (let i = 0; i < files.length; i += 40) {
      const batch = files.slice(i, i + 40);
      const plan = await call<{ files: { name: string; action: string; fileId: number | null }[] }>('POST', `/api/books/${id}/uploads`, { day, files: batch.map(({ name, size, sha256 }) => ({ name, size, sha256 })) });
      for (const [k, p] of plan.files.entries()) {
        if (!p.fileId) continue;
        await call('PUT', `/api/books/${id}/files/${p.fileId}`, undefined, batch[k].data);
        sent++;
      }
    }
  }
  // The showcase is for looking: nobody else adds files to it.
  await call('PATCH', `/api/books/${id}`, { crewUploads: false });
  await sendCover(id, m.key);
  console.log(`${m.key}: ${url}/b/${id}  (${sent} of ${m.files.length} files sent)`);
  return { id, m };
}

await signIn();
const done: { id: string; m: Manifest }[] = [];
for (const key of readdirSync(OUT)) {
  const dir = resolve(OUT, key);
  if (!existsSync(resolve(dir, 'book.json'))) continue;
  if (only && !only.includes(key)) continue;
  done.push(await seedBook(dir));
}
await showOff(done);
