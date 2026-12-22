// The sheet on screen: the same drawing calls that make the PDF, drawn on a
// canvas, so the Draft a plan card can show what the PDF will look like
// before it is saved, and again each time the drafting changes.

import type { Page, PdfImage, Rgb, TextOptions } from './pdf';

type Pts = readonly (readonly [number, number])[];

const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
const FONTS = { Helvetica: '', 'Helvetica-Bold': 'bold ', 'Helvetica-Oblique': 'italic ' } as const;

/** A sheet in millimeters, y up, drawn on a canvas `scale` pixels to the millimeter. */
export class CanvasPage implements Page {
  textHalo = 0;
  private strokeStyle = 'rgb(0,0,0)';
  private width = 0.3;
  private dash: number[] = [];
  private fillStyle = 'rgb(0,0,0)';
  private alpha = 1;
  private states: { strokeStyle: string; width: number; dash: number[]; fillStyle: string; alpha: number }[] = [];

  constructor(
    private ctx: CanvasRenderingContext2D,
    sheetWidth: number,
    sheetHeight: number,
    scale: number,
  ) {
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, sheetWidth * scale, sheetHeight * scale);
    // Millimeters with y up, as on the PDF page.
    ctx.setTransform(scale, 0, 0, -scale, 0, sheetHeight * scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  save() {
    this.ctx.save();
    this.states.push({ strokeStyle: this.strokeStyle, width: this.width, dash: this.dash, fillStyle: this.fillStyle, alpha: this.alpha });
  }
  restore() {
    this.ctx.restore();
    Object.assign(this, this.states.pop() ?? {});
  }
  clipped(x: number, y: number, w: number, h: number, draw: () => void) {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
    draw();
    this.ctx.restore();
  }
  placed(x: number, y: number, angle: number, scale: number, draw: () => void) {
    this.ctx.save();
    this.ctx.translate(x, y);
    this.ctx.rotate((angle * Math.PI) / 180);
    this.ctx.scale(scale, scale);
    const width = this.width;
    draw();
    this.width = width;
    this.ctx.restore();
  }
  layer(_name: string, draw: () => void) {
    draw();
  }
  stroke(color: Rgb, width: number, dash?: number[]) {
    this.strokeStyle = css(color);
    this.width = width;
    this.dash = dash ?? [];
  }
  fill(color: Rgb) {
    this.fillStyle = css(color);
  }
  fillOpacity(alpha: number) {
    this.alpha = alpha;
  }

  private trace(pts: Pts, close: boolean) {
    const ctx = this.ctx;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (close) ctx.closePath();
  }
  private painter(make: () => void) {
    return {
      paint: (how: 'stroke' | 'fill' | 'both') => {
        const ctx = this.ctx;
        make();
        if (how !== 'stroke') {
          ctx.globalAlpha = this.alpha;
          ctx.fillStyle = this.fillStyle;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (how !== 'fill') this.strokeNow();
      },
    };
  }
  private strokeNow() {
    const ctx = this.ctx;
    ctx.strokeStyle = this.strokeStyle;
    // Hairlines stay a pixel wide on screen.
    const px = 1 / Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
    ctx.lineWidth = Math.max(this.width, px * 0.8);
    // A dot in a pattern is a dash of no length: the round ends draw it.
    ctx.setLineDash(this.dash.map((v) => Math.max(v, 0.001)));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  path(pts: Pts, close = false) {
    return this.painter(() => this.trace(pts, close));
  }
  rect(x: number, y: number, w: number, h: number) {
    return this.painter(() => {
      this.ctx.beginPath();
      this.ctx.rect(x, y, w, h);
    });
  }
  arc(cx: number, cy: number, r: number, start = 0, delta = 360) {
    return this.painter(() => {
      this.ctx.beginPath();
      const a = (start * Math.PI) / 180;
      this.ctx.arc(cx, cy, r, a, a + (delta * Math.PI) / 180, delta < 0);
      if (Math.abs(delta) >= 360) this.ctx.closePath();
    });
  }
  line(pts: Pts, close = false) {
    if (pts.length < 2) return;
    this.trace(pts, close);
    this.strokeNow();
  }
  image(_x: number, _y: number, _w: number, _h: number, _image: PdfImage) {
    // The preview leaves the imagery out: fetching it is the slow part of a plan.
  }
  text(x: number, y: number, text: string, o: TextOptions) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(((o.angle ?? 0) * Math.PI) / 180);
    // Text reads upright: undo the flip of y.
    ctx.scale(1, -1);
    ctx.font = `${FONTS[o.font ?? 'Helvetica']}${o.size}px Helvetica, Arial, "Liberation Sans", sans-serif`;
    ctx.textAlign = o.align ?? 'left';
    ctx.textBaseline = 'alphabetic';
    if (this.textHalo > 0) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = this.textHalo * 2;
      ctx.strokeText(text, 0, 0);
    }
    ctx.fillStyle = o.color ? css(o.color) : '#000';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  /** Put the canvas back as it was before the sheet. */
  done() {
    this.ctx.restore();
  }
}
