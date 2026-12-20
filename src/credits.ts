// Whose the map is. Each source of the basemap says who has to be credited
// for it. The app says so in the small print of its menu, beside the map,
// instead of over the map, where the line took room from the job.

export interface CreditPiece {
  text: string;
  /** Where the words lead, when they are a link. */
  href?: string;
}

const NAMED: Record<string, string> = { copy: '©', amp: '&', nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·' };

/** Text as it reads, from text as HTML spells it. */
function plain(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ');
}

/**
 * One source's credit as words and links. A source sends its credit as HTML,
 * and a tile server is someone else's: none of it goes on the page as it
 * came, only its words and the web addresses its links lead to.
 */
export function creditPieces(html: string): CreditPiece[] {
  const out: CreditPiece[] = [];
  const add = (text: string, href?: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && !last.href && !href) last.text = `${last.text}${text}`.replace(/\s+/g, ' ');
    else out.push(href ? { text, href } : { text });
  };
  const link = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi;
  let at = 0;
  for (const m of html.matchAll(link)) {
    add(plain(html.slice(at, m.index)));
    const href = plain(m[1] ?? m[2] ?? '').trim();
    const text = plain(m[3]).trim();
    add(text, /^https?:\/\/[^\s"'<>]+$/i.test(href) ? href : undefined);
    at = m.index + m[0].length;
  }
  add(plain(html.slice(at)));
  // No space before the first word or after the last.
  if (out.length && !out[0].href) out[0].text = out[0].text.trimStart();
  if (out.length && !out[out.length - 1].href) out[out.length - 1].text = out[out.length - 1].text.trimEnd();
  return out.filter((p) => p.text);
}

const words = (pieces: CreditPiece[]) => pieces.map((p) => p.text).join('');

/**
 * The credits of a map's sources, each said once: one that only repeats
 * part of another is left out, as two layers of one provider would.
 */
export function mergeCredits(credits: string[]): CreditPiece[][] {
  const all = credits.map(creditPieces).filter((pieces) => pieces.length);
  return all.filter((pieces, i) => {
    const mine = words(pieces);
    return !all.some((other, j) => {
      const theirs = words(other);
      return j !== i && (theirs === mine ? j < i : theirs.includes(mine));
    });
  });
}
