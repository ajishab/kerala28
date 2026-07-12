import { expect, test, type BrowserContext, type WebSocketRoute } from '@playwright/test';
import { startBotGame } from './helpers';

/** context.setOffline() cannot sever an established WebSocket in Chromium
 *  (verified: heartbeat ping out, no pong, socket.ts ws.close() at the 8s
 *  pong timeout — and no close/error event ever fires; only fetch() is cut).
 *  So network drops are simulated at the WS layer: every table socket is
 *  proxied through the test. drop() severs the live pair — the page gets a
 *  REAL close event (4002 = non-terminal for socket.ts, whose terminal codes
 *  are 4000, 4001, and 1000+'matched') and runs its genuine reconnect path,
 *  while the real server sees the disconnect and starts its 60s window.
 *  blocked=true refuses NEW connections (closed on arrival), so reconnect
 *  attempts fail while "offline" even when the guest token needs no fetch. */
interface WsTap {
  blocked: boolean;
  /** Sever the current proxied pair — page AND real server both see a close. */
  drop(): void;
}

async function tapTableWs(ctx: BrowserContext): Promise<WsTap> {
  let pair: { client: WebSocketRoute; server: WebSocketRoute } | null = null;
  const tap: WsTap = {
    blocked: false,
    drop() {
      const p = pair;
      pair = null;
      p?.client.close({ code: 4002, reason: 'e2e-drop' });
      p?.server.close({ code: 4002, reason: 'e2e-drop' });
    },
  };
  // Must be installed BEFORE the page navigates to the table.
  await ctx.routeWebSocket(/\/api\/tables\/[^/]+\/ws/, (ws) => {
    if (tap.blocked) {
      ws.close({ code: 4002, reason: 'e2e-blocked' });
      return;
    }
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => ws.send(m));
    pair = { client: ws, server };
  });
  return tap;
}

test.describe('reconnect matrix', () => {
  test('offline mid-hand shows the overlay; back online resyncs silently into the same game', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext();
    const tap = await tapTableWs(ctx);
    const page = await ctx.newPage();
    await startBotGame(page);
    await page.evaluate(() => {
      (window as unknown as { __e2eMarker?: boolean }).__e2eMarker = true; // reload detector
    });
    // Going offline takes BOTH layers: setOffline flips navigator.onLine
    // (the offline-overlay branch) and fails token fetches; blocked+drop()
    // severs the live socket, which setOffline alone cannot do.
    tap.blocked = true;
    await ctx.setOffline(true);
    tap.drop();
    await expect(page.getByTestId('offline-overlay')).toBeVisible({ timeout: 15_000 });
    tap.blocked = false;
    await ctx.setOffline(false); // 'online' event → Table's fastReconnect → reconnectNow()
    // silent resync: overlay clears, the same table view is back, no rejoin
    // UI, no reload (the marker survives)
    await expect(page.getByTestId('offline-overlay')).toBeHidden({ timeout: 20_000 });
    await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker)).toBe(true);
    await ctx.close();
  });

  test('a brief blip never flashes the reconnect pill (G3: 1.5s threshold)', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext();
    const tap = await tapTableWs(ctx);
    const page = await ctx.newPage();
    await startBotGame(page);
    // blocked stays false: the close event puts socket.ts on its REAL
    // reconnect path (status 'reconnecting' → reconnectingSince is set) and
    // the very next attempt proxies straight back through — first backoff
    // delay is random()*250ms, comfortably inside the pill's 1.5s threshold.
    tap.drop();
    // the pill must NEVER appear — poll for 2s to assert "never", not "not yet"
    for (let i = 0; i < 10; i++) {
      expect(await page.getByTestId('reconnect-pill').count()).toBe(0);
      await page.waitForTimeout(200);
    }
    await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 20_000 });
    await ctx.close();
  });

  test('>60s away: the bot takes the seat (BOT (away)); reconnecting reclaims it', async ({ browser }) => {
    test.slow(); // real 60s server-side reconnect window — no way to shrink it via the public API
    test.setTimeout(360_000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const tapB = await tapTableWs(ctxB); // only B's sockets are tapped; A stays untouched
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    // A creates a friends table (format 1); B joins by invite URL; A fills bots.
    // B stalling keeps the match alive during its offline window: the server
    // auto-plays at most one move per 45s turn timeout for a stalled human.
    await a.goto('/');
    await a.getByRole('button', { name: 'Play with friends' }).click();
    await a.getByRole('button', { name: /Single hand/ }).click();
    await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
    const code = (await a.getByTestId('table-code').textContent())!.trim();
    await b.goto(`/#/t/${code}`);
    await expect(b.getByTestId('table-code')).toBeVisible({ timeout: 30_000 });
    // b's table-code renders optimistically before its joinTable() HTTP call
    // resolves server-side, so waiting on it alone races fill-bots against
    // B's actual seat reservation — wait for A's own joined-list (populated
    // only by a real server broadcast) to reflect two occupied seats before
    // filling the rest with bots.
    await expect(a.locator('.joined-list li')).toHaveCount(2, { timeout: 30_000 });
    await a.getByTestId('fill-bots').click();
    await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
    await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
    // B (seat 1 — second join) drops for longer than the 60s reconnect
    // window. blocked=true closes every reconnect attempt on arrival, so the
    // DO's window elapses and it hands the seat to a bot.
    tapB.blocked = true;
    tapB.drop();
    await expect(a.getByTestId('seat-1')).toContainText('BOT (away)', { timeout: 120_000 });
    // B returns: the next backoff attempt (cap 8s) proxies through to the
    // real server; handleWs clears botControlled — the seat is reclaimed
    tapB.blocked = false;
    await expect(a.getByTestId('seat-1')).not.toContainText('BOT (away)', { timeout: 30_000 });
    await expect(b.getByTestId('match-end').or(b.locator('.hand-fan')).first()).toBeVisible({ timeout: 30_000 });
    await ctxA.close();
    await ctxB.close();
  });
});
