import { describe, it, expect, beforeAll, vi } from 'vitest';
import { SELF, fetchMock } from 'cloudflare:test';
import { guest } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
const ratingReads: string[] = [];

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock
    .get(origin)
    .intercept({
      method: 'GET',
      path: (p) => {
        if (!p.startsWith('/rest/v1/ratings')) return false;
        ratingReads.push(p);
        return true;
      },
    })
    .reply(200, JSON.stringify([{ rating: 1780.5, rd: 120, vol: 0.06 }]), {
      headers: { 'content-type': 'application/json' },
    })
    .persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'GET', path: /\/rest\/v1\/records\?.*/ })
    .reply(200, JSON.stringify([{ context: 'ranked', wins: 5, losses: 2 }]), {
      headers: { 'content-type': 'application/json' },
    })
    .persist();
});

describe('worker + supabase', () => {
  it('queue entry looks up the real rating for the right player and format', async () => {
    ratingReads.length = 0;
    const g = await guest();
    const res = await SELF.fetch(`https://example.com/api/queue/ws?format=6&token=${g.token}`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close(1000, 'test done');
    expect(ratingReads.length).toBeGreaterThanOrEqual(1);
    expect(ratingReads[0]).toContain(`user_id=eq.${g.playerId}`);
    expect(ratingReads[0]).toContain('format=eq.6');
  });

  it('GET /api/me returns stats from postgres', async () => {
    const g = await guest();
    const res = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    const me = await res.json<{ records: unknown[]; ratings: { rating: number }[] }>();
    expect(me.records).toEqual([{ context: 'ranked', wins: 5, losses: 2 }]);
    expect(me.ratings[0]?.rating).toBe(1780.5);
  });
});
