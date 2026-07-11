import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { legalMoves } from '../src/legal';

describe('legalMoves', () => {
  it('offers the opener bids (and possibly redeal) but never PASS', () => {
    const { state } = createGame(6, 'lm-1');
    const moves = legalMoves(state, 1);
    expect(moves.some((m) => m.type === 'PASS')).toBe(false);
    expect(moves.filter((m) => m.type === 'BID')).toHaveLength(15); // 14..28
  });

  it('returns nothing for a seat not on turn', () => {
    const { state } = createGame(6, 'lm-1');
    expect(legalMoves(state, 2)).toEqual([]);
  });
});
