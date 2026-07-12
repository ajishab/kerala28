import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';

export interface BidSheetProps {
  legal: Move[];
  highBid: { seat: Seat; value: number } | null;
  onMove(m: Move): void;
}

/** Bottom sheet over the 4 dealt cards (which stay visible above it).
 *  Stepper bounds derive from the ENUMERATED legal BID values — the engine
 *  emits one BID per legal value (contiguous min..28). PASS/REDEAL exist iff
 *  present in legal; no client re-derivation of auction rules. */
export function BidSheet({ legal, highBid, onMove }: BidSheetProps) {
  const bids = legal.filter((m): m is Extract<Move, { type: 'BID' }> => m.type === 'BID');
  const pass = legal.find((m): m is Extract<Move, { type: 'PASS' }> => m.type === 'PASS');
  const redeal = legal.find((m): m is Extract<Move, { type: 'REDEAL' }> => m.type === 'REDEAL');
  const values = bids.map((b) => b.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const [value, setValue] = useState(min);
  useEffect(() => setValue(min), [min]);

  const first = bids[0] ?? pass ?? redeal;
  if (first === undefined) return null; // not our turn to bid
  const seat = first.seat;
  const clamped = Math.min(Math.max(value, min), max);

  return (
    <div class="sheet bid-sheet" data-testid="bid-sheet">
      <p class="sheet-title">{highBid !== null ? `High bid: ${highBid.value}` : 'Open the bidding'}</p>
      {bids.length > 0 && (
        <div class="stepper">
          <button class="btn" data-testid="bid-minus" disabled={clamped <= min} onClick={() => setValue(clamped - 1)}>
            −
          </button>
          <span class="stepper-value" data-testid="bid-value">
            {clamped}
          </span>
          <button class="btn" data-testid="bid-plus" disabled={clamped >= max} onClick={() => setValue(clamped + 1)}>
            +
          </button>
          <button class="btn primary" data-testid="bid-send" onClick={() => onMove({ type: 'BID', seat, value: clamped })}>
            Bid {clamped}
          </button>
        </div>
      )}
      {pass !== undefined && (
        <button class="btn" data-testid="bid-pass" onClick={() => onMove(pass)}>
          Pass
        </button>
      )}
      {redeal !== undefined && (
        <button class="btn ghost" data-testid="bid-redeal" onClick={() => onMove(redeal)}>
          Redeal (no points dealt)
        </button>
      )}
    </div>
  );
}
