import { describe, it, expect, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

async function tableWithTimings(name: string, timings: { turnMs?: number; reconnectMs?: number }) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, timings }),
  });
  for (const p of ['p1', 'p2', 'p3', 'p4']) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

const seqOf = (stub: DurableObjectStub) => runInDurableObject(stub, (_i, s) => s.storage.get<number>('seq'));

describe('GameTable timers', () => {
  it('auto-plays one move for a stalled human turn', async () => {
    const stub = await tableWithTimings('t-turn', { turnMs: 150, reconnectMs: 60_000 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    await Promise.all(clients.map((c) => c.nextOfType('state')));
    const before = await seqOf(stub);
    // nobody moves; the turn timer must fire and advance the game exactly once, then re-arm
    await vi.waitFor(async () => expect(await seqOf(stub)).toBeGreaterThan(before!), { timeout: 5000, interval: 50 });
    clients.forEach((c) => c.close());
  });

  it('does not fire a stale turn timer after the human moved', async () => {
    const stub = await tableWithTimings('t-stale', { turnMs: 300, reconnectMs: 60_000 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
    const turn = welcomes[0]!.view.turn;
    clients[turn]!.send({ type: 'move', move: welcomes[turn]!.legal[0]! });
    await Promise.all(clients.map((c) => c.nextOfType('events')));
    const seqAfterMove = await seqOf(stub);
    // wait past the ORIGINAL deadline; only the re-armed timer for the next seat may fire later
    await new Promise((r) => setTimeout(r, 350));
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    // seq may have advanced by exactly the new seat's timeout — never twice for the same seat
    expect((await seqOf(stub))! - seqAfterMove!).toBeLessThanOrEqual(1);
    expect(state).not.toBeNull();
    clients.forEach((c) => c.close());
  });

  it('bot takes over a disconnected seat after the reconnect window and human reclaims', async () => {
    const stub = await tableWithTimings('t-dc', { turnMs: 60_000, reconnectMs: 100 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
    const turn = welcomes[0]!.view.turn;
    // the turn player disconnects mid-match
    clients[turn]!.close();
    // after the window the bot takes the seat and plays (game advances without the human)
    const others = clients.filter((_, i) => i !== turn);
    await vi.waitFor(
      async () => {
        const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
        expect(seats?.[turn]?.botControlled).toBe(true);
      },
      { timeout: 5000, interval: 50 },
    );
    // human reclaims: botControlled flips off and a fresh view arrives
    const back = await WsClient.doSocket(stub, `p${turn + 1}`);
    const fresh = await back.nextOfType('state');
    expect(fresh.view.seat).toBe(turn);
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
    expect(seats?.[turn]?.botControlled).toBe(false);
    back.close();
    others.forEach((c) => c.close());
  });

  it('does not extend an armed turn deadline when an unrelated reconnect alarm fires', async () => {
    const stub = await tableWithTimings('t-noext', { turnMs: 60_000, reconnectMs: 100 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
    const turn = welcomes[0]!.view.turn;
    type Timers = { turn?: { deadline: number; seat: number; seq: number } };
    const before = await runInDurableObject(stub, (_i, s) => s.storage.get<Timers>('timers'));
    expect(before?.turn?.seat).toBe(turn);
    // a NON-turn seat disconnects; its reconnect alarm fires long before the turn deadline
    const other = (turn + 1) % 4;
    clients[other]!.close();
    await vi.waitFor(
      async () => {
        const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
        expect(seats?.[other]?.botControlled).toBe(true);
      },
      { timeout: 5000, interval: 50 },
    );
    // the alarm's trailing re-arm must keep the turn holder's original deadline
    const after = await runInDurableObject(stub, (_i, s) => s.storage.get<Timers>('timers'));
    expect(after?.turn?.seat).toBe(turn);
    expect(after?.turn?.deadline).toBe(before!.turn!.deadline);
    clients.filter((_, i) => i !== other).forEach((c) => c.close());
  });

  it('no reconnect takeover before the game starts or after it ends', async () => {
    const stub = stubFor('t-lobby');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 't-lobby', format: 1, rated: false, timings: { reconnectMs: 50 } }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'p1', 'x-handle': 'p1' } });
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('seats');
    c.close();
    await new Promise((r) => setTimeout(r, 200));
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
    expect(seats?.[0]?.botControlled).toBe(false);
  });
});
