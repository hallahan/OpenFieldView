// A small job written and read back with the app's own reader.
import { writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parseJxl } from '../../src/jxl';
import { FT, ZONES, loadGeoid, toGeo, toGrid, polar, type Grid3 } from '../lib/geo.ts';
import { INSTRUMENTS, Job, RECEIVERS } from '../lib/job.ts';
import { Rng } from '../lib/rng.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = new JSDOM('').window.DOMParser;

const zone = ZONES.ca3;
const origin = toGrid(zone, 36.9741, -122.0308);
const geoidN = await loadGeoid(zone, [toGeo(zone, origin.n, origin.e)]);
const rng = new Rng('smoke');
const job = new Job({ name: 'SMOKE', zone, project: 'Demo', created: '2026-06-02T07:41:10', controllerSerial: 'DAD201500123', projectHeight: 20, geoidN, rng, linked: ['Control.csv'] });
const at = (dn: number, de: number, z: number): Grid3 => ({ n: origin.n + dn, e: origin.e + de, z });
const cp1 = job.keyIn({ name: 'CP1', code: 'CP', pos: at(0, 0, 12.3), from: 'Control.csv' });
job.keyIn({ name: 'CP2', code: 'CP', pos: at(80, 15, 13.1), from: 'Control.csv' });
job.open('2026-06-02T07:52:00');
job.wait(300).startNetworkRtk({ rover: RECEIVERS.r12i('6123R00456'), mount: 'RTCM3_NEAR', host: '192.0.2.10', near: at(5, 5, 12) });
job.wait(60);
job.rtk({ name: 'CP1', code: 'CP', pos: cp1, kind: 'check' });
for (let i = 0; i < 20; i++) {
  job.wait(15);
  job.rtk({ name: String(1000 + i), code: i === 0 ? 'TC1 BL' : i === 19 ? 'TC1 EL' : 'TC1', pos: at(10 + i * 3, 4 + Math.sin(i / 3), 12.4 + i * 0.02), attrs: i === 0 ? { Curb: 'Vertical curb' } : undefined });
}
job.wait(20).rtk({ name: '1020', code: 'FND', pos: at(40, -8, 12.9), attrs: { Monument: 'Iron pipe', Size: '3/4 in', 'Set in': 'Ground', Condition: 'Good', Corner: 'Property corner' }, kind: 'observed' });
job.endSurvey();
job.wait(600).connect(INSTRUMENTS.s7('37410555', 'S7 #2'), { pressure: 1016, temperature: 17 });
job.wait(120).stationSetup({ station: 'CP1', hi: 1.562, backsight: 'CP2', target: { name: 'Traverse prism', prism: 'SSeriesTraversePrism', constant: -0.035, height: 1.6 } });
const rod = { name: 'MT1000', prism: 'VXSSeriesMultiTrack' as const, constant: 0.01, height: 2 };
const truth: Grid3[] = [];
for (let i = 0; i < 15; i++) {
  job.wait(12);
  const p = { ...polar(cp1, 20 + i * 11, 15 + i * 2.5), z: 12.3 + i * 0.05 };
  truth.push(p);
  job.ts({ name: String(2000 + i), code: 'GND', pos: p, target: rod });
}
const xml = job.toJxl();
writeFileSync('C:/code/OpenFieldView-showcase/out/smoke.jxl', xml);
const doc = parseJxl(xml);
console.log('points', doc.points.length, 'crs', doc.crs.zoneName, '|', doc.crs.projection?.label);
console.log('types', [...new Set(doc.points.map((p) => p.type))]);
const p0 = doc.points.find((p) => p.name === '2007')!;
console.log('2007', p0.coords, 'err mm', ((p0.coords.north! - truth[7].n) * 1000).toFixed(1), ((p0.coords.east! - truth[7].e) * 1000).toFixed(1), ((p0.coords.elevation! - truth[7].z) * 1000).toFixed(1));
// The same shots reduced by the app itself, without the stored coordinates.
const bare = xml.replace(/\s*<ComputedGrid>[\s\S]*?<\/ComputedGrid>/g, '').replace(/<Reductions>[\s\S]*<\/Reductions>/, '');
const again = parseJxl(bare, { geoid: { name: 'g', height: geoidN } as never });
let worst = 0;
for (const p of again.points) {
  const q = doc.points.find((x) => x.name === p.name && x.type === 'Total station');
  if (!q || p.type !== 'Total station' || p.coords.north === undefined) continue;
  worst = Math.max(worst, Math.abs(p.coords.north - q.coords.north!), Math.abs(p.coords.east! - q.coords.east!), Math.abs((p.coords.elevation ?? 0) - (q.coords.elevation ?? 0)));
}
console.log('total station shots reduced by the app differ from the file by at most', (worst * 1000).toFixed(3), 'mm');
console.log('calibration', !!doc.calibration, 'observations', doc.observations?.length, 'features of 1020', JSON.stringify(doc.points.find((p) => p.name === '1020')?.features).slice(0, 300));
console.log(FT);
