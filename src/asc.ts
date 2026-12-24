// Trimble's ASCII data exchange file (.asc), which Business Center and
// Geomatics Office export: a project's points with both their positions, and
// the GNSS vectors that made them. It is a text file in sections, with a
// heading that says its units. Read as the JobXML it translates to, as a
// project is, so its vectors are drawn and its coordinate system is known.

import { Xml } from './job';

const UNITS: [RegExp, number][] = [
  [/us\s*survey/i, 1200 / 3937],
  [/feet|foot/i, 0.3048],
  [/met(er|re)/i, 1],
];

export const isAsc = (text: string): boolean => /^\uFEFF?\s*\[General\]/i.test(text) && /^\s*\[Stations\]/im.test(text.slice(0, 65536));

/** Translate an ASCII exchange file into JobXML. */
export function ascToJxl(text: string, jobName: string): string {
  const general = new Map<string, string>();
  const rows: { section: string; kind: string; f: string[] }[] = [];
  let section = '';
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const heading = /^\s*\[(.+)\]\s*$/.exec(line);
    if (heading) {
      section = heading[1].toLowerCase();
      continue;
    }
    const at = line.indexOf('=');
    if (at < 0) continue;
    const [key, value] = [line.slice(0, at).trim(), line.slice(at + 1)];
    if (section === 'general') general.set(key.toLowerCase(), value.trim());
    else rows.push({ section, kind: key.toLowerCase(), f: value.split(general.get('separator') || ':') });
  }
  const missing = general.get('missingvalue') ?? '?';
  const meters = (key: string) => UNITS.find(([m]) => m.test(general.get(key) ?? ''))?.[1] ?? 1;
  const [ground, up, long] = [meters('coordinateunits'), meters('elevationheightunits'), meters('distanceunits')];
  const said = (s: string | undefined) => (s === undefined || s.trim() === missing ? '' : s.trim());
  const number = (s: string | undefined, unit = 1) => {
    const t = said(s);
    return t && Number.isFinite(Number(t)) ? Number(t) * unit : undefined;
  };
  /** `38.500000001N` as degrees, south and west below zero. */
  const degrees = (s: string | undefined) => {
    const m = /^([\d.]+)\s*([NSEW])$/i.exec(said(s));
    return m ? Number(m[1]) * (/[SW]/i.test(m[2]) ? -1 : 1) : undefined;
  };
  /** `30 07 2026` and `21 02 53.0`, in UTC. */
  const time = (day: string | undefined, clock: string | undefined) => {
    const [d, t] = [/^(\d+) (\d+) (\d{4})$/.exec(said(day)), /^(\d+) (\d+) ([\d.]+)$/.exec(said(clock))];
    const two = (n: string | number) => String(Math.trunc(Number(n))).padStart(2, '0');
    return d && t ? `${d[3]}-${two(d[2])}-${two(d[1])}T${two(t[1])}:${two(t[2])}:${two(t[3])}Z` : '';
  };

  const keyed = new Set(rows.filter((r) => r.section === 'keyed in coordinates' && /^(ll|grid|wgs84|ecef)coord$/.test(r.kind)).map((r) => said(r.f[2])));
  const stations = rows.filter((r) => r.section === 'stations' && r.kind === 'station' && said(r.f[2]));
  const vectors = rows.filter((r) => r.section === 'gps' && r.kind === 'vector' && said(r.f[2]) && said(r.f[3]));
  if (!stations.length) throw new Error('This exchange file has no stations in it.');

  const x = new Xml();
  x.open('FieldBook');
  x.open('CoordinateSystemRecord', { ID: '00000001' });
  const zone = general.get('projcoordinatezone') ?? '';
  x.el('SystemName', said(general.get('projcoordinatesystem')));
  x.el('ZoneName', said(zone));
  x.close('CoordinateSystemRecord');
  const geoid = said(general.get('projgeoidmodel'));
  if (geoid) {
    x.open('VerticalAdjustmentRecord', { ID: '00000002' });
    x.el('Type', 'GeoidModel');
    x.el('GeoidName', geoid);
    x.close('VerticalAdjustmentRecord');
  }
  x.open('UnitsRecord', { ID: '00000003' });
  x.el('DistanceUnits', ground === 1 ? 'Metres' : ground === 0.3048 ? 'InternationalFeet' : 'USSurveyFeet');
  x.close('UnitsRecord');
  let serial = 16;
  const id = () => (++serial).toString(16).padStart(8, '0');
  const named = new Map<string, string>();
  const measured = new Map<string, string[][]>();
  for (const v of vectors) measured.set(said(v.f[3]), [...(measured.get(said(v.f[3])) ?? []), v.f]);
  // What everything was measured from comes before it.
  // The stations are in the order the network was put together. A crew's points are numbered as they
  // were measured, and coded lines join them in that order.
  const inOrder = [...stations].sort((a, b) => said(a.f[2]).localeCompare(said(b.f[2]), 'en-US', { numeric: true }));
  const last = new Map(inOrder.map((s) => [said(s.f[2]), s.f]));
  for (const [name, f] of last) {
    const own = measured.get(name) ?? [];
    const records: (string[] | undefined)[] = own.length ? own : [undefined];
    for (const v of records) {
      const record = id();
      named.set(name, record);
      x.open('PointRecord', { ID: record, TimeStamp: v ? time(v[20], v[21]) : '' });
      x.el('Name', name);
      x.el('Code', said(f[12]));
      x.el('Method', v ? 'GNSS' : keyed.has(name) ? 'Coordinates' : undefined);
      x.el('SurveyMethod', v ? said(v[15]) || 'GNSS' : keyed.has(name) ? 'KeyedIn' : undefined);
      x.el('Classification', keyed.has(name) ? 'Control' : 'Normal');
      x.el('Deleted', 'false');
      if (v) {
        x.open('ECEFDeltas');
        x.el('DeltaX', number(v[4], long));
        x.el('DeltaY', number(v[5], long));
        x.el('DeltaZ', number(v[6], long));
        x.close('ECEFDeltas');
        x.el('RTK_Base', said(v[2]));
      }
      x.close('PointRecord');
    }
  }
  x.close('FieldBook');
  x.open('Reductions');
  for (const [name, f] of last) {
    x.open('Point');
    x.el('ID', named.get(name));
    x.el('Name', name);
    x.el('Code', said(f[12]));
    const [lat, lon] = [degrees(f[3]), degrees(f[4])];
    if (lat !== undefined && lon !== undefined) {
      x.open('WGS84');
      x.el('Latitude', lat);
      x.el('Longitude', lon);
      x.el('Height', number(f[5], up));
      x.close('WGS84');
    }
    if (number(f[6]) !== undefined && number(f[7]) !== undefined) {
      x.open('Grid');
      x.el('North', number(f[6], ground));
      x.el('East', number(f[7], ground));
      x.el('Elevation', number(f[8], up));
      x.close('Grid');
    }
    x.close('Point');
  }
  x.close('Reductions');
  const product = said(general.get('source')) || 'Trimble';
  return ['<?xml version="1.0" encoding="UTF-8"?>', `<JOBFile jobName="${attribute(jobName)}" product="${attribute(product)}" sourceFormat="ASC">`, ...x.out, '</JOBFile>', ''].join('\n');
}

export const attribute = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
