import type { HandRecord, TrickRecord } from './tableStore';

/** R4 trick step-through — the pure state machine. Selection is an index
 *  into replayList(); null = live. It lives in tableStore (see the plan's
 *  Architecture section): exit-on-live-event must be atomic with event
 *  application, and the your-turn lockout reads `legal` where `legal` is
 *  replaced wholesale. Presentation only: stepping never touches
 *  view/seats/legal/cues/history. */

export type ReplayAction = 'first' | 'prev' | 'next' | 'last' | 'live';

export interface ReplayEntry {
  trick: TrickRecord;
  /** Hand the trick belongs to (HandRecord.result.hand; the in-progress
   *  hand's completed tricks carry the live view.handNumber). */
  hand: number;
  /** 1-based trick position within its hand. */
  index: number;
}

/** Chronological flatten of the recorded session history. The trick IN
 *  PROGRESS (trickPlays) is deliberately absent — "now" is the live felt,
 *  never a replay frame. Indexes are stable while replaying because every
 *  history mutation arrives on an events frame, which exits replay first. */
export function replayList(history: { hands: HandRecord[]; tricks: TrickRecord[] }, currentHand: number): ReplayEntry[] {
  const out: ReplayEntry[] = [];
  for (const h of history.hands) h.tricks.forEach((trick, i) => out.push({ trick, hand: h.result.hand, index: i + 1 }));
  history.tricks.forEach((trick, i) => out.push({ trick, hand: currentHand, index: i + 1 }));
  return out;
}

/** Total step function. Entering from live: prev/last land on the newest
 *  recorded trick, first on the oldest. next past the end returns to live.
 *  Empty history can never enter. Stale selections (possible only if a
 *  caller bypasses the reducer's exit-on-event rule) clamp defensively. */
export function replayStep(len: number, selected: number | null, action: ReplayAction): number | null {
  if (len <= 0 || action === 'live') return null;
  const cur = selected === null ? null : Math.min(selected, len - 1);
  switch (action) {
    case 'first':
      return 0;
    case 'last':
      return len - 1;
    case 'prev':
      return cur === null ? len - 1 : Math.max(0, cur - 1);
    case 'next':
      return cur === null || cur >= len - 1 ? null : cur + 1;
  }
}
