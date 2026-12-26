import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router';
import { api, ApiError, type Session, type User } from '../api';
import { Account } from './Account';
import { Admin } from './Admin';
import { Home } from './Home';
import { CONTACT, GitHubMark, GITHUB, Icon } from './icons';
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
// The docs are long: fetched only when they are opened.
const Docs = lazy(() => import('./Docs').then((m) => ({ default: m.Docs })));
const Tour = lazy(() => import('./Docs').then((m) => ({ default: m.Tour })));
// The feature library's reference carries every code and drawing: also fetched only when opened.
const FeatureLibrary = lazy(() => import('./FeatureLibrary').then((m) => ({ default: m.FeatureLibrary })));
// The showcase: field books of simulated surveys, for anyone to open.
const GuidedTour = lazy(() => import('./GuidedTour').then((m) => ({ default: m.GuidedTour })));
const Showcase = lazy(() => import('./Showcase').then((m) => ({ default: m.Showcase })));
const later = (page: ReactNode) => <Suspense fallback={<p className="loading">Loading…</p>}>{page}</Suspense>;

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
          <Route path="/showcase" element={later(<Showcase />)} />
          <Route path="/tour" element={later(<GuidedTour />)} />
          <Route path="/ai" element={later(<Ai />)} />
          <Route path="/docs" element={later(<Docs />)} />
          <Route path="/docs/getting-started" element={later(<Tour />)} />
          <Route path="/docs/feature-library" element={later(<FeatureLibrary />)} />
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
      <nav aria-label="Pages">
        {user && (
          <NavLink to="/" end>
            <Icon name="books" />
            <Words long="Field books" short="Books" />
          </NavLink>
        )}
        {/* The map page is its own page, so this is a plain link. */}
        <a href="/viewer">
          <Icon name="map" />
          <Words long="Viewer" />
        </a>
        <NavLink to="/showcase">
          <Icon name="showcase" />
          <Words long="Showcase" short="Demos" />
        </NavLink>
        <NavLink to="/docs">
          <Icon name="docs" />
          <Words long="Docs" />
        </NavLink>
        <NavLink to="/ai" className="nav-ai">
          <Icon name="ai" />
          <Words long="Use with AI" short="AI" />
        </NavLink>
        {user?.isAdmin && (
          <NavLink to="/admin">
            <Icon name="admin" />
            <Words long="Admin" />
          </NavLink>
        )}
        {user ? (
          <>
            <NavLink to="/account" title={user.email}>
              <Icon name="account" />
              <Words long="Account" />
            </NavLink>
            <button className="nav-button" onClick={signOut}>
              <Icon name="signout" />
              <Words long="Sign out" />
            </button>
          </>
        ) : (
          session && (
            <>
              <NavLink to="/signin">
                <Icon name="signin" />
                <Words long="Sign in" />
              </NavLink>
              <NavLink to="/signup" className="nav-cta">
                <Icon name="signup" />
                <Words long="Sign up" />
              </NavLink>
            </>
          )
        )}
        <a className="nav-gh" href={GITHUB} title="OpenFieldView on GitHub" aria-label="OpenFieldView on GitHub">
          <GitHubMark />
        </a>
      </nav>
    </header>
  );
}

/** A menu item's words: shorter on a phone, where each sits under its icon. */
function Words({ long, short }: { long: string; short?: string }) {
  return (
    <>
      <span className={short ? 'long has-short' : 'long'}>{long}</span>
      {short && <span className="short">{short}</span>}
    </>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <a className="foot-gh" href={GITHUB}>
        <GitHubMark />
        Source on GitHub
      </a>
      <span>Free and open source under the Apache 2.0 license.</span>
      <Link to="/docs">Docs</Link>
      {/* Loaded when asked for: the form is not needed to show a page. */}
      <button type="button" className="report-link" onClick={() => void import('../report').then((m) => m.openReport())}>
        Report a problem
      </button>
      <a href={CONTACT}>Contact me</a>
    </footer>
  );
}

/** Whose the maps are, in small print, under a page that shows pictures of maps. The map page says the same of the map it shows. */
export function MapCredits() {
  return (
    <p className="map-credits">
      Maps: <a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from{' '}
      <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>. Imagery © Esri, Maxar, Earthstar Geographics, <a href="https://www.esri.com/">Powered by Esri</a>.
      Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen, USGS and others</a>.
    </p>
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
