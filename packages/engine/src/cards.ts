import { type CardId, type Rank, type Suit, RANKS, SUITS } from './types';

export const suitOf = (c: CardId): Suit => c.slice(-1) as Suit;
export const rankOf = (c: CardId): Rank => c.slice(0, -1) as Rank;

const POINTS: Record<Rank, number> = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0, '8': 0, '7': 0 };

export const cardPoints = (c: CardId): number => POINTS[rankOf(c)];
export const handPoints = (cs: CardId[]): number => cs.reduce((n, c) => n + cardPoints(c), 0);
/** 0 = strongest (Jack). */
export const rankIndex = (c: CardId): number => RANKS.indexOf(rankOf(c));
export const fullDeck = (): CardId[] =>
  SUITS.flatMap((s) => RANKS.map((r) => `${r}${s}` as CardId));
