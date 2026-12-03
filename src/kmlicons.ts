// Icons for KML placemarks. Images bundled in a KMZ are used as they are.
// Google Earth's stock icons (maps.google.com/mapfiles/kml/...) are drawn
// here as close look-alikes instead of being fetched, so overlays work
// offline in the field and nothing is requested from Google.

export type BuiltinShape =
  | 'pushpin'
  | 'paddle'
  | 'triangle'
  | 'star'
  | 'square'
  | 'circle'
  | 'diamond'
  | 'donut'
  | 'target'
  | 'cross'
  | 'flag'
  | 'dot';

export interface BuiltinIcon {
  shape: BuiltinShape;
  /** Base colour of the stock icon before the style's tint (pushpins and paddles come in colours). */
  base: string;
  /** Text on a paddle, such as A or 1. */
  text?: string;
}

const NAMED: Record<string, string> = {
  ylw: '#f5d50b',
  yellow: '#f5d50b',
  blue: '#3f6fe0',
  blu: '#3f6fe0',
  grn: '#2fa84f',
  green: '#2fa84f',
  ltblu: '#56b8f0',
  pink: '#f07cc0',
  purple: '#8a4fd8',
  red: '#e03a2f',
  wht: '#ffffff',
  white: '#ffffff',
  orange: '#f08c00',
};

/** Which stock icon an href is, or undefined for an image to load from the KMZ. */
export function builtinIcon(href: string): BuiltinIcon | undefined {
  const h = href.toLowerCase();
  if (h.startsWith('root://')) return { shape: 'dot', base: '#ffffff' };
  if (!/^(https?:)?\/\/(maps|earth)\.(google|gstatic)\.com\/|^https?:\/\/[^/]*google[^/]*\/mapfiles\//.test(h)) {
    // Any other web address: not fetched, so it's drawn as a plain dot.
    return /^(https?:)?\/\//.test(h) ? { shape: 'dot', base: '#ffffff' } : undefined;
  }
  const file = h.split('/').pop()!.replace(/\.png$/, '');
  if (h.includes('/pushpin/')) return { shape: 'pushpin', base: NAMED[file.split('-')[0]] ?? NAMED.ylw };
  if (h.includes('/paddle/')) {
    const m = /^([a-z]+)-(blank|circle|square|diamond|stars)(-lv)?$/.exec(file);
    if (m) return { shape: 'paddle', base: NAMED[m[1]] ?? NAMED.red };
    // Lettered and numbered paddles are blue: A.png, 1.png.
    if (/^[a-z0-9]{1,2}$/.test(file)) return { shape: 'paddle', base: NAMED.blue, text: file.toUpperCase() };
    return { shape: 'paddle', base: NAMED[file.split('-')[0]] ?? NAMED.red };
  }
  if (h.includes('/shapes/')) {
    const shape: BuiltinShape = /triangle/.test(file)
      ? 'triangle'
      : /star/.test(file)
        ? 'star'
        : /square/.test(file)
          ? 'square'
          : /diamond/.test(file)
            ? 'diamond'
            : /donut/.test(file)
              ? 'donut'
              : /target|polygon/.test(file)
                ? 'target'
                : /cross|plus/.test(file)
                  ? 'cross'
                  : /flag/.test(file)
                    ? 'flag'
                    : 'circle';
    return { shape, base: '#ffffff' };
  }
  return { shape: 'dot', base: '#ffffff' };
}

/** Where the drawn icon's anchor point is, as a fraction of its width and height from the top-left. */
export function builtinAnchor(shape: BuiltinShape): [number, number] {
  if (shape === 'pushpin' || shape === 'paddle') return [0.5, 1];
  if (shape === 'flag') return [0.2, 1];
  return [0.5, 0.5];
}

/** Size of every icon, as Google Earth draws them at scale 1, in CSS pixels. */
export const ICON_PX = 24;

/**
 * Draw a stock icon tinted by `tint` (multiplied in, as Google Earth does).
 * Returns RGBA pixels at the given pixel ratio.
 */
export function drawBuiltin(icon: BuiltinIcon, tint: string | undefined, ratio: number): ImageData {
  const size = Math.round(ICON_PX * ratio);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.scale(ratio, ratio);
  const fill = multiply(icon.base, tint);
  const s = ICON_PX;
  g.lineJoin = 'round';
  g.fillStyle = fill;
  g.strokeStyle = 'rgba(20,20,20,0.85)';
  g.lineWidth = 1.5;
  const path = new Path2D();
  switch (icon.shape) {
    case 'pushpin':
    case 'paddle': {
      // A map pin: round head, point at the bottom centre.
      const r = s * 0.32;
      const cx = s / 2;
      const cy = r + 1.5;
      path.moveTo(cx, s - 1);
      path.bezierCurveTo(cx - r * 0.35, s * 0.72, cx - r, cy + r * 0.75, cx - r, cy);
      path.arc(cx, cy, r, Math.PI, 0);
      path.bezierCurveTo(cx + r, cy + r * 0.75, cx + r * 0.35, s * 0.72, cx, s - 1);
      path.closePath();
      g.fill(path);
      g.stroke(path);
      if (icon.text) {
        g.fillStyle = textOn(fill);
        g.font = `600 ${icon.text.length > 1 ? 9 : 11}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(icon.text, cx, cy + 0.5);
      } else {
        g.fillStyle = 'rgba(255,255,255,0.75)';
        g.beginPath();
        g.arc(cx, cy, r * 0.35, 0, Math.PI * 2);
        g.fill();
      }
      break;
    }
    case 'triangle':
      path.moveTo(s / 2, s * 0.14);
      path.lineTo(s * 0.88, s * 0.82);
      path.lineTo(s * 0.12, s * 0.82);
      path.closePath();
      g.fill(path);
      g.stroke(path);
      break;
    case 'star': {
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.19 : s * 0.42;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const x = s / 2 + r * Math.cos(a);
        const y = s * 0.53 + r * Math.sin(a);
        if (i) path.lineTo(x, y);
        else path.moveTo(x, y);
      }
      path.closePath();
      g.fill(path);
      g.stroke(path);
      break;
    }
    case 'square':
      path.rect(s * 0.27, s * 0.27, s * 0.46, s * 0.46);
      g.fill(path);
      g.stroke(path);
      break;
    case 'diamond':
      path.moveTo(s / 2, s * 0.12);
      path.lineTo(s * 0.88, s / 2);
      path.lineTo(s / 2, s * 0.88);
      path.lineTo(s * 0.12, s / 2);
      path.closePath();
      g.fill(path);
      g.stroke(path);
      break;
    case 'donut':
    case 'target': {
      path.arc(s / 2, s / 2, s * 0.34, 0, Math.PI * 2);
      path.arc(s / 2, s / 2, s * 0.17, 0, Math.PI * 2, true);
      g.fill(path, 'evenodd');
      g.stroke(path);
      if (icon.shape === 'target') {
        g.beginPath();
        g.arc(s / 2, s / 2, s * 0.06, 0, Math.PI * 2);
        g.fill();
      }
      break;
    }
    case 'cross': {
      const w = s * 0.14;
      path.rect(s / 2 - w / 2, s * 0.12, w, s * 0.76);
      path.rect(s * 0.12, s / 2 - w / 2, s * 0.76, w);
      g.stroke(path);
      g.fill(path, 'nonzero');
      break;
    }
    case 'flag':
      g.fillStyle = 'rgba(20,20,20,0.85)';
      g.fillRect(s * 0.18, s * 0.1, 2, s * 0.88);
      path.moveTo(s * 0.18 + 2, s * 0.12);
      path.lineTo(s * 0.86, s * 0.28);
      path.lineTo(s * 0.18 + 2, s * 0.46);
      path.closePath();
      g.fillStyle = fill;
      g.fill(path);
      g.stroke(path);
      break;
    case 'circle':
    case 'dot': {
      const r = icon.shape === 'dot' ? s * 0.2 : s * 0.3;
      path.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      g.fill(path);
      g.stroke(path);
      break;
    }
  }
  return g.getImageData(0, 0, size, size);
}

/**
 * An image from the KMZ, fitted into the icon size and tinted. `hot` is the
 * anchor in image pixels from the top-left.
 */
export function drawImage(img: CanvasImageSource & { width: number; height: number }, tint: string | undefined, ratio: number): ImageData {
  const fit = Math.min(1, (ICON_PX * ratio) / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * fit));
  const h = Math.max(1, Math.round(img.height * fit));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0, w, h);
  if (tint && tint.toLowerCase() !== '#ffffff') {
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = tint;
    g.fillRect(0, 0, w, h);
    // Multiply fills the transparent parts too: cut back to the image's own shape.
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(img, 0, 0, w, h);
  }
  return g.getImageData(0, 0, w, h);
}

/** Multiply two #rrggbb colours, the way Google Earth tints an icon. */
export function multiply(base: string, tint: string | undefined): string {
  if (!tint) return base;
  const a = rgb(base);
  const b = rgb(tint);
  return `#${a.map((v, i) => Math.round((v * b[i]) / 255).toString(16).padStart(2, '0')).join('')}`;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function textOn(hex: string) {
  const [r, g, b] = rgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1e1b4b' : '#ffffff';
}
