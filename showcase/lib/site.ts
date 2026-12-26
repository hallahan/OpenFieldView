// A real place a simulated survey is made in: its ground from the USGS
// elevation model, what OpenStreetMap and public GIS layers have there, and
// the job's grid to hold it all.

import { wgs84ToNad83, nad83ToWgs84 } from '../../src/datum';
import { boxAround, fetchArcgis, fetchDem, fetchOsm, type ArcFeature, type Bbox, type Dem, type Osm, type OsmWay } from './fetch.ts';
import { loadGeoid, toGeo, toGrid, type Geo, type Grid, type Grid3, type Zone } from './geo.ts';
import { Rng } from './rng.ts';

/** The epoch web maps and aerial photos are taken to be at. */
const MAP_EPOCH = 2026.5;

export interface SiteOptions {
  zone: Zone;
  /** The middle of the site, as read off a web map. */
  lat: number;
  lon: number;
  /** Half the site's size north-south and east-west, meters. */
  halfN: number;
  halfE?: number;
  /** Elevation model pixel, meters. */
  pixel?: number;
  seed: string;
  osm?: boolean;
}

export interface SiteLine {
  tags: Record<string, string>;
  pts: Grid[];
  closed: boolean;
  id: number;
}

export class Site {
  readonly zone: Zone;
  readonly rng: Rng;
  readonly bbox: Bbox;
  readonly center: Grid;
  dem!: Dem;
  osm: Osm = { nodes: [], ways: [] };
  geoidN!: (lat: number, lon: number) => number;
  /** Ground that was reshaped since the elevation model was flown, or that a scene makes up. */
  private patches: ((p: Grid, z: number) => number)[] = [];

  private constructor(readonly opts: SiteOptions) {
    this.zone = opts.zone;
    this.rng = new Rng(opts.seed);
    this.bbox = boxAround(opts.lat, opts.lon, opts.halfN, opts.halfE ?? opts.halfN);
    this.center = this.fromWgs(opts.lat, opts.lon);
  }

  static async open(opts: SiteOptions): Promise<Site> {
    const site = new Site(opts);
    const b = site.bbox;
    const margin = boxAround(opts.lat, opts.lon, opts.halfN + 60, (opts.halfE ?? opts.halfN) + 60);
    site.dem = await fetchDem(margin, opts.pixel ?? 1);
    if (opts.osm !== false) site.osm = await fetchOsm(b);
    site.geoidN = await loadGeoid(opts.zone, [
      { lat: b.south, lon: b.west },
      { lat: b.north, lon: b.east },
      { lat: opts.lat, lon: opts.lon },
    ]);
    return site;
  }

  /** A position read off a web map, aerial photo or OpenStreetMap, on the job's grid. */
  fromWgs(lat: number, lon: number): Grid {
    const g = wgs84ToNad83(lat, lon, 0, MAP_EPOCH);
    return toGrid(this.zone, g.lat, g.lon);
  }

  /** Where a grid position is on a web map. */
  toWgs(p: Grid): Geo {
    const g = toGeo(this.zone, p.n, p.e);
    const w = nad83ToWgs84(g.lat, g.lon, 0, MAP_EPOCH);
    return { lat: w.lat, lon: w.lon };
  }

  /** Reshape the ground: the function gets a position and the elevation so far. */
  patch(f: (p: Grid, z: number) => number): this {
    this.patches.push(f);
    return this;
  }

  /** Ground elevation, meters NAVD88. */
  z(p: Grid): number {
    const g = toGeo(this.zone, p.n, p.e);
    let z = this.dem.at(g.lat, g.lon);
    if (!Number.isFinite(z)) throw new Error(`No elevation at ${p.n.toFixed(1)}, ${p.e.toFixed(1)}: outside the site`);
    for (const f of this.patches) z = f(p, z);
    return z;
  }

  /** The ground itself from the elevation model, without the scene's reshaping. */
  bare(p: Grid): number {
    const g = toGeo(this.zone, p.n, p.e);
    return this.dem.at(g.lat, g.lon);
  }

  /** A position on the ground, or a height above it. */
  on(p: Grid, above = 0): Grid3 {
    return { n: p.n, e: p.e, z: this.z(p) + above };
  }

  /** Steepest slope of the ground at a point (rise over run) and the azimuth it falls toward. */
  slope(p: Grid, reach = 2): { grade: number; fall: number } {
    const dn = (this.z({ n: p.n + reach, e: p.e }) - this.z({ n: p.n - reach, e: p.e })) / (2 * reach);
    const de = (this.z({ n: p.n, e: p.e + reach }) - this.z({ n: p.n, e: p.e - reach })) / (2 * reach);
    return { grade: Math.hypot(dn, de), fall: ((Math.atan2(-de, -dn) * 180) / Math.PI + 360) % 360 };
  }

  private wayLine(w: OsmWay): SiteLine {
    return { tags: w.tags, pts: w.nodes.map((n) => this.fromWgs(n.lat, n.lon)), closed: w.closed, id: w.id };
  }

  /** OpenStreetMap ways whose tags pass a test, on the grid. */
  ways(test: (tags: Record<string, string>) => boolean): SiteLine[] {
    return this.osm.ways.filter((w) => test(w.tags)).map((w) => this.wayLine(w));
  }

  /** OpenStreetMap ways with a tag, optionally of one of some values. */
  tagged(key: string, ...values: string[]): SiteLine[] {
    return this.ways((t) => t[key] !== undefined && (!values.length || values.includes(t[key])));
  }

  /** OpenStreetMap points whose tags pass a test. */
  nodes(test: (tags: Record<string, string>) => boolean): { tags: Record<string, string>; p: Grid }[] {
    return this.osm.nodes.filter((n) => n.tags && test(n.tags)).map((n) => ({ tags: n.tags!, p: this.fromWgs(n.lat, n.lon) }));
  }

  /** Ways of one name joined end to end into a single line, longest first. */
  road(name: string): Grid[] {
    const parts = this.ways((t) => t.highway !== undefined && t.name === name).map((w) => w.pts);
    if (!parts.length) throw new Error(`No road named ${name} at this site`);
    return joinLines(parts)[0];
  }

  /** Features of a public ArcGIS layer inside the site, on the grid. Their positions are taken as web map positions. */
  async layer(url: string, where = '1=1'): Promise<{ attributes: ArcFeature['attributes']; rings?: Grid[][]; paths?: Grid[][]; point?: Grid }[]> {
    const fs = await fetchArcgis(url, this.bbox, where);
    const conv = (c: number[]) => this.fromWgs(c[1], c[0]);
    return fs.map((f) => ({ attributes: f.attributes, rings: f.rings?.map((r) => r.map(conv)), paths: f.paths?.map((r) => r.map(conv)), point: f.point ? conv([f.point[0], f.point[1]]) : undefined }));
  }

  /** Whether a grid position is inside the site's box. */
  inside(p: Grid, margin = 0): boolean {
    return Math.abs(p.n - this.center.n) <= this.opts.halfN - margin && Math.abs(p.e - this.center.e) <= (this.opts.halfE ?? this.opts.halfN) - margin;
  }
}

/** Join lines that share end points into longer ones, longest first. */
export function joinLines(parts: Grid[][], tolerance = 0.5): Grid[][] {
  const lines = parts.map((p) => [...p]);
  const near = (a: Grid, b: Grid) => Math.hypot(a.n - b.n, a.e - b.e) <= tolerance;
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < lines.length; i++) {
      for (let j = 0; j < lines.length; j++) {
        if (i === j) continue;
        const [a, b] = [lines[i], lines[j]];
        let joined: Grid[] | undefined;
        if (near(a[a.length - 1], b[0])) joined = [...a, ...b.slice(1)];
        else if (near(a[a.length - 1], b[b.length - 1])) joined = [...a, ...b.slice(0, -1).reverse()];
        else if (near(a[0], b[b.length - 1])) joined = [...b, ...a.slice(1)];
        else if (near(a[0], b[0])) joined = [...b.slice(1).reverse(), ...a];
        if (joined) {
          lines[i] = joined;
          lines.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  const len = (l: Grid[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p.n - l[i - 1].n, p.e - l[i - 1].e) : 0), 0);
  return lines.sort((a, b) => len(b) - len(a));
}
