// A small vector PDF writer: one page, drawn in millimeters with y up, with
// the standard Helvetica fonts and layers that can be switched in a PDF
// reader. It exists so a plan can be made in the browser, on a controller in
// the field, without a server and without a large library.

export type Font = 'Helvetica' | 'Helvetica-Bold' | 'Helvetica-Oblique';
export type Rgb = [number, number, number];

const MM = 72 / 25.4;

// Advance widths of the printable ASCII characters (32 to 126), in 1/1000 em,
// from Adobe's font metrics for the standard fonts. Oblique shares Helvetica's.
// prettier-ignore
const HELVETICA = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const HELVETICA_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
/** Characters past ASCII that plans use, by their code in the WinAnsi encoding. */
const EXTRA: Record<number, number> = { 0xb0: 400, 0xb1: 584, 0xb7: 278, 0xd7: 584, 0x85: 1000, 0x96: 556, 0x97: 1000, 0x92: 222, 0x93: 333, 0x94: 333 };

/** Unicode characters WinAnsi keeps somewhere other than their Latin-1 code. */
const WIN_ANSI: Record<string, number> = { '–': 0x96, '—': 0x97, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '•': 0x95, '…': 0x85, '€': 0x80, '™': 0x99 };

/** The WinAnsi bytes of some text; what the encoding can't hold becomes "?". */
function winAnsi(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (WIN_ANSI[ch] !== undefined) out.push(WIN_ANSI[ch]);
    else if ((code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff)) out.push(code);
    else out.push(63);
  }
  return out;
}

/** The width of some text set in a font at a size, in the units of the size. */
export function textWidth(text: string, font: Font, size: number): number {
  const table = font === 'Helvetica-Bold' ? HELVETICA_BOLD : HELVETICA;
  let w = 0;
  for (const b of winAnsi(text)) w += b >= 32 && b <= 126 ? table[b - 32] : (EXTRA[b] ?? 556);
  return (w / 1000) * size;
}

const num = (v: number) => {
  const s = v.toFixed(3);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') || '0' : s;
};

export interface TextOptions {
  font?: Font;
  /** Cap height is about 0.72 of this. In millimeters. */
  size: number;
  align?: 'left' | 'center' | 'right';
  /** Degrees counterclockwise about the anchor. */
  angle?: number;
  color?: Rgb;
}

export interface PdfInfo {
  title: string;
  subject?: string;
  /** For the file's creation date. */
  now?: Date;
}

/** A picture for the page: a JPEG as it comes from a camera or a canvas. */
export interface PdfImage {
  jpeg: Uint8Array;
  /** Its size in pixels. */
  width: number;
  height: number;
}

/**
 * What a sheet is drawn on: a PDF page, or the canvas of the preview on the
 * Draft a plan card (preview.ts), which draws the same calls on screen.
 */
export interface Page {
  /** A white outline of this width behind text, in millimeters: 0 for none. */
  textHalo: number;
  save(): void;
  restore(): void;
  clipped(x: number, y: number, w: number, h: number, draw: () => void): void;
  placed(x: number, y: number, angle: number, scale: number, draw: () => void): void;
  layer(name: string, draw: () => void): void;
  stroke(color: Rgb, width: number, dash?: number[]): void;
  fill(color: Rgb): void;
  fillOpacity(alpha: number): void;
  path(pts: readonly (readonly [number, number])[], close?: boolean): { paint(how: 'stroke' | 'fill' | 'both'): void };
  rect(x: number, y: number, w: number, h: number): { paint(how: 'stroke' | 'fill' | 'both'): void };
  arc(cx: number, cy: number, r: number, start?: number, delta?: number): { paint(how: 'stroke' | 'fill' | 'both'): void };
  line(pts: readonly (readonly [number, number])[], close?: boolean): void;
  image(x: number, y: number, w: number, h: number, image: PdfImage): void;
  text(x: number, y: number, text: string, o: TextOptions): void;
}

export class Pdf implements Page {
  private ops: string[] = [];
  private layers: string[] = [];
  private fonts: Font[] = [];
  private images: PdfImage[] = [];
  /**
   * A white outline of this width, in millimeters, behind text drawn from
   * here on, so it can be read over a picture. 0 for none.
   */
  textHalo = 0;

  /** A page of this size in millimeters. */
  constructor(
    readonly width: number,
    readonly height: number,
    private info: PdfInfo,
  ) {}

  private op(s: string) {
    this.ops.push(s);
  }

  save() {
    this.op('q');
  }
  restore() {
    this.op('Q');
  }
  /** Draw what `draw` draws inside a rectangle only. */
  clipped(x: number, y: number, w: number, h: number, draw: () => void) {
    this.op(`q ${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`);
    draw();
    this.op('Q');
  }
  /** Draw what `draw` draws moved to (x, y), turned counterclockwise and scaled. */
  placed(x: number, y: number, angle: number, scale: number, draw: () => void) {
    const r = (angle * Math.PI) / 180;
    const [c, s] = [Math.cos(r) * scale, Math.sin(r) * scale];
    this.op(`q ${num(c)} ${num(s)} ${num(-s)} ${num(c)} ${num(x)} ${num(y)} cm`);
    draw();
    this.op('Q');
  }
  /** Put what `draw` draws on a named layer that a PDF reader can switch off. */
  layer(name: string, draw: () => void) {
    let i = this.layers.indexOf(name);
    if (i < 0) i = this.layers.push(name) - 1;
    this.op(`/OC /L${i} BDC`);
    draw();
    this.op('EMC');
  }

  stroke(color: Rgb, width: number, dash?: number[]) {
    this.op(`${color.map(num).join(' ')} RG ${num(width)} w ${dash?.length ? `[${dash.map(num).join(' ')}] 0 d` : '[] 0 d'}`);
  }
  fill(color: Rgb) {
    this.op(`${color.map(num).join(' ')} rg`);
  }
  /** How see-through fills are from here on, 0 to 1. Lasts until restore(). */
  private alphas: number[] = [];
  fillOpacity(alpha: number) {
    let i = this.alphas.indexOf(alpha);
    if (i < 0) i = this.alphas.push(alpha) - 1;
    this.op(`/A${i} gs`);
  }

  /** A path through some points. */
  path(pts: readonly (readonly [number, number])[], close = false) {
    if (!pts.length) return this;
    this.op(pts.map(([x, y], i) => `${num(x)} ${num(y)} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h' : ''));
    return this;
  }
  rect(x: number, y: number, w: number, h: number) {
    this.op(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re`);
    return this;
  }
  /** A circle, or with `start` and `delta` in degrees (counterclockwise from east) an arc of one. */
  arc(cx: number, cy: number, r: number, start = 0, delta = 360) {
    const steps = Math.max(1, Math.ceil(Math.abs(delta) / 90));
    const step = ((delta / steps) * Math.PI) / 180;
    const k = (4 / 3) * Math.tan(step / 4);
    let a = (start * Math.PI) / 180;
    let out = `${num(cx + r * Math.cos(a))} ${num(cy + r * Math.sin(a))} m`;
    for (let i = 0; i < steps; i++) {
      const b = a + step;
      const [x1, y1] = [cx + r * (Math.cos(a) - k * Math.sin(a)), cy + r * (Math.sin(a) + k * Math.cos(a))];
      const [x2, y2] = [cx + r * (Math.cos(b) + k * Math.sin(b)), cy + r * (Math.sin(b) - k * Math.cos(b))];
      out += ` ${num(x1)} ${num(y1)} ${num(x2)} ${num(y2)} ${num(cx + r * Math.cos(b))} ${num(cy + r * Math.sin(b))} c`;
      a = b;
    }
    this.op(out + (Math.abs(delta) >= 360 ? ' h' : ''));
    return this;
  }
  /** Paint the path just made. */
  paint(how: 'stroke' | 'fill' | 'both') {
    this.op(how === 'stroke' ? 'S' : how === 'fill' ? 'f' : 'B');
  }
  /** A stroked line through some points, with round ends and corners. */
  line(pts: readonly (readonly [number, number])[], close = false) {
    if (pts.length < 2) return;
    this.path(pts, close).paint('stroke');
  }

  /** A picture filling a rectangle. What it covers stays under what is drawn after it. */
  image(x: number, y: number, w: number, h: number, image: PdfImage) {
    let i = this.images.indexOf(image);
    if (i < 0) i = this.images.push(image) - 1;
    // An image fills the unit square, so the square is stretched to the rectangle.
    this.op(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /Im${i} Do Q`);
  }

  text(x: number, y: number, text: string, o: TextOptions) {
    const font = o.font ?? 'Helvetica';
    let f = this.fonts.indexOf(font);
    if (f < 0) f = this.fonts.push(font) - 1;
    const shift = o.align === 'center' ? -textWidth(text, font, o.size) / 2 : o.align === 'right' ? -textWidth(text, font, o.size) : 0;
    const r = ((o.angle ?? 0) * Math.PI) / 180;
    const [c, s] = [Math.cos(r), Math.sin(r)];
    const bytes = winAnsi(text)
      .map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : String.fromCharCode(b)))
      .join('');
    const color = (o.color ?? [0, 0, 0]).map(num).join(' ');
    const set = `/F${f} ${num(o.size)} Tf ${num(c)} ${num(s)} ${num(-s)} ${num(c)} ${num(x + shift * c)} ${num(y + shift * s)} Tm (${bytes}) Tj`;
    // The outline first, drawn as the letters' strokes alone; the letters go over it.
    // The stroking mode is put back with the rest of the graphics state.
    if (this.textHalo > 0) this.op(`q BT 1 1 1 RG ${num(this.textHalo)} w [] 0 d 1 Tr ${set} ET Q`);
    this.op(`BT ${color} rg ${set} ET`);
  }

  /** The finished file. */
  async bytes(): Promise<Uint8Array> {
    // Everything on the page is drawn in millimeters.
    const content = latin1(`${num(MM)} 0 0 ${num(MM)} 0 0 cm 1 J 1 j\n${this.ops.join('\n')}\n`);
    const packed = await deflate(content);

    const objects: (string | Uint8Array)[][] = [];
    const add = (...parts: (string | Uint8Array)[]) => objects.push(parts);
    const fontAt = 5;
    const layerAt = fontAt + this.fonts.length;
    const stateAt = layerAt + this.layers.length;
    const imageAt = stateAt + this.alphas.length;
    const layerRefs = this.layers.map((_, i) => `${layerAt + i} 0 R`).join(' ');

    add(
      `<< /Type /Catalog /Pages 2 0 R${
        this.layers.length ? ` /OCProperties << /OCGs [${layerRefs}] /D << /Order [${layerRefs}] /ON [${layerRefs}] >> >> /PageMode /UseOC` : ''
      } >>`,
    );
    add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    const resources = [
      this.fonts.length ? `/Font << ${this.fonts.map((_, i) => `/F${i} ${fontAt + i} 0 R`).join(' ')} >>` : '',
      this.layers.length ? `/Properties << ${this.layers.map((_, i) => `/L${i} ${layerAt + i} 0 R`).join(' ')} >>` : '',
      this.alphas.length ? `/ExtGState << ${this.alphas.map((_, i) => `/A${i} ${stateAt + i} 0 R`).join(' ')} >>` : '',
      this.images.length ? `/XObject << ${this.images.map((_, i) => `/Im${i} ${imageAt + i} 0 R`).join(' ')} >>` : '',
    ]
      .filter(Boolean)
      .join(' ');
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.width * MM)} ${num(this.height * MM)}] /Resources << ${resources} >> /Contents 4 0 R >>`);
    add(`<< /Length ${packed.bytes.length}${packed.flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, packed.bytes, '\nendstream');
    for (const f of this.fonts) add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`);
    for (const name of this.layers) add(`<< /Type /OCG /Name ${pdfString(name)} >>`);
    for (const a of this.alphas) add(`<< /Type /ExtGState /ca ${num(a)} >>`);
    // A JPEG goes in as it is: a PDF reader decodes it.
    for (const im of this.images) {
      add(
        `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`,
        im.jpeg,
        '\nendstream',
      );
    }
    const now = this.info.now ?? new Date();
    const stamp = `D:${now.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
    add(
      `<< /Title ${pdfString(this.info.title)}${this.info.subject ? ` /Subject ${pdfString(this.info.subject)}` : ''} /Creator (OpenFieldView) /Producer (OpenFieldView) /CreationDate (${stamp}) >>`,
    );

    const chunks: Uint8Array[] = [latin1('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n')];
    let length = chunks[0].length;
    const offsets: number[] = [];
    const push = (part: string | Uint8Array) => {
      const b = typeof part === 'string' ? latin1(part) : part;
      chunks.push(b);
      length += b.length;
    };
    objects.forEach((parts, i) => {
      offsets.push(length);
      push(`${i + 1} 0 obj\n`);
      parts.forEach(push);
      push('\nendobj\n');
    });
    const xref = length;
    push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
    push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

function latin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/** A PDF text string: plain when it's ASCII, UTF-16 otherwise. */
function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, '\\$&')})`;
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** Compress the page where the browser can; a PDF is valid either way. */
async function deflate(data: Uint8Array): Promise<{ bytes: Uint8Array; flate: boolean }> {
  if (typeof CompressionStream === 'undefined' || typeof ReadableStream === 'undefined') return { bytes: data, flate: false };
  try {
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(data);
        controller.close();
      },
    });
    const reader = source.pipeThrough(new CompressionStream('deflate') as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return { bytes, flate: true };
  } catch {
    return { bytes: data, flate: false };
  }
}
