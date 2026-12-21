// Putting a field package on the data collector: straight into its Trimble
// Data folder, where the browser lets a page write to a folder the person
// picks (Chrome, Edge, and Chrome on Android since version 132), or as a zip
// to unzip there.

import { isPackageMade, MADE_MARK, type PackageFile } from './fieldpackage';
import { keepHandle, keptHandle } from './folder';
import { writeZip } from './zip';

// The File System Access API isn't in TypeScript's DOM types yet.
interface Writable {
  write(data: BufferSource | Blob): Promise<void>;
  close(): Promise<void>;
}
interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
}
interface DirHandle {
  kind: 'directory';
  name: string;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}

const KEY = 'trimble-data';

/** True where the browser can write into a folder on the device. */
export function canWriteFolders(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
}

/** The Trimble Data folder picked before on this device, by name, if the browser kept it. */
export async function keptTrimbleData(): Promise<string | undefined> {
  return (await keptHandle<DirHandle>(KEY))?.name;
}

async function hasFolder(dir: DirHandle, name: string): Promise<boolean> {
  try {
    await dir.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * The Trimble Data folder: the one picked before, or a new pick when `pick`
 * is set or there isn't one. Undefined when the person backs out.
 */
async function trimbleData(pick: boolean): Promise<DirHandle | undefined> {
  if (!pick) {
    const kept = await keptHandle<DirHandle>(KEY);
    if (kept) {
      try {
        if ((await kept.queryPermission?.({ mode: 'readwrite' })) === 'granted' || (await kept.requestPermission?.({ mode: 'readwrite' })) === 'granted') return kept;
      } catch {
        // Ask for the folder again.
      }
    }
  }
  const picker = (window as unknown as { showDirectoryPicker: (o: { mode: 'readwrite'; id?: string }) => Promise<DirHandle> }).showDirectoryPicker;
  let dir: DirHandle;
  try {
    dir = await picker.call(window, { mode: 'readwrite', id: 'trimble-data' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return undefined;
    throw new Error("The browser wouldn't open that folder for writing. Pick the Trimble Data folder in the controller's own storage.");
  }
  if (!(await hasFolder(dir, 'Projects'))) {
    throw new Error(
      dir.name.toLowerCase() === 'projects'
        ? 'That is the Projects folder. Pick the folder it is in, Trimble Data, so the feature library can go in System Files too.'
        : `“${dir.name}” has no Projects folder in it, so it isn't Trimble Data. Pick the Trimble Data folder: on a TSC710 it is in the controller's own storage. Open Trimble Access once first if it isn't there yet.`,
    );
  }
  await keepHandle(KEY, dir);
  return dir;
}

export type WriteOutcome = 'written' | 'replaced' | 'same' | 'kept';

export interface Written {
  file: PackageFile;
  outcome: WriteOutcome;
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Write the package into Trimble Data: Projects/<project> and System Files.
 * A file already there is replaced only when the package made it; anything
 * else of that name is the crew's, and is kept. Undefined when the person
 * backs out of the folder picker.
 */
export async function sendToController(project: string, files: PackageFile[], options: { pickAgain?: boolean } = {}): Promise<{ folder: string; written: Written[] } | undefined> {
  const root = await trimbleData(!!options.pickAgain);
  if (!root) return undefined;
  const projectDir = await (await root.getDirectoryHandle('Projects', { create: true })).getDirectoryHandle(project, { create: true });
  let systemDir: DirHandle | undefined;
  const written: Written[] = [];
  for (const file of files) {
    const dir = file.folder === 'project' ? projectDir : (systemDir ??= await root.getDirectoryHandle('System Files', { create: true }));
    let outcome: WriteOutcome = 'written';
    try {
      const had = new Uint8Array(await (await (await dir.getFileHandle(file.name)).getFile()).arrayBuffer());
      if (same(had, file.data)) outcome = 'same';
      else if (file.made && isPackageMade(had)) outcome = 'replaced';
      else outcome = 'kept';
    } catch {
      // Not there yet.
    }
    if (outcome === 'written' || outcome === 'replaced') {
      const handle = await dir.getFileHandle(file.name, { create: true });
      const out = await handle.createWritable();
      await out.write(file.data as BufferSource);
      await out.close();
    }
    written.push({ file, outcome });
  }
  return { folder: root.name, written };
}

/** What to do with the package on the controller, as a text file that goes in the project folder. */
export function howTo(project: string, files: PackageFile[], url: string): string {
  const jobs = files.filter((f) => f.made && /\.jxl$/i.test(f.name));
  const lines = [
    `${MADE_MARK}: ${project}`,
    `From the field book ${url}`,
    '',
    'Put this project folder in Trimble Data/Projects on the controller, and any .fxl file in Trimble Data/System Files.',
    '',
    'To make a job in Trimble Access: open the project, tap New job, choose From JobXML, and pick the job file:',
    ...jobs.map((f) => `  ${f.name}`),
    '',
    'Each job file brings the coordinate system, the site calibration and the points. Drawings in the folder (.dxf) show on the map.',
    '',
    'To send the field data back: open the field book on the controller, tap Add a folder, and pick this project folder.',
    'Files from this package are left out, so only the crew\'s work is uploaded.',
    '',
  ];
  return lines.join('\r\n');
}

/** The read-me that goes in the project folder with the package. */
export function readmeFile(project: string, files: PackageFile[], url: string): PackageFile {
  return { folder: 'project', name: 'Read me (field package).txt', data: new TextEncoder().encode(howTo(project, files, url)), made: true, about: 'What to do with the package' };
}

/** The package as a zip: unzipped into Trimble Data, everything lands in its place. */
export async function packageZip(project: string, files: PackageFile[]): Promise<Blob> {
  const now = new Date();
  return writeZip(
    files.map((f) => ({ name: `${f.folder === 'project' ? `Projects/${project}` : 'System Files'}/${f.name}`, data: new Blob([f.data as BlobPart]), modified: now })),
    { compress: () => true },
  );
}
