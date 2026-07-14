# Kerala28 — Table scroll · lead-card ring · Home identity (Plan 10, round 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Branch:** `feat/table-scroll-round5` (cut from `main`).

**Goal:** Four presentation-layer refinements from owner feedback round 5, all in `packages/web`:
1. **R1** — the Moves/Info side panel is **always expanded** (delete the collapse chevron, its state, the `data-expanded` wiring, and the collapse CSS).
2. **R2** — on mobile the table **scrolls**: the play column holds one visual viewport (dvh + safe-area) so the hand and tools are never cut off under the Safari toolbar, and the always-expanded panel flows **below** it; the page scrolls to reach it. Desktop's two-column sticky grid is untouched.
3. **R3** — drop the live "X led ♣" text chip; **ring the lead card** (`plays[0]`) with a static gold ring instead. The replay chip is kept.
4. **R4** — reorder the Home identity block to **sign-in link → guest caption → Name field**, gated on anonymous guests of sign-in-capable builds.

**Architecture:** Everything is client presentation. The server snapshot stays the only game truth; `view.trick`/`view.trickLeader` are read as-is, no re-derivation. The TrickArea staging/hold/reveal motion system (the `revealed` counter, `TRICK_HOLD_MS`/`CUE_MS`/`REVEAL_MS`/`SWEEP_MS`/`STAGE_MS` and their CSS mirrors) is **preserved and composed with** — the `.lead` ring is a static box-shadow emitted only on the already-painted lead card, and it disappears with the card's own mount/sweep; it does not fork or disturb the staging effect. The R2 sizing moves the one-screen clamp off the root and onto `.game-col`; the desktop `@media (min-width: 900px)` block re-asserts every loosened property, so desktop is byte-frozen. The R4 seam lifts the sign-in link + guest caption into `NameBox` (the only component that already knows `anonymous`), gated behind a new `onSignIn` prop that Home passes and the invite join gate omits.

**Tech Stack:** Preact + TypeScript + Vite (`packages/web`), vitest + @testing-library/preact (jsdom, fake timers), Playwright e2e. CSS + inline SVG only. No new dependencies.

## Global Constraints

Standing design laws (binding — restated verbatim from the spec Constraints):

- **Client-only:** `packages/server` and `packages/engine` are **READ-ONLY**.
- **Snapshot is sole truth;** the TrickArea staging/hold/reveal motion system (revealed counter, `TRICK_HOLD_MS`/`CUE_MS`/`REVEAL_MS`/`SWEEP_MS`/`STAGE_MS` + their CSS mirrors) is preserved and composed with, never forked — the `.lead` ring must not disturb it.
- **No new deps; no raster assets** (inline SVG/CSS only).
- **No animated box-shadow** (the `.lead` ring appears/disappears with card mount/sweep, its shadow never interpolates); **two-reds rule**; **reduced-motion blanket kill**; **tap targets ≥ 44px**; **no new looping animations**.
- **Every removed/changed testid updates EVERY consumer including e2e;** new behavior gets a discriminating test.
- **The Plan 9 e2e no-cutoff assertions change intent:** the mobile page is now ALLOWED to scroll (panel below the fold); the surviving guarantee is the hand fan fully in-viewport (no toolbar cutoff). Replace `noVerticalScroll`; drop the expanded-dock/toggle overlap assertions.

Operational:

- Root `pnpm -F @kerala28/web test` and `pnpm -F @kerala28/web typecheck` are green after **every** task. Full e2e is green vs staging at the **end** (and is rewritten + run within Task 2, whose R2 layout it measures — see Task 1 note).
- `data-testid`s change ONLY where a task explicitly updates every consumer in the same task: `panel-toggle` + `data-expanded` **removed** (R1); the live `trick-context` **text chip removed** but the `trick-context` testid is **kept on the replay chip** (R3); `signin-link` **kept**, `guest-caption` **added** (R4). Unchanged: `history-panel`, `panel-tab-moves`, `panel-tab-info`, tab roles, `info-code`, `name-box`, `trump-box`, all Moves/Info content testids.
- Conventional commits, scope `web`. No server/engine file is touched (`git diff --stat main -- packages/server packages/engine` must be empty at the end).

---

### Task 1: R1 — the side panel is always expanded (delete the collapse)

**Files:**
- Modify: `packages/web/src/components/SidePanel.tsx`
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/history-panel.test.tsx`

**Interfaces:** `SidePanelProps` is unchanged (no `expanded` was ever a prop). The `history-panel` root testid stays; `panel-toggle` and the `data-expanded` attribute are removed.

> **e2e note (boundary discipline):** `mobile.spec.ts` still contains two `panel-toggle.click()` steps and the `noVerticalScroll` assertions that R2 reverses. Those steps become dead the moment this task lands, but they are **inseparable from the R2 layout the same test measures**, so the entire `mobile.spec.ts` rewrite lives in **Task 2**. Unit + typecheck are green after Task 1; e2e is run in Task 2 and Task 5. (This matches the Global Constraint: unit/typecheck green per task, e2e green at the end.)

- [ ] **Step 1: Update the SidePanel unit test — delete the toggle test, keep tab wiring**

In `packages/web/tests/history-panel.test.tsx`, DELETE the entire `it('panel-toggle flips aria-expanded and data-expanded …')` block (currently lines 111–119):

```tsx
  it('panel-toggle flips aria-expanded and data-expanded (collapse itself is media CSS)', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    const toggle = screen.getByTestId('panel-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('0');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('1');
  });
```

Leave every other test in the file untouched (tablist roles/aria, keyboard arrow/Home/End nav, Moves/Info switch, Moves history testids, the `TableView docked panel` "always present" test, replay controls). `fireEvent` stays imported (keyboard tests use it).

- [ ] **Step 2: Run to verify the failure surface (toggle test gone; nothing else references it)**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx`
Expected: PASS (the removed test is simply gone; all survivors pass against the current component). This confirms no other unit test depends on `panel-toggle`.

- [ ] **Step 3: Strip the collapse from SidePanel.tsx**

(a) Update the stale doc comment (currently lines 37–44) to:

```tsx
/** The persistent tabbed panel (chess.com pattern): Moves (the reducer's
 *  L7 history, restyled with mini-cards + avatars) and Info. Root keeps the
 *  history-panel testid — it is mobile.spec's docked-panel probe. Always
 *  expanded on every viewport (round 5: the collapse chevron is gone).
 *  Desktop (>=900px): sticky right column. Phones: in-flow dock BELOW the
 *  one-screen play column; the page scrolls to reach it. Tabs follow the
 *  WAI-ARIA pattern: roving tabindex, arrow/Home/End, automatic activation,
 *  selection never color-only (zari underline + weight + aria-selected). */
```

(b) DELETE the collapse state — line 47:

```tsx
  const [expanded, setExpanded] = useState(false);
```

(`useState` is still imported and used by `const [tab, setTab] = useState<PanelTab>('moves');`; `useRef` still used. Do not touch the import.)

(c) Drop `data-expanded` from the root `<aside>` — line 112 becomes:

```tsx
    <aside class="side-panel" data-testid="history-panel" aria-label="Game panel">
```

(d) DELETE the entire chevron toggle button — lines 118–128:

```tsx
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
```

After this the `.tab-strip` div holds only the `<div role="tablist">…</div>` (the `.tablist { flex: 1 }` rule fills the strip). Everything below — tabpanels, replay-bar, Info tab — is unchanged.

- [ ] **Step 4: Delete the dead collapse CSS**

In `packages/web/src/styles.css`, DELETE the whole short-phone collapse block **and** the `.panel-toggle` hide rule (currently lines 603–618):

```css
/* phone dock collapse — media CSS only, so jsdom unit tests always see
   content; the chevron is redundant (hence hidden) on tall/wide viewports */
@media (max-width: 899px) and (max-height: 759px) {
  .side-panel[data-expanded='0'] .tabpanel { display: none; }
  /* expanded dock must fit the same one-screen budget on short phones:
     44 strip + 118 tabpanel + 3 chrome borders = 165 → at 375×667 the game
     column keeps 667−12−6−165 = 484px ≥ its shrink-pinned minimum (blocker
     fix — at 160px the hand fan painted over the tab strip). Task 7: the
     sticky replay-bar (~53px) is a permanent LAST child of this tabpanel, so
     its content now reliably reaches the cap; the cap is trimmed from 136 to
     keep the docked panel within the same budget with the bar present. */
  .side-panel[data-expanded='1'] .tabpanel { max-height: 118px; }
}
@media (min-width: 900px), (min-height: 760px) {
  .panel-toggle { display: none; }
}
```

Leave the `.tabpanel` base rule (its `max-height: 160px` is changed in **Task 2**), `.history-row`, `.history-trick`, and all following rules untouched. No other rule references `data-expanded` or `panel-toggle` (grep-confirmed).

- [ ] **Step 5: Run to pass + full suite + typecheck**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS. (No unit test asserts the toggle or `data-expanded` any longer; the panel renders its active tab's content on every viewport in jsdom exactly as before.)

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/SidePanel.tsx packages/web/src/styles.css packages/web/tests/history-panel.test.tsx
git commit -m "feat(web): side panel is always expanded — remove the collapse chevron and its CSS"
```

---

### Task 2: R2 — mobile table scrolls; play column stays one screen; desktop frozen

**Files:**
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/e2e/mobile.spec.ts` (full rewrite of the single test + helpers)

**Interfaces:** No component/JSX change — `Table.tsx` already renders `<SidePanel>` as a sibling **after** `.game-col`, so the panel flows below once the root stops clamping height. The change is entirely CSS + the e2e rewrite.

**Sizing math (scrutinize this):** the root's mobile padding is `calc(6px + safe-top)` top and `calc(6px + safe-bottom)` bottom = `12px + safe-top + safe-bottom` total vertical. To make `.game-col` hold exactly one visual viewport, its floor is `calc(100dvh - 12px - env(safe-area-inset-top) - env(safe-area-inset-bottom))`. `.game-col` drops `flex: 1` (so it does **not** share the viewport with the panel) and `min-height: 0`; its internal `.felt-zone { flex: 1 }` still expands to fill the floored column. The root falls back to `.screen`'s `min-height: 100dvh` and grows past it once the panel is added below → the page scrolls. Anti-cutoff survives: the hand fan (last child of `.game-col`) sits at `game-col.bottom ≈ 100dvh − 6px − safe-bottom`, inside the first viewport.

- [ ] **Step 1: Rewrite the mobile e2e (helpers + the single test)**

Replace the entire contents of `packages/web/e2e/mobile.spec.ts` with:

```ts
import { expect, test } from '@playwright/test';
import { startBotGame } from './helpers';

async function noHorizontalScroll(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** R2 (round 5): the mobile table is now ALLOWED to scroll — the always-
 *  expanded panel flows below the one-screen play column. This asserts the
 *  page DOES scroll (the panel is genuinely below the fold), the inverse of
 *  Plan 9's retired noVerticalScroll. In emulation dvh === vh === innerHeight,
 *  so the dvh sizing itself is covered by CSS grep + the live iPhone checklist;
 *  this catches the below-the-fold layout. */
async function pageScrolls(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
}

async function insideViewport(page: import('@playwright/test').Page, selector: string): Promise<boolean> {
  const vp = page.viewportSize()!;
  const box = await page.locator(selector).boundingBox();
  return box !== null && box.y >= 0 && box.y + box.height <= vp.height && box.x >= 0 && box.x + box.width <= vp.width;
}

/** Every visible interactive control ≥40px on its short side, EXCEPT card
 *  faces: the fan overlaps by design and a card's exposed strip is full
 *  card height (74px) — the audit would mis-measure the overlap. */
async function auditTapTargets(page: import('@playwright/test').Page): Promise<string[]> {
  const boxes = await page.locator('button:visible:not(.card-face)').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { label: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '<unnamed>', w: r.width, h: r.height };
    }),
  );
  return boxes.filter((b) => Math.min(b.w, b.h) < 40).map((b) => `${b.label} (${Math.round(b.w)}x${Math.round(b.h)})`);
}

test('375x667: no horizontal scroll, hand fully in-viewport, always-expanded panel below the scroll', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);
  await startBotGame(page);

  // R2 anti-cutoff guarantee (survives from Plan 9): the play loop stays fully
  // within the first viewport — the hand fan's whole box, no toolbar cutoff.
  expect(await insideViewport(page, '.hand-fan')).toBe(true);

  // R2 new contract: the page IS allowed to scroll — the always-expanded panel
  // flows below the one-screen play column (reverses noVerticalScroll).
  expect(await pageScrolls(page)).toBe(true);

  // R1: the panel is always present (no toggle) and its Moves tab is docked
  // below the fold; both are in the DOM without any expand step.
  await expect(page.getByTestId('history-panel')).toBeVisible();
  await expect(page.getByTestId('panel-tab-moves')).toBeVisible();

  // Never horizontal; tap targets comfortable (the removed toggle simply no
  // longer appears in the audit; the docked tab/replay buttons stay ≥44px).
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);

  // The panel is reachable by scrolling: once scrolled into view the tab strip
  // sits fully inside the viewport.
  await page.getByTestId('history-panel').scrollIntoViewIfNeeded();
  expect(await insideViewport(page, '[role="tablist"]')).toBe(true);

  await ctx.close();
});
```

What changed vs the old file (all mandated by the spec):
- `noVerticalScroll` helper + its two uses (old L45, L57) → **deleted**; replaced by `pageScrolls` (page IS allowed to scroll) + the surviving `insideViewport('.hand-fan')` anti-cutoff check.
- The two `page.getByTestId('panel-toggle').click()` steps (old L56, L62) → **deleted** (`panel-toggle` no longer exists).
- The fan-vs-tablist non-overlap block (old L59–61) → **deleted** (the expanded-dock overlap assertion; the tablist is now below the fold, not overlapping the fan).
- `insideViewport('[role="tablist"]')` (old L52) → **moved after `scrollIntoViewIfNeeded`** (the tablist is below the fold at rest; it is in-viewport only once scrolled to).
- `noHorizontalScroll` and `auditTapTargets` → **kept** (horizontal is never allowed; tap-target law carried).

- [ ] **Step 2: Move the one-screen clamp off the root onto `.game-col`; retune the mobile tabpanel cap**

In `packages/web/src/styles.css`:

(a) Replace the base root rule + comment (currently lines 194–202):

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
```

with:

```css
/* R2 (round 5): the PLAYING table root is NO LONGER clamped to one screen.
   The play column (.game-col) holds one viewport; the always-expanded panel
   flows below it and the PAGE scrolls to reach it. Desktop (>=900px) re-clamps
   to a two-column 100dvh grid (below). Waiting/join roots (no .table-grid)
   keep the .screen min-height. Surviving anti-cutoff guarantee: the hand +
   tools stay within the first viewport (game-col floor + bottom safe-area). */
.table-screen.table-grid {
  padding: calc(6px + env(safe-area-inset-top)) 8px calc(6px + env(safe-area-inset-bottom));
}
```

(a2) The root previously carried `overflow: hidden`, which incidentally clipped the felt's absolutely-positioned centered surfaces (`.cue-banner`, `.hint`, `.trump-reveal` — all `white-space: nowrap`). With the root no longer clipping, a banner/hint string wider than the felt could push the document's horizontal scroll and fail the surviving `noHorizontalScroll` e2e assertion. Restore the guarantee explicitly on the felt itself — find the `.trick-area` rule (styles.css, the `/* the kasavu table hem … */` block) and add `overflow: clip;` to it (its existing `position: relative` already makes it the clip context for those surfaces; `clip` does not introduce a scroll container):

```css
.trick-area {
  /* …existing declarations unchanged… */
  overflow: clip;   /* R2: root no longer clips; keep centered nowrap banners off the page's x-scroll */
}
```

(b) Replace the base `.game-col` rule + comment (currently lines 468–469):

```css
/* the game column: mobile-first single column, unchanged visual order */
.game-col { display: flex; flex-direction: column; gap: 6px; flex: 1; min-height: 0; position: relative; }
```

with:

```css
/* the game column: mobile-first single column, unchanged visual order. R2:
   it holds exactly one visual viewport (minus the root's top+bottom padding
   and safe areas) so the hand + tools never fall under the Safari toolbar,
   while the panel below it pushes the page past one screen (scroll to reach
   it). No flex:1 — the column must NOT share the viewport with the panel;
   its inner .felt-zone { flex: 1 } still fills the floored column. */
.game-col {
  display: flex; flex-direction: column; gap: 6px; position: relative;
  min-height: calc(100vh - 12px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  min-height: calc(100dvh - 12px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
}
```

(c) Retune the mobile tabpanel cap (currently line 593):

```css
.tabpanel { overflow-y: auto; padding: 8px 12px; max-height: 160px; }
```

to:

```css
/* R2: on mobile the panel is below the fold and free-flowing, so the Moves
   list shows more before its own internal scroll — a taller region-scroll
   cap (was 160px). Desktop resets this to max-height:none; flex:1 below. */
.tabpanel { overflow-y: auto; padding: 8px 12px; max-height: 60vh; max-height: 60dvh; }
```

(d) Neutralize the one-viewport floor inside the HowToPlay tutorial embed. Immediately AFTER the existing tutorial override block (currently lines 692–694, ending `.tutorial-stage .screen.table-screen.table-grid { … overflow: visible; }`) add:

```css
/* the tutorial embeds a table preview — it must not inherit the R2
   one-viewport play-column floor. */
.tutorial-stage .game-col { min-height: unset; }
```

- [ ] **Step 3: Verify the desktop grid is still frozen (no edit — read-through)**

Confirm the `@media (min-width: 900px)` block (currently lines 473–483) still re-asserts **every** property the base rules loosened, so desktop is byte-identical:

```css
@media (min-width: 900px) {
  .screen.table-screen.table-grid {
    max-width: 1020px;
    display: grid; grid-template-columns: minmax(420px, 640px) 340px;
    column-gap: 16px; align-items: start;
    height: 100vh; height: 100dvh; overflow: hidden;   /* re-clamps: base no longer sets height/overflow */
  }
  .table-grid .game-col { height: calc(100vh - 24px); height: calc(100dvh - 24px); min-height: 0; }  /* overrides base min-height calc */
  .table-grid .side-panel { position: sticky; top: 12px; max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); }
  .table-grid .side-panel .tabpanel { max-height: none; flex: 1; }   /* overrides base 60dvh cap */
}
```

All three overrides win on specificity (`.table-grid .game-col` = 0,2,0 > base `.game-col` = 0,1,0; `.table-grid .side-panel .tabpanel` = 0,3,0 > base `.tabpanel` = 0,1,0; the root selector `.screen.table-screen.table-grid` = 0,3,0 inside the media block). Do not edit this block.

- [ ] **Step 4: Run the mobile e2e (both phone projects) + the unit suite + typecheck**

Run (mobile e2e, both viewports, against the DB-less staging Worker via the vite-preview proxy): `pnpm -F @kerala28/web e2e -- mobile.spec.ts`
Expected: PASS on both `mobile-375x667` and `mobile-388x745` — `pageScrolls` true (panel below the fold), `.hand-fan` inside the viewport, no horizontal scroll, tap targets ≥40px, tablist in-viewport after `scrollIntoViewIfNeeded`.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS (CSS-only change; jsdom does not lay out, so no unit test regresses).

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/styles.css packages/web/e2e/mobile.spec.ts
git commit -m "feat(web): mobile table scrolls — one-screen play column, panel below the fold"
```

---

### Task 3: R3 — ring the lead card; drop the live trick-context text

**Files:**
- Modify: `packages/web/src/components/TrickArea.tsx`
- Modify: `packages/web/src/screens/Table.tsx` (drop the now-unused `leader` prop at the call site)
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/trick-pacing.test.tsx`, `packages/web/tests/table-render.test.tsx`

**Interfaces:**
- Consumes: the existing `plays` / `ringWinner` derivations (`TrickArea.tsx:177–178`, unchanged), `posFor`.
- Removed: `TrickAreaProps.leader` (unused for rendering once the empty-felt/led text goes). `nameOf` is kept (still used by the trump-reveal at `TrickArea.tsx:250`). The `trick-context` testid is kept **only on the replay chip**.
- Added: `.lead` class on the first live play; `.trick-card.lead .card` CSS ring.

**TrickArea staging invariant (must stay green):** none of the staging/hold/sweep machinery is touched — the `revealed` state, the staging `useEffect` (`TrickArea.tsx:121–146`), the cue `useEffect` (`148–171`), `held`, `sweeping`, `data-sweep`, and the `plays`/`ringWinner` derivations (`177–178`) are all unchanged. This task edits **only** the live plays-map class expression (`216–225`), the trick-context ternary (`226–246`), and the props interface/destructure (`65–86`, `97`). The `.lead` ring is emitted **only** when `ringWinner === null` (no hold, no replay), so it never co-occurs with `.won`/`.spent` — the entire trick-pacing describe suite (hold/sweep/stage/skip/reset) is unaffected.

- [ ] **Step 1: Rewrite the two R3 unit describes to assert the ring, then verify failure**

(a) In `packages/web/tests/trick-pacing.test.tsx`, REPLACE the whole `describe('trick context — who led and the suit to follow', …)` block (currently lines 322–375) with:

```tsx
describe('lead-card ring — who led, wordless (R3)', () => {
  const lead = { seat: 1, card: '9C', afterReveal: false } as const; // leader → left for self 0
  const follow = { seat: 2, card: 'KC', afterReveal: false } as const; // → top

  it('rings the first play and only the first play; the live who-led text chip is gone', () => {
    const { container } = render(
      <TrickArea self={0} trick={[lead, follow]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
    expect(container.querySelectorAll('.trick-card.lead')).toHaveLength(1);
    expect(container.querySelector('.trick-card.pos-left')!.classList.contains('lead')).toBe(true); // leader seat 1
    expect(container.querySelector('.trick-card.pos-top')!.classList.contains('lead')).toBe(false); // follower seat 2
    expect(screen.queryByTestId('trick-context')).toBeNull(); // live "X led ♣" text removed
  });

  it('during a trick_won hold the winner ring wins — no lead ring competes', () => {
    vi.useFakeTimers(); // the trick_won useEffect arms real 1800/2220ms timers that
    //                     otherwise fire into the unmounted component (act warning).
    //                     afterEach restores real timers — same pattern as the pre-existing
    //                     hold test at trick-pacing.test.tsx:353.
    // lastTrick: winner seat 2 (partner of self 0 → top). The held trick paints
    // .won on the winner + .spent on the rest; .lead is only emitted when no
    // winner exists, so it can never co-occur.
    const cue = trickWonCue(40, 2, 5, lastTrick);
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[cue]} seats={seats} onCueDone={vi.fn()} />,
    );
    expect(container.querySelectorAll('.trick-card.lead')).toHaveLength(0);
    expect(container.querySelector('.trick-card.won')).not.toBeNull();
  });
});
```

(b) In `packages/web/tests/table-render.test.tsx`, REPLACE the whole `describe('trick context indicator', …)` block (currently lines 266–276) with:

```tsx
describe('lead-card ring (R3)', () => {
  it('playing phase with a card down: the leader’s card carries .lead; no live trick-context text', () => {
    const { container } = renderTable({
      view: playingView({ trick: [{ seat: 1, card: '9H', afterReveal: false }], trickLeader: 1 }),
      seats: mkSeats(),
      legal: [],
    });
    expect(container.querySelector('.trick-card.lead')).not.toBeNull();
    expect(screen.queryByTestId('trick-context')).toBeNull(); // live who-led chip removed
  });

  it('bidding phase: no lead ring, no trick-context chip', () => {
    const { container } = renderTable({ view: mkView(), seats: mkSeats() });
    expect(container.querySelector('.trick-card.lead')).toBeNull();
    expect(screen.queryByTestId('trick-context')).toBeNull();
  });
});
```

(`renderTable`, `playingView`, `mkView`, `mkSeats`, `screen` are already imported in `table-render.test.tsx`; `renderTable` returns the RTL result, so `const { container } = renderTable(...)` is valid.)

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx tests/table-render.test.tsx`
Expected: FAIL — the `.trick-card.lead` selectors find nothing (the class does not exist yet), and the two `queryByTestId('trick-context')` null assertions currently FAIL because the live chip still renders text. Every other (pacing/hold/sweep/stage/skip and table-render seat/turn/etc.) test still passes.

- [ ] **Step 2: Implement the ring + delete the live chip in TrickArea.tsx**

(a) Remove `leader` from the props interface (currently lines 70–72) — delete these three lines:

```tsx
  /** Server-said leader of the trick in progress (view.trickLeader). null
   *  hides the empty-felt "X leads" chip (pre-playing phases). */
  leader?: Seat | null;
```

(b) Remove `leader = null` from the destructure — line 97 becomes:

```tsx
export function TrickArea({ self, trick, cues, seats, onCueDone, children, replay = null, onExitReplay }: TrickAreaProps) {
```

(c) In the **live** plays map (currently lines 216–225), add the `.lead` class for the first play when no winner ring is present. Replace:

```tsx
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

with:

```tsx
        : plays.map((p) => (
            <div
              key={`${p.seat}-${p.card}`}
              class={`trick-card pos-${posFor(self, p.seat)}${
                ringWinner === null
                  ? p.seat === plays[0]!.seat
                    ? ' lead' // wordless: ring the leader's card for the trick's duration
                    : ''
                  : p.seat === ringWinner
                    ? ' won'
                    : ' spent'
              }`}
            >
              <Card card={p.card} />
            </div>
          )))}
```

(`.lead` is emitted only in the `ringWinner === null` branch — live, no hold, no replay — so `.won` always takes precedence during the hold, per spec. `plays[0]!` is safe: it is evaluated only inside `.map`, i.e. when `plays` is non-empty.)

(d) Delete the live trick-context chip and keep only the replay chip. Replace the whole ternary (currently lines 226–246):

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
```

with (replay chip only):

```tsx
      {replay !== null && (
        <div class="trick-context replay-chip" data-testid="trick-context" role="status">
          <span>Replay · {replay.label}</span>
          <span class="replay-hint">Live ↗</span>
        </div>
      )}
```

Leave the imports untouched: `SUIT_GLYPH` and `SUIT_COLOR` are still used by `cueText` (`TrickArea.tsx:44`) and the trump-reveal glyph (`249`); `suitOf`, `cardLabel`, `nameOf` are all still used elsewhere.

- [ ] **Step 3: Drop the `leader` prop at the Table.tsx call site**

In `packages/web/src/screens/Table.tsx`, DELETE the `leader` line from the `<TrickArea>` call (currently line 394):

```tsx
            leader={view.phase === 'playing' ? view.trickLeader : null}
```

The call site keeps `self`, `trick`, `cues`, `seats`, `onCueDone`, `replay`, `onExitReplay`, and the plate children.

- [ ] **Step 4: CSS — delete the dead lead-suit rules; add the static lead ring**

In `packages/web/src/styles.css`:

(a) DELETE the `.lead-suit` rules (currently lines 306–308 — no longer rendered):

```css
.trick-context .lead-suit { font-size: 0.9rem; text-transform: none; letter-spacing: 0; }
.trick-context .lead-suit.red { color: var(--card-red-lift); }  /* two-reds rule: dark substrate */
.trick-context .lead-suit.black { color: var(--paper); }
```

**Keep** the `.trick-context` base block (currently lines 298–305) — the replay chip (`.trick-context.replay-chip`, lines 317–318) reuses its pill positioning/background. Only update its comment (line 298) from `/* who led + the suit to follow … */` to:

```css
/* trick-context pill base — now used ONLY by the replay chip (the live
   who-led text was replaced by the .lead card ring below) */
```

(b) ADD the static lead ring next to the winner ring. Immediately AFTER the `.trick-card.spent` rule (currently line 332) insert:

```css
/* lead card: a static gold ring marking who led — wordless (replaces the old
   "X led ♣" text chip). Composes with the staging/hold/sweep system: it
   appears with the card's mount and is gone when the sweep clears it; its
   box-shadow never interpolates (no-animated-box-shadow). Emitted ONLY while
   no winner ring exists, so .won never competes. Distinct from --ring-win
   (kasavu + lamp glow): a plain 2px --accent ring, so lead != win. */
.trick-card.lead .card { box-shadow: var(--edge-hi), 0 0 0 2px var(--accent); z-index: 1; }
```

(The reduced-motion blanket kill at line 702 does not touch this — the ring is not animated. Two-reds rule is unaffected — no suit glyph remains in the live path; the ring is a box-shadow.)

- [ ] **Step 5: Run to pass, then the full suite + typecheck**

Run: `pnpm -F @kerala28/web exec vitest run tests/trick-pacing.test.tsx tests/table-render.test.tsx tests/replay-felt.test.tsx`
Expected: PASS. `replay-felt.test.tsx` (the replay chip's `trick-context` testid, "Replay · Trick 1 — Hand 1" + "Live ↗") is untouched by construction — the replay branch is unchanged and still carries the `trick-context` testid.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS. Typecheck confirms no caller still passes `leader` (the only two were `Table.tsx:394`, removed, and the dying trick-pacing/table-render tests, replaced).

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/TrickArea.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/trick-pacing.test.tsx packages/web/tests/table-render.test.tsx
git commit -m "feat(web): ring the lead card, drop the live trick-context text chip"
```

---

### Task 4: R4 — Home identity block (sign-in link → guest caption → Name)

**Files:**
- Modify: `packages/web/src/components/NameBox.tsx`
- Modify: `packages/web/src/screens/Home.tsx`
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/name-box.test.tsx`, `packages/web/tests/home.test.tsx`

**Seam (scrutinize this):** the sign-in link + guest caption are **lifted into `NameBox`**, the only component that already knows `anonymous` (it fetches `getMe` on mount and returns `null` for non-anonymous users). A new optional `onSignIn?: () => void` prop keeps `NameBox` navigation-agnostic and doubles as the "show the block" gate:
- **Home** passes `onSignIn={() => navigate({ name: 'profile' })}` → link + caption render (when `tokens.signIn.available`), in order **link → caption → Name**, above the field.
- **The invite join gate** (`Table.tsx:240`) passes **no** `onSignIn` → neither link nor caption renders there (correct: sign-in must not appear mid-join).
- The caption is additionally gated on `tokens.signIn.available`, so it never shows on guest-only builds.
- Because `NameBox` returns `null` for non-anonymous users, a signed-in user sees **nothing** — which also fixes a latent bug where Home previously showed "Have an account? Sign in" to already-signed-in supabase users.

This removes the standalone `signin-link` from `Home.tsx`; the `signin-link` testid is preserved on the button in its new home, and `guest-caption` is added.

- [ ] **Step 1: Update the NameBox + Home tests, then verify failure**

(a) In `packages/web/tests/name-box.test.tsx`, ADD a new describe (place it directly after the existing `describe('NameBox', …)` block, before the `Table join gate` describe). `stubApi()` in this file already returns an anonymous `getMe`; `stubTokens` has `signIn.available: false`:

```tsx
describe('NameBox — guest sign-in block (R4)', () => {
  const signinTokens = (rename = vi.fn(async () => ({ ok: true as const }))) => ({
    ...stubTokens(rename),
    kind: 'supabase' as const,
    signIn: { available: true, withEmail: vi.fn(async () => ({ ok: false })) },
  });

  it('for an anonymous guest on a sign-in-capable build, renders sign-in link -> guest caption -> Name, in order', async () => {
    const onSignIn = vi.fn();
    render(<NameBox api={stubApi()} tokens={signinTokens()} onSignIn={onSignIn} />);
    await screen.findByTestId('name-box');
    const link = screen.getByTestId('signin-link');
    const caption = screen.getByTestId('guest-caption');
    const input = screen.getByLabelText('Name');
    // DOM order: link before caption before the Name input
    expect(link.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(caption.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => screen.getByTestId('signin-link').click());
    expect(onSignIn).toHaveBeenCalled();
  });

  it('omits the sign-in link + caption at the join gate (no onSignIn) even on a sign-in-capable build', async () => {
    render(<NameBox api={stubApi()} tokens={signinTokens()} />);
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();
  });

  it('omits the guest caption on a guest-only build (signIn unavailable) even with onSignIn', async () => {
    render(<NameBox api={stubApi()} tokens={stubTokens()} onSignIn={vi.fn()} />);
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();
  });
});
```

(b) In `packages/web/tests/home.test.tsx`, REPLACE the existing `it('shows "Have an account? Sign in" only when sign-in is available; it navigates to Profile', …)` (currently lines 145–160) with a version that mounts NameBox with an anonymous `getMe` (the default `stubApi()` in this file returns a network failure, so NameBox would render `null`):

```tsx
  it('shows the sign-in link + guest caption above Name only when sign-in is available; the link navigates to Profile', async () => {
    const navigate = vi.fn();
    const anonApi = () =>
      stubApi({
        getMe: vi.fn(async () => ({
          ok: true as const,
          value: { playerId: 'p1', handle: 'Guest-AB12', isAnonymous: true, records: [], ratings: [] },
        })),
      });

    // guest-only build (signIn unavailable): Name renders, but no link/caption
    const { rerender } = render(
      <Home api={anonApi()} tokens={stubTokens} navigate={navigate} session={null} saveSession={vi.fn()} />,
    );
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();

    // sign-in-capable build: link + caption appear; the link navigates to profile
    const signinTokens: TokenProvider = {
      ...stubTokens,
      kind: 'supabase',
      signIn: { available: true, withEmail: vi.fn(async () => ({ ok: false })) },
    };
    rerender(<Home api={anonApi()} tokens={signinTokens} navigate={navigate} session={null} saveSession={vi.fn()} />);
    const link = await screen.findByTestId('signin-link');
    expect(screen.getByTestId('guest-caption')).toBeTruthy();
    act(() => link.click());
    expect(navigate).toHaveBeenCalledWith({ name: 'profile' });
  });
```

(`home.test.tsx` already imports `render`, `screen`, `waitFor`, `act`, and the `TokenProvider` type.)

Run: `pnpm -F @kerala28/web exec vitest run tests/name-box.test.tsx tests/home.test.tsx`
Expected: FAIL — `NameBox` has no `onSignIn` prop and renders no `signin-link`/`guest-caption`; Home no longer being the owner means the new ordering/caption assertions fail. (A TS error on the `onSignIn` prop is also expected until Step 2.)

- [ ] **Step 2: Lift the link + caption into NameBox**

In `packages/web/src/components/NameBox.tsx`:

(a) Extend the props interface:

```tsx
export interface NameBoxProps {
  api: Api;
  tokens: TokenProvider;
  /** When provided AND the build is sign-in-capable (tokens.signIn.available),
   *  NameBox renders a "Have an account? Sign in" link + a guest caption ABOVE
   *  the Name field (Home identity block). Omitted at the invite join gate, so
   *  neither shows there. Navigation-agnostic — the caller decides the target. */
  onSignIn?: () => void;
}
```

(b) Destructure it:

```tsx
export function NameBox({ api, tokens, onSignIn }: NameBoxProps) {
```

(c) Replace the returned single `.name-box` div with a fragment that puts the link + caption first (state, effect, the `if (saved === null || !anonymous) return null;` guard, and `save` are all unchanged):

```tsx
  return (
    <>
      {onSignIn !== undefined && tokens.signIn.available && (
        <>
          <button class="btn ghost signin-link" data-testid="signin-link" onClick={onSignIn}>
            Have an account? Sign in
          </button>
          <p class="muted guest-caption" data-testid="guest-caption">
            Playing as a guest — sign in or sign up to record your stats.
          </p>
        </>
      )}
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
    </>
  );
```

- [ ] **Step 3: Remove the standalone signin-link from Home; pass `onSignIn`**

In `packages/web/src/screens/Home.tsx`:

(a) Change the NameBox mount (currently line 58) to pass the navigation callback:

```tsx
      <NameBox api={api} tokens={tokens} onSignIn={() => navigate({ name: 'profile' })} />
```

(b) DELETE the standalone sign-in link block (currently lines 60–64):

```tsx
      {tokens.signIn.available && (
        <button class="btn ghost signin-link" data-testid="signin-link" onClick={() => navigate({ name: 'profile' })}>
          Have an account? Sign in
        </button>
      )}
```

Leave `Table.tsx:240` (`<NameBox api={api} tokens={tokens} />`, the invite join gate) **unchanged** — no `onSignIn`, so no link/caption there.

- [ ] **Step 4: CSS — a small caption rule**

In `packages/web/src/styles.css`, add near the `.name-box` rules (the `.name-box` block already exists):

```css
.guest-caption { margin: -2px 0 0; text-align: center; font-size: var(--fs-xs); }
```

(The `signin-link` button reuses the existing `.btn.ghost` styling verbatim — its tap target is already ≥44px; no new rule needed.)

- [ ] **Step 5: Run to pass, then the full suite + typecheck**

Run: `pnpm -F @kerala28/web exec vitest run tests/name-box.test.tsx tests/home.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS. (The join-gate NameBox in `name-box.test.tsx`'s `Table join gate` describe passes no `onSignIn` → no link/caption → its markup-independent assertions are unaffected. Profile's sign-in UI is a different component/testid and is untouched.)

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/components/NameBox.tsx packages/web/src/screens/Home.tsx packages/web/src/styles.css packages/web/tests/name-box.test.tsx packages/web/tests/home.test.tsx
git commit -m "feat(web): Home identity block — sign-in link, guest caption, then Name"
```

---

### Task 5: Whole-suite verification + live kerala28.com checklist

**Files:** none (verification only).

- [ ] **Step 1: Confirm server/engine untouched**

Run: `git diff --stat main -- packages/server packages/engine`
Expected: empty output (client-only law).

- [ ] **Step 2: Root typecheck + full unit suite**

Run: `pnpm -F @kerala28/web typecheck && pnpm -F @kerala28/web test`
Expected: all green. Spot-check the touched files' tests: `history-panel` (toggle test gone, tab wiring + docked-panel intact), `trick-pacing` + `table-render` (lead ring + no live chip; the whole staging/hold/sweep suite still green), `replay-felt` (replay chip's `trick-context` intact), `name-box` + `home` (R4 ordering/gating).

- [ ] **Step 3: Full e2e vs staging (client-only — NO staging redeploy)**

The Playwright `webServer` builds the web client with empty `VITE_API_URL`/`VITE_SUPABASE_*` and serves it via `vite preview`, proxying the existing DB-less **staging** Worker (guest auth path). No `deploy:staging` is run — this is a client-only change.
Run: `pnpm -F @kerala28/web e2e`
Expected: all specs green across `desktop`, `mobile-375x667`, `mobile-388x745` — including the rewritten `mobile.spec.ts` (page scrolls, hand-fan in-viewport, panel reachable after scroll, no toggle) and the untouched `bot-game`, `queue-handoff`, `reconnect`, `replaced`, `resign`, `sw-lifecycle` specs (none reference `panel-toggle`, `trick-context`, `noVerticalScroll`, or the Home identity order).

- [ ] **Step 4: Deploy, then live kerala28.com checklist (incl. real iPhone)**

Deploy the client (`pnpm run deploy`, root — the SW update pill still gates between games). Then verify on live kerala28.com:

1. **Real iPhone — Safari, toolbar VISIBLE:** start a bot game seated so bots play; the hand fan and tools are fully visible, **not** cut off under the Safari toolbar; scrolling down reveals the always-expanded Moves/Info panel below the play area.
2. **Real iPhone — Safari, toolbar RETRACTED (after scroll):** same — hand + tools remain fully reachable at the top; no chevron/collapse anywhere.
3. **Installed PWA (iPhone home-screen):** same two checks — hand not cut off, page scrolls to the panel, panel always expanded.
4. **Lead-card ring:** during live play the leader's card carries a subtle gold ring (distinct from the kasavu winner ring), and there is **no** "X led ♣" text chip; the replay chip still shows "Replay · … Live ↗" when browsing history.
5. **Desktop (≥900px):** unchanged — wide felt + sticky tabbed right panel, both internally scrolling.
6. **Home order:** for a guest on a sign-in-capable build, the identity block reads top-to-bottom **"Have an account? Sign in" → guest caption → Name field**; when signed in the whole block disappears; on a guest-only build the caption does not appear.
7. No console errors.

---

## Decisions a verifier should scrutinize

- **R2 sizing math (Task 2, Step 2b):** `.game-col` floor `calc(100dvh − 12px − safe-top − safe-bottom)` must equal the root's inner content height for exactly one viewport (root padding is `6px + safe-top` top and `6px + safe-bottom` bottom = 12px + safe areas). `.game-col` drops `flex: 1` — that is load-bearing: with `flex: 1` it would share the viewport with the panel and the page would NOT scroll (panel above the fold). The hand fan is the last child of `.game-col`, so its box bottom ≈ `100dvh − 6px − safe-bottom`, inside the first viewport (the anti-cutoff guarantee the e2e's `insideViewport('.hand-fan')` pins).
- **Desktop freeze (Task 2, Step 3):** the `@media (min-width: 900px)` block must re-assert every property the base rules loosened (`height`/`overflow` on the root; `min-height: 0` on `.game-col`; `max-height: none; flex: 1` on the tabpanel). Verify all three still win on specificity — desktop must be byte-identical.
- **Tutorial embed (Task 2, Step 2d):** the new `.tutorial-stage .game-col { min-height: unset; }` prevents the HowToPlay preview from inheriting the one-viewport floor. Without it the embed becomes ≥100dvh tall.
- **Mobile tabpanel cap (Task 2, Step 2c):** `max-height: 60dvh` (was 160px) is a deliberate choice — a taller region-scroll cap so the below-the-fold panel shows more Moves before its own internal scroll, while keeping the sticky replay-bar behavior. An alternative (uncapped/content-height) was rejected to preserve the region-scroll model and bound page height.
- **R4 seam (Task 4):** lifting the link + caption into `NameBox` (vs. Home learning `anonymous`) is the cleaner seam — a single `getMe`, guaranteed ordering, and it fixes the latent bug of showing "Have an account? Sign in" to already-signed-in users. The gate is `onSignIn !== undefined && tokens.signIn.available`: Home passes `onSignIn`, the invite join gate omits it. Confirm the join gate shows the Name field but never the link/caption, and that the Home test now mounts NameBox with an anonymous `getMe` (the file's default stub returns a network failure → `null`).
- **`.lead` vs `.won` (Task 3):** `.lead` is emitted only when `ringWinner === null`, so it never co-occurs with `.won`/`.spent`; precedence is structural, not CSS-specificity. Verify the ring is a **static** box-shadow (no interpolation) and that no staging/hold/sweep line in `TrickArea.tsx` was touched.
- **`trick-context` testid duality (Task 3):** after R3 the `trick-context` testid exists **only** on the replay chip. The `queryByTestId('trick-context')` null assertions in the new trick-pacing/table-render tests rely on rendering non-replay cases; `replay-felt.test.tsx` still finds it on the replay chip. Confirm the replay chip was not renamed.
</content>
</invoke>
