import { suitOf, type Seat, type SeatView } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import type { HandRecord, TrickRecord } from '../tableStore';

export interface HistorySheetProps {
  open: boolean;
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
  onClose(): void;
}

/** Bottom sheet (z 19 — above toasts, below overlays). Pure render of the
 *  reducer's L7 history: who put down what, who won, how many points, and
 *  per-hand bid/made/delta — all server-said, never re-derived. In-session
 *  only, so the honesty line says exactly that. */
export function HistorySheet({ open, hands, currentTricks, view, seats, onClose }: HistorySheetProps) {
  if (!open) return null;
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const trickRow = (t: TrickRecord, i: number) => (
    <div class="history-trick" key={i}>
      {t.plays.map((p) => (
        <span key={`${p.seat}-${p.card}`} class={`mini-card ${SUIT_COLOR[suitOf(p.card)]}`} title={nameOf(p.seat)}>
          {cardLabel(p.card)}
        </span>
      ))}
      <span class="trick-winner">
        → {nameOf(t.winner)} +{t.points}
      </span>
    </div>
  );
  return (
    <div class="history-sheet" data-open="1" data-testid="history-sheet" role="dialog" aria-label="Hand history">
      <div class="history-head">
        <h2>Hand history</h2>
        <button class="btn ghost" data-testid="history-close" onClick={onClose}>
          Close
        </button>
      </div>
      <p class="muted">Showing play since you joined — earlier hands aren't available.</p>
      {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
      {currentTricks.length > 0 && (
        <section data-testid="history-current">
          <div class="history-row">
            <span>This hand — tricks so far</span>
          </div>
          {currentTricks.map(trickRow)}
        </section>
      )}
      {[...hands].reverse().map((h) => {
        const r = h.result;
        const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
        return (
          <section key={r.hand}>
            <div class={`history-row ${r.made ? 'made' : 'failed'}`} data-testid={`history-hand-${r.hand}`}>
              <span>
                Hand {r.hand} · {nameOf(r.bidder)} bid {r.bid} → {r.points} pts · {r.made ? 'made' : 'failed'}
              </span>
              {r.cot && !r.made && <span class="seat-chip">doubled</span>}
              <span class={`delta ${r.delta >= 0 ? 'pos' : 'neg'}`}>{signed}</span>
            </div>
            {h.tricks.map(trickRow)}
          </section>
        );
      })}
    </div>
  );
}
