// Looks along a named road for stretches with a steep drop beside them, where a guardrail would be:
//   npx vite-node showcase/tools/roadscan.ts -- "<road name>" <south> <west> <north> <east>
import { cachedJson, fetchDem } from '../lib/fetch.ts';
import { ZONES, toGrid, toGeo } from '../lib/geo.ts';
import { along, lengthOf, side } from '../lib/poly.ts';
import { joinLines } from '../lib/site.ts';

const [name, s, w, n, e] = process.argv.slice(2).filter((a) => a !== '--');
const bbox = { south: +s, west: +w, north: +n, east: +e };
const q = `[out:json][timeout:60];way["highway"]["name"="${name}"](${s},${w},${n},${e});out body;>;out skel qt;`;
type El = { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string> };
const json = await cachedJson<{ elements: El[] }>('https://overpass-api.de/api/interpreter', { method: 'POST', body: `data=${encodeURIComponent(q)}`, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
const nodes = new Map(json.elements.filter((x) => x.type === 'node').map((x) => [x.id, x]));
const zone = ZONES.ca3;
const lines = joinLines(json.elements.filter((x) => x.type === 'way').map((x) => x.nodes!.map((id) => nodes.get(id)!).map((p) => toGrid(zone, p.lat!, p.lon!))));
const dem = await fetchDem(bbox, 2);
const z = (p: { n: number; e: number }) => { const g = toGeo(zone, p.n, p.e); return dem.at(g.lat, g.lon); };
for (const line of lines.slice(0, 2)) {
  const total = lengthOf(line);
  console.log(`line ${total.toFixed(0)} m`);
  for (let st = 0; st < total; st += 40) {
    const a = along(line, st);
    const z0 = z(a.p);
    const g = toGeo(zone, a.p.n, a.p.e);
    const drop = (o: number) => (z(side(a.p, a.az, o)) - z0).toFixed(1);
    console.log(`${st.toFixed(0).padStart(5)} ${g.lat.toFixed(5)},${g.lon.toFixed(5)} z ${z0.toFixed(1)}  L20 ${drop(-20)} L10 ${drop(-10)}  R10 ${drop(10)} R20 ${drop(20)}  grade ${(((z(along(line, st + 20).p) - z0) / 20) * 100).toFixed(1)}%`);
  }
}
