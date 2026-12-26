// The people on the ground: given what is really there, a crew walks it
// and measures it the way crews do. They walk a line from the nearer end,
// pick up the sign and the inlet as they pass, move the instrument when
// they can't see, check into control, and now and then get one wrong.

import { FT, dist, type Grid, type Grid3 } from './geo.ts';
import { DR, type Attrs, type Job, type RtkOptions, type StoredPoint, type Target } from './job.ts';
import { along, lengthOf, project, shotStations, stationsOf, type Line } from './poly.ts';
import type { Rng } from './rng.ts';

export interface LineWork {
  /** The library code, without a string number: TC. */
  code: string;
  /** Where the feature really runs. */
  line: Line;
  /** Its elevation at a place on it, or a height above the ground there. */
  z?: (p: Grid, s: number) => number;
  dz?: number;
  /** Typical distance between shots, meters. */
  spacing?: number;
  /** How far to the side the rod lands from the true line, one sigma, meters. */
  fuzz?: number;
  attrs?: Attrs;
  /** Ends by joining back to its first shot. */
  closed?: boolean;
  /** Shots only at the line's own points (building corners, fence angles). */
  corners?: boolean;
  /** Bend that gets a shot of its own, degrees. */
  bend?: number;
  sky?: number;
  note?: string;
  /** Measured without a prism. */
  reflectorless?: boolean;
  /** How near an end of an earlier line of the same code has to be for this line to join to it, meters: a crest or a wall measured in two walks. */
  meets?: number;
  /** Extra codes on the first shot: a rectangle from three shots. */
  first?: string;
}

export interface PointWork {
  code: string;
  pos: Grid;
  z?: number;
  dz?: number;
  attrs?: Attrs;
  fuzz?: number;
  sky?: number;
  note?: string;
  reflectorless?: boolean;
  /** Seconds spent here beyond a plain shot: opening a lid, measuring a pipe. */
  linger?: number;
  kind?: RtkOptions['kind'];
  /** A point name to use instead of the next number. */
  name?: string;
}

export interface CrewOptions {
  job: Job;
  /** Ground elevation at a position. */
  ground: (p: Grid) => number;
  mode: 'rtk' | 'ts';
  /** The first point number this crew uses. */
  next: number;
  rng: Rng;
  /** Where the marks really are, by point name: what the job has for them is never quite it. */
  marks: Map<string, Grid3>;
  /** Control the instrument can be set on. */
  control?: string[];
  /** The rod the prism is on. */
  rod?: Target;
  /** The prism on the backsight tripod. */
  backsightTarget?: Target;
  /** How far the instrument is used, meters. */
  reach?: number;
  /** How much sky is blocked at a position, 0 to 1. */
  sky?: (p: Grid) => number;
  /** Walking speed with gear, meters a second. */
  walk?: number;
  /** Seconds to plumb the rod, measure and code a shot, least and most: a careful crew takes longer. */
  settle?: [number, number];
  /** One shot in this many is stored wrong and shot again. */
  blunder?: number;
  /** Whether the crew ends a line with a code, or just starts the next. */
  endCodes?: boolean;
  /** Set false to leave out the check shot on a third control point after a setup. */
  checkSetups?: boolean;
  /** Whether an instrument on a mark can see a prism at a place: a setup is only used for what it sees. */
  sees?: (station: Grid3, to: Grid3) => boolean;
}

interface Run {
  work: LineWork;
  shots: { p: Grid; s: number }[];
  /** Which line this is a part of, and its place in it. */
  lineId: number;
  part: number;
  parts: number;
  station?: string;
}

/** A length typed in feet on the controller, in meters. */
export const ft = (feet: number) => feet * FT;

export class Crew {
  readonly job: Job;
  readonly rng: Rng;
  private o: CrewOptions;
  private next: number;
  /** Where the rod is now. */
  private at?: Grid;
  private station?: string;
  private rod: Target;
  /** String numbers in use, by code. */
  private open = new Map<string, Set<number>>();
  /** The part of each line measured last: its string number, and which end the rod stopped at. */
  private strings = new Map<number, { number: number; part: number; atEnd: 'first' | 'last' }>();
  /** The shots at the two ends of every part measured so far, for the part beside it to join to: by line, then part. */
  private partEnds = new Map<number, Map<number, { first: string; last: string }>>();
  /** Ends of whole lines that nothing has been joined to yet, by code. */
  private looseEnds: { code: string; name: string; at: Grid; from: Grid }[] = [];
  /** Every string number a line has used, to free when it is done. */
  private numbers = new Map<number, number[]>();
  /** Kinds of line whose attributes have been filled in once already. */
  private described = new Set<LineWork>();
  private lineIds = 0;
  /** Every shot taken, for a scene to look back on. */
  readonly taken: StoredPoint[] = [];

  constructor(o: CrewOptions) {
    this.o = o;
    this.job = o.job;
    this.rng = o.rng;
    this.next = o.next;
    this.rod = o.rod ?? { name: 'Target 1', prism: 'VXSSeriesMultiTrack', constant: 0.01, height: ft(6.562) };
  }

  /** The next point name. */
  name(): string {
    return String(this.next++);
  }
  get nextNumber(): number {
    return this.next;
  }
  set nextNumber(n: number) {
    this.next = n;
  }
  /** Stand somewhere without measuring: where the truck is parked. */
  standAt(p: Grid): this {
    this.at = p;
    return this;
  }
  get position(): Grid | undefined {
    return this.at;
  }

  private z(w: { z?: number | ((p: Grid, s: number) => number); dz?: number }, p: Grid, s = 0): number {
    if (typeof w.z === 'number') return w.z;
    if (w.z) return w.z(p, s);
    return this.o.ground(p) + (w.dz ?? 0);
  }

  /** Time to get the rod to a place and steady. */
  private travel(to: Grid, settle: [number, number]) {
    const d = this.at ? dist(this.at, to) : 0;
    const walk = d / (this.o.walk ?? 1.15);
    // A long walk is rarely straight, and never without stopping.
    this.job.wait(walk * (d > 60 ? this.rng.uniform(1.15, 1.6) : 1) + this.rng.uniform(settle[0], settle[1]));
    this.at = to;
  }

  // ---------------------------------------------------------------- instrument

  /** Set the instrument on a control point, sighting another. */
  setup(station: string, backsight?: string): this {
    const job = this.job;
    const marks = this.o.marks;
    const here = job.points.get(station);
    if (!here) throw new Error(`No control point ${station} in the job`);
    const sees = (c: string) => !this.o.sees || this.o.sees(marks.get(station) ?? here, marks.get(c) ?? job.points.get(c)!);
    const others = (this.o.control ?? [])
      .filter((c) => c !== station && job.points.has(c))
      .map((c) => ({ c, d: dist(here, job.points.get(c)!) }))
      .filter((x) => x.d > 15 && x.d < 400 && sees(x.c));
    // A long backsight holds the direction better; one too long is hard to see.
    const bs = backsight ?? [...others].sort((a, b) => Math.abs(a.d - 140) - Math.abs(b.d - 140))[0]?.c;
    if (!bs) throw new Error(`No backsight for a setup on ${station}`);
    // Break down, carry, set up, level, measure up.
    job.wait(this.station ? this.rng.uniform(420, 900) + dist(job.points.get(this.station)!, here) / 0.9 : this.rng.uniform(300, 600));
    const hi = ft(Number(this.rng.uniform(4.6, 5.6).toFixed(this.rng.chance(0.7) ? 2 : 3)));
    const target = this.o.backsightTarget ?? { name: 'Target 2', prism: 'SSeriesTraversePrism' as const, constant: -0.035, height: ft(Number(this.rng.uniform(4.9, 5.8).toFixed(2))) };
    job.stationSetup({ station, hi, backsight: bs, target, truth: { station: marks.get(station), backsight: marks.get(bs) } });
    this.station = station;
    job.wait(this.rng.uniform(20, 60));
    // Most setups are proven on a third point before any work is trusted to them.
    const third = others.filter((x) => x.c !== bs && x.d < 230).sort((a, b) => a.d - b.d)[0];
    if (third && this.o.checkSetups !== false && this.rng.chance(0.85)) this.check(third.c);
    return this;
  }

  /** Set the instrument up where the work is best seen, and find where that is from known points. */
  resect(station: string, at: Grid3, from: string[], o: { code?: string; sets?: number; note?: string } = {}): StoredPoint {
    const job = this.job;
    job.wait(this.station ? this.rng.uniform(420, 900) : this.rng.uniform(300, 600));
    const hi = ft(Number(this.rng.uniform(4.6, 5.6).toFixed(2)));
    const to = from.map((name, i) => ({ name, truth: this.o.marks.get(name), target: { name: `Target ${i + 2}`, prism: 'SSeriesTraversePrism' as const, constant: -0.035, height: ft(Number(this.rng.uniform(4.9, 5.8).toFixed(2))) } }));
    const placed = job.resection({ station, at, hi, to, ...o });
    this.o.marks.set(station, at);
    this.station = station;
    return placed;
  }

  /** The control point the instrument should be on to measure a place. */
  private stationFor(p: Grid): string {
    const job = this.job;
    const control = (this.o.control ?? []).filter((c) => job.points.has(c));
    if (!control.length) throw new Error('The crew has no control to set up on');
    const reach = this.o.reach ?? 160;
    const byDistance = control.map((c) => ({ c, d: dist(job.points.get(c)!, p) })).sort((a, b) => a.d - b.d);
    if (this.o.sees) {
      const to = { ...p, z: this.o.ground(p) };
      const seen = byDistance.find((x) => x.d <= reach && x.d > 1.5 && this.o.sees!(this.o.marks.get(x.c) ?? job.points.get(x.c)!, to));
      if (seen) return seen.c;
    }
    return (byDistance.find((x) => x.d > 1.5) ?? byDistance[0]).c;
  }

  // ---------------------------------------------------------------- one shot

  /** Measure one thing where it really is. */
  shot(code: string, truth: Grid3, o: { attrs?: Attrs; note?: string; sky?: number; kind?: RtkOptions['kind']; epochs?: number; reflectorless?: boolean; name?: string; linger?: number; design?: RtkOptions['design']; classification?: string; rough?: number; measured?: Grid3; quick?: boolean; attrsOf?: (measured: Grid3) => Attrs } = {}): StoredPoint {
    const job = this.job;
    const rng = this.rng;
    const rtk = this.o.mode === 'rtk';
    this.travel(truth, rtk ? (o.kind === 'observed' ? [200, 240] : [9, 22]) : o.reflectorless ? [5, 12] : (this.o.settle ?? [6, 15]));
    if (o.attrs && Object.keys(o.attrs).length && !o.quick) job.wait(rng.uniform(6, 14) * Object.keys(o.attrs).length);
    if (o.linger) job.wait(o.linger * rng.uniform(0.7, 1.4));
    // Now and then something stops the work: a phone, a truck, a question.
    if (rng.chance(0.012)) job.wait(rng.uniform(120, 700));
    const sky = o.sky ?? this.o.sky?.(truth) ?? 0;
    const blunder = !o.design && o.kind !== 'observed' && rng.chance(this.o.blunder ?? 0.004);
    const take = (name: string, deleted: boolean, at: Grid3) => {
      if (rtk) {
        if (sky > 0.55 && rng.chance(0.25)) job.lostInit(rng.uniform(15, 90));
        return job.rtk({ name, code, pos: at, attrs: o.attrs, note: o.note, sky, kind: o.kind, epochs: o.epochs, design: o.design, classification: o.classification, deleted, measured: deleted ? undefined : o.measured });
      }
      return job.ts({ name, code, pos: at, attrs: o.attrs, attrsOf: o.attrsOf, note: o.note, target: o.reflectorless ? DR : this.rod, design: o.design, classification: o.classification, deleted, rough: o.rough });
    };
    const name = o.name ?? this.name();
    if (blunder) {
      // Stored while the rod was still moving, or on the wrong spot: deleted and shot again under the next number.
      const off = { n: truth.n + rng.normal(0, 0.25), e: truth.e + rng.normal(0, 0.25), z: truth.z + rng.normal(0, 0.08) };
      take(name, true, off);
      job.wait(rng.uniform(15, 40));
      const again = take(o.name ?? this.name(), false, truth);
      this.taken.push(again);
      return again;
    }
    const p = take(name, false, truth);
    this.taken.push(p);
    return p;
  }

  /** A check shot on a control point: stored as a check, the control keeps its coordinates. */
  check(name: string): StoredPoint {
    const mark = this.o.marks.get(name);
    const known = this.job.points.get(name);
    if (!mark || !known) throw new Error(`No control point ${name} to check`);
    this.travel(mark, [20, 45]);
    if (this.o.mode === 'rtk') return this.job.rtk({ name, code: known.code, pos: mark, kind: 'check' });
    return this.job.ts({ name, code: known.code, pos: mark, target: this.rod, classification: 'Check' });
  }

  // ---------------------------------------------------------------- lines

  private stringNumber(code: string): number {
    const used = this.open.get(code) ?? new Set<number>();
    this.open.set(code, used);
    let n = 1;
    while (used.has(n)) n++;
    used.add(n);
    return n;
  }

  private runsOf(work: LineWork): Run[] {
    const line = work.line;
    const st = stationsOf(line);
    const stations = work.corners
      ? st
      : shotStations(line, { spacing: work.spacing ?? 8, bend: work.bend, rng: this.rng });
    const fuzz = work.fuzz ?? 0.02;
    const shots = stations.map((s, i) => {
      const a = along(line, s);
      // The rod is put a little off the line, and a little along it.
      const off = this.rng.normal(0, fuzz);
      const slip = work.corners || i === 0 || i === stations.length - 1 ? this.rng.normal(0, fuzz) : this.rng.normal(0, 0.15);
      return { p: { n: a.p.n + slip * Math.cos((a.az * Math.PI) / 180) - off * Math.sin((a.az * Math.PI) / 180), e: a.p.e + slip * Math.sin((a.az * Math.PI) / 180) + off * Math.cos((a.az * Math.PI) / 180) }, s };
    });
    const lineId = this.lineIds++;
    if (this.o.mode === 'rtk' || work.closed) return [{ work, shots, lineId, part: 0, parts: 1, station: this.o.mode === 'ts' ? this.stationFor(centerOf(shots.map((x) => x.p))) : undefined }];
    // With an instrument a long line is measured in parts, each from the setup that sees it.
    const runs: Run[] = [];
    for (const shot of shots) {
      const station = this.stationFor(shot.p);
      const last = runs[runs.length - 1];
      if (last && last.station === station) last.shots.push(shot);
      else runs.push({ work, shots: [shot], lineId, part: runs.length, parts: 0, station });
    }
    // A part of one or two shots at a line's end joins its neighbor: nobody moves the instrument for that.
    for (let i = runs.length - 1; i >= 0 && runs.length > 1; i--) {
      if (runs[i].shots.length > 2) continue;
      const into = i > 0 ? runs[i - 1] : runs[i + 1];
      if (i > 0) into.shots.push(...runs[i].shots);
      else into.shots.unshift(...runs[i].shots);
      runs.splice(i, 1);
    }
    runs.forEach((r, i) => {
      r.part = i;
      r.parts = runs.length;
    });
    return runs;
  }

  /**
   * Whether a part of a line goes on from the part beside it: only when that
   * part was the last one measured, and the rod starts where it stopped.
   * Otherwise the part is a line of its own, with the next free number, and
   * its shot next to a part already measured is coded to join to it (JP and
   * the point's name), so the line has no gap where the instrument moved.
   */
  private continues(run: Run, reversed: boolean): boolean {
    const prev = this.strings.get(run.lineId);
    if (!prev) return false;
    return (run.part === prev.part + 1 && prev.atEnd === 'last' && !reversed) || (run.part === prev.part - 1 && prev.atEnd === 'first' && reversed);
  }

  /** Measure a part of a line, in pieces when single things beside it are picked up on the way. */
  private shootRun(run: Run, reversed: boolean, pieces?: { shots: Run['shots']; then?: PointWork }[], shootPoint?: (p: PointWork) => void, lineDone = true) {
    const { work } = run;
    const goesOn = this.continues(run, reversed);
    const number = goesOn ? this.strings.get(run.lineId)!.number : this.stringNumber(work.code);
    if (!goesOn) this.numbers.set(run.lineId, [...(this.numbers.get(run.lineId) ?? []), number]);
    const code = `${work.code}${number}`;
    const all = pieces ?? [{ shots: reversed ? [...run.shots].reverse() : run.shots }];
    const total = all.reduce((n, x) => n + x.shots.length, 0);
    const beside = this.partEnds.get(run.lineId);
    const [before, after] = [beside?.get(run.part - 1)?.last, beside?.get(run.part + 1)?.first];
    const joins = reversed ? { start: after, end: before } : { start: before, end: after };
    const order = all.flatMap((x) => x.shots);
    // Where this part has one of the two ends of the whole line.
    const outer = { start: reversed ? run.part === run.parts - 1 : run.part === 0, end: reversed ? run.part === 0 : run.part === run.parts - 1 };
    /** Whether going from a to b to c carries on ahead, with no more than an ordinary bend. */
    const ahead = (a: Grid, b: Grid, c: Grid) => (b.n - a.n) * (c.n - b.n) + (b.e - a.e) * (c.e - b.e) > 0.35 * dist(a, b) * dist(b, c);
    const near = (at: Grid, from: Grid) => {
      const found = this.looseEnds
        // Across more than a step, only a line that carries on where this one stops: two banks side by side stay two.
        .filter((x) => x.code === work.code && dist(x.at, at) <= work.meets! && (dist(x.at, at) < 1.5 || (ahead(from, at, x.at) && ahead(at, x.at, x.from)))).sort((a, b) => dist(a.at, at) - dist(b.at, at))[0];
      if (found) this.looseEnds.splice(this.looseEnds.indexOf(found), 1);
      return found?.name;
    };
    const last = order.length - 1;
    const ends = { start: [order[0].p, order[Math.min(1, last)].p], end: [order[last].p, order[Math.max(0, last - 1)].p] } as const;
    const met = { start: false, end: false };
    if (work.meets && !work.closed) {
      for (const k of ['start', 'end'] as const) {
        if (!outer[k]) continue;
        const name = near(...ends[k]);
        if (name) [joins[k], met[k]] = [name, true];
      }
    }
    const names: string[] = [];
    let i = 0;
    for (const piece of all) {
      for (const shot of piece.shots) {
        const first = i === 0 && !goesOn;
        const done = i === total - 1 && lineDone;
        let full = code;
        if (first) full += ` BL${work.first ? ` ${work.first}` : ''}`;
        if (first && joins.start) full += ` JP ${joins.start}`;
        if (i === total - 1 && joins.end) full += ` JP ${joins.end}`;
        if (done && work.closed) full += ' CL';
        else if (done && this.o.endCodes && !first) full += ' EL';
        const truth = { ...shot.p, z: this.z(work, shot.p, shot.s) };
        // The controller keeps the last attributes of a code: every shot of a line has them, and only the first line of a kind takes time to fill in.
        const p = this.shot(full, truth, { attrs: work.attrs, quick: !first || this.described.has(work), note: first && !this.described.has(work) ? work.note : undefined, sky: work.sky, reflectorless: work.reflectorless });
        names.push(p.name);
        if (first) this.described.add(work);
        i++;
      }
      if (piece.then) shootPoint?.(piece.then);
    }
    this.strings.set(run.lineId, { number, part: run.part, atEnd: reversed ? 'first' : 'last' });
    if (work.meets && !work.closed) {
      if (outer.start && !met.start) this.looseEnds.push({ code: work.code, name: names[0], at: ends.start[0], from: ends.start[1] });
      if (outer.end && !met.end) this.looseEnds.push({ code: work.code, name: names[names.length - 1], at: ends.end[0], from: ends.end[1] });
    }
    if (run.parts > 1 && names.length) {
      const ends = reversed ? { first: names[names.length - 1], last: names[0] } : { first: names[0], last: names[names.length - 1] };
      this.partEnds.set(run.lineId, new Map([...(beside ?? []), [run.part, ends]]));
    }
  }

  private finishLine(run: Run) {
    for (const n of this.numbers.get(run.lineId) ?? []) this.open.get(run.work.code)?.delete(n);
    this.numbers.delete(run.lineId);
    this.strings.delete(run.lineId);
  }

  /** Walk one line and measure it. */
  line(work: LineWork): this {
    this.survey([work], []);
    return this;
  }

  /**
   * Measure a set of lines and single things the way a crew covers ground:
   * always the nearest thing next, a line walked end to end, and whatever
   * stands beside the line picked up on the way past. With an instrument,
   * everything a setup sees is measured before it is moved, and it is moved
   * to the next setup along, not back and forth.
   */
  survey(lines: LineWork[], points: PointWork[] = [], o: { pickUp?: number } = {}): this {
    const rng = this.rng;
    const job = this.job;
    const ts = this.o.mode === 'ts';
    const runs = lines.filter((l) => l.line.length > 1 && lengthOf(l.line) > 0.2).flatMap((l) => this.runsOf(l));
    const todo = new Set(runs);
    const left = new Set(points);
    const partsLeft = new Map<number, number>();
    for (const r of runs) partsLeft.set(r.lineId, (partsLeft.get(r.lineId) ?? 0) + 1);
    const stationOfPoint = new Map<PointWork, string>();
    if (ts) for (const p of points) stationOfPoint.set(p, this.stationFor(p.pos));
    if (!this.at) this.at = runs[0]?.shots[0].p ?? points[0]?.pos;
    const pickUp = o.pickUp ?? 5;

    const shootPoint = (p: PointWork) => {
      left.delete(p);
      const fuzz = p.fuzz ?? 0.015;
      const pos = { n: p.pos.n + rng.normal(0, fuzz), e: p.pos.e + rng.normal(0, fuzz) };
      this.shot(p.code, { ...pos, z: this.z(p, pos) }, { attrs: p.attrs, note: p.note, sky: p.sky, reflectorless: p.reflectorless, linger: p.linger, kind: p.kind, name: p.name });
    };

    while (todo.size || left.size) {
      const here = this.at!;
      const inSetup = (station?: string) => !ts || station === this.station;
      const runsNow = [...todo].filter((r) => inSetup(r.station));
      const pointsNow = [...left].filter((p) => inSetup(stationOfPoint.get(p)));
      if (ts && !runsNow.length && !pointsNow.length) {
        // On to the nearest setup that still has work.
        const stations = new Set<string>([...[...todo].map((r) => r.station!), ...[...left].map((p) => stationOfPoint.get(p)!)]);
        const from = this.station ? job.points.get(this.station)! : here;
        const pick = [...stations].map((c) => ({ c, d: dist(from, job.points.get(c)!) })).sort((x, y) => x.d - y.d)[0];
        if (!pick) break;
        this.setup(pick.c);
        continue;
      }
      // The nearest end of a line, or the nearest single thing.
      let best: { d: number; run?: Run; reversed?: boolean; point?: PointWork } = { d: Infinity };
      for (const r of runsNow) {
        const [a, b] = [r.shots[0].p, r.shots[r.shots.length - 1].p];
        // A part that can go on from the one before it is started at the end they share.
        const prev = this.strings.get(r.lineId);
        const forwardOnly = !!prev && r.part === prev.part + 1 && prev.atEnd === 'last';
        const reverseOnly = !!prev && r.part === prev.part - 1 && prev.atEnd === 'first';
        const da = reverseOnly ? Infinity : dist(here, a);
        const db = forwardOnly || r.work.closed ? Infinity : dist(here, b);
        if (da < best.d) best = { d: da, run: r, reversed: false };
        if (db < best.d) best = { d: db, run: r, reversed: true };
      }
      for (const p of pointsNow) {
        const d = dist(here, p.pos) * 1.15;
        if (d < best.d) best = { d, point: p };
      }
      if (best.point) {
        shootPoint(best.point);
        continue;
      }
      const run = best.run!;
      todo.delete(run);
      const remaining = (partsLeft.get(run.lineId) ?? 1) - 1;
      partsLeft.set(run.lineId, remaining);
      // Things beside the line are picked up at the place along it nearest them.
      const beside = pointsNow
        .map((p) => ({ p, at: project(run.shots.map((s) => s.p), p.pos) }))
        .filter((x) => Math.abs(x.at.o) <= pickUp)
        .sort((x, y) => (best.reversed ? y.at.s - x.at.s : x.at.s - y.at.s));
      if (!beside.length) this.shootRun(run, !!best.reversed, undefined, undefined, remaining <= 0);
      else {
        // Cut the walk at each thing beside it.
        const shots = best.reversed ? [...run.shots].reverse() : run.shots;
        const st = stationsOf(run.shots.map((s) => s.p));
        const stOf = (i: number) => (best.reversed ? st[run.shots.length - 1 - i] : st[i]);
        let from = 0;
        const pieces: { shots: typeof shots; then?: PointWork }[] = [];
        for (const x of beside) {
          let to = from;
          while (to < shots.length && (best.reversed ? stOf(to) >= x.at.s : stOf(to) <= x.at.s)) to++;
          pieces.push({ shots: shots.slice(from, to), then: x.p });
          from = to;
        }
        pieces.push({ shots: shots.slice(from) });
        this.shootRun(run, !!best.reversed, pieces, shootPoint, remaining <= 0);
      }
      if (remaining <= 0) this.finishLine(run);
    }
    return this;
  }

  /**
   * Ground shots over an area: the rodman goes back and forth across it,
   * a shot every so often and one wherever the ground breaks.
   */
  ground(o: { inside: (p: Grid) => boolean; box: { n0: number; n1: number; e0: number; e1: number }; spacing: number; code?: string; az?: number; skip?: (p: Grid) => boolean; sky?: number }): this {
    const rng = this.rng;
    const az = ((o.az ?? 0) * Math.PI) / 180;
    const c = { n: (o.box.n0 + o.box.n1) / 2, e: (o.box.e0 + o.box.e1) / 2 };
    const half = Math.hypot(o.box.n1 - o.box.n0, o.box.e1 - o.box.e0) / 2;
    const rows: Grid[][] = [];
    for (let across = -half; across <= half; across += o.spacing) {
      const row: Grid[] = [];
      for (let ahead = -half; ahead <= half; ahead += o.spacing) {
        const j = { a: ahead + rng.normal(0, o.spacing * 0.18), x: across + rng.normal(0, o.spacing * 0.18) };
        const p = { n: c.n + j.a * Math.cos(az) - j.x * Math.sin(az), e: c.e + j.a * Math.sin(az) + j.x * Math.cos(az) };
        if (p.n < o.box.n0 || p.n > o.box.n1 || p.e < o.box.e0 || p.e > o.box.e1) continue;
        if (!o.inside(p) || o.skip?.(p)) continue;
        row.push(p);
      }
      if (row.length) rows.push(rows.length % 2 ? row.reverse() : row);
    }
    const pts = rows.flat();
    if (this.o.mode === 'ts') {
      // Each setup takes the ground nearest it.
      const by = new Map<string, Grid[]>();
      for (const p of pts) {
        const s = this.stationFor(p);
        by.set(s, [...(by.get(s) ?? []), p]);
      }
      const order = [...by.keys()].sort((a, b) => (a === this.station ? -1 : b === this.station ? 1 : 0));
      for (const s of order) {
        if (this.station !== s) this.setup(s);
        for (const p of by.get(s)!) this.shot(o.code ?? 'GND', { ...p, z: this.o.ground(p) }, { sky: o.sky });
      }
    } else for (const p of pts) this.shot(o.code ?? 'GND', { ...p, z: this.o.ground(p) }, { sky: o.sky });
    return this;
  }
}

function centerOf(pts: Grid[]): Grid {
  return { n: pts.reduce((s, p) => s + p.n, 0) / pts.length, e: pts.reduce((s, p) => s + p.e, 0) / pts.length };
}
