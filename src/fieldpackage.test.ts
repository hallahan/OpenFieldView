// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { madeUpDrawing } from './dwg/fixture.js';
import { buildPackage, choosePoints, isPackageMade, jobUnit, modelDxf, nameMatcher, sketchDxf, starterJobXml, systemProblem, type FieldPackage, type PackageBookFile } from './fieldpackage';
import { drawingFrom } from './c3d';
import { parseJxl } from './jxl';

// A made-up job in the shape Trimble Access and Trimble Business Center export.
const ENV = `<Environment>
    <CoordinateSystem>
      <SystemName>United States/NAD83/CA SRS</SystemName>
      <ZoneName>California zone 3</ZoneName>
      <DatumName>NAD83 2011</DatumName>
      <Ellipsoid><EarthRadius>6378137</EarthRadius><Flattening>0.00335281068118</Flattening></Ellipsoid>
      <Projection>
        <Type>Lambert2Parallel</Type>
        <CentralLatitude>36.5</CentralLatitude>
        <CentralLongitude>-120.5</CentralLongitude>
        <FalseNorthing>500000</FalseNorthing>
        <FalseEasting>2000000</FalseEasting>
        <Parallel1>38.433333333333</Parallel1>
        <Parallel2>37.066666666667</Parallel2>
      </Projection>
      <LocalSite><Type>Grid</Type></LocalSite>
      <Datum><Type>ThreeParameter</Type><ReferenceGlobalFrameName>NAD83(2011)</ReferenceGlobalFrameName><ReferenceGlobalFrameEpoch>2010</ReferenceGlobalFrameEpoch></Datum>
    </CoordinateSystem>
    <DisplaySettings><DistanceUnits>USSurveyFeet</DistanceUnits></DisplaySettings>
    <JobProperties><Reference>Someone else's job</Reference></JobProperties>
    <AssociatedFiles><FeatureCodeLibrary>Old.fxl</FeatureCodeLibrary></AssociatedFiles>
  </Environment>`;

const point = (name: string, n: number, e: number, z: number, extra = '') =>
  `<Point><ID>0000${name.length}</ID><Name>${name}</Name><LinkId>9</LinkId><Code>CTRLP</Code>${extra}<Grid><North>${n}</North><East>${e}</East><Elevation>${z}</Elevation></Grid></Point>`;

const JOB = `<?xml version="1.0" encoding="UTF-8"?>
<JOBFile jobName="Made up" version="6.34" product="Trimble Business Center" productVersion="44.0" controllerSerialNumber="X1" TimeStamp="2026-01-01T00:00:00">
  <FieldBook/>
  <Reductions>
    ${point('CP1', 600000, 1860000, 30, '<SurveyMethod>KeyedIn</SurveyMethod><Classification>Normal</Classification>')}
    ${point('CP2', 600100, 1860100, 31, '<Classification>Control</Classification>')}
    ${point('100', 600050, 1860050, 32, '<SurveyMethod>RTK</SurveyMethod><Classification>Normal</Classification>')}
    ${point('101', 600060, 1860060, 33, '<SurveyMethod>RTK</SurveyMethod><Classification>Normal</Classification>')}
    <Point><ID>00000099</ID><Name>G</Name><Code/><Grid><North/><East/><Elevation/></Grid></Point>
  </Reductions>
  ${ENV}
</JOBFile>`;

const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
const reductions = (doc: Document) => Array.from(doc.getElementsByTagName('Reductions')[0].children);
const enc = (s: string) => new TextEncoder().encode(s);

describe('nameMatcher', () => {
  it('takes names, ranges and wildcards', () => {
    const m = nameMatcher('CP*, 100-105; BM 5\n2000 to 2002');
    expect(['CP1', 'cp22', '100', '105', 'bm 5', '2001'].every(m)).toBe(true);
    expect(['106', 'BM5', 'XCP1', '99'].some(m)).toBe(false);
  });
});

describe('choosePoints', () => {
  const all = reductions(xml(JOB));
  it('leaves out points with no position', () => {
    expect(choosePoints(all, { take: 'all' }).map((p) => p.querySelector('Name')!.textContent)).toEqual(['CP1', 'CP2', '100', '101']);
  });
  it('takes control and keyed-in points', () => {
    expect(choosePoints(all, { take: 'control' }).map((p) => p.querySelector('Name')!.textContent)).toEqual(['CP1', 'CP2']);
  });
  it('takes points by name', () => {
    expect(choosePoints(all, { take: 'listed', names: '101, CP2' }).map((p) => p.querySelector('Name')!.textContent)).toEqual(['CP2', '101']);
  });
});

describe('starterJobXml', () => {
  const system = xml(JOB);
  const made = starterJobXml({
    name: 'Topo north',
    system,
    points: [...choosePoints(reductions(system), { take: 'control' }), { name: 'S1', code: 'IP', north: 600200, east: 1860200, elevation: 40 }, { name: 'cp1', code: '', north: 1, east: 1 }],
    library: 'CSAC.fxl',
    maps: ['Design.dxf'],
    now: new Date('2026-12-20T12:00:00Z'),
  });
  const out = xml(made.text);

  it('is a JobXML file with an empty FieldBook, the points, and the coordinate system', () => {
    const root = out.documentElement;
    expect(root.getAttribute('jobName')).toBe('Topo north');
    expect(root.getAttribute('product')).toBe('Trimble Business Center');
    expect(root.hasAttribute('controllerSerialNumber')).toBe(false);
    expect(root.getElementsByTagName('FieldBook')[0].children.length).toBe(0);
    expect(made.points).toBe(3);
    expect(made.duplicates).toEqual(['cp1']);
    expect(root.getElementsByTagName('LinkId').length).toBe(0);
    const ids = Array.from(root.querySelectorAll('Reductions > Point > ID')).map((e) => e.textContent);
    expect(new Set(ids).size).toBe(3);
    expect(root.querySelector('Environment > CoordinateSystem > Projection > Type')!.textContent).toBe('Lambert2Parallel');
    expect(root.querySelector('Environment > JobProperties')).toBeNull();
    expect(root.querySelector('AssociatedFiles > FeatureCodeLibrary')!.textContent).toBe('CSAC.fxl');
    expect(root.querySelector('AssociatedFiles > ActiveMapFiles > File')!.textContent).toBe('Design.dxf');
    expect(isPackageMade(made.text)).toBe(true);
  });

  it('reads back as the same points in the same coordinate system', () => {
    const doc = parseJxl(made.text);
    expect(doc.points.map((p) => p.name)).toEqual(['CP1', 'CP2', 'S1']);
    expect(doc.points[2].coords.north).toBeCloseTo(600200, 6);
    expect(doc.crs.projection?.proj4).toContain('+proj=lcc');
  });

  it('keeps the source library when none is chosen', () => {
    const again = xml(starterJobXml({ name: 'A', system, points: [], maps: [], now: new Date() }).text);
    expect(again.querySelector('FeatureCodeLibrary')!.textContent).toBe('Old.fxl');
  });

  it("won't take a coordinate system from a file that doesn't carry all of it", () => {
    const thin = xml(JOB.replace(/<Projection>[\s\S]*<\/Projection>/, '').replace(/<Datum>[\s\S]*?<\/Datum>/, ''));
    expect(systemProblem(thin)).toMatch(/whole coordinate system/);
    expect(() => starterJobXml({ name: 'A', system: thin, points: [], maps: [], now: new Date() })).toThrow();
  });

  it('knows the job unit', () => {
    expect(jobUnit(system)).toBe('sft');
  });
});

describe('drawings', () => {
  it('turns a drawing into a DXF that says the package made it', () => {
    const dwg = drawingFrom(madeUpDrawing({ layers: [{ name: 'EOP' }], entities: [{ type: 'line', a: [0, 0], b: [10, 5], layer: 'EOP' }] }));
    const bytes = modelDxf(dwg.model(), 'sft');
    const text = new TextDecoder().decode(bytes);
    expect(isPackageMade(bytes)).toBe(true);
    expect(text).toContain('LINE');
    expect(text).toContain('EOP');
    expect(text.indexOf('EOF')).toBeGreaterThan(0);
  });

  it('puts the sketch on the grid in the job unit', () => {
    const sketch = JSON.stringify({
      openfieldview: 'sketch',
      version: 1,
      features: [
        { id: 'a', kind: 'line', frame: 'grid', coords: [[0, 0], [1200 / 3937, 0]] },
        { id: 'b', kind: 'point', frame: 'map', coords: [[-122, 37.8]] },
      ],
    });
    const off = sketchDxf(sketch, 'sft');
    expect(off.features).toBe(1);
    expect(off.skipped).toBe(1);
    const on = sketchDxf(sketch, 'm', () => [5, 6]);
    expect(on.features).toBe(2);
    expect(new TextDecoder().decode(on.bytes)).toContain('POINT');
  });
});

describe('buildPackage', () => {
  const files: PackageBookFile[] = [
    { logicalId: 'job', name: 'Control.jxl' },
    { logicalId: 'csv', name: 'Stakeout.csv' },
    { logicalId: 'dxf', name: 'Design.dxf' },
  ];
  const content: Record<string, Uint8Array> = {
    job: enc(JOB),
    csv: enc('S1,600200,1860200,40,IP\nS2,600210,1860210,41,IP\n'),
    dxf: enc('0\nSECTION\n0\nEOF\n'),
  };
  const spec: FieldPackage = {
    version: 1,
    project: '12-345 Bridge',
    library: 'shared:CSAC',
    files: ['dxf', 'gone'],
    jobs: [{ name: 'Control', system: 'job', points: [{ file: 'job', take: 'control' }, { file: 'csv', take: 'listed', names: 'S2' }] }],
  };

  it('makes the job, copies the files and the library, and says what is missing', async () => {
    const built = await buildPackage(spec, {
      files,
      load: async (f) => content[f.logicalId],
      shared: async (name) => (name === 'CSAC' ? enc('<FeatureCodingDefinitions/>') : undefined),
      projection: { input: 'EPSG:6417', proj4: '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000 +y_0=500000 +ellps=GRS80 +units=m +no_defs', units: 'm', order: 'PNEZD' },
      now: new Date('2026-12-20T12:00:00Z'),
    });
    expect(built.files.map((f) => `${f.folder}/${f.name}/${f.made}`)).toEqual(['system/CSAC.fxl/false', 'project/Design.dxf/false', 'project/Control.jxl/true']);
    expect(built.notes).toEqual(['A file chosen for the package is no longer in the field book.']);
    const job = parseJxl(new TextDecoder().decode(built.files[2].data));
    expect(job.points.map((p) => p.name)).toEqual(['CP1', 'CP2', 'S2']);
    expect(job.points[2].coords.north).toBeCloseTo(600210, 6);
    const doc = xml(new TextDecoder().decode(built.files[2].data));
    expect(doc.querySelector('FeatureCodeLibrary')!.textContent).toBe('CSAC.fxl');
    expect(doc.querySelector('ActiveMapFiles > File')!.textContent).toBe('Design.dxf');
  });
});
