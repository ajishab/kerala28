import { suitOf, type GameEvent, type Seat, type SeatView } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';
import type { SeatInfo } from '../protocol';
import { posFor } from '../seats';
import type { Cue, TrickRecord } from '../tableStore';
import { Card } from './Card';

/** Table-moment pacing constants — the single home for these numbers.
 *  CSS mirrors (styles.css tokens): --dur-cue = CUE_MS, --dur-sweep = SWEEP_MS,
 *  --dur-reveal = REVEAL_MS. Server-side, timings.botMs (BOT_THINK_MS = 650)
 *  paces frame ARRIVAL; these constants pace what stays on screen. */
export const CUE_MS = 900;
/** Completed trick stays readable: all four cards + winner ring. */
export const TRICK_HOLD_MS = 1_800;
/** Sweep-to-winner exit after the hold. */
export const SWEEP_MS = 420;
/** Manual CALL_TRUMP reveal (auto reveals get the plain CUE_MS banner). */
export const REVEAL_MS = 1_400;

/** Human copy for a cue banner; null = no banner (silent fast-forward, or an
 *  overlay owns it). */
export function cueText(e: GameEvent, seats: SeatInfo[] | null): string | null {
  const name = (s: Seat): string => seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`;
  switch (e.type) {
    case 'hand_started':
      return `Hand ${e.hand} — ${name(e.dealer)} deals`;
    case 'bid':
      return `${name(e.seat)} bids ${e.value}`;
    case 'passed':
      return `${name(e.seat)} passes`;
    case 'redealt':
      return `${name(e.seat)} redeals`;
    case 'trump_set':
      return `${name(e.seat)} sets the trump face-down`;
    case 'trump_revealed':
      return `${name(e.by)} calls trump — ${SUIT_GLYPH[suitOf(e.card)]}`;
    case 'trick_won':
      return `${name(e.seat)} takes the trick (+${e.points})`;
    case 'played':
      return null; // the card appearing in the trick IS the cue
    case 'dealt':
      return null; // the fan re-render IS the cue
    case 'hand_scored':
      return null; // HandResult overlay owns this cue
    case 'match_won':
      return null; // MatchEnd overlay renders from view.winner
  }
}

/** Per-event hold duration — exported so tests pin the pacing contract. */
export function cueHoldMs(e: GameEvent): number {
  if (e.type === 'trick_won') return TRICK_HOLD_MS + SWEEP_MS;
  if (e.type === 'trump_revealed' && !e.auto) return REVEAL_MS;
  return CUE_MS;
}

export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  /** Held-trick render buffer (reducer L7): painted INSTEAD of `trick` while
   *  the head cue is that trick's trick_won — the snapshot has already moved
   *  past this moment (view.trick is []). Presentation only; the snapshot is
   *  applied instantly regardless. */
  lastTrick: TrickRecord | null;
  cues: Cue[];
  seats: SeatInfo[] | null;
  onCueDone(id: number): void;
}

/** State is already final (snapshot); cues only drive transient presentation.
 *  One cue at a time, in order, auto-dismissed after cueHoldMs; tapping
 *  fast-forwards. hand_scored cues are left alone — HandResult dismisses them.
 *  trick_won: hold the completed trick (winner ringed, rest dimmed), then
 *  sweep toward the winner. trump_revealed manual: the lamp-flare banner. */
export function TrickArea({ self, trick, lastTrick, cues, seats, onCueDone }: TrickAreaProps) {
  const current = cues[0] ?? null;
  const [sweeping, setSweeping] = useState(false);

  useEffect(() => {
    setSweeping(false);
    if (current === null) return;
    const e = current.event;
    if (e.type === 'hand_scored') return; // overlay-owned
    if (e.type === 'trick_won' && lastTrick !== null) {
      const sweepT = setTimeout(() => setSweeping(true), TRICK_HOLD_MS);
      const doneT = setTimeout(() => onCueDone(current.id), TRICK_HOLD_MS + SWEEP_MS);
      return () => {
        clearTimeout(sweepT);
        clearTimeout(doneT);
      };
    }
    const text = cueText(e, seats);
    if (text === null) {
      onCueDone(current.id); // silent cue — fast-forward immediately
      return;
    }
    // Degraded trick_won (no lastTrick after a mid-burst reload): there are no
    // held cards to read, so the banner gets only the ordinary CUE_MS.
    const holdMs = e.type === 'trick_won' ? CUE_MS : cueHoldMs(e);
    const t = setTimeout(() => onCueDone(current.id), holdMs);
    return () => clearTimeout(t);
  }, [current?.id]); // invariant: lastTrick is set by the SAME reducer fold that enqueues its trick_won cue and cannot change identity while that cue is current — so re-arming only on cue id is sound (see tableStore law L7 tests)

  const nameOf = (s: Seat): string =>
    s === self ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const held = current !== null && current.event.type === 'trick_won' && lastTrick !== null ? lastTrick : null;
  const reveal =
    current !== null && current.event.type === 'trump_revealed' && !current.event.auto ? current.event : null;
  const shown = held !== null ? held.plays : trick;
  const banner =
    current !== null && current.event.type !== 'hand_scored' && reveal === null
      ? cueText(current.event, seats)
      : null;
  return (
    <div
      class="trick-area"
      data-sweep={held !== null && sweeping ? posFor(self, held.winner) : undefined}
      onClick={() => {
        if (current !== null && current.event.type !== 'hand_scored') onCueDone(current.id);
      }}
    >
      {shown.map((p) => (
        <div
          key={`${p.seat}-${p.card}`}
          class={`trick-card pos-${posFor(self, p.seat)}${
            held === null ? '' : p.seat === held.winner ? ' won' : ' spent'
          }`}
        >
          <Card card={p.card} />
        </div>
      ))}
      {reveal !== null && (
        <div class="trump-reveal" role="status" data-testid="trump-reveal">
          <span class={`glyph ${SUIT_COLOR[suitOf(reveal.card)]}`}>{cardLabel(reveal.card)}</span>
          <span class="caller">{nameOf(reveal.by)} calls trump</span>
        </div>
      )}
      {banner !== null && (
        <div class="cue-banner" role="status">
          {banner}
        </div>
      )}
    </div>
  );
}
