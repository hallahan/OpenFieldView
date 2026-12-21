// Picking a whole folder to add to a field book, and remembering it so the
// next day's upload is one tap. On the controller this is the job's folder,
// with its photos in a subfolder.
//
// Chrome (Android included, since version 132) hands out a folder that can be
// kept and opened again later. Other browsers get a folder picker that works
// once per pick.

export interface PickedFile {
  file: File;
  /** Where it sits inside the picked folder, for telling same-named files apart. */
  path: string;
}

interface Folder {
  name: string;
  files: PickedFile[];
}

// The File System Access API isn't in TypeScript's DOM types yet.
interface DirHandle {
  kind: 'directory';
  name: string;
  entries(): AsyncIterable<[string, DirHandle | FileHandle]>;
  queryPermission?(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' }): Promise<PermissionState>;
}
interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

const MAX_DEPTH = 6;
const MAX_FILES = 5000;
/** Folders that are never part of a job: Android's thumbnails, version control, system files. */
const SKIP_DIR = /^(\.|__MACOSX$|System Volume Information$|\$RECYCLE\.BIN$)/i;

/** Which files to read, by name. Others are passed over without being opened. */
export type Keep = (name: string) => boolean;

async function walk(dir: DirHandle, path: string, depth: number, out: PickedFile[], keep: Keep) {
  for await (const [name, entry] of dir.entries()) {
    if (out.length >= MAX_FILES) return;
    if (entry.kind === 'directory') {
      if (depth < MAX_DEPTH && !SKIP_DIR.test(name)) await walk(entry, `${path}${name}/`, depth + 1, out, keep);
    } else if (!name.startsWith('.') && keep(name)) {
      // Only files the book keeps are opened: on Android each one is a request
      // to the system's file provider, and a folder like Trimble Data holds thousands.
      try {
        out.push({ file: await entry.getFile(), path: path + name });
      } catch {
        // A file Android won't hand over is left out.
      }
    }
  }
}

// ------------------------------------------------------------------ remembering

const DB = 'openfieldview-folders';
const STORE = 'folders';

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB, 1);
    } catch {
      return resolve(undefined);
    }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => resolve(undefined);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const r = run(db.transaction(STORE, mode).objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      } finally {
        db.close();
      }
    };
  });
}

/** The name of the folder picked for a field book on this device, if it can be opened again. */
export async function rememberedFolder(book: string): Promise<string | undefined> {
  return (await store<DirHandle | undefined>('readonly', (s) => s.get(book)))?.name;
}

export async function forgetFolder(book: string): Promise<void> {
  await store('readwrite', (s) => s.delete(book));
}

/** Read the folder picked before again. Undefined when the browser no longer allows it. */
export async function reopenFolder(book: string, keep: Keep): Promise<Folder | undefined> {
  const dir = await store<DirHandle | undefined>('readonly', (s) => s.get(book));
  if (!dir) return undefined;
  try {
    // Asks the person to allow it again when the earlier permission has lapsed.
    if ((await dir.queryPermission?.({ mode: 'read' })) !== 'granted' && (await dir.requestPermission?.({ mode: 'read' })) !== 'granted') return undefined;
    const files: PickedFile[] = [];
    step('reading the folder again');
    await walk(dir, '', 0, files, keep);
    step(undefined);
    return { name: dir.name, files };
  } catch {
    step(undefined);
    return undefined;
  }
}

// ------------------------------------------------------------------ when Chrome closes
//
// On the TSC710, Chrome closed itself as soon as a folder was picked
// (2026-12-21), and nothing on the page can catch that. So each step is
// written down before it starts and wiped when it ends: a step still written
// down when the page next opens is where Chrome closed. That page then says
// so, and the next pick uses Chrome's other folder picker.

const STEP = 'openfieldview.folder-step';
const PICKER = 'openfieldview.folder-picker';

type Picker = 'handle' | 'input' | 'none';
interface Step {
  /** What was going on, in words for the person. */
  doing: string;
  picker?: Picker;
  at: number;
}

function saved<T>(key: string): T | undefined {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Write down what is about to happen, or that it is over (undefined). */
export function step(doing: string | undefined, picker?: Picker) {
  try {
    if (doing === undefined) localStorage.removeItem(STEP);
    else localStorage.setItem(STEP, JSON.stringify({ doing, picker: picker ?? saved<Step>(STEP)?.picker, at: Date.now() } satisfies Step));
  } catch {
    // Private mode with no storage: nothing to go on next time, that's all.
  }
}

/**
 * What was going on when Chrome closed last time, once: reading it clears it.
 * A picker that was open then is not offered again on this device.
 */
export function closedLastTime(): Step | undefined {
  const last = saved<Step>(STEP);
  if (!last) return undefined;
  step(undefined);
  // Older than a day: something else was going on (a tab left to sleep), not a crash worth telling.
  if (Date.now() - last.at > 24 * 3600 * 1000) return undefined;
  try {
    if (last.picker === 'handle') localStorage.setItem(PICKER, 'input');
    else if (last.picker === 'input') localStorage.setItem(PICKER, 'none');
  } catch {
    // As above.
  }
  return last;
}

// Leaving the page part-way (a link, a reload) is not Chrome closing: the
// page gets to say goodbye then, and doesn't when Chrome dies.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => step(undefined));

const handlePicker = () =>
  (window as unknown as { showDirectoryPicker?: (o: { mode: 'read'; id?: string }) => Promise<DirHandle> }).showDirectoryPicker;

/**
 * Chrome for Android before 132 closes itself whenever a folder is picked
 * (its folder listing couldn't go into subfolders: crbug 376834374, fixed in
 * 132). The TSC710 came with Chrome 131 (Nick, 2026-12-21).
 */
export function oldAndroidChrome(ua = navigator.userAgent): number | undefined {
  if (!/Android/i.test(ua)) return undefined;
  const major = Number(/Chrome\/(\d+)\./.exec(ua)?.[1]);
  return major && major < 132 ? major : undefined;
}

/** Which folder picker this device gets: the one that can be remembered, the plain one, or none. */
function picker(): Picker {
  if (oldAndroidChrome()) return 'none';
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem(PICKER);
  } catch {
    // No storage: the usual picker.
  }
  const plain: Picker = 'webkitdirectory' in HTMLInputElement.prototype ? 'input' : 'none';
  if (chosen === 'none') return 'none';
  if (chosen === 'input') return plain;
  return handlePicker() ? 'handle' : plain;
}

/** Whether "Add a folder" is offered on this device. */
export const canPickFolder = () => picker() !== 'none';

// ------------------------------------------------------------------ picking

/**
 * Ask for a folder and read the files in it that `keep` wants, subfolders
 * included. `input` is an <input type="file" webkitdirectory> for browsers
 * without the newer API. Undefined when the person backs out.
 */
export async function pickFolder(book: string, input: HTMLInputElement, keep: Keep): Promise<Folder | undefined> {
  const how = picker();
  const showDirectoryPicker = handlePicker();
  if (how === 'handle' && showDirectoryPicker) {
    let dir: DirHandle;
    step('picking a folder', 'handle');
    try {
      // `id` makes Chrome remember where the last pick was, by a path that on
      // Android is a content:// address. Left out there: one less thing for
      // Android to trip on, and Android's picker opens where it was anyway.
      dir = await showDirectoryPicker.call(window, /Android/i.test(navigator.userAgent) ? { mode: 'read' } : { mode: 'read', id: 'fieldbook' });
    } catch (e) {
      step(undefined);
      // Backing out of the picker isn't an error.
      if ((e as Error).name === 'AbortError') return undefined;
      throw new Error("That folder couldn't be opened. Pick a folder inside your files, not a system folder.");
    }
    const files: PickedFile[] = [];
    step('reading the folder');
    await walk(dir, '', 0, files, keep);
    step('remembering the folder');
    await store('readwrite', (s) => s.put(dir, book));
    step(undefined);
    return { name: dir.name, files };
  }
  return new Promise((resolve) => {
    const done = (folder: Folder | undefined) => {
      step(undefined);
      resolve(folder);
    };
    input.onchange = () => {
      step('reading the folder');
      const list = Array.from(input.files ?? []);
      input.value = '';
      if (!list.length) return done(undefined);
      // webkitRelativePath is "Folder/sub/file.jpg".
      const name = list[0].webkitRelativePath.split('/')[0] || 'folder';
      done({
        name,
        files: list
          .filter((f) => !f.webkitRelativePath.split('/').slice(1, -1).some((part) => SKIP_DIR.test(part)) && !f.name.startsWith('.') && keep(f.name))
          .slice(0, MAX_FILES)
          .map((file) => ({ file, path: file.webkitRelativePath.split('/').slice(1).join('/') })),
      });
    };
    input.addEventListener('cancel', () => done(undefined), { once: true });
    step('picking a folder', 'input');
    input.click();
  });
}

// ------------------------------------------------------------------ dropping

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file(ok: (f: File) => void, fail: (e: unknown) => void): void;
  createReader(): { readEntries(ok: (entries: Entry[]) => void, fail: (e: unknown) => void): void };
}

async function walkEntry(entry: Entry, path: string, depth: number, out: PickedFile[]) {
  if (out.length >= MAX_FILES) return;
  if (entry.isFile) {
    if (entry.name.startsWith('.')) return;
    try {
      out.push({ file: await new Promise<File>((ok, fail) => entry.file(ok, fail)), path: path + entry.name });
    } catch {
      // Left out.
    }
  } else if (entry.isDirectory && depth < MAX_DEPTH && !SKIP_DIR.test(entry.name)) {
    const reader = entry.createReader();
    // readEntries hands back a batch at a time, and an empty one at the end.
    for (;;) {
      const batch = await new Promise<Entry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walkEntry(child, `${path}${entry.name}/`, depth + 1, out);
    }
  }
}

/**
 * What was dropped on the page: files, or folders with everything in them.
 * `folder` is the name of the one folder dropped, when that's all it was.
 */
export async function droppedFiles(data: DataTransfer | null): Promise<{ files: PickedFile[]; folder?: string }> {
  if (!data) return { files: [] };
  // The entries have to be taken before the first await: the drop's data is gone after it.
  const entries = Array.from(data.items ?? [])
    .map((item) => (item.kind === 'file' ? ((item as unknown as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null) : null))
    .filter((e): e is Entry => !!e);
  if (!entries.some((e) => e.isDirectory)) return { files: Array.from(data.files).map((file) => ({ file, path: file.name })) };
  const files: PickedFile[] = [];
  for (const e of entries) await walkEntry(e, '', 0, files);
  return { files, folder: entries.length === 1 ? entries[0].name : undefined };
}
