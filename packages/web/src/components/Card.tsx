import { rankOf, suitOf, type CardId } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. data-rank /
 *  data-suit feed the CSS corner indices (styles.css .card-face::before/after)
 *  — additive attributes only: no new child nodes, no text change. */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${dimmed ? ' dimmed' : ''}`;
  const rank = rankOf(card);
  const suit = SUIT_GLYPH[suitOf(card)];
  if (!onTap) {
    return (
      <span class={cls} data-rank={rank} data-suit={suit} aria-label={cardLabel(card)}>
        {cardLabel(card)}
      </span>
    );
  }
  return (
    <button
      class={cls}
      data-rank={rank}
      data-suit={suit}
      onClick={onTap}
      aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}
    >
      {cardLabel(card)}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
