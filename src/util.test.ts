import { describe, expect, it } from 'vitest';
import { sourceRows } from './util';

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
