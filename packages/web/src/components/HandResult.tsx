import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { isHonoursBid } from '../cards';
import type { SeatInfo } from '../protocol';
import type { Cue } from '../tableStore';

export interface HandResultProps {
  cue: Cue | null;
  seats: SeatInfo[] | null;
  view: SeatView;
  onDismiss(id: number): void;
}

/** Hand summary overlay, driven by the hand_scored cue (TrickArea leaves that
 *  cue for us; Continue dismisses it and lets the cue queue flow on). Shows
 *  bid, made/failed, the cut-rule "doubled" badge, and the signed game-point
 *  delta from the viewer's perspective. */
export function HandResult({ cue, seats, view, onDismiss }: HandResultProps) {
  if (cue === null || cue.event.type !== 'hand_scored') return null;
  const r = cue.event.result;
  const bidderName =
    r.bidder === view.seat ? 'You' : (seats?.find((s) => s.seat === r.bidder)?.handle ?? `Seat ${r.bidder}`);
  const mine = teamOf(r.bidder) === teamOf(view.seat);
  const myTeam = teamOf(view.seat);
  const otherTeam = (1 - myTeam) as Team;
  const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
  const unit = Math.abs(r.delta) === 1 ? 'game point' : 'game points';
  return (
    <div class="overlay" data-testid="hand-result">
      <h2>
        {r.made ? 'Bid made' : 'Bid failed'}
        {r.cot && !r.made && (
          <span class="seat-chip" data-testid="cot-badge">
            {' '}
            doubled (cut rule)
          </span>
        )}
      </h2>
      <p>
        {bidderName} bid {r.bid}
        {isHonoursBid(r.bid) ? ' (Honours)' : ''} and took {r.points} points.
      </p>
      <p data-testid="hand-delta">
        {mine ? 'Your team' : 'Their team'} {signed} {unit}
      </p>
      <p class="hand-match-score" data-testid="hand-match-score">
        Match now: Us {view.scores[myTeam]} · Them {view.scores[otherTeam]} — first to {view.target}
      </p>
      <button class="btn primary" onClick={() => onDismiss(cue.id)}>
        Continue
      </button>
    </div>
  );
}
