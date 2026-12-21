// The Export box on the map page: choose a sheet, a scale and what to label,
// and save the open job as a PDF plan or as a DXF drawing with that sheet as
// its layout. The file is made in the browser.

import type { FeatureLibrary } from '../fxl';
import type { JxlDocument, JxlPoint } from '../jxl';
import type { Linework } from '../linework';
import { unitOf } from '../properties';
import { planDxf } from './drawing';
import type { SketchFeature } from '../sketch';
import { planToWorld, renderBackdrop, type Tie } from './backdrop';
import { buildPlan, sketchLines } from './plan';
import { drawSheet, layoutSheet, SHEETS, standardScales, surveyedOn, type SheetName, type SheetOptions } from './sheet';

export interface ExportJob {
  doc: JxlDocument;
  /** Left out when linework is switched off on the map. */
  linework?: Linework;
  library?: FeatureLibrary;
  /** The file's name, for naming the PDF. */
  name: string;
  /** What the coordinates are, for the title strip. */
  system?: string;
  /** What is drawn on the map by hand; its lines and shapes go on the plan. */
  sketch?: SketchFeature[];
}

export interface ExportHost {
  job: () => ExportJob | undefined;
  /** Whether a point is inside what the map shows now. */
  inView: (p: JxlPoint) => boolean;
  /** Colors as on the map, but for white paper. */
  colorOf: () => (code: string) => string;
  /** How far the imagery has been moved to line up with the job, as fractions of the Web Mercator world (east, south). */
  imageryShift: () => [number, number] | undefined;
  readPref: (key: string) => string | null;
  writePref: (key: string, value: string) => void;
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

/** A file name made from a job's name: no folders, no characters a file system refuses. */
export function fileBase(name: string): string {
  const base = name
    .replace(/\.(jxl|job|rw5|vce|xml|csv|txt)$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || 'plan';
}

export function initExport(host: ExportHost) {
  const row = $('#export-row');
  const sheet = $<HTMLSelectElement>('#export-sheet');
  const area = $<HTMLSelectElement>('#export-area');
  const scale = $<HTMLSelectElement>('#export-scale');
  const turn = $<HTMLInputElement>('#export-turn');
  const color = $<HTMLInputElement>('#export-color');
  const boxes = { name: $<HTMLInputElement>('#export-names'), elevation: $<HTMLInputElement>('#export-elevations'), code: $<HTMLInputElement>('#export-codes') };
  const imagery = $<HTMLInputElement>('#export-imagery');
  const strength = $<HTMLInputElement>('#export-strength');
  const buttons = { pdf: $<HTMLButtonElement>('#export-pdf'), dxf: $<HTMLButtonElement>('#export-dxf') };
  const note = $('#export-note');

  sheet.innerHTML = (Object.keys(SHEETS) as SheetName[])
    .reverse()
    .map((name) => `<option value="${name}">${SHEETS[name].label}</option>`)
    .join('');

  // Choices are remembered on the device. The scale isn't: it belongs to a job.
  const selects: [HTMLSelectElement, string][] = [
    [sheet, 'exportSheet'],
    [area, 'exportArea'],
  ];
  for (const [el, key] of selects) {
    const saved = host.readPref(key);
    if (saved && [...el.options].some((o) => o.value === saved)) el.value = saved;
    el.addEventListener('change', () => host.writePref(key, el.value));
  }
  const checks: [HTMLInputElement, string][] = [
    [turn, 'exportTurn'],
    [color, 'exportColor'],
    [boxes.name, 'exportNames'],
    [boxes.elevation, 'exportElevations'],
    [boxes.code, 'exportCodes'],
    [imagery, 'exportImagery'],
  ];
  for (const [el, key] of checks) {
    const saved = host.readPref(key);
    if (saved) el.checked = saved === 'true';
    el.addEventListener('change', () => host.writePref(key, String(el.checked)));
  }
  // How strongly the imagery prints: faded, the linework and the labels stand out from it.
  const savedStrength = Number(host.readPref('exportStrength'));
  if (savedStrength >= 10 && savedStrength <= 100) strength.value = String(savedStrength);
  const showStrength = () => {
    $('#export-strength-row').hidden = !imagery.checked;
    $('#export-strength-value').textContent = `${strength.value}%`;
  };
  imagery.addEventListener('change', showStrength);
  strength.addEventListener('input', showStrength);
  strength.addEventListener('change', () => host.writePref('exportStrength', strength.value));
  showStrength();

  let unitLabel = '';
  /** Show the box for the open job, or hide it when there is none. */
  function refresh() {
    const job = host.job();
    row.hidden = !job;
    // The top bar's Draft a plan opens the box; it's there while there is a job to plot.
    const open = document.querySelector<HTMLButtonElement>('#plan-open');
    if (open) open.hidden = !job;
    if (!job) document.querySelector<HTMLElement>('#plan-pop')?.setAttribute('hidden', '');
    note.textContent = '';
    if (!job) return;
    const unit = unitOf(job.doc.crs.distanceUnits);
    if (unit.label === unitLabel) return;
    unitLabel = unit.label;
    // From 1 in = 5 ft or 1:50 up: nobody plots a survey larger.
    const scales = standardScales(unit).filter((s) => s.value >= (unit.label === 'm' ? 50 : 5) && s.value <= 100000);
    scale.innerHTML = `<option value="">Largest that fits</option>${scales.map((s) => `<option value="${s.value}">${s.text}</option>`).join('')}`;
  }

  async function save(kind: 'pdf' | 'dxf') {
    const job = host.job();
    if (!job) return;
    for (const b of Object.values(buttons)) b.disabled = true;
    note.classList.remove('error');
    note.textContent = 'Drawing the plan…';
    try {
      const colorOf = host.colorOf();
      const plan = buildPlan(job.doc, job.linework, job.library, {
        point: (p) => colorOf(p.code.split(/\s+/)[0]),
        line: (code, libraryColor) => libraryColor ?? colorOf(code),
      });
      if (!plan.points.length) throw new Error('This job has no points with coordinates to draw.');
      const drawn = sketchLines(job.sketch ?? [], plan);
      plan.lines.push(...drawn);
      const on = new Set(plan.points.map((p) => p.index));
      let focus: Set<number>;
      if (area.value === 'view') {
        focus = new Set(job.doc.points.filter((p) => on.has(p.index) && host.inView(p)).map((p) => p.index));
        if (!focus.size) throw new Error('None of the job is on the map just now. Move the map to the part to plot, or choose the whole job.');
      } else {
        // What was measured on this job: keyed-in control can be miles away.
        const measured = job.doc.points.filter((p) => on.has(p.index) && p.type !== 'Keyed in');
        focus = new Set((measured.length ? measured : job.doc.points.filter((p) => on.has(p.index))).map((p) => p.index));
      }
      const name = sheet.value as SheetName;
      const options: SheetOptions = {
        sheet: name,
        scale: scale.value ? Number(scale.value) : undefined,
        rotation: turn.checked ? 'fit' : 'north',
        labels: { name: boxes.name.checked, elevation: boxes.elevation.checked, code: boxes.code.checked },
        color: color.checked,
        title: job.doc.job.jobName || fileBase(job.name),
        system: job.system,
        date: new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
        surveyed: surveyedOn(job.doc.points.filter((p) => focus.has(p.index))),
        library: job.library,
        focus,
        // A working area drawn around the job belongs on the sheet with it.
        hold: area.value === 'view' ? undefined : drawn.flatMap((l) => l.pts),
      };
      const file = `${fileBase(job.name)} ${name === 'ros' ? '18x26' : name === 'tabloid' ? '11x17' : 'letter'}.${kind}`;
      const fitted = plan.fitted.count ? ` ${plan.fitted.count} points had only a latitude and longitude and were placed on the grid from the others.` : '';
      if (kind === 'dxf') {
        const { bytes, layout, sheet: tab } = planDxf(plan, options);
        download(new Blob([bytes as BlobPart], { type: 'image/vnd.dxf' }), file);
        const turned = Math.abs(layout.rotation) >= 0.05 ? `, its view turned ${Math.abs(layout.rotation).toFixed(1)}° ${layout.rotation > 0 ? 'left' : 'right'} to fit` : '';
        const large = layout.fits ? '' : ' The job is larger than the sheet at this scale: the whole of it is in model space.';
        const noPicture = imagery.checked ? ' The imagery is left out: a DXF holds no pictures.' : '';
        note.textContent = `Saved ${file}. Model space is the job in its own coordinates; the layout “${tab}” is the sheet at ${layout.scale.text}${turned}.${large}${fitted}${noPicture}`;
        return;
      }
      // The imagery is laid under the sheet as it will be drawn, lined up by the job's own points.
      let pictured = '';
      if (imagery.checked) {
        const { area: on, toPlan, toSheet } = layoutSheet(plan, options);
        const where = new Map(job.doc.points.map((p) => [p.index, p.coords]));
        const ties: Tie[] = [];
        const onSheet: Tie[] = [];
        for (const p of plan.points) {
          const c = where.get(p.index);
          if (c?.mapLon === undefined || c.mapLat === undefined) continue;
          const tie = { x: p.x, y: p.y, lon: c.mapLon, lat: c.mapLat };
          ties.push(tie);
          const [sx, sy] = toSheet(p.x, p.y);
          if (sx >= on.x && sx <= on.x + on.w && sy >= on.y && sy <= on.y + on.h) onSheet.push(tie);
        }
        // The points on the sheet say best where its imagery goes; a job's far control would pull it off.
        const toWorld = planToWorld(onSheet) ?? planToWorld(ties);
        if (!toWorld) {
          pictured = ties.length ? ' The imagery is left out: it takes two points apart from each other to line it up.' : " The imagery is left out: this job isn't placed on the map.";
        } else {
          note.textContent = 'Fetching the imagery…';
          try {
            const backdrop = await renderBackdrop(on, toPlan, toWorld, Number(strength.value) / 100, { shift: host.imageryShift() });
            options.imagery = backdrop;
            pictured = ` The imagery is a picture under the survey, not part of it, and can be a few ${unitLabel === 'm' ? 'meters' : 'feet'} out of place.`;
            if (backdrop.missing) pictured += ` ${backdrop.missing} of its tiles didn't arrive and are blank.`;
          } catch (e) {
            pictured = ` The imagery is left out: ${(e as Error).message}`;
          }
          note.textContent = 'Drawing the plan…';
        }
      }
      const { pdf, layout, labels } = drawSheet(plan, options);
      const bytes = await pdf.bytes();
      download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), file);
      const turned = Math.abs(layout.rotation) >= 0.05 ? `, turned ${Math.abs(layout.rotation).toFixed(1)}° ${layout.rotation > 0 ? 'left' : 'right'} to fit` : '';
      const dropped = labels.shown < labels.wanted ? ` ${labels.shown} of ${labels.wanted} point labels had room: plot a smaller area or a larger sheet for the rest.` : '';
      const large = layout.fits ? '' : ' The job is larger than the sheet at this scale, so its edges are cut off.';
      note.textContent = `Saved ${file} at ${layout.scale.text}${turned}.${large}${dropped}${fitted}${pictured}`;
    } catch (e) {
      note.classList.add('error');
      note.textContent = (e as Error).message;
    } finally {
      for (const b of Object.values(buttons)) b.disabled = false;
    }
  }
  buttons.pdf.addEventListener('click', () => void save('pdf'));
  buttons.dxf.addEventListener('click', () => void save('dxf'));

  return { refresh };
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before the link goes.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
