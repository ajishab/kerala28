import { useEffect, useState } from 'preact/hooks';
import { createApi } from './api';
import { createTokenProvider } from './auth';
import { CONFIG, wsUrl } from './config';
import { createRouter, type Route } from './router';
import { loadSession, saveSession } from './session';
import { createGameSocket, type GameSocket, type SocketDeps, type WebSocketLike } from './socket';
import { useStore } from './store';
import { canApplyUpdate, type GateRoute } from './sw-pure';
import { gateStore, maybeApplyUpdate, updateStore, type RegistrationLike } from './sw-register';
import { Home } from './screens/Home';
import { HowToPlay } from './screens/HowToPlay';
import { Profile } from './screens/Profile';
import { Queue } from './screens/Queue';
import { ResetPassword } from './screens/ResetPassword';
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

  // Non-table routes publish their gate state here; Table publishes its own
  // phase (it owns the view).
  useEffect(() => {
    if (route.name !== 'table') gateStore.set({ route: gateRouteOf(route.name), phase: null });
  }, [route]);

  // A password-reset link opens in recovery mode → route to the reset screen.
  useEffect(() => tokens.onPasswordRecovery(() => router.navigate({ name: 'reset' })), []);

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
      {screen}
    </>
  );
}
