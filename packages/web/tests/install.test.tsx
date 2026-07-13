import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../src/auth';
import {
  dismissInstall,
  initInstall,
  installStore,
  INSTALL_KEY,
  type BeforeInstallPromptEvent,
  type InstallEnv,
} from '../src/install';
import { InstallButton } from '../src/components/InstallButton';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function fakeEnv(over: Partial<{ ua: string; standalone: boolean; touch: number; platform: string }> = {}) {
  const listeners = new Map<string, (e: Event) => void>();
  const env: InstallEnv = {
    addEventListener: (type, fn) => void listeners.set(type, fn),
    matchMedia: () => ({ matches: over.standalone ?? false }),
    navigator: {
      userAgent: over.ua ?? 'Mozilla/5.0 (Linux; Android 14) Chrome/125',
      platform: over.platform ?? 'Linux armv8l',
      maxTouchPoints: over.touch ?? 1,
    },
  };
  return { env, listeners };
}

beforeEach(() => installStore.set({ kind: 'hidden' }));

describe('initInstall — affordance detection', () => {
  it('captures beforeinstallprompt (preventDefault + stash) on Chromium', () => {
    const { env, listeners } = fakeEnv();
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('hidden'); // nothing until the event
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    const prevent = vi.spyOn(e, 'preventDefault');
    listeners.get('beforeinstallprompt')!(e);
    expect(prevent).toHaveBeenCalled();
    expect(installStore.get()).toEqual({ kind: 'native', prompt: e });
  });

  it('detects iOS Safari (no install API) via platform heuristics', () => {
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('ios');
  });

  it('iPadOS masquerading as Mac still counts as iOS (MacIntel + touch)', () => {
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605', platform: 'MacIntel', touch: 5 });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('ios');
  });

  it('hidden when already standalone, and goes hidden on appinstalled', () => {
    const { env } = fakeEnv({ standalone: true });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('hidden');

    const { env: env2, listeners } = fakeEnv();
    initInstall(env2, memStorage());
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    listeners.get('beforeinstallprompt')!(e);
    expect(installStore.get().kind).toBe('native');
    listeners.get('appinstalled')!(new Event('appinstalled'));
    expect(installStore.get().kind).toBe('hidden');
  });

  it('a persisted dismissal keeps it hidden (k28.install.v1)', () => {
    const storage = memStorage();
    storage.setItem(INSTALL_KEY, '1');
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (iPhone) Safari/604.1' });
    initInstall(env, storage);
    expect(installStore.get().kind).toBe('hidden');
  });
});

describe('InstallButton', () => {
  it('native: Install calls the stashed prompt(); Not now persists the dismissal', () => {
    const storage = memStorage();
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    installStore.set({ kind: 'native', prompt: e });
    render(<InstallButton storage={storage} />);
    act(() => screen.getByTestId('install-btn').click());
    expect(e.prompt).toHaveBeenCalled();
    act(() => screen.getByTestId('install-dismiss').click());
    expect(storage.getItem(INSTALL_KEY)).toBe('1');
    expect(screen.queryByTestId('install-row')).toBeNull();
  });

  it('ios: toggles the Share -> Add to Home Screen instruction sheet', () => {
    installStore.set({ kind: 'ios' });
    render(<InstallButton storage={memStorage()} />);
    expect(screen.queryByTestId('install-ios-help')).toBeNull();
    act(() => screen.getByTestId('install-ios').click());
    expect(screen.getByTestId('install-ios-help').textContent).toContain('Add to Home Screen');
  });

  it('hidden: renders nothing', () => {
    installStore.set({ kind: 'hidden' });
    const { container } = render(<InstallButton storage={memStorage()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('dismissInstall', () => {
  it('persists and hides', () => {
    const storage = memStorage();
    installStore.set({ kind: 'ios' });
    dismissInstall(storage);
    expect(storage.getItem(INSTALL_KEY)).toBe('1');
    expect(installStore.get().kind).toBe('hidden');
  });
});
