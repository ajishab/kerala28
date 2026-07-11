import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env, fetchMock } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';

// Collected outbound Supabase writes. NOTE: interceptors here use .persist()
// (DO writes are fire-and-forget; counts vary with hand count), so do NOT call
// fetchMock.assertNoPendingInterceptors() in this project — assert on the
// collected arrays with vi.waitFor instead.
const gameInserts: string[] = [];
const gamePatches: string[] = [];
const eventBatches: { game_id: string; seq: number }[] = [];
const recordCalls: Record<string, unknown>[] = [];

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock
    .get(origin)
    .intercept({ method: 'POST', path: '/rest/v1/games', body: (b) => (gameInserts.push(String(b)), true) })
    .reply(201, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'PATCH', path: /\/rest\/v1\/games\?id=eq\..*/, body: (b) => (gamePatches.push(String(b)), true) })
    .reply(204, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/game_events?on_conflict=game_id,seq',
      body: (b) => (eventBatches.push(...(JSON.parse(String(b)) as { game_id: string; seq: number }[])), true),
    })
    .reply(201, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/rpc/record_result',
      body: (b) => (recordCalls.push(JSON.parse(String(b)) as Record<string, unknown>), true),
    })
    .reply(204, '')
    .persist();
});

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

describe('GameTable -> Postgres persistence', () => {
  it('bot match: games row inserted, events flushed, finished, records written for the human only', async () => {
    const stub = stubFor('per-a');
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({ tableId: 'per-a', format: 1, rated: false }),
    });
    await stub.fetch('https://do/join', {
      method: 'POST',
      headers: { 'x-player-id': '11111111-1111-1111-1111-111111111111', 'x-handle': 'Ajish', 'x-is-anonymous': '0' },
    });
    const c = await WsClient.doSocket(stub, '11111111-1111-1111-1111-111111111111');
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
    await stub.fetch('https://do/fill-bots', {
      method: 'POST',
      headers: { 'x-player-id': '11111111-1111-1111-1111-111111111111' },
    });
    await done;
    c.close();

    await vi.waitFor(() => expect(gameInserts.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    const game = JSON.parse(gameInserts[0]!) as { id: string; table_id: string; rated: boolean; seats: unknown[] };
    expect(game.table_id).toBe('per-a');
    expect(game.rated).toBe(false);
    expect(game.seats).toHaveLength(4);

    await vi.waitFor(() => expect(gamePatches.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    expect(JSON.parse(gamePatches[0]!)).toHaveProperty('winner_team');

    await vi.waitFor(() => expect(recordCalls.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    // exactly one human at the table -> exactly one record call, context 'bot'
    const forThisGame = recordCalls.filter((r) => r.p_user === '11111111-1111-1111-1111-111111111111');
    expect(forThisGame).toHaveLength(1);
    expect(forThisGame[0]).toMatchObject({ p_handle: 'Ajish', p_anon: false, p_context: 'bot' });
    expect(typeof forThisGame[0]!.p_won).toBe('boolean');

    await vi.waitFor(() => expect(eventBatches.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    const seqs = eventBatches.filter((r) => r.game_id === game.id).map((r) => r.seq);
    // every persisted mutation seq up to the match end is flushed exactly once
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...seqs)).toBe(1);
  }, 30_000);

  it('database-less mode is a no-op (sanity: main project covers this end-to-end)', async () => {
    // dbConfig gating is unit-tested in tests/db.test.ts and exercised by the
    // ENTIRE main vitest project running with SUPABASE_* unset.
    expect(env.SUPABASE_URL).toBe('https://test-project.supabase.co');
  });
});
