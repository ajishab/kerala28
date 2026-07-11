import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env, fetchMock } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';

const ratingReads: string[] = [];
const ratingWrites: { p_user: string; p_format: number; p_rating: number }[] = [];

const P = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  // catch-alls for the Task-5 writes this flow also triggers
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'PATCH', path: /\/rest\/v1\/games\?.*/ }).reply(204, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/game_events?on_conflict=game_id,seq' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/rpc/record_result' }).reply(204, '').persist();
  // rating reads: every player starts at default (empty result set)
  fetchMock
    .get(origin)
    .intercept({
      method: 'GET',
      path: (p) => {
        if (!p.startsWith('/rest/v1/ratings')) return false;
        ratingReads.push(p);
        return true;
      },
    })
    .reply(200, '[]', { headers: { 'content-type': 'application/json' } })
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/rpc/apply_rating_update',
      body: (b) => (ratingWrites.push(JSON.parse(String(b)) as (typeof ratingWrites)[number]), true),
    })
    .reply(204, '')
    .persist();
});

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function ratedTable(name: string, timings?: { turnMs?: number; reconnectMs?: number }) {
  const stub = stubFor(name);
  const players = [1, 2, 3, 4].map((n) => ({ playerId: P(n), handle: `H${n}`, isAnonymous: true }));
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 3, rated: true, players, ...(timings ? { timings } : {}) }),
  });
  expect(r.status).toBe(200);
  return stub;
}

function driver(clients: WsClient[], onDone: () => void, guardMs = 25_000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete')), guardMs);
    let finished = 0;
    for (const c of clients) {
      c.on((m: ServerMsg) => {
        if (m.type !== 'events' && m.type !== 'state') return;
        if (m.view.winner !== null) {
          if (++finished === clients.length) {
            clearTimeout(guard);
            onDone();
            resolve();
          }
          return;
        }
        if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      });
    }
  });
}

describe('rated match rating updates', () => {
  it('all four connected players get one rating write each; winners up, losers down', async () => {
    ratingWrites.length = 0;
    const stub = await ratedTable('rf-a');
    const clients = await Promise.all([1, 2, 3, 4].map((n) => WsClient.doSocket(stub, P(n))));
    const done = driver(clients, () => {});
    clients.forEach((c) => c.send({ type: 'resync' }));
    await done;
    clients.forEach((c) => c.close());

    await vi.waitFor(() => expect(ratingWrites.filter((w) => w.p_user.startsWith('00000000'))).toHaveLength(4), {
      timeout: 5000,
    });
    const writes = ratingWrites.filter((w) => w.p_user.startsWith('00000000'));
    expect(new Set(writes.map((w) => w.p_user)).size).toBe(4);
    expect(writes.every((w) => w.p_format === 3)).toBe(true);
    const ups = writes.filter((w) => w.p_rating > 1500);
    const downs = writes.filter((w) => w.p_rating < 1500);
    expect(ups).toHaveLength(2); // the winning team
    expect(downs).toHaveLength(2); // the losing team
    // teammates (0,2) and (1,3) move in the same direction
    const dir = (n: number) => (writes.find((w) => w.p_user === P(n))!.p_rating > 1500 ? 'up' : 'down');
    expect(dir(1)).toBe(dir(3));
    expect(dir(2)).toBe(dir(4));
    expect(dir(1)).not.toBe(dir(2));
  }, 40_000);

  it('abandoner takes a rated loss; their partner gets NO rating write', async () => {
    ratingWrites.length = 0;
    // deserter = whichever of P(1)..P(4) we disconnect; partner = +2 seat.
    // turnMs small so the stalled deserter seat auto-plays; reconnectMs huge so
    // the seat is still !connected at match end (abandoned).
    const stub = await ratedTable('rf-b', { turnMs: 250, reconnectMs: 600_000 });
    const clients = await Promise.all([1, 2, 3, 4].map((n) => WsClient.doSocket(stub, P(n))));
    const done = driver(clients.slice(1), () => {}, 45_000); // only 3 clients drive; deserter turns cost 250ms each
    clients.forEach((c) => c.send({ type: 'resync' }));
    clients[0]!.close(); // P(1), seat 0 deserts immediately; partner is P(3), seat 2
    await done;
    clients.slice(1).forEach((c) => c.close());

    await vi.waitFor(() => expect(ratingWrites.filter((w) => w.p_user.startsWith('00000000'))).toHaveLength(3), {
      timeout: 5000,
    });
    const writes = ratingWrites.filter((w) => w.p_user.startsWith('00000000'));
    const deserter = writes.find((w) => w.p_user === P(1));
    expect(deserter).toBeDefined();
    expect(deserter!.p_rating).toBeLessThan(1500); // loss regardless of table outcome
    expect(writes.find((w) => w.p_user === P(3))).toBeUndefined(); // partner untouched
    // opponents (seats 1,3 = P(2), P(4)) both got writes
    expect(writes.filter((w) => w.p_user === P(2) || w.p_user === P(4))).toHaveLength(2);
  }, 60_000);
});
