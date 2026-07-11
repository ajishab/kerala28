import { handPoints } from './cards';
import { dealNewHand } from './deal';
import { nextSeat } from './types';
import type { GameEvent, GameState, Move, MoveResult } from './state';

const err = (error: string): MoveResult => ({ ok: false, error });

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
    default:
      return err('bad_phase');
  }
}

function applyBidding(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  const opener = nextSeat(s.dealer);
  const auctionUntouched = s.highBid === null && s.passes === 0;

  if (move.type === 'REDEAL') {
    if (move.seat !== opener || !auctionUntouched) return err('redeal_not_available');
    if (handPoints(s.hands[opener]) !== 0) return err('redeal_requires_zero_points');
    events.push({ type: 'redealt', seat: opener });
    events.push(...dealNewHand(s));
    return { ok: true, state: s, events };
  }

  if (move.type === 'BID') {
    const min = s.highBid ? s.highBid.value + 1 : 14;
    if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_bid');
    s.highBid = { seat: move.seat, value: move.value };
    s.passes = 0;
    s.turn = nextSeat(s.turn);
    events.push({ type: 'bid', seat: move.seat, value: move.value });
    return { ok: true, state: s, events };
  }

  if (move.type === 'PASS') {
    if (!s.highBid) return err('opener_must_bid');
    s.passes += 1;
    events.push({ type: 'passed', seat: move.seat });
    if (s.passes >= 3) {
      s.phase = 'trump_selection';
      s.turn = s.highBid.seat;
    } else {
      s.turn = nextSeat(s.turn);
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
  s.phase = 'playing';
  s.trickLeader = nextSeat(s.dealer);
  s.turn = s.trickLeader;
  return { ok: true, state: s, events };
}
