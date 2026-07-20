import { teamOf, type Seat, type SeatView } from '@kerala28/engine';
import { useState } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import { Avatar } from './Avatar';
import { EmotePicker } from './EmotePicker';
import { EmoteSlot } from './SeatBadge';
import { TurnTimer } from './TurnTimer';

export interface PlayerBarProps {
  info: SeatInfo;
  view: SeatView;
  isTurn: boolean;
  isCaller: boolean;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
  onSendEmote(kind: EmoteKind): boolean;
  turnAnchor: { seat: Seat; at: number } | null;
  now(): number;
  soundOn: boolean;
  onToggleSound(): void;
  /** Opens the leave confirm dialog (owned by TableView). */
  onLeaveTap(): void;
}

/** The bottom player bar (R2 — the chess.com player-bar analog): the self
 *  seat badge re-homed between felt and hand. Keeps .seat-badge +
 *  seat-{self}/data-seat (uniqueness preserved: self never renders a plate)
 *  and absorbs TurnTimer, sound-toggle, leave-game and the emote picker
 *  (now a popover behind emote-toggle). Turn ring is a static shadow —
 *  no-animated-box-shadow discipline. */
export function PlayerBar(props: PlayerBarProps) {
  const { info, view, isTurn, isCaller } = props;
  const [emoteOpen, setEmoteOpen] = useState(false);
  const tricks = view.trickCounts[teamOf(info.seat)];
  return (
    <div
      class={`seat-badge player-bar${isTurn ? ' turn' : ''}${isCaller ? ' trump-caller' : ''}${view.phase === 'bidding' && view.passed[info.seat] ? ' passed' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <Avatar handle={info.handle} isBot={info.isBot} size={40} />
      <div class="bar-id">
        <span class="seat-name">
          You
          {isTurn && <span class="sr-only"> — on turn</span>}
        </span>
        <span class="bar-chips">
          <span class="seat-chip">Team {teamOf(info.seat) + 1}</span>
          {view.phase === 'bidding' && view.passed[info.seat] && (
            <span class="seat-chip passed" data-testid={`passed-badge-${info.seat}`}>passed</span>
          )}
          <span class="seat-count">Tricks {tricks}</span>
        </span>
      </div>
      <EmoteSlot seat={info.seat} name="You" emote={props.emote} onEmoteDone={props.onEmoteDone} />
      <div class="bar-tools">
        <TurnTimer anchor={props.turnAnchor} now={props.now} />
        <button
          class="tool-btn icon"
          data-testid="emote-toggle"
          aria-label="Reactions"
          aria-expanded={emoteOpen ? 'true' : 'false'}
          onClick={() => setEmoteOpen(!emoteOpen)}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8" />
            <path d="M9 10h.01M15 10h.01" />
          </svg>
        </button>
        <button
          class="tool-btn icon"
          data-testid="sound-toggle"
          aria-label={props.soundOn ? 'Sound on' : 'Sound off'}
          aria-pressed={props.soundOn ? 'true' : 'false'}
          onClick={props.onToggleSound}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4z" />
            {props.soundOn ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" /> : <path d="M16 9l5 6M21 9l-5 6" />}
          </svg>
        </button>
        {view.winner === null && (
          <button class="tool-btn icon" data-testid="leave-game" aria-label="Leave game" onClick={props.onLeaveTap}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        )}
      </div>
      {emoteOpen && (
        <div class="emote-popover">
          <EmotePicker onEmote={props.onSendEmote} />
        </div>
      )}
    </div>
  );
}
