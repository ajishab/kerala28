import type { CardId, Move } from '@kerala28/engine';
import { displaySort } from '../cards';
import { Card, CardBack } from './Card';

export interface HandFanProps {
  hand: CardId[];
  legal: Move[];
  pending: boolean;
  myTrumpCard: CardId | null;
  onPlay?: (card: CardId) => void;
}

/** The player's own 8 cards. Playability derives ONLY from `legal` (Global
 *  Constraint — no client rules): legal cards bright + tappable, illegal
 *  cards dimmed but present, everything inert while a move is pending. The
 *  bidder's concealed trump renders face-down at the end of the fan. */
export function HandFan({ hand, legal, pending, myTrumpCard, onPlay }: HandFanProps) {
  const playable = new Set(
    legal.filter((m): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY').map((m) => m.card),
  );
  const anyPlay = playable.size > 0;
  return (
    <div class="hand-fan" data-pending={pending ? '1' : '0'}>
      {displaySort(hand).map((c) => (
        <Card
          key={c}
          card={c}
          dimmed={anyPlay && !playable.has(c)}
          onTap={!pending && playable.has(c) && onPlay ? () => onPlay(c) : undefined}
        />
      ))}
      {myTrumpCard !== null && (
        <div class="my-trump" data-testid="my-trump" title="Your concealed trump">
          <CardBack />
        </div>
      )}
    </div>
  );
}
