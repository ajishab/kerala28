import { teamOf, type SeatView, type Team } from '@kerala28/engine';

export const SAVE_PROMPT_KEY = 'k28.saveprompt.v1';

export interface MatchEndProps {
  view: SeatView;
  showSavePrompt: boolean;
  onRematch(): void;
  onHome(): void;
  onSaveStats(): void;
  onDismissSave(): void;
}

/** Match-complete overlay. Two honest endings: first-to-+target, or the cut
 *  rule (a team falling to −target loses immediately) — the copy names which
 *  one happened. INTERIM: "Rematch" creates a NEW table with the same format —
 *  no same-seats primitive exists server-side yet. Same-seats rematch is a
 *  tracked hard v1-completion dependency (research §4.4, core social loop),
 *  owned by plans/2026-07-11-v1-completion-emotes-e2e.md Task 5, which swaps
 *  this button to keep the same 4 seats. */
export function MatchEnd({ view, showSavePrompt, onRematch, onHome, onSaveStats, onDismissSave }: MatchEndProps) {
  if (view.winner === null) return null;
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
      <button class="btn primary" onClick={onRematch}>
        Rematch (new table, same format)
      </button>
      <button class="btn" data-testid="match-end-home" onClick={onHome}>
        Home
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
