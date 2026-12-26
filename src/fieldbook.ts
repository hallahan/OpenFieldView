// A field book on the map page: its days, its files and what's drawn from
// them, and (for its owner) uploading, settings and sharing.
//
// The address says which book and which day: /b/k7m2xq is the book as it
// stands now, /b/k7m2xq/2026-12-19 is the book as it stood on that day. A
// day is a page of its own, so moving between days loads the page again.

import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import type { JxlDocument } from './jxl';
import {
  api,
  ApiError,
  bookPath,
  fileUrl,
  formatDay,
  localDay,
  parseBookPath,
  PLAN_SIZE,
  sendFile,
  sendLinkCard,
  sendThumbnail,
  type BookFile,
  type BookSummary,
  type BookView,
  type PlannedUpload,
} from './api';
import {
  CHANGE_LABELS,
  changeFeatures,
  changeStyleLayers,
  changeSummary,
  countChanges,
  describeChange,
  diffPoints,
  diffPointsOf,
  pointOf,
  zoomToSee,
  type Change,
  type ChangeKind,
  type DiffPoint,
} from './bookdiff';
import { pointTable } from './agenttools';
import { PRESETS } from './crs';
import type { Geoid } from './geoid';
import { decodePoints, encodePoints, LOG_READER, READER } from './pointtable';
import { unitOf, type Unit } from './properties';
import { BOOK_SKETCH, isSketchFile, parseSketch } from './sketch';
import { isDirectionsFile, parseDirections, type DirectionsView } from './linedirections';
import { canPickFolder, closedLastTime, oldAndroidChrome, forgetFolder, pickFolder, reopenFolder, rememberedFolder, step, type PickedFile } from './folder';
import { isPointsList, mayKeep, readSurvey, signatureOf, SURVEY_FILE, worthKeeping, type FileProjection } from './open';
import { bundleShapefiles, DRAWING_FILE, NotADrawing, textOf } from './drawings';
import { isGeoJson } from './geojson';
import { logJob, saysOf, why } from './gnssjxl';
import { BOOK_POSITIONS, isGnssFile, isStation, type Kept, LOG_FILE, logTitle, ORBIT_FILE, parsePositions, serializePositions, solveMore, waiting, type LogFile, type SolvedLog } from './gnsslogs';
import { solveTogether } from './gnsspool';
import { noaa } from './cors';
import type { JxlPoint } from './jxl';
import { isLevelRun, levelSummary, readLevelRun, type LevelRun } from './level';
import type { ShownFile } from './together';
import { shrinkPhoto } from './photo';
import { moreSpaceHref, nearlyFull, NEARLY_FULL, roundSize } from './morespace';
import { photoKey } from './photolinks';
import { gridFitsProjection, resolveProjection } from './projection';
import { esc, formatBytes, linked } from './util';
import { pageLink } from './pagelink';
import { showTourCard } from './tourcard';
import { latestVersions, planBookZip, safeName, STORED } from './bookzip';
import type { AiOpen } from './ailayers';
import type { AiLayer } from './aigeo';
import { writeZip, type ZipFile } from './zip';
import { qrSvg } from './qr';
import { ASSISTANTS, setupLine, setupPressed, wherePressed, WHERE_CHANGED } from './aiopen';
import { bookCardText, CARD, CARD_DESIGN, cardJpeg, renderCard } from './linkcard';
import { pictureOfMap } from './mappicture';
import { byNameOnly, kindOf, packSignature } from '../worker/versions';
import { sha256Hex } from './sha256';

/** The stop of the guided tour the page's address names. */
const tourAt = pageLink(location.search).tour;

/** The address of a day of the open book. On the guided tour the stop's card and its basemap come along. */
function dayPath(book: { id: string }, day?: string): string {
  const now = new URLSearchParams(location.search);
  const keep = new URLSearchParams();
  if (tourAt !== undefined) for (const key of ['tour', 'basemap']) if (now.has(key)) keep.set(key, now.get(key)!);
  return `${bookPath(book, day)}${keep.size ? `?${keep}` : ''}`;
}

export interface FieldBookHost {
  map: maplibregl.Map;
  /**
   * Open a survey file in the viewer, in full: the lead, whose coordinate
   * system and units the page uses. The other files switched on are shown
   * with it (companions). `keepView`: leave the map where it is rather than
   * framing the files, as when the one before it was switched off. `size`:
   * of the file it stands for, when it was read into another.
   */
  open(file: File, keepView?: boolean, size?: number): Promise<void>;
  /** Close the open survey file. */
  close(): void;
  /**
   * The other survey files switched on, each as read, to show with the lead
   * as if they were one job. `draw` false: the lead is about to be opened, and
   * draws them.
   */
  companions(files: (ShownFile & { id: string })[], draw: boolean): void;
  /** Hand a feature library or geoid model to the viewer. */
  support(file: File): Promise<void>;
  overlays: { addFile(file: File): Promise<void>; removeFile(name: string): void };
  /**
   * Draws a drawing's linework as a map layer, and says how many COGO points
   * it has and whether it had anything to draw.
   */
  drawings: {
    addFile(file: File): Promise<{ points: number; drawn: boolean; what: string }>;
    removeFile(name: string): void;
    /** Frame every drawing on the map. */
    showAll(): void;
  };
  /**
   * What is drawn on the map by hand: where the sketch drawn here is kept,
   * and the book's sketch files. The book's own sketch is the one its owner
   * draws on; any other is a layer to look at.
   */
  sketches: {
    open(scope: string, how: { editable: boolean; save?: (file: File) => Promise<void> }): void;
    addFile(file: File, asOwn?: boolean): Promise<{ features: number }>;
    removeFile(name: string): void;
  };
  /**
   * Which coded lines are drawn the other way (src/linedirections.ts): where
   * changes are kept, and the book's own file of them on the day shown.
   */
  directions: Pick<DirectionsView, 'open' | 'setSaved'>;
  /** The layer what changed is drawn beneath: the job's shot lines, linework and points. */
  before(): string | undefined;
  alignToImagery(): boolean;
  epoch: number;
  /** The geoid model a binary job names: one opened on this device, else the site's own. */
  geoid(name: string): Promise<Geoid | undefined>;
  /** What the open file is, for the book's card. */
  summary(): BookSummary | undefined;
  /** Show this part of the world, [west, south, east, north], at once. */
  startAt(frame: [number, number, number, number]): void;
  setSheet(expanded: boolean): void;
  /** The unit the page shows lengths in, for a file in the unit `own`. */
  shownUnit(own: Unit): Unit;
  /** The points of every file on the map. */
  points(): JxlPoint[];
  /**
   * Where a grid position in meters goes on the map when the open job is
   * shown in its own coordinates or was placed by hand; undefined when the
   * map is placing points by their coordinate system.
   */
  gridPlacer(): ((north: number, east: number) => [number, number] | undefined) | undefined;
  /**
   * The point a photo belongs to, in any file on the map, by the photo's
   * file name, and a way to show it. `photo` is the photo's id in the book, so the panel
   * can come back to it.
   */
  photoPoint(name: string): { name: string; show(photo: string): void } | undefined;
  /**
   * What AI assistants added to the book (src/ailayers.ts): shown on their own
   * tab and on the map, apart from the files, and given their own folder in the zip.
   */
  ai: {
    open(next: AiOpen): Promise<void>;
    shown(): AiLayer[];
    zipFiles(bookFolder: string, safeName: (name: string, fallback?: string) => string): Promise<ZipFile[]>;
    onChange(f: () => void): void;
    shareButtons(): string;
    assistantPressed(id: string, withKey: boolean, note?: HTMLElement | null): void;
  };
}

/** One file of the book: every version of it, and the one in force on the day shown. */
interface Entry {
  logicalId: string;
  versions: BookFile[];
  shown: BookFile;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
/** Where this browser is, as it names the place (America/Los_Angeles). */
const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};
/** 1 for a list of points (a .csv, or a drawing with its COGO points), 0 for a job file: for sorting jobs first. */
const pointsOnly = (e: Entry) => (isPointsList(e.shown.name) ? 1 : 0);
const isDwg = (name: string) => /\.dwg$/i.test(name);
/** A digital level's file could be one of these. */
const mayBeLevels = (f: BookFile) => /\.dat$/i.test(f.name) && f.size < 5e6;
const KIND_LABEL: Record<string, string> = {
  survey: 'Job file',
  overlay: 'Map layer',
  drawing: 'Drawing',
  library: 'Feature library',
  geoid: 'Geoid model',
  photo: 'Photo',
  other: 'File',
};
const FLASH = 'openfieldview.flash';
const byAge = (a: BookFile, b: BookFile) => a.day.localeCompare(b.day) || a.stamp.localeCompare(b.stamp) || a.id - b.id;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The most a browser is asked to put in one zip. */
const ZIP_MOST = 2 * 1024 ** 3;
const shortDay = (day: string) => formatDay(day, { month: 'short', day: 'numeric' });
const weekDay = (day: string) => formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' });
/** The latest day, after the word Latest: no weekday, to keep the picker small. */
const latestLabel = (day: string) => (day.startsWith(String(new Date().getFullYear())) ? shortDay(day) : formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' }));
/** A day in the day picker: as short as it can be told apart, the year only when it isn't this year's. */
const pickerDay = (day: string) => (day.startsWith(String(new Date().getFullYear())) ? weekDay(day) : formatDay(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }));
/** Survey files given a table of points on one visit: reading a large job takes a moment. */
const TABLES_PER_VISIT = 12;
/** How a points table without GNSS elevations starts its note. */
const NO_GEOID = 'GNSS points have no elevations here:';
/** The changed points listed before "and N more". */
const CHANGES_LISTED = 300;
/** The order changes are listed in: the few that need a look ahead of the many that were added. */
const CHANGE_ORDER: ChangeKind[] = ['removed', 'moved', 'recoded', 'added'];
const CHANGE_LAYERS = ['book-changes-halo', 'book-changes-track', 'book-changes-was', 'book-changes-removed'];

function pref(key: string): string | null {
  try {
    return localStorage.getItem(`openfieldview.${key}`);
  } catch {
    return null;
  }
}
function setPref(key: string, value: string) {
  try {
    localStorage.setItem(`openfieldview.${key}`, value);
  } catch {
    // Private mode: the choice lasts until the page is closed.
  }
}

export function initFieldBook(host: FieldBookHost) {
  const { map } = host;
  const at = parseBookPath(location.pathname);
  let view: BookView | undefined;
  /** The day shown: the address's, or the latest day anything was uploaded. */
  let day = at?.day ?? localDay();
  let entries: Entry[] = [];
  /** The files switched off the map. */
  let off = new Set<string>();
  /** The survey files shown in full on the map just now, by logical id. */
  let shownSurveys = new Set<string>();
  /** Coordinate system for files that don't give their own, with the units and column order of points files. */
  let projection: FileProjection | undefined;
  const downloads = new Map<number, Promise<File>>();
  /** Why a .csv isn't drawn, by file id; empty when it reads as points. Not every CSV is a list of points. */
  const csvProblems = new Map<number, string>();
  const overlaysShown = new Map<string, string>();
  const drawingsShown = new Map<string, string>();
  /** What reading each drawing found, by file id: its COGO points, or why it couldn't be read. */
  const drawingsRead = new Map<number, { points: number; drawn: boolean; what?: string; unreadable?: string; /** Not a drawing after all: an .xml or .zip of something else. */ other?: true }>();
  /** Level runs as read, by file id; null for a .dat that isn't one. */
  const levels = new Map<number, LevelRun | null>();
  const sketchesShown = new Map<string, string>();
  /** What reading each sketch found, by file id: how much is drawn in it, or why it couldn't be read. */
  const sketchesRead = new Map<number, { features: number; unreadable?: string }>();
  /** The book's file of line directions as read, by file id: how many lines it turns round, or why it can't be used. */
  const directionsRead = new Map<number, { lines: number; unreadable?: string }>();
  /** The file of line directions in force, by id; null when the book has none on the day shown. */
  let directionsShown: number | null | undefined;
  const supported = new Set<number>();
  /** The file opened in full (the lead), by file id. */
  let opened: number | undefined;
  /** The earlier day the points are set against, when changes are shown. */
  let since: string | undefined;
  /** What changed in the points since then; undefined until it's worked out. */
  let changes: Change[] | undefined;
  let changesProblem = '';
  /** Each survey file as read, by file id: comparing two days reads the versions that differ. */
  const read = new Map<number, Promise<JxlDocument | undefined>>();
  /** Why a survey file couldn't be read, by file id. */
  const readProblems = new Map<number, string>();
  /** The geoid model a job named that this device doesn't have, by file id. */
  const noGeoid = new Map<number, string>();
  /** The book's GNSS logs as worked out, all versions together; undefined until one is wanted. */
  let solving: Promise<Kept> | undefined;
  /** What came of it, once it's there: for the list of files. */
  let solved: Kept | undefined;
  /** How each log was placed and how well, by file id. */
  const logSays = new Map<number, string>();
  /** The files a table of points was made for, or tried, on this visit. */
  const tabled = new Set<number>();
  let tabling = false;
  /** The book's coordinate system on its way to the server, which throws the old tables away. */
  let crsSaved: Promise<unknown> = Promise.resolve();
  let applying = Promise.resolve();
  let busy = false;
  let movedTimer: number | undefined;
  let popup: maplibregl.Popup | undefined;

  const owner = () => !!view?.book.owner;
  /** Anyone who can open the book can add files to it, unless its owner turned that off. Only the owner can change or delete what is there. */
  const canAdd = () => !!view?.canAdd;
  const latestDay = () => view?.files.reduce((d, f) => (f.day > d ? f.day : d), '') || undefined;
  /** The page shows the book as it stands now, not an earlier day. */
  const showingLatest = () => !at?.day || at.day >= (latestDay() ?? '');

  // ---------------------------------------------------------------- start

  async function start() {
    if (!at) return;
    document.body.classList.add('book-mode');
    $('#book').hidden = false;
    $('#book-name').textContent = 'Opening the field book…';
    try {
      view = await api.book(at.id);
    } catch (e) {
      if (e instanceof ApiError && e.data.locked) return showLock();
      $('#book-name').textContent = 'Field book not found';
      $('#book-flash').innerHTML = `<p class="error-text">${esc((e as Error).message)}</p><p><a href="/">Back to your field books</a></p>`;
      host.setSheet(true);
      return;
    }
    const { book } = view;
    document.title = `${book.name} · OpenFieldView`;
    document.body.classList.toggle('book-owner', book.owner);
    // Straight to where the data is, as the book's summary has it: the files take a while to arrive.
    const known = book.summary?.crs === 'Assumed coordinates' ? undefined : (book.summary?.frame ?? book.summary?.bounds);
    if (Array.isArray(known) && known.length === 4) host.startAt(known);
    try {
      projection = book.crs ? JSON.parse(book.crs) : undefined;
    } catch {
      projection = undefined;
    }
    day = at.day ?? latestDay() ?? localDay();
    off = new Set(JSON.parse(pref(`book.${book.id}.off`) || '[]') as string[]);
    entries = entriesOn(day);
    // Drawing is on the book as it stands now; its owner saves what's drawn into the book, anyone else keeps theirs on the device.
    host.sketches.open(`book.${book.id}`, { editable: showingLatest(), save: owner() && showingLatest() ? saveSketch : undefined });
    // So are the lines turned round to run the other way: the owner saves them into the book, anyone else has them for the visit.
    host.directions.open(`book.${book.id}`, { editable: showingLatest(), save: owner() && showingLatest() ? saveDirections : undefined });
    // A link can carry the day to compare with; otherwise changes are shown if they were last time.
    const asked = new URLSearchParams(location.search).get('since') ?? '';
    since = earlierDays().includes(asked) ? asked : pref(`book.${book.id}.changes`) === '1' ? earlierDays()[0] : undefined;
    const flash = sessionStorage.getItem(FLASH);
    sessionStorage.removeItem(FLASH);
    if (flash) $('#book-flash').innerHTML = flash;
    const closed = closedLastTime();
    if (closed && canAdd()) tellClosed(closed.doing);
    render();
    if (owner()) void findShareOrigin();
    host.ai.onChange(() => {
      renderZip();
      renderSettings();
    });
    void host.ai.open({
      book: { id: book.id, name: book.name, owner: book.owner, link: `${location.origin}${bookPath(book)}`, password: book.hasPassword ? (book.viewPassword ?? null) : null },
      layers: view.aiLayers ?? [],
      days: [...new Set(view.files.map((f) => f.day))].sort(),
      day,
      latest: showingLatest(),
    });
    // What an assistant adds is filed under the owner's day, so the book keeps where its owner is.
    if (owner() && book.summary && book.summary.timeZone !== timeZone()) void api.updateBook(book.id, { summary: { ...book.summary, timeZone: timeZone() } }).catch(() => {});
    if (!entries.length) host.setSheet(true);
    await apply();
    void renderFolderButton();
    if (owner() && showingLatest()) void keepCard();
  }

  /** The book's files as they stood at the end of `on`. */
  function entriesOn(on: string): Entry[] {
    const groups = new Map<string, BookFile[]>();
    for (const f of view?.files ?? []) groups.set(f.logicalId, [...(groups.get(f.logicalId) ?? []), f]);
    const out: Entry[] = [];
    for (const [logicalId, versions] of groups) {
      versions.sort(byAge);
      const shown = versions.filter((v) => v.day <= on).pop();
      if (shown) out.push({ logicalId, versions, shown });
    }
    const order = ['survey', 'overlay', 'drawing', 'other', 'library', 'geoid', 'photo'];
    return out.sort((a, b) => order.indexOf(a.shown.kind) - order.indexOf(b.shown.kind) || a.shown.name.localeCompare(b.shown.name, undefined, { numeric: true }));
  }

  // ---------------------------------------------------------------- all of it, as one zip

  /** The files the page stands for: all of them, or on an earlier day's page those the book had by then. */
  const filesShown = () => (view?.files ?? []).filter((f) => showingLatest() || f.day <= day);

  /** The AI layers that go in the zip with the files, in a folder of their own. */
  const aiInZip = () => host.ai.shown().filter((l) => l.ready);

  function renderZip() {
    const files = latestVersions(filesShown());
    const ai = aiInZip();
    $('#book-zip-row').hidden = !files.length && !ai.length;
    if (zipping) return;
    const bytes = files.reduce((sum, f) => sum + f.size, 0) + ai.reduce((sum, l) => sum + l.size, 0);
    $('#book-zip .zip-what').textContent = `${plural(files.length, 'file')}${ai.length ? ` and ${plural(ai.length, 'AI layer')}` : ''}, ${formatBytes(bytes)}`;
  }

  let zipping = false;
  /** Fetch every file of the book and hand them over as one zip, made here in the browser. */
  async function downloadAll() {
    if (!view || zipping) return;
    const button = $<HTMLButtonElement>('#book-zip');
    const note = $('#book-zip-note');
    const say = (text: string, error = false) => {
      note.textContent = text;
      note.classList.toggle('error-text', error);
    };
    const plan = planBookZip(view.book, filesShown(), {
      url: `${location.origin}/b/${view.book.id}`,
      today: localDay(),
      upTo: showingLatest() ? undefined : day,
      system: view.book.summary?.crs,
      kindOf: (f) => (/\.(csv|txt|xlsx?)$/i.test(f.name) ? 'Points file' : isSketchFile(f.name) ? 'Sketch' : isDirectionsFile(f.name) ? 'Line directions' : (KIND_LABEL[f.kind] ?? 'File')),
      aiLayers: aiInZip().length,
    });
    const aiBytes = aiInZip().reduce((sum, l) => sum + l.size, 0);
    if (!plan.entries.length && !aiInZip().length) return;
    // A browser holds the whole zip before it can save it.
    if (plan.bytes + aiBytes > ZIP_MOST) return say(`This field book is ${formatBytes(plan.bytes + aiBytes)}, more than a browser can put in one zip. Download its files one at a time.`, true);
    zipping = true;
    button.disabled = true;
    // Files fetched only for the zip aren't kept afterward: a book can hold hundreds of photos.
    const had = new Set(downloads.keys());
    try {
      const got: ZipFile[] = new Array(plan.entries.length);
      let done = 0;
      let next = 0;
      say(`Fetching ${plural(plan.entries.length, 'file')}…`);
      // A few at a time: a book can hold hundreds of photos.
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          while (next < plan.entries.length) {
            const i = next++;
            const { file, path } = plan.entries[i];
            // One more try for a file that didn't arrive.
            const blob = await download(file).catch(() => download(file));
            got[i] = { name: path, data: blob, modified: new Date(file.createdAt) };
            say(`Fetched ${++done} of ${plan.entries.length}…`);
          }
        }),
      );
      // What assistants added goes in its own folder, never among the field files.
      const ai = aiInZip().length ? (say('Fetching the AI layers…'), await host.ai.zipFiles(plan.about.path.split('/')[0], safeName)) : [];
      say('Making the zip…');
      const zip = await writeZip([{ name: plan.about.path, data: new Blob([plan.about.text], { type: 'text/plain' }) }, ...got, ...ai], { compress: (name) => !STORED.test(name) });
      const url = URL.createObjectURL(zip);
      const a = Object.assign(document.createElement('a'), { href: url, download: plan.name });
      document.body.append(a);
      a.click();
      a.remove();
      // Give the browser a moment to start the download before the link goes.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say(`Saved ${plan.name}: ${plural(plan.entries.length, 'file')}${aiInZip().length ? ` and ${plural(aiInZip().length, 'AI layer')}` : ''}, ${formatBytes(zip.size)}.`);
    } catch (e) {
      say(`The zip couldn't be made: ${(e as Error).message}`, true);
    } finally {
      for (const id of [...downloads.keys()]) if (!had.has(id)) downloads.delete(id);
      zipping = false;
      button.disabled = false;
      renderZip();
    }
  }

  function download(f: BookFile): Promise<File> {
    let p = downloads.get(f.id);
    if (!p) {
      p = fetch(fileUrl(view!.book.id, f.id), { credentials: 'same-origin' }).then(async (res) => {
        if (!res.ok) throw new Error(`${f.name} couldn't be downloaded (${res.status}).`);
        return new File([await res.blob()], f.name);
      });
      downloads.set(f.id, p);
      p.catch(() => downloads.delete(f.id));
    }
    return p;
  }

  /** A survey file as it is read: itself, or for a GNSS log the job it was worked out into. */
  const content = async (f: BookFile): Promise<File> => (LOG_FILE.test(f.name) ? new File([await logText(f)], f.name) : download(f));

  // ---------------------------------------------------------------- GNSS logs

  /** Logs that had a position and got a new one on this visit. */
  const placedNow = new Set<string>();
  /** Logs on the map as they are by themselves, while the CORS stations around them are fetched. */
  let unsettled = new Set<string>();
  /** Logs that were drawn from an earlier position than the one there is now. */
  const redraw = new Set<number>();

  /**
   * Where the book's logs were observed: as the book has it, or worked out now
   * by its owner's page and saved for everyone. What the logs give by themselves
   * comes first, and the map is drawn again when the stations are in.
   */
  function solveBook(): Promise<Kept> {
    if (solving) return solving;
    let early: (soFar: Kept) => void;
    const first = new Promise<Kept>((resolve) => (early = resolve));
    const whole: Promise<Kept> = (async () => {
      const files = [...new Map(view!.files.filter((f) => isGnssFile(f.name)).map((f) => [f.sha256, f])).values()];
      const saved = view!.files.filter((f) => f.name === BOOK_POSITIONS).sort(byAge).pop();
      const kept = saved ? parsePositions(await (await download(saved)).text()) : { files: [], logs: [] };
      const missing = files.filter((f) => !kept.files.includes(f.sha256));
      // Someone who added files here sees their own logs placed, without waiting for the owner.
      if (!owner() && !(canAdd() && pref(`book.${view!.book.id}.added`))) return (solved = kept);
      const late = waiting(kept);
      const again = late.size && (await noaa.stations().then(() => true, () => false)) ? late : new Set<string>();
      if (!missing.length && !again.size) return (solved = kept);
      // Not kept for the visit, as other downloads are: a day of raw logs is hundreds of megabytes.
      const bytes = async (f: BookFile) => {
        const res = await fetch(fileUrl(view!.book.id, f.id), { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`${f.name} couldn't be downloaded (${res.status}).`);
        return new Uint8Array(await res.arrayBuffer());
      };
      const asked = files.map((f): LogFile => ({ id: f.sha256, name: f.name, bytes: () => bytes(f) }));
      const count = missing.length + again.size;
      const say = (done: number, of: number) => {
        const part = `${Math.round((100 * done) / of)}%`;
        note(unsettled.size ? `Measuring ${plural(count, 'GNSS log')} from NOAA's CORS stations: ${part}` : `Working out where ${plural(count, 'GNSS log')} ${count === 1 ? 'was' : 'were'} observed: ${part}`);
      };
      const begin = (soFar: Kept) => {
        solved = soFar;
        const old = new Set(kept.logs.map((l) => l.id));
        unsettled = new Set(soFar.logs.flatMap((l) => (old.has(l.id) && !again.has(l.id) ? [] : [l.id])));
        early(soFar);
      };
      try {
        solved = await solveMore(asked, kept, (some, tell) => solveTogether(some, say, noaa, tell), again, begin);
        for (const id of again) placedNow.add(id);
      } finally {
        note('');
      }
      // Filed with the latest of the logs, so it doesn't make a day of its own.
      const on = files.reduce((d, f) => (f.day > d ? f.day : d), '');
      await saveIntoBook(new File([serializePositions(solved)], BOOK_POSITIONS, { type: 'application/json' }), on).catch(() => undefined);
      return solved;
    })();
    solving = Promise.race([first, whole]);
    whole.then(
      () => {
        if (!unsettled.size) return;
        solving = whole;
        for (const f of view!.files) {
          if (!unsettled.has(f.sha256) || !LOG_FILE.test(f.name)) continue;
          for (const m of [read, logSays, csvProblems, readProblems]) m.delete(f.id);
          redraw.add(f.id);
        }
        unsettled = new Set();
        void apply();
      },
      () => (solving = undefined),
    );
    return solving;
  }

  const solvedLog = (f: BookFile): SolvedLog | undefined => solved?.logs.find((l) => l.id === f.sha256);

  /** A log as a job of one point. The book's other files may have the coordinates of the station it was measured from. */
  async function logText(f: BookFile): Promise<string> {
    const { logs } = await solveBook();
    const log = solvedLog(f);
    if (!log) throw new Error("Its position hasn't been worked out yet. That's done when the owner of the field book, or whoever added it, opens the book.");
    const problem = why(log);
    if (problem) throw new Error(problem);
    const others: { name: string; doc: JxlDocument }[] = [];
    if (log.ties.length || isStation(log)) {
      const read = entries.filter((x) => SURVEY_FILE.test(x.shown.name) && !LOG_FILE.test(x.shown.name) && !off.has(x.logicalId));
      for (const e of read.sort((a, b) => byAge(b.shown, a.shown))) {
        if (DRAWING_FILE.test(e.shown.name) || csvProblems.get(e.shown.id)) continue;
        const doc = await readFile(e.shown);
        if (doc) others.push({ name: e.shown.name, doc });
      }
    }
    return logJob([log], { all: logs, jobName: logTitle(f.name), projection: projection ?? { input: PRESETS[0].id, proj4: PRESETS[0].proj4 }, geoid: host.geoid, others });
  }

  // ---------------------------------------------------------------- what's drawn

  /** Reads a .csv once to see whether it's a list of points, and says why if it isn't. */
  async function csvProblem(f: BookFile): Promise<string> {
    let problem = csvProblems.get(f.id);
    if (problem === undefined) {
      try {
        const file = await content(f);
        await readSurvey(new Uint8Array(await file.arrayBuffer()), file.name, { projection });
        problem = '';
      } catch (err) {
        problem = (err as Error).message;
      }
      csvProblems.set(f.id, problem);
    }
    return problem;
  }

  /** Bring the map in line with the checkboxes in the file list. One run at a time. */
  function apply(): Promise<void> {
    applying = applying.then(applyNow).catch((e) => note((e as Error).message, true));
    return applying;
  }

  async function applyNow() {
    const on = (e: Entry) => !off.has(e.logicalId);
    // Feature libraries and geoid models first: the job files are read with them.
    for (const e of entries) {
      if ((e.shown.kind === 'library' || e.shown.kind === 'geoid') && !supported.has(e.shown.id)) {
        supported.add(e.shown.id);
        await host.support(await download(e.shown));
      }
    }
    for (const e of entries.filter((x) => x.shown.kind === 'overlay')) {
      const shown = overlaysShown.get(e.logicalId);
      if (on(e) && !shown) {
        overlaysShown.set(e.logicalId, e.shown.name);
        await host.overlays.addFile(await download(e.shown));
      } else if (!on(e) && shown) {
        host.overlays.removeFile(shown);
        overlaysShown.delete(e.logicalId);
      }
    }
    // A drawing's linework is a map layer; its COGO points are read below like any list of points.
    const undrawn = !drawingsShown.size;
    for (const e of entries.filter((x) => DRAWING_FILE.test(x.shown.name))) {
      const shown = drawingsShown.get(e.logicalId);
      if (on(e) && !shown) {
        try {
          drawingsRead.set(e.shown.id, await host.drawings.addFile(await download(e.shown)));
          drawingsShown.set(e.logicalId, e.shown.name);
        } catch (err) {
          drawingsRead.set(e.shown.id, { points: 0, drawn: false, unreadable: (err as Error).message, ...(err instanceof NotADrawing ? { other: true } : {}) });
        }
      } else if (!on(e) && shown) {
        host.drawings.removeFile(shown);
        drawingsShown.delete(e.logicalId);
      }
    }
    // What was drawn on the map by hand. The book's own sketch is the one its owner goes on drawing.
    for (const e of entries.filter((x) => isSketchFile(x.shown.name))) {
      const shown = sketchesShown.get(e.logicalId);
      if (on(e) && !shown) {
        sketchesShown.set(e.logicalId, e.shown.name);
        try {
          sketchesRead.set(e.shown.id, await host.sketches.addFile(await download(e.shown), e.shown.name === BOOK_SKETCH && owner() && showingLatest()));
        } catch (err) {
          sketchesRead.set(e.shown.id, { features: 0, unreadable: (err as Error).message });
        }
      } else if (!on(e) && shown) {
        host.sketches.removeFile(shown);
        sketchesShown.delete(e.logicalId);
      }
    }
    for (const e of entries.filter((x) => mayBeLevels(x.shown) && !levels.has(x.shown.id))) {
      const text = textOf(new Uint8Array(await (await download(e.shown)).arrayBuffer()));
      levels.set(e.shown.id, isLevelRun(text) ? readLevelRun(text) : null);
    }
    // Which lines run the other way: before the job files, so their linework is drawn once, the right way.
    await applyDirections();
    // Every survey file switched on is shown in full.
    const surveys: Entry[] = [];
    // GNSS logs come last: working one out the first time takes a while, and the rest needn't wait.
    const logs = entries.filter((e) => LOG_FILE.test(e.shown.name) && on(e));
    for (const e of entries) {
      if (!SURVEY_FILE.test(e.shown.name) || LOG_FILE.test(e.shown.name) || !on(e)) continue;
      // A drawing with no COGO points has nothing to list: it is a map layer and that's all.
      if (DRAWING_FILE.test(e.shown.name)) {
        if (!drawingsRead.get(e.shown.id)?.points) continue;
        // A .csv can be a report or a spreadsheet: one that isn't points is kept, and that's all.
      } else if (pointsOnly(e) && (await csvProblem(e.shown))) continue;
      surveys.push(e);
    }
    // One of them is opened in full, and the page takes its coordinate system and units: the one
    // open already, if it's still switched on, else the one from the latest day, the biggest if there
    // are several. A job says more than a list of points, so a points file leads only when there's no job.
    if (!surveys.length) for (const e of logs) if (!(await csvProblem(e.shown)) && (await readFile(e.shown))) surveys.push(e);
    const lead =
      surveys.find((e) => e.shown.id === opened) ??
      [...surveys].sort((a, b) => pointsOnly(a) - pointsOnly(b) || b.shown.day.localeCompare(a.shown.day) || b.shown.size - a.shown.size)[0];
    // The others are read on their own and shown with it, as if they were one job.
    const others: (ShownFile & { id: string })[] = [];
    for (const e of surveys) {
      if (e === lead) continue;
      const doc = await readFile(e.shown);
      if (doc) others.push({ id: e.logicalId, name: e.shown.name, size: e.shown.size, doc });
      else note(`${e.shown.name}: ${readProblems.get(e.shown.id) ?? "it couldn't be read"}`, true);
    }
    shownSurveys = new Set(surveys.filter((e) => e === lead || others.some((o) => o.id === e.logicalId)).map((e) => e.logicalId));
    if (!lead) {
      host.companions([], false);
      if (opened !== undefined) host.close();
      // With no job to frame, the map opens on the drawings, unless a map layer has taken it somewhere already.
      else if (undrawn && drawingsShown.size && !overlaysShown.size) host.drawings.showAll();
      opened = undefined;
    } else if (opened !== lead.shown.id || redraw.delete(lead.shown.id)) {
      host.companions(others, false);
      // Switching the lead off hands its part to another file: the map stays put, as for any other switch.
      const had = opened !== undefined;
      opened = lead.shown.id;
      await host.open(await content(lead.shown), had, lead.shown.size);
    } else host.companions(others, true);
    const waiting = logs.filter((e) => !surveys.includes(e));
    if (lead && waiting.length) {
      renderFiles();
      for (const e of waiting) {
        if (await csvProblem(e.shown)) continue;
        const doc = await readFile(e.shown);
        if (!doc) continue;
        others.push({ id: e.logicalId, name: e.shown.name, size: e.shown.size, doc });
        shownSurveys.add(e.logicalId);
      }
      host.companions(others, true);
    }
    renderFiles();
    await compare();
    void keepPointTables();
  }

  /** Give the page the book's file of line directions, as it stood on the day shown. */
  async function applyDirections() {
    const e = entries.find((x) => isDirectionsFile(x.shown.name));
    const id = e?.shown.id ?? null;
    if (id === directionsShown) return;
    directionsShown = id;
    if (!e) return host.directions.setSaved(undefined);
    try {
      const d = parseDirections(await (await download(e.shown)).text());
      directionsRead.set(e.shown.id, { lines: Object.values(d.files).reduce((n, keys) => n + keys.length, 0) });
      host.directions.setSaved(d);
    } catch (err) {
      directionsRead.set(e.shown.id, { lines: 0, unreadable: (err as Error).message });
      host.directions.setSaved(undefined);
    }
  }

  // ---------------------------------------------------------------- what changed

  /** The days before the one shown on which something was uploaded, latest first. */
  function earlierDays(): string[] {
    return [...new Set((view?.files ?? []).map((f) => f.day))].filter((d) => d < day).sort().reverse();
  }

  /** A survey file as read, or undefined for one that can't be: a spreadsheet saved as .csv, a drawing with no COGO points. */
  function readFile(f: BookFile): Promise<JxlDocument | undefined> {
    let p = read.get(f.id);
    if (!p) {
      p = (async () => {
        try {
          const file = await content(f);
          noGeoid.delete(f.id);
          const doc = await readSurvey(new Uint8Array(await file.arrayBuffer()), file.name, {
            projection,
            align: host.alignToImagery(),
            epoch: host.epoch,
            geoid: host.geoid,
            missing: (geoid) => noGeoid.set(f.id, geoid),
          });
          if (LOG_FILE.test(f.name)) logSays.set(f.id, saysOf(doc));
          return doc;
        } catch (err) {
          readProblems.set(f.id, (err as Error).message);
          return undefined;
        }
      })();
      read.set(f.id, p);
    }
    return p;
  }

  // ---------------------------------------------------------------- points as tables

  /**
   * Keep a plain table of each survey file's points beside it in the book
   * (src/pointtable.ts). The connector for AI chat apps answers from those,
   * because the server can't read a job format. Only the owner's page does
   * this, quietly, once the map is drawn: every version of every survey
   * file, newest first, a few on each visit. One that can't be stored (no
   * room left, no connection) is tried again on the next visit.
   */
  async function keepPointTables() {
    if (tabling || !view || !owner()) return;
    tabling = true;
    try {
      await crsSaved;
      const book = view.book.id;
      // Files that turned out to hold no points aren't read again on every visit.
      const empty = new Set<number>(JSON.parse(pref(`book.${book}.nopoints`) || '[]') as number[]);
      const waiting = view.files
        .filter((f) => SURVEY_FILE.test(f.name) && (f.kind === 'survey' || f.kind === 'drawing') && !f.hasPoints && !tabled.has(f.id) && !empty.has(f.id) && !unsettled.has(f.sha256))
        .sort((a, b) => byAge(b, a))
        .slice(0, TABLES_PER_VISIT);
      for (const f of waiting) {
        tabled.add(f.id);
        try {
          if (!LOG_FILE.test(f.name)) await download(f);
        } catch {
          // Not reachable just now, which says nothing about what the file holds.
          continue;
        }
        const doc = await readFile(f);
        if (!doc?.points.some((p) => !p.deleted)) {
          empty.add(f.id);
          setPref(`book.${book}.nopoints`, JSON.stringify([...empty].slice(-200)));
          continue;
        }
        await sendTable(book, f, doc);
      }
      await renewTables(book);
    } finally {
      tabling = false;
    }
  }

  /** Keep the table of a file's points in the book. False when it couldn't be stored. */
  async function sendTable(book: string, f: BookFile, doc: JxlDocument): Promise<boolean> {
    const grid = doc.crs.projection;
    const system = !grid ? undefined : doc.gridOnlyCount && !gridFitsProjection(doc.points, grid.proj4) ? 'Assumed coordinates' : grid.label;
    const geoid = noGeoid.get(f.id);
    const table = pointTable(doc.points, unitOf(doc.crs.distanceUnits), system);
    if (geoid) table.note = `${NO_GEOID} the job uses the geoid model ${geoid}, which the device that made this table couldn't get.`;
    table.reader = readerOf(f);
    try {
      await api.sendPoints(book, f.id, encodePoints(table));
      f.hasPoints = true;
      return true;
    } catch {
      // Over the account's limit, or offline: the connector does without this one for now.
      return false;
    }
  }

  const readerOf = (f: BookFile) => (LOG_FILE.test(f.name) ? LOG_READER : READER);

  /**
   * Make a table again when it is out of date: one an older reader made
   * (READER), or one of a .job file with no elevations for GNSS points, from
   * before the site served geoid models or from a device that couldn't fetch
   * one. Newest first, a few a visit; each file is looked at once on a device.
   */
  async function renewTables(book: string) {
    const key = `book.${book}.tables${READER}.${LOG_READER}`;
    const checked = new Set<number>(JSON.parse(pref(key) || '[]') as number[]);
    const made = view!.files
      .filter((f) => f.hasPoints && SURVEY_FILE.test(f.name) && (f.kind === 'survey' || f.kind === 'drawing') && (!checked.has(f.id) || placedNow.has(f.sha256)) && !tabled.has(f.id) && !unsettled.has(f.sha256))
      .sort((a, b) => byAge(b, a));
    let renewed = 0;
    for (const f of made) {
      if (renewed >= TABLES_PER_VISIT) break;
      tabled.add(f.id);
      let head: string;
      try {
        head = await tableHead(book, f);
      } catch {
        continue;
      }
      const { note, reader } = decodePoints(head);
      const flat = !!note?.startsWith(NO_GEOID);
      if (flat || (reader ?? 1) < readerOf(f) || placedNow.has(f.sha256)) {
        renewed++;
        try {
          if (!LOG_FILE.test(f.name)) await download(f);
        } catch {
          continue;
        }
        const doc = await readFile(f);
        // Without the geoid model, a new table would lose the elevations the old one may have.
        if (doc && noGeoid.has(f.id)) continue;
        if (doc?.points.some((p) => !p.deleted) && !(await sendTable(book, f, doc))) continue;
      }
      checked.add(f.id);
      setPref(key, JSON.stringify([...checked].slice(-1000)));
    }
  }

  /** The first line of a file's table, without fetching all of its points. */
  async function tableHead(book: string, f: BookFile): Promise<string> {
    const res = await fetch(`/api/books/${encodeURIComponent(book)}/files/${f.id}/points`);
    if (!res.ok || !res.body) throw new Error(`The table of ${f.name} couldn't be fetched (${res.status}).`);
    const from = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    while (!text.includes('\n')) {
      const { done, value } = await from.read();
      if (done) break;
      text += value;
    }
    void from.cancel();
    return text.split('\n', 1)[0];
  }

  /** Work out what changed in the points between `since` and the day shown, and show it. */
  async function compare() {
    if (!since || !view) {
      changes = undefined;
      changesProblem = '';
      drawChanges();
      renderChanges();
      return;
    }
    const wanted = since;
    const surveyOn = (e: Entry) => SURVEY_FILE.test(e.shown.name) && !off.has(e.logicalId);
    const now = new Map(entries.filter(surveyOn).map((e) => [e.logicalId, e.shown]));
    const before = new Map(entriesOn(wanted).filter(surveyOn).map((e) => [e.logicalId, e.shown]));
    const place = host.gridPlacer();
    const points = async (f: BookFile | undefined, logicalId: string): Promise<DiffPoint[]> => {
      const doc = f && (await readFile(f));
      return doc ? diffPointsOf(doc, logicalId, place) : [];
    };
    const found: Change[] = [];
    try {
      for (const id of new Set([...before.keys(), ...now.keys()])) {
        // The same version on both days: nothing in it changed, and there's no need to read it.
        if (before.get(id)?.id === now.get(id)?.id) continue;
        found.push(...diffPoints(await points(before.get(id), id), await points(now.get(id), id)));
      }
      changesProblem = '';
    } catch (err) {
      changesProblem = (err as Error).message;
    }
    // The day to compare with was changed while this was being worked out.
    if (since !== wanted) return;
    const rank = (c: Change) => CHANGE_ORDER.indexOf(c.kind);
    changes = found.sort((a, b) => rank(a) - rank(b) || pointOf(a).name.localeCompare(pointOf(b).name, undefined, { numeric: true }));
    drawChanges();
    renderChanges();
  }

  function drawChanges() {
    if (!at || !map.getStyle()) return;
    const data = changeFeatures(changes ?? []);
    const source = map.getSource('book-changes') as GeoJSONSource | undefined;
    if (source) return source.setData(data);
    if (!changes) return;
    map.addSource('book-changes', { type: 'geojson', data, maxzoom: 24 });
    const before = host.before();
    for (const layer of changeStyleLayers('book-changes')) map.addLayer(layer, before);
  }

  function renderChanges() {
    const el = $('#book-changes');
    const days = earlierDays();
    // Nothing to compare the book's first day with.
    el.hidden = !view || !days.length;
    if (el.hidden) return;
    const n = countChanges(changes ?? []);
    const chips = CHANGE_ORDER.filter((k) => n[k])
      .map((k) => `<span class="chg-chip"><span class="chg-dot ${k}"></span>${n[k].toLocaleString('en-US')} ${CHANGE_LABELS[k].toLowerCase()}</span>`)
      .join('');
    const listed = (changes ?? []).slice(0, CHANGES_LISTED);
    const severalFiles = new Set((changes ?? []).map((c) => pointOf(c).file)).size > 1;
    const fileName = (id: string) => view?.files.filter((f) => f.logicalId === id).pop()?.name ?? '';
    const unplaced = (changes ?? []).filter((c) => pointOf(c).lon === undefined).length;
    // The list stays open across a redraw, such as after the job is placed on the map.
    const open = el.querySelector<HTMLDetailsElement>('.chg-list')?.open;
    el.innerHTML = `
      <div class="chg-head">
        <label class="check"><input type="checkbox" id="book-changes-on" ${since ? 'checked' : ''} /><span>Show what changed since</span></label>
        <select id="book-since" aria-label="The day to compare with">${days.map((d) => `<option value="${d}" ${d === (since ?? days[0]) ? 'selected' : ''}>${esc(weekDay(d))}</option>`).join('')}</select>
      </div>
      ${
        !since
          ? ''
          : changesProblem
            ? `<p class="error-text">${esc(changesProblem)}</p>`
            : !changes
              ? '<p class="muted">Comparing the two days…</p>'
              : `<p class="chg-summary" title="${esc(changeSummary(changes))}">${chips || '<span class="muted">No points changed. Files added or replaced are marked in the list below.</span>'}</p>
                 ${unplaced ? `<p class="muted">${plural(unplaced, 'changed point has', 'changed points have')} no place on the map, so ${unplaced === 1 ? "it's" : "they're"} only in the list.</p>` : ''}
                 ${
                   listed.length
                     ? `<details class="chg-list" ${open ? 'open' : ''}><summary>${plural(changes.length, 'changed point')}</summary><ul>${listed
                         .map(
                           (c, i) => `<li><button type="button" class="chg-row" data-change="${i}">
                             <span class="chg-dot ${c.kind}"></span><strong>${esc(pointOf(c).name || '(unnamed)')}</strong>
                             <span class="muted">${esc(pointOf(c).code)}</span>
                             <span class="chg-what">${esc(describeChange(c, host.shownUnit(pointOf(c).unit)))}${severalFiles ? ` · ${esc(fileName(pointOf(c).file))}` : ''}</span></button></li>`,
                         )
                         .join('')}</ul>${changes.length > listed.length ? `<p class="muted">and ${(changes.length - listed.length).toLocaleString('en-US')} more, all on the map.</p>` : ''}</details>`
                     : ''
                 }`
      }`;
  }

  /** Show one change on the map: go to it and say what happened. */
  function showChange(c: Change, fly: boolean) {
    const p = pointOf(c);
    if (p.lon === undefined || p.lat === undefined) return;
    const el = document.createElement('div');
    el.className = 'context-popup';
    el.innerHTML = `<strong>${esc(p.name || '(unnamed)')}</strong>${p.code ? ` <span class="muted">${esc(p.code)}</span>` : ''}
      <div><span class="chg-dot ${c.kind}"></span>${esc(describeChange(c, host.shownUnit(p.unit)))}</div>
      <div class="muted">since ${esc(weekDay(since ?? ''))} · ${esc(view?.files.filter((f) => f.logicalId === p.file).pop()?.name ?? '')}</div>`;
    popup?.remove();
    // A moved point: keep the note on the far side from where the point was, so it doesn't cover the way it went.
    const was = c.kind === 'moved' && c.before.lon !== undefined && c.before.lat !== undefined ? ([c.before.lon, c.before.lat] as [number, number]) : undefined;
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px', focusAfterOpen: false, offset: 12, ...(was ? { anchor: was[1] > p.lat ? 'top' : 'bottom' } : {}) })
      .setLngLat([p.lon, p.lat])
      .setDOMContent(el)
      .addTo(map);
    if (!fly) return;
    // Close enough to see it; for a move, close enough (or far enough) that both ends show.
    if (was && c.kind === 'moved' && c.horizontal > 0.001) {
      const zoom = Math.min(Math.max(zoomToSee(c.horizontal, p.lat), 12), map.getMaxZoom() - 1);
      map.easeTo({ center: [(p.lon + was[0]) / 2, (p.lat + was[1]) / 2], zoom, duration: 600 });
    } else map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 19), duration: 600 });
  }

  /** Turn the comparison on or off, or change the day compared with; the address keeps up, so a link shares it. */
  function setSince(next: string | undefined) {
    if (!view) return;
    since = next;
    changes = undefined;
    setPref(`book.${view.book.id}.changes`, next ? '1' : '');
    const url = new URL(location.href);
    if (next) url.searchParams.set('since', next);
    else url.searchParams.delete('since');
    history.replaceState(null, '', url);
    popup?.remove();
    renderChanges();
    void apply();
  }

  /** A tap on a point that changed since the day compared with: say how. */
  function handleClick(point: maplibregl.Point, tolerance: number): boolean {
    const box: [[number, number], [number, number]] = [
      [point.x - tolerance, point.y - tolerance],
      [point.x + tolerance, point.y + tolerance],
    ];
    const changed = map.queryRenderedFeatures(box, { layers: CHANGE_LAYERS.filter((id) => map.getLayer(id)) })[0];
    const change = changed && changes?.[Number(changed.properties.index)];
    if (!change) return false;
    showChange(change, false);
    return true;
  }

  /** Switch a file on or off the map, and remember it on this device. */
  function setShown(id: string, on: boolean) {
    if (on) off.delete(id);
    else off.add(id);
    if (view) setPref(`book.${view.book.id}.off`, JSON.stringify([...off]));
    renderFiles();
    void apply();
  }

  // ---------------------------------------------------------------- the panel

  function note(text: string, error = false) {
    $('#book-flash').innerHTML = text ? `<p class="${error ? 'error-text' : ''}">${esc(text)}</p>` : '';
  }

  /** Chrome closed part-way through adding files last time (see folder.ts). */
  function tellClosed(doing: string) {
    const again = canPickFolder()
      ? 'Add a folder now uses Chrome’s other folder picker. If Chrome closes again, use Add files and pick the files inside the folder.'
      : 'Add a folder is turned off on this device: use Add files and pick the files inside the folder.';
    const seen = `Chrome closed while ${doing} last time. ${again}`;
    $('#book-flash').innerHTML = `<p class="error-text">${esc(seen)}</p><p><button type="button" class="link" id="book-closed-report">Tell us about it</button></p>`;
    $('#book-closed-report').addEventListener('click', () =>
      void import('./report').then((m) => m.openReport({ kind: 'other', seen, facts: [['Chrome closed while', doing]] })),
    );
  }

  /**
   * A showcase field book says that its data is made up: a marked button in
   * the bar, and a card with what the job is, what to try in it and the
   * public data it was built on. The card opens by itself the first time a
   * visitor opens the book, so nobody takes the survey for a real one.
   */
  function showSimulated() {
    if (!view) return;
    const { book } = view;
    const showcase = book.showcase;
    $('#simulated-open').hidden = !showcase;
    $('#showcase-link').hidden = !showcase;
    if (!showcase) return;
    const items = (list: string[]) => list.map((text) => `<li>${esc(text)}</li>`).join('');
    $('#simulated-about').innerHTML = showcase.about
      .split('\n\n')
      .map((p) => `<p>${linked(p)}</p>`)
      .join('');
    // On a phone the bar has no room for the site's name beside the button.
    document.body.classList.add('simulated-book');
    $('#simulated-tour').innerHTML = items(showcase.tour);
    $('#simulated-tour-head').hidden = $('#simulated-tour').hidden = !showcase.tour.length;
    $('#simulated-sources').innerHTML = showcase.sources.map((text) => `<li>${linked(text)}</li>`).join('');
    $('#simulated-sources-head').hidden = $('#simulated-sources').hidden = !showcase.sources.length;
    // On the guided tour the stop's own card says so, and nothing lies over what it shows.
    const stop = showcase.stops?.find((s) => s.n === tourAt);
    if (stop) return showTourCard(stop);
    const seen = `simulated-seen.${book.id}`;
    if (book.owner || pref(seen) || !$('#simulated-pop').hidden) return;
    setPref(seen, '1');
    $('#simulated-open').click();
  }

  function render() {
    if (!view) return;
    showName();
    showSimulated();
    renderDays();
    // Offered at once; what changed is filled in when the files have been read.
    renderChanges();
    renderFiles();
    renderZip();
    renderAdd();
    renderSettings();
  }

  /** The book's name in the bar and the tab, with the pencil for its owner. */
  function showName() {
    if (!view) return;
    const { book } = view;
    $('#book-name').textContent = book.name;
    $('#book-name').title = book.owner ? 'Tap to rename' : '';
    $('#book-name-edit').hidden = !book.owner || !$('#book-name-form').hidden;
    document.title = `${book.name} · OpenFieldView`;
    if (book.owner) $<HTMLInputElement>('#book-rename').value = book.name;
  }

  /** Turn the name into a box to type a new one in, or back. */
  function editName(on: boolean) {
    if (!view?.book.owner) return;
    $('#book-name').hidden = on;
    $('#book-name-form').hidden = !on;
    $('#book-name-edit').hidden = on;
    if (on) {
      const input = $<HTMLInputElement>('#book-name-input');
      input.value = view.book.name;
      input.focus();
      input.select();
    }
  }

  /** Rename the book where it stands: the map and its files stay as they are. */
  async function rename(name: string) {
    if (!view) return;
    const next = name.replace(/\s+/g, ' ').trim();
    if (!next) return note('Give the field book a name.', true);
    if (next === view.book.name) return editName(false);
    try {
      const { book } = await api.updateBook(view.book.id, { name: next });
      view.book = { ...view.book, name: book.name, updatedAt: book.updatedAt };
      editName(false);
      showName();
      note(`Renamed “${book.name}”. The link stays the same.`);
      // The link card has the name on it.
      if (showingLatest()) void keepCard();
    } catch (e) {
      note((e as Error).message, true);
    }
  }

  function renderDays() {
    const days = [...new Set(view!.files.map((f) => f.day))].sort().reverse();
    const el = $('#book-days');
    if (!days.length) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const latest = days[0];
    // A day from the address with no uploads of its own still shows the book as it stood then.
    const listed = at?.day && !days.includes(at.day) ? [...days, at.day].sort().reverse() : days;
    const older = listed.filter((d) => d < day)[0];
    const newer = listed.filter((d) => d > day).pop();
    el.innerHTML = `
      <button class="icon-btn" data-day="${older ?? ''}" ${older ? '' : 'disabled'} title="The day before" aria-label="The day before">‹</button>
      <select id="book-day" aria-label="Day shown">
        <option value="" ${at?.day ? '' : 'selected'}>Latest · ${esc(latestLabel(latest))}</option>
        ${listed.map((d) => `<option value="${d}" ${at?.day === d ? 'selected' : ''}>${esc(pickerDay(d))}</option>`).join('')}
      </select>
      <button class="icon-btn" data-day="${newer ?? ''}" ${newer && at?.day ? '' : 'disabled'} title="The day after" aria-label="The day after">›</button>`;
  }

  /** What changed on the day shown: a file first uploaded then, or a new version of one. */
  function changeOn(e: Entry): 'new' | 'updated' | undefined {
    if (e.shown.day !== day) return undefined;
    return e.versions[0].day === day && e.versions.filter((v) => v.day < day).length === 0 && e.versions.indexOf(e.shown) >= 0 && e.versions.findIndex((v) => v.day === day) === 0 ? 'new' : 'updated';
  }

  function renderFiles() {
    if (!view) return;
    const list = $('#book-files');
    const mapped = entries.filter((e) => e.shown.kind !== 'photo');
    const photos = entries.filter((e) => e.shown.kind === 'photo');
    $('#book-empty').hidden = entries.length > 0;
    $('#book-empty').innerHTML = canAdd() && !(at?.day && view.files.length)
      ? '<strong>This field book is empty.</strong><span>Add the job\'s folder, or its files: jobs, points, drawings, map layers and photos all go in the same way.</span>'
      : at?.day && view.files.length
        ? `<strong>Nothing had been uploaded by ${esc(formatDay(day))}.</strong>`
        : '<strong>Nothing has been uploaded to this field book yet.</strong>';
    list.innerHTML = mapped.map(fileHtml).join('');
    renderLayers(mapped);
    const box = $<HTMLDetailsElement>('#book-photos');
    box.hidden = !photos.length;
    if (photos.length) {
      const fresh = photos.filter((e) => changeOn(e)).length;
      box.querySelector('summary')!.innerHTML = `Photos (${photos.length})${fresh ? ` <span class="bf-badge new">${fresh} new</span>` : ''}`;
      // Pictures are only fetched once the section is opened.
      if (box.open) fillPhotos();
    }
  }

  /** Each file that can be drawn, with its switch, under Layers: Files holds the files, Layers what is on the map. */
  function renderLayers(mapped: Entry[]) {
    const switched = mapped.filter((e) => hasSwitch(e));
    $('#book-layers-row').hidden = !switched.length;
    $('#book-layers').innerHTML = switched
      .map((e) => `<li data-id="${e.logicalId}"><label class="check"><input type="checkbox" data-act="show" ${off.has(e.logicalId) ? '' : 'checked'} /><span>${esc(e.shown.name)}</span></label></li>`)
      .join('');
  }

  /** Whether a file is drawn on the map, and so has a switch. */
  function hasSwitch(e: Entry): boolean {
    const f = e.shown;
    const drawing = DRAWING_FILE.test(f.name);
    const sketch = isSketchFile(f.name);
    const unread = csvProblems.get(f.id) || drawingsRead.get(f.id)?.unreadable || sketchesRead.get(f.id)?.unreadable;
    const drawable = SURVEY_FILE.test(f.name) && !unread && (!drawing || !!drawingsRead.get(f.id)?.points);
    return drawable || f.kind === 'overlay' || ((drawing || sketch) && !unread);
  }

  /**
   * The book's photos. A photo that belongs to a point of a file on the map
   * opens the point, which shows the photo; one that doesn't opens the picture.
   */
  function fillPhotos() {
    const photos = entries.filter((e) => e.shown.kind === 'photo');
    $('#book-photo-grid').innerHTML = photos
      .map((e) => {
        const url = fileUrl(view!.book.id, e.shown.id);
        const link = host.photoPoint(e.shown.name);
        return `<figure data-id="${e.logicalId}">
          <a href="${url}" target="_blank" rel="noopener"${link ? ` data-act="photo" title="Show point ${esc(link.name)}"` : ''}><img src="${url}" alt="${esc(e.shown.name)}" loading="lazy" /></a>
          <figcaption><span>${esc(e.shown.name)}</span>${
            link ? `<button type="button" class="link bf-photo-point" data-act="photo">Point ${esc(link.name)}</button>` : ''
          }${owner() ? `<button class="link" data-act="delete-all" title="Delete ${esc(e.shown.name)}">Delete</button>` : ''}</figcaption>
        </figure>`;
      })
      .join('');
  }

  function fileHtml(e: Entry): string {
    const f = e.shown;
    const dwg = isDwg(f.name);
    const read = drawingsRead.get(f.id);
    const sketch = isSketchFile(f.name);
    const drawn = sketchesRead.get(f.id);
    const unread = csvProblems.get(f.id) || read?.unreadable || drawn?.unreadable;
    const toggles = hasSwitch(e);
    const change = changeOn(e);
    const n = e.versions.indexOf(f) + 1;
    const turned = isDirectionsFile(f.name) ? directionsRead.get(f.id) : undefined;
    const run = levels.get(f.id);
    const leveled = run && levelSummary(run, host.points(), host.shownUnit(unitOf(run.unit === 'ft' ? 'us survey feet' : 'meters')));
    // Notes in a .txt, or a report in .xml, are no less welcome than a photo: nothing is wrong with them.
    const plain = !!read?.other || (!!unread && /\.txt$/i.test(f.name));
    const meta = [
      ORBIT_FILE.test(f.name) ? 'Satellite orbits' : f.name === BOOK_POSITIONS ? 'Positions of GNSS logs' : unread ? 'File' : run ? 'Level run' : LOG_FILE.test(f.name) ? 'GNSS log' : /\.(csv|txt|xlsx?)$/i.test(f.name) ? 'Points file' : /\.ds$/i.test(f.name) ? 'NGS datasheet' : /\.(vce~?|vcl|asc)$/i.test(f.name) ? 'Business Center' : read?.what ? read.what : sketch ? 'Sketch' : isDirectionsFile(f.name) ? 'Line directions' : (KIND_LABEL[f.kind] ?? 'File'),
      e.versions.length > 1 ? `version ${n} of ${e.versions.length}` : '',
      formatBytes(f.size),
      `uploaded ${shortDay(f.day)}`,
    ]
      .filter(Boolean)
      .join(' · ');
    const stored =
      f.kind === 'library' || f.kind === 'geoid'
        ? 'Used for the job files in this field book.'
        : ORBIT_FILE.test(f.name)
          ? 'Used for the GNSS logs in this field book.'
        : f.name === BOOK_POSITIONS
          ? "Where this field book's GNSS logs were observed, worked out from the logs. It saves everyone else fetching them."
        : turned
          ? turned.unreadable
            ? `Not used: ${esc(turned.unreadable)}`
            : `${plural(turned.lines, 'line')} drawn the other way from how ${turned.lines === 1 ? 'it was' : 'they were'} measured. The job files are unchanged.${
                owner() && showingLatest() ? ' Reverse a line from its details, or all of them under <strong>Features › Lines</strong>.' : ''
              }`
        : leveled
          ? `${leveled.lines.map(esc).join('<br>')}${leveled.checks ? `<br>${esc(leveled.checks)}` : ''}`
        : !toggles
          ? unread && !plain
            ? `Kept with the field book. Not on the map: ${esc(unread)}`
            : 'Kept with the field book.'
          : sketch
            ? `Drawn on the map${drawn ? `: ${plural(drawn.features, 'thing')}` : ''}.${f.name === BOOK_SKETCH && owner() && showingLatest() ? ' <strong>Draw</strong> on the map changes it.' : ''}`
            : read
            ? // Where the linework sits, or why it's off the map, is said under Layers, which keeps up as jobs open.
              [
                read.drawn ? 'Its linework is under Layers.' : '',
                read.points ? '' : read.drawn ? (dwg ? 'It has no COGO points to list.' : '') : `Nothing in it can be drawn${dwg ? ', and it has no COGO points' : ''}.`,
              ]
                .filter(Boolean)
                .join(' ')
            : esc(logSays.get(f.id) ?? '');
    const others = entries.filter((o) => o !== e && o.shown.kind === f.kind && o.shown.kind !== 'photo');
    return `<li class="book-file" data-id="${e.logicalId}">
      <div class="bf-row">
        <span class="bf-name plain">${esc(f.name)}</span>
        ${change ? `<span class="bf-badge ${change}">${change === 'new' ? 'New' : 'Updated'}</span>` : ''}
      </div>
      <div class="bf-meta">${esc(meta)}</div>
      ${stored ? `<div class="bf-meta">${stored}</div>` : ''}
      <div class="bf-actions">
        <a class="link" href="${fileUrl(view!.book.id, f.id)}" download="${esc(f.name)}">Download</a>
        <details class="bf-more">
          <summary>${e.versions.length > 1 ? `${e.versions.length} versions` : owner() ? 'More' : 'Details'}</summary>
          <ul class="bf-versions">
            ${[...e.versions]
              .reverse()
              .map(
                (v, i) => `<li data-file="${v.id}">
                  <span>${v === f ? '<strong>' : ''}Version ${e.versions.length - i} · ${esc(formatDay(v.day))} · ${formatBytes(v.size)}${v === f ? '</strong>' : ''}</span>
                  <a class="link" href="${fileUrl(view!.book.id, v.id)}" download="${esc(v.name)}">Download</a>
                  ${owner() && e.versions.length > 1 ? '<button class="link" data-act="delete-version">Delete</button>' : ''}
                </li>`,
              )
              .join('')}
          </ul>
          ${
            owner()
              ? `<div class="bf-owner">
                  ${e.versions.length > 1 ? `<button class="link" data-act="split" data-file="${e.versions[e.versions.length - 1].id}">The newest version is a different file: split it off</button>` : ''}
                  ${
                    others.length
                      ? `<label class="bf-merge"><span>This is a newer version of</span>
                          <select data-act="merge"><option value="">Choose a file…</option>${others.map((o) => `<option value="${o.logicalId}">${esc(o.shown.name)}</option>`).join('')}</select></label>`
                      : ''
                  }
                  <button class="link danger" data-act="delete-all">Delete this file${e.versions.length > 1 ? ' and all its versions' : ''}</button>
                </div>`
              : ''
          }
        </details>
      </div>
    </li>`;
  }

  function renderAdd() {
    const el = $('#book-add');
    el.hidden = !canAdd();
    $('#book-add-off').hidden = !view || canAdd();
    if (view && !canAdd()) $<HTMLAnchorElement>('#book-add-off a').href = `/signin?next=${encodeURIComponent(bookPath(view.book))}`;
    if (!view || !canAdd()) return;
    const space = $('#book-space');
    space.hidden = true;
    if (view.usage) {
      const { usedBytes, limitBytes } = view.usage;
      const share = limitBytes ? Math.min(1, usedBytes / limitBytes) : 1;
      const close = nearlyFull(usedBytes, limitBytes);
      $('#book-usage').innerHTML = `<span class="usage-bar${share >= 0.95 ? ' full' : share >= 0.8 ? ' high' : ''}"><span style="width:${Math.max(share * 100, usedBytes ? 2 : 0)}%"></span></span>
      <span>${formatBytes(usedBytes)} of ${roundSize(limitBytes)} used across your field books</span>${close ? moreSpaceButton() : ''}`;
      // Nearly full: said where files go in, with the button to ask for more.
      space.hidden = !close;
      if (close) {
        const full = usedBytes >= limitBytes;
        const pct = Math.max(NEARLY_FULL * 100, Math.min(99, Math.floor(share * 100)));
        const ask = moreSpaceButton();
        space.innerHTML = `<p>${full ? "Your account is full, so new files can't be added." : `Your account is ${pct}% full: ${formatBytes(usedBytes)} of ${roundSize(limitBytes)}.`} Delete files or old versions you don't need${ask ? ', or ask for more space.' : '.'}</p>${ask}`;
      }
    }
    $('#book-add-folder').hidden = !canPickFolder();
    const old = oldAndroidChrome();
    const update = $('#book-update-chrome');
    update.hidden = !old;
    if (old) update.textContent = `To add a whole folder, update Chrome from the Play Store. Chrome ${old} on Android closes when a folder is picked. Until then, use Add files and pick the files inside the job's folder.`;
  }

  /**
   * Request more space: an email to the site's admin, written by the owner's
   * own mail app (src/morespace.ts). '' when there is no one to ask.
   */
  function moreSpaceButton(): string {
    const u = view?.usage;
    if (!u?.spaceEmail || !u.email) return '';
    const href = moreSpaceHref(u.spaceEmail, { email: u.email, usedBytes: u.usedBytes, limitBytes: u.limitBytes });
    return `<p class="more-space"><a class="button" href="${esc(href)}">Request more space</a><span class="muted">An email to ${esc(u.spaceEmail)}</span></p>`;
  }

  /** Only the kinds of file a field book keeps are read from a folder. */
  const keep = mayKeep;

  /** "Add what's new from <folder>": shown once a folder has been picked for this book. */
  async function renderFolderButton() {
    const button = $<HTMLButtonElement>('#book-add-again');
    const name = canAdd() && view ? await rememberedFolder(view.book.id) : undefined;
    button.hidden = !name;
    if (name) button.textContent = `Add what's new from “${name}”`;
    $('#book-add-folder').textContent = name ? 'Add a different folder' : 'Add a folder';
  }

  /** Under the QR code: the button that opens the book in Claude, and under it where it opens and the one-time setup for the map in the chat. */
  function renderShareAi() {
    $('#book-ai-open').innerHTML = host.ai.shareButtons();
    $('#book-ai-setup').innerHTML = setupLine(ASSISTANTS[0], location.origin);
  }

  /** Where the crew opens this site. A server of your own, opened as localhost on the machine it runs on, is somewhere else to them. */
  let shareOrigin = location.origin;
  async function findShareOrigin() {
    if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;
    const address = (await api.network().catch(() => undefined))?.addresses[0];
    if (!address) return;
    shareOrigin = `${location.protocol}//${address}${location.port && `:${location.port}`}`;
    renderSettings();
  }

  function renderSettings() {
    if (!view) return;
    const { book } = view;
    const link = `${shareOrigin}${bookPath(book)}`;
    const nearby = shareOrigin !== location.origin;
    // Share shows the crew all they need to open the book: the link, its QR code and the password.
    const password = book.hasPassword ? (book.viewPassword ?? null) : null;
    $('#book-share-text').innerHTML = book.hasPassword
      ? `Anyone with this link <strong>and the password</strong> can view this field book${book.crewUploads ? ' and add files to it' : ''}.`
      : `Anyone with this link can view this field book${book.crewUploads ? ' and add files to it' : ''}.${book.owner ? ' Set a password under <strong>Settings</strong> to keep it to the crew.' : ''}`;
    if (nearby) $('#book-share-text').innerHTML += ' It works for phones and data collectors on the same network as this computer.';
    // Where it wraps, it wraps before a slash of the path, never inside the site's name or the code.
    $('#book-link').innerHTML = esc(link).replace(/(?<!\/)\/(?!\/)/g, '<wbr>/');
    // A password set before passwords were kept can't be shown until the owner sets it again.
    $('#book-pass-item').hidden = !book.hasPassword || (!password && !book.owner);
    $('#book-pass').textContent = password ?? 'Set it again under Settings to show it here.';
    $('#book-pass').classList.toggle('unknown', !password);
    $('#book-qr').innerHTML = qrSvg(link, `QR code for the link to ${book.name}`);
    $('#book-qr-text').textContent = book.hasPassword
      ? 'Point a phone’s camera at this code to open the field book, then type the password.'
      : 'Point a phone’s camera at this code to open the field book.';
    renderShareAi();
    $('#book-share').hidden = false;
    $('#book-settings-btn').hidden = !book.owner;
    if (!book.owner) return;
    $<HTMLInputElement>('#book-crs').value = projection?.input ?? '';
    $('#book-crs-presets').innerHTML = PRESETS.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('');
    $('#book-password-state').textContent = !book.hasPassword
      ? 'No password: the link is all anyone needs.'
      : password
        ? `The password is “${password}”. Type a new one to change it.`
        : 'A password is set. Type a new one to change it.';
    $('#book-password-remove').hidden = !book.hasPassword;
    $<HTMLInputElement>('#book-crew-uploads').checked = book.crewUploads;
  }

  // ---------------------------------------------------------------- the locked page

  function showLock() {
    $('#book').hidden = true;
    const lock = $('#book-lock');
    lock.querySelector('h2')!.textContent = 'This field book needs a password';
    lock.querySelector('.lock-ask')!.textContent = 'Ask whoever sent you the link.';
    lock.hidden = false;
    const form = lock.querySelector('form')!;
    const input = lock.querySelector('input')!;
    input.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const error = lock.querySelector<HTMLElement>('.error-text')!;
      error.textContent = '';
      try {
        await api.unlockBook(at!.id, input.value);
        location.reload();
      } catch (err) {
        error.textContent = (err as Error).message;
        input.select();
      }
    });
  }

  // ---------------------------------------------------------------- uploading

  type Candidate = PickedFile & { sha256?: string; signature?: number[]; sourceSize?: number };

  function progress(html: string) {
    const el = $('#book-upload');
    el.hidden = !html;
    el.innerHTML = html;
  }

  /**
   * Add files to the book. From a folder, only the kinds of file a field book
   * uses are taken, and the person sees what will be sent before it goes.
   */
  async function addFiles(picked: PickedFile[], from?: { folder: string }) {
    if (!view || !canAdd() || busy) return;
    busy = true;
    document.body.classList.add('book-busy');
    note('');
    host.setSheet(true);
    try {
      const book = view.book;
      let files: Candidate[] = picked.filter((p) => p.file.size > 0 && !p.file.name.startsWith('.'));
      // GeoJSON is known by its extension in a book, where a .json is some program's settings.
      for (const p of files) {
        if (!/\.json$/i.test(p.file.name) || isSketchFile(p.file.name) || isDirectionsFile(p.file.name)) continue;
        if (isGeoJson(await p.file.slice(0, 65536).text())) p.file = new File([p.file], p.file.name.replace(/\.json$/i, '.geojson'), { type: p.file.type, lastModified: p.file.lastModified });
      }
      if (files.length > 1 || from) files = await bundleShapefiles(files, from?.folder);
      if (from) {
        const kept: Candidate[] = [];
        for (const [i, p] of files.entries()) {
          if (i % 50 === 0) progress(`<p>Looking at ${i + 1} of ${files.length} files…</p>${bar(i / files.length)}`);
          if (await worthKeeping(p.file)) kept.push(p);
        }
        progress('');
        files = kept;
      }
      if (!files.length) {
        note(from ? `Nothing in “${from.folder}” is a kind of file a field book keeps: job files, lists of points, map layers, drawings or photos.` : 'Those files are empty.', true);
        return;
      }
      // A photo of the same name and size is the same photo: no need to read it
      // again. A photo that was shrunk is known by the size it had on the device.
      const known = new Set(view.files.map((f) => `${f.name.toLowerCase()}|${f.sourceSize ?? f.size}`));
      const shrink = !view.keepOriginals;
      let shrunk = 0;
      const hashes = new Set(view.files.map((f) => f.sha256));
      let already = 0;
      const fresh: Candidate[] = [];
      for (const [i, c] of files.entries()) {
        progress(`<p>Checking ${i + 1} of ${files.length}: ${esc(c.file.name)}</p>${bar((i + 1) / files.length)}`);
        step(`checking file ${i + 1} of ${files.length} (${kindOf(c.file.name)}, ${formatBytes(c.file.size)})`);
        if (kindOf(c.file.name) === 'photo' && known.has(`${c.file.name.toLowerCase()}|${c.file.size}`)) {
          already++;
          continue;
        }
        if (shrink && kindOf(c.file.name) === 'photo') {
          const small = await shrinkPhoto(c.file);
          if (small !== c.file) {
            c.sourceSize = c.file.size;
            c.file = small;
            shrunk++;
          }
        }
        const bytes = await c.file.arrayBuffer();
        c.sha256 = await sha256Hex(bytes);
        if (hashes.has(c.sha256)) {
          already++;
          continue;
        }
        hashes.add(c.sha256);
        // A points file or an office project is matched by its name alone, so it needs no fingerprint.
        if (SURVEY_FILE.test(c.file.name) && !byNameOnly(c.file.name)) {
          try {
            c.signature = signatureOf(await readSurvey(new Uint8Array(bytes), c.file.name, { projection }));
          } catch {
            // Not readable as a job: it's still kept, and matched by name.
          }
        }
        fresh.push(c);
      }
      if (!fresh.length) {
        progress('');
        note(`Nothing new: ${already === 1 ? 'that file is' : `all ${already} files are`} already in this field book.`);
        return;
      }
      progress('<p>Working out what is new…</p>');
      const planned: PlannedUpload[] = [];
      let stamp: string | undefined;
      try {
        // A folder of photos is planned a batch at a time, all into one upload folder.
        for (let i = 0; i < fresh.length; i += PLAN_SIZE) {
          const plan = await api.planUpload(
            book.id,
            localDay(),
            fresh.slice(i, i + PLAN_SIZE).map((c) => ({ name: c.file.name, size: c.file.size, sourceSize: c.sourceSize, sha256: c.sha256!, signature: c.signature?.length ? packSignature(c.signature) : undefined })),
            stamp,
          );
          stamp = plan.stamp;
          planned.push(...plan.files);
        }
      } catch (e) {
        // Over the limit part-way: give back what the earlier batches were holding.
        await Promise.all(planned.filter((p) => p.fileId !== null).map((p) => api.deleteFile(book.id, p.fileId!).catch(() => {})));
        throw e;
      }
      const sending = planned.map((p, i) => ({ plan: p, file: fresh[i].file })).filter((s) => s.plan.fileId !== null);
      already += planned.length - sending.length;
      if (!sending.length) {
        progress('');
        note('Nothing new: those files are already in this field book.');
        return;
      }
      const total = sending.reduce((n, s) => n + s.file.size, 0);
      step(undefined);
      if (from && !(await confirmUpload(sending, total, already, from.folder, shrunk))) {
        // Give back the space the plan was holding.
        await Promise.all(sending.map((s) => api.deleteFile(book.id, s.plan.fileId!).catch(() => {})));
        progress('');
        return;
      }
      let sent = 0;
      for (const [i, s] of sending.entries()) {
        const label = `<p>Uploading ${i + 1} of ${sending.length}: ${esc(s.file.name)}</p>`;
        progress(label + bar(sent / total));
        step(`uploading file ${i + 1} of ${sending.length} (${formatBytes(s.file.size)})`);
        await sendFile(book.id, s.plan.fileId!, s.file, (f) => progress(label + bar((sent + f * s.file.size) / total)));
        sent += s.file.size;
      }
      sessionStorage.setItem(FLASH, uploadSummary(sending.map((s) => s.plan), already));
      setPref(`book.${book.id}.added`, '1');
      // Start again from what the server now has, on the book's latest day.
      location.assign(bookPath(book));
    } catch (e) {
      progress('');
      const err = e as ApiError;
      if (err instanceof ApiError && err.data.quota) {
        const { usedBytes, limitBytes, addingBytes } = err.data as { usedBytes: number; limitBytes: number; addingBytes: number };
        const said = `That's ${formatBytes(addingBytes)} of new files, but your account has ${formatBytes(Math.max(0, limitBytes - usedBytes))} left of its ${formatBytes(limitBytes)}. Delete files or old versions you don't need, or ask for more space.`;
        $('#book-flash').innerHTML = `<p class="error-text">${esc(said)}</p>${moreSpaceButton()}`;
      } else note(err.message, true);
    } finally {
      step(undefined);
      busy = false;
      document.body.classList.remove('book-busy');
    }
  }

  /**
   * Save what was drawn on the map into the book, as a new version of the
   * book's sketch file. The page stays as it is: what is on the map is what
   * was saved.
   */
  async function saveSketch(file: File): Promise<void> {
    const saved = await saveIntoBook(file);
    if (saved) {
      sketchesShown.set(saved.logicalId, saved.shown.name);
      sketchesRead.set(saved.shown.id, { features: parseSketch(await file.text()).features.length });
    }
    renderSaved();
  }

  /**
   * Save which lines run the other way into the book, as a new version of
   * its file of line directions. The map already shows them so.
   */
  async function saveDirections(file: File): Promise<void> {
    const saved = await saveIntoBook(file);
    if (saved) {
      directionsShown = saved.shown.id;
      const d = parseDirections(await file.text());
      directionsRead.set(saved.shown.id, { lines: Object.values(d.files).reduce((n, keys) => n + keys.length, 0) });
    }
    renderSaved();
  }

  /** Upload a file the page made into the book, on today's date unless told another, and read the book again. The file as it is now in the book, if it is. */
  async function saveIntoBook(file: File, on = localDay()): Promise<Entry | undefined> {
    if (!view || !(owner() || (canAdd() && file.name === BOOK_POSITIONS))) throw new Error('Only the owner of a field book can save into it.');
    const book = view.book;
    try {
      const plan = await api.planUpload(book.id, on, [{ name: file.name, size: file.size, sha256: await sha256Hex(await file.arrayBuffer()) }]);
      const fileId = plan.files[0]?.fileId;
      if (fileId != null) await sendFile(book.id, fileId, file);
    } catch (e) {
      if (e instanceof ApiError && e.data.quota) throw new Error("There isn't room left in your account's upload limit.");
      throw e;
    }
    view = await api.book(book.id);
    day = at?.day ?? latestDay() ?? localDay();
    entries = entriesOn(day);
    const saved = entries.find((x) => x.shown.name === file.name);
    if (saved) downloads.set(saved.shown.id, Promise.resolve(file));
    return saved;
  }

  function renderSaved() {
    renderDays();
    renderChanges();
    renderFiles();
    renderAdd();
    // One more file for the zip.
    renderZip();
  }

  const bar = (fraction: number) => `<div class="upload-bar"><span style="width:${Math.round(Math.min(1, fraction) * 100)}%"></span></div>`;

  function counts(plans: PlannedUpload[]): string {
    const news = plans.filter((p) => p.action === 'new');
    const versions = plans.filter((p) => p.action === 'version');
    const photos = news.filter((p) => kindOf(p.name) === 'photo').length;
    const parts = [];
    if (news.length - photos) parts.push(plural(news.length - photos, 'new file'));
    if (photos) parts.push(plural(photos, 'new photo'));
    if (versions.length) parts.push(plural(versions.length, 'new version'));
    return parts.join(', ');
  }

  const versionNotes = (plans: PlannedUpload[]) =>
    plans
      .filter((p) => p.action === 'version')
      .map((p) => `<li><strong>${esc(p.name)}</strong> is a newer version of ${p.reason === 'content' && p.of !== p.name ? `<strong>${esc(p.of ?? '')}</strong> (it has the same points)` : 'the file already here'}.</li>`)
      .join('');

  function confirmUpload(sending: { plan: PlannedUpload; file: File }[], total: number, already: number, folder: string, shrunk: number): Promise<boolean> {
    return new Promise((resolve) => {
      const plans = sending.map((s) => s.plan);
      progress(`<p><strong>From “${esc(folder)}”:</strong> ${counts(plans)}, ${formatBytes(total)} in all.${already ? ` ${plural(already, 'file')} already here ${already === 1 ? 'is' : 'are'} skipped.` : ''}</p>
        <ul class="upload-notes">${versionNotes(plans)}</ul>
        ${shrunk ? `<p class="muted">${shrunk === 1 ? 'The photo has' : 'Photos have'} been made smaller for upload, with the camera's time and position kept. The originals stay on this device.</p>` : ''}
        <div class="row"><button class="primary" data-go="1">Upload ${plural(sending.length, 'file')}</button><button data-go="">Cancel</button></div>`);
      $('#book-upload')
        .querySelectorAll<HTMLButtonElement>('button')
        .forEach((b) => b.addEventListener('click', () => resolve(!!b.dataset.go)));
    });
  }

  function uploadSummary(plans: PlannedUpload[], already: number): string {
    return `<p><strong>Added ${counts(plans)}.</strong>${already ? ` ${plural(already, 'file')} already here ${already === 1 ? 'was' : 'were'} skipped.` : ''}</p><ul class="upload-notes">${versionNotes(plans)}</ul>`;
  }

  // ---------------------------------------------------------------- the card

  /**
   * Keep the book's cards current: on the list of books, a picture of the map
   * and a line about the data; for a link to the book, its link card.
   */
  async function keepCard() {
    if (!view) return;
    const book = view.book;
    // Only when the files have changed since the last picture.
    const state = entries.map((e) => e.shown.id).join(',');
    // A summary from before the book kept where its map starts is made again once.
    const current = pref(`book.${book.id}.card`) === state && (!!book.summary?.frame || book.summary?.crs === 'Assumed coordinates');
    // The link card shows the name and what the book holds as well.
    const linkState = linkCardState(state);
    const linkCurrent = !!book.hasLinkCard && pref(`book.${book.id}.link`) === linkState;
    if (!state || (current && linkCurrent)) return;
    await new Promise<void>((resolve) => (map.loaded() ? resolve() : map.once('idle', () => resolve())));
    // Let the fit to the job finish.
    await new Promise((r) => setTimeout(r, 1500));
    await new Promise<void>((resolve) => (map.loaded() && !map.isMoving() ? resolve() : map.once('idle', () => resolve())));
    if (!current) {
      const summary = host.summary();
      // The map shows every job file switched on, so the card counts all their points.
      if (summary) await api.updateBook(book.id, { summary: { ...summary, timeZone: timeZone() } }).catch(() => {});
      // A showcase book's card may have a picture chosen for it, which stays.
      const jpeg = book.showcase?.cover && book.hasThumb ? null : await snapshot();
      if (jpeg) await sendThumbnail(book.id, jpeg).catch(() => {});
      setPref(`book.${book.id}.card`, state);
    }
    if (!linkCurrent) await keepLinkCard(linkState);
  }

  /** What the link card shows: the files on the map, the name and coordinate system, and the card's design. */
  const linkCardState = (files: string) => JSON.stringify([CARD_DESIGN, files, view?.book.name, view?.book.crs]);

  let drawingLinkCard = false;
  /**
   * The picture a link to the book shows when it's texted or posted: the
   * data on the map beside the book's name and what it holds. Drawn by a
   * second map off the screen, framed on the data, the map on the page left
   * as it is.
   */
  async function keepLinkCard(state: string) {
    if (!view || drawingLinkCard) return;
    drawingLinkCard = true;
    try {
      const book = view.book;
      const summary = host.summary();
      // Where the job's points are (all of them, in its own coordinates on a plain background); with no job, what the map was fitted to.
      const b = map.getBounds();
      const frame = summary?.frame ?? summary?.bounds ?? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
      // The map half of the card, at about the size the map has on a phone, so its labels read in a small picture.
      const ratio = 2.5;
      const picture = await pictureOfMap(map, frame as [number, number, number, number], {
        width: (CARD.width - CARD.panel) / ratio,
        height: CARD.height / ratio,
        pixelRatio: ratio,
        padding: 30,
      });
      if (!picture) return;
      const files = view.files;
      const text = bookCardText({
        name: book.name,
        points: summary?.points,
        files: new Set(files.map((f) => f.logicalId)).size,
        days: new Set(files.map((f) => f.day)).size,
        lastDay: latestDay(),
        crs: summary?.crs ?? book.summary?.crs,
      });
      const jpeg = await cardJpeg(await renderCard(text, { map: picture }));
      if (jpeg && (await sendLinkCard(book.id, jpeg))) {
        view.book.hasLinkCard = true;
        setPref(`book.${book.id}.link`, state);
      }
    } catch (e) {
      console.warn("The link card wasn't drawn", e);
    } finally {
      drawingLinkCard = false;
    }
  }

  /** The map as a small JPEG. Copied during a draw, the only time the canvas still holds the picture. */
  function snapshot(): Promise<Blob | null> {
    return new Promise((resolve) => {
      map.once('render', () => {
        try {
          const from = map.getCanvas();
          const w = 640;
          const h = 360;
          const to = document.createElement('canvas');
          to.width = w;
          to.height = h;
          // Fill the card's shape from the middle of the map.
          const scale = Math.max(w / from.width, h / from.height);
          const [sw, sh] = [w / scale, h / scale];
          to.getContext('2d')!.drawImage(from, (from.width - sw) / 2, (from.height - sh) / 2, sw, sh, 0, 0, w, h);
          to.toBlob((b) => resolve(b), 'image/jpeg', 0.8);
        } catch {
          resolve(null);
        }
      });
      map.triggerRepaint();
    });
  }

  // ---------------------------------------------------------------- events

  const entryOf = (el: Element) => entries.find((e) => e.logicalId === el.closest<HTMLElement>('[data-id]')?.dataset.id);

  /** Run a change to the book, then load the page again from what the server has. */
  async function change(run: () => Promise<unknown>, done = '') {
    try {
      await run();
      if (done) sessionStorage.setItem(FLASH, `<p>${esc(done)}</p>`);
      location.reload();
    } catch (e) {
      note((e as Error).message, true);
    }
  }

  /** Ask before a delete, in the page rather than a browser dialog. */
  function confirmIn(el: HTMLElement, question: string, yes: string, run: () => void) {
    const box = document.createElement('div');
    box.className = 'confirm';
    box.innerHTML = `<p>${esc(question)}</p><div class="row"><button class="danger" data-yes="1">${esc(yes)}</button><button>Cancel</button></div>`;
    box.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        box.remove();
        if (b.dataset.yes) run();
      }),
    );
    el.querySelector('.confirm')?.remove();
    el.append(box);
  }

  function wire() {
    $('#book-days').addEventListener('change', (e) => {
      const select = e.target as HTMLSelectElement;
      if (select.id === 'book-day' && view) location.assign(dayPath(view.book, select.value || undefined));
    });
    $('#book-days').addEventListener('click', (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>('[data-day]')?.dataset.day;
      if (d && view) location.assign(dayPath(view.book, d >= (latestDay() ?? '') ? undefined : d));
    });
    $('#book-changes').addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement | HTMLSelectElement;
      if (target.id === 'book-changes-on') setSince((target as HTMLInputElement).checked ? $<HTMLSelectElement>('#book-since').value : undefined);
      // Picking a day is asking to see the changes since it.
      else if (target.id === 'book-since') setSince(target.value);
    });
    $('#book-changes').addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-change]');
      const c = row && changes?.[Number(row.dataset.change)];
      if (!c) return;
      // On a phone the list covers the map: get it out of the way.
      if (window.matchMedia('(max-width: 700px)').matches) host.setSheet(false);
      showChange(c, true);
    });

    const filesClick = (e: Event) => {
      const target = e.target as HTMLElement;
      const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
      const entry = entryOf(target);
      if (!act || !entry || !view) return;
      const book = view.book.id;
      const row = target.closest<HTMLElement>('[data-id]')!;
      if (act === 'photo') {
        // With a key held, the picture opens in a tab of its own, as any link would.
        const click = e as MouseEvent;
        if (click.ctrlKey || click.metaKey || click.shiftKey) return;
        e.preventDefault();
        host.photoPoint(entry.shown.name)?.show(entry.logicalId);
      } else if (act === 'delete-all') {
        e.preventDefault();
        confirmIn(row, `Delete ${entry.shown.name}${entry.versions.length > 1 ? ` and all ${entry.versions.length} of its versions` : ''} from this field book? This can't be undone.`, 'Delete', () =>
          change(() => api.deleteFile(book, entry.shown.id, true), `Deleted ${entry.shown.name}.`),
        );
      } else if (act === 'delete-version') {
        const id = Number(target.closest<HTMLElement>('[data-file]')!.dataset.file);
        const v = entry.versions.find((x) => x.id === id)!;
        confirmIn(row, `Delete the version of ${v.name} from ${formatDay(v.day)}? This can't be undone.`, 'Delete version', () => change(() => api.deleteFile(book, id), 'Deleted that version.'));
      } else if (act === 'split') {
        void change(() => api.setVersionOf(book, Number(target.dataset.file), 'none'), 'Split into two files.');
      }
    };
    $('#book-files').addEventListener('click', filesClick);
    $('#book-photo-grid').addEventListener('click', filesClick);
    const filesChange = (e: Event) => {
      const target = e.target as HTMLInputElement | HTMLSelectElement;
      const entry = entryOf(target);
      if (!entry || !view) return;
      if (target.dataset.act === 'show') setShown(entry.logicalId, (target as HTMLInputElement).checked);
      else if (target.dataset.act === 'merge' && target.value) {
        const newest = entry.versions[entry.versions.length - 1];
        const other = entries.find((o) => o.logicalId === target.value);
        void change(() => api.setVersionOf(view!.book.id, newest.id, target.value), `${newest.name} is now a version of ${other?.shown.name ?? 'that file'}.`);
      }
    };
    $('#book-files').addEventListener('change', filesChange);
    $('#book-layers').addEventListener('change', filesChange);
    $<HTMLDetailsElement>('#book-photos').addEventListener('toggle', (e) => {
      if ((e.target as HTMLDetailsElement).open) fillPhotos();
    });

    // Adding files.
    $<HTMLInputElement>('#book-file-input').addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      const files = Array.from(input.files ?? []).map((file) => ({ file, path: file.name }));
      input.value = '';
      if (files.length) void addFiles(files);
    });
    const fromFolder = async (get: () => Promise<{ name: string; files: PickedFile[] } | undefined>) => {
      if (busy || !view) return;
      progress('<p>Reading the folder…</p>');
      try {
        const folder = await get();
        progress('');
        if (!folder) return;
        await renderFolderButton();
        await addFiles(folder.files, { folder: folder.name });
      } catch (e) {
        progress('');
        note((e as Error).message, true);
      }
    };
    $('#book-add-folder').addEventListener('click', () => fromFolder(() => pickFolder(view!.book.id, $<HTMLInputElement>('#book-folder-input'), keep)));
    $('#book-add-again').addEventListener('click', () =>
      fromFolder(async () => {
        const folder = await reopenFolder(view!.book.id, keep);
        if (folder) return folder;
        // The folder has gone or Android no longer lets the page in: pick it again.
        await forgetFolder(view!.book.id);
        return pickFolder(view!.book.id, $<HTMLInputElement>('#book-folder-input'), keep);
      }),
    );

    // Sharing and settings open from the top bar, like its other buttons (main.ts).
    $('#book-zip').addEventListener('click', () => void downloadAll());
    $('#book-copy').addEventListener('click', async () => {
      const link = $('#book-link');
      try {
        await navigator.clipboard.writeText(link.textContent ?? '');
        $('#book-copy').textContent = 'Copied';
      } catch {
        // No clipboard (an old browser, or a page not served over https): select it for the person to copy.
        getSelection()?.selectAllChildren(link);
      }
    });
    // The button under the QR code: the link opens Claude, and the press copies the message it needs.
    $('#book-ai-share').addEventListener('click', (e) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('[data-ai-open]');
      if (link) host.ai.assistantPressed(link.dataset.aiOpen!, false, $('#book-ai-open-note'));
      const add = (e.target as HTMLElement).closest<HTMLElement>('[data-ai-connect]');
      if (add) setupPressed(add);
      const swap = (e.target as HTMLElement).closest<HTMLElement>('[data-ai-where]');
      if (swap) wherePressed(swap);
    });
    // Where the chat opens was switched: Share's button gets the other link.
    window.addEventListener(WHERE_CHANGED, () => view && renderShareAi());
    $('#book-rename-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void rename($<HTMLInputElement>('#book-rename').value);
    });
    $('#book-name-edit').addEventListener('click', () => editName(true));
    $('#book-name').addEventListener('click', () => editName(true));
    $('#book-name-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void rename($<HTMLInputElement>('#book-name-input').value);
    });
    $('#book-name-cancel').addEventListener('click', () => editName(false));
    $('#book-name-input').addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') editName(false);
    });
    $('#book-password-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const password = $<HTMLInputElement>('#book-password').value;
      if (password) void change(() => api.updateBook(view!.book.id, { viewPassword: password }), 'Password set. Tell the crew: they need it to open this field book.');
    });
    $('#book-password-remove').addEventListener('click', () => change(() => api.updateBook(view!.book.id, { viewPassword: null }), 'Password removed. The link is all anyone needs to open this field book.'));
    $('#book-crew-uploads').addEventListener('change', async (e) => {
      const box = e.target as HTMLInputElement;
      box.disabled = true;
      try {
        view!.book = { ...view!.book, crewUploads: (await api.updateBook(view!.book.id, { crewUploads: box.checked })).book.crewUploads };
      } catch (err) {
        note((err as Error).message, true);
      }
      box.disabled = false;
      renderSettings();
    });
    $('#book-crs-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('#book-crs').value.trim();
      try {
        const crs = input ? JSON.stringify({ ...projection, input, proj4: await resolveProjection(input) }) : null;
        await change(() => api.updateBook(view!.book.id, { crs }), input ? 'Coordinate system set for this field book.' : 'Coordinate system cleared: each file uses its own.');
      } catch (err) {
        note(`Couldn't use that coordinate system: ${(err as Error).message}`, true);
      }
    });
    $('#book-delete').addEventListener('click', () =>
      confirmIn($('#book-settings'), `Delete the field book “${view!.book.name}” and every file in it? This can't be undone.`, 'Delete field book', async () => {
        try {
          await api.deleteBook(view!.book.id);
          location.assign('/');
        } catch (e) {
          note((e as Error).message, true);
        }
      }),
    );
  }
  wire();

  return {
    start,
    /** Whether the page is showing a field book rather than the plain viewer. */
    active: () => !!at,
    /** Files dropped on the page go into the book. */
    canAdd,
    /** `folder`: they all came from one dropped folder, so only a field book's kinds of file are taken. */
    addFiles: (files: PickedFile[], folder?: string) => addFiles(files, folder ? { folder } : undefined),
    /** The book's coordinate system, for a file that doesn't give its own. */
    projection: () => projection,
    /**
     * The owner applied a coordinate system to a file, or chose the units or
     * column order of a points file: the book keeps it for the rest, and for
     * everyone the book is shared with.
     */
    projectionChosen(input: string, proj4: string, points: Pick<FileProjection, 'units' | 'order'> = {}) {
      if (!view || !owner()) return;
      projection = { ...projection, ...points, input, proj4 };
      read.clear();
      $<HTMLInputElement>('#book-crs').value = input;
      // The server drops the tables of points made with the old system; this page makes them again.
      const files = view.files;
      crsSaved = api
        .updateBook(view.book.id, { crs: JSON.stringify(projection) })
        .then(() => {
          for (const f of files) f.hasPoints = false;
          tabled.clear();
        })
        .catch(() => {});
      // The other files drawn behind the open one are read with it too.
      void apply();
    },
    /** Lengths are shown in another unit: the list of what changed says how far in it. */
    unitsChanged() {
      popup?.remove();
      renderChanges();
    },
    /** The basemap style was swapped: draw the changes again. */
    styleLoaded() {
      drawChanges();
    },
    handleClick,
    /** The imagery alignment changed: the other files are read again with it, and the changes move too. */
    realign() {
      if (!at || !view) return;
      read.clear();
      void apply();
    },
    /** The open job was put somewhere else on the map (its own coordinates, or placed by hand): the changes go with it. */
    moved() {
      if (!at || !view || !since) return;
      window.clearTimeout(movedTimer);
      movedTimer = window.setTimeout(() => void apply(), 300);
    },
    /** What the page is showing of the book, for an AI working with the page. */
    info() {
      if (!at || !view) return undefined;
      const book = view.book;
      return {
        id: book.id,
        name: book.name,
        owner: owner(),
        hasPassword: book.hasPassword,
        /** The day shown, and whether that is the book as it stands now. */
        day,
        latest: showingLatest(),
        days: [...new Set(view.files.map((f) => f.day))].sort(),
        /** The earlier day the points are compared with, when changes are shown. */
        since,
        comparable: earlierDays(),
        files: entries.map((e) => ({
          name: e.shown.name,
          kind: e.shown.kind,
          size: e.shown.size,
          day: e.shown.day,
          uploaded: e.shown.createdAt,
          versions: e.versions.length,
          shown: !off.has(e.logicalId),
          open: shownSurveys.has(e.logicalId) && !off.has(e.logicalId),
          url: fileUrl(book.id, e.shown.id),
        })),
      };
    },
    /** The points that changed since the day compared with; `changes` is undefined while it is still being worked out. */
    changes: () => ({ since, changes, problem: changesProblem }),
    /** Compare with an earlier day, or stop comparing. False when that day has nothing to compare with. */
    compareWith(earlier: string | undefined): boolean {
      if (!at || !view) return false;
      if (earlier !== undefined && !earlierDays().includes(earlier)) return false;
      if (earlier !== since) setSince(earlier);
      return true;
    },
    /** Switch one of the book's files on or off by its name, as its checkbox does. False when no file has that name or it has no switch. */
    showFile(name: string, on: boolean): boolean {
      const e = entries.find((x) => x.shown.name === name) ?? entries.find((x) => x.shown.name.toLowerCase() === name.toLowerCase());
      const box = e && [...document.querySelectorAll<HTMLElement>('#book-layers [data-id]')].find((el) => el.dataset.id === e.logicalId)?.querySelector<HTMLInputElement>('input[data-act="show"]');
      if (!box) return false;
      if (box.checked !== on) box.click();
      return true;
    },
    /**
     * When a file on the map was uploaded ("Thu, Dec 19"), and which of its
     * versions it is ("2 of 3"), for the properties of what was tapped in it.
     * Undefined outside a field book or for a file it doesn't hold.
     */
    uploaded(name: string): { day: string; version?: string } | undefined {
      const e = at && view ? entries.find((x) => x.shown.name === name) : undefined;
      if (!e) return undefined;
      return { day: pickerDay(e.shown.day), ...(e.versions.length > 1 && { version: `${e.versions.indexOf(e.shown) + 1} of ${e.versions.length}` }) };
    },
    /** A photo in the book by its file name, as a job's attributes give it. */
    photo(name: string): { name: string; url: string } | undefined {
      const base = photoKey(name);
      const e = entries.find((x) => x.shown.kind === 'photo' && x.shown.name.toLowerCase() === base);
      return e && view ? { name: e.shown.name, url: fileUrl(view.book.id, e.shown.id) } : undefined;
    },
  };
}
