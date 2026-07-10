# Cost & Token Monitoring — "28" PWA

Owner: Cost & Token Monitoring lead. Last updated: 2026-07-09.
Scope: (1) governing the agent team's token spend during the build, and (2) an
infrastructure cost model for running the product. This doc does **not** contain
application code.

---

## Part 1 — Agent / token spend governance for the build

### What's measurable in this environment

Claude Code itself has **no built-in `cost` or `usage` subcommand** (`claude cost`
/ `claude usage` just print the top-level help). The in-session `/cost` slash
command exists interactively but isn't scriptable for a multi-agent, multi-session
build.

The real signal lives in the **session transcripts**:
`~/.claude/projects/<escaped-project-path>/<session-uuid>.jsonl`. Every assistant
turn records a `message.usage` object with the exact token accounting, e.g.:

```json
{ "input_tokens": 3, "cache_creation_input_tokens": 64381,
  "cache_read_input_tokens": 0, "output_tokens": 228,
  "service_tier": "standard" }
```
plus the `message.model` (e.g. `claude-fable-5`, `claude-opus-4-8`,
`claude-sonnet-5`, `claude-haiku-4-5`). Each agent in the team writes its own
`.jsonl`, so per-agent attribution is possible by session.

### Recommended tool: `ccusage` (works here, verified)

`npx -y ccusage@latest` parses those transcripts and prices them at published API
list rates. It's zero-install (npx), read-only, and already runs in this
environment. Useful subcommands:

| Command | Use |
|---|---|
| `ccusage daily` | Spend rolled up by date (good for per-day standup) |
| `ccusage session` | Per-session (≈ per-agent-conversation) breakdown |
| `ccusage blocks` | Groups into 5-hour billing-block windows (rate-limit awareness) |
| `ccusage monthly` / `weekly` | Longer rollups |
| add `--json` | Machine-readable output for a report script |
| add `--since YYYYMMDD` | Scope to a phase window |

**Important caveat on the numbers:** ccusage prices at **API list rates**. If the
team runs on a Claude subscription (Max/Team) rather than metered API billing,
these dollar figures are *notional value*, not an invoice. They're still the
correct **relative** signal for governance (which phase/agent burned what).

### Current usage snapshot (this machine, taken 2026-07-09)

- **Today, all projects on this box:** 74.9K input / 49.5K output / 1.35M cache-write /
  3.79M cache-read = **5.26M total tokens ≈ $22.23 notional**, across
  fable-5 / opus-4-8 / sonnet-5 / haiku-4.5.
- **All-time on this box (ccusage totals):** ~2.13B total tokens ≈ **$1,836.97 notional**.
- **28thegame project specifically:** **$0 so far** — the current session's
  transcript hasn't flushed to `~/.claude/projects/*28thegame*` yet (brand-new
  project). Cache-read dominates every row, which is expected and cheap (~10% of
  input price); it is not a red flag.

> Takeaway: cache-read tokens are the bulk of volume but a small fraction of cost.
> Watch **output tokens** and **cache-write** (full input price) as the real cost drivers.

### Monitoring routine (lightweight, per-phase)

1. **At the start of each build phase**, note the date; that's the `--since` anchor.
2. **At each phase checkpoint** (e.g. product-spec done, backend-arch done,
   scaffold done, feature-complete), run:
   ```
   npx -y ccusage@latest daily --since <phase-start-YYYYMMDD> --json
   ```
   and record the delta as one row in the budget table below.
3. **Once 28thegame transcripts exist on disk**, scope to just this project by
   pointing at its transcript dir (ccusage reads `~/.claude/projects`; filter to
   the `*28thegame*` folder, or use `ccusage session` and pick the matching
   sessions). Until then, the machine-wide daily figure is the proxy.
4. **Weekly**, glance at `ccusage blocks` to confirm no single 5-hour window is
   pinning rate limits.

### Budget-report format (copy per checkpoint)

| Phase | Date | Input | Output | Cache-write | Cache-read | Total tok | Notional $ | Cumulative $ |
|---|---|---|---|---|---|---|---|---|
| _(e.g. Backend arch)_ | | | | | | | | |

---

## Part 2 — Infrastructure cost model for the product

### Workload shape (this drives everything)

"28" is a **4-player, turn-based trick-taking card game**. That means:
- **Bursty, low-frequency, tiny messages** — a bid or a card play, not a 60 Hz
  game loop. A whole game is on the order of a few hundred client→server messages.
- **Long idle stretches** — rooms sit waiting between turns and between games.
- **Broadcast fan-out** — each move is echoed to the other 3 seats.

The cost-winning architecture matches that shape: **scale-to-zero realtime that
doesn't bill for idle rooms or for outbound broadcast messages.** Two pricing
models are cost cliffs for this workload and should be avoided as the realtime
layer: **always-on containers** (you pay for idle) and **per-operation databases
as the realtime bus** (you pay per broadcast).

### Scale assumptions

| Scale | Peak concurrent players | ~Concurrent rooms | Games/month |
|---|---|---|---|
| ~100 MAU (beta) | 10–20 | 3–5 | ~1,000 |
| ~5k MAU | 250–500 | 60–125 | ~50,000 |
| ~50k MAU | 2,500–5,000 | 600–1,250 | ~500,000 |

### Candidate pricing (verified July 2026)

| Provider | Free tier | Paid entry | Key rates |
|---|---|---|---|
| **Cloudflare Workers + Durable Objects** | Workers Free: ~3M req/mo, 5 GB DO SQLite storage; **SQLite-backed DO now on free plan**; free plan never charged for DO SQLite storage | Workers Paid **$5/mo** (1M DO req + 400K GB-s incl.) | $0.15/M req over; WS **incoming** billed 20:1, **outbound WS free**; hibernation ⇒ idle rooms cost ~$0 |
| **Cloudflare Pages** | Unlimited static requests + bandwidth, free | — | PWA static hosting effectively $0 |
| **Cloudflare D1 (SQLite)** | Generous free tier (5 GB, 5M rows read/day class) | bundled w/ Workers | Cheapest for user/stats data on-platform |
| **Supabase** (PG + Realtime + Auth) | 50k MAU, 500 MB DB, **200 concurrent realtime**, **2M realtime msgs/mo** | Pro **$25/mo** (100k MAU, 500 concurrent) | +$10 / 1,000 concurrent over; realtime msgs metered — **fan-out blows the 2M cap fast** |
| **Firebase** (Firestore/RTDB + Auth) | Spark: 50k reads + 20k writes **/day**, RTDB 200k simul conns | Blaze pay-go | Firestore $0.18/100k reads, $0.18/100k writes — **per-op billing punishes a chatty game** |
| **Fly.io** (own WS server) | **No free tier** (trial credits only) | ~$1.94/mo per always-on shared-cpu-1x 256 MB | Pay for idle; you run + patch the server |
| **Railway** (own WS server) | $5 trial credit, no card | Hobby **$5/mo** incl. $5 usage | ~$0.014/GB-RAM-hr, ~$0.028/vCPU-hr; always-on RAM billed even when idle |
| **Neon** (serverless Postgres) | 100 CU-hr/mo, 0.5 GB, scale-to-zero | Launch usage-based, **no monthly floor** | $0.106/CU-hr, $0.35/GB-mo; idle DB ≈ free beyond storage |
| **Upstash Redis** (presence/matchmaking) | 256 MB, 500k cmд/mo | Pay-go $0.20/100k cmd, no floor | Scales to zero; optional, for presence/leaderboards |
| **Clerk** (auth, if not using Supabase/Firebase auth) | **50k MRU free** (raised Feb 2026) | Pro $25/mo, then $0.02/MRU | MRU excludes never-returners ⇒ cheaper than MAU implies |

### Projected monthly cost by scale

Estimates use the workload above (~50 billable DO requests/game after the 20:1
WS ratio; hibernation keeps duration charges near zero; outbound broadcast is free
on Cloudflare).

| Component | 100 MAU | 5k MAU | 50k MAU |
|---|---|---|---|
| **Recommended: Cloudflare stack** (Pages + DO + D1 + Clerk/Supabase auth) | **$0** (all free tier) | **~$5–15** (Workers Paid $5 + headroom; ~2.5M DO req, near/under free) | **~$40–75** (DO req overage ~$4, duration ~$8, Workers ~$5, DB Neon Launch ~$15, auth $0–25) |
| Alt A: Supabase all-in-one | $0 (free) | $25–50 (Pro; realtime-msg overage from fan-out) | $150–300+ (concurrent + realtime-message metering) |
| Alt B: Firebase all-in-one | $0 (Spark) | ~$150–250 (Firestore per-op reads/writes) | ~$1,500–2,500+ (per-op billing explodes) |
| Alt C: Fly.io / Railway (own WS server + Postgres) | ~$5–10 | ~$25–40 | ~$60–150 (multi-instance for concurrency + HA DB) |

### Recommendation — cheapest credible path at each scale

- **100 MAU (beta):** **Cloudflare Pages + Durable Objects (SQLite) + D1**, auth on
  **Clerk free** or **Supabase free**. **$0/month**, every component on a hard free
  tier. Ship on this.
- **5k MAU:** Same stack + **Workers Paid ($5/mo)** for headroom, observability and
  clean overage behavior. Auth still free (well under 50k). Persistent data stays on
  **D1**, or move to **Neon Launch** (~$10–15) if you want full Postgres.
  **~$5–15/month.**
- **50k MAU:** Same Cloudflare stack; add **Neon Launch (~$15)** for Postgres and
  budget **$0–25** for auth depending on whether Clerk MRU crosses 50k (unlikely to
  cross hard for a 4-player game with normal retention). **~$40–75/month.**

**Why Cloudflare DO wins for this specific game:** WebSocket **hibernation** means
idle rooms (most rooms, most of the time) incur no duration charge, and Cloudflare
**does not bill outbound WebSocket messages** — so the broadcast fan-out that makes
Supabase Realtime and Firebase expensive is effectively free here. One Durable Object
per game room is also the cleanest place to hold authoritative game state.

**Why not the alternatives:** Firebase's per-operation billing turns a chatty game
into a four-figure monthly bill by 50k MAU. Supabase is excellent for auth+Postgres
but its metered realtime-message model fights the broadcast pattern. Fly.io/Railway
force you to pay for always-on idle capacity and to run/patch your own WS server —
more ops and more cost for a workload that is idle most of the time.

---

## Part 3 — Cost guardrails / tripwires (team adopts these)

1. **Hard-free-tier rule for v1.** No component ships in v1 without a free tier that
   fully covers the ~100-MAU beta. Every service must have a genuine $0 path at
   launch; if it doesn't, pick a different service.
2. **Scale-to-zero / hibernate by default.** Prefer providers whose idle cost is ~$0
   (Cloudflare DO hibernation, Neon scale-to-zero, Upstash) over always-on containers.
   The workload is idle most of the time; don't pay for that idle.
3. **Never put game-state fan-out on a per-operation or per-message-metered backend.**
   Firestore reads/writes and Supabase Realtime messages are the cost cliff for a
   chatty game. Broadcast traffic must ride a provider that doesn't bill per outbound
   message (Cloudflare WS).
4. **Budget tripwires.** Alert/redesign if the model projects **> $50/mo for any single
   service at 5k MAU**, or **> $75/mo total infra at 50k MAU**. Re-run the projection
   whenever the realtime message model or DB choice changes.
5. **Build-token tripwire.** Run `ccusage` at every phase checkpoint; flag if a single
   phase's notional cost exceeds an agreed threshold (suggest **$50/phase**) or
   cumulative build spend passes the agreed cap, and record each checkpoint in the
   budget table in Part 1.

---

## Sources

- [Cloudflare Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [DO on Workers Free plan](https://developers.cloudflare.com/changelog/post/2025-04-07-durable-objects-free-tier/) · [SQLite storage billing](https://developers.cloudflare.com/changelog/post/2025-12-12-durable-objects-sqlite-storage-billing/) · [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Supabase pricing](https://supabase.com/pricing)
- [Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) · [Firebase pricing](https://firebase.google.com/pricing)
- [Fly.io pricing](https://fly.io/docs/about/pricing/)
- [Railway pricing plans](https://docs.railway.com/pricing/plans)
- [Neon pricing](https://neon.com/pricing)
- [Upstash Redis pricing](https://upstash.com/pricing/redis)
- [Clerk pricing](https://clerk.com/pricing)
- Tooling: `ccusage` (`npx ccusage@latest`) reading `~/.claude/projects/**/*.jsonl`
