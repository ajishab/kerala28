import { useEffect } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import type { TablePos } from '../seats';
import { Avatar } from './Avatar';
import { EMOTE_GLYPH } from './EmotePicker';

/** How long an emote bubble stays visible before auto-clearing. */
export const EMOTE_MS = 2_500;

export interface EmoteSlotProps {
  seat: number;
  /** Accessible name of the reacting player ('You' for self). */
  name: string;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

/** The reserved emote bubble — absolutely positioned by CSS so appearing and
 *  clearing never reflows the felt. Shared by plates and the player bar so
 *  EMOTE_MS has a single home. */
export function EmoteSlot({ seat, name, emote, onEmoteDone }: EmoteSlotProps) {
  useEffect(() => {
    if (emote === null) return;
    const id = setTimeout(() => onEmoteDone(emote.id), EMOTE_MS);
    return () => clearTimeout(id);
  }, [emote?.id]);
  return (
    <span
      class="emote-slot"
      data-testid={`emote-slot-${seat}`}
      role={emote !== null ? 'img' : undefined}
      aria-label={emote !== null ? `${name} reacts: ${emote.kind}` : undefined}
    >
      {emote !== null ? EMOTE_GLYPH[emote.kind] : null}
    </span>
  );
}

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
  /** On-felt placement ('top' | 'left' | 'right'); self renders in PlayerBar
   *  instead, so 'bottom' never reaches here. */
  plate: Exclude<TablePos, 'bottom'>;
  /** True for the seat that set the trump (view.highBid.seat once trumpSet) —
   *  wires the previously dormant .trump-caller CSS marker. */
  isCaller: boolean;
  /** True during bidding once this seat has passed (eliminated from the
   *  auction) — renders the "passed" chip and dims the plate. */
  passed: boolean;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

/** An avatar nameplate overlaid ON the felt (R2, poker-app pattern). Keeps
 *  the .seat-badge class, seat-N/data-seat testids, and the exact chip
 *  strings — all load-bearing (table-render + reconnect/resign e2e). Status
 *  is never color-only: away-family seats get the chip TEXT + dimmed avatar
 *  + dashed border; the turn ring is doubled by sr-only text. */
export function SeatBadge({ info, cards, isTurn, isSelf, plate, isCaller, passed, emote, onEmoteDone }: SeatBadgeProps) {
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
  const off = info.occupied && !info.isBot && (info.botControlled || !info.connected);
  const name = isSelf ? 'You' : info.handle;
  return (
    <div
      class={`seat-badge plate plate-${plate}${isTurn ? ' turn' : ''}${isCaller ? ' trump-caller' : ''}${off ? ' off' : ''}${passed ? ' passed' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <Avatar handle={info.handle} isBot={info.isBot} size={36} />
      <div class="plate-id">
        <span class="seat-name" title={info.handle}>
          {name}
          {isTurn && <span class="sr-only"> — on turn</span>}
        </span>
        {chip !== null && <span class="seat-chip">{chip}</span>}
        {passed && <span class="seat-chip passed" data-testid={`passed-badge-${info.seat}`}>passed</span>}
        {!isSelf && info.occupied && <span class="seat-count">{cards} cards</span>}
      </div>
      <EmoteSlot seat={info.seat} name={name} emote={emote} onEmoteDone={onEmoteDone} />
    </div>
  );
}
