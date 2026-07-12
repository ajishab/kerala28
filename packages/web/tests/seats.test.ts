import { describe, expect, it } from 'vitest';
import { posFor, seatAt } from '../src/seats';

describe('fixed portrait seating (self bottom, CCW: next seat left)', () => {
  it('all four rotations', () => {
    for (const self of [0, 1, 2, 3] as const) {
      expect(posFor(self, self)).toBe('bottom');
      expect(posFor(self, ((self + 1) % 4) as 0 | 1 | 2 | 3)).toBe('left');
      expect(posFor(self, ((self + 2) % 4) as 0 | 1 | 2 | 3)).toBe('top');   // partner
      expect(posFor(self, ((self + 3) % 4) as 0 | 1 | 2 | 3)).toBe('right');
    }
  });

  it('seatAt inverts posFor', () => {
    for (const self of [0, 1, 2, 3] as const) {
      for (const other of [0, 1, 2, 3] as const) {
        expect(seatAt(self, posFor(self, other))).toBe(other);
      }
    }
  });
});
