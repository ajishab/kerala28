# Premium Table — visual system, viewport fit, tabbed sidebar, replay (Plan 9 spec)

**Date:** 2026-07-13 · **Owner feedback round 4** · **Approved approach:** single comprehensive plan (option A), ultracode pipeline.

## Why

Live play on an iPhone surfaced three problems, and the owner wants a premium look benchmarked against chess.com's game screen (screenshot reviewed: dark neutral chrome, persistent tabbed sidebar with move list + step controls, player bars with avatars framing the board):

1. **Bottom cutoff on iPhone.** `.screen { min-height: 100vh }` — on iOS Safari the dynamic toolbar makes the *visible* viewport shorter than `100vh`, so the hand fan / tool row sits partly behind the toolbar. Owner confirmed: bottom of the table screen.
2. **Width is tight on iPhone.** `.table-mid { grid-template-columns: 72px 1fr 72px }` burns 144px of a ~390px screen on side seat columns, squeezing the trick area and cards.
3. **Not premium enough overall.** Owner wants investment in **all four**: cards, seats & avatars, table & felt, overall chrome & typography.
4. **Chess.com sidebar adoption — all four elements**: tabbed sidebar, step-through controls, player bars with avatars, dark neutral chrome.

## What (requirements)

### R1 — Viewport-safe, one-screen table on phones
- Replace `100vh` sizing with `100dvh` (with `100vh` fallback line for old engines) everywhere it affects the table screen; keep `viewport-fit=cover` and respect `env(safe-area-inset-top/bottom)`.
- During play on a phone-sized viewport (388×745 e2e baseline; must also work at 375×667), the table screen fits **without page scroll**: no element of the play loop (status, felt, hand, tools, docked panel tab strip) below the fold. Internal panels scroll; the page never does.
- e2e gains a no-cutoff assertion (e.g. `document.documentElement.scrollHeight <= window.innerHeight` on the table screen during play, plus hand-fan bounding box fully inside the viewport).

### R2 — Full-width felt with on-felt seat nameplates
- Kill the three-column `.table-mid`. The felt spans the full column width; opponents/partner become **avatar nameplates overlaid on the felt** (poker-app pattern): partner top-center, opponents left/right edges; the local player gets a **bottom player bar** (avatar, name, team badge, trick count, turn/timer state) between felt and hand — the chess.com player-bar analog.
- Nameplates carry: avatar, name, bid/trump-caller marker where applicable, turn glow, emote bubble slot, BOT/(left)/disconnect status — everything SeatBadge shows today, restyled. No information regression.
- 6-format (two humans per team etc.) and all seat-count variants must still render correctly.

### R3 — Tabbed sidebar (chess.com pattern)
- One persistent panel component with tabs — **Moves** (per-trick/per-hand history, restyled with mini card glyphs) and **Info** (table code, format, rated/casual, players, rules link; room for future tabs). Replaces the plain HistoryPanel presentation; the underlying store/history plumbing is reused.
- Desktop (≥900px): sticky right column, dark chrome, internal scroll — as today but tabbed and restyled. Widen the grid so the felt column can grow (game column no longer hard-capped at 480px; felt may grow to ~640px with the sidebar beside it).
- Mobile: bottom-docked panel with the same tab strip, height-capped so R1 still holds; collapsible to just the tab strip if the height budget demands it.

### R4 — Trick step-through replay (current game, client-side)
- Chess.com-style ⏮ ◀ ▶ ⏭ controls in the Moves tab. Steps through **recorded tricks of the current session** (data already exists: `tableStore.history.hands[].tricks` + in-progress `tricks`; each trick has ordered plays with seat + card, winner, points).
- Replay is pure presentation: stepping back renders the selected trick's cards on the felt (or in a dedicated replay surface within the panel — plan decides, with the felt-render preferred) **without** disturbing live state; live frames keep recording; any live event or an explicit "Live" button snaps back to live. Never blocks acting on your turn — if it's your turn, entering/leaving replay must not eat input (simplest rule the plan may adopt: your-turn state exits/locks replay).
- No server changes. No past-games archive (out of scope; would need server work).

### R5 — Premium art pass
- **Chrome & type:** app chrome (background, panels, sidebar, sheets, buttons) shifts to a chess.com-style **dark neutral** (deep charcoal, warm undertone) system; the **felt keeps the kerala backwater-green + zari-gold identity** as the bright play surface in the dark frame. Typography hierarchy pass (sizes/weights/letter-spacing tokens). Existing gold-is-zari restraint stays.
- **Cards:** richer faces — proper corner indices plus center pips/court treatment (SVG or styled pseudo-elements), better proportions, larger on phones now that the felt is full-width. Card back keeps the kasavu weave.
- **Avatars:** inline SVG, zero deps. Distinct kerala-flavored portraits for the named bots (Thankachen, Kuriakose, Thankamma, Pathrose) + deterministic initials-medallion (name-hashed palette) for humans. Used in nameplates, player bar, Moves tab, MatchEnd.
- **Felt:** richer surface — subtle texture/vignette/inlaid center ring via CSS/SVG gradients (no raster assets, no new deps).

## Constraints (standing design laws — all carried)
- Client-only round: `packages/server` and `packages/engine` are **READ-ONLY**.
- Snapshot stays the sole truth; the TrickArea staging/hold/reveal motion system (revealed counter, TRICK_HOLD/CUE/REVEAL/SWEEP/STAGE constants) is preserved — replay must compose with it, not fork it.
- No new dependencies; no raster image assets (SVG/CSS only). PWA bundle stays lean.
- No-animated-box-shadow rule; two-reds rule (dark vs cream substrates); reduced-motion blanket kill; tap targets ≥44px; the app's only looping animation remains CALL TRUMP.
- All changed testids update every consumer including e2e (`mobile.spec`, `resign.spec`, etc.); discriminating tests for new behavior (replay state machine, no-cutoff) required.
- Accessibility: tabs keyboard-operable with correct aria; nameplate status not color-only.

## Out of scope
- Past-games archive / server fetch; chat tab (emotes remain the only channel — anti-collusion); any protocol or server change; Home/Profile beyond incidental token inheritance.

## Success criteria
1. iPhone (Safari + installed PWA): full table visible during play, zero page scroll, nothing under toolbar/home-indicator. e2e asserts it.
2. Felt spans full width on phone; cards visibly larger; seats render as avatar nameplates.
3. Desktop shows dark-chrome layout: wide felt + sticky tabbed sidebar.
4. Moves tab: trick history with step-through replay that never desyncs or blocks live play.
5. All four bot portraits + human medallions live; unit + full e2e suite green vs staging; live verification on kerala28.com.
