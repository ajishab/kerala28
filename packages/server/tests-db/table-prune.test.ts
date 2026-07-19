import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { env, fetchMock, runInDurableObject } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
// game_events honours this flag so ONE file can drive both a completed flush
// (prune fires) and a stuck flush (nothing pruned, retry-safe).
let flushShouldFail = false;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games?on_conflict=id' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/rpc/record_result' }).reply(204, '').persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'POST', path: '/rest/v1/game_events?on_conflict=game_id,seq' })
    .reply(() => (flushShouldFail ? { statusCode: 500, data: 'boom' } : { statusCode: 201, data: '' }))
    .persist();
});
afterAll(() => fetchMock.deactivate());

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

// Drives a format-1 bot match to a winner over a direct DO socket (mirrors
// tests-db/table-persistence.test.ts). Returns the still-open client.
async function botMatchToWinner(stub: DurableObjectStub, playerId: string): Promise<WsClient> {
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'x', format: 1, rated: false }) });
  await stub.fetch('https://do/join', {
    method: 'POST',
    headers: { 'x-player-id': playerId, 'x-handle': 'H', 'x-is-anonymous': '0' },
  });
  const c = await WsClient.doSocket(stub, playerId);
  const done = new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete')), 20_000);
    c.on((m: ServerMsg) => {
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.view.winner !== null) {
        clearTimeout(guard);
        resolve();
        return;
      }
      if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
    });
  });
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': playerId } });
  await done;
  return c;
}

const evKeysOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, async (_i, s) => [...(await s.storage.list({ prefix: 'ev:' })).keys()]);
const getNum = (stub: DurableObjectStub, k: string) =>
  runInDurableObject(stub, (_i, s) => s.storage.get<number>(k));

describe('GameTable ev: prune after flush', () => {
  it('deletes flushed ev: keys once flushedSeq advances (only seq <= flushedSeq)', async () => {
    flushShouldFail = false;
    const stub = stubFor('prune-ok');
    const c = await botMatchToWinner(stub, '11111111-1111-1111-1111-111111111111');
    c.close();
    await vi.waitFor(
      async () => {
        const seq = await getNum(stub, 'seq');
        const flushed = await getNum(stub, 'flushedSeq');
        expect(flushed).toBe(seq); // fully flushed
        expect(await evKeysOf(stub)).toEqual([]); // every flushed batch pruned
      },
      { timeout: 5000, interval: 50 },
    );
  }, 30_000);

  it('a FAILED flush leaves every ev: key intact and flushedSeq unadvanced (retry-safe)', async () => {
    flushShouldFail = true;
    const stub = stubFor('prune-fail');
    const c = await botMatchToWinner(stub, '22222222-2222-2222-2222-222222222222');
    c.close();
    await vi.waitFor(async () => expect(await getNum(stub, 'seq')).toBeGreaterThan(0), { timeout: 5000, interval: 50 });
    const seq = await getNum(stub, 'seq');
    // flushedSeq storage key is ABSENT until a successful flush (persist() never
    // writes it), so `?? 0` normalises undefined -> 0.
    expect((await getNum(stub, 'flushedSeq')) ?? 0).toBe(0); // never advanced — insert threw
    const evKeys = await evKeysOf(stub);
    expect(evKeys.length).toBe(seq!); // nothing pruned; all retained for retry
    flushShouldFail = false;
  }, 30_000);
});
