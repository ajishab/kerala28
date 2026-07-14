# Table scroll, lead-card ring, Home identity block (Plan 10 spec)

**Date:** 2026-07-14 · **Owner feedback round 5** · **Approach:** single client-only plan, ultracode pipeline.

## Why

Live play on the new premium table (Plan 9, v1.4) surfaced four refinements. All are presentation-layer, `packages/web` only.

1. **Panel should always be expanded.** The mobile Moves/Info dock collapses (chevron toggle, `data-expanded='0'` hides the tabpanel on short phones). The owner wants the panel content always visible — no collapse, no toggle.
2. **Don't cram the play screen — scrolling is fine.** Plan 9's R1 made the mobile table exactly one screen (`height: 100dvh; overflow: hidden`) and collapsed the panel to fit. The owner would rather keep the play area comfortable and **scroll down** to reach the Moves/Info panel. Reverses the "page never scrolls" half of R1 while keeping the half that matters: the play loop (hand + tools) must never be cut off under the Safari toolbar.
3. **Dislikes the "X led ♣" text chip.** Replace the live trick-context notification with a wordless highlight: **ring the leader's played card** on the felt.
4. **Home identity ordering.** Move the "Have an account? Sign in" link above the Name field and add a guest explainer caption.

## What (requirements)

### R1 — Moves/Info panel always expanded (no collapse)
- Remove the collapse mechanism entirely: the `panel-toggle` chevron button and its `expanded` state in `SidePanel`, the `data-expanded` attribute wiring, the `.side-panel[data-expanded='0'] .tabpanel { display:none }` rule, the `[data-expanded='1']` cap rule, and the `.panel-toggle { display:none }` media rule.
- The panel always renders its active tab's content on every viewport.
- Testid impact: `panel-toggle` is removed. Its only consumers are the SidePanel unit test (the toggle/aria-expanded test) and any mobile e2e expand step — both updated in this plan. `history-panel`, `panel-tab-moves`, `panel-tab-info`, tab roles, and the Moves/Info content testids are unchanged.

### R2 — Mobile table scrolls; play area stays one screen
- On mobile (`<900px`): the **play column** (`.game-col`: status, felt-zone, hand, tools) sizes to ~one visual viewport via `dvh` + safe-area insets so the hand and tools are reachable without scrolling (the anti-cutoff guarantee from Plan 9 stays). The always-expanded `.side-panel` flows **below** the play column in normal document flow; the page scrolls to reach it.
- Remove `overflow: hidden` and the fixed `height: 100dvh` clamp from the mobile `.table-screen.table-grid` root; move the one-screen sizing onto the play column (e.g. `.game-col { min-height: calc(100dvh - <paddings/safe-areas>) }`), letting the root grow past the viewport.
- The felt-zone phase surfaces (sheets, call-trump, hints) stay absolutely positioned within `.felt-zone` (unchanged) so they never add page height.
- Desktop (`≥900px`) two-column sticky grid is **unchanged** (wide felt + sticky right panel, both internally scrolling).
- The tabpanel `max-height: 160px` internal cap (and its desktop `max-height: none; flex: 1`) is reconsidered: on mobile the panel is now free-flowing below the fold, so the Moves list can show more before its own internal scroll — the plan decides the mobile tabpanel height treatment (likely a taller cap or content-height), consistent with "scroll the page to reach it, then scroll inside if long."

### R3 — Ring the lead card (drop the live trick-context text)
- Remove the live `.trick-context` chip in `TrickArea` — both the "{name} led {suit}" (cards played) and "You lead / {name} leads" (empty felt) variants. The `replay` variant (`.replay-chip`, "Replay · …") is **kept** — it belongs to replay browsing, not live lead notification.
- Replace with: the **lead card** (first play of the trick, `plays[0]`) carries a `.lead` class → a subtle gold ring on the felt for the trick's duration (until the sweep clears it). Shows who led and the suit wordlessly. When both `.lead` and `.won` would apply (leader wins their own trick during the hold), `.won` takes precedence.
- Empty felt (leader known, no card yet): no text and no new nameplate treatment — the leader is the on-turn seat at trick start, so the existing turn-glow already marks their nameplate. (If a future case needs it, a `.lead-seat` glow can be added, but it is out of scope now.)
- The `leader` prop to `TrickArea` may become unused for rendering; keep or drop per the plan (drop cleanly if no consumer remains, updating callers/tests).
- Two-reds rule still applies to any suit glyph that remains; the ring is a box-shadow/outline, static (no-animated-box-shadow rule — the ring appears/disappears with the card mount/sweep, it does not animate its shadow).

### R4 — Home identity block (sign-in above name + guest caption)
- Reorder the Home identity area to read top-to-bottom: **sign-in link** ("Have an account? Sign in") → **guest caption** ("Playing as a guest — sign in or sign up to record your stats." or similar) → **Name** field.
- The block shows for anonymous (guest) users on sign-in-capable builds (`tokens.signIn.available`); when signed in it disappears (the Name field already returns null for non-anonymous users). The guest caption only renders where sign-in/sign-up is actually available — it must not appear on guest-only builds with no Supabase auth path.
- Implementation seam is the plan's call: either lift the sign-in link + caption into the identity component that already knows `anonymous` (NameBox), or have Home learn the anonymous state. Keep the `signin-link` testid; add a testid for the caption if a test needs it.

## Constraints (standing design laws — all carried)
- Client-only: `packages/server` and `packages/engine` are **READ-ONLY**.
- Snapshot stays the sole truth; the TrickArea staging/hold/reveal motion system (revealed counter, TRICK_HOLD/CUE/REVEAL/SWEEP/STAGE constants and their CSS mirrors) is preserved — the `.lead` ring composes with it, never forks it.
- No new dependencies; no raster assets (inline SVG/CSS only).
- No-animated-box-shadow; two-reds rule; reduced-motion blanket kill; tap targets ≥44px; no new looping animations.
- All changed/removed testids update every consumer including e2e (`mobile.spec`, etc.); new behavior gets a discriminating test (lead-card `.lead` class; page-scrolls-with-panel-below on mobile; Home ordering).
- The Plan 9 e2e no-cutoff assertions change intent: the page is now **allowed** to scroll (panel below the fold); the surviving guarantee is the hand fan fully in-viewport (no toolbar cutoff). Replace `noVerticalScroll` accordingly; drop the expanded-dock overlap assertions (no more dock/toggle).

## Out of scope
- Any server/protocol/engine change; desktop layout changes; follow-suit highlighting of the player's own hand (a considered R3 alternative, not chosen); past-games archive; new tabs.

## Success criteria
1. iPhone (Safari + installed PWA): during play the hand and tools are fully visible with no toolbar cutoff; scrolling down reveals the always-expanded Moves/Info panel; no chevron/collapse anywhere.
2. Desktop unchanged: wide felt + sticky tabbed panel.
3. Live play shows a gold ring on the lead card and no "X led" text chip; replay chip still works.
4. Home shows sign-in link, then guest caption, then Name field, in that order, for guests.
5. Unit + full e2e suite green vs staging; live verification on kerala28.com.
