// @vitest-environment jsdom
//
// A small TBC project built field by field, the way TBC writes one, so the
// reader is tested without client data. src/vce.compare.test.ts checks it
// against real projects when they're at hand.

import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { zip } from './fixtures/zip';
import { projectGrid } from './projection';
import { isVce, parseVce, readCsib, readVce, vceToJxl } from './vce';

// ---------------------------------------------------------------- writer

class Out {
  bytes: number[] = [];
  u8(v: number) {
    this.bytes.push(v & 0xff);
  }
  u16(v: number) {
    this.u8(v);
    this.u8(v >> 8);
  }
  u32(v: number) {
    for (let i = 0; i < 4; i++) this.u8(v >>> (8 * i));
  }
  f64(v: number) {
    const b = new Uint8Array(new Float64Array([v]).buffer);
    for (const x of b) this.u8(x);
  }
  tag(t: string) {
    this.u8(t.charCodeAt(0));
    this.u8(t.charCodeAt(1));
  }
  str(s: string) {
    const b = new TextEncoder().encode(s);
    let n = b.length;
    while (n >= 0x80) {
      this.u8((n & 0x7f) | 0x80);
      n >>= 7;
    }
    this.u8(n);
    for (const x of b) this.u8(x);
  }
  cstr(s: string) {
    for (const x of new TextEncoder().encode(s)) this.u8(x);
    this.u8(0);
  }
}

type Value =
  | { f64: number }
  | { i32: number }
  | { u32: number }
  | { str: string }
  | { bool: boolean }
  | { f64s: number[] }
  | { serials: number[] }
  | { u8s: number[] }
  | { i16s: number[] }
  | { struct: Fields }
  | { structs: Fields[] };
type Fields = Record<string, Value>;

const names = new Map<string, number>();
const fieldId = (name: string) => {
  if (!names.has(name)) names.set(name, names.size + 1);
  return names.get(name)!;
};

function writeFields(o: Out, fields: Fields) {
  for (const [name, v] of Object.entries(fields)) {
    o.tag('MF');
    const type = 'f64' in v ? 1 : 'i32' in v ? 2 : 'u32' in v ? 3 : 'str' in v ? 4 : 'bool' in v ? 6 : 'f64s' in v ? 7 : 'serials' in v ? 12 : 'u8s' in v ? 17 : 'i16s' in v ? 18 : 'struct' in v ? 14 : 16;
    o.u16(type);
    o.u32(fieldId(name));
    if ('f64' in v) o.f64(v.f64);
    else if ('i32' in v) o.u32(v.i32);
    else if ('u32' in v) o.u32(v.u32);
    else if ('str' in v) o.str(v.str);
    else if ('bool' in v) o.u8(v.bool ? 1 : 0);
    else if ('f64s' in v) {
      o.u32(1);
      o.u32(v.f64s.length);
      v.f64s.forEach((x) => o.f64(x));
    } else if ('serials' in v) {
      o.u32(1);
      o.u32(v.serials.length);
      v.serials.forEach((x) => o.u32(x));
    } else if ('u8s' in v) {
      o.u32(1);
      o.u32(v.u8s.length);
      v.u8s.forEach((x) => o.u8(x));
    } else if ('i16s' in v) {
      o.u32(1);
      o.u32(v.i16s.length);
      v.i16s.forEach((x) => o.u16(x & 0xffff));
    } else if ('struct' in v) writeStruct(o, v.struct);
    else {
      o.u32(1);
      o.u32(v.structs.length);
      v.structs.forEach((s) => writeStruct(o, s));
    }
  }
}

function writeStruct(o: Out, fields: Fields) {
  o.tag('bs');
  o.u32(Object.keys(fields).length);
  writeFields(o, fields);
  o.tag('cq');
}

const CLASSES = ['Project', 'CSDContainer', 'FeatureCode', 'Point', 'RDTSObservation', 'RDCoordinate', 'CompResultBlock', 'StakedPoint', 'LineFeatureDefinition', 'LineFeature', 'Linestring'];

function parts(objects: { serial: number; cls: string; fields: Fields }[]) {
  const data = new Out();
  data.tag('SG');
  for (const obj of objects) {
    data.tag('{<');
    data.u32(obj.serial);
    data.u32(1);
    data.u32(CLASSES.indexOf(obj.cls) + 1);
    data.u32(Object.keys(obj.fields).length);
    writeFields(data, obj.fields);
    data.tag('>}');
    data.u32(obj.serial);
  }
  data.tag('TE');
  const fieldNames = new Out();
  fieldNames.u32(names.size);
  for (const [name, id] of names) {
    fieldNames.str(name);
    fieldNames.u32(id);
  }
  const guids = new Out();
  guids.u32(CLASSES.length);
  CLASSES.forEach((c, i) => {
    guids.str(`00000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
    guids.u32(i + 1);
    guids.str(`Trimble.Vce.Test.${c}, Trimble.Vce.Test, Version=1.0.0.0`);
  });
  return { data: data.bytes, names: fieldNames.bytes, classes: guids.bytes };
}

function project(objects: Parameters<typeof parts>[0]): Uint8Array {
  const { data, names, classes } = parts(objects);
  return zip({
    '[Content_Types].xml': '<Types/>',
    ObjectData: new Uint8Array(data),
    FieldNames: new Uint8Array(names),
    ComponentGuids: new Uint8Array(classes),
    FileStatus: new Uint8Array([6, 0, 0, 0, 1]),
  });
}

/** The same objects as TBC writes them when they're copied out of a project: a .vcl. */
function copied(objects: Parameters<typeof parts>[0]): Uint8Array {
  const { data, names, classes } = parts(objects);
  const o = new Out();
  o.str('Trimble VCL\n');
  o.u32(1);
  o.u8(1);
  const start = o.bytes.length + 8;
  o.u32(start + data.length);
  o.u32(start + data.length + names.length);
  return Uint8Array.from([...o.bytes, ...data, ...names, ...classes]);
}

// ---------------------------------------------------------------- the project

const RAD = Math.PI / 180;
const NULL = 1e308;

/** California zone 3 with a small site calibration, as TBC stores it. */
/** `location`: the project has a location, with a height. `parallels`: standard parallels, 2 or 1. */
function csib({ location = true, parallels = 2 } = {}): Uint8Array {
  const o = new Out();
  for (const c of 'TNL CSIB') o.u8(c.charCodeAt(0));
  o.f64(11.1);
  o.cstr('United States/NAD83/CA SRS');
  o.u8(0);
  o.cstr('CSRN25 California zone 3');
  o.u8(0);
  o.cstr('Default');
  for (let i = 0; i < 29; i++) o.u8(0);
  o.u8(1);
  o.u8(1);
  o.u8(0);
  o.u8(0);
  o.cstr('CSRN2025 (NAD83 2011)');
  o.u8(0);
  o.cstr('Ellipsoid from Data Collector');
  o.u8(0);
  o.f64(6378137);
  o.f64(6356752.314140371);
  o.f64(-0);
  o.f64(-0);
  o.f64(-0);
  o.u8(4);
  o.cstr('CSRN25 California zone 3');
  o.u8(0);
  [36.5 * RAD, -120.5 * RAD, 500000, 2000000, parallels === 2 ? 1 : 0.9999, 1, 0, 0].forEach((v) => o.f64(v));
  o.u8(location ? 1 : 0);
  if (location) {
    o.u8(0);
    o.f64(NULL);
    o.f64(NULL);
    o.f64(3.96);
  }
  o.f64(0);
  o.u8(0);
  o.u8(0);
  o.u8(parallels);
  if (parallels === 2) {
    o.f64((38 + 26 / 60) * RAD);
    o.f64((37 + 4 / 60) * RAD);
  }
  o.u8(1);
  o.cstr('Geoid Grid');
  o.u8(0);
  o.cstr('GEOID18 (Conus)');
  o.u8(0);
  o.cstr('g18us.ggf');
  o.u8(1);
  o.cstr('Default');
  o.u8(0);
  [622000, 1851000, 0.1, -0.05, 0, 1].forEach((v) => o.f64(v));
  o.u8(1);
  o.cstr('Default');
  o.u8(0);
  [626000, 1863000, -0.04, 0, 0].forEach((v) => o.f64(v));
  return new Uint8Array(o.bytes);
}

const H = '54816a51-6edd-4df2-a738-dde010be18b4';
const EL = '7936f1f8-d0a4-40e4-8233-d52be11147a0';
const gridResult = (serial: number, n: number, e: number, z: number, type: string, obs?: string): Fields => ({
  Type: { str: `Trimble.Vce.Data.Results.ComputationEngine.${type}` },
  m_MyBase: {
    struct: {
      m_PointSerial: { u32: serial },
      m_Result: {
        struct: {
          ResultCoordinate: {
            struct: {
              m_CoordSystem: { i32: 2 },
              Components: {
                structs: [
                  { 'Component.GUID': { str: H }, Component: { struct: { m_Position: { f64s: [n, e] } } } },
                  { 'Component.GUID': { str: EL }, Component: { struct: { m_Position: { f64s: [z] } } } },
                ],
              },
            },
          },
        },
      },
      m_IsResultant: { bool: true },
    },
  },
  ...(obs && { m_ObsData: { struct: { Type: { str: `Trimble.Vce.Data.Results.ComputationEngine.${obs}` } } } }),
});

const attr = (type: string, name: string, value: string): Fields => ({ Type: { str: type }, m_Name: { str: name }, m_Value: { str: value } });

const base: Parameters<typeof project>[0] = [
  { serial: 1, cls: 'Project', fields: { ProjectProperties: { struct: { m_strCreated: { str: '12/01/2026 07:23:45' }, m_strVerticalDatum: { str: 'NAVD88' } } } } },
  {
    serial: 2,
    cls: 'CSDContainer',
    fields: {
      CSD: {
        struct: {
          CSIB: { str: Array.from(csib()).join(' ') },
          m_CoordinateSystemName: { str: 'United States/NAD83/CA SRS' },
          m_ZoneName: { str: 'CSRN25 California zone 3' },
          m_ReferenceGlobalFrameName: { str: 'NAD83(2011)' },
          m_ReferenceGlobalFrameEpoch: { f64: 2025 },
        },
      },
    },
  },
];

const bytes = project([
  ...base,
  { serial: 10, cls: 'FeatureCode', fields: { m_Code: { str: 'CTRLP' }, m_AttributeCollection: { struct: { m_List: { structs: [attr('String', 'Desc_1', 'IRON PIPE'), attr('List', 'Accuracy', 'Project control')] } } } } },
  { serial: 11, cls: 'FeatureCode', fields: { m_Code: { str: 'TOC BL' }, m_AttributeCollection: { struct: { m_List: { structs: [attr('List', 'Material', 'Concrete')] } } } } },
  { serial: 20, cls: 'Point', fields: { m_PointID: { str: 'CP1' }, m_FeatureCodeHosts: { serials: [10] }, m_FeatureSerialNumber: { u32: 0 }, m_Description1: { str: '' } } },
  { serial: 21, cls: 'Point', fields: { m_PointID: { str: '1001' }, m_FeatureCodeHosts: { serials: [] }, m_FeatureSerialNumber: { u32: 0 } } },
  { serial: 22, cls: 'Point', fields: { m_PointID: { str: '1002' }, cstm_corner0: { u8s: [1, 255] }, m_iMaterial: { i16s: [-1, 7] }, m_FeatureCodeHosts: { serials: [] }, m_FeatureSerialNumber: { u32: 0 } } },
  {
    serial: 30,
    cls: 'RDTSObservation',
    fields: {
      Dependencies: { serials: [20, 21, 11] },
      ImportID: { str: '000003fa' },
      m_PointID: { str: '1001' },
      m_TimeStampLocal: { str: '12/01/2026 13:04:58' },
      m_Status: { i32: 0 },
      m_TargetHeight: { f64: 1.5 },
      m_PrismConstant: { f64: -0.035 },
      m_HzCircleReading: { f64: 90 * RAD },
      m_VCircleReading: { f64: 90 * RAD },
      m_EDMDistance: { f64: 12.345 },
    },
  },
  // A shot deleted on the controller: TBC has no coordinate for its point.
  { serial: 31, cls: 'RDCoordinate', fields: { Dependencies: { serials: [22] }, m_PointID: { str: '1002' }, m_Status: { i32: 1 } } },
  {
    serial: 40,
    cls: 'CompResultBlock',
    fields: {
      m_Events: {
        structs: [
          gridResult(20, 619300, 1843400, 2.1, 'PointDerivedFromProjectCoordinate'),
          gridResult(21, 619300, 1843412.345, 2.0, 'PointDerivedFromSingleStation', 'ReducedTSObservation'),
          { Type: { str: 'Trimble.Vce.Data.Results.ComputationEngine.PartiallyComputedPointWarning' }, m_PointSerial: { u32: 21 } },
        ],
      },
    },
  },
  {
    serial: 50,
    cls: 'StakedPoint',
    fields: {
      m_PointID: { str: 'CP1-1' },
      m_FeatureCodeHosts: { serials: [] },
      m_FeatureSerialNumber: { u32: 0 },
      Coordinates: {
        structs: [{ 'Coordinate.GUID': { str: '1b3bec97-cc75-4367-89fc-7939abda70d4' }, Coordinate: { struct: { 'm_Point.x': { f64: 1843400.01 }, 'm_Point.y': { f64: 619300.02 }, 'm_Point.z': { f64: 2.09 } } } }],
      },
    },
  },
  // A line drawn in TBC: straight from CP1 to 1001, then a smooth curve to CP1-1.
  { serial: 60, cls: 'LineFeatureDefinition', fields: { m_Code: { str: 'TOC' } } },
  { serial: 61, cls: 'LineFeature', fields: { m_Definition: { u32: 60 } } },
  {
    serial: 62,
    cls: 'Linestring',
    fields: {
      m_name: { str: 'Curb' },
      m_Closed: { bool: false },
      m_FeatureSerialNumber: { u32: 61 },
      m_Elements: {
        structs: [
          { IElementTypeId: { i32: 4 }, m_PointSerialNumber: { u32: 20 } },
          { IElementTypeId: { i32: 4 }, m_PointSerialNumber: { u32: 21 } },
          { IElementTypeId: { i32: 17 }, m_PointSerialNumber: { u32: 50 } },
        ],
      },
    },
  },
]);

// ---------------------------------------------------------------- tests

describe('VCE', () => {
  it('is recognized by its parts, not its name', () => {
    expect(isVce(bytes)).toBe(true);
    expect(isVce(zip({ 'doc.kml': '<kml/>' }))).toBe(false);
    expect(isVce(new TextEncoder().encode('<JOBFile/>'))).toBe(false);
  });

  it('decodes the object database', async () => {
    const v = await readVce(bytes);
    expect(v.objects.map((o) => o.type)).toEqual(['Project', 'CSDContainer', 'FeatureCode', 'FeatureCode', 'Point', 'Point', 'Point', 'RDTSObservation', 'RDCoordinate', 'CompResultBlock', 'StakedPoint', 'LineFeatureDefinition', 'LineFeature', 'Linestring']);
    expect(v.bySerial.get(20)?.fields.m_PointID).toBe('CP1');
    expect(v.bySerial.get(30)?.fields.m_EDMDistance).toBe(12.345);
    // Arrays of bytes and of 16-bit integers, as a surface has.
    expect(v.bySerial.get(22)?.fields).toMatchObject({ cstm_corner0: [1, 255], m_iMaterial: [-1, 7] });
  });

  it('reads the same objects copied out to a .vcl', async () => {
    const point = { serial: 20, cls: 'Point', fields: { m_PointID: { str: 'CP1' } } };
    const file = copied([point]);
    expect(isVce(file)).toBe(true);
    expect((await readVce(file)).objects).toEqual((await readVce(project([point]))).objects);
  });

  it('places points TBC never computed by the coordinates they were given', async () => {
    const component = (guid: string, quality: number, at: number[]): Fields => ({ 'Component.GUID': { str: guid }, Component: { struct: { m_Quality: { i32: quality }, m_Position: { f64s: at } } } });
    const imported = (n: number, e: number, z: number, quality: number): Fields => ({
      'Coordinate.GUID': { str: 'a66281ba-ffa3-4a8b-b219-a99f6d34a3dc' },
      Coordinate: { struct: { m_CoordSystem: { i32: 2 }, Components: { structs: [component(H, quality, [n, e]), component(EL, quality, [z])] } } },
    });
    const drawn: Fields = {
      'Coordinate.GUID': { str: '9a4758fd-ce6b-464c-86d2-c41e79436a9f' },
      Coordinate: { struct: { 'm_Point.x': { f64: 1863020 }, 'm_Point.y': { f64: 626020 }, 'm_Point.z': { f64: NaN } } },
    };
    const doc = await parseVce(
      project([
        ...base,
        // Of two coordinates, the better one, though it came first.
        { serial: 20, cls: 'Point', fields: { m_PointID: { str: 'IMPORTED' }, Coordinates: { structs: [imported(626010, 1863010, 5, 3000), imported(626011, 1863011, 6, 1000)] } } },
        { serial: 21, cls: 'Point', fields: { m_PointID: { str: 'DRAWN' }, Coordinates: { structs: [drawn] } } },
        // A point drawn in CAD isn't a survey point.
        { serial: 22, cls: 'Point', fields: { m_Point0: { struct: { x: { f64: 1863000 }, y: { f64: 626000 } } } } },
      ]),
    );
    expect(doc.points.map((p) => [p.name, p.type, p.coords.north, p.coords.east, p.coords.elevation])).toEqual([
      ['IMPORTED', 'Keyed in', 626010, 1863010, 5],
      ['DRAWN', 'Keyed in', 626020, 1863020, undefined],
    ]);
  });

  it('reads the coordinate system blob', () => {
    const c = readCsib(csib());
    expect(c.datumName).toBe('CSRN2025 (NAD83 2011)');
    expect(c.projection).toMatchObject({ type: 'Lambert2Parallel', falseNorthing: 500000, falseEasting: 2000000 });
    expect(c.projectHeight).toBe(3.96);
    expect(c.geoid).toEqual({ name: 'GEOID18 (Conus)', file: 'g18us.ggf' });
    expect(c.horizontal).toMatchObject({ translationNorth: 0.1, translationEast: -0.05, scale: 1 });
    expect(c.vertical).toMatchObject({ constant: -0.04 });
  });

  it('reads the coordinate system of a project with no location, and one with a single parallel', () => {
    const c = readCsib(csib({ location: false }));
    expect(c.projection?.parallel1).toBeCloseTo((38 + 26 / 60) * RAD, 12);
    expect(c.projection?.parallel2).toBeCloseTo((37 + 4 / 60) * RAD, 12);
    expect(c.projectHeight).toBeUndefined();
    expect(c.horizontal).toMatchObject({ translationNorth: 0.1 });

    const one = readCsib(csib({ location: false, parallels: 1 }));
    expect(one.projection).toMatchObject({ type: 'Lambert1Parallel', scale: 0.9999, falseEasting: 2000000 });
    expect(one.geoid?.file).toBe('g18us.ggf');
  });

  it("gives each point TBC's coordinate, codes and attributes", async () => {
    const doc = await parseVce(bytes, { jobName: 'Bridge' });
    expect(doc.job.jobName).toBe('Bridge');
    const byName = new Map(doc.points.map((p) => [p.name, p]));
    expect([...byName.keys()]).toEqual(['CP1', '1001', 'CP1-1']);

    const cp = byName.get('CP1')!;
    expect(cp.coords).toMatchObject({ north: 619300, east: 1843400, elevation: 2.1 });
    expect(cp.code).toBe('CTRLP');
    expect(cp.type).toBe('Keyed in');
    expect(cp.features).toEqual([{ name: 'CTRLP', attributes: { Desc_1: 'IRON PIPE', Accuracy: 'Project control' } }]);

    // A shot: its code comes from the observation, and the raw reading is kept.
    const shot = byName.get('1001')!;
    expect(shot.code).toBe('TOC BL');
    expect(shot.features).toEqual([{ name: 'TOC', attributes: { Material: 'Concrete' } }]);
    expect(shot.type).toBe('Total station');
    expect(shot.coords.east).toBe(1843412.345);
    expect(shot.attributes['FieldBook.Circle.EDMDistance']).toBe('12.345');
    expect(shot.attributes['FieldBook.Station']).toBe('CP1');
    expect(shot.attributes['FieldBook.JobRecordID']).toBe('000003fa');
    expect(shot.stored).toBe('2026-12-01T13:04:58');

    expect(byName.get('CP1-1')!.coords).toMatchObject({ north: 619300.02, east: 1843400.01, elevation: 2.09 });
  });

  it('places points with the project calibration taken off', async () => {
    const doc = await parseVce(bytes);
    expect(doc.crs.adjustment).toMatchObject({ translationNorth: 0.1, translationEast: -0.05 });
    projectGrid(doc.points, doc.crs.projection!.proj4, doc.crs.adjustment);
    const cp = doc.points.find((p) => p.name === 'CP1')!;
    const [lon, lat] = proj4(doc.crs.projection!.proj4, 'EPSG:4326', [1843400 + 0.05, 619300 - 0.1]);
    expect(cp.coords.lat).toBeCloseTo(lat, 9);
    expect(cp.coords.lon).toBeCloseTo(lon, 9);
  });

  it('writes the coordinate system, calibration and library into JobXML', async () => {
    const jxl = vceToJxl(await readVce(bytes));
    expect(jxl).toContain('<DatumName>CSRN2025 (NAD83 2011)</DatumName>');
    expect(jxl).toContain('<ReferenceGlobalFrameEpoch>2025.00</ReferenceGlobalFrameEpoch>');
    expect(jxl).toContain('<GeoidName>GEOID18 (Conus)</GeoidName>');
    expect(jxl).toMatch(/<Deleted>true<\/Deleted>/);
  });

  it("keeps the lines drawn in TBC, with their smooth segments", async () => {
    const doc = await parseVce(bytes);
    const ids = new Map(doc.points.map((p) => [p.id, p.name]));
    expect(doc.linestrings).toHaveLength(1);
    const [l] = doc.linestrings!;
    expect(l).toMatchObject({ name: 'Curb', code: 'TOC', closed: false });
    expect(l.vertices.map((v) => [ids.get(v.id), v.smooth])).toEqual([
      ['CP1', false],
      ['1001', false],
      ['CP1-1', true],
    ]);
  });
});
