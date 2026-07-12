import type { CardId, Move } from '@kerala28/engine';
import { useState } from 'preact/hooks';
import { cardLabel } from '../cards';
import { Card } from './Card';

export interface TrumpPickerProps {
  legal: Move[];
  onMove(m: Move): void;
}

/** Bidder-only (SET_TRUMP appears only in the bidder's legal set). Tap a card
 *  to select, confirm to commit — the card then renders face-down in the fan
 *  (HandFan's myTrumpCard slot) once the server snapshot lands. */
export function TrumpPicker({ legal, onMove }: TrumpPickerProps) {
  const opts = legal.filter((m): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP');
  const [sel, setSel] = useState<CardId | null>(null);
  if (opts.length === 0) return null;
  const seat = opts[0]!.seat;
  return (
    <div class="sheet trump-picker" data-testid="trump-picker">
      <p class="sheet-title">Choose your trump — it stays face-down until someone calls it.</p>
      <div class="picker-cards">
        {opts.map((m) => (
          <Card
            key={m.card}
            card={m.card}
            dimmed={sel !== null && sel !== m.card}
            tapLabel="Choose"
            onTap={() => setSel(m.card)}
          />
        ))}
      </div>
      {sel !== null && (
        <button class="btn primary" data-testid="trump-confirm" onClick={() => onMove({ type: 'SET_TRUMP', seat, card: sel })}>
          Set {cardLabel(sel)} face-down
        </button>
      )}
    </div>
  );
}
