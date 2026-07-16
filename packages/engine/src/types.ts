export type Suit = 'S' | 'H' | 'D' | 'C';
export type Rank = 'J' | '9' | 'A' | '10' | 'K' | 'Q' | '8' | '7';
export type CardId = `${Rank}${Suit}`;
export type Seat = 0 | 1 | 2 | 3;
export type Team = 0 | 1;

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
/** High → low trick strength. */
export const RANKS: readonly Rank[] = ['J', '9', 'A', '10', 'K', 'Q', '8', '7'];

export const teamOf = (s: Seat): Team => (s % 2) as Team;
/** Turn progression; this ordering IS the counter-clockwise direction. */
export const nextSeat = (s: Seat): Seat => ((s + 1) % 4) as Seat;
/** The teammate across the table (seats 0↔2, 1↔3). */
export const partnerOf = (s: Seat): Seat => ((s + 2) % 4) as Seat;
