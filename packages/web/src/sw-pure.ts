/** Pure request-routing + update-gating logic (G9). No side effects — plain
 *  vitest truth tables. Consumed by the page-side code (sw-register, app,
 *  Table) and by the routing-contract tests. NOTE: src/sw.ts deliberately does
 *  NOT import from here — it carries an inlined, identical copy of
 *  classifyRequest so the built dist/sw.js stays import-free (see the sw.ts
 *  header). If you change classifyRequest, change both copies. */

export type FetchClass = 'shell' | 'asset' | 'network';

/** shell   → network-first with cache fallback (the app boots offline)
 *  asset   → cache-first (content-hashed /assets/* are immutable)
 *  network → never intercept: /api/*, /sw.js, cross-origin, unparseable. */
export function classifyRequest(url: string, origin: string): FetchClass {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'network';
  }
  if (u.origin !== origin) return 'network';
  if (u.pathname.startsWith('/api/')) return 'network';
  if (u.pathname === '/sw.js') return 'network';
  if (u.pathname.startsWith('/assets/')) return 'asset';
  return 'shell';
}

export type GateRoute = 'home' | 'how' | 'profile' | 'queue' | 'table';

export interface UpdateGateState {
  route: GateRoute;
  /** Current table phase; null when no live game view (pre-game/waiting). */
  phase: 'bidding' | 'trump_selection' | 'second_bid' | 'playing' | 'match_complete' | null;
}

/** Updates (and protocol-skew reloads) apply ONLY at game boundaries —
 *  never mid-hand, never mid-queue (spec §7). */
export function canApplyUpdate(s: UpdateGateState): boolean {
  if (s.route === 'queue') return false;
  if (s.route !== 'table') return true;
  return s.phase === null || s.phase === 'match_complete';
}
