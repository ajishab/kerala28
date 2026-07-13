import type { StorageLike } from './auth';
import { createStore, type Store } from './store';

/** Add-to-Home-Screen affordance. beforeinstallprompt must be captured at app
 *  boot (it can fire before any component mounts) — main.tsx calls
 *  initInstall() once. Dismissal persists under k28.install.v1 (the
 *  k28.saveprompt.v1 dismiss-once pattern). Hidden entirely when the app
 *  already runs standalone. */

export const INSTALL_KEY = 'k28.install.v1';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

export type InstallAffordance =
  | { kind: 'hidden' }
  | { kind: 'native'; prompt: BeforeInstallPromptEvent }
  | { kind: 'ios' };

export const installStore: Store<InstallAffordance> = createStore<InstallAffordance>({ kind: 'hidden' });

/** Structural slice of window so tests inject fakes. */
export interface InstallEnv {
  addEventListener(type: string, fn: (e: Event) => void): void;
  matchMedia(query: string): { matches: boolean };
  navigator: { userAgent: string; platform?: string; maxTouchPoints?: number; standalone?: boolean };
}

export function isStandalone(env: InstallEnv): boolean {
  return env.matchMedia('(display-mode: standalone)').matches || env.navigator.standalone === true;
}

/** iPhone/iPad/iPod UA, or iPadOS masquerading as MacIntel with touch. */
export function isIos(env: InstallEnv): boolean {
  const n = env.navigator;
  return /iphone|ipad|ipod/i.test(n.userAgent) || (n.platform === 'MacIntel' && (n.maxTouchPoints ?? 0) > 1);
}

export function initInstall(env: InstallEnv = window, storage: StorageLike = localStorage): void {
  if (storage.getItem(INSTALL_KEY) !== null || isStandalone(env)) {
    installStore.set({ kind: 'hidden' });
    return;
  }
  if (isIos(env)) installStore.set({ kind: 'ios' });
  env.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we place the affordance; the browser bar does not
    installStore.set({ kind: 'native', prompt: e as BeforeInstallPromptEvent });
  });
  env.addEventListener('appinstalled', () => installStore.set({ kind: 'hidden' }));
}

export function dismissInstall(storage: StorageLike = localStorage): void {
  storage.setItem(INSTALL_KEY, '1');
  installStore.set({ kind: 'hidden' });
}
