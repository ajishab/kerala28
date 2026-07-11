import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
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

  it('ends the auction after three consecutive passes', () => {
    let s = createGame(6, 'bid-1').state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;
    expect(s.phase).toBe('bidding');
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
    expect(s.phase).toBe('trump_selection');
    expect(s.turn).toBe(1);
  });

  it('a raise resets the pass count and passed players may re-enter', () => {
    let s = createGame(6, 'bid-1').state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 3, value: 15 })).state;
    expect(s.passes).toBe(0);
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 1 })).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 2, value: 16 })).state; // re-entry after passing
    expect(s.highBid).toEqual({ seat: 2, value: 16 });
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
