import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** Exact-hand fixture: seat1 is bidder (bid 14), trump card 7H concealed, seat 1 to lead. */
function cleanScenario(): GameState {
  return fixedState({
    phase: 'playing',
    turn: 1,
    trickLeader: 1,
    trick: [],
    highBid: { seat: 1, value: 14 },
    trumpCard: '7H',
    trumpRevealed: false,
    mustPlayTrump: null,
    hands: [
      ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '7C'],
      ['AS', '10S', 'JH', '9H', 'AH', 'JD', '9D'], // bidder; hearts = concealed trump suit
      ['KS', 'QS', '8S', '7S', 'QD', '8D', 'JC', '9C'],
      ['10H', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'KD'],
    ] as GameState['hands'],
    captured: [[], []],
    trickCounts: [0, 0],
  });
}

describe('trick play (trump concealed)', () => {
  it('bidder may not lead the concealed trump suit', () => {
    const s = cleanScenario();
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JH' })).toMatchObject({ ok: false, error: 'bidder_cannot_lead_trump' });
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).toMatchObject({ ok: true });
  });

  it('bidder MAY lead trump when holding only trump-suit cards', () => {
    const s = cleanScenario();
    s.hands[1] = ['JH', '9H', 'AH'];
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JH' })).toMatchObject({ ok: true });
  });

  it('players must follow the led suit when able', () => {
    let s = cleanScenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    expect(applyMove(s, { type: 'PLAY', seat: 2, card: 'QD' })).toMatchObject({ ok: false, error: 'must_follow_suit' });
    expect(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).toMatchObject({ ok: true });
  });

  it('highest of the led suit wins pre-reveal — even over discarded future-trump cards', () => {
    let s = cleanScenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: '10H' })).state; // void in spades, discards a heart: no trump power pre-reveal
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' }));
    // JS is the strongest spade → seat 0 wins
    const won = events.find((e) => e.type === 'trick_won');
    expect(won).toMatchObject({ type: 'trick_won', seat: 0, points: 5 }); // AS(1)+JS(3)+... KS(0)+10H(1) = 5
    expect(s2.trickCounts).toEqual([1, 0]);
    expect(s2.turn).toBe(0);
    expect(s2.trickLeader).toBe(0);
    expect(s2.trick).toEqual([]);
    expect(s2.captured[0]).toEqual(expect.arrayContaining(['AS', 'KS', '10H', 'JS']));
  });

  it('rejects playing a card not in hand and out-of-turn plays', () => {
    const s = cleanScenario();
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JS' })).toMatchObject({ ok: false, error: 'card_not_in_hand' });
    expect(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' })).toMatchObject({ ok: false, error: 'not_your_turn' });
  });
});
