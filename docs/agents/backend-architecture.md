# Backend Architecture & Security — "28" Realtime Multiplayer PWA

Author: Backend Architecture & Security lead
Date: 2026-07-09
Status: Proposal for review (research only — no code written)

---

## 0. Context & constraints

Product: "chess.com for 28" — a progressive web app for the South Indian trick-taking
game 28. Four players, two fixed partnerships (partners sit opposite), bidding, and a
**concealed trump**. Community layer: accounts, ratings, matchmaking, profiles, friends.

Owner profile drives every recommendation below: **solo owner, low ops burden, low cost**,
wants to grow into a real community over time. That biases us toward managed platforms and
a single deployable rather than a microservice fleet.

### Non-negotiable: server-authoritative state
The single most important architectural constraint comes from the game itself. In 28:
- Each player's 8-card hand is secret.
- The trump card is chosen face-down by the bid winner and stays **concealed** until a
  player renches (can't follow suit) and calls for it to be revealed.

Therefore **the server is the sole owner of full game state**. Clients receive only a
redacted view: their own hand, the public table (played cards, current trick, scores, whose
turn), and the trump's identity **only after** it is legitimately revealed. The trump card's
identity must never be sent to any client — not even the bidder's, beyond what they already
know — until the reveal rules fire. Any architecture that puts authoritative logic on the
client is disqualified. This is both a correctness and an anti-cheat requirement.

---

## 1. Candidate architectures

I evaluated three. All three are server-authoritative; they differ in *where* the per-table
game loop lives and how much ops the owner carries.

### Option A — Cloudflare Durable Objects + Workers (managed, edge-native)  ⭐ RECOMMENDED

One **Durable Object (DO) instance per game table**. A DO is a single-threaded, stateful,
strongly-consistent JS object with its own storage, addressable by ID. It is the textbook
fit for "a small authoritative server per room":

- The game DO holds the full deck/hands/trump in memory + durable storage, runs all rule
  validation, and is the *only* code that can see hidden state. It broadcasts redacted
  per-player views over WebSockets.
- **WebSocket Hibernation API**: clients stay connected while the DO evicts from memory when
  idle; it wakes on the next message. You are **not billed for duration during hibernation**.
  A card game is bursty and mostly idle (players think between plays), so hibernation is a
  near-perfect cost match.
- Single-threaded per-DO execution removes an entire class of race conditions in trick
  resolution — moves for one table are serialized by construction.
- Workers handle stateless HTTP (auth callbacks, matchmaking API, profile reads).
- **PartyKit** (Cloudflare-owned since April 2024, open source, `cloudflare/partykit`) is a
  thin ergonomic layer over DOs — "one Party = one Durable Object" — with room routing,
  connection lifecycle, and hibernation handled. Recommended as the framework so we write
  game logic, not plumbing. It runs directly inside a Workers/Pages project.

**State/data:** DO storage for live game state; a separate durable store (Postgres via
Neon/Supabase, or Cloudflare D1) for users, finished-game records, and ratings.

**Cost (verified):** Workers Paid is **$5/mo minimum**. Cloudflare's own worked example — 100
DOs × 100 hibernatable WebSockets, one message/min — lands at **~$10/mo all-in**. Incoming WS
messages bill at a 20:1 ratio; outgoing messages and pings are free. For our traffic profile
(hundreds of concurrent tables) this is single-digit to low-double-digit dollars.

**Trade-offs:**
- (+) Lowest ops of any option: no servers, no Redis, no scaling config. Horizontal scaling
  is automatic — each table is its own object, so "scale" just means "more objects."
- (+) Reconnect/resume is natural: the DO *is* the table's memory; a reconnecting client
  re-subscribes and gets a fresh redacted snapshot.
- (+) Global edge placement → low latency for a geographically spread player base.
- (−) Vendor lock-in to Cloudflare's runtime model. Mitigated because game logic is plain
  TypeScript; the DO/PartyKit shell is thin and portable to a Node+Redis actor model later.
- (−) DO storage is not a relational DB — you still need Postgres/D1 alongside for the
  community data. Not a real downside; it's the right split.
- (−) Workers runtime is not full Node.js (Web-standard APIs). Rarely a problem for game
  logic; occasionally matters for a specific npm dependency.

### Option B — Node/TypeScript monolith + Postgres + Redis (conventional)

A single Node process (Fastify/NestJS) holding WebSocket connections; **Redis** for pub/sub
fan-out and ephemeral game state so multiple app instances can share tables; **Postgres** for
durable data. Deploy on Fly.io / Railway / Render.

- Game state lives in Redis (or in-process with Redis pub/sub for cross-instance broadcast).
  You must implement your own per-table locking/serialization (e.g. Redis locks or a
  single-consumer actor pattern) to get the race-freedom DOs give you for free.
- Reconnection: sticky sessions or a shared session store; rehydrate state from Redis.

**Cost (verified):** Fly.io pay-as-you-go, no base fee; a small always-on app + Postgres +
Redis realistically **~$15–40/mo** (a 3-month production test cited Fly at ~$110 total vs
Railway ~$175 for the same app). Railway ~$20/mo comparable but **no hard spend cap by
default** (metered per second — a runaway bug can bill unbounded). Render simplest, ~$21–28/mo
on Hobby with a real free tier for early dev.

**Trade-offs:**
- (+) Full Node ecosystem, zero runtime surprises, totally portable.
- (+) Conventional and easy to hire help / find answers for.
- (−) **You own the hard parts**: connection scaling, sticky sessions, per-table
  concurrency/locking, Redis ops, always-on billing even when idle (no hibernation). This is
  materially more ops for a solo owner and directly attacks our primary constraint.
- (−) Always-on compute means you pay for idle tables; the game's bursty profile is a poor
  match for per-second billing of a persistent process.

### Option C — Supabase (Postgres + Realtime + Auth) as the spine

Supabase gives Postgres, Auth, and **Realtime** (Postgres changes + broadcast + presence)
in one managed product. Tempting because it collapses auth + DB + realtime into one vendor.

**The problem:** Supabase Realtime is a *broadcast/replication* layer, not a place to run an
authoritative game loop. There is no single-threaded per-table execution context. You would
push game logic into Postgres RLS + functions/triggers, or bolt an Edge Function / external
worker on top — reintroducing Option B's concurrency problem without Option A's clean actor
model. Server-authoritative hidden-state enforcement via RLS alone is fragile for a
trick-taking game with per-turn legality rules.

**Cost (verified):** Free tier — 200 concurrent realtime connections, 50K MAU, 500MB DB, **2
projects, and projects pause after 1 week idle** (disqualifying for a live game on free). Pro
is **$25/mo** (500 realtime connections included, 100K MAU).

**Verdict:** Do **not** use Supabase as the game-loop engine. It *is* a strong candidate for
the **auth + relational data** slice (see §3), usable alongside Option A.

---

## 2. Recommendation

**Adopt Option A: Cloudflare Durable Objects via PartyKit for the realtime game engine, with
a managed Postgres (Neon or Supabase) for community/relational data and a managed auth
provider for identity.**

Rationale, ranked by our constraints:
1. **Lowest ops for a solo owner.** No servers, no Redis, no sticky-session or locking code,
   automatic horizontal scaling (one object per table). This is the decisive factor.
2. **Best correctness fit.** One single-threaded authoritative object per table makes
   hidden-state redaction and race-free trick resolution the *default*, not something you
   engineer.
3. **Lowest cost at our scale**, and it scales with usage (hibernation = no pay-for-idle),
   ~$5–15/mo early on.
4. **Global low latency** for a dispersed community.

Portability risk is real but bounded: keep the game rules engine as **pure, framework-free
TypeScript** (input: current state + move → output: new state + per-player redacted views +
events). The PartyKit/DO layer is a thin transport shell. If we ever need to leave Cloudflare,
the same engine drops into a Node + Redis actor host (Option B) with only the shell rewritten.

**Fallback:** If during prototyping the Workers runtime blocks a critical dependency or the
team is far more productive in plain Node, Option B on Fly.io is the sanctioned fallback —
same engine, different shell. Budget ~$15–40/mo and accept the extra concurrency work.

---

## 3. Data model sketch

Split by durability and access pattern:

- **Live game state** → inside the Durable Object (in-memory + DO storage). Never in Postgres
  while the game is running. Redacted views are derived here.
- **Durable relational data** → Postgres (Neon or Supabase Postgres).

### Core tables (Postgres)

- `users` — `id`, `handle` (unique), `display_name`, `avatar`, `created_at`, `country`,
  auth-provider subject id, `is_bot` flag.
- `games` — `id`, `variant` (28 / 29 / point-thresholds), `status`, `started_at`, `ended_at`,
  `winning_team`, `bid_value`, `bidding_team`, final `score`. One row per completed game.
- `game_players` — `game_id`, `user_id`, `seat` (0–3), `team` (0/1), `rating_before`,
  `rating_after`, `rd_before`, `rd_after` (join row; captures rating deltas for history).
- `game_events` — **event-sourced** append-only log: `game_id`, `seq`, `actor_seat`,
  `type` (deal/bid/pass/play/reveal/trick_won/…), `payload` (jsonb), `created_at`.
- `ratings` — current rating per user per rating-pool (see §3.2): `user_id`, `pool`,
  `rating`, `rd`, `volatility`, `last_played_at`.
- `friendships` — `user_id`, `friend_id`, `status` (pending/accepted/blocked), `created_at`.
  Store one directed row per direction, or a canonical `(low_id, high_id)` pair + status.
- `matchmaking_tickets` — transient (could live in DO/KV instead): `user_id`, `pool`, `rating`,
  `enqueued_at`, `party_preference`.

### 3.1 Event-sourced vs snapshot — recommendation

**Use event sourcing as the source of truth for a *completed* game, with an in-memory
snapshot for the *live* game.** Concretely:
- During play, the DO holds a mutable snapshot (fast, simple). It also appends each validated
  action to an in-DO event list.
- On game end (and periodically for crash-safety), persist the full `game_events` log to
  Postgres. The final snapshot/score is denormalized onto `games`.

Why: the event log gives us **free replays, spectator "review the game" (a chess.com
staple), dispute resolution, and anti-cheat forensics** — all high-value for the product
vision — without paying replay-store complexity on the hot path. Snapshots alone would throw
away exactly the data that makes "chess.com for 28" compelling.

### 3.2 Ratings — recommendation: **Glicko-2**, per-player, team = pooled

- **Choose Glicko-2 over Elo.** A hobby community plays **intermittently** — people come and
  go, seasonal ladders — which is precisely where Elo's blind spot (it doesn't know how stale
  or uncertain its own estimate is) hurts and Glicko-2's Rating Deviation shines. Glicko-2
  also handles "new player" and "returning after months" gracefully via RD inflation.
- **Adapt to 2v2:** rate **individual players**, not teams. For a game, form each team's
  strength from its two members (sum/average of ratings; combine RDs). Treat the game as a
  two-"player" Glicko-2 match between the two teams, then **distribute the rating change back
  to each individual**, scaled by their own RD (higher-uncertainty players move more). This is
  the standard team-decomposition approach and keeps ratings meaningful when partnerships are
  shuffled between games.
- **Rating pools:** separate ladders for **random-partner ranked** vs **fixed-partner
  (bring-your-own-partner) ranked**, because collusion risk and skill expression differ. Casual
  games are unrated.
- Note: a hand of 28 has real card-luck variance. Glicko-2's volatility term partly absorbs
  this; consider rating **matches (best-of-N hands)** rather than single hands to reduce noise.

---

## 4. Security

### 4.1 Authentication — recommendation: use a managed provider, do not roll your own

Roll-your-own auth is a liability for a solo owner (password hashing, reset flows, OAuth, MFA,
breach response). Two good managed options:

- **Supabase Auth** — if we use Supabase Postgres for relational data, auth is bundled with
  the DB, **50K MAU free**, ~$0.00325/MAU after, social OAuth + anonymous sign-in (great for
  "try a game before signing up") on the free tier. **Recommended** for cost and cohesion.
- **Clerk** — best-in-class prebuilt UI/DX, 10K free MAU, but ~$0.02/MAU means it gets
  expensive fast at community scale (~$1,000/mo at 100K MAU vs Supabase ~$162/mo). Pick only if
  DX speed matters more than unit cost early.
- Auth0 only if enterprise SSO/SAML is ever needed — overkill and priciest here.

Auth flow: provider issues a JWT. The **Worker/PartyKit connection handler verifies the JWT on
every WebSocket upgrade** and binds the authenticated `user_id` to the connection. The game DO
trusts only that server-verified identity — never a `user_id` sent in a client message.

### 4.2 Anti-cheat threat model (card-game specific)

| Threat | Vector in 28 | Mitigation |
|---|---|---|
| **Information leakage** | Client obtains opponents' hands or the concealed trump | *Structural*: server sends only redacted per-player views; hidden state (other hands, face-down trump) **never leaves the DO**. Trump identity withheld until reveal rules fire. No secret in client payloads, ever. This is the primary defense and it's free with Option A. |
| **Illegal moves / state tampering** | Client fabricates a move, plays out of turn, ren+eges (fails to follow suit while able) | Server validates every move against authoritative state: turn order, suit-following legality, bid legality. Client is a dumb renderer; rejected moves never mutate state. |
| **Collusion between partners** | Partners share hands out-of-band (phone/Discord) or signal via timing/emotes | Hardest problem; cannot be fully prevented. Mitigations: (1) **random-partner ranked pool** so you can't queue with a colluding friend for rating; (2) **no free-form chat in ranked**, only a small fixed emote set; (3) **timing normalization / minimum think-time jitter** to blunt timing signals; (4) **statistical collusion detection** — flag partnerships whose lead/discard choices correlate suspiciously with hidden info over many games (offline analysis on the `game_events` log). |
| **Bots / automated optimal play** | Script drives the WS API to play perfectly | (1) Auth + rate limiting per account; (2) behavioral analysis (superhuman consistency, reaction-time distributions) over event log; (3) device/session fingerprinting; (4) proof-of-humanity challenges on suspicion; (5) keep ranked separate so bot damage is contained and detectable. |
| **Disconnect abuse** | Player rage-quits or stalls when losing to deny opponents a win/rating | (1) **Fixed reconnection window** (e.g. 60–90s) during which the DO holds the seat; (2) auto-play / fold-to-default after timeout; (3) **abandonment scored as a loss** for rating; (4) track an abandonment rate and apply escalating penalties/matchmaking cooldowns to repeat offenders. |
| **Turn stalling / time-wasting** | Slow-play to frustrate | Per-move shot clock enforced by a DO **alarm**; timeout auto-plays a legal default (e.g. lowest legal card) and/or forfeits the trick. |

### 4.3 Rate limiting

- **Connection/message rate limits** at the Worker/PartyKit edge (Cloudflare gives WAF +
  rate-limiting rules natively). Cap WS messages/sec per connection and connections per account.
- **Matchmaking / API rate limits** on the HTTP endpoints (queue spam, profile scraping).
- **Auth endpoints**: rely on the managed provider's built-in brute-force protection.

### 4.4 PWA-specific concerns

- **Service-worker update strategy:** use a versioned SW with `skipWaiting` **gated behind a
  user prompt** ("New version available — reload"). Never hot-swap game code mid-hand; a
  client/server protocol-version mismatch must be detectable. Send a `protocolVersion` on WS
  connect and refuse/force-refresh mismatched clients so an outdated cached client can't send
  malformed or exploitable moves.
- **Token storage:** store the session token in an **HttpOnly, Secure, SameSite cookie**
  where the auth flow allows (mitigates XSS token theft), rather than `localStorage`. If the
  provider SDK requires JS-accessible tokens, keep them **in memory** and rely on a
  refresh-token cookie; avoid `localStorage` for anything long-lived. Never cache
  authenticated API responses or tokens in the service-worker Cache Storage.
- **Offline:** cache the app shell and assets for instant load, but **all gameplay requires a
  live connection** — never let the SW serve a stale/forged game state. Offline mode = "you are
  disconnected," not "play locally."

---

## 5. Deployment & operations

Target: cheap, mostly-managed, reproducible.

- **Realtime engine (PartyKit/Workers):** deploy via `wrangler`/PartyKit CLI to Cloudflare.
  Two environments — `staging` and `production` — as separate Workers environments. Cost floor
  $5/mo.
- **Postgres:** Neon (generous free tier, branching for preview envs) or Supabase Postgres.
- **Auth:** Supabase Auth (bundled) or Clerk.
- **Frontend PWA:** Cloudflare Pages (co-located with Workers, free tier, automatic global
  CDN). Keeps the whole stack on one vendor's dashboard/billing.
- **CI/CD:** GitHub Actions → on PR, run typecheck + the game-engine unit tests (pure TS engine
  is trivially unit-testable — high leverage) + deploy a **preview** to Cloudflare + a Neon
  branch. On merge to `main`, deploy to production. Secrets in GitHub + Cloudflare secrets
  store.
- **Environments:** `local` (miniflare/`wrangler dev` + local Postgres), `staging`,
  `production`.
- **Observability:** Cloudflare Workers analytics/logs + a lightweight error tracker (Sentry
  free tier). Log game outcomes and anti-cheat flags to Postgres for offline analysis.
- **Backups:** managed Postgres provider handles PITR/backups; the `game_events` log is the
  system of record for game history.

**Estimated steady-state cost early on: ~$5–15/mo** (Cloudflare $5 + Postgres free/low + auth
free tier + Pages free), scaling sub-linearly with the community.

---

## 6. Open technical questions for the product owner

1. **Game variant scope.** Which 28 variants at launch — classic 28 only, or also 29 / 40 /
   56, double-deck, "thani", 6-/8-player variants? This shapes the rules engine's
   configurability and the rating-pool split. Recommend: **classic 4-player 28 only at
   launch**, engine parameterized for later.
2. **Rated unit.** Rate single hands, or **matches (best-of-N / first-to-X points)**? Affects
   variance and session length. Recommend matches.
3. **Partnering model for ranked.** Random-partner only, fixed-partner only, or both pools? This
   is the biggest anti-collusion lever and needs a product call.
4. **Chat/social scope.** Free-form chat, emotes-only, or both by mode? Drives moderation load
   and the collusion surface. Recommend emotes-only in ranked, chat allowed in casual/friends.
5. **Bots as a feature.** Do we want AI opponents for practice / filling empty seats
   (reconnect/abandon fallback)? If yes, bot difficulty and a bot-development track become
   in-scope, and we need the `is_bot` distinction end-to-end.
6. **Anonymous/guest play.** Allow "play a quick game" before signup (great funnel, supported by
   Supabase anonymous auth)? Affects onboarding and abuse controls.
7. **Geography / latency targets.** Primarily India/diaspora, or global? Confirms the value of
   Cloudflare's edge placement and any data-residency needs.
8. **Spectating & sharing.** Is "watch a live game" / "share a replay link" a launch feature or
   later? It's cheap given event sourcing but affects the redaction model (spectators see no
   hidden hands until reveal).
9. **Moderation & reporting.** Do we need in-app report/block and a moderation queue at launch?
   Influences the social schema and admin tooling.
10. **Monetization / budget ceiling.** Is there a monthly infra budget cap or an intended
    revenue model (cosmetics, membership à la chess.com)? Sets the ceiling for build-vs-buy
    calls (e.g. Clerk vs Supabase Auth).

---

## Sources
- [Cloudflare Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/)
- [Cloudflare acquires PartyKit](https://blog.cloudflare.com/cloudflare-acquires-partykit/) · [cloudflare/partykit](https://github.com/cloudflare/partykit)
- [Render vs Railway vs Fly.io pricing 2026](https://dev.to/pavel-hostim/render-vs-railway-vs-flyio-pricing-compared-2026-2e5p)
- [Supabase pricing](https://supabase.com/pricing) · [Supabase Realtime pricing](https://supabase.com/docs/guides/realtime/pricing)
- [Glicko-2 system (Glickman)](https://www.glicko.net/glicko/glicko2.html) · [Glicko vs Elo vs TrueSkill](https://teamupgg.com/blog/glicko-vs-elo-vs-trueskill-rating-systems) · [multiplayer-glicko2](https://github.com/ms2300/multiplayer-glicko2)
- [Auth providers compared 2026 (Clerk/Auth0/Supabase)](https://www.devtoolreviews.com/reviews/clerk-vs-auth0-vs-supabase-auth-2026)
