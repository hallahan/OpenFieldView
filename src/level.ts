// Digital level files (.dat): the M5 format Trimble's DiNi and the Zeiss
// levels before it write, one line of 118 or 119 characters for each reading.
// A leveled line has elevations but no positions, so there is nothing of it to
// put on a map by itself: its benchmarks are matched, by name, with the points
// of the jobs it's kept with.

const USFT = 1200 / 3937;

export interface LevelPoint {
  name: string;
  /** Meters. The first point's is the one the crew keyed in. */
  elevation: number;
  given: boolean;
}
export interface LevelLine {
  /** Order of the readings at a setup, `BFFB`. */
  method: string;
  points: LevelPoint[];
  setups: number;
  /** Sums of the sight distances, meters. */
  back: number;
  fore: number;
  /** From its first point to its last. */
  rise?: number;
  /** For a line closed on a known elevation: that, and how far below it the leveling came. */
  closedOn?: number;
  misclosure?: number;
  ended: boolean;
}
export interface LevelRun {
  name: string;
  unit: 'ft' | 'm';
  lines: LevelLine[];
}

export const isLevelRun = (text: string): boolean => /^\uFEFF?\s*For\s+M5\|Adr/.test(text);

/** Meters in the file's `ft`. A level says only that: survey feet, the kind these crews' elevations are in. */
const METERS: Record<string, number> = { m: 1, ft: USFT, us: USFT };

export function readLevelRun(text: string): LevelRun {
  const run: LevelRun = { name: '', unit: 'm', lines: [] };
  let line: LevelLine | undefined;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    if (!/^\s*For\s+M5\|/.test(raw)) continue;
    const [, address, info = '', ...blocks] = raw.split('|');
    if (!address) continue;
    const note = info.slice(0, 2) === 'TO' ? info.slice(3).trim() : '';
    if (note) {
      if (/^Start-Line/i.test(note)) {
        line = { method: /Start-Line\s+(\S+)/i.exec(note)?.[1] ?? '', points: [], setups: 0, back: 0, fore: 0, ended: false };
        run.lines.push(line);
      } else if (/^End-Line/i.test(note)) {
        if (line) line.ended = true;
        line = undefined;
      } else if (!line && !run.name && !/^Cont-Line/i.test(note)) run.name = note.replace(/\.dat$/i, '');
      continue;
    }
    if (!line || !/^KD/.test(info)) continue;
    const name = info.slice(3, 12).trim() || info.slice(3).trim().split(/\s+/)[0] || '';
    const values = new Map<string, number>();
    for (const b of blocks) {
      const m = /^(\S+)\s+(-?[\d.]+)\s*(\S*)/.exec(b.trim());
      if (!m) continue;
      if (m[3] === 'ft') run.unit = 'ft';
      values.set(m[1], Number(m[2]) * (METERS[m[3]] ?? 1));
    }
    const z = values.get('Z');
    if (/^KD2/.test(info)) {
      line.back = values.get('Db') ?? line.back;
      line.fore = values.get('Df') ?? line.fore;
      const setups = Number(info.slice(12, 27).trim().split(/\s+/)[0]);
      if (Number.isFinite(setups) && setups > 0) line.setups = setups;
      if (z !== undefined && name && line.points.at(-1)?.name !== name) line.points.push({ name, elevation: z, given: false });
      continue;
    }
    if (values.has('Sh')) {
      // The line's result. Any elevation with it is the one it was closed on, not one that was leveled.
      line.rise = values.get('Sh');
      if (values.has('dz')) [line.misclosure, line.closedOn] = [values.get('dz'), z];
      continue;
    }
    if (z !== undefined && name) {
      const known = line.points.findIndex((p) => p.name === name);
      const point = { name, elevation: z, given: !line.points.length };
      // A point read twice in a line keeps the later elevation; one that closes the line keeps both.
      if (known > 0) line.points[known] = point;
      else line.points.push(point);
    }
  }
  run.lines = run.lines.filter((l) => l.points.length > 1);
  if (!run.lines.length) throw new Error('This level file has no leveled line with elevations in it.');
  return run;
}

export interface LevelCheck {
  name: string;
  /** Meters. */
  leveled: number;
  given: boolean;
  /** The same point's elevation in the job, and the job's less the level's. */
  job?: number;
  difference?: number;
}

/** A run in words: each line with how it closed, and how its elevations sit beside those of the points of the same names. */
export function levelSummary(run: LevelRun, points: Parameters<typeof levelChecks>[1], unit: { meters: number; label: string }): { lines: string[]; checks: string } {
  const say = (m: number, places = 3) => `${(m / unit.meters).toFixed(places)} ${unit.label}`;
  const signed = (m: number) => `${Number((m / unit.meters).toFixed(3)) === 0 ? '' : m < 0 ? '−' : '+'}${say(Math.abs(m))}`;
  const lines = run.lines
    .filter((l) => l.points.length > 1)
    .map((l) => {
      const [from, to] = [l.points[0], l.points[l.points.length - 1]];
      const far = l.back + l.fore;
      const how = [l.setups ? `${l.setups} ${l.setups === 1 ? 'setup' : 'setups'}` : '', far ? `${say(far, 0)} of sights` : ''].filter(Boolean).join(', ');
      const closed = l.misclosure !== undefined ? `, closing ${say(Math.abs(l.misclosure))} ${l.misclosure === 0 ? 'off' : 'out'} on ${say(l.closedOn ?? to.elevation)}` : '';
      return `${from.name} (${say(from.elevation)}) to ${to.name} (${say(to.elevation)})${how ? `, ${how}` : ''}${closed}.`;
    });
  const found = levelChecks(run, points).filter((c) => c.difference !== undefined);
  let checks = '';
  if (found.length) {
    checks = `Beside the points of the same names: ${found.slice(0, 12).map((c) => `${c.name} ${signed(c.difference!)}`).join(', ')}${found.length > 12 ? `, and ${found.length - 12} more` : ''}. A plus is higher than it was leveled.`;
    // A run that started from another value of its benchmark is off by the same amount all along.
    const usual = [...found].sort((a, b) => a.difference! - b.difference!)[found.length >> 1].difference!;
    const off = (c: LevelCheck) => Math.abs(c.difference! - usual);
    const out = found.filter((c) => off(c) > 0.03);
    const rest = found.filter((c) => off(c) <= 0.03);
    if (rest.length > 2 && Math.abs(usual) > 0.0015)
      checks += ` Less the usual ${signed(usual)}, ${out.length ? `all but ${out.map((c) => c.name).join(', ')}` : 'they'} agree within ${say(Math.max(...rest.map(off)))}.`;
  }
  return { lines, checks };
}

const key = (name: string) => name.trim().toUpperCase().replace(/[\s_-]+/g, '');

/** The run's points beside the job's of the same names, in the order they were leveled. Turning points the job doesn't have are left out. */
export function levelChecks(run: LevelRun, points: { name: string; deleted?: boolean; coords: { elevation?: number } }[]): LevelCheck[] {
  const known = new Map<string, number>();
  for (const p of points) if (!p.deleted && p.coords.elevation !== undefined && !known.has(key(p.name))) known.set(key(p.name), p.coords.elevation);
  const out = new Map<string, LevelCheck>();
  for (const l of run.lines) {
    for (const p of l.points) {
      const job = known.get(key(p.name));
      const turning = /^(TP|T)?\d*$/i.test(p.name);
      if (job === undefined && turning) continue;
      out.set(key(p.name), { name: p.name, leveled: p.elevation, given: p.given, ...(job === undefined ? {} : { job, difference: job - p.elevation }) });
    }
  }
  return [...out.values()];
}
