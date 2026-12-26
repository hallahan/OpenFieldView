// A digital level's file for a leveled line, in the M5 format a Trimble DiNi
// writes: two readings back and two forward at each setup (BFFB), elevations
// carried from a benchmark through each mark and back to it.

import { FT, dist, type Grid } from './geo.ts';
import type { Rng } from './rng.ts';

export interface LevelStop {
  name: string;
  at: Grid;
  /** Where the top of the mark really is, meters. */
  z: number;
  /** Not a mark: a turning point where the route bends. The level names it itself. */
  turn?: boolean;
}

export interface LevelOptions {
  /** The file's name, as the level keeps it. */
  name: string;
  /** The marks in the order they are leveled. The first is the benchmark. The line closes back on it. */
  stops: LevelStop[];
  /** The benchmark's elevation as keyed in, meters. */
  given: number;
  rng: Rng;
  /** The longest sight the crew takes, meters. */
  sight?: number;
}

export interface LevelResult {
  text: string;
  /** The elevation leveled for each mark, meters. */
  leveled: Map<string, number>;
  misclosure: number;
  setups: number;
  /** Back and fore sights added up, meters. */
  length: number;
}

export function levelRun(o: LevelOptions): LevelResult {
  const { rng } = o;
  const sight = o.sight ?? 32;
  let address = 0;
  const feet = (m: number, places: number) => (m / FT).toFixed(places);
  const value = (label: string, m: number, places: number) => `${label.padEnd(3)}${feet(m, places).padStart(12)} ft`;
  const row = (info: string, ...values: string[]) => `For M5|Adr ${String(++address).padStart(5)}|${info.padEnd(30)}|${[0, 1, 2].map((i) => (values[i] ?? '').padEnd(21)).join('|')}| `;
  const kd1 = (name: string) => `KD1 ${name.padEnd(9)}`;
  const rows = [row(`TO  ${o.name}.DAT`), row('TO  SIMULATED, NOT A SURVEY'), row('TO  Start-Line         BFFB'), row(kd1(o.stops[0].name), '', '', value('Z', o.given, 4))];

  // Where the rod stands, in order: every mark, with turning points on the pavement between marks too far apart.
  const stands: { name: string; z: number; at: Grid; mark: boolean }[] = [];
  const ring = [...o.stops, o.stops[0]];
  let turns = 0;
  ring.forEach((stop, i) => {
    if (i) {
      const from = ring[i - 1];
      const legs = Math.max(1, Math.ceil(dist(from.at, stop.at) / (2 * sight)));
      for (let k = 1; k < legs; k++) {
        const f = k / legs;
        stands.push({ name: `TP${++turns}`, at: { n: from.at.n + (stop.at.n - from.at.n) * f, e: from.at.e + (stop.at.e - from.at.e) * f }, z: from.z + (stop.z - from.z) * f + rng.normal(0, 0.05), mark: false });
      }
    }
    stands.push({ name: stop.turn ? `TP${++turns}` : stop.name, at: stop.at, z: stop.z, mark: !stop.turn });
  });

  const leveled = new Map<string, number>();
  let carried = o.given;
  let [back, fore, setups] = [0, 0, 0];
  for (let i = 1; i < stands.length; i++) {
    const [a, b] = [stands[i - 1], stands[i]];
    const half = dist(a.at, b.at) / 2;
    // The instrument is never quite in the middle.
    const [db, df] = [Math.max(4, half + rng.normal(0, 1.2)), Math.max(4, half + rng.normal(0, 1.2))];
    // Height of the line of sight above each rod's foot.
    const line = Math.max(a.z, b.z) + rng.uniform(1.25, 1.65);
    const read = (z: number, d: number) => line - z + rng.normal(0, 0.00012 + d * 0.000004);
    const [b1, f1, f2, b2] = [read(a.z, db), read(b.z, df), read(b.z, df), read(a.z, db)];
    rows.push(
      row(kd1(a.name), value('Rb', b1, 4), value('HD', db + rng.normal(0, 0.01), 2)),
      row(kd1(b.name), value('Rf', f1, 4), value('HD', df + rng.normal(0, 0.01), 2)),
      row(kd1(b.name), value('Rf', f2, 4), value('HD', df + rng.normal(0, 0.01), 2)),
      row(kd1(a.name), value('Rb', b2, 4), value('HD', db + rng.normal(0, 0.01), 2)),
    );
    carried += (b1 + b2) / 2 - (f1 + f2) / 2;
    back += db;
    fore += df;
    setups++;
    if (i < stands.length - 1) {
      rows.push(row(kd1(b.name), '', '', value('Z', carried, 4)));
      if (b.mark) leveled.set(b.name, carried);
    }
  }
  const first = o.stops[0].name;
  const misclosure = o.given - carried;
  rows.push(
    row(kd1(first), value('Sh', carried - o.given, 4), value('dz', misclosure, 4), value('Z', o.given, 4)),
    row(`KD2 ${first.padEnd(9)}${String(setups).padStart(7)}`, value('Db', back, 2), value('Df', fore, 2), value('Z', carried, 4)),
    row('TO  End-Line'),
  );
  leveled.set(first, o.given);
  return { text: `${rows.join('\r\n')}\r\n`, leveled, misclosure, setups, length: back + fore };
}
