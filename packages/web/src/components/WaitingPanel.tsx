import { useState } from 'preact/hooks';
import type { SeatInfo } from '../protocol';
import { shareInvite, type ShareOutcome } from '../share';

export interface WaitingPanelProps {
  code: string;
  seats: SeatInfo[] | null;
  onFillBots(allowLateJoin: boolean): void;
  onLeave(): void;
  /** Injectable for tests; defaults to the real share/copy chain. */
  share?: (url: string) => Promise<ShareOutcome>;
}

/** Pre-game panel for private tables: the big shareable code (G6 — the table
 *  route IS the invite link), joined handles, fill-bots start. Invite uses the
 *  native share sheet on mobile (reliable on iPhone) and a clipboard copy with
 *  a "Link copied!" confirmation elsewhere. */
export function WaitingPanel({ code, seats, onFillBots, onLeave, share = shareInvite }: WaitingPanelProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [allowLateJoin, setAllowLateJoin] = useState(false);
  const invite = async (): Promise<void> => {
    const url = `${location.origin}/#/t/${code}`;
    const outcome = await share(url);
    if (outcome === 'copied') setFeedback('Link copied!');
    else if (outcome === 'failed') setFeedback(url); // show it so they can copy it by hand
    else setFeedback(null); // 'shared' — the OS share sheet owns the confirmation
  };
  const joined = seats?.filter((s) => s.occupied) ?? [];
  return (
    <div class="waiting-panel">
      <h2>Waiting for players</h2>
      <p class="table-code" data-testid="table-code">
        {code}
      </p>
      <button class="btn" data-testid="invite-btn" onClick={() => void invite()}>
        Invite a friend
      </button>
      {feedback !== null && (
        <p class="hint" role="status" data-testid="invite-feedback">
          {feedback}
        </p>
      )}
      <ul class="joined-list">
        {joined.map((s) => (
          <li key={s.seat}>
            {s.handle}
            {s.isBot ? ' (bot)' : ''}
          </li>
        ))}
        {joined.length === 0 && <li class="muted">Just you so far…</li>}
      </ul>
      <label class="check" data-testid="allow-late-join">
        <input
          type="checkbox"
          checked={allowLateJoin}
          onChange={(e) => setAllowLateJoin((e.target as HTMLInputElement).checked)}
        />
        Let friends join late &amp; take a bot seat
      </label>
      <button class="btn primary" data-testid="fill-bots" onClick={() => onFillBots(allowLateJoin)}>
        Fill with bots &amp; start
      </button>
      <button class="btn ghost" onClick={onLeave}>
        Leave
      </button>
    </div>
  );
}
