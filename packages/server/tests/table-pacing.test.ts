import { describe, expect, it, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

// All-bot init: handleInit pre-seeds 4 bot seats and startGame() runs the whole
// format-1 match inside the awaited /init — so wall-clock elapsed measures
// runBots pacing exactly, with zero websockets or human turns involved.
const botPlayers = [
  { isBot: true, handle: 'Pathrose' },
  { isBot: true, handle: 'Thankachen' },
  { isBot: true, handle: 'Kuriakose' },
  { isBot: true, handle: 'Thankamma' },
];

async function timeAllBotMatch(tableId: string, timings?: object): Promise<number> {
  const stub = stubFor(tableId);
  const t0 = Date.now();
  const res = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId, format: 1, rated: false, players: botPlayers, ...(timings ? { timings } : {}) }),
  });
  expect(res.status).toBe(200);
  return Date.now() - t0;
}

describe('bot think-delay pacing (timings.botMs)', () => {
  it('omitted botMs defaults to 0 — an all-bot match completes near-instantly (test suites stay fast)', async () => {
    expect(await timeAllBotMatch('pace-default')).toBeLessThan(3_000);
  });

  it('botMs spaces every bot move: a format-1 hand is >= 37 moves (4 bids/passes + trump set + 32 plays)', async () => {
    const instant = await timeAllBotMatch('pace-base');
    const paced = await timeAllBotMatch('pace-50', { turnMs: 45_000, reconnectMs: 60_000, botMs: 50 });
    // 37 moves x 50ms = 1850ms of pure think-delay (redeals only add moves);
    // comparing against an instant baseline makes this immune to environment overhead.
    expect(paced - instant).toBeGreaterThanOrEqual(1_500);
  }, 30_000);

  it('bot-turn watchdog: instance loss mid-think-sleep cannot freeze the game', async () => {
    const stub = stubFor('pace-crash');
    // Paced all-bot match runs inside this un-awaited /init; every think-sleep
    // is a quiescent point where the runtime may drop the instance.
    const init = stub
      .fetch('https://do/init', {
        method: 'POST',
        body: JSON.stringify({
          tableId: 'pace-crash',
          format: 1,
          rated: false,
          players: botPlayers,
          timings: { turnMs: 45_000, reconnectMs: 60_000, botMs: 200 },
        }),
      })
      .catch(() => undefined); // aborted mid-request below — rejection expected
    await new Promise((r) => setTimeout(r, 900)); // a few moves in, mid-sleep
    // The watchdog must already be persisted BEFORE the sleep we are about to
    // interrupt — this is the exact invariant that makes recovery work. These
    // assertions run OUTSIDE any catch: on watchdog-less code they fail here.
    const timers = await runInDurableObject(stub, (_i, state) =>
      state.storage.get<{ turn?: { seat: number; deadline: number } }>('timers'),
    );
    expect(timers?.turn).toBeDefined();
    const mid = await runInDurableObject(stub, (_i, state) => state.storage.get<GameState>('state'));
    expect(mid?.winner).toBeNull();
    // Simulate deploy/eviction: kill the instance, keep storage. abort() tears
    // down its own callback request too, hence the catch on THIS call only.
    await runInDurableObject(stub, async (_i, state) => {
      state.abort();
    }).catch(() => undefined);
    await init;
    // No client reconnects; recovery must come from the persisted watchdog
    // alarm alone on a FRESH instance (old in-memory runBots loop is gone).
    const fresh = stubFor('pace-crash');
    await vi.waitFor(
      async () => {
        const st = await runInDurableObject(fresh, (_i, state) => state.storage.get<GameState>('state'));
        expect(st?.winner).not.toBeNull();
      },
      { timeout: 25_000, interval: 500 },
    );
  }, 30_000);
});
