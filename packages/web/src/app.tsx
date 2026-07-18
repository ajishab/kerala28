import { useEffect, useState } from 'preact/hooks';
import { createApi } from './api';
import { createTokenProvider, GOOGLE_PENDING_KEY, googleReturnError } from './auth';
import { CONFIG, wsUrl } from './config';
import { SAVE_PROMPT_KEY } from './components/MatchEnd';
import { createRouter, type Route } from './router';
import { clearSession, loadSession, saveSession } from './session';
import { createGameSocket, type GameSocket, type SocketDeps, type WebSocketLike } from './socket';
import { useStore } from './store';
import { canApplyUpdate, type GateRoute } from './sw-pure';
import { gateStore, maybeApplyUpdate, updateStore, type RegistrationLike } from './sw-register';
import { Home } from './screens/Home';
import { HowToPlay } from './screens/HowToPlay';
import { Profile } from './screens/Profile';
import { Queue } from './screens/Queue';
import { ResetPassword } from './screens/ResetPassword';
import { SignIn } from './screens/SignIn';
import { Table } from './screens/Table';

const tokens = createTokenProvider(CONFIG);
const api = createApi(CONFIG, tokens);
const router = createRouter();

const socketDeps: SocketDeps = {
  createWebSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  getToken: () => tokens.getToken(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
  random: Math.random,
};

const tableSocket = (code: string): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/tables/${encodeURIComponent(code)}/ws`, location.origin), socketDeps);
const queueSocket = (format: 3 | 6): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/queue/ws?format=${format}`, location.origin), socketDeps);

const gateRouteOf = (name: Route['name']): GateRoute =>
  name === 'table' ? 'table' : name === 'queue' ? 'queue' : name === 'profile' ? 'profile' : name === 'how' ? 'how' : 'home';

function OfflineBanner() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  if (online) return null;
  return (
    <div class="offline-banner" role="status">
      You're offline — gameplay needs a connection. The tutorial still works.
    </div>
  );
}

export function App() {
  const route = useStore(router.route);
  const update = useStore(updateStore);
  const gate = useStore(gateStore);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [googleExists, setGoogleExists] = useState(false);

  // Non-table routes publish their gate state here; Table publishes its own
  // phase (it owns the view).
  useEffect(() => {
    if (route.name !== 'table') gateStore.set({ route: gateRouteOf(route.name), phase: null });
  }, [route]);

  // A password-reset link opens in recovery mode → route to the reset screen.
  useEffect(() => tokens.onPasswordRecovery(() => router.navigate({ name: 'reset' })), []);

  // A Continue-with-Google return: success lands a session and the SDK fires a
  // single SIGNED_IN for BOTH the carry-over link and the fallback switch (the
  // linkIdentity OAuth return never emits USER_UPDATED). The already-exists
  // collision comes back as URL error params (like the recovery return). Gate
  // success on the redirect-armed pending marker so a first-visit anonymous
  // sign-in never banners, and read the marker's VALUE — 'link' vs 'switch' — to
  // choose the copy and the hygiene (the auth event can't tell them apart).
  useEffect(() => {
    if (googleReturnError(location.hash, location.search) !== null) {
      // Collision. Read the marker BEFORE consuming it: 'switch' means the
      // fallback sign-in ALSO collided — Google can't resolve this email (it's
      // tied to an email+password account), so DON'T re-prompt (that loops) —
      // give a terminal instruction. 'link' (or none) → offer the sign-in fallback.
      const pending = sessionStorage.getItem(GOOGLE_PENDING_KEY);
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      history.replaceState(null, '', location.pathname); // strip so a reload doesn't re-prompt
      if (pending === 'switch') {
        setGoogleNotice('That email already has an email & password account — sign in with those on the Sign in page.');
      } else {
        setGoogleExists(true);
      }
    }
    return tokens.onGoogleReturn(() => {
      const pending = sessionStorage.getItem(GOOGLE_PENDING_KEY);
      if (pending === null) return;
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      history.replaceState(null, '', location.pathname); // strip residual OAuth params so a refresh can't re-fire
      if (pending === 'switch') {
        // Fallback account switch — identity-swap hygiene (same as Profile.signIn):
        // the prior guest seat is not this account's; clear the reconnect pointer
        // and re-prompt the next fresh guest to save.
        clearSession();
        localStorage.removeItem(SAVE_PROMPT_KEY);
        setGoogleNotice('Signed in with Google.');
      } else {
        // Carry-over link ('link'): sub === playerId is preserved, so the seat and
        // record stay — do NOT clear the session; confirm the carry-over.
        setGoogleNotice('Signed in with Google — your record carried over.');
      }
    });
  }, []);

  // Auto-dismiss the sign-in confirmation so it never lingers (it's a static
  // banner, not the pulsing update pill).
  useEffect(() => {
    if (googleNotice === null) return;
    const t = window.setTimeout(() => setGoogleNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [googleNotice]);

  const doGoogleSignIn = async (): Promise<void> => {
    sessionStorage.setItem(GOOGLE_PENDING_KEY, 'switch'); // the fallback is a fresh redirect → a SWITCH
    const r = await tokens.continueWithGoogle.signInWithGoogle();
    if (!r.ok) {
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      setGoogleExists(false);
      setGoogleNotice(r.message ?? 'Could not continue with Google — try again.');
    }
  };

  // Boundary-gated update application (spec §7 / Global Constraint).
  useEffect(() => {
    if (!update.ready || update.applying || !canApplyUpdate(gate)) return;
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg !== undefined) maybeApplyUpdate(reg as unknown as RegistrationLike, gate);
    });
  }, [update, gate]);

  const screen = (() => {
    switch (route.name) {
      case 'table':
        return <Table code={route.code} api={api} tokens={tokens} createSocket={tableSocket} navigate={router.navigate} />;
      case 'queue':
        return <Queue format={route.format} createSocket={queueSocket} navigate={router.navigate} saveSession={saveSession} />;
      case 'profile':
        return <Profile api={api} tokens={tokens} navigate={router.navigate} />;
      case 'signin':
        return <SignIn tokens={tokens} navigate={router.navigate} />;
      case 'reset':
        return <ResetPassword tokens={tokens} navigate={router.navigate} />;
      case 'how':
        return <HowToPlay navigate={router.navigate} />;
      case 'home':
        return (
          <Home api={api} tokens={tokens} navigate={router.navigate} session={loadSession()} saveSession={saveSession} />
        );
    }
  })();

  return (
    <>
      <OfflineBanner />
      {update.ready && !update.applying && (
        <div class="update-pill" role="status">
          Update ready — applies after this game
        </div>
      )}
      {googleExists && (
        <div class="google-exists" role="alertdialog" aria-label="Google account already registered">
          <p>That Google account is already registered. Sign in to it? Your current guest games stay with the guest.</p>
          <button class="btn" data-testid="google-signin-existing" onClick={() => void doGoogleSignIn()}>
            Sign in with Google
          </button>
          <button
            class="btn ghost"
            onClick={() => {
              sessionStorage.removeItem(GOOGLE_PENDING_KEY); // declining must not leave a stale marker
              setGoogleExists(false);
            }}
          >
            Not now
          </button>
        </div>
      )}
      {googleNotice !== null && (
        <div class="google-notice" role="status" data-testid="google-notice">
          <span>{googleNotice}</span>
          <button class="btn ghost" data-testid="google-notice-dismiss" onClick={() => setGoogleNotice(null)}>
            Dismiss
          </button>
        </div>
      )}
      {screen}
    </>
  );
}
