// Which coded lines run the other way from how they were measured.
//
// A line style with marks on one side (guardrail posts, a tree line's
// scallops, the back of a curb) puts them by the way the line runs, and the
// crew doesn't always shoot a line the way it should be drawn. Reversing a
// line changes how it is drawn, on the map and on plans, and never the job
// file. Lines are named by their file and figureKey (src/linework.ts), so a
// reversal keeps through a new version of the job with more points on it.
//
// In a field book the owner saves them into the book as a small file of their
// own (BOOK_DIRECTIONS), a new version each time, so each day keeps the
// directions it had. Anyone else, and the viewer, keeps them on the device.

import type { Reversed } from './linework';

/** The field book's file of line directions. */
export const BOOK_DIRECTIONS = 'Line directions.json';
export const isDirectionsFile = (name: string) => /^line directions\.json$/i.test(name.trim());

const FORMAT = 'openfieldview-line-directions';

/** The lines drawn the other way, by the name of the file they're in. */
export interface Directions {
  files: Record<string, string[]>;
}

export const NO_DIRECTIONS: Directions = { files: {} };

export function serializeDirections(d: Directions, meta: { saved?: string } = {}): string {
  const files: Record<string, string[]> = {};
  for (const name of Object.keys(d.files).sort()) if (d.files[name].length) files[name] = [...d.files[name]].sort();
  return `${JSON.stringify(
    {
      format: FORMAT,
      version: 1,
      ...(meta.saved && { saved: meta.saved }),
      about:
        'Lines drawn from feature codes that run the other way from how they were measured, by file. Each is its code and the point it starts at. The job files themselves are unchanged.',
      files,
    },
    null,
    1,
  )}\n`;
}

export function parseDirections(text: string): Directions {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("It isn't a file of line directions.");
  }
  const o = data as { format?: unknown; files?: unknown };
  if (!o || typeof o !== 'object' || o.format !== FORMAT || !o.files || typeof o.files !== 'object') throw new Error("It isn't a file of line directions.");
  const files: Record<string, string[]> = {};
  for (const [name, keys] of Object.entries(o.files as Record<string, unknown>)) {
    if (!Array.isArray(keys)) continue;
    const kept = [...new Set(keys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length < 500))];
    if (kept.length) files[name] = kept;
  }
  return { files };
}

/** One line of one file. */
export interface LineRef {
  file: string;
  key: string;
}

/** The directions with each line given run the other way from how it runs now. */
export function toggled(d: Directions, lines: LineRef[]): Directions {
  const files: Record<string, Set<string>> = {};
  for (const [name, keys] of Object.entries(d.files)) files[name] = new Set(keys);
  for (const { file, key } of lines) {
    const set = (files[file] ??= new Set());
    if (!set.delete(key)) set.add(key);
  }
  return fromSets(files);
}

/** The directions with the lines given back as they were measured. */
export function measured(d: Directions, lines: LineRef[]): Directions {
  const files: Record<string, Set<string>> = {};
  for (const [name, keys] of Object.entries(d.files)) files[name] = new Set(keys);
  for (const { file, key } of lines) files[file]?.delete(key);
  return fromSets(files);
}

function fromSets(sets: Record<string, Set<string>>): Directions {
  const files: Record<string, string[]> = {};
  for (const [name, set] of Object.entries(sets)) if (set.size) files[name] = [...set];
  return { files };
}

export function sameDirections(a: Directions, b: Directions): boolean {
  return serializeDirections(a) === serializeDirections(b);
}

/**
 * Where the directions are kept, and whether they can be changed. The owner
 * of a field book saves them into it; the viewer keeps them on the device;
 * anyone else looking at a field book has theirs for the visit only.
 */
export interface DirectionsKeeping {
  /** Lines can be reversed here: not on an earlier day of a field book. */
  editable: boolean;
  /** Saves the directions into the field book. */
  save?: (file: File) => Promise<void>;
  /** Kept on this device (the viewer, with no field book). */
  device?: boolean;
}

export interface DirectionsHost {
  readPref(key: string): string | null;
  writePref(key: string, value: string): void;
  /** The directions changed: draw the linework again. */
  changed(): void;
  /** Saving started or ended, or the directions were saved: show it. */
  kept(): void;
}

/**
 * The directions in force on the page: the field book's saved file, and what
 * was changed here since. Changes are kept on the device until they're saved,
 * so a closed tab doesn't lose them.
 */
export function initDirections(host: DirectionsHost) {
  let scope = '';
  let keeping: DirectionsKeeping = { editable: false };
  /** The field book's saved directions, as its file has them on the day shown. */
  let saved: Directions = NO_DIRECTIONS;
  let own: Directions = NO_DIRECTIONS;
  let dirty = false;
  let saving = false;
  const sets = new Map<string, Set<string>>();

  function rebuildSets() {
    sets.clear();
    for (const [name, keys] of Object.entries(own.files)) sets.set(name, new Set(keys));
  }

  function persist() {
    if (!scope || !(keeping.save || keeping.device)) return;
    // In a field book the owner's copy on the device is only what isn't saved yet.
    const keep = keeping.save ? dirty : Object.keys(own.files).length > 0;
    host.writePref(`directions.${scope}`, keep ? serializeDirections(own) : '');
  }

  function set(next: Directions, changed = true) {
    own = next;
    rebuildSets();
    if (changed) {
      dirty = !sameDirections(own, saved);
      persist();
    }
    host.changed();
  }

  function asFile(): File {
    // The time makes each save its own version, even of directions put back the way they were.
    return new File([serializeDirections(own, { saved: new Date().toISOString() })], BOOK_DIRECTIONS, { type: 'application/json' });
  }

  /** Save into the field book; why it wasn't, if it wasn't. */
  let saves: Promise<unknown> = Promise.resolve();
  function save(): Promise<string | undefined> {
    const next = saves.then(saveOnce);
    saves = next;
    return next;
  }
  async function saveOnce(): Promise<string | undefined> {
    if (!keeping.save || !dirty) return undefined;
    saving = true;
    host.kept();
    const sending = own;
    try {
      await keeping.save(asFile());
      saved = sending;
      dirty = !sameDirections(own, saved);
      persist();
      return undefined;
    } catch (e) {
      return `They weren't saved: ${(e as Error).message} They're still kept on this device.`;
    } finally {
      saving = false;
      host.kept();
    }
  }

  return {
    /** Say where the directions are kept, and bring back what was changed here and not saved. */
    open(to: string, how: DirectionsKeeping) {
      keeping = how;
      if (to === scope) return;
      scope = to;
      saved = NO_DIRECTIONS;
      own = NO_DIRECTIONS;
      dirty = false;
      // A page that can't be changed (an earlier day of a field book) shows what the book held, not this device's copy.
      const kept = how.editable && (how.save || how.device) ? host.readPref(`directions.${scope}`) : null;
      if (kept) {
        try {
          own = parseDirections(kept);
          dirty = !!how.save;
        } catch {
          // A copy that can't be read is as good as none.
        }
      }
      set(own, false);
    },
    /** The field book's file of directions, as it stood on the day shown; undefined when it had none. */
    setSaved(d: Directions | undefined) {
      saved = d ?? NO_DIRECTIONS;
      // What was changed here and not saved yet stays in force until it is saved or discarded.
      if (dirty) {
        dirty = !sameDirections(own, saved);
        persist();
        return host.changed();
      }
      set(saved, false);
    },
    /** Lines named in a file dropped on the page, added to what's here. */
    importFile(d: Directions) {
      const files: Record<string, string[]> = { ...own.files };
      for (const [name, keys] of Object.entries(d.files)) files[name] = [...new Set([...(files[name] ?? []), ...keys])];
      set({ files });
    },
    /** The figures of a file drawn the other way. */
    reversedIn(file: string): Reversed {
      return sets.get(file) ?? new Set();
    },
    /** Run each of these lines the other way from how it runs now. */
    toggle(lines: LineRef[]) {
      if (!keeping.editable || !lines.length) return;
      set(toggled(own, lines));
    },
    /** Put these lines back the way they were measured. */
    putBack(lines: LineRef[]) {
      if (!keeping.editable || !lines.length) return;
      set(measured(own, lines));
    },
    save,
    /** Back to the directions saved in the field book. */
    discard() {
      dirty = false;
      set(saved, false);
      persist();
    },
    editable: () => keeping.editable,
    /** How changes are kept: saved into the field book, on this device, or for this visit only. */
    keptBy: (): 'book' | 'device' | 'visit' => (keeping.save ? 'book' : keeping.device ? 'device' : 'visit'),
    /** Changed here since the field book's directions were saved (or, in the viewer, anything reversed). */
    dirty: () => dirty,
    saving: () => saving,
    asFile,
  };
}

export type DirectionsView = ReturnType<typeof initDirections>;
