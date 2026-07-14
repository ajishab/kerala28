# Kerala28 Premium Table Implementation Plan (Plan 9)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Branch:** `feat/premium-table`, cut from `main` (`git checkout -b feat/premium-table main`).

**Spec:** `docs/superpowers/specs/2026-07-13-premium-table-design.md` (R1–R5).
**Approved art direction (encoded throughout, verbatim):** `.superpowers/ultra/plan9/visual-direction.md`.
**Surface maps consulted:** `.superpowers/ultra/plan9/table-surface.md`, `.superpowers/ultra/plan9/test-surface.md`.

**Goal:** The chess.com-benchmark premium table: (R1) the table screen fits an iPhone viewport with zero page scroll (`dvh` + safe-areas + hard height), (R2) a full-width felt with avatar nameplates ON the felt and a bottom player bar, (R3) a persistent tabbed sidebar (Moves / Info) — sticky right column on desktop, bottom dock on phones, (R4) client-side trick step-through replay that composes with the TrickArea staging machine, (R5) the premium art pass — dark warm-charcoal chrome framing the kerala backwater-green felt, richer card faces, four kerala bot portraits + deterministic initials medallions.

**Architecture:** Everything is client presentation in `packages/web`. The server snapshot stays the only game truth. Replay is a pure step machine (`src/replay.ts`) whose selection lives in `tableStore` (`TableUiState.replay: number | null`, additive) — justification in the Architecture section below — rendered through ONE new optional prop on TrickArea that short-circuits the existing render seam (`plays`) without touching the revealed-counter/hold/cue machinery. The layout rebuild kills the 72px side columns (`.table-mid`) and re-homes every region: status row on top, full-width felt with overlaid nameplates, player bar, hand, docked panel — proven against the direction doc's height budgets.

**Tech stack:** Preact + TypeScript + Vite (`packages/web`), vitest + @testing-library/preact (jsdom, fake timers), Playwright e2e. CSS + inline SVG only. No new dependencies.

## Global Constraints

Standing design laws (binding, from the spec's Constraints section — carried verbatim):

- **Client-only round: `packages/server` and `packages/engine` are READ-ONLY.** The final verification task asserts `git diff --stat main -- packages/server packages/engine` is empty.
- **Snapshot is sole truth; the TrickArea staging/hold/reveal motion system (revealed counter, TRICK_HOLD_MS/CUE_MS/REVEAL_MS/SWEEP_MS/STAGE_MS) must be preserved and composed with, never forked.** `tests/trick-pacing.test.tsx` passes byte-for-byte UNMODIFIED at the end of every task — it is the regression gate. Replay is a render-seam override; with the prop absent, every staging behavior holds.
- **No new dependencies; no raster assets (inline SVG/CSS only).**
- **No animated box-shadow; two-reds rule (`--card-red` on cream, `--card-red-lift` on dark); reduced-motion blanket kill stays; tap targets >= 44px; NO NEW looping animations (the only pre-existing loops are CALL TRUMP's lamp-breathe and the reconnect/update pills' pulse — styles.css:453).**
- **Changed testids must update EVERY consumer including e2e specs; new behavior needs discriminating tests.** Every task lists its consumer edits explicitly; no task leaves a testid dangling ("no broken-testid interregnum").
- **Tabs keyboard-operable with correct aria; status never color-only.**

Plan-9 additions (from the direction doc, which evolves plan6 — every plan6 law not superseded still binds):

- No figurative clip-art beyond the four sanctioned bot portraits; no downloaded fonts; no `filter`/`backdrop-filter`; no noise/turbulence textures; no `background-attachment: fixed`; no gold large fills (gold-is-zari restraint).
- Motion CSS mirrors (`--dur-cue`/`--dur-sweep`/`--dur-reveal` = `CUE_MS`/`SWEEP_MS`/`REVEAL_MS`) are NOT retuned.
- Avatars are decorative (`aria-hidden`); NEVER placed inside an element whose exact textContent a test pins (MatchEnd copy, status cells, hand-header rows) — always a sibling. No SVG `<clipPath>` ids (avatars repeat in the DOM). Card faces may NOT contain SVG `<text>` (it would leak into `textContent`); medallions may (they never sit inside textContent-pinned elements).
- `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck` green after every task; full e2e green at the end. e2e webServer builds must keep `VITE_API_URL= VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY=` blanked (guest auth path), and a stale `vite preview` from a previous run must be killed before re-verifying (`reuseExistingServer: true` outside CI serves the old build).
- Conventional commits, scope `web`.

---

## Architecture decisions (read before Task 1)

### Replay state lives in tableStore (not component state) — the decision and why

`TableUiState` gains ONE additive field: `replay: number | null` — an index into the chronologically flattened list of recorded tricks (`replayList`, pure), `null` = live. The reducer gains one input (`{ kind: 'replay'; action }`) and two snap-back rules. Justification:

1. **Live-event snapback must be atomic with event application.** Spec R4: "any live event … snaps back to live". Events arrive as `events` frames in `applyMsg` — clearing `replay` in the same fold that appends to `history` means the selection can never dangle across a history mutation (a `hand_scored` moves `history.tricks` into `hands`, shifting flat indexes — but that same frame exits replay, so a stale index is unrepresentable). Component state would need an effect racing the store update.
2. **The your-turn guard reads `legal` where `legal` is replaced wholesale.** The lockout rule ("if the server offers you any move, replay is locked/exited") is one line in the reducer against the same-frame `legal`.
3. **Both consumers — SidePanel controls and the felt — sit in different subtrees**; the store is already their shared state.
4. **It keeps the machine purely testable** in the codebase's law-style reducer tests, alongside L1–L7.

The step machine itself (`replayStep`, `replayList`) is a dependency-free pure module `src/replay.ts` so its matrix is unit-tested without the reducer.

**Snap-back rules (exact):** an `events` frame with ≥1 event → `replay = null` (recording continues regardless — history accumulation is untouched); a `state` frame (resync/welcome) → `replay = null`; an `emote` frame does NOT exit replay (a partner's clap shouldn't yank you out of browsing; emotes are not game events). **Your-turn rule (the spec's "simplest rule"):** `legal.length > 0` locks entry and any step input while it holds; the moment a frame delivers you a legal move, that frame is an event → replay already exited.

**Felt rendering:** TrickArea gets optional `replay?: { trick: TrickRecord; label: string } | null` + `onExitReplay?()`. When set: the render seam `const plays = …` reads the replayed trick (winner ringed `.won`, others `.spent` — the permanent "held" look), `data-replay` is set (CSS kills entrance/sweep animations inside it), `data-sweep` is suppressed, cue banners/trump-reveal are visually suppressed, and the context chip becomes the replay chip. **The cue effect and the revealed-counter effect run untouched underneath** — holds still time out, `onCueDone` still fires, `revealed` keeps tracking the live trick — so exiting replay lands on the correct live paint via the existing snap-down invariant. Absent prop = byte-identical behavior; `tests/trick-pacing.test.tsx` stays green unmodified.

### Layout: interim states between tasks

- After Task 2 the table root has a hard height + `overflow: hidden` while the OLD stacked layout still renders; during play everything through the hand fan fits at 375×667 (fan bottom ≈630px — the pre-Task-4 overflow was the history dock + in-flow sheets, and Task 2 takes the sheets out of flow), so the new e2e assertions pass; the history panel is partially clipped below the fold until Task 6 rebuilds it as the height-capped docked panel. Playwright's `toBeVisible` (non-empty box, not display/visibility-hidden) keeps `mobile.spec`'s existing `history-panel` probe green through the interim.
- Playwright viewports are fixed — `100dvh === 100vh === innerHeight` in emulation, so **e2e can never distinguish vh from dvh**. The e2e gate is `scrollHeight <= innerHeight` + bounding boxes (exactly as test-surface §2 prescribes); the `dvh` swap itself is verified by CSS grep (Task 8) and the live iPhone check.
- `HowToPlay` embeds TableView through the real reducer: every layout task keeps `.tutorial-stage .screen { min-height: unset; height: unset; }` PLUS the higher-specificity companion `.tutorial-stage .screen.table-screen.table-grid { height: unset; min-height: unset; max-height: none; overflow: visible; }` (0,4,0 — needed because the ≥900px media block's `.screen.table-screen.table-grid` hard-height rule is 0,3,0 and media queries don't change cascade priority), and adds NO required TableView props (all new props are optional or derived from existing ones).

---

### Task 1: Token system v2 — warm-charcoal chrome, kerala felt kept

**Files:**
- Modify: `packages/web/src/styles.css` (`:root` wholesale + body + chrome re-seating)
- Modify: `packages/web/index.html` (theme-color)

**Interfaces:** No component, testid, or class changes. Pure token/paint. Motion mirrors unchanged (`--dur-cue: 900ms`, `--dur-sweep: 420ms`, `--dur-reveal: 1400ms` — `trick-pacing` pins the JS side).

- [ ] **Step 1: Replace the `:root` block**

In `packages/web/src/styles.css`, replace the entire `:root { … }` block (lines 4–52) with the direction doc's token sheet v2, keeping the file's 3-line header comment above it:

```css
:root {
  /* == NEW: room chrome — warm charcoal (teak-in-shadow), 4 elevation tiers == */
  --chrome-0: #16130f;                       /* page floor — body background base */
  --chrome-1: #1e1a15;                       /* panels: sidebar, docked panel, sheets' frame */
  --chrome-2: #262119;                       /* raised rows: player bar, tab strip, status row */
  --chrome-3: #322c22;                       /* hover / selected / pressed surfaces */
  --chrome-line:        rgba(242, 236, 220, 0.08);   /* hairline on chrome */
  --chrome-line-strong: rgba(242, 236, 220, 0.15);   /* borders that must read */

  /* == NEW: text tiers on chrome (cream family — warm, never pure white) == */
  --text-hi:  #f2ecdd;   /* primary text on chrome (>= 12:1 on --chrome-1) */
  --text-mid: #b7ad99;   /* secondary (>= 7:1 on --chrome-1) */
  --text-low: #877e6c;   /* micro-labels/disabled ONLY, never body copy (~4.6:1) */

  /* == SURVIVES: backwater greens — now scoped to the felt surface only == */
  --felt:      #0d4233;
  --felt-hi:   #115240;   /* NEW: lit center of the felt gradient */
  --felt-deep: #062a1f;
  --ink:       #0d201a;

  /* == SURVIVES: kasavu cloth == */
  --paper:     #f6f1e3;
  --paper-dim: #cbc4ad;   /* on-felt secondary text; on chrome use --text-mid instead */

  /* == SURVIVES: zari / brass golds == */
  --accent:     #d9a62e;
  --accent-ink: #33260a;
  --glow:       #ffdf9e;
  --danger:     #c0392b;
  --card-red:      #a93226;   /* suit glyphs ON CREAM only (two-reds rule) */
  --card-red-lift: #ff8d7e;   /* suit glyphs ON DARK surfaces */
  --card-black:    #17251f;
  --kasavu:      #c9a227;
  --kasavu-line: rgba(201, 162, 39, 0.55);
  --brass:       #b3801f;
  --lamp:        rgba(255, 214, 122, 0.28);
  --well:        rgba(4, 26, 19, 0.55);   /* dark-green glass — ON-FELT elements only */

  /* == REMAPPED: scrim retunes from green to warm charcoal (room, not water) == */
  --scrim: rgba(14, 12, 9, 0.92);

  /* == NEW: typography scale (system stack unchanged) == */
  --fs-2xs: 0.68rem;   /* micro-labels — always uppercase + --ls-caps */
  --fs-xs:  0.75rem;   /* chips, counts, move rows */
  --fs-sm:  0.85rem;   /* dense body: nameplates, status cells */
  --fs-md:  1rem;      /* body, card center */
  --fs-lg:  1.25rem;   /* section titles, stepper value */
  --fs-xl:  1.6rem;    /* reveal glyph companion, big numbers */
  --fs-2xl: 2.1rem;    /* brand, table code */
  --fw-reg: 400; --fw-med: 600; --fw-bold: 700; --fw-black: 800;
  --ls-caps: 0.08em; --ls-tight: -0.01em; --ls-code: 0.3em;

  /* == NEW: card + avatar size model == */
  --card-w: 58px;  --card-h: 82px;          /* phone default; retuned at >=900px */
  --card-w-mini: 18px; --card-h-mini: 25px; /* Moves-tab mini cards */
  --avatar-plate: 36px; --avatar-bar: 40px; --avatar-row: 20px; --avatar-end: 48px;

  /* == NEW: phone height-budget variables == */
  --status-h: 48px; --bar-h: 56px; --hand-h: 94px; --tabstrip-h: 44px;

  /* == SURVIVES: radii == */
  --radius-sm: 6px; --radius: 10px; --radius-lg: 16px; --radius-pill: 999px;

  /* == SURVIVES: elevation + edge light == */
  --shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  --elev-1: 0 2px 8px rgba(0, 0, 0, 0.35);
  --elev-2: 0 6px 18px rgba(0, 0, 0, 0.45);
  --elev-3: 0 10px 32px rgba(0, 0, 0, 0.55);
  --edge-hi:      inset 0 1px 0 rgba(255, 255, 255, 0.55);
  --edge-hi-soft: inset 0 1px 0 rgba(255, 255, 255, 0.10);
  --ring-turn: 0 0 0 2px var(--glow), 0 0 14px 2px var(--lamp);
  --ring-win:  0 0 0 2px var(--kasavu), 0 0 16px 4px var(--lamp);

  /* == SURVIVES: motion — mirrors of TrickArea constants, DO NOT RETUNE == */
  --dur-tap: 120ms; --dur-move: 240ms; --dur-sweep: 420ms;
  --dur-cue: 900ms; --dur-reveal: 1400ms;
  --ease-out:    cubic-bezier(0.22, 0.61, 0.36, 1);
  --ease-settle: cubic-bezier(0.34, 1.3, 0.64, 1);
  --ease-in:     cubic-bezier(0.55, 0.06, 0.68, 0.19);

  /* == REMAPPED: focus ring — outer ring now anchors on chrome, not felt-deep == */
  --focus-ring: 0 0 0 2px var(--chrome-0), 0 0 0 4px var(--glow);
}
```

- [ ] **Step 2: Body background v2 (the room replaces the green backwater gradient)**

Replace the `body { … }` rule's `background:` and `color:` declarations with:

```css
body {
  background:
    radial-gradient(120% 70% at 50% -10%, rgba(255, 214, 122, 0.05), transparent 55%),
    linear-gradient(180deg, #1a1611, var(--chrome-0));
  color: var(--text-hi);
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  -webkit-tap-highlight-color: transparent;
}
```

- [ ] **Step 3: Chrome re-seating (mechanical, per the direction's re-seating rules)**

Apply these exact edits in `styles.css` (declaration swaps only — selectors, testid-bearing markup untouched):

1. `.brand` → `color: var(--text-hi);` (was `var(--paper)`).
2. `.muted` → `color: var(--text-mid);` (was `var(--paper-dim)`; on-felt secondary text keeps `--paper-dim` via its own selectors).
3. `.btn` → `border: 1px solid var(--chrome-line-strong); background: rgba(242, 236, 220, 0.06); color: var(--text-hi);` (padding/radius/shadow lines unchanged). Gold buttons (`.primary`, `.accent`), `.danger`, `.ghost`, `.callout`, `.banner.rejoin`, `.profile-chip`: **unchanged** — gold stays zari-scarce.
4. `.join-code input` → `background: var(--chrome-2); border: 1px solid var(--chrome-line-strong); color: var(--text-hi);` and add `font-size: var(--fs-lg); letter-spacing: var(--ls-code);` replacing the literal `1.2rem`/`0.3em`.
5. `.name-box` → `background: var(--chrome-2); border: 1px solid var(--chrome-line-strong);`. `.name-box label` → `color: var(--text-mid); font-size: var(--fs-2xs); letter-spacing: var(--ls-caps);`. `.name-box input` → `background: var(--chrome-1); border: 1px solid var(--chrome-line-strong); color: var(--text-hi);`.
6. `.tool-btn` → `background: var(--chrome-2); color: var(--text-mid); border: 1px solid var(--chrome-line-strong); font-size: var(--fs-2xs); letter-spacing: var(--ls-caps);` (`[aria-pressed='true']` gold state unchanged).
7. `.toast` → `background: var(--chrome-2); border: 1px solid var(--chrome-line-strong);`.
8. `.sheet` → `background: linear-gradient(180deg, #221d17f2, #1a1611f2); border: 1px solid var(--chrome-line-strong);` — **keep** `border-top: 3px solid var(--kasavu)` (the kasavu hem).
9. `.handle-edit input, .upgrade input` → `background: var(--chrome-2); border: 1px solid var(--chrome-line-strong); color: var(--text-hi);` (drop the `--well` fill / `--kasavu-line` border / edge-hi shadow).
10. `.emote-btn` → `background: var(--chrome-2); border: 1px solid var(--chrome-line-strong);` (it will sit on chrome as a popover from Task 4).
11. `.history-panel` (interim until Task 6 replaces the block) → `background: var(--chrome-1); border: 1px solid var(--chrome-line);` — keep the `border-top: 3px solid var(--kasavu)` line for now.
12. `.reconnect-pill, .update-pill` → `background: var(--chrome-1);` (accent border kept). `.cue-banner`, `.trump-reveal`, `.trick-context`, `.status-strip`, `.trump-box`, `.seat-badge`: **unchanged** (`--well` green glass — they sit on the felt).
13. `.tutorial-stage` → `border: 1px dashed var(--chrome-line-strong);`.
14. `.records td, .records th, .rank-table td, .rank-table th` → `border-bottom: 1px solid var(--chrome-line-strong);`. `.save-stats` → `border-top: 1px solid var(--chrome-line-strong);`.
15. `.seat-chip` — unchanged rules but swap the two literals: `font-size: var(--fs-2xs); letter-spacing: var(--ls-caps);`. Same literal swap in `.trump-box-label`, `.trump-chip`, `.trick-context`.

- [ ] **Step 4: theme-color**

In `packages/web/index.html` change `<meta name="theme-color" content="#0b3d2e" />` to `<meta name="theme-color" content="#16130f" />`.

In `packages/web/public/manifest.webmanifest` change both `"background_color": "#0b3d2e"` and `"theme_color": "#0b3d2e"` to `"#16130f"` — the installed-PWA chrome and splash (Android especially) must match the charcoal shift.

- [ ] **Step 5: Run to pass**

Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS — no test reads a color token or theme-color; every selector/testid is untouched.

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/styles.css packages/web/index.html packages/web/public/manifest.webmanifest
git commit -m "feat(web): token system v2 — warm-charcoal room chrome framing the kerala felt"
```

---

### Task 2: Viewport contract (R1) — dvh, safe-areas, one-screen table, e2e no-cutoff gate

**Files:**
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/screens/Table.tsx` (wrap the felt + phase surfaces in `.felt-zone`)
- Modify: `packages/web/e2e/mobile.spec.ts` (vertical no-scroll + bounding-box assertions)
- Modify: `packages/web/playwright.config.ts` (add the 388×745 phone project — the spec's e2e baseline)

**Interfaces:**
- Produces: `.felt-zone` (positioning context for the felt and the now-absolute phase surfaces — BidSheet, TrumpPicker, CALL TRUMP, must-play-trump hint leave the flow at zero height cost); the table root's hard-height contract (`height: 100vh; height: 100dvh; overflow: hidden`); the e2e no-cutoff gate exactly as test-surface §2 recommends.
- All testids unchanged. Consumers of moved DOM (`bid-sheet`, `trump-picker`, `calltrump*`, `must-play-trump`) query by testid globally — zero test edits (verified in test-surface §1: interactions/how-to-play are testid-driven).

- [ ] **Step 1: TableView — the felt-zone wrapper**

In `packages/web/src/screens/Table.tsx` `TableView`, replace this block (current lines 377–423, from `<div class="table-mid">` through `<TurnTimer …/>` — trust the textual anchors over line numbers):

```tsx
      <div class="felt-zone">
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
        {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
        {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
        {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
        {view.mustPlayTrump && (
          <p class="hint" data-testid="must-play-trump">
            You called — you must play a trump card.
          </p>
        )}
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
        {view.winner === null && (
          <button
            class="tool-btn"
            data-testid="leave-game"
            onClick={() => {
              setLeaveError(null);
              setConfirmLeave(true);
            }}
          >
            Leave game
          </button>
        )}
      </div>
      <TurnTimer anchor={state.turnAnchor} now={now} />
```

(The change: the four phase surfaces move INSIDE the new `.felt-zone` alongside `.table-mid`; `.table-info` and `.table-tools` now follow the felt-zone; `TurnTimer` stays in flow until Task 4 re-homes it. DOM order of testids relative to each other changed — no test depends on document order of these regions.)

- [ ] **Step 2: CSS — the viewport contract (direction §3.1, verbatim intent)**

In `packages/web/src/styles.css`:

(a) `.screen` — add the dvh fallback pair and the top safe-area:

```css
.screen {
  max-width: 480px; margin: 0 auto;
  min-height: 100vh; min-height: 100dvh;   /* fallback pair: old engines take 100vh */
  padding: calc(12px + env(safe-area-inset-top)) 12px calc(16px + env(safe-area-inset-bottom));
  display: flex; flex-direction: column; gap: 12px;
}
```

(b) directly after `.table-screen { gap: 6px; }` add:

```css
/* R1 hard contract: the PLAYING table root is exactly one screen tall and the
   page NEVER scrolls — every scroll lives inside a region (.hand-fan x,
   panel tabpanels y). Waiting/join-gate roots (no .table-grid) keep the
   min-height behavior above. */
.table-screen.table-grid {
  height: 100vh; height: 100dvh;
  overflow: hidden;
  padding: calc(6px + env(safe-area-inset-top)) 8px calc(6px + env(safe-area-inset-bottom));
}
/* the felt region is the positioning context for phase surfaces */
.felt-zone { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 180px; }
.felt-zone > .table-mid { flex: 1; min-height: 0; }
/* phase surfaces leave the flow: zero height cost against the R1 budget */
.felt-zone .sheet { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 6; }
.felt-zone .call-trump { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); z-index: 5; }
.felt-zone .hint {
  position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 5;
  margin: 0; white-space: nowrap;
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius-pill); padding: 8px 14px;
}
```

(c) `.game-col` → `display: flex; flex-direction: column; gap: 6px; flex: 1; min-height: 0; position: relative;` (adds `position: relative`; keeps the rest).

(d) `.tutorial-stage .screen` → `min-height: unset; height: unset;` and add directly after it:

```css
/* The HowToPlay embed must never inherit the fixed table height (Architecture
   §layout). 0,4,0 specificity so it beats the 0,3,0 `.screen.table-screen.table-grid`
   hard-height rule inside the ≥900px media block too — media queries don't
   change cascade priority, only specificity/order do. */
.tutorial-stage .screen.table-screen.table-grid {
  height: unset; min-height: unset; max-height: none; overflow: visible;
}
```

(Without the second rule, the tutorial's embedded TableView renders `table-grid` and would become exactly viewport-height with `overflow: hidden` on desktop, clipping the How-to-Play stage — jsdom ignores media CSS and no e2e covers /how, so nothing else catches it.)

(e) `.toasts` → `top: calc(env(safe-area-inset-top) + 56px); bottom: auto;` (keep `position: fixed; left: 50%; transform: translateX(-50%); z-index: 18; …` — the docked panel owns the bottom edge from Task 6).

(f) in the `@media (min-width: 900px)` block, replace the `.table-grid .game-col` rule with:

```css
  .table-grid .game-col { height: calc(100vh - 24px); height: calc(100dvh - 24px); min-height: 0; }
```

and add `height: 100vh; height: 100dvh; overflow: hidden;` to `.screen.table-screen.table-grid` inside that block. (Task 6 rewrites this block wholesale for the wide grid; this keeps the height contract coherent meanwhile. The `.tutorial-stage .screen.table-screen.table-grid` override from (d) — 0,4,0 — still outranks this 0,3,0 rule, so the HowToPlay embed stays free-height on desktop.)

- [ ] **Step 3: playwright.config.ts — the 388×745 baseline project**

Add after the `mobile-375x667` project:

```ts
    {
      // The spec's R1 phone baseline (388×745). Same spec file runs at both
      // phone sizes; Playwright viewports are fixed, so this can only catch
      // content overflow / below-the-fold layout, never the vh-vs-dvh
      // distinction itself (verified by CSS grep + live iPhone check).
      name: 'mobile-388x745',
      use: { ...devices['Desktop Chrome'], viewport: { width: 388, height: 745 }, hasTouch: true, isMobile: true },
      testMatch: /mobile\.spec\.ts/,
    },
```

- [ ] **Step 4: mobile.spec — the no-cutoff assertions (test-surface §2, verbatim shape)**

In `packages/web/e2e/mobile.spec.ts`, add below `noHorizontalScroll`:

```ts
/** R1 vertical twin: the table screen may never exceed one visual viewport.
 *  In emulation dvh === vh === innerHeight, so this catches total-content
 *  overflow and below-the-fold layout — the dvh swap itself is covered by
 *  CSS grep + the live iPhone checklist. */
async function noVerticalScroll(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
}

async function insideViewport(page: import('@playwright/test').Page, selector: string): Promise<boolean> {
  const vp = page.viewportSize()!;
  const box = await page.locator(selector).boundingBox();
  return box !== null && box.y >= 0 && box.y + box.height <= vp.height && box.x >= 0 && box.x + box.width <= vp.width;
}
```

and inside the existing test, after `await startBotGame(page);` (keep every existing assertion), add:

```ts
  // R1: the play loop never sits below the fold — no page scroll, and the
  // hand fan's full box is inside the visual viewport.
  expect(await noVerticalScroll(page)).toBe(true);
  expect(await insideViewport(page, '.hand-fan')).toBe(true);
```

(If `insideViewport('.hand-fan')` fails at THIS task's boundary — the interim stacked layout clears it by only ~25px at 375×667 — fix the spacing (trim the interim `.table-bottom`/emote-picker footprint), do NOT weaken or defer the assertion to Task 4.)

- [ ] **Step 5: Run to pass**

Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS (jsdom does no layout; the JSX change keeps all testids; `table-render`'s `.table-mid > .table-side:first-child` selector still resolves inside `.felt-zone` — it is a relative selector).
Run: `pnpm -F @kerala28/web e2e e2e/mobile.spec.ts`
Expected: PASS on BOTH phone projects. During bidding the sheet is out of flow, so `startBotGame`'s landing state fits: fan bottom ≈630px < 667. If `noVerticalScroll` fails, something re-entered the flow — do not weaken the assertion.

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/styles.css packages/web/src/screens/Table.tsx packages/web/e2e/mobile.spec.ts packages/web/playwright.config.ts
git commit -m "feat(web): one-screen table on phones — dvh + safe-areas, absolute phase surfaces, e2e no-cutoff gate"
```

---

### Task 3: Avatars — four bot portraits + deterministic initials medallion (+ MatchEnd strip)

**Files:**
- Create: `packages/web/src/components/Avatar.tsx`
- Create: `packages/web/tests/avatar.test.tsx`
- Modify: `packages/web/src/components/MatchEnd.tsx` (optional `seats` prop; avatar strip as SIBLING of pinned copy)
- Modify: `packages/web/src/screens/Table.tsx` (pass `seats` to MatchEnd)
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/endgame.test.tsx` (ADDITIVE test only — every existing exact-copy assert untouched)

**Interfaces:**
- Produces: `Avatar({ handle, isBot?, size? })` — bot handle (case-insensitive, trimmed) ∈ {thankachen, kuriakose, thankamma, pathrose} → portrait; anything else (incl. unknown future bots) → initials medallion. Exports `AVATAR_PALETTES`, `paletteIndex`, `initials` for tests. Root `<svg viewBox="0 0 64 64" class="avatar" aria-hidden="true">`, `data-portrait` set only for the four portraits. No `<clipPath>` ids — inline `clip-path: circle(48% at 50% 50%)` style on the portrait layer group. Every avatar closes with the zari rim circle.
- `MatchEndProps` gains `seats?: SeatInfo[] | null` (optional, default absent → no strip → `tests/endgame.test.tsx` direct renders unmodified).

- [ ] **Step 1: Write the failing tests**

Create `packages/web/tests/avatar.test.tsx`:

```tsx
import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { Avatar, AVATAR_PALETTES, initials, paletteIndex } from '../src/components/Avatar';

const BOTS = ['Thankachen', 'Kuriakose', 'Thankamma', 'Pathrose'] as const;

describe('Avatar', () => {
  it.each(BOTS)('%s renders its named portrait (case-insensitive), decorative, with the zari rim', (name) => {
    const { container } = render(<Avatar handle={name.toUpperCase()} isBot size={36} />);
    const svg = container.querySelector('svg.avatar')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('data-portrait')).toBe(name.toLowerCase());
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64');
    // zari rim closes every avatar
    const rim = svg.querySelector('circle[stroke="rgba(201,162,39,0.55)"]');
    expect(rim).not.toBeNull();
    // avatars repeat in the DOM: no id-based clipPath anywhere
    expect(svg.querySelector('clipPath')).toBeNull();
  });

  it('the four portraits are distinct trees', () => {
    const html = BOTS.map((b) => render(<Avatar handle={b} isBot />).container.innerHTML);
    expect(new Set(html).size).toBe(4);
  });

  it('an unknown bot handle falls back to the medallion (no crash, no portrait)', () => {
    const { container } = render(<Avatar handle="Chackochan" isBot />);
    expect(container.querySelector('svg[data-portrait]')).toBeNull();
    expect(container.querySelector('svg.avatar text')!.textContent).toBe('CH');
  });

  it('human medallion is deterministic: same handle, same palette, same initials', () => {
    const a = render(<Avatar handle="Ajish" />).container.innerHTML;
    const b = render(<Avatar handle="Ajish" />).container.innerHTML;
    expect(a).toBe(b);
    const [bg, fg] = AVATAR_PALETTES[paletteIndex('Ajish')]!;
    const { container } = render(<Avatar handle="Ajish" />);
    expect(container.querySelector(`circle[fill="${bg}"]`)).not.toBeNull();
    expect(container.querySelector('svg.avatar text')!.getAttribute('fill')).toBe(fg);
  });

  it('pins the hash formula: h = (h*31 + codepoint) | 0 over the handle, idx = |h| % 6', () => {
    const expected = (handle: string): number => {
      let h = 0;
      for (const ch of handle) h = (h * 31 + ch.codePointAt(0)!) | 0;
      return Math.abs(h) % 6;
    };
    for (const handle of ['Ajish', 'guest-AB12', 'Two Words', 'x1']) {
      expect(paletteIndex(handle)).toBe(expected(handle));
    }
  });

  it('initials: first char + first char of second word, else second char, uppercased', () => {
    expect(initials('Ajish')).toBe('AJ');
    expect(initials('Anu P')).toBe('AP');
    expect(initials('  bo  ')).toBe('BO');
    expect(initials('X')).toBe('X');
  });

  it('non-bot named Thankachen still gets a medallion — portraits are bot-only', () => {
    const { container } = render(<Avatar handle="Thankachen" />);
    expect(container.querySelector('svg[data-portrait]')).toBeNull();
  });
});
```

Append to `packages/web/tests/endgame.test.tsx` (a NEW describe; do not touch existing ones — their `toBe` exact-copy asserts are the tripwire and avatars land as siblings):

```tsx
describe('MatchEnd player strip (R5 avatars)', () => {
  it('renders one avatar per occupied seat as a SIBLING of the pinned copy', () => {
    const view = playingView({ winner: 0, phase: 'match_complete', scores: [6, 2], target: 6 });
    render(
      <MatchEnd
        view={view}
        seats={mkSeats()}
        sameSeats={true}
        showSavePrompt={false}
        onRematch={noop}
        onHome={noop}
        onSaveStats={noop}
        onDismissSave={noop}
      />,
    );
    const strip = screen.getByTestId('match-end').querySelector('.end-players')!;
    expect(strip.querySelectorAll('svg.avatar')).toHaveLength(4);
    // the pinned copy element contains NO avatar markup
    expect(screen.getByTestId('match-end-copy').querySelector('svg')).toBeNull();
    expect(screen.getByTestId('match-end-copy').textContent).toBe('First to 6: final score 6 : 2.');
  });

  it('no seats prop → no strip (direct renders stay minimal)', () => {
    const view = playingView({ winner: 0, phase: 'match_complete', scores: [6, 2], target: 6 });
    render(
      <MatchEnd view={view} sameSeats={true} showSavePrompt={false} onRematch={noop} onHome={noop} onSaveStats={noop} onDismissSave={noop} />,
    );
    expect(screen.getByTestId('match-end').querySelector('.end-players')).toBeNull();
  });
});
```

(The file currently imports only `mkSeats`, `mkView`, `stateMsg` from the fixtures and has NO `noop` helper — add `playingView` to the fixtures import and define a local `const noop = (): void => undefined;` at the top of the new describe; do not touch the existing describes or their `base` vi.fn() object.)

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/avatar.test.tsx tests/endgame.test.tsx`
Expected: FAIL — `Cannot find module '../src/components/Avatar'`; the new endgame describe fails on the missing `seats` prop/strip. Every pre-existing endgame test passes.

- [ ] **Step 3: Create `packages/web/src/components/Avatar.tsx`**

```tsx
import type { JSX } from 'preact';

/** Inline-SVG avatars — zero deps, zero raster (Global Constraints). Four
 *  kerala-flavored bot portraits (direction §5.1) + a deterministic initials
 *  medallion for every other handle (§5.2). Avatars are DECORATIVE:
 *  aria-hidden always; the adjacent name is the accessible label. NEVER
 *  place one inside an element whose exact textContent a test pins — always
 *  a sibling. No <clipPath> ids (avatars repeat in the DOM): the portrait
 *  layer clips with an inline CSS clip-path. Card faces may not use SVG
 *  <text>; medallions may — they never sit inside textContent-pinned nodes. */

export interface AvatarProps {
  handle: string;
  isBot?: boolean;
  /** Rendered box in px; callers pass the --avatar-* token values. */
  size?: number;
}

export const AVATAR_PALETTES: readonly [string, string][] = [
  ['#0e4a38', '#ffdf9e'],
  ['#5d1f1a', '#f6e7d7'],
  ['#99441f', '#fbeede'],
  ['#14555c', '#e4f2ef'],
  ['#4a3a10', '#ffe9b3'],
  ['#31255a', '#e9e2fa'],
]; // all pairs >= 4.5:1

/** h = (h*31 + codepoint) | 0 over the handle; idx = |h| % 6 (direction §5.2). */
export function paletteIndex(handle: string): number {
  let h = 0;
  for (const ch of handle) h = (h * 31 + ch.codePointAt(0)!) | 0;
  return Math.abs(h) % AVATAR_PALETTES.length;
}

/** Uppercase first char + first char of the second word (else second char). */
export function initials(handle: string): string {
  const words = handle.trim().split(/\s+/);
  const a = words[0]?.[0] ?? '?';
  const b = words.length > 1 ? (words[1]?.[0] ?? '') : (words[0]?.[1] ?? '');
  return (a + b).toUpperCase();
}

const CLIP = 'clip-path: circle(48% at 50% 50%)';

/** Thankachen — the senior: green ground, cream jubba + thorthu, bald crown,
 *  thick black horseshoe mustache. */
function Thankachen(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#0e4a38" />
      <g style={CLIP}>
        <rect x="28" y="40" width="8" height="10" fill="#a96a3f" />
        <path d="M6 64 L9 53 Q20 48 32 48 Q44 48 55 53 L58 64 Z" fill="#f2ecdc" />
        <path d="M26 49 L32 57 L38 49" fill="none" stroke="#c9a227" stroke-width="2" />
        <path d="M10 48 L24 64 L16 64 L5 53 Z" fill="#e9dcbc" />
        <path d="M10.5 50 L22.5 63.5" stroke="#c9a227" stroke-width="1" />
        <path d="M13 48.5 L25 62" stroke="#c9a227" stroke-width="1" />
        <circle cx="18.5" cy="30" r="2.5" fill="#b5764a" />
        <circle cx="45.5" cy="30" r="2.5" fill="#b5764a" />
        <ellipse cx="32" cy="29" rx="13.5" ry="14.5" fill="#b5764a" />
        <path d="M18.5 25 Q17.5 31 19.5 35" fill="none" stroke="#8f867b" stroke-width="3" stroke-linecap="round" />
        <path d="M45.5 25 Q46.5 31 44.5 35" fill="none" stroke="#8f867b" stroke-width="3" stroke-linecap="round" />
        <rect x="23.5" y="23.5" width="5" height="2" rx="1" fill="#3a2a1c" />
        <rect x="35.5" y="23.5" width="5" height="2" rx="1" fill="#3a2a1c" />
        <circle cx="26.5" cy="27.5" r="1.6" fill="#201409" />
        <circle cx="37.5" cy="27.5" r="1.6" fill="#201409" />
        <path d="M32 28 L28.8 34 L35.2 34 Z" fill="#a96a3f" />
        <path d="M25 42 L25 37 Q32 40.5 39 37 L39 42" fill="none" stroke="#241708" stroke-width="4" stroke-linecap="round" />
      </g>
    </g>
  );
}

/** Kuriakose — the achayan: maroon ground, white shirt + gold cross, long
 *  lean face, slicked-back salt-streaked hair, gold round spectacles, pencil
 *  mustache. */
function Kuriakose(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#5d1f1a" />
      <g style={CLIP}>
        <rect x="29" y="40" width="6" height="10" fill="#b57f55" />
        <path d="M7 64 L10 53 Q21 48 32 48 Q43 48 54 53 L57 64 Z" fill="#f6f3ea" />
        <path d="M27 48 L32 56 L37 48" fill="none" stroke="#d8d2c4" stroke-width="1.2" />
        <path d="M27 49 Q32 54 37 49" fill="none" stroke="#d9a62e" stroke-width="0.8" />
        <path d="M31 52 h2 v2 h2 v2 h-2 v3 h-2 v-3 h-2 v-2 h2 z" fill="#d9a62e" />
        <circle cx="20" cy="30" r="2.2" fill="#c98f63" />
        <circle cx="44" cy="30" r="2.2" fill="#c98f63" />
        <ellipse cx="32" cy="29" rx="11.5" ry="15" fill="#c98f63" />
        <path d="M21 26 Q21 12 32 12 Q43 12 43 26 Q43 17.5 32 16 Q21 17.5 21 26 Z" fill="#4a423a" />
        <rect x="20.6" y="25" width="1.6" height="6" fill="#4a423a" />
        <rect x="41.8" y="25" width="1.6" height="6" fill="#4a423a" />
        <path d="M27 13.6 L27 16.4" stroke="#9a9186" stroke-width="1" />
        <path d="M32 12.8 L32 15.8" stroke="#9a9186" stroke-width="1" />
        <path d="M37 13.6 L37 16.4" stroke="#9a9186" stroke-width="1" />
        <circle cx="26" cy="28" r="5" fill="none" stroke="#d9a62e" stroke-width="1.2" />
        <circle cx="38" cy="28" r="5" fill="none" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M31 28 L33 28" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M21 28 L20 27.2" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M43 28 L44 27.2" stroke="#d9a62e" stroke-width="1.2" />
        <circle cx="26" cy="28" r="1.4" fill="#241708" />
        <circle cx="38" cy="28" r="1.4" fill="#241708" />
        <path d="M32 29 L30.8 33.5 L33.2 33.5 Z" fill="#b57f55" />
        <rect x="27" y="35.8" width="10" height="1.4" rx="0.7" fill="#2a1c12" />
        <path d="M28.5 39.5 Q33 41.5 36.5 39" fill="none" stroke="#7a4a2a" stroke-width="1" />
      </g>
    </g>
  );
}

/** Thankamma — the matriarch: terracotta ground, kasavu sari drape, low side
 *  bun with jasmine, gold earrings + nose stud, pottu, warm smile. */
function Thankamma(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#99441f" />
      <g style={CLIP}>
        <rect x="28.5" y="40" width="7" height="10" fill="#96552f" />
        <path d="M7 64 L10 54 Q20 49 32 49 Q44 49 54 54 L57 64 Z" fill="#7a2f16" />
        <path d="M12 54 L44 64 L54 64 L18 49 Z" fill="#f2ecdc" stroke="#c9a227" stroke-width="1.5" />
        <circle cx="19.5" cy="30" r="2.2" fill="#a9663f" />
        <circle cx="44.5" cy="30" r="2.2" fill="#a9663f" />
        <ellipse cx="32" cy="29" rx="13" ry="13.5" fill="#a9663f" />
        <path d="M18.5 28 Q19 14.5 32 14 Q45 14.5 45.5 28 Q42 19 32 18.5 Q22 19 18.5 28 Z" fill="#6e655a" />
        <path d="M32 14 L32 18.5" stroke="#4c463e" stroke-width="0.8" />
        <circle cx="46" cy="20" r="5.5" fill="#6e655a" />
        <circle cx="43" cy="24" r="1.3" fill="#f7f4ec" />
        <circle cx="46" cy="25.5" r="1.3" fill="#f7f4ec" />
        <circle cx="49" cy="24" r="1.3" fill="#f7f4ec" />
        <circle cx="19.5" cy="33" r="1.8" fill="#d9a62e" />
        <circle cx="44.5" cy="33" r="1.8" fill="#d9a62e" />
        <path d="M23.5 24.5 Q26.5 23 29.5 24.5" fill="none" stroke="#4a3527" stroke-width="1.2" />
        <path d="M34.5 24.5 Q37.5 23 40.5 24.5" fill="none" stroke="#4a3527" stroke-width="1.2" />
        <circle cx="26.5" cy="27.5" r="1.5" fill="#26160c" />
        <circle cx="37.5" cy="27.5" r="1.5" fill="#26160c" />
        <path d="M32 29 L30.9 33 L33.1 33 Z" fill="#96552f" />
        <circle cx="34" cy="31" r="0.9" fill="#d9a62e" />
        <circle cx="32" cy="21" r="1.2" fill="#7a1f12" />
        <path d="M28 36 q4 3 8 0" fill="none" stroke="#5e3018" stroke-width="1.2" />
      </g>
    </g>
  );
}

/** Pathrose — the young one: teal ground, kaili-check shirt, square jaw,
 *  curly black hair, full short beard, one raised brow. */
function Pathrose(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#14555c" />
      <g style={CLIP}>
        <rect x="28.5" y="38" width="7" height="12" fill="#7a4a2e" />
        <path d="M7 64 L10 53 Q21 48 32 48 Q43 48 54 53 L57 64 Z" fill="#2e6b74" />
        <g stroke="rgba(246,241,227,0.35)" stroke-width="0.8">
          <path d="M16 50 L16 64" /><path d="M24 49 L24 64" /><path d="M40 49 L40 64" /><path d="M48 50 L48 64" />
          <path d="M8 53 L56 53" /><path d="M8 57 L56 57" /><path d="M8 61 L56 61" />
        </g>
        <rect x="21" y="17" width="22" height="25" rx="8" fill="#8d5a3b" />
        <path d="M21 28 Q21 44 32 44 Q43 44 43 28 L43 33 Q43 40 32 40.5 Q21 40 21 33 Z" fill="#1c140d" />
        <path d="M26.5 34.5 Q32 37.5 37.5 34.5 L37.5 36.2 Q32 39 26.5 36.2 Z" fill="#1c140d" />
        <path d="M30 37.4 h4" stroke="#5a3a28" stroke-width="1" />
        <path d="M18 28 Q16.5 20 21 19.5 Q20 14 25 14.5 Q25.5 10.5 30 12 Q33 9.5 36 12 Q40.5 10.5 41 15 Q45.5 15 44.5 20 Q47.5 21 46 28 L43 28 Q43 22 42 20 Q37 16 32 16 Q27 16 22 20 Q21 22 21 28 Z" fill="#1c140d" />
        <rect x="23.5" y="22.5" width="5.5" height="2" rx="1" fill="#1c140d" transform="rotate(-8 26.2 23.5)" />
        <rect x="35" y="22.8" width="5.5" height="2" rx="1" fill="#1c140d" />
        <circle cx="26.5" cy="26" r="1.6" fill="#17100a" />
        <circle cx="37.5" cy="26" r="1.6" fill="#17100a" />
        <path d="M32 27 L30.8 32 L33.2 32 Z" fill="#7a4a2e" />
      </g>
    </g>
  );
}

const PORTRAITS: Record<string, () => JSX.Element> = {
  thankachen: Thankachen,
  kuriakose: Kuriakose,
  thankamma: Thankamma,
  pathrose: Pathrose,
};

function Medallion({ handle }: { handle: string }): JSX.Element {
  const [bg, fg] = AVATAR_PALETTES[paletteIndex(handle)]!;
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill={bg} />
      <text
        x="32"
        y="32"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="system-ui, -apple-system, 'Segoe UI', sans-serif"
        font-weight="800"
        font-size="24"
        fill={fg}
      >
        {initials(handle)}
      </text>
    </g>
  );
}

export function Avatar({ handle, isBot = false, size = 36 }: AvatarProps) {
  const key = handle.trim().toLowerCase();
  const Portrait = isBot ? PORTRAITS[key] : undefined;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      class="avatar"
      aria-hidden="true"
      data-portrait={Portrait !== undefined ? key : undefined}
    >
      {Portrait !== undefined ? <Portrait /> : <Medallion handle={handle} />}
      <circle cx="32" cy="32" r="30.5" fill="none" stroke="rgba(201,162,39,0.55)" stroke-width="1.5" />
    </svg>
  );
}
```

- [ ] **Step 4: MatchEnd strip**

In `packages/web/src/components/MatchEnd.tsx`:

(a) add imports:

```tsx
import type { SeatInfo } from '../protocol';
import { Avatar } from './Avatar';
```

(b) add to `MatchEndProps`:

```tsx
  /** Optional: renders the 48px avatar strip. Absent in direct test renders. */
  seats?: SeatInfo[] | null;
```

(c) destructure `seats` in the function signature, and directly AFTER the `<p data-testid="match-end-copy">…</p>` element (sibling — never inside), add:

```tsx
      {seats != null && (
        <div class="end-players">
          {seats
            .filter((s) => s.occupied)
            .map((s) => (
              <div class="end-player" key={s.seat}>
                <Avatar handle={s.handle} isBot={s.isBot} size={48} />
                <span class="end-name">{s.seat === view.seat ? 'You' : s.handle}</span>
              </div>
            ))}
        </div>
      )}
```

(d) In `packages/web/src/screens/Table.tsx`, add `seats={seats}` to the `<MatchEnd …/>` call site in TableView.

(e) `packages/web/src/styles.css` — add near the `.save-stats` rule:

```css
.end-players { display: flex; gap: 16px; justify-content: center; flex-wrap: wrap; }
.end-player { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: var(--fs-xs); color: var(--text-mid); max-width: 72px; }
.end-player .end-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 72px; }
.avatar { display: block; border-radius: 50%; }
```

- [ ] **Step 5: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/avatar.test.tsx tests/endgame.test.tsx`
Expected: PASS — including every pre-existing endgame exact-copy `toBe` (the strip is a sibling; direct renders without `seats` have no strip).
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/Avatar.tsx packages/web/tests/avatar.test.tsx packages/web/src/components/MatchEnd.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/endgame.test.tsx
git commit -m "feat(web): four kerala bot portraits + deterministic initials medallions, MatchEnd player strip"
```

---

### Task 4: Full-width felt, on-felt nameplates, bottom player bar (R2)

**Files:**
- Modify: `packages/web/src/components/SeatBadge.tsx` (plate anatomy; export `EmoteSlot`)
- Create: `packages/web/src/components/PlayerBar.tsx`
- Modify: `packages/web/src/components/TrickArea.tsx` (accept `children` — the plates render INSIDE `.trick-area`)
- Modify: `packages/web/src/screens/Table.tsx` (TableView layout rewrite)
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/table-render.test.tsx` (seat-rotation block rewritten; player-bar tests added), `packages/web/tests/emotes.test.tsx` (open the popover first — consumer update per the testid law)

**Interfaces:**
- Dead classes removed (test-surface grep: NO test or e2e consumer): `.table-top`, `.table-mid`, `.table-side`, `.table-bottom`, `.table-info`, `.table-tools`. `tests/table-render.test.tsx`'s seat-rotation block is their only consumer and is rewritten in this task against the plate anchors (the rotation LOGIC — self bottom, partner top, self+1 left, self+3 right — is re-asserted).
- Kept verbatim (no information regression, R2): `.seat-badge` (+`.turn`), `seat-N` + `data-seat` (consumers: table-render, e2e bot-game:17, reconnect:121/125, resign:28), chip strings `open seat / BOT / BOT (left) / BOT (away) / away`, `N cards` (table-render:58, bot-game:18), `emote-slot-N` (emotes:165–170), `turn-timer` (+`data-low`), `sound-toggle` (sound:190/194, history-panel:104), `leave-game`/`leave-confirm`/`leave-confirm-yes` (leave, resign.spec), `emote-picker`/`emote-{kind}`, `bid-cell`/`points-cell`/`score-cell` exact text, `.status-strip`, `trump-box` family, `must-play-trump`.
- NEW testid: `emote-toggle` (opens the existing EmotePicker as a popover). Consumers updated in this task: `tests/emotes.test.tsx` (two tests open the popover first). No e2e file sends emotes (verified in test-surface §6).
- The trump-caller marker: the dormant `.trump-caller` CSS is finally WIRED — set on the plate/bar whose seat is `view.highBid.seat` once `view.trumpSet` (pseudo-content ' ✦'; invisible to textContent asserts).
- Trick counts: the player bar renders `Tricks {view.trickCounts[teamOf(self)]}` — the first consumer of `view.trickCounts`.

- [ ] **Step 1: Write the failing tests**

In `packages/web/tests/table-render.test.tsx`, REPLACE the entire `describe('seat rotation — self always bottom, partner top, next seat left', …)` block with:

```tsx
describe('seat rotation — self in the player bar, partner top plate, next seat left plate', () => {
  it.each([0, 1, 2, 3] as const)('own seat %i', (self) => {
    const { container } = renderTable({ view: mkView({ seat: self }), seats: mkSeats() });
    const at = (sel: string): string => container.querySelector(sel)!.getAttribute('data-seat')!;
    expect(at('.player-bar.seat-badge')).toBe(String(self)); // self: bottom player bar
    expect(at('.seat-badge.plate-left')).toBe(String((self + 1) % 4)); // left
    expect(at('.seat-badge.plate-top')).toBe(String((self + 2) % 4)); // partner
    expect(at('.seat-badge.plate-right')).toBe(String((self + 3) % 4)); // right
    // plates are overlaid ON the felt (poker pattern) — inside .trick-area
    expect(container.querySelector('.trick-area .seat-badge.plate-top')).not.toBeNull();
    expect(container.querySelectorAll('.seat-badge')).toHaveLength(4);
  });
});

describe('player bar (chess.com analog)', () => {
  it('carries avatar, You, team trick count, timer, emote/sound/leave tools', () => {
    renderTable({
      view: playingView({ trickCounts: [3, 2] }),
      seats: mkSeats(),
      turnAnchor: { seat: 0, at: 1000 },
    }, { now: () => 11_000 });
    const bar = screen.getByTestId('seat-0');
    expect(bar.classList.contains('player-bar')).toBe(true);
    expect(bar.querySelector('svg.avatar')).not.toBeNull();
    expect(bar.textContent).toContain('You');
    expect(bar.textContent).toContain('Tricks 3'); // view.trickCounts[teamOf(0)] — first consumer
    expect(bar.querySelector('[data-testid="turn-timer"]')!.textContent).toBe('35s');
    expect(bar.querySelector('[data-testid="emote-toggle"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="sound-toggle"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="leave-game"]')).not.toBeNull();
  });

  it('turn state is never color-only: the on-turn badge carries sr-only text', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats() });
    const plate = container.querySelector('.seat-badge.turn')!;
    expect(plate.getAttribute('data-seat')).toBe('2');
    expect(plate.querySelector('.sr-only')!.textContent).toContain('on turn');
  });

  it('wires the dormant trump-caller class from view.highBid once trump is set', () => {
    const { container } = renderTable({ view: playingView({ highBid: { seat: 1, value: 16 } }), seats: mkSeats() });
    const caller = container.querySelector('.seat-badge.trump-caller')!;
    expect(caller.getAttribute('data-seat')).toBe('1');
    expect(container.querySelectorAll('.seat-badge.trump-caller')).toHaveLength(1);
  });

  it('no trump-caller marker before trump is set (bidding may still move)', () => {
    const { container } = renderTable({ view: playingView({ trumpSet: false }), seats: mkSeats() });
    expect(container.querySelector('.seat-badge.trump-caller')).toBeNull();
  });

  it('opponent plates carry avatars and keep the away-family chips + card counts', () => {
    const seats = mkSeats([{ seat: 2, isBot: false, botControlled: true, resigned: true }]);
    renderTable({ view: playingView(), seats });
    const plate = screen.getByTestId('seat-2');
    expect(plate.querySelector('svg.avatar')).not.toBeNull();
    expect(plate.textContent).toContain('BOT (left)');
    expect(plate.textContent).toContain('8 cards');
  });
});
```

In `packages/web/tests/emotes.test.tsx` (consumer update for the new `emote-toggle` popover — called out per the testid law):

(a) in `'tapping a picker button sends the exact ClientMsg JSON'`, before `act(() => screen.getByTestId('emote-clap').click());` insert:

```tsx
    act(() => screen.getByTestId('emote-toggle').click()); // the picker is a popover now
```

(b) in `'emote taps while disconnected are dropped, never queued'`, insert the same line before the `const before = sock.sent.length;` line.

(The `EmotePicker` direct-render describe and the reducer describe are untouched — the component itself is unchanged.)

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/table-render.test.tsx tests/emotes.test.tsx`
Expected: FAIL — no `.player-bar`, no `.plate-*`, no `emote-toggle`. Pre-existing tests in other files still pass.

- [ ] **Step 3: SeatBadge → plate; extract EmoteSlot**

Replace `packages/web/src/components/SeatBadge.tsx` in full:

```tsx
import { useEffect } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import type { TablePos } from '../seats';
import { Avatar } from './Avatar';
import { EMOTE_GLYPH } from './EmotePicker';

/** How long an emote bubble stays visible before auto-clearing. */
export const EMOTE_MS = 2_500;

export interface EmoteSlotProps {
  seat: number;
  /** Accessible name of the reacting player ('You' for self). */
  name: string;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

/** The reserved emote bubble — absolutely positioned by CSS so appearing and
 *  clearing never reflows the felt. Shared by plates and the player bar so
 *  EMOTE_MS has a single home. */
export function EmoteSlot({ seat, name, emote, onEmoteDone }: EmoteSlotProps) {
  useEffect(() => {
    if (emote === null) return;
    const id = setTimeout(() => onEmoteDone(emote.id), EMOTE_MS);
    return () => clearTimeout(id);
  }, [emote?.id]);
  return (
    <span
      class="emote-slot"
      data-testid={`emote-slot-${seat}`}
      role={emote !== null ? 'img' : undefined}
      aria-label={emote !== null ? `${name} reacts: ${emote.kind}` : undefined}
    >
      {emote !== null ? EMOTE_GLYPH[emote.kind] : null}
    </span>
  );
}

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
  /** On-felt placement ('top' | 'left' | 'right'); self renders in PlayerBar
   *  instead, so 'bottom' never reaches here. */
  plate: Exclude<TablePos, 'bottom'>;
  /** True for the seat that set the trump (view.highBid.seat once trumpSet) —
   *  wires the previously dormant .trump-caller CSS marker. */
  isCaller: boolean;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

/** An avatar nameplate overlaid ON the felt (R2, poker-app pattern). Keeps
 *  the .seat-badge class, seat-N/data-seat testids, and the exact chip
 *  strings — all load-bearing (table-render + reconnect/resign e2e). Status
 *  is never color-only: away-family seats get the chip TEXT + dimmed avatar
 *  + dashed border; the turn ring is doubled by sr-only text. */
export function SeatBadge({ info, cards, isTurn, isSelf, plate, isCaller, emote, onEmoteDone }: SeatBadgeProps) {
  const chip = !info.occupied
    ? 'open seat'
    : info.isBot
      ? 'BOT'
      : info.botControlled
        ? info.resigned === true
          ? 'BOT (left)'
          : 'BOT (away)'
        : !info.connected
          ? 'away'
          : null;
  const off = info.occupied && !info.isBot && (info.botControlled || !info.connected);
  const name = isSelf ? 'You' : info.handle;
  return (
    <div
      class={`seat-badge plate plate-${plate}${isTurn ? ' turn' : ''}${isCaller ? ' trump-caller' : ''}${off ? ' off' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <Avatar handle={info.handle} isBot={info.isBot} size={36} />
      <div class="plate-id">
        <span class="seat-name" title={info.handle}>
          {name}
          {isTurn && <span class="sr-only"> — on turn</span>}
        </span>
        {chip !== null && <span class="seat-chip">{chip}</span>}
        {!isSelf && info.occupied && <span class="seat-count">{cards} cards</span>}
      </div>
      <EmoteSlot seat={info.seat} name={name} emote={emote} onEmoteDone={onEmoteDone} />
    </div>
  );
}
```

- [ ] **Step 4: Create `packages/web/src/components/PlayerBar.tsx`**

```tsx
import { teamOf, type Seat, type SeatView } from '@kerala28/engine';
import { useState } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import { Avatar } from './Avatar';
import { EmotePicker } from './EmotePicker';
import { EmoteSlot } from './SeatBadge';
import { TurnTimer } from './TurnTimer';

export interface PlayerBarProps {
  info: SeatInfo;
  view: SeatView;
  isTurn: boolean;
  isCaller: boolean;
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
  onSendEmote(kind: EmoteKind): boolean;
  turnAnchor: { seat: Seat; at: number } | null;
  now(): number;
  soundOn: boolean;
  onToggleSound(): void;
  /** Opens the leave confirm dialog (owned by TableView). */
  onLeaveTap(): void;
}

/** The bottom player bar (R2 — the chess.com player-bar analog): the self
 *  seat badge re-homed between felt and hand. Keeps .seat-badge +
 *  seat-{self}/data-seat (uniqueness preserved: self never renders a plate)
 *  and absorbs TurnTimer, sound-toggle, leave-game and the emote picker
 *  (now a popover behind emote-toggle). Turn ring is a static shadow —
 *  no-animated-box-shadow discipline. */
export function PlayerBar(props: PlayerBarProps) {
  const { info, view, isTurn, isCaller } = props;
  const [emoteOpen, setEmoteOpen] = useState(false);
  const tricks = view.trickCounts[teamOf(info.seat)];
  return (
    <div
      class={`seat-badge player-bar${isTurn ? ' turn' : ''}${isCaller ? ' trump-caller' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <Avatar handle={info.handle} isBot={info.isBot} size={40} />
      <div class="bar-id">
        <span class="seat-name">
          You
          {isTurn && <span class="sr-only"> — on turn</span>}
        </span>
        <span class="bar-chips">
          <span class="seat-chip">Team {teamOf(info.seat) + 1}</span>
          <span class="seat-count">Tricks {tricks}</span>
        </span>
      </div>
      <EmoteSlot seat={info.seat} name="You" emote={props.emote} onEmoteDone={props.onEmoteDone} />
      <div class="bar-tools">
        <TurnTimer anchor={props.turnAnchor} now={props.now} />
        <button
          class="tool-btn icon"
          data-testid="emote-toggle"
          aria-label="Reactions"
          aria-expanded={emoteOpen ? 'true' : 'false'}
          onClick={() => setEmoteOpen(!emoteOpen)}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8" />
            <path d="M9 10h.01M15 10h.01" />
          </svg>
        </button>
        <button
          class="tool-btn icon"
          data-testid="sound-toggle"
          aria-label={props.soundOn ? 'Sound on' : 'Sound off'}
          aria-pressed={props.soundOn ? 'true' : 'false'}
          onClick={props.onToggleSound}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4z" />
            {props.soundOn ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" /> : <path d="M16 9l5 6M21 9l-5 6" />}
          </svg>
        </button>
        {view.winner === null && (
          <button class="tool-btn icon" data-testid="leave-game" aria-label="Leave game" onClick={props.onLeaveTap}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        )}
      </div>
      {emoteOpen && (
        <div class="emote-popover">
          <EmotePicker onEmote={props.onSendEmote} />
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 5: TrickArea accepts children (the plates render inside the felt)**

In `packages/web/src/components/TrickArea.tsx`:

(a) add to the preact import line: `import type { ComponentChildren } from 'preact';`

(b) add to `TrickAreaProps`:

```tsx
  /** On-felt overlays owned by the parent (seat nameplates). Rendered inside
   *  .trick-area; purely decorative for this component. */
  children?: ComponentChildren;
```

(c) destructure `children` in the function signature and render `{children}` as the LAST child inside the `.trick-area` div (after the `banner` block). No other change — the staging machine, cue effect, and render seam are untouched; `tests/trick-pacing.test.tsx` (which never passes children) stays green unmodified.

- [ ] **Step 6: TableView layout rewrite**

In `packages/web/src/screens/Table.tsx`:

(a) update imports: add `import { PlayerBar } from '../components/PlayerBar';` and `import { teamOf } from '@kerala28/engine';` is NOT needed here (PlayerBar owns it); remove the now-unused `TurnTimer` import if no other use remains (it moves into PlayerBar), remove the now-unused `EmotePicker` import too (the always-visible picker row leaves TableView — EmotePicker henceforth renders only inside PlayerBar), and remove `seatAt`'s `TablePos` usage changes as below.

(b) inside `TableView`, replace the `badge` closure with:

```tsx
  const callerSeat = view.trumpSet && view.highBid !== null ? view.highBid.seat : null;
  const plate = (pos: Exclude<TablePos, 'bottom'>) => {
    const seat = seatAt(self, pos);
    const info = seats?.find((s) => s.seat === seat) ?? null;
    if (info === null) return null;
    return (
      <SeatBadge
        info={info}
        cards={view.handCounts[seat]}
        isTurn={view.turn === seat && view.phase !== 'match_complete'}
        isSelf={seat === self}
        plate={pos}
        isCaller={callerSeat === seat}
        emote={emoteFor(seat)}
        onEmoteDone={props.onEmoteDone}
      />
    );
  };
  const selfInfo = seats?.find((s) => s.seat === self) ?? null;
```

(c) replace the seated-game `return` block (everything inside `<main class="screen table-screen table-grid">` before `<HistoryPanel …/>`) with:

```tsx
  return (
    <main class="screen table-screen table-grid">
      <div class="game-col">
        <div class="status-row">
          <TrumpBox view={view} justRevealed={state.cues.some((c) => c.event.type === 'trump_revealed')} />
          <StatusStrip view={view} seats={seats} />
        </div>
        <div class="felt-zone">
          <TrickArea
            self={self}
            trick={view.trick}
            cues={state.cues}
            seats={seats}
            leader={view.phase === 'playing' ? view.trickLeader : null}
            onCueDone={onCueDone}
          >
            {plate('top')}
            {plate('left')}
            {plate('right')}
          </TrickArea>
          {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
          {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
          {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
          {view.mustPlayTrump && (
            <p class="hint" data-testid="must-play-trump">
              You called — you must play a trump card.
            </p>
          )}
        </div>
        {selfInfo !== null && (
          <PlayerBar
            info={selfInfo}
            view={view}
            isTurn={view.turn === self && view.phase !== 'match_complete'}
            isCaller={callerSeat === self}
            emote={emoteFor(self)}
            onEmoteDone={props.onEmoteDone}
            onSendEmote={props.onSendEmote}
            turnAnchor={state.turnAnchor}
            now={now}
            soundOn={props.soundOn}
            onToggleSound={props.onToggleSound}
            onLeaveTap={() => {
              setLeaveError(null);
              setConfirmLeave(true);
            }}
          />
        )}
        <HandFan
          hand={view.hand}
          legal={state.legal}
          pending={state.pending !== null}
          myTrumpCard={view.myTrumpCard}
          onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
        />
      </div>
      <HistoryPanel hands={state.history.hands} currentTricks={state.history.tricks} view={view} seats={seats} />
```

(the Toasts/HandResult/MatchEnd/leave-confirm/overlay tail of the return is unchanged). Note what LEFT the flow entirely: `.table-top/.table-bottom` wrappers, the `.table-info` and `.table-tools` rows, the standalone `TurnTimer` line, and the always-visible `EmotePicker` row (now the PlayerBar popover) — this is the R1 height budget's proof shape.

- [ ] **Step 7: CSS — plates, player bar, status row; kill the dead layout blocks**

In `packages/web/src/styles.css`:

(a) DELETE the rules for `.table-top, .table-bottom`, `.table-mid`, `.table-side`, `.table-info`, `.table-info .status-strip`, `.table-tools` and the `.felt-zone > .table-mid` rule from Task 2. Keep `.tool-btn` (restyled below).

(b) replace the `.seat-badge` block region (from `.seat-badge {` through `.seat-badge.trump-caller .seat-name::after`) with:

```css
/* ===== on-felt nameplates (R2) — .seat-badge class + seat-N/data-seat kept:
   both are load-bearing (table-render, reconnect/resign e2e) ===== */
.seat-badge {
  background: var(--well); border: 1px solid rgba(246, 241, 227, 0.12);
  border-radius: var(--radius); box-shadow: var(--edge-hi-soft);
  font-size: var(--fs-sm); color: var(--text-hi);
  /* border-color only — the turn-glow box-shadow snaps instantly
     (no-animated-box-shadow discipline) */
  transition: border-color var(--dur-move) var(--ease-out);
}
.seat-badge.turn { border-color: var(--glow); box-shadow: var(--edge-hi-soft), var(--ring-turn); }
.seat-badge.trump-caller .seat-name::after { content: ' ✦'; color: var(--kasavu); }
.seat-badge.off { border-style: dashed; border-color: var(--chrome-line-strong); }
.seat-badge.off .avatar { opacity: 0.5; }
.seat-badge.plate { position: absolute; z-index: 2; display: flex; align-items: center; gap: 6px; padding: 4px 8px; }
.plate-top { top: 10px; left: 50%; transform: translateX(-50%); }
.plate-left { left: 10px; top: 26%; flex-direction: column; max-width: 96px; }
.plate-right { right: 10px; top: 26%; flex-direction: column; max-width: 96px; }
.plate-id { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; }
.plate-top .plate-id { align-items: flex-start; }
.seat-name {
  font-weight: var(--fw-med); max-width: 92px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.plate-top .seat-name { max-width: 140px; }
.seat-chip {
  background: rgba(246, 241, 227, 0.16); border-radius: var(--radius-pill); padding: 1px 8px;
  font-size: var(--fs-2xs); text-transform: uppercase; letter-spacing: var(--ls-caps);
}
.seat-count { color: var(--paper-dim); font-size: var(--fs-2xs); font-variant-numeric: tabular-nums; }
/* emote bubble — absolute, so appearing/clearing never reflows the felt */
.emote-slot {
  position: absolute; top: -30px; left: 50%; transform: translateX(-50%);
  min-height: 1.3rem; font-size: var(--fs-lg); line-height: 1;
}
.emote-slot[role='img'] {
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius); padding: 2px 6px;
}
.sr-only {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip-path: inset(50%); white-space: nowrap;
}
```

(c) add the status row + player bar blocks (after the `.status-strip` rules; also DELETE `border-top: 1px solid var(--kasavu-line);` from `.status-strip` and change its `background`/`box-shadow`/`border-radius` lines to `background: transparent; box-shadow: none;` — the row owns the surface now):

```css
/* ===== status row — one chrome bar: trump chip + the three pinned cells.
   Markup only WRAPS bid-cell/points-cell/score-cell — their exact
   textContent is pinned by table-render. ===== */
.status-row {
  display: flex; align-items: center; gap: 6px; flex-shrink: 0;
  min-height: var(--status-h); padding: 2px 8px;
  background: var(--chrome-2); border: 1px solid var(--chrome-line);
  border-radius: var(--radius);
}
.status-row .status-strip { flex: 1; font-size: var(--fs-xs); padding: 2px 4px; }
.status-row .trump-box {
  flex-direction: row; gap: 6px; min-width: 0; padding: 2px 6px;
  background: transparent; border: none; box-shadow: none;
}

/* ===== bottom player bar (R2) — self between felt and hand ===== */
.player-bar {
  display: flex; align-items: center; gap: 8px; position: relative;
  min-height: var(--bar-h); padding: 4px 10px; flex-shrink: 0;
  background: var(--chrome-2); border: 1px solid var(--chrome-line);
  border-radius: 12px; box-shadow: var(--elev-1);
}
.player-bar .seat-name { font-weight: var(--fw-bold); max-width: 30vw; }
.bar-id { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; }
.bar-chips { display: flex; gap: 6px; align-items: center; }
.bar-tools { display: flex; gap: 6px; align-items: center; margin-left: auto; }
.player-bar .turn-timer { min-width: 3.5ch; }
.player-bar .emote-slot { left: auto; right: 10px; top: -34px; transform: none; }
.tool-btn.icon {
  min-width: 44px; min-height: 44px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: var(--radius);
}
.emote-popover {
  position: absolute; right: 0; bottom: calc(100% + 8px); z-index: 7;
  background: var(--chrome-1); border: 1px solid var(--chrome-line-strong);
  border-radius: var(--radius-lg); padding: 6px; box-shadow: var(--elev-2);
}
```

(d) felt geometry + trick anchors (direction §4.2 — `.pos-*` NAMES untouched, trick-pacing pins names not coordinates). Replace `.trick-area`'s `height: 100%; min-height: 170px;` with `flex: 1; min-height: 250px;` and set `.felt-zone { min-height: 250px; }` (was 180). Replace the four `.trick-card.pos-*` rules with:

```css
.trick-card.pos-bottom { bottom: 14px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-top { top: 64px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-left { left: 16px; top: 56%; transform: translateY(-50%); }
.trick-card.pos-right { right: 16px; top: 56%; transform: translateY(-50%); }
```

(e) hand + regions pinned against shrink: add

```css
.hand-fan { flex-shrink: 0; min-height: var(--hand-h); }
.status-row, .player-bar { flex-shrink: 0; }
```

(the existing `.hand-fan` flex/overflow-x rule stays — internal x-scroll is the pinned behavior).

- [ ] **Step 8: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/table-render.test.tsx tests/emotes.test.tsx tests/sound.test.tsx tests/leave.test.tsx tests/history-panel.test.tsx tests/how-to-play.test.tsx tests/trick-pacing.test.tsx`
Expected: PASS —
- table-render: rotation block rewritten here; `'8 cards'`, chip strings, `.seat-badge.turn` count, `turn-timer` `'35s'` (now inside the bar), status-strip glyph scan and exact cell text all still hold. NOTE: `trick-pacing.test.tsx` must show **zero diff** (`git diff --stat -- packages/web/tests/trick-pacing.test.tsx`).
- sound: `sound-toggle` keeps its testid + `aria-pressed` flip (icon form is attribute-compatible).
- leave: `leave-game`/`leave-confirm`/`leave-confirm-yes` untouched; the dialog copy is untouched.
- emotes: the two popover-opening edits from Step 1; `emote-slot-2`/`emote-slot-1` still resolve (plates), `emote-slot-0` now lives in the bar.
- how-to-play: drives TableView with all testids preserved; the tutorial stage stays unstretched.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.
Run: `pnpm -F @kerala28/web e2e e2e/mobile.spec.ts && pnpm -F @kerala28/web e2e e2e/bot-game.spec.ts e2e/resign.spec.ts --project=desktop`
Expected: PASS — mobile no-cutoff still green (the budget now matches direction §3.2: status 48 + felt flex + bar 56 + hand 94); bot-game/resign read `seat-N` text (`BOT`, `BOT (left)`) off the plates. Kill any stale `vite preview` first.

- [ ] **Step 9: Commit**

```bash
git add packages/web/src/components/SeatBadge.tsx packages/web/src/components/PlayerBar.tsx packages/web/src/components/TrickArea.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/table-render.test.tsx packages/web/tests/emotes.test.tsx
git commit -m "feat(web): full-width felt with on-felt avatar nameplates and the bottom player bar"
```

---

### Task 5: Card faces + felt art (R5)

**Files:**
- Modify: `packages/web/src/components/Card.tsx` (center art SVG, court frame, label span)
- Modify: `packages/web/src/styles.css` (card size model, corner indices, felt recipe + center ring, desktop retune)
- Test: `packages/web/tests/card-visual.test.tsx` (additive tests; the `textContent` tripwire assertions stay and must keep passing)

**Interfaces (the binding compatibility contract, direction §6.2):**
- `el.textContent` of a card face stays EXACTLY `cardLabel(card)` (e.g. `'10♥'`): all new center art is one `aria-hidden` inline `<svg class="card-art">` containing **paths/circles only — SVG `<text>` is forbidden on card faces**; the court frame is an empty `<span class="court-frame">`.
- `data-rank`/`data-suit`, aria `Play X` / `Choose X`, `<button>` vs `<span>`, and the classes `.card`, `.card-face`, `.dimmed`, `.card-back` all keep their names (e2e helpers.ts:38/45, mobile tap-audit exclusion, bot-game:19, table-render:57/94–124, interactions:76, how-to-play:27 depend on them).
- **One deviation from the direction's letter, called out for the verifier:** the visible label is wrapped in `<span class="card-label">` (was a bare text node) so it can be z-indexed above the absolutely-positioned art. `textContent`, `getByText`, `getByLabelText` and every pinned assertion are unaffected — a wrapper span does not change `textContent` — and Step 1 adds an explicit tripwire test for it.
- Center treatment (stated simplification, per direction §6.4): full per-rank pip counts are REJECTED (illegible at 58px; pip text nodes would break the textContent law). Numbers + A get one large suit watermark (`currentColor`, opacity 0.14; A at 72% width, others 60%); courts get watermark at 0.12 + inner zari frame + one small motif (J blade chevron, Q jasmine rosette, K three-point crown). Two-reds by construction: `currentColor` inherits `.card.red { color: var(--card-red) }` on the cream face.

- [ ] **Step 1: Write the failing tests**

Append to `packages/web/tests/card-visual.test.tsx` (reuse its existing imports; add `Card` import if the file renders via a helper):

```tsx
describe('R5 center art — richer faces that never break the text law', () => {
  it('adds an aria-hidden svg watermark with NO svg text; textContent stays exactly the label', () => {
    const { container } = render(<Card card="10H" />);
    const el = container.querySelector('.card-face')!;
    expect(el.textContent).toBe('10♥'); // the tripwire — unchanged
    const art = el.querySelector('svg.card-art')!;
    expect(art.getAttribute('aria-hidden')).toBe('true');
    expect(art.querySelector('text')).toBeNull();
    // the label is wrapped (z-order), not altered
    expect(el.querySelector('.card-label')!.textContent).toBe('10♥');
  });

  it('courts carry the inner zari frame + a motif; numbers carry neither', () => {
    const { container: k } = render(<Card card="KS" />);
    expect(k.querySelector('.card-face.court')).not.toBeNull();
    expect(k.querySelector('.court-frame')).not.toBeNull();
    expect(k.querySelector('.card-art .motif')).not.toBeNull();
    expect(k.querySelector('.court-frame')!.textContent).toBe(''); // empty — no text leak
    const { container: n } = render(<Card card="9D" />);
    expect(n.querySelector('.court-frame')).toBeNull();
    expect(n.querySelector('.card-art .motif')).toBeNull();
    expect(n.querySelector('.card-art .watermark')).not.toBeNull();
  });

  it('interactive form keeps button-ness, aria label, and data attributes', () => {
    const { container } = render(<Card card="JS" onTap={() => undefined} />);
    const el = container.querySelector('.card-face')!;
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('aria-label')).toBe('Play J♠');
    expect(el.getAttribute('data-rank')).toBe('J');
    expect(el.getAttribute('data-suit')).toBe('♠');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/card-visual.test.tsx`
Expected: FAIL on `svg.card-art` / `.card-label` / `.court-frame`; every pre-existing assertion in the file passes.

- [ ] **Step 3: Implement Card.tsx**

Replace `packages/web/src/components/Card.tsx` in full:

```tsx
import { rankOf, suitOf, type CardId, type Rank, type Suit } from '@kerala28/engine';
import type { JSX } from 'preact';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';

/** Suit paths on a 24×24 grid (direction §6.4, verbatim). Club is circles +
 *  stem. All center art is aria-hidden and PATH/CIRCLE only — SVG <text> is
 *  forbidden on card faces (it would leak into textContent, which
 *  card-visual pins byte-exact). */
const SUIT_PATH: Record<Exclude<Suit, 'C'>, string> = {
  H: 'M12 21C5 14 2 10.5 2 7a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 3.5-3 7-10 14z',
  D: 'M12 1l8 11-8 11-8-11z',
  S: 'M12 2C7 8 3 10.5 3 14a5 5 0 0 0 8 4c-.3 1.8-1 3-2.5 4h7c-1.5-1-2.2-2.2-2.5-4a5 5 0 0 0 8-4c0-3.5-4-6-9-12z',
};

function SuitShape({ suit, cls }: { suit: Suit; cls: string }): JSX.Element {
  if (suit === 'C') {
    return (
      <g class={cls} fill="currentColor">
        <circle cx="12" cy="7" r="4" />
        <circle cx="7" cy="14" r="4" />
        <circle cx="17" cy="14" r="4" />
        <path d="M10.5 16c0 2-.8 3.5-2 5h7c-1.2-1.5-2-3-2-5z" />
      </g>
    );
  }
  return <path class={cls} fill="currentColor" d={SUIT_PATH[suit]} />;
}

/** Court motifs, small, full opacity, above center: J a diagonal blade
 *  chevron, Q a five-petal jasmine rosette, K a three-point crown. */
function Motif({ rank }: { rank: Rank }): JSX.Element | null {
  if (rank === 'J') return <path class="motif" fill="currentColor" d="M6 15 L12 6 L18 15 L15 15 L12 10.5 L9 15 Z" />;
  if (rank === 'Q') {
    return (
      <g class="motif" fill="currentColor">
        <circle cx="12" cy="6.5" r="2.4" />
        <circle cx="6.8" cy="10.3" r="2.4" />
        <circle cx="17.2" cy="10.3" r="2.4" />
        <circle cx="8.8" cy="16.2" r="2.4" />
        <circle cx="15.2" cy="16.2" r="2.4" />
        <circle cx="12" cy="11.5" r="2" />
      </g>
    );
  }
  if (rank === 'K') return <path class="motif" fill="currentColor" d="M5 16 L5 9 L9 12 L12 6 L15 12 L19 9 L19 16 Z" />;
  return null;
}

/** Center art: numbers + A get the large suit watermark; courts get the
 *  dimmer watermark plus a motif (the zari frame is a CSS sibling). */
function CardArt({ card }: { card: CardId }): JSX.Element {
  const rank = rankOf(card);
  const suit = suitOf(card);
  const court = rank === 'J' || rank === 'Q' || rank === 'K';
  return (
    <svg class="card-art" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <SuitShape suit={suit} cls="watermark" />
      {court && <Motif rank={rank} />}
    </svg>
  );
}

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. data-rank /
 *  data-suit feed the CSS corner indices. The visible label is wrapped in
 *  .card-label purely for z-order above the watermark — textContent is
 *  byte-identical to cardLabel(card) (card-visual pins it). */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const rank = rankOf(card);
  const court = rank === 'J' || rank === 'Q' || rank === 'K';
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${court ? ' court' : ''}${dimmed ? ' dimmed' : ''}`;
  const suit = SUIT_GLYPH[suitOf(card)];
  const inner = (
    <>
      <CardArt card={card} />
      {court && <span class="court-frame" aria-hidden="true" />}
      <span class="card-label">{cardLabel(card)}</span>
    </>
  );
  if (!onTap) {
    return (
      <span class={cls} data-rank={rank} data-suit={suit} aria-label={cardLabel(card)}>
        {inner}
      </span>
    );
  }
  return (
    <button class={cls} data-rank={rank} data-suit={suit} onClick={onTap} aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}>
      {inner}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
```

- [ ] **Step 4: CSS — size model, corner indices, felt recipe**

In `packages/web/src/styles.css`:

(a) `.card` — replace `width: 52px; height: 74px;` and `font-size: 1rem;` with:

```css
  width: var(--card-w); height: var(--card-h);
  font-size: calc(var(--card-w) * 0.31);
```

(b) replace the `.card-face::before, .card-face::after` block (direction §6.3):

```css
/* corner indices from data-rank/data-suit — pseudo content, invisible to getByText */
.card-face::before, .card-face::after {
  content: attr(data-rank) '\a' attr(data-suit);
  white-space: pre; position: absolute; line-height: 1.02;
  font-size: calc(var(--card-w) * 0.155); font-weight: var(--fw-black);
  letter-spacing: -0.02em; text-align: center;
}
.card-face::before { top: 4px; left: 5px; }
.card-face::after { bottom: 4px; right: 5px; transform: rotate(180deg); }
```

(c) add the center-art rules directly after:

```css
/* R5 center art: watermark behind, label above; courts add the zari frame.
   currentColor gives two-reds by construction (.card.red = --card-red on cream). */
.card-art {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: 60%; pointer-events: none;
}
.card-face[data-rank='A'] .card-art { width: 72%; }
.card-art .watermark { opacity: 0.14; }
.card-face.court .card-art .watermark { opacity: 0.12; }
.card-art .motif { opacity: 1; transform: translateY(-4px) scale(0.5); transform-origin: 12px 12px; }
.court-frame {
  position: absolute; inset: 5px; pointer-events: none;
  border: 1.5px solid rgba(201, 162, 39, 0.5); border-radius: 3px;
}
.card-label { position: relative; z-index: 1; }
```

(d) `.card-back` — the kasavu data-URI is viewBox-based and scales untouched (`center / 100% 100%`); only delete its fixed dimensions if any were duplicated (none are — it inherits `.card`).

(e) felt recipe + inlaid center ring (direction §7.1, verbatim) — replace the `.trick-area { … }` rule (keep Task 4's `flex: 1; min-height: 250px;` inside it):

```css
/* ===== the felt — lamp pool, kasavu weave, rolled edge (R5) ===== */
.trick-area {
  position: relative; flex: 1; min-height: 250px;
  border-radius: var(--radius-lg);
  background:
    radial-gradient(90% 75% at 50% 42%, rgba(0, 0, 0, 0) 55%, rgba(4, 26, 19, 0.55) 100%), /* vignette */
    repeating-linear-gradient(48deg,  rgba(246, 241, 227, 0.016) 0 1px, transparent 1px 4px), /* weave warp */
    repeating-linear-gradient(-48deg, rgba(6, 42, 31, 0.05) 0 1px, transparent 1px 4px),      /* weave weft */
    radial-gradient(120% 100% at 50% 36%, var(--felt-hi) 0%, var(--felt) 52%, #083527 100%);  /* lamp pool */
  border: 1px solid var(--kasavu-line);
  box-shadow: inset 0 0 0 3px rgba(0, 0, 0, 0.18), inset 0 0 0 4px rgba(246, 241, 227, 0.13), /* kasavu hem */
              inset 0 2px 24px rgba(0, 0, 0, 0.28),                                            /* rolled edge */
              var(--elev-2);                                                    /* lifts felt off the chrome */
}
/* inlaid center ring — where tricks land */
.trick-area::before {
  content: ''; position: absolute; left: 50%; top: 50%; z-index: 0;
  width: min(58%, 240px); aspect-ratio: 1; transform: translate(-50%, -50%);
  border-radius: 50%; border: 1.5px solid rgba(201, 162, 39, 0.20);
  box-shadow: inset 0 0 0 1px rgba(4, 26, 19, 0.35), 0 0 0 1px rgba(4, 26, 19, 0.35);
  pointer-events: none;
}
```

(static gradients + static shadows only; no turbulence, no raster — painted once).

(f) desktop card retune — add a standalone media block near the end of the file:

```css
/* >=900px: bigger cards on the wider felt (direction §3.3) */
@media (min-width: 900px) {
  :root { --card-w: 66px; --card-h: 93px; --hand-h: 106px; }
}
```

- [ ] **Step 5: Run to pass, then the full suite**

Run: `pnpm -F @kerala28/web exec vitest run tests/card-visual.test.tsx tests/table-render.test.tsx tests/how-to-play.test.tsx tests/interactions.test.tsx tests/trick-pacing.test.tsx`
Expected: PASS — `.card-face` counts (table-render:57/103–124, how-to-play:27), `getByLabelText('Play J♥')` (interactions/emotes/sound), trick-pacing's `aria-label 'A♥'` and every class query all hold; `el.textContent` stays `'10♥'`.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.
Run: `pnpm -F @kerala28/web e2e e2e/mobile.spec.ts`
Expected: PASS — the fan still x-scrolls internally (9 × 58 + gaps > 375 inner width; the page never scrolls horizontally), tap audit still excludes `.card-face`, and the R1 vertical gate holds (`--hand-h: 94` = 82 card + 12 padding).

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/Card.tsx packages/web/src/styles.css packages/web/tests/card-visual.test.tsx
git commit -m "feat(web): richer card faces (watermarks, courts, true corner indices) and the lamp-pool felt"
```

---

### Task 6: Tabbed sidebar — Moves / Info (R3)

**Files:**
- Create: `packages/web/src/components/SidePanel.tsx`
- Delete: `packages/web/src/components/HistoryPanel.tsx`
- Modify: `packages/web/src/screens/Table.tsx` (swap the component; same grid position)
- Modify: `packages/web/src/styles.css` (panel chrome, tab strip, mini-cards, docked variant, desktop wide grid)
- Test: `packages/web/tests/history-panel.test.tsx` (rewritten — R3 replaces its subject), `packages/web/e2e/mobile.spec.ts` (tab-strip-in-viewport assertion)

**Interfaces:**
- The panel ROOT keeps `data-testid="history-panel"` (consumers: mobile.spec:31 probe + this test file) and keeps `history-hand-N`, `history-current`, `.history-trick`. Testids REMOVED: none. NEW testids: `panel-tab-moves`, `panel-tab-info`, `panel-toggle`, `info-code` (consumers: only the rewritten test file + mobile.spec addition — both in this task). The pre-game WaitingPanel `table-code` testid survives untouched; `info-code` is deliberately distinct.
- Tabs: `role="tablist"` (aria-label "Table panel") with two `role="tab"` buttons, `aria-selected`, `aria-controls`, roving tabindex, ArrowLeft/ArrowRight/Home/End with automatic activation; each `role="tabpanel"` has an id, `tabindex="0"`, and `hidden` when inactive. Selection = zari underline + aria-selected + weight — never color alone.
- Mini-cards become CREAM chips (`--paper` bg) so their glyphs use `--card-red` — the old dark-substrate `.mini-card.red { --card-red-lift }` rule is REPLACED (two-reds rule, correct substrate).
- Docked variant: same component, same DOM position (sibling of `.game-col` — in-flow below it on phones, the sticky grid column at ≥900px). Collapse is CSS-media-scoped so jsdom (which ignores media CSS) keeps finding panel content: at `(max-width: 899px) and (max-height: 759px)` the tabpanel body is `display: none` unless `data-expanded="1"`; at taller phones it defaults open capped at 160px internal scroll. The chevron `panel-toggle` (aria-expanded) is hidden at ≥900px width or ≥760px height.
- Info tab decision, for the verifier: spec R3 lists "rated/casual", but no protocol field exposes it client-side (SeatView/SeatInfo carry no rating flag; client-only round forbids adding one). The Info tab ships code / format ("First to N") / player list (20px avatars, team, status chips) / "How to play" link, and omits rated/casual with a `{/* rated/casual: no client-visible field; needs protocol work */}` comment.

- [ ] **Step 1: Rewrite the test file (failing first)**

Replace `packages/web/tests/history-panel.test.tsx` in full:

```tsx
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { SidePanel } from '../src/components/SidePanel';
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

const base = { code: 'ABC234', view: playingView(), seats: mkSeats() };

describe('SidePanel — Moves tab (default)', () => {
  it('keeps the history testids and copy: hand rows, trick rows, honesty line', () => {
    render(<SidePanel {...base} hands={[hand]} currentTricks={[]} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('since you joined');
    // the bidder avatar rides the hand row as a sibling of the pinned copy span
    expect(row.querySelector('svg.avatar')).not.toBeNull();
  });

  it('trick rows: index, four cream mini-cards, winner avatar with accessible name, points', () => {
    const { container } = render(<SidePanel {...base} hands={[]} currentTricks={[trick, trick2]} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // newest first
    expect(rows[1]!.textContent).toContain('+6');
    expect(rows[0]!.querySelectorAll('.mini-card')).toHaveLength(4);
    expect(rows[0]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by Thankamma');
    expect(rows[1]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by You');
  });

  it('empty state', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });
});

describe('SidePanel — tabs (aria pattern)', () => {
  it('tablist wiring: roles, aria-selected, aria-controls, roving tabindex', () => {
    render(<SidePanel {...base} hands={[hand]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    expect(moves.getAttribute('role')).toBe('tab');
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(moves.getAttribute('tabindex')).toBe('0');
    expect(info.getAttribute('aria-selected')).toBe('false');
    expect(info.getAttribute('tabindex')).toBe('-1');
    const panelId = moves.getAttribute('aria-controls')!;
    expect(document.getElementById(panelId)!.getAttribute('role')).toBe('tabpanel');
  });

  it('click switches to Info: code, format, player list with avatars + status chips', () => {
    const seats = mkSeats([{ seat: 3, isBot: false, botControlled: true, resigned: true }]);
    render(<SidePanel {...base} seats={seats} view={playingView({ target: 6 })} hands={[]} currentTricks={[]} />);
    fireEvent.click(screen.getByTestId('panel-tab-info'));
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
    const infoPane = document.getElementById('tabpanel-info')!;
    expect(infoPane.textContent).toContain('First to 6');
    expect(infoPane.querySelectorAll('svg.avatar')).toHaveLength(4);
    expect(infoPane.textContent).toContain('BOT (left)'); // status chips, no regression
    expect(document.getElementById('tabpanel-moves')!.hasAttribute('hidden')).toBe(true);
  });

  it('keyboard: ArrowRight/ArrowLeft/Home/End move selection AND focus (automatic activation)', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    moves.focus();
    fireEvent.keyDown(moves, { key: 'ArrowRight' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(info);
    fireEvent.keyDown(info, { key: 'ArrowLeft' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(moves);
    fireEvent.keyDown(moves, { key: 'End' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(info, { key: 'Home' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
  });

  it('panel-toggle flips aria-expanded and data-expanded (collapse itself is media CSS)', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    const toggle = screen.getByTestId('panel-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('0');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('1');
  });
});

describe('TableView docked panel', () => {
  it('always present in the table DOM — tab strip, Moves content, sound tool intact', () => {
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
        onResign={async () => null}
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
    expect(screen.getByTestId('panel-tab-moves')).toBeTruthy();
    expect(screen.getByTestId('history-current').textContent).toContain('This hand');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx`
Expected: FAIL — `Cannot find module '../src/components/SidePanel'`.

- [ ] **Step 3: Create `packages/web/src/components/SidePanel.tsx`; delete HistoryPanel**

```tsx
import { suitOf, teamOf, type Seat, type SeatView } from '@kerala28/engine';
import { useRef, useState } from 'preact/hooks';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import type { HandRecord, TrickRecord } from '../tableStore';
import { Avatar } from './Avatar';

export type PanelTab = 'moves' | 'info';

export interface SidePanelProps {
  code: string;
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress; rendered newest-first. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
}

const seatChip = (s: SeatInfo): string | null =>
  !s.occupied
    ? 'open seat'
    : s.isBot
      ? 'BOT'
      : s.botControlled
        ? s.resigned === true
          ? 'BOT (left)'
          : 'BOT (away)'
        : !s.connected
          ? 'away'
          : null;

/** The persistent tabbed panel (R3, chess.com pattern): Moves (the reducer's
 *  L7 history, restyled with mini-cards + avatars) and Info. Root keeps the
 *  history-panel testid — it is mobile.spec's docked-panel probe. Desktop
 *  (>=900px): sticky right column. Phones: in-flow dock; collapse below
 *  760px height is pure media CSS (jsdom ignores it, so unit tests always
 *  see content), driven by data-expanded from the chevron. Tabs follow the
 *  WAI-ARIA pattern: roving tabindex, arrow/Home/End, automatic activation,
 *  selection never color-only (zari underline + weight + aria-selected). */
export function SidePanel({ code, hands, currentTricks, view, seats }: SidePanelProps) {
  const [tab, setTab] = useState<PanelTab>('moves');
  const [expanded, setExpanded] = useState(false);
  const movesRef = useRef<HTMLButtonElement>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const order: PanelTab[] = ['moves', 'info'];
  const refFor = (t: PanelTab) => (t === 'moves' ? movesRef : infoRef);
  const activate = (t: PanelTab): void => {
    setTab(t);
    refFor(t).current?.focus();
  };
  const onKey = (e: KeyboardEvent): void => {
    const i = order.indexOf(tab);
    let next: PanelTab | null = null;
    if (e.key === 'ArrowRight') next = order[(i + 1) % order.length]!;
    else if (e.key === 'ArrowLeft') next = order[(i + order.length - 1) % order.length]!;
    else if (e.key === 'Home') next = order[0]!;
    else if (e.key === 'End') next = order[order.length - 1]!;
    if (next === null) return;
    e.preventDefault();
    activate(next);
  };
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const infoFor = (s: Seat): SeatInfo | null => seats?.find((x) => x.seat === s) ?? null;

  const trickRow = (t: TrickRecord, index: number) => (
    <div class="history-trick" key={`${index}-${t.plays.map((p) => p.card).join('-')}`}>
      <span class="trick-idx">{index + 1}</span>
      {t.plays.map((p) => (
        <span key={`${p.seat}-${p.card}`} class={`mini-card ${SUIT_COLOR[suitOf(p.card)]}`} title={nameOf(p.seat)}>
          {cardLabel(p.card)}
        </span>
      ))}
      <span class="winner" role="img" aria-label={`won by ${nameOf(t.winner)}`}>
        <Avatar handle={infoFor(t.winner)?.handle ?? `Seat ${t.winner}`} isBot={infoFor(t.winner)?.isBot ?? false} size={20} />
      </span>
      <span class="trick-winner">+{t.points}</span>
    </div>
  );

  const tabBtn = (t: PanelTab, testid: string, label: string) => (
    <button
      role="tab"
      id={`tab-${t}`}
      data-testid={testid}
      ref={refFor(t)}
      aria-selected={tab === t ? 'true' : 'false'}
      aria-controls={`tabpanel-${t}`}
      tabIndex={tab === t ? 0 : -1}
      class={`panel-tab${tab === t ? ' active' : ''}`}
      onClick={() => setTab(t)}
      onKeyDown={onKey}
    >
      {label}
    </button>
  );

  return (
    <aside class="side-panel" data-testid="history-panel" data-expanded={expanded ? '1' : '0'} aria-label="Game panel">
      <div class="tab-strip">
        <div role="tablist" aria-label="Table panel" class="tablist">
          {tabBtn('moves', 'panel-tab-moves', 'Moves')}
          {tabBtn('info', 'panel-tab-info', 'Info')}
        </div>
        <button
          class="tool-btn icon panel-toggle"
          data-testid="panel-toggle"
          aria-expanded={expanded ? 'true' : 'false'}
          aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
          onClick={() => setExpanded(!expanded)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            {expanded ? <path d="M6 15l6-6 6 6" transform="rotate(180 12 12)" /> : <path d="M6 15l6-6 6 6" />}
          </svg>
        </button>
      </div>
      <div role="tabpanel" id="tabpanel-moves" aria-labelledby="tab-moves" tabIndex={0} hidden={tab !== 'moves'} class="tabpanel">
        <p class="muted history-note">Showing play since you joined — earlier hands aren't available.</p>
        {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
        {currentTricks.length > 0 && (
          <section data-testid="history-current">
            <div class="history-row">
              <span>This hand — tricks so far</span>
            </div>
            {[...currentTricks].map(trickRow).reverse()}
          </section>
        )}
        {[...hands].reverse().map((h) => {
          const r = h.result;
          const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
          const bidder = infoFor(r.bidder);
          return (
            <section key={r.hand}>
              <div class={`history-row ${r.made ? 'made' : 'failed'}`} data-testid={`history-hand-${r.hand}`}>
                <Avatar handle={bidder?.handle ?? `Seat ${r.bidder}`} isBot={bidder?.isBot ?? false} size={20} />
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
      </div>
      <div role="tabpanel" id="tabpanel-info" aria-labelledby="tab-info" tabIndex={0} hidden={tab !== 'info'} class="tabpanel">
        <dl class="info-rows">
          <div class="info-row">
            <dt>Table code</dt>
            <dd data-testid="info-code">{code}</dd>
          </div>
          <div class="info-row">
            <dt>Format</dt>
            <dd>First to {view.target}</dd>
          </div>
          {/* rated/casual: no client-visible field; needs protocol work */}
        </dl>
        <ul class="info-players">
          {(seats ?? []).map((s) => (
            <li key={s.seat}>
              <Avatar handle={s.handle} isBot={s.isBot} size={20} />
              <span class="info-name">{s.seat === view.seat ? 'You' : s.handle}</span>
              <span class="seat-chip">Team {teamOf(s.seat) + 1}</span>
              {seatChip(s) !== null && <span class="seat-chip">{seatChip(s)}</span>}
            </li>
          ))}
        </ul>
        <a class="btn ghost" href="#/how">
          How to play
        </a>
      </div>
    </aside>
  );
}
```

Note the trick-row order fix: `[...currentTricks].map(trickRow).reverse()` maps FIRST (so `index` is the chronological trick number) then reverses for newest-first display — completed hands keep chronological order inside the hand, as today.

Delete the old component and swap the call site:

```bash
git rm packages/web/src/components/HistoryPanel.tsx
```

In `packages/web/src/screens/Table.tsx`: replace the `HistoryPanel` import with `import { SidePanel } from '../components/SidePanel';` and the render line with:

```tsx
      <SidePanel code={code} hands={state.history.hands} currentTricks={state.history.tricks} view={view} seats={seats} />
```

(same grid position — sibling of `.game-col`: in-flow dock on phones, the sticky right column at ≥900px.)

- [ ] **Step 4: CSS — panel chrome, tab strip, docked variant, wide desktop grid**

In `packages/web/src/styles.css`:

(a) REPLACE the entire `/* ===== history panel … ===== */` block (`.history-panel`, `.history-title`, `.history-note` — keep `.history-row`/`.history-trick` child rules, amended below) with:

```css
/* ===== side panel (R3) — chrome-1 shell; zari appears only as the
   active-tab underline (the 3px kasavu hem retires here) ===== */
.side-panel {
  background: var(--chrome-1); border: 1px solid var(--chrome-line);
  border-radius: var(--radius-lg); box-shadow: var(--elev-1);
  display: flex; flex-direction: column; flex-shrink: 0; min-height: var(--tabstrip-h);
}
.tab-strip { display: flex; align-items: stretch; min-height: var(--tabstrip-h); border-bottom: 1px solid var(--chrome-line); }
.tablist { display: flex; flex: 1; }
.panel-tab {
  flex: 1; min-height: 44px; background: transparent; border: none;
  color: var(--text-mid); font-size: var(--fs-2xs); font-weight: var(--fw-med);
  text-transform: uppercase; letter-spacing: var(--ls-caps);
}
.panel-tab.active {
  color: var(--text-hi); font-weight: var(--fw-bold);
  box-shadow: inset 0 -2px 0 var(--kasavu); /* static — selection never color-only */
}
.tabpanel { overflow-y: auto; padding: 8px 12px; max-height: 160px; }
.history-note { margin: 0 0 4px; font-size: var(--fs-xs); }
.info-rows { margin: 0; display: flex; flex-direction: column; gap: 8px; }
.info-row dt { color: var(--text-low); font-size: var(--fs-2xs); text-transform: uppercase; letter-spacing: var(--ls-caps); }
.info-row dd { margin: 0; color: var(--text-hi); font-size: var(--fs-sm); }
.info-row dd[data-testid='info-code'] { font-size: var(--fs-lg); letter-spacing: var(--ls-code); font-weight: var(--fw-black); }
.info-players { list-style: none; padding: 0; margin: 8px 0; display: flex; flex-direction: column; gap: 6px; }
.info-players li { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); }
.info-players .info-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* phone dock collapse — media CSS only, so jsdom unit tests always see
   content; the chevron is redundant (hence hidden) on tall/wide viewports */
@media (max-width: 899px) and (max-height: 759px) {
  .side-panel[data-expanded='0'] .tabpanel { display: none; }
  /* expanded dock must fit the same one-screen budget on short phones:
     44 strip + 136 tabpanel = 180 → at 375×667 the game column keeps
     667−12−6−180 = 469px ≥ its 466px shrink-pinned minimum (blocker fix —
     at 160px the hand fan painted over the tab strip) */
  .side-panel[data-expanded='1'] .tabpanel { max-height: 136px; }
}
@media (min-width: 900px), (min-height: 760px) {
  .panel-toggle { display: none; }
}
```

(b) amend the kept history rows: change `.history-trick` to

```css
.history-trick { display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 8px; min-height: 32px; font-size: var(--fs-xs); }
.history-trick .trick-idx { color: var(--text-low); font-variant-numeric: tabular-nums; min-width: 1.5ch; }
.history-trick .winner { display: inline-flex; }
```

and REPLACE the `.mini-card` rules (two-reds: cream chips now):

```css
/* mini-cards are CREAM chips — glyphs use --card-red (two-reds rule) */
.history-trick .mini-card {
  background: var(--paper); color: var(--card-black);
  width: var(--card-w-mini); min-width: var(--card-w-mini); height: var(--card-h-mini);
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 3px; border: 1px solid #c9c0a4;
  font-weight: var(--fw-bold); font-size: 0.6rem;
}
.history-trick .mini-card.red { color: var(--card-red); }
.history-trick .trick-winner { margin-left: auto; color: var(--text-mid); font-variant-numeric: tabular-nums; }
```

Keep `.history-row` + `.made`/`.failed` left-border rules verbatim (rule, not color-only), but swap its `border-bottom` color to `var(--chrome-line)`.

(c) REPLACE the whole `@media (min-width: 900px)` grid block (from Task 2's interim state) with the direction §3.3 wide grid:

```css
/* ===== desktop >=900px (still the app's only width breakpoint): wide felt +
   sticky tabbed sidebar; the game column is no longer capped at 480px ===== */
@media (min-width: 900px) {
  .screen.table-screen.table-grid {
    max-width: 1020px;                                 /* 640 felt + 16 gap + 340 panel + padding */
    display: grid; grid-template-columns: minmax(420px, 640px) 340px;
    column-gap: 16px; align-items: start;
    height: 100vh; height: 100dvh; overflow: hidden;
  }
  .table-grid .game-col { height: calc(100vh - 24px); height: calc(100dvh - 24px); min-height: 0; }
  .table-grid .side-panel { position: sticky; top: 12px; max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); }
  .table-grid .side-panel .tabpanel { max-height: none; flex: 1; }
}
```

(this block now coexists with Task 5's `:root` card-retune media block). Keep Task 2's `.tutorial-stage .screen.table-screen.table-grid { height: unset; min-height: unset; max-height: none; overflow: visible; }` override intact — its 0,4,0 specificity is what stops this block's `.screen.table-screen.table-grid` (0,3,0) from forcing the HowToPlay embed to viewport height with `overflow: hidden` on desktop.

- [ ] **Step 5: mobile.spec — the docked tab strip is inside the viewport**

In `packages/web/e2e/mobile.spec.ts`, after the two R1 assertions from Task 2, add:

```ts
  // R3: the docked panel's tab strip is part of the one-screen budget
  await expect(page.getByTestId('panel-tab-moves')).toBeVisible();
  expect(await insideViewport(page, '[role="tablist"]')).toBe(true);
  // R1×R3: EXPANDING the dock stays inside the budget too — no page scroll,
  // and the hand fan never paints over the tab strip (its card buttons would
  // intercept taps on the tabs' upper edge).
  await page.getByTestId('panel-toggle').click();
  expect(await noVerticalScroll(page)).toBe(true);
  expect(await insideViewport(page, '.hand-fan')).toBe(true);
  const fanBox = (await page.locator('.hand-fan').boundingBox())!;
  const stripBox = (await page.locator('[role="tablist"]').boundingBox())!;
  expect(fanBox.y + fanBox.height).toBeLessThanOrEqual(stripBox.y + 0.5);
  await page.getByTestId('panel-toggle').click(); // back to collapsed for anything below
```

- [ ] **Step 6: Run to pass, then the suites**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx tests/table-render.test.tsx tests/sound.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS (grep check: `grep -rn "HistoryPanel" packages/web/src packages/web/tests` returns nothing).
Run: `pnpm -F @kerala28/web e2e e2e/mobile.spec.ts`
Expected: PASS at both phone sizes — 375×667 budget: 6+48+felt(389)+56+94+44+24+6 = 667, zero page scroll; at 388×745 the panel stays collapsed (<760px height media) and the felt takes 467px.

- [ ] **Step 7: Commit**

```bash
git add packages/web/src/components/SidePanel.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/history-panel.test.tsx packages/web/e2e/mobile.spec.ts
git commit -m "feat(web): tabbed side panel (Moves/Info) — sticky desktop column, height-capped phone dock"
```

---

### Task 7: Trick step-through replay (R4)

**Files:**
- Create: `packages/web/src/replay.ts` (the pure state machine)
- Create: `packages/web/tests/replay.test.ts` (machine + reducer laws)
- Create: `packages/web/tests/replay-felt.test.tsx` (TrickArea seam — incl. stepping back during an active hold)
- Modify: `packages/web/src/tableStore.ts` (additive `replay` field + `replay` input + snap-back rules)
- Modify: `packages/web/src/components/TrickArea.tsx` (optional `replay`/`onExitReplay` props — render-seam override, machinery untouched)
- Modify: `packages/web/src/components/SidePanel.tsx` (replay control bar + selected-row `aria-current`)
- Modify: `packages/web/src/screens/Table.tsx` (wiring; `TableViewProps.onReplay` OPTIONAL — HowToPlay and existing test helpers need zero edits)
- Modify: `packages/web/src/styles.css`
- Test consumer updates: `packages/web/tests/history-panel.test.tsx` (SidePanel gains optional props — one added describe). **`tests/trick-pacing.test.tsx`, `tests/tableStore.test.ts`, `tests/trick-history.test.ts` are NOT edited** — they are the composition gate (additive state only; tests spread `initialTableState`, so the new field is tolerated).

**Interfaces:**
- `replayList(history, currentHand): ReplayEntry[]` — chronological flatten of `hands[].tricks` + `history.tricks`; the trick IN PROGRESS is deliberately absent ("now" is the live felt, never a replay frame).
- `replayStep(len, selected, action): number | null` — total pure function; `null` = live; `prev`/`first`/`last` enter from live; `next` past the newest recorded trick returns to live.
- `TableUiState.replay: number | null` (additive; `initialTableState.replay = null`). Reducer: `{ kind: 'replay'; action }` guarded by the your-turn lockout (`legal.length > 0` → stays/returns to live); ANY `events` frame with ≥1 event and ANY `state` frame snap `replay` to `null` in the same fold that records history — a stale index across a history mutation is unrepresentable. `emote` frames do NOT exit replay (not game events — decision recorded in the Architecture section).
- `TrickAreaProps.replay?: { trick: TrickRecord; label: string } | null` + `onExitReplay?()`: when set, the felt paints the replayed trick (winner `.won`, others `.spent`), `data-replay="1"` (CSS kills entrance/sweep animation inside), `data-sweep` suppressed, cue banner + trump-reveal visually suppressed, context chip becomes the replay chip (`trick-context` testid reused; text + ↗ icon — never color-only), and a felt tap exits replay. **The cue effect and revealed-counter effect run untouched underneath** — holds still expire, `onCueDone` still fires, `revealed` keeps tracking `trick`. Absent prop ⇒ byte-identical behavior.
- NEW testids: `replay-first`, `replay-prev`, `replay-next`, `replay-last` (44×44 icon buttons, aria-labels `First trick`/`Previous trick`/`Next trick`/`Last trick`, disabled at bounds), `replay-live` (`.btn.primary` pill, visible only while replaying). Consumers: the new tests in this task only.
- Decision for the verifier: Moves-tab trick rows are NOT clickable (direction gives them 32px height; an interactive row would fail the ≥44px tap-target law and the mobile e2e audit). Selection is marked with `aria-current="true"` + `--chrome-3` background + zari left bar; the four 44px control buttons are the only step affordance. Likewise the on-felt replay chip is informational (`role="status"`), not a button — the accessible exits are the `replay-live` button and the whole-felt tap.

- [ ] **Step 1: The pure machine**

Create `packages/web/src/replay.ts`:

```ts
import type { HandRecord, TrickRecord } from './tableStore';

/** R4 trick step-through — the pure state machine. Selection is an index
 *  into replayList(); null = live. It lives in tableStore (see the plan's
 *  Architecture section): exit-on-live-event must be atomic with event
 *  application, and the your-turn lockout reads `legal` where `legal` is
 *  replaced wholesale. Presentation only: stepping never touches
 *  view/seats/legal/cues/history. */

export type ReplayAction = 'first' | 'prev' | 'next' | 'last' | 'live';

export interface ReplayEntry {
  trick: TrickRecord;
  /** Hand the trick belongs to (HandRecord.result.hand; the in-progress
   *  hand's completed tricks carry the live view.handNumber). */
  hand: number;
  /** 1-based trick position within its hand. */
  index: number;
}

/** Chronological flatten of the recorded session history. The trick IN
 *  PROGRESS (trickPlays) is deliberately absent — "now" is the live felt,
 *  never a replay frame. Indexes are stable while replaying because every
 *  history mutation arrives on an events frame, which exits replay first. */
export function replayList(history: { hands: HandRecord[]; tricks: TrickRecord[] }, currentHand: number): ReplayEntry[] {
  const out: ReplayEntry[] = [];
  for (const h of history.hands) h.tricks.forEach((trick, i) => out.push({ trick, hand: h.result.hand, index: i + 1 }));
  history.tricks.forEach((trick, i) => out.push({ trick, hand: currentHand, index: i + 1 }));
  return out;
}

/** Total step function. Entering from live: prev/last land on the newest
 *  recorded trick, first on the oldest. next past the end returns to live.
 *  Empty history can never enter. Stale selections (possible only if a
 *  caller bypasses the reducer's exit-on-event rule) clamp defensively. */
export function replayStep(len: number, selected: number | null, action: ReplayAction): number | null {
  if (len <= 0 || action === 'live') return null;
  const cur = selected === null ? null : Math.min(selected, len - 1);
  switch (action) {
    case 'first':
      return 0;
    case 'last':
      return len - 1;
    case 'prev':
      return cur === null ? len - 1 : Math.max(0, cur - 1);
    case 'next':
      return cur === null || cur >= len - 1 ? null : cur + 1;
  }
}
```

- [ ] **Step 2: Write the failing machine + reducer tests**

Create `packages/web/tests/replay.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { replayList, replayStep } from '../src/replay';
import { initialTableState, reduceTable, type HandRecord, type TableUiState, type TrickRecord } from '../src/tableStore';
import { eventsMsg, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

const t = (winner: 0 | 1 | 2 | 3, points: number): TrickRecord => ({
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner,
  points,
});
const hand1: HandRecord = { result: { hand: 1, bidder: 1, bid: 16, points: 15, made: false, delta: -1, cot: false }, tricks: [t(0, 6), t(1, 3)] };

describe('replayStep — the pure machine', () => {
  it('live is null; empty history can never enter', () => {
    for (const a of ['first', 'prev', 'next', 'last', 'live'] as const) expect(replayStep(0, null, a)).toBeNull();
    expect(replayStep(0, 2, 'prev')).toBeNull();
  });
  it('entering from live: prev/last land on the newest trick, first on the oldest', () => {
    expect(replayStep(5, null, 'prev')).toBe(4);
    expect(replayStep(5, null, 'last')).toBe(4);
    expect(replayStep(5, null, 'first')).toBe(0);
  });
  it('next from live stays live; next past the end returns to live', () => {
    expect(replayStep(5, null, 'next')).toBeNull();
    expect(replayStep(5, 4, 'next')).toBeNull();
    expect(replayStep(5, 2, 'next')).toBe(3);
  });
  it('prev clamps at the oldest; live always exits', () => {
    expect(replayStep(5, 0, 'prev')).toBe(0);
    expect(replayStep(5, 3, 'live')).toBeNull();
  });
  it('stale selection clamps defensively', () => {
    expect(replayStep(3, 9, 'prev')).toBe(1);
    expect(replayStep(3, 9, 'next')).toBeNull();
  });
});

describe('replayList — chronological flatten', () => {
  it('hands first (their own hand numbers, 1-based trick index), then the in-progress hand', () => {
    const list = replayList({ hands: [hand1], tricks: [t(2, 5)] }, 2);
    expect(list.map((e) => [e.hand, e.index])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(list[2]!.trick.winner).toBe(2);
  });
  it('the trick in progress is absent — replayList only sees completed tricks', () => {
    expect(replayList({ hands: [], tricks: [] }, 1)).toEqual([]);
  });
});

// ---- reducer laws (state lives in tableStore — Architecture decision) ----

function seeded(): TableUiState {
  let s = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  // not our turn: legal empty — replay may enter
  s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView({ turn: 2 }), []) });
  return { ...s, history: { hands: [hand1], tricks: [t(2, 5)] } };
}

describe('replay in the table reducer', () => {
  it('is additive: initial state is live', () => {
    expect(initialTableState.replay).toBeNull();
  });

  it('steps through the recorded session (prev enters at the newest trick)', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBe(2);
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBe(1);
    s = reduceTable(s, { kind: 'replay', action: 'next' });
    expect(s.replay).toBe(2);
    s = reduceTable(s, { kind: 'replay', action: 'next' });
    expect(s.replay).toBeNull(); // past the end → live
  });

  it('YOUR-TURN LOCKOUT: with any legal move on offer, replay input cannot enter', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: stateMsg(playingView(), playingLegal) });
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBeNull();
  });

  it('LIVE FRAME WHILE BROWSING: any events frame snaps back to live AND still records', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'first' });
    expect(s.replay).toBe(0);
    // afterReveal belongs to SeatView.trick entries only (redact.ts); the engine's
    // 'played' GameEvent has no such field — adding it fails typecheck.
    const view = playingView({ turn: 3, trick: [{ seat: 2, card: '8C', afterReveal: false }] });
    s = reduceTable(s, {
      kind: 'msg',
      epoch: 1,
      at: 2,
      msg: eventsMsg([{ type: 'played', seat: 2, card: '8C' }], view, []),
    });
    expect(s.replay).toBeNull(); // snapped back
    expect(s.trickPlays).toEqual([{ seat: 2, card: '8C' }]); // recording never paused
    expect(s.view).toBe(view); // snapshot applied wholesale, untouched by replay
  });

  it('a resync (state frame) also lands on live', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'last' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 3, msg: stateMsg(playingView({ turn: 2 }), []) });
    expect(s.replay).toBeNull();
  });

  it('an emote frame does NOT exit replay (not a game event)', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'last' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 4, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' } });
    expect(s.replay).toBe(2);
  });

  it('with nothing recorded, replay input is a no-op', () => {
    let s = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView({ turn: 2 }), []) });
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBeNull();
  });
});
```

- [ ] **Step 3: Write the failing felt-seam tests**

Create `packages/web/tests/replay-felt.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SWEEP_MS, TRICK_HOLD_MS, TrickArea } from '../src/components/TrickArea';
import type { Cue, TrickRecord } from '../src/tableStore';
import { mkSeats } from './fixtures/server-msgs';

afterEach(() => vi.useRealTimers());

const seats = mkSeats();
const heldTrick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 2,
  points: 5,
};
const oldTrick: TrickRecord = {
  plays: [
    { seat: 0, card: '9C' },
    { seat: 1, card: 'KC' },
    { seat: 2, card: '8C' },
    { seat: 3, card: 'QC' },
  ],
  winner: 3,
  points: 3,
};
const wonCue = (id: number): Cue => ({ id, event: { type: 'trick_won', seat: 2, points: 5 }, trick: heldTrick });
const replayProp = { trick: oldTrick, label: 'Trick 1 — Hand 1' };

describe('replay on the felt — composes with the staging machine, never forks it', () => {
  it('STEPPING BACK DURING AN ACTIVE HOLD: paints the replayed trick, not the held one — and the hold timer still expires underneath', () => {
    vi.useFakeTimers();
    const onCueDone = vi.fn();
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[wonCue(7)]} seats={seats} onCueDone={onCueDone} replay={replayProp} />,
    );
    // the felt belongs to the REPLAYED trick (clubs), not the held hearts
    expect(screen.getByLabelText('K♣')).toBeTruthy();
    expect(screen.queryByLabelText('A♥')).toBeNull();
    expect(container.querySelector('.trick-area')!.getAttribute('data-replay')).toBe('1');
    // replayed winner ringed, rest spent (the permanent held look)
    expect(container.querySelector('.trick-card.won .card')!.getAttribute('aria-label')).toBe('Q♣');
    expect(container.querySelectorAll('.trick-card.spent')).toHaveLength(3);
    // no sweep is ever painted in replay…
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + 10);
    });
    expect(container.querySelector('.trick-area')!.getAttribute('data-sweep')).toBeNull();
    // …but the cue machinery kept running underneath: the hold expires on time
    act(() => {
      vi.advanceTimersByTime(SWEEP_MS);
    });
    expect(onCueDone).toHaveBeenCalledWith(7);
  });

  it('exiting replay lands on the correct live paint (held trick while its cue is still queued)', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[wonCue(8)]} seats={seats} onCueDone={vi.fn()} replay={replayProp} />,
    );
    rerender(<TrickArea self={0} trick={[]} cues={[wonCue(8)]} seats={seats} onCueDone={vi.fn()} replay={null} />);
    expect(screen.getByLabelText('A♥')).toBeTruthy(); // the held trick again
    expect(container.querySelector('.trick-area')!.getAttribute('data-replay')).toBeNull();
  });

  it('cue banners and the trump reveal are suppressed while replaying', () => {
    const bidCue: Cue = { id: 9, event: { type: 'bid', seat: 1, value: 16 } };
    const { rerender } = render(
      <TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={vi.fn()} replay={replayProp} />,
    );
    expect(screen.queryByText('Thankachen bids 16')).toBeNull();
    rerender(<TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={vi.fn()} replay={null} />);
    expect(screen.getByText('Thankachen bids 16')).toBeTruthy();
  });

  it('the replay chip names the trick and hand (text + icon, never color-only); a felt tap exits', () => {
    const onExitReplay = vi.fn();
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} replay={replayProp} onExitReplay={onExitReplay} />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('Replay · Trick 1 — Hand 1');
    expect(ctx.textContent).toContain('Live ↗');
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onExitReplay).toHaveBeenCalled();
  });

  it('replay prop absent: felt tap still skips cues exactly as before (default path untouched)', () => {
    const onCueDone = vi.fn();
    const bidCue: Cue = { id: 10, event: { type: 'bid', seat: 1, value: 16 } };
    const { container } = render(<TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={onCueDone} />);
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onCueDone).toHaveBeenCalledWith(10);
  });
});
```

- [ ] **Step 4: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/replay.test.ts tests/replay-felt.test.tsx`
Expected: FAIL — `Cannot find module '../src/replay'`; TS errors on the `replay` prop and `{ kind: 'replay' }` input. `tests/trick-pacing.test.tsx` still passes untouched.

- [ ] **Step 5: tableStore — the additive field and inputs**

In `packages/web/src/tableStore.ts`:

(a) `import { replayStep, type ReplayAction } from './replay';`

(b) add to `TableUiState` (after `history`):

```ts
  /** R4 replay selection: index into replayList(history) or null = live.
   *  Pure presentation — never delays or mutates snapshot application.
   *  Cleared by ANY events frame (so a stale index across a history
   *  mutation is unrepresentable), by any state resync, and locked out
   *  while `legal` offers a move (your-turn rule). */
  replay: number | null;
```

and `replay: null,` to `initialTableState`.

(c) add to `TableInput`:

```ts
  | { kind: 'replay'; action: ReplayAction }
```

(d) add the reducer case (in `reduceTable`, alongside `cueDone`):

```ts
    case 'replay': {
      if (s.legal.length > 0) return s.replay === null ? s : { ...s, replay: null }; // your-turn lockout
      const len = s.history.hands.reduce((n, h) => n + h.tricks.length, 0) + s.history.tricks.length;
      const replay = replayStep(len, s.replay, input.action);
      return replay === s.replay ? s : { ...s, replay };
    }
```

(e) snap-back rules in `applyMsg`: in the `'state'` case's returned object add `replay: null,`; in the `'events'` case's returned object add `replay: msg.events.length > 0 ? null : s.replay,`. No other case changes (`emote` deliberately keeps `replay`).

- [ ] **Step 6: TrickArea — the render-seam override (nothing else moves)**

In `packages/web/src/components/TrickArea.tsx`:

(a) add to `TrickAreaProps`:

```tsx
  /** R4: when set, the felt paints this recorded trick as a frozen "held"
   *  look. Pure render-seam override — the cue queue, hold timers, and the
   *  revealed counter keep running untouched underneath, so exiting replay
   *  lands on the correct live paint. Absent ⇒ byte-identical behavior
   *  (trick-pacing pins it). */
  replay?: { trick: TrickRecord; label: string } | null;
  /** Felt tap while replaying (and nothing else) calls this instead of
   *  skipping cues. */
  onExitReplay?(): void;
```

and `import type { Cue, TrickRecord } from '../tableStore';` (extend the existing type import).

(b) destructure `replay = null, onExitReplay` in the signature.

(c) replace the render-section derivations (`const plays = …` and the `.trick-area` div's attributes/handler) with:

```tsx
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
```

(d) the plays map: swap the `held`-based ring classes for `ringWinner` and wrap in the fade layer only while replaying:

```tsx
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
```

(e) the context chip / reveal / banner become replay-aware — replace the three blocks below the map with:

```tsx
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
```

**Untouched, deliberately:** both `useEffect`s (cue pacing + revealed counter), all five exported constants, `cueText`, `cueHoldMs`. Verify with `git diff`: the effects show zero diff.

- [ ] **Step 7: SidePanel — the control bar + selected row**

In `packages/web/src/components/SidePanel.tsx`:

(a) imports: `import { type ReplayAction } from '../replay';` (the component computes its lengths with `reduce` — `replayList` is not used here) and add to `SidePanelProps`:

```tsx
  /** R4 selection (index into replayList) or null = live. */
  replay?: number | null;
  onReplay?(action: ReplayAction): void;
```

destructured as `replay = null, onReplay` in the signature.

(b) before `trickRow`, compute the flat index base so each rendered row knows its replayList position:

```tsx
  const len = hands.reduce((n, h) => n + h.tricks.length, 0) + currentTricks.length;
  const handStart = (hi: number): number => hands.slice(0, hi).reduce((n, h) => n + h.tricks.length, 0);
  const currentStart = len - currentTricks.length;
```

(c) change `trickRow` to take the flat index and mark selection:

```tsx
  const trickRow = (t: TrickRecord, index: number, flat: number) => (
    <div
      class="history-trick"
      key={`${flat}-${t.plays.map((p) => p.card).join('-')}`}
      aria-current={replay === flat ? 'true' : undefined}
    >
```

(rest of the row unchanged). Call sites: current-hand rows `[...currentTricks].map((t, i) => trickRow(t, i, currentStart + i)).reverse()`; per-hand rows must use the CHRONOLOGICAL hand index, never the reversed render index — `handStart` slices the original oldest→newest `hands` array while the outer map renders `[...hands].reverse()`, so derive it inside the map:

```tsx
        {[...hands].reverse().map((h, ri) => {
          const hi = hands.length - 1 - ri; // chronological index into `hands` — ri is newest-first
          const r = h.result;
          /* …hand row unchanged… */
          {h.tricks.map((t, i) => trickRow(t, i, handStart(hi) + i))}
```

(Passing the reversed map's own index straight to `handStart` would assign flat indexes newest-hand-first while `replayList` flattens oldest-first, silently desyncing `aria-current`/the zari bar from the felt whenever 2+ hands are recorded. The two-hand test in Step 10 pins this mapping.)

(d) append the control bar as the LAST child of the moves tabpanel (sticky at its bottom):

```tsx
        <div class="replay-bar">
          <button
            class="tool-btn icon"
            data-testid="replay-first"
            aria-label="First trick"
            disabled={len === 0 || replay === 0}
            onClick={() => onReplay?.('first')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14l-9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-prev"
            aria-label="Previous trick"
            disabled={len === 0 || replay === 0}
            onClick={() => onReplay?.('prev')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M17 5v14l-9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-next"
            aria-label="Next trick"
            disabled={replay === null}
            onClick={() => onReplay?.('next')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M7 5v14l9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-last"
            aria-label="Last trick"
            disabled={len === 0 || replay === len - 1}
            onClick={() => onReplay?.('last')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M16 5h2v14h-2zM4 5v14l9-7z" /></svg>
          </button>
          {replay !== null && (
            <button class="btn primary replay-live" data-testid="replay-live" onClick={() => onReplay?.('live')}>
              Live
            </button>
          )}
        </div>
```

- [ ] **Step 8: TableView wiring**

In `packages/web/src/screens/Table.tsx`:

(a) `import { replayList, type ReplayAction } from '../replay';`

(b) `TableViewProps` gains (OPTIONAL — HowToPlay, table-render's helper, and the docked test need zero edits):

```tsx
  onReplay?(action: ReplayAction): void;
```

(c) in `TableView`, before the return:

```tsx
  const replayEntries = replayList(state.history, view.handNumber);
  const replaySel = state.replay === null ? null : (replayEntries[state.replay] ?? null);
```

(d) TrickArea call site — add:

```tsx
            replay={replaySel === null ? null : { trick: replaySel.trick, label: `Trick ${replaySel.index} — Hand ${replaySel.hand}` }}
            onExitReplay={() => props.onReplay?.('live')}
```

(e) SidePanel call site — add `replay={state.replay} onReplay={props.onReplay}`.

(f) in `Table` (the controller), pass to `<TableView …/>`:

```tsx
      onReplay={(action) => dispatch({ kind: 'replay', action })}
```

(g) sound stays event-driven at the socket layer (Table.tsx `soundForEvent`) — replay renders records, never re-feeds events, so no sound can fire. Do not wire anything.

- [ ] **Step 9: CSS**

Add to `packages/web/src/styles.css` (after the trick-context rules):

```css
/* ===== replay (R4): exactly ONE thing animates on a step — the layer
   cross-fades in --dur-tap, opacity only. Entrance/sweep animations are
   dead inside replay; CALL TRUMP never renders here (phase surfaces are
   TableView-level). Reduced-motion blanket kill covers the fade. ===== */
.replay-layer { position: absolute; inset: 0; animation: replay-fade var(--dur-tap) var(--ease-out) both; }
@keyframes replay-fade { from { opacity: 0; } }
.trick-area[data-replay] .trick-card .card { animation: none; }
.trick-context.replay-chip { text-transform: none; letter-spacing: 0; gap: 8px; }
.trick-context.replay-chip .replay-hint { color: var(--glow); }
.replay-bar {
  position: sticky; bottom: 0; display: flex; gap: 6px; align-items: center;
  margin: 8px -12px -8px; padding: 4px 12px;
  background: var(--chrome-2); border-top: 1px solid var(--chrome-line);
}
.replay-bar .replay-live { margin-left: auto; min-height: 44px; padding: 6px 14px; }
[data-testid='history-current'] .history-trick[aria-current='true'],
.tabpanel .history-trick[aria-current='true'] {
  background: var(--chrome-3); box-shadow: inset 2px 0 0 var(--kasavu);
}
```

- [ ] **Step 10: Add the control-bar tests (consumer of the new testids)**

Append to `packages/web/tests/history-panel.test.tsx`:

```tsx
describe('SidePanel — replay controls (R4)', () => {
  const props = { ...base, hands: [hand], currentTricks: [trick2] }; // 2 recorded tricks

  it('four 44px step controls with aria-labels; Live pill only while replaying; bounds disable', () => {
    const onReplay = vi.fn();
    const { rerender } = render(<SidePanel {...props} replay={null} onReplay={onReplay} />);
    expect(screen.getByTestId('replay-first').getAttribute('aria-label')).toBe('First trick');
    expect((screen.getByTestId('replay-next') as HTMLButtonElement).disabled).toBe(true); // live: nothing newer
    expect(screen.queryByTestId('replay-live')).toBeNull();
    fireEvent.click(screen.getByTestId('replay-prev'));
    expect(onReplay).toHaveBeenCalledWith('prev');
    rerender(<SidePanel {...props} replay={0} onReplay={onReplay} />);
    expect((screen.getByTestId('replay-first') as HTMLButtonElement).disabled).toBe(true); // at the oldest
    expect((screen.getByTestId('replay-prev') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('replay-next') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('replay-live'));
    expect(onReplay).toHaveBeenCalledWith('live');
  });

  it('marks the selected trick row with aria-current (plus the zari bar via CSS)', () => {
    const { container } = render(<SidePanel {...props} replay={1} onReplay={() => undefined} />);
    const selected = container.querySelectorAll('.history-trick[aria-current="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0]!.textContent).toContain('+3'); // flat index 1 = the current hand's trick
  });

  it('two completed hands: flat indexes map chronologically, not in the reversed render order', () => {
    const hand2: HandRecord = {
      result: { hand: 2, bidder: 0, bid: 16, points: 17, made: true, delta: 2, cot: false },
      tricks: [trick2, trick], // hand 2 has TWO tricks; hand 1 has one — replayList: 0=hand1 trick(+6), 1=hand2 trick2(+3), 2=hand2 trick(+6)
    };
    const { container } = render(
      <SidePanel {...base} hands={[hand, hand2]} currentTricks={[]} replay={1} onReplay={() => undefined} />,
    );
    const selected = container.querySelectorAll('.history-trick[aria-current="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0]!.textContent).toContain('+3'); // the FIRST trick of hand 2 — not a hand-1 row
    // and it sits inside hand 2's section even though hands render newest-first
    expect(selected[0]!.closest('section')!.querySelector('[data-testid="history-hand-2"]')).not.toBeNull();
  });

  it('empty history: every step control disabled', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} replay={null} onReplay={() => undefined} />);
    for (const id of ['replay-first', 'replay-prev', 'replay-next', 'replay-last']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }
  });
});
```

(add `vi` to the file's vitest import).

- [ ] **Step 11: Run to pass — with the composition gate**

Run: `pnpm -F @kerala28/web exec vitest run tests/replay.test.ts tests/replay-felt.test.tsx tests/history-panel.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx tests/tableStore.test.ts tests/trick-history.test.ts`
Expected: PASS with **zero diff in those three files** — `git diff --stat main -- packages/web/tests/trick-pacing.test.tsx packages/web/tests/tableStore.test.ts packages/web/tests/trick-history.test.ts` shows nothing.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.
Run: `pnpm -F @kerala28/web e2e e2e/mobile.spec.ts`
Expected: PASS (the replay bar lives inside the collapsed tabpanel on short phones — hidden buttons are excluded from the `:visible` tap audit; when visible they are 44×44).

- [ ] **Step 12: Commit**

```bash
git add packages/web/src/replay.ts packages/web/src/tableStore.ts packages/web/src/components/TrickArea.tsx packages/web/src/components/SidePanel.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/replay.test.ts packages/web/tests/replay-felt.test.tsx packages/web/tests/history-panel.test.tsx
git commit -m "feat(web): trick step-through replay — pure state machine, render-seam felt override, Moves-tab controls"
```

---

### Task 8: Whole-suite verification + live checklist

**Files:** none created (verification only; fix-forward anything red, amending the responsible task's commit style).

- [ ] **Step 1: Read-only round proof**

Run: `git diff --stat main -- packages/server packages/engine`
Expected: EMPTY output. Any line here is a blocking defect.

- [ ] **Step 2: The dvh/safe-area CSS is really there (e2e cannot see it — grep can)**

Run: `grep -c '100dvh' packages/web/src/styles.css && grep -c 'safe-area-inset-top' packages/web/src/styles.css && grep -n 'theme-color' packages/web/index.html`
Expected: ≥4 dvh pairs (screen, table root, desktop grid ×2), ≥2 top-inset uses, theme-color `#16130f`.

- [ ] **Step 3: Full unit + typecheck, root**

Run: `pnpm test && pnpm typecheck` (repo root — engine, server, web).
Expected: all green. Also confirm the composition gate one last time: `git diff --stat main -- packages/web/tests/trick-pacing.test.tsx` is empty.

- [ ] **Step 4: Full e2e vs staging (client-only branch — NO staging redeploy needed)**

The branch changes only `packages/web`; the default webServer path (`vite preview` proxying the DB-less staging Worker at `kerala28-server-staging.ajishab.workers.dev`) exercises the new client against the UNCHANGED deployed server — exactly what ships.

```bash
pkill -f "vite preview" || true    # a stale preview serves the OLD build (reuseExistingServer)
pnpm -F @kerala28/web e2e
```

Expected: every spec green on all three projects (desktop, mobile-375x667, mobile-388x745) — including the new vertical no-cutoff + bounding-box assertions, `bot-game`/`resign`/`reconnect` reading seat chips off the plates, and `sw-lifecycle`. The webServer command keeps `VITE_API_URL= VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY=` blanked (guest auth path) — do not change it.

- [ ] **Step 5: Deploy + live verification on kerala28.com**

```bash
pnpm run deploy
```

Then walk this checklist (owner + implementer):

**Desktop (laptop browser, ≥900px):**
1. Dark warm-charcoal chrome frames the green felt; felt column visibly wider than before (up to ~640px); sidebar sticks at the right with Moves/Info tabs, zari underline on the active tab.
2. Play a bot game: nameplates sit ON the felt (partner top, opponents at the edges), player bar below the felt shows avatar / You / Team + Tricks / timer / emote / sound / leave; trump caller gets the ✦.
3. Replay: after 2+ tricks, ◀ steps back — the felt cross-fades to the recorded trick with a "Replay · Trick N — Hand M · Live ↗" chip; ▶ past the newest returns to live; any bot play while browsing snaps back to live instantly; on your turn the controls do nothing (lockout). Tab through the panel: tabs answer arrows/Home/End; every control is focus-visible.
4. Card faces: corner indices both corners, watermark centers, courts show the zari frame + motif; card backs keep the kasavu weave; no looping animation beyond the pre-existing CALL TRUMP lamp-breathe and reconnect/update pulse pills.

**iPhone — Safari (toolbar visible AND minimized):**
5. Open a table: the WHOLE play loop — status row, felt, player bar, hand, tab strip — is visible with the toolbar expanded; nothing hides behind the toolbar or the home indicator; the page does not scroll vertically (rubber-banding may bounce but nothing is below the fold).
6. Rotate is out of scope (portrait app), but check both 100% and minimized-toolbar states — `100dvh` must track the toolbar collapse without a reload.
7. Bidding/trump-picking: sheets overlay the felt's lower half; the hand never moves; no layout jump.
8. Emote popover opens above the bar; toasts appear at the TOP (under the notch inset), never behind the docked panel.

**iPhone — installed PWA (standalone, viewport-fit=cover):**
9. Add to Home Screen, open: the status row clears the notch (`safe-area-inset-top`), the tab strip clears the home indicator, zero page scroll through a full hand including the trick hold + sweep.
10. Replay a trick mid-game on the phone; tap the felt to snap back to live; confirm no sound plays during replay steps and no timer/animation runs on the replayed frame.
11. Reduced motion (Settings → Accessibility → Motion): everything snaps; the trump reveal keeps its static glow; replay steps snap without the fade.

Record the checklist outcome in the PR description; any failure is fix-forward on this branch before merge.

- [ ] **Step 6: Finish**

Use superpowers:finishing-a-development-branch (merge/PR decision with the owner).

---

## Deferred (explicitly not in this plan)

- Past-games archive / server fetch; chat tab (emotes remain the only channel — anti-collusion); any protocol or server change (incl. a rated/casual flag for the Info tab — noted in Task 6).
- Recording `afterReveal` / trump-at-the-time on `TrickRecord` so replay could show "trump was still concealed here" (client-only additive reducer change, but new state semantics — out of R4's pure-presentation scope; today's replay shows faces only).
- Clickable Moves-tab rows (would violate the 44px tap-target law at the direction's 32px row height; the four step controls are the affordance).
- Home/Profile/Queue desktop layouts beyond incidental token inheritance.

