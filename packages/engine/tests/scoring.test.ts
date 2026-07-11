import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** One-trick-left endgame builder. Bidder seat 1 (trump revealed already to keep it simple). */
function endgame(opts: {
  bid: number;
  capturedBidderTeam: GameState['captured'][0];
  capturedDefenders: GameState['captured'][1];
  trickCounts: [number, number];
  lastTrickHands: GameState['hands'];
  scores?: [number, number];
  target?: number;
}): GameState {
  const s = fixedState({
    phase: 'playing', turn: 1, trickLeader: 1, trick: [],
    highBid: { seat: 1, value: opts.bid },
    trumpCard: '7H', trumpRevealed: true, mustPlayTrump: null,
    captured: [opts.capturedDefenders, opts.capturedBidderTeam] as GameState['captured'],
    trickCounts: [opts.trickCounts[0], opts.trickCounts[1]],
    scores: opts.scores ?? [0, 0],
    target: opts.target ?? 6,
  });
  s.hands = opts.lastTrickHands;
  return s;
}

// NOTE ON TEAMS: seat 1 is the bidder → bidder team = team 1 (seats 1 & 3); captured[1] is theirs.

function playLastTrick(s: GameState) {
  let cur = s;
  const events = [];
  for (const seat of [1, 2, 3, 0] as const) {
    const r = mustOk(applyMove(cur, { type: 'PLAY', seat, card: cur.hands[seat][0]! }));
    cur = r.state;
    events.push(...r.events);
  }
  return { state: cur, events };
}

describe('scoring', () => {
  // Last trick: each seat holds exactly one card, so follow-suit can never be violated.
  // seat1 leads JH (trump, already revealed); seat3's 8H follows trump, but JH is strongest,
  // so the bidder team (seat 1) wins the trick.
  const lastHands = [['7S'], ['JH'], ['8S'], ['8H']] as GameState['hands'];

  it('made low bid scores +1', () => {
    // bidder team has 14+ points captured before the last trick
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D'], // 14 pts
      capturedDefenders: ['JC', '9C', 'AC', '10C', 'KD', 'QD', '8D', '7D', 'KS', 'QS', 'KH', 'QH'],
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
    });
    const { state, events } = playLastTrick(s);
    expect(events.find((e) => e.type === 'hand_scored')).toMatchObject({
      result: { bid: 14, made: true, delta: 1, cot: false },
    });
    expect(state.scores).toEqual([0, 1]);
    expect(state.phase).toBe('bidding'); // next hand dealt
    expect(state.handNumber).toBe(2);
    expect(state.dealer).toBe(1);
  });

  it('failed low bid scores -2', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['KD', 'QD', '8D', '7D'], // 0 pts
      capturedDefenders: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'],
      trickCounts: [6, 1],
      lastTrickHands: structuredClone(lastHands),
    });
    const { state } = playLastTrick(s);
    expect(state.scores).toEqual([0, -2]);
  });

  it('bid tiers: 20-24 → +2/-3, 25+ → +3/-4', () => {
    const made20 = endgame({
      bid: 20,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C'], // 19 pts; last trick adds 2 more to reach ≥20
      capturedDefenders: [],
      trickCounts: [3, 4],
      lastTrickHands: [['7S'], ['JH'], ['8S'], ['9H']] as GameState['hands'], // 9H adds 2 pts to bidder team's trick
    });
    const { state } = playLastTrick(made20);
    // bidder team: 19 + 2 (9H) = 21 ≥ 20 → +2
    expect(state.scores).toEqual([0, 2]);

    const failed25 = endgame({
      bid: 25,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S'],
      capturedDefenders: ['JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'],
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
    });
    expect(playLastTrick(failed25).state.scores).toEqual([0, -4]);
  });

  it('cot doubles: bidder team takes all 8 tricks', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'], // 21 pts
      capturedDefenders: [],
      trickCounts: [0, 7],
      lastTrickHands: [['7S'], ['JH'], ['8S'], ['8H']] as GameState['hands'],
      target: 2, // low enough that this hand's +2 ends the match, so trickCounts isn't reset by a fresh deal
    });
    const { state } = playLastTrick(s);
    // made (≥14) + all 8 tricks → +1 * 2
    expect(state.trickCounts).toEqual([0, 8]);
    expect(state.scores).toEqual([0, 2]);
    expect(state.lastHandResult).toMatchObject({ cot: true });
  });

  it('cot doubles a failed bid too: defenders take all 8 tricks', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: [], // 0 pts — bidder team never captures anything
      capturedDefenders: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JH', '9H', 'AH', '10H'],
      trickCounts: [7, 0],
      // seat1 (bidder) leads 9C; seat2 (defender) wins with JC; all follow suit.
      lastTrickHands: [['7C'], ['9C'], ['JC'], ['8C']] as GameState['hands'],
      target: 4, // the resulting -4 hits -target, ending the match so a fresh deal doesn't reset trickCounts
    });
    const { state } = playLastTrick(s);
    // failed (0 < 14) + defenders took all 8 tricks → -2 * 2
    expect(state.trickCounts).toEqual([8, 0]);
    expect(state.lastHandResult).toMatchObject({ made: false, delta: -4, cot: true });
    expect(state.scores).toEqual([0, -4]);
  });

  it('falling to -target completes the match with the opposing team winning (cut rule)', () => {
    // bidder team (team 1) at -4 fails a low bid: -2 → -6 = -target → team 0 wins
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['KD', 'QD', '8D', '7D'], // 0 pts; last trick adds only 3 → fails 14
      capturedDefenders: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'],
      trickCounts: [6, 1],
      lastTrickHands: structuredClone(lastHands),
      scores: [0, -4],
      target: 6,
    });
    const { state, events } = playLastTrick(s);
    expect(state.scores).toEqual([0, -6]);
    expect(state.phase).toBe('match_complete');
    expect(state.winner).toBe(0);
    expect(events.find((e) => e.type === 'match_won')).toMatchObject({ team: 0 });
    expect(applyMove(state, { type: 'PLAY', seat: 0, card: '7S' })).toMatchObject({ ok: false, error: 'bad_phase' });
  });

  it('reaching the target completes the match', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D'],
      capturedDefenders: [],
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
      scores: [0, 5],
      target: 6,
    });
    const { state, events } = playLastTrick(s);
    expect(state.phase).toBe('match_complete');
    expect(state.winner).toBe(1);
    expect(events.find((e) => e.type === 'match_won')).toMatchObject({ team: 1 });
    // no further moves accepted
    expect(applyMove(state, { type: 'PLAY', seat: 0, card: '7S' })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});
