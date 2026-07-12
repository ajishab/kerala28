import { expect, test } from '@playwright/test';

test('four contexts through the ranked queue land on the same table', async ({ browser }) => {
  test.setTimeout(300_000);
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  await Promise.all(
    pages.map(async (p) => {
      await p.goto('/');
      await p.getByRole('button', { name: 'Short match queue' }).click();
      await expect(p.getByText('Finding players near your rating…')).toBeVisible({ timeout: 30_000 });
    }),
  );
  // the Matchmaker forms a table and every socket gets { type: 'matched' } —
  // each Queue screen saves the session and navigates
  await Promise.all(pages.map((p) => expect(p).toHaveURL(/#\/t\//, { timeout: 120_000 })));
  const codes = pages.map((p) => p.url().split('#/t/')[1]!);
  expect(new Set(codes).size).toBe(1); // same table for all four
  // ranked tables are pre-seeded and auto-start: everyone renders a hand
  await Promise.all(pages.map((p) => expect(p.locator('.hand-fan')).toBeVisible({ timeout: 60_000 })));
  await Promise.all(contexts.map((c) => c.close()));
});
