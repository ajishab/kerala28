import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { fetchMock } from 'cloudflare:test';
import {
  applyRatingUpdate,
  dbConfig,
  deleteExpiredAnonymous,
  finishGame,
  getProfile,
  getRating,
  insertGame,
  insertGameEvents,
  recordResult,
} from '../src/db';

const CFG = { url: 'https://test-project.supabase.co', serviceKey: 'sk-test' };
const origin = 'https://test-project.supabase.co';

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});
afterEach(() => fetchMock.assertNoPendingInterceptors());
afterAll(() => fetchMock.deactivate());

describe('dbConfig', () => {
  it('returns null unless both vars are set', () => {
    expect(dbConfig({})).toBeNull();
    expect(dbConfig({ SUPABASE_URL: 'https://x.co' })).toBeNull();
    expect(dbConfig({ SUPABASE_URL: 'https://x.co', SUPABASE_SERVICE_KEY: 'k' })).toEqual({
      url: 'https://x.co',
      serviceKey: 'k',
    });
  });
});

describe('PostgREST calls', () => {
  it('insertGame POSTs the games row as an ignore-duplicates upsert with service headers and snake_case columns', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/games?on_conflict=id',
        headers: (h) =>
          h['apikey'] === 'sk-test' &&
          h['authorization'] === 'Bearer sk-test' &&
          h['prefer'] === 'return=minimal,resolution=ignore-duplicates',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(201, '', {});
    await insertGame(CFG, {
      id: 'g-1',
      tableId: 'ABC234',
      format: 3,
      rated: true,
      seats: [{ seat: 0, playerId: 'p1', handle: 'H', isBot: false }],
    });
    // interceptor consumed (afterEach asserts none pending) + column names exact
    expect(JSON.parse(body)).toMatchObject({ id: 'g-1', table_id: 'ABC234', format: 3, rated: true });
  });

  it('finishGame POSTs the full row as a merge-duplicates upsert so it can land before insertGame', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/games?on_conflict=id',
        headers: (h) => h['prefer'] === 'return=minimal,resolution=merge-duplicates',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(201, '');
    await finishGame(
      CFG,
      { id: 'g-1', tableId: 'ABC234', format: 3, rated: true, seats: [{ seat: 0, playerId: 'p1', handle: 'H', isBot: false }] },
      1,
    );
    const parsed = JSON.parse(body) as { id: string; table_id: string; winner_team: number; ended_at: string };
    expect(parsed).toMatchObject({ id: 'g-1', table_id: 'ABC234', winner_team: 1 });
    expect(typeof parsed.ended_at).toBe('string');
  });

  it('insertGameEvents POSTs batch rows as an ignore-duplicates upsert', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/game_events?on_conflict=game_id,seq',
        headers: (h) => h['prefer'] === 'return=minimal,resolution=ignore-duplicates',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(201, '');
    await insertGameEvents(CFG, 'g-1', [
      { seq: 1, events: [{ type: 'hand_started' }] },
      { seq: 2, events: [{ type: 'bid' }] },
    ]);
    const rows = JSON.parse(body) as { game_id: string; seq: number }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ game_id: 'g-1', seq: 1 });
  });

  it('recordResult calls the rpc with exact arg names', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/rpc/record_result',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(204, '');
    await recordResult(CFG, { userId: 'u1', handle: 'H', isAnonymous: true, context: 'ranked', won: true });
    expect(JSON.parse(body)).toEqual({ p_user: 'u1', p_handle: 'H', p_anon: true, p_context: 'ranked', p_won: true });
  });

  it('deleteExpiredAnonymous calls the rpc with p_cutoff and returns the swept count', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/rpc/delete_expired_anonymous',
        headers: (h) => h['apikey'] === 'sk-test' && h['authorization'] === 'Bearer sk-test',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(200, '136', { headers: { 'content-type': 'application/json' } });
    const cutoff = '2026-07-18T00:00:00.000Z';
    const n = await deleteExpiredAnonymous(CFG, cutoff);
    expect(JSON.parse(body)).toEqual({ p_cutoff: cutoff });
    expect(n).toBe(136);
  });

  it('getRating parses a row and returns null for missing players', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ rating: 1622.5, rd: 92.1, vol: 0.059 }]), {
        headers: { 'content-type': 'application/json' },
      });
    expect(await getRating(CFG, 'u1', 3)).toEqual({ rating: 1622.5, rd: 92.1, vol: 0.059 });

    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u2.*/ })
      .reply(200, '[]', { headers: { 'content-type': 'application/json' } });
    expect(await getRating(CFG, 'u2', 3)).toBeNull();
  });

  it('applyRatingUpdate calls the rpc with games increment 1', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/rpc/apply_rating_update',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(204, '');
    await applyRatingUpdate(CFG, 'u1', 6, { rating: 1490.2, rd: 180.4, vol: 0.06 });
    expect(JSON.parse(body)).toEqual({ p_user: 'u1', p_format: 6, p_rating: 1490.2, p_rd: 180.4, p_vol: 0.06, p_games_inc: 1 });
  });

  it('getProfile fetches records and ratings in parallel', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/records\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ context: 'bot', wins: 3, losses: 1 }]), {
        headers: { 'content-type': 'application/json' },
      });
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ format: 3, rating: 1520, rd: 210 }]), {
        headers: { 'content-type': 'application/json' },
      });
    const profile = await getProfile(CFG, 'u1');
    expect(profile.records).toEqual([{ context: 'bot', wins: 3, losses: 1 }]);
    expect(profile.ratings).toEqual([{ format: 3, rating: 1520, rd: 210 }]);
  });

  it('rejects ids that could smuggle postgrest filter syntax', async () => {
    await expect(getRating(CFG, 'x,or=(id.eq.1)', 3)).rejects.toThrow(/unsafe id/);
    await expect(getProfile(CFG, 'a.b(c)')).rejects.toThrow(/unsafe id/);
  });

  it('throws on non-2xx', async () => {
    fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games?on_conflict=id' }).reply(500, 'boom');
    await expect(
      insertGame(CFG, { id: 'g', tableId: 'T', format: 1, rated: false, seats: [] }),
    ).rejects.toThrow(/games.*500/);
  });
});
