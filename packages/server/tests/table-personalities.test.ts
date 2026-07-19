import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';

// The four portrait names (kept in sync with BOT_NAMES in table-do.ts). They are
// shuffled across the filled seats per game rather than assigned by seat index.
const BOT_NAMES = ['Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma'];
const PERSONALITY_POOL = ['Sharp', 'Bold', 'Wildcard'];

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

type SeatSnap = { handle: string; personality: string | undefined; isBot: boolean } | null;

/** Init with a FIXED seed (test seam), seat one human, fill bots, then read the
 *  internal seats array (personality is server-internal, not on publicSeats). */
async function fillAndRead(name: string, seed: string): Promise<SeatSnap[]> {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, seed }),
  });
  await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
  return runInDurableObject(stub, (instance: unknown) =>
    (instance as { seats: ({ handle: string; personality?: string; isBot: boolean } | null)[] }).seats.map((s) =>
      s ? { handle: s.handle, personality: s.personality, isBot: s.isBot } : null,
    ),
  );
}

describe('GameTable bot personalities + per-game name shuffle', () => {
  it('assigns a pool personality to every seat, deterministically from the game seed', async () => {
    const a = await fillAndRead('pers-a1', 'fixed-seed-xyz');
    const b = await fillAndRead('pers-a2', 'fixed-seed-xyz');
    expect(a).toEqual(b); // identical seed ⇒ identical name + personality assignment (replayable)
    for (const s of a) {
      expect(s).not.toBeNull();
      expect(PERSONALITY_POOL).toContain(s!.personality); // humans too (for later botControlled takeover)
    }
    const bots = a.filter((s): s is NonNullable<SeatSnap> => s !== null && s.isBot);
    expect(bots).toHaveLength(3);
    expect(new Set(bots.map((s) => s.handle)).size).toBe(3); // distinct names (permutation of the pool)
    for (const s of bots) expect(BOT_NAMES).toContain(s.handle); // drawn from the four portrait names
  });

  it('varies the bot name/personality arrangement across different game seeds', async () => {
    const a = await fillAndRead('pers-b1', 'seed-alpha-1');
    const b = await fillAndRead('pers-b2', 'seed-omega-9');
    // Same four portrait names both times, but two unrelated seeds produce a
    // different joint (seat→name, seat→personality) arrangement.
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });
});
