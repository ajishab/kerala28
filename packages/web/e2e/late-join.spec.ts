import { expect, test } from '@playwright/test';
import { playToMatchEnd } from './helpers';

test('late-join ON: a latecomer takes a bot seat, everyone sees the banner, and the joiner plays out', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  // A creates a friends table (single hand), ticks "let friends join late", fills bots alone.
  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await a.getByTestId('allow-late-join').locator('input').check();
  await a.getByTestId('fill-bots').click();
  await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 }); // A is in a live match

  // B opens the invite AFTER the start → the join gate offers a takeover picker.
  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(b.getByTestId('takeover-picker')).toBeVisible({ timeout: 30_000 });
  const takeBtn = b.locator('[data-testid^="take-seat-"]').first();
  await expect(takeBtn).toBeVisible();
  await takeBtn.click();
  // R-notify FIRST: the "took over" toast auto-expires after TOAST_MS (2.5s,
  // Toasts.tsx), so assert it immediately after the click — BEFORE any long wait
  // — or it is gone by the time we look.
  await expect(a.locator('.toast')).toContainText('took over', { timeout: 10_000 });
  await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 }); // took the seat, hand already dealt

  // The taken-over game must not wedge — but it also must be DRIVEN to completion.
  // Two idle-capable humans are now at the table: A at seat 0 (connected, never
  // disconnects) and B at seat 1 (the joiner). Friends tables get the 45s
  // production turnMs (the worker create path forwards only botMs, so the DO
  // uses DEFAULT_TURN_MS=45_000) and reconnectMs 60s, so seat 0 is NEVER handed
  // to a bot — driving only B would stall ~45s on every seat-0 turn (~10/hand)
  // and blow past playToMatchEnd's 150s deadline. Drive BOTH humans concurrently,
  // exactly as bot-game.spec.ts does its two tables.
  await Promise.all([playToMatchEnd(a), playToMatchEnd(b)]);
  await expect(b.getByTestId('match-end')).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});

test('late-join OFF (default): a latecomer hits the honest closed gate, no picker', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await a.getByTestId('fill-bots').click(); // box NOT ticked → table closes on start
  await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });

  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(b.getByRole('alert')).toContainText('four players', { timeout: 30_000 }); // apiErrorCopy('table_full')
  await expect(b.getByTestId('takeover-picker')).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});
