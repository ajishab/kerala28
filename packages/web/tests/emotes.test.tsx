import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { EMOTE_COOLDOWN_MS, EMOTE_GLYPH, EmotePicker } from '../src/components/EmotePicker';
import { EMOTE_MS } from '../src/components/SeatBadge';
import { EMOTE_KINDS } from '../src/protocol';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { initialTableState, MAX_EMOTES, reduceTable } from '../src/tableStore';
import { playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('EmotePicker', () => {
  it('renders exactly the six fixed kinds and no free-form input', () => {
    const { container } = render(<EmotePicker onEmote={() => true} />);
    expect(container.querySelectorAll('button')).toHaveLength(6);
    for (const kind of EMOTE_KINDS) {
      expect(screen.getByTestId(`emote-${kind}`).textContent).toBe(EMOTE_GLYPH[kind]);
    }
    expect(container.querySelector('input, textarea, [contenteditable]')).toBeNull();
  });

  it('sends the kind, then disables all six for the cooldown window', () => {
    vi.useFakeTimers();
    const onEmote = vi.fn(() => true);
    render(<EmotePicker onEmote={onEmote} />);
    act(() => screen.getByTestId('emote-clap').click());
    expect(onEmote).toHaveBeenCalledWith('clap');
    for (const kind of EMOTE_KINDS) {
      expect((screen.getByTestId(`emote-${kind}`) as HTMLButtonElement).disabled).toBe(true);
    }
    act(() => screen.getByTestId('emote-laugh').click());
    expect(onEmote).toHaveBeenCalledTimes(1); // dropped locally while cooling
    act(() => {
      vi.advanceTimersByTime(EMOTE_COOLDOWN_MS + 50);
    });
    expect((screen.getByTestId('emote-laugh') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not start the cooldown when the send fails (socket not open)', () => {
    render(<EmotePicker onEmote={() => false} />);
    act(() => screen.getByTestId('emote-wow').click());
    expect((screen.getByTestId('emote-wow') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('emote frames in the table reducer', () => {
  const opened = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  const withView = reduceTable(opened, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView(), playingLegal) });

  it('appends an emote cue and never mutates snapshot state', () => {
    const next = reduceTable(withView, {
      kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' },
    });
    expect(next.emotes).toEqual([{ id: withView.nextId, seat: 2, kind: 'clap' }]);
    expect(next.view).toBe(withView.view); // same reference — untouched
    expect(next.seats).toBe(withView.seats);
    expect(next.legal).toBe(withView.legal);
    expect(next.pending).toBe(withView.pending);
    expect(next.cues).toBe(withView.cues); // the GameEvent cue lane is not involved
  });

  it('a newer emote from the same seat replaces the older one (no stale-glyph resurrection)', () => {
    let s = reduceTable(withView, { kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' } });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 6, msg: { type: 'emote', v: 1, seat: 2, kind: 'wow' } });
    expect(s.emotes).toHaveLength(1);
    expect(s.emotes[0]).toEqual({ id: withView.nextId + 1, seat: 2, kind: 'wow' });
  });

  it('emoteDone removes exactly that cue', () => {
    const withEmote = reduceTable(withView, {
      kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' },
    });
    const done = reduceTable(withEmote, { kind: 'emoteDone', id: withEmote.emotes[0]!.id });
    expect(done.emotes).toEqual([]);
  });

  it('the lane is bounded: at most one cue per seat, hard cap MAX_EMOTES', () => {
    let s = withView;
    for (let round = 0; round < 3; round++) {
      for (const seat of [0, 1, 2, 3] as const) {
        s = reduceTable(s, { kind: 'msg', epoch: 1, at: round, msg: { type: 'emote', v: 1, seat, kind: 'nice' } });
      }
    }
    expect(s.emotes).toHaveLength(4); // newest-per-seat
    expect(s.emotes.length).toBeLessThanOrEqual(MAX_EMOTES);
  });
});

// ---- full round-trip through the Table controller with a fake socket ----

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

function stubApi(): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
  };
}

async function mountTable(sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 })); // already seated → no join call
  render(
    <Table code="ABC234" api={stubApi()} tokens={stubTokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

describe('emotes through the Table controller', () => {
  it('tapping a picker button sends the exact ClientMsg JSON', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByTestId('emote-toggle').click()); // the picker is a popover now
    act(() => screen.getByTestId('emote-clap').click());
    expect(sock.sent).toContain('{"type":"emote","kind":"clap"}');
  });

  it('an incoming emote shows in the correct relative seat bubble and auto-clears', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    vi.useFakeTimers();
    act(() => {
      sock.onMessage!({ type: 'emote', v: 1, seat: 2, kind: 'laugh' }, 1);
    });
    // seat 2 is self(0)'s partner — the top badge; only its slot fills
    expect(screen.getByTestId('emote-slot-2').textContent).toBe('😂');
    expect(screen.getByTestId('emote-slot-1').textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(EMOTE_MS + 100);
    });
    expect(screen.getByTestId('emote-slot-2').textContent).toBe('');
    // the snapshot was never touched: the legal-driven hand is intact
    expect(screen.getByLabelText('Play J♥')).toBeTruthy();
  });

  it('emote taps while disconnected are dropped, never queued', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
      sock.onStatus!({ kind: 'reconnecting', epoch: 1, attempt: 1 });
    });
    act(() => screen.getByTestId('emote-toggle').click()); // the picker is a popover now
    const before = sock.sent.length;
    act(() => screen.getByTestId('emote-clap').click());
    expect(sock.sent).toHaveLength(before);
  });
});
