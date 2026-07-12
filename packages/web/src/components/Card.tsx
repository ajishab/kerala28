import { suitOf, type CardId } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${dimmed ? ' dimmed' : ''}`;
  if (!onTap) {
    return (
      <span class={cls} aria-label={cardLabel(card)}>
        {cardLabel(card)}
      </span>
    );
  }
  return (
    <button class={cls} onClick={onTap} aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}>
      {cardLabel(card)}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
