import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

async function seatedTable(name: string, players = ['p1', 'p2', 'p3', 'p4']) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
  for (const p of players) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

describe('GameTable emotes', () => {
  it('broadcasts an emote to all four sockets with the server-authoritative seat', async () => {
    const stub = await seatedTable('em-a');
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    await Promise.all(clients.map((c) => c.nextOfType('state')));
    clients.forEach((c) => c.drainQueued()); // discard connect-presence broadcasts
    clients[1]!.send({ type: 'emote', kind: 'clap' });
    for (const c of clients) {
      expect(await c.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 1, kind: 'clap' });
    }
    clients.forEach((c) => c.close());
  });

  it('rate limit: a second emote inside 2 s is silently dropped — no error frame', async () => {
    const stub = await seatedTable('em-b');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.drainQueued();
    c.send({ type: 'emote', kind: 'laugh' });
    c.send({ type: 'emote', kind: 'cry' });
    c.send({ type: 'ping' }); // ordering fence: the DO handles messages sequentially
    expect(await c.next()).toEqual({ type: 'emote', v: 1, seat: 0, kind: 'laugh' });
    expect(await c.next()).toEqual({ type: 'pong', v: 1 }); // no second emote AND no error frame
    c.close();
  });

  it('the rate limit is per seat — another seat is not blocked', async () => {
    const stub = await seatedTable('em-c');
    const c1 = await WsClient.doSocket(stub, 'p1');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c1.nextOfType('state');
    await c2.nextOfType('state');
    c1.drainQueued();
    c2.drainQueued();
    c1.send({ type: 'emote', kind: 'wow' });
    c2.send({ type: 'emote', kind: 'nice' });
    expect(await c1.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 0, kind: 'wow' });
    expect(await c1.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 1, kind: 'nice' });
    c1.close();
    c2.close();
  });

  it('a seat may emote again once the 2 s window has passed', async () => {
    const stub = await seatedTable('em-d');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.drainQueued();
    c.send({ type: 'emote', kind: 'clap' });
    expect((await c.nextOfType('emote')).kind).toBe('clap');
    await new Promise((r) => setTimeout(r, 2_050));
    c.send({ type: 'emote', kind: 'nice' });
    expect((await c.nextOfType('emote')).kind).toBe('nice');
    c.close();
  }, 10_000);

  it('emotes never touch storage: no event-log entry, no seq bump, no stored emote state', async () => {
    const stub = await seatedTable('em-e');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    const snapshot = () =>
      runInDurableObject(stub, async (_i, s) => ({
        seq: await s.storage.get<number>('seq'),
        evCount: (await s.storage.list({ prefix: 'ev:' })).size,
        keys: [...(await s.storage.list()).keys()],
      }));
    const before = await snapshot();
    c.send({ type: 'emote', kind: 'angry' });
    await c.nextOfType('emote'); // broadcast delivered ⇒ the handler has finished
    expect(await snapshot()).toEqual(before);
    c.close();
  });

  it('a malformed emote kind is rejected by the parse guard as bad_message', async () => {
    const stub = await seatedTable('em-f');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.ws.send(JSON.stringify({ type: 'emote', kind: 'free text!' })); // raw — WsClient.send is ClientMsg-typed
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'bad_message' });
    c.close();
  });
});

interface StoredSeatShape {
  playerId: string | null;
  handle: string;
  isBot: boolean;
}

/** 1 human + fill-bots, auto-played to completion (table-bots.test.ts pattern). */
async function finishBotMatch(name: string): Promise<{ stub: DurableObjectStub; c: WsClient }> {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
  await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
  const c = await WsClient.doSocket(stub, 'human');
  await c.nextOfType('seats'); // welcome (game not started yet)
  // allowLateJoin ON here (harmless to the other rematch assertions) so the
  // successor-reset check in "creates a same-seats successor" proves ON→OFF.
  const allowLateJoin = true;
  const done = new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete')), 20_000);
    c.on((m: ServerMsg) => {
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.view.winner !== null) {
        clearTimeout(guard);
        resolve();
        return;
      }
      if (m.legal.length > 0) {
        c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      }
    });
  });
  await stub.fetch(`https://do/fill-bots${allowLateJoin ? '?allowLateJoin=1' : ''}`, {
    method: 'POST',
    headers: { 'x-player-id': 'human' },
  });
  await done;
  return { stub, c };
}

describe('GameTable init with bot placeholder entries', () => {
  it('accepts { isBot: true, handle } entries, seats them as bots, and auto-starts', async () => {
    const stub = stubFor('rm-init-a');
    const r = await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-a',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'p2', handle: 'P2' },
          { isBot: true, handle: 'Kuriakose' },
          { isBot: true, handle: 'Thankamma' },
        ],
      }),
    });
    expect(r.status).toBe(200);
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]?.playerId).toBe('p1');
    expect(seats?.[1]?.playerId).toBe('p2');
    expect(seats?.[2]).toMatchObject({ playerId: null, isBot: true, handle: 'Kuriakose' });
    expect(seats?.[3]).toMatchObject({ playerId: null, isBot: true, handle: 'Thankamma' });
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
  });

  it('rejects a bot entry without a handle and still rejects duplicate human ids', async () => {
    const a = stubFor('rm-init-b');
    const rBad = await a.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-b',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'p2', handle: 'P2' },
          { isBot: true },
          { isBot: true, handle: 'Thankamma' },
        ],
      }),
    });
    expect(rBad.status).toBe(400);
    const b = stubFor('rm-init-c');
    const rDup = await b.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-c',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'A' },
          { playerId: 'p1', handle: 'B' },
          { isBot: true, handle: 'Kuriakose' },
          { isBot: true, handle: 'Thankamma' },
        ],
      }),
    });
    expect(rDup.status).toBe(400);
  });
});

describe('GameTable same-seats rematch', () => {
  it('rejects rematch before the match is complete', async () => {
    const stub = await seatedTable('rm-a');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.send({ type: 'rematch' });
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'not_match_complete' });
    c.close();
  });

  it('creates a same-seats successor: human keeps the seat, bots re-filled, game started', async () => {
    const { stub, c } = await finishBotMatch('rm-b');
    c.drainQueued();
    c.send({ type: 'rematch' });
    const re = await c.nextOfType('rematch');
    expect(re.v).toBe(1);
    expect(typeof re.tableId).toBe('string');
    expect(re.tableId).not.toBe('rm-b'); // a NEW table — a DO can never be re-inited
    const successor = stubFor(re.tableId);
    const seats = await runInDurableObject(successor, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]).toMatchObject({ playerId: 'human', isBot: false, handle: 'Ajish' });
    for (const i of [1, 2, 3]) expect(seats?.[i]?.isBot).toBe(true);
    const state = await runInDurableObject(successor, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    // Rematch RESETS allowLateJoin (spec Constraint): the creator re-opts-in per
    // match. The original table had the flag ON (finishBotMatch), so this pins the
    // reset is real — createSuccessor's /init body never forwards allowLateJoin.
    const successorCfg = await runInDurableObject(successor, (_i, s) => s.storage.get<{ allowLateJoin?: boolean }>('config'));
    expect(successorCfg?.allowLateJoin ?? false).toBe(false);
    // the deal passes between matches: the successor deals from the seat after
    // the finished match's last dealer (createGame otherwise resets to seat 0,
    // so who deals/leads never changed on rematch).
    const predDealer = (await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state')))!.dealer;
    expect(state?.dealer).toBe((predDealer + 1) % 4);
    // joining the successor is idempotent — the human already owns seat 0
    const joined = await successor.fetch('https://do/join', {
      method: 'POST',
      headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' },
    });
    expect((await joined.json<{ seat: number }>()).seat).toBe(0);
    c.close();
  }, 30_000);

  it('startDealer from /init seeds who deals the first hand', async () => {
    // Directly pins the /init → config → startGame → createGame(startDealer)
    // threading that the rematch successor relies on.
    const stub = stubFor('rm-dealer');
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({ tableId: 'rm-dealer', format: 1, rated: false, startDealer: 2 }),
    });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'p1', 'x-handle': 'p1' } });
    await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.dealer).toBe(2); // seat 0 would deal without the startDealer plumbing
  }, 30_000);

  it('is idempotent: a second tap re-announces the SAME successor', async () => {
    const { c } = await finishBotMatch('rm-c');
    c.drainQueued();
    c.send({ type: 'rematch' });
    const first = await c.nextOfType('rematch');
    c.send({ type: 'rematch' });
    const second = await c.nextOfType('rematch');
    expect(second.tableId).toBe(first.tableId);
    c.close();
  }, 30_000);

  it('single-flights concurrent taps: no second successor from the /init window', async () => {
    const { c } = await finishBotMatch('rm-race');
    c.drainQueued();
    // Both frames land back-to-back, so the second is delivered while the
    // first is still awaiting the successor's /init (outgoing fetches open
    // the DO input gate). Without the single-flight latch this minted TWO
    // successor tables and broadcast two different tableIds.
    c.send({ type: 'rematch' });
    c.send({ type: 'rematch' });
    const first = await c.nextOfType('rematch');
    const second = await c.nextOfType('rematch');
    expect(second.tableId).toBe(first.tableId);
    c.close();
  }, 30_000);

  it('broadcasts the successor to every connected socket; both humans keep exact seats', async () => {
    const stub = stubFor('rm-d');
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({ tableId: 'rm-d', format: 1, rated: false }),
    });
    for (const p of ['p1', 'p2']) {
      await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
    }
    const c1 = await WsClient.doSocket(stub, 'p1');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c1.nextOfType('seats');
    await c2.nextOfType('seats');
    const autoplay = (c: WsClient) =>
      new Promise<void>((resolve, reject) => {
        const guard = setTimeout(() => reject(new Error('match did not complete')), 20_000);
        c.on((m: ServerMsg) => {
          if (m.type !== 'events' && m.type !== 'state') return;
          if (m.view.winner !== null) {
            clearTimeout(guard);
            resolve();
            return;
          }
          if (m.legal.length > 0) {
            c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
          }
        });
      });
    const bothDone = Promise.all([autoplay(c1), autoplay(c2)]);
    await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    await bothDone;
    c1.drainQueued();
    c2.drainQueued();
    c1.send({ type: 'rematch' });
    const r1 = await c1.nextOfType('rematch');
    const r2 = await c2.nextOfType('rematch'); // the peer that never tapped learns it too
    expect(r2.tableId).toBe(r1.tableId);
    const successor = stubFor(r1.tableId);
    const seats = await runInDurableObject(successor, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]).toMatchObject({ playerId: 'p1', isBot: false });
    expect(seats?.[1]).toMatchObject({ playerId: 'p2', isBot: false });
    expect(seats?.[2]?.isBot).toBe(true);
    expect(seats?.[3]?.isBot).toBe(true);
    c1.close();
    c2.close();
  }, 30_000);

  it('rematch never writes to the finished table beyond the successor pointer', async () => {
    const { stub, c } = await finishBotMatch('rm-e');
    const snapshot = () =>
      runInDurableObject(stub, async (_i, s) => ({
        seq: await s.storage.get<number>('seq'),
        evCount: (await s.storage.list({ prefix: 'ev:' })).size,
        state: await s.storage.get<GameState>('state'),
      }));
    const before = await snapshot();
    c.drainQueued();
    c.send({ type: 'rematch' });
    await c.nextOfType('rematch');
    expect(await snapshot()).toEqual(before); // no seq bump, no event-log entry, state untouched
    const pointer = await runInDurableObject(stub, (_i, s) => s.storage.get<string>('rematchTableId'));
    expect(typeof pointer).toBe('string');
    c.close();
  }, 30_000);

  it('refuses same-seats when a human never showed up (rematch_unavailable)', async () => {
    const stub = stubFor('rm-f');
    // ghost never connects; turnMs 100 makes the server timeout-play ghost's turns
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-f',
        format: 1,
        rated: false,
        timings: { turnMs: 100, reconnectMs: 60_000 },
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'ghost', handle: 'Ghost' },
          { isBot: true, handle: 'Kuriakose' },
          { isBot: true, handle: 'Thankamma' },
        ],
      }),
    });
    const c = await WsClient.doSocket(stub, 'p1');
    const done = new Promise<void>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('match did not complete')), 25_000);
      c.on((m: ServerMsg) => {
        if (m.type !== 'events' && m.type !== 'state') return;
        if (m.view.winner !== null) {
          clearTimeout(guard);
          resolve();
          return;
        }
        if (m.legal.length > 0) {
          c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
        }
      });
    });
    await c.nextOfType('state'); // pre-seeded table auto-started
    c.send({ type: 'resync' }); // kick the autoplay listener with a fresh snapshot
    await done;
    c.drainQueued();
    c.send({ type: 'rematch' });
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'rematch_unavailable' });
    c.close();
  }, 30_000);
});
