import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { chooseBotMove } from '../src/bot';
import { eventVisibleTo, viewFor } from '../src/redact';
import { partnerOf } from '../src/types';
import { mustOk, toTrumpSelection } from './helpers';
import type { GameState } from '../src/state';
import type { CardId, Seat } from '../src/types';

const CARD_RE = /(J|9|A|10|K|Q|8|7)[SHDC]/;

/** Drive to the second-bid window: seat 1 is the bidder (toTrumpSelection),
 *  set trump with bid < 28 → phase 'second_bid', turn = bidder (seat 1). */
function toSecondBid(seed: string, bidValue = 14): GameState {
  const s = toTrumpSelection(seed, bidValue);
  const card = s.hands[1][0] as CardId;
  return mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card })).state;
}

describe('second bid — entering the window', () => {
  it('opens after the second deal when the winning bid < 28 (turn = bidder)', () => {
    const s = toSecondBid('sb-open', 14);
    expect(s.phase).toBe('second_bid');
    expect(s.turn).toBe(1); // the winning bidder
    expect(s.highBid).toEqual({ seat: 1, value: 14 });
    // concealed trump + full deal are already in place and untouched
    expect(s.hands[1]).toHaveLength(7);
    expect(s.hands[0]).toHaveLength(8);
    expect(s.trumpCard).not.toBeNull();
    expect(s.trumpRevealed).toBe(false);
  });

  it('skips straight to playing when the bid is 28 (no room to raise)', () => {
    const s = toSecondBid('sb-skip', 28);
    expect(s.phase).toBe('playing');
    expect(s.trickLeader).toBe(1); // nextSeat(dealer=0)
    expect(s.turn).toBe(1);
  });
});

describe('second bid — RAISE', () => {
  it('accepts a raise in [max(24,bid+1)..28] and enters play with the raised contract', () => {
    const s = toSecondBid('sb-raise', 14);
    const { state, events } = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 }));
    expect(state.highBid).toEqual({ seat: 1, value: 24 }); // seat unchanged, value raised
    expect(state.phase).toBe('playing');
    expect(state.trickLeader).toBe(1);
    expect(state.turn).toBe(1);
    expect(events).toContainEqual({ type: 'raised', seat: 1, value: 24 });
  });

  it('enforces the raise range (min = max(24, bid+1), max = 28, integers only)', () => {
    const lo = toSecondBid('sb-lo', 14); // min = 24
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 23 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 29 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 24.5 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 24 })).toMatchObject({ ok: true });

    const hi = toSecondBid('sb-hi', 25); // min = max(24,26) = 26
    expect(applyMove(hi, { type: 'RAISE', seat: 1, value: 25 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(hi, { type: 'RAISE', seat: 1, value: 26 })).toMatchObject({ ok: true });

    const top = toSecondBid('sb-top', 27); // only 28 legal
    expect(applyMove(top, { type: 'RAISE', seat: 1, value: 27 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(top, { type: 'RAISE', seat: 1, value: 28 })).toMatchObject({ ok: true });
  });
});

describe('second bid — DECLINE ordering', () => {
  it('bidder declines → the option passes to the partner, phase stays second_bid', () => {
    const s = toSecondBid('sb-dec', 14);
    const { state } = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 }));
    expect(state.phase).toBe('second_bid');
    expect(state.turn).toBe(partnerOf(1)); // seat 3
  });

  it('partner declines → play begins', () => {
    let s = toSecondBid('sb-dec2', 14);
    s = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state; // → partner (seat 3)
    const { state } = mustOk(applyMove(s, { type: 'DECLINE', seat: 3 }));
    expect(state.phase).toBe('playing');
    expect(state.trickLeader).toBe(1);
    expect(state.turn).toBe(1);
  });

  it('the partner may raise after the bidder declines — the contract seat stays the ORIGINAL bidder', () => {
    let s = toSecondBid('sb-dec3', 14);
    s = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state; // turn → seat 3
    const { state, events } = mustOk(applyMove(s, { type: 'RAISE', seat: 3, value: 25 }));
    expect(state.highBid).toEqual({ seat: 1, value: 25 }); // bidder still seat 1 → bidderTeam unchanged
    expect(events).toContainEqual({ type: 'raised', seat: 3, value: 25 }); // but the RAISER is seat 3
    expect(state.phase).toBe('playing');
  });

  it('only the bidder then the partner may act — opponents never get a turn', () => {
    const s = toSecondBid('sb-turn', 14); // turn = seat 1
    for (const seat of [0, 2, 3] as Seat[]) {
      expect(applyMove(s, { type: 'DECLINE', seat })).toMatchObject({ ok: false, error: 'not_your_turn' });
      expect(applyMove(s, { type: 'RAISE', seat, value: 24 })).toMatchObject({ ok: false, error: 'not_your_turn' });
    }
    // after the bidder declines, turn = seat 3; seat 0/1/2 are now out of turn
    const s2 = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state;
    for (const seat of [0, 1, 2] as Seat[]) {
      expect(applyMove(s2, { type: 'DECLINE', seat })).toMatchObject({ ok: false, error: 'not_your_turn' });
    }
  });

  it('rejects non-window moves inside second_bid', () => {
    const s = toSecondBid('sb-bad', 14);
    expect(applyMove(s, { type: 'BID', seat: 1, value: 20 })).toMatchObject({ ok: false, error: 'bad_phase' });
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: s.hands[1][0]! })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});

describe('second bid — legalMoves', () => {
  it('turn seat gets DECLINE + RAISE(valid range); every other seat gets []', () => {
    const s = toSecondBid('sb-legal', 14); // turn = seat 1, min raise = 24
    const mine = legalMoves(s, 1);
    expect(mine.some((m) => m.type === 'DECLINE')).toBe(true);
    const raises = mine.filter((m) => m.type === 'RAISE').map((m) => (m as { value: number }).value).sort((a, b) => a - b);
    expect(raises).toEqual([24, 25, 26, 27, 28]);
    for (const seat of [0, 2, 3] as Seat[]) expect(legalMoves(s, seat)).toEqual([]);
  });

  it('the raise range shrinks as the current bid rises', () => {
    const s = toSecondBid('sb-legal2', 26); // min raise = max(24,27) = 27
    const raises = legalMoves(s, 1).filter((m) => m.type === 'RAISE').map((m) => (m as { value: number }).value).sort((a, b) => a - b);
    expect(raises).toEqual([27, 28]);
  });
});

describe('second bid — bots and redaction', () => {
  it('a bot always DECLINEs in the window (never raises the stakes)', () => {
    const s = toSecondBid('sb-bot', 14);
    const move = chooseBotMove(viewFor(s, 1), legalMoves(s, 1));
    expect(move).toEqual({ type: 'DECLINE', seat: 1 });
  });

  it('leaks nothing hidden: trump concealed to non-bidders; raised event is public and card-free', () => {
    const s = toSecondBid('sb-redact', 14);
    const trump = s.trumpCard!;
    expect(viewFor(s, 1).myTrumpCard).toBe(trump); // bidder sees own concealed card
    for (const seat of [0, 2, 3] as Seat[]) {
      const v = viewFor(s, seat);
      expect(v.myTrumpCard).toBeNull();
      expect(v.trumpSuit).toBeNull();
      expect(JSON.stringify(v)).not.toContain(trump);
      expect(v.phase).toBe('second_bid');
    }
    const { events } = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 }));
    const raised = events.find((e) => e.type === 'raised')!;
    expect(raised).toEqual({ type: 'raised', seat: 1, value: 24 });
    for (const seat of [0, 1, 2, 3] as Seat[]) expect(eventVisibleTo(raised, seat)).toBe(true); // public to all
    expect(JSON.stringify(raised)).not.toMatch(CARD_RE); // no card, no trump
  });
});

describe('second bid — scoring uses the raised value across the tiers', () => {
  it('a raise to 24 scores in the 20–24 Honours tier (+2/-3), possibly cot-doubled', () => {
    let s = toSecondBid('sb-score', 14);
    s = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 })).state;
    expect(s.highBid).toEqual({ seat: 1, value: 24 });
    // play the whole hand with bots; the RAISE is done, so no wedge
    let scored: Extract<import('../src/state').GameEvent, { type: 'hand_scored' }> | undefined;
    let guard = 0;
    while (scored === undefined && s.phase !== 'match_complete' && guard++ < 300) {
      const move = chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn));
      const r = mustOk(applyMove(s, move));
      s = r.state;
      scored = r.events.find((e) => e.type === 'hand_scored') as typeof scored;
    }
    expect(scored).toBeDefined();
    expect(scored!.result.bid).toBe(24); // scoreHand read the RAISED value
    // base tier for 20–24 is +2 (made) / -3 (failed); cot doubles it
    expect(scored!.result.made ? [2, 4] : [-3, -6]).toContain(scored!.result.delta);
  });
});
