import { rankOf, suitOf, type CardId, type Rank, type Suit } from '@kerala28/engine';

export const SUIT_GLYPH: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_NAME: Record<Suit, string> = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
export const SUIT_COLOR: Record<Suit, 'black' | 'red'> = { S: 'black', H: 'red', D: 'red', C: 'black' };

/** Display copy of the point table. The engine's cardPoints is authoritative;
 *  tests reconcile the two and the fixed 28 total (spec §10). */
export const RANK_POINTS: Record<Rank, number> = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0, '8': 0, '7': 0 };
export const TOTAL_POINTS = 28;

/** Standard-28 "Honours" band (spec R2): a 20–24 contract. Label only —
 *  scoring already handles this tier in the engine. */
export const isHonoursBid = (bid: number): boolean => bid >= 20 && bid <= 24;

export const cardLabel = (c: CardId): string => `${rankOf(c)}${SUIT_GLYPH[suitOf(c)]}`;

/** Fan order: suits grouped in alternating colors (S, H, C, D), conventional
 *  face-value high-to-low (A,K,Q,J,10,9,8,7) inside each suit — NOT the
 *  engine's trick-strength order (J-high), which would scramble the fan into
 *  an unreadable hand display. Returns a new array. */
const SUIT_ORDER: Record<Suit, number> = { S: 0, H: 1, C: 2, D: 3 };
const DISPLAY_RANK_ORDER: Record<Rank, number> = { A: 0, K: 1, Q: 2, J: 3, '10': 4, '9': 5, '8': 6, '7': 7 };
export function displaySort(hand: CardId[]): CardId[] {
  return [...hand].sort(
    (a, b) =>
      SUIT_ORDER[suitOf(a)] - SUIT_ORDER[suitOf(b)] || DISPLAY_RANK_ORDER[rankOf(a)] - DISPLAY_RANK_ORDER[rankOf(b)],
  );
}
