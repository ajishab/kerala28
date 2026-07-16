import { expect, type Page } from '@playwright/test';

/** Start a solo bot game from Home: "Play now" creates a format-1 table and
 *  fills bots before navigating (Home.tsx createAndGo). Resolves once the
 *  table has a live view (the player's hand fan is rendered). */
export async function startBotGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play now' }).click();
  await expect(page).toHaveURL(/#\/t\//, { timeout: 30_000 });
  await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
}

/** Drive a seat to the MatchEnd overlay using ONLY legal-derived affordances:
 *  whatever control the server's `legal` array caused to render is what gets
 *  clicked (Global Constraint: no client rules). Affordances can vanish
 *  between the visibility check and the click when bots move — the
 *  .catch(() => undefined) swallows that race and the loop re-reads the DOM. */
export async function playToMatchEnd(page: Page): Promise<void> {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    if (await page.getByTestId('match-end').isVisible()) return;
    // between-hands overlay (multi-hand formats)
    const cont = page.getByRole('button', { name: 'Continue' });
    if (await cont.isVisible()) {
      await cont.click().catch(() => undefined);
      continue;
    }
    // bidding: pass when the engine offers it, else send the minimum bid
    if (await page.getByTestId('bid-pass').isVisible()) {
      await page.getByTestId('bid-pass').click().catch(() => undefined);
      continue;
    }
    if (await page.getByTestId('bid-send').isVisible()) {
      await page.getByTestId('bid-send').click().catch(() => undefined);
      continue;
    }
    // trump selection: first offered card, then confirm
    const trumpCard = page.locator('[data-testid="trump-picker"] button.card-face').first();
    if (await trumpCard.isVisible()) {
      await trumpCard.click().catch(() => undefined);
      await page.getByTestId('trump-confirm').click().catch(() => undefined);
      continue;
    }
    // second bid ("Go to Honours?"): decline — the safe, always-legal choice
    const secondBidNo = page.getByTestId('second-bid-no');
    if (await secondBidNo.isVisible()) {
      await secondBidNo.click().catch(() => undefined);
      continue;
    }
    // playing: only legal cards render as <button> in the fan (Card.tsx)
    const playable = page.locator('.hand-fan button.card-face').first();
    if (await playable.isVisible()) {
      await playable.click().catch(() => undefined);
      continue;
    }
    await page.waitForTimeout(150);
  }
  throw new Error('did not reach MatchEnd within 150s');
}
