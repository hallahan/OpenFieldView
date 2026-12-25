// OpenFeatureLibrary's reference (/docs/feature-library): every code
// with its symbol or line style drawn, the attributes it carries, and where to
// hold the rod. It is drawn from the same source the .fxl file is written
// from (src/ofl), so the page and the file cannot drift apart.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { SHEETS } from '../export/layout';
import { attributesOf, FILE_NAME, FILE_URL, OPEN_FEATURE_LIBRARY as LIB, SURFACES, type AttrSrc, type FeatureSrc } from '../ofl';
import { GUIDES, OTHER_LIBRARIES } from '../ofl/guides';
import { drawLineStyle, drawSymbol, type Drawing } from '../ofl/preview';
import { GITHUB, Icon } from './icons';
import { useHashScroll, useTitle } from './pagehooks';

const LAYER = new Map(LIB.layers.map((l) => [l.name, l]));
const STYLE = new Map(LIB.lineStyles.map((s) => [s.name, s]));
const SYMBOL = new Map(LIB.symbols.map((s) => [s.name, s]));
const FEATURE = new Map(LIB.features.map((f) => [f.code, f]));
const categoryOf = (f: FeatureSrc) => LAYER.get(f.layer)!.category;
const colorOf = (f: FeatureSrc) => `#${LAYER.get(f.layer)!.color}`;

const KINDS = [
  { id: 'all', label: 'All' },
  { id: 'point', label: 'Points' },
  { id: 'line', label: 'Lines' },
  { id: 'area', label: 'Areas' },
] as const;
type KindFilter = (typeof KINDS)[number]['id'];
const KIND_NAME = { point: 'Point', line: 'Line', area: 'Area' } as const;
const count = (kind: FeatureSrc['kind']) => LIB.features.filter((f) => f.kind === kind).length;

/** Everything a search can match in a code, lower case. */
const HAYSTACK = new Map(
  LIB.features.map((f) => [
    f.code,
    [f.code, f.name, f.note, f.layer, categoryOf(f), f.style, ...f.attrs.flatMap((a) => [a.name, a.about, ...(a.type === 'list' ? a.items : [])])].join('\n').toLowerCase(),
  ]),
);

/** Screen pixels per paper millimeter. */
const PX_PER_MM = 96 / 25.4;
/** Line styles are drawn at least this much larger than they plot, so their marks can be told apart. */
const MAGNIFY = 1.75;

function Strokes({ drawing }: { drawing: Drawing }) {
  return (
    <>
      <path d={drawing.path} />
      {drawing.letters.map((l, i) => (
        <text key={i} x={l.x} y={l.y} fontSize={l.size} textLength={l.width} lengthAdjust="spacingAndGlyphs">
          {l.text}
        </text>
      ))}
    </>
  );
}

/** A point symbol, drawn in its layer's color on a dark tile the way a data collector shows it. */
const SymbolPicture = memo(function SymbolPicture({ name, color, size = 48 }: { name: string; color: string; size?: number }) {
  const symbol = SYMBOL.get(name);
  if (!symbol) return null;
  return (
    <svg className="ofl-pic" width={size} height={size} viewBox="-0.68 -0.68 1.36 1.36" role="img" aria-label={`${name} symbol`} style={{ color }}>
      <Strokes drawing={drawSymbol(symbol)} />
    </svg>
  );
});

/** A stretch of a line style, a little larger than it plots. With `fill`, the edge of an area. */
const LinePicture = memo(function LinePicture({ name, color, scale = 1, width = 150, height = 48, fill = false }: { name: string; color: string; scale?: number; width?: number; height?: number; fill?: boolean }) {
  const style = STYLE.get(name);
  if (!style) return null;
  const unit = PX_PER_MM * Math.max(scale, MAGNIFY);
  const [long, tall] = [width / unit, height / unit];
  return (
    <svg className="ofl-pic" width={width} height={height} viewBox={`0 ${-tall / 2} ${long} ${tall}`} role="img" aria-label={`${name} line style`} style={{ color }}>
      {fill && <rect className="ofl-fill" x={0} y={0} width={long} height={tall / 2} />}
      <Strokes drawing={drawLineStyle(style, long)} />
    </svg>
  );
});

function Choices({ a }: { a: AttrSrc }) {
  switch (a.type) {
    case 'list':
      return (
        <span className="ofl-items">
          {a.items.map((item, i) => (
            <span key={item} className={i === a.pick ? 'pick' : undefined} title={i === a.pick ? 'Picked unless you change it' : undefined}>
              {item}
            </span>
          ))}
        </span>
      );
    case 'text':
      return <span className="ofl-type">Text, up to {a.max} characters</span>;
    case 'number':
      return <span className="ofl-type">A number{a.decimals ? `, to ${a.decimals} decimal ${a.decimals === 1 ? 'place' : 'places'}` : ''}</span>;
    case 'count':
      return <span className="ofl-type">A whole number</span>;
    case 'photo':
      return <span className="ofl-type">A photo from the controller’s camera</span>;
  }
}

function AttributeTable({ attrs }: { attrs: AttrSrc[] }) {
  return (
    <table className="doc-table compact ofl-attrs">
      <tbody>
        {attrs.map((a) => (
          <tr key={a.name}>
            <td>
              <strong>{a.name}</strong>
              {'required' in a && a.required && <em>{a.type === 'list' && a.pick !== undefined ? 'already set' : 'must be filled in'}</em>}
            </td>
            <td>
              {a.about}
              <Choices a={a} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const CodeRow = memo(function CodeRow({ f, open, target, toggle }: { f: FeatureSrc; open: boolean; target: boolean; toggle: (code: string) => void }) {
  const color = colorOf(f);
  return (
    <li id={`code-${f.code}`} className={target ? 'ofl-code is-target' : 'ofl-code'}>
      <div className="ofl-code-pic">
        {f.kind === 'point' ? <SymbolPicture name={f.style} color={color} /> : <LinePicture name={f.style} color={color} scale={f.scale} fill={f.kind === 'area'} />}
      </div>
      <div className="ofl-code-main">
        <h4>
          <code>{f.code}</code>
          <span>{f.name}</span>
          <small className={`ofl-kind ${f.kind}`}>{KIND_NAME[f.kind]}</small>
        </h4>
        <p>{f.note}</p>
        <p className="ofl-meta">
          <i className="ofl-dot" style={{ background: color }} />
          {f.layer} layer · {f.kind === 'point' ? `${f.style} symbol` : /\bline$/.test(f.style) ? `${f.style} style` : `${f.style} line style`} · {f.surface === 'None' ? 'not in the surface' : `surface: ${f.surface}`}
        </p>
        <button type="button" className="ofl-more" aria-expanded={open} onClick={() => toggle(f.code)}>
          {open ? 'Hide' : 'Show'} its attributes{f.attrs.length ? ` (${f.attrs.length} of its own)` : ''}
        </button>
        {open && (
          <>
            {f.attrs.length > 0 && <AttributeTable attrs={f.attrs} />}
            <p className="ofl-meta">
              {f.attrs.length ? 'And' : 'Only'} what every code carries: <strong>Note</strong> and <strong>Photo</strong> to fill in when wanted, and two that are
              already set and never asked, <strong>Surface</strong> ({f.surface} for this code) and <strong>Use elevation</strong> (Yes).
            </p>
          </>
        )}
      </div>
    </li>
  );
});

/** A code as a small link that jumps to it in the list. */
function CodeChip({ code, go }: { code: string; go: (code: string) => void }) {
  const f = FEATURE.get(code);
  if (!f) return null;
  return (
    <a
      className="ofl-chip"
      href={`#code-${code}`}
      onClick={(e) => {
        e.preventDefault();
        go(code);
      }}
    >
      <code>{code}</code> {f.name}
    </a>
  );
}

const SECTIONS = [
  { id: 'get', icon: 'collector', title: 'Get the library' },
  { id: 'coding', icon: 'draw', title: 'How a code works' },
  { id: 'every-shot', icon: 'surface', title: 'Set for you at every shot' },
  { id: 'work', icon: 'books', title: 'By kind of work' },
  { id: 'codes', icon: 'search', title: 'Every code' },
  { id: 'drawings', icon: 'points', title: 'Symbols and line styles' },
  { id: 'cad', icon: 'plan', title: 'CAD template' },
  { id: 'others', icon: 'link', title: 'Other public libraries' },
  { id: 'yours', icon: 'file', title: 'Make it your own' },
];

export function FeatureLibrary() {
  useHashScroll();
  useTitle('OpenFeatureLibrary · OpenFieldView');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // The code a link asked for, and a tick so asking for it twice scrolls twice.
  const [target, setTarget] = useState<{ code: string; tick: number } | undefined>();
  const wanted = useDeferredValue(query).trim().toLowerCase();

  const toggle = useCallback((code: string) => {
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  }, []);

  /** Clear the filters, open the code and bring it into view. */
  const go = useCallback((code: string) => {
    if (!FEATURE.has(code)) return;
    setQuery('');
    setCategory('');
    setKind('all');
    setOpen((was) => new Set(was).add(code));
    setTarget((was) => ({ code, tick: (was?.tick ?? 0) + 1 }));
    history.replaceState(null, '', `#code-${code}`);
  }, []);

  // An address that names a code, such as /docs/feature-library#code-FND.
  useEffect(() => {
    const named = decodeURIComponent(location.hash).match(/^#code-(\w+)$/)?.[1].toUpperCase();
    if (named) go(named);
  }, [go]);
  useEffect(() => {
    if (target) document.getElementById(`code-${target.code}`)?.scrollIntoView();
  }, [target]);

  const shown = useMemo(() => {
    const words = wanted.split(/\s+/).filter(Boolean);
    return LIB.features.filter((f) => (kind === 'all' || f.kind === kind) && (!category || categoryOf(f) === category) && words.every((w) => HAYSTACK.get(f.code)!.includes(w)));
  }, [wanted, category, kind]);
  const groups = useMemo(() => LIB.categories.map((c) => ({ ...c, features: shown.filter((f) => categoryOf(f) === c.name) })).filter((g) => g.features.length), [shown]);
  const usedBy = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const f of LIB.features) out.set(`${f.kind === 'point' ? 'symbol' : 'style'}:${f.style}`, [...(out.get(`${f.kind === 'point' ? 'symbol' : 'style'}:${f.style}`) ?? []), f.code]);
    return out;
  }, []);
  const codesFor = (key: string) => {
    const codes = usedBy.get(key) ?? [];
    return (
      <>
        {codes.slice(0, 6).map((code) => (
          <a
            key={code}
            href={`#code-${code}`}
            onClick={(e) => {
              e.preventDefault();
              go(code);
            }}
          >
            {code}
          </a>
        ))}
        {codes.length > 6 && <span>and {codes.length - 6} more</span>}
      </>
    );
  };

  return (
    <div className="docs ofl">
      <nav className="docs-toc" aria-label="On this page">
        <a className="toc-tour" href={FILE_URL} download={FILE_NAME}>
          <Icon name="collector" />
          Download the library
        </a>
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>
                <Icon name={s.icon} />
                {s.title}
              </a>
            </li>
          ))}
          <li>
            <Link to="/docs">
              <Icon name="docs" />
              All the docs
            </Link>
          </li>
        </ul>
      </nav>
      <article className="docs-body">
        <h1>OpenFeatureLibrary</h1>
        <p className="lede">
          A free feature library for land surveying: {LIB.features.length} codes for boundary and public land surveys, topo, highways, site plans, utilities, streams
          and wetlands, mining and construction. Load it on a Trimble data collector, change it, pass it on.
        </p>
        <ul className="ofl-facts">
          <li>
            <strong>{count('point')}</strong> points
          </li>
          <li>
            <strong>{count('line')}</strong> lines
          </li>
          <li>
            <strong>{count('area')}</strong> areas
          </li>
          <li>
            <strong>{LIB.controls.length}</strong> control codes
          </li>
          <li>
            <strong>{LIB.symbols.length}</strong> symbols
          </li>
          <li>
            <strong>{LIB.lineStyles.length}</strong> line styles
          </li>
        </ul>

        <section id="get">
          <h2>
            <Icon name="collector" />
            Get the library
          </h2>
          <p>
            <a className="btn primary big" href={FILE_URL} download={FILE_NAME}>
              <Icon name="collector" />
              Download {FILE_NAME}
            </a>
          </p>
          <p className="muted small">
            Version {LIB.version}, a Trimble feature library (.fxl). Free under the <a href="https://www.apache.org/licenses/LICENSE-2.0">Apache License 2.0</a>: use it
            on any job, change it and share it, with no permission to ask for.
          </p>
          <ul>
            <li>
              <strong>Trimble Access:</strong> copy the file into the <em>Trimble Data › System Files</em> folder on the controller, then pick it as the{' '}
              <strong>Feature library</strong> in the job’s properties. Switch on <strong>Use attributes of base code</strong> so that a numbered line such as{' '}
              <kbd>AC2</kbd> carries the attributes of <kbd>AC</kbd>.
            </li>
            <li>
              <strong>Trimble Business Center:</strong> pick the same file as the project’s feature definition library and process the feature codes. Feature
              Definition Manager opens it to change codes, layers and styles.
            </li>
            <li>
              <strong>OpenFieldView:</strong> nothing to do. The library is built in: a job coded with it is drawn with its colors, line styles and symbols as soon as
              it opens, and it is always in the list under <strong>Layers › Linework › Feature library</strong>.
            </li>
          </ul>
        </section>

        <section id="coding">
          <h2>
            <Icon name="draw" />
            How a code works
          </h2>
          <p>
            A code is a few capital letters. A <strong>point</strong> code draws a symbol at the shot. A <strong>line</strong> code joins its shots in the order they
            were taken, and an <strong>area</strong> code closes them into a filled shape. Put a number after a line code to run several at once: <kbd>AC1</kbd> and{' '}
            <kbd>AC2</kbd> are two edges of asphalt that never join each other. A shot can carry more than one code, with a space between:{' '}
            <kbd>AC1 TC2</kbd>.
          </p>
          <p>
            What a thing is made of is an attribute, with one exception a road agency cares about: <strong>asphalt and concrete have codes of their own</strong>.{' '}
            <a href="#code-AC">AC</a>, <a href="#code-ACB">ACB</a>, <a href="#code-ACP">ACP</a> and <a href="#code-ACA">ACA</a> are asphalt.{' '}
            <a href="#code-PCC">PCC</a>, <a href="#code-PCB">PCB</a>, <a href="#code-PCP">PCP</a> and <a href="#code-PCA">PCA</a> are concrete. Each has its own
            layer, color and line style, so a plan shows where one ends and the other begins. <a href="#code-EP">EP</a> is left for paving that is neither.
          </p>
          <p>A control code after the feature code shapes the line. No feature code ends in a number or is spelled like a control code, so the two are never mixed up.</p>
          <table className="doc-table compact">
            <thead>
              <tr>
                <th>Code</th>
                <th>What it does</th>
                <th>Keyed in as</th>
              </tr>
            </thead>
            <tbody>
              {LIB.controls.map((c) => (
                <tr key={c.code}>
                  <td>
                    <kbd>{c.code}</kbd> {c.name}
                  </td>
                  <td>{c.note}</td>
                  <td>
                    <kbd>{c.example}</kbd>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section id="every-shot">
          <h2>
            <Icon name="surface" />
            Set for you at every shot
          </h2>
          <p>
            Nobody is asked which surface a shot is on. Every code already knows where its feature normally sits, and the collector stores that with the shot
            without a prompt: <em>Ground</em> for what belongs in the terrain model, such as pavement, curbs, breaklines and ground shots, <em>Deck</em> for what
            is on a bridge deck, and <em>None</em> for what stands above or below the ground, such as fences, trees, manholes, signs and monuments.
          </p>
          <ul className="ofl-facts">
            {SURFACES.map((s) => (
              <li key={s}>
                <strong>{LIB.features.filter((f) => f.surface === s).length}</strong> {s === 'None' ? 'in no surface' : s}
              </li>
            ))}
          </ul>
          <p>
            Open the attributes only for the odd shot: a stripe or an asphalt edge that runs across a bridge is <em>Deck</em>, the top of a barrier is{' '}
            <em>None</em>, a manhole rim you want in the model is <em>Ground</em>. <strong>Use elevation</strong> works the same way. It is already Yes, and you
            change it to No for a shot whose height is not to be trusted.
          </p>
          <AttributeTable attrs={attributesOf(FEATURE.get('GND')!).filter((a) => ['Surface', 'Use elevation', 'Note', 'Photo'].includes(a.name))} />
          <p>
            <strong>Surface</strong> is what keeps a terrain model honest. Only <em>Ground</em> shots build it. A bridge deck, the soffit over a road and the ground
            under a structure are each kept apart, so the model does not climb onto the bridge. OpenFieldView’s <strong>Make a surface</strong> follows it, and uses
            a code’s own surface for any shot that came in without one.
          </p>
        </section>

        <section id="work">
          <h2>
            <Icon name="books" />
            By kind of work
          </h2>
          <p>Where to start for the job in front of you. Press a code to see its details.</p>
          {GUIDES.map((g) => (
            <details key={g.id} id={`work-${g.id}`} className="ofl-guide">
              <summary>
                {g.title}
                <small>{new Set(g.groups.flatMap((x) => x.codes)).size} codes</small>
              </summary>
              <p>{g.about}</p>
              {g.groups.map((group) => (
                <div key={group.title} className="ofl-chips">
                  <strong>{group.title}</strong>
                  {group.codes.map((code) => (
                    <CodeChip key={code} code={code} go={go} />
                  ))}
                </div>
              ))}
            </details>
          ))}
        </section>

        <section id="codes">
          <h2>
            <Icon name="search" />
            Every code
          </h2>
          <div className="ofl-tools">
            <label className="search">
              <Icon name="search" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search codes, names and choices: rebar, curb, bearing tree" aria-label="Search the codes" />
            </label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {LIB.categories.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
            <div className="ofl-kinds" role="group" aria-label="Kind of feature">
              {KINDS.map((k) => (
                <button key={k.id} type="button" className={kind === k.id ? 'on' : undefined} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
                  {k.label}
                </button>
              ))}
            </div>
          </div>
          <p className="ofl-count" aria-live="polite">
            {shown.length === LIB.features.length ? `All ${shown.length} codes` : `${shown.length} of ${LIB.features.length} codes`}
          </p>
          {!groups.length && <p className="none">No code matches. Try fewer words, or another category.</p>}
          {groups.map((g) => (
            <div key={g.name} className="ofl-group">
              <h3 id={`category-${g.name.toLowerCase()}`}>
                {g.name} <small>{g.features.length}</small>
              </h3>
              <p className="muted">{g.about}</p>
              <ul className="ofl-list">
                {g.features.map((f) => (
                  <CodeRow key={f.code} f={f} open={open.has(f.code)} target={target?.code === f.code} toggle={toggle} />
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section id="drawings">
          <h2>
            <Icon name="points" />
            Symbols and line styles
          </h2>
          <p>
            Every symbol and line style in the library was drawn for it from scratch, with a few lines and arcs each so they stay readable at the size of a shot on a
            controller. They take the color of the layer a code is on; here they are in white.
          </p>
          <h3>{LIB.symbols.length} point symbols</h3>
          <ul className="ofl-symbols">
            {LIB.symbols.map((s) => (
              <li key={s.name}>
                <SymbolPicture name={s.name} color="#f4f1e8" size={56} />
                <span>{s.name}</span>
                <small>{codesFor(`symbol:${s.name}`)}</small>
              </li>
            ))}
          </ul>
          <h3>{LIB.lineStyles.length} line styles</h3>
          <ul className="ofl-styles">
            {LIB.lineStyles.map((s) => (
              <li key={s.name}>
                <LinePicture name={s.name} color="#f4f1e8" width={200} height={40} scale={s.marks.some((m) => m.kind === 'text') ? 2 : 1} />
                <span>{s.name}</span>
                <small>{codesFor(`style:${s.name}`)}</small>
              </li>
            ))}
          </ul>
        </section>

        <section id="cad">
          <h2>
            <Icon name="plan" />
            CAD template
          </h2>
          <p>
            The same layers, line styles and symbols as a drawing template, so a drawing started in CAD looks like the plan OpenFieldView drafts. It is made from the
            library itself, and free under the same license.
          </p>
          <div className="ofl-downloads">
            <div>
              <a className="btn primary big" href="/templates/OpenFeatureLibrary.dwt" download>
                <Icon name="plan" />
                OpenFeatureLibrary.dwt
              </a>
              <p>
                A drawing template, ready to start a drawing from. AutoCAD and Civil 3D say “Foreign DWG File” when they open it or a drawing begun from it,
                because OpenFieldView wrote it and not an Autodesk program.
              </p>
            </div>
            <div>
              <a className="btn primary big" href="/templates/OpenFeatureLibrary.dxf" download>
                <Icon name="plan" />
                OpenFeatureLibrary.dxf
              </a>
              <p>
                The same drawing as a DXF, to open and save as your own template. Saved that way in AutoCAD or Civil 3D it is their own drawing, with no
                message, and Carlson, BricsCAD and other programs open it too.
              </p>
            </div>
          </div>
          <ul className="ofl-facts">
            <li>
              <strong>{LIB.layers.length}</strong> layers in the colors a plan draws them
            </li>
            <li>
              <strong>{LIB.lineStyles.length - 1}</strong> linetypes, named <kbd>OFL_</kbd> and the line style
            </li>
            <li>
              <strong>{LIB.symbols.length}</strong> symbols as blocks, one unit across
            </li>
            <li>
              <strong>{Object.keys(SHEETS).length}</strong> sheets, each a layout with its title block
            </li>
          </ul>
          <ul>
            <li>
              <strong>The sheets:</strong> record of survey sheets for four states, a corner record’s sketch, letter, 11 × 17, 22 × 34 and 24 × 36 in.{' '}
              <strong>California:</strong> 18 × 26 in with an inch of blank margin, and the surveyor’s, county surveyor’s and recorder’s statements in the words
              of Business and Professions Code section 8764.5. <strong>Nevada:</strong> 24 × 32 in with a blank margin of 1 in and of 2 in at the left, and what
              the surveyor’s certificate must say (NRS 625.350). <strong>Alaska:</strong> 24 × 36 in, with the section, township, range and meridian and the
              recording district to fill in; Alaska’s recorder takes any sheet up to 32 × 36 in. <strong>Maine:</strong> a plan for the registry of deeds, 24 ×
              36 in, with the 3 in register’s block and the title block of Title 33, section 652. Nevada, Alaska and Maine set no words for a certificate, so
              those sheets leave room for the surveyor’s own. <strong>Draft a plan</strong> draws on the same sheets, or on one of any size you type in, as a
              PDF, a DXF or a DWG. AutoCAD’s PDF plotter does not list 18 × 26 or 24 × 32 in, so the California and Nevada layouts say “No Matching Media”
              until those sizes are added, once: in PLOT pick DWG To PDF.pc3, then Properties, Custom Paper Sizes, Add, and make one 26 wide and 18 high in
              inches with no margins, and one 32 wide and 24 high.
            </li>
            <li>
              <strong>Corner record:</strong> California’s form may not be redrawn, so its layout is a letter page with the form’s sketch box on it (7.076 × 9.895 in),
              outlined on a layer that does not plot. Plot that box at 1 = 1 and place it on page 2 of the Board’s form, as the Board’s instructions say. From Draft a
              plan, the corner record sheet is a PDF of exactly that box.
            </li>
            <li>
              <strong>AutoCAD and Civil 3D:</strong> either start drawings from the .dwt as it is, or open the .dxf, save it as a drawing template (SAVEAS)
              and keep that in your template folder. The two hold the same drawing. The difference is the “Foreign DWG File” message, which AutoCAD shows
              each time it opens the .dwt or a drawing begun from it, even after saving it, and never for a template it saved from the .dxf. Put{' '}
              <a href="/templates/OpenFeatureLibrary.shx" download>
                OpenFeatureLibrary.shx
              </a>{' '}
              on the support file search path, or beside the drawing: the linetypes take their marks from it (a fence’s crosses, a guardrail’s posts), and without it
              the lines draw with their dashes and letters only.
            </li>
            <li>
              <strong>Carlson, BricsCAD and others:</strong> open the .dxf too, and save it as your program’s template. The linetypes on their own are{' '}
              <a href="/templates/OpenFeatureLibrary.lin" download>
                OpenFeatureLibrary.lin
              </a>
              , and the shapes as source{' '}
              <a href="/templates/OpenFeatureLibrary.shp" download>
                OpenFeatureLibrary.shp
              </a>
              .
            </li>
            <li>
              <strong>Civil 3D point styles, description keys and figure styles:</strong> only Civil 3D can write these, so they come as a command. Open the
              .dxf, load{' '}
              <a href="/templates/OpenFeatureLibrary-Civil3D.lsp" download>
                OpenFeatureLibrary-Civil3D.lsp
              </a>{' '}
              with APPLOAD, type <kbd>OFLSETUP</kbd>, and save the drawing as your Civil 3D template. It makes a point style for each of the {LIB.symbols.length}{' '}
              symbols, which plots at the symbol’s size on paper at any drawing scale; the description key set <kbd>OpenFeatureLibrary</kbd>, which puts an
              imported point on its code’s layer with its symbol and writes the code’s name and the words after it as the full description; and a survey figure
              style for each linetype. A shot on a line, numbered or not (FNC, FNC1, FNC12), goes on the line’s layer with a small cross. Running it again
              changes nothing that is already right. Tested in Civil 3D 2027, where it needs nothing installed.
            </li>
            <li>
              <strong>In your own Civil 3D template:</strong> INSERT the .dwt at 0,0 and erase the insert, which brings in the layers with their colors, the
              linetypes and the blocks. Then run <kbd>OFLSETUP</kbd>, and put <kbd>OpenFeatureLibrary</kbd> first in the search order of the description key
              sets (Toolspace, Settings tab, Point, right-click Description Key Sets, Properties): Civil 3D’s stock template has a key TR* of its own that
              otherwise takes TRD and the other codes that begin with TR.
            </li>
            <li>
              <strong>Civil 3D figure prefixes:</strong>{' '}
              <a href="/templates/OpenFeatureLibrary.fdb_xdef" download>
                OpenFeatureLibrary.fdb_xdef
              </a>{' '}
              is a figure prefix database with a prefix for each of the {LIB.features.filter((f) => f.kind !== 'point').length} line and area codes, which puts a
              survey figure on its code’s layer in the figure style OFLSETUP made. Copy it into the folder Survey User Settings names for figure prefix
              databases and make it the current one. A figure is a breakline where its code’s shots are on the ground, and none makes a lot line.
            </li>
            <li>
              <strong>Field to finish in other programs:</strong>{' '}
              <a href="/templates/OpenFeatureLibrary-codes.csv" download>
                OpenFeatureLibrary-codes.csv
              </a>{' '}
              lists every code with its layer, color, linetype or block, symbol size and surface, to build your program’s code table from. What each file is for is in{' '}
              <a href="/templates/README.txt">README.txt</a>.
            </li>
            <li>
              <strong>Plans drafted here:</strong> a DXF or DWG saved from Draft a plan has this template inside it: every layer, linetype and symbol, and all nine
              sheets with the plan on each. A job coded with the library is drawn with the template’s own linetypes and blocks.
            </li>
          </ul>
          <p className="muted small">
            Linetype lengths are inches on paper. The template keeps LTSCALE at 1 with PSLTSCALE on, so each viewport scales them; a drafted plan sets LTSCALE to its
            plot scale. The template is in US survey feet.
          </p>
        </section>

        <section id="others">
          <h2>
            <Icon name="link" />
            Other public libraries
          </h2>
          <p>
            Several agencies publish the feature libraries their own crews use. They are worth reading beside this one, and each helped show what a complete library
            has to cover. They belong to the organizations that publish them, so they are linked here and not copied: get each from its source, under its
            publisher’s terms. A library you download can be added to OpenFieldView under <strong>Layers › Linework › Feature library</strong>.
          </p>
          <table className="doc-table">
            <thead>
              <tr>
                <th>Library</th>
                <th>What it is</th>
              </tr>
            </thead>
            <tbody>
              {OTHER_LIBRARIES.map((l) => (
                <tr key={l.name}>
                  <td>
                    <a href={l.page}>{l.name}</a>
                    <br />
                    <span className="muted small">{l.by}</span>
                  </td>
                  <td>
                    {l.note} {l.file && <a href={l.file}>The file itself</a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section id="yours">
          <h2>
            <Icon name="file" />
            Make it your own
          </h2>
          <p>
            The library is free under the Apache License 2.0, the same as OpenFieldView. Rename codes to the ones your crews already key in, drop what you never
            shoot, add your agency’s asset numbers. Open the file in Feature Definition Manager to change it there, or change its source and write the file again:
            the codes are plain text in <a href={`${GITHUB}/tree/main/src/ofl`}>src/ofl</a>, and <code>npm run feature-library</code> writes the .fxl.
          </p>
          <p>
            Found a feature it cannot code, or a choice a list is missing? <a href={`${GITHUB}/issues`}>Open an issue on GitHub</a>.
          </p>
        </section>
      </article>
    </div>
  );
}
