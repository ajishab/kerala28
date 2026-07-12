import type { Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import { secondsLeft } from '../timer';

export interface TurnTimerProps {
  anchor: { seat: Seat; at: number } | null;
  now?: () => number;
}

/** Cosmetic 45 s countdown from the reducer's turn anchor. The server
 *  enforces the timeout; this never gates input. */
export function TurnTimer({ anchor, now = Date.now }: TurnTimerProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (anchor === null) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [anchor]);
  if (anchor === null) return null;
  const secs = secondsLeft(anchor.at, now());
  return (
    <div class="turn-timer" data-testid="turn-timer" data-low={secs <= 10 ? '1' : '0'}>
      {secs}s
    </div>
  );
}
