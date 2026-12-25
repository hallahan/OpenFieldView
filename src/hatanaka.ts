// The compact form of RINEX by Yuki Hatanaka of Japan's survey institute,
// which NOAA and most archives hand out: p1231180.26d, or ..._MO.crx. The
// header is RINEX as it is. After it each reading is written as the change
// from the epoch before, and lines of text by the letters that changed:
//
// - A number is `3&1234` where a run of readings starts: the 3 says how many
//   times differences are taken. After that come a first difference, a second,
//   and from then on thirds. Numbers are thousandths, without the point.
// - In a line of text, a space is a letter that stayed and `&` one that
//   became a space.
// - An epoch is its line (whole, after `&` or `>`, where a run starts), with
//   all its satellites on it; the receiver's clock; and a line a satellite:
//   its numbers with a space after each, then the changed flags.

export interface CompactEpoch {
  /** The epoch's line as RINEX has it, except that every satellite is on it however many there are. */
  line: string;
  sats: { name: string; values: (number | undefined)[]; flags: string }[];
}

/** A line of text from the one before it and what changed. */
function changed(before: string, change: string): string {
  let out = '';
  const n = Math.max(before.length, change.length);
  for (let i = 0; i < n; i++) {
    const c = change[i];
    out += c === undefined || c === ' ' ? (before[i] ?? ' ') : c === '&' ? ' ' : c;
  }
  return out;
}

/** A run of readings: the last reading and its differences, as many as are known so far. */
interface Run {
  most: number;
  d: number[];
}

/** The next reading of a run, or the first of a new one. */
function step(run: Run | undefined, field: string): Run | undefined {
  if (field[1] === '&') return { most: Number(field[0]), d: [Number(field.slice(2))] };
  const v = Number(field);
  if (!run || !Number.isFinite(v)) return undefined;
  const { d, most } = run;
  const n = Math.min(d.length, most);
  d[n] = v;
  for (let k = n - 1; k >= 0; k--) d[k] += d[k + 1];
  return run;
}

/**
 * The epochs of a compact file, from the line after its header on. `count`
 * tells how many readings a satellite of a system has, by its letter; the
 * satellites it has none for are passed over.
 */
export function* compactEpochs(lines: string[], from: number, v3: boolean, count: (system: string) => number): Generator<CompactEpoch> {
  const [fresh, flagAt, listAt] = v3 ? ['>', 31, 41] : ['&', 28, 32];
  let line = '';
  let before = new Map<string, { runs: (Run | undefined)[]; flags: string }>();
  let i = from;
  while (i < lines.length) {
    const change = lines[i++];
    // The end of the last line.
    if (change === '' && i >= lines.length) return;
    if (change[0] === fresh) {
      line = v3 ? change : ` ${change.slice(1)}`;
      before = new Map();
    } else if (line) line = changed(line, change);
    else continue;
    const n = Number(line.slice(flagAt + 1, flagAt + 4));
    if (!Number.isInteger(n)) {
      line = '';
      continue;
    }
    // An event, such as a new antenna: its lines are as RINEX has them.
    if (Number(line[flagAt]) > 1) {
      i += n;
      continue;
    }
    i++;
    const now: typeof before = new Map();
    const sats: CompactEpoch['sats'] = [];
    for (let k = 0; k < n && i < lines.length; k++) {
      const row = lines[i++];
      const name = line.slice(listAt + k * 3, listAt + k * 3 + 3);
      const of = count(name[0]);
      if (!of) continue;
      const was = before.get(name);
      const runs: (Run | undefined)[] = [];
      let o = 0;
      for (let j = 0; j < of; j++) {
        const end = row.indexOf(' ', o);
        const field = row.slice(o, end < 0 ? undefined : end);
        o = end < 0 ? row.length : end + 1;
        runs.push(field ? step(was?.runs[j], field) : undefined);
      }
      const flags = changed(was?.flags ?? '', row.slice(o));
      now.set(name, { runs, flags });
      sats.push({ name, values: runs.map((r) => r && r.d[0] / 1000), flags });
    }
    before = now;
    yield { line, sats };
  }
}
