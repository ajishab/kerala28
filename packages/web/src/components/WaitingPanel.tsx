import type { SeatInfo } from '../protocol';

export interface WaitingPanelProps {
  code: string;
  seats: SeatInfo[] | null;
  onFillBots(): void;
  onLeave(): void;
  copyText?: (text: string) => void;
}

/** Pre-game panel for private tables: the big shareable code (G6 — the table
 *  route IS the invite link), joined handles, fill-bots start. */
export function WaitingPanel({ code, seats, onFillBots, onLeave, copyText }: WaitingPanelProps) {
  const copy =
    copyText ??
    ((text: string) => {
      void navigator.clipboard?.writeText(text);
    });
  const joined = seats?.filter((s) => s.occupied) ?? [];
  return (
    <div class="waiting-panel">
      <h2>Waiting for players</h2>
      <p class="table-code" data-testid="table-code">
        {code}
      </p>
      <button class="btn" onClick={() => copy(`${location.origin}/#/t/${code}`)}>
        Copy invite link
      </button>
      <ul class="joined-list">
        {joined.map((s) => (
          <li key={s.seat}>
            {s.handle}
            {s.isBot ? ' (bot)' : ''}
          </li>
        ))}
        {joined.length === 0 && <li class="muted">Just you so far…</li>}
      </ul>
      <button class="btn primary" data-testid="fill-bots" onClick={onFillBots}>
        Fill with bots &amp; start
      </button>
      <button class="btn ghost" onClick={onLeave}>
        Leave
      </button>
    </div>
  );
}
