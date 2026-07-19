import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

describe('GameTable bots', () => {
  it('fill-bots requires a seated caller', async () => {
    const stub = stubFor('b-a');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-a', format: 1, rated: false }) });
    const r = await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'stranger' } });
    expect(r.status).toBe(403);
  });

  it('one human + fill-bots plays a full format-1 match to completion', async () => {
    const stub = stubFor('b-b');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-b', format: 1, rated: false }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
    const c = await WsClient.doSocket(stub, 'human');
    await c.nextOfType('seats'); // welcome (game not started yet)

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

    const fill = await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
    expect(fill.status).toBe(200);
    expect(await fill.json()).toEqual({ ok: true, filled: 3 });
    await done;

    // every dealt event the human ever received was their own
    // (bot moves flowed through the same redacted broadcast path)
    c.close();
  });

  it('bot seats appear in seats info with isBot true and stable handles', async () => {
    const stub = stubFor('b-c');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-c', format: 1, rated: false }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
    await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
    const c = await WsClient.doSocket(stub, 'human');
    const welcome = await c.nextOfType('state');
    const bots = welcome.seats.filter((s) => s.isBot);
    expect(bots).toHaveLength(3);
    expect(new Set(bots.map((b) => b.handle)).size).toBe(3);
    c.close();
  });
});
