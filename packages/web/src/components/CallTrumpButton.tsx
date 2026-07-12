import type { Move } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import type { StorageLike } from '../auth';

export const CALLOUT_KEY = 'k28.calltrump.v1';

export interface CallTrumpButtonProps {
  legal: Move[];
  onMove(m: Move): void;
  storage?: StorageLike;
}

/** Exists in the DOM iff CALL_TRUMP ∈ legal — the button's appearance IS the
 *  teaching affordance (spec §3: never disabled/greyed at other times).
 *  Revealing is irreversible → confirm step. First appearance per device gets
 *  a dismissible callout (G5). */
export function CallTrumpButton({ legal, onMove, storage }: CallTrumpButtonProps) {
  const store: StorageLike = storage ?? localStorage;
  const move = legal.find((m): m is Extract<Move, { type: 'CALL_TRUMP' }> => m.type === 'CALL_TRUMP');
  const [confirming, setConfirming] = useState(false);
  const [showCallout, setShowCallout] = useState(() => store.getItem(CALLOUT_KEY) === null);
  const available = move !== undefined;
  useEffect(() => {
    if (!available) setConfirming(false);
  }, [available]);
  if (move === undefined) return null;

  const dismiss = (): void => {
    store.setItem(CALLOUT_KEY, '1');
    setShowCallout(false);
  };

  return (
    <div class="call-trump">
      {showCallout && (
        <div class="callout" data-testid="calltrump-callout">
          Can't follow suit? You may reveal the trump.
          <button onClick={dismiss}>Got it</button>
        </div>
      )}
      {confirming ? (
        <span>
          <button
            class="btn danger"
            data-testid="calltrump-confirm"
            onClick={() => {
              dismiss();
              setConfirming(false);
              onMove(move);
            }}
          >
            Reveal the trump — sure?
          </button>
          <button class="btn" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button class="btn accent" data-testid="calltrump" onClick={() => setConfirming(true)}>
          CALL TRUMP
        </button>
      )}
    </div>
  );
}
