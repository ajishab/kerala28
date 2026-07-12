import { expect, test } from '@playwright/test';
import { playToMatchEnd, startBotGame } from './helpers';

test('spec §6: two browser contexts each play a bot game to MatchEnd', async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await Promise.all([startBotGame(a), startBotGame(b)]);

  for (const page of [a, b]) {
    // Redaction: cards render only for self — opponent badges show counts,
    // never faces (SeatView structurally excludes other hands).
    for (const seat of [1, 2, 3]) {
      const badge = page.getByTestId(`seat-${seat}`);
      await expect(badge).toContainText(/cards/);
      await expect(badge.locator('.card-face')).toHaveCount(0);
    }
    // CALL TRUMP appears only when the engine offers it — never in bidding.
    if (await page.getByTestId('bid-sheet').isVisible()) {
      await expect(page.getByTestId('calltrump')).toHaveCount(0);
    }
  }

  await Promise.all([playToMatchEnd(a), playToMatchEnd(b)]);
  await expect(a.getByTestId('match-end')).toBeVisible();
  await expect(b.getByTestId('match-end')).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
