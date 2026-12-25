// The Draft a plan card on the map page: choose a sheet, a scale and what to
// label, see the sheet as it will be saved, and save the open job as a PDF
// plan or as a DXF drawing with that sheet as its layout. The file is made in
// the browser.
//
// The sheet can be drafted by an assistant (Draft with AI, draftbox.ts): its
// drafting changes how the plan is drawn, never the survey, and the preview
// shows each change as it arrives.

import type { FeatureLibrary } from '../fxl';
import type { JxlDocument, JxlPoint } from '../jxl';
import type { Linework } from '../linework';
import { unitOf } from '../properties';
import seedUrl from '../dwg/seed/blank-2018.dwg?url';
import { planDxf } from './drawing';
import type { SketchFeature } from '../sketch';
import { planToWorld, renderBackdrop, type Tie } from './backdrop';
import { initDraftBox, type DraftHost } from './draftbox';
import { draftedSheet, DRAFT_SHEET_OF, SHEET_OF, type Drafting } from './drafting';
import { withoutStrays } from '../frame';
import { plotScale, unitName } from './layout';
import { buildPlan, sketchLines } from './plan';
import type { Plan, PlanLine, PlanPoint } from './plantypes';
import { CanvasPage } from './preview';
import { CUSTOM_SIZE, sheetOf, type StockSheet } from './layout';
import { drawSheet, drawSheetOn, layoutSheet, SHEETS, standardScales, surveyedOn, type SheetName, type SheetOptions } from './sheet';

export interface ExportJob {
  doc: JxlDocument;
  /** Left out when linework is switched off on the map. */
  linework?: Linework;
  library?: FeatureLibrary;
  /** The file's name, or the field book's when several of its files are open, for naming the PDF. */
  name: string;
  /** The plan's title. Left out: the name the job was given, or the file's. */
  title?: string;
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
  /** Open the card. */
  openPlan?: () => void;
}

/** The field book's AI side, once the page has it. */
export type DraftAi = Pick<DraftHost, 'book' | 'key' | 'makeKey'> & { all: DraftHost['layers']; refresh(): Promise<void>; onChange(f: () => void): void };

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

/** The most pixels a preview canvas is given: phones refuse much larger ones. */
const MOST_PIXELS = 12_000_000;

export function initExport(host: ExportHost) {
  const row = $('#export-row');
  const sheet = $<HTMLSelectElement>('#export-sheet');
  const wide = $<HTMLInputElement>('#export-sheet-wide');
  const high = $<HTMLInputElement>('#export-sheet-high');
  const area = $<HTMLSelectElement>('#export-area');
  const scale = $<HTMLSelectElement>('#export-scale');
  const turn = $<HTMLInputElement>('#export-turn');
  const color = $<HTMLInputElement>('#export-color');
  const boxes = { name: $<HTMLInputElement>('#export-names'), elevation: $<HTMLInputElement>('#export-elevations'), code: $<HTMLInputElement>('#export-codes') };
  const imagery = $<HTMLInputElement>('#export-imagery');
  const strength = $<HTMLInputElement>('#export-strength');
  const buttons = { pdf: $<HTMLButtonElement>('#export-pdf'), dxf: $<HTMLButtonElement>('#export-dxf'), dwg: $<HTMLButtonElement>('#export-dwg') };
  const note = $('#export-note');
  const pop = document.querySelector<HTMLElement>('#plan-pop');
  const thumb = document.querySelector<HTMLCanvasElement>('#plan-preview');
  const thumbNote = document.querySelector<HTMLElement>('#plan-preview-note');
  const big = document.querySelector<HTMLElement>('#plan-big');
  const bigCanvas = document.querySelector<HTMLCanvasElement>('#plan-big-canvas');
  const bigScroll = document.querySelector<HTMLElement>('#plan-big-scroll');
  const drafted = document.querySelector<HTMLElement>('#export-drafted');

  sheet.innerHTML =
    (Object.keys(SHEETS) as StockSheet[])
      .reverse()
      .map((name) => `<option value="${name}">${SHEETS[name].label}</option>`)
      .join('') + '<option value="custom">Custom size…</option>';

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
  // A sheet of the person's own size: its width and height in inches show only when it is chosen.
  const inRange = (v: string) => Number(v) >= CUSTOM_SIZE.least && Number(v) <= CUSTOM_SIZE.most;
  for (const [el, key] of [[wide, 'exportSheetWide'], [high, 'exportSheetHigh']] as const) {
    const saved = host.readPref(key);
    if (saved && inRange(saved)) el.value = saved;
    el.addEventListener('change', () => {
      // A size out of range is brought into it, as the sheet will be.
      el.value = String(Math.min(CUSTOM_SIZE.most, Math.max(CUSTOM_SIZE.least, Number(el.value) || (el === wide ? CUSTOM_SIZE.width : CUSTOM_SIZE.height))));
      host.writePref(key, el.value);
    });
  }
  const showSize = () => {
    for (const id of ['#export-size-label', '#export-size']) $(id).hidden = sheet.value !== 'custom';
  };
  sheet.addEventListener('change', showSize);
  showSize();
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
  // Any choice redraws the preview.
  for (const el of [sheet, wide, high, area, scale, turn, color, ...Object.values(boxes)]) el.addEventListener('change', () => schedule());

  // ---------------------------------------------------------------- Draft with AI

  let ai: DraftAi | undefined;
  const unitOfJob = () => {
    const job = host.job();
    return job ? unitOf(job.doc.crs.distanceUnits) : { label: 'sft', meters: 1200 / 3937 };
  };
  const box = initDraftBox({
    book: () => ai?.book(),
    layers: () => ai?.all() ?? [],
    key: () => ai?.key(),
    makeKey: (label) => (ai ? ai.makeKey(label) : Promise.reject(new Error('No field book is open.'))),
    refresh: async () => {
      await ai?.refresh();
    },
    scope: () => {
      const book = ai?.book();
      return book ? `book.${book.id}` : `file.${host.job()?.name ?? ''}`;
    },
    readPref: host.readPref,
    writePref: host.writePref,
    scaleText: (v) => plotScale(unitOfJob(), v).text,
    changed: () => schedule(),
    facts: () => {
      const job = host.job();
      if (!job) return undefined;
      const unit = unitOfJob();
      const points = job.doc.points.filter((p) => !p.deleted && p.coords.north !== undefined);
      if (!points.length) return undefined;
      const codes = new Map<string, number>();
      for (const p of points) {
        const code = p.code.split(/\s+/)[0];
        if (code) codes.set(code, (codes.get(code) ?? 0) + 1);
      }
      const list = [...codes].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([c, n]) => `${c} (${n})`).join(', ');
      const names = points.slice(0, 12).map((p) => p.name).join(', ');
      return `The job: ${points.length} points in ${unitName(unit)}${job.system ? `, ${job.system}` : ''}. Codes: ${list || 'none'}. Points include ${names}${points.length > 12 ? ', …' : ''}.`;
    },
  });

  // ---------------------------------------------------------------- the plan

  /** The job's plan, kept while the job, its linework and its library are the same: building it is the slow part. */
  let built: { doc: JxlDocument; linework?: Linework; library?: FeatureLibrary; plan: Plan } | undefined;

  /** Everything a sheet is drawn from: the plan, the choices on the card, and the drafting over them. */
  function makeSheet(job: ExportJob, drafting: Drafting | undefined) {
    if (!built || built.doc !== job.doc || built.linework !== job.linework || built.library !== job.library) {
      const colorOf = host.colorOf();
      const plan = buildPlan(job.doc, job.linework, job.library, {
        point: (p) => colorOf(p.code.split(/\s+/)[0]),
        line: (code, libraryColor) => libraryColor ?? colorOf(code),
      });
      built = { doc: job.doc, linework: job.linework, library: job.library, plan };
    }
    if (!built.plan.points.length) throw new Error('This job has no points with coordinates to draw.');
    const drawn: PlanLine[] = sketchLines(job.sketch ?? [], built.plan);
    const plan: Plan = { ...built.plan, lines: [...built.plan.lines, ...drawn] };
    const on = new Set(plan.points.map((p) => p.index));
    let focus: Set<number>;
    /** Measured, but so far from the rest that framing them would leave the work a dot: a test shot at the yard. */
    let strays: PlanPoint[] = [];
    if (area.value === 'view') {
      focus = new Set(job.doc.points.filter((p) => on.has(p.index) && host.inView(p)).map((p) => p.index));
      if (!focus.size) throw new Error('None of the job is on the map just now. Move the map to the part to plot, or choose the whole job.');
    } else {
      // What was measured on this job: keyed-in control can be miles away.
      const keyed = new Set(job.doc.points.filter((p) => p.type === 'Keyed in').map((p) => p.index));
      const measured = plan.points.filter((p) => !keyed.has(p.index));
      const work = measured.length ? withoutStrays(measured, (p) => [p.x, p.y], 100 / plan.unit.meters) : plan.points;
      focus = new Set(work.map((p) => p.index));
      strays = measured.filter((p) => !focus.has(p.index));
    }
    const base: SheetOptions = {
      sheet: sheet.value as SheetName,
      size: sheet.value === 'custom' ? { width: Number(wide.value), height: Number(high.value) } : undefined,
      scale: scale.value ? Number(scale.value) : undefined,
      rotation: turn.checked ? 'fit' : 'north',
      labels: { name: boxes.name.checked, elevation: boxes.elevation.checked, code: boxes.code.checked },
      color: color.checked,
      title: job.title || job.doc.job.jobName || fileBase(job.name),
      system: job.system,
      date: new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
      surveyed: surveyedOn(job.doc.points.filter((p) => focus.has(p.index))),
      library: job.library,
      focus,
      // A working area drawn around the job belongs on the sheet with it.
      hold: area.value === 'view' ? undefined : drawn.flatMap((l) => l.pts),
    };
    const made = draftedSheet(plan, base, drafting);
    // Said on the sheet and on the card, so nobody takes the plan for all of it.
    let left = '';
    if (strays.length) {
      const { area: on, toSheet } = layoutSheet(made.plan, made.options);
      const off = strays.filter((p) => {
        const [x, y] = toSheet(p.x, p.y);
        return x < on.x || x > on.x + on.w || y < on.y || y > on.y + on.h;
      });
      if (off.length) {
        const names = off.slice(0, 3).map((p) => p.name).join(', ');
        left = `${off.length === 1 ? `Point ${names} is` : `${off.length} points (${names}${off.length > 3 ? ', …' : ''}) are`} far from the rest and off this sheet.`;
        made.options.notes = [left, ...(made.options.notes ?? [])];
      }
    }
    return { ...made, fitted: plan.fitted.count, left };
  }

  /**
   * The card's choices that the drafting sets show what it sets, greyed. The
   * person's own choice comes back when the drafting stops setting it; it is
   * never saved over, since nothing here fires a change.
   */
  function showDrafted(d: Drafting | undefined) {
    const set: [HTMLInputElement | HTMLSelectElement, string | boolean | undefined][] = [
      [sheet, d?.sheet && SHEET_OF[d.sheet]],
      [wide, d?.sheet_size && String(d.sheet_size.width_in)],
      [high, d?.sheet_size && String(d.sheet_size.height_in)],
      [scale, d?.scale ? String(d.scale) : undefined],
      [turn, d?.turn && d.turn !== 'north'],
      [color, d?.color],
      [boxes.name, d?.labels?.name],
      [boxes.elevation, d?.labels?.elevation],
      [boxes.code, d?.labels?.code],
    ];
    scale.querySelector('option[data-drafted]')?.remove();
    for (const [el, value] of set) {
      const by = value !== undefined && value !== '';
      const own = el.dataset.own;
      if (by) {
        const box = el instanceof HTMLInputElement && el.type === 'checkbox';
        if (own === undefined) el.dataset.own = box ? String(el.checked) : el.value;
        if (box) el.checked = value === true;
        else {
          // A scale the card doesn't list is shown as the drafting has it.
          if (el === scale && ![...scale.options].some((o) => o.value === value)) {
            scale.append(Object.assign(document.createElement('option'), { value: String(value), textContent: plotScale(unitOfJob(), Number(value)).text }));
            scale.lastElementChild!.setAttribute('data-drafted', '');
          }
          el.value = String(value);
        }
      } else if (own !== undefined) {
        if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = own === 'true';
        else el.value = own;
        delete el.dataset.own;
      }
      el.disabled = by;
      el.closest('label')?.classList.toggle('by-drafting', by);
      el.title = by ? 'Set by the drafting. Switch it off below to choose here.' : '';
    }
    if (drafted) drafted.hidden = !set.some(([, v]) => v !== undefined && v !== '');
    showSize();
  }

  // ---------------------------------------------------------------- the preview

  let zoom = 1;
  let waiting: number | undefined;
  let shownProblems: string[] = [];

  /** Draw the sheet on a canvas, as wide as `fit` says for the sheet's size in millimeters; the layout it was drawn with comes back. */
  function paint(canvas: HTMLCanvasElement, fit: (width: number, height: number) => number, made: ReturnType<typeof makeSheet>) {
    const layout = layoutSheet(made.plan, made.options);
    const { width, height } = layout.sheet;
    const ratio = window.devicePixelRatio || 1;
    let px = fit(width, height) / width;
    // Keep the canvas to what a phone will draw.
    const most = Math.sqrt(MOST_PIXELS / (width * height)) / ratio;
    if (px > most) px = most;
    canvas.style.width = `${Math.round(width * px)}px`;
    canvas.style.height = `${Math.round(height * px)}px`;
    canvas.width = Math.round(width * px * ratio);
    canvas.height = Math.round(height * px * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { layout, result: undefined };
    const page = new CanvasPage(ctx, width, height, px * ratio);
    try {
      return { layout, result: drawSheetOn(page, made.plan, made.options, layout) };
    } finally {
      page.done();
    }
  }

  function redraw() {
    waiting = undefined;
    const job = host.job();
    if (!job || !pop || pop.hidden || !thumb) return;
    const d = box.current();
    showDrafted(d);
    let made;
    try {
      made = makeSheet(job, d);
    } catch (e) {
      thumb.hidden = true;
      if (thumbNote) thumbNote.textContent = (e as Error).message;
      return;
    }
    thumb.hidden = false;
    const { layout, result } = paint(thumb, () => thumb.parentElement!.clientWidth || 340, made);
    // Bigger, the whole sheet fits the screen; zoomed, it is wider than the screen and scrolls.
    if (big && bigCanvas && bigScroll && !big.hidden) paint(bigCanvas, (w, h) => Math.min(bigScroll.clientWidth - 16, ((bigScroll.clientHeight - 16) * w) / h) * zoom, made);
    const turned = Math.abs(layout.rotation) >= 0.05 ? `, turned ${Math.abs(layout.rotation).toFixed(1)}°` : '';
    const labels = result && result.labels.shown < result.labels.wanted ? ` ${result.labels.shown} of ${result.labels.wanted} labels have room.` : '';
    const fits = layout.fits ? '' : ' The job runs off the sheet at this scale.';
    shownProblems = [...made.problems, ...(result?.problems ?? [])];
    if (thumbNote) {
      thumbNote.innerHTML = '';
      thumbNote.append(`${layout.sheet.label} at ${layout.scale.text}${turned}.${fits}${made.left ? ` ${made.left}` : ''}${labels}`);
      if (shownProblems.length) {
        const list = document.createElement('ul');
        list.className = 'plan-problems';
        for (const p of shownProblems) list.append(Object.assign(document.createElement('li'), { textContent: p }));
        thumbNote.append(list);
      }
    }
  }

  /** Redraw soon: changes come in bursts. */
  function schedule() {
    if (waiting !== undefined) return;
    waiting = window.setTimeout(redraw, 120);
  }

  function openBig() {
    if (!big) return;
    big.hidden = false;
    zoom = 1;
    redraw();
    big.querySelector<HTMLElement>('#plan-big-close')?.focus();
  }
  function closeBig() {
    if (!big || big.hidden) return false;
    big.hidden = true;
    $('#plan-preview-open').focus();
    return true;
  }
  document.querySelector('#plan-preview-open')?.addEventListener('click', openBig);
  document.querySelector('#plan-big-close')?.addEventListener('click', closeBig);
  for (const [id, by] of [
    ['#plan-zoom-in', 1.6],
    ['#plan-zoom-out', 1 / 1.6],
  ] as const) {
    document.querySelector(id)?.addEventListener('click', () => {
      if (!bigScroll) return;
      // Keep the middle of what is seen in the middle.
      const mx = (bigScroll.scrollLeft + bigScroll.clientWidth / 2) / bigScroll.scrollWidth;
      const my = (bigScroll.scrollTop + bigScroll.clientHeight / 2) / bigScroll.scrollHeight;
      zoom = Math.min(8, Math.max(1, zoom * by));
      redraw();
      bigScroll.scrollLeft = mx * bigScroll.scrollWidth - bigScroll.clientWidth / 2;
      bigScroll.scrollTop = my * bigScroll.scrollHeight - bigScroll.clientHeight / 2;
    });
  }
  // Escape closes the big sheet before the card.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && closeBig()) e.stopImmediatePropagation();
    },
    true,
  );
  window.addEventListener('resize', () => schedule());

  // The card opening draws the sheet and starts asking whether Claude has changed it.
  if (pop) {
    new MutationObserver(() => {
      const open = !pop.hidden;
      box.watching(open);
      if (open) {
        box.render();
        void box.layersChanged();
        schedule();
      } else closeBig();
    }).observe(pop, { attributes: true, attributeFilter: ['hidden'] });
  }

  // ---------------------------------------------------------------- the card

  let unitLabel = '';
  let askedOpen = false;
  /** Show the box for the open job, or hide it when there is none. */
  function refresh() {
    const job = host.job();
    row.hidden = !job;
    // The top bar's Draft a plan opens the box; it's there while there is a job to plot.
    const open = document.querySelector<HTMLButtonElement>('#plan-open');
    if (open) open.hidden = !job;
    if (!job) pop?.setAttribute('hidden', '');
    note.textContent = '';
    if (!job) return;
    box.render();
    // A link from an assistant's answer (?plan=1) opens the card on the sheet it drafted.
    if (!askedOpen && new URLSearchParams(location.search).get('plan') === '1') {
      askedOpen = true;
      host.openPlan?.();
    }
    schedule();
    const unit = unitOf(job.doc.crs.distanceUnits);
    if (unit.label === unitLabel) return;
    unitLabel = unit.label;
    // From 1 in = 5 ft or 1:50 up: nobody plots a survey larger.
    const scales = standardScales(unit).filter((s) => s.value >= (unit.label === 'm' ? 50 : 5) && s.value <= 100000);
    scale.innerHTML = `<option value="">Largest that fits</option>${scales.map((s) => `<option value="${s.value}">${s.text}</option>`).join('')}`;
  }

  async function save(kind: 'pdf' | 'dxf' | 'dwg') {
    const job = host.job();
    if (!job) return;
    for (const b of Object.values(buttons)) b.disabled = true;
    note.classList.remove('error');
    note.textContent = 'Drawing the plan…';
    try {
      const { plan, options, problems: asked, fitted: fittedCount, left } = makeSheet(job, box.current());
      const name = options.sheet;
      // A sheet of the person's own size is named by it: "42x30".
      const file = `${fileBase(job.name)} ${name === 'custom' ? sheetOf(options).short.replace('Custom ', '') : DRAFT_SHEET_OF[name]}.${kind}`;
      const fitted = fittedCount ? ` ${fittedCount} points had only a latitude and longitude and were placed on the grid from the others.` : '';
      const away = left ? ` ${left}` : '';
      const drafting = options.drafting ? ' Drawn with the drafting shown below.' : '';
      const problems = (more: string[]) => {
        const all = [...asked, ...more];
        return all.length ? ` ${all.length === 1 ? 'One thing in the drafting wasn’t drawn' : `${all.length} things in the drafting weren’t drawn`}: ${all.join(' ')}` : '';
      };
      if (kind === 'dxf' || kind === 'dwg') {
        // The drawing carries the drawing template: OpenFeatureLibrary's layers, linetypes and blocks, and every sheet.
        const extras = { standards: (await import('../cad/standards')).cadStandards() };
        // A DWG starts from a blank AutoCAD drawing, fetched the first time.
        const { bytes, layout, sheet: tab, problems: more } = kind === 'dwg' ? (await import('./dwgout')).planDwg(plan, options, await seed(), extras) : planDxf(plan, options, extras);
        download(new Blob([bytes as BlobPart], { type: kind === 'dwg' ? 'image/vnd.dwg' : 'image/vnd.dxf' }), file);
        const turned = Math.abs(layout.rotation) >= 0.05 ? `, its view turned ${Math.abs(layout.rotation).toFixed(1)}° ${layout.rotation > 0 ? 'left' : 'right'}` : '';
        const large = layout.fits ? '' : ' The job is larger than the sheet at this scale: the whole of it is in model space.';
        const noPicture = imagery.checked ? ` The imagery is left out: a ${kind.toUpperCase()} from here holds no pictures.` : '';
        // AutoCAD says when a file was saved by another program; that is expected.
        const made = kind === 'dwg' ? ' It is in the AutoCAD 2018 format, made by OpenFieldView, so AutoCAD may say it was saved by another program.' : '';
        note.textContent = `Saved ${file}. Model space is the job in its own coordinates; the layout “${tab}” is the sheet at ${layout.scale.text}${turned}, and the drawing template comes with it: every OpenFeatureLibrary layer, linetype and symbol, and the other sheets.${large}${away}${made}${fitted}${noPicture}${drafting}${problems(more)}`;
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
      const { pdf, layout, labels, problems: more } = drawSheet(plan, options);
      const bytes = await pdf.bytes();
      download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), file);
      const turned = Math.abs(layout.rotation) >= 0.05 ? `, turned ${Math.abs(layout.rotation).toFixed(1)}° ${layout.rotation > 0 ? 'left' : 'right'}` : '';
      const dropped = labels.shown < labels.wanted ? ` ${labels.shown} of ${labels.wanted} point labels had room: plot a smaller area or a larger sheet for the rest.` : '';
      const large = layout.fits ? '' : ' The job is larger than the sheet at this scale, so its edges are cut off.';
      note.textContent = `Saved ${file} at ${layout.scale.text}${turned}.${large}${away}${dropped}${fitted}${pictured}${drafting}${problems(more)}`;
    } catch (e) {
      note.classList.add('error');
      note.textContent = (e as Error).message;
    } finally {
      for (const b of Object.values(buttons)) b.disabled = false;
      showDrafted(box.current());
    }
  }
  buttons.pdf.addEventListener('click', () => void save('pdf'));
  buttons.dxf.addEventListener('click', () => void save('dxf'));
  buttons.dwg.addEventListener('click', () => void save('dwg'));

  let seedBytes: Promise<Uint8Array> | undefined;
  /** The blank drawing a DWG starts from: fetched once, kept for the page. */
  function seed(): Promise<Uint8Array> {
    seedBytes ??= fetch(seedUrl).then(async (res) => {
      if (!res.ok) throw new Error(`The blank drawing a DWG starts from couldn't be fetched (${res.status}). Try again when online.`);
      return new Uint8Array(await res.arrayBuffer());
    });
    seedBytes.catch(() => (seedBytes = undefined));
    return seedBytes;
  }

  return {
    refresh,
    /** The field book's AI layers, once the page has them: its drafting comes from there. */
    connectAi(next: DraftAi) {
      ai = next;
      next.onChange(() => void box.layersChanged());
      void box.layersChanged();
    },
    /** For an assistant at work in this browser: the drafting there is, and a way to change it on this device. */
    drafting: {
      stored: box.stored,
      set: (d: Drafting, by: string) => {
        box.setLocal(d, by);
        host.openPlan?.();
      },
      /** The drafting was saved in the field book (the page's draft_plan with the book's AI key): open the card on it. */
      savedInBook: async () => {
        host.openPlan?.();
        await box.savedInBook();
      },
      /** What the preview could not draw, as last drawn. */
      problems: () => shownProblems,
    },
  };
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
