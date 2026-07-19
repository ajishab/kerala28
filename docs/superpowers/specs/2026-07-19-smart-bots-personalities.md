# Smarter bots + personalities + random per-game assignment

**Date:** 2026-07-19 · engine (bot AI only) + server (table setup) · owner request.

## Goal
Make the bots smarter, give them three distinct personalities (**Bold**, **Sharp**, **Wildcard**), and assign a random name + personality to each bot **per game**. Also add a regression test locking the already-correct starting-player rotation.

## Current state (confirmed in code)
- **Bot AI:** `packages/engine/src/bot.ts` → `chooseBotMove(view, legal)`. One shared deterministic heuristic; all four bots play identically, no variety. Called from `packages/server/src/table-do.ts:453` and `:616`.
- **Names:** `BOT_NAMES = ['Pathrose','Thankachen','Kuriakose','Thankamma']`, assigned `BOT_NAMES[i]` by seat index (`table-do.ts:302`) — fixed, never shuffled. `StoredSeat` (table-do.ts:44) has no personality field.
- **Rotation:** ALREADY correct — `applyHandScore` does `s.dealer = nextSeat(s.dealer)` each hand (`engine.ts:238`), opener/first-bidder = `nextSeat(dealer)` (`deal.ts:12`), opening lead goes to the opener not the bidder (`engine.ts:96`), and rematches keep the deal passing. Needs only a regression test, no behavior change.
- **RNG:** `packages/engine/src/rng.ts` provides pure `seedFrom`/`nextFloat`/`shuffle` — use these for DETERMINISTIC bot variance (keeps games replayable + tests stable). `SeatView` (redact.ts) is the only thing a bot may see.

## Requirements
1. **Smarter shared play** (applies to all personalities as the baseline): better bid valuation (honours, trump length, seat/position), partner-aware card play (don't overtrump or waste points over your own partner; lead toward partner's strength), trump conservation, endgame point-awareness (track captured points / tricks left), smarter CALL_TRUMP timing. Must remain a fast synchronous heuristic — no search/lookahead heavy enough to add latency.
2. **Three personalities**, each a profile tuning the shared play:
   - **Sharp** — the strongest, balanced play: best valuation, good partner coordination, low variance. (This is the improved baseline.)
   - **Bold** — aggressive: higher bid ceiling, calls trump earlier, leads strong / hunts points, presses. Punishes timid play but overreaches.
   - **Wildcard** — high variance: sometimes overbids, sometimes makes a bold/suboptimal-but-plausible play; uses the seeded RNG to occasionally deviate from the "best" move. Unpredictable but never illegal.
3. **Random per-game assignment:** each game, shuffle the bot names and assign each bot a random personality (independent draws — a game can have two Bolds). Applies to BOTH the `handleFillBots` path and the rated-match fill path. Store the personality on `StoredSeat` and thread it (plus a deterministic per-bot seed) into `chooseBotMove` at both call sites. Expand the name pool (~10–12 Kerala names) so games feel varied.
4. **Rotation regression test** (engine): assert the dealer/opener advances each hand within a match and keeps passing across a rematch. No behavior change.

## Invariants / constraints (load-bearing)
- **A bot MUST always return a move from `legal`.** This is the safety-critical property — an illegal move freezes a live game. Heaviest verification: a property test that, for many random game states across ALL personalities and seeds, `chooseBotMove` returns a member of `legal` (extend `properties.test.ts`/`bot.test.ts`). When a personality's "preferred" move isn't legal, it must fall back to a legal one.
- **Fairness:** a bot may read ONLY the redacted `SeatView` (its own hand + public table state) — never hidden hands. No cheating.
- **Engine RULES unchanged:** only `bot.ts` (the AI) + its call plumbing + `StoredSeat` change. `engine.ts`, `deal.ts`, `redact.ts`, `legal.ts`, `scoring.ts` stay byte-identical in behavior; the **redaction property test (`redact.test.ts`) must stay green** (security-critical). The rotation test is additive.
- **Determinism:** bot variance is seeded via the engine's pure RNG (server derives a stable per-bot/per-decision seed from the game seed + context), so a game replays identically and tests are deterministic. No `Math.random` in the engine.
- **Backward-compatible signature:** `chooseBotMove` gains the personality/seed as parameters with a sane default (Sharp, no variance) so existing engine tests/call sites either keep working or are updated deliberately.
- Free-tier, no new deps, fast (synchronous, ~sub-ms per move — bots already think on a `BOT_THINK_MS = 650` timer, so latency budget is generous but keep it cheap).

## Success criteria
- Bots visibly play better and the three personalities are distinguishable (Bold bids higher than Sharp on the same hand; Wildcard varies with seed; all legal). Names + personalities differ game to game. The always-legal property test passes across all personalities/seeds. Rotation test passes. Whole engine + server suite green (incl. redaction test), engine rules byte-identical, deploy + a live sanity game.
