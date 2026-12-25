// Schemas for the plain AutoCAD objects the writer creates (ODA DWG spec ch. 20, R2010+ paths).
// Each one is checked by test/codec.test.js: decode then encode must give back the stored bits of
// every object of that type in AutoCAD-saved sample drawings.

import { writeDD } from './schema.js';

export const TYPE_NUMS = {
  TEXT: 1, ATTRIB: 2, ATTDEF: 3, BLOCK: 4, ENDBLK: 5, SEQEND: 6, INSERT: 7, ARC: 17, CIRCLE: 18, LINE: 19,
  POINT: 27, SOLID: 31, VIEWPORT: 34, ELLIPSE: 35, DICTIONARY: 42, MTEXT: 44, BLOCK_CONTROL: 48, BLOCK_HEADER: 49,
  LAYER_CONTROL: 50, LAYER: 51, STYLE_CONTROL: 52, STYLE: 53, LTYPE_CONTROL: 56, LTYPE: 57, APPID_CONTROL: 66,
  APPID: 67, DIMSTYLE_CONTROL: 68, LWPOLYLINE: 77, HATCH: 78, LAYOUT: 82,
};

const ver = (n) => (o, ctx) => ctx.ver >= n;
// R2007+: name, then one BS of DXF-70 style flags (16 xref-dependent, 32 resolved, 64 referenced)
const TABLE = [['TV', 'name'], ['BS', 'flags']];
const CONTROL = [['BL', 'count'], ['H*', 'entries', (o) => o.count]];

const TEXT_BODY = [
  ['RC', 'dataFlags'],
  { if: (o) => !(o.dataFlags & 1), then: [['RD', 'elevation']] },
  ['2RD', 'insert'],
  { if: (o) => !(o.dataFlags & 2), then: [['2DD', 'align', (o) => o.insert]] },
  ['BE', 'extrusion'], ['BT', 'thickness'],
  { if: (o) => !(o.dataFlags & 4), then: [['RD', 'oblique']] },
  { if: (o) => !(o.dataFlags & 8), then: [['RD', 'rotation']] },
  ['RD', 'height'],
  { if: (o) => !(o.dataFlags & 0x10), then: [['RD', 'widthFactor']] },
  ['TV', 'text'],
  { if: (o) => !(o.dataFlags & 0x20), then: [['BS', 'generation']] },
  { if: (o) => !(o.dataFlags & 0x40), then: [['BS', 'halign']] },
  { if: (o) => !(o.dataFlags & 0x80), then: [['BS', 'valign']] },
];

const LWPL = [
  ['BS', 'flag'],
  { if: (o) => o.flag & 4, then: [['BD', 'constWidth']] },
  { if: (o) => o.flag & 8, then: [['BD', 'elevation']] },
  { if: (o) => o.flag & 2, then: [['BD', 'thickness']] },
  { if: (o) => o.flag & 1, then: [['3BD', 'normal']] },
  ['BL', 'numPoints'],
  { if: (o) => o.flag & 16, then: [['BL', 'numBulges']] },
  { if: (o) => o.flag & 1024, then: [['BL', 'numIds']] },
  { if: (o) => o.flag & 32, then: [['BL', 'numWidths']] },
  { custom: {
    read(ctx, o) {
      o.points = [];
      for (let i = 0; i < o.numPoints; i++) {
        if (i === 0) o.points.push({ x: ctx.r.RD(), y: ctx.r.RD() });
        else { const p = o.points[i - 1]; o.points.push({ x: ctx.r.DD(p.x), y: ctx.r.DD(p.y) }); }
      }
    },
    write(ctx, o) {
      o.points.forEach((q, i) => {
        if (i === 0) { ctx.w.RD(q.x); ctx.w.RD(q.y); } else { const p = o.points[i - 1]; writeDD(ctx.w, q.x, p.x); writeDD(ctx.w, q.y, p.y); }
      });
    },
  } },
  { loop: (o) => (o.flag & 16 ? o.numBulges : 0), as: 'bulges', fields: [['BD', 'v']] },
  { loop: (o) => (o.flag & 1024 ? o.numIds : 0), as: 'ids', fields: [['BL', 'v']] },
  { loop: (o) => (o.flag & 32 ? o.numWidths : 0), as: 'widths', fields: [['BD', 'start'], ['BD', 'end']] },
];

const ATT_COMMON = [
  ['RC', 'version'],
  ['RC', 'attType'],
  { if: (o) => o.attType > 1, then: [{ custom: { read() { throw new Error('multiline attributes not supported'); }, write() { throw new Error('multiline attributes not supported'); } } }] },
  ['TV', 'tag'], ['BS', 'fieldLength'], ['RC', 'flags'], ['B', 'lockPosition'],
];

const PLOTSETTINGS = [
  ['TV', 'pageSetupName'], ['TV', 'printerConfig'], ['BS', 'plotFlags'],
  ['BD', 'marginLeft'], ['BD', 'marginBottom'], ['BD', 'marginRight'], ['BD', 'marginTop'],
  ['BD', 'paperWidth'], ['BD', 'paperHeight'], ['TV', 'paperSize'], ['2BD', 'plotOrigin'],
  ['BS', 'paperUnits'], ['BS', 'plotRotation'], ['BS', 'plotType'], ['2BD', 'windowMin'], ['2BD', 'windowMax'],
  ['BD', 'realWorldUnits'], ['BD', 'drawingUnits'], ['TV', 'styleSheet'], ['BS', 'scaleType'], ['BD', 'scaleFactor'],
  ['2BD', 'paperImageOrigin'], ['BS', 'shadePlotMode'], ['BS', 'shadePlotResLevel'], ['BS', 'shadePlotDpi'],
  ['H', 'plotViewH'],
];

export const SCHEMAS = {
  BLOCK_CONTROL: [...CONTROL, ['H', 'modelSpace'], ['H', 'paperSpace']],
  LAYER_CONTROL: CONTROL,
  STYLE_CONTROL: CONTROL,
  LTYPE_CONTROL: [...CONTROL, ['H', 'byLayer'], ['H', 'byBlock']],
  APPID_CONTROL: CONTROL,
  LAYER: [...TABLE,
    ['BS', 'values'], // 1 frozen, 2 off, 4 frozen in new viewports, 8 locked, 16 plot, lineweight << 5
    ['CMC', 'color'],
    ['H', 'xrefBlock'], ['H', 'plotStyle'], ['H', 'material'], ['H', 'ltype'], ['H', 'unknownH']],
  STYLE: [...TABLE,
    // Seen: AutoCAD 2027 reads the first bit as a shape file (flag 1) and the second as vertical (flag 4).
    ['B', 'isShape'], ['B', 'vertical'], ['BD', 'fixedHeight'], ['BD', 'widthFactor'], ['BD', 'oblique'],
    ['RC', 'generation'], ['BD', 'lastHeight'], ['TV', 'font'], ['TV', 'bigFont'], ['H', 'xrefBlock']],
  LTYPE: [...TABLE,
    ['TV', 'description'], ['BD', 'patternLength'], ['RC', 'alignment'], ['RC', 'numDashes'],
    { loop: (o) => o.numDashes, as: 'dashes', fields: [
      ['BD', 'length'], ['BS', 'shapeCode'], ['RD', 'xOffset'], ['RD', 'yOffset'], ['BD', 'scale'], ['BD', 'rotation'], ['BS', 'shapeFlag']] },
    { if: (o) => o.dashes.some((d) => d.shapeFlag & 2), then: [['RC*', 'stringsArea', () => 512]] },
    ['H', 'xrefBlock'],
    { loop: (o) => o.numDashes, as: 'dashStyles', fields: [['H', 'style']] }],
  APPID: [...TABLE, ['RC', 'unknown'], ['H', 'xrefBlock']],
  BLOCK_HEADER: [...TABLE,
    ['B', 'anonymous'], ['B', 'hasAttribs'], ['B', 'isXref'], ['B', 'isOverlaid'], ['B', 'loaded'],
    { if: (o) => !o.isXref && !o.isOverlaid, then: [['BL', 'ownedCount']] },
    ['3BD', 'base'], ['TV', 'xrefPath'],
    { custom: {
      read(ctx, o) { o.insertCount = 0; while (ctx.r.RC()) o.insertCount++; },
      write(ctx, o) { for (let i = 0; i < o.insertCount; i++) ctx.w.RC(1); ctx.w.RC(0); },
    } },
    ['TV', 'description'], ['BL', 'previewSize'], ['RC*', 'preview', (o) => o.previewSize],
    ['BS', 'insertUnits'], ['B', 'explodable'], ['RC', 'blockScaling'],
    ['H', 'nullH'], ['H', 'blockEntity'],
    { if: (o) => !o.isXref && !o.isOverlaid, then: [['H*', 'owned', (o) => o.ownedCount]] },
    ['H', 'endblk'], ['H*', 'inserts', (o) => o.insertCount], ['H', 'layout']],
  BLOCK: [['TV', 'name']],
  ENDBLK: [],
  SEQEND: [],
  LINE: [
    ['B', 'zIsZero'], ['RD', 'x1'], ['DD', 'x2', (o) => o.x1], ['RD', 'y1'], ['DD', 'y2', (o) => o.y1],
    { if: (o) => !o.zIsZero, then: [['RD', 'z1'], ['DD', 'z2', (o) => o.z1]] },
    ['BT', 'thickness'], ['BE', 'extrusion']],
  CIRCLE: [['3BD', 'center'], ['BD', 'radius'], ['BT', 'thickness'], ['BE', 'extrusion']],
  ARC: [['3BD', 'center'], ['BD', 'radius'], ['BT', 'thickness'], ['BE', 'extrusion'], ['BD', 'start'], ['BD', 'end']],
  POINT: [['BD', 'x'], ['BD', 'y'], ['BD', 'z'], ['BT', 'thickness'], ['BE', 'extrusion'], ['BD', 'xAxisAngle']],
  LWPOLYLINE: LWPL,
  TEXT: [...TEXT_BODY, ['H', 'style']],
  ATTRIB: [...TEXT_BODY, ...ATT_COMMON, ['H', 'style']],
  ATTDEF: [...TEXT_BODY, ...ATT_COMMON, ['RC', 'defVersion'], ['TV', 'prompt'], ['H', 'style']],
  INSERT: [
    ['3BD', 'insert'], ['BB', 'scaleFlags'],
    { if: (o) => o.scaleFlags === 0, then: [['RD', 'sx'], ['DD', 'sy', (o) => o.sx], ['DD', 'sz', (o) => o.sx]] },
    { if: (o) => o.scaleFlags === 1, then: [['DD', 'sy', () => 1], ['DD', 'sz', () => 1]] },
    { if: (o) => o.scaleFlags === 2, then: [['RD', 'sx']] },
    ['BD', 'rotation'], ['3BD', 'extrusion'], ['B', 'hasAttribs'],
    { if: (o) => o.hasAttribs, then: [['BL', 'ownedCount']] },
    ['H', 'block'],
    { if: (o) => o.hasAttribs, then: [['H*', 'attribs', (o) => o.ownedCount], ['H', 'seqend']] }],
  // Handle stream order (Seen in AutoCAD 2018-2025 files): the text style first, then the R2018 context's
  // handle, which is null in every non-annotative MTEXT seen. Handles don't occupy the data stream, so the
  // style handle is listed first here.
  MTEXT: [
    ['H', 'style'],
    ['3BD', 'insert'], ['3BD', 'extrusion'], ['3BD', 'xDir'], ['BD', 'rectWidth'],
    ['BD', 'rectHeight'], ['BD', 'height'], ['BS', 'attachment'], ['BS', 'drawingDir'], ['BD', 'extHeight'], ['BD', 'extWidth'],
    ['TV', 'text'], ['BS', 'lineSpacingStyle'], ['BD', 'lineSpacing'], ['B', 'unknownBit'], ['BL', 'bgFlags'],
    { if: (o) => o.bgFlags & 0x11, then: [['BD', 'bgScale'], ['CMC', 'bgColor'], ['BL', 'bgTransparency']] },
    ['B', 'notAnnotative'],
    { if: (o) => o.notAnnotative, then: [
      ['BS', 'ctxVersion'], ['B', 'ctxDefault'], ['H', 'appId'], ['BL', 'ctxAttachment'], ['3BD', 'ctxXDir'], ['3BD', 'ctxInsert'],
      ['BD', 'ctxRectWidth'], ['BD', 'ctxRectHeight'], ['BD', 'ctxExtWidth'], ['BD', 'ctxExtHeight'], ['BS', 'columnType'],
      { if: (o) => o.columnType !== 0, then: [
        ['BL', 'columnCount'], ['BD', 'columnWidth'], ['BD', 'gutter'], ['B', 'autoHeight'], ['B', 'flowReversed'],
        { loop: (o) => (!o.autoHeight && o.columnType === 2 ? o.columnCount : 0), as: 'columnHeights', fields: [['BD', 'v']] }] }] }],
  DICTIONARY: [
    ['BL', 'count'], ['BS', 'cloning'], ['RC', 'hardOwner'],
    { loop: (o) => o.count, as: 'items', fields: [['TV', 'name']] },
    { loop: (o) => o.count, as: 'itemHandles', fields: [['H', 'h']] }],
  // A setting kept by name in the AcDbVariableDictionary (MSLTSCALE, CANNOSCALE …): its value is always a string.
  DICTIONARYVAR: [['RC', 'schema'], ['TV', 'value']],
  LAYOUT: [...PLOTSETTINGS,
    ['TV', 'layoutName'], ['BS', 'tabOrder'], ['BS', 'layoutFlags'], ['3BD', 'ucsOrigin'], ['2RD', 'limMin'], ['2RD', 'limMax'],
    ['3BD', 'insBase'], ['3BD', 'ucsX'], ['3BD', 'ucsY'], ['BD', 'elevation'], ['BS', 'orthoView'], ['3BD', 'extMin'], ['3BD', 'extMax'],
    ['BL', 'viewportCount'],
    ['H', 'visualStyle'], ['H', 'block'], ['H', 'lastViewport'], ['H', 'baseUcs'], ['H', 'namedUcs'],
    ['H*', 'viewports', (o) => o.viewportCount]],
  VIEWPORT: [
    ['3BD', 'center'], ['BD', 'width'], ['BD', 'height'], ['3BD', 'target'], ['3BD', 'direction'], ['BD', 'twist'],
    ['BD', 'viewHeight'], ['BD', 'lens'], ['BD', 'frontClip'], ['BD', 'backClip'], ['BD', 'snapAngle'], ['2RD', 'viewCenter'],
    ['2RD', 'snapBase'], ['2RD', 'snapSpacing'], ['2RD', 'gridSpacing'], ['BS', 'circleZoom'], ['BS', 'gridMajor'],
    ['BL', 'frozenCount'], ['BL', 'status'], ['TV', 'styleSheet'], ['RC', 'renderMode'], ['B', 'ucsAtOrigin'], ['B', 'ucsPerViewport'],
    ['3BD', 'ucsOrigin'], ['3BD', 'ucsX'], ['3BD', 'ucsY'], ['BD', 'ucsElevation'], ['BS', 'ucsOrtho'], ['BS', 'shadePlotMode'],
    ['B', 'defaultLights'], ['RC', 'lightingType'], ['BD', 'brightness'], ['BD', 'contrast'], ['CMC', 'ambient'],
    ['H*', 'frozen', (o) => o.frozenCount], ['H', 'clipBoundary'], ['H', 'namedUcs'], ['H', 'baseUcs'],
    ['H', 'background'], ['H', 'visualStyle'], ['H', 'shadePlot'], ['H', 'sun']],
  HATCH: [
    ['BL', 'gradient'], ['BL', 'reserved'], ['BD', 'gradAngle'], ['BD', 'gradShift'], ['BL', 'gradSingle'], ['BD', 'gradTint'],
    ['BL', 'numGradColors'],
    { loop: (o) => o.numGradColors, as: 'gradColors', fields: [['BD', 'unkD'], ['BS', 'unkS'], ['BL', 'rgb'], ['RC', 'ignored']] },
    ['TV', 'gradName'],
    ['BD', 'z'], ['3BD', 'extrusion'], ['TV', 'name'], ['B', 'solid'], ['B', 'associative'], ['BL', 'numPaths'],
    { loop: (o) => o.numPaths, as: 'paths', fields: [
      ['BL', 'flag'],
      { if: (o) => !(o.flag & 2), then: [['BL', 'numSegs'], { loop: (o) => o.numSegs, as: 'segs', fields: [
        ['RC', 'kind'],
        { if: (o) => o.kind === 1, then: [['2RD', 'p1'], ['2RD', 'p2']] },
        { if: (o) => o.kind === 2, then: [['2RD', 'center'], ['BD', 'radius'], ['BD', 'start'], ['BD', 'end'], ['B', 'ccw']] },
        { if: (o) => o.kind === 3, then: [['2RD', 'center'], ['2RD', 'major'], ['BD', 'ratio'], ['BD', 'start'], ['BD', 'end'], ['B', 'ccw']] },
        { if: (o) => o.kind === 4, then: [{ custom: { read() { throw new Error('hatch spline edges not supported'); }, write() { throw new Error('hatch spline edges not supported'); } } }] },
      ] }], else: [['B', 'hasBulges'], ['B', 'closed'], ['BL', 'numVerts'], { loop: (o) => o.numVerts, as: 'verts', fields: [
        ['2RD', 'p'], { if: (o) => o.$parent.hasBulges, then: [['BD', 'bulge']] }] }] },
      ['BL', 'numBoundary'], ['H*', 'boundary', (o) => o.numBoundary]] },
    ['BS', 'style'], ['BS', 'patternType'],
    { if: (o) => !o.solid, then: [['BD', 'angle'], ['BD', 'scale'], ['B', 'double'], ['BS', 'numDefLines'],
      { loop: (o) => o.numDefLines, as: 'defLines', fields: [['BD', 'angle'], ['2BD', 'base'], ['2BD', 'offset'], ['BS', 'numDashes'],
        { loop: (o) => o.numDashes, as: 'dashes', fields: [['BD', 'v']] }] }] },
    { if: (o) => o.paths.some((p) => p.flag & 4), then: [['BD', 'pixelSize']] },
    ['BL', 'numSeeds'], { loop: (o) => o.numSeeds, as: 'seeds', fields: [['2RD', 'p']] }],
};
