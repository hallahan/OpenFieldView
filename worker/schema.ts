// The D1 tables. The Worker creates them itself the first time each isolate
// handles a request, so there is no migration step to run by hand. Add new
// columns with a new numbered step in MIGRATIONS, never by editing an old one.

export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      limit_bytes INTEGER,
      keep_originals INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      view_pass_hash TEXT,
      crs TEXT,
      summary TEXT,
      has_thumb INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS books_user ON books (user_id)`,
    // One row per uploaded version of a file. Versions of the same file share
    // logical_id. ready = 0 until the bytes have arrived in R2. src_size is the
    // size the file had on the device, when the app shrank it before sending.
    `CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL,
      logical_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      size INTEGER NOT NULL,
      src_size INTEGER,
      sha256 TEXT NOT NULL,
      r2_key TEXT NOT NULL,
      stamp TEXT NOT NULL,
      day TEXT NOT NULL,
      signature TEXT,
      ready INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS files_book ON files (book_id)`,
    `CREATE TABLE IF NOT EXISTS rate (
      key TEXT PRIMARY KEY,
      window_start INTEGER NOT NULL,
      count INTEGER NOT NULL
    )`,
  ],
  [
    // Feature libraries (.fxl) the admin provides to everyone. name is the
    // file's name without ".fxl", which is what a job says it was coded with.
    `CREATE TABLE IF NOT EXISTS libraries (
      name TEXT PRIMARY KEY COLLATE NOCASE,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      r2_key TEXT NOT NULL,
      features INTEGER,
      updated_at TEXT NOT NULL
    )`,
  ],
  [
    // A survey file's points as a plain table (src/pointtable.ts), kept beside
    // the file in the bucket at <its key>.points.tsv by the owner's browser,
    // which can read the job formats. The connector for AI chat apps answers
    // from it (worker/mcp.ts). Null until the table has been sent.
    `ALTER TABLE files ADD COLUMN points_size INTEGER`,
  ],
  [
    // Problem reports sent from the app (worker/report.ts). title and body are
    // the issue as filed on GitHub, or as it would have been when GitHub
    // couldn't be reached. upload_hash is the hash of the key that lets the
    // reporter's browser send the file once, file_wanted the size it said the
    // file has, and file_size is null until the file has arrived.
    `CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      user_id INTEGER,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      issue_number INTEGER,
      issue_url TEXT,
      upload_hash TEXT,
      file_name TEXT,
      file_wanted INTEGER,
      file_size INTEGER,
      r2_key TEXT
    )`,
  ],
  [
    // The unit an account wants lengths shown in: 'sft' (US survey feet) or
    // 'm'. Null until they choose, which shows US survey feet.
    `ALTER TABLE users ADD COLUMN units TEXT`,
  ],
  [
    // A book's view password as the owner typed it, so Share can show it to
    // the crew beside the link and QR code. It's a simple word told out loud,
    // not an account password, and only goes to those who can already open
    // the book. view_pass_hash still checks it. Null for a password set
    // before this was kept, until the owner sets it again.
    `ALTER TABLE books ADD COLUMN view_pass TEXT`,
  ],
  [
    // When the owner's page last drew the book's link card, the picture a
    // link to the book shows when it's texted or posted (link-card.jpg beside
    // its files). Null until it has.
    `ALTER TABLE books ADD COLUMN link_card_at TEXT`,
  ],
  [
    // What AI assistants add to a book (worker/ailayers.ts), apart from its
    // files: one row a layer, its data in the bucket at r2_key. day is the
    // day it is filed under, in the owner's time zone. meta is JSON: the
    // image's size, corners and placement, or an AI copy's changes. ready is
    // 0 while an image is on its way to the address whose hash is
    // upload_hash.
    `CREATE TABLE IF NOT EXISTS ai_layers (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      notes TEXT NOT NULL,
      made_by TEXT NOT NULL,
      key_id INTEGER,
      day TEXT NOT NULL,
      r2_key TEXT,
      size INTEGER NOT NULL DEFAULT 0,
      meta TEXT NOT NULL,
      ready INTEGER NOT NULL DEFAULT 1,
      upload_hash TEXT,
      upload_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS ai_layers_book ON ai_layers (book_id)`,
    `CREATE INDEX IF NOT EXISTS ai_layers_upload ON ai_layers (upload_hash)`,
    // The keys a book's owner gives assistants to add AI layers with. A key
    // is found by its hash. key_text is the key itself, kept so the owner's
    // AI tab can show it again and put it in the message that opens an
    // assistant: like a book's view password it is handed around on purpose,
    // and all it can do is add and remove AI layers in this one book.
    `CREATE TABLE IF NOT EXISTS ai_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      key_text TEXT NOT NULL,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS ai_keys_book ON ai_keys (book_id)`,
  ],
  [
    // Whether others can add files to a book: 1, whoever can open it can,
    // signed in or not; 0, only its owner.
    `ALTER TABLE books ADD COLUMN crew_uploads INTEGER NOT NULL DEFAULT 1`,
  ],
  [
    // What the showcase page says about a book, as JSON (worker/index.ts,
    // showcaseOf): only an administrator can set it. Null for every other
    // book. A book that has it is listed on the showcase page for anyone, and
    // its own page says that its data is simulated.
    `ALTER TABLE books ADD COLUMN showcase TEXT`,
  ],
];

const ready = new WeakMap<D1Database, Promise<void>>();

/** Bring the database up to date, once per isolate. */
export function ensureSchema(db: D1Database): Promise<void> {
  let p = ready.get(db);
  if (!p) {
    p = (async () => {
      await db.prepare('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)').run();
      const row = await db.prepare('SELECT MAX(version) AS v FROM schema_version').first<{ v: number | null }>();
      for (let i = row?.v ?? 0; i < MIGRATIONS.length; i++) {
        await db.batch([
          ...MIGRATIONS[i].map((sql) => db.prepare(sql)),
          db.prepare('INSERT INTO schema_version (version) VALUES (?)').bind(i + 1),
        ]);
      }
    })();
    ready.set(db, p);
    p.catch(() => ready.delete(db));
  }
  return p;
}
