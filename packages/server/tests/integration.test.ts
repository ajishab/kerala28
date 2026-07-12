import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient, guest } from './ws-helpers';

async function api(path: string, token: string, body?: unknown) {
  return SELF.fetch(`https://example.com${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** Drive a set of connected clients with uniform-random legal moves until every
 *  client sees a winner. Returns all frames each client received. */
function playToCompletion(clients: WsClient[], timeoutMs = 30_000): { done: Promise<void>; frames: ServerMsg[][] } {
  const frames: ServerMsg[][] = clients.map(() => []);
  const done = new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete in time')), timeoutMs);
    let finished = 0;
    clients.forEach((c, i) => {
      c.on((m) => {
        frames[i]!.push(m);
        if (m.type !== 'state' && m.type !== 'events') return;
        if (m.view.winner !== null) {
          if (++finished === clients.length) {
            clearTimeout(guard);
            resolve();
          }
          return;
        }
        if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      });
    });
  });
  return { done, frames };
}

function assertNoForeignDeals(frames: ServerMsg[][], seatOf: (clientIdx: number) => number) {
  frames.forEach((clientFrames, i) => {
    for (const m of clientFrames) {
      if (m.type === 'events') {
        for (const e of m.events) {
          if (e.type === 'dealt') expect(e.visibleTo).toBe(seatOf(i));
        }
      }
      if (m.type === 'state' || m.type === 'events') expect(m.view.seat).toBe(seatOf(i));
    }
  });
}

describe('worker API', () => {
  it('rejects unauthenticated table creation and bad formats', async () => {
    expect((await SELF.fetch('https://example.com/api/tables', { method: 'POST', body: '{"format":3}' })).status).toBe(401);
    const g = await guest();
    expect((await api('/api/tables', g.token, { format: 5 })).status).toBe(400);
  });

  it('private table lifecycle: create, share code, join, fill bots, play to completion', async () => {
    const host = await guest();
    const friend = await guest();
    const created = await api('/api/tables', host.token, { format: 1, timings: { botMs: 0 } });
    expect(created.status).toBe(200);
    const { tableId, seat } = await created.json<{ tableId: string; seat: number }>();
    expect(tableId).toMatch(/^[A-Z2-9]{6}$/);
    expect(seat).toBe(0);

    const joined = await api(`/api/tables/${tableId}/join`, friend.token);
    expect((await joined.json<{ seat: number }>()).seat).toBe(1);
    expect((await api(`/api/tables/BADCOD/join`, friend.token)).status).toBe(404);

    const hostWs = await WsClient.connect(`/api/tables/${tableId}/ws?token=${host.token}`);
    const friendWs = await WsClient.connect(`/api/tables/${tableId}/ws?token=${friend.token}`);
    const clients = [hostWs, friendWs];
    const { done, frames } = playToCompletion(clients);
    expect((await api(`/api/tables/${tableId}/fill-bots`, host.token)).status).toBe(200);
    await done;
    assertNoForeignDeals(frames, (i) => i);
    clients.forEach((c) => c.close());
  });

  it('ranked flow: 4 guests queue, match, and play a full rated match with zero foreign deals', async () => {
    const guests = await Promise.all([guest(), guest(), guest(), guest()]);
    const queueClients = await Promise.all(
      guests.map((g) => WsClient.connect(`/api/queue/ws?format=3&token=${g.token}`)),
    );
    const matches = await Promise.all(queueClients.map((c) => c.nextOfType('matched')));
    expect(new Set(matches.map((m) => m.tableId)).size).toBe(1);
    expect(new Set(matches.map((m) => m.seat)).size).toBe(4);

    const tableClients = await Promise.all(
      guests.map((g, i) => WsClient.connect(`/api/tables/${matches[i]!.tableId}/ws?token=${g.token}`)),
    );
    const { done, frames } = playToCompletion(tableClients);
    // welcome states already queued before .on() attaches? WsClient.on sees only new
    // messages — kick each client with a resync so the driver observes a fresh state.
    tableClients.forEach((c) => c.send({ type: 'resync' }));
    await done;
    assertNoForeignDeals(frames, (i) => matches[i]!.seat);
    tableClients.forEach((c) => c.close());
  }, 60_000);

  it('rate-limits guest issuance per IP', async () => {
    let limited = false;
    for (let i = 0; i < 25; i++) {
      const res = await SELF.fetch('https://example.com/api/guest', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '10.0.0.9' },
      });
      if (res.status === 429) limited = true;
    }
    expect(limited).toBe(true);
  });

  it('rate-limits table actions per player', async () => {
    const host = await guest();
    const created = await api('/api/tables', host.token, { format: 1 });
    const { tableId } = await created.json<{ tableId: string }>();
    let limited = false;
    // join is idempotent for an already-seated player (returns the same seat), so looping it
    // exercises the actions-route limiter (30/min) without perturbing table state.
    for (let i = 0; i < 35; i++) {
      const res = await api(`/api/tables/${tableId}/join`, host.token);
      if (res.status === 429) limited = true;
    }
    expect(limited).toBe(true);
  });

  it('never trusts client-supplied identity headers', async () => {
    const g = await guest();
    const created = await api('/api/tables', g.token, { format: 1 });
    const { tableId } = await created.json<{ tableId: string }>();
    // attacker sets x-player-id on a join; worker must overwrite it with the token identity
    const res = await SELF.fetch(`https://example.com/api/tables/${tableId}/join`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}`, 'x-player-id': 'someone-else' },
    });
    // same player as creator -> idempotent seat 0, NOT a second seat for 'someone-else'
    expect((await res.json<{ seat: number }>()).seat).toBe(0);
  });

  it('GET /api/me returns identity with empty stats when supabase is unconfigured', async () => {
    const g = await guest();
    const res = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      playerId: g.playerId,
      handle: g.handle,
      isAnonymous: true,
      records: [],
      ratings: [],
    });
    expect((await SELF.fetch('https://example.com/api/me')).status).toBe(401);
  });
});
