import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { suitOf } from '../src/cards';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** Same 32-card fixture as play.test.ts. Bidder = seat 1, concealed trump 7H. */
function scenario(): GameState {
  const s = fixedState({
    phase: 'playing', turn: 1, trickLeader: 1, trick: [],
    highBid: { seat: 1, value: 14 }, trumpCard: '7H', trumpRevealed: false, mustPlayTrump: null,
    captured: [[], []], trickCounts: [0, 0], scores: [0, 0],
  });
  s.hands = [
    ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '7C'],
    ['AS', '10S', 'JH', '9H', 'AH', 'JD', '9D'],
    ['KS', 'QS', '8S', '7S', 'QD', '8D', 'JC', '9C'],
    ['10H', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'KD'],
  ] as GameState['hands'];
  return s;
}

describe('calling trump', () => {
  it('rejects calls when leading, when able to follow, or when already revealed', () => {
    const s = scenario();
    expect(applyMove(s, { type: 'CALL_TRUMP', seat: 1 })).toMatchObject({ ok: false, error: 'cannot_call_when_leading' });

    let s2 = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    expect(applyMove(s2, { type: 'CALL_TRUMP', seat: 2 })).toMatchObject({ ok: false, error: 'must_follow_suit' });

    s2.trumpRevealed = true;
    s2.turn = 3;
    expect(applyMove(s2, { type: 'CALL_TRUMP', seat: 3 })).toMatchObject({ ok: false, error: 'trump_already_revealed' });
  });

  it('reveal returns the card to the bidder and obliges the caller to trump', () => {
    let s = scenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    // seat 3 is void in spades → may call
    const { state: s3, events } = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 }));
    expect(events).toContainEqual({ type: 'trump_revealed', card: '7H', by: 3, auto: false });
    expect(s3.trumpRevealed).toBe(true);
    expect(s3.hands[1]).toContain('7H'); // returned to bidder
    expect(s3.turn).toBe(3); // caller still must play
    // caller holds hearts → must play a heart
    expect(applyMove(s3, { type: 'PLAY', seat: 3, card: 'AC' })).toMatchObject({ ok: false, error: 'must_play_trump_after_call' });
    const s4 = mustOk(applyMove(s3, { type: 'PLAY', seat: 3, card: 'KH' })).state;
    expect(s4.mustPlayTrump).toBeNull();
  });

  it('a post-reveal trump beats the led suit; pre-reveal discards of the trump suit do not', () => {
    let s = scenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: '8H' })).state; // trump, after reveal
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' }));
    // 8H (afterReveal trump) beats JS (strongest spade)
    expect(events.find((e) => e.type === 'trick_won')).toMatchObject({ seat: 3 });
    expect(s2.trickCounts).toEqual([0, 1]);
  });

  it('led-suit-equals-trump: JH (led suit, also trump) beats a lower heart played afterReveal', () => {
    let s = scenario();
    // Give seat 0 a heart to lead (swap with seat 3's spare 7C); seat 3 keeps
    // plenty of hearts below JH (KH/QH/8H). Seat 2 stays void in hearts.
    s.hands[0] = ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '10H'];
    s.hands[3] = ['7C', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'KD'];
    s.turn = 0;
    s.trickLeader = 0;
    // seat 0 leads a heart while trump is still concealed.
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: '10H' })).state;
    // bidder (seat 1) follows suit with JH, pre-reveal.
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'JH' })).state;
    // seat 2 is void in hearts and calls trump, revealing that trump IS the led suit.
    s = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 2 })).state;
    expect(s.trumpRevealed).toBe(true);
    expect(suitOf('7H')).toBe(suitOf(s.trick[0]!.card)); // trump suit === led suit
    // seat 2 has no hearts, so the forced-trump obligation doesn't restrict this play.
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'JC' })).state;
    // seat 3 must follow suit (holds hearts) and plays a lower heart, afterReveal.
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: '8H' }));
    const won = events.find((e) => e.type === 'trick_won');
    // JH is the highest card of the suit that is both led and trump — it must win,
    // not the lower 8H played after the reveal.
    expect(won).toMatchObject({ seat: 1 });
    expect(s2.trickCounts).toEqual([0, 1]);
  });

  it('caller with no trumps may play anything after calling', () => {
    let s = scenario();
    // give seat 3 no hearts: swap hearts to seat 0 (fixture stays 32 unique cards)
    s.hands[0] = ['JS', '9S', '10H', 'KH', 'QH', '8H', 'KC', 'QC'];
    s.hands[3] = ['AD', '10D', '7D', 'AC', '10C', 'KD', '8C', '7C'];
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 })).state;
    expect(applyMove(s, { type: 'PLAY', seat: 3, card: 'AC' })).toMatchObject({ ok: true });
  });

  it('auto-reveals when the bidder runs out of cards while trump is concealed', () => {
    let s = scenario();
    // shrink to a 2-card endgame: bidder has 1 card + concealed 7H; others have 2 each.
    s.hands = [['KC', 'QC'], ['AS'], ['JC', '9C'], ['AC', '10C']] as GameState['hands'];
    s.trickCounts = [3, 3];
    s.captured = [[], []]; // points don't matter for this test
    s.turn = 1; s.trickLeader = 1;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state; // bidder now empty, concealed
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'JC' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: 'AC' })).state;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'KC' }));
    // trick resolved; whoever wins, bidder must eventually play — when turn reaches empty-handed bidder, auto-reveal fires
    const revealed = events.find((e) => e.type === 'trump_revealed');
    if (s2.turn === 1) {
      expect(revealed).toMatchObject({ auto: true, card: '7H' });
      expect(s2.hands[1]).toEqual(['7H']);
    } else {
      // winner wasn't followed by bidder yet — play until it is
      expect(s2.trumpRevealed || s2.hands[1].length === 0).toBe(true);
    }
  });

  it('auto-reveals mid-trick when the turn reaches an empty-handed bidder', () => {
    const s = scenario();
    // trick 8: seat 0 leads, bidder (seat 1) is empty; concealed 7H must auto-return
    s.hands = [['KC'], [], ['JC'], ['AC']] as GameState['hands'];
    s.trickCounts = [4, 3];
    s.captured = [[], []];
    s.turn = 0;
    s.trickLeader = 0;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'KC' }));
    expect(events).toContainEqual({ type: 'trump_revealed', card: '7H', by: 1, auto: true });
    expect(s2.trumpRevealed).toBe(true);
    expect(s2.hands[1]).toEqual(['7H']);
    expect(s2.turn).toBe(1);
    // bidder can now play the returned card (void in clubs)
    expect(applyMove(s2, { type: 'PLAY', seat: 1, card: '7H' })).toMatchObject({ ok: true });
  });
});
