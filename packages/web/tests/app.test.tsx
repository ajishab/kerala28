import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app';
import { gateStore, updateStore } from '../src/sw-register';

// The real Table controller joins tables and opens sockets on mount; these
// tests are about App's OWN gate wiring, so stub the screen. The real
// <Table/>'s gate publishing is covered by tests/update-gate.test.tsx.
// TableView is also stubbed here (Task 12): the '#/how' route renders
// HowToPlay, which imports TableView from this same module to replay the
// tutorial through the real table UI — that behavior is covered by
// tests/how-to-play.test.tsx against the unmocked module.
vi.mock('../src/screens/Table', () => ({
  Table: () => <div data-testid="table-stub" />,
  TableView: () => <div data-testid="tableview-stub" />,
}));

const goto = (hash: string): void => {
  act(() => {
    location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  });
};

beforeEach(() => {
  localStorage.clear();
  gateStore.set({ route: 'home', phase: null });
  updateStore.set({ ready: false, applying: false });
});

afterEach(async () => {
  goto('');
  // jsdom schedules its OWN native 'hashchange' dispatch asynchronously
  // (SessionHistory queues it via setTimeout(0), separate from goto()'s
  // synchronous manual dispatch above). Left undrained, that stray timer
  // fires during a LATER test's own `await`, resetting the shared router
  // singleton's route mid-assertion. Flush it here so it can't leak across
  // tests (deviation from the plan's verbatim afterEach — see task report).
  await new Promise((resolve) => setTimeout(resolve, 0));
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

it('renders the Kerala28 shell', () => {
  render(<App />);
  expect(screen.getByAltText('Kerala28')).toBeTruthy();
});

describe('App publishes the update gate (integration — real router, real gateStore)', () => {
  it('mounting on a non-table route publishes it with phase null, and hash navigation tracks', async () => {
    render(<App />);
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'home', phase: null }));
    goto('#/how');
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'how', phase: null }));
  });

  it('table routes NEVER clobber the gate — the Table screen owns its phase', async () => {
    render(<App />);
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'home', phase: null }));
    // Sentinel simulating what a mounted mid-hand Table publishes; App's route
    // effect must leave it alone when navigating to a table route.
    act(() => gateStore.set({ route: 'table', phase: 'playing' }));
    goto('#/t/ABC234');
    await waitFor(() => expect(screen.getByTestId('table-stub')).toBeTruthy());
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'playing' }); // App did NOT reset it
  });
});

describe('App applies a ready update through the real registration chain', () => {
  function stubServiceWorker() {
    const postMessage = vi.fn();
    const registration = { waiting: { postMessage } };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: vi.fn(async () => registration), addEventListener: vi.fn() },
    });
    return { postMessage };
  }

  it('posts K28_SKIP_WAITING only at a boundary, never mid-hand', async () => {
    const { postMessage } = stubServiceWorker();
    render(<App />);
    // Mid-hand: the update becomes ready while the gate is closed → nothing posted.
    act(() => gateStore.set({ route: 'table', phase: 'playing' }));
    act(() => updateStore.set({ ready: true, applying: false }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0)); // flush any (wrong) async chain
    expect(postMessage).not.toHaveBeenCalled();
    // Boundary: match_complete opens the gate → the real effect runs
    // getRegistration → maybeApplyUpdate → skip-waiting post.
    act(() => gateStore.set({ route: 'table', phase: 'match_complete' }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'K28_SKIP_WAITING' }));
    expect(updateStore.get().applying).toBe(true);
  });
});
