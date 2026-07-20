import type { GameEvent, Move, SeatView } from '@kerala28/engine';
import type { SeatInfo, ServerMsg } from '../../src/protocol';

/** Canonical fixtures shared by tableStore/table-render/interactions/endgame
 *  tests. Defaults: seat 0 = "You", bidding just opened, dealer 3. */

export function mkSeats(overrides: Partial<SeatInfo>[] = []): SeatInfo[] {
  const handles = ['You', 'Thankachen', 'Kuriakose', 'Thankamma'] as const;
  return ([0, 1, 2, 3] as const).map((seat) => ({
    seat,
    handle: handles[seat],
    occupied: true,
    connected: true,
    isBot: seat !== 0,
    botControlled: false,
    ...overrides.find((o) => o.seat === seat),
  }));
}

export function mkView(over: Partial<SeatView> = {}): SeatView {
  return {
    seat: 0,
    phase: 'bidding',
    turn: 0,
    dealer: 3,
    handNumber: 1,
    target: 1,
    scores: [0, 0],
    hand: ['JH', '9H', 'AS', '7C'],
    handCounts: [4, 4, 4, 4],
    highBid: null,
    passed: [false, false, false, false],
    trumpSet: false,
    trumpRevealed: false,
    trumpSuit: null,
    myTrumpCard: null,
    mustPlayTrump: false,
    trickLeader: 0,
    trick: [],
    trickCounts: [0, 0],
    capturedPoints: [0, 0],
    lastHandResult: null,
    winner: null,
    ...over,
  };
}

export const stateMsg = (view: SeatView, legal: Move[] = [], seats: SeatInfo[] = mkSeats()): ServerMsg => ({
  type: 'state',
  v: 1,
  view,
  seats,
  legal,
});

export const eventsMsg = (
  events: GameEvent[],
  view: SeatView,
  legal: Move[] = [],
  seats: SeatInfo[] = mkSeats(),
): ServerMsg => ({ type: 'events', v: 1, events, view, seats, legal });

/** A mid-hand playing view where seat 0 may play hearts (legal enumerates them). */
export function playingView(over: Partial<SeatView> = {}): SeatView {
  return mkView({
    phase: 'playing',
    turn: 0,
    highBid: { seat: 0, value: 16 },
    trumpSet: true,
    myTrumpCard: 'AS',
    hand: ['JH', '9H', '10H', '8H', '7C', '8C', 'QC'],
    handCounts: [7, 8, 8, 8],
    ...over,
  });
}

export const playingLegal: Move[] = [
  { type: 'PLAY', seat: 0, card: 'JH' },
  { type: 'PLAY', seat: 0, card: '9H' },
  { type: 'PLAY', seat: 0, card: '10H' },
  { type: 'PLAY', seat: 0, card: '8H' },
];
