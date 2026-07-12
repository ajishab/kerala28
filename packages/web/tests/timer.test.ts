import { describe, expect, it } from 'vitest';
import { secondsLeft, timerFraction, TURN_MS } from '../src/timer';

describe('cosmetic turn timer', () => {
  it('fraction runs 1 → 0 and clamps', () => {
    expect(timerFraction(1000, 1000)).toBe(1);
    expect(timerFraction(1000, 1000 + TURN_MS / 2)).toBeCloseTo(0.5);
    expect(timerFraction(1000, 1000 + TURN_MS)).toBe(0);
    expect(timerFraction(1000, 1000 + TURN_MS * 2)).toBe(0); // server already auto-played
    expect(timerFraction(1000, 500)).toBe(1); // clock skew — clamp high
  });

  it('secondsLeft ceils and floors at 0', () => {
    expect(secondsLeft(0, 0)).toBe(45);
    expect(secondsLeft(0, 44_100)).toBe(1);
    expect(secondsLeft(0, 45_000)).toBe(0);
    expect(secondsLeft(0, 99_000)).toBe(0);
  });
});
