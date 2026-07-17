import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { useState } from 'preact/hooks';
import type { SeatInfo } from '../protocol';
import { Avatar } from './Avatar';

export const SAVE_PROMPT_KEY = 'k28.saveprompt.v1';

export interface MatchEndProps {
  view: SeatView;
  /** True while the server can still produce a same-seats successor; false
   *  once it reported rematch_unavailable/rematch_failed — the button then
   *  becomes the explicitly-labeled create-new-table fallback. */
  sameSeats: boolean;
  showSavePrompt: boolean;
  /** Optional: renders the 48px avatar strip. Absent in direct test renders. */
  seats?: SeatInfo[] | null;
  onRematch(): void;
  onHome(): void;
  onSaveStats(): void;
  onDismissSave(): void;
}

/** Match-complete overlay. Two honest endings: first-to-+target, or the cut
 *  rule (a team falling to −target loses immediately) — the copy names which
 *  one happened. Rematch is one tap and keeps the same 4 seats/partnerships
 *  (research §4.4, GameTable rematch primitive); when the server says
 *  same-seats is impossible (a human seat abandoned), the button is relabeled
 *  to the honest new-table flow — never a silent reshuffle. */
export function MatchEnd({ view, sameSeats, showSavePrompt, seats, onRematch, onHome, onSaveStats, onDismissSave }: MatchEndProps) {
  // Declared before the winner guard so hook order stays stable (Table only
  // mounts MatchEnd when winner !== null, but the guard is kept defensively).
  const [reviewing, setReviewing] = useState(false);
  if (view.winner === null) return null;

  // "View history": dismiss the full overlay so the table + the now-revealed
  // Moves history show behind; a fixed pill brings the results/actions back.
  if (reviewing) {
    return (
      <div class="match-review-pill" data-testid="match-review-pill">
        <span class="muted">Match over</span>
        <button class="btn primary" data-testid="match-results-reopen" onClick={() => setReviewing(false)}>
          Match results
        </button>
      </div>
    );
  }

  const myTeam = teamOf(view.seat);
  const won = view.winner === myTeam;
  const loser = (1 - view.winner) as Team;
  const cut = view.scores[loser] <= -view.target;
  return (
    <div class="overlay match-end" data-testid="match-end">
      <h2>{won ? 'You win!' : 'You lose'}</h2>
      <p data-testid="match-end-copy">
        {cut
          ? `Cut! ${loser === myTeam ? 'You' : 'They'} fell to ${view.scores[loser]} — reaching -${view.target} ends the match.`
          : `First to ${view.target}: final score ${view.scores[0]} : ${view.scores[1]}.`}
      </p>
      {seats != null && (
        <div class="end-players">
          {seats
            .filter((s) => s.occupied)
            .map((s) => (
              <div class="end-player" key={s.seat}>
                <Avatar handle={s.handle} isBot={s.isBot} size={48} />
                <span class="end-name">{s.seat === view.seat ? 'You' : s.handle}</span>
              </div>
            ))}
        </div>
      )}
      <button class="btn primary" data-testid="match-end-rematch" onClick={onRematch}>
        {sameSeats ? 'Rematch — same seats' : 'Rematch (new table, same format)'}
      </button>
      <button class="btn" data-testid="match-end-home" onClick={onHome}>
        Home
      </button>
      <button class="btn ghost" data-testid="match-end-view-history" onClick={() => setReviewing(true)}>
        View history
      </button>
      {showSavePrompt && (
        <div class="save-stats" data-testid="save-stats">
          <p>Save your stats? Add an email — your record carries over to the account.</p>
          <button class="btn accent" onClick={onSaveStats}>
            Save my stats
          </button>
          <button class="btn ghost" onClick={onDismissSave}>
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
