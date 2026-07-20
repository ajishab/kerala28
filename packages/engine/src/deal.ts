import { fullDeck } from './cards';
import { seedFrom, shuffle } from './rng';
import { nextSeat, type Seat } from './types';
import type { GameEvent, GameState } from './state';

export function dealNewHand(s: GameState): GameEvent[] {
  const [deck, rngState] = shuffle(fullDeck(), s.rngState);
  s.rngState = rngState;
  s.hands = [deck.slice(0, 4), deck.slice(4, 8), deck.slice(8, 12), deck.slice(12, 16)] as GameState['hands'];
  s.stock = deck.slice(16);
  s.phase = 'bidding';
  s.turn = nextSeat(s.dealer);
  s.highBid = null;
  s.passed = [false, false, false, false];
  s.trumpCard = null;
  s.trumpRevealed = false;
  s.mustPlayTrump = null;
  s.trickLeader = s.turn;
  s.trick = [];
  s.captured = [[], []];
  s.trickCounts = [0, 0];
  const events: GameEvent[] = [{ type: 'hand_started', hand: s.handNumber, dealer: s.dealer }];
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    events.push({ type: 'dealt', seat, cards: [...s.hands[seat]], visibleTo: seat });
  }
  return events;
}

/** `startDealer` seeds who deals the first hand (default 0). A rematch passes
 *  the seat after the previous match's last dealer so the deal keeps passing
 *  between matches instead of resetting to seat 0 every time. turn/trickLeader
 *  are re-derived by dealNewHand from the dealer, so setting them here is only
 *  for a consistent pre-deal snapshot. */
export function createGame(
  target: 1 | 3 | 6,
  seed: string,
  startDealer: Seat = 0,
): { state: GameState; events: GameEvent[] } {
  const state: GameState = {
    target,
    rngState: seedFrom(seed),
    scores: [0, 0],
    handNumber: 1,
    dealer: startDealer,
    phase: 'bidding',
    hands: [[], [], [], []],
    stock: [],
    turn: nextSeat(startDealer),
    highBid: null,
    passed: [false, false, false, false],
    trumpCard: null,
    trumpRevealed: false,
    mustPlayTrump: null,
    trickLeader: nextSeat(startDealer),
    trick: [],
    captured: [[], []],
    trickCounts: [0, 0],
    lastHandResult: null,
    winner: null,
  };
  const events = dealNewHand(state);
  return { state, events };
}
