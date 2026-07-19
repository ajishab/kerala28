import { describe, expect, it, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

async function initTable(name: string) {
  const stub = stubFor(name);
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
  expect(r.status).toBe(200);
  return stub;
}

const join = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': playerId } });
const fillBots = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': playerId } });
const resign = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': playerId } });

describe('GameTable resign', () => {
  it('pre-start leave vacates the seat: a new player can take it', async () => {
    const stub = await initTable('rs-a');
    expect((await join(stub, 'p1')).status).toBe(200); // seat 0
    expect((await join(stub, 'p2')).status).toBe(200); // seat 1
    const r = await resign(stub, 'p1');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, resigned: false }); // vacated, not marked
    const j = await join(stub, 'p3');
    expect(await j.json()).toMatchObject({ seat: 0 }); // the vacated slot is genuinely open
    // p1 is no longer seated at all — a repeat resign honestly 403s
    expect((await resign(stub, 'p1')).status).toBe(403);
  });

  it('unknown table 404s; unseated player 403s', async () => {
    expect((await resign(stubFor('rs-none'), 'p1')).status).toBe(404);
    const stub = await initTable('rs-403');
    await join(stub, 'p1');
    expect((await resign(stub, 'ghost')).status).toBe(403);
    expect(await (await resign(stub, 'ghost')).json()).toEqual({ error: 'not_seated' });
  });

  it('mid-game resign: permanent bot control, playerId retained, bots finish the match, idempotent', async () => {
    const stub = await initTable('rs-b');
    await join(stub, 'p1');
    await fillBots(stub, 'p1'); // starts the game (DO-default botMs 0 — instant bots)
    const ws = await WsClient.doSocket(stub, 'p1');
    const r = await resign(stub, 'p1');
    expect(await r.json()).toEqual({ ok: true, resigned: true });
    const seats = (await runInDurableObject(stub, (_i, s) => s.storage.get('seats'))) as Array<Record<string, unknown>>;
    // playerId retained — finalizeMatch reads it for records/ratings
    expect(seats[0]).toMatchObject({ playerId: 'p1', resigned: true, botControlled: true });
    // a second resign is a no-op success (seat lookup still finds the playerId)
    expect(await (await resign(stub, 'p1')).json()).toEqual({ ok: true, resigned: true });
    // all four seats are now bot-driven: the match plays itself to completion
    await vi.waitFor(async () => {
      const st = (await runInDurableObject(stub, (_i, s) => s.storage.get('state'))) as GameState;
      expect(st.winner).not.toBeNull();
    }, { timeout: 10_000 });
    ws.close();
  });

  it('a resigned seat can never be reclaimed: the websocket upgrade is refused', async () => {
    const stub = await initTable('rs-c');
    await join(stub, 'p1');
    await fillBots(stub, 'p1');
    await resign(stub, 'p1');
    const up = await stub.fetch('https://do/ws', {
      headers: { Upgrade: 'websocket', 'x-player-id': 'p1' },
    });
    expect(up.status).toBe(403);
    expect(await up.json()).toEqual({ error: 'resigned' });
  });

  it('a resigned player revisiting /join is refused (not a false-success re-seat)', async () => {
    const stub = await initTable('rs-join');
    await join(stub, 'p1');
    await fillBots(stub, 'p1');
    await resign(stub, 'p1');
    const rejoin = await join(stub, 'p1');
    expect(rejoin.status).toBe(403);
    expect(await rejoin.json()).toEqual({ error: 'resigned' });
    // a fresh playerId still cannot take the seat mid-match: seats are full (4 humans/bots)
    const other = await join(stub, 'fresh');
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: 'table_full' });
  });

  it('peers see the resigned flag on the seats broadcast, and a resigned human blocks same-seats rematch', async () => {
    const stub = await initTable('rs-d');
    await join(stub, 'p1'); // seat 0 — will resign
    await join(stub, 'p2'); // seat 1 — plays on
    await fillBots(stub, 'p1'); // seats 2,3 bots; game starts
    const c2 = await WsClient.doSocket(stub, 'p2');
    let sawResigned = false;
    let matchDone!: () => void;
    let gotError!: (code: string) => void;
    const done = new Promise<void>((res) => (matchDone = res));
    const errCode = new Promise<string>((res) => (gotError = res));
    c2.on((m: ServerMsg) => {
      if (m.type === 'error') { gotError(m.code); return; }
      if (m.type === 'seats' && m.seats[0]?.resigned === true) sawResigned = true;
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.seats[0]?.resigned === true) sawResigned = true;
      if (m.view.winner !== null) { matchDone(); return; }
      if (m.legal.length > 0) c2.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
    });
    // NOTE deviation from plan draft: no explicit `resync` here. handleResign's bot
    // kick runs via ctx.waitUntil (fire-and-forget, by design — see handleResign's
    // doc comment), so an explicit resync sent immediately afterward races it: both
    // the resync's `state` reply and the bot loop's own `events` broadcast can carry
    // the SAME turn/legal snapshot, and this handler would then fire twice and submit
    // the same move twice (second submission 400s with the engine's `bad_phase`,
    // observed as a flaky `errCode` resolving to the wrong value). The `events`
    // broadcast alone is sufficient — every socket receives it as bots (including the
    // just-resigned seat) play out, with no separate resync needed.
    await resign(stub, 'p1'); // bot plays seat 0 immediately — no reconnect window
    await done;
    expect(sawResigned).toBe(true); // the existing frames carried it — no new ServerMsg needed
    c2.send({ type: 'rematch' });
    expect(await errCode).toBe('rematch_unavailable'); // humanGone: botControlled predicate, unchanged
    c2.close();
  }, 30_000);

  it('post-match resign is a no-op success and never flips the rematch gate', async () => {
    const stub = await initTable('rs-e');
    await join(stub, 'p1');
    await fillBots(stub, 'p1');
    const c1 = await WsClient.doSocket(stub, 'p1');
    let matchDone!: () => void;
    const done = new Promise<void>((res) => (matchDone = res));
    c1.on((m: ServerMsg) => {
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.view.winner !== null) { matchDone(); return; }
      if (m.legal.length > 0) c1.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
    });
    c1.send({ type: 'resync' });
    await done;
    const r = await resign(stub, 'p1');
    expect(await r.json()).toEqual({ ok: true, resigned: false });
    const seats = (await runInDurableObject(stub, (_i, s) => s.storage.get('seats'))) as Array<Record<string, unknown>>;
    expect(seats[0]).toMatchObject({ resigned: false, botControlled: false }); // post-match seat state untouched
    c1.close();
  }, 30_000);
});

describe('worker route: POST /api/tables/:code/resign', () => {
  // guest-rename.test.ts pattern: real worker routing via SELF, dev guest tokens.
  it('401 unauthenticated, 403 not seated, 200 for the seated player (pre-start vacate)', async () => {
    const { SELF } = await import('cloudflare:test');
    const mint = async () => {
      const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
      expect(res.status).toBe(200);
      return res.json<{ token: string }>();
    };
    const g = await mint();
    const created = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ format: 1, timings: { botMs: 0 } }),
    });
    expect(created.status).toBe(200);
    const { tableId } = await created.json<{ tableId: string }>();
    const noAuth = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, { method: 'POST' });
    expect(noAuth.status).toBe(401);
    const other = await mint();
    const notSeated = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(notSeated.status).toBe(403);
    const ok = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, resigned: false }); // creator was alone pre-start: vacated
  });
});
