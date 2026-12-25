// A plan as a DWG: the same calls that make the DXF (drawing.ts), written
// with c3d-dwg's writer (src/dwg/author.js). It starts from a blank AutoCAD
// 2018-format drawing (src/dwg/seed/blank-2018.dwg), so the file carries
// AutoCAD's own defaults, and adds the plan's layers, linetypes, text styles,
// blocks, model space and one layout with a viewport onto the model.
//
// Its sheet is measured in inches, as the writer's layouts are. The file says
// it was last saved by c3d-dwg, not by an Autodesk program.

import { Drawing, type AuthorSpace, type EntityProps } from '../dwg/author.js';
import { planCad, type CadExtras, type DrawingResult } from './drawing';
import { colorIndex, isPlain, tableName, textStart, type Cad, type CadSheet, type CadSpace, type DxfSetup, type LayerOptions, type LinetypeInsert, type Look, type Rgb255, type SheetSetup, type TextLook, type Viewport } from './dxf';
import type { Plan } from './plantypes';
import type { SheetOptions } from './sheet';

/** A color as the writer takes it: an indexed color for black and white (color 7), a true color otherwise. */
const colorOf = (rgb: Rgb255 | undefined) => (rgb === undefined ? undefined : isPlain(rgb) ? colorIndex(rgb) : { r: rgb[0], g: rgb[1], b: rgb[2] });

/** One of the drawing's spaces. Paper space waits until the sheet's size is known, at the end. */
class DwgSpace implements CadSpace {
  constructor(
    private out: DwgOut,
    private target: () => AuthorSpace,
  ) {}

  private props(look: Look): EntityProps {
    const p: EntityProps = { layer: this.out.layer(look.layer) };
    const color = colorOf(look.rgb);
    if (color !== undefined) p.color = color;
    if (look.weight !== undefined) p.lineweight = look.weight;
    if (look.linetype) p.ltype = this.out.linetypeName(look.linetype);
    if (look.ltscale !== undefined && Math.abs(look.ltscale - 1) > 1e-9) p.ltscale = look.ltscale;
    return p;
  }

  point(x: number, y: number, z: number, look: Look) {
    this.target().point([x, y, z], this.props(look));
  }
  line(a: readonly [number, number], b: readonly [number, number], look: Look) {
    this.target().line(a, b, this.props(look));
  }
  polyline(pts: readonly (readonly [number, number])[], closed: boolean, look: Look) {
    if (pts.length < 2) return;
    if (pts.length === 2 && !closed) return this.line(pts[0], pts[1], look);
    // plinegen: the linetype's pattern runs on around the corners, as in the DXF.
    this.target().polyline([...pts], { ...this.props(look), closed, plinegen: true });
  }
  circle(x: number, y: number, r: number, look: Look) {
    if (r > 0) this.target().circle([x, y], r, this.props(look));
  }
  arc(x: number, y: number, r: number, start: number, end: number, look: Look) {
    const turn = (a: number) => ((a % 360) + 360) % 360;
    if (r > 0) this.target().arc([x, y], r, turn(start), turn(end), this.props(look));
  }
  text(x: number, y: number, text: string, t: TextLook, look: Look) {
    const value = text.replace(/[\r\n\t]+/g, ' ');
    if (!value.trim() || !(t.height > 0)) return;
    // AutoCAD draws a DWG's text from its first point as it finds it, so centered text carries where it begins.
    this.target().text(value, textStart(x, y, value, t), {
      ...this.props(look),
      height: t.height,
      style: t.style ? this.out.styleName(t.style) : 'Standard',
      rotation: t.angle ? ((t.angle % 360) + 360) % 360 : 0,
      align: t.align ?? 'left',
      alignTo: [x, y],
    });
  }
  insert(block: string, x: number, y: number, scale: number, angle: number, look: Look) {
    this.target().insert(this.out.blockName(block), [x, y], { ...this.props(look), scale, rotation: angle ? ((angle % 360) + 360) % 360 : 0 });
  }
  fill(pts: readonly (readonly [number, number])[], look: Look) {
    if (pts.length >= 3) this.target().hatch([[...pts]], this.props(look));
  }
}

export class DwgOut implements Cad {
  readonly paperInches = true;
  private drawing: Drawing;
  private names = { layer: new Map<string, string>(), linetype: new Map<string, string>(), style: new Map<string, string>(), block: new Map<string, string>() };
  private blocks = new Map<string, DwgSpace>();
  /** The sheet being filled in, while the drawing is saved. */
  private sheet?: AuthorSpace;
  /** The sheets: the first is the one `bytes` is told of. What is drawn on each waits until its layout is made. */
  private sheets: { layout?: SheetSetup; draw: (() => void)[]; viewports: Viewport[] }[] = [{ draw: [], viewports: [] }];
  readonly model: CadSpace;
  readonly paper: CadSpace;

  constructor(seed: Uint8Array) {
    this.drawing = new Drawing(seed);
    const model = this.drawing.model;
    this.model = new DwgSpace(this, () => model);
    this.paper = this.later(this.sheets[0].draw);
    this.style('Standard', 'arial.ttf');
  }

  /** A sheet's paper space: its calls are kept and made at the end, into the layout. */
  private later(draw: (() => void)[]): CadSpace {
    const target = new DwgSpace(this, () => this.sheet!);
    return new Proxy(target, {
      get: (space, key: keyof CadSpace) => (...args: unknown[]) => {
        draw.push(() => (space[key] as (...a: unknown[]) => void)(...args));
      },
    });
  }

  extraLayout(layout: SheetSetup): CadSheet {
    const sheet = { layout, draw: [] as (() => void)[], viewports: [] as Viewport[] };
    this.sheets.push(sheet);
    return { paper: this.later(sheet.draw), viewport: (v) => void sheet.viewports.push(v) };
  }

  layer(name: string, options: LayerOptions = {}): string {
    const clean = tableName(name, '0');
    const key = clean.toUpperCase();
    const had = this.names.layer.get(key);
    if (had) return had;
    if (!this.drawing.hasLayer(clean)) {
      const color = colorOf(options.rgb) ?? 7;
      this.drawing.layer({
        name: clean,
        color,
        ltype: options.linetype ? this.linetypeName(options.linetype) : 'Continuous',
        lineweight: options.weight ?? 'default',
        plot: options.plot ?? true,
        off: options.off ?? false,
      });
    }
    this.names.layer.set(key, clean);
    return clean;
  }

  hasLayer(name: string): boolean {
    return this.names.layer.has(tableName(name, '0').toUpperCase());
  }

  linetype(name: string, description: string, pattern: number[], inserts: LinetypeInsert[] = []): string {
    const clean = tableName(name, 'Dashed');
    const key = clean.toUpperCase();
    const had = this.names.linetype.get(key);
    if (had) return had;
    // The writer takes a shape or text just before the length it belongs to.
    const elements = pattern.flatMap((length, i) => {
      const n = inserts.find((insert) => insert.after === i);
      if (!n) return [length];
      const place = { scale: n.scale, x: n.x, y: n.y };
      return [n.shape ? { shape: n.shape.number, file: n.shape.file, ...place } : { text: n.text ?? '', style: this.styleName(n.style ?? 'Standard'), ...place }, length];
    });
    this.drawing.linetype({ name: clean, description, elements });
    this.names.linetype.set(key, clean);
    return clean;
  }

  linetypeName(name: string): string {
    return this.names.linetype.get(tableName(name, 'Dashed').toUpperCase()) ?? 'Continuous';
  }

  style(name: string, font: string): string {
    const clean = tableName(name, 'Standard');
    const key = clean.toUpperCase();
    if (!this.names.style.has(key)) {
      // The seed has Standard already; the others are Arial's own files.
      if (!this.drawing.hasStyle(clean)) this.drawing.textStyle({ name: clean, font, family: 'Arial', bold: /bd\./i.test(font), italic: /i\./i.test(font) });
      this.names.style.set(key, clean);
    }
    return clean;
  }

  styleName(name: string): string {
    return this.names.style.get(tableName(name, 'Standard').toUpperCase()) ?? 'Standard';
  }

  block(name: string): { space: CadSpace; made: boolean } {
    const clean = tableName(name, 'BLOCK');
    const key = clean.toUpperCase();
    const had = this.blocks.get(key);
    if (had) return { space: had, made: false };
    const inside = this.drawing.block(clean);
    const space = new DwgSpace(this, () => inside);
    this.blocks.set(key, space);
    this.names.block.set(key, clean);
    return { space, made: true };
  }

  blockName(name: string): string {
    return this.names.block.get(tableName(name, 'BLOCK').toUpperCase()) ?? tableName(name, 'BLOCK');
  }

  viewport(v: Viewport) {
    this.sheets[0].viewports.push(v);
  }

  /** The finished drawing as the bytes of a .dwg file. */
  bytes(setup: DxfSetup): Uint8Array {
    const { layout } = setup;
    if (layout.paperUnit !== 'in') throw new Error('A DWG sheet is measured in inches.');
    const metric = setup.unit === 'm';
    const ext = setup.extents ?? [0, 0, 1, 1];
    // Rounded, so a sheet of 36 by 24 inches worked out from millimeters is the plotter's own 36 by 24.
    const inches = (v: number) => Math.round(v * 1e6) / 1e6;
    this.drawing.setVars({
      EXTMIN: { x: ext[0], y: ext[1], z: 0 },
      EXTMAX: { x: ext[2], y: ext[3], z: 0 },
      LIMMIN: { x: ext[0], y: ext[1] },
      LIMMAX: { x: ext[2], y: ext[3] },
      // The sheet that is open in paper space: its limits and extents are its paper.
      PLIMMIN: { x: 0, y: 0 },
      PLIMMAX: { x: inches(layout.width), y: inches(layout.height) },
      PEXTMIN: { x: 0, y: 0, z: 0 },
      PEXTMAX: { x: inches(layout.width), y: inches(layout.height), z: 0 },
      PDMODE: setup.pointMode ?? 0,
      PDSIZE: setup.pointSize ?? 0,
      LUNITS: 2,
      LUPREC: metric ? 3 : 2,
      LTSCALE: setup.ltscale ?? 1,
      // Unless asked, a viewport does not scale the model's linetypes: LTSCALE is the plot's scale already.
      PSLTSCALE: setup.psltscale ?? 0,
      // 21 is US survey feet, 2 international feet, 6 meters.
      INSUNITS: metric ? 6 : setup.unit === 'sft' ? 21 : 2,
    });
    // Said outright, so the model tab reads linetypes the same from a DWG as from a DXF.
    this.drawing.variable('MSLTSCALE', setup.msltscale ?? 0);
    this.sheets[0].layout = layout;
    for (const s of this.sheets) {
      const sheet = (this.sheet = this.drawing.layout(s.layout!.name, { paper: [inches(s.layout!.width), inches(s.layout!.height)] }));
      for (const draw of s.draw) draw();
      for (const v of s.viewports) {
        sheet.viewport({
          center: [v.x, v.y],
          size: [v.width, v.height],
          viewCenter: v.center,
          scale: v.viewHeight / v.height,
          twist: v.twist,
          layer: this.layer(v.layer),
        });
      }
    }
    return setup.template === undefined ? this.drawing.save() : this.drawing.save({ template: setup.template, measurement: metric ? 1 : 0 });
  }
}

/** Draw a plan as a DWG drawing (AutoCAD 2018 format), from the bytes of the blank drawing it starts from (src/dwg/seed/). */
export function planDwg(plan: Plan, options: SheetOptions, seed: Uint8Array, extras: CadExtras = {}): DrawingResult {
  return planCad(new DwgOut(seed), plan, options, extras);
}
