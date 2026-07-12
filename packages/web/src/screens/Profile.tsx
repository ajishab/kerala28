import type { Api } from '../api';
import type { TokenProvider } from '../auth';
import type { Route } from '../router';

export interface ProfileProps {
  api: Api;
  tokens: TokenProvider;
  navigate(r: Route): void;
}

export function Profile({ navigate }: ProfileProps) {
  return (
    <main class="screen profile">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
      <h1>Profile</h1>
    </main>
  );
}
