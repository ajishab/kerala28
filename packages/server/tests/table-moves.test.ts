import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState, Move } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

async function startedTable(name: string) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: name, format: 1, rated: false }) });
  for (const p of ['p1', 'p2', 'p3', 'p4']) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
  const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
  // Concurrent connects fire peer-presence ('seats') broadcasts to already-registered
  // sockets while later sockets are still joining. Each seat i should observe exactly
  // (3 - i) such broadcasts (one per subsequently-joining peer); wait for all of them
  // to land before draining, so later assertions only see messages the action under
  // test produces.
  await Promise.all(
    clients.map(async (c, i) => {
      for (let n = 0; n < 3 - i; n++) await c.nextOfType('seats');
    }),
  );
  clients.forEach((c) => c.drainQueued());
  return { stub, clients, welcomes };
}

describe('GameTable moves', () => {
  it('applies a legal move and fans out filtered events + views to every seat', async () => {
    const { clients, welcomes } = await startedTable('m-a');
    const turn = welcomes[0]!.view.turn;
    const mover = clients[turn]!;
    const legal = welcomes[turn]!.legal;
    expect(legal.length).toBeGreaterThan(0);
    mover.send({ type: 'move', move: legal[0]! });
    const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
    for (const u of updates) {
      for (const e of u.events) {
        if (e.type === 'dealt') expect(e.visibleTo).toBe(u.view.seat);
      }
    }
    // exactly the new turn seat received legal moves
    updates.forEach((u) => {
      if (u.view.seat === u.view.turn) expect(u.legal.length).toBeGreaterThan(0);
      else expect(u.legal).toEqual([]);
    });
  });

  it('rejects an illegal move to the sender only, with no state change', async () => {
    const { stub, clients, welcomes } = await startedTable('m-b');
    const turn = welcomes[0]!.view.turn;
    const notTurn = ((turn + 1) % 4) as 0 | 1 | 2 | 3;
    const before = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    clients[notTurn]!.send({ type: 'move', move: { type: 'PASS', seat: notTurn } });
    const err = await clients[notTurn]!.nextOfType('error');
    expect(err.code).toBe('not_your_turn');
    const after = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(after).toEqual(before);
    // others heard nothing: a subsequent ping answers before any broadcast arrives
    clients[turn]!.send({ type: 'ping' });
    expect((await clients[turn]!.next()).type).toBe('pong');
  });

  it('overwrites a spoofed seat with the socket seat', async () => {
    const { clients, welcomes } = await startedTable('m-c');
    const turn = welcomes[0]!.view.turn;
    const spoofer = ((turn + 1) % 4) as 0 | 1 | 2 | 3;
    // spoofer claims to be the turn seat; server must treat it as spoofer's seat
    const forged: Move = { type: 'PASS', seat: turn };
    clients[spoofer]!.send({ type: 'move', move: forged });
    const err = await clients[spoofer]!.nextOfType('error');
    expect(err.code).toBe('not_your_turn');
  });

  it('plays a full hand of random legal moves over the wire without leaking a card', async () => {
    const { clients, welcomes } = await startedTable('m-d');
    const latest: (ServerMsg & { type: 'state' | 'events' })[] = [...welcomes];
    const frames: string[][] = [[], [], [], []];
    clients.forEach((c, i) => c.on((m) => frames[i]!.push(JSON.stringify(m))));
    let winner = welcomes[0]!.view.winner;
    let guard = 0;
    while (winner === null && guard++ < 500) {
      const turnSeat = latest[0]!.view.turn;
      const legal = latest[turnSeat]!.legal;
      expect(legal.length).toBeGreaterThan(0);
      clients[turnSeat]!.send({ type: 'move', move: legal[Math.floor(Math.random() * legal.length)]! });
      const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
      updates.forEach((u, i) => (latest[i] = u));
      winner = updates[0]!.view.winner;
    }
    expect(winner).not.toBeNull(); // format 1 + cut rule terminates fast
    // wire sweep: no frame delivered to seat i may contain a dealt event for another seat
    frames.forEach((seatFrames, i) => {
      for (const f of seatFrames) {
        const parsed = JSON.parse(f) as ServerMsg;
        if (parsed.type === 'events') {
          for (const e of parsed.events) {
            if (e.type === 'dealt') expect(e.visibleTo).toBe(i);
          }
        }
      }
    });
    clients.forEach((c) => c.close());
  });

  it('passes through the second_bid window and fans a raised event to all four seats', async () => {
    const { clients, welcomes } = await startedTable('m-e');
    const latest: (ServerMsg & { type: 'state' | 'events' })[] = [...welcomes];
    let guard = 0;
    // drive random legal moves until the public phase reaches second_bid
    while (latest[0]!.view.phase !== 'second_bid' && guard++ < 300) {
      const turnSeat = latest[0]!.view.turn;
      const legal = latest[turnSeat]!.legal;
      expect(legal.length).toBeGreaterThan(0);
      // Keep the winning bid < 28 so this single-hand (target 1) match reliably
      // opens the raise window — a bid of exactly 28 skips second_bid straight to
      // play, and the one hand would end the match with no window to observe.
      const pool = legal.filter((m) => !(m.type === 'BID' && m.value === 28));
      const pick = pool.length > 0 ? pool : legal;
      clients[turnSeat]!.send({ type: 'move', move: pick[Math.floor(Math.random() * pick.length)]! });
      const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
      updates.forEach((u, i) => (latest[i] = u));
      if (updates[0]!.view.winner !== null) break; // a bid-28 hand played out; next hand opens a window
    }
    expect(latest[0]!.view.phase).toBe('second_bid');
    const bidder = latest[0]!.view.turn;
    const raise = latest[bidder]!.legal.find((m) => m.type === 'RAISE');
    expect(raise).toBeDefined(); // the acting seat carries the raise option
    clients[bidder]!.send({ type: 'move', move: raise! });
    const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
    for (const u of updates) expect(u.events.some((e) => e.type === 'raised')).toBe(true); // public to all
    expect(updates[0]!.view.highBid!.value).toBe((raise as { value: number }).value); // contract carries the raised value
    expect(updates[0]!.view.phase).toBe('playing');
    clients.forEach((c) => c.close());
  });
});
