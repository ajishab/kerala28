import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Move } from '@kerala28/engine';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { BidSheet } from '../src/components/BidSheet';
import { CALLOUT_KEY, CallTrumpButton } from '../src/components/CallTrumpButton';
import { TrumpPicker } from '../src/components/TrumpPicker';
import { SecondBidSheet } from '../src/components/SecondBidSheet';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { eventsMsg, mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => {
  localStorage.clear();
});

const bidLegal = (min: number): Move[] => [
  ...Array.from({ length: 28 - min + 1 }, (_, i) => ({ type: 'BID', seat: 0, value: min + i }) as const),
];

describe('BidSheet', () => {
  it('stepper bounds come from the enumerated legal BID values', () => {
    const onMove = vi.fn();
    render(<BidSheet legal={[...bidLegal(17), { type: 'PASS', seat: 0 }]} highBid={{ seat: 2, value: 16 }} onMove={onMove} />);
    expect(screen.getByTestId('bid-value').textContent).toBe('17'); // min = lowest legal
    expect((screen.getByTestId('bid-minus') as HTMLButtonElement).disabled).toBe(true);
    act(() => screen.getByTestId('bid-plus').click());
    act(() => screen.getByTestId('bid-plus').click());
    expect(screen.getByTestId('bid-value').textContent).toBe('19');
    act(() => screen.getByTestId('bid-send').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'BID', seat: 0, value: 19 });
  });

  it('cannot step past 28', () => {
    render(<BidSheet legal={bidLegal(28)} highBid={{ seat: 1, value: 27 }} onMove={vi.fn()} />);
    expect(screen.getByTestId('bid-value').textContent).toBe('28');
    expect((screen.getByTestId('bid-plus') as HTMLButtonElement).disabled).toBe(true);
  });

  it('PASS exists iff legal (opener gets no PASS)', () => {
    const onMove = vi.fn();
    const { rerender } = render(<BidSheet legal={bidLegal(14)} highBid={null} onMove={onMove} />);
    expect(screen.queryByTestId('bid-pass')).toBeNull(); // opener: engine offered no PASS
    rerender(<BidSheet legal={[...bidLegal(15), { type: 'PASS', seat: 0 }]} highBid={{ seat: 1, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('bid-pass').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'PASS', seat: 0 });
  });

  it('REDEAL exists iff legal', () => {
    const onMove = vi.fn();
    render(<BidSheet legal={[...bidLegal(14), { type: 'REDEAL', seat: 0 }]} highBid={null} onMove={onMove} />);
    act(() => screen.getByTestId('bid-redeal').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'REDEAL', seat: 0 });
  });

  it('renders nothing when it is not our turn to bid', () => {
    const { container } = render(<BidSheet legal={[]} highBid={{ seat: 1, value: 14 }} onMove={vi.fn()} />);
    expect(container.querySelector('.bid-sheet')).toBeNull();
  });
});

describe('TrumpPicker', () => {
  const setLegal: Move[] = [
    { type: 'SET_TRUMP', seat: 0, card: 'JH' },
    { type: 'SET_TRUMP', seat: 0, card: '9H' },
    { type: 'SET_TRUMP', seat: 0, card: 'AS' },
    { type: 'SET_TRUMP', seat: 0, card: '7C' },
  ];

  it('offers exactly the legal SET_TRUMP cards; tap → confirm → move', () => {
    const onMove = vi.fn();
    render(<TrumpPicker legal={setLegal} onMove={onMove} />);
    const picker = screen.getByTestId('trump-picker');
    expect(picker.querySelectorAll('button.card-face')).toHaveLength(4);
    act(() => screen.getByLabelText('Choose A♠').click());
    expect(onMove).not.toHaveBeenCalled(); // selection is not commitment
    act(() => screen.getByTestId('trump-confirm').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'SET_TRUMP', seat: 0, card: 'AS' });
  });

  it('renders nothing for non-bidders (no SET_TRUMP in legal)', () => {
    const { container } = render(<TrumpPicker legal={[]} onMove={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('SecondBidSheet — the post-deal raise window', () => {
  const secondBidLegal: Move[] = [
    { type: 'DECLINE', seat: 0 },
    { type: 'RAISE', seat: 0, value: 24 },
    { type: 'RAISE', seat: 0, value: 25 },
    { type: 'RAISE', seat: 0, value: 26 },
    { type: 'RAISE', seat: 0, value: 27 },
    { type: 'RAISE', seat: 0, value: 28 },
  ];

  it('No submits DECLINE', () => {
    const onMove = vi.fn();
    render(<SecondBidSheet legal={secondBidLegal} highBid={{ seat: 0, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('second-bid-no').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'DECLINE', seat: 0 });
  });

  it('Yes reveals a stepper (default = min = 24), stepping stays in [24..28], send submits RAISE', () => {
    const onMove = vi.fn();
    render(<SecondBidSheet legal={secondBidLegal} highBid={{ seat: 0, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('second-bid-yes').click());
    expect(screen.getByTestId('second-bid-value').textContent).toBe('24');
    expect((screen.getByTestId('second-bid-minus') as HTMLButtonElement).disabled).toBe(true);
    act(() => screen.getByTestId('second-bid-plus').click());
    act(() => screen.getByTestId('second-bid-plus').click());
    expect(screen.getByTestId('second-bid-value').textContent).toBe('26');
    act(() => screen.getByTestId('second-bid-send').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'RAISE', seat: 0, value: 26 });
  });

  it('states the numbers explicitly: current bid, the Honours target, and "Honours" on send', () => {
    render(<SecondBidSheet legal={secondBidLegal} highBid={{ seat: 0, value: 14 }} onMove={vi.fn()} />);
    expect(screen.getByTestId('second-bid-yes').textContent).toContain('bid 24'); // target = min raise, not the current bid
    expect(screen.getByTestId('second-bid-no').textContent).toContain('keep 14'); // current bid, explicit
    expect(screen.getByText(/Your bid is 14\. Going Honours raises it to 24/)).toBeTruthy();
    act(() => screen.getByTestId('second-bid-yes').click());
    expect(screen.getByTestId('second-bid-send').textContent).toContain('Bid 24 — Honours');
  });

  it('the partner (prompted only after the bidder declined) is told the team holds the bid and the bidder passed', () => {
    const partnerLegal: Move[] = [
      { type: 'DECLINE', seat: 2 }, // acting seat 2 ≠ bidder seat 0 → this is the partner
      { type: 'RAISE', seat: 2, value: 24 },
    ];
    render(<SecondBidSheet legal={partnerLegal} highBid={{ seat: 0, value: 16 }} onMove={vi.fn()} />);
    const text = screen.getByTestId('second-bid-sheet').textContent ?? '';
    expect(text).toContain('your partner passed on Honours'); // the bidder already declined
    expect(text).toContain('holds the bid at 16'); // the team already won the auction
  });

  it('renders nothing when it is not our turn (no RAISE/DECLINE in legal)', () => {
    const { container } = render(<SecondBidSheet legal={[]} highBid={{ seat: 1, value: 14 }} onMove={vi.fn()} />);
    expect(container.querySelector('.second-bid-sheet')).toBeNull();
  });
});

describe('CallTrumpButton — teaching by availability', () => {
  const callLegal: Move[] = [{ type: 'CALL_TRUMP', seat: 0 }, { type: 'PLAY', seat: 0, card: '9H' }];

  it('NOT in the DOM when CALL_TRUMP is not legal (never disabled/greyed)', () => {
    const { container } = render(<CallTrumpButton legal={[{ type: 'PLAY', seat: 0, card: '9H' }]} onMove={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('appears when legal, requires confirmation, sends the move', () => {
    const onMove = vi.fn();
    render(<CallTrumpButton legal={callLegal} onMove={onMove} />);
    act(() => screen.getByTestId('calltrump').click());
    expect(onMove).not.toHaveBeenCalled();
    act(() => screen.getByTestId('calltrump-confirm').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'CALL_TRUMP', seat: 0 });
  });

  it('one-time callout (G5): shown on first appearance, dismiss persists per device', () => {
    render(<CallTrumpButton legal={callLegal} onMove={vi.fn()} />);
    expect(screen.getByTestId('calltrump-callout').textContent).toContain("Can't follow suit?");
    act(() => screen.getByText('Got it').click());
    expect(screen.queryByTestId('calltrump-callout')).toBeNull();
    expect(localStorage.getItem(CALLOUT_KEY)).toBe('1');
  });

  it('callout never returns once dismissed', () => {
    localStorage.setItem(CALLOUT_KEY, '1');
    render(<CallTrumpButton legal={callLegal} onMove={vi.fn()} />);
    expect(screen.queryByTestId('calltrump-callout')).toBeNull();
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

describe('tap-to-play round trip', () => {
  it('sends the exact ClientMsg JSON, locks input, unlocks on the events snapshot', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByLabelText('Play J♥').click());
    expect(sock.sent).toEqual(['{"type":"move","move":{"type":"PLAY","seat":0,"card":"JH"}}']);
    // locked: no legal buttons remain while pending
    expect(screen.queryByLabelText('Play 9♥')).toBeNull();
    act(() => {
      sock.onMessage!(eventsMsg([{ type: 'played', seat: 0, card: 'JH' }], playingView({ turn: 1, hand: ['9H', '10H', '8H', '7C', '8C', 'QC'] }), []), 1);
    });
    expect(sock.sent).toHaveLength(1); // still exactly one frame
  });

  it('rejected move: error frame → toast with human copy → hand unlocked, legal retained', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByLabelText('Play J♥').click());
    act(() => {
      sock.onMessage!({ type: 'error', v: 1, code: 'must_follow_suit' }, 1);
    });
    expect(screen.getByText('You must follow the led suit.')).toBeTruthy();
    // unlocked with the SAME legal set — tap again succeeds
    act(() => screen.getByLabelText('Play J♥').click());
    expect(sock.sent).toHaveLength(2);
  });

  it('taps while reconnecting are dropped, never queued', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
      sock.onStatus!({ kind: 'reconnecting', epoch: 1, attempt: 1 });
    });
    const before = sock.sent.length;
    const btn = screen.queryByLabelText('Play J♥');
    if (btn) act(() => (btn as HTMLButtonElement).click());
    expect(sock.sent).toHaveLength(before);
  });
});

describe('phase panels appear from legal, not client rules', () => {
  it('bidding: sheet with stepper; trump_selection: picker; playing+void: CALL TRUMP', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(mkView(), bidLegal(14)), 1);
    });
    expect(screen.getByTestId('bid-sheet')).toBeTruthy();
    act(() => {
      sock.onMessage!(
        stateMsg(mkView({ phase: 'trump_selection', highBid: { seat: 0, value: 16 } }), [
          { type: 'SET_TRUMP', seat: 0, card: 'JH' },
          { type: 'SET_TRUMP', seat: 0, card: '9H' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('trump-picker')).toBeTruthy();
    act(() => {
      sock.onMessage!(
        stateMsg(playingView({ trick: [{ seat: 1, card: 'KD', afterReveal: false }], trickLeader: 1 }), [
          { type: 'CALL_TRUMP', seat: 0 },
          { type: 'PLAY', seat: 0, card: '7C' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('calltrump')).toBeTruthy();
    act(() => {
      sock.onMessage!(
        stateMsg(playingView({ phase: 'second_bid', highBid: { seat: 0, value: 14 } }), [
          { type: 'DECLINE', seat: 0 },
          { type: 'RAISE', seat: 0, value: 24 },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('second-bid-sheet')).toBeTruthy();
  });

  it('passed self (elimination): empty legal ⇒ no bid sheet, but the passed badge shows', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(mkView({ passed: [true, false, false, false], turn: 1 }), []), 1);
    });
    expect(screen.queryByTestId('bid-sheet')).toBeNull(); // passed seat is never the turn ⇒ legal []
    expect(screen.getByTestId('passed-badge-0')).toBeTruthy();
  });

  it('mustPlayTrump renders the hint line', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(
        stateMsg(playingView({ mustPlayTrump: true, trumpRevealed: true, trumpSuit: 'S', myTrumpCard: null }), [
          { type: 'PLAY', seat: 0, card: 'JH' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('must-play-trump')).toBeTruthy();
  });
});
