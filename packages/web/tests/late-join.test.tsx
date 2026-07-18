import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { mkSeats, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [], onMessage: null, onStatus: null, epoch: 1,
    connect: vi.fn(), send(raw: string) { this.sent.push(raw); return true; },
    close: vi.fn(), reconnectNow: vi.fn(),
  };
}

const stubTokens: TokenProvider = {
  kind: 'guest', getToken: async () => 'tok', onUnauthorized: async () => undefined,
  getHandle: async () => 'You', rename: async () => ({ ok: false }),
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
  signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: false }) },
  continueWithGoogle: { available: false, start: async () => ({ ok: false }), signInWithGoogle: async () => ({ ok: false }) },
  onGoogleReturn: () => () => undefined,
  onPasswordRecovery: () => () => undefined, setNewPassword: async () => ({ ok: false }), signOut: async () => undefined,
};

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 1 as const } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
    ...over,
  };
}

function mount(api: Api, sock = fakeSock()) {
  render(<Table code="ABC234" api={api} tokens={stubTokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />);
  return sock;
}

describe('late-join: the join-gate takeover picker', () => {
  it('a takeover-available join shows a seat picker; tapping a seat takes it, saves the session, connects', async () => {
    const joinTable = vi.fn(async () => ({
      ok: true as const,
      value: { kind: 'takeover' as const, tableId: 'ABC234', seats: [{ seat: 1 as const, handle: 'Thankachen' }, { seat: 2 as const, handle: 'Kuriakose' }] },
    }));
    const takeover = vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 1 as const } }));
    const sock = fakeSock();
    mount(stubApi({ joinTable, takeover }), sock);
    // the deep-link gate: tap "Join game" → join() discovers takeover-available
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => expect(screen.getByTestId('takeover-picker')).toBeTruthy());
    expect(screen.getByTestId('take-seat-1').textContent).toContain('Thankachen');
    expect(screen.getByTestId('take-seat-2')).toBeTruthy();
    // no socket yet (still gated)
    expect(sock.connect).not.toHaveBeenCalled();
    act(() => screen.getByTestId('take-seat-1').click());
    await waitFor(() => expect(takeover).toHaveBeenCalledWith('ABC234', 1));
    // session saved for the taken seat, socket connects (hand already dealt server-side)
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(localStorage.getItem(SESSION_KEY)).toContain('"seat":1');
  });

  it('losing the seat race surfaces seat_taken and refreshes the picker', async () => {
    let joinCalls = 0;
    const joinTable = vi.fn(async () => {
      joinCalls++;
      return {
        ok: true as const,
        value: { kind: 'takeover' as const, tableId: 'ABC234', seats: joinCalls === 1
          ? [{ seat: 1 as const, handle: 'Thankachen' }, { seat: 2 as const, handle: 'Kuriakose' }]
          : [{ seat: 2 as const, handle: 'Kuriakose' }] }, // seat 1 gone on the refresh
      };
    });
    const takeover = vi.fn(async () => ({ ok: false as const, error: 'seat_taken' as const }));
    mount(stubApi({ joinTable, takeover }));
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => screen.getByTestId('take-seat-1'));
    act(() => screen.getByTestId('take-seat-1').click());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/took that seat|pick another/i));
    // list refreshed: seat 1 is gone, seat 2 remains
    await waitFor(() => expect(screen.queryByTestId('take-seat-1')).toBeNull());
    expect(screen.getByTestId('take-seat-2')).toBeTruthy();
  });
});

describe('R-notify: a takeover notice renders a transient banner to a seated peer', () => {
  it('a notice frame shows a "took over" toast', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
    const sock = mount(stubApi());
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal, mkSeats()), 1);
      sock.onMessage!({ type: 'notice', v: 1, seat: 1, handle: 'Latecomer', prevHandle: 'Thankachen' }, 1);
    });
    await waitFor(() => expect(screen.getByText(/Latecomer took over Thankachen/)).toBeTruthy());
  });
});
