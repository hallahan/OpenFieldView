// A field book's link card: the picture a link to the book shows when it's
// texted or posted (its Open Graph image). The map of its data fills the
// right of the card; the panel on the left has the book's name and what it
// holds, like the menu beside the map on the map page.
//
// The owner's page draws it (src/fieldbook.ts, keepLinkCard) and keeps it
// with the book; the Worker names it in the book page's tags
// (worker/linkpreview.ts). The site's own card and the card of a book behind
// a password (public/cards/) were drawn with drawCard too.

/** The card's size in pixels, what chat apps and social sites show best, and the panel's width. */
export const CARD = { width: 1200, height: 630, panel: 460 } as const;
/** Goes up when the card's design changes, so that every book's card is drawn again. */
export const CARD_DESIGN = 1;
/** Some chat apps leave out a picture bigger than about 300 KB. */
export const CARD_MAX_BYTES = 290 * 1024;

const COLORS = {
  paper: '#fffbf0',
  panel: '#f5eedb',
  border: '#ddd5c0',
  ink: '#1e1b4b',
  muted: '#5b6a60',
  accent: '#c2410c',
  grid: '#ebe3cf',
};

// The bundled fonts by name (src/theme.css), not Aptos: the card should look the same from every device.
const FONTS = {
  head: '"EB Garamond Variable", "EB Garamond", Georgia, serif',
  sans: '"Open Sans Variable", "Open Sans", system-ui, sans-serif',
  mono: '"Inconsolata Variable", Inconsolata, ui-monospace, monospace',
  brand: '"Cormorant Garamond", "EB Garamond Variable", Georgia, serif',
};

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** The app's line icons (src/app/icons.tsx) as path data on their 24 px grid. */
const ICONS = {
  points: [circle(6, 7, 2), circle(17, 6, 2), circle(9, 17, 2), circle(18, 16, 2)].join(''),
  file: 'M6 3h9l4 4v14H6V3Z M14 3v5h5',
  calendar: `${box(3.5, 5, 17, 15.5, 2)} M3.5 10h17M8 3v4M16 3v4`,
  lock: `${box(5, 10.5, 14, 10, 2)} M8 10.5V7.5a4 4 0 0 1 8 0v3`,
  collector: `${box(5.5, 2.5, 13, 19, 2)} ${box(8, 5, 8, 6.5, 0.5)} M9 14.5h.01M12 14.5h.01M15 14.5h.01M9 17.5h.01M12 17.5h.01M15 17.5h.01`,
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z M9 4v14M15 6v14',
} as const;
export type CardIcon = keyof typeof ICONS;

export interface CardRow {
  icon: CardIcon;
  text: string;
}

/** The words on a card. */
export interface CardText {
  title: string;
  rows: CardRow[];
  /** Small print at the foot of the panel, such as the coordinate system. */
  foot?: string;
  /** Whose the map is, in the smallest print. */
  credit?: string;
}

/** What a book's card says about it. */
export interface BookFacts {
  name: string;
  points?: number;
  /** Files in the book, each counted once however many versions it has. */
  files: number;
  /** Days with uploads. */
  days: number;
  /** The last of them, YYYY-MM-DD. */
  lastDay?: string;
  /** The coordinate system its data is in, in short. */
  crs?: string;
  credit?: string;
}

const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** "Dec 19, 2026", for a day as the book keeps it, YYYY-MM-DD. The same words as the link's description (worker/linkpreview.ts). */
export function cardDay(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(t)) return day;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function bookCardText(f: BookFacts): CardText {
  const rows: CardRow[] = [];
  if (f.points) rows.push({ icon: 'points', text: f.files ? `${count(f.points, 'point')} in ${count(f.files, 'file')}` : count(f.points, 'point') });
  else if (f.files) rows.push({ icon: 'file', text: count(f.files, 'file') });
  if (f.lastDay) rows.push({ icon: 'calendar', text: f.days > 1 ? `${count(f.days, 'day')}, last ${cardDay(f.lastDay)}` : `Uploaded ${cardDay(f.lastDay)}` });
  return { title: f.name, rows, foot: f.crs, credit: f.credit };
}

export type Measure = (text: string) => number;

/**
 * Break `text` into lines no wider than `width`, at most `maxLines` of them.
 * A word too long for a line is broken where it must be. When the text
 * doesn't fit, the last line ends in an ellipsis and `fits` is false.
 */
export function wrapText(measure: Measure, text: string, width: number, maxLines: number): { lines: string[]; fits: boolean } {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const push = (s: string) => lines.push(s);
  for (let word of words) {
    const tried = line ? `${line} ${word}` : word;
    if (measure(tried) <= width) {
      line = tried;
      continue;
    }
    if (line) push(line);
    line = '';
    // A word wider than a line on its own: as much of it as fits, then the rest.
    while (measure(word) > width && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && measure(word.slice(0, n)) > width) n--;
      push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line) push(line);
  if (lines.length <= maxLines) return { lines, fits: true };
  const kept = lines.slice(0, Math.max(1, maxLines));
  let last = `${kept[kept.length - 1]} ${lines[kept.length]}`;
  while (last.length > 1 && measure(`${last}…`) > width) last = last.slice(0, -1);
  kept[kept.length - 1] = `${last.trimEnd()}…`;
  return { lines: kept, fits: false };
}

/** Title sizes to try, largest first. */
const TITLE_SIZES = [68, 62, 56, 50, 46, 42, 38];
const TITLE_LEADING = 1.08;
const TITLE_MAX_LINES = 4;

/** The largest size the title fits at, in `width` and `maxHeight`; at the smallest, it's cut short. */
export function fitTitle(measureAt: (size: number) => Measure, text: string, width: number, maxHeight: number): { size: number; lineHeight: number; lines: string[] } {
  for (const size of TITLE_SIZES) {
    const lineHeight = Math.round(size * TITLE_LEADING);
    const maxLines = Math.min(TITLE_MAX_LINES, Math.floor(maxHeight / lineHeight));
    if (maxLines < 1) continue;
    const { lines, fits } = wrapText(measureAt(size), text, width, maxLines);
    if (fits) return { size, lineHeight, lines };
  }
  const size = TITLE_SIZES[TITLE_SIZES.length - 1];
  const lineHeight = Math.round(size * TITLE_LEADING);
  return { size, lineHeight, lines: wrapText(measureAt(size), text, width, Math.max(1, Math.min(TITLE_MAX_LINES, Math.floor(maxHeight / lineHeight)))).lines };
}

// The panel, in pixels of the card.
const PAD = 44;
const BRAND_TOP = 38;
const BRAND_SIZE = 46;
const MIDDLE_TOP = 124;
const ROW_STEP = 44;
const ROW_FONT = 23;
const ICON = 26;
const TITLE_GAP = 24;
const FOOT_FONT = 19;
const FOOT_LEADING = 24;
const CREDIT_FONT = 13;
const CREDIT_LEADING = 17;

/** Where everything on the panel goes. Pure, for the tests; `measure` gives a width for a font and text. */
export function layoutPanel(text: CardText, measure: (font: string, text: string) => number) {
  const inner = CARD.panel - 2 * PAD;
  const creditFont = `400 ${CREDIT_FONT}px ${FONTS.sans}`;
  const credit = text.credit ? wrapText((s) => measure(creditFont, s), text.credit, inner, 2).lines : [];
  // The credit's last line sits at the foot of the card.
  const creditTop = CARD.height - 18 - credit.length * CREDIT_LEADING;
  const footFont = `500 ${FOOT_FONT}px ${FONTS.mono}`;
  const foot = text.foot ? wrapText((s) => measure(footFont, s), text.foot, inner, 2).lines : [];
  // The foot's last line sits over the credit, or where it would be.
  const footBottom = credit.length ? creditTop - 12 : CARD.height - 34;
  const footTop = footBottom - foot.length * FOOT_LEADING;
  const middleBottom = (foot.length ? footTop : footBottom) - 24;
  const rowsHeight = text.rows.length * ROW_STEP;
  const room = middleBottom - MIDDLE_TOP - rowsHeight - (text.rows.length ? TITLE_GAP : 0);
  const title = fitTitle((size) => (s) => measure(`600 ${size}px ${FONTS.head}`, s), text.title, inner, room);
  const block = title.lines.length * title.lineHeight + (text.rows.length ? TITLE_GAP : 0) + rowsHeight;
  // A little above the middle of the room there is.
  const top = MIDDLE_TOP + Math.max(0, (middleBottom - MIDDLE_TOP - block) * 0.4);
  const rowTop = top + title.lines.length * title.lineHeight + (text.rows.length ? TITLE_GAP : 0);
  return {
    title: { ...title, font: `600 ${title.size}px ${FONTS.head}`, top },
    rows: text.rows.map((row, i) => {
      const font = `600 ${ROW_FONT}px ${FONTS.sans}`;
      const width = inner - ICON - 12;
      return { ...row, text: wrapText((s) => measure(font, s), row.text, width, 1).lines[0] ?? '', font, middle: rowTop + i * ROW_STEP + ROW_STEP / 2 };
    }),
    foot: { lines: foot, font: footFont, top: footTop },
    credit: { lines: credit, font: creditFont, top: creditTop },
  };
}

function drawIcon(ctx: CanvasRenderingContext2D, icon: CardIcon, x: number, y: number, size: number, color: string, width = 2) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(ICONS[icon]));
  ctx.restore();
}

export interface CardPictures {
  /** The map, drawn to fill the right of the card (CARD.width - CARD.panel by CARD.height). */
  map?: CanvasImageSource;
  /** Where there is no map: an icon in the middle of plain paper. */
  emptyIcon?: CardIcon;
  /** The OpenFieldView logo (public/binoculars.svg). */
  logo?: CanvasImageSource;
}

/** Draw a card on a canvas of CARD.width by CARD.height. */
export function drawCard(ctx: CanvasRenderingContext2D, text: CardText, pictures: CardPictures = {}) {
  const { width: W, height: H, panel: P } = CARD;
  ctx.save();
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, W, H);

  // The map, or a sheet of grid paper.
  if (pictures.map) {
    ctx.drawImage(pictures.map, P, 0, W - P, H);
  } else {
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = P + 38; x < W; x += 76) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = 37; y < H; y += 76) {
      ctx.moveTo(P, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();
    if (pictures.emptyIcon) {
      // On a round seal of the panel's paper.
      const size = 150;
      const [cx, cy] = [P + (W - P) / 2, H / 2];
      ctx.beginPath();
      ctx.arc(cx, cy, 128, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.panel;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = COLORS.border;
      ctx.stroke();
      drawIcon(ctx, pictures.emptyIcon, cx - size / 2, cy - size / 2 - 4, size, COLORS.muted, 1.5);
    }
  }
  // The panel throws a soft shadow on the map, as the menu does on the map page.
  const shade = ctx.createLinearGradient(P, 0, P + 16, 0);
  shade.addColorStop(0, 'rgba(30, 27, 75, 0.16)');
  shade.addColorStop(1, 'rgba(30, 27, 75, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(P, 0, 16, H);
  ctx.fillStyle = COLORS.panel;
  ctx.fillRect(0, 0, P, H);
  ctx.fillStyle = COLORS.border;
  ctx.fillRect(P - 2, 0, 2, H);

  // The logo and the name of the app, as in the top bar.
  if (pictures.logo) ctx.drawImage(pictures.logo, PAD, BRAND_TOP, BRAND_SIZE, BRAND_SIZE);
  ctx.fillStyle = COLORS.ink;
  ctx.textBaseline = 'middle';
  ctx.font = `700 36px ${FONTS.brand}`;
  ctx.fillText('OpenFieldView', pictures.logo ? PAD + BRAND_SIZE + 12 : PAD, BRAND_TOP + BRAND_SIZE / 2 + 1);

  const layout = layoutPanel(text, (font, s) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  });
  ctx.font = layout.title.font;
  ctx.fillStyle = COLORS.ink;
  layout.title.lines.forEach((line, i) => ctx.fillText(line, PAD, layout.title.top + (i + 0.5) * layout.title.lineHeight));
  for (const row of layout.rows) {
    drawIcon(ctx, row.icon, PAD, row.middle - ICON / 2, ICON, COLORS.accent);
    ctx.font = row.font;
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(row.text, PAD + ICON + 12, row.middle + 1);
  }
  ctx.font = layout.foot.font;
  ctx.fillStyle = COLORS.muted;
  layout.foot.lines.forEach((line, i) => ctx.fillText(line, PAD, layout.foot.top + (i + 0.5) * FOOT_LEADING));
  ctx.font = layout.credit.font;
  layout.credit.lines.forEach((line, i) => ctx.fillText(line, PAD, layout.credit.top + (i + 0.5) * CREDIT_LEADING));
  ctx.restore();
}

/** Wait for the card's fonts, so that it isn't drawn in the fallbacks. */
export async function loadCardFonts(): Promise<void> {
  const fonts = [`600 60px ${FONTS.head}`, `600 23px ${FONTS.sans}`, `500 19px ${FONTS.mono}`, `700 36px ${FONTS.brand}`, `400 13px ${FONTS.sans}`];
  await Promise.all(fonts.map((f) => document.fonts.load(f).catch(() => [])));
}

/** An image from this site, such as the logo; undefined if it doesn't load. */
export function loadImage(src: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = src;
  });
}

/** The card as a JPEG small enough for every chat app: as good as fits under CARD_MAX_BYTES. */
export async function cardJpeg(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
  for (const quality of [0.86, 0.78, 0.7, 0.6, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= CARD_MAX_BYTES) return blob;
  }
  return undefined;
}

/** A whole card, as a canvas. */
export async function renderCard(text: CardText, pictures: Omit<CardPictures, 'logo'> = {}): Promise<HTMLCanvasElement> {
  await loadCardFonts();
  const logo = await loadImage('/binoculars.svg');
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  drawCard(canvas.getContext('2d')!, text, { ...pictures, logo });
  return canvas;
}
