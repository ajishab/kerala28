import { render, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { gateStore, updateStore } from '../src/sw-register';
import { mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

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

const tokens: TokenProvider = {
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

function stubApi(): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEXT77', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p', handle: 'You', isAnonymous: true, records: [], ratings: [] },
    })),
  };
}

async function mountTable(sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 })); // pre-seated → no join call
  render(
    <Table code="ABC234" api={stubApi()} tokens={tokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

beforeEach(() => {
  localStorage.clear();
  gateStore.set({ route: 'home', phase: null });
  updateStore.set({ ready: false, applying: false });
});

describe('the REAL Table publishes its phase into the update gate (integration)', () => {
  it('mounting a table publishes route table / phase null (pre-game — gate open)', async () => {
    await mountTable();
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'table', phase: null }));
  });

  it('server snapshots drive the phase: mid-hand closes the gate, match_complete reopens it', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'playing' }); // an update must NOT apply now
    act(() => {
      sock.onMessage!(stateMsg(mkView({ phase: 'match_complete', winner: 0, scores: [1, 0], target: 1 })), 1);
    });
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'match_complete' }); // boundary — gate open
  });
});
