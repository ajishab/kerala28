import { rankOf, suitOf, type CardId, type Rank, type Suit } from '@kerala28/engine';
import type { JSX } from 'preact';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';

/** Suit paths on a 24×24 grid (direction §6.4, verbatim). Club is circles +
 *  stem. All center art is aria-hidden and PATH/CIRCLE only — SVG <text> is
 *  forbidden on card faces (it would leak into textContent, which
 *  card-visual pins byte-exact). */
const SUIT_PATH: Record<Exclude<Suit, 'C'>, string> = {
  H: 'M12 21C5 14 2 10.5 2 7a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 3.5-3 7-10 14z',
  D: 'M12 1l8 11-8 11-8-11z',
  S: 'M12 2C7 8 3 10.5 3 14a5 5 0 0 0 8 4c-.3 1.8-1 3-2.5 4h7c-1.5-1-2.2-2.2-2.5-4a5 5 0 0 0 8-4c0-3.5-4-6-9-12z',
};

function SuitShape({ suit, cls }: { suit: Suit; cls: string }): JSX.Element {
  if (suit === 'C') {
    return (
      <g class={cls} fill="currentColor">
        <circle cx="12" cy="7" r="4" />
        <circle cx="7" cy="14" r="4" />
        <circle cx="17" cy="14" r="4" />
        <path d="M10.5 16c0 2-.8 3.5-2 5h7c-1.2-1.5-2-3-2-5z" />
      </g>
    );
  }
  return <path class={cls} fill="currentColor" d={SUIT_PATH[suit]} />;
}

/** Court motifs, small, full opacity, above center: J a diagonal blade
 *  chevron, Q a five-petal jasmine rosette, K a three-point crown. */
function Motif({ rank }: { rank: Rank }): JSX.Element | null {
  if (rank === 'J') return <path class="motif" fill="currentColor" d="M6 15 L12 6 L18 15 L15 15 L12 10.5 L9 15 Z" />;
  if (rank === 'Q') {
    return (
      <g class="motif" fill="currentColor">
        <circle cx="12" cy="6.5" r="2.4" />
        <circle cx="6.8" cy="10.3" r="2.4" />
        <circle cx="17.2" cy="10.3" r="2.4" />
        <circle cx="8.8" cy="16.2" r="2.4" />
        <circle cx="15.2" cy="16.2" r="2.4" />
        <circle cx="12" cy="11.5" r="2" />
      </g>
    );
  }
  if (rank === 'K') return <path class="motif" fill="currentColor" d="M5 16 L5 9 L9 12 L12 6 L15 12 L19 9 L19 16 Z" />;
  return null;
}

/** Center art: numbers + A get the large suit watermark; courts get the
 *  dimmer watermark plus a motif (the zari frame is a CSS sibling). */
function CardArt({ card }: { card: CardId }): JSX.Element {
  const rank = rankOf(card);
  const suit = suitOf(card);
  const court = rank === 'J' || rank === 'Q' || rank === 'K';
  return (
    <svg class="card-art" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <SuitShape suit={suit} cls="watermark" />
      {court && <Motif rank={rank} />}
    </svg>
  );
}

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. data-rank /
 *  data-suit feed the CSS corner indices. The visible label is wrapped in
 *  .card-label purely for z-order above the watermark — textContent is
 *  byte-identical to cardLabel(card) (card-visual pins it). */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const rank = rankOf(card);
  const court = rank === 'J' || rank === 'Q' || rank === 'K';
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${court ? ' court' : ''}${dimmed ? ' dimmed' : ''}`;
  const suit = SUIT_GLYPH[suitOf(card)];
  const inner = (
    <>
      <CardArt card={card} />
      {court && <span class="court-frame" aria-hidden="true" />}
      <span class="card-label">{cardLabel(card)}</span>
    </>
  );
  if (!onTap) {
    return (
      <span class={cls} data-rank={rank} data-suit={suit} aria-label={cardLabel(card)}>
        {inner}
      </span>
    );
  }
  return (
    <button class={cls} data-rank={rank} data-suit={suit} onClick={onTap} aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}>
      {inner}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
