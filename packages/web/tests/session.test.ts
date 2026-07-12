import { describe, expect, it } from 'vitest';
import { clearSession, loadSession, saveSession, SESSION_KEY } from '../src/session';
import type { StorageLike } from '../src/auth';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

describe('session persistence (k28.session.v1)', () => {
  it('round-trips {tableId, seat}', () => {
    const st = memStorage();
    saveSession({ tableId: 'KJ8M2P', seat: 2 }, st);
    expect(loadSession(st)).toEqual({ tableId: 'KJ8M2P', seat: 2 });
    clearSession(st);
    expect(loadSession(st)).toBeNull();
  });

  it('rejects and clears corrupt or out-of-range records', () => {
    const st = memStorage();
    st.setItem(SESSION_KEY, '{broken');
    expect(loadSession(st)).toBeNull();
    expect(st.getItem(SESSION_KEY)).toBeNull(); // self-healed
    st.setItem(SESSION_KEY, JSON.stringify({ tableId: 'X', seat: 7 }));
    expect(loadSession(st)).toBeNull();
    st.setItem(SESSION_KEY, JSON.stringify({ tableId: '', seat: 0 }));
    expect(loadSession(st)).toBeNull();
  });
});
