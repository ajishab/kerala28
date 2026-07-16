import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, toTrumpSelection } from './helpers';

describe('trump selection', () => {
  it('only the bidder may set trump, and only from their hand', () => {
    const s = toTrumpSelection('ts-1');
    expect(applyMove(s, { type: 'SET_TRUMP', seat: 2, card: s.hands[2][0]! })).toMatchObject({ ok: false, error: 'not_your_turn' });
    expect(applyMove(s, { type: 'SET_TRUMP', seat: 1, card: s.hands[2][0]! })).toMatchObject({ ok: false, error: 'card_not_in_hand' });
  });

  it('conceals the card, deals the second four, opens the second bid (bid < 28)', () => {
    const s = toTrumpSelection('ts-1');
    const card = s.hands[1][0]!;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card }));
    expect(s2.trumpCard).toBe(card);
    expect(s2.trumpRevealed).toBe(false);
    expect(s2.hands[1]).not.toContain(card);
    expect(s2.hands[1]).toHaveLength(7); // 4 - 1 + 4
    expect(s2.hands[0]).toHaveLength(8);
    expect(s2.stock).toHaveLength(0);
    expect(s2.phase).toBe('second_bid'); // ← was 'playing'; the raise window opens first
    expect(s2.turn).toBe(1); // the winning bidder acts first
    const setEvt = events.find((e) => e.type === 'trump_set');
    expect(setEvt).toBeDefined();
    expect(JSON.stringify(setEvt)).not.toContain(card); // event must not leak the card
  });

  it('rejects bidding moves in this phase', () => {
    const s = toTrumpSelection('ts-1');
    expect(applyMove(s, { type: 'BID', seat: 1, value: 20 })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});
