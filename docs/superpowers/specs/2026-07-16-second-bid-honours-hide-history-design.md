# Second bid ("Go to Honours?"), Honours label, hide history in-match (round 8 spec)

**Date:** 2026-07-16 · **Owner feedback round 8** · Ruleset accuracy pass against the standard 28 rules ([pagat.com](https://www.pagat.com/jass/28.html)).

## Why

Owner review + a rules lookup surfaced three items:

1. **History is always visible during play.** Remembering what was played is part of the game's skill/fun. Hide the trick/hand history during a live match; reveal it only when the match is over.
2. **"Honours" is invisible.** The standard rules name the **20–24 bid range** "Honours" (win +2 / lose 3). Kerala28 already **scores** this tier correctly — but nothing in the UI ever calls it "Honours," so it looked missing. Add the label; no scoring change.
3. **The second bid is missing.** Standard 28 has a limited re-bid after the second deal: *"the final bidder or the bidder's partner may increase the bid if they wish, but if they do so the new bid must be at least 24."* Kerala28 goes straight from setting trump to play with no raise window. Add it.

## What (requirements)

### R1 — Hide the Moves history during play (client only)
- While the match is live (`phase !== 'match_complete'` / `winner === null`), the SidePanel shows **only the Info tab**; the **Moves tab** (per-hand results and per-trick cards) is hidden — tab button and content both.
- At **match-complete**, the Moves tab reappears with the full history to review.
- Purely presentation: no server/engine change. The reducer keeps accumulating history throughout (it's just not shown). Tab default is Info during play; Moves may auto-select at match end.

### R2 — "Honours" label on 20–24 bids (client only)
- **No scoring change** — the engine's tiers already match the standard: bid ≤19 → +1/−2, **20–24 → +2/−3 (Honours)**, ≥25 → +3/−4, then cot doubles.
- Surface the word **"Honours"** wherever a 20–24 bid/contract is shown to a human: the live contract display (StatusStrip) and the hand-result line (HandResult overlay + the Moves history row once revealed). Derived purely from `bid >= 20 && bid <= 24` — no new engine data.

### R3 — Second bid: "Go to Honours?" (engine + server + client + protocol)
The load-bearing feature. A raise window opens **after** the concealed trump is set and the final 4 cards are dealt (all 8 in hand), **before** the first trick.

**Engine state machine.** Currently `applyTrumpSelection` sets `phase = 'playing'` after the second deal. Insert a new phase:
- New `Phase` value **`'second_bid'`**.
- After the second deal: if `highBid.value < 28`, set `phase = 'second_bid'`, `turn = highBid.seat` (the winning bidder). If `highBid.value === 28`, skip straight to `'playing'` as today (no room to raise).
- New `Move`s: **`{ type: 'RAISE'; seat; value }`** and **`{ type: 'DECLINE'; seat }`**.
- New handler `applySecondBid`:
  - **RAISE**: `value` must be an integer in `[max(24, highBid.value + 1) .. 28]`. Set `highBid.value = value` (the contract's `seat` stays the original bidder, so `bidderTeam`/scoring are unaffected by which teammate raised). Emit a **public** `raised` event. Transition to `'playing'` (`trickLeader = nextSeat(dealer)`, `turn = trickLeader`). One raise ends the window.
  - **DECLINE**: if the decliner is the **bidder** (`turn === highBid.seat`), pass the option to the **partner** (`turn = (highBid.seat + 2) % 4`), phase stays `'second_bid'`. If the decliner is the **partner**, transition to `'playing'`. Decline is silent (the view/phase delta is enough; no banner).
  - Turn enforcement (`move.seat === s.turn`, already in `applyMove`) guarantees only the bidder then the partner can act; opponents never get a turn.
- New `GameEvent` **`{ type: 'raised'; seat; value }`** — visible to **all** players (public contract change). Redaction: no hidden information (trump stays concealed; the raise is about the public bid).
- `legalMoves` for `'second_bid'`: for the turn seat, `RAISE` (with the valid value range) and `DECLINE`; empty for everyone else.
- `viewFor`/redact: expose `phase = 'second_bid'`, `turn`, and the unchanged concealed-trump state; the acting player's `legal` carries the raise option.

**Server (table-do).**
- **Turn timer**: arm the turn timer for `'second_bid'` like other phases; on timeout, the server injects a **`DECLINE`** for the turn seat (never a raise — a timeout must not raise someone's stakes).
- **Bots**: `chooseBotMove` handles `'second_bid'` by returning **`DECLINE`** (bots never raise this round; a heuristic can come later). `runBots` drives bot bidder/partner through the window.
- The move route already forwards parsed moves to the engine; `parseClientMsg` (server protocol) must accept `RAISE`/`DECLINE`.

**Client.**
- Protocol: `packages/web/src/protocol.ts` re-exports `Move`/`SeatView`/`GameEvent` from `@kerala28/engine` and serializes moves verbatim (no move-type whitelist), so `RAISE`/`DECLINE` and `phase: 'second_bid'` flow through automatically — **no web/protocol edit needed** (type-parity is preserved). The engine and the *server* protocol allowlist are the only move-type edits.
- New sheet **`SecondBidSheet`** ("Go to Honours?"), shown when `phase === 'second_bid'` **and** it is your turn (your `legal` offers RAISE/DECLINE): a **Yes/No** — **Yes** reveals a small stepper (min = `max(24, currentBid+1)`, max = 28, default = min) then submits `RAISE`; **No** submits `DECLINE`. Non-acting players see a quiet "second bid…" status, not the sheet.
- **Notification**: the `raised` event becomes a cue/banner for **all four players** — e.g. *"Pathrose goes to Honours — 24"* (`cueText`). This satisfies the owner's "all players should be notified."
- `tableStore`: the new phase/events flow through the existing reducer; `raised` is added as a cue (like `bid`). No snapshot-truth changes.

## Constraints (standing design laws)
- Snapshot stays the sole truth; server-authoritative. The redaction invariant (property-tested over random matches) must still hold with the new phase/event — the `raised` event and `second_bid` view leak nothing hidden.
- Engine changes carry exhaustive unit tests (the ruleset's testing bar): second-bid legality (only bidder then partner; RAISE range `[max(24,bid+1)..28]`; DECLINE ordering; skip when bid = 28; scoring uses the raised value across all tiers incl. cot); property tests keep passing.
- No new dependencies; tap targets ≥44px; two-reds rule; reduced-motion; no new looping animations. Changed/added testids update every consumer incl. e2e.
- Bots and turn timers must drive `'second_bid'` to resolution so a table never wedges (e2e bot games pass through the window).

## Out of scope
- Bot raise heuristics (bots always decline this round). Opponent re-bidding (standard: only the bidder's side). Any change to the 14–24 scoring tiers. Thani/last-trick rules.

## Success criteria
1. During a live match the Moves history is hidden (Info tab only); it appears at match end.
2. A 20–24 bid/contract reads as "Honours" in the contract and hand-result displays; scoring unchanged.
3. After the second deal, the bidder (then partner) is offered "Go to Honours?" and may raise once to ≥24; a raise notifies all four players; the raised value scores via the existing tiers.
4. Bots and turn timeouts pass through the second-bid window cleanly (auto-decline); full unit + e2e suites green vs staging; live verification on kerala28.com.
