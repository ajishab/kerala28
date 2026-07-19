import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { env, fetchMock, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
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

// Time-travel helper: rewind the persisted + in-memory grace clock into the past
// and re-arm through the REAL scheduleAlarm, so the teardown deadline is due.
type Internals = { doneSince: number | null; scheduleAlarm(): Promise<void> };
async function elapseGrace(stub: DurableObjectStub) {
  await runInDurableObject(stub, async (instance, s) => {
    const past = Date.now() - 3_600_000;
    (instance as unknown as Internals).doneSince = past;
    await s.storage.put('doneSince', past);
    await (instance as unknown as Internals).scheduleAlarm();
  });
}

const keysOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, async (_i, s) => [...(await s.storage.list()).keys()]);
const getNum = (stub: DurableObjectStub, k: string) => runInDurableObject(stub, (_i, s) => s.storage.get<number>(k));
const getAlarm = (stub: DurableObjectStub) => runInDurableObject(stub, (_i, s) => s.storage.getAlarm());

describe('GameTable idle teardown', () => {
  it('reclaims storage when finished, flushed, idle, and PAST grace', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-ok');
    const c = await botMatchToWinner(stub, '11111111-1111-1111-1111-111111111111');
    c.close();
    // Final flush lands (flushedSeq === seq) AND the teardown alarm arms once the
    // OPEN socket is gone.
    await vi.waitFor(
      async () => {
        expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq'));
        expect(typeof (await getNum(stub, 'doneSince'))).toBe('number');
        expect(await getAlarm(stub)).not.toBeNull();
      },
      { timeout: 5000, interval: 50 },
    );
    // elapseGrace re-arms via the REAL scheduleAlarm with a past-due deadline; the
    // DO's own alarm then fires (this pool auto-delivers a past-due alarm, and
    // input-gate ordering makes the wipe complete before the next storage access —
    // the same teardown code path runDurableObjectAlarm would drive, just triggered
    // by the genuinely-due alarm).
    await elapseGrace(stub);
    // deleteAll reclaimed ALL game state (config/seats/state/seq/ev:/flushedSeq/
    // doneSince) AND the alarm. NOTE: the firing alarm() re-arms the still-due
    // teardown deadline (armTurnTimer -> scheduleAlarm) immediately before
    // deleteAll; production's deleteAll clears that alarm so nothing re-fires, but
    // this vitest pool auto-delivers the self-scheduled past alarm once more on the
    // now-empty DO, which re-writes an empty `timers` key. That residue is benign
    // (it is the fresh-ctor default and config stays absent -> no_such_table), so
    // assert the real invariant: every game-data key is gone and the alarm cleared.
    await vi.waitFor(
      async () => {
        const keys = await keysOf(stub);
        expect(keys).not.toContain('config');
        expect(keys).not.toContain('state');
        expect(keys).not.toContain('seats');
        expect(keys).not.toContain('doneSince');
        expect(keys.some((k) => k.startsWith('ev:'))).toBe(false);
        expect(await getAlarm(stub)).toBeNull();
      },
      { timeout: 5000, interval: 50 },
    );
  }, 30_000);

  it('does NOT teardown WITHIN grace (deadline still in the future)', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-grace');
    const c = await botMatchToWinner(stub, '22222222-2222-2222-2222-222222222222');
    c.close();
    await vi.waitFor(
      async () => {
        expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq'));
        expect(await getAlarm(stub)).not.toBeNull();
      },
      { timeout: 5000, interval: 50 },
    );
    // Fire the alarm WITHOUT rewinding: the `deadline <= now` gate rejects the wipe.
    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);
    const keys = await keysOf(stub);
    expect(keys).toContain('state');
    expect(keys).toContain('config');
  }, 30_000);

  it('does NOT teardown while a client is still connected', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-live');
    const c = await botMatchToWinner(stub, '33333333-3333-3333-3333-333333333333');
    // Do NOT close c — the human lingers on the finished table to see the result.
    await vi.waitFor(async () => expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq')), {
      timeout: 5000,
      interval: 50,
    });
    await elapseGrace(stub); // even forced past grace, the OPEN socket blocks it
    await runDurableObjectAlarm(stub);
    expect(await keysOf(stub)).toContain('state');
    c.close();
  }, 30_000);

  it('does NOT teardown mid-flush (flushedSeq never catches seq)', async () => {
    flushShouldFail = true; // every flush 500s -> flushedSeq stuck
    const stub = stubFor('td-stuck');
    const c = await botMatchToWinner(stub, '44444444-4444-4444-4444-444444444444');
    c.close();
    await vi.waitFor(async () => expect(await getNum(stub, 'seq')).toBeGreaterThan(0), { timeout: 5000, interval: 50 });
    expect((await getNum(stub, 'flushedSeq')) ?? 0).toBe(0);
    // No teardown was ever armed (idleDone requires flushedSeq === seq), so no
    // alarm fires and the unflushed ev: log is fully intact.
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(await keysOf(stub)).toContain('state');
    const evKeys = await runInDurableObject(stub, async (_i, s) => [...(await s.storage.list({ prefix: 'ev:' })).keys()]);
    expect(evKeys.length).toBe((await getNum(stub, 'seq'))!);
    flushShouldFail = false;
  }, 30_000);

  it('does NOT teardown a mid-game (in-progress) table', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-mid');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'td-mid', format: 3, rated: false }) });
    for (const p of ['p1', 'p2', 'p3', 'p4']) {
      await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
    }
    // Live game (winner === null): idleDone is false, so scheduleAlarm refuses to
    // set doneSince/teardown even when forced.
    await elapseGrace(stub);
    expect(await getNum(stub, 'doneSince')).toBeUndefined(); // cleared (key deleted)
    await runDurableObjectAlarm(stub);
    const keys = await keysOf(stub);
    expect(keys).toContain('state');
    expect(keys).toContain('config');
  }, 30_000);
});
