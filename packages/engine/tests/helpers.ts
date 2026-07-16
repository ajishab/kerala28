import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import type { GameEvent, GameState, MoveResult } from '../src/state';
import type { CardId } from '../src/types';

export function fixedState(partial: Partial<GameState>): GameState {
  const base = toPlaying('fix-base');
  return { ...structuredClone(base), ...structuredClone(partial) } as GameState;
}

export function mustOk(r: MoveResult): { state: GameState; events: GameEvent[] } {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return { state: r.state, events: r.events };
}

export function toTrumpSelection(seed: string, bidValue = 14) {
  let s = createGame(6, seed).state;
  s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: bidValue })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
  return s;
}

export function toPlaying(seed: string, bidValue = 14) {
  const s = toTrumpSelection(seed, bidValue);
  const card = s.hands[1][0] as CardId;
  let st = mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card })).state;
  if (st.phase === 'second_bid') {
    // decline the raise window: bidder (seat 1) then partner (seat 3) → playing
    st = mustOk(applyMove(st, { type: 'DECLINE', seat: 1 })).state;
    st = mustOk(applyMove(st, { type: 'DECLINE', seat: 3 })).state;
  }
  return st;
}
