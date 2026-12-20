import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, type User } from '../api';
import { RequireUser, useSession } from './App';
import { Meter } from './parts';

export function Account() {
  return <RequireUser>{(user) => <AccountPage user={user} />}</RequireUser>;
}

function AccountPage({ user }: { user: User }) {
  return (
    <section className="narrow">
      <h1>Your account</h1>
      <div className="card">
        <p className="account-email">{user.email}</p>
        <Meter used={user.usedBytes} limit={user.limitBytes} />
        <p className="muted small">The limit covers every file in all of your field books, with each version you've uploaded.</p>
      </div>
      <Photos user={user} />
      <ChangePassword />
      {!user.isAdmin && <DeleteAccount />}
    </section>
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

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(undefined);
    try {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setMessage({ text: 'Password changed. Other devices have been signed out.', error: false });
    } catch (err) {
      setMessage({ text: (err as Error).message, error: true });
    }
    setBusy(false);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Change your password</h2>
      <label>
        <span>Current password</span>
        <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label>
        <span>New password</span>
        <input type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
        <small className="muted">At least 8 characters.</small>
      </label>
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

function DeleteAccount() {
  const { setUser } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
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
          <label>
            <span>Your password, to confirm</span>
            <input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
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
