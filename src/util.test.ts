import { describe, expect, it } from 'vitest';
import { linked, sourceRows } from './util';

describe('linked', () => {
  it('leaves plain text as escaped text', () => {
    expect(linked('Cut & fill <2 ft>')).toBe('Cut &#38; fill &#60;2 ft&#62;');
  });

  it('makes an address a link and shortens a long one to its site and last part', () => {
    const html = linked('The county keeps it at https://maps.example.gov/public/Record%20of%20Surveys/VOL001/001M01.pdf.');
    expect(html).toBe('The county keeps it at <a href="https://maps.example.gov/public/Record%20of%20Surveys/VOL001/001M01.pdf" target="_blank" rel="noopener noreferrer">maps.example.gov/…/001M01.pdf</a>.');
  });

  it('shows a short address whole, and keeps the comma after it out of the link', () => {
    expect(linked('See https://example.org/docs, then the map')).toBe('See <a href="https://example.org/docs" target="_blank" rel="noopener noreferrer">example.org/docs</a>, then the map');
  });

  it('does not let an address break out of its link', () => {
    const html = linked('https://example.org/a"onmouseover="x');
    expect(html).not.toContain('"onmouseover');
    expect(html.startsWith('<a href="https://example.org/a"')).toBe(true);
  });
});

describe('sourceRows', () => {
  it('names where a tapped thing came from, leaving out what is not known', () => {
    const html = sourceRows([
      ['File', 'Limits <north>.kmz'],
      ['Layer', 'Survey limits'],
      ['Folder', ''],
      ['Uploaded', undefined],
    ]);
    expect(html).toBe('<table class="kml-from"><tr><th>File</th><td>Limits &#60;north&#62;.kmz</td></tr><tr><th>Layer</th><td>Survey limits</td></tr></table>');
  });

  it('is nothing when nothing is known', () => {
    expect(sourceRows([['File', undefined]])).toBe('');
  });
});
