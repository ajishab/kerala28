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
