// Feature libraries the site's admin shares with everyone (the Admin page,
// worker/index.ts). The map page offers them beside the libraries a person
// keeps on their own device (librarystore.ts), and a job that names one as
// the library it was coded with is drawn with it.

import { api, libraryUrl, type SharedLibrary } from './api';

/** How long opening a job waits to hear which libraries the site shares. */
const LIST_TIMEOUT_MS = 6000;

/**
 * The site's shared libraries. None when the page has no site behind it, the
 * site can't be reached, or it takes too long: the page works without them.
 */
export async function listShared(): Promise<SharedLibrary[]> {
  const late = new Promise<SharedLibrary[]>((resolve) => setTimeout(() => resolve([]), LIST_TIMEOUT_MS));
  const listed = api.libraries().then(
    (r) => (Array.isArray(r.libraries) ? r.libraries : []),
    () => [],
  );
  return Promise.race([listed, late]);
}

/** A shared library's file. The browser keeps its copy until the admin replaces the library. */
export async function sharedText(library: SharedLibrary): Promise<string> {
  let res: Response;
  try {
    res = await fetch(libraryUrl(library), { credentials: 'same-origin' });
  } catch {
    throw new Error(`${library.name} couldn't be downloaded. Check your connection.`);
  }
  if (res.status === 404) throw new Error(`${library.name} has been removed from the site.`);
  if (!res.ok) throw new Error(`${library.name} couldn't be downloaded: the site answered ${res.status}.`);
  return res.text();
}

export interface FoundLibrary {
  /** The library's name as it is stored. */
  name: string;
  /** Set when it is the site's copy, not one on this device. */
  shared?: SharedLibrary;
}

/**
 * The library a name means, whatever its capitals: the person's own copy
 * first, so someone who keeps an edited library under the same name gets
 * theirs, then the site's.
 */
export function findLibrary(name: string, device: string[], shared: SharedLibrary[]): FoundLibrary | undefined {
  const wanted = name.toLowerCase();
  const own = device.find((n) => n.toLowerCase() === wanted);
  if (own !== undefined) return { name: own };
  const fromSite = shared.find((l) => l.name.toLowerCase() === wanted);
  return fromSite && { name: fromSite.name, shared: fromSite };
}

/** The libraries to offer, A to Z. One that is both on the device and shared is listed once, as the device's. */
export function libraryChoices(device: string[], shared: SharedLibrary[], inUse?: string): { name: string; shared: boolean }[] {
  const choices = new Map<string, { name: string; shared: boolean }>();
  for (const l of shared) choices.set(l.name.toLowerCase(), { name: l.name, shared: true });
  for (const name of device) choices.set(name.toLowerCase(), { name, shared: false });
  // The one in use is always offered, even if it was only opened for this visit.
  if (inUse && !choices.has(inUse.toLowerCase())) choices.set(inUse.toLowerCase(), { name: inUse, shared: false });
  return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name));
}
