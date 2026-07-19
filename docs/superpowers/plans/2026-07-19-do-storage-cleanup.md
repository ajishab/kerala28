# Kerala28 GameTable DO storage — prune flushed ev: + idle teardown + reclaim migration

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The tree must be green (server tests — BOTH vitest projects — + typecheck; `packages/engine` byte-identical) at every task boundary, and the engine must have ZERO diff throughout.

**Branch:** `feat/do-storage-cleanup` — **ALREADY EXISTS and already holds the committed spec** (`005111e spec: GameTable DO storage leak …`). Do **NOT** cut a new branch and do **NOT** re-commit the spec. First command of Task 1 simply confirms you are on it:
```bash
git switch feat/do-storage-cleanup && git status --short && git log --oneline -1
```
(Expected HEAD: the spec commit. If `git branch --show-current` already prints `feat/do-storage-cleanup`, you are set.)

**Goal:** Fix the `GameTable` Durable Object storage leak diagnosed in the spec (`docs/superpowers/specs/2026-07-19-do-storage-cleanup.md`), backed by the two research docs (`.superpowers/ultra/do-storage/lifecycle.md`, `.superpowers/ultra/do-storage/migration.md`):
1. **PRUNE** — after `flushEvents` durably writes a batch to Postgres and advances `flushedSeq`, delete the flushed `ev:<seq>` keys (only `seq <= flushedSeq`), preserving retry-on-failure. Bounds a live table's DO storage to unflushed `ev:` + the current snapshot, and fixes the O(n) re-list.
2. **TEARDOWN** — an alarm-scheduled idle teardown that `deleteAll()`s the DO only when it is **provably done** (match over + fully flushed + no live connections + past grace), multiplexed into the single DO alarm slot alongside the turn/reconnect deadlines.
3. **RECLAIM** — a Cloudflare DO migration that renames `GameTable` → `GameTableV2` (`deleted_classes` the old, `new_sqlite_classes` the new) to wipe the accumulated pre-launch test-data backlog, leaving `Matchmaker` untouched.
4. **VERIFY + rollout** — whole server suite + typecheck + engine zero diff + dry-run; deploy (attaches the migration + ships prune/teardown); live verification; rollback.

**Architecture (from the research docs — the load-bearing facts):**
- The `ev:` DO log is written ONLY by `persist()` (`table-do.ts:561`) and read ONLY by `flushEvents()` (`table-do.ts:649`). Reconnect/resync send the `state` SNAPSHOT (`msgFor(seat, null)` → `{type:'state', …}`), never `ev:`. **Pruning flushed `ev:` (seq ≤ flushedSeq) is provably safe** for reconnect/resync/mid-game replay; Postgres `game_events` is the durable audit source of truth (lifecycle.md §3).
- A finished table currently schedules **no alarm** (turn cleared at match end; reconnect windows exist only while `winner===null`), so idle teardown must EXPLICITLY arm a teardown alarm and re-check on wake from PERSISTED state + a persisted `doneSince` (lifecycle.md §5–§6).
- `deleteAll()` on compatibility_date `2026-06-01` (≥ `2026-02-24`) **also clears the DO alarm** — one call reclaims keys + alarm (migration.md §4).
- The reclaim is a `deleted_classes`/`new_sqlite_classes` rename (NOT `renamed_classes`, which PRESERVES data). DO ids are namespace-scoped, so `GameTableV2.idFromName("ABC123")` addresses a brand-new empty object; the old backlog is orphaned and reaped by the tombstone (migration.md §1). `Matchmaker` stays in `v1`, absent from every `v2` field (migration.md §3).

---

## Global Constraints

**Standing design laws (binding — restated verbatim from the task brief):**

- **CORRECTNESS-CRITICAL:** a teardown/prune bug can destroy a LIVE game's state or lose an unflushed durable event. When uncertain, KEEP data. Prune ONLY `ev:` batches already flushed to Postgres (`seq <= flushedSeq`); preserve the retry-on-failure semantics (`flushedSeq` only advances on a successful `insertGameEvents`). Teardown (`deleteAll`) may fire ONLY when a table is provably done: match over (`state.winner !== null`) AND fully flushed (`flushedSeq === seq`) AND no active connections AND past the reconnect/rematch grace — prefer an alarm-scheduled idle teardown over an inline one.
- **`packages/engine` is READ-ONLY.** No protocol/client change. Free-tier only (~$0/mo). No new deps.
- **DO migrations are TOP-LEVEL (all envs)** — append a new tag, never edit v1 in place. The reclaim wipe must keep the DO fully functional (binding, `blockConcurrencyWhile` restore path, alarms) and must NOT touch the `Matchmaker` class/storage.
- The `ev:` DO log is the DB-audit source only until flushed; live reconnect replays the `'state'` snapshot, not `ev:` (VERIFY this before pruning).

**Project constraints (carried from prior plans, still binding):**
- **Node ≥22**, **pnpm@9.0.0**; every wrangler command runs as `pnpm --filter @kerala28/server exec wrangler …` — never a global install.
- **Cloudflare account** `1f563a145ab9a212307dfcaab7ee3724`; production Worker **`kerala28-server`** (never rename — DO state + secrets live on it); top-level env is `kerala28-server-dev`; staging is `kerala28-server-staging`.
- **Bare `wrangler deploy` (no `--env`) must never target production.** All real deploys go through `pnpm run deploy` (production) / `pnpm run deploy:staging`.
- Server tests run BOTH vitest projects: `pnpm --filter @kerala28/server test` = `vitest run` (DB-less `tests/**`, `SUPABASE_*` empty) **and** `vitest run -c vitest.db.config.ts` (`tests-db/**`, `SUPABASE_URL/SERVICE_KEY` set, all Supabase egress intercepted). `isolatedStorage: false`, so every test uses a DISTINCT DO id.
- Conventional commits; `git push` at the end of every task.

**Non-obvious facts the implementer must not re-derive wrong:**
- `flushedSeq` is persisted ONLY inside `flushEvents` (`table-do.ts:659`); `persist()`/`persistSeats()` never write it. On a table that has never had a successful flush, the `flushedSeq` STORAGE key is ABSENT (`storage.get` → `undefined`), while the in-memory field is `0`. Test assertions on the storage value must use `?? 0`.
- `rest()` (`db.ts:36`) throws on any non-2xx, so a 500 on `game_events` makes `insertGameEvents` throw → `flushEvents` throws → the `.catch` in `maybePersistBoundary` (`table-do.ts:629`) swallows it → `flushedSeq` never advances → nothing is pruned. This is exactly the retry path.
- Liveness ground truth is `ctx.getWebSockets()` filtered to `readyState === WebSocket.READY_STATE_OPEN` — a socket lingers in `getWebSockets()` in CLOSING state through its close handshake (100 ms+ under workerd; see `Matchmaker.queue` `matchmaker-do.ts:89`). A plain `.length` over-counts a just-departed client.

---

### Task 1 (PRUNE): delete flushed `ev:` keys inside `flushEvents`

**Files:**
- Modify: `packages/server/src/table-do.ts` (`flushEvents`, `table-do.ts:645-660`)
- Create: `packages/server/tests-db/table-prune.test.ts`

**Interfaces:**
- Consumes: `flushEvents(cfg, gameId)`'s existing `stored` (the `ev:` list snapshot), `rows` (unflushed batches), and the `flushedSeq` advance+persist at `table-do.ts:658-659`.
- Produces: after a successful flush, every `ev:` key with `seq <= flushedSeq` is deleted from DO storage; a FAILED flush deletes nothing (throws before the prune). **Engine ZERO diff. No protocol change.**

**Design decisions (verifier: scrutinize these):**
- **Prune only `seq <= flushedSeq`, built from the PRE-flush `stored` snapshot.** The delete list is `[...stored.keys()].filter(seq <= flushedSeq)`. Since `flushedSeq` was just set to `rows[last].seq` (the max flushed), this is exactly "everything now durable in Postgres." A batch persisted by a concurrent `persist()` DURING the flush's network await has `seq > flushedSeq` and is NOT in the `stored` snapshot, so it can never be deleted — the unflushed log stays complete. (The DO input gate is open during the `await insertGameEvents` network call, so this interleaving is real and must be safe.)
- **Order is load-bearing: advance + persist `flushedSeq` BEFORE deleting.** If `insertGameEvents` throws, execution never reaches the prune; every `ev:` key survives with `seq > flushedSeq` and is retried at the next boundary. The `flushedSeq`-only-advances-on-success invariant (already at `:658-659`) is untouched.
- **Self-healing on a crash between the `put('flushedSeq')` and the `delete`.** On restart the next flush finds 0 new rows (`seq > from` empty), returns early? No — it returns at `if (rows.length === 0) return;` BEFORE the prune, leaving residue. To make it self-healing, the prune deletes ALL `stored` keys with `seq <= flushedSeq` on every flush that has rows, so any residual already-flushed key is swept the next time a real batch flushes. (Residue is bounded and harmless — it is flushed data — and is fully reaped by teardown/migration regardless.)
- **Fixes the O(n) re-list** noted in the spec: the `ev:` prefix shrinks to unflushed-only.
- **Safe to prune w.r.t. reconnect (verified):** the only `ev:` reader is `flushEvents` itself, and it only needs `seq > flushedSeq` (lifecycle.md §3). Reconnect/resync send the `state` snapshot.

- [ ] **Step 1: Write the failing/guarding tests — create `packages/server/tests-db/table-prune.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { env, fetchMock, runInDurableObject } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
// game_events honours this flag so ONE file can drive both a completed flush
// (prune fires) and a stuck flush (nothing pruned, retry-safe).
let flushShouldFail = false;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games?on_conflict=id' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/rpc/record_result' }).reply(204, '').persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'POST', path: '/rest/v1/game_events?on_conflict=game_id,seq' })
    .reply(() => (flushShouldFail ? { statusCode: 500, data: 'boom' } : { statusCode: 201, data: '' }))
    .persist();
});
afterAll(() => fetchMock.deactivate());

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

// Drives a format-1 bot match to a winner over a direct DO socket (mirrors
// tests-db/table-persistence.test.ts). Returns the still-open client.
async function botMatchToWinner(stub: DurableObjectStub, playerId: string): Promise<WsClient> {
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'x', format: 1, rated: false }) });
  await stub.fetch('https://do/join', {
    method: 'POST',
    headers: { 'x-player-id': playerId, 'x-handle': 'H', 'x-is-anonymous': '0' },
  });
  const c = await WsClient.doSocket(stub, playerId);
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
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': playerId } });
  await done;
  return c;
}

const evKeysOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, async (_i, s) => [...(await s.storage.list({ prefix: 'ev:' })).keys()]);
const getNum = (stub: DurableObjectStub, k: string) =>
  runInDurableObject(stub, (_i, s) => s.storage.get<number>(k));

describe('GameTable ev: prune after flush', () => {
  it('deletes flushed ev: keys once flushedSeq advances (only seq <= flushedSeq)', async () => {
    flushShouldFail = false;
    const stub = stubFor('prune-ok');
    const c = await botMatchToWinner(stub, '11111111-1111-1111-1111-111111111111');
    c.close();
    await vi.waitFor(
      async () => {
        const seq = await getNum(stub, 'seq');
        const flushed = await getNum(stub, 'flushedSeq');
        expect(flushed).toBe(seq); // fully flushed
        expect(await evKeysOf(stub)).toEqual([]); // every flushed batch pruned
      },
      { timeout: 5000, interval: 50 },
    );
  }, 30_000);

  it('a FAILED flush leaves every ev: key intact and flushedSeq unadvanced (retry-safe)', async () => {
    flushShouldFail = true;
    const stub = stubFor('prune-fail');
    const c = await botMatchToWinner(stub, '22222222-2222-2222-2222-222222222222');
    c.close();
    await vi.waitFor(async () => expect(await getNum(stub, 'seq')).toBeGreaterThan(0), { timeout: 5000, interval: 50 });
    const seq = await getNum(stub, 'seq');
    // flushedSeq storage key is ABSENT until a successful flush (persist() never
    // writes it), so `?? 0` normalises undefined -> 0.
    expect((await getNum(stub, 'flushedSeq')) ?? 0).toBe(0); // never advanced — insert threw
    const evKeys = await evKeysOf(stub);
    expect(evKeys.length).toBe(seq!); // nothing pruned; all retained for retry
    flushShouldFail = false;
  }, 30_000);
});
```

- [ ] **Step 2: Run it — expect the prune-success test to FAIL (keys not yet deleted)**

```bash
pnpm --filter @kerala28/server exec vitest run -c vitest.db.config.ts tests-db/table-prune.test.ts
```
Expected: the "deletes flushed ev: keys" test FAILS (`evKeysOf` returns the flushed keys — prune not implemented). The "FAILED flush leaves … intact" test PASSES already (no prune exists yet).

- [ ] **Step 3: Implement the prune in `packages/server/src/table-do.ts`**

Replace the entire `flushEvents` method (`table-do.ts:645-660`) with:

```ts
  /** Flush every not-yet-flushed ev:<seq> batch, then PRUNE the flushed keys.
   *  flushedSeq only advances on success, so a failed flush is retried at the
   *  next boundary for free — and, having thrown before the prune, leaves every
   *  ev: key intact for that retry. */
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
    // Advance + PERSIST flushedSeq BEFORE deleting anything: the retry invariant
    // is that flushedSeq only moves on a durable Postgres write. If the insert
    // above threw we never reach here and every ev: key survives for the next
    // boundary's retry (all rows still seq > flushedSeq). Order is load-bearing.
    this.flushedSeq = rows[rows.length - 1]!.seq;
    await this.ctx.storage.put('flushedSeq', this.flushedSeq);
    // PRUNE: delete every ev: key now durable in Postgres (seq <= flushedSeq).
    // Built from the PRE-flush `stored` snapshot, so a batch persist()ed DURING
    // this flush's network await (seq > flushedSeq, absent from `stored`) can
    // never be deleted — the unflushed log stays complete. A crash between the
    // put above and here is self-healing: the next real flush re-prunes the
    // residue. Also shrinks the O(n) re-list to unflushed-only.
    const pruned = [...stored.keys()].filter((key) => Number(key.slice(3)) <= this.flushedSeq);
    if (pruned.length > 0) await this.ctx.storage.delete(pruned);
  }
```

- [ ] **Step 4: Re-run — expect BOTH tests PASS**

```bash
pnpm --filter @kerala28/server exec vitest run -c vitest.db.config.ts tests-db/table-prune.test.ts
```
Expected: both pass. The prune-success test now sees `ev:` emptied and `flushedSeq === seq`; the failed-flush test still sees every key retained.

- [ ] **Step 5: Whole server suite + typecheck + engine ZERO diff**

```bash
pnpm --filter @kerala28/server test        # BOTH vitest projects (tests/** + tests-db/**)
pnpm --filter @kerala28/server typecheck
git diff --stat -- packages/engine         # MUST print nothing
```
Expected: all green. In particular `tests-db/table-persistence.test.ts` stays green — it asserts on the Postgres-collected batches (`new Set(seqs).size === seqs.length`, `Math.min(seqs) === 1`), which pruning DO-side `ev:` keys does not affect (flush stays exactly-once, `from = flushedSeq` gate never re-flushes a pruned seq). `tests/table-join.test.ts`'s `list({prefix:'ev:'})` assertion is on a table that has NOT flushed (DB-less project → no flush), so its one `ev:` key survives.

- [ ] **Step 6: Commit and push**

```bash
git add packages/server/src/table-do.ts packages/server/tests-db/table-prune.test.ts
git commit -m "fix(server): prune flushed ev: batches after insertGameEvents (bound live-table DO storage)"
git push -u origin feat/do-storage-cleanup
```

---

### Task 2 (TEARDOWN): alarm-scheduled idle teardown, multiplexed into the single alarm slot

**Files:**
- Modify: `packages/server/src/table-do.ts` (Timers interface; new field + constant; ctor restore; `scheduleAlarm`; new `liveSocketCount`/`teardownGraceMs`/`provablyDone`/`resetInMemory`; `alarm` tail; `webSocketClose`; `handleWs` post-accept; `flushEvents` teardown-arm tail)
- Create: `packages/server/tests-db/table-teardown.test.ts`

**Interfaces:**
- Consumes: the persisted terminal state (`state.winner`, `flushedSeq`, `seq`, `timers.reconnect`), `ctx.getWebSockets()` (hibernation-safe liveness), and the single DO alarm slot (`scheduleAlarm`).
- Produces: a persisted `doneSince` + a `timers.teardown` deadline multiplexed into the alarm; `alarm()` calls `ctx.storage.deleteAll()` (which also clears the alarm) exactly when the provably-done predicate holds and the grace has elapsed; a `resetInMemory()` that makes a post-teardown request behave like a fresh DO. **Engine ZERO diff. No protocol change. Finalize/rematch/reconnect unbroken.**

**Design decisions (verifier: scrutinize these HARDEST):**
- **Single alarm slot multiplexes THREE deadlines.** `scheduleAlarm()` already sets the alarm to `min(turn.deadline, …reconnect deadlines)` or clears it. It now ALSO recomputes an idle-teardown deadline from current state on EVERY (re)schedule and includes it in the `min`. Because every existing caller (`armTurnTimer`, `webSocketClose`, the reconnect processing in `alarm`, `handleResign`) already routes through `scheduleAlarm`, the teardown deadline stays in sync with zero new call sites — the turn/reconnect logic is byte-unchanged, teardown is purely additive to the deadline set.
- **The provably-done predicate (lifecycle.md §6), ALL must hold; when uncertain, KEEP:** (1) `state.winner !== null`; (2) `flushedSeq === seq`; (3) `liveSocketCount() === 0`; (5) `now >= doneSince + grace` (the `deadline <= now` gate); (6) no live reconnect window. Condition (4) "no flush in flight" is STRUCTURAL — teardown fires only from a delayed alarm, and condition (2) is true only once the final `waitUntil(flushEvents)` landed and advanced `flushedSeq`. Teardown NEVER fires inline at `match_won`.
- **`doneSince` is the persisted grace clock.** Set (and persisted) the first time the table is observed idle-done; cleared (and deleted) the instant it stops being idle-done (e.g. a post-match reconnect). Restored in the ctor so the clock survives hibernation. The teardown decision derives ENTIRELY from persisted state + `getWebSockets()` — never from in-memory-only flags (`botsRunning`/`emoteLast`/`rematchCreate`, which reset on wake).
- **Liveness = OPEN sockets only.** `liveSocketCount()` filters `getWebSockets()` on `readyState === WebSocket.READY_STATE_OPEN` (mirrors `Matchmaker.queue`). This is what closes the arming race: when the last client's socket is mid-close-handshake (CLOSING), both `webSocketClose`'s `scheduleAlarm()` AND the flush-completion `scheduleAlarm()` correctly read live=0 and arm teardown. A plain `.length` would leave a done table never torn down.
- **Two arming hooks guarantee the alarm gets set** whenever the table transitions into (finished ∧ flushed ∧ empty): (a) `webSocketClose` (last client leaves after the flush already completed) and (b) the tail of `flushEvents` (flush completes after the client already left). A finished table has no turn/reconnect deadline, so without an explicit arm it would park with no alarm forever.
- **Post-match reconnect cancels teardown.** `handleWs` runs `armTurnTimer()` (→`scheduleAlarm`) BEFORE `acceptWebSocket`, so at that point the connecting socket is not yet in `getWebSockets()` and a finished-table schedule could momentarily (re)arm teardown. A trailing `scheduleAlarm()` AFTER `acceptWebSocket` (guarded to `winner !== null`) re-reads liveness WITH the new OPEN socket → clears `doneSince`/`teardown`. The firing path independently re-checks `liveSocketCount() === 0`, so even without this it could never wipe a connected table — this just prevents a stale (too-early) grace clock.
- **`resetInMemory()` after `deleteAll()` removes the stale-memory hazard.** `deleteAll()` wipes storage but not in-memory fields; a request racing in post-teardown would otherwise see `this.config` truthy and operate on a table whose backing storage is gone (and `persistSeats` would re-create partial, corrupt storage). Resetting every field to the fresh-ctor defaults makes a post-teardown request return `no_such_table` (config===null) — identical to eviction + fresh ctor. Grace ≥ reconnect window + client linger makes a post-teardown reconnect a non-event anyway.
- **Grace sizing:** `teardownGraceMs = max(5 min, reconnectMs + 60 s)` — always past the table's own reconnect window and the rematch-handshake linger (lifecycle.md §6 cond. 5). Free-tier: teardown FREES storage; it costs nothing.
- **finalizeMatch/rematch unbroken:** `finalizeMatch` (`waitUntil` at `:641`) only WRITES to Postgres and reads in-memory `this.config`/`this.seats` (still set when the promise captured them); it never touches DO storage or `flushedSeq`, so a `deleteAll` after grace cannot corrupt it. Rematch mints a SEPARATE DO (`createSuccessor`); only the OLD DO's linger matters, and grace covers the handshake.

- [ ] **Step 1: Write the teardown tests — create `packages/server/tests-db/table-teardown.test.ts`**

(Teardown REQUIRES `flushedSeq === seq`, which requires a real flush, which requires `SUPABASE_*` set → these belong in the `tests-db/**` project, not the DB-less `tests/**`.)

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { env, fetchMock, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from '../tests/ws-helpers';

const origin = 'https://test-project.supabase.co';
let flushShouldFail = false;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/games?on_conflict=id' }).reply(201, '').persist();
  fetchMock.get(origin).intercept({ method: 'POST', path: '/rest/v1/rpc/record_result' }).reply(204, '').persist();
  fetchMock
    .get(origin)
    .intercept({ method: 'POST', path: '/rest/v1/game_events?on_conflict=game_id,seq' })
    .reply(() => (flushShouldFail ? { statusCode: 500, data: 'boom' } : { statusCode: 201, data: '' }))
    .persist();
});
afterAll(() => fetchMock.deactivate());

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function botMatchToWinner(stub: DurableObjectStub, playerId: string): Promise<WsClient> {
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'x', format: 1, rated: false }) });
  await stub.fetch('https://do/join', {
    method: 'POST',
    headers: { 'x-player-id': playerId, 'x-handle': 'H', 'x-is-anonymous': '0' },
  });
  const c = await WsClient.doSocket(stub, playerId);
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
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': playerId } });
  await done;
  return c;
}

// Time-travel helper: rewind the persisted + in-memory grace clock into the past
// and re-arm through the REAL scheduleAlarm, so the teardown deadline is due.
type Internals = { doneSince: number | null; scheduleAlarm(): Promise<void> };
async function elapseGrace(stub: DurableObjectStub) {
  await runInDurableObject(stub, async (instance, s) => {
    const past = Date.now() - 3_600_000;
    (instance as unknown as Internals).doneSince = past;
    await s.storage.put('doneSince', past);
    await (instance as unknown as Internals).scheduleAlarm();
  });
}

const keysOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, async (_i, s) => [...(await s.storage.list()).keys()]);
const getNum = (stub: DurableObjectStub, k: string) => runInDurableObject(stub, (_i, s) => s.storage.get<number>(k));
const getAlarm = (stub: DurableObjectStub) => runInDurableObject(stub, (_i, s) => s.storage.getAlarm());

describe('GameTable idle teardown', () => {
  it('reclaims storage when finished, flushed, idle, and PAST grace', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-ok');
    const c = await botMatchToWinner(stub, '11111111-1111-1111-1111-111111111111');
    c.close();
    // Final flush lands (flushedSeq === seq) AND the teardown alarm arms once the
    // OPEN socket is gone.
    await vi.waitFor(
      async () => {
        expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq'));
        expect(typeof (await getNum(stub, 'doneSince'))).toBe('number');
        expect(await getAlarm(stub)).not.toBeNull();
      },
      { timeout: 5000, interval: 50 },
    );
    await elapseGrace(stub);
    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);
    // deleteAll wiped every key AND the alarm (compat_date >= 2026-02-24).
    expect(await keysOf(stub)).toEqual([]);
    expect(await getAlarm(stub)).toBeNull();
  }, 30_000);

  it('does NOT teardown WITHIN grace (deadline still in the future)', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-grace');
    const c = await botMatchToWinner(stub, '22222222-2222-2222-2222-222222222222');
    c.close();
    await vi.waitFor(
      async () => {
        expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq'));
        expect(await getAlarm(stub)).not.toBeNull();
      },
      { timeout: 5000, interval: 50 },
    );
    // Fire the alarm WITHOUT rewinding: the `deadline <= now` gate rejects the wipe.
    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);
    const keys = await keysOf(stub);
    expect(keys).toContain('state');
    expect(keys).toContain('config');
  }, 30_000);

  it('does NOT teardown while a client is still connected', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-live');
    const c = await botMatchToWinner(stub, '33333333-3333-3333-3333-333333333333');
    // Do NOT close c — the human lingers on the finished table to see the result.
    await vi.waitFor(async () => expect(await getNum(stub, 'flushedSeq')).toBe(await getNum(stub, 'seq')), {
      timeout: 5000,
      interval: 50,
    });
    await elapseGrace(stub); // even forced past grace, the OPEN socket blocks it
    await runDurableObjectAlarm(stub);
    expect(await keysOf(stub)).toContain('state');
    c.close();
  }, 30_000);

  it('does NOT teardown mid-flush (flushedSeq never catches seq)', async () => {
    flushShouldFail = true; // every flush 500s -> flushedSeq stuck
    const stub = stubFor('td-stuck');
    const c = await botMatchToWinner(stub, '44444444-4444-4444-4444-444444444444');
    c.close();
    await vi.waitFor(async () => expect(await getNum(stub, 'seq')).toBeGreaterThan(0), { timeout: 5000, interval: 50 });
    expect((await getNum(stub, 'flushedSeq')) ?? 0).toBe(0);
    // No teardown was ever armed (idleDone requires flushedSeq === seq), so no
    // alarm fires and the unflushed ev: log is fully intact.
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(await keysOf(stub)).toContain('state');
    const evKeys = await runInDurableObject(stub, async (_i, s) => [...(await s.storage.list({ prefix: 'ev:' })).keys()]);
    expect(evKeys.length).toBe((await getNum(stub, 'seq'))!);
    flushShouldFail = false;
  }, 30_000);

  it('does NOT teardown a mid-game (in-progress) table', async () => {
    flushShouldFail = false;
    const stub = stubFor('td-mid');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'td-mid', format: 3, rated: false }) });
    for (const p of ['p1', 'p2', 'p3', 'p4']) {
      await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
    }
    // Live game (winner === null): idleDone is false, so scheduleAlarm refuses to
    // set doneSince/teardown even when forced.
    await elapseGrace(stub);
    expect(await getNum(stub, 'doneSince')).toBeUndefined(); // cleared (key deleted)
    await runDurableObjectAlarm(stub);
    const keys = await keysOf(stub);
    expect(keys).toContain('state');
    expect(keys).toContain('config');
  }, 30_000);
});
```

- [ ] **Step 2: Run it — expect FAIL (teardown not implemented)**

```bash
pnpm --filter @kerala28/server exec vitest run -c vitest.db.config.ts tests-db/table-teardown.test.ts
```
Expected: FAIL — `scheduleAlarm` is not exposed / `doneSince` never set / no teardown alarm arms. (Some negative cases may pass incidentally; the positive "reclaims storage" case must fail.)

- [ ] **Step 3: Add the `teardown` field to the `Timers` interface (`table-do.ts:78-81`)**

Replace:
```ts
interface Timers {
  turn?: { deadline: number; seat: Seat; seq: number };
  reconnect: Partial<Record<Seat, number>>;
}
```
with:
```ts
interface Timers {
  turn?: { deadline: number; seat: Seat; seq: number };
  reconnect: Partial<Record<Seat, number>>;
  /** Idle-teardown deadline (doneSince + grace), multiplexed into the single DO
   *  alarm slot alongside turn/reconnect. Present only while the table is
   *  finished + fully flushed + has no OPEN socket; cleared the instant any of
   *  those stops holding (e.g. a post-match reconnect). */
  teardown?: number;
}
```

- [ ] **Step 4: Add the grace constant (`table-do.ts`, after `const EMOTE_INTERVAL_MS = 2_000;` at `:106`)**

```ts
/** Idle-teardown grace: after a table becomes done (match over + fully flushed +
 *  no OPEN socket) its storage is reclaimed only once this window elapses, so a
 *  post-match reconnect (lingering to see the result) or a rematch handshake can
 *  still find the DO. Floor of 5 min; always at least the table's own reconnect
 *  window + 60 s (see teardownGraceMs). */
const TEARDOWN_GRACE_MS = 5 * 60 * 1000;
```

- [ ] **Step 5: Add the `doneSince` field + ctor restore (`table-do.ts`)**

After the `flushedSeq` field (`table-do.ts:114-115`), add:
```ts
  /** Timestamp the table first became provably done (match over + fully flushed +
   *  no OPEN socket). Persisted so the grace clock survives hibernation; null
   *  whenever the table is not in that state. Drives timers.teardown. */
  private doneSince: number | null = null;
```

In the ctor's batched get (`table-do.ts:134`), add `'doneSince'` to the key list and restore it. Replace:
```ts
      const stored = await ctx.storage.get(['config', 'seats', 'state', 'seq', 'timers', 'flushedSeq', 'rematchTableId']);
```
with:
```ts
      const stored = await ctx.storage.get(['config', 'seats', 'state', 'seq', 'timers', 'flushedSeq', 'rematchTableId', 'doneSince']);
```
and after the `this.rematchTableId = …` line (`:141`), add:
```ts
      this.doneSince = (stored.get('doneSince') as number | undefined) ?? null;
```

- [ ] **Step 6: Rewrite `scheduleAlarm` + add helpers (`table-do.ts:484-491`)**

Replace the entire `scheduleAlarm` method with the following (adds `liveSocketCount`, `teardownGraceMs`, and folds teardown into the deadline set):

```ts
  /** OPEN-socket liveness (hibernation-safe ground truth). A socket lingers in
   *  getWebSockets() in CLOSING state through its close handshake (100 ms+ under
   *  workerd — see Matchmaker.queue), so a plain .length over-counts a departed
   *  client and would wrongly keep a done table alive (or block its wipe). */
  private liveSocketCount(): number {
    return this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.READY_STATE_OPEN).length;
  }

  /** Grace before a done table's storage is reclaimed — past its own reconnect
   *  window and the rematch-handshake linger. */
  private teardownGraceMs(): number {
    return Math.max(TEARDOWN_GRACE_MS, (this.config?.timings.reconnectMs ?? 0) + 60_000);
  }

  /** Single-slot alarm multiplexer. Recomputes the idle-teardown deadline from
   *  current state on every (re)schedule — so every caller (armTurnTimer,
   *  webSocketClose, reconnect processing, resign, flush completion) keeps it in
   *  sync with zero extra call sites — then sets the alarm to the EARLIEST of the
   *  turn, reconnect, and teardown deadlines (or clears it when none remain). */
  private async scheduleAlarm(): Promise<void> {
    const idleDone =
      this.state !== null && this.state.winner !== null && this.flushedSeq === this.seq && this.liveSocketCount() === 0;
    if (idleDone) {
      if (this.doneSince === null) {
        this.doneSince = Date.now();
        await this.ctx.storage.put('doneSince', this.doneSince);
      }
      this.timers.teardown = this.doneSince + this.teardownGraceMs();
    } else {
      if (this.doneSince !== null) {
        this.doneSince = null;
        await this.ctx.storage.delete('doneSince');
      }
      this.timers.teardown = undefined;
    }
    await this.ctx.storage.put('timers', this.timers);
    const deadlines: number[] = [];
    if (this.timers.turn) deadlines.push(this.timers.turn.deadline);
    for (const d of Object.values(this.timers.reconnect)) if (typeof d === 'number') deadlines.push(d);
    if (typeof this.timers.teardown === 'number') deadlines.push(this.timers.teardown);
    if (deadlines.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }
```

- [ ] **Step 7: Add `provablyDone` + `resetInMemory` (`table-do.ts`, immediately after the new `scheduleAlarm`)**

```ts
  /** Teardown safety predicate (lifecycle.md §6). ALL must hold; when uncertain,
   *  KEEP data. Condition 4 (no flush in flight) is structural — teardown fires
   *  only from the alarm and condition 2 (flushedSeq === seq) is true only once
   *  the final waitUntil flush landed. Condition 5 (past grace) is the
   *  `deadline <= now` gate at the call site. */
  private provablyDone(): boolean {
    return (
      this.state !== null &&
      this.state.winner !== null && // 1: match over
      this.flushedSeq === this.seq && // 2: fully flushed
      this.liveSocketCount() === 0 && // 3: no live connections
      Object.values(this.timers.reconnect).every((d) => typeof d !== 'number') // 6: no live reconnect window
    );
  }

  /** Reset in-memory state to the fresh-ctor defaults after deleteAll(), so a
   *  request racing in post-teardown behaves exactly like a brand-new DO
   *  (config === null → no_such_table) instead of operating on stale memory whose
   *  backing storage is gone (which persistSeats would re-create as corrupt). */
  private resetInMemory(): void {
    this.config = null;
    this.seats = [null, null, null, null];
    this.state = null;
    this.seq = 0;
    this.timers = { reconnect: {} };
    this.flushedSeq = 0;
    this.rematchTableId = null;
    this.doneSince = null;
    this.emoteLast = {};
    this.rematchCreate = null;
    this.botsRunning = false;
  }
```

- [ ] **Step 8: Add the teardown tail to `alarm()` (`table-do.ts:547`)**

The last line of `alarm()` is `await this.armTurnTimer();`. Replace that single line with:
```ts
    await this.armTurnTimer(); // also persists timers + schedules next earliest deadline (incl. teardown)
    // Idle teardown — LAST, after any auto-play / bot takeover above (which would
    // have cleared timers.teardown via scheduleAlarm by resuming the match). Wipe
    // only a provably-done table whose grace has elapsed. deleteAll also clears
    // the alarm (compat_date 2026-06-01 >= 2026-02-24). resetInMemory makes a
    // post-teardown request behave like a fresh DO.
    const teardown = this.timers.teardown;
    if (typeof teardown === 'number' && teardown <= now && this.provablyDone()) {
      await this.ctx.storage.deleteAll();
      this.resetInMemory();
    }
```
(`now` is already bound at the top of `alarm()` as `const now = Date.now();`.)

- [ ] **Step 9: Always (re)schedule in `webSocketClose` (`table-do.ts:899-912`)**

Replace the body of `webSocketClose` so `scheduleAlarm()` runs on EVERY last-socket close (not only when a reconnect window is armed):

```ts
  override async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat } = ws.deserializeAttachment() as Attachment;
    const remaining = this.ctx.getWebSockets(String(seat)).filter((w) => w !== ws);
    if (remaining.length > 0) return; // this socket was replaced; seat still connected
    const s = this.seats[seat];
    if (!s) return;
    s.connected = false;
    if (this.config && this.state && this.state.winner === null && !s.isBot && !s.resigned) {
      this.timers.reconnect[seat] = Date.now() + this.config.timings.reconnectMs;
    }
    // Always (re)schedule: on a live match this commits the reconnect window just
    // set; on a FINISHED table this is where the idle-teardown alarm first arms
    // once the last OPEN socket is gone (a done table carries no turn/reconnect
    // deadline otherwise). liveSocketCount() ignores this socket — it is
    // CLOSING/CLOSED here, not OPEN.
    await this.scheduleAlarm();
    await this.persistSeats();
    this.broadcastSeats();
  }
```

- [ ] **Step 10: Cancel a stale teardown on post-match reconnect (`table-do.ts` `handleWs`)**

After `this.ctx.acceptWebSocket(server, [String(seat)]);` (`table-do.ts:771`), add:
```ts
    // Post-match reconnect: armTurnTimer above ran BEFORE acceptWebSocket (this
    // socket not yet in getWebSockets()), so on a finished table it may have
    // (re)armed idle-teardown against a stale grace clock. Re-run the scheduler
    // now that this OPEN socket is live to clear doneSince/teardown.
    if (this.state && this.state.winner !== null) void this.scheduleAlarm();
```

- [ ] **Step 11: Arm teardown when a flush completes (`table-do.ts` `flushEvents` tail)**

At the very END of `flushEvents` (after the Task 1 prune `if (pruned.length > 0) …` line), append:
```ts
    // TEARDOWN arm: if this flush just completed the final batch of a finished,
    // empty table, arm the idle-teardown alarm now — nothing else will (a done
    // table has no turn/reconnect deadline). scheduleAlarm recomputes the
    // teardown deadline from current state and no-ops if a client is still OPEN.
    if (this.state && this.state.winner !== null) await this.scheduleAlarm();
```

- [ ] **Step 12: Run the teardown suite — expect PASS**

```bash
pnpm --filter @kerala28/server exec vitest run -c vitest.db.config.ts tests-db/table-teardown.test.ts
```
Expected: all five pass — positive wipe fires; within-grace, live-client, mid-flush, and mid-game all keep storage intact.

- [ ] **Step 13: Whole server suite + typecheck + engine ZERO diff**

```bash
pnpm --filter @kerala28/server test
pnpm --filter @kerala28/server typecheck
git diff --stat -- packages/engine     # MUST print nothing
```
Expected: all green. In particular the DB-less `tests/**` (no flush → `flushedSeq !== seq` → `idleDone` always false → teardown never arms) are unaffected: `tests/table-timers.test.ts` (turn/reconnect alarm behaviour, incl. the "does not extend an armed deadline" assertion on `timers.turn`), `tests/table-do.test.ts` (emotes/rematch), `tests/table-resign.test.ts`, `tests/table-takeover.test.ts`, `tests/table-ws.test.ts` all stay green. `tests-db/table-persistence.test.ts` + `rated-flow.test.ts` still green (finalizeMatch/rating paths untouched).

- [ ] **Step 14: Commit and push**

```bash
git add packages/server/src/table-do.ts packages/server/tests-db/table-teardown.test.ts
git commit -m "feat(server): alarm-scheduled idle teardown reclaims finished GameTable DO storage"
git push
```

---

### Task 3 (RECLAIM MIGRATION): rename `GameTable` → `GameTableV2`, `deleted_classes` old + `new_sqlite_classes` new

**Files:**
- Modify: `packages/server/src/table-do.ts` (exported class name)
- Modify: `packages/server/src/worker.ts` (re-export, `:7`)
- Modify: `packages/server/src/env.ts` (`import type` + `DurableObjectNamespace<…>` type arg)
- Modify: `packages/server/wrangler.jsonc` (binding `class_name` in ALL env blocks + append migration `v2`)

**Interfaces:**
- Consumes: migration.md §1–§3 (the exact `deleted_classes`/`new_sqlite_classes` rename mechanism; the six co-change sites; the `Matchmaker`-untouched proof).
- Produces: a `v2` migration that tombstones the old `GameTable` namespace (destroying its accumulated storage) and provisions an empty `GameTableV2` namespace under the SAME `GAME_TABLE` binding; `Matchmaker` provably unchanged. **Engine ZERO diff.** No `idFromName`/binding call-site changes (they reference the binding `GAME_TABLE`, not the class).

**Design decisions (verifier: scrutinize these):**
- **Rename-to-a-NEW-name + `deleted_classes` old, NOT `renamed_classes`.** `renamed_classes` PRESERVES data (it transfers stored objects) — the spec needs the backlog DESTROYED. A single tag cannot list one name in both `deleted_classes` and `new_sqlite_classes`; the documented way to get a live class whose data is gone is old-name→`deleted_classes` (tombstoned) + a DIFFERENT new-name→`new_sqlite_classes` (fresh, empty). Namespace-scoped ids mean `GameTableV2.idFromName("ABC123")` is a brand-new empty object; the old backlog is orphaned and reaped (migration.md §1).
- **All six co-change sites (migration.md §2)** must change together: (1) exported class `table-do.ts`; (2) re-export `worker.ts:7`; (3) `class_name` in EVERY env block of `wrangler.jsonc` (top-level, production, staging — DO bindings are non-inheritable); (4) the `migrations` block (top-level only); (5) `idFromName`/binding sites need NO code change but must still compile/route (`worker.ts:56`, `table-do.ts:881`, `matchmaker-do.ts:125`); (6) `env.ts` type arg. The binding NAME stays `GAME_TABLE` everywhere, so `env.GAME_TABLE` and every `idFromName` keep working. **Tests reference `GameTable` only in `describe()` label strings — NOT as code imports — so no test needs changing** (grep-confirmed: no `import { GameTable }` anywhere; `env.GAME_TABLE` is the binding name, unchanged).
- **`Matchmaker` provably untouched:** stays in `v1`'s `new_sqlite_classes`, absent from every `v2` field; its binding `{name:"MATCHMAKER", class_name:"Matchmaker"}` unchanged in all env blocks; `env.MATCHMAKER.idFromName('global')` (`worker.ts:210`) keeps addressing the same singleton.
- **Destroy timing:** the tombstone marks the old namespace for eventual reclamation — "storage stops climbing" is immediate at deploy; the byte count drops asynchronously (migration.md §1 caveats). Durable history lives in Postgres (source of truth); DO storage here is disposable pre-launch test data.

- [ ] **Step 1: Rename the exported class (`packages/server/src/table-do.ts:108`)**

Replace:
```ts
export class GameTable extends DurableObject<Env> {
```
with:
```ts
export class GameTableV2 extends DurableObject<Env> {
```
(Rename ONLY the class identifier; the ctor `blockConcurrencyWhile` restore path, `alarm()`, and hibernatable-WS handlers move with it unchanged.)

- [ ] **Step 2: Update the re-export (`packages/server/src/worker.ts:7`)**

Replace:
```ts
export { GameTable } from './table-do';
```
with:
```ts
export { GameTableV2 } from './table-do';
```
(Leave `import { BOT_THINK_MS } from './table-do';` at `:9` unchanged — it does not reference the class.)

- [ ] **Step 3: Update the `Env` type (`packages/server/src/env.ts:1` and `:5`)**

Replace line 1:
```ts
import type { GameTable } from './table-do';
```
with:
```ts
import type { GameTableV2 } from './table-do';
```
and line 5:
```ts
  GAME_TABLE: DurableObjectNamespace<GameTable>;
```
with:
```ts
  GAME_TABLE: DurableObjectNamespace<GameTableV2>;
```
(Binding NAME `GAME_TABLE` unchanged; only the class type arg changes.)

- [ ] **Step 4: Update `wrangler.jsonc` — binding `class_name` in ALL THREE env blocks + append migration `v2`**

There are THREE `GAME_TABLE` bindings (top-level `:24`, `env.production` `:42`, `env.staging` `:81`). In EACH, change only the GameTable binding's `class_name`:
```jsonc
{ "name": "GAME_TABLE", "class_name": "GameTable" }
```
→
```jsonc
{ "name": "GAME_TABLE", "class_name": "GameTableV2" }
```
Leave every `{ "name": "MATCHMAKER", "class_name": "Matchmaker" }` binding UNCHANGED in all three blocks.

Then replace the top-level `migrations` block (`wrangler.jsonc:30-32`):
```jsonc
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameTable", "Matchmaker"] }
  ],
```
with (append `v2`; NEVER edit `v1`):
```jsonc
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameTable", "Matchmaker"] },
    {
      // Reclaim the pre-launch GameTable DO backlog: destroy the old namespace
      // (deleted_classes = old name) + provision a fresh empty one (new_sqlite_classes
      // = new name), re-pointed to via the unchanged GAME_TABLE binding. Matchmaker
      // is deliberately ABSENT from every field here — untouched. Top-level = all envs.
      "tag": "v2",
      "deleted_classes": ["GameTable"],
      "new_sqlite_classes": ["GameTableV2"]
    }
  ],
```

- [ ] **Step 5: Whole-suite verification + typecheck + engine ZERO diff**

```bash
pnpm --filter @kerala28/server test        # BOTH projects — env.GAME_TABLE binding unchanged, all green
pnpm --filter @kerala28/server typecheck   # class rename typechecks (env.ts type arg follows)
git diff --stat -- packages/engine         # MUST print nothing
```
Expected: all green. Tests route through `env.GAME_TABLE` (binding name unchanged), so the rename is invisible to them; `describe('GameTable …')` labels are cosmetic strings and need no change.

- [ ] **Step 6: Wrangler dry-run on EVERY env (the migration must parse everywhere)**

```bash
pnpm --filter @kerala28/server exec wrangler deploy --dry-run                 # top-level (dev)
pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env staging
pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env production
```
Expected: each parses cleanly, lists the `GAME_TABLE → GameTableV2` and `MATCHMAKER → Matchmaker` DO bindings, and reports the `v2` migration (`deleted_classes: GameTable`, `new_sqlite_classes: GameTableV2`), ending `--dry-run: exiting now.` No "class not found" / binding-mismatch error.

- [ ] **Step 7: Commit and push**

```bash
git add packages/server/src/table-do.ts packages/server/src/worker.ts packages/server/src/env.ts packages/server/wrangler.jsonc
git commit -m "feat(server): reclaim GameTable DO backlog via v2 rename+delete migration"
git push
```

#### Owner rollout — deploy attaches the migration + wipes old GameTable storage (BLOCKED ON OWNER)

- [ ] **Step 8 (owner): deploy production (attaches `v2`, ships prune + teardown)**

This single deploy carries Tasks 1–3. Run:
```bash
pnpm run deploy   # builds web + wrangler deploy --env production
```
Expected: deploy output lists the custom domains, the assets directory, the `GAME_TABLE → GameTableV2` binding, and applies migration `v2` (the old `GameTable` namespace is tombstoned; a fresh empty `GameTableV2` namespace is provisioned). New tables now route to `GameTableV2`.

- [ ] **Step 9 (owner): live check — storage stops climbing; old backlog reaped**

- Cloudflare dashboard → the `kerala28-server` Worker → the `GameTableV2` Durable Object namespace: confirm it exists and starts near-empty.
- Cloudflare dashboard → Durable Objects storage metric for the account/Worker: confirm the total **stops climbing** immediately (new games write bounded storage: unflushed `ev:` + snapshot only), and the old `GameTable` namespace byte count **drops asynchronously** over the following period (tombstone reclamation is eventual — migration.md §1).
- Smoke a real game end-to-end on production (create table, fill bots, play to a winner, close the tab). Then `pnpm --filter @kerala28/server exec wrangler tail kerala28-server --format pretty` and confirm no errors around flush/teardown; after the grace window a finished/abandoned table's storage is reclaimed (the namespace object count for that table returns to empty).

---

### Task 4 (VERIFY + rollout): consolidated gate, live verification, rollback

**Files:**
- Modify: this plan doc (append a short "Rollout log", optional) — no code.

**Interfaces:**
- Consumes: Tasks 1–3 (prune, teardown, migration) on `feat/do-storage-cleanup`; the Task 3 Step 8 production deploy.
- Produces: a green whole-suite + typecheck + engine-zero-diff gate; live confirmation that live-table storage is bounded and finished tables shrink; a documented rollback.

**Design decisions (verifier: scrutinize these):**
- **One deploy, not two.** The prune, teardown, and migration all ship on the same Worker in the Task 3 Step 8 `pnpm run deploy`. Task 4 is the consolidated verification gate + live confirmation + rollback — it does NOT deploy again unless a fix required a re-commit after Step 8.
- **Engine byte-identical at every boundary** is re-asserted here as the final gate (`git diff --stat -- packages/engine` empty), plus a full two-project suite + typecheck.

- [ ] **Step 1: Final whole-suite gate (backend scope)**

```bash
pnpm --filter @kerala28/server test        # BOTH vitest projects green (tests/** + tests-db/**)
pnpm --filter @kerala28/server typecheck   # tsc clean
git diff --stat -- packages/engine         # MUST be empty — engine READ-ONLY
pnpm --filter @kerala28/server exec wrangler deploy --dry-run --env production   # parses; v2 present
```
Expected: all green; engine diff empty; dry-run clean. e2e is unaffected (backend/infra change; no web or gameplay-protocol change). Optionally `pnpm --filter @kerala28/web build` (should be trivially green — no web change).

- [ ] **Step 2: Confirm the branch is fully pushed**

```bash
git status --short                                                   # clean
git log --oneline origin/feat/do-storage-cleanup..feat/do-storage-cleanup   # empty (all pushed)
```

- [ ] **Step 3 (owner, post-deploy): live verification**

After the Task 3 Step 8 deploy:
- **Bounded live storage:** start a game and, mid-hand, confirm the DO holds only unflushed `ev:` + the current snapshot (the `ev:` prefix shrinks after each hand-boundary flush, never grows unbounded).
- **Finished tables shrink:** play a table to a winner, close all clients, wait past the grace window (≥ 5 min), and confirm that table's `GameTableV2` object storage is reclaimed (namespace object count for it returns to empty; `wrangler tail` shows no teardown error).
- **Matchmaker untouched:** ranked queue → match still seats a table (the `MATCHMAKER` singleton and its alarm are unaffected).
- **Account storage metric** trends flat/down (no longer climbing), confirming the leak is closed and the backlog reaped.

- [ ] **Step 4: Open the PR**

Follow superpowers:finishing-a-development-branch to open a PR from `feat/do-storage-cleanup` → `main`.

#### Rollback note

- **Teardown/prune are additive to `table-do.ts`.** To revert BEHAVIOUR without a DB/migration change: `git revert` the Task 1 + Task 2 commits and `pnpm run deploy`. The `ev:` log then re-accumulates (leak returns) but nothing is destroyed; live games are unaffected.
- **The migration (`v2`) is NOT reversible — the old `GameTable` namespace and its data are permanently tombstoned** (`deleted_classes` is a hard delete, not soft — migration.md §1). Rolling back the code (renaming `GameTableV2` → `GameTable`) WITHOUT a new migration would re-point the binding to the tombstoned `v1` `GameTable` class, which no longer routes — do NOT do this. If a rename must be undone, append a FURTHER migration tag (e.g. `v3` `new_sqlite_classes: ["GameTable"]` + rename the code class back) — never edit `v1`/`v2` in place. Since the backlog was disposable pre-launch test data (spec R3) and durable history lives in Postgres, no data recovery is needed or possible.
- **Emergency "stop tearing down" without a full revert:** temporarily disable teardown by making `provablyDone()` return `false` (one-line guard) and redeploy — the prune keeps bounding storage while teardown is paused. Re-enable after diagnosis.

---

## Summary

Four tasks on the existing `feat/do-storage-cleanup` branch (spec already committed): (1) **PRUNE** flushed `ev:` keys inside `flushEvents` (advance+persist `flushedSeq` first, delete only `seq <= flushedSeq` from the pre-flush snapshot — retry-safe, self-healing); (2) **TEARDOWN** via an idle-teardown deadline multiplexed into the single DO alarm slot, firing `deleteAll()` only when the provably-done predicate holds past grace (persisted `doneSince`, OPEN-socket liveness, `resetInMemory` after wipe); (3) **RECLAIM** the backlog with a `v2` `deleted_classes: GameTable` + `new_sqlite_classes: GameTableV2` migration across all env blocks, `Matchmaker` untouched; (4) **VERIFY + rollout** with a consolidated green gate, live confirmation, and rollback. `packages/engine` byte-identical throughout; no protocol/client change; free-tier; no new deps.
