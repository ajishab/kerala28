import { describe, it, expect, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}
async function initTable(name: string, timings: Record<string, number> = {}) {
  const stub = stubFor(name);
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, timings }),
  });
  expect(r.status).toBe(200);
  return stub;
}
const join = (stub: ReturnType<typeof stubFor>, playerId: string, handle = playerId) =>
  stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });
const fillBots = (stub: ReturnType<typeof stubFor>, playerId: string, allowLateJoin = false) =>
  stub.fetch(`https://do/fill-bots${allowLateJoin ? '?allowLateJoin=1' : ''}`, {
    method: 'POST',
    headers: { 'x-player-id': playerId },
  });
const takeover = (stub: ReturnType<typeof stubFor>, playerId: string, seat: number, handle = playerId) =>
  stub.fetch(`https://do/takeover?seat=${seat}`, { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });

type StoredSeat = { playerId: string | null; handle: string; isBot: boolean; botControlled: boolean; connected: boolean; everConnected: boolean; resigned: boolean };
type TableCfg = { allowLateJoin?: boolean };

describe('GameTable late-join takeover', () => {
  it('fill-bots stores allowLateJoin from the query (default false)', async () => {
    const on = await initTable('lj-flag-on');
    await join(on, 'p1');
    await fillBots(on, 'p1', true);
    const cfgOn = await runInDurableObject(on, (_i, s) => s.storage.get<TableCfg>('config'));
    expect(cfgOn?.allowLateJoin).toBe(true);

    const off = await initTable('lj-flag-off');
    await join(off, 'p1');
    await fillBots(off, 'p1'); // no query
    const cfgOff = await runInDurableObject(off, (_i, s) => s.storage.get<TableCfg>('config'));
    expect(cfgOff?.allowLateJoin ?? false).toBe(false);
  });

  it('join returns takeover-available for a started+allowLateJoin live bot table', async () => {
    const stub = await initTable('lj-join-on');
    await join(stub, 'p1');
    await fillBots(stub, 'p1', true); // seats 1..3 become bots, game starts
    const r = await join(stub, 'late'); // a NEW player, no seat
    expect(r.status).toBe(200);
    const body = await r.json<{ takeover?: boolean; tableId: string; seats: { seat: number; handle: string }[] }>();
    expect(body.takeover).toBe(true);
    expect(body.tableId).toBe('lj-join-on');
    // seats 1,2,3 are the fill-in bots; seat 0 is the human p1 (not offered)
    expect(body.seats.map((s) => s.seat).sort()).toEqual([1, 2, 3]);
    expect(body.seats.every((s) => typeof s.handle === 'string' && s.handle.length > 0)).toBe(true);
  });

  it('join stays table_full when late-join is OFF (default-off contract)', async () => {
    const stub = await initTable('lj-join-off');
    await join(stub, 'p1');
    await fillBots(stub, 'p1'); // flag off
    const r = await join(stub, 'late');
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'table_full' });
  });

  it('takeover flips a bot seat → human, notifies peers, and never leaks playerId', async () => {
    const stub = await initTable('lj-take');
    await join(stub, 'p1'); // seat 0 — the peer/observer
    await fillBots(stub, 'p1', true); // seats 1..3 bots, game starts
    const peer = await WsClient.doSocket(stub, 'p1');
    await peer.nextOfType('state'); // welcome
    peer.drainQueued();

    // (Orchestrator E) Capture EVERY seats broadcast via on() so the redaction
    // assertion cannot be skipped by nextOfType('notice') consuming the seats
    // frame ahead of it (handleTakeover broadcasts seats BEFORE the notice).
    const seatsFrames: (ServerMsg & { type: 'seats' })[] = [];
    peer.on((m) => {
      if (m.type === 'seats') seatsFrames.push(m);
    });

    const r = await takeover(stub, 'late', 1, 'Latecomer');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, seat: 1 });

    // the peer gets a one-shot notice: taker handle + displaced bot name
    const notice = await peer.nextOfType('notice');
    expect(notice).toMatchObject({ type: 'notice', seat: 1, handle: 'Latecomer' });
    expect(typeof notice.prevHandle).toBe('string'); // the bot's name it displaced

    // internal storage: playerId set to the taker (proves the strip is publicSeats-only)
    const stored = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(stored?.[1]).toMatchObject({ playerId: 'late', isBot: false, botControlled: false, resigned: false, everConnected: false, connected: false });

    // the broadcast seats show a disconnected human with NO playerId key at all
    const seatsFrame = seatsFrames.at(-1);
    expect(seatsFrame).toBeTruthy();
    const p1 = seatsFrame!.seats[1] as unknown as Record<string, unknown>;
    expect('playerId' in p1).toBe(false);
    expect(p1.isBot).toBe(false);
    expect(p1.handle).toBe('Latecomer');
    peer.close();
  });

  it('takeover of a resigned (botControlled) seat clears resigned — not only isBot fill-ins', async () => {
    // (Orchestrator F) A human who resigned leaves a botControlled+resigned seat.
    // isBotSeat's botControlled arm makes it takeable; the flip must clear resigned.
    const stub = await initTable('lj-resign-take');
    await join(stub, 'p0'); // seat 0 — a live human whose stalled turn keeps the match open
    await join(stub, 'p1'); // seat 1 — will resign
    await fillBots(stub, 'p0', true); // seats 2,3 bots, game starts, allowLateJoin on
    await stub.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    // seat 1 is now a botControlled, resigned human (isBot stays false)
    const before = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(before?.[1]).toMatchObject({ isBot: false, botControlled: true, resigned: true });
    const r = await takeover(stub, 'late', 1, 'Latecomer');
    expect(r.status).toBe(200);
    const stored = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(stored?.[1]).toMatchObject({ playerId: 'late', isBot: false, botControlled: false, resigned: false, everConnected: false, connected: false });
  }, 30_000);

  it('seat race resolves first-come: the loser gets seat_taken', async () => {
    const stub = await initTable('lj-race');
    await join(stub, 'p1');
    await fillBots(stub, 'p1', true);
    const first = await takeover(stub, 'a', 2);
    expect(first.status).toBe(200);
    const second = await takeover(stub, 'b', 2); // same seat, now human
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'seat_taken' });
  });

  it('guards: match over → table_full; non-bot seat → seat_taken; already-seated → already_seated; flag off → table_full', async () => {
    // already-seated: the seated creator cannot take a seat
    const seated = await initTable('lj-g-seated');
    await join(seated, 'p1');
    await fillBots(seated, 'p1', true);
    expect((await takeover(seated, 'p1', 1)).status).toBe(409);
    expect(await (await takeover(seated, 'p1', 1)).json()).toEqual({ error: 'already_seated' });

    // non-bot (the human) seat → seat_taken
    expect(await (await takeover(seated, 'x', 0)).json()).toEqual({ error: 'seat_taken' });

    // missing ?seat= param → bad_seat 400 (Orchestrator D)
    const noSeat = await seated.fetch('https://do/takeover', { method: 'POST', headers: { 'x-player-id': 'y' } });
    expect(noSeat.status).toBe(400);
    expect(await noSeat.json()).toEqual({ error: 'bad_seat' });

    // flag off → table_full
    const off = await initTable('lj-g-off');
    await join(off, 'p1');
    await fillBots(off, 'p1'); // off
    expect(await (await takeover(off, 'late', 1)).json()).toEqual({ error: 'table_full' });

    // match over → table_full (single hand played out by bots)
    const done = await initTable('lj-g-done');
    await join(done, 'p1');
    await fillBots(done, 'p1', true);
    // resign p1 so all four seats are bot-driven and the match completes
    await done.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    await vi.waitFor(async () => {
      const st = await runInDurableObject(done, (_i, s) => s.storage.get<GameState>('state'));
      expect(st?.winner).not.toBeNull();
    }, { timeout: 10_000 });
    expect(await (await takeover(done, 'late', 1)).json()).toEqual({ error: 'table_full' });

    // unknown table → 404; no auth → 401
    expect((await takeover(stubFor('lj-none'), 'x', 1)).status).toBe(404);
    const noAuth = await seated.fetch('https://do/takeover?seat=1', { method: 'POST' });
    expect(noAuth.status).toBe(401);
  }, 30_000);

  it('a taken seat that never connects does NOT wedge — turn timeouts cover it to match end', async () => {
    // short turnMs so the disconnected human seats auto-play via the deadline; botMs 0 (default) is instant
    const stub = await initTable('lj-wedge', { turnMs: 150, reconnectMs: 60_000 });
    await join(stub, 'p1'); // seat 0
    await fillBots(stub, 'p1', true); // seats 1..3 bots, game starts
    // an idle observer keeps the DO awake but never moves (its own turns time out too)
    const observer = await WsClient.doSocket(stub, 'p1');
    await observer.nextOfType('state');
    // take over seat 1 and NEVER open a socket for it
    expect((await takeover(stub, 'late', 1)).status).toBe(200);
    // seat 1 is now a disconnected human (isBot false) — only the turn deadline can cover it
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(seats?.[1]).toMatchObject({ isBot: false, botControlled: false, connected: false });
    // the format-1 match still completes: seat 0 + seat 1 auto-play on timeout, seats 2,3 are bots
    await vi.waitFor(async () => {
      const st = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
      expect(st?.winner).not.toBeNull();
    }, { timeout: 20_000 });
    observer.close();
  }, 30_000);
});

describe('worker route: POST /api/tables/:code/takeover', () => {
  it('401 unauthenticated, 200 takeover on an open table', async () => {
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
    const { tableId } = await created.json<{ tableId: string }>();
    // creator fills bots WITH late-join on (query threads through the worker forward)
    const fb = await SELF.fetch(`https://example.com/api/tables/${tableId}/fill-bots?allowLateJoin=1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(fb.status).toBe(200);
    // no auth → 401
    const noAuth = await SELF.fetch(`https://example.com/api/tables/${tableId}/takeover?seat=1`, { method: 'POST' });
    expect(noAuth.status).toBe(401);
    // a fresh guest takes a bot seat → 200
    const late = await mint();
    const ok = await SELF.fetch(`https://example.com/api/tables/${tableId}/takeover?seat=1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${late.token}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, seat: 1 });
  });
});
