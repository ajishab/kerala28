import { useEffect, useRef, useState } from 'preact/hooks';
import type { GameSocket } from '../socket';
import type { Route } from '../router';
import type { Session } from '../session';
import { initialQueueState, reduceQueue, type QueueInput, type QueueUiState } from '../queueStore';
import { formatLabel } from '../format';

export interface QueueProps {
  format: 3 | 6;
  createSocket(format: 3 | 6): GameSocket;
  navigate(r: Route): void;
  saveSession(s: Session): void;
  now?: () => number;
}

export function Queue({ format, createSocket, navigate, saveSession, now = Date.now }: QueueProps) {
  const [attempt, setAttempt] = useState(0); // bumping re-runs the socket effect (Requeue)
  const [state, setState] = useState<QueueUiState>(initialQueueState);
  const [, tick] = useState(0);
  const sockRef = useRef<GameSocket | null>(null);

  useEffect(() => {
    setState(initialQueueState);
    let st: QueueUiState = initialQueueState;
    const dispatch = (input: QueueInput): void => {
      st = reduceQueue(st, input);
      setState(st);
    };
    const sock = createSocket(format);
    sockRef.current = sock;
    sock.onMessage = (msg) => dispatch({ kind: 'msg', msg });
    sock.onStatus = (status) => dispatch({ kind: 'status', status, at: now() });
    sock.connect();
    return () => {
      sockRef.current = null;
      sock.close();
    };
  }, [format, attempt]);

  useEffect(() => {
    if (state.kind === 'matched') {
      saveSession({ tableId: state.tableId, seat: state.seat });
      navigate({ name: 'table', code: state.tableId });
    }
  }, [state]);

  useEffect(() => {
    if (state.kind !== 'waiting') return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [state.kind]);

  const waited = state.kind === 'waiting' ? Math.max(0, Math.round((now() - state.since) / 1000)) : 0;

  return (
    <main class="screen">
      <h1>Ranked — {formatLabel(format)}</h1>
      {(state.kind === 'connecting' || state.kind === 'waiting') && (
        <>
          <p role="status">Finding players near your rating…</p>
          {state.kind === 'waiting' && <p class="muted">{waited}s — the search widens the longer you wait.</p>}
        </>
      )}
      {state.kind === 'matched' && <p role="status">Match found — joining your table…</p>}
      {state.kind === 'failed' && (
        <>
          <p class="error" role="alert">
            {state.reason === 'requeued'
              ? 'You joined the queue somewhere else — only the newest spot counts.'
              : 'The queue connection ended.'}
          </p>
          <button class="btn primary" data-testid="requeue" onClick={() => setAttempt((n) => n + 1)}>
            Requeue
          </button>
        </>
      )}
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        Cancel
      </button>
    </main>
  );
}
