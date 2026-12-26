import { describe, expect, it } from 'vitest';
import { describeBook, linkPreview, longDay, type PreviewBook } from './linkpreview';

const book = (extra: Partial<PreviewBook> = {}): PreviewBook => ({
  id: 'k7m2xq',
  name: '12-345 Main St',
  summary: JSON.stringify({ points: 1240, crs: 'California Zone 3 · NAD83(2011)' }),
  locked: false,
  linkCardAt: '2026-12-21T18:00:00.000Z',
  hasThumb: true,
  updatedAt: '2026-12-21T17:00:00.000Z',
  files: 4,
  days: 3,
  lastDay: '2026-12-19',
  ...extra,
});

/** The content of each tag, by its name. */
function tagsOf(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)" \/>/g)) out[m[1]] = m[2];
  return out;
}

describe('link previews', () => {
  it('says what a book holds in a sentence', () => {
    expect(longDay('2026-12-19')).toBe('Dec 19, 2026');
    expect(describeBook(book())).toBe('1,240 points, 4 files, 3 days, last upload Dec 19, 2026. California Zone 3 · NAD83(2011).');
    expect(describeBook(book({ summary: null, files: 1, days: 1 }))).toBe('1 file, last upload Dec 19, 2026.');
    // A showcase book says first that nobody surveyed it.
    expect(describeBook(book({ summary: null, files: 1, days: 1, simulated: true }))).toBe(
      'Simulated survey data, made up to show what OpenFieldView does. No crew made these measurements. 1 file, last upload Dec 19, 2026.',
    );
    expect(describeBook(book({ summary: '{not json', files: 0, days: 0, lastDay: null }))).toBe('A field book on OpenFieldView. Nothing has been uploaded yet.');
  });

  it("shows the book's card, name and what it holds", () => {
    const { title, tags } = linkPreview(book(), 'https://openfieldview.org');
    expect(title).toBe('12-345 Main St · OpenFieldView');
    const t = tagsOf(tags);
    expect(t['og:title']).toBe('12-345 Main St');
    expect(t['og:url']).toBe('https://openfieldview.org/b/k7m2xq');
    expect(t['og:image']).toBe('https://openfieldview.org/api/books/k7m2xq/link-card.jpg?v=2026-12-21T18%3A00%3A00.000Z');
    expect([t['og:image:width'], t['og:image:height']]).toEqual(['1200', '630']);
    expect(t['twitter:card']).toBe('summary_large_image');
    expect(t['og:description']).toContain('1,240 points');
  });

  it('names the day on a day of the book', () => {
    const t = tagsOf(linkPreview(book(), 'https://openfieldview.org', '2026-12-18').tags);
    expect(t['og:title']).toBe('12-345 Main St · Dec 18, 2026');
    expect(t['og:url']).toBe('https://openfieldview.org/b/k7m2xq/2026-12-18');
  });

  it('uses the map picture from the list of books, then the site card, until the link card is drawn', () => {
    const thumb = tagsOf(linkPreview(book({ linkCardAt: null }), 'https://openfieldview.org').tags);
    expect(thumb['og:image']).toBe('https://openfieldview.org/api/books/k7m2xq/thumbnail?v=2026-12-21T17%3A00%3A00.000Z');
    expect([thumb['og:image:width'], thumb['og:image:height']]).toEqual(['640', '360']);
    const none = tagsOf(linkPreview(book({ linkCardAt: null, hasThumb: false }), 'https://openfieldview.org').tags);
    expect(none['og:image']).toBe('https://openfieldview.org/cards/openfieldview.jpg');
  });

  it('shows a book behind a password like any other', () => {
    const locked = tagsOf(linkPreview(book({ locked: true }), 'https://openfieldview.org').tags);
    expect(locked['og:title']).toBe('12-345 Main St');
    expect(locked['og:image']).toContain('/link-card.jpg');
    // Its list picture needs the password, so the site card stands in until the link card is drawn.
    expect(tagsOf(linkPreview(book({ locked: true, linkCardAt: null }), 'https://openfieldview.org').tags)['og:image']).toBe('https://openfieldview.org/cards/openfieldview.jpg');
  });

  it('keeps a name from breaking out of its tag', () => {
    const { title, tags } = linkPreview(book({ name: 'A "quoted" <b>name</b> & more' }), 'https://openfieldview.org');
    // The title goes in as text (HTMLRewriter escapes it); the tags as HTML.
    expect(title).toBe('A "quoted" <b>name</b> & more · OpenFieldView');
    expect(tags).not.toContain('<b>');
    expect(tags).toContain('content="A &#34;quoted&#34; &#60;b&#62;name&#60;/b&#62; &#38; more"');
  });
});
