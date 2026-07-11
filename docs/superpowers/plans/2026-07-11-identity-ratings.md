# Identity & Ratings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real identity and persistence for Kerala28 — Supabase JWT verification (anonymous guests + upgradeable accounts), Postgres persistence of games/event-logs/win-loss records via PostgREST, Glicko-2 ratings per rated format with team pooling and abandonment rated-loss, and real ratings feeding the matchmaker.

**Architecture:** All changes live in `packages/server`. A zero-dependency PostgREST client (`db.ts`, plain `fetch` with the service-role key) gives the Worker and GameTable DO best-effort writes to Supabase Postgres; the DO's own storage remains the in-game source of truth, and every Postgres write is `ctx.waitUntil` fire-and-forget so gameplay never blocks on the database. Identity becomes dual-path: Supabase JWTs (ES256/RS256 verified against the project's JWKS via WebCrypto) are primary; the existing HMAC dev tokens remain as the test/local fallback. The DO-facing identity contract (`x-player-id`/`x-handle` headers) is unchanged, extended with `x-is-anonymous`. Rating math (`glicko.ts`) is pure and golden-file tested.

**Tech Stack:** Supabase (Auth + Postgres, free tier), PostgREST REST API over fetch, WebCrypto (ECDSA P-256 / RSA verify), Glicko-2, existing wrangler/vitest-pool-workers toolchain. Zero new npm dependencies.

## Global Constraints

- Zero runtime dependencies beyond `@kerala28/engine` — Supabase is reached only via `fetch` (PostgREST + JWKS endpoints); no `@supabase/supabase-js`, no JWT libraries.
- Web APIs only in `packages/server/src/` (workerd runtime); TypeScript strict per `tsconfig.base.json`; `packages/engine` untouched.
- **Gameplay never blocks on Postgres:** every database write is fired via `this.ctx.waitUntil(...)` with `.catch` logging; a Supabase outage degrades persistence, never games. When `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` are unset, all db functions are skipped entirely (local/test default) — every existing test must keep passing with no Supabase config.
- **Identity contract stability:** DOs keep trusting only Worker-set headers; this plan adds `x-is-anonymous` ('1'|'0') alongside `x-player-id`/`x-handle`. Client-supplied copies of all three must never reach a DO.
- Ratings move ONLY on ranked (matchmaker-created, `rated: true`) tables; formats 3 and 6 only. Win/loss records count EVERY completed match (contexts: `ranked`, `bot`, `private`). Rated unit = a full match, never a hand. (Spec §1.3, §2.3.)
- Abandonment rule (spec §5): a player disconnected at match end (`!connected && !isBot`) takes a rated LOSS regardless of table outcome; their partner's rating is UNAFFECTED (no change); everyone's win/loss record shows the actual table result.
- Team rating update (spec §2.3): pool the two opponents into one virtual Glicko-2 opponent (mean rating, RMS rd) for each player's expected-outcome calculation; each player updates individually (their own RD naturally weights their delta).
- The `service_role` key bypasses RLS and must exist only as a Worker secret (`wrangler secret put` / `.dev.vars`); it must never appear in code, tests-committed fixtures, or client-bound payloads. RLS is enabled on every table with no public policies.
- Commit after every task. Stage specific files by name — never `git add -A`.

## Existing surface consumed (exact)

```ts
// packages/server/src/auth.ts
export interface Identity { playerId: string; handle: string; iat: number }   // Task 4 extends with isAnonymous?: boolean
export async function verifyToken(token: string, secret: string): Promise<Identity | null>
// packages/server/src/env.ts — Env interface (Task 3 adds SUPABASE_URL?, SUPABASE_SERVICE_KEY?)
// packages/server/src/table-do.ts
//   TableConfig { tableId, format: 1|3|6, rated, timings }   (Task 5 adds gameId)
//   StoredSeat { playerId: string|null, handle, connected, isBot, botControlled }  (Task 5 adds anon)
//   applyAndBroadcast(move): Promise<string|null> — the single mutation path; events include
//   { type: 'hand_scored', ... } at hand boundaries and { type: 'match_won'; team: 0|1 } at match end
//   Event log persisted under storage keys `ev:<8-digit seq>` (GameEvent[] per mutation); `seq` key holds latest
// packages/server/src/matchmaker-do.ts — QueueAttachment { playerId, handle, format, rating, since };
//   /init body players: { playerId, handle }[]  (Tasks 5/7 add isAnonymous)
// packages/server/src/worker.ts — identify(), identityHeaders(), forwardUpgrade(), rateLimit guards
// Engine: teamOf(seat) = seat % 2 (team 0 = seats 0,2); match winner arrives as event { type: 'match_won', team }
```

## File structure

```
packages/server/
  src/
    glicko.ts             — NEW: Glicko-2 core + ratedMatchUpdate (team pooling, abandonment)
    db.ts                 — NEW: PostgREST client (config-injected, throw-on-non-2xx)
    auth.ts               — MODIFY: + verifySupabaseJwt, getJwks (cached), Identity.isAnonymous
    env.ts                — MODIFY: + SUPABASE_URL?, SUPABASE_SERVICE_KEY?
    worker.ts             — MODIFY: dual-path identify(), x-is-anonymous forwarding, real queue
                            ratings, GET /api/me
    table-do.ts           — MODIFY: gameId, seat.anon, event flush at hand boundaries,
                            games/records/ratings writes at match end
    matchmaker-do.ts      — MODIFY: isAnonymous through attachment → /init players
  tests/
    glicko.test.ts        — NEW: golden values + team/abandonment cases (main vitest project)
    db.test.ts            — NEW: fetchMock unit tests for every db function (main project)
    supabase-jwt.test.ts  — NEW: self-signed ES256 JWTs (main project)
    jwt-helpers.ts        — NEW: test-only ES256 keypair + JWT signer
  tests-db/
    env.d.ts              — NEW: ProvidedEnv typing (same as tests/env.d.ts)
    table-persistence.test.ts — NEW: DO → Postgres flow via fetchMock (db project)
    rated-flow.test.ts    — NEW: end-to-end rated match → rating rpcs (db project)
  vitest.db.config.ts     — NEW: second vitest project with SUPABASE_* bindings set
  package.json            — MODIFY: test script runs both vitest projects
  wrangler.jsonc          — unchanged (secrets are not declared in config)
  .dev.vars.example       — MODIFY: + SUPABASE_URL, SUPABASE_SERVICE_KEY
  README.md               — MODIFY: identity/persistence sections
supabase/
  migrations/0001_init.sql — NEW: schema + functions + RLS
docs/
  supabase-setup.md        — NEW: user provisioning guide (manual steps)
```

Why two vitest projects: the main project runs with NO Supabase config, proving the whole server still works database-less (and keeping all 41 existing tests untouched). The `tests-db` project sets `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` miniflare bindings and intercepts every outbound Supabase call with `fetchMock` from `cloudflare:test` — DOs under test really execute their persistence paths.

---

### Task 1: Glicko-2 rating module

**Files:**
- Create: `packages/server/src/glicko.ts`
- Test: `packages/server/tests/glicko.test.ts`

**Interfaces:**
- Consumes: nothing (pure math).
- Produces (Tasks 6 uses these verbatim):

```ts
export interface Rating { rating: number; rd: number; vol: number }
export const DEFAULT_RATING: Rating;   // { rating: 1500, rd: 350, vol: 0.06 }
export interface OppResult { rating: number; rd: number; score: 0 | 0.5 | 1 }
export function glicko2Update(p: Rating, results: OppResult[]): Rating;
export interface RatedPlayer { userId: string; rating: Rating; abandoned: boolean }
/** teams[t] = the two players of team t; winner = winning team index.
 *  Returns rating:null for players whose rating must not change (partner of an abandoner). */
export function ratedMatchUpdate(
  teams: [[RatedPlayer, RatedPlayer], [RatedPlayer, RatedPlayer]],
  winner: 0 | 1,
): { userId: string; rating: Rating | null }[];
```

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/glicko.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { DEFAULT_RATING, glicko2Update, ratedMatchUpdate, type RatedPlayer } from '../src/glicko';

describe('glicko2Update', () => {
  it('reproduces the golden example from Glickman (2022), §Example calculation', () => {
    // Player r=1500 RD=200 vol=0.06 beats 1400/30, loses to 1550/100, loses to 1700/300
    const out = glicko2Update({ rating: 1500, rd: 200, vol: 0.06 }, [
      { rating: 1400, rd: 30, score: 1 },
      { rating: 1550, rd: 100, score: 0 },
      { rating: 1700, rd: 300, score: 0 },
    ]);
    expect(out.rating).toBeCloseTo(1464.06, 1);
    expect(out.rd).toBeCloseTo(151.52, 1);
    expect(out.vol).toBeCloseTo(0.05999, 4);
  });

  it('no games: rating unchanged, RD drifts up but caps at 350', () => {
    const idle = glicko2Update({ rating: 1600, rd: 100, vol: 0.06 }, []);
    expect(idle.rating).toBe(1600);
    expect(idle.rd).toBeGreaterThan(100);
    const maxed = glicko2Update(DEFAULT_RATING, []);
    expect(maxed.rd).toBeLessThanOrEqual(350);
  });

  it('winning raises rating; losing lowers it; higher RD moves further', () => {
    const opp = { rating: 1500, rd: 100, score: 1 as const };
    const confident = glicko2Update({ rating: 1500, rd: 50, vol: 0.06 }, [opp]);
    const uncertain = glicko2Update({ rating: 1500, rd: 300, vol: 0.06 }, [opp]);
    expect(confident.rating).toBeGreaterThan(1500);
    expect(uncertain.rating).toBeGreaterThan(1500);
    expect(uncertain.rating - 1500).toBeGreaterThan(confident.rating - 1500);
    const loss = glicko2Update({ rating: 1500, rd: 100, vol: 0.06 }, [{ rating: 1500, rd: 100, score: 0 }]);
    expect(loss.rating).toBeLessThan(1500);
  });
});

function player(userId: string, rating = 1500, rd = 200, abandoned = false): RatedPlayer {
  return { userId, rating: { rating, rd, vol: 0.06 }, abandoned };
}

describe('ratedMatchUpdate (team pooling + abandonment)', () => {
  it('winners gain, losers lose, all four move', () => {
    const out = ratedMatchUpdate(
      [
        [player('w1'), player('w2')],
        [player('l1'), player('l2')],
      ],
      0,
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.w1!.rating).toBeGreaterThan(1500);
    expect(byId.w2!.rating).toBeGreaterThan(1500);
    expect(byId.l1!.rating).toBeLessThan(1500);
    expect(byId.l2!.rating).toBeLessThan(1500);
  });

  it('pools opponents: beating a stronger team pays more', () => {
    const vsStrong = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('x', 1800), player('y', 1800)],
      ],
      0,
    );
    const vsWeak = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('x', 1200), player('y', 1200)],
      ],
      0,
    );
    const gainStrong = vsStrong.find((o) => o.userId === 'a')!.rating!.rating;
    const gainWeak = vsWeak.find((o) => o.userId === 'a')!.rating!.rating;
    expect(gainStrong).toBeGreaterThan(gainWeak);
  });

  it('abandoner takes a loss even when their team won; partner is untouched', () => {
    const out = ratedMatchUpdate(
      [
        [player('deserter', 1500, 200, true), player('partner')],
        [player('l1'), player('l2')],
      ],
      0, // deserter's team actually WON the table
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.deserter!.rating).toBeLessThan(1500); // rated loss regardless
    expect(byId.partner).toBeNull(); // partner's rating unaffected
    expect(byId.l1!.rating).toBeLessThan(1500); // losers still lose normally
    expect(byId.l2!.rating).toBeLessThan(1500);
  });

  it('abandoner on the losing team: loss for them, partner untouched, winners win normally', () => {
    const out = ratedMatchUpdate(
      [
        [player('w1'), player('w2')],
        [player('deserter', 1500, 200, true), player('partner')],
      ],
      0,
    );
    const byId = Object.fromEntries(out.map((o) => [o.userId, o.rating]));
    expect(byId.w1!.rating).toBeGreaterThan(1500);
    expect(byId.deserter!.rating).toBeLessThan(1500);
    expect(byId.partner).toBeNull();
  });

  it('returns exactly four entries with all userIds', () => {
    const out = ratedMatchUpdate(
      [
        [player('a'), player('b')],
        [player('c'), player('d')],
      ],
      1,
    );
    expect(out.map((o) => o.userId).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/glicko.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `glicko.ts`**

`packages/server/src/glicko.ts`:

```ts
/** Glicko-2 (Glickman 2022, http://www.glicko.net/glicko/glicko2.pdf), tau = 0.5.
 *  Pure math — no I/O, no Date. All ratings on the public 1500 scale. */

export interface Rating {
  rating: number;
  rd: number;
  vol: number;
}

export const DEFAULT_RATING: Rating = { rating: 1500, rd: 350, vol: 0.06 };

export interface OppResult {
  rating: number;
  rd: number;
  score: 0 | 0.5 | 1;
}

const TAU = 0.5;
const SCALE = 173.7178;
const EPS = 0.000001;
const MAX_RD = 350;

export function glicko2Update(p: Rating, results: OppResult[]): Rating {
  const mu = (p.rating - 1500) / SCALE;
  const phi = p.rd / SCALE;

  if (results.length === 0) {
    // Step 6 only: uncertainty grows with inactivity, capped at the default RD.
    const phiStar = Math.sqrt(phi * phi + p.vol * p.vol);
    return { rating: p.rating, rd: Math.min(phiStar * SCALE, MAX_RD), vol: p.vol };
  }

  const g: number[] = [];
  const e: number[] = [];
  for (const r of results) {
    const phiJ = r.rd / SCALE;
    const muJ = (r.rating - 1500) / SCALE;
    const gj = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
    g.push(gj);
    e.push(1 / (1 + Math.exp(-gj * (mu - muJ))));
  }

  let vInv = 0;
  for (let i = 0; i < results.length; i++) vInv += g[i]! * g[i]! * e[i]! * (1 - e[i]!);
  const v = 1 / vInv;

  let deltaSum = 0;
  for (let i = 0; i < results.length; i++) deltaSum += g[i]! * (results[i]!.score - e[i]!);
  const delta = v * deltaSum;

  // Step 5: new volatility via the Illinois variant of regula falsi.
  const a = Math.log(p.vol * p.vol);
  const f = (x: number): number =>
    (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) /
      (2 * Math.pow(phi * phi + v + Math.exp(x), 2)) -
    (x - a) / (TAU * TAU);

  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPS) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }
  const volPrime = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + volPrime * volPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + vInv);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  return { rating: 1500 + SCALE * muPrime, rd: phiPrime * SCALE, vol: volPrime };
}

export interface RatedPlayer {
  userId: string;
  rating: Rating;
  abandoned: boolean;
}

/** Team adaptation per spec §2.3: each player plays ONE Glicko-2 game against a
 *  virtual opponent pooling the opposing pair (mean rating, RMS rd). Each player's
 *  own RD naturally weights how far their rating moves.
 *  Abandonment per spec §5: an abandoner is scored 0 regardless of the table
 *  outcome; their partner's rating does not change at all (rating: null). */
export function ratedMatchUpdate(
  teams: [[RatedPlayer, RatedPlayer], [RatedPlayer, RatedPlayer]],
  winner: 0 | 1,
): { userId: string; rating: Rating | null }[] {
  const pooled = (t: [RatedPlayer, RatedPlayer]) => ({
    rating: (t[0].rating.rating + t[1].rating.rating) / 2,
    rd: Math.sqrt((t[0].rating.rd * t[0].rating.rd + t[1].rating.rd * t[1].rating.rd) / 2),
  });

  const out: { userId: string; rating: Rating | null }[] = [];
  for (const t of [0, 1] as const) {
    const opp = pooled(teams[1 - t] as [RatedPlayer, RatedPlayer]);
    for (const i of [0, 1] as const) {
      const me = teams[t][i];
      const partner = teams[t][1 - i]!;
      if (partner.abandoned && !me.abandoned) {
        out.push({ userId: me.userId, rating: null });
        continue;
      }
      const score: 0 | 1 = me.abandoned ? 0 : t === winner ? 1 : 0;
      out.push({ userId: me.userId, rating: glicko2Update(me.rating, [{ rating: opp.rating, rd: opp.rd, score }]) });
    }
  }
  return out;
}
```

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test -- tests/glicko.test.ts` — all passing.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/glicko.ts packages/server/tests/glicko.test.ts
git commit -m "feat(server): glicko-2 with team pooling and abandonment rated-loss"
```

---

### Task 2: Postgres schema migration + provisioning guide

**Files:**
- Create: `supabase/migrations/0001_init.sql`
- Create: `docs/supabase-setup.md`

**Interfaces:**
- Consumes: nothing.
- Produces: tables `users`, `ratings`, `records`, `games`, `game_events`; functions `record_result(p_user uuid, p_handle text, p_anon boolean, p_context text, p_won boolean)` and `apply_rating_update(p_user uuid, p_format smallint, p_rating real, p_rd real, p_vol real, p_games_inc int)` — Task 3's db.ts calls these via PostgREST rpc; column names below are the exact JSON keys db.ts sends.

There is no runtime test for SQL in this repo (no local Postgres). Verification = careful cross-check of every column name/type against Task 3's payloads (the reviewer gates this) + the live checklist in `docs/supabase-setup.md` (user-executed later).

- [ ] **Step 1: Write the migration**

`supabase/migrations/0001_init.sql`:

```sql
-- Kerala28 schema v1 (Plan 3). Idempotent-ish: guarded creates where cheap.
-- Applied via the Supabase SQL editor (docs/supabase-setup.md) or `supabase db push`.

create table if not exists users (
  id uuid primary key,
  handle text not null,
  is_anonymous boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists ratings (
  user_id uuid not null references users(id),
  format smallint not null check (format in (3, 6)),
  rating real not null default 1500,
  rd real not null default 350,
  vol real not null default 0.06,
  games integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, format)
);

create table if not exists records (
  user_id uuid not null references users(id),
  context text not null check (context in ('ranked', 'casual', 'private', 'bot')),
  wins integer not null default 0,
  losses integer not null default 0,
  primary key (user_id, context)
);

create table if not exists games (
  id uuid primary key,
  table_id text not null,
  format smallint not null check (format in (1, 3, 6)),
  rated boolean not null,
  seats jsonb not null,           -- [{seat, playerId|null, handle, isBot}]
  winner_team smallint check (winner_team is null or winner_team in (0, 1)),  -- null until finished; 0|1
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

-- Deliberately NO foreign key to games: event batches are flushed fire-and-forget
-- from the game DO and may race the games insert; the log must never be rejected
-- on ordering grounds. game_id is trustworthy (server-generated uuid).
create table if not exists game_events (
  game_id uuid not null,
  seq integer not null,
  events jsonb not null,
  primary key (game_id, seq)
);

-- Upsert user + increment win/loss counters in one call (PostgREST rpc).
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

-- Upsert a player's rating for a format (PostgREST rpc).
create or replace function apply_rating_update(
  p_user uuid, p_format smallint, p_rating real, p_rd real, p_vol real, p_games_inc integer
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, handle, is_anonymous)
  values (p_user, 'unknown', true)
  on conflict (id) do nothing;

  insert into public.ratings (user_id, format, rating, rd, vol, games)
  values (p_user, p_format, p_rating, p_rd, p_vol, p_games_inc)
  on conflict (user_id, format) do update set
    rating = excluded.rating,
    rd = excluded.rd,
    vol = excluded.vol,
    games = ratings.games + p_games_inc,
    updated_at = now();
end $$;

-- RLS on everything; NO public policies. The Worker uses the service_role key
-- (bypasses RLS); anon/authenticated clients can read nothing until Plan 4/5
-- deliberately adds read policies for profiles/leaderboards.
alter table users enable row level security;
alter table ratings enable row level security;
alter table records enable row level security;
alter table games enable row level security;
alter table game_events enable row level security;

-- Locked down by default; rpc functions are security definer and therefore
-- still work for the service key. Postgres auto-grants EXECUTE to PUBLIC on
-- new functions and privilege checks OR across grants, so PUBLIC must be
-- revoked too — otherwise anon/authenticated could still call the write rpcs
-- via PostgREST despite the role-specific revokes.
revoke execute on function record_result(uuid, text, boolean, text, boolean) from public, anon, authenticated;
revoke execute on function apply_rating_update(uuid, smallint, real, real, real, integer) from public, anon, authenticated;

-- Explicit grants for the Worker's role (removes reliance on Supabase's
-- default bootstrap grants).
grant execute on function record_result(uuid, text, boolean, text, boolean) to service_role;
grant execute on function apply_rating_update(uuid, smallint, real, real, real, integer) to service_role;
```

- [ ] **Step 2: Write the provisioning guide**

`docs/supabase-setup.md`:

```markdown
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
```

- [ ] **Step 3: Cross-check and commit**

Cross-check every column/function name against Task 3's db.ts payloads (they were written together — the reviewer re-verifies).

```bash
git add supabase/migrations/0001_init.sql docs/supabase-setup.md
git commit -m "feat(db): supabase schema, rpc functions, and provisioning guide"
```

---

### Task 3: PostgREST client (`db.ts`)

**Files:**
- Create: `packages/server/src/db.ts`
- Modify: `packages/server/src/env.ts`
- Modify: `packages/server/.dev.vars.example`
- Test: `packages/server/tests/db.test.ts`

**Interfaces:**
- Consumes: `Rating` from `./glicko`; schema/rpc names from Task 2.
- Produces (Tasks 5–7 use these verbatim):

```ts
export interface DbConfig { url: string; serviceKey: string }
export function dbConfig(env: { SUPABASE_URL?: string; SUPABASE_SERVICE_KEY?: string }): DbConfig | null;
export interface GameRow { id: string; tableId: string; format: 1 | 3 | 6; rated: boolean;
  seats: { seat: number; playerId: string | null; handle: string; isBot: boolean }[] }
export async function insertGame(cfg: DbConfig, g: GameRow): Promise<void>;
export async function finishGame(cfg: DbConfig, gameId: string, winnerTeam: 0 | 1): Promise<void>;
export async function insertGameEvents(cfg: DbConfig, gameId: string, rows: { seq: number; events: unknown }[]): Promise<void>;
export async function recordResult(cfg: DbConfig, r: { userId: string; handle: string;
  isAnonymous: boolean; context: 'ranked' | 'casual' | 'private' | 'bot'; won: boolean }): Promise<void>;
export async function getRating(cfg: DbConfig, userId: string, format: 3 | 6): Promise<Rating | null>;
export async function applyRatingUpdate(cfg: DbConfig, userId: string, format: 3 | 6, r: Rating): Promise<void>;
export async function getProfile(cfg: DbConfig, userId: string): Promise<{
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[] }>;
```

All functions throw on non-2xx (callers decide whether to `waitUntil(...).catch(...)`). `dbConfig` returns null when either env var is missing — the universal "Supabase not configured" signal.

- [ ] **Step 1: Extend Env and .dev.vars.example**

In `packages/server/src/env.ts`, add to the `Env` interface (after `DEV_AUTH_SECRET`):

```ts
  /** Supabase project URL + service_role key. Both optional: when absent the
   *  server runs database-less (all persistence no-ops). Set via wrangler
   *  secrets in deployment, .dev.vars locally. */
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_KEY?: string;
```

Append to `packages/server/.dev.vars.example`:

```
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_KEY=service-role-key-from-dashboard
```

- [ ] **Step 2: Write the failing tests**

`packages/server/tests/db.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { fetchMock } from 'cloudflare:test';
import {
  applyRatingUpdate,
  dbConfig,
  finishGame,
  getProfile,
  getRating,
  insertGame,
  insertGameEvents,
  recordResult,
} from '../src/db';

const CFG = { url: 'https://test-project.supabase.co', serviceKey: 'sk-test' };
const origin = 'https://test-project.supabase.co';

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});
afterEach(() => fetchMock.assertNoPendingInterceptors());
afterAll(() => fetchMock.deactivate());

describe('dbConfig', () => {
  it('returns null unless both vars are set', () => {
    expect(dbConfig({})).toBeNull();
    expect(dbConfig({ SUPABASE_URL: 'https://x.co' })).toBeNull();
    expect(dbConfig({ SUPABASE_URL: 'https://x.co', SUPABASE_SERVICE_KEY: 'k' })).toEqual({
      url: 'https://x.co',
      serviceKey: 'k',
    });
  });
});

describe('PostgREST calls', () => {
  it('insertGame POSTs the games row with service headers and snake_case columns', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/games',
        headers: (h) => h['apikey'] === 'sk-test' && h['authorization'] === 'Bearer sk-test',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(201, '', {});
    await insertGame(CFG, {
      id: 'g-1',
      tableId: 'ABC234',
      format: 3,
      rated: true,
      seats: [{ seat: 0, playerId: 'p1', handle: 'H', isBot: false }],
    });
    // interceptor consumed (afterEach asserts none pending) + column names exact
    expect(JSON.parse(body)).toMatchObject({ id: 'g-1', table_id: 'ABC234', format: 3, rated: true });
  });

  it('finishGame PATCHes winner_team and ended_at', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'PATCH', path: '/rest/v1/games?id=eq.g-1' })
      .reply(204, '');
    await finishGame(CFG, 'g-1', 1);
  });

  it('insertGameEvents POSTs batch rows', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/game_events',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(201, '');
    await insertGameEvents(CFG, 'g-1', [
      { seq: 1, events: [{ type: 'hand_started' }] },
      { seq: 2, events: [{ type: 'bid' }] },
    ]);
    const rows = JSON.parse(body) as { game_id: string; seq: number }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ game_id: 'g-1', seq: 1 });
  });

  it('recordResult calls the rpc with exact arg names', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/rpc/record_result',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(204, '');
    await recordResult(CFG, { userId: 'u1', handle: 'H', isAnonymous: true, context: 'ranked', won: true });
    expect(JSON.parse(body)).toEqual({ p_user: 'u1', p_handle: 'H', p_anon: true, p_context: 'ranked', p_won: true });
  });

  it('getRating parses a row and returns null for missing players', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ rating: 1622.5, rd: 92.1, vol: 0.059 }]), {
        headers: { 'content-type': 'application/json' },
      });
    expect(await getRating(CFG, 'u1', 3)).toEqual({ rating: 1622.5, rd: 92.1, vol: 0.059 });

    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u2.*/ })
      .reply(200, '[]', { headers: { 'content-type': 'application/json' } });
    expect(await getRating(CFG, 'u2', 3)).toBeNull();
  });

  it('applyRatingUpdate calls the rpc with games increment 1', async () => {
    let body = '';
    fetchMock
      .get(origin)
      .intercept({
        method: 'POST',
        path: '/rest/v1/rpc/apply_rating_update',
        body: (b) => {
          body = String(b);
          return true;
        },
      })
      .reply(204, '');
    await applyRatingUpdate(CFG, 'u1', 6, { rating: 1490.2, rd: 180.4, vol: 0.06 });
    expect(JSON.parse(body)).toEqual({ p_user: 'u1', p_format: 6, p_rating: 1490.2, p_rd: 180.4, p_vol: 0.06, p_games_inc: 1 });
  });

  it('getProfile fetches records and ratings in parallel', async () => {
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/records\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ context: 'bot', wins: 3, losses: 1 }]), {
        headers: { 'content-type': 'application/json' },
      });
    fetchMock
      .get(origin)
      .intercept({ method: 'GET', path: /\/rest\/v1\/ratings\?.*user_id=eq\.u1.*/ })
      .reply(200, JSON.stringify([{ format: 3, rating: 1520, rd: 210 }]), {
        headers: { 'content-type': 'application/json' },
      });
    const profile = await getProfile(CFG, 'u1');
    expect(profile.records).toEqual([{ context: 'bot', wins: 3, losses: 1 }]);
    expect(profile.ratings).toEqual([{ format: 3, rating: 1520, rd: 210 }]);
  });

  it('throws on non-2xx', async () => {
    fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games' }).reply(500, 'boom');
    await expect(
      insertGame(CFG, { id: 'g', tableId: 'T', format: 1, rated: false, seats: [] }),
    ).rejects.toThrow(/games.*500/);
  });
});
```

Note on the `insertGame` header check: undici MockAgent header matchers receive lowercase keys. If the `headers` matcher option misbehaves in the installed version, assert headers via a `body`/interceptor callback instead — do not drop the assertion that both `apikey` and `authorization: Bearer` carry the service key.

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/db.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement `db.ts`**

`packages/server/src/db.ts`:

```ts
import type { Rating } from './glicko';

/** Minimal PostgREST client. Zero dependencies: Supabase is just HTTP.
 *  Every function throws on non-2xx; callers own the fire-and-forget policy. */

export interface DbConfig {
  url: string;
  serviceKey: string;
}

export function dbConfig(env: { SUPABASE_URL?: string; SUPABASE_SERVICE_KEY?: string }): DbConfig | null {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return null;
  return { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY };
}

async function rest(cfg: DbConfig, method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: cfg.serviceKey,
      authorization: `Bearer ${cfg.serviceKey}`,
      'content-type': 'application/json',
      prefer: 'return=minimal',
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`postgrest ${path} -> ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res;
}

async function restJson<T>(cfg: DbConfig, path: string): Promise<T> {
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    headers: { apikey: cfg.serviceKey, authorization: `Bearer ${cfg.serviceKey}` },
  });
  if (!res.ok) {
    throw new Error(`postgrest ${path} -> ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json<T>();
}

export interface GameRow {
  id: string;
  tableId: string;
  format: 1 | 3 | 6;
  rated: boolean;
  seats: { seat: number; playerId: string | null; handle: string; isBot: boolean }[];
}

export async function insertGame(cfg: DbConfig, g: GameRow): Promise<void> {
  await rest(cfg, 'POST', 'games', {
    id: g.id,
    table_id: g.tableId,
    format: g.format,
    rated: g.rated,
    seats: g.seats,
  });
}

export async function finishGame(cfg: DbConfig, gameId: string, winnerTeam: 0 | 1): Promise<void> {
  await rest(cfg, 'PATCH', `games?id=eq.${gameId}`, {
    winner_team: winnerTeam,
    ended_at: new Date().toISOString(),
  });
}

export async function insertGameEvents(
  cfg: DbConfig,
  gameId: string,
  rows: { seq: number; events: unknown }[],
): Promise<void> {
  if (rows.length === 0) return;
  await rest(
    cfg,
    'POST',
    'game_events',
    rows.map((r) => ({ game_id: gameId, seq: r.seq, events: r.events })),
  );
}

export async function recordResult(
  cfg: DbConfig,
  r: { userId: string; handle: string; isAnonymous: boolean; context: 'ranked' | 'casual' | 'private' | 'bot'; won: boolean },
): Promise<void> {
  await rest(cfg, 'POST', 'rpc/record_result', {
    p_user: r.userId,
    p_handle: r.handle,
    p_anon: r.isAnonymous,
    p_context: r.context,
    p_won: r.won,
  });
}

export async function getRating(cfg: DbConfig, userId: string, format: 3 | 6): Promise<Rating | null> {
  const rows = await restJson<{ rating: number; rd: number; vol: number }[]>(
    cfg,
    `ratings?user_id=eq.${userId}&format=eq.${format}&select=rating,rd,vol`,
  );
  const row = rows[0];
  return row ? { rating: row.rating, rd: row.rd, vol: row.vol } : null;
}

export async function applyRatingUpdate(cfg: DbConfig, userId: string, format: 3 | 6, r: Rating): Promise<void> {
  await rest(cfg, 'POST', 'rpc/apply_rating_update', {
    p_user: userId,
    p_format: format,
    p_rating: r.rating,
    p_rd: r.rd,
    p_vol: r.vol,
    p_games_inc: 1,
  });
}

export async function getProfile(
  cfg: DbConfig,
  userId: string,
): Promise<{
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[];
}> {
  const [records, ratings] = await Promise.all([
    restJson<{ context: string; wins: number; losses: number }[]>(
      cfg,
      `records?user_id=eq.${userId}&select=context,wins,losses`,
    ),
    restJson<{ format: number; rating: number; rd: number }[]>(
      cfg,
      `ratings?user_id=eq.${userId}&select=format,rating,rd`,
    ),
  ]);
  return { records, ratings };
}
```

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing (existing 41 + glicko + db).
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/db.ts packages/server/src/env.ts packages/server/.dev.vars.example packages/server/tests/db.test.ts
git commit -m "feat(server): zero-dependency postgrest client with config-gated no-op mode"
```

---

### Task 4: Supabase JWT verification + dual-path identity

**Files:**
- Modify: `packages/server/src/auth.ts`
- Modify: `packages/server/src/worker.ts`
- Create: `packages/server/tests/jwt-helpers.ts`
- Test: `packages/server/tests/supabase-jwt.test.ts`

**Interfaces:**
- Consumes: existing `Identity`, `verifyToken`, b64url helpers in auth.ts.
- Produces:

```ts
// auth.ts additions
export interface Identity { playerId: string; handle: string; iat: number; isAnonymous?: boolean }  // extended
export type Jwk = JsonWebKey & { kid?: string; alg?: string };
export async function verifySupabaseJwt(token: string, keys: Jwk[]): Promise<Identity | null>;
export async function getJwks(env: { SUPABASE_URL?: string }): Promise<Jwk[]>;  // module-cached, 10 min TTL
// worker.ts: identify() dual-path — 2-dot tokens => Supabase JWT via getJwks;
// 1-dot tokens => dev HMAC token (unchanged). identityHeaders()/forwardUpgrade()
// additionally set x-is-anonymous: '1'|'0' (Tasks 5/7 consume).
// tests/jwt-helpers.ts (test-only)
export async function makeKeys(kid?: string): Promise<{ privateKey: CryptoKey; jwk: Jwk }>;
export async function signJwt(privateKey: CryptoKey, kid: string, claims: Record<string, unknown>): Promise<string>;
```

- [ ] **Step 1: Write the test helper**

`packages/server/tests/jwt-helpers.ts`:

```ts
/** Test-only ES256 JWT factory — simulates Supabase's asymmetric signing keys. */
import type { Jwk } from '../src/auth';

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function makeKeys(kid = 'test-key-1'): Promise<{ privateKey: CryptoKey; jwk: Jwk }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as Jwk;
  jwk.kid = kid;
  jwk.alg = 'ES256';
  return { privateKey: pair.privateKey, jwk };
}

export async function signJwt(privateKey: CryptoKey, kid: string, claims: Record<string, unknown>): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid })));
  const payload = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    enc.encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(sig)}`;
}
```

- [ ] **Step 2: Write the failing tests**

`packages/server/tests/supabase-jwt.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { verifySupabaseJwt } from '../src/auth';
import { makeKeys, signJwt } from './jwt-helpers';

const NOW = () => Math.floor(Date.now() / 1000);

describe('verifySupabaseJwt', () => {
  it('accepts a valid ES256 token and maps claims to Identity', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', {
      sub: '4f5e6d7c-0000-0000-0000-000000000001',
      exp: NOW() + 3600,
      iat: NOW(),
      is_anonymous: true,
      user_metadata: {},
    });
    const id = await verifySupabaseJwt(token, [jwk]);
    expect(id?.playerId).toBe('4f5e6d7c-0000-0000-0000-000000000001');
    expect(id?.isAnonymous).toBe(true);
    expect(id?.handle).toMatch(/^Guest-/);
  });

  it('uses user_metadata.handle when present and is_anonymous false', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', {
      sub: 'u-2',
      exp: NOW() + 3600,
      is_anonymous: false,
      user_metadata: { handle: 'Ajish' },
    });
    const id = await verifySupabaseJwt(token, [jwk]);
    expect(id?.handle).toBe('Ajish');
    expect(id?.isAnonymous).toBe(false);
  });

  it('rejects expired tokens', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', { sub: 'u', exp: NOW() - 10 });
    expect(await verifySupabaseJwt(token, [jwk])).toBeNull();
  });

  it('rejects a token signed by a different key', async () => {
    const good = await makeKeys('k1');
    const evil = await makeKeys('k1'); // same kid, different key material
    const token = await signJwt(evil.privateKey, 'k1', { sub: 'u', exp: NOW() + 3600 });
    expect(await verifySupabaseJwt(token, [good.jwk])).toBeNull();
  });

  it('rejects alg=none and HS256 headers outright', async () => {
    const { jwk } = await makeKeys();
    const enc = (o: object) =>
      btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const none = `${enc({ alg: 'none' })}.${enc({ sub: 'u', exp: NOW() + 3600 })}.`;
    expect(await verifySupabaseJwt(none, [jwk])).toBeNull();
    const hs = `${enc({ alg: 'HS256', kid: 'test-key-1' })}.${enc({ sub: 'u', exp: NOW() + 3600 })}.AAAA`;
    expect(await verifySupabaseJwt(hs, [jwk])).toBeNull();
  });

  it('rejects garbage and missing claims', async () => {
    const { privateKey, jwk } = await makeKeys();
    expect(await verifySupabaseJwt('a.b.c', [jwk])).toBeNull();
    expect(await verifySupabaseJwt('', [jwk])).toBeNull();
    const noSub = await signJwt(privateKey, 'test-key-1', { exp: NOW() + 3600 });
    expect(await verifySupabaseJwt(noSub, [jwk])).toBeNull();
  });
});

describe('identify() dual path (worker level, no Supabase configured)', () => {
  it('a 2-dot token 401s when SUPABASE_URL is unset; dev tokens still work', async () => {
    const { privateKey } = await makeKeys();
    const jwt = await signJwt(privateKey, 'k', { sub: 'u', exp: NOW() + 3600 });
    const res = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ format: 1 }),
    });
    expect(res.status).toBe(401);
    // dev token path unchanged (guest -> create table works) — covered by integration.test.ts,
    // but assert the guest endpoint still mints usable identities:
    const g = await (await SELF.fetch('https://example.com/api/guest', { method: 'POST' })).json<{ token: string }>();
    const ok = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ format: 1 }),
    });
    expect(ok.status).toBe(200);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/supabase-jwt.test.ts`
Expected: FAIL — `verifySupabaseJwt` not exported.

- [ ] **Step 4: Implement in `auth.ts`**

In `packages/server/src/auth.ts`: add `isAnonymous?: boolean` to the `Identity` interface, export the `Jwk` type, and append:

```ts
export type Jwk = JsonWebKey & { kid?: string; alg?: string };

interface SupabaseClaims {
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  is_anonymous?: unknown;
  user_metadata?: { handle?: unknown };
}

function importParams(alg: string): { imp: RsaHashedImportParams | EcKeyImportParams; ver: AlgorithmIdentifier | EcdsaParams } | null {
  if (alg === 'ES256') {
    return { imp: { name: 'ECDSA', namedCurve: 'P-256' }, ver: { name: 'ECDSA', hash: 'SHA-256' } };
  }
  if (alg === 'RS256') {
    return { imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, ver: { name: 'RSASSA-PKCS1-v1_5' } };
  }
  return null;
}

/** Verify a Supabase-issued JWT (asymmetric keys: ES256 or RS256 only — HS256
 *  and none are rejected). Pure given the key set; getJwks() supplies it. */
export async function verifySupabaseJwt(token: string, keys: Jwk[]): Promise<Identity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h = '', p = '', s = ''] = parts;
  const headerRaw = b64urlDecode(h);
  const sig = b64urlDecode(s);
  const payloadRaw = b64urlDecode(p);
  if (!headerRaw || !sig || !payloadRaw) return null;
  let header: { alg?: unknown; kid?: unknown };
  let claims: SupabaseClaims;
  try {
    header = JSON.parse(new TextDecoder().decode(headerRaw));
    claims = JSON.parse(new TextDecoder().decode(payloadRaw));
  } catch {
    return null;
  }
  if (typeof header.alg !== 'string') return null;
  const params = importParams(header.alg);
  if (!params) return null; // rejects none/HS256/everything unexpected
  const key = keys.find((k) => k.kid !== undefined && k.kid === header.kid) ?? (keys.length === 1 ? keys[0] : undefined);
  if (!key) return null;
  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey('jwk', key, params.imp, false, ['verify']);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify(params.ver, cryptoKey, sig, enc.encode(`${h}.${p}`));
  if (!ok) return null;
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) return null;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return null;
  const handleClaim = claims.user_metadata?.handle;
  const handle =
    typeof handleClaim === 'string' && handleClaim.length > 0
      ? handleClaim
      : `Guest-${claims.sub.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
  return {
    playerId: claims.sub,
    handle,
    iat: typeof claims.iat === 'number' ? claims.iat * 1000 : 0,
    isAnonymous: claims.is_anonymous !== false,
  };
}

let jwksCache: { url: string; keys: Jwk[]; expires: number } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

/** Fetch (and cache per-isolate) the Supabase project's JWKS. Returns [] when
 *  Supabase is not configured or the endpoint is unreachable (verification
 *  will then fail closed with null). */
export async function getJwks(env: { SUPABASE_URL?: string }): Promise<Jwk[]> {
  if (!env.SUPABASE_URL) return [];
  const url = `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
  if (jwksCache && jwksCache.url === url && jwksCache.expires > Date.now()) return jwksCache.keys;
  try {
    const res = await fetch(url);
    if (!res.ok) return jwksCache?.url === url ? jwksCache.keys : [];
    const body = await res.json<{ keys?: Jwk[] }>();
    const keys = Array.isArray(body.keys) ? body.keys : [];
    jwksCache = { url, keys, expires: Date.now() + JWKS_TTL_MS };
    return keys;
  } catch {
    return jwksCache?.url === url ? jwksCache.keys : [];
  }
}
```

Note: `b64urlDecode` and `enc` already exist at module scope in auth.ts — reuse them (no export needed).

- [ ] **Step 5: Wire the worker**

In `packages/server/src/worker.ts`:

1. Extend the auth import: `import { getJwks, guestHandle, mintToken, verifySupabaseJwt, verifyToken, type Identity } from './auth';`
2. Replace `identify()` with the dual-path version:

```ts
async function identify(req: Request, env: Env): Promise<Identity | null> {
  const bearer = req.headers.get('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : new URL(req.url).searchParams.get('token');
  if (!token) return null;
  const dots = token.split('.').length - 1;
  if (dots === 2) return verifySupabaseJwt(token, await getJwks(env)); // Supabase JWT
  if (dots === 1) return verifyToken(token, env.DEV_AUTH_SECRET); // dev/test token
  return null;
}
```

3. Both trusted-header builders additionally carry anonymity (Tasks 5/7 consume it):

```ts
function forwardUpgrade(req: Request, url: string, id: Identity): Request {
  const fwd = new Request(url, req);
  fwd.headers.set('x-player-id', id.playerId);
  fwd.headers.set('x-handle', id.handle);
  fwd.headers.set('x-is-anonymous', id.isAnonymous === false ? '0' : '1');
  return fwd;
}

function identityHeaders(id: Identity): Headers {
  const h = new Headers();
  h.set('x-player-id', id.playerId);
  h.set('x-handle', id.handle);
  h.set('x-is-anonymous', id.isAnonymous === false ? '0' : '1');
  return h;
}
```

4. In the `/api/guest` route, mint with explicit anonymity: `const identity: Identity = { playerId: crypto.randomUUID(), handle: guestHandle(), iat: Date.now(), isAnonymous: true };`

- [ ] **Step 6: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing (the full existing suite must be untouched by the identify() change).
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/auth.ts packages/server/src/worker.ts packages/server/tests/jwt-helpers.ts packages/server/tests/supabase-jwt.test.ts
git commit -m "feat(server): supabase jwt verification with dev-token fallback"
```

---

### Task 5: GameTable persistence — games row, event flush, records

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Modify: `packages/server/src/matchmaker-do.ts`
- Create: `packages/server/vitest.db.config.ts`
- Create: `packages/server/tests-db/env.d.ts`
- Modify: `packages/server/package.json`
- Test: `packages/server/tests-db/table-persistence.test.ts`

**Interfaces:**
- Consumes: `dbConfig`, `insertGame`, `finishGame`, `insertGameEvents`, `recordResult`, `DbConfig` from `./db`; `x-is-anonymous` header from Task 4.
- Produces:
  - `StoredSeat` gains `anon: boolean` (bots: `false`, irrelevant — they're never recorded). `handleJoin` reads `x-is-anonymous`; `/init` `players[]` accepts optional `isAnonymous?: boolean` (defaults true) — the Matchmaker passes it through from its queue attachment (attachment gains `isAnonymous: boolean` from the `/queue` request header).
  - `TableConfig` gains `gameId?: string` (set at `startGame`, persisted with config).
  - `maybePersistBoundary(events)` — called at the end of `applyAndBroadcast` (the single mutation path): on any `hand_scored`/`match_won` event, `ctx.waitUntil` an event-log flush; on `match_won`, additionally `ctx.waitUntil(finalizeMatch(...))`.
  - Flush bookkeeping: storage key `flushedSeq` (number, default 0, loaded in the constructor). A failed flush leaves `flushedSeq` untouched, so the next boundary re-flushes the missed range — retries are free.
  - `finalizeMatch` (Task 5 scope): `finishGame` + one `recordResult` per human seat with `context = rated ? 'ranked' : seats.some(isBot) ? 'bot' : 'private'`, `won = seat % 2 === winnerTeam`. Abandoned players still record the actual table result (spec §5). Task 6 extends this with ratings.
  - Second vitest project: `pnpm -F @kerala28/server test` runs the main project then the db project.

- [ ] **Step 1: Create the db test project config**

`packages/server/vitest.db.config.ts`:

```ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

/** Second test project: SUPABASE_* set so DO persistence paths actually run;
 *  all outbound Supabase traffic is intercepted with fetchMock. The main
 *  project keeps SUPABASE_* unset to prove database-less operation. */
export default defineWorkersConfig({
  test: {
    include: ['tests-db/**/*.test.ts'],
    poolOptions: {
      workers: {
        isolatedStorage: false, // same upstream workaround as vitest.config.ts (workers-sdk#11031)
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            DEV_AUTH_SECRET: 'test-secret',
            SUPABASE_URL: 'https://test-project.supabase.co',
            SUPABASE_SERVICE_KEY: 'sk-test',
          },
        },
      },
    },
  },
});
```

Check `packages/server/vitest.config.ts` for the exact `isolatedStorage`/bindings shape already in use and mirror it (plus the two SUPABASE bindings; the `MM_WINDOW_*` bindings are also needed if any tests-db test queues players — copy them too).

`packages/server/tests-db/env.d.ts` — same content as `tests/env.d.ts`:

```ts
import type { Env } from '../src/env';

declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {}
}
```

`packages/server/package.json` — replace the `test` script:

```json
    "test": "vitest run && vitest run -c vitest.db.config.ts",
```

- [ ] **Step 2: Write the failing tests**

`packages/server/tests-db/table-persistence.test.ts`:

```ts
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env, fetchMock } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';

// Collected outbound Supabase writes. NOTE: interceptors here use .persist()
// (DO writes are fire-and-forget; counts vary with hand count), so do NOT call
// fetchMock.assertNoPendingInterceptors() in this project — assert on the
// collected arrays with vi.waitFor instead.
const gameInserts: string[] = [];
const gamePatches: string[] = [];
const eventBatches: { game_id: string; seq: number }[] = [];
const recordCalls: Record<string, unknown>[] = [];

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock
    .get(origin)
    .intercept({ method: 'POST', path: '/rest/v1/games', body: (b) => (gameInserts.push(String(b)), true) })
    .reply(201, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'PATCH', path: /\/rest\/v1\/games\?id=eq\..*/, body: (b) => (gamePatches.push(String(b)), true) })
    .reply(204, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/game_events',
      body: (b) => (eventBatches.push(...(JSON.parse(String(b)) as { game_id: string; seq: number }[])), true),
    })
    .reply(201, '')
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/rpc/record_result',
      body: (b) => (recordCalls.push(JSON.parse(String(b)) as Record<string, unknown>), true),
    })
    .reply(204, '')
    .persist();
});

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

describe('GameTable -> Postgres persistence', () => {
  it('bot match: games row inserted, events flushed, finished, records written for the human only', async () => {
    const stub = stubFor('per-a');
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({ tableId: 'per-a', format: 1, rated: false }),
    });
    await stub.fetch('https://do/join', {
      method: 'POST',
      headers: { 'x-player-id': '11111111-1111-1111-1111-111111111111', 'x-handle': 'Ajish', 'x-is-anonymous': '0' },
    });
    const c = await WsClient.doSocket(stub, '11111111-1111-1111-1111-111111111111');
    const done = new Promise<void>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('match did not complete')), 20_000);
      c.on((m: ServerMsg) => {
        if (m.type !== 'events' && m.type !== 'state') return;
        if (m.view.winner !== null) {
          clearTimeout(guard);
          resolve();
          return;
        }
        if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      });
    });
    await stub.fetch('https://do/fill-bots', {
      method: 'POST',
      headers: { 'x-player-id': '11111111-1111-1111-1111-111111111111' },
    });
    await done;
    c.close();

    await vi.waitFor(() => expect(gameInserts.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    const game = JSON.parse(gameInserts[0]!) as { id: string; table_id: string; rated: boolean; seats: unknown[] };
    expect(game.table_id).toBe('per-a');
    expect(game.rated).toBe(false);
    expect(game.seats).toHaveLength(4);

    await vi.waitFor(() => expect(gamePatches.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    expect(JSON.parse(gamePatches[0]!)).toHaveProperty('winner_team');

    await vi.waitFor(() => expect(recordCalls.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    // exactly one human at the table -> exactly one record call, context 'bot'
    const forThisGame = recordCalls.filter((r) => r.p_user === '11111111-1111-1111-1111-111111111111');
    expect(forThisGame).toHaveLength(1);
    expect(forThisGame[0]).toMatchObject({ p_handle: 'Ajish', p_anon: false, p_context: 'bot' });
    expect(typeof forThisGame[0]!.p_won).toBe('boolean');

    await vi.waitFor(() => expect(eventBatches.length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    const seqs = eventBatches.filter((r) => r.game_id === game.id).map((r) => r.seq);
    // every persisted mutation seq up to the match end is flushed exactly once
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...seqs)).toBe(1);
  }, 30_000);

  it('database-less mode is a no-op (sanity: main project covers this end-to-end)', async () => {
    // dbConfig gating is unit-tested in tests/db.test.ts and exercised by the
    // ENTIRE main vitest project running with SUPABASE_* unset.
    expect(env.SUPABASE_URL).toBe('https://test-project.supabase.co');
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server exec vitest run -c vitest.db.config.ts`
Expected: FAIL — no games insert ever happens (arrays stay empty until timeout).

- [ ] **Step 4: Implement in `table-do.ts`**

1. Imports: `import { dbConfig, finishGame, insertGame, insertGameEvents, recordResult, type DbConfig } from './db';`
2. `TableConfig` gains `gameId?: string`. `StoredSeat` gains `anon: boolean`.
3. Everywhere a `StoredSeat` is constructed: humans get `anon: req.headers.get('x-is-anonymous') !== '0'` (handleJoin) or `anon: p.isAnonymous !== false` (handleInit players); bots get `anon: false`. handleInit's players validation accepts the optional boolean:

```ts
    if (
      body.players &&
      (body.players.length !== 4 ||
        body.players.some(
          (p) => typeof p.playerId !== 'string' || typeof p.handle !== 'string' ||
            (p.isAnonymous !== undefined && typeof p.isAnonymous !== 'boolean'),
        ))
    ) {
```

(extend the `InitBody`-ish inline type with `isAnonymous?: unknown` accordingly).
4. Constructor: load `flushedSeq` alongside the other keys (`private flushedSeq = 0;` field; add `'flushedSeq'` to the `storage.get([...])` list).
5. `startGame()` — generate and persist the game id, then insert the games row fire-and-forget (after the existing persist/broadcast so `config.gameId` is durably stored by `persist`):

```ts
  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    this.config.gameId = crypto.randomUUID();
    const { state, events } = createGame(this.config.format, crypto.randomUUID());
    this.state = state;
    await this.persist(events);
    this.broadcast(events);
    const cfg = dbConfig(this.env);
    if (cfg) {
      const g = {
        id: this.config.gameId,
        tableId: this.config.tableId,
        format: this.config.format,
        rated: this.config.rated,
        seats: this.seats.map((s, i) => ({
          seat: i,
          playerId: s?.isBot ? null : (s?.playerId ?? null),
          handle: s?.handle ?? 'open',
          isBot: s?.isBot ?? false,
        })),
      };
      this.ctx.waitUntil(insertGame(cfg, g).catch((err) => console.error('insertGame failed', err)));
    }
    await this.runBots();
    await this.armTurnTimer();
  }
```

6. At the end of `applyAndBroadcast` (success path, after `this.broadcast(r.events)`), add `this.maybePersistBoundary(r.events);` and implement:

```ts
  /** Fire-and-forget Postgres writes at hand boundaries. Gameplay never awaits these. */
  private maybePersistBoundary(events: GameEvent[]): void {
    const cfg = dbConfig(this.env);
    const gameId = this.config?.gameId;
    if (!cfg || !gameId) return;
    if (!events.some((e) => e.type === 'hand_scored' || e.type === 'match_won')) return;
    this.ctx.waitUntil(this.flushEvents(cfg, gameId).catch((err) => console.error('event flush failed', err)));
    const won = events.find((e) => e.type === 'match_won');
    if (won) {
      this.ctx.waitUntil(this.finalizeMatch(cfg, gameId, won.team).catch((err) => console.error('finalize failed', err)));
    }
  }

  /** Flush every not-yet-flushed ev:<seq> batch. flushedSeq only advances on
   *  success, so a failed flush is retried at the next boundary for free. */
  private async flushEvents(cfg: DbConfig, gameId: string): Promise<void> {
    const from = this.flushedSeq;
    const stored = await this.ctx.storage.list<unknown>({ prefix: 'ev:' });
    const rows: { seq: number; events: unknown }[] = [];
    for (const [key, events] of stored) {
      const seq = Number(key.slice(3));
      if (seq > from) rows.push({ seq, events });
    }
    if (rows.length === 0) return;
    rows.sort((a, b) => a.seq - b.seq);
    await insertGameEvents(cfg, gameId, rows);
    this.flushedSeq = rows[rows.length - 1]!.seq;
    await this.ctx.storage.put('flushedSeq', this.flushedSeq);
  }

  private async finalizeMatch(cfg: DbConfig, gameId: string, winnerTeam: 0 | 1): Promise<void> {
    if (!this.config) return;
    await finishGame(cfg, gameId, winnerTeam);
    const context = this.config.rated ? 'ranked' : this.seats.some((s) => s?.isBot) ? 'bot' : 'private';
    const results: Promise<void>[] = [];
    for (const i of SEATS) {
      const s = this.seats[i];
      if (!s || s.isBot || s.playerId === null) continue;
      results.push(
        recordResult(cfg, {
          userId: s.playerId,
          handle: s.handle,
          isAnonymous: s.anon,
          context,
          won: i % 2 === winnerTeam,
        }),
      );
    }
    await Promise.all(results);
  }
```

- [ ] **Step 5: Pass anonymity through the Matchmaker**

In `packages/server/src/matchmaker-do.ts`: `QueueAttachment` gains `isAnonymous: boolean` (from `req.headers.get('x-is-anonymous') !== '0'` in the `/queue` handler); the `ordered` players array built in `tryMatch` becomes `{ playerId, handle, isAnonymous }` entries so `/init` receives it.

- [ ] **Step 6: Run everything**

Run: `pnpm -F @kerala28/server test` — main project all green (unchanged behavior without Supabase config), then db project green.
Run: `pnpm -F @kerala28/server typecheck` — clean (both tsconfig `include` globs already cover `tests-db/` via `tests/**`? No — check `packages/server/tsconfig.json` `include` and add `"tests-db/**/*.ts"` and `"vitest.db.config.ts"` if absent).

```bash
git add packages/server/src/table-do.ts packages/server/src/matchmaker-do.ts packages/server/vitest.db.config.ts packages/server/tests-db/env.d.ts packages/server/tests-db/table-persistence.test.ts packages/server/package.json packages/server/tsconfig.json
git commit -m "feat(server): persist games, event log, and win/loss records to postgres"
```

---

### Task 6: Rated rating updates at match end (with abandonment)

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Test: `packages/server/tests-db/rated-flow.test.ts`

**Interfaces:**
- Consumes: `getRating`, `applyRatingUpdate` from `./db`; `DEFAULT_RATING`, `ratedMatchUpdate`, type `RatedPlayer` from `./glicko`; Task 5's `finalizeMatch`.
- Produces: on rated tables (format 3|6), `finalizeMatch` additionally fetches all four ratings (default 1500/350/0.06 for unrated players), computes `ratedMatchUpdate` with `abandoned = !connected && !isBot` sampled at match end, and applies every non-null update via `applyRatingUpdate`. Teams: engine convention `teamOf(seat) = seat % 2` — team 0 = seats 0,2; team 1 = seats 1,3.

- [ ] **Step 1: Write the failing tests**

`packages/server/tests-db/rated-flow.test.ts`:

```ts
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env, fetchMock } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';

const ratingReads: string[] = [];
const ratingWrites: { p_user: string; p_format: number; p_rating: number }[] = [];

const P = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  // catch-alls for the Task-5 writes this flow also triggers
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'PATCH', path: /\/rest\/v1\/games\?.*/ }).reply(204, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/game_events' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/rpc/record_result' }).reply(204, '').persist();
  // rating reads: every player starts at default (empty result set)
  fetchMock
    .get(origin)
    .intercept({
      method: 'GET',
      path: (p) => {
        if (!p.startsWith('/rest/v1/ratings')) return false;
        ratingReads.push(p);
        return true;
      },
    })
    .reply(200, '[]', { headers: { 'content-type': 'application/json' } })
    .persist();
  fetchMock
    .get(origin)
    .intercept({
      method: 'POST',
      path: '/rest/v1/rpc/apply_rating_update',
      body: (b) => (ratingWrites.push(JSON.parse(String(b)) as (typeof ratingWrites)[number]), true),
    })
    .reply(204, '')
    .persist();
});

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function ratedTable(name: string, timings?: { turnMs?: number; reconnectMs?: number }) {
  const stub = stubFor(name);
  const players = [1, 2, 3, 4].map((n) => ({ playerId: P(n), handle: `H${n}`, isAnonymous: true }));
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 3, rated: true, players, ...(timings ? { timings } : {}) }),
  });
  expect(r.status).toBe(200);
  return stub;
}

function driver(clients: WsClient[], onDone: () => void, guardMs = 25_000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete')), guardMs);
    let finished = 0;
    for (const c of clients) {
      c.on((m: ServerMsg) => {
        if (m.type !== 'events' && m.type !== 'state') return;
        if (m.view.winner !== null) {
          if (++finished === clients.length) {
            clearTimeout(guard);
            onDone();
            resolve();
          }
          return;
        }
        if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      });
    }
  });
}

describe('rated match rating updates', () => {
  it('all four connected players get one rating write each; winners up, losers down', async () => {
    ratingWrites.length = 0;
    const stub = await ratedTable('rf-a');
    const clients = await Promise.all([1, 2, 3, 4].map((n) => WsClient.doSocket(stub, P(n))));
    const done = driver(clients, () => {});
    clients.forEach((c) => c.send({ type: 'resync' }));
    await done;
    clients.forEach((c) => c.close());

    await vi.waitFor(() => expect(ratingWrites.filter((w) => w.p_user.startsWith('00000000'))).toHaveLength(4), {
      timeout: 5000,
    });
    const writes = ratingWrites.filter((w) => w.p_user.startsWith('00000000'));
    expect(new Set(writes.map((w) => w.p_user)).size).toBe(4);
    expect(writes.every((w) => w.p_format === 3)).toBe(true);
    const ups = writes.filter((w) => w.p_rating > 1500);
    const downs = writes.filter((w) => w.p_rating < 1500);
    expect(ups).toHaveLength(2); // the winning team
    expect(downs).toHaveLength(2); // the losing team
    // teammates (0,2) and (1,3) move in the same direction
    const dir = (n: number) => (writes.find((w) => w.p_user === P(n))!.p_rating > 1500 ? 'up' : 'down');
    expect(dir(1)).toBe(dir(3));
    expect(dir(2)).toBe(dir(4));
    expect(dir(1)).not.toBe(dir(2));
  }, 40_000);

  it('abandoner takes a rated loss; their partner gets NO rating write', async () => {
    ratingWrites.length = 0;
    // deserter = whichever of P(1)..P(4) we disconnect; partner = +2 seat.
    // turnMs small so the stalled deserter seat auto-plays; reconnectMs huge so
    // the seat is still !connected at match end (abandoned).
    const stub = await ratedTable('rf-b', { turnMs: 250, reconnectMs: 600_000 });
    const clients = await Promise.all([1, 2, 3, 4].map((n) => WsClient.doSocket(stub, P(n))));
    const done = driver(clients.slice(1), () => {}, 45_000); // only 3 clients drive; deserter turns cost 250ms each
    clients.forEach((c) => c.send({ type: 'resync' }));
    clients[0]!.close(); // P(1), seat 0 deserts immediately; partner is P(3), seat 2
    await done;
    clients.slice(1).forEach((c) => c.close());

    await vi.waitFor(() => expect(ratingWrites.filter((w) => w.p_user.startsWith('00000000'))).toHaveLength(3), {
      timeout: 5000,
    });
    const writes = ratingWrites.filter((w) => w.p_user.startsWith('00000000'));
    const deserter = writes.find((w) => w.p_user === P(1));
    expect(deserter).toBeDefined();
    expect(deserter!.p_rating).toBeLessThan(1500); // loss regardless of table outcome
    expect(writes.find((w) => w.p_user === P(3))).toBeUndefined(); // partner untouched
    // opponents (seats 1,3 = P(2), P(4)) both got writes
    expect(writes.filter((w) => w.p_user === P(2) || w.p_user === P(4))).toHaveLength(2);
  }, 60_000);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server exec vitest run -c vitest.db.config.ts -- tests-db/rated-flow.test.ts`
Expected: FAIL — no apply_rating_update calls occur.

- [ ] **Step 3: Implement in `table-do.ts`**

Imports: `import { DEFAULT_RATING, ratedMatchUpdate, type RatedPlayer } from './glicko';` and add `getRating`, `applyRatingUpdate` to the `./db` import.

Extend `finalizeMatch` (after the records loop's `await Promise.all(results);`):

```ts
    if (this.config.rated && (this.config.format === 3 || this.config.format === 6)) {
      await this.applyRatedUpdates(cfg, this.config.format, winnerTeam);
    }
```

and add:

```ts
  /** Spec §2.3 + §5: per-player Glicko-2 vs the pooled opposing pair;
   *  abandoned = disconnected human at match end -> rated loss, partner frozen. */
  private async applyRatedUpdates(cfg: DbConfig, format: 3 | 6, winnerTeam: 0 | 1): Promise<void> {
    const ids = SEATS.map((i) => this.seats[i]?.playerId ?? null);
    if (ids.some((id) => id === null)) return; // ranked tables are always 4 humans; bail if not
    const ratings = await Promise.all(
      ids.map((id) => getRating(cfg, id as string, format).then((r) => r ?? DEFAULT_RATING)),
    );
    const playerAt = (i: 0 | 1 | 2 | 3): RatedPlayer => {
      const s = this.seats[i]!;
      return {
        userId: ids[i] as string,
        rating: ratings[i]!,
        abandoned: !s.connected && !s.isBot,
      };
    };
    const teams: [[RatedPlayer, RatedPlayer], [RatedPlayer, RatedPlayer]] = [
      [playerAt(0), playerAt(2)], // team 0 = seats 0,2 (engine teamOf = seat % 2)
      [playerAt(1), playerAt(3)],
    ];
    const updates = ratedMatchUpdate(teams, winnerTeam);
    await Promise.all(
      updates
        .filter((u): u is { userId: string; rating: NonNullable<(typeof u)['rating']> } => u.rating !== null)
        .map((u) => applyRatingUpdate(cfg, u.userId, format, u.rating)),
    );
  }
```

- [ ] **Step 4: Run everything, commit**

Run: `pnpm -F @kerala28/server test` — both projects green (run the db project twice more for stability; the abandonment test is timing-sensitive — if it flakes, raise `turnMs` to 400, never weaken assertions).
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/table-do.ts packages/server/tests-db/rated-flow.test.ts
git commit -m "feat(server): glicko-2 rating updates on rated matches with abandonment rule"
```

---

### Task 7: Real ratings into matchmaking + GET /api/me

**Files:**
- Modify: `packages/server/src/worker.ts`
- Test: `packages/server/tests-db/worker-db.test.ts` (new)
- Test: `packages/server/tests/integration.test.ts` (one added test)

**Interfaces:**
- Consumes: `dbConfig`, `getRating`, `getProfile` from `./db`.
- Produces:
  - `/api/queue/ws`: rating looked up from Postgres (`getRating(cfg, playerId, format)`), falling back to 1500 when Supabase is unconfigured, the player has no rating row, or the read fails. The `rating=` query param to the Matchmaker carries the real value.
  - `GET /api/me` (authenticated, rate-limited under the existing `act:` bucket): `{ playerId, handle, isAnonymous, records, ratings }` — empty arrays when Supabase is unconfigured.

- [ ] **Step 1: Write the failing tests**

Add to `packages/server/tests/integration.test.ts` (main project — proves the database-less shape):

```ts
  it('GET /api/me returns identity with empty stats when supabase is unconfigured', async () => {
    const g = await guest();
    const res = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      playerId: g.playerId,
      handle: g.handle,
      isAnonymous: true,
      records: [],
      ratings: [],
    });
    expect((await SELF.fetch('https://example.com/api/me')).status).toBe(401);
  });
```

`packages/server/tests-db/worker-db.test.ts`:

```ts
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { SELF, fetchMock } from 'cloudflare:test';
import { guest } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
const ratingReads: string[] = [];

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock
    .get(origin)
    .intercept({
      method: 'GET',
      path: (p) => {
        if (!p.startsWith('/rest/v1/ratings')) return false;
        ratingReads.push(p);
        return true;
      },
    })
    .reply(200, JSON.stringify([{ rating: 1780.5, rd: 120, vol: 0.06 }]), {
      headers: { 'content-type': 'application/json' },
    })
    .persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'GET', path: /\/rest\/v1\/records\?.*/ })
    .reply(200, JSON.stringify([{ context: 'ranked', wins: 5, losses: 2 }]), {
      headers: { 'content-type': 'application/json' },
    })
    .persist();
});

describe('worker + supabase', () => {
  it('queue entry looks up the real rating for the right player and format', async () => {
    ratingReads.length = 0;
    const g = await guest();
    const res = await SELF.fetch(`https://example.com/api/queue/ws?format=6&token=${g.token}`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close(1000, 'test done');
    expect(ratingReads.length).toBeGreaterThanOrEqual(1);
    expect(ratingReads[0]).toContain(`user_id=eq.${g.playerId}`);
    expect(ratingReads[0]).toContain('format=eq.6');
  });

  it('GET /api/me returns stats from postgres', async () => {
    const g = await guest();
    const res = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    const me = await res.json<{ records: unknown[]; ratings: { rating: number }[] }>();
    expect(me.records).toEqual([{ context: 'ranked', wins: 5, losses: 2 }]);
    expect(me.ratings[0]?.rating).toBe(1780.5);
  });
});
```

Note: `getProfile`'s ratings read and `getRating`'s read share the `/rest/v1/ratings` interceptor — that's fine; the `/api/me` assertion only needs the ratings array shape (`getProfile` selects `format,rating,rd`, and the mock returns a superset row; if the worker's parse is stricter, return the exact selected columns per path with two interceptors distinguished by the `select=` substring).

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test`
Expected: main project FAILS on the new /api/me test (404); db project FAILS on worker-db tests.

- [ ] **Step 3: Implement in `worker.ts`**

Imports: `import { dbConfig, getProfile, getRating } from './db';`

1. Queue route — replace the hardcoded rating line:

```ts
      if (req.method === 'GET' && url.pathname === '/api/queue/ws') {
        if (!rateLimit(`queue:${id.playerId}`, 10, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        const format = url.searchParams.get('format');
        if (format !== '3' && format !== '6') return Response.json({ error: 'bad_format' }, { status: 400 });
        const cfg = dbConfig(env);
        const rating = cfg
          ? await getRating(cfg, id.playerId, Number(format) as 3 | 6).catch(() => null)
          : null;
        const mm = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
        return mm.fetch(forwardUpgrade(req, `https://do/queue?format=${format}&rating=${rating?.rating ?? 1500}`, id));
      }
```

(keep the existing rate-limit guard exactly where it already is — shown here for placement context only).

2. New route, inside the authenticated block, before the tables matcher:

```ts
      if (req.method === 'GET' && url.pathname === '/api/me') {
        if (!rateLimit(`act:${id.playerId}`, 30, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        const cfg = dbConfig(env);
        const profile = cfg
          ? await getProfile(cfg, id.playerId).catch(() => ({ records: [], ratings: [] }))
          : { records: [], ratings: [] };
        return Response.json({
          playerId: id.playerId,
          handle: id.handle,
          isAnonymous: id.isAnonymous !== false,
          ...profile,
        });
      }
```

Also extend the authenticated-path prefix check so `/api/me` reaches it: change the condition to `url.pathname.startsWith('/api/tables') || url.pathname.startsWith('/api/queue') || url.pathname === '/api/me'`.

- [ ] **Step 4: Run everything, commit**

Run: `pnpm -F @kerala28/server test` — both projects green.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/worker.ts packages/server/tests-db/worker-db.test.ts packages/server/tests/integration.test.ts
git commit -m "feat(server): real matchmaking ratings and profile endpoint"
```

---

### Task 8: Documentation + full verification

**Files:**
- Modify: `packages/server/README.md`
- Test: none (docs + whole-plan verification)

- [ ] **Step 1: Update the README**

In `packages/server/README.md`, replace the `worker.ts` bullet and append a persistence section so the doc matches reality:

```markdown
- `worker.ts` — public HTTP/WS API. Identity is dual-path: Supabase JWTs
  (ES256/RS256, verified against the project JWKS) are primary; HMAC dev
  tokens (`/api/guest`) remain for local/test use. Verified identity flows
  to DOs as `x-player-id`/`x-handle`/`x-is-anonymous` headers — client
  copies never pass through. `GET /api/me` returns records + ratings.
```

Append after the Matchmaker bullet:

```markdown
- `db.ts` — zero-dependency PostgREST client for Supabase Postgres. All
  writes are fire-and-forget (`ctx.waitUntil`); the DO event log is the
  source of truth and un-flushed batches retry at the next hand boundary.
  With `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` unset the server runs fully
  database-less (the main test project proves this on every run).
- `glicko.ts` — Glicko-2 (tau 0.5) with team pooling (spec §2.3) and the
  abandonment rated-loss rule (spec §5). Ratings move only on ranked
  first-to-3 / first-to-6 matches; win/loss records count every match.

## Supabase

One-time provisioning: see `docs/supabase-setup.md` (project, anonymous
sign-ins, `supabase/migrations/0001_init.sql`, secrets). Tests never need
a live project: the `tests-db/` vitest project intercepts all Supabase
traffic with fetchMock.
```

Also update the README's test command block to mention both projects:

```markdown
    pnpm -F @kerala28/server test    # main project (database-less) + tests-db project (mocked Supabase)
```

- [ ] **Step 2: Whole-plan verification**

1. `pnpm test` (root) — engine suite + both server projects green.
2. `pnpm typecheck` — clean.
3. Security greps from the repo root — all must return nothing:
   - `grep -rn "SUPABASE_SERVICE_KEY" packages/server/src | grep -v "env.SUPABASE_SERVICE_KEY"` (the key is only ever read from env)
   - `grep -rn "serviceKey" packages/server/src/protocol.ts packages/server/src/table-do.ts | grep -v "^$"` (never enters client-bound payload builders — expect zero hits)
4. Confirm the main vitest project still has NO `SUPABASE_*` bindings (database-less proof).

- [ ] **Step 3: Commit**

```bash
git add packages/server/README.md
git commit -m "docs(server): identity, persistence, and ratings documentation"
```

---

## Verification (whole plan)

From the repo root after Task 8: `pnpm test` (three suites: engine, server main, server tests-db) and `pnpm typecheck`, all green. Live verification against a real Supabase project follows `docs/supabase-setup.md` §5 once the owner provisions it (not agent-executable; Plan 5's deploy exercises it for real).

## Deferred (explicitly NOT in this plan)

- Live Supabase provisioning (user-manual; guide shipped in Task 2) and deployed-secret setup — Plan 5.
- Client-side auth (supabase-js anonymous sign-in, account-upgrade UI) — Plan 4 (PWA).
- Read policies for public profiles/leaderboards (RLS currently locked down) — Plan 4/5 when the UI needs them.
- Durable retry queue for failed Postgres writes beyond the free next-boundary retry; games/records writes are single-shot best-effort in v1.
- Table GC/TTL for finished DO storage (carried from Plan 2's final review) — Plan 5.
- JWKS kid-miss cache invalidation (a rotated key is picked up within the 10-min TTL; forced refresh on unknown kid is a cheap later hardening).
- `casual` records context (quick-play with bot backfill is a lobby concept arriving with the PWA).
- Handle editing / profile CRUD beyond GET /api/me.
