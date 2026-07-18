import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SESSION_KEY, saveSession } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { mkSeats, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

// Minimal fakes: an Api whose resignTable resolves ok, a socket that feeds a
// live view via onMessage so the tools row (and leave-game) renders. Reuses
// the message fixtures/helpers other Table tests use (see
// tests/interactions.test.tsx and tests/table-render.test.tsx).

beforeEach(() => {
  localStorage.clear();
});

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

const stubTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  rename: async () => ({ ok: false }),
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
  signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: false }) },
  continueWithGoogle: {
    available: false,
    start: async () => ({ ok: false }),
    signInWithGoogle: async () => ({ ok: false }),
  },
  onGoogleReturn: () => () => undefined,
  onPasswordRecovery: () => () => undefined,
  setNewPassword: async () => ({ ok: false }),
  signOut: async () => undefined,
};

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
    ...over,
  };
}

async function mountTable(api: Api, navigate: (r: unknown) => void, sock = fakeSock()) {
  saveSession({ tableId: 'ABC234', seat: 0 }); // already seated → no join gate, socket connects
  render(
    <Table
      code="ABC234"
      api={api}
      tokens={stubTokens}
      createSocket={() => sock}
      navigate={navigate}
      isOnline={() => true}
    />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

describe('leave a game', () => {
  it('mid-game: leave-game opens a confirm; confirming resigns, clears the session, navigates home', async () => {
    const resignTable = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, resigned: true } }));
    const navigate = vi.fn();
    const sock = await mountTable(stubApi({ resignTable }), navigate);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal, mkSeats()), 1);
    });
    act(() => screen.getByTestId('leave-game').click());
    expect(screen.getByTestId('leave-confirm')).toBeTruthy();
    act(() => screen.getByTestId('leave-confirm-yes').click());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'home' }));
    expect(resignTable).toHaveBeenCalledWith('ABC234');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('confirm can be dismissed: Keep playing closes the dialog and nothing is sent', async () => {
    const resignTable = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, resigned: true } }));
    const navigate = vi.fn();
    const sock = await mountTable(stubApi({ resignTable }), navigate);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal, mkSeats()), 1);
    });
    act(() => screen.getByTestId('leave-game').click());
    expect(screen.getByTestId('leave-confirm')).toBeTruthy();
    act(() => screen.getByText('Keep playing').click());
    expect(screen.queryByTestId('leave-confirm')).toBeNull();
    expect(resignTable).not.toHaveBeenCalled();
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(navigate).not.toHaveBeenCalledWith({ name: 'home' });
  });

  it('a failed resign (rate_limited) shows error copy and does NOT clear the session or navigate', async () => {
    const resignTable = vi.fn(async () => ({ ok: false as const, error: 'rate_limited' as const }));
    const navigate = vi.fn();
    const sock = await mountTable(stubApi({ resignTable }), navigate);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal, mkSeats()), 1);
    });
    act(() => screen.getByTestId('leave-game').click());
    act(() => screen.getByTestId('leave-confirm-yes').click());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Slow down/));
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(navigate).not.toHaveBeenCalledWith({ name: 'home' });
  });

  it('pre-start: WaitingPanel Leave resigns (vacate) and clears the session — no confirm', async () => {
    const resignTable = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, resigned: false } }));
    const navigate = vi.fn();
    const sock = await mountTable(stubApi({ resignTable }), navigate);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!({ type: 'seats', v: 1, seats: mkSeats() }, 1); // seats only — view stays null
    });
    expect(screen.getByTestId('table-code')).toBeTruthy(); // WaitingPanel rendered, not the live table
    expect(screen.queryByTestId('leave-confirm')).toBeNull(); // no confirm for a pre-start leave
    act(() => screen.getByText('Leave').click());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'home' }));
    expect(resignTable).toHaveBeenCalledWith('ABC234');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
