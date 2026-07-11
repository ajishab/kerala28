import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { seedFrom, nextFloat } from '../src/rng';
import type { CardId, Seat } from '../src/types';
import type { GameState } from '../src/state';

const CARD_RE = /^(J|9|A|10|K|Q|8|7)[SHDC]$/;

/** Collect every card-shaped string in a JSON-serializable value. */
function cardsIn(value: unknown): Set<string> {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string' && CARD_RE.test(v)) found.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  return found;
}

function allowedCards(s: GameState, seat: Seat): Set<string> {
  const allowed = new Set<string>(s.hands[seat]);
  for (const p of s.trick) allowed.add(p.card);
  for (const pile of s.captured) for (const c of pile) allowed.add(c);
  const bidder = s.highBid?.seat;
  if (s.trumpCard && (s.trumpRevealed || seat === bidder)) allowed.add(s.trumpCard);
  return allowed;
}

describe('redaction invariant (security-critical)', () => {
  it('holds at every step of random full matches (1000+ hands)', { timeout: 60_000 }, () => {
    let rs = seedFrom('redact-sweep');
    let handsScored = 0;
    for (let g = 0; handsScored <= 1000 && g < 2000; g++) {
      let s = createGame(6, `redact-${g}`).state;
      let guard = 0;
      while (s.phase !== 'match_complete' && guard++ < 2000) {
        for (const seat of [0, 1, 2, 3] as Seat[]) {
          const view = viewFor(s, seat);
          const leaked = [...cardsIn(view)].filter((c) => !allowedCards(s, seat).has(c as CardId));
          expect(leaked, `seat ${seat} leaked ${leaked.join(',')} in phase ${s.phase}`).toEqual([]);
        }
        const moves = legalMoves(s, s.turn);
        expect(moves.length).toBeGreaterThan(0);
        let v: number;
        [v, rs] = nextFloat(rs);
        const r = applyMove(s, moves[Math.floor(v * moves.length)]!);
        if (!r.ok) throw new Error(r.error);
        handsScored += r.events.filter((e) => e.type === 'hand_scored').length;
        s = r.state;
      }
      // The negative-cutoff (cut) rule guarantees termination even under
      // uniform-random play: only the bidder team's score moves each hand,
      // and it must eventually hit +target or -target.
      expect(s.phase).toBe('match_complete');
    }
    // Non-vacuity: the sweep must cycle bidding -> trump_selection -> playing
    // -> scoring -> redeal many times across many matches.
    expect(handsScored).toBeGreaterThan(1000);
  });

  it('view basics: own hand, counts, bidder-only trump card', () => {
    const s = createGame(6, 'rv-1').state;
    const v1 = viewFor(s, 1);
    expect(v1.hand).toEqual(s.hands[1]);
    expect(v1.handCounts).toEqual([4, 4, 4, 4]);
    expect(v1.trumpSuit).toBeNull();
    expect(v1.myTrumpCard).toBeNull();
  });
});
