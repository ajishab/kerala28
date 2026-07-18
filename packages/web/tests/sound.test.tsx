import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { StorageLike, TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { createSoundPlayer, soundForEvent, SOUND_KEY, type AudioContextLike, type SoundPlayer } from '../src/sound';
import { eventsMsg, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function fakeCtx() {
  const oscs: number[] = [];
  const ctx: AudioContextLike = {
    currentTime: 0,
    state: 'running',
    destination: {},
    resume: async () => undefined,
    createOscillator: () => {
      oscs.push(1);
      return {
        type: 'sine',
        frequency: { value: 0 },
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
      };
    },
    createGain: () => ({
      gain: {
        setValueAtTime: () => undefined,
        linearRampToValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
      },
      connect: () => undefined,
    }),
  };
  return { ctx, oscs };
}

describe('soundForEvent — pure event→sound map (never re-derives game facts)', () => {
  it('maps the five moments and nothing else', () => {
    expect(soundForEvent({ type: 'dealt', seat: 0, cards: ['JH'], visibleTo: 0 })).toBe('deal');
    expect(soundForEvent({ type: 'played', seat: 1, card: '9H' })).toBe('play');
    expect(soundForEvent({ type: 'trick_won', seat: 2, points: 5 })).toBe('trick');
    expect(soundForEvent({ type: 'trump_revealed', card: 'JD', by: 1, auto: false })).toBe('reveal');
    expect(soundForEvent({ type: 'match_won', team: 0 })).toBe('end');
    expect(soundForEvent({ type: 'bid', seat: 1, value: 16 })).toBeNull();
    expect(soundForEvent({ type: 'passed', seat: 1 })).toBeNull();
  });
});

describe('createSoundPlayer', () => {
  it('defaults OFF, persists the toggle under k28.sound.v1, creates no context while disabled', () => {
    const storage = memStorage();
    const { ctx, oscs } = fakeCtx();
    let created = 0;
    const player = createSoundPlayer({ storage, createContext: () => (created++, ctx), win: window });
    expect(player.enabled()).toBe(false);
    player.play('play');
    expect(created).toBe(0);
    player.setEnabled(true);
    expect(storage.getItem(SOUND_KEY)).toBe('1');
    player.play('play');
    expect(created).toBe(1);
    expect(oscs.length).toBeGreaterThan(0);
    player.setEnabled(false);
    expect(storage.getItem(SOUND_KEY)).toBe('0');
  });

  it('re-reads a persisted ON at construction', () => {
    const storage = memStorage();
    storage.setItem(SOUND_KEY, '1');
    const { ctx } = fakeCtx();
    const player = createSoundPlayer({ storage, createContext: () => ctx, win: window });
    expect(player.enabled()).toBe(true);
  });
});

// ---- through the Table controller: events frames dispatch plays ----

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

function spyPlayer(): SoundPlayer & { plays: string[]; on: boolean } {
  const p = {
    plays: [] as string[],
    on: false,
    enabled: () => p.on,
    setEnabled: (v: boolean) => {
      p.on = v;
    },
    play: (k: string) => void p.plays.push(k),
  };
  return p as SoundPlayer & { plays: string[]; on: boolean };
}

async function mountTable(sound: SoundPlayer, sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
  render(
    <Table
      code="ABC234"
      api={stubApi()}
      tokens={stubTokens}
      createSocket={() => sock}
      navigate={vi.fn()}
      isOnline={() => true}
      sound={sound}
    />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

describe('sounds through the Table controller (ephemeral side-channel)', () => {
  it('an events frame dispatches one play per sounding event', async () => {
    const player = spyPlayer();
    const sock = await mountTable(player);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => {
      sock.onMessage!(
        eventsMsg(
          [
            { type: 'played', seat: 1, card: 'KD' },
            { type: 'trick_won', seat: 1, points: 2 },
          ],
          playingView(),
        ),
        1,
      );
    });
    expect(player.plays).toEqual(['play', 'trick']);
  });

  it('the table toggle flips aria-pressed and the player', async () => {
    const player = spyPlayer();
    const sock = await mountTable(player);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    const btn = screen.getByTestId('sound-toggle');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    act(() => btn.click());
    expect(player.on).toBe(true);
    expect(screen.getByTestId('sound-toggle').getAttribute('aria-pressed')).toBe('true');
  });
});
