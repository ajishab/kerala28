import type { SeatInfo } from '../protocol';

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
}

export function SeatBadge({ info, cards, isTurn, isSelf }: SeatBadgeProps) {
  const chip = !info.occupied
    ? 'open seat'
    : info.isBot
      ? 'BOT'
      : info.botControlled
        ? 'BOT (away)'
        : !info.connected
          ? 'away'
          : null;
  return (
    <div
      class={`seat-badge${isTurn ? ' turn' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <span class="seat-name">{isSelf ? 'You' : info.handle}</span>
      {chip !== null && <span class="seat-chip">{chip}</span>}
      {!isSelf && info.occupied && <span class="seat-count">{cards} cards</span>}
      <span class="emote-slot" /> {/* reserved mount point: emote UI lands via the companion v1-completion plan (server protocol addition first) */}
    </div>
  );
}
