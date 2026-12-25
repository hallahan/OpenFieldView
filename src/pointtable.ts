// A job's points as a plain table: what an AI assistant is given, on the map
// page and through the connector for chat apps (worker/mcp.ts), and the file
// a field book keeps beside each survey file so the connector can answer
// without reading a job format (the Worker has neither the time nor the
// browser parts for that).
//
// Nothing is imported here: the app and the Worker both use it.

/** A point: coordinates in the job's own distance unit, rounded to what a controller stores. */
export interface PointRow {
  name: string;
  code: string;
  north?: number;
  east?: number;
  elevation?: number;
  /** Where it is drawn on the map. */
  lat?: number;
  lon?: number;
  /** How it was measured: GNSS, Total station, Computed, Keyed in, Other. */
  type: string;
  deleted?: true;
  /** From the place asked about, when the points were asked for by distance. */
  distance?: number;
}

export interface PointTable {
  /** The label of the unit the northings, eastings and elevations are in: sft, ift or m. */
  unit: string;
  /** What the coordinate system is called, when known. */
  system?: string;
  /** Something whoever reads the points should know, such as elevations that are missing and why. */
  note?: string;
  /** The version of the app's readers that made it: see READER. Not said in tables made before they were numbered. */
  reader?: number;
  rows: PointRow[];
}

/**
 * Raise this when a survey file's points come out differently than before, such
 * as after a fix to a height: the owner's page then makes the older tables
 * again, so an assistant isn't told what the map no longer shows.
 */
export const READER = 2;
/** The same for GNSS logs, whose positions get better on their own. */
export const LOG_READER = 3;

/** What went wrong, in words an assistant can act on. */
export class ToolError extends Error {}

// ------------------------------------------------------------------ as a file

const MAGIC = '#openfieldview-points 1';
const COLUMNS = ['name', 'north', 'east', 'elevation', 'code', 'lat', 'lon', 'type'] as const;
/** A tab or a line break inside a name or code would break the table. */
const cell = (s: string) => s.replace(/[\t\r\n]+/g, ' ');
const numberCell = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '' : String(v));

/**
 * The table as tab-separated text: a line that says what it is, a line of
 * column names, then a line a point. Deleted points are left out.
 */
export function encodePoints(table: PointTable): string {
  const head = [MAGIC, `unit=${cell(table.unit)}`, ...(table.system ? [`system=${cell(table.system)}`] : []), ...(table.note ? [`note=${cell(table.note)}`] : []), ...(table.reader ? [`reader=${table.reader}`] : [])].join('\t');
  const lines = [head, COLUMNS.join('\t')];
  for (const r of table.rows) {
    if (r.deleted) continue;
    lines.push([cell(r.name), numberCell(r.north), numberCell(r.east), numberCell(r.elevation), cell(r.code), numberCell(r.lat), numberCell(r.lon), cell(r.type)].join('\t'));
  }
  return lines.join('\n') + '\n';
}

/**
 * Read a table written by encodePoints. Throws when the text isn't one.
 *
 * The connector reads a whole table to answer one question, in the few
 * milliseconds a Worker is allowed, so this walks the text once without
 * cutting each line into a list first.
 */
export function decodePoints(text: string): PointTable {
  const headEnd = text.indexOf('\n');
  const head = (headEnd < 0 ? text : text.slice(0, headEnd)).replace(/\r$/, '').split('\t');
  if (head[0] !== MAGIC) throw new ToolError("That isn't a table of points.");
  const meta = new Map(head.slice(1).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)] as const));
  const rows: PointRow[] = [];
  const length = text.length;
  const number = (from: number, to: number) => {
    if (to <= from) return undefined;
    const v = Number(text.slice(from, to));
    return Number.isFinite(v) ? v : undefined;
  };
  // Where each of a line's seven tabs is. A line that stops short has its last cells empty.
  const tab = [0, 0, 0, 0, 0, 0, 0];
  // The second line names the columns; the points start on the third.
  const columnsEnd = headEnd < 0 ? -1 : text.indexOf('\n', headEnd + 1);
  let pos = columnsEnd < 0 ? length : columnsEnd + 1;
  while (pos < length) {
    let next = text.indexOf('\n', pos);
    if (next < 0) next = length;
    const end = next > pos && text.charCodeAt(next - 1) === 13 ? next - 1 : next;
    if (end > pos) {
      let at = pos - 1;
      for (let i = 0; i < 7; i++) {
        if (at < end) {
          const t = text.indexOf('\t', at + 1);
          at = t < 0 || t > end ? end : t;
        }
        tab[i] = at;
      }
      const row: PointRow = { name: text.slice(pos, tab[0]), code: text.slice(tab[3] + 1, tab[4]), type: text.slice(tab[6] + 1, end) };
      const [north, east] = [number(tab[0] + 1, tab[1]), number(tab[1] + 1, tab[2])];
      if (north !== undefined && east !== undefined) {
        row.north = north;
        row.east = east;
      }
      const elevation = number(tab[2] + 1, tab[3]);
      if (elevation !== undefined) row.elevation = elevation;
      const [lat, lon] = [number(tab[4] + 1, tab[5]), number(tab[5] + 1, tab[6])];
      if (lat !== undefined && lon !== undefined) {
        row.lat = lat;
        row.lon = lon;
      }
      rows.push(row);
    }
    pos = next + 1;
  }
  return { unit: meta.get('unit') || 'm', ...(meta.get('system') ? { system: meta.get('system') } : {}), ...(meta.get('note') ? { note: meta.get('note') } : {}), ...(Number(meta.get('reader')) ? { reader: Number(meta.get('reader')) } : {}), rows };
}

// ------------------------------------------------------------------ finding

/** A code has this feature code among its words: `EP` finds `EP`, `EP1` and `EP BL`, not `EPX`. */
export function hasCodeWord(code: string, want: string): boolean {
  const w = want.trim().toLowerCase();
  if (!w) return false;
  const lower = code.toLowerCase();
  if (lower === w) return true;
  // Most points carry some other code: skip cutting those into words.
  if (!lower.includes(w)) return false;
  return lower.split(/\s+/).some((word) => word === w || (word.startsWith(w) && /^\d+$/.test(word.slice(w.length))));
}

/** The point with this name: exactly as written first, then whatever the case; a deleted point only when no live one has the name. */
export function findRow<T extends { name: string; deleted?: boolean }>(rows: T[], name: string): T | undefined {
  const wanted = name.trim();
  const lower = wanted.toLowerCase();
  const live = rows.filter((p) => !p.deleted);
  return (
    live.find((p) => p.name === wanted) ??
    live.find((p) => p.name.toLowerCase() === lower) ??
    rows.find((p) => p.name === wanted) ??
    rows.find((p) => p.name.toLowerCase() === lower)
  );
}

export interface PointQuery {
  search?: string;
  code?: string;
  type?: string;
  near?: { point?: string; north?: number; east?: number; radius?: number };
  bounds?: { min_north?: number; max_north?: number; min_east?: number; max_east?: number };
  include_deleted?: boolean;
  sort?: 'file' | 'name' | 'elevation' | 'distance';
  limit?: number;
  offset?: number;
}

export const POINTS_DEFAULT = 100;
export const POINTS_MOST = 1000;

export interface PointList {
  unit: string;
  /** How many points match, of which `points` is one page. */
  total: number;
  offset: number;
  returned: number;
  more: boolean;
  points: PointRow[];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The points that match, a page at a time. Lengths in the question are in the table's unit, like the rows. */
export function queryRows(table: PointTable, q: PointQuery): PointList {
  const rows = table.rows;
  let from: { north: number; east: number } | undefined;
  if (q.near) {
    if (q.near.point !== undefined) {
      const p = findRow(rows, String(q.near.point));
      if (!p) throw new ToolError(`There is no point named "${q.near.point}" here.`);
      if (p.north === undefined || p.east === undefined) throw new ToolError(`Point "${p.name}" has no grid coordinates to measure from.`);
      from = { north: p.north, east: p.east };
    } else if (num(q.near.north) !== undefined && num(q.near.east) !== undefined) from = { north: q.near.north!, east: q.near.east! };
    else throw new ToolError('"near" needs a point name, or a north and an east.');
  }
  const radius = num(q.near?.radius);
  const search = q.search?.trim().toLowerCase();
  const type = q.type?.trim().toLowerCase();
  const b = q.bounds;
  const found: { p: PointRow; d?: number }[] = [];
  for (const p of rows) {
    if (p.deleted && !q.include_deleted) continue;
    if (search && !p.name.toLowerCase().includes(search) && !p.code.toLowerCase().includes(search)) continue;
    if (q.code && !hasCodeWord(p.code, q.code)) continue;
    if (type && p.type.toLowerCase() !== type) continue;
    if (b) {
      if (p.north === undefined || p.east === undefined) continue;
      if ((num(b.min_north) !== undefined && p.north < b.min_north!) || (num(b.max_north) !== undefined && p.north > b.max_north!)) continue;
      if ((num(b.min_east) !== undefined && p.east < b.min_east!) || (num(b.max_east) !== undefined && p.east > b.max_east!)) continue;
    }
    let d: number | undefined;
    if (from) {
      if (p.north === undefined || p.east === undefined) continue;
      d = Math.hypot(p.north - from.north, p.east - from.east);
      if (radius !== undefined && d > radius) continue;
    }
    found.push({ p, d });
  }
  const sort = q.sort ?? (from ? 'distance' : 'file');
  if (sort === 'name') found.sort((x, y) => x.p.name.localeCompare(y.p.name, undefined, { numeric: true }));
  else if (sort === 'elevation') found.sort((x, y) => (x.p.elevation ?? Infinity) - (y.p.elevation ?? Infinity));
  else if (sort === 'distance' && from) found.sort((x, y) => x.d! - y.d!);
  const offset = Math.max(0, Math.floor(num(q.offset) ?? 0));
  const limit = Math.min(POINTS_MOST, Math.max(1, Math.floor(num(q.limit) ?? POINTS_DEFAULT)));
  const page = found.slice(offset, offset + limit);
  return {
    unit: table.unit,
    total: found.length,
    offset,
    returned: page.length,
    more: offset + page.length < found.length,
    points: page.map(({ p, d }) => (d === undefined ? p : { ...p, distance: round4(d) })),
  };
}

/** How many points carry each code, most used first. */
export function codeCounts(rows: { code: string; deleted?: boolean }[]): { code: string; points: number }[] {
  const counts = new Map<string, number>();
  for (const p of rows) if (!p.deleted) counts.set(p.code, (counts.get(p.code) ?? 0) + 1);
  return [...counts].map(([code, n]) => ({ code, points: n })).sort((a, b) => b.points - a.points || a.code.localeCompare(b.code));
}

// ------------------------------------------------------------------ measuring on the grid

export interface GridLeg {
  from: string;
  to: string;
  distance: number;
  /** Clockwise from grid north, in decimal degrees. */
  azimuth?: number;
  d_north: number;
  d_east: number;
  d_elevation?: number;
}

/**
 * Grid distances along points of a table, in the order named. The map page
 * measures ground and slope distances as well, from each point's own
 * heights; a table has only what is in it.
 */
export function gridLegs(table: PointTable, names: string[], closed: boolean): { unit: string; measured_on: 'grid'; length: number; area?: number; legs: GridLeg[] } {
  if (names.length < 2) throw new ToolError('Give at least two point names to measure between.');
  if (closed && names.length < 3) throw new ToolError('A closed shape needs at least three points.');
  const picked = names.map((name) => {
    const p = findRow(table.rows, String(name));
    if (!p) throw new ToolError(`There is no point named "${name}" here.`);
    if (p.north === undefined || p.east === undefined) throw new ToolError(`Point "${p.name}" has no grid coordinates to measure from.`);
    return p as PointRow & { north: number; east: number };
  });
  const ring = closed ? [...picked, picked[0]] : picked;
  const legs: GridLeg[] = [];
  let length = 0;
  let twice = 0;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = [ring[i - 1], ring[i]];
    const [dn, de] = [b.north - a.north, b.east - a.east];
    const d = Math.hypot(dn, de);
    length += d;
    // About the first point: grid coordinates run to millions, and their products lose the small figures.
    twice += (a.east - picked[0].east) * (b.north - picked[0].north) - (b.east - picked[0].east) * (a.north - picked[0].north);
    legs.push({
      from: a.name,
      to: b.name,
      distance: round4(d),
      ...(d ? { azimuth: Math.round((((Math.atan2(de, dn) * 180) / Math.PI + 360) % 360) * 1e6) / 1e6 } : {}),
      d_north: round4(dn),
      d_east: round4(de),
      ...(a.elevation !== undefined && b.elevation !== undefined ? { d_elevation: round4(b.elevation - a.elevation) } : {}),
    });
  }
  return { unit: table.unit, measured_on: 'grid', length: round4(length), ...(closed ? { area: Math.round(Math.abs(twice / 2) * 100) / 100 } : {}), legs };
}

// ------------------------------------------------------------------ what changed

export interface RowChange {
  point: string;
  kind: 'added' | 'removed' | 'moved' | 'recoded';
  /** How far it moved along the grid, and up, in the table's unit. */
  moved?: number;
  up?: number;
  code_was?: string;
  code_now?: string;
}

/**
 * The points of `now` set against those of `before`, matched by name. A name
 * used more than once is matched in the order the table gives them. A point
 * is the same place within `tolerance`, in the table's unit. With `heights`
 * false elevations are left out of it: for two tables that weren't made with
 * the same elevations to hand.
 */
export function diffRows(before: PointRow[], now: PointRow[], tolerance: number, heights = true): RowChange[] {
  // By name; the second point of a name gets a key of its own, and so on.
  const keyed = (rows: PointRow[]) => {
    const out = new Map<string, PointRow>();
    let again: Map<string, number> | undefined;
    for (const p of rows) {
      if (p.deleted) continue;
      if (!out.has(p.name)) {
        out.set(p.name, p);
        continue;
      }
      again ??= new Map();
      const n = again.get(p.name) ?? 1;
      again.set(p.name, n + 1);
      out.set(`${p.name}\u0000${n}`, p);
    }
    return out;
  };
  const old = keyed(before);
  const changes: RowChange[] = [];
  const placed = (p: PointRow) => p.north !== undefined && p.east !== undefined;
  keyed(now).forEach((p, key) => {
    const was = old.get(key);
    old.delete(key);
    if (!was) {
      changes.push({ point: p.name, kind: 'added' });
      return;
    }
    const horizontal = placed(was) && placed(p) ? Math.hypot(p.north! - was.north!, p.east! - was.east!) : undefined;
    const vertical = heights && was.elevation !== undefined && p.elevation !== undefined ? p.elevation - was.elevation : undefined;
    const moved =
      (horizontal !== undefined && horizontal > tolerance) ||
      (vertical !== undefined && Math.abs(vertical) > tolerance) ||
      (heights && (was.elevation === undefined) !== (p.elevation === undefined)) ||
      placed(was) !== placed(p);
    const recoded = was.code !== p.code;
    if (!moved && !recoded) return;
    changes.push({
      point: p.name,
      kind: moved ? 'moved' : 'recoded',
      ...(moved ? { moved: round4(horizontal ?? 0), ...(vertical !== undefined ? { up: round4(vertical) } : {}) } : {}),
      ...(recoded ? { code_was: was.code, code_now: p.code } : {}),
    });
  });
  for (const p of old.values()) changes.push({ point: p.name, kind: 'removed' });
  const order = { removed: 0, moved: 1, recoded: 2, added: 3 };
  return changes.sort((a, b) => order[a.kind] - order[b.kind]);
}
