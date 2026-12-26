import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, reportFileUrl, type AdminOverview, type AdminStorage, type AdminUser, type SharedLibrary, type StoragePlace } from '../api';
import { parseFxl } from '../fxl';
import { formatBytes } from '../util';
import { RequireUser } from './App';
import { fromMb, Meter, shortDate, toMb } from './parts';

export function Admin() {
  return (
    <RequireUser>
      {(user) =>
        user.isAdmin ? (
          <AdminPage me={user.id} />
        ) : (
          <section className="narrow">
            <h1>Admin</h1>
            <p>This page is only for the person who runs the site.</p>
          </section>
        )
      }
    </RequireUser>
  );
}

function AdminPage({ me }: { me: number }) {
  const [data, setData] = useState<AdminOverview>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.admin());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  /** Run a change, then show what the server now has. */
  const act = useCallback(
    async (change: () => Promise<unknown>) => {
      try {
        await change();
        setError('');
      } catch (e) {
        setError((e as Error).message);
      }
      await load();
    },
    [load],
  );

  if (!data) return error ? <p className="error">{error}</p> : <p className="loading">Loading…</p>;

  const shown = data.users.filter((u) => u.email.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <section className="admin">
      <h1>Admin</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <SiteSettings data={data} act={act} />
      {data.storage && <Storage storage={data.storage} reload={load} />}
      <SharedLibraries libraries={data.libraries} act={act} reload={load} />
      <Reports data={data} act={act} />
      <div className="admin-users-head">
        <h2>
          {data.users.length} {data.users.length === 1 ? 'account' : 'accounts'}
        </h2>
        <input type="search" placeholder="Filter by email" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <ul className="users">
        {shown.map((u) => (
          <UserRow key={u.id} user={u} self={u.id === me} defaultLimit={data.settings.defaultLimitBytes} act={act} />
        ))}
      </ul>
      {!shown.length && <p className="muted">No accounts match.</p>}
    </section>
  );
}

type Act = (change: () => Promise<unknown>) => Promise<void>;

function SiteSettings({ data, act }: { data: AdminOverview; act: Act }) {
  const { settings } = data;
  const [limit, setLimit] = useState(String(toMb(settings.defaultLimitBytes)));
  const [cap, setCap] = useState(String(toMb(settings.siteCapBytes)));
  const [ask, setAsk] = useState(settings.spaceEmail);
  const changed =
    fromMb(Number(limit)) !== settings.defaultLimitBytes || fromMb(Number(cap)) !== settings.siteCapBytes || ask.trim().toLowerCase() !== settings.spaceEmail;
  const asked = settings.spaceEmail || data.adminMailbox;

  function save(e: FormEvent) {
    e.preventDefault();
    void act(() => api.adminSettings({ defaultLimitBytes: fromMb(Number(limit)), siteCapBytes: fromMb(Number(cap)), spaceEmail: ask.trim() }));
  }

  return (
    <div className="card site-settings">
      <h2>The whole site</h2>
      <Meter used={data.siteBytes} limit={settings.siteCapBytes} label="Storage used by the whole site" />
      <p className="muted small">Once the site reaches its cap, uploads are refused for everyone until space is freed or the cap is raised.</p>

      <div className={`pause ${settings.signupsPaused ? 'on' : ''}`}>
        <div>
          <strong>{settings.signupsPaused ? 'Signups are paused' : 'Signups are open'}</strong>
          <p className="muted small">
            {settings.signupsPaused
              ? 'The signup page says the app has become too popular and needs more funding. People with accounts can still sign in.'
              : 'Anyone can create an account. Pause this if the bill or the storage gets ahead of you.'}
          </p>
        </div>
        <button className={`btn ${settings.signupsPaused ? 'primary' : 'danger'}`} onClick={() => act(() => api.adminSettings({ signupsPaused: !settings.signupsPaused }))}>
          {settings.signupsPaused ? 'Open signups' : 'Pause signups'}
        </button>
      </div>

      <form className="limits" onSubmit={save}>
        <label>
          <span>Upload limit for new accounts (MB)</span>
          <input type="number" inputMode="decimal" min={0} step="any" required value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <label>
          <span>Storage cap for the whole site (MB)</span>
          <input type="number" inputMode="decimal" min={0} step="any" required value={cap} onChange={(e) => setCap(e.target.value)} />
        </label>
        <label className="space-email">
          <span>Requests for more space go to</span>
          <input type="email" autoComplete="off" spellCheck={false} value={ask} placeholder={data.adminMailbox ?? 'An email address'} onChange={(e) => setAsk(e.target.value)} />
        </label>
        <button className="btn" disabled={!changed}>
          Save limits
        </button>
      </form>
      <p className="muted small">
        {!asked
          ? 'Request more space is hidden until there is an address to write to.'
          : settings.spaceEmail
            ? `Request more space, on the Account page and once an account is 80% full, writes an email to ${asked}.${data.adminMailbox ? ` Leave it empty to use your own address, ${data.adminMailbox}.` : ''}`
            : `Request more space, on the Account page and once an account is 80% full, writes an email to your own address, ${asked}, until another is typed here.`}
      </p>
      {!data.turnstile && (
        <p className="warn">
          The robot check on the signup page is off, because the Turnstile keys aren't set{' '}
          {data.storage ? "in this server's settings file" : 'on the Worker'}. Signups work, but nothing stops a script from making accounts.
        </p>
      )}
    </div>
  );
}

const placeName = (p: StoragePlace) => (p.kind === 'folder' ? p.path : `the R2 bucket ${p.bucket}`);

/**
 * Where a server of your own keeps the uploaded files: a folder on it, or a
 * Cloudflare R2 bucket. Not shown on Cloudflare, where wrangler.jsonc says.
 */
function Storage({ storage, reload }: { storage: AdminStorage; reload: () => Promise<void> }) {
  const { place } = storage;
  const r2 = place.kind === 'r2' ? place : undefined;
  const [kind, setKind] = useState(place.kind);
  const [path, setPath] = useState(place.kind === 'folder' ? place.path : storage.defaultFolder);
  const [account, setAccount] = useState(r2?.account ?? '');
  const [accessKeyId, setAccessKeyId] = useState(r2?.accessKeyId ?? '');
  const [secret, setSecret] = useState('');
  const [bucket, setBucket] = useState(r2?.bucket ?? '');
  const [buckets, setBuckets] = useState<string[]>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  // The secret is never sent back: the one saved with this key is used unless another is typed.
  const savedSecret = !!r2 && account.trim() === r2.account && accessKeyId.trim() === r2.accessKeyId;
  const changed =
    kind !== place.kind ||
    (kind === 'folder' ? place.kind === 'folder' && path.trim() !== place.path : !!r2 && (account.trim() !== r2.account || accessKeyId.trim() !== r2.accessKeyId || bucket.trim() !== r2.bucket || !!secret));

  async function run(what: string, work: () => Promise<string>) {
    setBusy(what);
    setError('');
    setDone('');
    try {
      setDone(await work());
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  }

  function save(e: FormEvent) {
    e.preventDefault();
    void run(kind === 'folder' ? 'Trying the folder…' : 'Trying the bucket…', async () => {
      const { storage: now } = await api.adminStorage(
        kind === 'folder' ? { kind, path } : { kind, account, accessKeyId, bucket, ...(secret ? { secretAccessKey: secret } : {}) },
      );
      setSecret('');
      if (now.place.kind === 'folder') setPath(now.place.path);
      await reload();
      return `New files are now kept in ${placeName(now.place)}. A test file was written there, read back and removed.`;
    });
  }

  const listBuckets = () =>
    run('Asking Cloudflare…', async () => {
      const found = (await api.adminBuckets({ account, accessKeyId, ...(secret ? { secretAccessKey: secret } : {}) })).buckets;
      setBuckets(found);
      if (found.length && !found.includes(bucket)) setBucket(found[0]);
      return found.length ? `That token can see ${found.length} ${found.length === 1 ? 'bucket' : 'buckets'}. Pick one below.` : 'That account has no buckets yet. Make one on the R2 page of the Cloudflare dashboard.';
    });

  return (
    <div className="card storage">
      <h2>Where files are kept</h2>
      <p className="muted small">
        This copy of OpenFieldView runs on its own server, so you choose where uploaded files go: a folder on the server, or a Cloudflare R2 bucket. They are
        laid out the same way in either: <code>email / field book / upload time / file</code>.
      </p>
      <p>
        New files go to <strong>{placeName(place)}</strong>
        {place.kind === 'folder' && storage.freeBytes !== null && <span className="muted"> · {formatBytes(storage.freeBytes)} free on that disk</span>}.
      </p>
      {storage.problem && (
        <p className="error" role="alert">
          {storage.problem}
        </p>
      )}
      <form onSubmit={save}>
        <div className="choices" role="radiogroup" aria-label="Keep files in">
          <label className="tick">
            <input type="radio" name="storage" checked={kind === 'folder'} onChange={() => setKind('folder')} />
            <span>A folder on this server</span>
          </label>
          <label className="tick">
            <input type="radio" name="storage" checked={kind === 'r2'} onChange={() => setKind('r2')} />
            <span>A Cloudflare R2 bucket</span>
          </label>
        </div>
        {kind === 'folder' ? (
          <label>
            <span>Folder</span>
            <input type="text" spellCheck={false} autoComplete="off" value={path} onChange={(e) => setPath(e.target.value)} placeholder={storage.defaultFolder} />
            <small className="muted">
              Its full path on the server, such as <code>D:\OpenFieldView\files</code> or a network share. It is made if it isn't there. Left empty, it is the
              server's own folder, {storage.defaultFolder}.
            </small>
          </label>
        ) : (
          <>
            <p className="muted small">
              In the Cloudflare dashboard, open <strong>R2</strong>, then <strong>Manage API tokens</strong>, and create a token with{' '}
              <strong>Object Read &amp; Write</strong>. It shows the access key ID and the secret access key once. The account ID is on the R2 page.
            </p>
            <div className="limits">
              <label>
                <span>Account ID</span>
                <input type="text" spellCheck={false} autoComplete="off" required value={account} onChange={(e) => setAccount(e.target.value)} />
              </label>
              <label>
                <span>Access key ID</span>
                <input type="text" spellCheck={false} autoComplete="off" required value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} />
              </label>
              <label>
                <span>Secret access key</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required={!savedSecret}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={savedSecret ? 'Saved. Type one to replace it.' : ''}
                />
              </label>
            </div>
            <div className="limits">
              <label>
                <span>Bucket</span>
                {buckets?.length ? (
                  <select value={bucket} onChange={(e) => setBucket(e.target.value)}>
                    {buckets.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                ) : (
                  <input type="text" spellCheck={false} autoComplete="off" required value={bucket} onChange={(e) => setBucket(e.target.value)} />
                )}
              </label>
              <button type="button" className="btn" disabled={!!busy || !account.trim() || !accessKeyId.trim() || !(secret || savedSecret)} onClick={() => void listBuckets()}>
                List the account's buckets
              </button>
            </div>
          </>
        )}
        <div className="row">
          <button className="btn primary" disabled={!!busy || !changed}>
            {kind === 'folder' ? 'Keep files in this folder' : 'Keep files in this bucket'}
          </button>
          {busy && <span className="muted small">{busy}</span>}
        </div>
      </form>
      {done && (
        <p className="ok" role="status">
          {done}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="muted small">
        Changing the place moves nothing. Files already uploaded stay where they are and still open, and deleting one removes it from wherever it is.
      </p>
      {storage.earlier.length > 0 && (
        <>
          <h3>Still read from</h3>
          <ul className="library-list">
            {storage.earlier.map((p, i) => (
              <li key={`${p.kind}:${placeName(p)}`}>
                <div className="library-main">
                  <strong>{placeName(p)}</strong>
                  <p className="muted small">Files uploaded while this was the place are read from here.</p>
                </div>
                <ForgetPlace name={placeName(p)} forget={() => run('', async () => (await api.adminForgetStorage(i), await reload(), `${placeName(p)} is no longer read from.`))} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ForgetPlace({ name, forget }: { name: string; forget: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button className="btn small danger" onClick={() => setAsking(!asking)} aria-expanded={asking}>
        Stop reading
      </button>
      {asking && (
        <div className="user-panel">
          <p>
            Stop reading from <strong>{name}</strong>? Files that are only there will no longer open. Nothing is deleted, and choosing the place again brings them
            back.
          </p>
          <div className="row">
            <button className="btn danger small" onClick={() => void forget()}>
              Stop reading from it
            </button>
            <button className="btn small" onClick={() => setAsking(false)}>
              Keep reading
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** What people sent with Report a problem: each is an issue on GitHub, and here is what GitHub doesn't get. */
function Reports({ data, act }: { data: AdminOverview; act: Act }) {
  const { reports, settings } = data;
  const [open, setOpen] = useState<number>();
  const repo = `https://github.com/${data.reportsRepo}`;
  return (
    <div className="card reports">
      <h2>Problem reports</h2>
      <p className="muted small">
        What people send with <strong>Report a problem</strong>. Each is filed as an issue on{' '}
        <a href={`${repo}/issues`} target="_blank" rel="noopener">
          {data.reportsRepo}
        </a>
        , without the sender's name or the file's. A file someone chose to send is kept here, where only you can download it.
      </p>
      {!data.reportsToGitHub && (
        <p className="warn">
          Reports are only kept here, because {data.storage ? "this server's settings file" : 'the Worker'} has no <code>GITHUB_TOKEN</code>
          {data.storage ? '' : ' secret'}. Add one that can write issues on {data.reportsRepo} and they are filed on GitHub as they arrive. Ones already here get a <strong>File on GitHub</strong> button.
        </p>
      )}
      <div className={`pause ${settings.reportsPaused ? 'on' : ''}`}>
        <div>
          <strong>{settings.reportsPaused ? 'Reports are switched off' : 'Reports are open'}</strong>
          <p className="muted small">
            {settings.reportsPaused
              ? 'The form sends people to GitHub to write the issue themselves.'
              : 'Anyone can send one, signed in or not: five an hour from one network, sixty a day in all. Switch it off if it is being misused.'}
          </p>
        </div>
        <button className={`btn ${settings.reportsPaused ? 'primary' : 'danger'}`} onClick={() => act(() => api.adminSettings({ reportsPaused: !settings.reportsPaused }))}>
          {settings.reportsPaused ? 'Open reports' : 'Switch reports off'}
        </button>
      </div>
      {reports.length ? (
        <ul className="library-list report-list">
          {reports.map((r) => (
            <li key={r.id}>
              <div className="library-main">
                <strong>{r.title.replace(/^\[Report\] /, '')}</strong>
                <p className="muted small">
                  Report {r.id} · {shortDate(r.createdAt)} · {r.email ?? 'not signed in'}
                  {r.fileName && ` · ${r.fileSize === null ? `${r.fileName} never arrived` : `${r.fileName}, ${formatBytes(r.fileSize)}`}`}
                </p>
              </div>
              <div className="row">
                {r.issueUrl ? (
                  <a className="btn small" href={r.issueUrl} target="_blank" rel="noopener">
                    Issue {r.issueNumber}
                  </a>
                ) : (
                  <button className="btn small" disabled={!data.reportsToGitHub} onClick={() => act(() => api.adminFileReport(r.id))}>
                    File on GitHub
                  </button>
                )}
                {r.fileSize !== null && (
                  <a className="btn small" href={reportFileUrl(r.id)}>
                    Download file
                  </a>
                )}
                <button className="btn small" onClick={() => setOpen(open === r.id ? undefined : r.id)} aria-expanded={open === r.id}>
                  {open === r.id ? 'Hide' : 'Read'}
                </button>
              </div>
              {open === r.id && (
                <div className="user-panel">
                  <pre className="report-text">{r.body}</pre>
                  <div className="row">
                    <button className="btn danger small" onClick={() => act(() => api.adminDeleteReport(r.id)).then(() => setOpen(undefined))}>
                      Delete from this site
                    </button>
                    <span className="muted small">Its file goes too. The issue on GitHub stays.</span>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">None yet.</p>
      )}
    </div>
  );
}

/** Feature libraries (.fxl) kept in the site's storage and offered to everyone on the map page. */
function SharedLibraries({ libraries, act, reload }: { libraries: SharedLibrary[]; act: Act; reload: () => Promise<void> }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string>();

  async function add(files: File[]) {
    const done: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      setBusy(`Adding ${file.name}…`);
      try {
        // Read it the way the map page will, so a file it can't use is never shared.
        const library = parseFxl(await file.text(), file.name);
        const { replaced } = await api.adminAddLibrary(library.name, file, library.features.size);
        done.push(`${replaced ? 'Replaced' : 'Added'} ${library.name}.`);
      } catch (e) {
        failed.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    setBusy('');
    setAdded(done);
    setProblems(failed);
    await reload();
  }

  return (
    <div className="card shared-libraries">
      <h2>Feature libraries for everyone</h2>
      <p className="muted small">
        Trimble feature libraries (.fxl) added here are offered to everyone on the map page, signed in or not, and a job that was coded with one is drawn with
        it without anyone having to add it. They are kept in the site's storage, not in the app's code. Adding a file with the same name replaces the one here.
      </p>
      {libraries.length ? (
        <ul className="library-list">
          {libraries.map((l) => (
            <li key={l.name}>
              <div className="library-main">
                <strong>{l.name}</strong>
                <p className="muted small">
                  {l.features === null ? '' : `${l.features.toLocaleString()} feature ${l.features === 1 ? 'code' : 'codes'} · `}
                  {formatBytes(l.size)} · Added {shortDate(l.updatedAt)}
                </p>
              </div>
              <button className="btn small danger" onClick={() => setRemoving(removing === l.name ? undefined : l.name)} aria-expanded={removing === l.name}>
                Remove
              </button>
              {removing === l.name && (
                <div className="user-panel">
                  <p>
                    Remove <strong>{l.name}</strong> for everyone? Jobs coded with it are drawn without its line styles and symbols until someone adds it
                    again.
                  </p>
                  <div className="row">
                    <button className="btn danger small" onClick={() => act(() => api.adminDeleteLibrary(l.name)).then(() => setRemoving(undefined))}>
                      Remove this library
                    </button>
                    <button className="btn small" onClick={() => setRemoving(undefined)}>
                      Keep it
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">None yet.</p>
      )}
      <input
        ref={picker}
        type="file"
        accept=".fxl"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void add(files);
        }}
      />
      <div className="row">
        <button className="btn" disabled={!!busy} onClick={() => picker.current?.click()}>
          Add libraries (.fxl)
        </button>
        {busy && <span className="muted small">{busy}</span>}
      </div>
      {added.length > 0 && (
        <p className="ok" role="status">
          {added.join(' ')}
        </p>
      )}
      {problems.map((problem) => (
        <p className="error" role="alert" key={problem}>
          {problem}
        </p>
      ))}
    </div>
  );
}

function UserRow({ user, self, defaultLimit, act }: { user: AdminUser; self: boolean; defaultLimit: number; act: Act }) {
  const [panel, setPanel] = useState<'password' | 'limit' | 'delete'>();
  const [password, setPassword] = useState('');
  const [limit, setLimit] = useState(String(toMb(user.limitBytes ?? defaultLimit)));
  const limitBytes = user.limitBytes ?? defaultLimit;

  const done = () => {
    setPanel(undefined);
    setPassword('');
  };
  const toggle = (p: typeof panel) => setPanel(panel === p ? undefined : p);

  return (
    <li className={`user card ${user.disabled ? 'disabled' : ''}`}>
      <div className="user-main">
        <div className="user-id">
          <strong>{user.email}</strong>
          {user.isAdmin && <span className="badge">Admin</span>}
          {user.disabled && <span className="badge off">Disabled</span>}
        </div>
        <p className="muted small">
          Joined {shortDate(user.createdAt)} · Last sign-in {shortDate(user.lastLoginAt)} · {user.books} {user.books === 1 ? 'field book' : 'field books'}
        </p>
        <Meter used={user.usedBytes} limit={limitBytes} />
        <p className="muted small">
          {user.limitBytes === null ? 'On the default limit. ' : ''}
          {user.keepOriginals ? 'Uploads original photos.' : 'Photos are shrunk before upload.'}
        </p>
      </div>
      <div className="user-actions">
        <button className="btn small" onClick={() => toggle('limit')} aria-expanded={panel === 'limit'}>
          Upload limit
        </button>
        <button className="btn small" onClick={() => toggle('password')} aria-expanded={panel === 'password'}>
          Set password
        </button>
        <button className="btn small" onClick={() => act(() => api.adminUser(user.id, { keepOriginals: !user.keepOriginals }))}>
          {user.keepOriginals ? 'Shrink photos' : 'Keep original photos'}
        </button>
        {!self && (
          <>
            <button className="btn small" onClick={() => act(() => api.adminUser(user.id, { disabled: !user.disabled }))}>
              {user.disabled ? 'Enable' : 'Disable'}
            </button>
            <button className="btn small danger" onClick={() => toggle('delete')} aria-expanded={panel === 'delete'}>
              Delete
            </button>
          </>
        )}
      </div>
      {panel === 'limit' && (
        <form
          className="user-panel"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => api.adminUser(user.id, { limitBytes: fromMb(Number(limit)) })).then(done);
          }}
        >
          <label>
            <span>Upload limit for this account (MB)</span>
            <input type="number" inputMode="decimal" min={0} step="any" required autoFocus value={limit} onChange={(e) => setLimit(e.target.value)} />
          </label>
          <div className="row">
            <button className="btn primary small">Save</button>
            {user.limitBytes !== null && (
              <button type="button" className="btn small" onClick={() => act(() => api.adminUser(user.id, { limitBytes: null })).then(done)}>
                Use the default ({formatBytes(defaultLimit)})
              </button>
            )}
            <button type="button" className="btn small" onClick={done}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {panel === 'password' && (
        <form
          className="user-panel"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => api.adminUser(user.id, { password })).then(done);
          }}
        >
          <label>
            <span>New password for {user.email}</span>
            {/* Shown as typed: the admin has to read it out or send it on. */}
            <input type="text" autoComplete="off" spellCheck={false} required minLength={8} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            <small className="muted">At least 8 characters. {self ? '' : 'They are signed out everywhere and sign in with this.'}</small>
          </label>
          <div className="row">
            <button className="btn primary small">Set password</button>
            <button type="button" className="btn small" onClick={done}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {panel === 'delete' && (
        <div className="user-panel">
          <p>
            Delete <strong>{user.email}</strong>, their {user.books} {user.books === 1 ? 'field book' : 'field books'} and {formatBytes(user.usedBytes)} of
            files? This can't be undone.
          </p>
          <div className="row">
            <button className="btn danger small" onClick={() => act(() => api.adminDeleteUser(user.id))}>
              Delete this account
            </button>
            <button className="btn small" onClick={done}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
