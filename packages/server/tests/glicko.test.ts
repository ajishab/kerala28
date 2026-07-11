import { describe, it, expect } from 'vitest';
import { DEFAULT_RATING, glicko2Update, ratedMatchUpdate, type RatedPlayer } from '../src/glicko';

describe('glicko2Update', () => {
  it('reproduces the golden example from Glickman (2022), §Example calculation', () => {
    // Player r=1500 RD=200 vol=0.06 beats 1400/30, loses to 1550/100, loses to 1700/300
    const out = glicko2Update({ rating: 1500, rd: 200, vol: 0.06 }, [
      { rating: 1400, rd: 30, score: 1 },
      { rating: 1550, rd: 100, score: 0 },
      { rating: 1700, rd: 300, score: 0 },
    ]);
    expect(out.rating).toBeCloseTo(1464.06, 1);
    expect(out.rd).toBeCloseTo(151.52, 1);
    expect(out.vol).toBeCloseTo(0.05999, 4);
  });

  it('no games: rating unchanged, RD drifts up but caps at 350', () => {
    const idle = glicko2Update({ rating: 1600, rd: 100, vol: 0.06 }, []);
    expect(idle.rating).toBe(1600);
    expect(idle.rd).toBeGreaterThan(100);
    const maxed = glicko2Update(DEFAULT_RATING, []);
    expect(maxed.rd).toBeLessThanOrEqual(350);
  });

  it('winning raises rating; losing lowers it; higher RD moves further', () => {
    const opp = { rating: 1500, rd: 100, score: 1 as const };
    const confident = glicko2Update({ rating: 1500, rd: 50, vol: 0.06 }, [opp]);
    const uncertain = glicko2Update({ rating: 1500, rd: 300, vol: 0.06 }, [opp]);
    expect(confident.rating).toBeGreaterThan(1500);
    expect(uncertain.rating).toBeGreaterThan(1500);
    expect(uncertain.rating - 1500).toBeGreaterThan(confident.rating - 1500);
    const loss = glicko2Update({ rating: 1500, rd: 100, vol: 0.06 }, [{ rating: 1500, rd: 100, score: 0 }]);
    expect(loss.rating).toBeLessThan(1500);
  });
});

function player(userId: string, rating = 1500, rd = 200, abandoned = false): RatedPlayer {
  return { userId, rating: { rating, rd, vol: 0.06 }, abandoned };
}

describe('ratedMatchUpdate (team pooling + abandonment)', () => {
  it('winners gain, losers lose, all four move', () => {
    const out = ratedMatchUpdate(
      [
        [player('w1'), player('w2')],
        [player('l1'), player('l2')],
      ],
      0,
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.w1!.rating).toBeGreaterThan(1500);
    expect(byId.w2!.rating).toBeGreaterThan(1500);
    expect(byId.l1!.rating).toBeLessThan(1500);
    expect(byId.l2!.rating).toBeLessThan(1500);
  });

  it('pools opponents: beating a stronger team pays more', () => {
    const vsStrong = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('x', 1800), player('y', 1800)],
      ],
      0,
    );
    const vsWeak = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('x', 1200), player('y', 1200)],
      ],
      0,
    );
    const gainStrong = vsStrong.find((o) => o.userId === 'a')!.rating!.rating;
    const gainWeak = vsWeak.find((o) => o.userId === 'a')!.rating!.rating;
    expect(gainStrong).toBeGreaterThan(gainWeak);
  });

  it('abandoner takes a loss even when their team won; partner is untouched', () => {
    const out = ratedMatchUpdate(
      [
        [player('deserter', 1500, 200, true), player('partner')],
        [player('l1'), player('l2')],
      ],
      0, // deserter's team actually WON the table
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.deserter!.rating).toBeLessThan(1500); // rated loss regardless
    expect(byId.partner).toBeNull(); // partner's rating unaffected
    expect(byId.l1!.rating).toBeLessThan(1500); // losers still lose normally
    expect(byId.l2!.rating).toBeLessThan(1500);
  });

  it('abandoner on the losing team: loss for them, partner untouched, winners win normally', () => {
    const out = ratedMatchUpdate(
      [
        [player('w1'), player('w2')],
        [player('deserter', 1500, 200, true), player('partner')],
      ],
      0,
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.w1!.rating).toBeGreaterThan(1500);
    expect(byId.deserter!.rating).toBeLessThan(1500);
    expect(byId.partner).toBeNull();
  });

  it('returns exactly four entries with all userIds', () => {
    const out = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('c'), player('d')],
      ],
      1,
    );
    expect(out.map((o) => o.userId).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
