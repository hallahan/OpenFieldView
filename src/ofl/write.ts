// Write OpenFeatureLibrary as a Trimble feature library (.fxl, schema
// version 9), laid out the way Trimble Business Center's Feature Definition
// Manager writes one, so Trimble Access and Trimble Business Center read it
// like any other library.

import type { AttrSrc, FeatureSrc, LibrarySrc, LineStyleSrc, Prim, SymbolSrc } from './model.ts';
import { LINE_POINTS_LAYER, NOTES, surfaceAttr, USE_ELEVATION } from './catalog.ts';

const BY_LAYER = 'FE000000';
/** How see-through an area's fill is, in percent. */
const FILL_TRANSPARENCY = 70;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n6 = (n: number) => n.toFixed(6);

/**
 * Every attribute a feature carries, in the order the crew sees them: its
 * own, then Note and Photo, then the two that are already filled in.
 */
export function attributesOf(feature: FeatureSrc): AttrSrc[] {
  return [...feature.attrs, ...NOTES, surfaceAttr(feature.surface), USE_ELEVATION];
}

function prim(p: Prim, pad: string, inLineStyle: boolean): string {
  const loc = (x: number, y: number) => `${pad}  <Location X="${n6(x)}" Y="${n6(y)}" />`;
  switch (p.kind) {
    case 'line':
      return [`${pad}<Line Color="Empty" LineWeight="1">`, loc(p.x1, p.y1), loc(p.x2, p.y2), `${pad}</Line>`].join('\n');
    case 'arc':
      return [
        `${pad}<Arc Color="Empty">`,
        loc(p.x, p.y),
        `${pad}  <Radius>${n6(p.radius)}</Radius>`,
        `${pad}  <StartAngle>${n6(p.start)}</StartAngle>`,
        `${pad}  <DeltaAngle>${n6(p.delta)}</DeltaAngle>`,
        `${pad}</Arc>`,
      ].join('\n');
    case 'text':
      return [
        `${pad}<Text Bold="false" Color="Empty" Italic="false" TypeFace="Courier New" UnderLine="false"${inLineStyle ? ' CurveText="false"' : ''}>`,
        loc(p.x, p.y),
        `${pad}  <Height>${n6(p.height)}</Height>`,
        `${pad}  <Text>${esc(p.text)}</Text>`,
        `${pad}  <Orientation Type="Relative" Angle="0.000000" />`,
        `${pad}</Text>`,
      ].join('\n');
  }
}

/** The length a pattern gives for its one stroke: a line's length, an arc's radius, a text's height. */
function primLength(p: Prim): number {
  if (p.kind === 'line') return Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
  return p.kind === 'arc' ? p.radius : p.height;
}

function lineStyle(s: LineStyleSrc): string {
  const open = `    <LineStyleDefinition Name="${esc(s.name)}" Description="">`;
  if (s.dashes === 'solid' && !s.marks.length) {
    // A plain line, measured on the ground: one stroke far longer than any line.
    return [
      open,
      '      <Units Reference="Ground" Length="Metric" />',
      '      <PatternType>Default</PatternType>',
      `      <Pattern TotalLength="${n6(s.period)}" EndLength="0.000000">`,
      prim({ kind: 'line', x1: 0, y1: 0, x2: s.period, y2: 0 }, '        ', true),
      '      </Pattern>',
      '    </LineStyleDefinition>',
    ].join('\n');
  }
  const dashes: Prim[] = (s.dashes === 'solid' ? [[0, s.period] as [number, number]] : s.dashes).map(([from, to]) => ({ kind: 'line', x1: from, y1: 0, x2: to, y2: 0 }));
  const pattern = (p: Prim) => [`      <Pattern TotalLength="${n6(s.period)}" EndLength="${n6(primLength(p))}">`, prim(p, '        ', true), '      </Pattern>'].join('\n');
  return [
    open,
    '      <Units Reference="Paper" Length="Metric" />',
    // Plain dashes start afresh at each corner; ticks and letters carry on along the whole line.
    `      <PatternType>${s.marks.length ? 'PartToPath' : 'PartToJoin'}</PatternType>`,
    ...[...dashes, ...s.marks].map(pattern),
    '    </LineStyleDefinition>',
  ].join('\n');
}

function symbolDef(s: SymbolSrc): string {
  return [
    `    <SymbolDefinition Name="${esc(s.name)}">`,
    '      <Units Reference="Paper" Length="Metric" />',
    '      <Scale Size="Variable" Shape="Fixed" />',
    '      <Rotation Type="Allow" />',
    '      <Dimension First="Length" Second="Length" />',
    '      <Component Number="1" Name="">',
    ...s.prims.map((p) => prim(p, '        ', false)),
    '      </Component>',
    '      <Component Number="2" Name="" />',
    '    </SymbolDefinition>',
  ].join('\n');
}

function attribute(a: AttrSrc): string {
  const pad = '        ';
  const head = `Name="${esc(a.name)}" Description="${esc(a.about)}"`;
  const entry = (required?: boolean) => `EntryMethod="${required ? 'Required' : 'Optional'}" IsLabelVisible="true"`;
  switch (a.type) {
    case 'list':
      return [
        `${pad}<ListAttribute ${head} ${entry(a.required)}${a.pick === undefined ? '' : ` DefaultItemIndex="${a.pick}"`}>`,
        `${pad}  <ListItems>`,
        ...a.items.map((item) => `${pad}    <Item>${esc(item)}</Item>`),
        `${pad}  </ListItems>`,
        `${pad}</ListAttribute>`,
      ].join('\n');
    case 'text':
      return `${pad}<StringAttribute ${head} ${entry(a.required)} MaximumLength="${a.max}" />`;
    case 'number':
      return `${pad}<DoubleAttribute ${head} ${entry(a.required)} MinimumValue="${a.min}" MaximumValue="${a.max}" NumberOfDecimals="${a.decimals}" />`;
    case 'count':
      return `${pad}<IntegerAttribute ${head} ${entry()} MinimumValue="0" MaximumValue="${a.max}" />`;
    case 'photo':
      return `${pad}<PhotoAttribute ${head} ${entry()} />`;
  }
}

const fixed = (tag: string, value: string | number) => [`          <${tag}>`, `            <FixedValue>${value}</FixedValue>`, `          </${tag}>`];

function feature(f: FeatureSrc, lib: LibrarySrc): string {
  const layer = lib.layers.find((l) => l.name === f.layer)!;
  const attrs = ['      <Attributes>', ...attributesOf(f).map(attribute), '      </Attributes>'];
  const common = `Code="${esc(f.code)}" Name="${esc(f.name)}" Category="${esc(layer.category)}"`;
  const inSurface = `IncludeInSurface="${f.surface === 'Ground'}"`;
  if (f.kind === 'point') {
    return [
      `    <PointFeatureDefinition ${common} ${inSurface} Color="${BY_LAYER}" Layer="${esc(f.layer)}" PointLabelStyle="">`,
      ...attrs,
      '      <Symbols>',
      '        <Symbol>',
      ...fixed('DimensionOneValue', f.size),
      ...fixed('DimensionTwoValue', 1),
      ...fixed('DimensionThreeValue', 1),
      ...fixed('Rotation', 0),
      `          <Name>${esc(f.style)}</Name>`,
      `          <Color>${BY_LAYER}</Color>`,
      `          <SymbolName>${esc(f.style)}</SymbolName>`,
      ...fixed('Scale', 1),
      '          <Dimensioning>Paper</Dimensioning>',
      '          <Description />',
      '          <ListAttribute Name="" Value="" />',
      '        </Symbol>',
      '      </Symbols>',
      '    </PointFeatureDefinition>',
    ].join('\n');
  }
  const style = lib.lineStyles.find((s) => s.name === f.style)!;
  // On the controller a line is solid or dashed, nothing finer.
  const field = style.dashes === 'solid' || !style.dashes.length ? 'Solid' : 'Dashed';
  const points = `PointLabelStyle="" PointLayer="${esc(LINE_POINTS_LAYER.name)}"`;
  if (f.kind === 'line') {
    return [
      `    <LineFeatureDefinition ${common} ${inSurface} Color="${BY_LAYER}" Layer="${esc(f.layer)}" FieldLineStyle="${field}" LineStyleName="${esc(f.style)}" LineStyleScale="${f.scale}" LineLabelStyle="" ${points}>`,
      ...attrs,
      '    </LineFeatureDefinition>',
    ].join('\n');
  }
  return [
    `    <PolygonFeatureDefinition ${common} Layer="${esc(f.layer)}" ${inSurface} FillColor="FF${layer.color}" FillTransparency="${FILL_TRANSPARENCY}" FieldBorderLineStyle="${field}" BorderColor="${BY_LAYER}" BorderLineStyleName="${esc(f.style)}" BorderLineStyleScale="${f.scale}" PolygonLabelStyle="" ${points}>`,
    ...attrs,
    '    </PolygonFeatureDefinition>',
  ].join('\n');
}

const LABEL_NS = 'xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';

function label(kind: 'line' | 'point' | 'polygon', type: string, offset: number, extra: string[]): string {
  const tag = { line: 'LineLabel', point: 'PointLabel', polygon: 'PolygonLabel' }[kind];
  return [
    `          <${tag} ${LABEL_NS} xmlns="http://trimble.com/schema/${kind}label">`,
    `            <Type>${type}</Type>`,
    ...(kind === 'point' ? ['            <SymbolSize>0</SymbolSize>', '            <UseNumberGroupSeparator>false</UseNumberGroupSeparator>'] : []),
    '            <Prefix />',
    '            <Units>ProjectSetting</Units>',
    '            <Precision>ProjectSetting</Precision>',
    '            <Angle>ProjectSetting</Angle>',
    `            <Offset>${offset}</Offset>`,
    ...extra.map((e) => `            ${e}`),
    `          </${tag}>`,
  ].join('\n');
}

/** One plain label style of each kind, for the office to build on. No feature uses them by default. */
function labelStyles(): string {
  const along = ['<Along>0.5</Along>'];
  return [
    '  <LabelStyles SchemaVersion="1" xmlns="http://trimble.com/schema/labelstyle">',
    '    <LineLabelStyles>',
    '      <LineLabelStyle Name="Standard" Description="Line Label Style" Gap="2.5" LineSpacing="1.5" Layer="0" TextStyle="Standard">',
    '        <LineLabels>',
    label('line', 'LineDistance', 1, along),
    label('line', 'LineAzimuthBearing', -1, along),
    label('line', 'ArcDistance', 1, along),
    label('line', 'ArcChordAzimuthBearing', -1, along),
    '        </LineLabels>',
    '      </LineLabelStyle>',
    '    </LineLabelStyles>',
    '    <PointLabelStyles>',
    '      <PointLabelStyle Name="Standard" Description="Point Label Style" LabelAttributeValuesOnly="false" LabelAttributesVertically="false" AlignToSegment="false" Rotation="0" Gap="2.5" LineSpacing="1.5" Layer="0" TextStyle="Standard">',
    '        <PointLabels>',
    label('point', 'Name', 1, ['<Position>Right</Position>']),
    label('point', 'Elevation', 0, ['<Position>Right</Position>']),
    '        </PointLabels>',
    '      </PointLabelStyle>',
    '    </PointLabelStyles>',
    '    <PolygonLabelStyles>',
    '      <PolygonLabelStyle Name="Standard" Description="Polygon Label Style" Rotation="0" Gap="2.5" LineSpacing="1.5" Layer="0" TextStyle="Standard">',
    '        <PolygonLabels>',
    label('polygon', 'Name', 0, ['<Position>Center</Position>']),
    label('polygon', 'Area', -1, ['<Position>Center</Position>']),
    '        </PolygonLabels>',
    '      </PolygonLabelStyle>',
    '    </PolygonLabelStyles>',
    `    <TextStyleDefinition ${LABEL_NS} Name="Standard" Description="Text Style" xmlns="http://tempuri.org/TextStyleDefinition.xsd">`,
    '      <TypeFace>Arial</TypeFace>',
    '      <Bold>false</Bold>',
    '      <AutoFlip>false</AutoFlip>',
    '      <WhiteOut>false</WhiteOut>',
    '      <Italic>false</Italic>',
    '      <Underline>false</Underline>',
    '      <Justification>CenterMiddle</Justification>',
    '      <Height>2.5</Height>',
    '      <WidthFactor>1</WidthFactor>',
    '      <ObliqueAngle>0</ObliqueAngle>',
    '      <Unit>Paper</Unit>',
    '    </TextStyleDefinition>',
    '  </LabelStyles>',
  ].join('\n');
}

function layerDef(name: string, color: string, group: string): string {
  return [
    '    <LayerDefinition>',
    `      <Name>${esc(name)}</Name>`,
    `      <Color>FF${color}</Color>`,
    '      <LineStyleName>Solid</LineStyleName>',
    '      <LineWeight>0</LineWeight>',
    '      <ProtectLayer>false</ProtectLayer>',
    `      <LayerGroup>${esc(group)}</LayerGroup>`,
    '      <DisplayPriority>64</DisplayPriority>',
    '      <Print>true</Print>',
    '    </LayerDefinition>',
  ].join('\n');
}

/** The whole library as the text of a .fxl file. */
export function writeFxl(lib: LibrarySrc): string {
  return (
    [
      '\uFEFF<?xml version="1.0" encoding="utf-8" standalone="yes"?>',
      `<!--${lib.name} ${lib.version}. Copyright 2026 Nick Hallahan and the OpenFieldView contributors. Licensed under the Apache License, Version 2.0: http://www.apache.org/licenses/LICENSE-2.0-->`,
      `<FeatureCodingDefinitions CreationDate="${lib.date}" DateModified="${lib.date}" Description="${esc(lib.description)}" SchemaVersion="9" Author="OpenFieldView" xmlns="http://trimble.com/schema/fxl">`,
      '  <LineStyleDefinitions Version="3.0" xmlns="http://trimble.com/schema/linestyle">',
      ...lib.lineStyles.map(lineStyle),
      '  </LineStyleDefinitions>',
      '  <SymbolDefinitions Version="2" xmlns="http://trimble.com/schema/symbol">',
      ...lib.symbols.map(symbolDef),
      '  </SymbolDefinitions>',
      labelStyles(),
      '  <LayerDefinitions>',
      layerDef('0', 'FFFFFF', '<<None>>'),
      ...lib.layers.map((l) => layerDef(l.name, l.color, l.category)),
      '  </LayerDefinitions>',
      '  <ControlCodeDefinitions>',
      ...lib.controls.map((c) => `    <ControlCodeDefinition Type="${c.type}" Description="${esc(c.name)}" Code="${c.code}" />`),
      '  </ControlCodeDefinitions>',
      '  <FeatureDefinitions>',
      ...lib.features.map((f) => feature(f, lib)),
      '  </FeatureDefinitions>',
      '</FeatureCodingDefinitions>',
    ].join('\n') + '\n'
  );
}
