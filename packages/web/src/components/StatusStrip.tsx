import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { TOTAL_POINTS, isHonoursBid } from '../cards';
import type { SeatInfo } from '../protocol';

export interface StatusStripProps {
  view: SeatView;
  seats: SeatInfo[] | null;
}

/** Bid + bidder, captured points /28, match scores (negatives included — the
 *  cut rule can drive scores below zero). The trump state lives in TrumpBox
 *  (its own box beside this strip), not here. */
export function StatusStrip({ view, seats }: StatusStripProps) {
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
        {view.highBid !== null
          ? `Bid ${view.highBid.value}${isHonoursBid(view.highBid.value) ? ' (Honours)' : ''} — ${bidderName}`
          : 'Bidding…'}
      </span>
      <span data-testid="points-cell">
        Us {view.capturedPoints[myTeam]} · Them {view.capturedPoints[otherTeam]} / {TOTAL_POINTS}
      </span>
      <span class="score-cell" data-testid="score-cell">
        Match Us {view.scores[myTeam]} · Them {view.scores[otherTeam]} · first to {view.target}
      </span>
    </div>
  );
}
