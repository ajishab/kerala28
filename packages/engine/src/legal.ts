import { applyMove } from './engine';
import type { Seat } from './types';
import type { GameState, Move } from './state';

export function legalMoves(s: GameState, seat: Seat): Move[] {
  if (s.phase === 'match_complete' || s.turn !== seat) return [];
  const candidates: Move[] = [
    { type: 'REDEAL', seat },
    { type: 'PASS', seat },
    { type: 'CALL_TRUMP', seat },
    { type: 'DECLINE', seat },
  ];
  for (let v = 14; v <= 28; v++) candidates.push({ type: 'BID', seat, value: v });
  for (let v = 24; v <= 28; v++) candidates.push({ type: 'RAISE', seat, value: v });
  for (const card of s.hands[seat]) {
    candidates.push({ type: 'SET_TRUMP', seat, card });
    candidates.push({ type: 'PLAY', seat, card });
  }
  return candidates.filter((m) => applyMove(s, m).ok);
}
