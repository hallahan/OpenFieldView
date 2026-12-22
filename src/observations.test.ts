// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJxl } from './jxl';
import { observationFeatures, pickedFilter, type Observation } from './observations';
import { parseRw5 } from './rw5';

const point = (id: number, name: string, body: string, cls = 'Normal', deleted = false) => `
    <PointRecord ID="${id.toString(16).padStart(8, '0')}" TimeStamp="2026-03-02T09:30:00">
      <Name>${name}</Name><Code></Code><Method>DirectReading</Method><SurveyMethod>Fix</SurveyMethod>
      <Classification>${cls}</Classification><Deleted>${deleted}</Deleted>${body}
    </PointRecord>`;
const keyed = (north: number, east: number) => `<Grid><North>${north}</North><East>${east}</East><Elevation>10</Elevation></Grid>`;
const shot = (ha: number, sd: number | '', station = 16, backBearing = 17) =>
  `<Circle><HorizontalCircle>${ha}</HorizontalCircle><VerticalCircle>90</VerticalCircle><EDMDistance>${sd}</EDMDistance></Circle>` +
  `<StationID>000000${station.toString(16)}</StationID><BackBearingID>000000${backBearing.toString(16)}</BackBearingID>`;
const vector = (base: string) => `<ECEFDeltas><DeltaX>1</DeltaX><DeltaY>2</DeltaY><DeltaZ>3</DeltaZ></ECEFDeltas><RTK_Base>${base}</RTK_Base>`;

// A setup on CP1 backsighting CP2, a second one on CP2, and a GNSS base.
const JOB = `<?xml version="1.0"?>
<JOBFile jobName="Lines" TimeStamp="2026-03-02T09:30:00">
  <FieldBook>${point(1, 'CP1', keyed(1000, 5000))}${point(2, 'CP2', keyed(1100, 5000))}
    <StationRecord ID="00000010"><StationName>CP1</StationName><TheodoliteHeight>1.5</TheodoliteHeight></StationRecord>
    <BackBearingRecord ID="00000011"><Station>CP1</Station><BackSight>CP2</BackSight><Face1HorizontalCircle>0</Face1HorizontalCircle></BackBearingRecord>
    ${point(3, 'CP2', shot(0, ''), 'BackSight')}
    ${point(4, '100', shot(90, 50))}
    ${point(5, '100', shot(90.001, 50.001))}
    ${point(6, 'GONE', shot(180, 20), 'Normal', true)}
    ${point(7, 'CP1', shot(10, 5))}
    <StationRecord ID="00000020"><StationName>CP2</StationName><TheodoliteHeight>1.5</TheodoliteHeight></StationRecord>
    <BackBearingRecord ID="00000021"><Station>CP2</Station><BackSight>CP1</BackSight><Face1HorizontalCircle>180</Face1HorizontalCircle></BackBearingRecord>
    ${point(8, 'CP1', shot(180, 100, 32, 33), 'MTA')}
    ${point(9, '100', shot(150, 111, 32, 33))}
    ${point(10, 'BASE', '<WGS84><Latitude>37.3</Latitude><Longitude>-121.9</Longitude><Height>20</Height></WGS84>')}
    ${point(11, '200', vector('BASE'))}
    ${point(12, '201', vector('BASE'))}
    ${point(13, '202', vector('ELSEWHERE'))}
  </FieldBook>
</JOBFile>`;

describe('the shots and baselines in a job', () => {
  const doc = parseJxl(JOB);
  const lines = doc.observations!;
  const find = (from: string, to: string) => lines.find((o) => o.from === from && o.to === to);

  it('draws one line from a setup to each point shot from it', () => {
    expect(lines.filter((o) => o.kind === 'shot').map((o) => `${o.from}>${o.to}`)).toEqual(['CP1>CP2', 'CP1>100', 'CP2>CP1', 'CP2>100']);
    // Shot twice from CP1, once from CP2.
    expect(find('CP1', '100')).toEqual({ kind: 'shot', from: 'CP1', to: '100', backsight: false });
  });

  it('marks the lines to a backsight, by its class or by the setup', () => {
    expect(find('CP1', 'CP2')!.backsight).toBe(true);
    // The mean of the rounds to a backsight is classed MTA; the setup still names it.
    expect(find('CP2', 'CP1')!.backsight).toBe(true);
    expect(find('CP2', '100')!.backsight).toBe(false);
  });

  it('leaves out deleted shots and a shot to the point the instrument is on', () => {
    expect(find('CP1', 'GONE')).toBeUndefined();
    expect(find('CP1', 'CP1')).toBeUndefined();
  });

  it('draws a baseline from the base to each GNSS point', () => {
    expect(lines.filter((o) => o.kind === 'baseline')).toEqual([
      { kind: 'baseline', from: 'BASE', to: '200', backsight: false },
      { kind: 'baseline', from: 'BASE', to: '201', backsight: false },
      { kind: 'baseline', from: 'ELSEWHERE', to: '202', backsight: false },
    ]);
  });

  it('has none for a job of keyed-in points', () => {
    const plain = parseJxl(`<JOBFile jobName="Plain"><FieldBook>${point(1, 'CP1', keyed(1, 2))}</FieldBook></JOBFile>`);
    expect(plain.observations).toBeUndefined();
  });
});

describe('observationFeatures', () => {
  const at = (name: string, lon?: number, lat?: number, deleted = false) => ({ name, deleted, coords: { mapLon: lon, mapLat: lat } });
  const lines: Observation[] = [
    { kind: 'shot', from: 'A', to: 'B', backsight: true },
    { kind: 'shot', from: 'A', to: 'C', backsight: false },
    { kind: 'shot', from: 'A', to: 'NOWHERE', backsight: false },
    { kind: 'shot', from: 'D', to: 'C', backsight: false },
    { kind: 'baseline', from: 'BASE', to: 'C', backsight: false },
    { kind: 'baseline', from: 'FAR', to: 'C', backsight: false },
  ];
  const points = [at('A', -121, 37), at('B', -121.001, 37), at('C', -121, 37.001), at('NOWHERE'), at('D', -121.002, 37.002), at('BASE', -121.01, 37.01)];

  it('joins the points where they sit on the map', () => {
    const { features } = observationFeatures(lines, points);
    expect(features.features.map((f) => f.properties)).toEqual([
      { kind: 'shot', backsight: true, to: 'B' },
      { kind: 'shot', backsight: false, to: 'C' },
      { kind: 'shot', backsight: false, to: 'C' },
      { kind: 'baseline', backsight: false, to: 'C' },
    ]);
    expect(features.features[0].geometry.coordinates).toEqual([
      [-121, 37],
      [-121.001, 37],
    ]);
  });

  it('counts only what it can draw, for the switches', () => {
    // The shot to a point with no position and the baseline from a base that isn't in the job are left out.
    expect(observationFeatures(lines, points).counts).toEqual({ shots: 3, setups: 2, baselines: 1, bases: 1 });
    expect(observationFeatures(undefined, points).counts).toEqual({ shots: 0, setups: 0, baselines: 0, bases: 0 });
  });

  it('follows a point that was moved, and skips deleted ones', () => {
    const moved = [at('A', -121, 37), at('B', -121.001, 37, true), at('B', -121.5, 37.5), at('C', -121, 37.001)];
    const { features } = observationFeatures(lines.slice(0, 2), moved);
    expect(features.features[0].geometry.coordinates[1]).toEqual([-121.5, 37.5]);
  });
});

describe('the sample files', () => {
  it('finds the setup in the sample job', () => {
    const doc = parseJxl(readFileSync('public/sample.jxl', 'utf8'));
    const shots = doc.observations!.filter((o) => o.kind === 'shot');
    expect(shots).toHaveLength(15);
    expect(new Set(shots.map((o) => o.from))).toEqual(new Set(['CP1']));
  });

  it('finds the base of a Trimble Access job', () => {
    const doc = parseJxl(readFileSync('src/fixtures/access-2026.jxl', 'utf8'));
    expect(doc.observations).toEqual([{ kind: 'baseline', from: 'BASE', to: '1000', backsight: false }]);
  });

  it('finds the setups of a Carlson RW5 file', () => {
    const doc = parseRw5(readFileSync('public/sample.rw5', 'utf8'));
    const shots = doc.observations!;
    expect(shots.every((o) => o.kind === 'shot')).toBe(true);
    expect(shots.length).toBeGreaterThan(5);
    // Every setup has a line to its backsight.
    for (const from of new Set(shots.map((o) => o.from))) expect(shots.some((o) => o.from === from && o.backsight)).toBe(true);
  });
});

describe('the line to the point picked', () => {
  it('matches the lines measured to it, in its own file, of the kinds switched on', () => {
    expect(pickedFilter({ part: 1, name: '204' }, ['shot'])).toEqual([
      'all',
      ['==', ['get', 'to'], '204'],
      ['==', ['get', 'part'], 1],
      ['in', ['get', 'kind'], ['literal', ['shot']]],
    ]);
  });

  it('matches nothing with no point picked, or with the lines switched off', () => {
    expect(pickedFilter(undefined, ['shot', 'baseline'])).toEqual(['==', ['get', 'kind'], '']);
    expect(pickedFilter({ part: 0, name: '204' }, [])).toEqual(['==', ['get', 'kind'], '']);
  });
});
