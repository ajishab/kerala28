import type { SeatView } from '@kerala28/engine';
import { SUIT_COLOR, SUIT_GLYPH } from '../cards';

export interface TrumpBoxProps {
  view: SeatView;
  /** True while a trump_revealed cue is in flight — one-shot glyph pop. */
  justRevealed?: boolean;
}

/** The trump's own always-visible box (owner: "move the trump indicator to
 *  its own box") — where the trump LIVES for the rest of the hand; the
 *  reveal-moment banner stays in TrickArea. INVARIANT: never a suit glyph
 *  while trumpRevealed === false. trumpSuit is null pre-reveal anyway
 *  (server redaction) — the double condition is belt-and-braces, tested. */
export function TrumpBox({ view, justRevealed }: TrumpBoxProps) {
  return (
    <div class="trump-box" data-testid="trump-box">
      <span class="trump-box-label">Trump</span>
      {view.trumpRevealed && view.trumpSuit !== null ? (
        <span
          class={`trump-glyph ${SUIT_COLOR[view.trumpSuit]}${justRevealed ? ' just-revealed' : ''}`}
          data-testid="trump-revealed"
        >
          {SUIT_GLYPH[view.trumpSuit]}
        </span>
      ) : view.trumpSet ? (
        <span class="trump-chip" data-testid="trump-concealed">
          Concealed
        </span>
      ) : (
        <span class="trump-chip">Not set</span>
      )}
    </div>
  );
}
