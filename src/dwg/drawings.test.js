// Checks on real drawings. None is kept in this repository, so the test looks for them when it runs:
// the files named in DWG_TEST, separated by the system's path delimiter. Each one is opened, rewritten
// and edited. With no drawings it is skipped.
//
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { openDwg, hex } from './dwg.js';
import { writeDwg, objectBytes } from './write.js';
import { cogoPoints, readPointDatabase } from './aecc/points.js';
import { editPoints } from './aecc/points-edit.js';
import { modelSpace } from './draw/model.js';

const files = (process.env.DWG_TEST ?? '').split(path.delimiter).filter(Boolean);

describe.skipIf(!files.length)('real drawings', () => {
  for (const file of files) {
    const name = path.basename(file);
    const dwg = openDwg(fs.readFileSync(file));
    const node = [...dwg.objects.values()].find((o) => o.type === 'AECC_POINT_NODE');

    it(`${name}: rewrites every object bit for bit`, () => {
      const same = openDwg(writeDwg(dwg));
      expect(same.objects.size).toBe(dwg.objects.size);
      for (const [h, o] of dwg.objects) {
        if (Buffer.compare(objectBytes(same.objects.get(h)), objectBytes(o))) throw new Error(`object ${hex(h)} differs`);
      }
    });

    it.skipIf(!node)(`${name}: reads the point database to its end`, () => {
      const db = readPointDatabase(node, dwg.ver);
      expect(db.tailComplete).toBe(true);
      expect(db.reader.str.left()).toBe(0);
      expect(cogoPoints(dwg).length).toBe(db.points.length);
    });

    // Two points whose descriptions the drawing holds, so both a position and a description can be changed.
    const editable = node ? cogoPoints(dwg).filter((p) => p.descriptionStored).sort((x, y) => x.number - y.number).slice(0, 2) : [];
    it.skipIf(editable.length < 2)(`${name}: editing two points changes only those two`, () => {
      const before = new Map(cogoPoints(dwg).map((p) => [p.number, p]));
      const [a, b] = editable.map((p) => p.number);
      const easting = before.get(a).easting + 1.25;
      const out = openDwg(writeDwg(dwg, { replace: editPoints(dwg, [{ number: a, easting, rawDescription: 'CP TEST' }, { number: b, rawDescription: 'EC' }]) }));
      const after = cogoPoints(out);
      const changed = after.filter((p) => JSON.stringify({ ...p, bit: 0 }) !== JSON.stringify({ ...before.get(p.number), bit: 0 })).map((p) => p.number);
      expect(changed.sort((x, y) => x - y)).toEqual([a, b]);
      const pa = after.find((p) => p.number === a);
      expect(pa.easting).toBe(easting);
      expect(pa.rawDescription).toBe('CP TEST');
    });

    it(`${name}: flattens model space without a decoding error`, () => {
      // A drawing of COGO points alone has nothing else to draw, so an empty result is no failure.
      const model = modelSpace(dwg);
      for (const [type, n] of Object.entries(model.stats.skipped)) expect(`${type}: ${n}`).not.toMatch(/:decode/);
    });
  }
});
