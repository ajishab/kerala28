import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

async function seatedTable(name: string, players = ['p1', 'p2', 'p3', 'p4']) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: name, format: 1, rated: false }) });
  for (const p of players) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

describe('GameTable websockets', () => {
  it('rejects unseated players and non-upgrade requests', async () => {
    const stub = await seatedTable('w-a', ['p1']);
    const noUpgrade = await stub.fetch('https://do/ws', { headers: { 'x-player-id': 'p1' } });
    expect(noUpgrade.status).toBe(426);
    await expect(WsClient.doSocket(stub, 'stranger')).rejects.toThrow('403');
  });

  it('welcomes each seat with its own redacted view and never another hand', async () => {
    const stub = await seatedTable('w-b');
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const views = await Promise.all(clients.map(async (c) => (await c.nextOfType('state')).view));
    views.forEach((view, i) => {
      expect(view.seat).toBe(i);
      expect(view.hand).toHaveLength(4);
      expect(view.phase).toBe('bidding');
    });
    const allHands = views.map((v) => new Set(v.hand));
    for (let a = 0; a < 4; a++)
      for (let b = 0; b < 4; b++)
        if (a !== b) for (const card of allHands[b]!) expect(allHands[a]!.has(card)).toBe(false);
    clients.forEach((c) => c.close());
  });

  it('answers resync and ping', async () => {
    const stub = await seatedTable('w-c');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.send({ type: 'resync' });
    const resynced = await c.nextOfType('state');
    expect(resynced.view.seat).toBe(0);
    c.send({ type: 'ping' });
    expect((await c.next()).type).toBe('pong');
    c.close();
  });

  it('broadcasts presence on connect/disconnect and replaces duplicate connections', async () => {
    const stub = await seatedTable('w-d');
    const c1 = await WsClient.doSocket(stub, 'p1');
    await c1.nextOfType('state');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c2.nextOfType('state');
    const seatsMsg = await c1.nextOfType('seats');
    expect(seatsMsg.seats[1]?.connected).toBe(true);
    const c1dup = await WsClient.doSocket(stub, 'p1');
    await c1dup.nextOfType('state');
    c2.close();
    const afterClose = await c1dup.nextOfType('seats');
    expect(afterClose.seats[1]?.connected).toBe(false);
    c1dup.close();
  });
});
