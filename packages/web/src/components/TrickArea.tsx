import { suitOf, type GameEvent, type Seat, type SeatView } from '@kerala28/engine';
import { useEffect } from 'preact/hooks';
import { SUIT_GLYPH } from '../cards';
import type { SeatInfo } from '../protocol';
import { posFor } from '../seats';
import type { Cue } from '../tableStore';
import { Card } from './Card';

export const CUE_MS = 900;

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
      return null; // HandResult overlay (Task 10) owns this cue
    case 'match_won':
      return null; // MatchEnd overlay renders from view.winner
  }
}

export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  cues: Cue[];
  seats: SeatInfo[] | null;
  onCueDone(id: number): void;
}

/** State is already final (snapshot); cues only drive the transient banner.
 *  One cue at a time, auto-dismissed after CUE_MS; tapping fast-forwards.
 *  hand_scored cues are left alone — the HandResult overlay dismisses them. */
export function TrickArea({ self, trick, cues, seats, onCueDone }: TrickAreaProps) {
  const current = cues[0] ?? null;
  useEffect(() => {
    if (current === null) return;
    if (current.event.type === 'hand_scored') return; // overlay-owned
    const text = cueText(current.event, seats);
    if (text === null) {
      onCueDone(current.id); // silent cue — fast-forward immediately
      return;
    }
    const id = setTimeout(() => onCueDone(current.id), CUE_MS);
    return () => clearTimeout(id);
  }, [current?.id]);

  const banner = current !== null && current.event.type !== 'hand_scored' ? cueText(current.event, seats) : null;
  return (
    <div
      class="trick-area"
      onClick={() => {
        if (current !== null && current.event.type !== 'hand_scored') onCueDone(current.id);
      }}
    >
      {trick.map((p) => (
        <div key={`${p.seat}-${p.card}`} class={`trick-card pos-${posFor(self, p.seat)}`}>
          <Card card={p.card} />
        </div>
      ))}
      {banner !== null && (
        <div class="cue-banner" role="status">
          {banner}
        </div>
      )}
    </div>
  );
}
