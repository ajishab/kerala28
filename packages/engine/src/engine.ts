import { handPoints, rankIndex, suitOf } from './cards';
import { dealNewHand } from './deal';
import { nextSeat, partnerOf, teamOf } from './types';
import type { Seat, Team } from './types';
import type { GameEvent, GameState, Move, MoveResult } from './state';

const err = (error: string): MoveResult => ({ ok: false, error });

/** The next seat, counter-clockwise from `from`, that has NOT passed.
 *  Precondition: ≥1 non-passed seat exists (guaranteed at every call site —
 *  engine.md §2). Skips passed seats; terminates in ≤3 hops. */
function nextActiveSeat(s: GameState, from: Seat): Seat {
  let seat = nextSeat(from);
  while (s.passed[seat]) seat = nextSeat(seat);
  return seat;
}

export function applyMove(state: GameState, move: Move): MoveResult {
  const s: GameState = structuredClone(state);
  const events: GameEvent[] = [];

  if (s.phase === 'match_complete') return err('bad_phase');
  if (move.seat !== s.turn) return err('not_your_turn');

  switch (s.phase) {
    case 'bidding':
      return applyBidding(s, move, events);
    case 'trump_selection':
      return applyTrumpSelection(s, move, events);
    case 'second_bid':
      return applySecondBid(s, move, events);
    case 'playing':
      return applyPlaying(s, move, events);
    default:
      return err('bad_phase');
  }
}

function applyBidding(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  const opener = nextSeat(s.dealer);
  const auctionUntouched = s.highBid === null && !s.passed.some(Boolean);

  if (move.type === 'REDEAL') {
    if (move.seat !== opener || !auctionUntouched) return err('redeal_not_available');
    if (handPoints(s.hands[opener]) !== 0) return err('redeal_requires_zero_points');
    events.push({ type: 'redealt', seat: opener });
    events.push(...dealNewHand(s));
    return { ok: true, state: s, events };
  }

  if (move.type === 'BID') {
    const min = s.highBid ? s.highBid.value + 1 : 14;                 // opener min 14 PRESERVED
    if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_bid');
    s.highBid = { seat: move.seat, value: move.value };
    // NO passed-status clearing — elimination is permanent.
    s.turn = nextActiveSeat(s, move.seat);                           // advance to next NON-passed seat
    events.push({ type: 'bid', seat: move.seat, value: move.value });
    return { ok: true, state: s, events };
  }

  if (move.type === 'PASS') {
    if (!s.highBid) return err('opener_must_bid');                   // opener cannot pass — PRESERVED
    s.passed[move.seat] = true;                                      // permanent for the hand
    events.push({ type: 'passed', seat: move.seat });
    if (s.passed.filter(Boolean).length >= 3) {
      s.phase = 'trump_selection';
      s.turn = s.highBid.seat;                                       // survivor = last high bidder
    } else {
      s.turn = nextActiveSeat(s, move.seat);                         // skip passed seats
    }
    return { ok: true, state: s, events };
  }

  return err('bad_phase');
}

function applyTrumpSelection(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (move.type !== 'SET_TRUMP') return err('bad_phase');
  const idx = s.hands[move.seat].indexOf(move.card);
  if (idx === -1) return err('card_not_in_hand');
  s.hands[move.seat].splice(idx, 1);
  s.trumpCard = move.card;
  events.push({ type: 'trump_set', seat: move.seat });
  for (const seat of [0, 1, 2, 3] as const) {
    const extra = s.stock.slice(seat * 4, seat * 4 + 4);
    s.hands[seat].push(...extra);
    events.push({ type: 'dealt', seat, cards: extra, visibleTo: seat });
  }
  s.stock = [];
  if (s.highBid!.value < 28) {
    s.phase = 'second_bid';
    s.turn = s.highBid!.seat; // the winning bidder acts first
  } else {
    enterPlaying(s); // no room to raise — straight to play
  }
  return { ok: true, state: s, events };
}

/** Sets the fields the reducer establishes on entering trick play — the same
 *  three the old applyTrumpSelection set inline. The concealed trump and the
 *  full deal are already in place; this only flips the phase and hands the
 *  lead to the opener (nextSeat(dealer)), NOT the bidder. */
function enterPlaying(s: GameState): void {
  s.phase = 'playing';
  s.trickLeader = nextSeat(s.dealer);
  s.turn = s.trickLeader;
}

/** The post-deal raise window (spec R3). Turn enforcement in applyMove already
 *  limits the actor to the bidder, then (on a bidder DECLINE) the partner. */
function applySecondBid(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  const bidder = s.highBid!.seat;
  if (move.type === 'RAISE') {
    const min = Math.max(24, s.highBid!.value + 1);
    if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_raise');
    s.highBid = { seat: bidder, value: move.value }; // seat stays the ORIGINAL bidder → scoring unaffected
    events.push({ type: 'raised', seat: move.seat, value: move.value }); // public; move.seat = the raiser
    enterPlaying(s);
    return { ok: true, state: s, events };
  }
  if (move.type === 'DECLINE') {
    if (move.seat === bidder) {
      s.turn = partnerOf(bidder); // hand the option to the partner; window stays open
      return { ok: true, state: s, events };
    }
    enterPlaying(s); // the partner declined too — play begins
    return { ok: true, state: s, events };
  }
  return err('bad_phase');
}

function applyPlaying(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (move.type === 'CALL_TRUMP') return applyCallTrump(s, move, events); // Task 8
  if (move.type !== 'PLAY') return err('bad_phase');

  const hand = s.hands[move.seat];
  const idx = hand.indexOf(move.card);
  if (idx === -1) return err('card_not_in_hand');

  const bidder = s.highBid!.seat;
  const trumpSuit = suitOf(s.trumpCard!);

  if (s.trick.length === 0) {
    const onlyTrumpLeft = hand.every((c) => suitOf(c) === trumpSuit);
    if (!s.trumpRevealed && move.seat === bidder && suitOf(move.card) === trumpSuit && !onlyTrumpLeft) {
      return err('bidder_cannot_lead_trump');
    }
  } else {
    const led = suitOf(s.trick[0]!.card);
    const hasLed = hand.some((c) => suitOf(c) === led);
    if (hasLed && suitOf(move.card) !== led) return err('must_follow_suit');
    if (!hasLed && s.mustPlayTrump === move.seat) {
      const hasTrump = hand.some((c) => suitOf(c) === trumpSuit);
      if (hasTrump && suitOf(move.card) !== trumpSuit) return err('must_play_trump_after_call');
    }
  }

  if (s.mustPlayTrump === move.seat) s.mustPlayTrump = null;
  hand.splice(idx, 1);
  s.trick.push({ seat: move.seat, card: move.card, afterReveal: s.trumpRevealed });
  events.push({ type: 'played', seat: move.seat, card: move.card });

  if (s.trick.length === 4) {
    resolveTrick(s, events);
  } else {
    s.turn = nextSeat(s.turn);
    maybeAutoReveal(s, events);
  }
  return { ok: true, state: s, events };
}

function resolveTrick(s: GameState, events: GameEvent[]): void {
  const led = suitOf(s.trick[0]!.card);
  const trumpSuit = suitOf(s.trumpCard!);
  const trumps = trumpSuit === led ? [] : s.trick.filter((p) => p.afterReveal && suitOf(p.card) === trumpSuit);
  const pool = trumps.length > 0 ? trumps : s.trick.filter((p) => suitOf(p.card) === led);
  const winner = pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
  const team = teamOf(winner.seat);
  const cards = s.trick.map((p) => p.card);
  s.captured[team].push(...cards);
  s.trickCounts[team] += 1;
  events.push({ type: 'trick_won', seat: winner.seat, points: handPoints(cards) });
  s.trick = [];
  if (s.hands.every((h) => h.length === 0)) {
    scoreHand(s, events);
  } else {
    s.trickLeader = winner.seat;
    s.turn = winner.seat;
    maybeAutoReveal(s, events);
  }
}

function applyCallTrump(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (s.trumpRevealed) return err('trump_already_revealed');
  if (s.trick.length === 0) return err('cannot_call_when_leading');
  const led = suitOf(s.trick[0]!.card);
  if (s.hands[move.seat].some((c) => suitOf(c) === led)) return err('must_follow_suit');
  revealTrump(s, events, move.seat, false);
  s.mustPlayTrump = move.seat;
  return { ok: true, state: s, events };
}

function revealTrump(s: GameState, events: GameEvent[], by: Seat, auto: boolean): void {
  const bidder = s.highBid!.seat;
  s.trumpRevealed = true;
  s.hands[bidder].push(s.trumpCard!);
  events.push({ type: 'trump_revealed', card: s.trumpCard!, by, auto });
}

function maybeAutoReveal(s: GameState, events: GameEvent[]): void {
  if (s.phase !== 'playing' || s.trumpRevealed) return;
  const bidder = s.highBid!.seat;
  if (s.turn === bidder && s.hands[bidder].length === 0) {
    revealTrump(s, events, bidder, true);
  }
}

function scoreHand(s: GameState, events: GameEvent[]): void {
  const bidder = s.highBid!.seat;
  const bidderTeam = teamOf(bidder);
  const bid = s.highBid!.value;
  const points = handPoints(s.captured[bidderTeam]);
  const made = points >= bid;
  const base = bid <= 19 ? (made ? 1 : -2) : bid <= 24 ? (made ? 2 : -3) : made ? 3 : -4;
  const cot = made ? s.trickCounts[bidderTeam] === 8 : s.trickCounts[(1 - bidderTeam) as Team] === 8;
  const delta = cot ? base * 2 : base;
  s.scores[bidderTeam] += delta;
  s.lastHandResult = { hand: s.handNumber, bidder, bid, points, made, delta, cot };
  events.push({ type: 'hand_scored', result: s.lastHandResult });

  if (s.scores[bidderTeam] >= s.target) {
    s.phase = 'match_complete';
    s.winner = bidderTeam;
    events.push({ type: 'match_won', team: bidderTeam });
    return;
  }
  // Negative cutoff ("cut" rule): a team whose score falls to -target loses
  // the match immediately. Only the bidder team's score changes each hand,
  // so it is the only team that can cross the threshold here.
  if (s.scores[bidderTeam] <= -s.target) {
    s.phase = 'match_complete';
    s.winner = (1 - bidderTeam) as Team;
    events.push({ type: 'match_won', team: s.winner });
    return;
  }
  s.handNumber += 1;
  s.dealer = nextSeat(s.dealer);
  events.push(...dealNewHand(s));
}
