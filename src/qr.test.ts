import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrSvg } from './qr';

/** Draws the SVG's squares as pixels, the way a camera would see the screen, and reads the code back. */
function read(svg: string, scale = 6): string | undefined {
  const size = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)![1]);
  const px = size * scale;
  const rgba = new Uint8ClampedArray(px * px * 4).fill(255);
  for (const [, x, y, w] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let row = +y * scale; row < (+y + 1) * scale; row++) {
      for (let col = +x * scale; col < (+x + +w) * scale; col++) rgba.fill(0, (row * px + col) * 4, (row * px + col) * 4 + 3);
    }
  }
  return jsQR(rgba, px, px)?.data;
}

describe('the QR code on the Share card', () => {
  it('reads back as the field book link', () => {
    for (const link of [
      'https://openfieldview.org/b/x7Kp2q',
      'https://openfieldview.org/b/x7Kp2q/2026-12-21',
      'http://localhost:8787/b/AbC123',
    ]) {
      expect(read(qrSvg(link, 'QR code'))).toBe(link);
    }
  });

  it('keeps a white quiet zone four squares wide around the code', () => {
    const svg = qrSvg('https://openfieldview.org/b/x7Kp2q', 'QR code');
    const size = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]);
    const squares = [...svg.matchAll(/M(\d+) (\d+)h(\d+)/g)].map(([, x, y, w]) => [+x, +y, +w]);
    expect(Math.min(...squares.map(([x]) => x))).toBe(4);
    expect(Math.min(...squares.map(([, y]) => y))).toBe(4);
    expect(Math.max(...squares.map(([x, , w]) => x + w))).toBe(size - 4);
    expect(Math.max(...squares.map(([, y]) => y + 1))).toBe(size - 4);
    expect(svg).toContain(`<rect width="${size}" height="${size}" fill="#fff"/>`);
  });

  it('escapes its label', () => {
    expect(qrSvg('x', 'Book "A" & <B>')).toContain('aria-label="Book &#34;A&#34; &#38; &#60;B&#62;"');
  });
});
