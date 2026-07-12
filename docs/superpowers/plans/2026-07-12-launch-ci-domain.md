# Launch Infrastructure — CI, Staging, Production Serving, kerala28.com

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take Kerala28 from "a Worker on workers.dev + a local-only repo" to launched: private GitHub repo with CI, a DB-less staging Worker that e2e can never pollute production through, the PWA served in production from the same Worker as the API, and kerala28.com attached.

**Architecture:** One Cloudflare Worker (`kerala28-server`) serves both the PWA (Workers Static Assets from `packages/web/dist`) and `/api` — same origin everywhere, so CORS is never implemented. A second wrangler environment (`kerala28-server-staging`) runs the identical server code DATABASE-LESS (the `dbConfig()` null-gate: no `SUPABASE_SERVICE_KEY` ⇒ every persistence path is a no-op) and is the only target dev/e2e/CI ever hit by default. GitHub Actions runs typecheck → tests → web build → e2e-against-staging, and on `main` deploys staging then production — gated on a `CLOUDFLARE_API_TOKEN` secret that only the owner can create, degrading to a green skip until then.

**Tech Stack:** pnpm 9 monorepo (Node ≥22), wrangler ^4.20.0 (JSONC config, Workers Static Assets, DO SQLite), GitHub Actions (`pnpm/action-setup@v6`, `actions/setup-node@v6`, `actions/checkout@v6`), Playwright (chromium only), gh CLI, Cloudflare Custom Domains, Namecheap (registrar).

## Design decision: how the PWA is served in production

**Decision: Workers Static Assets on the EXISTING `kerala28-server` Worker** (not Cloudflare Pages, which spec §2/§9 originally named). Rationale, against `.superpowers/ultra/plan5/cf-docs.md` (verified against live Cloudflare docs 2026-07-12):

1. **Same origin kills the CORS launch gate entirely.** The server sends no CORS headers today and never will — `packages/web/.env.production`'s two documented launch gates (cross-origin TLS + CORS) simply cease to exist. Production works exactly like dev/preview already do (same-origin via proxy): `VITE_API_URL` becomes empty.
2. **Cloudflare's explicit, current recommendation** (official blog, 2025-04-08): "Now that Workers supports both serving static assets and server-side rendering, you should start with Workers." Pages gets no further investment.
3. **No disqualifier found.** WebSockets work identically through Workers Custom Domains (cf-docs §2); with `run_worker_first: ["/api/*", "/health"]` the WS upgrade paths under `/api/` always reach the fetch handler (asset routing never shadows them — cf-docs §1, inference flagged there and made moot by the explicit glob). Preview URLs carry the assets config (cf-docs §3, inferred-consistent). File limits (20k files free plan) are 3 orders of magnitude above our ~11-file dist.
4. **One deploy, one custom domain, one worker** — no second deployable, no Pages project, no split rollout.
5. **Verified this session:** `wrangler deploy --dry-run --env production` with `assets` under the `env.production` block parses and reads `../web/dist` cleanly on wrangler 4.110.0 (resolved from the repo's `^4.20.0`); DO bindings confirmed non-inheritable (must be redeclared per env — wrangler warns otherwise).

Consequences: `worker.ts` needs **zero code changes** (assets are matched before the Worker for all non-glob paths; the final JSON 404 still owns unmatched `/api/*`), the spec's architecture line and decisions log get amended (Task 5 — the spec has been amended twice before, precedent established), and assets live only in `env.production` so tests (`vitest-pool-workers` reads `wrangler.jsonc`) and `wrangler dev` never require a built `dist/`.

## Global Constraints

- **Node ≥22** (root `engines`, `.nvmrc` = `22`); **pnpm@9.0.0** via root `packageManager` — CI must not pin a different pnpm version (action resolves it from `packageManager`).
- **wrangler ^4.20.0** is a devDependency of `@kerala28/server`; every wrangler command runs as `pnpm --filter @kerala28/server exec wrangler …` — never a global install.
- **Cloudflare account** `1f563a145ab9a212307dfcaab7ee3724`; workers.dev subdomain `ajishab`; production Worker name **`kerala28-server`** (never rename — DO state and secrets live on it); staging Worker name **`kerala28-server-staging`**.
- **Bare `wrangler deploy` (no `--env`) must never target production.** With multiple environments defined, wrangler only WARNS and then deploys the TOP-LEVEL environment (verified live, wrangler 4.110.0) — so the top-level env in `wrangler.jsonc` is deliberately named **`kerala28-server-dev`** (Tasks 3–4), never `kerala28-server`. A bare deploy therefore at worst creates a throwaway dev Worker; it can never strip production's assets or (post-Task 7) its custom-domain routes. All real deploys go through `pnpm run deploy` / `pnpm run deploy:staging`.
- **Supabase** project ref `ltpsgndxoyqoojrrqmer` → URL `https://ltpsgndxoyqoojrrqmer.supabase.co`.
- **CORS is never implemented — anywhere.** Same-origin is the production design; dev/preview stay same-origin through the Vite proxy.
- **Staging is DATABASE-LESS by design:** `SUPABASE_SERVICE_KEY` must NEVER be set on `kerala28-server-staging` (as var or secret). `dbConfig()` requires BOTH `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`; without the key all persistence no-ops (`packages/server/src/db.ts:11-14`).
- **CI and e2e must never touch the production Worker or production database.** Default proxy/e2e target is staging; production is explicit opt-in via `K28_PROXY_TARGET`.
- **Free tier only** (spec §7 cost guardrail): staging Worker, static assets (asset requests are free on Workers), CI on public-runner minutes for a private repo's free allotment — all $0 at current scale.
- **Secrets never enter git.** `.dev.vars` stays gitignored; the only new secret is the GitHub Actions secret `CLOUDFLARE_API_TOKEN` (owner-created) and staging's `DEV_AUTH_SECRET` (wrangler secret, fresh random value — never reuse production's).
- **Owner-gated steps** (Cloudflare dashboard token creation, zone add, Namecheap nameserver change) live in explicitly-marked "Owner checklist" blocks. Agent tasks never silently block on them: Task 6's workflow skips deploy while the secret is absent; Task 7's routes stay commented until the zone is active.
- Conventional commits; `git push` at the end of every task (origin exists after Task 1).

---

### Task 1: Repo hygiene + private GitHub repo

**Files:**
- Modify: `.gitignore`
- Commit (already written, currently untracked): `docs/superpowers/plans/2026-07-12-launch-ci-domain.md` — this plan document

**Interfaces:**
- Consumes: gh CLI authenticated as `ajishab` (repo+workflow scopes — verified this session); no git remote exists yet; branch `main`.
- Produces: private repo `github.com/ajishab/kerala28` as `origin` with `main` pushed and upstream set. Every later task ends with `git push`.

- [ ] **Step 1: Close the three verified gitignore gaps**

`git check-ignore` verified (deploy-surface.md §4) that `.superpowers/` (local planning artifacts — decision: keep local-only), `.playwright-mcp/` (~60 MCP screenshot/session files), and two root screenshots (`kerala28-live-bidding.png`, `kerala28-live-win.png`) would all be swept up by a naive `git add`. Replace `.gitignore` with exactly:

```gitignore
node_modules/
dist/
.claude/scheduled_tasks.lock
.dev.vars
.wrangler/
.env.local
packages/web/test-results/
packages/web/playwright-report/
.superpowers/
.playwright-mcp/
/*.png
```

(`/*.png` ignores root-level screenshots only; any future `docs/**.png` is unaffected. `packages/web/.env` and `.env.production` stay tracked on purpose — they contain only the browser-safe publishable key and public URLs.)

- [ ] **Step 2: Verify the working tree is push-clean**

Run: `git status --short`
Expected: exactly two lines — ` M .gitignore` and `?? docs/superpowers/plans/2026-07-12-launch-ci-domain.md`. The latter is this plan document itself: it matches none of the new ignore rules ON PURPOSE (sibling plan docs under `docs/superpowers/plans/` are all tracked — precedent), and Step 3 commits it. No other `??` entries remain.

Run: `git check-ignore -v .superpowers .playwright-mcp kerala28-live-bidding.png kerala28-live-win.png`
Expected: four lines, each naming the matching new `.gitignore` rule.

- [ ] **Step 3: Commit the hygiene fix (including this plan document)**

The plan doc is committed, not ignored — every sibling plan under `docs/superpowers/plans/` is tracked, and the whole-plan verification (`git status --short` clean) is unsatisfiable if it stays untracked:

```bash
git add .gitignore docs/superpowers/plans/2026-07-12-launch-ci-domain.md
git commit -m "chore: gitignore local planning artifacts, MCP session files, root screenshots; track launch plan"
```

- [ ] **Step 4: Create the private repo and push**

Run from the repo root:

```bash
gh repo create kerala28 --private --source . --remote origin --push \
  --description "Kerala28 — the classic 28 card game as a PWA (Preact + Cloudflare Workers/DO + Supabase)"
```

Expected output includes:
```
✓ Created repository ajishab/kerala28 on GitHub
✓ Added remote https://github.com/ajishab/kerala28.git
✓ Pushed commits to https://github.com/ajishab/kerala28.git
```

- [ ] **Step 5: Set upstream tracking and verify**

```bash
git push -u origin main
gh repo view ajishab/kerala28 --json visibility,defaultBranchRef --jq '.visibility + " " + .defaultBranchRef.name'
```
Expected: `git push` reports `Everything up-to-date` (or `branch 'main' set up to track`); `gh repo view` prints `PRIVATE main`.

---

### Task 2: Mid-flight redeploy safety — legacy-seat rehydration default

**Files:**
- Modify: `packages/server/src/table-do.ts` (constructor line 90 + new exported helper after the `StoredSeat` interface, line 46)
- Create: `packages/server/tests/rehydrate.test.ts`

**Interfaces:**
- Consumes: `StoredSeat` (module-private interface, `table-do.ts:35-46`); the DO constructor's `blockConcurrencyWhile` rehydration (`table-do.ts:87-96`).
- Produces: `export function rehydrateSeat(s: LegacyStoredSeat | null): StoredSeat | null` from `packages/server/src/table-do.ts`. Reaches production via Task 4's first deploy.

**Why now (promoted from the deferred ledger):** `finalizeMatch` scores a seat as abandoned when `!s.everConnected` (`table-do.ts:422`), and rematch refuses when the same predicate holds (`:617`). A seat persisted by a build that predates the `everConnected` field rehydrates with the field `undefined` — falsy — so **the first redeploy over a mid-flight game would mark every seated human an abandoner and break their rematch.** Deploys become routine in this very plan (Tasks 3, 4, 6, 7), so this lands before any of them redeploy production.

- [ ] **Step 1: Write the failing test**

Create `packages/server/tests/rehydrate.test.ts` with exactly:

```ts
import { describe, expect, it } from 'vitest';
import { rehydrateSeat } from '../src/table-do';

/** The persisted seat shape BEFORE the everConnected field existed
 *  (pre-2026-07-11 abandonment work) — no everConnected key at all. */
const legacySeat = {
  playerId: 'p1',
  handle: 'p1',
  connected: true,
  isBot: false,
  botControlled: false,
  anon: true,
};

describe('legacy seat rehydration (mid-flight redeploy)', () => {
  it('defaults a missing everConnected to true — a legacy human seat is never an abandoner', () => {
    expect(rehydrateSeat(legacySeat)).toEqual({ ...legacySeat, everConnected: true });
  });

  it('preserves an explicit everConnected: false (post-field seat that never showed up)', () => {
    expect(rehydrateSeat({ ...legacySeat, everConnected: false })!.everConnected).toBe(false);
  });

  it('preserves an explicit everConnected: true', () => {
    expect(rehydrateSeat({ ...legacySeat, everConnected: true })!.everConnected).toBe(true);
  });

  it('passes empty seats through', () => {
    expect(rehydrateSeat(null)).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @kerala28/server exec vitest run tests/rehydrate.test.ts`
Expected: FAIL — `SyntaxError: The requested module '../src/table-do' does not provide an export named 'rehydrateSeat'` (or an equivalent missing-export error from the workers pool).

- [ ] **Step 3: Implement the helper and use it at rehydration**

In `packages/server/src/table-do.ts`, immediately after the closing `}` of the `StoredSeat` interface (line 46, before `interface Timers {`), insert:

```ts
/** Persisted-seat shape across deploys: seats written by a build that
 *  predates `everConnected` (pre-2026-07-11 abandonment work) lack the field. */
type LegacyStoredSeat = Omit<StoredSeat, 'everConnected'> & { everConnected?: boolean };

/** Rehydration default for legacy seats: `everConnected ?? true`. A legacy
 *  seat can only have been persisted mid-game by the previous deploy, so
 *  assume its human showed up — a mid-flight redeploy must never turn a
 *  seated human into an abandoner (finalizeMatch samples `!s.everConnected`)
 *  or block same-seats rematch (`humanGone` uses the same predicate). */
export function rehydrateSeat(s: LegacyStoredSeat | null): StoredSeat | null {
  return s === null ? null : { ...s, everConnected: s.everConnected ?? true };
}
```

Then in the constructor's `blockConcurrencyWhile`, replace the exact line

```ts
      this.seats = (stored.get('seats') as (StoredSeat | null)[] | undefined) ?? [null, null, null, null];
```

with

```ts
      this.seats = ((stored.get('seats') as (LegacyStoredSeat | null)[] | undefined) ?? [null, null, null, null]).map(rehydrateSeat);
```

- [ ] **Step 4: Run the new test, the full server suite, and typecheck**

Run: `pnpm --filter @kerala28/server exec vitest run tests/rehydrate.test.ts`
Expected: PASS (4 tests).

Run: `pnpm --filter @kerala28/server test && pnpm --filter @kerala28/server typecheck`
Expected: both vitest configs green, tsc clean.

- [ ] **Step 5: Commit and push**

```bash
git add packages/server/src/table-do.ts packages/server/tests/rehydrate.test.ts
git commit -m "fix(server): legacy-seat rehydration defaults everConnected true (mid-flight redeploy safety)"
git push
```

---

### Task 3: Staging Worker (DB-less) + repoint the dev/e2e proxy + WS smoke script

**Files:**
- Modify: `packages/server/wrangler.jsonc` (full rewrite below)
- Modify: `packages/web/vite.config.ts` (full rewrite below)
- Modify: `package.json` (root — add `deploy:staging`)
- Create: `scripts/smoke-ws.mjs`

**Interfaces:**
- Consumes: `dbConfig()` null-gate (both Supabase vars required — `packages/server/src/db.ts`); `getJwks()` needs only `SUPABASE_URL` (`packages/server/src/auth.ts:159-160`); worker routes `POST /api/guest`, `POST /api/tables`, `POST /api/tables/:code/fill-bots`, `GET /api/tables/:code/ws?token=` (`packages/server/src/worker.ts`).
- Produces: live Worker `https://kerala28-server-staging.ajishab.workers.dev` (DB-less, own `DEV_AUTH_SECRET`); root script `pnpm run deploy:staging`; CLI `node scripts/smoke-ws.mjs [baseUrl]` (defaults to staging; exit 0 on success, 1 otherwise) — reused by Tasks 4, 6, 7; Vite proxy default = staging (consumed by Playwright's webServer and `pnpm dev`).

**Decision — manual dev default:** dev ALSO defaults to staging. Context: today e2e polluted the production DB with 942 test games before cleanup; pointing every implicit local run (dev and preview alike) at staging makes production writes impossible without an explicit `K28_PROXY_TARGET` opt-in. Trade-off accepted: against staging, `/api/me` shows empty records/ratings and ranked queues use the 1500 default — gameplay is fully functional (DB-less mode is first-class by design). Staging gets `SUPABASE_URL` as a plain var (it is public, not a secret) so Supabase-JWT sign-ins still verify via JWKS during manual dev; without the service key it remains strictly DB-less.

- [ ] **Step 1: Rewrite `packages/server/wrangler.jsonc`**

Full new contents:

```jsonc
{
  // DELIBERATELY NOT "kerala28-server": the top-level (default) environment
  // name must never collide with the production Worker's. With multiple
  // environments defined, a bare `wrangler deploy` (no --env) only WARNS and
  // then proceeds against the top-level environment (verified live on
  // wrangler 4.110.0) — a colliding name would silently redeploy the live
  // production Worker. With this distinct name, a bare deploy at worst
  // creates a harmless throwaway kerala28-server-dev Worker; production is
  // unreachable without an explicit `--env production`.
  "name": "kerala28-server-dev",
  "main": "src/worker.ts",
  "compatibility_date": "2026-06-01",
  "account_id": "1f563a145ab9a212307dfcaab7ee3724",

  // Top-level environment = local dev (`wrangler dev`) and the vitest
  // workers pool (vitest.config.ts wrangler.configPath). Deploys go through
  // the root scripts ONLY — never run bare `wrangler deploy`:
  //   pnpm run deploy:staging   (kerala28-server-staging: API only, DB-less)
  "durable_objects": {
    "bindings": [
      { "name": "GAME_TABLE", "class_name": "GameTable" },
      { "name": "MATCHMAKER", "class_name": "Matchmaker" }
    ]
  },
  // DO migrations are top-level only and apply to every environment.
  // Append new tags; never edit v1 in place.
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameTable", "Matchmaker"] }
  ],
  "env": {
    "staging": {
      "name": "kerala28-server-staging",
      // SUPABASE_URL alone lets staging verify real Supabase JWTs (JWKS
      // fetch in auth.ts) so manual dev through the vite proxy works with
      // Supabase sign-in. DATABASE-LESS BY DESIGN: SUPABASE_SERVICE_KEY must
      // NEVER be set here (or as a staging secret) — dbConfig() requires
      // BOTH vars, so without the key every persistence path is a no-op and
      // no dev/e2e/CI run can ever write to the production database.
      "vars": { "SUPABASE_URL": "https://ltpsgndxoyqoojrrqmer.supabase.co" },
      // Non-inheritable: DO bindings must be redeclared per environment.
      "durable_objects": {
        "bindings": [
          { "name": "GAME_TABLE", "class_name": "GameTable" },
          { "name": "MATCHMAKER", "class_name": "Matchmaker" }
        ]
      }
    }
  }
}
```

- [ ] **Step 2: Verify config parses for deploys AND for tests**

Run: `pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env staging`
Expected: `Your Worker has access to the following bindings:` listing `env.GAME_TABLE (GameTable)` and `env.MATCHMAKER (Matchmaker)`, ending `--dry-run: exiting now.` No warning about bindings missing from `env.staging`.

Run: `pnpm --filter @kerala28/server test`
Expected: green — the vitest workers pool still parses the config (it uses the top-level environment, whose rename to `kerala28-server-dev` is behavior-neutral for tests and `wrangler dev`; it exists only so a bare `wrangler deploy` can never target the production Worker).

- [ ] **Step 3: Deploy staging and set its own auth secret**

```bash
pnpm --filter @kerala28/server exec wrangler deploy --env staging
openssl rand -hex 32 | pnpm --filter @kerala28/server exec wrangler secret put DEV_AUTH_SECRET --env staging
```
Expected: deploy prints `Deployed kerala28-server-staging` with URL `https://kerala28-server-staging.ajishab.workers.dev`; secret put prints `✨ Success! Uploaded secret DEV_AUTH_SECRET` (this creates a new version — fine). Fresh random secret: staging guest tokens can never be replayed against production.

Run: `curl -fsS https://kerala28-server-staging.ajishab.workers.dev/health`
Expected: `{"ok":true,"engine":"<current engine version>"}`

- [ ] **Step 4: Create `scripts/smoke-ws.mjs`**

Full contents:

```js
#!/usr/bin/env node
/** Post-deploy WebSocket smoke: guest mint → create table → fill bots →
 *  expect the welcome `state` frame over a live WS. Run against STAGING
 *  (DB-less — writes nothing) after every deploy; against production it
 *  creates ONE real casual (rated:false) games row, so use it there
 *  deliberately. Usage: node scripts/smoke-ws.mjs [baseUrl]
 *  Node >=22 (global fetch + WebSocket). Exits 0 on success, non-zero otherwise. */
const base = (process.argv[2] ?? 'https://kerala28-server-staging.ajishab.workers.dev').replace(/\/+$/, '');

async function post(path, token, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

const health = await (await fetch(`${base}/health`)).json();
if (health.ok !== true) throw new Error(`health failed: ${JSON.stringify(health)}`);

const guest = await post('/api/guest');
const { tableId } = await post('/api/tables', guest.token, { format: 1 });
await post(`/api/tables/${tableId}/fill-bots`, guest.token);

const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/tables/${tableId}/ws?token=${encodeURIComponent(guest.token)}`);
const state = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no state frame within 15s')), 15_000);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.type === 'state') { clearTimeout(timer); resolve(msg); }
  };
  ws.onerror = () => { clearTimeout(timer); reject(new Error('ws transport error')); };
  ws.onclose = (ev) => { clearTimeout(timer); reject(new Error(`ws closed before state: ${ev.code} ${ev.reason}`)); };
});
ws.close(1000);
console.log(`OK ${base} — health engine=${health.engine}, table ${tableId} live, '${state.type}' frame received over WS`);
process.exit(0);
```

- [ ] **Step 5: Run the smoke against staging**

Run: `node scripts/smoke-ws.mjs`
Expected: `OK https://kerala28-server-staging.ajishab.workers.dev — health engine=…, table <CODE> live, 'state' frame received over WS`, exit 0. (DB-less: this wrote nothing anywhere.)

- [ ] **Step 6: Repoint the Vite proxy default at staging**

Full new contents of `packages/web/vite.config.ts`:

```ts
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev/preview proxy: the server sends no CORS headers BY DESIGN (production
// serves the PWA as static assets from the same Worker — same origin), so
// dev keeps all /api traffic same-origin and proxies it (HTTP + WebSocket).
// The DEFAULT TARGET IS THE DB-LESS STAGING WORKER so that no local run —
// manual dev or the Playwright webServer — can ever write to the production
// database (on staging, gameplay fully works; /api/me shows empty records
// and ranked queues use the 1500 default rating). Override explicitly:
//   K28_PROXY_TARGET=http://127.0.0.1:8787                        # local `wrangler dev`
//   K28_PROXY_TARGET=https://kerala28-server.ajishab.workers.dev  # production (explicit opt-in)
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server-staging.ajishab.workers.dev';

// Shared by dev AND preview. Vite's preview.proxy defaults to server.proxy,
// but the Playwright tier (playwright.config.ts webServer → `vite preview`)
// depends on it, so it is stated explicitly rather than inherited.
const apiProxy = {
  '/api': { target: proxyTarget, changeOrigin: true, ws: true },
};

export default defineConfig({
  plugins: [preact()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        sw: fileURLToPath(new URL('src/sw.ts', import.meta.url)),
      },
      output: {
        // sw.js must be a stable, unhashed path at the scope root.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  server: {
    proxy: apiProxy,
  },
  preview: {
    proxy: apiProxy,
    port: 4173,
    strictPort: true,
  },
});
```

- [ ] **Step 7: Add the root `deploy:staging` script**

Full new contents of root `package.json`:

```json
{
  "name": "kerala28",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run && pnpm --filter @kerala28/server test && pnpm --filter @kerala28/web test",
    "test:watch": "vitest",
    "typecheck": "pnpm -r --if-present typecheck",
    "deploy:staging": "pnpm --filter @kerala28/server exec wrangler deploy --env staging"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  },
  "packageManager": "pnpm@9.0.0",
  "engines": { "node": ">=22" }
}
```

- [ ] **Step 8: Prove e2e now drives staging, not production**

Run one representative spec through the full webServer path (build + `vite preview` + proxy):

```bash
pnpm --filter @kerala28/web exec playwright test bot-game.spec.ts --project=desktop
```
Expected: `1 passed` (allow ~3–5 min: it rebuilds the PWA with blanked `VITE_*` and plays a live bot game — now on staging). Optional cross-check in a second terminal while it runs: `pnpm --filter @kerala28/server exec wrangler tail kerala28-server-staging --format pretty` shows the `/api` traffic arriving on staging.

- [ ] **Step 9: Commit and push**

```bash
git add packages/server/wrangler.jsonc packages/web/vite.config.ts package.json scripts/smoke-ws.mjs
git commit -m "feat(infra): DB-less staging worker; dev/e2e default to staging, never prod"
git push
```

---

### Task 4: Production serving — the PWA as Workers Static Assets on kerala28-server

**Files:**
- Modify: `packages/server/wrangler.jsonc` (full rewrite below — adds `env.production`)
- Create: `packages/web/public/_headers`
- Modify: `packages/web/.env.production` (full rewrite below)
- Modify: `package.json` (root — add `deploy`)

**Interfaces:**
- Consumes: `packages/web` build (`vite build && node scripts/build-sw.mjs` → `dist/` with unhashed `sw.js`/`index.html` at root, hashed chunks under `assets/`); `scripts/smoke-ws.mjs` (Task 3); web `readConfig` — empty `VITE_API_URL` ⇒ same-origin (`packages/web/src/config.ts:12`, `wsUrl` falls back to `location.origin`).
- Produces: root script `pnpm run deploy` (build web → deploy production Worker with assets); the live PWA at `https://kerala28-server.ajishab.workers.dev/`; a commented `routes` block that Task 7 uncomments. No `worker.ts` change — the existing final `return Response.json({ error: 'not_found' }, { status: 404 })` keeps owning unmatched `/api/*` because only the `run_worker_first` globs reach the Worker.

- [ ] **Step 1: Rewrite `packages/server/wrangler.jsonc` with `env.production`**

Full new contents:

```jsonc
{
  // DELIBERATELY NOT "kerala28-server": the top-level (default) environment
  // name must never collide with env.production's. With multiple environments
  // defined, a bare `wrangler deploy` (no --env) only WARNS and then proceeds
  // against the top-level environment (verified live on wrangler 4.110.0) —
  // a colliding name would silently redeploy the live production Worker with
  // NO assets (PWA dark: the JSON 404 owns every non-/api path) and no
  // custom-domain routes. With this distinct name, a bare deploy at worst
  // creates a harmless throwaway kerala28-server-dev Worker; production is
  // unreachable without an explicit `--env production`.
  "name": "kerala28-server-dev",
  "main": "src/worker.ts",
  "compatibility_date": "2026-06-01",
  "account_id": "1f563a145ab9a212307dfcaab7ee3724",

  // Top-level environment = local dev (`wrangler dev`) and the vitest
  // workers pool (vitest.config.ts wrangler.configPath). NO assets here:
  // tests and `wrangler dev` stay API-only and never require ../web/dist.
  // Deploys go through the root scripts ONLY — never run bare `wrangler deploy`:
  //   pnpm run deploy           (production: PWA assets + API)
  //   pnpm run deploy:staging   (staging: API only, DB-less)
  "durable_objects": {
    "bindings": [
      { "name": "GAME_TABLE", "class_name": "GameTable" },
      { "name": "MATCHMAKER", "class_name": "Matchmaker" }
    ]
  },
  // DO migrations are top-level only and apply to every environment.
  // Append new tags; never edit v1 in place.
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameTable", "Matchmaker"] }
  ],
  "env": {
    "production": {
      // Same name as the long-deployed Worker: --env production deploys to
      // the EXISTING kerala28-server. Its secrets (DEV_AUTH_SECRET,
      // SUPABASE_URL, SUPABASE_SERVICE_KEY) persist across deploys.
      "name": "kerala28-server",
      // Non-inheritable: DO bindings must be redeclared per environment.
      "durable_objects": {
        "bindings": [
          { "name": "GAME_TABLE", "class_name": "GameTable" },
          { "name": "MATCHMAKER", "class_name": "Matchmaker" }
        ]
      },
      // The PWA: packages/web/dist served from this same Worker — same
      // origin as /api, so CORS is never implemented anywhere (spec §2/§9,
      // amended). Assets are matched FIRST for every path EXCEPT the
      // run_worker_first globs, which always reach the fetch handler: the
      // WS upgrade paths under /api/ can never be shadowed by a file, and
      // unmatched /api/* still gets worker.ts's JSON 404. Any other unknown
      // path serves index.html (SPA fallback; the hash router needs only '/').
      "assets": {
        "directory": "../web/dist",
        "not_found_handling": "single-page-application",
        "run_worker_first": ["/api/*", "/health"]
      }
      // Custom domains — UNCOMMENT after the owner completes the
      // kerala28.com zone onboarding (Task 7 Owner checklist), then run
      // `pnpm run deploy`. Deploying these before the zone is active on
      // account 1f563a145ab9a212307dfcaab7ee3724 fails.
      // ,"routes": [
      //   { "pattern": "kerala28.com", "custom_domain": true },
      //   { "pattern": "www.kerala28.com", "custom_domain": true }
      // ]
    },
    "staging": {
      "name": "kerala28-server-staging",
      // SUPABASE_URL alone lets staging verify real Supabase JWTs (JWKS
      // fetch in auth.ts) so manual dev through the vite proxy works with
      // Supabase sign-in. DATABASE-LESS BY DESIGN: SUPABASE_SERVICE_KEY must
      // NEVER be set here (or as a staging secret) — dbConfig() requires
      // BOTH vars, so without the key every persistence path is a no-op and
      // no dev/e2e/CI run can ever write to the production database.
      "vars": { "SUPABASE_URL": "https://ltpsgndxoyqoojrrqmer.supabase.co" },
      "durable_objects": {
        "bindings": [
          { "name": "GAME_TABLE", "class_name": "GameTable" },
          { "name": "MATCHMAKER", "class_name": "Matchmaker" }
        ]
      }
    }
  }
}
```

- [ ] **Step 2: Create `packages/web/public/_headers`**

Vite copies `public/` into `dist/` verbatim; Cloudflare consumes `_headers` for static-asset responses and never serves the file itself. Hashed chunks are immutable; everything else keeps Cloudflare's default `max-age=0, must-revalidate` (exactly right for `sw.js`/`index.html`). Full contents:

```
/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

- [ ] **Step 3: Rewrite `packages/web/.env.production`**

The two former "launch gates" in this file's comment (cross-origin TLS + server CORS) are dissolved by same-origin serving. Full new contents:

```
# The production PWA is served as Workers static assets from the SAME
# kerala28-server Worker that serves /api (packages/server/wrangler.jsonc,
# env.production). Blank VITE_API_URL = same-origin (src/config.ts) — the
# same shape dev and vite preview already use via the /api proxy. CORS is
# never implemented server-side; same-origin everywhere is a design
# invariant. Supabase client vars come from .env (Vite loads it in all modes).
VITE_API_URL=
```

- [ ] **Step 4: Add the root `deploy` script**

Full new contents of root `package.json`:

```json
{
  "name": "kerala28",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run && pnpm --filter @kerala28/server test && pnpm --filter @kerala28/web test",
    "test:watch": "vitest",
    "typecheck": "pnpm -r --if-present typecheck",
    "deploy": "pnpm --filter @kerala28/web build && pnpm --filter @kerala28/server exec wrangler deploy --env production",
    "deploy:staging": "pnpm --filter @kerala28/server exec wrangler deploy --env staging"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  },
  "packageManager": "pnpm@9.0.0",
  "engines": { "node": ">=22" }
}
```

- [ ] **Step 5: Verify the build ships `_headers` without touching the SW manifest**

Run: `pnpm --filter @kerala28/web build && ls packages/web/dist/_headers`
Expected: build ends with `sw.js stamped with 3 assets` (unchanged — `collectAssets` filters to `/assets/` only, so `_headers` never enters the SW precache) and `ls` prints the `_headers` path.

- [ ] **Step 6: Dry-run production config, confirm tests still parse it**

Run: `pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env production`
Expected: `✨ Read <N> files from the assets directory …/packages/web/dist` (the full dist tree including `_headers`), both DO bindings listed, `--dry-run: exiting now.` (This exact config shape was verified with a live dry run on wrangler 4.110.0 this session.)

Run: `pnpm --filter @kerala28/server test`
Expected: green (workers pool uses the top-level env — no assets involved).

- [ ] **Step 7: Deploy production**

Run: `pnpm run deploy`
Expected output resembles:
```
✨ Read <N> files from the assets directory …/packages/web/dist
🌀 Starting asset upload...
✨ Success! Uploaded <N> files
Uploaded kerala28-server
Deployed kerala28-server triggers
  https://kerala28-server.ajishab.workers.dev
Current Version ID: <uuid>
```
This deploy also promotes Task 2's rehydration fix — any mid-flight game survives with correct abandonment semantics.

- [ ] **Step 8: Verify every serving contract live**

```bash
# PWA shell at /
curl -fsS https://kerala28-server.ajishab.workers.dev/ | grep -o '<title>Kerala28</title>'
# API untouched
curl -fsS https://kerala28-server.ajishab.workers.dev/health
curl -s https://kerala28-server.ajishab.workers.dev/api/nope
# SPA fallback for unknown non-API paths
curl -fsS https://kerala28-server.ajishab.workers.dev/any/deep/link | grep -c '<div id="app">'
# sw.js at scope root, revalidating; hashed assets immutable
curl -fsSI https://kerala28-server.ajishab.workers.dev/sw.js | grep -i '^cache-control'
curl -fsSI "https://kerala28-server.ajishab.workers.dev/assets/$(ls packages/web/dist/assets | grep '\.js$' | head -1)" | grep -i '^cache-control'
```
Expected, in order: `<title>Kerala28</title>`; `{"ok":true,"engine":…}`; `{"error":"not_found"}`; `1`; `cache-control: public, max-age=0, must-revalidate`; `cache-control: public, max-age=31536000, immutable`.

- [ ] **Step 9: WS smoke over the production workers.dev URL**

Run: `node scripts/smoke-ws.mjs https://kerala28-server.ajishab.workers.dev`
Expected: `OK https://kerala28-server.ajishab.workers.dev — … 'state' frame received over WS`, exit 0. (This deliberately creates ONE real casual `rated:false` games row in the production DB — acceptable, one-time deploy verification; routine smokes stay on staging.)

- [ ] **Step 10: Commit and push**

```bash
git add packages/server/wrangler.jsonc packages/web/public/_headers packages/web/.env.production package.json
git commit -m "feat(deploy): serve the PWA as Workers static assets from kerala28-server (same origin, no CORS)"
git push
```

---

### Task 5: Amend the spec + web README (Pages → Workers Static Assets)

**Files:**
- Modify: `docs/superpowers/specs/2026-07-09-28-pwa-design.md` (§2 diagram, §2.1, §6, §7, §9)
- Modify: `packages/web/README.md` (Deploy section)

**Interfaces:**
- Consumes: the serving decision (header of this plan) and Task 3/4's shipped reality. Precedent: the spec has been amended twice before.
- Produces: documentation-only consistency; no code.

- [ ] **Step 1: §2 architecture diagram — swap the Pages line (width-preserving)**

Replace the exact line
```
│  Pages ............ PWA frontend (React + TS)      │
```
with
```
│  Static assets .... PWA frontend (React + TS)      │
```
(`Pages ` + 12 dots and `Static assets ` + 4 dots are both 18 characters — box alignment is preserved.)

- [ ] **Step 2: §2.1 PWA component bullet**

In the `- **PWA frontend**` bullet, replace the exact phrase
```
— React + TypeScript on Pages. Mobile-first
```
with
```
— React + TypeScript, served as Workers static assets from the same `kerala28-server` Worker as the API (same origin — CORS is never implemented). Mobile-first
```

- [ ] **Step 3: §6 E2E bullet**

Replace the exact line
```
- **E2E:** Playwright, two browser contexts through a bot game on preview deploys.
```
with
```
- **E2E:** Playwright, multiple browser contexts through bot games against the DB-less staging Worker (locally via the vite preview proxy; identical path in CI — production is never touched).
```

- [ ] **Step 4: §7 preview-environments bullet**

Replace the exact line
```
- Preview environments per PR (Pages previews + staging Worker/DO namespace).
```
with
```
- Staging Worker `kerala28-server-staging` (DB-less by the dbConfig null-gate) is the dev/e2e/CI target; per-PR preview URLs (`wrangler versions upload`) deferred until PR volume warrants them.
```

- [ ] **Step 5: §9 decisions log — amend one row, append one**

Replace the exact row
```
| Architecture | Cloudflare-native (Pages + Workers + Durable Objects) + Postgres + Supabase Auth |
```
with
```
| Architecture | Cloudflare-native (one Worker: static assets + API + Durable Objects) + Postgres + Supabase Auth |
```
Then append after the final `| Brand / domain | … |` row:
```
| PWA hosting | Workers static assets on `kerala28-server` (same origin as /api — CORS never implemented). Supersedes "Pages"; amended 2026-07-12 per Cloudflare's 2025-04 guidance that new projects start on Workers |
```

- [ ] **Step 5b: §0 Brand line — one stale clause**

In the spec's Brand paragraph (line ~7), replace the exact clause
```
so the zone can attach to Cloudflare Pages as a custom domain
```
with
```
so the zone can attach to the `kerala28-server` Worker as a custom domain
```

- [ ] **Step 6: `packages/web/README.md` Deploy section**

Replace the exact paragraph
```
Static output in `dist/` (Cloudflare Pages-ready: `pnpm -F @kerala28/web
build`, upload `dist/`). Launch gates: server TLS cert on the new subdomain
(wss://) and server CORS headers for cross-origin fetch — both server-side,
outside this package.
```
with
```
`pnpm run deploy` at the repo root: builds `dist/` here, then deploys it as
Workers static assets on the `kerala28-server` Worker (`env.production` in
packages/server/wrangler.jsonc). The PWA and /api share one origin, so there
are no CORS or cross-origin-TLS launch gates — same-origin is a design
invariant. `pnpm run deploy:staging` updates the DB-less staging API worker.
```

- [ ] **Step 7: Commit and push**

```bash
git add docs/superpowers/specs/2026-07-09-28-pwa-design.md packages/web/README.md
git commit -m "docs(spec): amend PWA hosting to Workers static assets; staging replaces Pages previews"
git push
```

---

### Task 6: GitHub Actions CI

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `packages/web/playwright.config.ts` (stale header comment only)
- Owner checklist: Cloudflare API token → `CLOUDFLARE_API_TOKEN` repo secret

**Interfaces:**
- Consumes: root scripts `typecheck`, `test`, `deploy`, `deploy:staging` (Tasks 3–4); `scripts/smoke-ws.mjs` (Task 3); Playwright default webServer path → staging proxy (Task 3); repo `ajishab/kerala28` (Task 1). Action versions per cf-docs.md §4: `pnpm/action-setup@v6` (built-in store cache), `actions/setup-node@v6`, `actions/checkout@v6`.
- Produces: workflow `CI` with jobs `test`, `e2e`, `check-deploy-secret`, `deploy`. Deploys run only on `main` (push or manual dispatch) AND only when `CLOUDFLARE_API_TOKEN` exists — otherwise the deploy job skips and the run stays green.

**Decisions stated:**
- **e2e is BLOCKING** (deploy `needs` it; PRs require it). The pollution risk that made e2e scary is gone (staging, DB-less), the suite is serialized with `retries: 1` under `CI`, and it guards the only full-stack path. If flake emerges in practice, demote later with evidence.
- **Deploy uses the repo-pinned wrangler directly** (`pnpm run deploy*`), not `cloudflare/wrangler-action` — cf-docs §4 found the action's own README/Cloudflare docs still disagree about `@v3` vs `@v4`; the pinned `^4.20.0` devDependency removes that ambiguity and matches local behavior exactly. Auth is `CLOUDFLARE_API_TOKEN` env; `account_id` is already in wrangler.jsonc.
- **Within one main run, e2e exercises the staging deployed by the PREVIOUS run** (with the new web bundle); the deploy job then upgrades staging, smokes it (canary), and only then promotes production. Stated honestly: a server-behavior change is e2e-tested one run late but always staging-smoked before production in the same run.
- **Concurrency guard:** one run per ref; superseded PR runs are cancelled; main runs are never cancelled mid-deploy.

- [ ] **Step 1: Create `.github/workflows/ci.yml`**

Full contents:

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

# One run per ref. Cancel superseded PR runs; NEVER cancel a main run
# (it may be mid-deploy).
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  test:
    name: typecheck + unit tests + web build
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v6
      # pnpm version comes from package.json "packageManager"; cache: true is
      # action-setup's built-in store cache (supersedes setup-node's).
      - uses: pnpm/action-setup@v6
        with:
          cache: true
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      # Root test fans out: engine (incl. the release-blocking redaction
      # tests), server (workers-pool + db-config suites), web unit tests.
      - run: pnpm test
      - run: pnpm --filter @kerala28/web build

  e2e:
    name: e2e (chromium → staging)
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v6
      - uses: pnpm/action-setup@v6
        with:
          cache: true
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter @kerala28/web exec playwright install --with-deps chromium
      # No K28_E2E_BASE_URL ⇒ Playwright's webServer builds the PWA with
      # VITE_* blanked and serves it via `vite preview`, whose /api proxy
      # targets the DB-less STAGING Worker (vite.config.ts default). This
      # job can never touch the production Worker or database.
      - run: pnpm --filter @kerala28/web e2e
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: playwright-traces
          path: packages/web/test-results/
          retention-days: 7

  # jobs.<id>.if cannot read the `secrets` context — surface token presence
  # as a job output so `deploy` skips (and the run stays green) until the
  # owner creates the token (Owner checklist in the launch plan).
  check-deploy-secret:
    runs-on: ubuntu-latest
    outputs:
      has-token: ${{ steps.check.outputs.has-token }}
    steps:
      - id: check
        run: echo "has-token=${{ secrets.CLOUDFLARE_API_TOKEN != '' }}" >> "$GITHUB_OUTPUT"

  deploy:
    name: deploy staging + production
    needs: [test, e2e, check-deploy-secret]
    if: >-
      (github.event_name == 'push' || github.event_name == 'workflow_dispatch') &&
      github.ref == 'refs/heads/main' &&
      needs.check-deploy-secret.outputs.has-token == 'true'
    runs-on: ubuntu-latest
    timeout-minutes: 15
    env:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    steps:
      - uses: actions/checkout@v6
      - uses: pnpm/action-setup@v6
        with:
          cache: true
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: pnpm install --frozen-lockfile
      # Staging first (canary with identical code), smoke it, then promote.
      - run: pnpm run deploy:staging
      - name: staging smoke (DB-less — writes nothing)
        run: node scripts/smoke-ws.mjs https://kerala28-server-staging.ajishab.workers.dev
      - run: pnpm run deploy
      - name: production health + PWA shell
        run: |
          curl -fsS https://kerala28-server.ajishab.workers.dev/health
          curl -fsS https://kerala28-server.ajishab.workers.dev/ | grep -q '<title>Kerala28</title>'
```

- [ ] **Step 2: Refresh the stale playwright.config.ts header comment**

In `packages/web/playwright.config.ts`, replace the exact block
```ts
/** Local default: Playwright builds the production bundle and serves it with
 *  `vite preview` (which proxies /api — HTTP + WS — to the deployed Worker;
 *  see vite.config.ts preview.proxy). For preview-deploy runs in CI, set
 *  K28_E2E_BASE_URL to the deployed preview URL and no webServer is started.
 *  NOTE: no CI pipeline exists yet — the override is written CI-ready but is
 *  only exercised locally until a later plan stands CI up. */
```
with
```ts
/** Local + CI default: Playwright builds the production bundle and serves it
 *  with `vite preview` (which proxies /api — HTTP + WS — to the DB-less
 *  STAGING Worker by default; see vite.config.ts). Neither local e2e nor CI
 *  can ever touch the production Worker or database. Set K28_E2E_BASE_URL to
 *  drive an already-deployed URL directly (no webServer is started then). */
```

- [ ] **Step 3: Commit, push, and watch the first run**

```bash
git add .github/workflows/ci.yml packages/web/playwright.config.ts
git commit -m "ci: typecheck/test/build + e2e-against-staging; owner-gated deploy job"
git push
sleep 10
gh run list --workflow ci.yml --limit 1
gh run watch "$(gh run list --workflow ci.yml --limit 1 --json databaseId --jq '.[0].databaseId')" --exit-status
```
Expected: the run succeeds — `test` ✓, `e2e` ✓ (~10–20 min total), `check-deploy-secret` ✓, `deploy` **skipped** (secret absent). Exit code 0.

#### Owner checklist — CI deploy token (BLOCKED ON OWNER; CI is already green without it)

1. Open https://dash.cloudflare.com → profile icon (top right) → **My Profile** → **API Tokens** → **Create Token**.
2. Choose the **"Edit Cloudflare Workers"** template → **Use template**.
3. Under **Account Resources**: Include → your account (`1f563a145ab9a212307dfcaab7ee3724`). Under **Zone Resources**: Include → **All zones from an account** → same account. (All-zones so the same token keeps working once kerala28.com is added in Task 7 — no token rotation needed.)
4. **Continue to summary** → **Create Token** → copy the value (it is shown exactly once).
5. Store it as a repo Actions secret — run in a terminal and paste when prompted:
   ```bash
   gh secret set CLOUDFLARE_API_TOKEN --repo ajishab/kerala28
   ```

- [ ] **Step 4 (agent, after the owner confirms): verify the deploy job goes live**

```bash
gh secret list --repo ajishab/kerala28
gh workflow run CI --repo ajishab/kerala28
sleep 10
gh run watch "$(gh run list --workflow ci.yml --limit 1 --json databaseId --jq '.[0].databaseId')" --exit-status
```
Expected: `gh secret list` shows `CLOUDFLARE_API_TOKEN`; the dispatched run finishes with all four jobs green — `deploy` now runs, smokes staging, and promotes production.

---

### Task 7: kerala28.com — custom domains on the Worker

**Files:**
- Modify: `packages/server/wrangler.jsonc` (uncomment the `routes` block prepared in Task 4)

**Interfaces:**
- Consumes: the commented `routes` block in `env.production` (Task 4); `pnpm run deploy` (Task 4); `scripts/smoke-ws.mjs` (Task 3). Cloudflare rules (cf-docs §2): a Custom Domain requires the zone to be **active on this account first**; hostname match is exact, so apex and `www` need **two** custom domains; WebSockets work identically through them.
- Produces: `https://kerala28.com` and `https://www.kerala28.com` serving the PWA + API from `kerala28-server`. The workers.dev URL keeps working (same Worker).

**Agent-side preparation is already complete** — the exact `routes` config sits commented in `wrangler.jsonc` since Task 4. Nothing below can start until the Owner checklist is done; the plan is not blocked (Tasks 1–6 are independently shippable).

#### Owner checklist — zone onboarding + nameserver delegation (BLOCKED ON OWNER)

1. **Add the zone:** https://dash.cloudflare.com → Account Home → **Connect a domain** (a.k.a. "Add a site") → enter `kerala28.com` → select the **Free** plan → Continue. Cloudflare scans and imports the domain's existing DNS records — review the list on the next screen.
2. **Delete imported parking records:** in the new zone → **DNS** → **Records**, delete any imported Namecheap parking records for `kerala28.com` or `www` (typically a CNAME to `parkingpage.namecheap.com` or URL-redirect records). A conflicting record on either hostname makes the custom-domain attach in the agent steps fail.
3. **Note the two assigned nameservers** Cloudflare displays (of the form `<name>.ns.cloudflare.com`, e.g. `ada.ns.cloudflare.com` / `rudy.ns.cloudflare.com` — use the exact pair YOUR dashboard shows).
4. **Change nameservers at Namecheap:** https://www.namecheap.com → Domain List → `kerala28.com` → **Manage** → **Nameservers** dropdown → **Custom DNS** → enter the two Cloudflare nameservers → click the green checkmark to save.
5. **Wait for the zone to go Active.** Honest expectations: Namecheap applies the NS change within minutes, but resolvers see it as registry TLD data propagates — commonly **15 minutes to a few hours, up to 24–48 h worst case**. Cloudflare emails "kerala28.com is now active"; the zone Overview page also has a **Check nameservers now** button to re-poll on demand. Tell the agent when the zone shows **Active**.

- [ ] **Step 1 (agent, after the owner confirms Active): verify delegation from here**

Run: `dig NS kerala28.com +short`
Expected: exactly two lines, both ending `.ns.cloudflare.com.` (the pair from the owner's dashboard). If empty or still showing Namecheap's `dns1.registrar-servers.com`-style hosts, wait and re-run — do not proceed.

- [ ] **Step 2: Uncomment the routes and deploy**

In `packages/server/wrangler.jsonc` → `env.production`, replace the commented block
```jsonc
      // ,"routes": [
      //   { "pattern": "kerala28.com", "custom_domain": true },
      //   { "pattern": "www.kerala28.com", "custom_domain": true }
      // ]
```
with
```jsonc
      ,"routes": [
        { "pattern": "kerala28.com", "custom_domain": true },
        { "pattern": "www.kerala28.com", "custom_domain": true }
      ]
```
Then run: `pnpm run deploy`
Expected: deploy output lists both custom domains under `Deployed kerala28-server triggers`:
```
  kerala28.com (custom domain)
  www.kerala28.com (custom domain)
```
Cloudflare auto-creates the DNS records and issues TLS certificates — cert issuance can take a few minutes after this deploy.

- [ ] **Step 3: Verify the launch surface end-to-end**

```bash
curl -fsS https://kerala28.com/health
curl -fsS https://kerala28.com/ | grep -o '<title>Kerala28</title>'
curl -fsSI https://www.kerala28.com/ | head -1
node scripts/smoke-ws.mjs https://kerala28.com
```
Expected, in order: `{"ok":true,"engine":…}`; `<title>Kerala28</title>`; `HTTP/2 200`; `OK https://kerala28.com — … 'state' frame received over WS` (wss:// through the custom domain — this writes one casual games row, the deliberate launch verification). If TLS errors appear immediately after Step 2, wait ~5 minutes for cert issuance and retry.

- [ ] **Step 4: Commit, push, and confirm CI redeploys idempotently**

```bash
git add packages/server/wrangler.jsonc
git commit -m "feat(launch): attach kerala28.com + www custom domains to kerala28-server"
git push
gh run watch "$(gh run list --workflow ci.yml --limit 1 --json databaseId --jq '.[0].databaseId')" --exit-status
```
Expected: the triggered CI run is fully green; its deploy job re-applies the same custom domains (idempotent).

- [ ] **Step 5 (owner, optional but recommended): install the PWA from a phone**

Open `https://kerala28.com` on a phone browser and use "Add to Home Screen" — confirms manifest + service worker + wss:// on the real domain.

---

## Verification (whole plan)

From the repo root: `pnpm typecheck && pnpm test` green; `gh run list --workflow ci.yml --limit 1` shows a green run; `node scripts/smoke-ws.mjs` (staging) and `curl -fsS https://kerala28.com/health` both succeed; `git status --short` is clean; `git log origin/main..main` is empty (everything pushed).

Spec §7 coverage: GitHub Actions CI with typecheck/unit/redaction → deploy — Task 6 (`pnpm test` runs the engine redaction suite; deploy job gated + ordered after it). Staging environment — Task 3 (per-PR preview URLs consciously deferred, spec §7 amended in Task 5). Supabase colocated Postgres — untouched, still live on production only. Cost guardrails — every addition is free-tier (Workers free plan includes SQLite DOs and free static-asset requests; second Worker adds no cost).

## Deferred (tracked)

Carried from the tech-debt ledger — unchanged wording, current disposition:

- ~~**legacy-seat rehydration default (`s.everConnected ?? true`)** — matters at the FIRST mid-flight redeploy; a 2-line server change + test~~ → **PROMOTED to Task 2 of this plan** (deploys are now routine).
- **getRating all-or-nothing at finalize** — one failed rating read skips the whole match's rating update; per-player partial application is a later hardening.
- **queue-entry awaits rating read** — `GET /api/queue/ws` blocks on a Postgres read before accepting the socket; a slow DB delays ranked-queue entry (DB-less staging is unaffected: defaults to 1500).
- **Table GC/TTL for finished DO storage** (carried from Plan 2's final review).
- **JWKS negative-cache** — "JWKS kid-miss cache invalidation (a rotated key is picked up within the 10-min TTL; forced refresh on unknown kid is a cheap later hardening)."
- **Durable retry queue** — "Durable retry queue for failed Postgres writes beyond the free next-boundary retry; games/records writes are single-shot best-effort in v1."
- **Per-PR preview URLs** (`wrangler versions upload --env production`) — replaces spec §7's "Pages previews" idea; add when PR volume warrants (preview URLs carry the assets config per cf-docs §3).
