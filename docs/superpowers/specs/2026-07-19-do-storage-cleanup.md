# GameTable Durable Object storage leak — prune + teardown + reclaim

**Date:** 2026-07-19 · server/DO only · triggered by a Cloudflare "exceeded Durable Object storage" notification.

## Diagnosis (confirmed in code)
DOs are SQLite-backed (`wrangler.jsonc` migration v1 `new_sqlite_classes: ["GameTable","Matchmaker"]`). The `GameTable` DO leaks storage two ways:
1. **`ev:` event log is never pruned.** `persist()` (`packages/server/src/table-do.ts:553`) writes a new `ev:<seq>` key per move batch. `flushEvents()` (`table-do.ts:647`) copies them to Postgres (`insertGameEvents`) and advances `flushedSeq`, but **never deletes the flushed `ev:` keys** — the full move-by-move log accumulates forever, per game. (It also re-`list`s every `ev:` key on every flush → O(n) slowdown as the log grows.)
2. **DO storage is never torn down.** No `deleteAll()` anywhere. When a match ends, the table's `config`/`seats`/`state`/`seq`/`timers`/`flushedSeq`/all `ev:*` persist permanently. One DO per table code ever created → every test game across the dev rounds still occupies storage. (The Postgres anon-cleanup we shipped 2026-07-18 swept DB rows only — DO storage is a separate store.)

The `Matchmaker` DO is NOT a contributor (alarm-only, no accumulating keys).

## Requirements
1. **Prune after flush:** once `flushEvents` has durably written a batch to Postgres and advanced `flushedSeq`, delete those `ev:` keys from DO storage. Never delete an unflushed batch (the retry-on-failure semantics — `flushedSeq` only advances on success — must be preserved, so a failed flush still retries every event). The `ev:` log must remain complete-until-flushed.
2. **Teardown on finish:** when a table is genuinely done — match over (`state.winner !== null`), all events flushed (`flushedSeq === seq`), no active client connections, and past the reconnect/rematch grace window — reclaim its storage (`deleteAll()` or equivalent). It must be **impossible** to wipe a game that is in-progress, mid-flush, still has (or could imminently regain) a connected client, or whose rematch/reconnect path still needs the DO. Prefer an alarm-scheduled idle teardown over an inline one.
3. **Reclaim the existing backlog:** the already-accumulated storage lives in idle `GameTable` DOs that cannot be enumerated. Since the app is pre-launch (all DO data is disposable test data), wipe `GameTable` DO storage via a Cloudflare DO migration (research the exact correct mechanism — e.g. rename the class in code + `deleted_classes` the old name + `new_sqlite_classes` the new name, updating the `GAME_TABLE` binding), leaving `Matchmaker` untouched. Migrations are top-level → apply to every env.

## Constraints
- **Correctness-critical:** a teardown/prune bug can destroy a live game's state or lose an unflushed durable event. Heaviest adversarial verification. When uncertain, keep data.
- The `ev:` DO log is read ONLY by `flushEvents` (verify) — live reconnect replays the `state` snapshot, not `ev:`. Pruning flushed `ev:` must not break reconnect, mid-game replay, or the DB audit/replay log (which lives in Postgres and is the source of truth).
- `packages/engine` is READ-ONLY. No protocol/client change. Free-tier only (~$0). No new deps.
- DO migrations: append a new tag; never edit v1 in place. The class rename must keep the DO fully functional (bindings, `blockConcurrencyWhile` restore path, alarms).
- Must not regress the existing DO lifecycle: create → seat → bid/play → finalizeMatch (rated + records flush) → rematch (successor table) → reconnect grace → bot takeover/abandonment.

## Success criteria
- A live/in-progress table's DO storage is bounded (only unflushed `ev:` + current snapshot); a finished, idle, fully-flushed table reclaims its storage automatically; the existing test-data backlog is wiped by the migration; `Matchmaker` unaffected. Whole server suite + typecheck green; engine byte-identical; deploy attaches the new migration; a live check shows storage no longer climbing and finished tables shrinking.
