# Bidding: elimination auction (passed = out) + "passed" UI badge

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The tree must be green (engine suite + server suite — BOTH vitest projects — + all typechecks, **including `pnpm -F @kerala28/web typecheck`**) at every task boundary, and every engine RULES file other than the bidding reducer must stay behaviour-identical (trump/play/scoring untouched).

**Branch:** `feat/bidding-elimination` — **ALREADY EXISTS and already holds the committed spec** (`d38443b spec: bidding elimination auction (passed = out) + passed UI badge`). Do **NOT** cut a new branch and do **NOT** re-commit the spec. First command of Task 1 simply confirms you are on it:
```bash
git switch feat/bidding-elimination && git status --short && git log --oneline -1
```
(Expected HEAD: the spec commit — or, if a plan commit lands first, the plan commit on top of it.)

**Spec:** `docs/superpowers/specs/2026-07-19-bidding-elimination.md`
**Reader docs (source of this plan, keep for detail):** `.superpowers/ultra/bidding/engine.md`, `.superpowers/ultra/bidding/web.md`.

**Goal:** Replace the bidding auction's consecutive-pass **counter** with a standard **elimination auction**: once a seat passes it is OUT for the hand (never re-asked, never re-entering on a later raise); the turn rotates only among seats that have not passed; the auction ends the moment 3 seats have passed and the sole survivor (always `highBid.seat`) takes the contract → `trump_selection`. Surface a **public** per-seat `passed` signal on `SeatView` so the client is robust for reconnect/late-join, and render a "passed" badge that visibly drops a seat out of the auction. The opener-must-open-≥14 rule is ALREADY correct and MUST be preserved byte-for-byte.

---

## Architecture (load-bearing facts, confirmed in code on 2026-07-19)

- **The bidding reducer** is `packages/engine/src/engine.ts` `applyBidding` (`engine.ts:30-66`). Today: BID resets `s.passes = 0` (`engine.ts:46`) and `s.turn = nextSeat(s.turn)` (`engine.ts:47`) marches through ALL four seats; PASS does `s.passes += 1` (`engine.ts:54`) and ends on **3 consecutive** passes (`engine.ts:56`). This lets a passed player be re-asked once a later bid resets the counter — the behaviour the owner wants gone.
- **State field to replace:** `packages/engine/src/state.ts:32` `passes: number;`. The public `passed` event (`state.ts:48` `| { type: 'passed'; seat: Seat }`) is KEPT unchanged and still emitted.
- **Rotation primitive:** `packages/engine/src/types.ts:13` `export const nextSeat = (s: Seat): Seat => ((s + 1) % 4) as Seat;`.
- **Legality already keys on turn only:** `packages/engine/src/legal.ts:6` `if (s.phase === 'match_complete' || s.turn !== seat) return [];` — a passed seat that is not `s.turn` gets `[]` for free. **No `legal.ts` change** — the elimination invariant (turn never rests on a passed seat) is what makes this correct.
- **Redaction:** `packages/engine/src/redact.ts` `SeatView` (`redact.ts:5-20`) has no `passed` field today; `viewFor` (`redact.ts:28-54`) spreads scalars. Both get the new field.
- **Web consumes the engine's `SeatView` directly** (`import type { SeatView } from '@kerala28/engine'`). `tableStore` copies the view WHOLESALE (`tableStore.ts:174`/`:220` set `view: msg.view`) — **no store change**. The badge reads `view.passed[seat]` from the snapshot (survives reconnect), NOT the reduced `passed` events (no replay on late-join).
- **The bid sheet already only shows for the active turn seat** (Table.tsx phase gate + BidSheet self-null on empty `legal`). A passed seat has `legal === []` ⇒ sheet returns null. Verify only, no fix.

---

## Global Constraints

**Standing design laws (binding):**
- **The auction ALWAYS terminates with a valid turn.** Every PASS permanently removes a seat (monotonic, never un-set), so ≤3 passes end it; the turn always lands on exactly ONE non-passed seat; no state has a passed seat holding the turn or legal moves; no infinite loop. This is THE safety property — proven in engine.md §2 (T1–T6) and locked by the always-legal property sweep.
- **Opener forced ≥14 preserved exactly.** At the opener's first decision `highBid === null`, PASS returns `err('opener_must_bid')`; the 14/28 bounds are byte-for-byte unchanged.
- **`passed` is PUBLIC info.** Every seat sees the full 4-tuple identically (no per-seat masking) — who dropped out is open information. `redact.test.ts` (security) MUST stay green: `passed` is an array of booleans, never a card-shaped string, so it contributes nothing to the `cardsIn` leak scan.
- **Bots unaffected in structure.** A bot is only asked on `s.turn`, always an active seat; the always-legal property sweep (full auctions × all personalities) MUST stay green and every auction it plays must still terminate.
- **Engine RULES otherwise behavior-identical** — trump/play/scoring untouched. Only `state.ts`, `engine.ts` (bidding reducer), `deal.ts`, `redact.ts` change in `packages/engine/src`.
- Free-tier, no new deps.

**Non-obvious facts the implementer must not get wrong:**
- **REPLACE `passes` with `passed[]`, do not keep both.** `passes` (a consecutive count that resets to 0 on any bid) and `passed[]` (monotonic, never un-set) carry different semantics — keeping both invites a desync invariant. The only non-engine readers of `s.passes` are RNG/trace **fingerprints** that need a *deterministic* value, not the old number; they take the trivial derivation `s.passed.filter(Boolean).length`. Nothing reads `passes` for game logic.
- **BID never touches `passed`** — elimination is permanent. Delete the old `s.passes = 0` reset entirely.
- **NOT "zero type work in web".** Once `SeatView.passed` is required, every full `SeatView` object **literal** must add it or `tsc` fails TS2741. The repo sweep finds exactly these full-literal sites: `web/tests/fixtures/server-msgs.ts` `mkView`, `engine/tests/bot.test.ts` (×4), and — critically — **`packages/web/src/tutorial.ts:19` the `view()` factory (web SOURCE, compiled by the web build)**. All must be patched; missing tutorial.ts ships a red web build. (`tutorial.ts:194/217/237/268` are `over`-partials into `view()` and need no change.)

---

### Task 1 (ENGINE — elimination auction): rewrite `applyBidding` + surface `passed`

**Files:**
- Modify: `packages/engine/src/state.ts` (replace the `passes` field)
- Modify: `packages/engine/src/engine.ts` (`applyBidding` + `nextActiveSeat` helper)
- Modify: `packages/engine/src/deal.ts` (reset the tracker each hand + createGame literal)
- Modify: `packages/engine/src/redact.ts` (`SeatView.passed` + `viewFor`)
- Modify: `packages/engine/tests/bidding.test.ts` (rewrite the "re-enter" test; rename "3 consecutive"; add raise-war)
- Modify: `packages/engine/tests/bot.test.ts` (add `passed` to the 4 hand-built `SeatView` literals)
- Modify: `packages/engine/tests/properties.test.ts`, `packages/engine/tests/deal.test.ts` (fingerprint + redeal-gate derivations)

**Interfaces:**
- Consumes: `GameState` (`state.ts`), `Seat`/`nextSeat` (`types.ts`).
- Produces: `GameState.passed: [boolean, boolean, boolean, boolean]`, `SeatView.passed: [boolean, boolean, boolean, boolean]`, module-local `nextActiveSeat`. **Engine RULES files other than the bidding reducer unchanged.**

- [ ] **Step 1: State field.** `state.ts:32` — replace `passes: number;` with:
  ```ts
    passed: [boolean, boolean, boolean, boolean];
  ```
  KEEP the `{ type: 'passed'; seat: Seat }` event (`state.ts:48`) unchanged.

- [ ] **Step 2: `nextActiveSeat` helper** (module-local in `engine.ts`):
  ```ts
  /** The next seat, counter-clockwise from `from`, that has NOT passed.
   *  Precondition: ≥1 non-passed seat exists (guaranteed at every call site —
   *  engine.md §2). Skips passed seats; terminates in ≤3 hops. */
  function nextActiveSeat(s: GameState, from: Seat): Seat {
    let seat = nextSeat(from);
    while (s.passed[seat]) seat = nextSeat(seat);
    return seat;
  }
  ```

- [ ] **Step 3: rewrite the three `applyBidding` branches:**
  ```ts
    const opener = nextSeat(s.dealer);
    const auctionUntouched = s.highBid === null && !s.passed.some(Boolean); // was: s.passes === 0

    // REDEAL: unchanged except the gate above.

    if (move.type === 'BID') {
      const min = s.highBid ? s.highBid.value + 1 : 14;                 // opener min 14 PRESERVED
      if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_bid');
      s.highBid = { seat: move.seat, value: move.value };
      // NO passed-status clearing — elimination is permanent.
      s.turn = nextActiveSeat(s, move.seat);                           // advance to next NON-passed seat
      events.push({ type: 'bid', seat: move.seat, value: move.value });
      return { ok: true, state: s, events };
    }

    if (move.type === 'PASS') {
      if (!s.highBid) return err('opener_must_bid');                   // opener cannot pass — PRESERVED
      s.passed[move.seat] = true;                                      // permanent for the hand
      events.push({ type: 'passed', seat: move.seat });
      if (s.passed.filter(Boolean).length >= 3) {
        s.phase = 'trump_selection';
        s.turn = s.highBid.seat;                                       // survivor = last high bidder
      } else {
        s.turn = nextActiveSeat(s, move.seat);                         // skip passed seats
      }
      return { ok: true, state: s, events };
    }
  ```
  The 14/28 bounds and `opener_must_bid` guard are byte-for-byte preserved.

- [ ] **Step 4: `deal.ts` resets.**
  - `dealNewHand` (`deal.ts:14`): `s.passes = 0;` → `s.passed = [false, false, false, false];`
  - `createGame` literal (`deal.ts:50`): `passes: 0,` → `passed: [false, false, false, false],`

- [ ] **Step 5: `SeatView.passed` (public) in `redact.ts`.**
  - `SeatView` (near `highBid`, `redact.ts:9`): add `passed: [boolean, boolean, boolean, boolean];`
  - `viewFor` (`redact.ts:31-53`): add `passed: [...s.passed],   // PUBLIC — every player sees who dropped out`

- [ ] **Step 6: every remaining `s.passes` / `.passes` reference** (see engine.md §3 table):
  - `server/src/table-do.ts:139` botDecisionSeed fingerprint `...|p${st.passes}|...` → `p${st.passed.filter(Boolean).length}` (deterministic derivation, feeds RNG entropy only).
  - `engine/tests/properties.test.ts:72` bot-seed fingerprint `-p${s.passes}-` → `-p${s.passed.filter(Boolean).length}-`.
  - `engine/tests/deal.test.ts:62` redeal gate `s.highBid === null && s.passes === 0` → `s.highBid === null && !s.passed.some(Boolean)`.

- [ ] **Step 7: rewrite / rename / add bidding tests** (bodies verbatim in engine.md §5):
  - **REWRITE** `bidding.test.ts:35` "…passed players may re-enter" → `it('eliminates a passed seat: it is skipped forever and never re-asked', …)` asserting a passed seat is not the turn, `legalMoves(s, 2)` is `[]`, a re-entry BID returns `{ ok: false, error: 'not_your_turn' }`, the turn SKIPS the passed seat, and the survivor = `highBid.seat`. (Add `import { legalMoves } from '../src/legal';`.) This removes the old `expect(s.passes).toBe(0)`.
  - **RENAME** `bidding.test.ts:24` "ends after three consecutive passes" → "ends after three passes (elimination); survivor holds the contract". Its sequence is already valid elimination semantics — only the word "consecutive" is wrong; assertions unchanged.
  - **ADD** `it('resolves a two-way raise war among the surviving seats and terminates', …)` (raise-war body in engine.md §5).
  - **KEEP** opener-forced tests (`bidding.test.ts:8-12`, `:14-22`, `legal.test.ts:6-11`) unchanged.

- [ ] **Step 8: type-only test literal edits.** Add `passed: [false, false, false, false],` to the hand-built `SeatView` literals in `bot.test.ts` — `biddingView` (`bot.test.ts:56-63`) and the three inline views at `bot.test.ts:87`, `:114`, `:138`. No behavioural change. (`redact.test.ts`/`properties.test.ts` build views via `viewFor`, so no literal edit.)

- [ ] **Step 9: verify + commit.** Run the engine suite + server suite (both vitest projects) + typechecks. Confirm `redact.test.ts` and the property/bot always-legal sweeps stay green and every auction terminates. `git push`.

---

### Task 2 (WEB — "passed" badge + bid-sheet gating verify): render the drop-out signal

**Files:**
- Modify: `packages/web/src/tutorial.ts` — **SOURCE typecheck fix (verifier blocker), do FIRST** (see Step 1)
- Modify: `packages/web/tests/fixtures/server-msgs.ts` — `mkView` default `passed`
- Modify: `packages/web/src/components/SeatBadge.tsx` — `+passed: boolean` prop + chip
- Modify: `packages/web/src/components/PlayerBar.tsx` — self passed chip
- Modify: `packages/web/src/screens/Table.tsx` — wire `passed` into each `SeatBadge`
- Modify: `packages/web/src/styles.css` — `.seat-chip.passed` + optional `.seat-badge.passed` dim
- Modify: `packages/web/tests/table-render.test.tsx`, `packages/web/tests/interactions.test.tsx` — new cases
- NO change to `tableStore.ts`, `StatusStrip.tsx`, `BidSheet.tsx`, `SecondBidSheet.tsx` (gating already correct)

**Interfaces:**
- Consumes: `SeatView.passed` (from Task 1, flows in via `import type { SeatView } from '@kerala28/engine'`).
- Produces: a bidding-only per-seat "passed" badge (testid `passed-badge-<seat>`) on both seat surfaces.

- [ ] **Step 1 (DO FIRST — verifier blocker): `packages/web/src/tutorial.ts` `view()` factory.** The `view(over: Partial<SeatView>): SeatView` helper (line 19) returns a **full `SeatView` object literal**; its trailing `...over` is `Partial<SeatView>` and CANNOT supply a required property. The instant Task 1 makes `passed` required, this web-SOURCE literal fails `pnpm -F @kerala28/web typecheck` with TS2741. Add to the base literal (e.g. beside `winner: null,` at line 41):
  ```ts
    passed: [false, false, false, false],
  ```
  (The `over`-partial call sites at `tutorial.ts:194/217/237/268` need no change — they spread into `view()`.) This is the SOURCE twin of the `mkView` fixture fix; without it the web BUILD is red even though tests may look fine.

- [ ] **Step 2 (test fixture): `tests/fixtures/server-msgs.ts` `mkView` (line 20).** Add a default `passed: [false, false, false, false]` to the `mkView` `SeatView` literal (it flows into `playingView`, which wraps `mkView`). Without this every `mkView`/`playingView` call site fails to typecheck once `passed` is required.

- [ ] **Step 3: `components/SeatBadge.tsx` (opponent / partner plates).** Add `passed: boolean` to `SeatBadgeProps` (line 39-52) and render an ADDITIONAL chip beside the status chip (do NOT replace `chip` — a passed seat may also be a BOT/away), mirroring the seat-chip span at line 85:
  ```
  {passed && <span class="seat-chip passed" data-testid={`passed-badge-${info.seat}`}>passed</span>}
  ```
  Optionally add `${passed ? ' passed' : ''}` to the root `class="seat-badge plate …"` (line 74) so CSS can dim the whole plate ("visibly drops out of the auction", spec R3). Status is text ("passed"), not colour-only.

- [ ] **Step 4: `components/PlayerBar.tsx` (self).** PlayerBar already receives the whole `view` (`PlayerBarProps.view:11`). In the `.bar-chips` row (lines 47-50) add, reading the view directly:
  ```
  {view.phase === 'bidding' && view.passed[info.seat] && (
    <span class="seat-chip passed" data-testid={`passed-badge-${info.seat}`}>passed</span>
  )}
  ```
  (Optionally add `passed` to the root `class` at line 37 for the drop-out dim.)

- [ ] **Step 5: `screens/Table.tsx` wiring.** In `plate(pos)` (`Table.tsx:409-425`) pass the new prop, gated to the bidding phase so a stale `passed` array from a later phase can't leak a badge, using the same absolute `seat = seatAt(self, pos)` already computed at line 410:
  ```
  passed={view.phase === 'bidding' && view.passed[seat]}
  ```
  PlayerBar (self) needs no extra Table wiring (it already has `view` + `info.seat`).

- [ ] **Step 6: `styles.css`.** Add `.seat-chip.passed` and the optional `.seat-badge.passed` drop-out dim (mirror how `off` dims at SeatBadge line 71/74).

- [ ] **Step 7: bid-sheet gating — VERIFY ONLY, no fix.** The sheet cannot appear for a passed seat: Table.tsx:447 phase-gates it, and BidSheet.tsx:24-25 returns null when `legal` is empty (`first === undefined`). A passed seat is never the turn seat (engine invariant) ⇒ `legal === []` ⇒ null. Already covered by `interactions.test.tsx:59-61`. `SecondBidSheet.tsx:26` uses the identical self-null pattern.

- [ ] **Step 8: web tests.** In `tests/table-render.test.tsx` add `describe('passed badge (bidding elimination)')`: a passed opponent plate shows `passed-badge-2` + `.passed` dim; self passed (`seat 0`) shows the chip in the player bar; non-passed seats show no badge; and a `playingView()` (phase 'playing') with a truthy `passed` array shows NO badge (bidding-only gate). Mirror `describe('bot/away chips')` (table-render.test.tsx:269-281). In `tests/interactions.test.tsx` add the headline elimination case: a snapshot where seat 0 has passed AND `legal: []` ⇒ `bid-sheet` null AND `passed-badge-0` present.

- [ ] **Step 9: verify + commit.** Run the web suite + `pnpm -F @kerala28/web typecheck` (must be green — this is where the tutorial.ts fix pays off) + all other typechecks. Deploy + live sanity auction (pass → not re-asked; two-way raise war resolves; passed seats show the badge and drop out). `git push`.

---

## Success criteria
A passed seat is never asked again and never has the turn/legal moves; the auction rotates only among active seats and always terminates; opener still forced to ≥14; the winner is the last non-passed seat; UI shows passed seats dropping out with a "passed" badge. Whole engine + server + web suites green (incl. `redact.test.ts` + the bot always-legal sweep), **all typechecks green including `pnpm -F @kerala28/web typecheck` (the tutorial.ts `view()` factory carries the required `passed` field)**, engine non-bidding rules behavior-identical, deploy + a live sanity auction verified (pass → not re-asked; two-way raise war resolves).
