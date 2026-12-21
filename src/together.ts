// Several survey files of a field book shown on the map at once, as if they
// were one job: every switched-on file's points colored by code, with its
// linework, its details on a tap and its rows in the points list.
//
// The viewer is built around one document (main.ts `doc`). The file opened in
// full leads: its coordinate system, units and placing are the page's. The
// field book's other files follow it, each read on its own (open.ts), and
// their points are copied in after its own, numbered on from them.

import type { JxlDocument, JxlPoint } from './jxl';
import { formatBytes } from './util';

/** A survey file and what reading it gave. */
export interface ShownFile {
  name: string;
  size: number;
  doc: JxlDocument;
}

/** One of the files shown together: its own document, and where its points are in the combined one. */
export interface Part {
  name: string;
  /** The file as read. Its points are not the ones shown, except the lead's. */
  source: JxlDocument;
  /** The index in the combined points of its first point. */
  first: number;
  count: number;
}

/**
 * The files as one document. The lead's points are its own, at their own
 * indexes, so what is done to them (placing a job in assumed coordinates)
 * shows at once. Every other file's points are copies, numbered on, so
 * nothing done to the map's copy reaches what the field book read. The lead's
 * job, coordinate system and calibration stand for all of them; each file's
 * details are kept, one after another, each after a File heading that names it.
 */
export function showTogether(lead: ShownFile, others: ShownFile[]): { doc: JxlDocument; parts: Part[] } {
  const parts: Part[] = [{ name: lead.name, source: lead.doc, first: 0, count: lead.doc.points.length }];
  if (!others.length) return { doc: lead.doc, parts };
  const points: JxlPoint[] = [...lead.doc.points];
  const metadata = [...lead.doc.metadata];
  let gridOnlyCount = lead.doc.gridOnlyCount;
  for (const file of others) {
    const first = points.length;
    for (const p of file.doc.points) points.push({ ...p, index: points.length, coords: { ...p.coords } });
    parts.push({ name: file.name, source: file.doc, first, count: file.doc.points.length });
    metadata.push(
      {
        title: 'File',
        entries: [
          ['Name', file.name],
          ['Size', formatBytes(file.size)],
        ],
      },
      ...file.doc.metadata,
    );
    gridOnlyCount += file.doc.gridOnlyCount;
  }
  // Lines and shots are worked out file by file (partPoints): point names repeat from one file to the next.
  return { doc: { ...lead.doc, points, metadata, gridOnlyCount, linestrings: undefined, observations: undefined }, parts };
}

/** The file a point of the combined document came from. */
export function partOf(parts: Part[], index: number): Part | undefined {
  return parts.find((part) => index >= part.first && index < part.first + part.count);
}

/** A file's points as shown, out of the combined document. */
export function partPoints(doc: JxlDocument, part: Part): JxlPoint[] {
  return doc.points.slice(part.first, part.first + part.count);
}
