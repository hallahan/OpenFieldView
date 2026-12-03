// @vitest-environment jsdom
//
// Checks the VCE reader against JobXML that Trimble Business Center exported
// from the same project. Real projects are client data and stay out of the
// repository, so this only runs when VCE_PAIRS names a folder of matching
// NAME.vce + NAME.jxl files:
//
//   VCE_PAIRS=~/projects npx vitest run src/vce.compare.test.ts
//
// TBC's JobXML has only Reductions, matched to the VCE's points by LinkId,
// which is the point's serial number in the project.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseJxl, type JxlPoint } from './jxl';
import { projectGrid } from './projection';
import { parseVce } from './vce';

const dir = process.env.VCE_PAIRS;
const pairs = dir ? readdirSync(dir).filter((f) => /\.vce$/i.test(f)).map((f) => f.replace(/\.vce$/i, '')) : [];

/** Metres on the ground for a lat/lon difference in degrees. */
function horizontal(a: JxlPoint, b: JxlPoint): number {
  const dn = (a.coords.lat! - b.coords.lat!) * 111_130;
  const de = (a.coords.lon! - b.coords.lon!) * 111_130 * Math.cos((a.coords.lat! * Math.PI) / 180);
  return Math.hypot(dn, de);
}

/** A point's feature attributes, in name order. TBC sometimes names a feature by everything typed with its code ("TOC PCC5 EL"); the code is the first word. */
const features = (p: JxlPoint) => p.features.map((f) => ({ name: f.name.split(' ')[0], attributes: Object.fromEntries(Object.entries(f.attributes).sort(([a], [b]) => a.localeCompare(b))) }));

describe.skipIf(!pairs.length)('VCE against TBC JobXML', () => {
  for (const name of pairs) {
    it(name, async () => {
      const vce = await parseVce(new Uint8Array(readFileSync(join(dir!, `${name}.vce`))));
      const text = readFileSync(join(dir!, `${name}.jxl`), 'utf8');
      const jxl = parseJxl(text);
      // Place grid points on the map as the app does, each with its own file's calibration.
      for (const doc of [vce, jxl]) projectGrid(doc.points, doc.crs.projection!.proj4, doc.crs.adjustment);
      expect(vce.crs.adjustment).toBeDefined();
      const link = new Map<string, string>();
      for (const m of text.matchAll(/<ID>([0-9a-f]+)<\/ID>\s*<Name>[^<]*<\/Name>\s*<LinkId>(\d+)<\/LinkId>/gi)) link.set(m[1], Number(m[2]).toString(16).padStart(8, '0'));
      const byId = new Map(vce.points.map((p) => [p.id, p]));
      const problems: string[] = [];
      let compared = 0;
      let worstGrid = 0;
      let worstElevation = 0;
      let worstPosition = 0;
      for (const want of jxl.points) {
        // TBC leaves out the code, and the grid of a GNSS-only point, when it has no coordinate to write.
        if (want.coords.north === undefined) continue;
        const got = byId.get(link.get(want.id) ?? '');
        if (!got) {
          problems.push(`${want.name}: missing`);
          continue;
        }
        compared++;
        if (got.name !== want.name) problems.push(`${want.name}: name ${got.name}`);
        if (got.code !== want.code) problems.push(`${want.name}: code ${JSON.stringify(got.code)} != ${JSON.stringify(want.code)}`);
        const g = Math.hypot(got.coords.north! - want.coords.north, got.coords.east! - want.coords.east!);
        worstGrid = Math.max(worstGrid, g);
        if (!(g < 1e-6)) problems.push(`${want.name}: grid off by ${g} m`);
        if (want.coords.elevation !== undefined) {
          const d = Math.abs((got.coords.elevation ?? NaN) - want.coords.elevation);
          worstElevation = Math.max(worstElevation, d);
          if (!(d < 1e-6)) problems.push(`${want.name}: elevation ${got.coords.elevation} != ${want.coords.elevation}`);
        }
        if (got.coords.lat !== undefined && want.coords.lat !== undefined) {
          const h = horizontal(got, want);
          worstPosition = Math.max(worstPosition, h);
          if (!(h < 0.001)) problems.push(`${want.name}: placed ${h.toFixed(4)} m from the JobXML's position`);
        }
        const wantFeatures = JSON.stringify(features(want));
        // TBC's JobXML lists features only from the point's own feature; codes on the observation are the same values.
        if (want.features.length && JSON.stringify(features(got)) !== wantFeatures) {
          problems.push(`${want.name}: features ${JSON.stringify(features(got))} != ${wantFeatures}`);
        }
      }
      console.log(
        `${name}: ${compared} of ${jxl.points.length} JobXML points compared, ${vce.points.length} in the VCE; worst grid ${(worstGrid * 1000).toFixed(4)} mm, ` +
          `elevation ${(worstElevation * 1000).toFixed(4)} mm, position ${(worstPosition * 1000).toFixed(2)} mm`,
      );
      expect(problems.slice(0, 40)).toEqual([]);
    });
  }
});
