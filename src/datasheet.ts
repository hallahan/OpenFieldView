// The National Geodetic Survey's datasheets (.ds, or saved as .txt): the
// published position, heights and history of a survey mark, one after another
// in a text file where every line begins with the mark's permanent identifier.
// Read as the JobXML it translates to, with what a surveyor looks for (the
// stamping, the kind of mark, how good it is) as the point's attributes.
// NGS describes the format in https://www.ngs.noaa.gov/DATASHEET/dsdata.pdf.

import proj4 from 'proj4';
import { attribute } from './asc';
import { PRESETS } from './crs';
import { Xml } from './job';

export const isDatasheet = (text: string): boolean => /National Geodetic Survey,\s+Retrieval Date/i.test(text.slice(0, 20000)) || /^ [A-Z]{2}\d{4}  DESIGNATION -/m.test(text.slice(0, 20000));

interface Mark {
  pid: string;
  lines: string[];
}

export function datasheetToJxl(text: string, jobName: string): string {
  const marks: Mark[] = [];
  let retrieved = '';
  for (const line of text.split(/\r\n|\r|\n/)) {
    const m = /^ ([A-Z]{2}\d{4})(.*)$/.exec(line);
    if (!m) {
      retrieved ||= /Retrieval Date = (.+?)\s*$/.exec(line)?.[1] ?? '';
      continue;
    }
    // A mark's own lines start with asterisks; the same mark can come twice, as two entries.
    if (/^ \*{20}/.test(m[2]) || marks.at(-1)?.pid !== m[1]) marks.push({ pid: m[1], lines: [] });
    marks.at(-1)!.lines.push(m[2]);
  }
  const x = new Xml();
  const body = new Xml();
  let zoneName = '';
  let epoch = '';
  let n = 16;
  let placed = 0;
  for (const mark of marks) {
    // What a newer adjustment replaced is history, not the mark's position.
    const end = mark.lines.findIndex((l) => /SUPERSEDED SURVEY CONTROL/.test(l));
    const now = end < 0 ? mark.lines : mark.lines.slice(0, end);
    const of = (r: RegExp, lines = now) => lines.map((l) => r.exec(l)).find(Boolean) ?? undefined;
    const value = (key: string) => of(new RegExp(`^  ${key}\\s*-\\s*(.+?)\\s*$`))?.[1] ?? '';
    const below = (key: string) => mark.lines.map((l) => new RegExp(`^_${key}:\\s*(.+?)\\s*$`).exec(l)?.[1]).find(Boolean) ?? '';
    const p = of(/^\*?\s*(NAD ?83\([^)]*\)|NAD ?83|WGS ?84)\s+POSITION-\s*(\d+) (\d+) ([\d.]+)\s*\(([NS])\)\s*(\d+) (\d+) ([\d.]+)\s*\(([EW])\)\s*(\S*)/);
    if (!p) continue;
    const angle = (d: string, m: string, s: string, minus: boolean) => (minus ? -1 : 1) * (Number(d) + Number(m) / 60 + Number(s) / 3600);
    const [lat, lon] = [angle(p[2], p[3], p[4], p[5] === 'S'), angle(p[6], p[7], p[8], p[9] === 'W')];
    const height = of(/ELLIP(?:SOID)? H(?:EIGH)?T\s*-\s*(-?[\d.,]+)\s*\(meters\)/)?.[1];
    const ortho = of(/(NAVD ?88|NGVD ?29|PRVD ?02|GUVD ?04)(?: ORTHO HEIGHT)?\s*-\s*(-?[\d.,]+)\s*(?:\(\+\/-[^)]*\)\s*)?\(?meters\)?(?:\s+-?[\d.,]+\s*(?:\(\+\/-[^)]*\)\s*)?\(?feet\)?)?\s*(.*?)\s*$/);
    epoch ||= of(/EPOCH\s*-\s*([\d.]+)/)?.[1] ?? '';
    const california = of(/^;SPC CA (\d)\b/)?.[1];
    const utm = of(/^;UTM\s+(\d+)/)?.[1];
    zoneName ||= california ? `California Zone ${california}` : utm ? `UTM zone ${utm}N` : '';
    const preset = PRESETS.find((c) => c.match.test(`NAD83 ${zoneName}`));
    const cors = value('CORS_ID');
    const designation = value('DESIGNATION');
    const kind = /\b(ARP|GRP|L1 PC|MON)\b/.exec(designation)?.[1];
    const name = cors ? `${cors}${kind ? ` ${kind}` : ''}` : designation || mark.pid;
    const id = (++n).toString(16).padStart(8, '0');
    placed++;
    const meters = (s: string | undefined) => (s === undefined ? undefined : Number(s.replace(/,/g, '')));
    x.open('PointRecord', { ID: id, TimeStamp: '' });
    x.el('Name', name);
    x.el('Code', designation === name ? mark.pid : `${mark.pid} ${designation}`.trim());
    x.el('Method', 'Coordinates');
    x.el('SurveyMethod', 'KeyedIn');
    x.el('Classification', 'Control');
    x.el('Deleted', 'false');
    const facts: [string, string][] = [
      ['PID', mark.pid],
      ['Designation', designation],
      ['Position', [p[1], p[10].toLowerCase()].filter(Boolean).join(', ')],
      ['Position epoch', of(/EPOCH\s*-\s*([\d.]+)/)?.[1] ?? ''],
      ['Elevation', ortho ? [ortho[1], ortho[3].toLowerCase()].filter(Boolean).join(', ') : ''],
      ['Horizontal order', value('HORZ ORDER')],
      ['Vertical order', value('VERT ORDER')],
      ['Marker', below('MARKER')],
      ['Setting', below('SETTING')],
      ['Stamping', below('STAMPING')],
      ['Stability', below('STABILITY')],
      ['State and county', value('STATE/COUNTY')],
      ['USGS quad', value('USGS QUAD')],
      ['Description', mark.lines.filter((l) => l.startsWith("'")).map((l) => l.slice(1).trim()).join(' ')],
      ['Retrieved from NGS', retrieved],
    ];
    x.open('Features');
    x.open('Feature', { Name: 'NGS datasheet' });
    for (const [k, v] of facts) {
      if (!v) continue;
      x.open('Attribute');
      x.el('Name', k);
      x.el('Value', v);
      x.close('Attribute');
    }
    x.close('Feature');
    x.close('Features');
    x.close('PointRecord');
    body.open('Point');
    body.el('ID', id);
    body.el('Name', name);
    body.el('Code', designation === name ? mark.pid : `${mark.pid} ${designation}`.trim());
    body.open('WGS84');
    body.el('Latitude', lat);
    body.el('Longitude', lon);
    body.el('Height', meters(height));
    body.close('WGS84');
    if (preset) {
      const [east, north] = proj4('EPSG:4326', preset.proj4).forward([lon, lat]);
      body.open('Grid');
      body.el('North', north);
      body.el('East', east);
      body.el('Elevation', meters(ortho?.[2]));
      body.close('Grid');
    }
    body.close('Point');
  }
  if (!placed) throw new Error('This datasheet has no mark with a position in it.');
  const head = new Xml();
  head.open('FieldBook');
  head.open('CoordinateSystemRecord', { ID: '00000001' });
  head.el('SystemName', 'United States/NAD83(2011)');
  head.el('ZoneName', `${/UTM/.test(zoneName) ? 'NAD83 ' : ''}${zoneName}`);
  head.el('DatumName', 'NAD83(2011)');
  head.el('ReferenceEpoch', epoch || undefined);
  head.close('CoordinateSystemRecord');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<JOBFile jobName="${attribute(jobName)}" product="NGS datasheet" sourceFormat="DS">`,
    ...head.out,
    ...x.out,
    '  </FieldBook>',
    '  <Reductions>',
    ...body.out,
    '  </Reductions>',
    '</JOBFile>',
    '',
  ].join('\n');
}
