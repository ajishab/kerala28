import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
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
});
