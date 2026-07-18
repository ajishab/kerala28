import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';

export interface SecondBidSheetProps {
  legal: Move[];
  highBid: { seat: Seat; value: number } | null;
  onMove(m: Move): void;
}

/** "Go to Honours?" — the post-deal raise window (spec R3). Shown ONLY to the
 *  acting player: the engine emits RAISE/DECLINE in `legal` for the turn seat
 *  only, so non-acting players get an empty legal set → this self-nulls (the
 *  BidSheet/TrumpPicker/CallTrumpButton pattern). Yes reveals a stepper over
 *  the ENUMERATED legal RAISE values (min = max(24, bid+1), max = 28) — bounds
 *  read from the moves, never re-derived client-side; No submits DECLINE. */
export function SecondBidSheet({ legal, highBid, onMove }: SecondBidSheetProps) {
  const raises = legal.filter((m): m is Extract<Move, { type: 'RAISE' }> => m.type === 'RAISE');
  const decline = legal.find((m): m is Extract<Move, { type: 'DECLINE' }> => m.type === 'DECLINE');
  const values = raises.map((r) => r.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const [value, setValue] = useState(min);
  const [going, setGoing] = useState(false);
  useEffect(() => setValue(min), [min]);

  if (decline === undefined && raises.length === 0) return null; // not our turn to act
  const seat = decline?.seat ?? raises[0]!.seat;
  const clamped = Math.min(Math.max(value, min), max);

  return (
    <div class="sheet second-bid-sheet" data-testid="second-bid-sheet">
      <p class="sheet-title">Go to Honours?</p>
      {highBid !== null && (
        <p class="muted second-bid-explain">
          {seat !== highBid.seat
            ? // The partner only gets this prompt after the bidder declined, so make
              // both facts explicit: the team holds the bid, and the bidder passed.
              `Your team holds the bid at ${highBid.value} and your partner passed on Honours. You can still take it — raise to ${min}.`
            : `Your bid is ${highBid.value}. Going Honours raises it to ${min} — worth more, but you have to make it.`}
        </p>
      )}
      {!going ? (
        <div class="second-bid-choice">
          {raises.length > 0 && (
            <button class="btn primary" data-testid="second-bid-yes" onClick={() => setGoing(true)}>
              Yes — bid {min}
            </button>
          )}
          {decline !== undefined && (
            <button class="btn" data-testid="second-bid-no" onClick={() => onMove(decline)}>
              {highBid !== null ? `No — keep ${highBid.value}` : 'No'}
            </button>
          )}
        </div>
      ) : (
        <div class="stepper">
          <button class="btn" data-testid="second-bid-minus" disabled={clamped <= min} onClick={() => setValue(clamped - 1)}>
            −
          </button>
          <span class="stepper-value" data-testid="second-bid-value">
            {clamped}
          </span>
          <button class="btn" data-testid="second-bid-plus" disabled={clamped >= max} onClick={() => setValue(clamped + 1)}>
            +
          </button>
          <button
            class="btn primary"
            data-testid="second-bid-send"
            onClick={() => onMove({ type: 'RAISE', seat, value: clamped })}
          >
            Bid {clamped} — Honours
          </button>
        </div>
      )}
    </div>
  );
}
