// What a link to a field book shows when it's texted or posted: the tags a
// chat app or social site reads from the page before anyone opens it (Open
// Graph, and X's card). The map page itself is the same for every book; the
// Worker adds these to its <head> (worker/index.ts, bookPage).
//
// The picture is the book's link card, drawn by its owner's browser
// (src/linkcard.ts): the map of the data beside the book's name and what it
// holds. A book behind a password shows the same (Nick, 2026-12-22): the
// password keeps the files to the crew, not the preview.

/** What the Worker knows about a book for its link. */
export interface PreviewBook {
  id: string;
  name: string;
  /** The book's summary as stored (JSON), from its owner's page. */
  summary: string | null;
  /** It has a view password, so its list picture can't be fetched by a chat app. */
  locked: boolean;
  /** When its link card was last drawn; null before it has been. */
  linkCardAt: string | null;
  hasThumb: boolean;
  updatedAt: string;
  files: number;
  days: number;
  lastDay: string | null;
  /** A showcase book: its field data is made up, and what a link to it shows says so first. */
  simulated?: boolean;
}

/** What every description of a showcase book starts with, wherever it is read. */
export const SIMULATED = 'Simulated survey data, made up to show what OpenFieldView does. No crew made these measurements.';

/** The site's own card (public/cards/), for a book with no picture yet. */
export const SITE_CARD = '/cards/openfieldview.jpg';
/** The size of a link card, and of the site's: what chat apps and social sites show best. */
export const CARD_SIZE = { width: 1200, height: 630 };
/** The card on the book's list, a crop of the map: used until the owner's page has drawn the link card. */
const THUMB_SIZE = { width: 640, height: 360 };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "Dec 19, 2026", for a day as the book keeps it, YYYY-MM-DD. */
export function longDay(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(t)) return day;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

function summaryOf(book: PreviewBook): { points?: number; crs?: string } {
  try {
    const s = book.summary ? JSON.parse(book.summary) : null;
    return {
      points: typeof s?.points === 'number' && s.points > 0 ? s.points : undefined,
      crs: typeof s?.crs === 'string' && s.crs ? s.crs.slice(0, 120) : undefined,
    };
  } catch {
    return {};
  }
}

/** One or two sentences on what the book holds, for under the title. */
export function describeBook(book: PreviewBook): string {
  return book.simulated ? `${SIMULATED} ${holds(book)}` : holds(book);
}

function holds(book: PreviewBook): string {
  const { points, crs } = summaryOf(book);
  const facts = [points ? plural(points, 'point') : '', book.files ? plural(book.files, 'file') : '', book.days > 1 ? plural(book.days, 'day') : ''].filter(Boolean);
  if (!facts.length && !book.lastDay) return 'A field book on OpenFieldView. Nothing has been uploaded yet.';
  const last = book.lastDay ? `last upload ${longDay(book.lastDay)}` : '';
  const first = [...facts, last].filter(Boolean).join(', ');
  return `${first[0].toUpperCase()}${first.slice(1)}.${crs ? ` ${crs}.` : ''}`;
}

export interface LinkPreview {
  /** For the page's <title>. */
  title: string;
  /** The <meta> tags, as HTML. */
  tags: string;
}

/**
 * The tags for a book's page: `path` is the address asked for, /b/k7m2xq or
 * one day of it, /b/k7m2xq/2026-12-19; `origin` is the site's own,
 * https://openfieldview.org, since the tags must give whole addresses.
 */
export function linkPreview(book: PreviewBook, origin: string, day?: string): LinkPreview {
  const url = `${origin}/b/${book.id}${day ? `/${day}` : ''}`;
  const title = day ? `${book.name} · ${longDay(day)}` : book.name;
  const description = describeBook(book);
  const alt = `Map of ${book.name}`;
  const image = book.linkCardAt
    ? { url: `${origin}/api/books/${book.id}/link-card.jpg?v=${encodeURIComponent(book.linkCardAt)}`, ...CARD_SIZE, alt }
    : book.hasThumb && !book.locked
      ? { url: `${origin}/api/books/${book.id}/thumbnail?v=${encodeURIComponent(book.updatedAt)}`, ...THUMB_SIZE, alt }
      : { url: `${origin}${SITE_CARD}`, ...CARD_SIZE, alt: 'OpenFieldView' };
  const meta = (key: 'name' | 'property', name: string, content: string | number) => `<meta ${key}="${name}" content="${esc(String(content))}" />`;
  const tags = [
    meta('name', 'description', description),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'OpenFieldView'),
    meta('property', 'og:title', title),
    meta('property', 'og:description', description),
    meta('property', 'og:url', url),
    meta('property', 'og:image', image.url),
    meta('property', 'og:image:type', 'image/jpeg'),
    meta('property', 'og:image:width', image.width),
    meta('property', 'og:image:height', image.height),
    meta('property', 'og:image:alt', image.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
  ].join('\n    ');
  return { title: `${title} · OpenFieldView`, tags: `\n    ${tags}\n  ` };
}
