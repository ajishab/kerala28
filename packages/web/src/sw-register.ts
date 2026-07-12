import { createStore, type Store } from './store';
import { canApplyUpdate, type UpdateGateState } from './sw-pure';

/** Registration shell around the pure gate. The app (app.tsx) subscribes to
 *  updateStore + gateStore and calls maybeApplyUpdate at boundaries; Table
 *  publishes its phase into gateStore. */

export interface UpdateState {
  ready: boolean;
  applying: boolean;
}

export const updateStore: Store<UpdateState> = createStore<UpdateState>({ ready: false, applying: false });
export const gateStore: Store<UpdateGateState> = createStore<UpdateGateState>({ route: 'home', phase: null });

export interface WaitingWorkerLike {
  postMessage(msg: unknown): void;
}

export interface RegistrationLike {
  waiting: WaitingWorkerLike | null;
  installing: (WaitingWorkerLike & { state: string; addEventListener(t: 'statechange', fn: () => void): void }) | null;
  addEventListener(t: 'updatefound', fn: () => void): void;
}

export function watchRegistration(reg: RegistrationLike, store: Store<UpdateState> = updateStore): void {
  if (reg.waiting !== null) store.update((s) => ({ ...s, ready: true }));
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w === null) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed') store.update((s) => ({ ...s, ready: true }));
    });
  });
}

/** Apply a ready update iff the boundary gate is open. Returns whether the
 *  skip-waiting message was posted; the controllerchange listener (below)
 *  performs the actual reload once the new worker takes control. */
export function maybeApplyUpdate(
  reg: { waiting: WaitingWorkerLike | null },
  gate: UpdateGateState,
  store: Store<UpdateState> = updateStore,
): boolean {
  const s = store.get();
  if (!s.ready || s.applying || !canApplyUpdate(gate)) return false;
  if (reg.waiting === null) return false;
  store.set({ ready: true, applying: true });
  reg.waiting.postMessage({ type: 'K28_SKIP_WAITING' });
  return true;
}

/** Protocol skew (ServerMsg.v !== compiled PROTOCOL_VERSION) shares the same
 *  gate: hard-refresh at the next game boundary, never mid-hand. */
export function maybeReloadForSkew(skew: boolean, gate: UpdateGateState, reload: () => void = () => location.reload()): boolean {
  if (!skew || !canApplyUpdate(gate)) return false;
  reload();
  return true;
}

export function registerSw(): void {
  if (!import.meta.env.PROD) return; // dev serves unstamped sw.ts — never register it
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .register('/sw.js', { type: 'module' })
    .then((reg) => watchRegistration(reg as unknown as RegistrationLike))
    .catch(() => undefined); // PWA is progressive — registration failure is non-fatal
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateStore.get().applying) location.reload();
  });
}
