import type { Route } from '../router';

export interface HowToPlayProps {
  navigate(r: Route): void;
}

export function HowToPlay({ navigate }: HowToPlayProps) {
  return (
    <main class="screen how-screen">
      <h1>How to play</h1>
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
    </main>
  );
}
