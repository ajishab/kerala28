# Supabase provisioning (one-time, manual)

Kerala28 uses one free-tier Supabase project for auth (anonymous guests +
account upgrade) and Postgres (games, event logs, records, ratings).
These steps need the project owner (dashboard access); the code side is
already wired and silently no-ops until the secrets below exist.

## 1. Create the project

1. https://supabase.com → New project (free tier). Name: `kerala28`.
   Region: pick the closest to your player base (e.g. `ap-south-1` Mumbai).
2. Note the project URL: `https://<project-ref>.supabase.co`.

## 2. Enable anonymous sign-ins

Dashboard → Authentication → Sign In / Up → enable **Anonymous sign-ins**.
(Guests call `supabase.auth.signInAnonymously()` from the PWA in Plan 4;
upgrading later via email/social keeps the same user id — spec §1.3.)

## 3. Apply the schema

Dashboard → SQL Editor → paste the full contents of
`supabase/migrations/0001_init.sql` → Run. Re-running is safe for the
tables (`if not exists`) and functions (`create or replace`).

## 4. Wire the Worker

Secrets (Dashboard → Project Settings → API):

- `SUPABASE_URL` = the project URL
- `SUPABASE_SERVICE_KEY` = the `service_role` secret key (NOT the anon key —
  and never expose it to a browser)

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
