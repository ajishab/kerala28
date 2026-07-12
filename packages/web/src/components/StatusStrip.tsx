import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { SUIT_COLOR, SUIT_GLYPH, TOTAL_POINTS } from '../cards';
import type { SeatInfo } from '../protocol';

export interface StatusStripProps {
  view: SeatView;
  seats: SeatInfo[] | null;
  /** True while a trump_revealed cue is in flight — one-shot glyph pop. */
  justRevealed?: boolean;
}

/** Bid + bidder, trump state, captured points /28, match scores (negatives
 *  included — the cut rule can drive scores below zero).
 *  INVARIANT: never a suit glyph while trumpRevealed === false. trumpSuit is
 *  null pre-reveal anyway (server redaction) — the double condition is
 *  belt-and-braces, tested. */
export function StatusStrip({ view, seats, justRevealed }: StatusStripProps) {
  const myTeam = teamOf(view.seat);
  const otherTeam = (1 - myTeam) as Team;
  const bidderName =
    view.highBid !== null
      ? view.highBid.seat === view.seat
        ? 'You'
        : (seats?.find((s) => s.seat === view.highBid!.seat)?.handle ?? `Seat ${view.highBid.seat}`)
      : null;
  return (
    <div class="status-strip">
      <span data-testid="bid-cell">
        {view.highBid !== null ? `Bid ${view.highBid.value} — ${bidderName}` : 'Bidding…'}
      </span>
      {view.trumpRevealed && view.trumpSuit !== null ? (
        <span
          class={`trump-glyph ${SUIT_COLOR[view.trumpSuit]}${justRevealed ? ' just-revealed' : ''}`}
          data-testid="trump-revealed"
        >
          {SUIT_GLYPH[view.trumpSuit]}
        </span>
      ) : view.trumpSet ? (
        <span class="trump-chip" data-testid="trump-concealed">
          Trump concealed
        </span>
      ) : (
        <span class="trump-chip">No trump yet</span>
      )}
      <span data-testid="points-cell">
        Us {view.capturedPoints[myTeam]} · Them {view.capturedPoints[otherTeam]} / {TOTAL_POINTS}
      </span>
      <span data-testid="score-cell">
        Match {view.scores[0]} : {view.scores[1]} → {view.target}
      </span>
    </div>
  );
}
