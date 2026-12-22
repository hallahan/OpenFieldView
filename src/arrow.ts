// The arrowhead drawn along a line to show which way it runs: on what is drawn
// by hand (src/sketchlayer.ts) and on the job's linework (src/linemap.ts).

/** A small arrowhead pointing along a line (to the right, as a line runs), dark with a light edge so it shows on any color. */
export function arrowImage(ratio: number): ImageData | undefined {
  const size = 14 * ratio;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.moveTo(3.5, 2.5);
  ctx.lineTo(11, 7);
  ctx.lineTo(3.5, 11.5);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#23231f';
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}
