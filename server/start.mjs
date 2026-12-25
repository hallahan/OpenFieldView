// Runs OpenFieldView on a server of your own instead of on Cloudflare
// (docs/own-server.md). On Windows, "OpenFieldView Server.cmd" runs this.
//
//   node server/start.mjs [--port 3210] [--data <folder>] [--no-browser] [--verbose]
//
// It is the same Worker as on Cloudflare (worker/index.ts), run by workerd,
// the open-source Workers runtime that `wrangler dev` uses. The database is
// workerd's own D1: an SQLite file in the data folder. The uploaded files go
// to a folder on this machine (server/files.mjs) until the admin chooses
// another folder or a Cloudflare R2 bucket on the Admin page. The first start
// installs what it needs, builds the app, writes its settings with an admin
// account in them, and opens the site in a browser. Nothing is asked.

import { spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileService } from './files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const say = (text = '') => console.log(text);
/** The port the site is on unless the settings file or --port says otherwise. */
const DEFAULT_PORT = 3210;

/** Stop with a message a person can act on. The window stays open (the .cmd pauses). */
function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

// ------------------------------------------------------------------ what was asked for

function readArgs(argv) {
  const args = { browser: true, verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-browser') args.browser = false;
    else if (a === '--verbose') args.verbose = true;
    else if (a === '--port') args.port = Number(argv[++i]);
    else if (a === '--data') args.data = argv[++i];
    else if (a === '--help' || a === '-h') {
      say('node server/start.mjs [--port 3210] [--data <folder>] [--no-browser] [--verbose]\n\nSee docs/own-server.md.');
      process.exit(0);
    } else stop(`"${a}" isn't an option. Try --help.`);
  }
  return args;
}

/** Where a server's database, files and settings live unless --data or OPENFIELDVIEW_DATA says otherwise. */
export function defaultDataFolder(platform = process.platform, env = process.env) {
  // Windows: where programs keep data that belongs to the machine, not to one person.
  if (platform === 'win32') return join(env.ProgramData || 'C:\\ProgramData', 'OpenFieldView');
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'OpenFieldView');
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'openfieldview');
}

// ------------------------------------------------------------------ settings

// No 0 or o, no 1, l or i: it is read off a screen and typed.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const word = (length) => Array.from({ length }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** The settings file: made on the first start, read on every one after. */
function readSettings(file) {
  if (!existsSync(file)) {
    const made = {
      '//': 'Settings for this OpenFieldView server (docs/own-server.md). Restart the server after changing them.',
      port: DEFAULT_PORT,
      '// host': '0.0.0.0 lets other computers on the network open the site. 127.0.0.1 keeps it to this computer.',
      host: '0.0.0.0',
      '// admin': 'The admin account is made the first time someone signs in with these. After the admin sets a password of their own on the Account page, this one stops working.',
      adminEmail: 'admin@openfieldview.local',
      adminPassword: `${word(4)}-${word(4)}-${word(4)}`,
      openBrowser: true,
      '// https': 'To serve https, give the paths of a certificate and its key (PEM files).',
      httpsCertPath: '',
      httpsKeyPath: '',
      '// env': 'More settings for the site, as on Cloudflare: TURNSTILE_SITE_KEY, TURNSTILE_SECRET, GITHUB_TOKEN, GITHUB_REPO.',
      env: {},
    };
    writeFileSync(file, `${JSON.stringify(made, null, 2)}\n`);
    return { ...made, isNew: true };
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    stop(`${file} can't be read as JSON (${e.message}).\nFix it, or delete it to start again with a new one. Deleting it doesn't touch the database or the files.`);
  }
}

// ------------------------------------------------------------------ getting ready

/** Run a command in the project folder, showing what it prints. */
function run(command, why) {
  say(`${why}\n> ${command}\n`);
  const done = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (done.status !== 0) stop(`"${command}" didn't finish (it stopped with ${done.status ?? done.signal}). What it printed above says why.`);
}

/** The time the newest file under a path was changed. */
function newest(path) {
  let info;
  try {
    info = statSync(path);
  } catch {
    return 0;
  }
  if (!info.isDirectory()) return info.mtimeMs;
  return readdirSync(path).reduce((latest, name) => Math.max(latest, newest(join(path, name))), 0);
}

/** Install what the server runs on, and build the app, when either is missing or older than the code. */
function prepare() {
  const lock = join(root, 'package-lock.json');
  const installed = join(root, 'node_modules', '.package-lock.json');
  if (!existsSync(join(root, 'node_modules', 'wrangler')) || newest(lock) > newest(installed)) {
    run('npm ci', existsSync(installed) ? 'The code has changed what it needs. Installing it.' : 'First start: installing what OpenFieldView runs on. This takes a minute or two.');
  }
  const built = newest(join(root, 'dist', 'index.html'));
  const sources = ['src', 'public', 'index.html', 'book.html', 'vite.config.ts', 'package-lock.json'].map((p) => newest(join(root, p)));
  if (Math.max(...sources) > built) run('npx vite build', built ? 'The code has changed. Building the app again.' : 'Building the app.');
}

/** Whether a port can be listened on. */
const free = (port, host) =>
  new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen(port, host, () => probe.close(() => done(true)));
  });

/** The port asked for, or the next one after it that nothing else is using. */
async function findPort(wanted, host) {
  for (let port = wanted; port < wanted + 30; port++) if (await free(port, host)) return port;
  stop(`Ports ${wanted} to ${wanted + 29} are all in use. Set another "port" in the settings file.`);
}

// Networks that exist only inside this computer, for virtual machines and the like: another device isn't on them.
const VIRTUAL = /vethernet|virtual|vmware|vbox|docker|wsl|hyper-v|^br-|^veth|^virbr/i;

/** This machine's addresses on the networks it is on, the ones other devices are likely to share first. */
export const lanAddresses = (interfaces = networkInterfaces()) =>
  Object.entries(interfaces)
    .sort(([a], [b]) => Number(VIRTUAL.test(a)) - Number(VIRTUAL.test(b)))
    .flatMap(([, addresses]) => addresses ?? [])
    // 169.254 is what a computer gives itself when no network answered.
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address);

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // No browser to open: the address is on the screen.
  }
}

// ------------------------------------------------------------------ start

async function main() {
  const args = readArgs(process.argv.slice(2));
  // The runtime (wrangler) asks for Node.js 22.19 or later.
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 19)) stop(`OpenFieldView needs Node.js 22.19 or later. This is ${process.versions.node}. Get the current LTS from https://nodejs.org`);

  const data = resolve(args.data || process.env.OPENFIELDVIEW_DATA || defaultDataFolder());
  try {
    mkdirSync(data, { recursive: true });
  } catch (e) {
    stop(`The data folder ${data} can't be made (${e.message}).\nStart with --data and a folder this account can write to.`);
  }
  const settingsFile = join(data, 'server.json');
  const settings = readSettings(settingsFile);
  const filesFolder = join(data, 'files');
  // There from the start, so the path the window shows is one that can be opened.
  mkdirSync(filesFolder, { recursive: true });
  const host = settings.host || '0.0.0.0';
  const everywhere = host === '0.0.0.0' || host === '::';

  prepare();
  const wanted = args.port || Number(settings.port) || DEFAULT_PORT;
  const port = await findPort(wanted, host);
  const https = !!(settings.httpsCertPath && settings.httpsKeyPath);

  // Wrangler runs Workers for development, and by default adds a developer's tools to the site: a page that
  // browses the database (/cdn-cgi/explorer) and a store of every request's trace. A server has neither.
  process.env.X_LOCAL_EXPLORER = 'false';
  process.env.X_LOCAL_OBSERVABILITY = 'false';
  // Loaded only now: the first start has just installed it.
  const { unstable_startWorker } = await import('wrangler');
  const text = (value) => ({ type: 'plain_text', value: String(value) });
  const secret = (value) => ({ type: 'secret_text', value: String(value) });
  const worker = await unstable_startWorker({
    // What the site is and how its pages are served is the same as on Cloudflare.
    config: join(root, 'wrangler.jsonc'),
    // Not the developer's .dev.vars: this server's settings are in its data folder.
    envFiles: [],
    sendMetrics: false,
    bindings: {
      // Named here so that the database file stays the same one whatever wrangler.jsonc comes to say.
      DB: { type: 'd1', database_name: 'openfieldview', database_id: 'openfieldview-server' },
      // The machine's folders, and the one files go in until the admin chooses another place.
      LOCAL_FILES: { type: 'fetcher', fetcher: fileService({ addresses: () => (everywhere ? lanAddresses() : []) }) },
      FILES_FOLDER: text(filesFolder),
      ADMIN_EMAIL: text(settings.adminEmail ?? ''),
      ADMIN_PASSWORD: secret(settings.adminPassword ?? ''),
      ...Object.fromEntries(Object.entries(settings.env ?? {}).map(([name, value]) => [name, secret(value)])),
    },
    dev: {
      persist: join(data, 'database'),
      server: { hostname: host, port, ...(https ? { secure: true, httpsCertPath: settings.httpsCertPath, httpsKeyPath: settings.httpsKeyPath } : {}) },
      inspector: false,
      watch: false,
      liveReload: false,
      logLevel: args.verbose ? 'info' : 'warn',
    },
  });
  await worker.ready;

  const scheme = https ? 'https' : 'http';
  const here = `${scheme}://localhost:${port}`;
  const line = (label, value) => say(`  ${label.padEnd(20)}${value}`);
  say('\nOpenFieldView is running.\n');
  line('On this computer:', here);
  if (everywhere) for (const address of lanAddresses()) line('On your network:', `${scheme}://${address}:${port}`);
  if (port !== wanted) say(`\n  Port ${wanted} was in use, so it is on ${port} this time.`);
  say();
  line('Admin sign-in:', settings.adminEmail);
  line('Password:', `${settings.adminPassword}   (until you set your own on the Account page)`);
  say();
  line('Files:', `${filesFolder}   (change it on the Admin page)`);
  line('Database:', join(data, 'database'));
  line('Settings:', settingsFile);
  if (everywhere && !https) say('\n  Other computers reach this server over plain http. That is fine on your own network.\n  To put it on the internet, serve https (docs/own-server.md).');
  say('\nLeave this window open. To stop the server, close it or press Ctrl+C.\n');

  if (args.browser && settings.openBrowser !== false) openBrowser(here);

  let stopping = false;
  const shutDown = async () => {
    if (stopping) return;
    stopping = true;
    say('Stopping…');
    await worker.dispose().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutDown);
  process.on('SIGTERM', shutDown);
  process.on('SIGHUP', shutDown);
}

// Imported by a test for defaultDataFolder: only start when run.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => stop(`OpenFieldView couldn't start: ${e?.stack ?? e}`));
}
