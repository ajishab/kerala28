# @kerala28/web

Mobile-first PWA for Kerala28. Vite + Preact + TypeScript. Runtime deps:
`preact`, `@supabase/supabase-js` (lazy-loaded), `@kerala28/engine`.

## Commands

- `pnpm -F @kerala28/web dev` — dev server on :5173; `/api` (HTTP+WS) proxies
  to the deployed Worker (override: `K28_PROXY_TARGET=http://127.0.0.1:8787`).
- `pnpm -F @kerala28/web test` — vitest (jsdom).
- `pnpm -F @kerala28/web build` — `vite build` + `scripts/build-sw.mjs`
  (stamps `dist/sw.js` with the hashed asset list + build id).
- `pnpm -F @kerala28/web preview` — serve `dist/` locally.

## Config (`.env*`, all values browser-safe)

- `VITE_API_URL` — server origin; empty = same-origin (dev proxy).
- `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase anonymous
  auth. Both unset → guest dev-token fallback (`POST /api/guest`, minted once,
  stored under `k28.guest.v1`).

## Invariants

- The server snapshot is the only game truth: every `state`/`events` frame
  replaces `view`/`seats`/`legal` wholesale; events drive animation cues only.
- No client rules engine — every affordance (playable cards, bid bounds,
  REDEAL, CALL TRUMP's existence in the DOM) derives from `legal: Move[]`.
- Hidden information never renders because it never arrives: opponents'
  hands and the unrevealed trump suit are structurally absent from `SeatView`.
- Protocol parity with `@kerala28/server` is compile-time enforced
  (`tests/type-parity.test.ts`); protocol skew (`v !== 1`) latches and
  hard-refreshes only at a game boundary.
- Socket correctness: fresh token per connect attempt, epoch fencing against
  zombie sockets, jittered backoff (cap 8 s, 30 s on rate-limit), 20 s/8 s
  heartbeat, `4000 replaced` is terminal (explicit take-over only).
- Service-worker updates apply ONLY between games (`canApplyUpdate`); no
  `skipWaiting` on install; `/api/*` is never intercepted or cached.
- Tokens are never logged; guest record in `k28.guest.v1`, session
  `{tableId, seat}` in `k28.session.v1` (localStorage — app-kill resume).
- localStorage keys owned by this package: `k28.guest.v1`, `k28.session.v1`,
  `k28.calltrump.v1`, `k28.saveprompt.v1`, `k28.sound.v1` (sound toggle,
  default off), `k28.install.v1` (install-nudge dismissal).
- Identity-change hygiene: sign-in and sign-out both clear `k28.session.v1`
  (a saved seat never survives an identity swap), and an explicit
  resign/leave clears it too (no stale rejoin banner). Sign-out additionally
  clears `k28.saveprompt.v1` (a fresh guest is prompted to save stats again)
  and keeps `k28.sound.v1` / `k28.install.v1` / `k28.calltrump.v1` (device
  preferences, not identity). `k28.guest.v1` is guest-build-only — the
  Supabase build never writes it, and the guest build has no sign-in/out.

## Tracked v1-completion dependencies

Hard v1-completion dependencies — NOT cuts; spec/research-mandated for v1,
owned by the companion plan
`docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md`, which must
land before v1 is declared complete:

- Emotes (spec §1.6: emote reactions are v1's sole communication channel;
  spec §4: emotes-only anti-collusion design): needs the `ClientMsg`/`ServerMsg`
  emote variant (server plan amendment, Task 1 there) + the web picker/bubble UI
  (Task 2 there). This plan's SeatBadge reserves the empty bubble slot as the
  mount point.
- Playwright E2E tier (spec §6: two browser contexts through a bot game on
  preview deploys): Task 3 there; `@playwright/test` is outside this plan's
  closed dependency set.
- Same-seats rematch (product-UX research §4.4: "Rematch in one tap keeps the
  same 4 seats — critical for the social loop"): needs a server rematch
  primitive + the MatchEnd wiring swap (Task 5 there). Until it lands,
  "Rematch (new table, same format)" honestly creates a NEW table — the label
  says so, and no fake same-seats UI ships.

## Deploy

`pnpm run deploy` at the repo root: builds `dist/` here, then deploys it as
Workers static assets on the `kerala28-server` Worker (`env.production` in
packages/server/wrangler.jsonc). The PWA and /api share one origin, so there
are no CORS or cross-origin-TLS launch gates — same-origin is a design
invariant. `pnpm run deploy:staging` updates the DB-less staging API worker.
