# Kerala28 Phase 1 — Anonymous lifecycle: last-activity tracking + 6h TTL cron cleanup

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The tree must be green (server tests + typecheck; `packages/engine` byte-identical) at every task boundary.

**Branch:** `feat/anon-cleanup`, cut **from `main`** (NOT from the current `feat/google-signin` branch). First command of Task 1:
```bash
git fetch origin && git switch main && git pull --ff-only && git switch -c feat/anon-cleanup
```

**Goal:** Deliver Phase 1 of the anonymous-auth-lifecycle spec (`docs/superpowers/specs/2026-07-18-anonymous-auth-lifecycle-design.md`): Supabase anonymous auth users whose **last gameplay activity** is older than **6 hours** — and their score rows (`records`/`ratings`/`games`/`game_events`) — are deleted automatically by a **Cloudflare Cron Trigger** on the existing `kerala28-server` Worker. Permanent (non-anonymous) users are **never** touched. The current backlog of ~136 accumulated anonymous users is swept on the first real run, profiled-before-deleted.

**Architecture (owner-approved, spec §Architecture decisions):**
- Cleanup = one **Cloudflare Cron Trigger** on `kerala28-server` (free on the Workers plan, traffic-independent, off the request hot path). A `scheduled()` handler invokes a single **security-definer Postgres function** `delete_expired_anonymous(p_cutoff timestamptz)` via one PostgREST rpc with the service key. Set-based, one transaction, idempotent — NOT N admin-API-calls-per-user.
- **Last-activity** is app-tracked: a new `public.users.last_active timestamptz` column, bumped inside the existing `record_result` rpc (fires once per human at every match end via `finalizeMatch`). Supabase `last_sign_in_at` is set only at sign-in, not on gameplay — insufficient (spec §Last-activity).
- **"Anonymous record" = the Supabase anonymous auth user + its score rows.** Source of truth for anonymity is `auth.users.is_anonymous is true` (Supabase-managed), safer than `public.users.is_anonymous` (which only exists after ≥1 finished match).
- **Interval:** `*/30 * * * *` (every 30 min) — a record crossing the 6h mark is deleted within ~30 min (≤ ~6.5h wall clock), inside the spec's "~1h of the 6h mark" target; owner OK with longer.

## Global Constraints

**Standing design laws (binding — carried verbatim from the task brief):**

- **Free-tier only (~$0/mo):** Cloudflare Cron Triggers are free on the Workers plan — use one on the existing `kerala28-server` Worker (a `scheduled()` handler). No new paid infra.
- **The Supabase service key (`SUPABASE_SERVICE_KEY`, already a Worker secret) never leaves the Worker; tokens/emails never logged.**
- **SAFETY (load-bearing):** cleanup must **NEVER** delete permanent (non-anonymous) users or their data. It deletes **ONLY** Supabase anonymous auth users whose last-activity is > 6h ago, plus their score rows (records/ratings/games/game_events keyed by that user id). Idempotent + re-runnable.
- **Last-activity is app-tracked** (a timestamp bumped on meaningful gameplay writes) — Supabase `last_sign_in_at` is set at signin only, not on gameplay.
- **`packages/engine` is READ-ONLY.** This is DB + Worker + infra, not game rules.
- **Scalable:** prefer a single set-based SQL cleanup (a security-definer Postgres function, invoked by the cron worker) over N admin-API-calls-per-user; must handle the current backlog (136 anon users) and grow.

**Project constraints (carried from the launch plan, still binding):**
- **Node ≥22**, **pnpm@9.0.0** (root `packageManager`); every wrangler command runs as `pnpm --filter @kerala28/server exec wrangler …` — never a global install.
- **Cloudflare account** `1f563a145ab9a212307dfcaab7ee3724`; production Worker **`kerala28-server`** (never rename — DO state + secrets live on it); top-level env is `kerala28-server-dev`; staging is `kerala28-server-staging`.
- **Bare `wrangler deploy` (no `--env`) must never target production.** All real deploys go through `pnpm run deploy` / `pnpm run deploy:staging`.
- **Supabase** project ref `ltpsgndxoyqoojrrqmer` → URL `https://ltpsgndxoyqoojrrqmer.supabase.co`. One free-tier project (there is no separate staging DB).
- **Staging is DATABASE-LESS by design:** `SUPABASE_SERVICE_KEY` is never set on `kerala28-server-staging`, so `dbConfig()` returns null and the `scheduled()` sweep no-ops there. The cron is declared under `env.production` only.
- **Grant/revoke model:** Postgres auto-grants EXECUTE to PUBLIC on new functions and privilege checks OR across grants — every new function MUST `revoke execute … from public, anon, authenticated` then `grant execute … to service_role` (mirror `0001_init.sql:98-108`).
- **Migrations are applied to the live project out-of-code** (Supabase SQL Editor / Management API), exactly like `0001_init.sql` (`docs/supabase-setup.md` step 3). The migration must land **before** the cron deploy so the rpc exists when the first run fires.
- Conventional commits; `git push` at the end of every task.

---

### Task 1 (DB MIGRATION): `last_active` + `delete_expired_anonymous`

**Files:**
- Create: `supabase/migrations/0002_anon_cleanup.sql`
- Modify: `docs/supabase-setup.md` (add an apply step for 0002)

**Interfaces:**
- Consumes: `0001_init.sql` schema (`public.users(id, handle, is_anonymous, created_at)`, `ratings.user_id → users(id)` RESTRICT, `records.user_id → users(id)` RESTRICT, `games.seats jsonb`, `game_events(game_id, seq)` no-FK) and the existing `record_result(uuid,text,boolean,text,boolean)` rpc.
- Produces: (a) column `public.users.last_active timestamptz not null default now()`, backfilled from `created_at`; (b) `record_result` bumping `last_active = now()` on every match-end write; (c) `public.delete_expired_anonymous(p_cutoff timestamptz) returns integer` — security-definer, `service_role`-only, deletes expired anon users + their score rows in one transaction, never touching non-anonymous users.

**Design decisions (verifier: scrutinize these):**
- **NEVER-delete-permanent predicate (two anonymity gates, both exclude permanent users):** an id enters `v_ids` ONLY via (1) `auth.users.is_anonymous is true` (a Supabase anon user), or (2) a `public.users` row flagged `is_anonymous is true` that has **no `auth.users` row at all** (an orphan dev-token guest minted via `POST /api/guest`, which never creates an `auth.users` row — see below). A permanent email/Google account **always** has an `auth.users` row with `is_anonymous = false`, so it fails gate (1) (not anonymous) AND gate (2) (has an auth row) — it can never enter `v_ids`. A just-upgraded Supabase user is likewise safe: `auth.users.is_anonymous` flips to `false` on conversion (fails gate 1), and it has an auth row (fails gate 2), even if its `public.users.is_anonymous` is momentarily stale. Every subsequent delete keys on `= any(v_ids)`, so the safety property is these two gates, not spread across the deletes.
- **Dev-token guest coverage (`/api/guest`):** `DEV_AUTH_SECRET` is set in production and `worker.ts:26` accepts 1-dot dev tokens, so the unauthenticated `POST /api/guest` endpoint (`worker.ts:65`) is reachable in prod and mints a random-uuid anon playerId that gets a `public.users` row on match end but **no `auth.users` row**. The prod web client uses Supabase anon sign-in (never `/api/guest`), so no legitimate dev-token guests exist — but gate (2) sweeps any that appear, so the cleanup is complete regardless. (Locking down the endpoint itself in prod is a separate concern, noted for a follow-up; it is NOT required for cleanup completeness.)
- **Cascade completeness (explicit deletes, not FK cascade):** `0001` has NO `ON DELETE CASCADE` and `games`/`game_events` hold the player id inside `games.seats` jsonb (no FK column). We do **not** alter the existing FK constraints (risky on a live DB with a backlog — an orphan `public.users` row would fail auth-FK validation). Instead the function deletes all five score-row classes explicitly, in FK-safe order: `game_events → games → ratings → records → public.users → auth.users`. A plpgsql function body is one transaction, so this is atomic.
- **Shared-match safety (games/game_events):** a game can seat a mix of expired-anon and **permanent** humans (matchmaking/private pairing is free, and `table-do.ts gameRow` emits a real uuid playerId for every non-bot seat). Deleting a game because ONE seat is an expired anon would destroy the `games` + `game_events` (full replay log) rows of the permanent player who shared that match — data loss of permanent-user history, violating the never-delete-permanent law even though their aggregate `records`/`ratings` survive. So the games/game_events deletes carry a second predicate: purge a game ONLY when it has **no surviving human seat** (`not exists` a non-bot seat with a non-null playerId that is NOT in `v_ids`). Games shared with any permanent player are left intact; only exclusively-expired-anon/bot games are swept. `ratings`/`records`/`users` still key on `= any(v_ids)` (per-user aggregate rows, never shared).
- **Idempotency:** a second run over the same window re-selects nothing (rows already gone) → `v_ids is null` → returns 0, never errors.
- **Last-activity bump point:** inside `record_result`'s existing `users` upsert only — zero new round-trip, zero Worker/engine change, rpc arg signature unchanged (so `db.ts recordResult` and `tests/db.test.ts`'s exact-arg assertion stay green). "Created a table but never finished a match" anons are still expired via the `coalesce(..., a.last_sign_in_at, a.created_at)` fallback in the function.
- **Backfill from `created_at`, not `now()`:** existing rows get `last_active = created_at` (their genuine last-known lower bound) so the 136-user backlog expires immediately on the first sweep, instead of being spared for 6h by a `default now()` backfill.
- **Ownership caveat:** the function must `delete from auth.users`, which requires the function OWNER to hold that privilege. Running this migration in the Supabase SQL Editor / Management API executes as `postgres`, which owns the `auth` schema — so `security definer` + owner `postgres` works. Task 3 verifies the `auth.users` delete on the live project before wiring the cron; if a managed restriction ever blocks it, the documented fallback is to delete the auth rows via the admin API from the Worker while keeping the rpc for the `public.*` rows.

- [ ] **Step 1: Create `supabase/migrations/0002_anon_cleanup.sql`**

Full contents:

```sql
-- Kerala28 schema v2 (Phase 1 — anonymous lifecycle).
-- Adds app-tracked last-activity + a security-definer cleanup function that
-- deletes Supabase anonymous auth users idle > 6h and their score rows.
-- Applied via the Supabase SQL Editor / Management API (docs/supabase-setup.md),
-- exactly like 0001. Re-running is safe (add column if not exists,
-- create or replace, idempotent backfill).

-- 1. Last-activity column on public.users.
--    Backfilled from created_at (a genuine lower bound) so the existing anon
--    backlog expires immediately instead of being spared 6h by a now() default.
alter table public.users add column if not exists last_active timestamptz;
update public.users set last_active = created_at where last_active is null;
alter table public.users alter column last_active set default now();
alter table public.users alter column last_active set not null;

-- 2. Bump last_active on every meaningful gameplay write. The rpc's arg
--    signature is UNCHANGED (db.ts + its tests stay green); only the body of
--    the users upsert gains `last_active = now()`. create or replace preserves
--    the existing EXECUTE grants from 0001.
create or replace function record_result(
  p_user uuid, p_handle text, p_anon boolean, p_context text, p_won boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, handle, is_anonymous, last_active)
  values (p_user, p_handle, p_anon, now())
  on conflict (id) do update set
    handle = excluded.handle,
    is_anonymous = excluded.is_anonymous,
    last_active = now();

  insert into public.records (user_id, context, wins, losses)
  values (p_user, p_context, case when p_won then 1 else 0 end, case when p_won then 0 else 1 end)
  on conflict (user_id, context) do update set
    wins = records.wins + case when p_won then 1 else 0 end,
    losses = records.losses + case when p_won then 0 else 1 end;
end $$;

-- 3. Set-based cleanup: delete anon auth users older than p_cutoff + their
--    score rows, in ONE transaction. Owner = postgres (reaches the auth schema),
--    security definer, search_path locked. Returns the count of anon users swept.
create or replace function public.delete_expired_anonymous(p_cutoff timestamptz)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  -- TWO anonymity gates, both of which EXCLUDE permanent users (a permanent
  -- email/Google account always has an auth.users row with is_anonymous=false):
  --  (1) a Supabase anon auth user (auth.users.is_anonymous is true); last
  --      activity = the app column, falling back to the auth row's own
  --      timestamps so "signed in, never played" anons still expire.
  --  (2) an orphan dev-token guest: a public.users row flagged anonymous with NO
  --      auth.users row at all (minted via POST /api/guest — no auth row is ever
  --      created). "no auth row" proves it is not a permanent account.
  select array_agg(id) into v_ids from (
    select a.id
    from auth.users a
    left join public.users u on u.id = a.id
    where a.is_anonymous is true
      and coalesce(u.last_active, a.last_sign_in_at, a.created_at) < p_cutoff
    union
    select u.id
    from public.users u
    where u.is_anonymous is true
      and u.last_active < p_cutoff
      and not exists (select 1 from auth.users a where a.id = u.id)
  ) c;

  if v_ids is null then
    return 0;  -- nothing expired (or a re-run over an already-swept window)
  end if;

  -- games/game_events carry the player id inside games.seats jsonb (no FK),
  -- so purge them by a jsonb membership test. game_events first (keyed on
  -- game_id), then games, then the FK-RESTRICT children, then users, then auth.
  --
  -- SAFETY (shared matches): casual/private/rated games can seat a mix of anon +
  -- PERMANENT humans (table-do.ts gameRow emits a real uuid playerId for every
  -- non-bot seat). A game is purged ONLY when it has NO surviving human seat —
  -- i.e. every non-bot, non-null playerId is in v_ids. The `not exists (... a
  -- non-bot playerId NOT in v_ids)` guard leaves games shared with a permanent
  -- player (and thus that player's replay/game_events history) intact, honouring
  -- the never-delete-permanent-data law. Bots (isBot=true / null playerId) never
  -- count as survivors.
  -- Membership is compared cast-FREE (text playerId vs v_ids::text[]) so a
  -- future malformed/non-uuid seat entry can never raise and wedge the whole
  -- sweep. uuid::text is canonical lowercase, matching the stored playerId
  -- (crypto.randomUUID / Supabase sub). v_ids is non-null here (guarded above).
  delete from public.game_events e
  using public.games g
  where e.game_id = g.id
    and exists (
      select 1 from jsonb_array_elements(g.seats) s
      where s->>'playerId' = any(v_ids::text[])
    )
    and not exists (
      select 1 from jsonb_array_elements(g.seats) s
      where coalesce((s->>'isBot')::boolean, false) = false
        and s->>'playerId' is not null
        and s->>'playerId' <> all(v_ids::text[])
    );

  delete from public.games g
  where exists (
      select 1 from jsonb_array_elements(g.seats) s
      where s->>'playerId' = any(v_ids::text[])
    )
    and not exists (
      select 1 from jsonb_array_elements(g.seats) s
      where coalesce((s->>'isBot')::boolean, false) = false
        and s->>'playerId' is not null
        and s->>'playerId' <> all(v_ids::text[])
    );

  delete from public.ratings where user_id = any(v_ids);
  delete from public.records where user_id = any(v_ids);
  delete from public.users   where id      = any(v_ids);
  delete from auth.users     where id      = any(v_ids);

  return coalesce(array_length(v_ids, 1), 0);
end $$;

-- 4. Lockdown (mirror 0001:98-108). Postgres auto-grants EXECUTE to PUBLIC and
--    privilege checks OR across grants, so PUBLIC/anon/authenticated MUST be
--    revoked or PostgREST would expose the sweep to any client; then grant to
--    service_role (the Worker's key) only.
revoke execute on function public.delete_expired_anonymous(timestamptz) from public, anon, authenticated;
grant  execute on function public.delete_expired_anonymous(timestamptz) to service_role;
```

- [ ] **Step 2: Add an apply step to `docs/supabase-setup.md`**

After the existing `## 3. Apply the schema` section, insert a new section:

```markdown
## 3a. Apply the anonymous-cleanup migration (Phase 1)

Dashboard → SQL Editor → paste the full contents of
`supabase/migrations/0002_anon_cleanup.sql` → Run (executes as `postgres`,
which owns the `auth` schema — required so `delete_expired_anonymous` can
delete anonymous `auth.users` rows). Re-running is safe. This adds the
`public.users.last_active` column, bumps it inside `record_result`, and
creates the `service_role`-only `delete_expired_anonymous(timestamptz)`
cleanup function invoked by the `kerala28-server` cron (see the Phase 1 plan
`docs/superpowers/plans/2026-07-18-phase1-anon-cleanup.md`). Must be applied
BEFORE the cron deploy so the rpc exists when the first scheduled run fires.
```

- [ ] **Step 3: Sanity-check the SQL parses (local, no live apply yet)**

The live apply is an out-of-code step done in Task 3 (needs owner dashboard access). Here, just confirm the file is well-formed — no `psql` against production. If a local Postgres or the Supabase CLI is available:
```bash
# Optional, if a scratch Postgres is available (NOT production):
# psql "$SCRATCH_DB_URL" -f supabase/migrations/0002_anon_cleanup.sql --single-transaction
```
Otherwise rely on the Task 3 live apply + verification. Do NOT point this at `ltpsgndxoyqoojrrqmer` yet — the safe, profiled apply is Task 3.

- [ ] **Step 4: Commit and push**

```bash
git add supabase/migrations/0002_anon_cleanup.sql docs/supabase-setup.md
git commit -m "feat(db): migration 0002 — last_active tracking + delete_expired_anonymous cleanup fn"
git push -u origin feat/anon-cleanup
```

---

### Task 2 (WORKER CRON): `scheduled()` handler + `[triggers].crons` + `deleteExpiredAnonymous` helper

**Files:**
- Modify: `packages/server/src/db.ts` (add `deleteExpiredAnonymous`)
- Modify: `packages/server/src/worker.ts` (add the `scheduled` handler + import)
- Modify: `packages/server/wrangler.jsonc` (add `triggers` under `env.production`)
- Modify: `packages/server/tests/db.test.ts` (unit test for the helper)
- Create: `packages/server/tests/scheduled.test.ts` (DB-less no-op guard)
- Create: `packages/server/tests-db/scheduled.test.ts` (mocked-DB wiring + cutoff + error-swallow)

**Interfaces:**
- Consumes: `dbConfig(env)` null-gate (`db.ts:11-14`); `rest()` PostgREST client (`db.ts:25-40`); the `delete_expired_anonymous` rpc from Task 1; `ExportedHandler<Env>` (already `satisfies`-checked at `worker.ts:214`, permits adding a `scheduled` sibling — no type change).
- Produces: `deleteExpiredAnonymous(cfg, cutoffIso): Promise<number>`; `worker.scheduled(controller, env, ctx)` that computes a 6h-ago cutoff, invokes the rpc, logs the count, and never throws unhandled; a production-only `*/30 * * * *` cron. **Engine ZERO diff.**

**Design decisions (verifier: scrutinize these):**
- **Cron interval / free tier:** `*/30 * * * *`, declared under `env.production` only (staging/dev are DB-less → `dbConfig()` null → no-op, so no cron is attached there). Cron Triggers are free on the Workers plan (limit 5/account; this uses 1). Non-inheritable per-env, like DO bindings.
- **Never unhandled-throws:** `dbConfig()` null → early return; the rpc call runs inside `ctx.waitUntil(...)` with a terminal `.catch()` that logs. Any PostgREST 5xx is swallowed; the next 30-min run retries. `rest()` throwing on non-2xx is contained by the `.catch`.
- **Right cutoff:** `now() - 6h` computed in the Worker and passed as `p_cutoff`, so the 6h TTL is explicit and unit-assertable (the test parses `p_cutoff` and checks it is ~6h ago). The `is_anonymous`/never-delete-permanent safety lives in the SQL, not the Worker.
- **DB-less-safe:** the DB-less test proves `scheduled()` no-ops with no outbound fetch when `dbConfig()` is null (staging/dev/CI).
- **Never touches non-anon — how tested:** the `is_anonymous is true` predicate is SQL-level and cannot be exercised in the workers-pool vitest (no real Postgres). Server tests assert the Worker calls the right rpc with the right cutoff; the never-delete-permanent property is verified on the live project in Task 3 (seed/confirm a permanent user is untouched) and by code review of the Task 1 SQL.

- [ ] **Step 1: Write the failing helper test (TDD) — add to `packages/server/tests/db.test.ts`**

Add these imports to the existing import block (extend the `from '../src/db'` list with `deleteExpiredAnonymous`):

```ts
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
```

Then add this test inside the `describe('PostgREST calls', ...)` block (e.g. after the `recordResult` test):

```ts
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
```

- [ ] **Step 2: Run it — expect FAIL (missing export)**

Run: `pnpm --filter @kerala28/server exec vitest run tests/db.test.ts`
Expected: FAIL — `does not provide an export named 'deleteExpiredAnonymous'` (or equivalent).

- [ ] **Step 3: Implement `deleteExpiredAnonymous` in `packages/server/src/db.ts`**

Append after `recordResult` (after `db.ts:128`):

```ts
/** Sweep Supabase anonymous auth users whose last activity is older than
 *  cutoffIso, plus their score rows (records/ratings/games/game_events), in one
 *  server-side transaction (the delete_expired_anonymous security-definer rpc).
 *  Idempotent + re-runnable; NEVER touches non-anonymous users (the
 *  `is_anonymous is true` predicate lives in the SQL). Returns the number of
 *  anonymous users deleted (0 if none / body empty). */
export async function deleteExpiredAnonymous(cfg: DbConfig, cutoffIso: string): Promise<number> {
  const res = await rest(cfg, 'POST', 'rpc/delete_expired_anonymous', { p_cutoff: cutoffIso }, 'return=representation');
  const n = Number((await res.text()).trim());
  return Number.isFinite(n) ? n : 0;
}
```

- [ ] **Step 4: Re-run the helper test — expect PASS**

Run: `pnpm --filter @kerala28/server exec vitest run tests/db.test.ts`
Expected: PASS (all prior tests + the new one).

- [ ] **Step 5: Add the `scheduled()` handler to `packages/server/src/worker.ts`**

Extend the `db` import (`worker.ts:3`) to include `deleteExpiredAnonymous`:

```ts
import { dbConfig, deleteExpiredAnonymous, getProfile, getRating } from './db';
```

Add a module-scope constant near the top (after `const TABLE_CODE_CHARS = …`, `worker.ts:11`):

```ts
/** Anonymous records expire 6h after last activity (spec §Anonymous users). */
const ANON_TTL_MS = 6 * 60 * 60 * 1000;
```

Then add a `scheduled` sibling to the default-export object literal — insert it immediately after the closing `},` of the `fetch` handler (`worker.ts:213`, between the `fetch` method and the `} satisfies ExportedHandler<Env>;` line):

```ts
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const cfg = dbConfig(env);
    if (!cfg) return; // staging/dev/CI: DB-less (no service key) → nothing to sweep
    const cutoff = new Date(Date.now() - ANON_TTL_MS).toISOString();
    // Never unhandled-throws: the sweep runs in waitUntil with a terminal
    // catch, so a PostgREST error is logged and the next scheduled run retries.
    ctx.waitUntil(
      deleteExpiredAnonymous(cfg, cutoff)
        .then((n) => console.log(`anon sweep: deleted ${n} expired anonymous record(s) older than ${cutoff}`))
        .catch((err) => console.error('anon sweep failed', err)),
    );
  },
```

(The existing `} satisfies ExportedHandler<Env>;` already covers the added method — no `env.ts`/type edit.)

- [ ] **Step 6: Add the cron trigger to `packages/server/wrangler.jsonc` (production only)**

In `env.production`, replace the exact `routes` block:

```jsonc
      // Custom domains (zone onboarded + NS delegated 2026-07-12).
      ,"routes": [
        { "pattern": "kerala28.com", "custom_domain": true },
        { "pattern": "www.kerala28.com", "custom_domain": true }
      ]
```

with (append a `triggers` sibling):

```jsonc
      // Custom domains (zone onboarded + NS delegated 2026-07-12).
      ,"routes": [
        { "pattern": "kerala28.com", "custom_domain": true },
        { "pattern": "www.kerala28.com", "custom_domain": true }
      ],
      // Phase 1 anonymous-cleanup cron. FREE on the Workers plan (1 of 5
      // account crons). PRODUCTION ONLY: triggers are per-env / non-inheritable,
      // and staging/dev are DB-less (dbConfig() null → scheduled() no-ops), so a
      // cron there would be pointless. Every 30 min → an anon record crossing
      // the 6h mark is swept within ~30 min (spec §Architecture: within ~1h).
      "triggers": { "crons": ["*/30 * * * *"] }
```

- [ ] **Step 7: Write the DB-less no-op test — create `packages/server/tests/scheduled.test.ts`**

```ts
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
```

- [ ] **Step 8: Write the mocked-DB wiring test — create `packages/server/tests-db/scheduled.test.ts`**

```ts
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
```

- [ ] **Step 9: Run the full server suite + typecheck; confirm engine ZERO diff**

```bash
pnpm --filter @kerala28/server test
pnpm --filter @kerala28/server typecheck
git diff --stat -- packages/engine
```
Expected: both vitest projects green (new + existing tests), `tsc` clean, and `git diff --stat -- packages/engine` prints **nothing** (engine untouched). `tests/db.test.ts`'s `recordResult` `toEqual({p_user,p_handle,p_anon,p_context,p_won})` still passes (rpc arg list unchanged), and `tests-db/table-persistence.test.ts` / `rated-flow.test.ts` stay green (they never invoke `scheduled()`).

- [ ] **Step 10: Dry-run the production config so the cron parses**

```bash
pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env production
```
Expected: parses cleanly; the output lists the DO bindings, the assets directory, and (on wrangler ≥4) a `schedules`/`triggers` line for `*/30 * * * *`, ending `--dry-run: exiting now.` No error about `triggers` placement.

- [ ] **Step 11: Commit and push**

```bash
git add packages/server/src/db.ts packages/server/src/worker.ts packages/server/wrangler.jsonc \
        packages/server/tests/db.test.ts packages/server/tests/scheduled.test.ts \
        packages/server/tests-db/scheduled.test.ts
git commit -m "feat(server): anon-cleanup cron — scheduled() sweep via delete_expired_anonymous rpc"
git push
```

---

### Task 3 (VERIFICATION + rollout): whole-suite green, live migration + cron, safe backlog sweep, rollback note

**Files:**
- Modify: `docs/supabase-setup.md` (mark 0002 applied — status update, after live apply)
- Modify: this plan doc (append a "Rollout log" once the live steps are done, optional)

**Interfaces:**
- Consumes: Task 1's `0002_anon_cleanup.sql`, Task 2's cron + `scheduled()` handler; owner Supabase dashboard access + `CLOUDFLARE_API_TOKEN` for deploy (or owner-run `pnpm run deploy`).
- Produces: the migration applied to the live project; the cron attached to `kerala28-server`; a verified safe backlog sweep; a documented rollback.

**Design decisions (verifier: scrutinize these):**
- **How the live sweep avoids nuking real players:** the sweep is **profiled before it deletes**. Before any delete, run a SELECT that mirrors the function's exact `where` clause and inspect the candidate list — confirm every candidate is `is_anonymous = true` and its effective last-activity is genuinely > 6h old. Only then invoke the function. The function's sole selector is `is_anonymous is true`, so even a mis-run can only ever touch anon rows. A known permanent (`is_anonymous = false`) user is spot-checked present before AND after. Idempotency is confirmed by a second invocation returning 0.
- **136-user backlog:** `last_active` was backfilled from `created_at` (Task 1), so genuinely-old anon users (and anon users with no `public.users` row, via the `created_at` fallback) are all older than a 6h cutoff and clear on the first invocation.

- [ ] **Step 1: Whole-suite green (backend scope)**

```bash
pnpm --filter @kerala28/server test        # both vitest projects (DB-less + mocked-DB)
pnpm --filter @kerala28/server typecheck   # tsc clean
git diff --stat -- packages/engine         # MUST be empty — engine READ-ONLY
```
Expected: all green; engine diff empty. e2e is unaffected (this is a backend/infra change — no web or gameplay-path behavior change; the DB-less staging path that e2e drives never runs `scheduled()`). Optionally, for confidence: `pnpm --filter @kerala28/web build` still succeeds (no web change, should be trivially green).

#### Owner checklist — apply migration + verify on the LIVE project (BLOCKED ON OWNER)

Run these in the Supabase SQL Editor (executes as `postgres`) for project `ltpsgndxoyqoojrrqmer`, in order. Do NOT deploy the cron until Step 4 passes.

- [ ] **Step 2 (owner): apply `0002_anon_cleanup.sql`**

SQL Editor → paste the full contents of `supabase/migrations/0002_anon_cleanup.sql` → Run. Expected: success, no error. This adds `last_active`, updates `record_result`, and creates `delete_expired_anonymous`.

- [ ] **Step 3 (owner): profile the backlog BEFORE deleting (dry-run SELECT)**

```sql
-- (a) Current backlog size.
select count(*) as anon_total from auth.users where is_anonymous is true;

-- (b) The EXACT candidate set the function would delete at a 6h cutoff (both
--     gates). Inspect: gate-1 rows are is_anonymous=true Supabase users; gate-2
--     rows are anon public.users with no auth row (dev-token guests, expected 0).
select id, gate, effective_last_active from (
  select a.id, 'auth-anon' as gate,
         coalesce(u.last_active, a.last_sign_in_at, a.created_at) as effective_last_active
  from auth.users a
  left join public.users u on u.id = a.id
  where a.is_anonymous is true
    and coalesce(u.last_active, a.last_sign_in_at, a.created_at) < now() - interval '6 hours'
  union
  select u.id, 'orphan-devtoken' as gate, u.last_active as effective_last_active
  from public.users u
  where u.is_anonymous is true
    and u.last_active < now() - interval '6 hours'
    and not exists (select 1 from auth.users a where a.id = u.id)
) c
order by effective_last_active;

-- (c) Safety cross-check — MUST return 0 rows: no non-anonymous user is a
--     candidate under any cutoff (the function's sole selector is is_anonymous).
select count(*) as non_anon_candidates
from auth.users a
left join public.users u on u.id = a.id
where a.is_anonymous is not true
  and coalesce(u.last_active, a.last_sign_in_at, a.created_at) < now() - interval '6 hours';

-- (d) Pin a known PERMANENT user id to re-check after the sweep (pick any real
--     account, or note that count of permanent users is unchanged):
select count(*) as permanent_users from auth.users where is_anonymous is not true;
```
Expected: (a) ≈ 136; (b) a list of only `is_anonymous = true` rows with old `effective_last_active`; (c) **0**; (d) note the permanent-user count.

- [ ] **Step 4 (owner): invoke the sweep once, then confirm idempotency + permanent-user safety**

```sql
-- First sweep — returns the count of anon users deleted (≈ the backlog).
select public.delete_expired_anonymous(now() - interval '6 hours') as deleted_count;

-- Idempotent re-run over the same window — MUST return 0.
select public.delete_expired_anonymous(now() - interval '6 hours') as deleted_count_second;

-- Permanent users untouched (same count as Step 3d).
select count(*) as permanent_users_after from auth.users where is_anonymous is not true;

-- Leftover check — MUST be 0. Mirrors the function's FULL predicate (both gates,
-- joining public.users.last_active) so a recently-active anon (old sign-in but
-- fresh last_active — correctly RETAINED) is not miscounted as a leftover.
select (
  (select count(*) from auth.users a
     left join public.users u on u.id = a.id
     where a.is_anonymous is true
       and coalesce(u.last_active, a.last_sign_in_at, a.created_at) < now() - interval '6 hours')
  + (select count(*) from public.users u
     where u.is_anonymous is true
       and u.last_active < now() - interval '6 hours'
       and not exists (select 1 from auth.users a where a.id = u.id))
) as leftover_anon_users;
```
Expected: `deleted_count` ≈ 136 (matches Step 3b's row count); `deleted_count_second` = 0 (idempotent); `permanent_users_after` = Step 3d's count (permanent users never touched); `leftover_anon_users` = 0. A freshly-signed anonymous user (last_active within 6h) is untouched — confirm by signing one in via the PWA and re-running Step 3b (it must not appear).

- [ ] **Step 5 (owner): mark 0002 applied in `docs/supabase-setup.md`**

Update the status banner at the top of `docs/supabase-setup.md` to note `0002_anon_cleanup` is applied and the backlog swept (mirror the existing "Status (2026-07-11): PROVISIONED" style). Commit:
```bash
git add docs/supabase-setup.md
git commit -m "docs: mark 0002 anon-cleanup migration applied + backlog swept"
git push
```

- [ ] **Step 6: Deploy the cron to production**

Only after Steps 2-4 pass (the rpc must exist live before the cron fires). Run:
```bash
pnpm run deploy   # builds web + wrangler deploy --env production (attaches the cron)
```
Expected: deploy output includes the custom domains AND a triggers/schedules line registering `*/30 * * * *` on `kerala28-server`. The cron begins firing on Cloudflare's schedule; production's persisted `SUPABASE_SERVICE_KEY` makes `dbConfig()` non-null so the sweep is live.

- [ ] **Step 7: Verify the deployed cron runs safely**

```bash
# Tail the Worker and confirm a scheduled invocation logs the sweep count.
pnpm --filter @kerala28/server exec wrangler tail kerala28-server --format pretty
```
Wait for (or dashboard-trigger) one scheduled run. Expected log: `anon sweep: deleted N expired anonymous record(s) older than <iso>` with N = 0 on steady state (backlog already cleared in Step 4), and no error. Optionally trigger once from the Cloudflare dashboard (Worker → Triggers → Cron → "Trigger") to force a run without waiting 30 min. Re-run Step 3d's permanent-user count to confirm it is unchanged.

- [ ] **Step 8: Final whole-plan verification**

```bash
pnpm --filter @kerala28/server test && pnpm --filter @kerala28/server typecheck
git diff --stat -- packages/engine          # empty
git status --short                           # clean
git log origin/feat/anon-cleanup..feat/anon-cleanup   # empty (all pushed)
```
Expected: tests + typecheck green; engine diff empty; working tree clean; nothing unpushed. Then follow superpowers:finishing-a-development-branch to open a PR to `main`.

#### Rollback note

- **Disable the cron (no data change):** remove the `"triggers": { "crons": [...] }` block from `env.production` in `packages/server/wrangler.jsonc` and run `pnpm run deploy`. Redeploying without the block detaches the cron; the `scheduled()` handler stays harmless (never invoked). Frees the 1/5 account cron slot.
- **Full DB rollback (only if needed):** in the SQL Editor, drop the function and revert `record_result` + the column:
  ```sql
  drop function if exists public.delete_expired_anonymous(timestamptz);
  -- Revert record_result to the 0001 body (no last_active):
  create or replace function record_result(
    p_user uuid, p_handle text, p_anon boolean, p_context text, p_won boolean
  ) returns void
  language plpgsql security definer set search_path = '' as $$
  begin
    insert into public.users (id, handle, is_anonymous)
    values (p_user, p_handle, p_anon)
    on conflict (id) do update set handle = excluded.handle, is_anonymous = excluded.is_anonymous;
    insert into public.records (user_id, context, wins, losses)
    values (p_user, p_context, case when p_won then 1 else 0 end, case when p_won then 0 else 1 end)
    on conflict (user_id, context) do update set
      wins = records.wins + case when p_won then 1 else 0 end,
      losses = records.losses + case when p_won then 0 else 1 end;
  end $$;
  alter table public.users drop column if exists last_active;
  ```
  Note: already-deleted anon users are gone (deletion is not reversible) — rollback only stops future sweeps and removes the tracking column; it does not restore swept rows (which is the intended lifecycle behavior anyway).

---

## Summary

Already-live infra (`kerala28-server` on Cloudflare Workers Free plan, one free-tier Supabase project `ltpsgndxoyqoojrrqmer`) is extended with a free Cron Trigger + a set-based security-definer cleanup function. No new paid infra; the service key stays in the Worker; the engine is untouched.
