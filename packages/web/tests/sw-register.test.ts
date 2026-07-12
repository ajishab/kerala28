import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/store';
import {
  maybeApplyUpdate,
  maybeReloadForSkew,
  watchRegistration,
  type RegistrationLike,
  type UpdateState,
} from '../src/sw-register';

function freshStore() {
  return createStore<UpdateState>({ ready: false, applying: false });
}

function fakeReg(withWaiting = false) {
  const listeners: Record<string, () => void> = {};
  const waiting = { postMessage: vi.fn() };
  const installing = {
    state: 'installing',
    postMessage: vi.fn(),
    listeners: {} as Record<string, () => void>,
    addEventListener(t: 'statechange', fn: () => void) {
      this.listeners[t] = fn;
    },
  };
  const reg: RegistrationLike & { fire(t: string): void; waitingRef: typeof waiting; installingRef: typeof installing } = {
    waiting: withWaiting ? waiting : null,
    installing,
    addEventListener: (t, fn) => {
      listeners[t] = fn;
    },
    fire: (t) => listeners[t]?.(),
    waitingRef: waiting,
    installingRef: installing,
  };
  return reg;
}

describe('watchRegistration', () => {
  it('an already-waiting worker flips ready immediately', () => {
    const store = freshStore();
    watchRegistration(fakeReg(true), store);
    expect(store.get().ready).toBe(true);
  });

  it('updatefound → statechange installed flips ready', () => {
    const store = freshStore();
    const reg = fakeReg(false);
    watchRegistration(reg, store);
    expect(store.get().ready).toBe(false);
    reg.fire('updatefound');
    reg.installingRef.state = 'installed';
    reg.installingRef.listeners['statechange']!();
    expect(store.get().ready).toBe(true);
  });
});

describe('maybeApplyUpdate — the boundary gate', () => {
  it('posts K28_SKIP_WAITING and flags applying only when ready AND the gate is open', () => {
    const store = freshStore();
    const reg = fakeReg(true);
    // not ready yet
    expect(maybeApplyUpdate(reg, { route: 'home', phase: null }, store)).toBe(false);
    store.set({ ready: true, applying: false });
    // ready but mid-hand → blocked
    expect(maybeApplyUpdate(reg, { route: 'table', phase: 'playing' }, store)).toBe(false);
    expect(reg.waitingRef.postMessage).not.toHaveBeenCalled();
    // ready at a boundary → applied
    expect(maybeApplyUpdate(reg, { route: 'table', phase: 'match_complete' }, store)).toBe(true);
    expect(reg.waitingRef.postMessage).toHaveBeenCalledWith({ type: 'K28_SKIP_WAITING' });
    expect(store.get().applying).toBe(true);
    // idempotent: applying blocks a second post
    expect(maybeApplyUpdate(reg, { route: 'home', phase: null }, store)).toBe(false);
  });
});

describe('maybeReloadForSkew — protocol skew shares the gate', () => {
  it('reloads only at a boundary', () => {
    const reload = vi.fn();
    expect(maybeReloadForSkew(true, { route: 'table', phase: 'playing' }, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(maybeReloadForSkew(true, { route: 'table', phase: 'match_complete' }, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(maybeReloadForSkew(false, { route: 'home', phase: null }, reload)).toBe(false);
  });
});
