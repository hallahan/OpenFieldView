// @vitest-environment jsdom
//
// Checks the JOB reader against JobXML exported from the same job. Real jobs
// are client data and stay out of the repository, so this only runs when
// JOB_PAIRS names a folder of matching NAME.job + NAME.jxl files:
//
//   JOB_PAIRS=~/jobs npx vitest run src/job.compare.test.ts
//
// A JXL exported earlier than its JOB is fine: points the JXL doesn't have yet
// are skipped. Elevations are worked out with the geoid model the site serves
// (public/geoid/), or with JOB_GEOID=<path to the job's .ggf> instead.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readGgf, type Geoid } from './geoid';
import { servedGeoid, withTiles } from './geoidtiles';
import { jobGeoidFile, parseJob } from './job';
import { parseJxl, type JxlPoint } from './jxl';

const dir = process.env.JOB_PAIRS;
const pairs = dir ? readdirSync(dir).filter((f) => /\.job$/i.test(f)).map((f) => f.replace(/\.job$/i, '')) : [];

const ggf = process.env.JOB_GEOID ? readGgf(new Uint8Array(readFileSync(process.env.JOB_GEOID))) : undefined;
const fromRepo = async (path: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'public', 'geoid', path)));

/** Numbers to the nearest 0.01 mm (or 1e-5 of whatever they are), so two reductions of the same thing compare equal. */
function rounded(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null, (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)));
}

/** Meters on the ground for a lat/lon difference in degrees. */
function horizontal(a: JxlPoint, b: JxlPoint): number {
  const dn = (a.coords.lat! - b.coords.lat!) * 111_130;
  const de = (a.coords.lon! - b.coords.lon!) * 111_130 * Math.cos((a.coords.lat! * Math.PI) / 180);
  return Math.hypot(dn, de);
}

// Shown from JobXML fields the JOB reader doesn't decode yet.
const SKIPPED = new Set(['Warnings at storage']);

describe.skipIf(!pairs.length)('JOB against JXL', () => {
  for (const name of pairs) {
    it(name, { timeout: 60_000 }, async () => {
      const bytes = new Uint8Array(readFileSync(join(dir!, `${name}.job`)));
      const wanted = jobGeoidFile(bytes);
      const geoid: Geoid | undefined = ggf ?? (wanted ? await servedGeoid(wanted, fromRepo) : undefined);
      const job = await withTiles(geoid, (g) => parseJob(bytes, { geoid: g }));
      const jxl = parseJxl(readFileSync(join(dir!, `${name}.jxl`), 'utf8'));
      const byId = new Map(job.points.map((p) => [p.id, p]));
      const problems: string[] = [];
      let compared = 0;
      let worst = 0;
      let worstGrid = 0;
      let worstElevation = 0;
      let elevations = 0;
      for (const want of jxl.points) {
        const got = byId.get(want.id);
        if (!got) {
          problems.push(`${want.name}: missing`);
          continue;
        }
        compared++;
        const diff = (what: string, a: unknown, b: unknown) => {
          if (JSON.stringify(a) !== JSON.stringify(b)) problems.push(`${want.name} ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
        };
        diff('name', got.name, want.name);
        diff('code', got.code, want.code);
        diff('deleted', got.deleted, want.deleted);
        diff('method', got.method, want.method);
        diff('survey method', got.surveyMethod, want.surveyMethod);
        diff('classification', got.classification, want.classification);
        diff('type', got.type, want.type);
        // Older Access versions also list codes without attributes (BL, EL...)
        // as features; newer ones don't, and neither does the JOB reader.
        // Photo paths use a backslash or a slash depending on the version.
        const withAttributes = (p: JxlPoint) =>
          JSON.parse(JSON.stringify(p.features.filter((f) => Object.keys(f.attributes).length)).replace(/\\\\/g, '/'));
        diff('features', withAttributes(got), withAttributes(want));
        diff('stored', got.stored, want.stored);
        if (want.coords.lat !== undefined) {
          if (got.coords.lat === undefined) problems.push(`${want.name}: no position`);
          else {
            const h = horizontal(got, want);
            const v = Math.abs((got.coords.height ?? NaN) - (want.coords.height ?? NaN));
            worst = Math.max(worst, h, v);
            if (!(h < 0.001 && v < 0.001)) problems.push(`${want.name}: off by ${h.toFixed(4)} m horizontally, ${v.toFixed(4)} m vertically`);
          }
        }
        if (want.coords.north !== undefined && got.coords.north !== undefined) {
          const g = Math.hypot(got.coords.north - want.coords.north, got.coords.east! - want.coords.east!);
          worstGrid = Math.max(worstGrid, g);
          if (!(g < 0.001)) problems.push(`${want.name}: grid off by ${g.toFixed(4)} m`);
        }
        if (want.coords.elevation !== undefined && (geoid || want.coords.lat === undefined)) {
          const d = Math.abs((got.coords.elevation ?? NaN) - want.coords.elevation);
          elevations++;
          worstElevation = Math.max(worstElevation, d);
          if (!(d < 0.0005)) problems.push(`${want.name}: elevation ${got.coords.elevation} != ${want.coords.elevation}`);
        }
        diff('observation', rounded(got.observation.map((g) => ({ ...g, props: g.props.filter((p) => !SKIPPED.has(p.label)) }))), rounded(want.observation.map((g) => ({ ...g, props: g.props.filter((p) => !SKIPPED.has(p.label)) }))));
      }
      // The calibration tab's content: adjustments, pairs and residuals, RTK bases.
      const calibration = (c: typeof jxl.calibration) => rounded(c && { ...c, vertical: c.vertical && { ...c.vertical, geoid: undefined } });
      const [gotCalibration, wantCalibration] = [calibration(job.calibration), calibration(jxl.calibration)];
      if (JSON.stringify(gotCalibration) !== JSON.stringify(wantCalibration)) {
        problems.push(`calibration: ${JSON.stringify(gotCalibration)} != ${JSON.stringify(wantCalibration)}`);
      }
      expect(job.points.length).toBe(jxl.points.length);
      console.log(
        `${name}: ${compared} of ${jxl.points.length} JXL points compared, ${job.points.length} in the JOB; worst position ${(worst * 1000).toFixed(2)} mm, ` +
          `grid ${(worstGrid * 1000).toFixed(2)} mm, elevation ${(worstElevation * 1000).toFixed(2)} mm on ${elevations} points`,
      );
      expect(problems.slice(0, 40)).toEqual([]);
    });
  }
});
