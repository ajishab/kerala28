import { cardPoints, fullDeck, handPoints, RANKS } from '@kerala28/engine';
import { describe, expect, it } from 'vitest';
import { cardLabel, displaySort, RANK_POINTS, SUIT_COLOR, SUIT_GLYPH, TOTAL_POINTS } from '../src/cards';

describe('card constants reconcile with the engine', () => {
  it('the full deck totals exactly 28 points (the game is named after it)', () => {
    expect(handPoints(fullDeck())).toBe(TOTAL_POINTS);
    expect(TOTAL_POINTS).toBe(28);
  });

  it('RANK_POINTS matches engine cardPoints for every rank', () => {
    for (const r of RANKS) {
      expect(RANK_POINTS[r]).toBe(cardPoints(`${r}S`));
    }
  });

  it('glyphs and colors', () => {
    expect(SUIT_GLYPH.S).toBe('♠');
    expect(SUIT_GLYPH.H).toBe('♥');
    expect(SUIT_GLYPH.D).toBe('♦');
    expect(SUIT_GLYPH.C).toBe('♣');
    expect(SUIT_COLOR.H).toBe('red');
    expect(SUIT_COLOR.D).toBe('red');
    expect(SUIT_COLOR.S).toBe('black');
    expect(SUIT_COLOR.C).toBe('black');
  });
});

describe('display helpers', () => {
  it('cardLabel', () => {
    expect(cardLabel('JS')).toBe('J♠');
    expect(cardLabel('10H')).toBe('10♥');
  });

  it('displaySort groups suits in alternating colors (S,H,C,D) with J-high rank order', () => {
    expect(displaySort(['7C', 'JS', '10H', '9S', 'AD', 'QH'])).toEqual(['JS', '9S', 'QH', '10H', '7C', 'AD']);
  });

  it('displaySort does not mutate its input', () => {
    const hand = ['7C', 'JS'] as const;
    const input = [...hand];
    displaySort(input);
    expect(input).toEqual([...hand]);
  });
});
