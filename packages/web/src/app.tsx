import { createApi } from './api';
import { createTokenProvider } from './auth';
import { CONFIG, wsUrl } from './config';
import { createRouter } from './router';
import { loadSession, saveSession } from './session';
import { createGameSocket, type GameSocket, type SocketDeps, type WebSocketLike } from './socket';
import { useStore } from './store';
import { Home } from './screens/Home';
import { HowToPlay } from './screens/HowToPlay';
import { Profile } from './screens/Profile';
import { Queue } from './screens/Queue';
import { Table } from './screens/Table';

const tokens = createTokenProvider(CONFIG);
const api = createApi(CONFIG, tokens);
const router = createRouter();

const socketDeps: SocketDeps = {
  // Native onopen/onclose handler property types are declaration-incompatible
  // with the minimal WebSocketLike (they carry `this`/event params) even
  // though every handler we assign is compatible — hence the cast.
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

export function App() {
  const route = useStore(router.route);
  switch (route.name) {
    case 'table':
      return <Table code={route.code} api={api} tokens={tokens} createSocket={tableSocket} navigate={router.navigate} />;
    case 'queue':
      return <Queue format={route.format} createSocket={queueSocket} navigate={router.navigate} saveSession={saveSession} />;
    case 'profile':
      return <Profile api={api} tokens={tokens} navigate={router.navigate} />;
    case 'how':
      return <HowToPlay navigate={router.navigate} />;
    case 'home':
      return <Home api={api} navigate={router.navigate} session={loadSession()} saveSession={saveSession} />;
  }
}
