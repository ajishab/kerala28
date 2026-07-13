import { suitOf, type Seat, type SeatView } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import type { HandRecord, TrickRecord } from '../tableStore';

export interface HistoryPanelProps {
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress; rendered newest-first. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
}

/** Always-open, live-updating history (owner: "keep history open all the
 *  time") — in-flow dock under the table on phones, a sticky right-hand
 *  column at ≥900px (styles.css). Pure render of the reducer's L7 history:
 *  who put down what, who won, how many points, per-hand bid/made/delta —
 *  all server-said, never re-derived. Newest at the top; in-session only,
 *  so the honesty line says exactly that. */
export function HistoryPanel({ hands, currentTricks, view, seats }: HistoryPanelProps) {
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const trickRow = (t: TrickRecord) => (
    <div class="history-trick" key={t.plays.map((p) => p.card).join('-')}>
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
    <aside class="history-panel" data-testid="history-panel" aria-label="Hand history">
      <h2 class="history-title">Hand history</h2>
      <p class="muted history-note">Showing play since you joined — earlier hands aren't available.</p>
      {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
      {currentTricks.length > 0 && (
        <section data-testid="history-current">
          <div class="history-row">
            <span>This hand — tricks so far</span>
          </div>
          {[...currentTricks].reverse().map(trickRow)}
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
    </aside>
  );
}
