// The field package page, /package/<book>: what the office sends to the data
// collector, and the buttons that put it there. The owner chooses; anyone who
// can open the book can send it to a controller.

import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, bookPath, fileUrl, libraryUrl, type BookFile, type BookView, type SharedLibrary } from '../api';
import { canWriteFolders, keptTrimbleData, packageZip, readmeFile, sendToController, type Written } from '../controller';
import { buildPackage, emptyPackage, folderName, type BuiltPackage, type FieldPackage, type JobStarter, type PackageFile, type PointSource } from '../fieldpackage';
import type { FileProjection } from '../open';
import { formatBytes } from '../util';
import { Icon } from './icons';

/** The latest version of each of the book's files, by name. */
function latestFiles(files: BookFile[]): BookFile[] {
  const latest = new Map<string, BookFile>();
  for (const f of files) latest.set(f.logicalId, f);
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

const isJobXml = (f: BookFile) => /\.jxl$/i.test(f.name);
const hasPoints = (f: BookFile) => /\.(jxl|job|csv|txt)$/i.test(f.name);
const isLibrary = (f: BookFile) => /\.fxl$/i.test(f.name);
/** Files that are worth having on the controller as they are. Photos and map layers stay in the book. */
const copyable = (f: BookFile) => f.kind !== 'photo' && f.kind !== 'overlay' && f.kind !== 'library';

const TAKE_LABEL: Record<PointSource['take'] | 'none', string> = {
  none: 'Not used',
  all: 'All points',
  control: 'Control and keyed-in points',
  listed: 'Only these points',
};

export function Package() {
  const { id = '' } = useParams();
  const [view, setView] = useState<BookView>();
  const [error, setError] = useState('');
  const [libraries, setLibraries] = useState<SharedLibrary[]>([]);
  const [spec, setSpec] = useState<FieldPackage>();
  const [saved, setSaved] = useState('');

  useEffect(() => {
    api
      .book(id)
      .then((v) => {
        setView(v);
        const start = v.book.package ?? emptyPackage(v.book.name);
        setSpec(start);
        setSaved(JSON.stringify(start));
        document.title = `Field package · ${v.book.name} · OpenFieldView`;
      })
      .catch((e: ApiError) => setError(e.status === 401 ? 'locked' : e.message));
    api
      .libraries()
      .then((r) => setLibraries(r.libraries))
      .catch(() => {});
  }, [id]);

  if (error === 'locked') {
    return (
      <section className="narrow">
        <h1>Field package</h1>
        <p>
          This field book needs its password. <Link to={bookPath({ id })}>Open the field book</Link>, type it there, and come back.
        </p>
      </section>
    );
  }
  if (error) return <p className="error">{error}</p>;
  if (!view || !spec) return <p className="loading">Loading…</p>;
  return <PackagePage view={view} libraries={libraries} spec={spec} setSpec={setSpec} saved={saved} setSaved={setSaved} />;
}

interface PageProps {
  view: BookView;
  libraries: SharedLibrary[];
  spec: FieldPackage;
  setSpec: (s: FieldPackage) => void;
  saved: string;
  setSaved: (s: string) => void;
}

function PackagePage({ view, libraries, spec, setSpec, saved, setSaved }: PageProps) {
  const owner = view.book.owner;
  const files = useMemo(() => latestFiles(view.files), [view.files]);
  const dirty = JSON.stringify(spec) !== saved;
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState('');
  const empty = !spec.jobs.length && !spec.files.length && !spec.library;

  async function save() {
    setSaving(true);
    setSaveNote('');
    try {
      const clean = { ...spec, project: folderName(spec.project || view.book.name) };
      await api.updateBook(view.book.id, { package: clean });
      setSpec(clean);
      setSaved(JSON.stringify(clean));
      setSaveNote('Saved.');
    } catch (e) {
      setSaveNote((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="package">
      <p className="package-back">
        <Link to={bookPath(view.book)}>
          <Icon name="books" /> {view.book.name}
        </Link>
      </p>
      <h1>Field package</h1>
      <p className="lede">
        What the crew needs on the data collector: jobs ready to start with the coordinate system, calibration and control, the design linework, and the
        feature library. Send it straight to a Trimble controller, then upload the crew's files back to this field book from the field.
      </p>

      {owner ? (
        <>
          <ProjectCard spec={spec} setSpec={setSpec} />
          <JobsCard spec={spec} setSpec={setSpec} files={files} />
          <FilesCard spec={spec} setSpec={setSpec} files={files} />
          <LibraryCard spec={spec} setSpec={setSpec} files={files} libraries={libraries} />
          <div className="package-save">
            <button type="button" className="btn primary" disabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : dirty ? 'Save the package' : 'Saved'}
            </button>
            {saveNote && <span className={saveNote === 'Saved.' ? 'muted' : 'error'}>{saveNote}</span>}
          </div>
        </>
      ) : (
        empty && <p className="warn">The owner of this field book hasn't put a field package together yet.</p>
      )}

      {!empty && <Deliver view={view} spec={spec} files={files} dirty={owner && dirty} />}
    </section>
  );
}

type CardProps = { spec: FieldPackage; setSpec: (s: FieldPackage) => void; files: BookFile[] };

function ProjectCard({ spec, setSpec }: Pick<CardProps, 'spec' | 'setSpec'>) {
  return (
    <div className="card">
      <h2>Project on the controller</h2>
      <label>
        <span>Project folder name</span>
        <input type="text" value={spec.project} maxLength={60} onChange={(e) => setSpec({ ...spec, project: e.target.value })} />
      </label>
      <p className="muted small">
        It goes in Trimble Data/Projects/{folderName(spec.project || 'Field book')}. The crew opens this project in Trimble Access and makes each job in it.
      </p>
    </div>
  );
}

function JobsCard({ spec, setSpec, files }: CardProps) {
  const systems = files.filter(isJobXml);
  const sources = files.filter(hasPoints);
  const setJob = (i: number, job: JobStarter) => setSpec({ ...spec, jobs: spec.jobs.map((j, n) => (n === i ? job : j)) });
  const addJob = () =>
    setSpec({
      ...spec,
      jobs: [...spec.jobs, { name: spec.jobs.length ? `Job ${spec.jobs.length + 1}` : 'Control', system: (spec.jobs.at(-1)?.system ?? systems[0]?.logicalId) || '', points: [] }],
    });
  return (
    <div className="card">
      <h2>Jobs to start</h2>
      <p className="muted small">
        Each one becomes a JobXML file in the project. In Trimble Access, New job, From JobXML makes the job with this coordinate system, calibration and
        points. A project usually has a few: control, topo, one for each area.
      </p>
      {!systems.length && (
        <p className="warn">
          The coordinate system comes from a JobXML (.jxl) file in this field book. Add one exported from Trimble Access or Trimble Business Center first.
        </p>
      )}
      {spec.jobs.map((job, i) => (
        <fieldset className="package-job" key={i}>
          <div className="row">
            <label className="grow">
              <span>Job name</span>
              <input type="text" value={job.name} maxLength={60} onChange={(e) => setJob(i, { ...job, name: e.target.value })} />
            </label>
            <button type="button" className="btn small danger" onClick={() => setSpec({ ...spec, jobs: spec.jobs.filter((_, n) => n !== i) })}>
              Remove
            </button>
          </div>
          <label>
            <span>Coordinate system and calibration from</span>
            <select value={job.system} onChange={(e) => setJob(i, { ...job, system: e.target.value })}>
              {!systems.some((f) => f.logicalId === job.system) && <option value="">Choose a JobXML file</option>}
              {systems.map((f) => (
                <option key={f.logicalId} value={f.logicalId}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="package-points">
            <span className="package-label">Points</span>
            {sources.length ? (
              sources.map((f) => {
                const s = job.points.find((p) => p.file === f.logicalId);
                const setTake = (take: PointSource['take'] | 'none') => {
                  const rest = job.points.filter((p) => p.file !== f.logicalId);
                  setJob(i, { ...job, points: take === 'none' ? rest : [...rest, { file: f.logicalId, take, names: s?.names }] });
                };
                return (
                  <div className="package-source" key={f.logicalId}>
                    <span className="package-file">{f.name}</span>
                    <select value={s?.take ?? 'none'} onChange={(e) => setTake(e.target.value as PointSource['take'] | 'none')} aria-label={`Points from ${f.name}`}>
                      {(Object.keys(TAKE_LABEL) as (keyof typeof TAKE_LABEL)[]).map((t) => (
                        <option key={t} value={t}>
                          {TAKE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    {s?.take === 'listed' && (
                      <input
                        type="text"
                        placeholder="1-100, CP*, BM 5"
                        value={s.names ?? ''}
                        aria-label={`Point names from ${f.name}`}
                        onChange={(e) => setJob(i, { ...job, points: job.points.map((p) => (p.file === f.logicalId ? { ...p, names: e.target.value } : p)) })}
                      />
                    )}
                  </div>
                );
              })
            ) : (
              <p className="muted small">No jobs or points files in the field book yet.</p>
            )}
          </div>
        </fieldset>
      ))}
      <button type="button" className="btn" onClick={addJob} disabled={!systems.length}>
        <Icon name="plus" /> Add a job
      </button>
    </div>
  );
}

function FilesCard({ spec, setSpec, files }: CardProps) {
  const choices = files.filter(copyable);
  const toggle = (id: string, on: boolean) => setSpec({ ...spec, files: on ? [...spec.files, id] : spec.files.filter((f) => f !== id) });
  return (
    <div className="card">
      <h2>Files for the project</h2>
      <p className="muted small">
        Design linework, points files, surfaces and other jobs, put in the project folder. Drawings (.dwg) and the field book sketch are turned into .dxf,
        which Trimble Access shows on the map of each job above.
      </p>
      {choices.length ? (
        <div className="package-files">
          {choices.map((f) => (
            <label className="tick" key={f.logicalId}>
              <input type="checkbox" checked={spec.files.includes(f.logicalId)} onChange={(e) => toggle(f.logicalId, e.target.checked)} />
              <span>
                {f.name} <small className="muted">{formatBytes(f.size)}</small>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="muted small">Nothing in the field book to add yet.</p>
      )}
    </div>
  );
}

function LibraryCard({ spec, setSpec, files, libraries }: CardProps & { libraries: SharedLibrary[] }) {
  const own = files.filter(isLibrary);
  return (
    <div className="card">
      <h2>Feature library</h2>
      <label>
        <span>Feature library for the jobs</span>
        <select value={spec.library ?? ''} onChange={(e) => setSpec({ ...spec, library: e.target.value || undefined })}>
          <option value="">The one the JobXML file names</option>
          {libraries.map((l) => (
            <option key={l.name} value={`shared:${l.name}`}>
              {l.name}
            </option>
          ))}
          {own.map((f) => (
            <option key={f.logicalId} value={`file:${f.logicalId}`}>
              {f.name} (in this field book)
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">It goes in Trimble Data/System Files. A library the controller already has with other changes is kept as it is.</p>
    </div>
  );
}

// ------------------------------------------------------------------ sending

const OUTCOME: Record<Written['outcome'], string> = {
  written: 'Added',
  replaced: 'Updated',
  same: 'Already there',
  kept: "Kept the controller's own copy",
};

function Deliver({ view, spec, files, dirty }: { view: BookView; spec: FieldPackage; files: BookFile[]; dirty: boolean }) {
  const [built, setBuilt] = useState<BuiltPackage & { all: PackageFile[] }>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [written, setWritten] = useState<{ folder: string; written: Written[] }>();
  const [kept, setKept] = useState<string>();
  const direct = canWriteFolders();
  const project = folderName(spec.project || view.book.name);
  const url = `${location.origin}${bookPath(view.book)}`;

  useEffect(() => {
    void keptTrimbleData().then(setKept);
  }, []);
  // A change to the package makes the one built before out of date.
  useEffect(() => setBuilt(undefined), [spec]);

  async function make(): Promise<PackageFile[] | undefined> {
    if (built) return built.all;
    setBusy('Putting the package together…');
    const projection = (() => {
      try {
        return view.book.crs ? (JSON.parse(view.book.crs) as FileProjection) : undefined;
      } catch {
        return undefined;
      }
    })();
    const result = await buildPackage(spec, {
      files,
      load: async (f) => {
        const file = files.find((b) => b.logicalId === f.logicalId)!;
        const res = await fetch(fileUrl(view.book.id, file.id), { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`${file.name} couldn't be fetched`);
        return new Uint8Array(await res.arrayBuffer());
      },
      shared: async (name) => {
        const list = (await api.libraries()).libraries;
        const lib = list.find((l) => l.name.toLowerCase() === name.toLowerCase());
        if (!lib) return undefined;
        const res = await fetch(libraryUrl(lib), { credentials: 'same-origin' });
        return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
      },
      projection,
      now: new Date(),
    });
    const all = [...result.files, readmeFile(project, result.files, url)];
    setBuilt({ ...result, all });
    return all;
  }

  async function run(what: () => Promise<void>) {
    setError('');
    setWritten(undefined);
    try {
      await what();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  const send = (pickAgain = false) =>
    run(async () => {
      const all = await make();
      if (!all) return;
      setBusy('Writing to the controller…');
      const done = await sendToController(project, all, { pickAgain });
      if (done) {
        setWritten(done);
        setKept(done.folder);
      }
    });

  const zip = () =>
    run(async () => {
      const all = await make();
      if (!all) return;
      setBusy('Making the zip…');
      const blob = await packageZip(project, all);
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${project} field package.zip` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    });

  const jobs = (built?.all ?? []).filter((f) => f.made && /\.jxl$/i.test(f.name));
  return (
    <div className="card package-deliver">
      <h2>Put it on the data collector</h2>
      {dirty && <p className="warn">You have changes that aren't saved. The package is made from what is on this page now; save it so the crew gets the same.</p>}
      <div className="row">
        {direct && (
          <button type="button" className="btn primary big" disabled={!!busy} onClick={() => send()}>
            <Icon name="folder" /> Send to controller
          </button>
        )}
        <button type="button" className={`btn ${direct ? '' : 'primary big'}`} disabled={!!busy} onClick={zip}>
          <Icon name="file" /> Download as a zip
        </button>
      </div>
      {direct && (
        <p className="muted small">
          {kept ? (
            <>
              Writes into the folder picked before, {kept}.{' '}
              <button type="button" className="link" onClick={() => send(true)} disabled={!!busy}>
                Pick another folder
              </button>
            </>
          ) : (
            <>Open this page on the controller. The first time, pick the Trimble Data folder: it is in the controller's own storage.</>
          )}
        </p>
      )}
      {!direct && <p className="muted small">Unzip it into the controller's Trimble Data folder. Its Projects and System Files folders go where theirs are.</p>}
      {busy && <p role="status">{busy}</p>}
      {error && <p className="error">{error}</p>}

      {built && (
        <div className="package-contents">
          <h3>In the package</h3>
          <ul>
            {built.all.map((f) => (
              <li key={`${f.folder}/${f.name}`}>
                <span className="package-file">{f.folder === 'system' ? `System Files/${f.name}` : f.name}</span> <small className="muted">{f.about}</small>
                {written && <small className={`package-outcome ${written.written.find((w) => w.file === f)?.outcome ?? ''}`}>{OUTCOME[written.written.find((w) => w.file === f)?.outcome ?? 'written']}</small>}
              </li>
            ))}
          </ul>
          {built.notes.map((n) => (
            <p className="warn" key={n}>
              {n}
            </p>
          ))}
        </div>
      )}
      {written && <p className="ok">The package is in {written.folder}/Projects/{project}.</p>}

      <h3>On the controller</h3>
      <ol className="package-steps">
        <li>In Trimble Access, open the project {project}.</li>
        <li>
          Tap New job, choose From JobXML, and pick {jobs.length ? jobs.map((j) => j.name).join(' or ') : 'the job file'}. The job starts with the coordinate system,
          calibration, control and linework.
        </li>
        <li>
          Back from the field, open this field book on the controller, tap Add a folder, and pick Projects/{project}. The package's own files are left out, so only
          the crew's work is uploaded.
        </li>
      </ol>
    </div>
  );
}
