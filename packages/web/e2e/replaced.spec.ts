import { expect, test } from '@playwright/test';
import { startBotGame } from './helpers';

test('dual tab: first tab gets the 4000 "Playing elsewhere" overlay; take-over swaps back', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext(); // ONE context: both tabs share the guest token + session
  const tab1 = await ctx.newPage();
  await startBotGame(tab1);
  const tab2 = await ctx.newPage();
  await tab2.goto(tab1.url());
  await expect(tab2.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
  // the DO closed tab1's socket with code 4000 'replaced' — terminal, full overlay
  await expect(tab1.getByTestId('replaced-overlay')).toBeVisible({ timeout: 15_000 });
  await expect(tab1.getByTestId('replaced-overlay')).toContainText('Playing elsewhere');
  // deliberate take-over re-enters from the terminal state and evicts tab2
  await tab1.getByRole('button', { name: 'Take over here' }).click();
  await expect(tab1.getByTestId('replaced-overlay')).toBeHidden({ timeout: 15_000 });
  await expect(tab1.locator('.hand-fan')).toBeVisible({ timeout: 15_000 });
  await expect(tab2.getByTestId('replaced-overlay')).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});
