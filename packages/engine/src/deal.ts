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
  s.passes = 0;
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

export function createGame(target: 1 | 3 | 6, seed: string): { state: GameState; events: GameEvent[] } {
  const state: GameState = {
    target,
    rngState: seedFrom(seed),
    scores: [0, 0],
    handNumber: 1,
    dealer: 0,
    phase: 'bidding',
    hands: [[], [], [], []],
    stock: [],
    turn: 1,
    highBid: null,
    passes: 0,
    trumpCard: null,
    trumpRevealed: false,
    mustPlayTrump: null,
    trickLeader: 1,
    trick: [],
    captured: [[], []],
    trickCounts: [0, 0],
    lastHandResult: null,
    winner: null,
  };
  const events = dealNewHand(state);
  return { state, events };
}
