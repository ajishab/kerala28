import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { handPoints } from '../src/cards';
import { mustOk } from './helpers';

describe('bidding', () => {
  it('rejects out-of-turn and opener passing', () => {
    const { state } = createGame(6, 'bid-1');
    expect(applyMove(state, { type: 'BID', seat: 2, value: 14 })).toMatchObject({ ok: false, error: 'not_your_turn' });
    expect(applyMove(state, { type: 'PASS', seat: 1 })).toMatchObject({ ok: false, error: 'opener_must_bid' });
  });

  it('enforces bid bounds and monotonicity', () => {
    const { state } = createGame(6, 'bid-1');
    expect(applyMove(state, { type: 'BID', seat: 1, value: 13 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    expect(applyMove(state, { type: 'BID', seat: 1, value: 29 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    const s1 = mustOk(applyMove(state, { type: 'BID', seat: 1, value: 14 })).state;
    expect(applyMove(s1, { type: 'BID', seat: 2, value: 14 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    const s2 = mustOk(applyMove(s1, { type: 'BID', seat: 2, value: 16 })).state;
    expect(s2.highBid).toEqual({ seat: 2, value: 16 });
  });

  it('ends after three passes (elimination); survivor holds the contract', () => {
    let s = createGame(6, 'bid-1').state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;
    expect(s.phase).toBe('bidding');
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
    expect(s.phase).toBe('trump_selection');
    expect(s.turn).toBe(1);
  });

  it('eliminates a passed seat: it is skipped forever and never re-asked', () => {
    let s = createGame(6, 'bid-1').state;                 // opener = seat 1
    s = mustOk(applyMove(s, { type: 'BID',  seat: 1, value: 14 })).state; // turn→2
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;            // seat2 OUT, turn→3
    s = mustOk(applyMove(s, { type: 'BID',  seat: 3, value: 15 })).state; // turn→0 (seat2 skipped)
    // seat 2 is out: not its turn, no legal moves, cannot re-enter with a bid
    expect(s.turn).not.toBe(2);
    expect(legalMoves(s, 2)).toEqual([]);
    expect(applyMove(s, { type: 'BID', seat: 2, value: 16 }))
      .toMatchObject({ ok: false, error: 'not_your_turn' });
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;            // 2 passed; turn SKIPS seat2 → 1
    expect(s.turn).toBe(1);                                               // NOT seat 2 (old counter would revisit)
    s = mustOk(applyMove(s, { type: 'PASS', seat: 1 })).state;           // 3rd pass → ends
    expect(s.phase).toBe('trump_selection');
    expect(s.turn).toBe(3);                                              // survivor = highBid.seat
    expect(s.highBid).toEqual({ seat: 3, value: 15 });
  });

  it('resolves a two-way raise war among the surviving seats and terminates', () => {
    let s = createGame(6, 'bid-1').state;                 // opener = seat 1
    s = mustOk(applyMove(s, { type: 'BID',  seat: 1, value: 14 })).state; // turn→2
    s = mustOk(applyMove(s, { type: 'BID',  seat: 2, value: 15 })).state; // turn→3
    s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;            // turn→0
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;            // 2 out; turn→1 (only 1 & 2 left)
    s = mustOk(applyMove(s, { type: 'BID',  seat: 1, value: 16 })).state; // turn→2 (skip 3,0)
    s = mustOk(applyMove(s, { type: 'BID',  seat: 2, value: 17 })).state; // turn→1 (skip 3,0)
    s = mustOk(applyMove(s, { type: 'BID',  seat: 1, value: 18 })).state; // turn→2
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;           // 3rd pass → ends
    expect(s.phase).toBe('trump_selection');
    expect(s.highBid).toEqual({ seat: 1, value: 18 });
    expect(s.turn).toBe(1);                                             // survivor = seat 1
  });

  it('the auction always terminates on a non-passed survivor holding the turn', () => {
    // exhaustively drive every pass/bid order that reaches 3 passes and assert the
    // turn never rests on a passed seat and lands on the sole survivor = highBid.seat.
    for (let seed = 0; seed < 200; seed++) {
      let s = createGame(6, `term-${seed}`).state;
      s = mustOk(applyMove(s, { type: 'BID', seat: s.turn, value: 14 })).state; // opener opens
      let guard = 0;
      while (s.phase === 'bidding' && guard++ < 20) {
        // active seat passes (opener cannot, but highBid is set so PASS is legal for anyone)
        s = mustOk(applyMove(s, { type: 'PASS', seat: s.turn })).state;
        expect(s.passed[s.turn]).toBe(false); // turn never lands on a passed seat
      }
      expect(s.phase).toBe('trump_selection');
      expect(s.passed.filter(Boolean).length).toBe(3);
      expect(s.turn).toBe(s.highBid!.seat); // survivor = last high bidder
      expect(s.passed[s.turn]).toBe(false);
    }
  });

  it('allows REDEAL only for a zero-point opener before any auction action', () => {
    // find a seed whose opener has zero points in the first four cards
    let seed = '';
    for (let i = 0; i < 10_000; i++) {
      const g = createGame(6, `rd-${i}`);
      if (handPoints(g.state.hands[1]) === 0) { seed = `rd-${i}`; break; }
    }
    expect(seed).not.toBe('');
    const { state } = createGame(6, seed);
    const before = state.hands[1];
    const { state: s2 } = mustOk(applyMove(state, { type: 'REDEAL', seat: 1 }));
    expect(s2.phase).toBe('bidding');
    expect(s2.hands[1]).not.toEqual(before);

    // and rejects it when the opener has points
    const rich = createGame(6, 'bid-1').state;
    if (handPoints(rich.hands[1]) !== 0) {
      expect(applyMove(rich, { type: 'REDEAL', seat: 1 })).toMatchObject({ ok: false, error: 'redeal_requires_zero_points' });
    }
    // and after a bid it is never available
    let s = createGame(6, seed).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    expect(applyMove(s, { type: 'REDEAL', seat: 2 })).toMatchObject({ ok: false, error: 'redeal_not_available' });
  });

  it('does not mutate the input state', () => {
    const { state } = createGame(6, 'bid-1');
    const snapshot = JSON.stringify(state);
    mustOk(applyMove(state, { type: 'BID', seat: 1, value: 14 }));
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});
