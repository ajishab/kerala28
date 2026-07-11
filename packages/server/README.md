# @kerala28/server

Cloudflare Worker + Durable Objects game server for Kerala 28.

- `worker.ts` — public HTTP/WS API. Identity is dual-path: Supabase JWTs
  (ES256/RS256, verified against the project JWKS) are primary; HMAC dev
  tokens (`/api/guest`) remain for local/test use. Verified identity flows
  to DOs as `x-player-id`/`x-handle`/`x-is-anonymous` headers — client
  copies never pass through. `GET /api/me` returns records + ratings.
- `GameTable` DO — one per table. Owns all hidden state. Clients only ever receive
  `viewFor(state, seat)` and `eventVisibleTo`-filtered events. WebSocket Hibernation;
  every move persists a snapshot + append-only event log (`ev:<seq>`) to DO storage.
  Turn timeout: the bot plays one move for a stalled human (45s). Disconnect: 60s
  reconnect window, then bot takeover; the human reclaims by reconnecting.
- `Matchmaker` DO — singleton. Ranked queues (first-to-3 / first-to-6) as live
  WebSockets; widening rating window (±150 base, +100 per 10s); random partners.
- `db.ts` — zero-dependency PostgREST client for Supabase Postgres. All
  writes are fire-and-forget (`ctx.waitUntil`); the DO event log is the
  source of truth and un-flushed batches retry at the next hand boundary.
  With `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` unset the server runs fully
  database-less (the main test project proves this on every run).
- `glicko.ts` — Glicko-2 (tau 0.5) with team pooling (spec §2.3) and the
  abandonment rated-loss rule (spec §5). Ratings move only on ranked
  first-to-3 / first-to-6 matches; win/loss records count every match.

## Local dev

    cp .dev.vars.example .dev.vars   # set DEV_AUTH_SECRET
    pnpm -F @kerala28/server dev

## Tests

    pnpm -F @kerala28/server test    # main project (database-less) + tests-db project (mocked Supabase)

## Supabase

One-time provisioning: see `docs/supabase-setup.md` (project, anonymous
sign-ins, `supabase/migrations/0001_init.sql`, secrets). Tests never need
a live project: the `tests-db/` vitest project intercepts all Supabase
traffic with fetchMock.
