# Kerala28 Table Refinements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five owner-feedback refinements after the live polish release: (1) a plain always-editable "Name" box replacing the handle-chip ceremony, (2) staged per-card reveals so bot plays buffered under a trick hold never land on screen at once, (3) a trick-context chip (who led, which suit to follow), (4) a dedicated always-visible trump box, and (5) an always-open history panel — docked below the table on phones, a right-hand column on desktop.

**Architecture:** Everything is client presentation in `packages/web`. The server snapshot stays the only game truth; the one new mechanism is a render-side staging counter inside `TrickArea` that lets the painted trick lag the (already-applied) `view.trick` by at most one play per `STAGE_MS` when plays arrived while a `trick_won` hold pinned the felt — authoritative state application is never delayed. The trick-context chip and trump box read `view.trick`/`view.trickLeader`/`view.trumpSuit` directly (server-said, never re-derived); the history panel is the existing L7 reducer history rendered persistently, with the app's first responsive breakpoint (`@media (min-width: 900px)`) giving it a sticky right column while the game column keeps its mobile-first 480px width.

**Tech Stack:** Preact + TypeScript + Vite (`packages/web`), vitest + @testing-library/preact (jsdom, fake timers), Playwright e2e. CSS + inline SVG only. No new dependencies.

## Global Constraints

- The server snapshot is the ONLY game truth; every `state`/`events` frame replaces `view`/`seats`/`legal` wholesale. Presentation state (holds, the new staging counter, history) lives BESIDE the snapshot and never delays/blocks/mutates authoritative application. Violating this is a blocking defect.
- No client rules engine: lead seat comes from the painted trick's first play / `view.trickLeader` (server-said); lead suit from `suitOf(view.trick[0].card)` (card-ID parsing, same as existing glyph rendering — not rules derivation); trump from `view.trumpRevealed`/`view.trumpSuit`/`view.trumpSet`. NEVER re-derive winners, legality, or turn order.
- `packages/engine` is READ-ONLY. `packages/server` is READ-ONLY for this plan — the server already paces every bot move (`timings.botMs = 650`, verified live). Do NOT touch it.
- Closed dependency set: no new dependencies. CSS + inline data-URI SVG only; transform/opacity animation only; no `filter`/`backdrop-filter`/animated `box-shadow`; `prefers-reduced-motion` blanket kill stays; low-end-phone smooth.
- Bounded collections (existing `MAX_CUES`/`MAX_HISTORY_HANDS` untouched); timings are named constants in ONE place (`TrickArea.tsx` — this plan adds `STAGE_MS = 450` there); tap-to-skip on every hold AND on the new staging catch-up.
- The kerala-identity visual direction (`.superpowers/ultra/plan6/visual-direction.md`) is the visual language: new boxes/panels use `--well` fill, `--kasavu-line` hairline, `--radius`/`--radius-lg`, `--elev-2`, micro-label typography (`0.68rem` uppercase `0.08em`), the two-reds rule (`--card-red-lift` on dark).
- Tests: every touched behavior keeps/extends real coverage. The burst fix carries a discriminating fake-timer test that reproduces the buffered-plays-after-hold timeline and FAILS on today's code before the fix. Root `pnpm test` and `pnpm typecheck` green after every task; full e2e green vs staging at the end.
- localStorage keys unchanged. `data-testid`s change ONLY where a task explicitly updates every consumer in the same task: `handle-chip`/`handle-edit`/`handle-save` → `name-box` (+ label "Name") in Task 5; `history-sheet`/`history-open`/`history-close` → `history-panel` (no toggle) in Task 4; `trump-concealed`/`trump-revealed` KEEP their testids (they relocate into the new trump box — all existing consumers keep passing). e2e never touches any removed testid (`reconnect.spec.ts` uses only `join-go`; verified).
- Conventional commits, scope `web`.

---

## Architecture — the burst diagnosis and the staging design (read before Task 1)

### Diagnosed mechanism (verified against `src/components/TrickArea.tsx` and `src/tableStore.ts`; `.superpowers/ultra/plan7/presentation-pipeline.md` §3)

The server paces correctly: one `events` WS frame per move, ~650ms apart. The burst is client-side render buffering:

1. The frame completing a trick carries `[played, trick_won]`. The reducer attaches the completed trick to the `trick_won` cue (`Cue.trick`) and replaces `view` wholesale — `view.trick` is already `[]`.
2. While that `trick_won` cue is `cues[0]`, TrickArea pins the felt to the frozen `held.plays` for `TRICK_HOLD_MS + SWEEP_MS = 2,220ms`. Meanwhile 2–3 bot `played` frames (650ms apart) arrive and are absorbed into the live `trick` prop — invisibly, because `shown = held !== null ? held.plays : trick`.
3. When the hold's `onCueDone` fires, the queued silent `played` cues self-dismiss synchronously and `shown` flips to the live `trick` prop wholesale: every buffered card mounts in ONE commit, all firing the `card-land` entrance animation simultaneously. `floor(2220 / 650) = 3` plays can land at once.

### The fix: a render-side staging counter (Task 1)

`TrickArea` gains `revealed: number` state — how many plays of the live `trick` prop are painted (`trick.slice(0, revealed)`) — plus a `lastStagedAt` ref: the timestamp of the most recent reveal that happened via the STAGED (paced) path, `-Infinity` when the last reveal was live. Rules, in one effect:

- `revealed > trick.length` → snap down (wholesale trick replacement: trick_won reset / new hand / resync) and clear `lastStagedAt`.
- A `trick_won` hold is active → frozen (plays buffer invisibly, exactly as today).
- Otherwise every un-painted play is revealed after `wait = max(0, STAGE_MS − (now − lastStagedAt))` — the **pacing window**:
  - Exactly ONE un-painted play with `wait = 0` (quiet time, previous reveal live or long past) → paint immediately in the same commit (**live path: zero added latency** — the server's 650ms cadence renders as today). Live reveals do NOT touch `lastStagedAt`.
  - TWO OR MORE un-painted plays with `wait = 0` (a buffered burst, only possible after a hold) → paint the first immediately AND record `lastStagedAt = now`; the rest follow one per `STAGE_MS = 450` (each timer reveal re-records `lastStagedAt`). `STAGE_MS < botMs` so a live stream never queues behind the catch-up.
  - `wait > 0` (the previous reveal was staged less than STAGE_MS ago) → a timer paces the next reveal at `wait`, and that reveal records `lastStagedAt = now`. This is the critical case the length-based heuristic missed: a genuinely live play arriving moments after the catch-up's last staged card is itself staged, so it can never land visually on top of it. Chained delays self-extinguish: each subsequent 650ms-cadence live arrival shrinks the residual delay by `botMs − STAGE_MS = 200ms` until the live path resumes.
- Tap on the felt: skips the current hold as today; if no hold, snaps `revealed` to `trick.length` and clears `lastStagedAt` (skip-to-live).
- Initial mount paints everything (`useState(trick.length)`) — a welcome/resync snapshot is not a burst.

There is deliberately NO "catch-up complete" reset the instant `revealed === trick.length`: whether the next arrival is paced is decided purely by elapsed time since the last staged reveal, never by a length comparison that a new arrival can race.

Authoritative state is untouched: `legal`, `view`, the hand fan all apply instantly; only which already-applied trick plays are *painted yet* is staged.

### Layout decision (Task 4)

First responsive breakpoint in the codebase: `@media (min-width: 900px)` turns the table screen into a two-column grid — `minmax(0, 480px)` game column (mobile-first width preserved) + `320px` sticky, internally-scrolling history column (`max-width: 812px` total; at exactly 900px viewport that leaves 44px of margin — no horizontal scroll). Below 900px the panel docks in-flow below the hand/emote area, capped at `200px`, internally scrolling, newest at top. The History toggle button is removed entirely (the dock is always visible; the page scrolls to it on short viewports); the sound button stays.

---

### Task 1: Staged trick reveals — the burst fix

**Files:**
- Modify: `packages/web/src/components/TrickArea.tsx`
- Test: `packages/web/tests/trick-pacing.test.tsx`

**Interfaces:**
- Consumes: `Cue` from `src/tableStore.ts` (unchanged); `TrickAreaProps { self, trick, cues, seats, onCueDone }` (unchanged this task).
- Produces: `export const STAGE_MS = 450` from `src/components/TrickArea.tsx` (Task 2 re-reads this file; tests import it). TrickArea renders at most one NEW `.trick-card` per commit during catch-up, and no reveal ever lands within STAGE_MS of a staged-path reveal — including a live play arriving right after the catch-up finishes.

- [ ] **Step 1: Add the named constant (so the failing test can import it without a module error)**

In `packages/web/src/components/TrickArea.tsx`, directly below `export const REVEAL_MS = 1_400;` add:

```tsx
/** Render-side stagger for plays that were buffered while a completed trick
 *  was held on the felt: one play revealed per STAGE_MS until the paint
 *  catches up to the live view.trick. JS timer only (no CSS mirror — the
 *  card-land entrance itself stays --dur-move). Kept below timings.botMs
 *  (650, server) so a live server-paced stream never queues behind it. */
export const STAGE_MS = 450;
```

- [ ] **Step 2: Write the discriminating failing test**

Append to `packages/web/tests/trick-pacing.test.tsx` (add `STAGE_MS` to the existing import from `'../src/components/TrickArea'`, and `render` is already imported). The implementation reads `Date.now()` for the pacing window, so `vi.useFakeTimers()` must fake `Date` — vitest does by default; if this file ever passes an explicit `toFake` list, `'Date'` must be in it:

```tsx
describe('staged reveals — plays buffered under a hold never land at once (the burst fix)', () => {
  const p1 = { seat: 1, card: '9C', afterReveal: false } as const;
  const p2 = { seat: 2, card: 'KC', afterReveal: false } as const;
  const p3 = { seat: 3, card: 'QC', afterReveal: false } as const;

  it('replays the diagnosed timeline: two plays buffered under a trick_won hold reveal one per STAGE_MS after the hold releases', () => {
    vi.useFakeTimers();
    const cue = trickWonCue(20, 2, 5, lastTrick);
    const onCueDone = vi.fn();
    // t=0: the trick-completing frame — snapshot trick already [], hold starts
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[cue]} seats={seats} onCueDone={onCueDone} />,
    );
    // t≈650 and t≈1300: two bot plays of the NEXT trick arrive under the hold
    act(() => {
      vi.advanceTimersByTime(650);
    });
    rerender(<TrickArea self={0} trick={[p1]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    act(() => {
      vi.advanceTimersByTime(650);
    });
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    // still the held trick — buffered plays stay invisible
    expect(container.querySelectorAll('.trick-card')).toHaveLength(4);
    // t=2220: hold + sweep elapse; the parent dismisses the cue (reducer cueDone)
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + SWEEP_MS - 1300 + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(20);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    // TODAY both buffered cards mount in this one commit. Staged: exactly ONE.
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1);
    expect(container.querySelector('.trick-card.pos-left')).not.toBeNull(); // seat 1 for self 0
    act(() => {
      vi.advanceTimersByTime(STAGE_MS);
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
    expect(container.querySelector('.trick-card.pos-top')).not.toBeNull(); // seat 2
  });

  it('a live play arriving just after the catch-up finishes is itself staged — catch-up completion never re-opens the burst', () => {
    // The most common post-hold shape: exactly 2 plays buffer under the hold
    // (TRICK_HOLD_MS + SWEEP_MS = 2220ms vs the 650ms bot cadence), and the
    // 3rd, genuinely live play lands moments after the 2nd staged reveal.
    // A length-based "catch-up complete" reset paints it in the same breath
    // as card 2 — the exact burst symptom this task exists to fix.
    vi.useFakeTimers();
    const cue = trickWonCue(21, 2, 5, lastTrick);
    const onCueDone = vi.fn();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[cue]} seats={seats} onCueDone={onCueDone} />,
    );
    rerender(<TrickArea self={0} trick={[p1]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + SWEEP_MS + 10);
    });
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1); // burst: card 1 paints now
    act(() => {
      vi.advanceTimersByTime(STAGE_MS);
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2); // card 2 at +STAGE_MS
    // 50ms later — inside the pacing window — the live 3rd play arrives
    act(() => {
      vi.advanceTimersByTime(50);
    });
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    // It must NOT paint in this commit: that would land it 50ms behind card 2.
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(STAGE_MS - 50); // a full STAGE_MS after card 2
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(3);
  });

  it('degrades to zero added latency: a lone new play with nothing buffered paints in the same commit, no timer', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2); // still instant — one at a time is live
  });

  it('tap-to-skip during catch-up snaps straight to the live trick', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1); // burst → staged
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(container.querySelectorAll('.trick-card')).toHaveLength(3); // skip-to-live
  });

  it('initial mount paints the whole trick — a welcome/resync snapshot is not a burst', () => {
    const { container } = render(
      <TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
  });

  it('a wholesale trick reset (trick_won arrives mid-catch-up) snaps the stage down, never paints ghosts', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    rerender(<TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(STAGE_MS * 4); // no stale timers resurrect anything
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(0);
  });
});
```

- [ ] **Step 3: Run to verify the discriminating failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx`
Expected: FAIL — the first new test's `expect(container.querySelectorAll('.trick-card')).toHaveLength(1)` reports length **2** (today both buffered cards mount at once — this reproduces the diagnosed burst). The post-catch-up pacing-window test fails the same way (and on any length-heuristic implementation it fails at the later `toHaveLength(2)` assert, card 3 landing 50ms behind card 2 — that assert is the discriminator). The tap-to-skip and reset tests also fail (length 3/0 vs today's instant wholesale render differences); the zero-latency and initial-mount tests pass (that behavior already exists). All pre-existing tests still pass.

- [ ] **Step 4: Implement the staging counter**

In `packages/web/src/components/TrickArea.tsx`:

(a) change the hooks import:

```tsx
import { useEffect, useRef, useState } from 'preact/hooks';
```

(b) replace the component body's opening (from `const current = cues[0] ?? null;` through the end of the existing cue-pacing `useEffect`) so the full component reads:

```tsx
export function TrickArea({ self, trick, cues, seats, onCueDone }: TrickAreaProps) {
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
```

(c) replace the `shown` derivation and the click handler — the render section becomes:

```tsx
  const nameOf = (s: Seat): string =>
    s === self ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const reveal =
    current !== null && current.event.type === 'trump_revealed' && !current.event.auto ? current.event : null;
  const plays = held !== null ? held.plays : trick.slice(0, revealed);
  const banner =
    current !== null && current.event.type !== 'hand_scored' && reveal === null
      ? cueText(current.event, seats)
      : null;
  return (
    <div
      class="trick-area"
      data-sweep={held !== null && sweeping ? posFor(self, held.winner) : undefined}
      onClick={() => {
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
      {plays.map((p) => (
        <div
          key={`${p.seat}-${p.card}`}
          class={`trick-card pos-${posFor(self, p.seat)}${
            held === null ? '' : p.seat === held.winner ? ' won' : ' spent'
          }`}
        >
          <Card card={p.card} />
        </div>
      ))}
```

(the `reveal`/`banner` JSX below the map is unchanged; note `held` is now computed at the top of the component, before the effects).

- [ ] **Step 5: Run to pass**

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx`
Expected: PASS (all describes, including every pre-existing hold/sweep/skip/regression test — the held-trick path is untouched).

- [ ] **Step 6: Run the full web suite + typecheck (staging must not break live-path tests)**

Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS. (`interactions.test.tsx` feeds one `played` per frame — live path, instant. `table-render.test.tsx` mounts with a non-empty trick — initial-mount full paint. The tutorial steps that jump `view.trick` by 2–3 cards stage those reveals over ~1s in the browser, which is fine, and its tests assert no trick-card counts.) If any test unexpectedly folds ≥2 new plays into one rerender and asserts counts synchronously, fix that test by advancing `STAGE_MS` per extra play — the staging behavior is the spec.

- [ ] **Step 7: Commit**

```bash
git add packages/web/src/components/TrickArea.tsx packages/web/tests/trick-pacing.test.tsx
git commit -m "feat(web): stage buffered trick plays so every card lands perceivably"
```

---

### Task 2: Trick-context chip — who led, which suit to follow

**Files:**
- Modify: `packages/web/src/components/TrickArea.tsx` (from Task 1's state)
- Modify: `packages/web/src/screens/Table.tsx` (TrickArea call site, ~line 325)
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/trick-pacing.test.tsx`, `packages/web/tests/table-render.test.tsx`

**Interfaces:**
- Consumes: Task 1's TrickArea (`plays` = painted plays; `nameOf`; `STAGE_MS`); `view.trickLeader: Seat` (already in the engine's `SeatView` — server-said); `SUIT_GLYPH`/`SUIT_COLOR` from `src/cards.ts`; `suitOf` from `@kerala28/engine` (already imported in TrickArea).
- Produces: `TrickAreaProps.leader?: Seat | null` (optional — existing call sites/tests stay valid); a `data-testid="trick-context"` element inside `.trick-area`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/web/tests/trick-pacing.test.tsx`:

```tsx
describe('trick context — who led and the suit to follow', () => {
  it('names the leader and shows the lead suit from the first painted play', () => {
    const { container } = render(
      <TrickArea
        self={0}
        trick={[{ seat: 1, card: '9H', afterReveal: false }]}
        cues={[]}
        seats={seats}
        leader={1}
        onCueDone={vi.fn()}
      />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('Thankachen led');
    expect(container.querySelector('.trick-context .lead-suit')!.textContent).toBe('♥');
    expect(container.querySelector('.trick-context .lead-suit.red')).not.toBeNull();
  });

  it('empty felt: says who leads next (server-said trickLeader), no suit yet', () => {
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} leader={2} onCueDone={vi.fn()} />,
    );
    expect(screen.getByTestId('trick-context').textContent).toContain('Kuriakose leads');
    expect(container.querySelector('.lead-suit')).toBeNull();
  });

  it('first-person copy when you lead', () => {
    render(<TrickArea self={0} trick={[]} cues={[]} seats={seats} leader={0} onCueDone={vi.fn()} />);
    expect(screen.getByTestId('trick-context').textContent).toContain('You lead');
  });

  it('during a trick_won hold it reflects the HELD trick, not buffered next-trick plays', () => {
    vi.useFakeTimers();
    const cue = trickWonCue(30, 2, 5, lastTrick); // lastTrick: led by seat 0 (You), hearts
    render(
      <TrickArea
        self={0}
        trick={[{ seat: 1, card: '9C', afterReveal: false }]}
        cues={[cue]}
        seats={seats}
        leader={1}
        onCueDone={vi.fn()}
      />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('You led');
    expect(ctx.querySelector('.lead-suit')!.textContent).toBe('♥'); // not the buffered club
  });

  it('hidden with no leader and an empty felt (pre-playing phases)', () => {
    render(<TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(screen.queryByTestId('trick-context')).toBeNull();
  });
});
```

Append to `packages/web/tests/table-render.test.tsx`:

```tsx
describe('trick context indicator', () => {
  it('playing phase, empty felt: names the next leader from view.trickLeader (server-said)', () => {
    renderTable({ view: playingView({ trickLeader: 2, turn: 2 }), seats: mkSeats(), legal: [] });
    expect(screen.getByTestId('trick-context').textContent).toContain('Kuriakose leads');
  });

  it('bidding phase: no trick context chip', () => {
    renderTable({ view: mkView(), seats: mkSeats() });
    expect(screen.queryByTestId('trick-context')).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx tests/table-render.test.tsx`
Expected: FAIL — `Unable to find an element by: [data-testid="trick-context"]` in the new describes (plus a TS error on the `leader` prop until Step 3; every pre-existing test passes).

- [ ] **Step 3: Implement**

(a) `packages/web/src/components/TrickArea.tsx` — add `SUIT_GLYPH` to the cards import:

```tsx
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';
```

(b) extend the props interface:

```tsx
export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  cues: Cue[];
  seats: SeatInfo[] | null;
  /** Server-said leader of the trick in progress (view.trickLeader). null
   *  hides the empty-felt "X leads" chip (pre-playing phases). */
  leader?: Seat | null;
  onCueDone(id: number): void;
}
```

and destructure it: `export function TrickArea({ self, trick, cues, seats, leader = null, onCueDone }: TrickAreaProps) {`

(c) inside the returned `.trick-area` div, directly after the `{plays.map(...)}` block, add:

```tsx
      {(plays.length > 0 || leader !== null) && (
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
      )}
```

(`nameOf(plays[0]!.seat)` already yields `You` for self, so "You led" reads correctly; only the leads-next copy needs the first-person branch. During a hold, `plays === held.plays`, so the chip describes the held trick — consistent with what is painted.)

(d) `packages/web/src/screens/Table.tsx` — the TrickArea call site becomes:

```tsx
        <TrickArea
          self={self}
          trick={view.trick}
          cues={state.cues}
          seats={seats}
          leader={view.phase === 'playing' ? view.trickLeader : null}
          onCueDone={onCueDone}
        />
```

(e) `packages/web/src/styles.css` — add below the `.trick-card.pos-right` rules:

```css
/* who led + the suit to follow — fed purely from the painted trick / view.trickLeader */
.trick-context {
  position: absolute; top: 6px; left: 8px; z-index: 1;
  display: flex; align-items: center; gap: 5px;
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius-pill); padding: 2px 10px;
  font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--paper-dim);
}
.trick-context .lead-suit { font-size: 0.9rem; text-transform: none; letter-spacing: 0; }
.trick-context .lead-suit.red { color: var(--card-red-lift); }  /* two-reds rule: dark substrate */
.trick-context .lead-suit.black { color: var(--paper); }
```

- [ ] **Step 4: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx tests/table-render.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS (the chip is not a `.card-face`, has no `role`, and adds no button — `how-to-play`, `interactions`, and tap-target-adjacent tests are unaffected).

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/TrickArea.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/trick-pacing.test.tsx packages/web/tests/table-render.test.tsx
git commit -m "feat(web): trick-context chip — who led and the suit to follow"
```

---

### Task 3: Dedicated trump box

**Files:**
- Create: `packages/web/src/components/TrumpBox.tsx`
- Modify: `packages/web/src/components/StatusStrip.tsx` (remove trump cell + `justRevealed`)
- Modify: `packages/web/src/screens/Table.tsx` (StatusStrip call site, ~line 328)
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/table-render.test.tsx`, `packages/web/tests/trick-pacing.test.tsx`

**Interfaces:**
- Consumes: `SeatView` (`trumpRevealed`, `trumpSuit`, `trumpSet`); `SUIT_GLYPH`/`SUIT_COLOR` from `src/cards.ts`; existing CSS classes `.trump-glyph`, `.trump-chip`, `.just-revealed` (unchanged rules — the elements relocate).
- Produces: `TrumpBox({ view: SeatView; justRevealed?: boolean })` rendering `data-testid="trump-box"` containing the EXISTING testids `trump-revealed` (glyph-only textContent, e.g. `♠`) and `trump-concealed` — all current consumers (`table-render.test.tsx`, `how-to-play.test.tsx`) keep passing. `StatusStripProps` shrinks to `{ view, seats }`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/web/tests/table-render.test.tsx` (inside the existing `describe('hidden information never renders', ...)` block, after the `'revealed trump shows the glyph'` test):

```tsx
  it('the trump lives in its own always-visible box, not the status strip', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    const box = screen.getByTestId('trump-box');
    expect(box.textContent).toContain('Trump');
    expect(box.querySelector('[data-testid="trump-concealed"]')).not.toBeNull();
    expect(container.querySelector('.status-strip [data-testid="trump-concealed"]')).toBeNull();
  });

  it('the trump box before trump is set says so honestly', () => {
    renderTable({ view: playingView({ trumpSet: false }), seats: mkSeats() });
    expect(screen.getByTestId('trump-box').textContent).toContain('Not set');
    expect(screen.queryByTestId('trump-concealed')).toBeNull();
    expect(screen.queryByTestId('trump-revealed')).toBeNull();
  });
```

In `packages/web/tests/trick-pacing.test.tsx`, replace the entire `describe('StatusStrip reveal pop', ...)` block with (and swap the `StatusStrip` import for `TrumpBox`):

```tsx
import { TrumpBox } from '../src/components/TrumpBox';
```

```tsx
describe('TrumpBox reveal pop', () => {
  it('adds just-revealed while a trump_revealed cue is in flight', () => {
    const view = playingView({ trumpRevealed: true, trumpSuit: 'D' });
    const { container } = render(<TrumpBox view={view} justRevealed={true} />);
    expect(container.querySelector('.trump-glyph.just-revealed')).not.toBeNull();
    expect(container.querySelector('[data-testid="trump-revealed"]')!.textContent).toBe('♦');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/table-render.test.tsx tests/trick-pacing.test.tsx`
Expected: FAIL — `Cannot find module '../src/components/TrumpBox'` / `Unable to find an element by: [data-testid="trump-box"]`.

- [ ] **Step 3: Implement**

(a) Create `packages/web/src/components/TrumpBox.tsx`:

```tsx
import type { SeatView } from '@kerala28/engine';
import { SUIT_COLOR, SUIT_GLYPH } from '../cards';

export interface TrumpBoxProps {
  view: SeatView;
  /** True while a trump_revealed cue is in flight — one-shot glyph pop. */
  justRevealed?: boolean;
}

/** The trump's own always-visible box (owner: "move the trump indicator to
 *  its own box") — where the trump LIVES for the rest of the hand; the
 *  reveal-moment banner stays in TrickArea. INVARIANT: never a suit glyph
 *  while trumpRevealed === false. trumpSuit is null pre-reveal anyway
 *  (server redaction) — the double condition is belt-and-braces, tested. */
export function TrumpBox({ view, justRevealed }: TrumpBoxProps) {
  return (
    <div class="trump-box" data-testid="trump-box">
      <span class="trump-box-label">Trump</span>
      {view.trumpRevealed && view.trumpSuit !== null ? (
        <span
          class={`trump-glyph ${SUIT_COLOR[view.trumpSuit]}${justRevealed ? ' just-revealed' : ''}`}
          data-testid="trump-revealed"
        >
          {SUIT_GLYPH[view.trumpSuit]}
        </span>
      ) : view.trumpSet ? (
        <span class="trump-chip" data-testid="trump-concealed">
          Concealed
        </span>
      ) : (
        <span class="trump-chip">Not set</span>
      )}
    </div>
  );
}
```

(b) Replace `packages/web/src/components/StatusStrip.tsx` in full:

```tsx
import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { TOTAL_POINTS } from '../cards';
import type { SeatInfo } from '../protocol';

export interface StatusStripProps {
  view: SeatView;
  seats: SeatInfo[] | null;
}

/** Bid + bidder, captured points /28, match scores (negatives included — the
 *  cut rule can drive scores below zero). The trump state lives in TrumpBox
 *  (its own box beside this strip), not here. */
export function StatusStrip({ view, seats }: StatusStripProps) {
  const myTeam = teamOf(view.seat);
  const otherTeam = (1 - myTeam) as Team;
  const bidderName =
    view.highBid !== null
      ? view.highBid.seat === view.seat
        ? 'You'
        : (seats?.find((s) => s.seat === view.highBid!.seat)?.handle ?? `Seat ${view.highBid.seat}`)
      : null;
  return (
    <div class="status-strip">
      <span data-testid="bid-cell">
        {view.highBid !== null ? `Bid ${view.highBid.value} — ${bidderName}` : 'Bidding…'}
      </span>
      <span data-testid="points-cell">
        Us {view.capturedPoints[myTeam]} · Them {view.capturedPoints[otherTeam]} / {TOTAL_POINTS}
      </span>
      <span data-testid="score-cell">
        Match {view.scores[0]} : {view.scores[1]} → {view.target}
      </span>
    </div>
  );
}
```

(c) `packages/web/src/screens/Table.tsx` — add the import and replace the StatusStrip call site:

```tsx
import { TrumpBox } from '../components/TrumpBox';
```

```tsx
      <div class="table-info">
        <TrumpBox view={view} justRevealed={state.cues.some((c) => c.event.type === 'trump_revealed')} />
        <StatusStrip view={view} seats={seats} />
      </div>
```

(d) `packages/web/src/styles.css` — add above the `.status-strip` rule:

```css
/* trump's own box beside the strip — same dark-glass family */
.table-info { display: flex; gap: 6px; align-items: stretch; }
.table-info .status-strip { flex: 1; }
.trump-box {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  min-width: 64px; padding: 4px 10px;
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius); box-shadow: var(--edge-hi-soft);
}
.trump-box-label {
  color: var(--paper-dim); font-size: 0.68rem;
  text-transform: uppercase; letter-spacing: 0.08em;
}
```

- [ ] **Step 4: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/table-render.test.tsx tests/trick-pacing.test.tsx tests/how-to-play.test.tsx`
Expected: PASS — including the untouched `how-to-play` tests and the untouched `'NO suit glyph in the status strip while trump is concealed'` / `'revealed trump shows the glyph'` tests (`trump-concealed`/`trump-revealed` testids still resolve, now inside the box; the strip scan finds no glyphs, trivially).
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/TrumpBox.tsx packages/web/src/components/StatusStrip.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/table-render.test.tsx packages/web/tests/trick-pacing.test.tsx
git commit -m "feat(web): dedicated always-visible trump box beside the status strip"
```

---

### Task 4: Always-open history panel — docked mobile, right column desktop

**Files:**
- Create: `packages/web/src/components/HistoryPanel.tsx`
- Delete: `packages/web/src/components/HistorySheet.tsx`
- Modify: `packages/web/src/screens/Table.tsx` (layout restructure; drop `historyOpen`)
- Modify: `packages/web/src/styles.css` (replace `.history-sheet` block; `.game-col`; the 900px breakpoint)
- Test: `packages/web/tests/history-panel.test.tsx` (renamed from `tests/history-sheet.test.tsx`), `packages/web/e2e/mobile.spec.ts`

**Interfaces:**
- Consumes: `HandRecord`/`TrickRecord` from `src/tableStore.ts` (unchanged); `TableView` from Task 3's state (with `.table-info` row); `cardLabel`/`SUIT_COLOR` from `src/cards.ts`.
- Produces: `HistoryPanel({ hands: HandRecord[]; currentTricks: TrickRecord[]; view: SeatView; seats: SeatInfo[] | null })` — no `open`/`onClose`; testids `history-panel` (was `history-sheet`), `history-current`, `history-hand-{n}` (kept); testids `history-open`/`history-close` are REMOVED (consumers: only `tests/history-sheet.test.tsx`, rewritten here; e2e never used them — verified). CSS classes `.history-row`/`.history-trick` and their rules are kept verbatim.

- [ ] **Step 1: Rename and rewrite the test file**

```bash
git mv packages/web/tests/history-sheet.test.tsx packages/web/tests/history-panel.test.tsx
```

Replace its entire content with:

```tsx
import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { HistoryPanel } from '../src/components/HistoryPanel';
import { TableView } from '../src/screens/Table';
import { initialTableState, type HandRecord, type TableUiState, type TrickRecord } from '../src/tableStore';
import { mkSeats, playingView } from './fixtures/server-msgs';

const trick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 0,
  points: 6,
};
const trick2: TrickRecord = {
  plays: [
    { seat: 0, card: '9C' },
    { seat: 1, card: 'KC' },
    { seat: 2, card: '8C' },
    { seat: 3, card: 'QC' },
  ],
  winner: 3,
  points: 3,
};
const hand: HandRecord = {
  result: { hand: 1, bidder: 1, bid: 20, points: 11, made: false, delta: -3, cot: true },
  tricks: [trick],
};

describe('HistoryPanel', () => {
  const base = { view: playingView(), seats: mkSeats() };

  it('renders per-hand rows (bidder, bid, points, made/failed, doubled, delta) and per-trick cards + winner', () => {
    render(<HistoryPanel hands={[hand]} currentTricks={[]} {...base} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('→ You +6'); // winner + points from trick_won, never re-derived
  });

  it('states the since-you-joined honesty line and an empty state', () => {
    render(<HistoryPanel hands={[]} currentTricks={[]} {...base} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('since you joined');
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });

  it('live tricks of the hand in progress render newest first', () => {
    const { container } = render(<HistoryPanel hands={[]} currentTricks={[trick, trick2]} {...base} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // trick2 (newest) on top
    expect(rows[1]!.textContent).toContain('+6');
  });
});

describe('TableView docked history', () => {
  it('the panel is always present — no toggle, no close; the sound tool stays', () => {
    const state: TableUiState = {
      ...initialTableState,
      epoch: 1,
      conn: 'open',
      view: playingView(),
      seats: mkSeats(),
      history: { hands: [hand], tricks: [trick] },
    };
    const noop = (): void => undefined;
    render(
      <TableView
        state={state}
        code="ABC234"
        onMove={noop}
        onSendEmote={() => true}
        onEmoteDone={noop}
        onFillBots={noop}
        onLeave={noop}
        onTakeOver={noop}
        onCueDone={noop}
        onToastExpire={noop}
        onRematch={noop}
        rematchSameSeats={true}
        onHomeAfterMatch={noop}
        showSavePrompt={false}
        onSaveStats={noop}
        onDismissSave={noop}
        isOnline={() => true}
        soundOn={false}
        onToggleSound={noop}
      />,
    );
    expect(screen.getByTestId('history-panel')).toBeTruthy();
    expect(screen.getByTestId('history-current').textContent).toContain('This hand');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
    expect(screen.queryByTestId('history-open')).toBeNull();
    expect(screen.queryByTestId('history-close')).toBeNull();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx`
Expected: FAIL — `Cannot find module '../src/components/HistoryPanel'`.

- [ ] **Step 3: Create the panel, delete the sheet**

Create `packages/web/src/components/HistoryPanel.tsx`:

```tsx
import { suitOf, type Seat, type SeatView } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import type { HandRecord, TrickRecord } from '../tableStore';

export interface HistoryPanelProps {
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress; rendered newest-first. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
}

/** Always-open, live-updating history (owner: "keep history open all the
 *  time") — in-flow dock under the table on phones, a sticky right-hand
 *  column at ≥900px (styles.css). Pure render of the reducer's L7 history:
 *  who put down what, who won, how many points, per-hand bid/made/delta —
 *  all server-said, never re-derived. Newest at the top; in-session only,
 *  so the honesty line says exactly that. */
export function HistoryPanel({ hands, currentTricks, view, seats }: HistoryPanelProps) {
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const trickRow = (t: TrickRecord) => (
    <div class="history-trick" key={t.plays.map((p) => p.card).join('-')}>
      {t.plays.map((p) => (
        <span key={`${p.seat}-${p.card}`} class={`mini-card ${SUIT_COLOR[suitOf(p.card)]}`} title={nameOf(p.seat)}>
          {cardLabel(p.card)}
        </span>
      ))}
      <span class="trick-winner">
        → {nameOf(t.winner)} +{t.points}
      </span>
    </div>
  );
  return (
    <aside class="history-panel" data-testid="history-panel" aria-label="Hand history">
      <h2 class="history-title">Hand history</h2>
      <p class="muted history-note">Showing play since you joined — earlier hands aren't available.</p>
      {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
      {currentTricks.length > 0 && (
        <section data-testid="history-current">
          <div class="history-row">
            <span>This hand — tricks so far</span>
          </div>
          {[...currentTricks].reverse().map(trickRow)}
        </section>
      )}
      {[...hands].reverse().map((h) => {
        const r = h.result;
        const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
        return (
          <section key={r.hand}>
            <div class={`history-row ${r.made ? 'made' : 'failed'}`} data-testid={`history-hand-${r.hand}`}>
              <span>
                Hand {r.hand} · {nameOf(r.bidder)} bid {r.bid} → {r.points} pts · {r.made ? 'made' : 'failed'}
              </span>
              {r.cot && !r.made && <span class="seat-chip">doubled</span>}
              <span class={`delta ${r.delta >= 0 ? 'pos' : 'neg'}`}>{signed}</span>
            </div>
            {h.tricks.map(trickRow)}
          </section>
        );
      })}
    </aside>
  );
}
```

(Completed hands keep their tricks in played order inside the hand — the feed level is newest-first: current hand on top, then hands newest-first.)

Delete the old component:

```bash
git rm packages/web/src/components/HistorySheet.tsx
```

- [ ] **Step 4: Restructure TableView**

In `packages/web/src/screens/Table.tsx`:

(a) swap the import:

```tsx
import { HistoryPanel } from '../components/HistoryPanel';
```

(remove the `HistorySheet` import line).

(b) in `TableView`, delete the line `const [historyOpen, setHistoryOpen] = useState(false);`.

(c) replace the main return block (the seated-game JSX) with — note the new `table-grid` class (only this branch gets the desktop grid; the waiting/join branches keep the plain centered column), the `.game-col` wrapper, the tools row without the History button, and `HistoryPanel` as a direct grid child:

```tsx
  return (
    <main class="screen table-screen table-grid">
      <div class="game-col">
        <div class="table-top">{badge('top')}</div>
        <div class="table-mid">
          <div class="table-side">{badge('left')}</div>
          <TrickArea
            self={self}
            trick={view.trick}
            cues={state.cues}
            seats={seats}
            leader={view.phase === 'playing' ? view.trickLeader : null}
            onCueDone={onCueDone}
          />
          <div class="table-side">{badge('right')}</div>
        </div>
        <div class="table-info">
          <TrumpBox view={view} justRevealed={state.cues.some((c) => c.event.type === 'trump_revealed')} />
          <StatusStrip view={view} seats={seats} />
        </div>
        <div class="table-tools">
          <button
            class="tool-btn"
            data-testid="sound-toggle"
            aria-pressed={props.soundOn ? 'true' : 'false'}
            onClick={props.onToggleSound}
          >
            {props.soundOn ? 'Sound on' : 'Sound off'}
          </button>
        </div>
        {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
        {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
        {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
        {view.mustPlayTrump && (
          <p class="hint" data-testid="must-play-trump">
            You called — you must play a trump card.
          </p>
        )}
        <TurnTimer anchor={state.turnAnchor} now={now} />
        <div class="table-bottom">
          {badge('bottom')}
          <HandFan
            hand={view.hand}
            legal={state.legal}
            pending={state.pending !== null}
            myTrumpCard={view.myTrumpCard}
            onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
          />
          <EmotePicker onEmote={props.onSendEmote} />
        </div>
      </div>
      <HistoryPanel hands={state.history.hands} currentTricks={state.history.tricks} view={view} seats={seats} />
      <Toasts toasts={state.toasts} onExpire={onToastExpire} />
      {view.winner === null && (
        <HandResult
          cue={state.cues[0]?.event.type === 'hand_scored' ? state.cues[0]! : null}
          seats={seats}
          view={view}
          onDismiss={onCueDone}
        />
      )}
      {view.winner !== null && (
        <MatchEnd
          view={view}
          sameSeats={props.rematchSameSeats}
          showSavePrompt={props.showSavePrompt}
          onRematch={props.onRematch}
          onHome={props.onHomeAfterMatch}
          onSaveStats={props.onSaveStats}
          onDismissSave={props.onDismissSave}
        />
      )}
      {overlay}
    </main>
  );
```

(If `useState` is now unused in the `preact/hooks` import of Table.tsx, keep it — `Table` itself still uses `useState`; only `TableView`'s usage went away.)

- [ ] **Step 5: CSS — dock + breakpoint**

In `packages/web/src/styles.css`, replace the entire `/* ===== history sheet — z 19 ... ===== */` block's `.history-sheet` rules (the `.history-sheet`, `.history-sheet[data-open='1']`, `.history-sheet::before`, and `.history-head` rules — KEEP `.history-row`, `.history-trick`, and their child rules verbatim) with:

```css
/* ===== history panel — always open: in-flow dock (mobile) / sticky right
   column at ≥900px. No longer fixed; the old z-19 sheet slot is retired. ===== */
.history-panel {
  background: rgba(6, 32, 24, 0.97);
  border: 1px solid var(--kasavu-line); border-top: 3px solid var(--kasavu);
  border-radius: var(--radius-lg); box-shadow: var(--elev-2);
  padding: 8px 12px;
  max-height: 200px; overflow-y: auto;   /* mobile dock: capped, scrolls inside */
}
.history-title { margin: 0 0 2px; font-size: 1rem; }
.history-note { margin: 0 0 4px; font-size: 0.8rem; }
```

And add at the end of the `/* ===== table screen ===== */` section (after `.tool-btn[aria-pressed='true']`):

```css
/* the game column: mobile-first single column, unchanged visual order */
.game-col { display: flex; flex-direction: column; gap: 6px; flex: 1; min-height: 0; }

/* ===== the app's first width breakpoint: table gets a two-column layout;
   the game column keeps its mobile-first width, history docks right ===== */
@media (min-width: 900px) {
  .screen.table-screen.table-grid {
    max-width: 812px;                                  /* 480 game + 12 gap + 320 panel */
    display: grid; grid-template-columns: minmax(0, 480px) 320px;
    column-gap: 12px; align-items: start;
  }
  .table-grid .game-col { min-height: calc(100vh - 28px); }  /* felt keeps full height, as today */
  .table-grid .history-panel {
    position: sticky; top: 12px;
    max-height: calc(100vh - 24px);                    /* internal scroll, never the page */
  }
}
```

- [ ] **Step 6: Run to pass**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx tests/table-render.test.tsx tests/sound.test.tsx tests/how-to-play.test.tsx`
Expected: PASS (sound.test.tsx's `sound-toggle` is untouched; table-render's DOM-order selectors like `.table-mid > .table-side:first-child` still resolve inside `.game-col` because they are relative selectors; how-to-play drives TableView whose testids are all preserved).
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 7: Extend the mobile e2e (it now measures a layout this task changed)**

In `packages/web/e2e/mobile.spec.ts`, after the `await startBotGame(page);` line, add:

```ts
  // Always-open history: docked in-flow below the table UI — present at
  // 375x667 without any toggle, and it must not widen the page.
  await expect(page.getByTestId('history-panel')).toBeVisible();
```

(the two existing post-game assertions — `noHorizontalScroll` and `auditTapTargets` — stay and now also guard the dock; the removed History button simply no longer appears in the audit).

- [ ] **Step 8: Commit**

```bash
git add packages/web/src/components/HistoryPanel.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/history-panel.test.tsx packages/web/e2e/mobile.spec.ts
git rm --cached packages/web/src/components/HistorySheet.tsx 2>/dev/null; true
git commit -m "feat(web): always-open history panel — docked on mobile, right column on desktop"
```

(`git rm` in Step 3 already staged the deletion; the `git rm --cached ... ; true` is a no-op guard if it was already staged.)

---

### Task 5: Plain "Name" box replaces the handle chip

**Files:**
- Create: `packages/web/src/components/NameBox.tsx`
- Delete: `packages/web/src/components/HandleChip.tsx`
- Modify: `packages/web/src/screens/Home.tsx` (import line 4, mount line 58), `packages/web/src/screens/Table.tsx` (import ~line 21, join-gate mount ~line 202), `packages/web/src/styles.css`, `packages/web/src/auth.ts` (one comment), `packages/web/tests/auth.test.ts` (one comment)
- Test: `packages/web/tests/name-box.test.tsx` (renamed from `tests/handle-chip.test.tsx`)

**Interfaces:**
- Consumes: `Api.getMe()` → `{ handle, isAnonymous, ... }`; `TokenProvider.rename(handle: string): Promise<{ ok: boolean; message?: string }>` (both auth paths already implemented and tested — unchanged).
- Produces: `NameBox({ api: Api; tokens: TokenProvider })` and `export const HANDLE_RE` (moved verbatim from HandleChip; no other module imports it — verified by grep). DOM contract: `.name-box` wrapper with `data-testid="name-box"`, `<label for="name-box-input">Name</label>`, always-editable input (save on blur; Enter saves too), `<p role="status">` notice for both validation and the "Saved — applies from the next table you join." honesty line. Old testids `handle-chip`/`handle-edit`/`handle-save` are REMOVED (consumers: only the renamed test file; e2e `reconnect.spec.ts` uses only `join-go` — verified).

- [ ] **Step 1: Rename the test file and write the failing tests**

```bash
git mv packages/web/tests/handle-chip.test.tsx packages/web/tests/name-box.test.tsx
```

In `packages/web/tests/name-box.test.tsx`:

(a) replace the import `import { HandleChip } from '../src/components/HandleChip';` with:

```tsx
import { NameBox } from '../src/components/NameBox';
```

(b) add `fireEvent` to the testing-library import:

```tsx
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
```

(c) leave the two `TokenProvider.rename` describes, `stubApi`, `stubTokens`, `fakeSock`, and the entire `Table join gate` describe untouched (they assert round-trip semantics and the gate, not the chip's markup).

(d) replace the whole `describe('HandleChip', ...)` block (and its `// ---- HandleChip component ----` banner comment) with:

```tsx
// ---- NameBox component ----

describe('NameBox', () => {
  it('prefills the anonymous handle in a labeled input and renames on blur, stating the next-table honesty', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(input.value).toBe('Guest-AB12');
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
    expect((await screen.findByRole('status')).textContent).toContain('applies from the next table you join');
  });

  it('Enter saves without leaving the field', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
  });

  it('rejects locally-invalid handles before calling the server (HANDLE_RE mirror)', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      input.value = 'x';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.blur(input);
    });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('2');
  });

  it('an unchanged value on blur is a no-op — no round trip, no notice churn', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      fireEvent.blur(input);
    });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders nothing for named (non-anonymous) accounts', async () => {
    const api = stubApi({
      getMe: vi.fn(async () => ({
        ok: true as const,
        value: { playerId: 'p1', handle: 'Ajish', isAnonymous: false, records: [], ratings: [] },
      })),
    });
    const { container } = render(<NameBox api={api} tokens={stubTokens()} />);
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(container.querySelector('.name-box')).toBeNull();
  });
});
```

(e) in the same file's `Table join gate` describe, nothing changes — but it renders `Table`, which mounts NameBox inside the gate once Step 3 lands; the gate assertions (`join-gate`, `join-go`, session write) are markup-independent.

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/name-box.test.tsx`
Expected: FAIL — `Cannot find module '../src/components/NameBox'`.

- [ ] **Step 3: Implement NameBox; swap the mounts; delete HandleChip**

(a) Create `packages/web/src/components/NameBox.tsx`:

```tsx
import { useEffect, useState } from 'preact/hooks';
import type { Api } from '../api';
import type { TokenProvider } from '../auth';

/** Client mirror of the server handle rule — keep in sync with
 *  packages/server/src/auth.ts HANDLE_RE. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;

export interface NameBoxProps {
  api: Api;
  tokens: TokenProvider;
}

/** A plain, always-editable "Name" field on Home and the invite join gate —
 *  no display/edit ceremony (owner: "just make it a text box with a label
 *  'Name'"). Anonymous identities only. Saves on blur (Enter saves too);
 *  an unchanged value never round-trips. Honesty: renames apply from the
 *  next table joined — the hint says so, never pretends live. */
export function NameBox({ api, tokens }: NameBoxProps) {
  const [saved, setSaved] = useState<string | null>(null); // last server-accepted handle
  const [anonymous, setAnonymous] = useState(false);
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setSaved(r.value.handle);
        setValue(r.value.handle);
        setAnonymous(r.value.isAnonymous);
      }
    });
  }, []);

  if (saved === null || !anonymous) return null;

  const save = async (): Promise<void> => {
    const next = value.trim();
    if (next === saved) return; // nothing changed — no round trip, no notice churn
    if (!HANDLE_RE.test(next)) {
      setNotice('2-24 letters, numbers, spaces, - or _ (must start and end with a letter or number).');
      return;
    }
    const r = await tokens.rename(next);
    if (r.ok) {
      setSaved(next);
      setNotice('Saved — applies from the next table you join.');
    } else {
      setNotice(r.message ?? 'Could not save the name.');
    }
  };

  return (
    <div class="name-box" data-testid="name-box">
      <label for="name-box-input">Name</label>
      <input
        id="name-box-input"
        maxLength={24}
        value={value}
        onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save(); // save() no-ops on unchanged, so a following blur is safe
        }}
      />
      {notice !== null && (
        <p class="muted" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
```

(b) `packages/web/src/screens/Home.tsx` — line 4 becomes `import { NameBox } from '../components/NameBox';`; line 58 becomes `<NameBox api={api} tokens={tokens} />`.

(c) `packages/web/src/screens/Table.tsx` — the import becomes `import { NameBox } from '../components/NameBox';`; the join-gate mount becomes `<NameBox api={api} tokens={tokens} />`.

(d) delete the old component:

```bash
git rm packages/web/src/components/HandleChip.tsx
```

(e) `packages/web/src/styles.css` — replace the `.handle-chip`, `.handle-chip-name`, and `.handle-chip input` rules with:

```css
.name-box {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius); padding: 8px 12px;
}
.name-box label {
  color: var(--paper-dim); font-size: 0.68rem;
  text-transform: uppercase; letter-spacing: 0.08em;
}
.name-box input {
  flex: 1; min-width: 10rem; min-height: 36px;
  border-radius: var(--radius); border: 1px solid var(--kasavu-line);
  background: rgba(4, 26, 19, 0.55); color: var(--paper); padding: 8px;
}
.name-box p { flex-basis: 100%; margin: 0; font-size: 0.8rem; }
```

(f) comment hygiene (keeps `grep HandleChip` clean): in `packages/web/src/auth.ts` line ~132 change `HandleChip's mount-time getMe` to `NameBox's mount-time getMe`; in `packages/web/tests/auth.test.ts` line ~74 change `HandleChip's mount-time getMe()` to `NameBox's mount-time getMe()`.

- [ ] **Step 4: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/name-box.test.tsx tests/home.test.tsx tests/auth.test.ts`
Expected: PASS (home.test.tsx's stub `getMe` fails, so NameBox renders null there exactly as HandleChip did — no assertion in that file references the old markup; verified).
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/NameBox.tsx packages/web/src/screens/Home.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/src/auth.ts packages/web/tests/name-box.test.tsx packages/web/tests/auth.test.ts
git commit -m "feat(web): plain always-editable Name box replaces the handle-chip ceremony"
```

(the `git rm` in Step 3 already staged the HandleChip deletion and `git mv` in Step 1 the test rename.)

---

## Verification (whole plan)

- [ ] **Root suites**: `pnpm test` (root — engine, server, web) and `pnpm typecheck`. Expected: all green. The server suite MUST be untouched by this plan (`git diff --stat main -- packages/server packages/engine` shows nothing).
- [ ] **Local e2e**: `pnpm -F @kerala28/web e2e` (builds and serves via vite preview proxying the staging Worker). Expected: all specs green, including `mobile.spec.ts` with its new `history-panel` assertion and `reconnect.spec.ts`'s join-gate flow (only `join-go` — unaffected by the NameBox markup).
- [ ] **e2e vs staging deploy**: `pnpm run deploy:staging`, then `pnpm -F @kerala28/web e2e` again. Expected: green; watch `bot-game.spec.ts` wall-clock — the staging catch-up adds at most `2 × STAGE_MS` plus a self-extinguishing pacing-window tail (each live arrival shrinks the residual delay by `botMs − STAGE_MS = 200ms`), ≈1s worst case per trick that completes under a hold, well inside the 150s `playToMatchEnd` budget.
- [ ] **Owner feel-check (manual, on a phone + a laptop)**:
  1. Play a bot game seated so 2–3 bots play after you: after each trick sweeps away, the next trick's bot cards must land one at a time (~half-second apart), never as a clump; tapping the felt skips first the hold, then the catch-up.
  2. Home and an invite link (`#/t/CODE`): a plain "Name" text box, editable in place; change it, tap away — "Saved — applies from the next table you join." appears; an invalid name explains the rule.
  3. The trump box sits beside the status strip at all times: "Not set" → "Concealed" → suit glyph with the pop at the reveal moment (the lamp-flare banner in the felt still plays for manual calls).
  4. The trick-context chip always answers "who led, what must I follow": names the leader on an empty felt, then shows leader + lead suit while the trick builds — including during the held completed trick.
  5. History is simply there: bottom dock on the phone (scrolls internally, newest at top, honesty line intact), right-hand sticky column on the laptop ≥900px wide; no horizontal scroll at 375px; game column width unchanged.
- [ ] **Deploy**: `pnpm run deploy` (root). Live spot-check on kerala28: one bot game end-to-end on a phone confirming all five refinements; no console errors; the SW update pill still gates between games.

## Deferred (explicitly not in this plan)

- Collapsible/resizable history dock (drag handle) on mobile — the fixed 200px cap ships first; revisit if the owner wants more.
- A desktop layout for Home/Profile/Queue — the 900px breakpoint deliberately touches only the table screen.
- Newest-first ordering *inside* a completed hand's trick list (kept chronological so a finished hand reads as a story).
- A per-staged-card sound tick synced to `STAGE_MS` (sound stays event-driven from WS frames).
- Persisting history across reloads (the "since you joined" honesty stands; server-side backlog is a product decision).
- Any server/engine change whatsoever — including tuning `timings.botMs`.
