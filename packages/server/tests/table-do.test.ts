import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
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
