# @kerala28/server

Cloudflare Worker + Durable Objects game server for Kerala 28.

- `worker.ts` — public HTTP/WS API. Verifies dev identity tokens (Plan 3: Supabase JWT)
  and forwards to DOs with trusted `x-player-id`/`x-handle` headers.
- `GameTable` DO — one per table. Owns all hidden state. Clients only ever receive
  `viewFor(state, seat)` and `eventVisibleTo`-filtered events. WebSocket Hibernation;
  every move persists a snapshot + append-only event log (`ev:<seq>`) to DO storage.
  Turn timeout: the bot plays one move for a stalled human (45s). Disconnect: 60s
  reconnect window, then bot takeover; the human reclaims by reconnecting.
- `Matchmaker` DO — singleton. Ranked queues (first-to-3 / first-to-6) as live
  WebSockets; widening rating window (±150 base, +100 per 10s); random partners.

## Local dev

    cp .dev.vars.example .dev.vars   # set DEV_AUTH_SECRET
    pnpm -F @kerala28/server dev

## Tests

    pnpm -F @kerala28/server test    # vitest-pool-workers: real workerd + DOs

Plan 3 adds: Supabase auth swap-in, Postgres event-log flush, ratings, records,
abandonment rated-loss.
