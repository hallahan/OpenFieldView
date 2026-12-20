// Gives pull request previews a database and a bucket of their own.
//
// Cloudflare builds every branch but main into a preview (`npx wrangler
// preview`). A preview shares nothing with the live site, and unlike `wrangler
// deploy`, the preview command creates no storage. So before a preview is
// built, this finds or creates the D1 database and the R2 bucket named
// openfieldview-preview and writes them into the "previews" block of
// wrangler.jsonc, in the build's own checkout. Nothing is committed.
//
// It runs as "prebuild" (package.json) and does nothing anywhere but in
// Cloudflare's build of a branch other than main. It never fails the build:
// when something goes wrong the preview is built without accounts, and its
// front page and /api/session say why.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const NAME = 'openfieldview-preview';
/** The branch Cloudflare deploys to openfieldview.org. Its builds are left alone. */
const PRODUCTION_BRANCH = 'main';
/** The block as it is committed. */
const EMPTY = '"previews": {}';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The "previews" block for a preview with storage. PREVIEW tells the Worker that it is one. */
export function withStorage(databaseId) {
  return `"previews": {
    "vars": { "PREVIEW": "1" },
    "d1_databases": [{ "binding": "DB", "database_name": "${NAME}", "database_id": "${databaseId}" }],
    "r2_buckets": [{ "binding": "BUCKET", "bucket_name": "${NAME}" }]
  }`;
}

/** The "previews" block for a preview without storage, carrying the reason. */
export function withoutStorage(why) {
  return `"previews": {
    "vars": { "PREVIEW": "1", "PREVIEW_STORAGE_ERROR": ${JSON.stringify(why)} }
  }`;
}

/** wrangler.jsonc with its empty "previews" block replaced, or null if it isn't empty. */
export function fill(config, block) {
  return config.includes(EMPTY) ? config.replace(EMPTY, () => block) : null;
}

/** One short line out of whatever a failed command printed, safe to show on a public page. */
export function shortReason(text) {
  const lines = String(text)
    // Colour codes, then the box characters wrangler draws around its output.
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.replace(/[✘▲⛅─│╭╮╰╯]/g, '').trim())
    .filter((l) => l && !/^-+$/.test(l));
  const at = lines.findIndex((l) => l.includes('[ERROR]'));
  const picked = (at >= 0 ? lines.slice(at, at + 2) : lines.slice(-2)).join(' ');
  return (
    picked
      .replace(/\[ERROR\]\s*/g, '')
      // Account and database ids.
      .replace(/\b[0-9a-f]{32}\b/gi, '…')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '…')
      .replace(/\s+/g, ' ')
      .slice(0, 300)
  );
}

function wrangler(...args) {
  try {
    return execFileSync(process.execPath, [`${root}node_modules/wrangler/bin/wrangler.js`, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
  } catch (err) {
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')}: ${shortReason(`${err.stdout ?? ''}\n${err.stderr ?? ''}` || err.message)}`);
  }
}

/** The id of the preview database, made first if there isn't one. */
export function findOrCreateDatabase(run = wrangler) {
  const find = () => {
    const out = run('d1', 'list', '--json');
    const list = JSON.parse(out.slice(out.indexOf('[')));
    return list.find((db) => db.name === NAME)?.uuid;
  };
  let id = find();
  if (!id) {
    try {
      run('d1', 'create', NAME, '--update-config=false');
    } catch (err) {
      // Two previews building at once: the other one may have just made it.
      if (!find()) throw err;
    }
    id = find();
  }
  if (!id) throw new Error(`The database ${NAME} was created but is not in the account's list.`);
  return id;
}

/** Makes the preview bucket if there isn't one. */
export function findOrCreateBucket(run = wrangler) {
  const exists = () => {
    try {
      run('r2', 'bucket', 'info', NAME, '--json');
      return true;
    } catch {
      return false;
    }
  };
  if (exists()) return;
  try {
    run('r2', 'bucket', 'create', NAME, '--update-config=false');
  } catch (err) {
    if (!exists()) throw err;
  }
}

function main() {
  const branch = process.env.WORKERS_CI_BRANCH;
  if (process.env.WORKERS_CI !== '1' || !branch || branch === PRODUCTION_BRANCH) return;
  const path = `${root}wrangler.jsonc`;
  const config = readFileSync(path, 'utf8');
  if (!config.includes(EMPTY)) {
    console.log('[preview storage] wrangler.jsonc already says what previews get, so it is left as it is.');
    return;
  }
  let block;
  try {
    const id = findOrCreateDatabase();
    findOrCreateBucket();
    block = withStorage(id);
    console.log(`[preview storage] This preview uses the D1 database and the R2 bucket named ${NAME}.`);
  } catch (err) {
    const why = shortReason(err.message);
    block = withoutStorage(why);
    console.log(`[preview storage] Could not set up ${NAME}, so this preview has no accounts: ${why}`);
  }
  writeFileSync(path, fill(config, block));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
