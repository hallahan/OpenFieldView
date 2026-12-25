// Cuts a picture into zoomed tiles with a labeled grid, for reading places off it by pixel:
//   node gridpic.mjs <picture> <out prefix> <cols> <rows> [zoom] [grid step px]
import sharp from 'sharp';
const [src, out, cols, rows, zoom = '2', step = '50'] = process.argv.slice(2);
const meta = await sharp(src).metadata();
const [C, R, Z, S] = [Number(cols), Number(rows), Number(zoom), Number(step)];
const [tw, th] = [Math.ceil(meta.width / C), Math.ceil(meta.height / R)];
for (let r = 0; r < R; r++)
  for (let c = 0; c < C; c++) {
    const [x0, y0] = [c * tw, r * th];
    const [w, h] = [Math.min(tw + 40, meta.width - x0), Math.min(th + 40, meta.height - y0)];
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * Z}" height="${h * Z}">`;
    for (let x = Math.ceil(x0 / S) * S; x < x0 + w; x += S) {
      svg += `<line x1="${(x - x0) * Z}" y1="0" x2="${(x - x0) * Z}" y2="${h * Z}" stroke="yellow" stroke-width="1" stroke-opacity="0.55"/>`;
      svg += `<text x="${(x - x0) * Z + 3}" y="14" font-size="14" font-family="Arial" fill="yellow" stroke="black" stroke-width="0.6">${x}</text>`;
    }
    for (let y = Math.ceil(y0 / S) * S; y < y0 + h; y += S) {
      svg += `<line x1="0" y1="${(y - y0) * Z}" x2="${w * Z}" y2="${(y - y0) * Z}" stroke="yellow" stroke-width="1" stroke-opacity="0.55"/>`;
      svg += `<text x="3" y="${(y - y0) * Z - 3}" font-size="14" font-family="Arial" fill="yellow" stroke="black" stroke-width="0.6">${y}</text>`;
    }
    svg += '</svg>';
    await sharp(src).extract({ left: x0, top: y0, width: w, height: h }).resize({ width: w * Z, kernel: 'lanczos3' }).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 88 }).toFile(`${out}-${r}${c}.jpg`);
  }
console.log(meta.width, meta.height, tw, th);
