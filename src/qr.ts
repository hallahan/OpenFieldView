import { encode } from 'uqr';

/**
 * A QR code for `text` as an SVG: black squares on white with the standard
 * four-square quiet zone, so a phone's camera can read it off a screen. The
 * error correction is raised as far as the code's size allows, for glare on a
 * controller's screen out in the sun.
 */
export function qrSvg(text: string, label: string): string {
  const { data, size } = encode(text, { ecc: 'M', boostEcc: true, border: 4 });
  // One path: each run of black squares along a row as one rectangle.
  let d = '';
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue;
      const start = x;
      while (x + 1 < size && row[x + 1]) x++;
      d += `M${start} ${y}h${x + 1 - start}v1h${start - x - 1}z`;
    }
  });
  const name = label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${name}">` +
    `<rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
  );
}
