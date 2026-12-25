// Looks a generated job over the way a checker would: when the crew worked,
// how fast, from which setups, how far they shot, how the checks closed.
//   npx vite-node showcase/tools/qa.ts -- <file.jxl>
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const file = process.argv.slice(2).filter((a) => a !== '--')[0];
const doc = new JSDOM(readFileSync(file, 'utf8'), { contentType: 'text/xml' }).window.document;
const records = [...doc.querySelector('FieldBook')!.children];
const text = (el: Element, tag: string) => el.querySelector(tag)?.textContent ?? '';
const pct = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))];
const stats = (v: number[], digits = 1) => (v.length ? `p10 ${pct(v, 0.1).toFixed(digits)}  median ${pct(v, 0.5).toFixed(digits)}  p90 ${pct(v, 0.9).toFixed(digits)}  max ${Math.max(...v).toFixed(digits)}` : 'none');

const kinds = new Map<string, number>();
for (const r of records) kinds.set(r.tagName, (kinds.get(r.tagName) ?? 0) + 1);
console.log([...kinds].map(([k, n]) => `${k} ${n}`).join(', '));

let station = '';
let last = 0;
const gaps: number[] = [];
const edm: number[] = [];
const hz: number[] = [];
const vt: number[] = [];
const pdop: number[] = [];
const sats: number[] = [];
const setups: { name: string; at: string; shots: number; far: number; hi: string; bs: string }[] = [];
for (const r of records) {
  const stamp = r.getAttribute('TimeStamp') ?? '';
  if (r.tagName === 'StationRecord') {
    station = text(r, 'StationName');
    setups.push({ name: station, at: stamp.slice(11, 16), shots: 0, far: 0, hi: (Number(text(r, 'TheodoliteHeight')) / 0.3048006096).toFixed(3), bs: '' });
  }
  if (r.tagName === 'BackBearingRecord' && setups.length) setups[setups.length - 1].bs = text(r, 'BackSight');
  if (r.tagName !== 'PointRecord') continue;
  const t = Date.parse(`${stamp}Z`);
  const method = text(r, 'Method');
  const cls = text(r, 'Classification');
  if (method === 'DirectReading' || method === 'GpsStaticObservation' || text(r, 'SurveyMethod').includes('Fix') || text(r, 'SurveyMethod') === 'NetworkRTK') {
    if (last && t - last < 3600_000) gaps.push((t - last) / 1000);
    last = t;
  }
  const d = Number(text(r, 'EDMDistance'));
  if (d) {
    edm.push(d);
    const s = setups[setups.length - 1];
    if (s) {
      s.shots++;
      s.far = Math.max(s.far, d);
    }
  }
  const h = Number(text(r, 'Precision > Horizontal'));
  if (h) {
    hz.push(h);
    vt.push(Number(text(r, 'Precision > Vertical')));
    pdop.push(Number(text(r, 'QualityControl1 > PDOP')));
    sats.push(Number(text(r, 'QualityControl1 > NumberOfSatellites')));
  }
  if (cls === 'Check' || cls === 'BackSight') {
    const name = text(r, 'Name');
    console.log(`  ${stamp.slice(11, 19)} ${cls.padEnd(9)} ${name.padEnd(14)} ${[...r.querySelectorAll('ComputedGrid > *, Stakeout *')].length ? '' : ''}`);
  }
}
const stamps = records.map((r) => r.getAttribute('TimeStamp') ?? '').filter(Boolean).sort();
console.log(`records ${records.length}, ${stamps[0]} to ${stamps[stamps.length - 1]}`);
console.log(`seconds between shots: ${stats(gaps, 0)}`);
if (edm.length) console.log(`EDM distance m: ${stats(edm)}`);
if (hz.length) console.log(`RTK horizontal m: ${stats(hz, 4)}\nRTK vertical m: ${stats(vt, 4)}\nPDOP: ${stats(pdop, 2)}\nsatellites: ${stats(sats, 0)}`);
for (const s of setups) console.log(`  setup ${s.at} on ${s.name.padEnd(5)} bs ${s.bs.padEnd(5)} hi ${s.hi} ft  ${String(s.shots).padStart(4)} shots, farthest ${s.far.toFixed(0)} m`);
