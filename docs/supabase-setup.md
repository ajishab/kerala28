# Supabase provisioning (one-time, manual)

> **Status (2026-07-11): PROVISIONED.** Project `kerala28` exists — ref
> `ltpsgndxoyqoojrrqmer`, region `ap-south-1`, URL
> `https://ltpsgndxoyqoojrrqmer.supabase.co`. The schema migration is applied
> (as `init_kerala28_schema`) and the RLS/rpc lockdown is live-verified (anon
> write rpc -> 401, anon reads -> empty sets). Remaining manual steps: enable
> anonymous sign-ins (step 2) and copy the secret key into the Worker (step 4).
>
> **Status (2026-07-18): 0002 ANON-CLEANUP APPLIED + BACKLOG SWEPT.** Migration
> `0002_anon_cleanup.sql` is live: `public.users.last_active` (bumped in
> `record_result`) + the `service_role`-only `delete_expired_anonymous(timestamptz)`
> cleanup function. First sweep at a 6h cutoff deleted **126** stale anonymous
> users (idempotent re-run = 0; **0** permanent accounts existed/were touched; 9
> recently-active anons < 6h correctly spared; leftovers = 0). The
> `kerala28-server` Cloudflare cron `*/30 * * * *` is deployed and registered
> (deploy output: `schedule: */30 * * * *`), so anon records now auto-expire ~6h
> after last activity. See `docs/superpowers/plans/2026-07-18-phase1-anon-cleanup.md`.

Kerala28 uses one free-tier Supabase project for auth (anonymous guests +
account upgrade) and Postgres (games, event logs, records, ratings).
These steps need the project owner (dashboard access); the code side is
already wired and silently no-ops until the secrets below exist.

## 1. Create the project

1. https://supabase.com → New project (free tier). Name: `kerala28`.
   Region: pick the closest to your player base (e.g. `ap-south-1` Mumbai).
   The form requires setting a database password — store it somewhere safe
   (it is not needed by the Worker; only for direct database access).
2. Note the project URL: `https://<project-ref>.supabase.co`.

## 2. Enable anonymous sign-ins

Dashboard → Authentication → Sign In / Providers → User Signups → enable
**Allow anonymous sign-ins**.
(Guests call `supabase.auth.signInAnonymously()` from the PWA in Plan 4;
upgrading later via email/social keeps the same user id — spec §1.3.)

## 3. Apply the schema

Dashboard → SQL Editor → paste the full contents of
`supabase/migrations/0001_init.sql` → Run. Re-running is safe for the
tables (`if not exists`) and functions (`create or replace`).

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

## 4. Wire the Worker

Secrets (Dashboard → Project Settings → API Keys):

- `SUPABASE_URL` = the project URL
- `SUPABASE_SERVICE_KEY` = a secret server key (NOT the anon/publishable key —
  and never expose it to a browser). Supabase's current key system lists a
  secret key (`sb_secret_...`) under Settings → API Keys; the legacy
  `service_role` JWT key lives under the "Legacy API Keys" tab. EITHER works
  here — the Worker sends it as both `apikey` and the Bearer token.

Local dev: put both in `packages/server/.dev.vars` (gitignored).
Deployed: `wrangler secret put SUPABASE_URL` and
`wrangler secret put SUPABASE_SERVICE_KEY` from `packages/server/`.

JWT verification needs no extra config: the Worker fetches
`$SUPABASE_URL/auth/v1/.well-known/jwks.json` and caches it.

## 5. Verify (after Plan 3 lands)

1. `pnpm -F @kerala28/server dev`
2. Sign a real anonymous session (Plan 4 UI, or curl the Supabase auth API:
   `curl -X POST "$SUPABASE_URL/auth/v1/signup" ...` — easiest via the PWA).
3. Play a bot match to completion → check Dashboard → Table Editor:
   `games` has a finished row, `game_events` has its batches, `records`
   incremented for your user. Ranked flow → `ratings` rows move.
