import type { CardId, Seat, Team } from './types';

export type Phase = 'bidding' | 'trump_selection' | 'second_bid' | 'playing' | 'match_complete';

export interface PlayRecord {
  seat: Seat;
  card: CardId;
  afterReveal: boolean;
}

export interface HandResult {
  hand: number;
  bidder: Seat;
  bid: number;
  points: number;
  made: boolean;
  delta: number;
  cot: boolean;
}

export interface GameState {
  target: number;
  rngState: number;
  scores: [number, number];
  handNumber: number;
  dealer: Seat;
  phase: Phase;
  hands: [CardId[], CardId[], CardId[], CardId[]];
  stock: CardId[];
  turn: Seat;
  highBid: { seat: Seat; value: number } | null;
  passed: [boolean, boolean, boolean, boolean];
  trumpCard: CardId | null;
  trumpRevealed: boolean;
  mustPlayTrump: Seat | null;
  trickLeader: Seat;
  trick: PlayRecord[];
  captured: [CardId[], CardId[]];
  trickCounts: [number, number];
  lastHandResult: HandResult | null;
  winner: Team | null;
}

export type GameEvent =
  | { type: 'hand_started'; hand: number; dealer: Seat }
  | { type: 'dealt'; seat: Seat; cards: CardId[]; visibleTo: Seat }
  | { type: 'bid'; seat: Seat; value: number }
  | { type: 'passed'; seat: Seat }
  | { type: 'redealt'; seat: Seat }
  | { type: 'trump_set'; seat: Seat }
  | { type: 'raised'; seat: Seat; value: number }
  | { type: 'trump_revealed'; card: CardId; by: Seat; auto: boolean }
  | { type: 'played'; seat: Seat; card: CardId }
  | { type: 'trick_won'; seat: Seat; points: number }
  | { type: 'hand_scored'; result: HandResult }
  | { type: 'match_won'; team: Team };

export type Move =
  | { type: 'BID'; seat: Seat; value: number }
  | { type: 'PASS'; seat: Seat }
  | { type: 'REDEAL'; seat: Seat }
  | { type: 'SET_TRUMP'; seat: Seat; card: CardId }
  | { type: 'RAISE'; seat: Seat; value: number }
  | { type: 'DECLINE'; seat: Seat }
  | { type: 'CALL_TRUMP'; seat: Seat }
  | { type: 'PLAY'; seat: Seat; card: CardId };

export type MoveResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: string };
