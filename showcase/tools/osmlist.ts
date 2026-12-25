// Lists what OpenStreetMap has at a place, to see what a scene can be built on:
//   npx vite-node showcase/tools/osmlist.ts -- <zone> <lat> <lon> <halfN> [halfE]
import { ZONES } from '../lib/geo.ts';
import { lengthOf } from '../lib/poly.ts';
import { Site } from '../lib/site.ts';

const [zone, lat, lon, halfN, halfE] = process.argv.slice(2).filter((a) => a !== '--');
const site = await Site.open({ zone: ZONES[zone as keyof typeof ZONES], lat: +lat, lon: +lon, halfN: +halfN, halfE: +(halfE ?? halfN), seed: 'look', pixel: 2 });
const kinds = new Map<string, { n: number; len: number; names: Set<string> }>();
for (const w of site.ways(() => true)) {
  const key = ['highway', 'waterway', 'natural', 'landuse', 'building', 'barrier', 'bridge', 'railway', 'leisure', 'amenity', 'power', 'man_made', 'boundary'].filter((k) => w.tags[k]).map((k) => `${k}=${k === 'building' ? '*' : w.tags[k]}`).join(' ') || Object.keys(w.tags).slice(0, 3).join(',');
  const k = kinds.get(key) ?? { n: 0, len: 0, names: new Set<string>() };
  k.n++;
  k.len += lengthOf(w.pts);
  if (w.tags.name) k.names.add(w.tags.name);
  kinds.set(key, k);
}
for (const [k, v] of [...kinds].sort((a, b) => b[1].len - a[1].len)) console.log(`${String(v.n).padStart(4)} ${v.len.toFixed(0).padStart(7)} m  ${k}  ${[...v.names].slice(0, 6).join('; ')}`);
const nodeKinds = new Map<string, number>();
for (const n of site.nodes(() => true)) {
  const key = Object.entries(n.tags).filter(([k]) => !/^(name|source|ref|addr|created|tiger|gnis|ele|note|fixme|wikidata|wikipedia|website|phone|opening)/.test(k)).slice(0, 2).map(([k, v]) => `${k}=${v}`).join(' ');
  nodeKinds.set(key, (nodeKinds.get(key) ?? 0) + 1);
}
console.log([...nodeKinds].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, n]) => `${n} ${k}`).join(' | '));
console.log('center', site.center, 'z', site.z(site.center).toFixed(2), 'geoid', site.geoidN(+lat, +lon).toFixed(3));
