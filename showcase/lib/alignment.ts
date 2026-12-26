// A road's centerline as a designer gives it to a survey crew: tangents and
// circular curves from a beginning station, a profile of grades and vertical
// curves, and the section the road is built to. From these come the places
// and elevations a crew stakes, and the LandXML file the crew is handed.

import { FT, angleDiff, azimuth, dist, polar, wrap360, type Grid } from './geo.ts';
import { SIMULATED } from './book.ts';

const RAD = Math.PI / 180;

/** A grade break, or the middle of a vertical curve `length` long. Distances along the line in meters from its beginning. */
export interface Pvi {
  s: number;
  z: number;
  length: number;
}

interface Piece {
  kind: 'line' | 'curve';
  /** Distance along the alignment at its start, meters. */
  s0: number;
  length: number;
  start: Grid;
  end: Grid;
  /** Direction at its start, degrees from north. */
  az0: number;
  radius?: number;
  center?: Grid;
  /** Turning to the right, looking up station. */
  cw?: boolean;
  pi?: Grid;
}

export class Alignment {
  readonly pieces: Piece[] = [];
  readonly length: number;

  /**
   * @param startStation the station of its beginning, meters (41 200 ft is 412+00).
   * @param pis its points of intersection, first and last being its ends; a radius rounds the corner at one.
   */
  constructor(
    readonly name: string,
    readonly startStation: number,
    pis: { p: Grid; radius?: number }[],
    readonly pvis: Pvi[] = [],
  ) {
    let s = 0;
    let from = pis[0].p;
    for (let i = 1; i < pis.length; i++) {
      const pi = pis[i];
      const back = azimuth(pis[i - 1].p, pi.p);
      if (i === pis.length - 1 || !pi.radius) {
        const length = dist(from, pi.p);
        this.pieces.push({ kind: 'line', s0: s, length, start: from, end: pi.p, az0: back });
        s += length;
        from = pi.p;
        continue;
      }
      const ahead = azimuth(pi.p, pis[i + 1].p);
      const delta = angleDiff(ahead, back);
      const tangent = pi.radius * Math.tan((Math.abs(delta) * RAD) / 2);
      const pc = polar(pi.p, back + 180, tangent);
      const pt = polar(pi.p, ahead, tangent);
      const cw = delta > 0;
      const line = dist(from, pc);
      this.pieces.push({ kind: 'line', s0: s, length: line, start: from, end: pc, az0: back });
      s += line;
      const arc = pi.radius * Math.abs(delta) * RAD;
      this.pieces.push({ kind: 'curve', s0: s, length: arc, start: pc, end: pt, az0: back, radius: pi.radius, center: polar(pc, back + (cw ? 90 : -90), pi.radius), cw, pi: pi.p });
      s += arc;
      from = pt;
    }
    this.length = s;
  }

  /** The station of a distance along the line, meters. */
  station(s: number): number {
    return this.startStation + s;
  }

  /** A station as it is written on a stake, in feet: 412+50.00. */
  label(s: number, places = 2): string {
    const feet = this.station(s) / FT;
    const whole = Math.floor(feet / 100 + 1e-9);
    return `${whole}+${Math.max(0, feet - whole * 100).toFixed(places).padStart(places ? places + 3 : 2, '0')}`;
  }

  private pieceAt(s: number): Piece {
    return this.pieces.find((p) => s <= p.s0 + p.length) ?? this.pieces[this.pieces.length - 1];
  }

  /** The place and direction at a distance along the line. */
  at(s: number): { p: Grid; az: number } {
    const piece = this.pieceAt(s);
    const d = s - piece.s0;
    if (piece.kind === 'line') return { p: polar(piece.start, piece.az0, d), az: piece.az0 };
    const turn = ((d / piece.radius!) / RAD) * (piece.cw ? 1 : -1);
    const fromCenter = azimuth(piece.center!, piece.start);
    return { p: polar(piece.center!, fromCenter + turn, piece.radius!), az: wrap360(piece.az0 + turn) };
  }

  /** A place to the side of the line: right of up station is positive. */
  pt(s: number, right: number): Grid {
    const { p, az } = this.at(s);
    return polar(p, az + 90, right);
  }

  /** The distance along the line and the offset of a place (right positive). */
  locate(p: Grid): { s: number; o: number } {
    let best = { s: 0, o: Infinity };
    for (const piece of this.pieces) {
      let d: number;
      let o: number;
      if (piece.kind === 'line') {
        const [dn, de] = [p.n - piece.start.n, p.e - piece.start.e];
        const [cn, ce] = [Math.cos(piece.az0 * RAD), Math.sin(piece.az0 * RAD)];
        d = dn * cn + de * ce;
        o = de * cn - dn * ce;
      } else {
        const turn = angleDiff(azimuth(piece.center!, p), azimuth(piece.center!, piece.start)) * (piece.cw ? 1 : -1);
        d = turn * RAD * piece.radius!;
        o = (piece.radius! - dist(piece.center!, p)) * (piece.cw ? 1 : -1);
      }
      // A place past an end belongs to the next piece, or to this one carried on if it is the last.
      const first = piece === this.pieces[0];
      const last = piece === this.pieces[this.pieces.length - 1];
      if ((d < -1e-6 && !first) || (d > piece.length + 1e-6 && !last)) continue;
      if (Math.abs(o) < Math.abs(best.o)) best = { s: piece.s0 + d, o };
    }
    return best;
  }

  /** The profile grade elevation at a distance along the line. */
  pg(s: number): number {
    const v = this.pvis;
    if (!v.length) return 0;
    const grade = (i: number) => (v[i + 1].z - v[i].z) / (v[i + 1].s - v[i].s);
    for (let i = 1; i < v.length - 1; i++) {
      const half = v[i].length / 2;
      if (half > 0 && s >= v[i].s - half && s <= v[i].s + half) {
        const [g1, g2] = [grade(i - 1), grade(i)];
        const x = s - (v[i].s - half);
        return v[i].z - g1 * half + g1 * x + ((g2 - g1) / (2 * v[i].length)) * x * x;
      }
    }
    let i = v.findIndex((q) => q.s > s) - 1;
    if (i === -2) i = v.length - 2;
    i = Math.max(0, Math.min(v.length - 2, i));
    return v[i].z + grade(i) * (s - v[i].s);
  }

  /** The line as points, for drawing. */
  line(from = 0, to = this.length, step = 2, right = 0): Grid[] {
    const out: Grid[] = [];
    for (let s = from; s < to; s += step) out.push(this.pt(s, right));
    out.push(this.pt(to, right));
    return out;
  }

  /** The file a designer sends: LandXML 1.2 in US survey feet, with the profile and any figures beside the line. */
  toLandXml(o: { project: string; profileName?: string; figures?: { name: string; line: Grid[]; closed?: boolean }[]; desc?: string; /** More of the file, as lines of XML: lots, pipes. */ more?: string[] }): string {
    const f = (m: number, places = 4) => (m / FT).toFixed(places);
    const ne = (p: Grid) => `${f(p.n)} ${f(p.e)}`;
    const dir = (az: number) => wrap360(az).toFixed(6);
    const geom = this.pieces.map((p) =>
      p.kind === 'line'
        ? `        <Line dir="${dir(p.az0)}" length="${f(p.length)}" staStart="${f(this.station(p.s0))}"><Start>${ne(p.start)}</Start><End>${ne(p.end)}</End></Line>`
        : `        <Curve rot="${p.cw ? 'cw' : 'ccw'}" crvType="arc" radius="${f(p.radius!)}" length="${f(p.length)}" delta="${((p.length / p.radius!) / RAD).toFixed(6)}" dirStart="${dir(p.az0)}" staStart="${f(this.station(p.s0))}"><Start>${ne(p.start)}</Start><Center>${ne(p.center!)}</Center><End>${ne(p.end)}</End><PI>${ne(p.pi!)}</PI></Curve>`,
    );
    const profile = this.pvis.map((v, i) =>
      v.length > 0 && i > 0 && i < this.pvis.length - 1
        ? `          <ParaCurve length="${f(v.length)}">${f(this.station(v.s))} ${f(v.z)}</ParaCurve>`
        : `          <PVI>${f(this.station(v.s))} ${f(v.z)}</PVI>`,
    );
    const figures = (o.figures ?? []).map((g) => {
      const pts = g.closed ? [...g.line, g.line[0]] : g.line;
      const lines = pts.slice(1).map((b, i) => `        <Line><Start>${ne(pts[i])}</Start><End>${ne(b)}</End></Line>`);
      return [`    <PlanFeature name="${g.name}">`, '      <CoordGeom>', ...lines, '      </CoordGeom>', '    </PlanFeature>'].join('\n');
    });
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="" time="" language="English" readOnly="false">',
      '  <Units>',
      '    <Imperial areaUnit="squareFoot" linearUnit="USSurveyFoot" volumeUnit="cubicYard" temperatureUnit="fahrenheit" pressureUnit="inHG" diameterUnit="inch" angularUnit="decimal degrees" directionUnit="decimal degrees"/>',
      '  </Units>',
      `  <Project name="${o.project}" desc="${SIMULATED}"/>`,
      '  <Application name="OpenFieldView showcase generator" desc="Simulated design data"/>',
      '  <Alignments>',
      `    <Alignment name="${this.name}" length="${f(this.length)}" staStart="${f(this.startStation)}"${o.desc ? ` desc="${o.desc}"` : ''}>`,
      '      <CoordGeom>',
      ...geom,
      '      </CoordGeom>',
      ...(profile.length ? ['      <Profile>', `        <ProfAlign name="${o.profileName ?? `${this.name} PG`}">`, ...profile, '        </ProfAlign>', '      </Profile>'] : []),
      '    </Alignment>',
      '  </Alignments>',
      ...(figures.length ? ['  <PlanFeatures>', ...figures, '  </PlanFeatures>'] : []),
      ...(o.more ?? []),
      '</LandXML>',
      '',
    ].join('\n');
  }
}

/** The section a road is built to, the same both sides unless the crown is turned by superelevation. */
export interface RoadSection {
  /** Width of one lane and of one shoulder, meters. */
  lane: number;
  shoulder: number;
  /** Fall across the lane and the shoulder, as a ratio: 0.02 is two percent. */
  crown: number;
  shoulderFall: number;
  /**
   * Where the road is banked for a curve: the side on the inside of the curve, and how far the bank has
   * come, from minus the crown (not yet begun) through zero (the outside lane level) to the full rate.
   */
  superelevation?: (s: number) => { low: -1 | 1; rate: number } | undefined;
  /** Slopes beyond the shoulder, run over rise. */
  fill: number;
  cut: number;
}

/** A road's design: the line, and the section carried along it. */
export class RoadDesign {
  constructor(
    readonly line: Alignment,
    readonly section: RoadSection,
  ) {}

  /** Offset of the hinge point, the outer edge of the shoulder. */
  get hinge(): number {
    return this.section.lane + this.section.shoulder;
  }

  /** The finished surface's elevation at a place on the lanes or shoulders. */
  z(s: number, right: number): number {
    const k = this.section;
    const side = right < 0 ? -1 : 1;
    const out = Math.abs(right);
    const bank = k.superelevation?.(s);
    // The lane's fall away from the centerline on this side: the crown, or the bank of a curve.
    const fall = !bank ? k.crown : side === bank.low ? Math.max(k.crown, bank.rate) : -bank.rate;
    const lanes = Math.min(out, k.lane) * fall;
    // The shoulder falls away a little faster than the lane, except on the high side of a bank, where it carries the lane's plane on.
    const high = !!bank && side !== bank.low;
    const shoulderFall = high ? k.shoulderFall - (k.shoulderFall + bank.rate) * Math.min(1, Math.max(0, bank.rate / 0.02)) : Math.max(k.shoulderFall, fall);
    const shoulder = Math.max(0, Math.min(out, this.hinge) - k.lane) * shoulderFall;
    return this.line.pg(s) - lanes - shoulder;
  }

  /** Where the slope beyond the shoulder meets the ground on one side: the catch point a slope stake marks. */
  catchPoint(s: number, side: -1 | 1, ground: (p: Grid) => number): { right: number; z: number; cut: boolean; height: number } {
    const k = this.section;
    const hinge = this.hinge * side;
    const hingeZ = this.z(s, hinge);
    const cut = ground(this.line.pt(s, hinge)) > hingeZ;
    const slope = cut ? 1 / k.cut : -1 / k.fill;
    let out = 0;
    let last = hingeZ - ground(this.line.pt(s, hinge));
    for (let step = 0.25; step <= 40; step += 0.25) {
      const here = hingeZ + slope * step - ground(this.line.pt(s, hinge + side * step));
      if (here === 0 || here > 0 !== last > 0) {
        out = step - 0.25 * (Math.abs(here) / (Math.abs(here) + Math.abs(last) || 1));
        break;
      }
      last = here;
      out = step;
    }
    const right = hinge + side * out;
    return { right, z: hingeZ + slope * out, cut, height: Math.abs(slope * out) };
  }
}
