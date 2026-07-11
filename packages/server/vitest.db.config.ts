import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

/** Second test project: SUPABASE_* set so DO persistence paths actually run;
 *  all outbound Supabase traffic is intercepted with fetchMock. The main
 *  project keeps SUPABASE_* unset to prove database-less operation. */
export default defineWorkersConfig({
  test: {
    include: ['tests-db/**/*.test.ts'],
    poolOptions: {
      workers: {
        // Same upstream workaround as vitest.config.ts (workers-sdk#11031): SQLite-backed DO
        // storage can leave a transient .sqlite-shm sidecar file behind even without explicit
        // writes, and isolatedStorage snapshotting hard-asserts against that. Each test here
        // uses a distinct table/DO id, so disabling isolatedStorage doesn't weaken isolation.
        isolatedStorage: false,
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            DEV_AUTH_SECRET: 'test-secret',
            MM_WINDOW_BASE: '50',
            MM_WINDOW_STEP: '1000',
            MM_WINDOW_STEP_MS: '200',
            SUPABASE_URL: 'https://test-project.supabase.co',
            SUPABASE_SERVICE_KEY: 'sk-test',
          },
        },
      },
    },
  },
});
