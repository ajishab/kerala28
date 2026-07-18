import { createStore, type Store } from './store';

/** Hash router. #/t/:code doubles as the shareable invite link (G6). */

export type Route =
  | { name: 'home' }
  | { name: 'table'; code: string }
  | { name: 'queue'; format: 3 | 6 }
  | { name: 'profile' }
  | { name: 'signin' }
  | { name: 'reset' }
  | { name: 'how' };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#/, '').split('/').filter((p) => p.length > 0);
  const head = parts[0];
  const second = parts[1];
  if (head === 't' && typeof second === 'string' && second.length > 0) return { name: 'table', code: second };
  if (head === 'queue' && (second === '3' || second === '6')) return { name: 'queue', format: Number(second) as 3 | 6 };
  if (head === 'profile') return { name: 'profile' };
  if (head === 'signin') return { name: 'signin' };
  if (head === 'reset') return { name: 'reset' };
  if (head === 'how') return { name: 'how' };
  return { name: 'home' };
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'home':
      return '#/';
    case 'table':
      return `#/t/${r.code}`;
    case 'queue':
      return `#/queue/${r.format}`;
    case 'profile':
      return '#/profile';
    case 'signin':
      return '#/signin';
    case 'reset':
      return '#/reset';
    case 'how':
      return '#/how';
  }
}

export interface WindowLike {
  location: { hash: string };
  addEventListener(type: 'hashchange', fn: () => void): void;
}

export function createRouter(win: WindowLike = window): { route: Store<Route>; navigate(r: Route): void } {
  const route = createStore<Route>(parseHash(win.location.hash));
  win.addEventListener('hashchange', () => route.set(parseHash(win.location.hash)));
  return {
    route,
    navigate(r: Route) {
      win.location.hash = routeHash(r);
      route.set(r); // hashchange fires async; update synchronously for the UI
    },
  };
}
