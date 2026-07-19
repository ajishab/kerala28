import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

function init(stub: DurableObjectStub, body: Record<string, unknown>) {
  return stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'T1', format: 1, rated: false, ...body }) });
}

function join(stub: DurableObjectStub, playerId: string, handle = 'H') {
  return stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });
}

describe('GameTable init/join', () => {
  it('rejects join before init and double init', async () => {
    const stub = stubFor('t-a');
    expect((await join(stub, 'p1')).status).toBe(404);
    expect((await init(stub, {})).status).toBe(200);
    expect((await init(stub, {})).status).toBe(409);
  });

  it('assigns seats in order, is idempotent per player, and 409s when full', async () => {
    const stub = stubFor('t-b');
    await init(stub, {});
    const seats: number[] = [];
    for (const p of ['p1', 'p2', 'p3', 'p4']) {
      const r = await join(stub, p);
      seats.push((await r.json<{ seat: number }>()).seat);
    }
    expect(seats).toEqual([0, 1, 2, 3]);
    expect((await (await join(stub, 'p2')).json<{ seat: number }>()).seat).toBe(1);
    expect((await join(stub, 'p5')).status).toBe(409);
  });

  it('starts the game when the 4th seat fills and persists snapshot + event log', async () => {
    const stub = stubFor('t-c');
    await init(stub, { format: 3 });
    for (const p of ['p1', 'p2', 'p3', 'p4']) await join(stub, p);
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    expect(state?.target).toBe(3);
    const seq = await runInDurableObject(stub, (_i, s) => s.storage.get<number>('seq'));
    expect(seq).toBe(1);
    const log = await runInDurableObject(stub, (_i, s) => s.storage.list({ prefix: 'ev:' }));
    expect(log.size).toBe(1);
  });

  it('starts immediately with 4 preassigned players (ranked path)', async () => {
    const stub = stubFor('t-d');
    const players = [1, 2, 3, 4].map((n) => ({ playerId: `p${n}`, handle: `H${n}` }));
    const r = await init(stub, { format: 6, rated: true, players });
    expect(r.status).toBe(200);
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    // preassigned players already own their seats
    expect((await (await join(stub, 'p3')).json<{ seat: number }>()).seat).toBe(2);
  });

  it('validates init body', async () => {
    const stub = stubFor('t-e');
    expect((await init(stub, { format: 5 })).status).toBe(400);
    const stub2 = stubFor('t-f');
    expect((await init(stub2, { players: [{ playerId: 'p1', handle: 'H' }] })).status).toBe(400);
  });
});
