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

async function walk(dir: DirHandle, path: string, depth: number, out: PickedFile[]) {
  for await (const [name, entry] of dir.entries()) {
    if (out.length >= MAX_FILES) return;
    if (entry.kind === 'directory') {
      if (depth < MAX_DEPTH && !SKIP_DIR.test(name)) await walk(entry, `${path}${name}/`, depth + 1, out);
    } else if (!name.startsWith('.')) {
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

/** Keep a folder handle the browser can hand back later, under `key`. */
export async function keepHandle(key: string, handle: unknown): Promise<void> {
  await store('readwrite', (s) => s.put(handle, key));
}

/** A handle kept with keepHandle, if there is one. */
export async function keptHandle<T>(key: string): Promise<T | undefined> {
  return store<T | undefined>('readonly', (s) => s.get(key));
}

export async function forgetFolder(book: string): Promise<void> {
  await store('readwrite', (s) => s.delete(book));
}

/** Read the folder picked before again. Undefined when the browser no longer allows it. */
export async function reopenFolder(book: string): Promise<Folder | undefined> {
  const dir = await store<DirHandle | undefined>('readonly', (s) => s.get(book));
  if (!dir) return undefined;
  try {
    // Asks the person to allow it again when the earlier permission has lapsed.
    if ((await dir.queryPermission?.({ mode: 'read' })) !== 'granted' && (await dir.requestPermission?.({ mode: 'read' })) !== 'granted') return undefined;
    const files: PickedFile[] = [];
    await walk(dir, '', 0, files);
    return { name: dir.name, files };
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ picking

/**
 * Ask for a folder and read every file in it, subfolders included. `input` is
 * an <input type="file" webkitdirectory> for browsers without the newer API.
 * Undefined when the person backs out.
 */
export async function pickFolder(book: string, input: HTMLInputElement): Promise<Folder | undefined> {
  const picker = (window as unknown as { showDirectoryPicker?: (o: { mode: 'read'; id?: string }) => Promise<DirHandle> }).showDirectoryPicker;
  if (picker) {
    let dir: DirHandle;
    try {
      dir = await picker.call(window, { mode: 'read', id: 'fieldbook' });
    } catch (e) {
      // Backing out of the picker isn't an error.
      if ((e as Error).name === 'AbortError') return undefined;
      throw new Error("That folder couldn't be opened. Pick a folder inside your files, not a system folder.");
    }
    const files: PickedFile[] = [];
    await walk(dir, '', 0, files);
    await store('readwrite', (s) => s.put(dir, book));
    return { name: dir.name, files };
  }
  return new Promise((resolve) => {
    input.onchange = () => {
      const list = Array.from(input.files ?? []);
      input.value = '';
      if (!list.length) return resolve(undefined);
      // webkitRelativePath is "Folder/sub/file.jpg".
      const name = list[0].webkitRelativePath.split('/')[0] || 'folder';
      resolve({
        name,
        files: list
          .filter((f) => !f.webkitRelativePath.split('/').slice(1, -1).some((part) => SKIP_DIR.test(part)) && !f.name.startsWith('.'))
          .slice(0, MAX_FILES)
          .map((file) => ({ file, path: file.webkitRelativePath.split('/').slice(1).join('/') })),
      });
    };
    input.addEventListener('cancel', () => resolve(undefined), { once: true });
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
