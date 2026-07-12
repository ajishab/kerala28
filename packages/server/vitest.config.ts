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
            // Explicitly pinned empty: miniflare auto-loads a developer's local
            // packages/server/.dev.vars (which, per docs/supabase-setup.md, is
            // expected to hold the REAL Supabase project's URL/service key for
            // manual `wrangler dev` testing — there is only one, free-tier
            // Supabase project). Without this override those real credentials
            // would silently flow into this suite too, and dbConfig()'s
            // null-gate (src/db.ts) would then perform genuine persistence
            // against production from every test run. An explicit binding here
            // always wins over .dev.vars (proven by vitest.db.config.ts, whose
            // fake SUPABASE_URL is what tests-db/**/*.test.ts actually observes),
            // so this suite stays database-less regardless of local .dev.vars
            // contents.
            SUPABASE_URL: '',
            SUPABASE_SERVICE_KEY: '',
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
