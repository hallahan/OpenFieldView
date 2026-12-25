// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isLandXml, isRxl, readAlignments, readLandXml, readRxl, stationText } from './alignments';
import type { Prim } from './dwg/draw/model.js';

const USFT = 1200 / 3937;
type Of<K extends Prim['k']> = Extract<Prim, { k: K }>;

// 500 ft north, then a quarter turn to the right at a radius of 200 ft, then 300 ft east.
const arc = (Math.PI / 2) * 200;
const LANDXML = `<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Imperial linearUnit="USSurveyFoot" areaUnit="squareFoot"/></Units>
  <Application name="Road Maker"/>
  <CgPoints>
    <CgPoint name="CP1" code="REBAR">2050000 6100000 51.5</CgPoint>
    <CgPoint name="CP2" desc="set nail">2050100 6100050</CgPoint>
  </CgPoints>
  <Alignments><Alignment name="A1" length="${800 + arc}" staStart="1000">
    <CoordGeom>
      <Line><Start pntRef="CP1"/><End>2050500 6100000</End></Line>
      <Curve rot="cw"><Start>2050500 6100000</Start><Center>2050500 6100200</Center><End>2050700 6100200</End></Curve>
      <Line><Start>2050700 6100200</Start><End>2050700 6100500</End></Line>
    </CoordGeom>
    <StaEquation staInternal="1600" staAhead="2000"/>
    <Profile>
      <ProfAlign name="Existing ground"><PVI>1000 90</PVI><PVI>2200 90</PVI></ProfAlign>
      <ProfAlign name="FG"><PVI>1000 100</PVI><ParaCurve length="200">1400 108</ParaCurve><PVI>2200 92</PVI></ProfAlign>
    </Profile>
  </Alignment></Alignments>
  <Parcels><Parcel name="LOT 1"><CoordGeom><Line><Start>0 0</Start><End>0 10</End></Line><Line><Start>0 10</Start><End>10 10</End></Line></CoordGeom></Parcel></Parcels>
</LandXML>`;

/** The same centerline from Trimble Access, in the meters it writes. */
const m = (feet: number) => feet * USFT;
const RXL = `<?xml version="1.0"?>
<TrimbleRoad version="6.60" product="Trimble Access">
  <Name>A1</Name><StationInterval>${m(50)}</StationInterval>
  <HorizontalAlignment>
    <StartStation>${m(1000)}</StartStation>
    <StartPoint><StartCoordinate><North>${m(2050000)}</North><East>${m(6100000)}</East></StartCoordinate></StartPoint>
    <Straight><StartAzimuth>0</StartAzimuth><Length>${m(500)}</Length></Straight>
    <Arc><StartAzimuth>0</StartAzimuth><Length>${m(arc)}</Length><Radius>${m(200)}</Radius><Direction>Right</Direction></Arc>
    <Straight><StartAzimuth>90</StartAzimuth><Length>${m(300)}</Length></Straight>
  </HorizontalAlignment>
</TrimbleRoad>`;

describe('road alignments', () => {
  it('reads a LandXML centerline, its points and its profiles', () => {
    expect(isLandXml(LANDXML)).toBe(true);
    const file = readLandXml(LANDXML);
    expect(file.format).toBe('LandXML 1.2, from Road Maker');
    expect(file.meters).toBeCloseTo(USFT, 12);
    expect(file.points.map((p) => [p.name, p.northing, p.easting, p.elevation, p.rawDescription])).toEqual([['CP1', 2050000, 6100000, 51.5, 'REBAR'], ['CP2', 2050100, 6100050, null, 'set nail']]);
    const [a] = file.alignments;
    expect(a.pieces.map((p) => p.kind)).toEqual(['line', 'curve', 'line']);
    expect(a.pieces[1].length).toBeCloseTo(arc, 6);
    // The design's profile comes before the ground's, whichever the file has first.
    expect(a.profiles.map((p) => p.name)).toEqual(['FG', 'Existing ground']);
  });

  it('bends the curve the way it turns', () => {
    const middle = readLandXml(LANDXML).alignments[0].pieces[1].path;
    const [e, n] = middle[Math.floor(middle.length / 2)];
    // To the right of a line going north, around a center east of it.
    expect(Math.hypot(e - 6100200, n - 2050500)).toBeCloseTo(200, 3);
    expect(e).toBeLessThan(6100200);
    expect(n).toBeGreaterThan(2050500);
  });

  it('draws it with stations, curve points, an equation and the design elevation', () => {
    const d = readAlignments(LANDXML);
    const prims = d.model().prims;
    const words = prims.filter((p): p is Of<'text'> => p.k === 'text').map((p) => p.text);
    expect(words).toContain('BEG 10+00.00');
    expect(words).toContain('BC 15+00.00');
    // 1814.16 counted straight through is past the equation, where 1600 reads 2000.
    expect(words).toContain('EC 22+14.16');
    expect(prims.find((p) => p.src === 'CURVE')?.props).toMatchObject({ Radius: '200.000 ft', Delta: '90°00′00″', Curve: 'to the right' });
    // The curve is 200 ft long about station 14+00, where it is 200/8 of the change of grade below the PVI.
    const at = prims.find((p) => p.k === 'text' && p.props?.Station === '14+00.00');
    expect(at?.props?.['Profile elevation']).toBe('107.00 ft');
    expect(prims.find((p) => p.src === 'PARCEL')?.props).toEqual({ Name: 'LOT 1' });
  });

  it('reads a Trimble road as the same line, in the feet it was designed in', () => {
    expect(isRxl(RXL)).toBe(true);
    const [road, land] = [readRxl(RXL), readLandXml(LANDXML)];
    expect(road.meters).toBe(USFT);
    road.alignments[0].pieces.forEach((p, i) => {
      const q = land.alignments[0].pieces[i];
      expect(p.kind).toBe(q.kind);
      for (const k of [0, 1]) expect(p.end[k]).toBeCloseTo(q.end[k], 5);
    });
  });

  it('writes stations as people do', () => {
    expect(stationText(1234.5, false)).toBe('12+34.50');
    expect(stationText(1234.5, true)).toBe('1+234.50');
    expect(stationText(99.999, false)).toBe('1+00.00');
    expect(stationText(-25, false)).toBe('-0+25.00');
  });

  it('refuses a file with nothing to draw', () => {
    expect(() => readAlignments('<LandXML version="1.2"><Units><Metric linearUnit="meter"/></Units><Surfaces><Surface name="EG"/></Surfaces></LandXML>')).toThrow(/surface in it is not drawn/);
    expect(() => readAlignments('<LandXML version="1.2"><Units>')).toThrow(/isn't complete XML/);
  });
});
