import { describe, expect, it } from 'vitest';
import { errorCopy, FORMATS, formatLabel, isFormat } from '../src/format';

describe('formats', () => {
  it('exactly three formats, matching the server contract 1|3|6', () => {
    expect(FORMATS.map((f) => f.format)).toEqual([1, 3, 6]);
  });
  it('labels', () => {
    expect(formatLabel(1)).toBe('Single hand');
    expect(formatLabel(3)).toBe('Short match');
    expect(formatLabel(6)).toBe('Full match');
  });
  it('isFormat narrows', () => {
    expect(isFormat(1)).toBe(true);
    expect(isFormat(3)).toBe(true);
    expect(isFormat(6)).toBe(true);
    expect(isFormat(2)).toBe(false);
    expect(isFormat('3')).toBe(false);
  });
});

describe('errorCopy', () => {
  it('maps every documented engine rejection code to human copy', () => {
    const codes = [
      'bad_message', 'bad_phase', 'not_your_turn', 'invalid_bid', 'opener_must_bid',
      'redeal_not_available', 'redeal_requires_zero_points', 'card_not_in_hand',
      'must_follow_suit', 'must_play_trump_after_call', 'bidder_cannot_lead_trump',
      'trump_already_revealed', 'cannot_call_when_leading', 'rate_limited',
    ];
    for (const c of codes) {
      const copy = errorCopy(c);
      expect(copy).not.toContain(c); // human words, not the raw code
      expect(copy.length).toBeGreaterThan(8);
    }
  });
  it('unknown codes fall back without crashing', () => {
    expect(errorCopy('mystery_code_42')).toContain('mystery_code_42');
  });
});
