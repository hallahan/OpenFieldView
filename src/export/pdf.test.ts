import { writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Pdf, textWidth } from './pdf';

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

/** The page's drawing instructions, unpacked. */
function content(bytes: Uint8Array): string {
  const s = text(bytes);
  const start = s.indexOf('stream\n') + 7;
  const length = Number(/\/Length (\d+)/.exec(s)![1]);
  const body = Buffer.from(bytes.subarray(start, start + length));
  return s.includes('/FlateDecode') ? inflateSync(body).toString('latin1') : body.toString('latin1');
}

describe('the PDF writer', () => {
  it('writes a file a reader can open: header, objects where the table says, and an end', async () => {
    const pdf = new Pdf(279.4, 215.9, { title: 'Test plan', now: new Date('2026-12-20T04:00:00Z') });
    pdf.stroke([0, 0, 0], 0.25);
    pdf.line([
      [10, 10],
      [100, 50],
    ]);
    pdf.text(20, 20, 'N 2 145 600', { size: 2 });
    const bytes = await pdf.bytes();
    const s = text(bytes);
    expect(s.startsWith('%PDF-1.5\n')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    // Letter, landscape, in points.
    expect(s).toContain('/MediaBox [0 0 792 612]');
    expect(s).toContain('/CreationDate (D:20261220040000Z)');
    // Every offset in the cross-reference table points at its object.
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...s.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    expect(offsets.length).toBeGreaterThan(4);
    offsets.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    if (process.env.PDF_OUT) writeFileSync(`${process.env.PDF_OUT}/writer.pdf`, bytes);
  });

  it('draws in millimeters and escapes text', async () => {
    const pdf = new Pdf(100, 100, { title: 'A (b) \\ c' });
    pdf.text(5, 5, 'TOP (EC) 12°30\'', { size: 3, font: 'Helvetica-Bold' });
    pdf.text(5, 15, 'Δ not in the font', { size: 3 });
    const bytes = await pdf.bytes();
    const c = content(bytes);
    expect(c.startsWith('2.835 0 0 2.835 0 0 cm')).toBe(true);
    expect(c).toContain("(TOP \\(EC\\) 12\xb030')");
    expect(c).toContain('(? not in the font)');
    expect(text(bytes)).toContain('/Title (A \\(b\\) \\\\ c)');
    expect(text(bytes)).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
  });

  it('puts drawing on named layers', async () => {
    const pdf = new Pdf(100, 100, { title: 'Layers' });
    pdf.layer('Points', () => pdf.arc(10, 10, 1).paint('stroke'));
    pdf.layer('Point numbers', () => pdf.text(12, 10, '101', { size: 2 }));
    pdf.layer('Points', () => pdf.arc(20, 10, 1).paint('stroke'));
    const bytes = await pdf.bytes();
    const s = text(bytes);
    expect([...s.matchAll(/\/Type \/OCG \/Name \(([^)]*)\)/g)].map((m) => m[1])).toEqual(['Points', 'Point numbers']);
    expect(content(bytes).match(/\/OC \/L0 BDC/g)).toHaveLength(2);
  });

  it('holds a picture, as the JPEG it came as', async () => {
    const pdf = new Pdf(100, 100, { title: 'Picture' });
    // Not a picture anyone could look at: the writer passes the bytes on untouched.
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 250, 251, 0xff, 0xd9]);
    pdf.image(10, 20, 60, 40, { jpeg, width: 300, height: 200 });
    pdf.text(12, 22, 'over it', { size: 2 });
    const bytes = await pdf.bytes();
    const s = text(bytes);
    expect(s).toContain('/Subtype /Image /Width 300 /Height 200 /ColorSpace /DeviceRGB /BitsPerComponent 8');
    expect(s).toContain(`/Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${text(jpeg)}\nendstream`);
    // The page names it, and stretches it over the rectangle.
    const at = Number(/\/XObject << \/Im0 (\d+) 0 R >>/.exec(s)![1]);
    expect(s).toContain(`${at} 0 obj\n<< /Type /XObject /Subtype /Image`);
    expect(content(bytes)).toContain('q 60 0 0 40 10 20 cm /Im0 Do Q');
    // The table of objects still finds every one of them, past the picture's bytes.
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    const offsets = [...s.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('outlines text in white when asked, for reading over a picture', async () => {
    const pdf = new Pdf(100, 100, { title: 'Outlined' });
    pdf.text(5, 5, 'plain', { size: 2 });
    pdf.textHalo = 0.5;
    pdf.text(5, 15, 'outlined', { size: 2 });
    pdf.textHalo = 0;
    pdf.text(5, 25, 'plain again', { size: 2 });
    const c = content(await pdf.bytes());
    // The outline is the letters stroked in white, under the letters themselves.
    expect(c).toMatch(/q BT 1 1 1 RG 0\.5 w \[\] 0 d 1 Tr [^\n]*\(outlined\) Tj ET Q\nBT 0 0 0 rg [^\n]*\(outlined\) Tj ET/);
    expect(c.match(/1 Tr/g)).toHaveLength(1);
  });

  it('measures text with the font metrics', () => {
    // 556 per digit in Helvetica.
    expect(textWidth('1234', 'Helvetica', 10)).toBeCloseTo(22.24, 6);
    expect(textWidth('Wi', 'Helvetica', 1000)).toBe(944 + 222);
    expect(textWidth('Wi', 'Helvetica-Bold', 1000)).toBe(944 + 278);
    expect(textWidth('°', 'Helvetica', 1000)).toBe(400);
  });
});
