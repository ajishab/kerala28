import { render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { initialTableState, type TableUiState } from '../src/tableStore';
import { TableView } from '../src/screens/Table';
import { mkSeats, mkView, playingLegal, playingView } from './fixtures/server-msgs';

function uiState(over: Partial<TableUiState>): TableUiState {
  return { ...initialTableState, epoch: 1, conn: 'open', ...over };
}

function renderTable(over: Partial<TableUiState>, props: Partial<Parameters<typeof TableView>[0]> = {}) {
  const noop = (): void => undefined;
  return render(
    <TableView
      state={uiState(over)}
      code="ABC234"
      onMove={noop}
      onSendEmote={() => true}
      onEmoteDone={noop}
      onFillBots={noop}
      onLeave={noop}
      onResign={async () => null}
      onTakeOver={noop}
      onCueDone={noop}
      onToastExpire={noop}
      isOnline={() => true}
      onRematch={noop}
      rematchSameSeats={true}
      onHomeAfterMatch={noop}
      showSavePrompt={false}
      onSaveStats={noop}
      onDismissSave={noop}
      soundOn={false}
      onToggleSound={noop}
      {...props}
    />,
  );
}

describe('seat rotation — self in the player bar, partner top plate, next seat left plate', () => {
  it.each([0, 1, 2, 3] as const)('own seat %i', (self) => {
    const { container } = renderTable({ view: mkView({ seat: self }), seats: mkSeats() });
    const at = (sel: string): string => container.querySelector(sel)!.getAttribute('data-seat')!;
    expect(at('.player-bar.seat-badge')).toBe(String(self)); // self: bottom player bar
    expect(at('.seat-badge.plate-left')).toBe(String((self + 1) % 4)); // left
    expect(at('.seat-badge.plate-top')).toBe(String((self + 2) % 4)); // partner
    expect(at('.seat-badge.plate-right')).toBe(String((self + 3) % 4)); // right
    // plates are overlaid ON the felt (poker pattern) — inside .trick-area
    expect(container.querySelector('.trick-area .seat-badge.plate-top')).not.toBeNull();
    expect(container.querySelectorAll('.seat-badge')).toHaveLength(4);
  });
});

describe('player bar (chess.com analog)', () => {
  it('carries avatar, You, team trick count, timer, emote/sound/leave tools', () => {
    renderTable({
      view: playingView({ trickCounts: [3, 2] }),
      seats: mkSeats(),
      turnAnchor: { seat: 0, at: 1000 },
    }, { now: () => 11_000 });
    const bar = screen.getByTestId('seat-0');
    expect(bar.classList.contains('player-bar')).toBe(true);
    expect(bar.querySelector('svg.avatar')).not.toBeNull();
    expect(bar.textContent).toContain('You');
    expect(bar.textContent).toContain('Tricks 3'); // view.trickCounts[teamOf(0)] — first consumer
    expect(bar.querySelector('[data-testid="turn-timer"]')!.textContent).toBe('35s');
    expect(bar.querySelector('[data-testid="emote-toggle"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="sound-toggle"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="leave-game"]')).not.toBeNull();
  });

  it('turn state is never color-only: the on-turn badge carries sr-only text', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats() });
    const plate = container.querySelector('.seat-badge.turn')!;
    expect(plate.getAttribute('data-seat')).toBe('2');
    expect(plate.querySelector('.sr-only')!.textContent).toContain('on turn');
  });

  it('wires the dormant trump-caller class from view.highBid once trump is set', () => {
    const { container } = renderTable({ view: playingView({ highBid: { seat: 1, value: 16 } }), seats: mkSeats() });
    const caller = container.querySelector('.seat-badge.trump-caller')!;
    expect(caller.getAttribute('data-seat')).toBe('1');
    expect(container.querySelectorAll('.seat-badge.trump-caller')).toHaveLength(1);
  });

  it('no trump-caller marker before trump is set (bidding may still move)', () => {
    const { container } = renderTable({ view: playingView({ trumpSet: false }), seats: mkSeats() });
    expect(container.querySelector('.seat-badge.trump-caller')).toBeNull();
  });

  it('opponent plates carry avatars and keep the away-family chips + card counts', () => {
    const seats = mkSeats([{ seat: 2, isBot: false, botControlled: true, resigned: true }]);
    renderTable({ view: playingView(), seats });
    const plate = screen.getByTestId('seat-2');
    expect(plate.querySelector('svg.avatar')).not.toBeNull();
    expect(plate.textContent).toContain('BOT (left)');
    expect(plate.textContent).toContain('8 cards');
  });
});

describe('hidden information never renders', () => {
  it('opponents show counts, never card faces; only own hand + trick are face-up', () => {
    const view = playingView({ trick: [{ seat: 1, card: 'KD', afterReveal: false }] });
    const { container } = renderTable({ view, seats: mkSeats(), legal: playingLegal });
    const faces = container.querySelectorAll('.card-face');
    expect(faces).toHaveLength(view.hand.length + 1); // 7 own cards + 1 trick card
    expect(screen.getByTestId('seat-1').textContent).toContain('8 cards');
  });

  it('NO suit glyph in the status strip while trump is concealed', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    expect(screen.getByTestId('trump-concealed')).toBeTruthy();
    expect(screen.queryByTestId('trump-revealed')).toBeNull();
    const strip = container.querySelector('.status-strip')!;
    for (const glyph of ['♠', '♥', '♦', '♣']) expect(strip.textContent).not.toContain(glyph);
  });

  it('revealed trump shows the glyph', () => {
    const view = playingView({ trumpRevealed: true, trumpSuit: 'S', myTrumpCard: null });
    renderTable({ view, seats: mkSeats() });
    expect(screen.getByTestId('trump-revealed').textContent).toBe('♠');
    expect(screen.queryByTestId('trump-concealed')).toBeNull();
  });

  it('the trump lives in its own always-visible box, not the status strip', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    const box = screen.getByTestId('trump-box');
    expect(box.textContent).toContain('Trump');
    expect(box.querySelector('[data-testid="trump-concealed"]')).not.toBeNull();
    expect(container.querySelector('.status-strip [data-testid="trump-concealed"]')).toBeNull();
  });

  it('the trump box before trump is set says so honestly', () => {
    renderTable({ view: playingView({ trumpSet: false }), seats: mkSeats() });
    expect(screen.getByTestId('trump-box').textContent).toContain('Not set');
    expect(screen.queryByTestId('trump-concealed')).toBeNull();
    expect(screen.queryByTestId('trump-revealed')).toBeNull();
  });

  it("the bidder's concealed trump renders face-down beside the fan", () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    const slot = screen.getByTestId('my-trump');
    expect(slot.querySelector('.card-back')).not.toBeNull();
    expect(container.querySelectorAll('.card-back')).toHaveLength(1);
  });
});

describe('hand fan affordances', () => {
  it('legal cards tappable, illegal cards dimmed but PRESENT', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats(), legal: playingLegal });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.querySelectorAll('.card-face')).toHaveLength(7); // nothing removed
    expect(fan.querySelectorAll('button.card-face:not(.dimmed)')).toHaveLength(4); // the 4 legal hearts
    expect(fan.querySelectorAll('.card-face.dimmed')).toHaveLength(3); // 7C 8C QC dimmed
  });

  it('nothing dimmed and nothing tappable when it is not our turn', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats(), legal: [] });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.querySelectorAll('.card-face.dimmed')).toHaveLength(0);
    expect(fan.querySelectorAll('button.card-face')).toHaveLength(0);
  });

  it('pending move makes the whole fan inert', () => {
    const { container } = renderTable({
      view: playingView(),
      seats: mkSeats(),
      legal: playingLegal,
      pending: { type: 'PLAY', seat: 0, card: 'JH' },
    });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.getAttribute('data-pending')).toBe('1');
    expect(fan.querySelectorAll('button.card-face')).toHaveLength(0);
  });
});

describe('status strip', () => {
  it('bid + bidder handle, captured points /28, negative match scores, target', () => {
    const view = playingView({ scores: [-2, 4], capturedPoints: [9, 6], target: 6 });
    renderTable({ view, seats: mkSeats() });
    expect(screen.getByTestId('bid-cell').textContent).toBe('Bid 16 — You');
    expect(screen.getByTestId('points-cell').textContent).toBe('Us 9 · Them 6 / 28');
    expect(screen.getByTestId('score-cell').textContent).toBe('Match Us -2 · Them 4 · first to 6');
  });

  it('a 20–24 contract reads as Honours; <20 is unchanged', () => {
    renderTable({ view: playingView({ highBid: { seat: 0, value: 22 } }), seats: mkSeats() });
    expect(screen.getByTestId('bid-cell').textContent).toBe('Bid 22 (Honours) — You');
  });
});

describe('turn glow + timer', () => {
  it('exactly the turn seat glows (unless match complete)', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats() });
    const glowing = container.querySelectorAll('.seat-badge.turn');
    expect(glowing).toHaveLength(1);
    expect(glowing[0]!.getAttribute('data-seat')).toBe('2');
  });

  it('timer counts down from the anchor', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), turnAnchor: { seat: 0, at: 1000 } },
      { now: () => 11_000 },
    );
    expect(screen.getByTestId('turn-timer').textContent).toBe('35s');
  });
});

describe('connection states (G3)', () => {
  it('reconnecting < 1.5 s: table rendered, no pill, no overlay', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), conn: 'reconnecting', reconnectingSince: 1000 },
      { now: () => 2000 },
    );
    expect(screen.queryByTestId('reconnect-pill')).toBeNull();
    expect(screen.queryByTestId('replaced-overlay')).toBeNull();
    expect(screen.getByTestId('bid-cell')).toBeTruthy(); // table still visible underneath
  });

  it('reconnecting ≥ 1.5 s: small pill, table still rendered', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), conn: 'reconnecting', reconnectingSince: 1000 },
      { now: () => 3000 },
    );
    expect(screen.getByTestId('reconnect-pill')).toBeTruthy();
    expect(screen.getByTestId('bid-cell')).toBeTruthy();
  });

  it('replaced: full overlay with Take over here', () => {
    const onTakeOver = vi.fn();
    renderTable({ view: playingView(), seats: mkSeats(), conn: 'replaced' }, { onTakeOver });
    const overlay = screen.getByTestId('replaced-overlay');
    expect(overlay.textContent).toContain('another tab or device');
    (screen.getByText('Take over here') as HTMLButtonElement).click();
    expect(onTakeOver).toHaveBeenCalled();
  });

  it('offline: honest blocking overlay', () => {
    renderTable({ view: playingView(), seats: mkSeats() }, { isOnline: () => false });
    expect(screen.getByTestId('offline-overlay').textContent).toContain('offline');
  });
});

describe('pre-game waiting panel', () => {
  it('big code, joined handles, fill-bots', () => {
    const onFillBots = vi.fn();
    renderTable(
      { view: null, seats: mkSeats([{ seat: 2, occupied: false, handle: 'open' }, { seat: 3, occupied: false, handle: 'open' }]) },
      { onFillBots },
    );
    expect(screen.getByTestId('table-code').textContent).toBe('ABC234');
    (screen.getByTestId('fill-bots') as HTMLButtonElement).click();
    expect(onFillBots).toHaveBeenCalled();
  });

  it('ticking "let friends join late" passes allowLateJoin=true to fillBots', async () => {
    const { fireEvent } = await import('@testing-library/preact');
    const onFillBots = vi.fn();
    renderTable(
      { view: null, seats: mkSeats([{ seat: 2, occupied: false, handle: 'open' }, { seat: 3, occupied: false, handle: 'open' }]) },
      { onFillBots },
    );
    fireEvent.click(screen.getByTestId('allow-late-join').querySelector('input')!);
    (screen.getByTestId('fill-bots') as HTMLButtonElement).click();
    expect(onFillBots).toHaveBeenCalledWith(true);
  });
});

describe('bot/away chips', () => {
  it('bot, bot-controlled (away takeover), and disconnected chips render', () => {
    const seats = mkSeats([
      { seat: 1, isBot: true },
      { seat: 2, isBot: false, botControlled: true },
      { seat: 3, isBot: false, connected: false },
    ]);
    renderTable({ view: playingView(), seats });
    expect(screen.getByTestId('seat-1').textContent).toContain('BOT');
    expect(screen.getByTestId('seat-2').textContent).toContain('BOT (away)');
    expect(screen.getByTestId('seat-3').textContent).toContain('away');
  });
});

describe('passed badge (bidding elimination)', () => {
  it('a passed opponent plate shows its passed badge and the plate dims', () => {
    renderTable({ view: mkView({ passed: [false, false, true, false] }), seats: mkSeats() });
    expect(screen.getByTestId('passed-badge-2')).toBeTruthy();
    expect(screen.getByTestId('seat-2').classList.contains('passed')).toBe(true);
  });

  it('the self seat, when passed, shows the passed chip in the player bar', () => {
    renderTable({ view: mkView({ seat: 0, passed: [true, false, false, false] }), seats: mkSeats() });
    const bar = screen.getByTestId('seat-0');
    expect(bar.classList.contains('player-bar')).toBe(true); // self renders in the bar
    expect(screen.getByTestId('passed-badge-0')).toBeTruthy();
    expect(bar.classList.contains('passed')).toBe(true);
  });

  it('non-passed seats show no passed badge', () => {
    renderTable({ view: mkView(), seats: mkSeats() });
    expect(screen.queryByTestId('passed-badge-0')).toBeNull();
    expect(screen.queryByTestId('passed-badge-1')).toBeNull();
    expect(screen.queryByTestId('passed-badge-2')).toBeNull();
    expect(screen.queryByTestId('passed-badge-3')).toBeNull();
  });

  it('outside bidding (playing phase) a truthy passed array shows NO badge', () => {
    renderTable({ view: playingView({ passed: [true, true, true, false] }), seats: mkSeats() });
    expect(screen.queryByTestId('passed-badge-0')).toBeNull();
    expect(screen.queryByTestId('passed-badge-1')).toBeNull();
    expect(screen.queryByTestId('passed-badge-2')).toBeNull();
    expect(screen.queryByTestId('passed-badge-3')).toBeNull();
  });
});

describe('lead-card ring (R3)', () => {
  it('playing phase with a card down: the leader’s card carries .lead; no live trick-context text', () => {
    const { container } = renderTable({
      view: playingView({ trick: [{ seat: 1, card: '9H', afterReveal: false }], trickLeader: 1 }),
      seats: mkSeats(),
      legal: [],
    });
    expect(container.querySelector('.trick-card.lead')).not.toBeNull();
    expect(screen.queryByTestId('trick-context')).toBeNull(); // live who-led chip removed
  });

  it('bidding phase: no lead ring, no trick-context chip', () => {
    const { container } = renderTable({ view: mkView(), seats: mkSeats() });
    expect(container.querySelector('.trick-card.lead')).toBeNull();
    expect(screen.queryByTestId('trick-context')).toBeNull();
  });
});
