import { handPoints, suitOf } from './cards';
import type { CardId, Seat, Suit, Team } from './types';
import type { GameEvent, GameState, HandResult, Phase } from './state';

export interface SeatView {
  seat: Seat; phase: Phase; turn: Seat; dealer: Seat;
  handNumber: number; target: number; scores: [number, number];
  hand: CardId[]; handCounts: [number, number, number, number];
  highBid: { seat: Seat; value: number } | null;
  passed: [boolean, boolean, boolean, boolean];
  trumpSet: boolean; trumpRevealed: boolean;
  trumpSuit: Suit | null;
  myTrumpCard: CardId | null;
  mustPlayTrump: boolean;
  trickLeader: Seat;
  trick: { seat: Seat; card: CardId; afterReveal: boolean }[];
  trickCounts: [number, number];
  capturedPoints: [number, number];
  lastHandResult: HandResult | null;
  winner: Team | null;
}

/** Transport rule: send an event to a seat iff this returns true. `dealt`
 *  events are private to their recipient; everything else is public. */
export function eventVisibleTo(e: GameEvent, seat: Seat): boolean {
  return e.type !== 'dealt' || e.visibleTo === seat;
}

export function viewFor(s: GameState, seat: Seat): SeatView {
  const bidder = s.highBid?.seat ?? null;
  const concealedVisible = s.trumpCard !== null && (s.trumpRevealed || seat === bidder);
  return {
    seat,
    phase: s.phase,
    turn: s.turn,
    dealer: s.dealer,
    handNumber: s.handNumber,
    target: s.target,
    scores: [...s.scores],
    hand: [...s.hands[seat]],
    handCounts: s.hands.map((h) => h.length) as SeatView['handCounts'],
    highBid: s.highBid ? { ...s.highBid } : null,
    passed: [...s.passed],   // PUBLIC — every player sees who dropped out
    trumpSet: s.trumpCard !== null,
    trumpRevealed: s.trumpRevealed,
    trumpSuit: s.trumpRevealed && s.trumpCard ? suitOf(s.trumpCard) : null,
    myTrumpCard: !s.trumpRevealed && concealedVisible ? s.trumpCard : null,
    mustPlayTrump: s.mustPlayTrump === seat,
    trickLeader: s.trickLeader,
    trick: s.trick.map((p) => ({ ...p })),
    trickCounts: [...s.trickCounts],
    capturedPoints: [handPoints(s.captured[0]), handPoints(s.captured[1])],
    lastHandResult: s.lastHandResult ? { ...s.lastHandResult } : null,
    winner: s.winner,
  };
}
