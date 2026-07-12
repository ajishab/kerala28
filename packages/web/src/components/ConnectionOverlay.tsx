import { useEffect, useState } from 'preact/hooks';
import { RECONNECT_PILL_DELAY_MS, type ConnPhase } from '../tableStore';

export interface ConnectionOverlayProps {
  conn: ConnPhase;
  reconnectingSince: number | null;
  offline: boolean;
  onTakeOver(): void;
  onLeave(): void;
  now?: () => number;
}

/** G3: nothing for the first 1.5 s of reconnecting (most mobile blips are
 *  shorter), then a small pill with the table still rendered underneath.
 *  Full-screen overlay ONLY for replaced / offline / first connect. */
export function ConnectionOverlay({ conn, reconnectingSince, offline, onTakeOver, onLeave, now = Date.now }: ConnectionOverlayProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (conn !== 'reconnecting') return;
    const id = setInterval(() => tick((n) => n + 1), 300);
    return () => clearInterval(id);
  }, [conn]);

  if (conn === 'replaced') {
    return (
      <div class="overlay" data-testid="replaced-overlay">
        <h2>Playing elsewhere</h2>
        <p>This seat was opened in another tab or device.</p>
        <button class="btn primary" onClick={onTakeOver}>
          Take over here
        </button>
        <button class="btn" onClick={onLeave}>
          Leave
        </button>
      </div>
    );
  }
  if (offline) {
    return (
      <div class="overlay" data-testid="offline-overlay">
        <h2>You're offline</h2>
        <p>Waiting for the network. Your seat is held for 60 seconds, then a bot fills in until you return.</p>
      </div>
    );
  }
  if (conn === 'connecting') {
    return (
      <div class="overlay" data-testid="connecting-overlay">
        <p role="status">Joining table…</p>
      </div>
    );
  }
  if (conn === 'reconnecting' && reconnectingSince !== null && now() - reconnectingSince >= RECONNECT_PILL_DELAY_MS) {
    return (
      <div class="reconnect-pill" data-testid="reconnect-pill" role="status">
        Reconnecting…
      </div>
    );
  }
  return null;
}
