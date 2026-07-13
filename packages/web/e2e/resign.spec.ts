import { expect, test } from '@playwright/test';

test('resign mid-match: leaver goes home with no rejoin banner; peers see BOT (left); bots play on', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  // A creates a friends table; B joins by invite URL; A fills bots (reconnect.spec setup, verbatim).
  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(a.locator('.joined-list li')).toHaveCount(2, { timeout: 30_000 });
  await a.getByTestId('fill-bots').click();
  await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
  // B (seat 1) resigns through the confirm step.
  await b.getByTestId('leave-game').click();
  await expect(b.getByTestId('leave-confirm')).toBeVisible();
  await b.getByTestId('leave-confirm-yes').click();
  // B lands on Home with NO rejoin banner (session cleared — the haunting is over).
  await expect(b.getByRole('button', { name: /Play now/ })).toBeVisible({ timeout: 15_000 });
  await expect(b.getByTestId('rejoin-banner')).toHaveCount(0);
  // A sees the honest permanent chip, and the game continues around them.
  await expect(a.getByTestId('seat-1')).toContainText('BOT (left)', { timeout: 30_000 });
  await expect(a.locator('.hand-fan')).toBeVisible();
  await ctxA.close();
  await ctxB.close();
});
