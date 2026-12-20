import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router';
import { api, ApiError, type Session, type User } from '../api';
import { Account } from './Account';
import { Admin } from './Admin';
import { Home } from './Home';
import { SignIn, SignUp } from './SignIn';

interface SessionState {
  /** Undefined until the server has said who is signed in. */
  session: Session | undefined;
  /** Why accounts aren't available: no connection, or a copy of the site with no database. Empty when they are. */
  offline: string;
  setUser: (user: User | null) => void;
  refresh: () => Promise<void>;
}

// Its lists of tools come with the code that describes them: fetched only when the page is opened.
const Ai = lazy(() => import('./Ai').then((m) => ({ default: m.Ai })));

const SessionContext = createContext<SessionState>({ session: undefined, offline: '', setUser: () => {}, refresh: async () => {} });
export const useSession = () => useContext(SessionContext);

export function App() {
  const [session, setSession] = useState<Session>();
  const [offline, setOffline] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSession(await api.session());
      setOffline('');
    } catch (e) {
      // No server (the page is open offline), or one without a database: the viewer still works.
      setSession({ user: null, signupsPaused: false, turnstileSiteKey: null });
      setOffline(
        e instanceof ApiError && e.data.noStorage ? e.message : "You're offline, so accounts aren't available. Opening files on this device still works.",
      );
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  const setUser = useCallback((user: User | null) => setSession((s) => (s ? { ...s, user } : s)), []);

  return (
    <SessionContext.Provider value={{ session, offline, setUser, refresh }}>
      <Header />
      <main className="page">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/account" element={<Account />} />
          <Route path="/admin" element={<Admin />} />
          <Route
            path="/ai"
            element={
              <Suspense fallback={<p className="loading">Loading…</p>}>
                <Ai />
              </Suspense>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
    </SessionContext.Provider>
  );
}

function Header() {
  const { session, setUser } = useSession();
  const navigate = useNavigate();
  const user = session?.user;

  async function signOut() {
    await api.signOut().catch(() => {});
    setUser(null);
    navigate('/');
  }

  return (
    <header className="top">
      <Link to="/" className="brand">
        <img src="/binoculars.svg" alt="" />
        <span>OpenFieldView</span>
      </Link>
      <nav>
        {user && (
          <NavLink to="/" end>
            Field books
          </NavLink>
        )}
        {/* The map page is its own page, so this is a plain link. */}
        <a href="/viewer">Viewer</a>
        <NavLink to="/ai">Use with AI</NavLink>
        {user?.isAdmin && <NavLink to="/admin">Admin</NavLink>}
        {user ? (
          <>
            <NavLink to="/account" title={user.email}>
              Account
            </NavLink>
            <button className="nav-button" onClick={signOut}>
              Sign out
            </button>
          </>
        ) : (
          session && (
            <>
              <NavLink to="/signin">Sign in</NavLink>
              <NavLink to="/signup" className="nav-cta">
                Sign up
              </NavLink>
            </>
          )
        )}
      </nav>
    </header>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <span>
        Free and open source under the Apache 2.0 license. <a href="https://github.com/hallahan/OpenFieldView">Source on GitHub</a>
      </span>{' '}
      {/* Loaded when asked for: the form is not needed to show a page. */}
      <button type="button" className="report-link" onClick={() => void import('../report').then((m) => m.openReport())}>
        Report a problem
      </button>
      {/* Whose the maps are. A map page says the same of the map it shows, at the foot of its menu. */}
      <span className="credits">
        Maps: <a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from{' '}
        <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>. Imagery © Esri, Maxar, Earthstar Geographics,{' '}
        <a href="https://www.esri.com/">Powered by Esri</a>. Terrain:{' '}
        <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen, USGS and others</a>. USGS topo:{' '}
        <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>.
      </span>
    </footer>
  );
}

function NotFound() {
  return (
    <section className="narrow">
      <h1>Nothing here</h1>
      <p>That address isn't part of OpenFieldView.</p>
      <p>
        <Link to="/">Back to the start</Link>
      </p>
    </section>
  );
}

/** A page only for people who are signed in: sends everyone else to sign in. */
export function RequireUser({ children }: { children: (user: User) => ReactNode }) {
  const { session } = useSession();
  const navigate = useNavigate();
  const signedOut = session && !session.user;
  useEffect(() => {
    if (signedOut) navigate('/signin', { replace: true });
  }, [signedOut, navigate]);
  if (!session?.user) return <p className="loading">Loading…</p>;
  return <>{children(session.user)}</>;
}
