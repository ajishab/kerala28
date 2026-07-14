import { defineConfig, devices } from '@playwright/test';

/** Local + CI default: Playwright builds the production bundle and serves it
 *  with `vite preview` (which proxies /api — HTTP + WS — to the DB-less
 *  STAGING Worker by default; see vite.config.ts). Neither local e2e nor CI
 *  can ever touch the production Worker or database. Set K28_E2E_BASE_URL to
 *  drive an already-deployed URL directly (no webServer is started then). */
const baseURL = process.env.K28_E2E_BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // every spec drives live games on ONE deployed Worker — serialize
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // DEVIATION from plan text (see task report): unset, Playwright Test's
    // own default actionTimeout is 0 (unbounded) — a click() stuck on a
    // transiently-unstable target (e.g. a button mid-replace right as a WS
    // frame lands) then blocks for the *entire* remaining test budget instead
    // of the few seconds helpers.ts's own doc comment says it should take
    // ("Affordances can vanish ... the .catch(() => undefined) swallows that
    // race"). That recovery only fires if actions actually time out on a
    // human timescale, so it is bounded here explicitly.
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /mobile\.spec\.ts/,
    },
    {
      // 375×667 ergonomics project (Task 4's tap-target audit) — Chromium with
      // a phone viewport so only one browser binary is ever needed.
      name: 'mobile-375x667',
      use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true },
      testMatch: /mobile\.spec\.ts/,
    },
    {
      // The spec's R1 phone baseline (388×745). Same spec file runs at both
      // phone sizes; Playwright viewports are fixed, so this can only catch
      // content overflow / below-the-fold layout, never the vh-vs-dvh
      // distinction itself (verified by CSS grep + live iPhone check).
      name: 'mobile-388x745',
      use: { ...devices['Desktop Chrome'], viewport: { width: 388, height: 745 }, hasTouch: true, isMobile: true },
      testMatch: /mobile\.spec\.ts/,
    },
  ],
  webServer: process.env.K28_E2E_BASE_URL
    ? undefined
    : {
        // DEVIATION from plan text (see task report): packages/web/.env.production
        // bakes an absolute VITE_API_URL into the production bundle (correct for
        // a real Cloudflare Pages deploy, which has no dev/preview proxy). That
        // absolute URL defeats vite.config.ts's preview.proxy for this local
        // webServer build — the browser would hit the deployed Worker
        // cross-origin and get blocked (the Worker sends no CORS headers), so
        // "network problem" instead of a live table. Overriding VITE_API_URL to
        // empty for just this build restores the intended same-origin
        // proxy-through-preview path this plan documents.
        // Supabase vars are also blanked to force the guest auth path:
        // repeated e2e runs against the Supabase-configured build got
        // rate-limited by Supabase anonymous sign-ins (429 on
        // /auth/v1/signup) and polluted auth.users with throwaway
        // identities — the identity path is orthogonal to every UI flow
        // this suite covers.
        // --host 127.0.0.1 --strictPort: on Linux CI runners `vite preview`'s
        // default `localhost` bind can resolve to ::1 only, while the
        // readiness probe below dials IPv4 — the first CI run timed out
        // exactly this way (webServer up, probe never connected). Pin both
        // sides to the same address family.
        command:
          'VITE_API_URL= VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY= pnpm build && pnpm preview --host 127.0.0.1 --port 4173 --strictPort',
        url: 'http://127.0.0.1:4173/',
        reuseExistingServer: process.env.CI === undefined,
        timeout: 180_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
