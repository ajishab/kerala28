/** Cosmetic countdown from the reducer's turn anchor. The SERVER enforces the
 *  45 s timeout (auto-plays a bot move) — this display may drift; it never
 *  gates input. */

export const TURN_MS = 45_000;

export function timerFraction(anchorAt: number, now: number, turnMs = TURN_MS): number {
  return Math.min(1, Math.max(0, 1 - (now - anchorAt) / turnMs));
}

export function secondsLeft(anchorAt: number, now: number, turnMs = TURN_MS): number {
  return Math.max(0, Math.ceil((turnMs - (now - anchorAt)) / 1000));
}
