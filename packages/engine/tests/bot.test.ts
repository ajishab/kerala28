import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove, PERSONALITIES } from '../src/bot';
import { cardPoints } from '../src/cards';
import type { SeatView } from '../src/redact';
import type { Move } from '../src/state';

describe('bot', () => {
  it('always returns one of the legal moves, across a full bot-vs-bot match', () => {
    let s = createGame(6, 'bot-match-1').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 5000) {
      const legal = legalMoves(s, s.turn);
      const move = chooseBotMove(viewFor(s, s.turn), legal);
      expect(legal).toContainEqual(move);
      const r = applyMove(s, move);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.phase).toBe('match_complete');
    expect(s.winner).not.toBeNull();
  });

  it('is deterministic', () => {
    const s = createGame(6, 'bot-det').state;
    const legal = legalMoves(s, s.turn);
    const a = chooseBotMove(viewFor(s, s.turn), legal);
    const b = chooseBotMove(viewFor(s, s.turn), legal);
    expect(a).toEqual(b);
  });

  it('never bids beyond its strength ceiling when passing is available', () => {
    // after an opening bid of 20, a weak hand should pass rather than raise
    let s = createGame(6, 'bot-pass').state;
    const r = applyMove(s, { type: 'BID', seat: 1, value: 20 });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const view = viewFor(s, 2);
    const legal = legalMoves(s, 2);
    const move = chooseBotMove(view, legal);
    if (move.type === 'BID') {
      // only acceptable if the hand really is monstrous
      expect(move.value).toBeLessThanOrEqual(13 + 7 + 4);
    } else {
      expect(move.type).toBe('PASS');
    }
  });

  // A fully-specified redacted view — no deck seed needed, so the differentiation
  // is exact and deterministic. Bidding position: seat 2 facing a standing bid of
  // 16 from the opener, with PASS available.
  function biddingView(hand: SeatView['hand']): SeatView {
    return {
      seat: 2, phase: 'bidding', turn: 2, dealer: 0, handNumber: 1, target: 6,
      scores: [0, 0], hand, handCounts: [4, 4, 4, 4], highBid: { seat: 0, value: 16 },
      passed: [false, false, false, false],
      trumpSet: false, trumpRevealed: false, trumpSuit: null, myTrumpCard: null,
      mustPlayTrump: false, trickLeader: 0, trick: [], trickCounts: [0, 0],
      capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
  }
  const biddingLegal = (): Move[] => [
    { type: 'PASS', seat: 2 },
    ...[17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28].map((value) => ({ type: 'BID' as const, seat: 2 as const, value })),
  ];

  it('Bold bids where Sharp passes on the same hand (bidAppetite is real, not cosmetic)', () => {
    // Hand ceiling: 13 + points(2) + honours(1: the 9S) + lengthPremium(2: two spades) = 18.
    // Sharp: ceiling 18, margin 2 → bid iff cheapest(17) ≤ 16 → PASS.
    // Bold:  ceiling 18+3=21, margin 0 → bid iff 17 ≤ 21 → BID 17.
    const view = biddingView(['9S', '7S', '8H', 'KD']);
    const legal = biddingLegal();
    const sharp = chooseBotMove(view, legal, PERSONALITIES.Sharp);
    // isolate the bid-appetite lever from variance for a deterministic assertion:
    const bold = chooseBotMove(view, legal, { ...PERSONALITIES.Bold, variance: 0 });
    expect(sharp.type).toBe('PASS');
    expect(bold.type).toBe('BID');
    expect(legal).toContainEqual(sharp);
    expect(legal).toContainEqual(bold);
  });

  it('Wildcard varies its move by seed, and every variant is legal', () => {
    // A leading position: all four cards are legal plays; ranked has >1 entry, so
    // Wildcard (variance 0.35) deviates on ~35% of seeds.
    const view: SeatView = {
      seat: 0, phase: 'playing', turn: 0, dealer: 3, handNumber: 1, target: 6,
      scores: [0, 0], hand: ['JS', '9H', 'AD', '7C'], handCounts: [4, 4, 4, 4],
      highBid: { seat: 0, value: 16 }, passed: [false, false, false, false], trumpSet: true, trumpRevealed: false,
      trumpSuit: null, myTrumpCard: 'KS', mustPlayTrump: false, trickLeader: 0,
      trick: [], trickCounts: [0, 0], capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
    const legal: Move[] = view.hand.map((card) => ({ type: 'PLAY', seat: 0, card }));
    const seen = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      const move = chooseBotMove(view, legal, PERSONALITIES.Wildcard, seed);
      expect(legal).toContainEqual(move); // never illegal, even under variance
      seen.add(JSON.stringify(move));
    }
    expect(seen.size).toBeGreaterThan(1); // genuinely varies across seeds
    // Sharp on the same position is fully deterministic:
    const a = chooseBotMove(view, legal, PERSONALITIES.Sharp, 5);
    const b = chooseBotMove(view, legal, PERSONALITIES.Sharp, 99);
    expect(a).toEqual(b);
  });

  it('trumpCallEagerness gates CALL_TRUMP timing: Bold reveals on a 0-point trick, Sharp waits (plays)', () => {
    // Seat 2 (partner = seat 0) is void in the led suit (H) on a 0-point trick led
    // by opponent seat 1; trump not yet revealed, so CALL_TRUMP is on offer.
    // callFirst on a 0-point trick needs trumpCallEagerness ≥ 0.7:
    //   Bold 0.8 ≥ 0.7 → reveals (CALL_TRUMP); Sharp 0.4 < 0.7 → plays a card.
    // variance:0 variants ⇒ both deterministic.
    const view: SeatView = {
      seat: 2, phase: 'playing', turn: 2, dealer: 0, handNumber: 1, target: 6,
      scores: [0, 0], hand: ['KD', '7C', '8S', 'QC'], handCounts: [4, 4, 4, 4],
      highBid: { seat: 2, value: 16 }, passed: [false, false, false, false], trumpSet: true, trumpRevealed: false,
      trumpSuit: null, myTrumpCard: 'JD', mustPlayTrump: false, trickLeader: 1,
      trick: [{ seat: 1, card: '8H', afterReveal: false }], trickCounts: [0, 0],
      capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
    const legal: Move[] = [
      { type: 'CALL_TRUMP', seat: 2 },
      ...view.hand.map((card): Move => ({ type: 'PLAY', seat: 2, card })),
    ];
    const bold = chooseBotMove(view, legal, { ...PERSONALITIES.Bold, variance: 0 });
    const sharp = chooseBotMove(view, legal, { ...PERSONALITIES.Sharp, variance: 0 });
    expect(bold.type).toBe('CALL_TRUMP');
    expect(sharp.type).toBe('PLAY');
    expect(legal).toContainEqual(bold);
    expect(legal).toContainEqual(sharp);
  });

  it('leadRisk flips the opening lead: Bold leads a point/honour card, Sharp leads cheap', () => {
    // Leading position (empty trick) with both a point card (JS, 3 pts) and cheap
    // 0-point cards legal. Bold leadRisk 0.7 (≥0.5) ⇒ lead highest points;
    // Sharp leadRisk 0.3 (<0.5) ⇒ lead cheapest. variance:0 ⇒ deterministic.
    const view: SeatView = {
      seat: 0, phase: 'playing', turn: 0, dealer: 3, handNumber: 1, target: 6,
      scores: [0, 0], hand: ['JS', '7C', '8D', 'KH'], handCounts: [4, 4, 4, 4],
      highBid: { seat: 0, value: 16 }, passed: [false, false, false, false], trumpSet: true, trumpRevealed: false,
      trumpSuit: null, myTrumpCard: '9S', mustPlayTrump: false, trickLeader: 0,
      trick: [], trickCounts: [0, 0], capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
    const legal: Move[] = view.hand.map((card): Move => ({ type: 'PLAY', seat: 0, card }));
    const bold = chooseBotMove(view, legal, { ...PERSONALITIES.Bold, variance: 0 });
    const sharp = chooseBotMove(view, legal, { ...PERSONALITIES.Sharp, variance: 0 });
    expect(bold.type).toBe('PLAY');
    expect(sharp.type).toBe('PLAY');
    const boldCard = (bold as Extract<Move, { type: 'PLAY' }>).card;
    const sharpCard = (sharp as Extract<Move, { type: 'PLAY' }>).card;
    expect(cardPoints(boldCard)).toBeGreaterThan(0); // Bold forces with a point card (JS)
    expect(cardPoints(sharpCard)).toBe(0); // Sharp conserves, leads a cheap 0-point card
    expect(boldCard).toBe('JS');
    expect(legal).toContainEqual(bold);
    expect(legal).toContainEqual(sharp);
  });
});
