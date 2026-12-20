import { describe, expect, it } from 'vitest';
import { creditPieces, mergeCredits } from './credits';

// What the street map's tiles say of themselves.
const STREETS =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

describe("the map's credits", () => {
  it('reads a credit as words and links', () => {
    expect(creditPieces(STREETS)).toEqual([
      { text: 'OpenFreeMap', href: 'https://openfreemap.org' },
      { text: ' ' },
      { text: '© OpenMapTiles', href: 'https://www.openmaptiles.org/' },
      { text: ' Data from ' },
      { text: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright' },
    ]);
    expect(creditPieces('Imagery &#169; Esri, Maxar &amp; others ')).toEqual([{ text: 'Imagery © Esri, Maxar & others' }]);
    expect(creditPieces('')).toEqual([]);
    expect(creditPieces('  <b> </b> ')).toEqual([]);
  });

  it('takes nothing from a source but its words and web addresses', () => {
    const pieces = creditPieces(
      `<img src=x onerror="alert(1)"><script>alert(2)</script> Tiles <a href="javascript:alert(3)">here</a> and <a href='https://example.org/a?b=1&amp;c=2' onclick="alert(4)"><b>there</b></a><a href="data:text/html,x">x</a>`,
    );
    // The words are kept, as text. No tag, no script address, no handler.
    expect(pieces).toEqual([{ text: 'alert(2) Tiles here and ' }, { text: 'there', href: 'https://example.org/a?b=1&c=2' }, { text: 'x' }]);
    for (const p of pieces) expect(p.href ?? 'https://').toMatch(/^https?:\/\//);
    expect(JSON.stringify(pieces)).not.toMatch(/onerror|onclick|javascript:|data:|<|>/);
  });

  it('says each credit once', () => {
    const terrain = 'Terrain: <a href="https://example.org/terrain">Mapzen, USGS and others</a>';
    const merged = mergeCredits([STREETS, '', terrain, STREETS, 'Data from OpenStreetMap']);
    expect(merged.length).toBe(2);
    expect(merged[0].map((p) => p.text).join('')).toBe('OpenFreeMap © OpenMapTiles Data from OpenStreetMap');
    expect(merged[1].map((p) => p.text).join('')).toBe('Terrain: Mapzen, USGS and others');
    expect(mergeCredits([])).toEqual([]);
  });
});
