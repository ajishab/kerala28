# Clearer "Go to Honours?" wording + "View history" at match end (round 9 spec)

**Date:** 2026-07-17 · **Owner feedback round 9** · client-only.

## Why
Two refinements to what round 8 shipped:
1. The `SecondBidSheet` ("Go to Honours?") reads unclearly — its title shows `(bid {current})`, i.e. your *current* bid (e.g. 18), while a raise actually jumps to ≥24. Players can't tell what they'd be committing to.
2. The match-end overlay covers the whole table (including the now-revealed Moves history, round 8 R1) and offers only Rematch / Home — so there's no way to look at the history before leaving.

## What

### R1 — Explicit second-bid wording (SecondBidSheet)
Make every number explicit and state the commitment. With `current = highBid.value` and `min = min(legal RAISE values)`:
- Title: **"Go to Honours?"** (drop the `(bid {current})` suffix).
- A muted sub-line: *"Your bid is {current}. Going Honours raises it to {min} — worth more, but you have to make it."*
- Choice buttons: **"Yes — bid {min}"** (primary) and **"No — keep {current}"** (was "Yes — raise" / "No").
- Stepper confirm: **"Bid {value} — Honours"** (was "Raise to {value}").
- No behavior/testid change: `second-bid-{yes,no,minus,plus,value,send}` testids and the RAISE/DECLINE moves are unchanged; only visible copy changes.

### R2 — "View history" at match end (MatchEnd)
- Add a **"View history"** button to the match-end overlay (testid `match-end-view-history`).
- Clicking it enters a local **reviewing** state: the full overlay is replaced by a small fixed **"Match results"** pill (testid `match-review-pill`, with a reopen button `match-results-reopen`). The overlay is gone, so the table + the revealed Moves history show behind it (right column on desktop; scroll down on mobile).
- Tapping **"Match results"** exits reviewing → the full overlay returns with Rematch / Home / Save-stats intact. Nothing auto-navigates; the player leaves only via Home or Rematch.
- Self-contained in `MatchEnd` (a `useState`): no new routing, no Table change, no server change. `useState` is called before the `winner === null` guard to keep hook order stable.

## Constraints
- Client-only; no engine/server change; no new deps. Snapshot stays sole truth. Tap targets ≥44px (reuse `.btn`). Reduced-motion; no new looping animations. The `.match-review-pill` sits above table content (below nothing that matters while the overlay is dismissed).
- Changed copy is testid-stable; new testids (`match-end-view-history`, `match-review-pill`, `match-results-reopen`) get unit tests. e2e specs drive match end by the existing `match-end-*` testids and are unaffected (they never assert the changed copy).

## Success criteria
1. A player at bid 18 sees "Yes — bid 24" / "Bid 24 — Honours", not a bare "raise", and a sub-line stating their current bid and the target.
2. At match end, "View history" dismisses the overlay to reveal the Moves history; a "Match results" pill brings the overlay back; Home/Rematch still work.
3. Unit tests for both; full web suite + e2e green; live verification on kerala28.com.
