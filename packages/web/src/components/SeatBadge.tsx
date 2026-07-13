import { useEffect } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import { EMOTE_GLYPH } from './EmotePicker';

/** How long an emote bubble stays visible before auto-clearing. */
export const EMOTE_MS = 2_500;

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
  /** Newest emote cue for this seat; null renders the empty reserved slot. */
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

export function SeatBadge({ info, cards, isTurn, isSelf, emote, onEmoteDone }: SeatBadgeProps) {
  useEffect(() => {
    if (emote === null) return;
    const id = setTimeout(() => onEmoteDone(emote.id), EMOTE_MS);
    return () => clearTimeout(id);
  }, [emote?.id]);
  const chip = !info.occupied
    ? 'open seat'
    : info.isBot
      ? 'BOT'
      : info.botControlled
        ? info.resigned === true
          ? 'BOT (left)'
          : 'BOT (away)'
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
      <span
        class="emote-slot"
        data-testid={`emote-slot-${info.seat}`}
        role={emote !== null ? 'img' : undefined}
        aria-label={emote !== null ? `${isSelf ? 'You' : info.handle} reacts: ${emote.kind}` : undefined}
      >
        {emote !== null ? EMOTE_GLYPH[emote.kind] : null}
      </span>
    </div>
  );
}
