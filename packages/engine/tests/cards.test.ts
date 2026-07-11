import { describe, it, expect } from 'vitest';
import { fullDeck, cardPoints, handPoints, rankIndex, suitOf, rankOf } from '../src/cards';
import { nextSeat, teamOf } from '../src/types';

describe('cards', () => {
  it('builds a 32-card deck totalling 28 points', () => {
    const deck = fullDeck();
    expect(deck).toHaveLength(32);
    expect(new Set(deck).size).toBe(32);
    expect(handPoints(deck)).toBe(28);
  });

  it('scores J=3, 9=2, A=1, 10=1, others 0', () => {
    expect(cardPoints('JS')).toBe(3);
    expect(cardPoints('9H')).toBe(2);
    expect(cardPoints('AD')).toBe(1);
    expect(cardPoints('10C')).toBe(1);
    expect(cardPoints('KS')).toBe(0);
    expect(cardPoints('7C')).toBe(0);
  });

  it('ranks J > 9 > A > 10 > K > Q > 8 > 7', () => {
    const order = ['JS', '9S', 'AS', '10S', 'KS', 'QS', '8S', '7S'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(rankIndex(order[i]!)).toBeLessThan(rankIndex(order[i + 1]!));
    }
  });

  it('parses 10-cards correctly', () => {
    expect(suitOf('10H')).toBe('H');
    expect(rankOf('10H')).toBe('10');
  });

  it('advances seats counter-clockwise and pairs opposite seats', () => {
    expect(nextSeat(3)).toBe(0);
    expect(teamOf(0)).toBe(teamOf(2));
    expect(teamOf(1)).toBe(teamOf(3));
    expect(teamOf(0)).not.toBe(teamOf(1));
  });
});
