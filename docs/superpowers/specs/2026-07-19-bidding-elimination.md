# Bidding: elimination auction (passed = out) + "passed" UI badge

**Date:** 2026-07-19 · engine (bidding rules) + web (UI signal) · owner bug report.

## Problem (confirmed in code)
The bidding auction uses a **consecutive-pass counter**, not elimination:
- `state.ts`: `passes: number` (a count, no per-seat tracking).
- `engine.ts applyBidding`: BID sets `highBid` and **resets `passes = 0`** (line 46), then `s.turn = nextSeat(s.turn)` (line 47) — the turn marches through ALL four seats. PASS does `s.passes += 1`; the auction ends only on **3 consecutive** passes (line 56).
- Consequence: a player who passed is asked **again** once any later bid resets the counter and the turn cycles back to them. This is deliberate today — `bidding.test.ts:35` is literally `'a raise resets the pass count and passed players may re-enter'`.

The owner wants the standard **elimination** auction: once you pass you are OUT for the hand; the auction continues rotating only among players who have not passed; it ends when three have passed and the last remaining player holds the contract. (The opener-must-open-≥14 rule is ALREADY correct — `opener_must_bid` + min 14 — and must be preserved.)

## Requirements
1. **Elimination model (engine):**
   - Track WHICH seats have passed (per-seat, e.g. `passed: [boolean, boolean, boolean, boolean]` on `GameState`, replacing/augmenting the `passes` count).
   - **PASS:** mark that seat passed (permanent for the hand — never un-marked by a later bid); advance the turn to the next NON-passed seat; when three seats are passed, the sole remaining seat (always the current `highBid.seat`) wins → `trump_selection`.
   - **BID:** set `highBid`; advance to the next NON-passed seat. Do NOT clear anyone's passed status.
   - **Opener:** must open with a bid ≥ 14 (cannot pass as the first action) — PRESERVE `opener_must_bid` and the 14 minimum, unchanged.
   - `dealNewHand`/`createGame`: reset the passed tracker each hand.
   - Redeal ("untouched auction") gate stays equivalent (no bid yet AND no one passed).
2. **Expose who passed to the client (engine `redact.ts` → `SeatView`):** add a public `passed` signal (who passed is public information — every player sees it). The wire already emits a `{type:'passed', seat}` event; the SeatView field makes it robust for reconnect/late-join without replaying events.
3. **UI (web):** during bidding, a seat that has passed shows a clear **"passed"** badge and visibly drops out of the auction; the bid sheet only ever appears for the single active seat whose turn it is (already keyed on legal moves, but verify a passed seat never sees it).

## Invariants / constraints (load-bearing)
- **The auction ALWAYS terminates** with a valid turn: every PASS permanently removes a seat, so at most 3 passes end it; the turn always lands on exactly ONE non-passed seat; there is no state where a passed seat has the turn or legal moves, and no infinite loop.
- **Opener forced ≥14** preserved exactly.
- **Bots unaffected in structure:** a bot is only asked on its turn (an active seat); the existing **always-legal property sweep** (which plays full auctions across all personalities) MUST stay green, and every auction it plays must still terminate.
- **Redaction:** `passed` is PUBLIC (not hidden info) — adding it to `SeatView` must keep the security-critical `redact.test.ts` green (it leaks nothing a player shouldn't see).
- Engine rules otherwise behavior-identical (trump/play/scoring untouched). The contradicting `bidding.test.ts` "re-enter" test is REWRITTEN to assert elimination (passed stays out); "ends after 3 passes" becomes elimination semantics.
- Free-tier, no new deps.

## Success criteria
- A passed seat is never asked again and never has the turn/legal moves; the auction rotates only among active seats and always terminates; opener still forced to ≥14; the winner is the last non-passed seat. UI shows passed seats dropping out. Whole engine + server + web suites green (incl. redact + the bot always-legal sweep), engine non-bidding rules behavior-identical, deploy + a live sanity auction (pass → not re-asked; two-way raise war resolves).
