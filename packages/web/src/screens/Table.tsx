import type { Api } from '../api';
import type { TokenProvider } from '../auth';
import type { Route } from '../router';
import type { GameSocket } from '../socket';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
}

export function Table({ code, navigate }: TableProps) {
  return (
    <main class="screen">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Leave
      </button>
      <h1>Table {code}</h1>
      <p role="status">Connecting…</p>
    </main>
  );
}
