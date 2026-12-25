// A coordinate system written as WKT (well-known text), which is how a
// shapefile's .prj and a LandXML file say theirs, as the proj4 definition the
// rest of the app works with.

import { PRESETS } from './crs';

type Node = { name: string; args: (string | number | Node)[] };

function parse(text: string): Node | undefined {
  let i = 0;
  const space = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const node = (): Node | undefined => {
    space();
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 64));
    if (!m) return undefined;
    i += m[0].length;
    space();
    const out: Node = { name: m[0].toUpperCase(), args: [] };
    if (text[i] !== '[' && text[i] !== '(') return out;
    i++;
    for (;;) {
      space();
      if (text[i] === ']' || text[i] === ')') {
        i++;
        return out;
      }
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (i >= text.length) return out;
      if (text[i] === '"') {
        const end = text.indexOf('"', i + 1);
        if (end < 0) return undefined;
        out.args.push(text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
      const n = /^[-+]?[\d.]+([eE][-+]?\d+)?/.exec(text.slice(i, i + 40));
      if (n) {
        out.args.push(Number(n[0]));
        i += n[0].length;
        continue;
      }
      const child = node();
      if (!child) return undefined;
      out.args.push(child);
    }
  };
  return node();
}

const isNode = (a: unknown): a is Node => typeof a === 'object' && a !== null;
const child = (n: Node | undefined, name: string) => n?.args.find((a): a is Node => isNode(a) && a.name === name);
function find(n: Node | undefined, name: string): Node | undefined {
  if (!n) return undefined;
  if (n.name === name) return n;
  for (const a of n.args) {
    const hit = isNode(a) ? find(a, name) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

const tidy = (n: number) => String(Number(n.toFixed(12)));

export interface WktSystem {
  /** The projection, in meters whatever unit the file's coordinates are in. Degrees for one that isn't projected. */
  proj4: string;
  label: string;
  /** Meters in one of the file's units; 1 for degrees, which go through as they are. */
  meters: number;
}

/**
 * A WKT coordinate system as proj4, with the name to show for it. Undefined
 * for one that can't be worked out: a projection not known here, or a datum
 * such as NAD27 whose shift needs a grid file.
 */
export function wktToProj4(wkt: string): WktSystem | undefined {
  const root = parse(wkt.trim());
  const projected = find(root, 'PROJCS');
  const geographic = find(root, 'GEOGCS');
  if (!geographic) return undefined;
  const spheroid = find(geographic, 'SPHEROID');
  const [, a, rf] = (spheroid?.args ?? []) as [string, number, number];
  const names = [geographic, child(geographic, 'DATUM')].map((n) => String(n?.args[0] ?? '')).join(' ');
  let figure: string;
  if (/WGS.*84/i.test(names)) figure = '+datum=WGS84';
  // GRS80, which NAD83 is on: 298.257222101. WGS84's 298.257223563 differs by a tenth of a millimeter.
  else if (Math.abs(a - 6378137) < 0.01 && Math.abs(rf - 298.2572221) < 1e-5) figure = '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0';
  else return undefined;
  if (!projected) return { proj4: `+proj=longlat ${figure} +no_defs`, label: String(geographic.args[0]).replace(/_/g, ' '), meters: 1 };

  const label = String(projected.args[0]).replace(/_/g, ' ');
  const params = new Map<string, number>();
  for (const p of projected.args) if (isNode(p) && p.name === 'PARAMETER') params.set(String(p.args[0]).toLowerCase(), Number(p.args[1]));
  const get = (...keys: string[]) => keys.map((k) => params.get(k)).find((v) => v !== undefined) ?? 0;
  // The projection's own unit, which its false easting and northing are in too. The degrees are the geographic part's.
  const unit = child(projected, 'UNIT');
  const said = Number(unit?.args[1] ?? 1);
  // The two feet are 2 parts in a million apart, and files round them in the tenth digit or so.
  const meters = [1200 / 3937, 0.3048, 1].find((m) => Math.abs(said / m - 1) < 5e-8) ?? said;
  // Written to six decimals of a foot, 6561666.666667 is 2,000,000 m to a tenth of a micron.
  const offset = (v: number) => String(Number((v * meters).toFixed(5)));
  const origin = `+x_0=${offset(get('false_easting'))} +y_0=${offset(get('false_northing'))}`;
  const lat0 = tidy(get('latitude_of_origin', 'latitude_of_center'));
  const lon0 = tidy(get('central_meridian', 'longitude_of_center', 'longitude_of_origin'));
  const kind = String(child(projected, 'PROJECTION')?.args[0] ?? '').toLowerCase();
  let def: string;
  if (kind.startsWith('lambert_conformal_conic')) {
    const [one, two] = [params.get('standard_parallel_1'), params.get('standard_parallel_2')];
    def = one !== undefined && two !== undefined ? `+proj=lcc +lat_0=${lat0} +lon_0=${lon0} +lat_1=${tidy(one)} +lat_2=${tidy(two)}` : `+proj=lcc +lat_1=${lat0} +lat_0=${lat0} +lon_0=${lon0} +k_0=${get('scale_factor') || 1}`;
  } else if (kind === 'transverse_mercator' || kind === 'gauss_kruger') def = `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=${get('scale_factor') || 1}`;
  else if (kind === 'albers_conic_equal_area' || kind === 'albers') def = `+proj=aea +lat_0=${lat0} +lon_0=${lon0} +lat_1=${tidy(get('standard_parallel_1'))} +lat_2=${tidy(get('standard_parallel_2'))}`;
  else if (kind === 'mercator_auxiliary_sphere' || (kind.startsWith('mercator') && /pseudo/i.test(label))) return { proj4: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs', label, meters };
  else return undefined;
  const proj4 = `${def} ${origin} ${figure} +units=m +no_defs`;
  const known = PRESETS.find((p) => sameSystem(p.proj4, proj4));
  return { proj4: known?.proj4 ?? proj4, label: known?.label ?? label, meters };
}

/** Whether two definitions in meters put a place at the same coordinates. */
function sameSystem(a: string, b: string): boolean {
  const read = (def: string) => new Map([...def.matchAll(/\+([a-z_\d]+)(?:=(\S+))?/g)].map((m) => [m[1], m[2] ?? '']));
  const [x, y] = [read(a), read(b)];
  if (x.get('proj') !== y.get('proj') || x.get('zone') !== y.get('zone')) return false;
  const pair = (m: Map<string, string>) => [m.get('lat_1'), m.get('lat_2')].map((v) => Number(v ?? 0)).sort((p, q) => p - q);
  const [p, q] = [pair(x), pair(y)];
  if (p.some((v, i) => Math.abs(v - q[i]) > 1e-8)) return false;
  const off = (k: string) => Math.abs(Number(x.get(k) ?? 0) - Number(y.get(k) ?? 0));
  const scale = (m: Map<string, string>) => Number(m.get('k') ?? m.get('k_0') ?? 1);
  // Degrees to a millimeter on the ground, and offsets to a millimeter.
  return off('lat_0') < 1e-8 && off('lon_0') < 1e-8 && off('x_0') < 1e-3 && off('y_0') < 1e-3 && Math.abs(scale(x) - scale(y)) < 1e-9;
}
