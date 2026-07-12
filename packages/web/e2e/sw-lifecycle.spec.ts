import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { playToMatchEnd, startBotGame } from './helpers';

const SW_PATH = fileURLToPath(new URL('../dist/sw.js', import.meta.url));

test('a waiting SW never activates mid-hand; it applies at match_complete via reload', async ({ browser }) => {
  test.skip(process.env.K28_E2E_BASE_URL !== undefined, 'mutates local dist/sw.js — local preview runs only');
  test.setTimeout(300_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await startBotGame(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 60_000 });

  const original = readFileSync(SW_PATH, 'utf8');
  try {
    // publish a byte-different worker, then ask the registration to update
    writeFileSync(SW_PATH, `${original}\n// e2e-update-${Date.now()}\n`);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    });
    // a REAL waiting worker exists; the app flags it…
    await page.waitForFunction(
      async () => (await navigator.serviceWorker.getRegistration())?.waiting != null,
      undefined,
      { timeout: 60_000 },
    );
    await expect(page.getByText('Update ready — applies after this game')).toBeVisible({ timeout: 15_000 });
    // …but MUST NOT activate mid-hand: still waiting after a grace period,
    // and no reload happened (the marker survives)
    await page.evaluate(() => {
      (window as unknown as { __e2eMarker?: boolean }).__e2eMarker = true;
    });
    await page.waitForTimeout(3_000);
    expect(
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting != null),
    ).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker)).toBe(true);

    // boundary: at match_complete the gate opens → skip-waiting → controller
    // change → reload (the marker vanishes). The reload can interrupt the
    // driver's final DOM polls — that race is expected and tolerated.
    await playToMatchEnd(page).catch(() => undefined);
    await page.waitForFunction(
      () => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker === undefined,
      undefined,
      { timeout: 90_000 },
    );
    await page.waitForFunction(
      async () => (await navigator.serviceWorker.getRegistration())?.waiting == null,
      undefined,
      { timeout: 30_000 },
    );
    // post-reload the session rejoins the finished table
    await expect(page.getByTestId('match-end')).toBeVisible({ timeout: 30_000 });
  } finally {
    writeFileSync(SW_PATH, original);
  }
  await ctx.close();
});
