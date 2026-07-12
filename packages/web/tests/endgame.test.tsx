import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { HandResult } from '../src/components/HandResult';
import { MatchEnd, SAVE_PROMPT_KEY } from '../src/components/MatchEnd';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { mkSeats, mkView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

describe('HandResult overlay', () => {
  const cueOf = (result: import('@kerala28/engine').HandResult) => ({
    id: 7,
    event: { type: 'hand_scored' as const, result },
  });

  it('made bid: bidder, bid, points, positive delta', () => {
    const onDismiss = vi.fn();
    render(
      <HandResult
        cue={cueOf({ hand: 1, bidder: 0, bid: 16, points: 19, made: true, delta: 1, cot: false })}
        seats={mkSeats()}
        view={mkView()}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByTestId('hand-result').textContent).toContain('Bid made');
    expect(screen.getByText(/You bid 16 and took 19 points/)).toBeTruthy();
    expect(screen.getByTestId('hand-delta').textContent).toBe('Your team +1 game point');
    act(() => screen.getByText('Continue').click());
    expect(onDismiss).toHaveBeenCalledWith(7);
  });

  it('failed bid with cot: doubled badge and negative delta', () => {
    render(
      <HandResult
        cue={cueOf({ hand: 2, bidder: 1, bid: 20, points: 11, made: false, delta: -2, cot: true })}
        seats={mkSeats()}
        view={mkView()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByTestId('hand-result').textContent).toContain('Bid failed');
    expect(screen.getByTestId('cot-badge').textContent).toContain('doubled');
    expect(screen.getByTestId('hand-delta').textContent).toBe('Their team -2 game points');
  });

  it('renders nothing without a hand_scored cue', () => {
    const { container } = render(<HandResult cue={null} seats={mkSeats()} view={mkView()} onDismiss={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('MatchEnd overlay', () => {
  const base = { onRematch: vi.fn(), onHome: vi.fn(), onSaveStats: vi.fn(), onDismissSave: vi.fn() };

  it('normal +target win', () => {
    render(
      <MatchEnd view={mkView({ winner: 0, scores: [6, 2], target: 6, phase: 'match_complete' })} showSavePrompt={false} {...base} />,
    );
    expect(screen.getByTestId('match-end').textContent).toContain('You win');
    expect(screen.getByTestId('match-end-copy').textContent).toBe('First to 6: final score 6 : 2.');
  });

  it('cut ending: explicit −target copy (spec §10)', () => {
    render(
      <MatchEnd view={mkView({ winner: 0, scores: [2, -6], target: 6, phase: 'match_complete' })} showSavePrompt={false} {...base} />,
    );
    expect(screen.getByTestId('match-end-copy').textContent).toBe(
      'Cut! They fell to -6 — reaching -6 ends the match.',
    );
  });

  it('losing side sees the loss and the cut copy from their side', () => {
    render(
      <MatchEnd
        view={mkView({ seat: 1, winner: 0, scores: [2, -6], target: 6, phase: 'match_complete' })}
        showSavePrompt={false}
        {...base}
      />,
    );
    expect(screen.getByTestId('match-end').textContent).toContain('You lose');
    expect(screen.getByTestId('match-end-copy').textContent).toBe(
      'Cut! You fell to -6 — reaching -6 ends the match.',
    );
  });

  // INTERIM until the same-seats primitive lands (companion plan
  // 2026-07-11-v1-completion-emotes-e2e.md Task 5, which updates this test).
  it('rematch button is honestly labeled (new table)', () => {
    const onRematch = vi.fn();
    render(
      <MatchEnd view={mkView({ winner: 1, scores: [1, 3], target: 3, phase: 'match_complete' })} showSavePrompt={false} {...base} onRematch={onRematch} />,
    );
    const btn = screen.getByText(/Rematch/);
    expect(btn.textContent).toContain('new table');
    act(() => btn.click());
    expect(onRematch).toHaveBeenCalled();
  });

  it('save-stats prompt renders only when showSavePrompt', () => {
    const view = mkView({ winner: 0, scores: [1, 0], target: 1, phase: 'match_complete' });
    const { rerender } = render(<MatchEnd view={view} showSavePrompt={false} {...base} />);
    expect(screen.queryByTestId('save-stats')).toBeNull();
    rerender(<MatchEnd view={view} showSavePrompt={true} {...base} />);
    expect(screen.getByTestId('save-stats').textContent).toContain('Save your stats?');
  });
});

// ---- controller wiring ----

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

const guestTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};

const supabaseAnonTokens: TokenProvider = {
  ...guestTokens,
  kind: 'supabase',
  upgrade: { available: true, withEmail: async () => ({ ok: true }), setHandle: async () => ({ ok: true }) },
};

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEXT77', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p', handle: 'You', isAnonymous: true, records: [], ratings: [] },
    })),
    ...over,
  };
}

async function mountFinished(api: Api, tokens: TokenProvider, sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
  const navigate = vi.fn();
  render(
    <Table code="ABC234" api={api} tokens={tokens} createSocket={() => sock} navigate={navigate} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  act(() => {
    sock.onStatus!({ kind: 'open', epoch: 1 });
    sock.onMessage!(stateMsg(mkView({ phase: 'match_complete', winner: 0, scores: [1, 0], target: 1 })), 1);
  });
  return { navigate, sock };
}

describe('Table endgame wiring', () => {
  // INTERIM until the same-seats primitive lands (companion plan Task 5).
  it('Rematch: clears session, creates same-format table, re-fills bots (bot game), navigates', async () => {
    const api = stubApi();
    const { navigate } = await mountFinished(api, guestTokens);
    act(() => screen.getByText(/Rematch/).click());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEXT77' }));
    expect(api.createTable).toHaveBeenCalledWith(1); // view.target === format
    expect(api.fillBots).toHaveBeenCalledWith('NEXT77'); // fixtures: 3 bot opponents
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'NEXT77', seat: 0 });
  });

  it('Home after match clears the session (no stale rejoin banner)', async () => {
    const { navigate } = await mountFinished(stubApi(), guestTokens);
    act(() => screen.getByTestId('match-end-home').click());
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  });

  it('save prompt: supabase+anonymous only, persistent dismiss', async () => {
    await mountFinished(stubApi(), supabaseAnonTokens);
    const prompt = await screen.findByTestId('save-stats');
    expect(prompt).toBeTruthy();
    act(() => screen.getByText('Not now').click());
    expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBe('1');
    expect(screen.queryByTestId('save-stats')).toBeNull();
  });

  it('no save prompt on the guest build (nothing to upgrade to)', async () => {
    await mountFinished(stubApi(), guestTokens);
    expect(screen.getByTestId('match-end')).toBeTruthy();
    expect(screen.queryByTestId('save-stats')).toBeNull();
  });
});
