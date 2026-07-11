import { describe, it, expect } from 'vitest';
import { seedFrom, nextFloat, shuffle } from '../src/rng';
import { fullDeck } from '../src/cards';

describe('rng', () => {
  it('is deterministic for the same seed', () => {
    const a = shuffle(fullDeck(), seedFrom('game-1'));
    const b = shuffle(fullDeck(), seedFrom('game-1'));
    expect(a[0]).toEqual(b[0]);
    expect(a[1]).toBe(b[1]);
  });

  it('differs across seeds and preserves the multiset', () => {
    const [a] = shuffle(fullDeck(), seedFrom('game-1'));
    const [b] = shuffle(fullDeck(), seedFrom('game-2'));
    expect(a).not.toEqual(b);
    expect([...a].sort()).toEqual([...fullDeck()].sort());
  });

  it('nextFloat returns [0,1) and advances state', () => {
    const [v, s2] = nextFloat(seedFrom('x'));
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
    expect(s2).not.toBe(seedFrom('x'));
  });
});
