import { expect, test } from '@playwright/test';
import { startBotGame } from './helpers';

async function noHorizontalScroll(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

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

test('375x667: no horizontal scroll and comfortable tap targets on Home and at the table', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);
  await startBotGame(page);
  // R1: the play loop never sits below the fold — no page scroll, and the
  // hand fan's full box is inside the visual viewport.
  expect(await noVerticalScroll(page)).toBe(true);
  expect(await insideViewport(page, '.hand-fan')).toBe(true);
  // Always-open history: docked in-flow below the table UI — present at
  // 375x667 without any toggle, and it must not widen the page.
  await expect(page.getByTestId('history-panel')).toBeVisible();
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
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);
  await ctx.close();
});
