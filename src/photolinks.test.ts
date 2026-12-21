// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JxlPoint } from './jxl';
import { parseJxl } from './jxl';
import { photoKey, photoPoints, photosOf } from './photolinks';

const point = (index: number, name: string, attributes: Record<string, string>, deleted = false, features: JxlPoint['features'] = []) =>
  ({ index, name, attributes, features, deleted }) as unknown as JxlPoint;

describe('which point a photo belongs to', () => {
  it('matches a photo by its own name, whatever folder the job gives it', () => {
    expect(photoKey('FontenayTraverse Files\\IMG.jpg')).toBe('img.jpg');
    expect(photoKey('12-345 Files/IMG_0042.JPG')).toBe('img_0042.jpg');
    expect(photoKey(' H23.jpg ')).toBe('h23.jpg');
  });

  it("lists the photos a point's attributes and feature attributes name, once each", () => {
    const p = point(0, 'CP1', { Code: 'CP', Photo: 'Job Files\\CP1.jpg' }, false, [
      { name: 'MON', attributes: { Photo_1: 'Job Files\\CP1.jpg', Photo_2: 'Job Files\\CP1_1.jpeg', Note: 'set 1/2" rebar' } },
    ]);
    expect(photosOf(p)).toEqual(['Job Files\\CP1.jpg', 'Job Files\\CP1_1.jpeg']);
  });

  it('gives each photo the first point that names it, passing over one marked deleted', () => {
    const links = photoPoints([
      point(0, 'OLD', { Photo: 'A.jpg' }, true),
      point(1, 'SANDY', { Photo: 'A.jpg' }),
      point(2, 'SANDY', { Photo: 'A.jpg', Photo2: 'B.jpg' }),
      point(3, 'GONE', { Photo: 'C.jpg' }, true),
      point(4, 'PLAIN', { Code: 'EP' }),
    ]);
    expect(links.get('a.jpg')?.index).toBe(1);
    expect(links.get('b.jpg')?.index).toBe(2);
    // Only a deleted point names it: that's still where it belongs.
    expect(links.get('c.jpg')?.index).toBe(3);
    expect(links.size).toBe(3);
  });

  it("finds a Trimble Access Photo attribute in a JobXML file", () => {
    const sample = readFileSync(resolve(__dirname, '../public/sample.jxl'), 'utf8');
    const withPhoto = sample.replace(
      '<Attribute><Name>Species</Name><Type>Text</Type><Value>Valley oak</Value></Attribute>',
      '$&<Attribute><Name>Photo_1</Name><Type>Photo</Type><Value>Walnut Creek Files\\104_oak.jpg</Value></Attribute>',
    );
    expect(withPhoto).not.toBe(sample);
    const doc = parseJxl(withPhoto);
    const oak = photoPoints(doc.points).get('104_oak.jpg');
    expect(oak?.code).toBe('TREE');
    expect(doc.points[oak!.index]).toBe(oak);
  });
});
