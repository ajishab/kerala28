import { suitOf, type GameEvent, type Seat, type SeatView } from '@kerala28/engine';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';
import type { SeatInfo } from '../protocol';
import { posFor } from '../seats';
import type { Cue, TrickRecord } from '../tableStore';
import { Card } from './Card';

/** Table-moment pacing constants — the single home for these numbers.
 *  CSS mirrors (styles.css tokens): --dur-cue = CUE_MS, --dur-sweep = SWEEP_MS,
 *  --dur-reveal = REVEAL_MS. Server-side, timings.botMs (BOT_THINK_MS = 650)
 *  paces frame ARRIVAL; these constants pace what stays on screen. */
export const CUE_MS = 900;
/** Completed trick stays readable: all four cards + winner ring. */
export const TRICK_HOLD_MS = 1_800;
/** Sweep-to-winner exit after the hold. */
export const SWEEP_MS = 420;
/** Manual CALL_TRUMP reveal (auto reveals get the plain CUE_MS banner). */
export const REVEAL_MS = 1_400;
/** Render-side stagger for plays that were buffered while a completed trick
 *  was held on the felt: one play revealed per STAGE_MS until the paint
 *  catches up to the live view.trick. JS timer only (no CSS mirror — the
 *  card-land entrance itself stays --dur-move). Kept below timings.botMs
 *  (650, server) so a live server-paced stream never queues behind it. */
export const STAGE_MS = 450;

/** Human copy for a cue banner; null = no banner (silent fast-forward, or an
 *  overlay owns it). */
export function cueText(e: GameEvent, seats: SeatInfo[] | null): string | null {
  const name = (s: Seat): string => seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`;
  switch (e.type) {
    case 'hand_started':
      return `Hand ${e.hand} — ${name(e.dealer)} deals`;
    case 'bid':
      return `${name(e.seat)} bids ${e.value}`;
    case 'passed':
      return `${name(e.seat)} passes`;
    case 'redealt':
      return `${name(e.seat)} redeals`;
    case 'trump_set':
      return `${name(e.seat)} sets the trump face-down`;
    case 'trump_revealed':
      return `${name(e.by)} calls trump — ${SUIT_GLYPH[suitOf(e.card)]}`;
    case 'trick_won':
      return `${name(e.seat)} takes the trick (+${e.points})`;
    case 'played':
      return null; // the card appearing in the trick IS the cue
    case 'dealt':
      return null; // the fan re-render IS the cue
    case 'hand_scored':
      return null; // HandResult overlay owns this cue
    case 'match_won':
      return null; // MatchEnd overlay renders from view.winner
  }
}

/** Per-event hold duration — exported so tests pin the pacing contract. */
export function cueHoldMs(e: GameEvent): number {
  if (e.type === 'trick_won') return TRICK_HOLD_MS + SWEEP_MS;
  if (e.type === 'trump_revealed' && !e.auto) return REVEAL_MS;
  return CUE_MS;
}

export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  cues: Cue[];
  seats: SeatInfo[] | null;
  /** Server-said leader of the trick in progress (view.trickLeader). null
   *  hides the empty-felt "X leads" chip (pre-playing phases). */
  leader?: Seat | null;
  onCueDone(id: number): void;
  /** On-felt overlays owned by the parent (seat nameplates). Rendered inside
   *  .trick-area; purely decorative for this component. */
  children?: ComponentChildren;
  /** R4: when set, the felt paints this recorded trick as a frozen "held"
   *  look. Pure render-seam override — the cue queue, hold timers, and the
   *  revealed counter keep running untouched underneath, so exiting replay
   *  lands on the correct live paint. Absent ⇒ byte-identical behavior
   *  (trick-pacing pins it). */
  replay?: { trick: TrickRecord; label: string } | null;
  /** Felt tap while replaying (and nothing else) calls this instead of
   *  skipping cues. */
  onExitReplay?(): void;
}

/** State is already final (snapshot); cues only drive transient presentation.
 *  One cue at a time, in order, auto-dismissed after cueHoldMs; tapping
 *  fast-forwards. hand_scored cues are left alone — HandResult dismisses them.
 *  trick_won: hold the completed trick (winner ringed, rest dimmed), then
 *  sweep toward the winner. trump_revealed manual: the lamp-flare banner.
 *  The held trick's cards come from `current.trick` — a snapshot the reducer
 *  attaches to THAT cue at creation time — never from a scalar "last trick"
 *  field, which a later trick_won could overwrite while this cue is still
 *  queued (bot bursts can queue several trick_won cues back to back). */
export function TrickArea({ self, trick, cues, seats, leader = null, onCueDone, children, replay = null, onExitReplay }: TrickAreaProps) {
  const current = cues[0] ?? null;
  const [sweeping, setSweeping] = useState(false);
  const held =
    current !== null && current.event.type === 'trick_won' && current.trick !== undefined ? current.trick : null;

  /** Staged reveal — presentation only. `trick` IS the applied snapshot;
   *  `revealed` is merely how many of its plays are painted yet. It lags
   *  trick.length only when plays arrived while a trick_won hold pinned the
   *  felt to held.plays; the catch-up then paces one play per STAGE_MS so no
   *  two plays ever land in one commit. Pacing is decided by TIME, not by a
   *  length comparison: lastStagedAt is the timestamp of the most recent
   *  reveal that went through the staged (paced) path (-Infinity when the
   *  last reveal was live), and every new reveal waits out
   *  max(0, STAGE_MS - (now - lastStagedAt)). A lone new play in quiet time
   *  therefore paints in the same commit — zero added latency on the live
   *  path — while a play arriving within STAGE_MS of a staged reveal is
   *  itself staged, so catch-up completion never lets the next live play
   *  land on top of the last staged card. Initial mount paints everything:
   *  a welcome/resync snapshot is not a burst. Authoritative application
   *  (view/legal/hand) is never delayed. */
  const [revealed, setRevealed] = useState(trick.length);
  const lastStagedAt = useRef(-Infinity);

  useEffect(() => {
    if (revealed > trick.length) {
      // Wholesale trick replacement (trick_won reset / new hand / resync):
      // snap down — never stage a trick that is already gone.
      lastStagedAt.current = -Infinity;
      setRevealed(trick.length);
      return;
    }
    if (held !== null) return; // frozen: the felt belongs to the held trick
    if (revealed === trick.length) return; // caught up — nothing to paint
    const wait = lastStagedAt.current + STAGE_MS - Date.now();
    if (trick.length - revealed === 1 && wait <= 0) {
      setRevealed(trick.length); // live path: zero added latency (lastStagedAt untouched)
      return;
    }
    if (wait <= 0) {
      lastStagedAt.current = Date.now(); // buffered burst: first play paints now…
      setRevealed(revealed + 1);
      return;
    }
    const t = setTimeout(() => {
      lastStagedAt.current = Date.now(); // …the rest one per STAGE_MS — and a play
      setRevealed((r) => r + 1); //           arriving inside the window is staged too
    }, wait);
    return () => clearTimeout(t);
  }, [trick, revealed, held !== null]);

  useEffect(() => {
    setSweeping(false);
    if (current === null) return;
    const e = current.event;
    if (e.type === 'hand_scored') return; // overlay-owned
    if (e.type === 'trick_won' && current.trick !== undefined) {
      const sweepT = setTimeout(() => setSweeping(true), TRICK_HOLD_MS);
      const doneT = setTimeout(() => onCueDone(current.id), TRICK_HOLD_MS + SWEEP_MS);
      return () => {
        clearTimeout(sweepT);
        clearTimeout(doneT);
      };
    }
    const text = cueText(e, seats);
    if (text === null) {
      onCueDone(current.id); // silent cue — fast-forward immediately
      return;
    }
    // Degraded trick_won (no trick data attached to this cue): there are no
    // held cards to read, so the banner gets only the ordinary CUE_MS.
    const holdMs = e.type === 'trick_won' ? CUE_MS : cueHoldMs(e);
    const t = setTimeout(() => onCueDone(current.id), holdMs);
    return () => clearTimeout(t);
  }, [current?.id]); // sound: current.trick is immutable for a given cue id (attached once, at creation) — re-arming only on cue id is safe (see tableStore L7 tests)

  const nameOf = (s: Seat): string =>
    s === self ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const reveal =
    current !== null && current.event.type === 'trump_revealed' && !current.event.auto ? current.event : null;
  const plays = replay !== null ? replay.trick.plays : held !== null ? held.plays : trick.slice(0, revealed);
  const ringWinner = replay !== null ? replay.trick.winner : held !== null ? held.winner : null;
  const banner =
    current !== null && current.event.type !== 'hand_scored' && reveal === null
      ? cueText(current.event, seats)
      : null;
  return (
    <div
      class="trick-area"
      data-replay={replay !== null ? '1' : undefined}
      data-sweep={replay === null && held !== null && sweeping ? posFor(self, held.winner) : undefined}
      onClick={() => {
        if (replay !== null) {
          onExitReplay?.(); // browsing: the tap means "back to live", never a cue skip
          return;
        }
        if (current !== null && current.event.type !== 'hand_scored') {
          onCueDone(current.id); // skip the hold/banner…
          return;
        }
        if (revealed < trick.length) {
          lastStagedAt.current = -Infinity; // user chose "now" — the next arrival is live
          setRevealed(trick.length); // …or skip the staging, straight to live
        }
      }}
    >
      {(replay !== null
        ? [
            <div class="replay-layer" key={replay.label}>
              {plays.map((p) => (
                <div
                  key={`${p.seat}-${p.card}`}
                  class={`trick-card pos-${posFor(self, p.seat)}${p.seat === ringWinner ? ' won' : ' spent'}`}
                >
                  <Card card={p.card} />
                </div>
              ))}
            </div>,
          ]
        : plays.map((p) => (
            <div
              key={`${p.seat}-${p.card}`}
              class={`trick-card pos-${posFor(self, p.seat)}${
                ringWinner === null ? '' : p.seat === ringWinner ? ' won' : ' spent'
              }`}
            >
              <Card card={p.card} />
            </div>
          )))}
      {replay !== null ? (
        <div class="trick-context replay-chip" data-testid="trick-context" role="status">
          <span>Replay · {replay.label}</span>
          <span class="replay-hint">Live ↗</span>
        </div>
      ) : (
        (plays.length > 0 || leader !== null) && (
          <div class="trick-context" data-testid="trick-context">
            {plays.length > 0 ? (
              <>
                <span>{nameOf(plays[0]!.seat)} led</span>
                <span class={`lead-suit ${SUIT_COLOR[suitOf(plays[0]!.card)]}`}>
                  {SUIT_GLYPH[suitOf(plays[0]!.card)]}
                </span>
              </>
            ) : (
              <span>{leader === self ? 'You lead' : `${nameOf(leader!)} leads`}</span>
            )}
          </div>
        )
      )}
      {replay === null && reveal !== null && (
        <div class="trump-reveal" role="status" data-testid="trump-reveal">
          <span class={`glyph ${SUIT_COLOR[suitOf(reveal.card)]}`}>{cardLabel(reveal.card)}</span>
          <span class="caller">{nameOf(reveal.by)} calls trump</span>
        </div>
      )}
      {replay === null && banner !== null && (
        <div class="cue-banner" role="status">
          {banner}
        </div>
      )}
      {children}
    </div>
  );
}
