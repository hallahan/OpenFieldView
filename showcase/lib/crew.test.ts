// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseFxl } from '../../src/fxl.ts';
import { parseJxl } from '../../src/jxl.ts';
import { buildLinework } from '../../src/linework.ts';
import { Crew } from './crew.ts';
import { ZONES, type Grid, type Grid3 } from './geo.ts';
import { INSTRUMENTS, Job } from './job.ts';
import { clip, type Line } from './poly.ts';
import { Rng } from './rng.ts';

const O = { n: 8_716_900, e: 261_400 };
const at = (n: number, e: number): Grid => ({ n: O.n + n, e: O.e + e });
const library = parseFxl(readFileSync('public/libraries/OpenFeatureLibrary.fxl', 'utf8'));

/** The places each piece of a code's line goes through, and how many separate pieces are left once shared shots are counted as one. */
function piecesOf(xml: string, code: string): number {
  const { points } = parseJxl(xml);
  // Which shots are joined doesn't depend on the projection: a plain scale puts them on the map.
  for (const { coords: c } of points) [c.mapLat, c.mapLon] = [41 + (c.north! - O.n) / 111_000, -114 + (c.east! - O.e) / 84_000];
  const figures = buildLinework(points, library).figures.filter((f) => f.code.replace(/\d+$/, '') === code);
  const groups: Set<string>[] = [];
  for (const f of figures) {
    const names = f.nodes.map((n) => n.name);
    const touching = groups.filter((g) => names.some((n) => g.has(n)));
    for (const g of touching) groups.splice(groups.indexOf(g), 1);
    groups.push(new Set([...names, ...touching.flatMap((g) => [...g])]));
  }
  return groups.length;
}

function crewOn(seed: string, stations: [string, number, number][]) {
  const rng = new Rng(seed);
  const job = new Job({ name: 'TEST', zone: ZONES.nvEast, project: 'x', created: '2026-09-24T08:00:00', controllerSerial: '1', projectHeight: 1840, geoidN: () => -16.8, rng: rng.fork('job') });
  const marks = new Map<string, Grid3>(stations.map(([name, n, e]) => [name, { ...at(n, e), z: 1857 }]));
  for (const [name, pos] of marks) job.keyIn({ name, code: 'CP', pos });
  job.connect(INSTRUMENTS.s7('37910001', 'S7'), { pressure: 812, temperature: 9 });
  return { job, crew: new Crew({ job, ground: () => 1857, mode: 'ts', next: 1000, rng: rng.fork('crew'), marks, control: [...marks.keys()], reach: 90 }) };
}

test('a line measured from several setups has no gap where the instrument moved', () => {
  for (const seed of ['one', 'two', 'three', 'four', 'five', 'six']) {
    const { job, crew } = crewOn(seed, [['1', 0, 12], ['2', 110, -12], ['3', 230, 12], ['4', 340, -12]]);
    crew.standAt(at(0, 12));
    crew.setup('2');
    const edge = (e: number): Line => [at(-40, e), at(380, e)];
    crew.survey([-5, 5].map((e) => ({ code: 'AC', line: edge(e), spacing: 12 })));
    // Two edges, each whole, and never tied to each other.
    expect(piecesOf(job.toJxl(), 'AC')).toBe(2);
  }
});

test('a crest walked in two parts is joined, and two banks side by side are not', () => {
  const { job, crew } = crewOn('crest', [['1', 0, 12], ['2', 60, 12]]);
  crew.standAt(at(0, 12));
  crew.setup('1');
  crew.survey([
    { code: 'TOP', line: [at(-40, 0), at(20, 0)], spacing: 10, meets: 8 },
    { code: 'TOP', line: [at(26, 1), at(70, 2)], spacing: 10, meets: 8 },
    { code: 'TOP', line: [at(-40, -5), at(20, -5)], spacing: 10, meets: 8 },
  ]);
  expect(piecesOf(job.toJxl(), 'TOP')).toBe(2);
});

test('two crews who split a line both shoot the place where they meet', () => {
  const line = [at(0, 0), at(20, 0)];
  const west = (p: Grid) => p.n < O.n + 10.2;
  const [first] = clip(line, west, 0.5);
  const [second] = clip(line, (p) => !west(p), 0.5, true);
  expect(second[0]).toEqual(first[first.length - 1]);
  expect(second[second.length - 1]).toEqual(line[1]);
});
