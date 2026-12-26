// A small DXF writer, for the drawings an office sends to the field with a
// job: record boundaries worked up from recorded maps, design lines to stake.
// Coordinates are easting and northing on the job's grid, in the job's unit.

export type Xy = [number, number];

const n = (v: number) => (Math.abs(v) < 1e-9 ? '0.0' : String(Number(v.toFixed(4))).replace(/^(-?\d+)$/, '$1.0'));

export class Dxf {
  private ents: string[] = [];
  private layers = new Map<string, { color: number; linetype: string }>();
  private handle = 0x100;

  /** `feet` writes the unit as feet, otherwise meters. */
  constructor(private feet = true) {}

  /** A layer, with an AutoCAD color number: 1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 white. */
  layer(name: string, color = 7, linetype = 'CONTINUOUS'): this {
    this.layers.set(name, { color, linetype });
    return this;
  }
  private head(type: string, layer: string, subclass: string): string[] {
    if (!this.layers.has(layer)) this.layer(layer);
    return ['0', type, '5', (this.handle++).toString(16).toUpperCase(), '100', 'AcDbEntity', '8', layer, '100', subclass];
  }
  line(layer: string, a: Xy, b: Xy): this {
    this.ents.push(...this.head('LINE', layer, 'AcDbLine'), '10', n(a[0]), '20', n(a[1]), '30', '0.0', '11', n(b[0]), '21', n(b[1]), '31', '0.0');
    return this;
  }
  polyline(layer: string, pts: Xy[], closed = false): this {
    this.ents.push(...this.head('LWPOLYLINE', layer, 'AcDbPolyline'), '90', String(pts.length), '70', closed ? '1' : '0');
    for (const p of pts) this.ents.push('10', n(p[0]), '20', n(p[1]));
    return this;
  }
  circle(layer: string, at: Xy, radius: number): this {
    this.ents.push(...this.head('CIRCLE', layer, 'AcDbCircle'), '10', n(at[0]), '20', n(at[1]), '30', '0.0', '40', n(radius));
    return this;
  }
  /** An arc, counterclockwise from one angle to the other, in degrees from east. */
  arc(layer: string, center: Xy, radius: number, from: number, to: number): this {
    this.ents.push(...this.head('CIRCLE', layer, 'AcDbCircle').map((v) => (v === 'CIRCLE' ? 'ARC' : v)), '10', n(center[0]), '20', n(center[1]), '30', '0.0', '40', n(radius), '100', 'AcDbArc', '50', n(from), '51', n(to));
    return this;
  }
  point(layer: string, at: Xy, z = 0): this {
    this.ents.push(...this.head('POINT', layer, 'AcDbPoint'), '10', n(at[0]), '20', n(at[1]), '30', n(z));
    return this;
  }
  /** Text, with its rotation in degrees counterclockwise from east. `align` 1 centers it on the place. */
  text(layer: string, at: Xy, height: number, text: string, rotation = 0, align: 0 | 1 = 0): this {
    // The file is plain ASCII, as a drawing of its version is: a degree sign is written the way CAD writes it.
    const ascii = text.replace(/°/g, '%%d').replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
    this.ents.push(...this.head('TEXT', layer, 'AcDbText'), '10', n(at[0]), '20', n(at[1]), '30', '0.0', '40', n(height), '1', ascii, '50', n(rotation));
    if (align) this.ents.push('72', '1', '11', n(at[0]), '21', n(at[1]), '31', '0.0');
    this.ents.push('100', 'AcDbText');
    return this;
  }

  toString(): string {
    const out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '9', '$INSUNITS', '70', this.feet ? '2' : '6', '9', '$MEASUREMENT', '70', this.feet ? '0' : '1', '0', 'ENDSEC'];
    out.push('0', 'SECTION', '2', 'TABLES');
    out.push('0', 'TABLE', '2', 'LTYPE', '70', '3');
    out.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
    out.push('0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2', '40', '0.75', '49', '0.5', '49', '-0.25');
    out.push('0', 'LTYPE', '2', 'CENTER', '70', '0', '3', 'Center ____ _ ____', '72', '65', '73', '4', '40', '2.0', '49', '1.25', '49', '-0.25', '49', '0.25', '49', '-0.25');
    out.push('0', 'ENDTAB');
    out.push('0', 'TABLE', '2', 'LAYER', '70', String(this.layers.size + 1));
    out.push('0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS');
    for (const [name, l] of this.layers) out.push('0', 'LAYER', '2', name, '70', '0', '62', String(l.color), '6', l.linetype);
    out.push('0', 'ENDTAB', '0', 'ENDSEC');
    out.push('0', 'SECTION', '2', 'ENTITIES');
    return `${out.concat(this.ents, ['0', 'ENDSEC', '0', 'EOF']).join('\r\n')}\r\n`;
  }
}
