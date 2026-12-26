import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, type User } from '../api';
import { RequireUser, useSession } from './App';
import { Meter, MoreSpace, PlainFields, SpaceNotice, typed } from './parts';
import { nearlyFull, roundSize } from '../morespace';
import { DEFAULT_UNITS, storedUnits, storeUnits, UNIT_CHOICES, type UnitChoice } from '../unitpref';

export function Account() {
  return <RequireUser>{(user) => <AccountPage user={user} />}</RequireUser>;
}

function AccountPage({ user }: { user: User }) {
  const { session } = useSession();
  const free = session?.freeLimitBytes;
  const holds = free === undefined || user.limitBytes === free ? `A free account holds ${roundSize(user.limitBytes)}.` : `Your account holds ${roundSize(user.limitBytes)}.`;
  return (
    <section className="narrow">
      <h1>Your account</h1>
      <div className="card">
        <p className="account-email">{user.email}</p>
        <Meter used={user.usedBytes} limit={user.limitBytes} />
        <p className="muted small">
          {holds} The limit covers every file in all of your field books, with each version you've uploaded.
        </p>
        {nearlyFull(user.usedBytes, user.limitBytes) ? <SpaceNotice user={user} to={session?.spaceEmail} /> : <MoreSpace user={user} to={session?.spaceEmail} />}
      </div>
      <Units user={user} />
      <Photos user={user} />
      <ChangePassword />
      {!user.isAdmin && <DeleteAccount />}
    </section>
  );
}

/** The unit lengths are shown in, on this account and, so the map page has it before it has asked, on this device. */
function Units({ user }: { user: User }) {
  const { setUser } = useSession();
  const [error, setError] = useState('');
  const chosen = user.units ?? storedUnits() ?? DEFAULT_UNITS;

  async function set(units: UnitChoice) {
    setError('');
    storeUnits(units);
    try {
      setUser((await api.accountSettings({ units })).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="card">
      <h2>Units</h2>
      <div className="choices" role="radiogroup" aria-label="Show lengths in">
        {UNIT_CHOICES.map((u) => (
          <label className="tick" key={u.value}>
            <input type="radio" name="units" checked={chosen === u.value} onChange={() => set(u.value)} />
            <span>{u.name}</span>
          </label>
        ))}
      </div>
      <p className="muted small">
        Coordinates, distances, elevations and contours are shown in this unit, whatever unit a job was recorded in. A job recorded in international feet
        keeps its own foot. Plans and drawings you save stay in the job's unit.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Photos({ user }: { user: User }) {
  const { setUser } = useSession();
  const [error, setError] = useState('');

  async function set(keepOriginals: boolean) {
    setError('');
    try {
      setUser((await api.accountSettings({ keepOriginals })).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="card">
      <h2>Photos</h2>
      <label className="tick">
        <input type="checkbox" checked={user.keepOriginals} onChange={(e) => set(e.target.checked)} />
        <span>Keep original photos</span>
      </label>
      <p className="muted small">
        {user.keepOriginals
          ? 'Photos upload exactly as the camera made them. A controller photo is 2 to 5 MB, so they use your space quickly.'
          : "Photos are made smaller before they upload, to about 2000 pixels on the long side, which is roughly a tenth of the size. Everything the camera recorded in them (time, GPS position, camera details) is kept. The originals stay on your device."}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const CHANGE_PASSWORD_FIELDS = `
  <label>
    <span>Current password</span>
    <input id="current-password" name="current" type="password" autocomplete="current-password" required>
  </label>
  <label>
    <span>New password</span>
    <input id="new-password" name="next" type="password" autocomplete="new-password" required minlength="8">
    <small class="muted">At least 8 characters.</small>
  </label>`;

function ChangePassword() {
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const { current, next } = typed(form);
    setBusy(true);
    setMessage(undefined);
    try {
      await api.changePassword(current, next);
      form.reset();
      setMessage({ text: 'Password changed. Other devices have been signed out.', error: false });
    } catch (err) {
      setMessage({ text: (err as Error).message, error: true });
    }
    setBusy(false);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Change your password</h2>
      <PlainFields html={CHANGE_PASSWORD_FIELDS} />
      {message && (
        <p className={message.error ? 'error' : 'ok'} role="status">
          {message.text}
        </p>
      )}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

const DELETE_FIELDS = `
  <label>
    <span>Your password, to confirm</span>
    <input id="delete-password" name="password" type="password" autocomplete="current-password" required>
  </label>`;

function DeleteAccount() {
  const { setUser } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { password } = typed(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api.deleteAccount(password);
      setUser(null);
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card danger">
      <h2>Delete your account</h2>
      <p>This removes your account, every field book and every file you've uploaded. It can't be undone.</p>
      {!open ? (
        <button className="btn danger" onClick={() => setOpen(true)}>
          Delete my account…
        </button>
      ) : (
        <form onSubmit={submit}>
          <PlainFields html={DELETE_FIELDS} focus />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button className="btn danger" disabled={busy}>
              {busy ? 'Deleting…' : 'Delete everything'}
            </button>
            <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
              Keep my account
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
