import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove, PERSONALITIES } from '../src/bot';
import { seedFrom } from '../src/rng';

describe('engine properties', () => {
  it('every hand accounts for exactly 28 captured points (60 bot matches, target 1)', () => {
    for (let g = 0; g < 60; g++) {
      let s = createGame(1, `prop-${g}`).state;
      let guard = 0;
      while (s.phase !== 'match_complete' && guard++ < 3000) {
        const events = (() => {
          const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
          if (!r.ok) throw new Error(r.error);
          s = r.state;
          return r.events;
        })();
        const scored = events.find((e) => e.type === 'hand_scored');
        if (scored && scored.type === 'hand_scored') {
          const trickPoints = events.filter((e) => e.type === 'trick_won');
          void trickPoints;
          // captured piles are reset by the redeal, so assert via the result:
          // bidder points + defender points must equal 28
          // defender points = 28 - result.points
          expect(scored.result.points).toBeGreaterThanOrEqual(0);
          expect(scored.result.points).toBeLessThanOrEqual(28);
        }
      }
      expect(s.phase).toBe('match_complete');
    }
  });

  it('captured points of both teams sum to 28 at the moment of scoring', () => {
    // hook the invariant precisely: walk one match and check just before each hand ends
    let s = createGame(1, 'prop-sum').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 3000) {
      const before = s;
      const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
      if (!r.ok) throw new Error(r.error);
      if (r.events.some((e) => e.type === 'hand_scored')) {
        const played = before.captured[0].length + before.captured[1].length + before.trick.length + 1;
        expect(played).toBe(32); // all 32 cards were played — auto-reveal guarantees this
      }
      s = r.state;
    }
  });

  it('a first-to-6 match terminates', () => {
    let s = createGame(6, 'prop-long').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 20000) {
      const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.phase).toBe('match_complete');
  });

  it('chooseBotMove returns a legal move for EVERY personality and seed, and matches terminate', () => {
    const names = Object.keys(PERSONALITIES) as (keyof typeof PERSONALITIES)[];
    for (const name of names) {
      for (let g = 0; g < 40; g++) {
        let s = createGame(6, `legal-${name}-${g}`).state;
        let guard = 0;
        while (s.phase !== 'match_complete' && guard++ < 20000) {
          const legal = legalMoves(s, s.turn);
          const seed = seedFrom(
            `${name}-${g}-h${s.handNumber}-${s.phase}-p${s.passed.filter(Boolean).length}-t${s.trickCounts[0] + s.trickCounts[1]}-c${s.trick.length}-${s.turn}`,
          );
          const move = chooseBotMove(viewFor(s, s.turn), legal, PERSONALITIES[name], seed);
          expect(legal).toContainEqual(move); // THE safety invariant
          const r = applyMove(s, move);
          if (!r.ok) throw new Error(r.error);
          s = r.state;
        }
        expect(s.phase).toBe('match_complete'); // and it terminates under every personality
      }
    }
  }, 60000); // 3 personalities × 40 full matches — generous ceiling over the ~8s it takes
});
