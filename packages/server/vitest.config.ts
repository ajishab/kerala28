import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    poolOptions: {
      workers: {
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            DEV_AUTH_SECRET: 'test-secret',
            MM_WINDOW_BASE: '50',
            MM_WINDOW_STEP: '1000',
            MM_WINDOW_STEP_MS: '200',
          },
        },
        // SQLite-backed Durable Object storage can leave a transient .sqlite-shm
        // sidecar file behind even without explicit writes (workerd may open a
        // shared-memory WAL segment internally). @cloudflare/vitest-pool-workers'
        // isolated-storage snapshotting (push/pop per test) hard-asserts every
        // file under a DO's storage directory ends in `.sqlite` and crashes the
        // whole worker when it sees `.sqlite-shm`/`.sqlite-wal`. This is a known
        // upstream bug (cloudflare/workers-sdk#11031) only fixed by the Vitest 4
        // rewrite (vitest-pool-workers >=0.13, a breaking major upgrade out of
        // scope here). Each test in this suite uses a distinct table/DO id, so
        // disabling isolatedStorage (which only resets storage *between* tests
        // sharing the same id) does not weaken test isolation for us.
        isolatedStorage: false,
      },
    },
  },
});
