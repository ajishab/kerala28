import type { Seat } from '@kerala28/engine';
import type { StorageLike } from './auth';

/** G2: persist the live seat so reload / app-kill / join-by-link can reclaim
 *  it ("reclaim your seat at any time"). localStorage, NOT sessionStorage —
 *  a killed PWA relaunch must still find it. */

export const SESSION_KEY = 'k28.session.v1';

export interface Session {
  tableId: string;
  seat: Seat;
}

const isSeat = (x: unknown): x is Seat => x === 0 || x === 1 || x === 2 || x === 3;

export function loadSession(storage: StorageLike = localStorage): Session | null {
  const raw = storage.getItem(SESSION_KEY);
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as Partial<Session>;
    if (typeof p.tableId === 'string' && p.tableId.length > 0 && isSeat(p.seat)) {
      return { tableId: p.tableId, seat: p.seat };
    }
  } catch {
    // corrupt — clear below
  }
  storage.removeItem(SESSION_KEY);
  return null;
}

export function saveSession(s: Session, storage: StorageLike = localStorage): void {
  storage.setItem(SESSION_KEY, JSON.stringify(s));
}

export function clearSession(storage: StorageLike = localStorage): void {
  storage.removeItem(SESSION_KEY);
}
