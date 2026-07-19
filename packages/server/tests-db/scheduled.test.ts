import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { env, fetchMock, createScheduledController, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker from '../src/worker';

// This is the DB project (vitest.db.config.ts sets SUPABASE_URL/KEY), so
// dbConfig() is non-null and scheduled() invokes the cleanup rpc.
const origin = 'https://test-project.supabase.co';

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});
afterEach(() => fetchMock.assertNoPendingInterceptors());
afterAll(() => fetchMock.deactivate());

async function runScheduled() {
  const ctrl = createScheduledController({ scheduledTime: new Date(0), cron: '*/30 * * * *' });
  const ctx = createExecutionContext();
  await worker.scheduled!(ctrl, env, ctx);
  await waitOnExecutionContext(ctx);
}

describe('scheduled() — with DB', () => {
  it('invokes delete_expired_anonymous with a ~6h-ago cutoff and logs the count', async () => {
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

    const before = Date.now();
    await runScheduled();
    const after = Date.now();

    const parsed = JSON.parse(body) as { p_cutoff: string };
    const cutoffMs = Date.parse(parsed.p_cutoff);
    // p_cutoff is now-6h, computed inside scheduled() between `before` and `after`.
    const sixH = 6 * 60 * 60 * 1000;
    expect(cutoffMs).toBeGreaterThanOrEqual(before - sixH - 1000);
    expect(cutoffMs).toBeLessThanOrEqual(after - sixH + 1000);
  });

  it('never throws unhandled when the rpc errors (swallowed, next run retries)', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'POST', path: '/rest/v1/rpc/delete_expired_anonymous' })
      .reply(500, 'boom');
    // Must resolve — the .catch in scheduled() swallows the PostgREST error.
    await expect(runScheduled()).resolves.toBeUndefined();
  });
});
