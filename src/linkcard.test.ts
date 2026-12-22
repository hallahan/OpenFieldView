import { describe, expect, it } from 'vitest';
import { bookCardText, CARD, cardDay, fitTitle, layoutPanel, wrapText } from './linkcard';

// Every letter 10 px wide at 20 px: wide enough to see the lines break where they should.
const fixed = (size = 20) => (s: string) => s.length * size * 0.5;
const sizeOf = (font: string) => Number(/(\d+)px/.exec(font)![1]);

describe('the link card', () => {
  it("says what a book holds in two short lines", () => {
    expect(cardDay('2026-12-19')).toBe('Dec 19, 2026');
    expect(bookCardText({ name: 'Main St', points: 1240, files: 4, days: 3, lastDay: '2026-12-19', crs: 'CA Zone 3' })).toEqual({
      title: 'Main St',
      rows: [
        { icon: 'points', text: '1,240 points in 4 files' },
        { icon: 'calendar', text: '3 days, last Dec 19, 2026' },
      ],
      foot: 'CA Zone 3',
      credit: undefined,
    });
    expect(bookCardText({ name: 'Photos', files: 1, days: 1, lastDay: '2026-12-19' }).rows).toEqual([
      { icon: 'file', text: '1 file' },
      { icon: 'calendar', text: 'Uploaded Dec 19, 2026' },
    ]);
    expect(bookCardText({ name: 'Empty', files: 0, days: 0 }).rows).toEqual([]);
  });

  it('wraps at spaces, breaks a word too long for a line, and cuts what does not fit', () => {
    expect(wrapText(fixed(), 'Main Street topo for the county', 120, 3)).toEqual({ lines: ['Main Street', 'topo for the', 'county'], fits: true });
    expect(wrapText(fixed(), 'Abcdefghijklmnopqrstuvwxyz', 100, 4)).toEqual({ lines: ['Abcdefghij', 'klmnopqrst', 'uvwxyz'], fits: true });
    const cut = wrapText(fixed(), 'one two three four five six', 70, 2);
    expect(cut.fits).toBe(false);
    expect(cut.lines).toHaveLength(2);
    expect(cut.lines[1].endsWith('…')).toBe(true);
    expect(fixed()(cut.lines[1])).toBeLessThanOrEqual(70);
  });

  it('sets a short name large and a long one smaller', () => {
    const short = fitTitle((size) => fixed(size), 'Main St', 372, 300);
    const long = fitTitle((size) => fixed(size), '12-345 Caltrans District 4 Guardrail Topo, Interstate 680 at Walnut Creek, Phase 2', 372, 300);
    expect(short.size).toBe(68);
    expect(long.size).toBeLessThan(short.size);
    expect(long.lines.length * long.lineHeight).toBeLessThanOrEqual(300);
  });

  it('keeps everything on the panel inside the card', () => {
    const name = 'A field book with a very long name that goes on and on past where any crew would stop typing it, 12-345';
    const layout = layoutPanel(
      { title: name, rows: bookCardText({ name, points: 9, files: 1, days: 2, lastDay: '2026-12-19' }).rows, foot: 'NAD83(2011) / California zone 3 (ftUS) · NAD83(2011) epoch 2017.50', credit: 'Map: © OpenMapTiles © OpenStreetMap contributors' },
      (font, s) => fixed(sizeOf(font))(s),
    );
    const titleBottom = layout.title.top + layout.title.lines.length * layout.title.lineHeight;
    expect(layout.title.top).toBeGreaterThan(100);
    expect(layout.rows[0].middle).toBeGreaterThan(titleBottom);
    expect(layout.rows[1].middle + 22).toBeLessThan(layout.foot.top);
    expect(layout.foot.lines).toHaveLength(2);
    expect(layout.foot.top + layout.foot.lines.length * 24).toBeLessThanOrEqual(layout.credit.top);
    expect(layout.credit.top + layout.credit.lines.length * 17).toBeLessThan(CARD.height);
    for (const row of layout.rows) expect(fixed(sizeOf(row.font))(row.text)).toBeLessThanOrEqual(CARD.panel - 88);
  });
});
