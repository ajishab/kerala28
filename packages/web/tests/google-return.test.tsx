import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Injected across App's module-level `createTokenProvider(CONFIG)` singleton.
// `h.fire` is the handler App registers via onGoogleReturn — call it to simulate
// the SDK's single SIGNED_IN on the OAuth return (link AND switch both land here).
const h = vi.hoisted(() => ({ fire: null as null | (() => void) }));
vi.mock('../src/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/auth')>();
  return {
    ...actual,
    createTokenProvider: () => ({
      kind: 'supabase',
      getToken: async () => 'tok',
      onUnauthorized: async () => undefined,
      getHandle: async () => 'You',
      rename: async () => ({ ok: false }),
      upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
      signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: true }) },
      continueWithGoogle: { available: true, start: async () => ({ ok: true }), signInWithGoogle: async () => ({ ok: true }) },
      onGoogleReturn: (handler: () => void) => {
        h.fire = handler;
        return () => { h.fire = null; };
      },
      onPasswordRecovery: () => () => undefined,
      setNewPassword: async () => ({ ok: true }),
      signOut: async () => undefined,
    }),
  };
});
vi.mock('../src/screens/Table', () => ({ Table: () => <div />, TableView: () => <div /> }));

import { App } from '../src/app';
import { GOOGLE_PENDING_KEY } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import { SAVE_PROMPT_KEY } from '../src/components/MatchEnd';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.fire = null;
});
afterEach(() => {
  location.hash = '';
});

it('a "link" return banners carry-over and KEEPS the live seat (no hygiene)', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABCD', seat: 0 }));
  localStorage.setItem(SAVE_PROMPT_KEY, '1');
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'link');
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(await screen.findByText(/record carried over/)).toBeTruthy();
  expect(localStorage.getItem(SESSION_KEY)).not.toBeNull(); // seat preserved (sub === playerId)
  expect(sessionStorage.getItem(GOOGLE_PENDING_KEY)).toBeNull(); // marker consumed
  // the confirmation is a static, dismissible banner (not the pulsing pill) and clears on tap
  act(() => screen.getByTestId('google-notice-dismiss').click());
  expect(screen.queryByTestId('google-notice')).toBeNull();
});

it('a "switch" return banners a plain sign-in and RUNS identity-swap hygiene', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABCD', seat: 0 }));
  localStorage.setItem(SAVE_PROMPT_KEY, '1');
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'switch');
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(await screen.findByText('Signed in with Google.')).toBeTruthy();
  expect(localStorage.getItem(SESSION_KEY)).toBeNull(); // prior seat cleared
  expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBeNull();
});

it('a collision return consumes the stale "link" marker so a later SIGNED_IN never spuriously banners carry-over', async () => {
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'link'); // armed by the tap, but the link collided
  location.hash = '#error=invalid_request&error_code=email_exists&error_description=x';
  render(<App />);
  // the already-registered prompt shows, and the stale marker is gone
  expect(await screen.findByText(/already registered/)).toBeTruthy();
  expect(sessionStorage.getItem(GOOGLE_PENDING_KEY)).toBeNull();
  // a subsequent SIGNED_IN (e.g. a refresh) must NOT claim the record carried over
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(screen.queryByText(/carried over/)).toBeNull();
});

it('a "switch" collision (the fallback sign-in ALSO failed) shows a terminal message, not the looping prompt', async () => {
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'switch'); // the fallback "Sign in with Google" was armed
  location.hash = '#error=invalid_request&error_code=email_exists&error_description=x';
  render(<App />);
  expect(await screen.findByText(/email & password account/)).toBeTruthy(); // terminal guidance
  expect(screen.queryByText(/already registered/)).toBeNull(); // NOT the prompt again → no loop
  expect(sessionStorage.getItem(GOOGLE_PENDING_KEY)).toBeNull();
});

it('no pending marker → a bare SIGNED_IN never banners (first-visit anonymous sign-in)', async () => {
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(screen.queryByText(/Signed in with Google/)).toBeNull();
});
