import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { env, fetchMock, createScheduledController, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker from '../src/worker';

// This is the DB-LESS project (vitest.config.ts pins SUPABASE_* empty), so
// dbConfig() is null and scheduled() must early-return with NO outbound fetch.
beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});
afterEach(() => fetchMock.assertNoPendingInterceptors());
afterAll(() => fetchMock.deactivate());

describe('scheduled() — DB-less', () => {
  it('no-ops (no fetch, no throw) when dbConfig() is null (staging/dev/CI)', async () => {
    const ctrl = createScheduledController({ scheduledTime: new Date(0), cron: '*/30 * * * *' });
    const ctx = createExecutionContext();
    await worker.scheduled!(ctrl, env, ctx);
    await waitOnExecutionContext(ctx);
    // No interceptor was registered; if scheduled() had attempted a fetch it
    // would have thrown against disableNetConnect. assertNoPendingInterceptors
    // (afterEach) confirms nothing was expected/left dangling.
    expect(true).toBe(true);
  });
});
