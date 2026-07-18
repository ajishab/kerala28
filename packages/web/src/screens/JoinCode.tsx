import { useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { Session } from '../session';

export interface JoinCodeProps {
  api: Api;
  onJoined(s: Session): void;
  onTakeover(code: string): void;
}

export function JoinCode({ api, onJoined, onTakeover }: JoinCodeProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  const join = async (): Promise<void> => {
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length === 0) return;
    setBusy(true);
    setError(null);
    const r = await api.joinTable(trimmed);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (r.value.kind === 'takeover') { onTakeover(trimmed); return; }
    onJoined({ tableId: r.value.tableId, seat: r.value.seat });
  };

  return (
    <section class="home-section join-code">
      <label for="join-code-input">Join with a code</label>
      <input
        id="join-code-input"
        value={code}
        maxLength={64}
        autocapitalize="characters"
        onInput={(e) => setCode((e.target as HTMLInputElement).value)}
      />
      <button class="btn" disabled={busy || code.trim().length === 0} onClick={() => void join()}>
        Join
      </button>
      {error !== null && (
        <p class="error" role="alert">
          {apiErrorCopy(error)}
        </p>
      )}
    </section>
  );
}
