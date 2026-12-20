import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../api';
import { useSession } from './App';

/** After signing in, go back to the field book the person came from, if any. */
function nextAddress(): string {
  const next = new URLSearchParams(location.search).get('next');
  // Only this site's own addresses.
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function leave(navigate: (to: string) => void) {
  const next = nextAddress();
  // The map page is a separate page, so it needs a real page load.
  if (next.startsWith('/b/') || next === '/viewer') location.assign(next);
  else navigate(next);
}

/**
 * The email and password boxes of both forms, as plain HTML that React never
 * touches again. React rewrites the `name` and `type` attributes of any input
 * it manages at every keystroke, and browser autofill and password manager
 * extensions watch those attributes on a new-account form: Brave closed
 * outright while someone typed their email here. So the browser owns these
 * boxes, and the forms read them when they are sent.
 */
const fieldsHtml = (signup: boolean) => `
  <label>
    <span>Email</span>
    <input id="email" name="email" type="email" autocomplete="${signup ? 'email' : 'username'}" required>
  </label>
  <label>
    <span>Password</span>
    <input id="password" name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required${signup ? ' minlength="8"' : ''}>
    ${signup ? '<small class="muted">At least 8 characters.</small>' : ''}
  </label>`;

const Credentials = memo(function Credentials({ signup }: { signup: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector('input')?.focus(), []);
  return <div ref={box} className="fields" dangerouslySetInnerHTML={{ __html: fieldsHtml(signup) }} />;
});

/** What was typed into the form's email and password boxes. */
function credentials(form: HTMLFormElement) {
  const data = new FormData(form);
  return { email: String(data.get('email') ?? ''), password: String(data.get('password') ?? '') };
}

export function SignIn() {
  const { session, setUser } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session?.user) leave(navigate);
    // Only when the page opens already signed in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { email, password } = credentials(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      setUser((await api.signIn(email, password)).user);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="narrow card">
      <h1>Sign in</h1>
      <form onSubmit={submit}>
        <Credentials signup={false} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="muted">
        New here? <Link to={`/signup${location.search}`}>Create a free account</Link>
      </p>
      <p className="muted small">Forgot your password? There's no reset email yet. Write to the person who runs this site and they can set a new one for you.</p>
    </section>
  );
}

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: { sitekey: string; callback: (token: string) => void; 'expired-callback'?: () => void; theme?: string }) => string;
      reset: (id?: string) => void;
    };
  }
}

/** Cloudflare Turnstile: the check that a signup comes from a person. Usually invisible. */
function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    const show = () => {
      if (gone || !box.current || !window.turnstile || id) return;
      id = window.turnstile.render(box.current, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken(''), theme: 'auto' });
    };
    if (window.turnstile) show();
    else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = show;
      document.head.append(script);
    }
    return () => {
      gone = true;
    };
  }, [siteKey, onToken]);
  return <div ref={box} className="turnstile" />;
}

export function SignUp() {
  const { session, setUser } = useSession();
  const navigate = useNavigate();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (session?.user) leave(navigate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  if (!session) return <p className="loading">Loading…</p>;

  if (session.signupsPaused || paused) {
    return (
      <section className="narrow card">
        <h1>Signups are paused</h1>
        <p>
          OpenFieldView has become more popular than its servers can carry. New accounts are paused until there is more funding to keep the infrastructure
          running.
        </p>
        <p>
          You can still open your field files on your own device. Nothing is uploaded, and nothing needs an account.
        </p>
        <p>
          <a className="btn primary" href="/viewer">
            Open a file on this device
          </a>
        </p>
        <p className="muted">
          Already have an account? <Link to="/signin">Sign in</Link>
        </p>
      </section>
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { email, password } = credentials(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      setUser((await api.signUp(email, password, token || undefined)).user);
    } catch (err) {
      if (err instanceof ApiError && err.data.paused) setPaused(true);
      setError((err as Error).message);
      setBusy(false);
      // A Turnstile token works once.
      window.turnstile?.reset();
      setToken('');
    }
  }

  const needsCheck = !!session.turnstileSiteKey && !token;

  return (
    <section className="narrow card">
      <h1>Create your account</h1>
      <p className="muted">Free. Your email and a password are all it takes.</p>
      <form onSubmit={submit}>
        <Credentials signup />
        {session.turnstileSiteKey && <Turnstile siteKey={session.turnstileSiteKey} onToken={setToken} />}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy || needsCheck}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
      <p className="muted">
        Already have an account? <Link to={`/signin${location.search}`}>Sign in</Link>
      </p>
    </section>
  );
}
