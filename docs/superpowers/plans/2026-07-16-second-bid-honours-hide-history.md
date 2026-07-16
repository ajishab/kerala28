# Kerala28 — Second bid ("Go to Honours?"), Honours label, hide-history (round 8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Branch:** `feat/second-bid-honours` cut from `main`.

**Goal:** Three owner-feedback / ruleset-accuracy items (spec `docs/superpowers/specs/2026-07-16-second-bid-honours-hide-history-design.md`):
- **R1** — hide the Moves history during a live match, reveal it at match-complete (web only).
- **R2** — surface the word "Honours" on 20–24 bids/contracts (web only; **no scoring change**).
- **R3** — the load-bearing feature: a post-deal raise window. After the concealed trump is set and the final 4 cards dealt, if `highBid.value < 28` the **bidder** (then, if they decline, their **partner**) may **RAISE once** to a value in `[max(24, bid+1) .. 28]`, or **DECLINE**. One RAISE ends the window; both DECLINE → play. `raised` is a public event that notifies all four players. Engine + server + protocol + client.

**Architecture:** The engine gains a new `Phase = 'second_bid'` slotted between `trump_selection` and `playing`, two new `Move`s (`RAISE`/`DECLINE`), and one new public `GameEvent` (`raised`). Scoring is untouched — a RAISE mutates `highBid.value` in place and leaves `highBid.seat` = the original bidder, so `bidderTeam` and the existing tier ladder (`bid<=19 → +1/-2`, `20-24 → +2/-3`, `>=25 → +3/-4`, cot doubles) read the raised value with zero edits. The server is phase-agnostic for timers/bots/broadcast — the ONLY server change is one line in `parseClientMsg`'s move allowlist; bots decline via `chooseBotMove`, and turn timeouts inject a DECLINE for free through the existing `chooseBotMove` auto-play path. The client's `protocol.ts` re-exports `Move`/`SeatView`/`GameEvent` from `@kerala28/engine`, so RAISE/DECLINE/`raised`/`second_bid` flow into the web types with no protocol edit; the visible client work is a `SecondBidSheet`, a `raised` cue banner, the hidden-Moves gating in `SidePanel`, and the "Honours" label derivation.

**Tech Stack:** TypeScript 5 (strict), pnpm workspace, Vitest; engine is zero-dependency and pure. Server = Cloudflare Durable Object + `@cloudflare/vitest-pool-workers`. Web = Preact + Vite, vitest + @testing-library/preact (jsdom), Playwright e2e. No new dependencies.

## Global Constraints (standing design laws — binding, restated verbatim)

- **Snapshot is the sole truth; server-authoritative.** The redaction invariant is PROPERTY-TESTED over random full matches (`packages/engine/tests/redact.test.ts`) — the new `second_bid` phase and `raised` event must leak NOTHING hidden (trump stays concealed; the raise is public). Every `state`/`events` frame replaces `view`/`seats`/`legal` wholesale; presentation state lives beside the snapshot and never delays authoritative application.
- **The engine is the most test-critical package:** every new phase/move/legality path gets exhaustive unit tests; existing property tests must still pass.
- **Scoring is UNCHANGED (R2 is a UI label only):** `bid <= 19 → +1/-2`, `20-24 → +2/-3` (Honours), `>= 25 → +3/-4`, cot doubles. A raised bid flows through the SAME tiers.
- **Bots and turn timers MUST drive `second_bid` to resolution** (bot → DECLINE; timeout → DECLINE, never a raise) so a table never wedges.
- **No new dependencies; tap targets >= 44px; two-reds rule; reduced-motion; no new looping animations.** Every changed/added testid updates every consumer including e2e specs.
- **server/engine are NOT read-only this round** (they change) but changes stay minimal and correct; the client hide-history + Honours-label parts touch web only.
- Engine code must never use `Math.random`, `Date.now`, `new Date()`, or any I/O. `applyMove` clones its input and never mutates it.
- Every task: TDD (failing test first) where a new behavior is added, then implement, then run the scoped suite green, then commit. Conventional commits.

## Exhaustive switches / union sites touched (call-outs)

| Site | File:line | Kind | Change |
|---|---|---|---|
| `Phase` union | `packages/engine/src/state.ts:3` | union | add `'second_bid'` |
| `Move` union | `state.ts:57-63` | union | add `RAISE`, `DECLINE` |
| `GameEvent` union | `state.ts:44-55` | union | add `raised` |
| `applyMove` dispatch | `engine.ts:16-25` | **switch w/ `default: err('bad_phase')`** | add `case 'second_bid'` — **omitting it silently wedges the table** |
| `applyTrumpSelection` | `engine.ts:78-82` | transition | branch to `second_bid` unless bid=28 |
| `legalMoves` | `legal.ts:5-14` | candidate list + filter | add `DECLINE` + `RAISE 24..28` candidates |
| `chooseBotMove` | `bot.ts:50-91` | priority ladder | add DECLINE rung (also powers timeout auto-DECLINE) |
| `MOVE_TYPES` | `packages/server/src/protocol.ts:44` | runtime allowlist Set | add `'RAISE'`, `'DECLINE'` |
| `cueText` | `packages/web/src/components/TrickArea.tsx:32-56` | **exhaustive `switch(e.type)`, NO `default`** | add `case 'raised'` — **compile error until added** |
| `UpdateGateState.phase` | `packages/web/src/sw-pure.ts:32` | hand-written string-literal union | add `'second_bid'` — type-sync with `view.phase` |
| `soundForEvent` | `packages/web/src/sound.ts:15-30` | `switch` **with `default: null`** | safe (no edit needed) |
| `tableStore` event fold | `packages/web/src/tableStore.ts:194-214` | if/else-if with catch-all `else` | safe — `raised` becomes a cue automatically |
| `eventVisibleTo` / `viewFor` | `packages/engine/src/redact.ts:24-54` | — | **no change** — `raised` is non-`dealt` (public); `phase`/`turn`/concealed-trump copied verbatim |
| web `protocol.ts` `Move`/`SeatView`/`GameEvent` | imported from `@kerala28/engine` | — | **no change** — engine union flows through; `type-parity.test.ts` holds automatically |

## Testids added / changed — every consumer listed

| Testid | Owner | Consumers (all updated in the same task) |
|---|---|---|
| `second-bid-sheet` (new) | `SecondBidSheet.tsx` | `Table.tsx` render site; `tests/interactions.test.tsx` (Task 3); e2e is affordance-driven (uses the buttons below) |
| `second-bid-yes` (new) | `SecondBidSheet.tsx` | `tests/interactions.test.tsx` (Task 3) |
| `second-bid-no` (new) | `SecondBidSheet.tsx` | `tests/interactions.test.tsx` (Task 3); `e2e/helpers.ts` `playToMatchEnd` branch (Task 3) → consumed by `e2e/bot-game.spec.ts`, `e2e/sw-lifecycle.spec.ts` |
| `second-bid-value` / `second-bid-minus` / `second-bid-plus` / `second-bid-send` (new) | `SecondBidSheet.tsx` | `tests/interactions.test.tsx` (Task 3) |
| `panel-tab-moves` (visibility now conditional) | `SidePanel.tsx` | `tests/history-panel.test.tsx` (Task 4), `e2e/mobile.spec.ts` (Task 4) — both updated to expect it absent mid-match, present at match end |
| `bid-cell` (text now carries optional " (Honours)") | `StatusStrip.tsx` | `tests/table-render.test.tsx` (Task 4) — existing `Bid 16 — You` assert unaffected (16<20); new 20–24 case added |

---

### Task 1: ENGINE — `second_bid` phase, RAISE/DECLINE moves, `raised` event

**Files:**
- Modify: `packages/engine/src/types.ts` (add `partnerOf`)
- Modify: `packages/engine/src/state.ts` (unions)
- Modify: `packages/engine/src/engine.ts` (transition + `applySecondBid` + `enterPlaying`)
- Modify: `packages/engine/src/legal.ts` (RAISE/DECLINE candidates)
- Modify: `packages/engine/src/bot.ts` (DECLINE rung)
- Modify: `packages/engine/tests/helpers.ts` (`toPlaying` drives through the window)
- Modify: `packages/engine/tests/trump-selection.test.ts` (post-SET_TRUMP is now `second_bid`)
- Test: `packages/engine/tests/second-bid.test.ts` (new — exhaustive)
- Modify (client typecheck-unblockers, so the whole tree still compiles at this boundary): `packages/web/src/components/TrickArea.tsx` (`cueText` `raised` case), `packages/web/src/sw-pure.ts` (phase literal)

**Interfaces produced:**
- `Phase` gains `'second_bid'`; `Move` gains `{ type: 'RAISE'; seat: Seat; value: number }` and `{ type: 'DECLINE'; seat: Seat }`; `GameEvent` gains `{ type: 'raised'; seat: Seat; value: number }`.
- `partnerOf(s: Seat): Seat = (s+2)%4`.
- `applyTrumpSelection`: after the second deal, `highBid.value < 28` → `phase='second_bid'; turn=highBid.seat`; else → play as today.
- `applySecondBid(s, move, events)`: RAISE (range `[max(24,bid+1)..28]`, mutates `highBid.value`, keeps `highBid.seat`, emits public `raised`, → play), DECLINE (bidder → partner, phase stays; partner → play).
- `legalMoves` in `second_bid`: turn seat gets `DECLINE` + `RAISE` per valid value; everyone else `[]`.
- `chooseBotMove` returns DECLINE in `second_bid`.

- [ ] **Step 1: Write the failing exhaustive test file**

`packages/engine/tests/second-bid.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { chooseBotMove } from '../src/bot';
import { eventVisibleTo, viewFor } from '../src/redact';
import { partnerOf } from '../src/types';
import { mustOk, toTrumpSelection } from './helpers';
import type { GameState } from '../src/state';
import type { CardId, Seat } from '../src/types';

const CARD_RE = /(J|9|A|10|K|Q|8|7)[SHDC]/;

/** Drive to the second-bid window: seat 1 is the bidder (toTrumpSelection),
 *  set trump with bid < 28 → phase 'second_bid', turn = bidder (seat 1). */
function toSecondBid(seed: string, bidValue = 14): GameState {
  const s = toTrumpSelection(seed, bidValue);
  const card = s.hands[1][0] as CardId;
  return mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card })).state;
}

describe('second bid — entering the window', () => {
  it('opens after the second deal when the winning bid < 28 (turn = bidder)', () => {
    const s = toSecondBid('sb-open', 14);
    expect(s.phase).toBe('second_bid');
    expect(s.turn).toBe(1); // the winning bidder
    expect(s.highBid).toEqual({ seat: 1, value: 14 });
    // concealed trump + full deal are already in place and untouched
    expect(s.hands[1]).toHaveLength(7);
    expect(s.hands[0]).toHaveLength(8);
    expect(s.trumpCard).not.toBeNull();
    expect(s.trumpRevealed).toBe(false);
  });

  it('skips straight to playing when the bid is 28 (no room to raise)', () => {
    const s = toSecondBid('sb-skip', 28);
    expect(s.phase).toBe('playing');
    expect(s.trickLeader).toBe(1); // nextSeat(dealer=0)
    expect(s.turn).toBe(1);
  });
});

describe('second bid — RAISE', () => {
  it('accepts a raise in [max(24,bid+1)..28] and enters play with the raised contract', () => {
    const s = toSecondBid('sb-raise', 14);
    const { state, events } = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 }));
    expect(state.highBid).toEqual({ seat: 1, value: 24 }); // seat unchanged, value raised
    expect(state.phase).toBe('playing');
    expect(state.trickLeader).toBe(1);
    expect(state.turn).toBe(1);
    expect(events).toContainEqual({ type: 'raised', seat: 1, value: 24 });
  });

  it('enforces the raise range (min = max(24, bid+1), max = 28, integers only)', () => {
    const lo = toSecondBid('sb-lo', 14); // min = 24
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 23 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 29 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 24.5 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(lo, { type: 'RAISE', seat: 1, value: 24 })).toMatchObject({ ok: true });

    const hi = toSecondBid('sb-hi', 25); // min = max(24,26) = 26
    expect(applyMove(hi, { type: 'RAISE', seat: 1, value: 25 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(hi, { type: 'RAISE', seat: 1, value: 26 })).toMatchObject({ ok: true });

    const top = toSecondBid('sb-top', 27); // only 28 legal
    expect(applyMove(top, { type: 'RAISE', seat: 1, value: 27 })).toMatchObject({ ok: false, error: 'invalid_raise' });
    expect(applyMove(top, { type: 'RAISE', seat: 1, value: 28 })).toMatchObject({ ok: true });
  });
});

describe('second bid — DECLINE ordering', () => {
  it('bidder declines → the option passes to the partner, phase stays second_bid', () => {
    const s = toSecondBid('sb-dec', 14);
    const { state } = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 }));
    expect(state.phase).toBe('second_bid');
    expect(state.turn).toBe(partnerOf(1)); // seat 3
  });

  it('partner declines → play begins', () => {
    let s = toSecondBid('sb-dec2', 14);
    s = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state; // → partner (seat 3)
    const { state } = mustOk(applyMove(s, { type: 'DECLINE', seat: 3 }));
    expect(state.phase).toBe('playing');
    expect(state.trickLeader).toBe(1);
    expect(state.turn).toBe(1);
  });

  it('the partner may raise after the bidder declines — the contract seat stays the ORIGINAL bidder', () => {
    let s = toSecondBid('sb-dec3', 14);
    s = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state; // turn → seat 3
    const { state, events } = mustOk(applyMove(s, { type: 'RAISE', seat: 3, value: 25 }));
    expect(state.highBid).toEqual({ seat: 1, value: 25 }); // bidder still seat 1 → bidderTeam unchanged
    expect(events).toContainEqual({ type: 'raised', seat: 3, value: 25 }); // but the RAISER is seat 3
    expect(state.phase).toBe('playing');
  });

  it('only the bidder then the partner may act — opponents never get a turn', () => {
    const s = toSecondBid('sb-turn', 14); // turn = seat 1
    for (const seat of [0, 2, 3] as Seat[]) {
      expect(applyMove(s, { type: 'DECLINE', seat })).toMatchObject({ ok: false, error: 'not_your_turn' });
      expect(applyMove(s, { type: 'RAISE', seat, value: 24 })).toMatchObject({ ok: false, error: 'not_your_turn' });
    }
    // after the bidder declines, turn = seat 3; seat 0/1/2 are now out of turn
    const s2 = mustOk(applyMove(s, { type: 'DECLINE', seat: 1 })).state;
    for (const seat of [0, 1, 2] as Seat[]) {
      expect(applyMove(s2, { type: 'DECLINE', seat })).toMatchObject({ ok: false, error: 'not_your_turn' });
    }
  });

  it('rejects non-window moves inside second_bid', () => {
    const s = toSecondBid('sb-bad', 14);
    expect(applyMove(s, { type: 'BID', seat: 1, value: 20 })).toMatchObject({ ok: false, error: 'bad_phase' });
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: s.hands[1][0]! })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});

describe('second bid — legalMoves', () => {
  it('turn seat gets DECLINE + RAISE(valid range); every other seat gets []', () => {
    const s = toSecondBid('sb-legal', 14); // turn = seat 1, min raise = 24
    const mine = legalMoves(s, 1);
    expect(mine.some((m) => m.type === 'DECLINE')).toBe(true);
    const raises = mine.filter((m) => m.type === 'RAISE').map((m) => (m as { value: number }).value).sort((a, b) => a - b);
    expect(raises).toEqual([24, 25, 26, 27, 28]);
    for (const seat of [0, 2, 3] as Seat[]) expect(legalMoves(s, seat)).toEqual([]);
  });

  it('the raise range shrinks as the current bid rises', () => {
    const s = toSecondBid('sb-legal2', 26); // min raise = max(24,27) = 27
    const raises = legalMoves(s, 1).filter((m) => m.type === 'RAISE').map((m) => (m as { value: number }).value).sort((a, b) => a - b);
    expect(raises).toEqual([27, 28]);
  });
});

describe('second bid — bots and redaction', () => {
  it('a bot always DECLINEs in the window (never raises the stakes)', () => {
    const s = toSecondBid('sb-bot', 14);
    const move = chooseBotMove(viewFor(s, 1), legalMoves(s, 1));
    expect(move).toEqual({ type: 'DECLINE', seat: 1 });
  });

  it('leaks nothing hidden: trump concealed to non-bidders; raised event is public and card-free', () => {
    const s = toSecondBid('sb-redact', 14);
    const trump = s.trumpCard!;
    expect(viewFor(s, 1).myTrumpCard).toBe(trump); // bidder sees own concealed card
    for (const seat of [0, 2, 3] as Seat[]) {
      const v = viewFor(s, seat);
      expect(v.myTrumpCard).toBeNull();
      expect(v.trumpSuit).toBeNull();
      expect(JSON.stringify(v)).not.toContain(trump);
      expect(v.phase).toBe('second_bid');
    }
    const { events } = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 }));
    const raised = events.find((e) => e.type === 'raised')!;
    expect(raised).toEqual({ type: 'raised', seat: 1, value: 24 });
    for (const seat of [0, 1, 2, 3] as Seat[]) expect(eventVisibleTo(raised, seat)).toBe(true); // public to all
    expect(JSON.stringify(raised)).not.toMatch(CARD_RE); // no card, no trump
  });
});

describe('second bid — scoring uses the raised value across the tiers', () => {
  it('a raise to 24 scores in the 20–24 Honours tier (+2/-3), possibly cot-doubled', () => {
    let s = toSecondBid('sb-score', 14);
    s = mustOk(applyMove(s, { type: 'RAISE', seat: 1, value: 24 })).state;
    expect(s.highBid).toEqual({ seat: 1, value: 24 });
    // play the whole hand with bots; the RAISE is done, so no wedge
    let scored: Extract<import('../src/state').GameEvent, { type: 'hand_scored' }> | undefined;
    let guard = 0;
    while (scored === undefined && s.phase !== 'match_complete' && guard++ < 300) {
      const move = chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn));
      const r = mustOk(applyMove(s, move));
      s = r.state;
      scored = r.events.find((e) => e.type === 'hand_scored') as typeof scored;
    }
    expect(scored).toBeDefined();
    expect(scored!.result.bid).toBe(24); // scoreHand read the RAISED value
    // base tier for 20–24 is +2 (made) / -3 (failed); cot doubles it
    expect(scored!.result.made ? [2, 4] : [-3, -6]).toContain(scored!.result.delta);
  });
});
```

- [ ] **Step 2: Update the existing helper and the trump-selection test that now break**

`packages/engine/tests/helpers.ts` — `toPlaying` must drive DECLINE→DECLINE through the window (bid 14 < 28) so it still returns a genuine `'playing'` state (bidder seat 1, partner seat 3). Replace the `toPlaying` function:
```ts
export function toPlaying(seed: string, bidValue = 14) {
  const s = toTrumpSelection(seed, bidValue);
  const card = s.hands[1][0] as CardId;
  let st = mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card })).state;
  if (st.phase === 'second_bid') {
    // decline the raise window: bidder (seat 1) then partner (seat 3) → playing
    st = mustOk(applyMove(st, { type: 'DECLINE', seat: 1 })).state;
    st = mustOk(applyMove(st, { type: 'DECLINE', seat: 3 })).state;
  }
  return st;
}
```
(The `if` guard leaves the bid-28 path — which skips straight to `'playing'` — untouched. `fixedState` builds on `toPlaying('fix-base')`, so this keeps `play.test.ts` / `scoring.test.ts` / `call-trump.test.ts` valid.)

`packages/engine/tests/trump-selection.test.ts` — the "enters playing phase" case now lands in `second_bid`. Replace that `it` block (lines 12–27) with:
```ts
  it('conceals the card, deals the second four, opens the second bid (bid < 28)', () => {
    const s = toTrumpSelection('ts-1');
    const card = s.hands[1][0]!;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card }));
    expect(s2.trumpCard).toBe(card);
    expect(s2.trumpRevealed).toBe(false);
    expect(s2.hands[1]).not.toContain(card);
    expect(s2.hands[1]).toHaveLength(7); // 4 - 1 + 4
    expect(s2.hands[0]).toHaveLength(8);
    expect(s2.stock).toHaveLength(0);
    expect(s2.phase).toBe('second_bid'); // ← was 'playing'; the raise window opens first
    expect(s2.turn).toBe(1); // the winning bidder acts first
    const setEvt = events.find((e) => e.type === 'trump_set');
    expect(setEvt).toBeDefined();
    expect(JSON.stringify(setEvt)).not.toContain(card); // event must not leak the card
  });
```
(The full `second_bid → playing` transition, and the bid-28 skip, are covered exhaustively in `second-bid.test.ts`.)

- [ ] **Step 3: Run to verify the new file fails (and the two edits above fail on the missing engine code)**

Run: `pnpm -F @kerala28/engine exec vitest run tests/second-bid.test.ts tests/trump-selection.test.ts`
Expected: FAIL — `second-bid.test.ts` can't route `second_bid` moves (`bad_phase`), `legalMoves` returns `[]` in the window, and `partnerOf` is not exported.

- [ ] **Step 4: Implement the engine**

(a) `packages/engine/src/types.ts` — add below `nextSeat`:
```ts
/** The teammate across the table (seats 0↔2, 1↔3). */
export const partnerOf = (s: Seat): Seat => ((s + 2) % 4) as Seat;
```

(b) `packages/engine/src/state.ts` — extend the three unions:
```ts
export type Phase = 'bidding' | 'trump_selection' | 'second_bid' | 'playing' | 'match_complete';
```
```ts
export type GameEvent =
  | { type: 'hand_started'; hand: number; dealer: Seat }
  | { type: 'dealt'; seat: Seat; cards: CardId[]; visibleTo: Seat }
  | { type: 'bid'; seat: Seat; value: number }
  | { type: 'passed'; seat: Seat }
  | { type: 'redealt'; seat: Seat }
  | { type: 'trump_set'; seat: Seat }
  | { type: 'raised'; seat: Seat; value: number }
  | { type: 'trump_revealed'; card: CardId; by: Seat; auto: boolean }
  | { type: 'played'; seat: Seat; card: CardId }
  | { type: 'trick_won'; seat: Seat; points: number }
  | { type: 'hand_scored'; result: HandResult }
  | { type: 'match_won'; team: Team };
```
```ts
export type Move =
  | { type: 'BID'; seat: Seat; value: number }
  | { type: 'PASS'; seat: Seat }
  | { type: 'REDEAL'; seat: Seat }
  | { type: 'SET_TRUMP'; seat: Seat; card: CardId }
  | { type: 'RAISE'; seat: Seat; value: number }
  | { type: 'DECLINE'; seat: Seat }
  | { type: 'CALL_TRUMP'; seat: Seat }
  | { type: 'PLAY'; seat: Seat; card: CardId };
```

(c) `packages/engine/src/engine.ts` — update imports, the dispatch switch, the trump-selection transition, add `enterPlaying` + `applySecondBid`.

Import `partnerOf`:
```ts
import { nextSeat, partnerOf, teamOf } from './types';
```

Add the dispatch case (`applyMove` switch, after `trump_selection`):
```ts
    case 'second_bid':
      return applySecondBid(s, move, events);
```

Extract the play-entry (used by both the bid-28 skip and `applySecondBid`) and branch the transition. Replace lines 78–82 of `applyTrumpSelection`:
```ts
  s.stock = [];
  if (s.highBid!.value < 28) {
    s.phase = 'second_bid';
    s.turn = s.highBid!.seat; // the winning bidder acts first
  } else {
    enterPlaying(s); // no room to raise — straight to play
  }
  return { ok: true, state: s, events };
```

Add the two functions (near `applyTrumpSelection`):
```ts
/** Sets the fields the reducer establishes on entering trick play — the same
 *  three the old applyTrumpSelection set inline. The concealed trump and the
 *  full deal are already in place; this only flips the phase and hands the
 *  lead to the opener (nextSeat(dealer)), NOT the bidder. */
function enterPlaying(s: GameState): void {
  s.phase = 'playing';
  s.trickLeader = nextSeat(s.dealer);
  s.turn = s.trickLeader;
}

/** The post-deal raise window (spec R3). Turn enforcement in applyMove already
 *  limits the actor to the bidder, then (on a bidder DECLINE) the partner. */
function applySecondBid(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  const bidder = s.highBid!.seat;
  if (move.type === 'RAISE') {
    const min = Math.max(24, s.highBid!.value + 1);
    if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_raise');
    s.highBid = { seat: bidder, value: move.value }; // seat stays the ORIGINAL bidder → scoring unaffected
    events.push({ type: 'raised', seat: move.seat, value: move.value }); // public; move.seat = the raiser
    enterPlaying(s);
    return { ok: true, state: s, events };
  }
  if (move.type === 'DECLINE') {
    if (move.seat === bidder) {
      s.turn = partnerOf(bidder); // hand the option to the partner; window stays open
      return { ok: true, state: s, events };
    }
    enterPlaying(s); // the partner declined too — play begins
    return { ok: true, state: s, events };
  }
  return err('bad_phase');
}
```

(d) `packages/engine/src/legal.ts` — add the window candidates so the filter emits RAISE/DECLINE for the turn seat only. Replace the body:
```ts
export function legalMoves(s: GameState, seat: Seat): Move[] {
  if (s.phase === 'match_complete' || s.turn !== seat) return [];
  const candidates: Move[] = [
    { type: 'REDEAL', seat },
    { type: 'PASS', seat },
    { type: 'CALL_TRUMP', seat },
    { type: 'DECLINE', seat },
  ];
  for (let v = 14; v <= 28; v++) candidates.push({ type: 'BID', seat, value: v });
  for (let v = 24; v <= 28; v++) candidates.push({ type: 'RAISE', seat, value: v });
  for (const card of s.hands[seat]) {
    candidates.push({ type: 'SET_TRUMP', seat, card });
    candidates.push({ type: 'PLAY', seat, card });
  }
  return candidates.filter((m) => applyMove(s, m).ok);
}
```
(In non-`second_bid` phases, RAISE/DECLINE fall through to `bad_phase` and are filtered out; in `second_bid` every non-window candidate is filtered out and the guard at the top gives `[]` to non-turn seats — proving "empty for everyone else.")

(e) `packages/engine/src/bot.ts` — add the DECLINE rung right after the length guards (before the REDEAL rung), so bots resolve the window and the server's timeout auto-play injects DECLINE for free:
```ts
export function chooseBotMove(view: SeatView, legal: Move[]): Move {
  if (legal.length === 0) throw new Error('no legal moves');
  if (legal.length === 1) return legal[0]!;

  const decline = legal.find((m) => m.type === 'DECLINE');
  if (decline) return decline; // second_bid: bots never raise (spec R3, out of scope)

  const redeal = legal.find((m) => m.type === 'REDEAL');
  if (redeal) return redeal;
  // …rest unchanged…
```

- [ ] **Step 5: Add the two client typecheck-unblockers (keep the whole tree compiling)**

`packages/web/src/components/TrickArea.tsx` — `cueText` is an exhaustive `switch(e.type)` with NO `default`; adding `raised` to `GameEvent` makes it a compile error until a case is added. Add, after the `trump_set` case (this is the FINAL banner copy consumed in Task 3):
```ts
    case 'raised':
      return `${name(e.seat)} goes to Honours — ${e.value}`;
```
(`cueHoldMs` has a fallthrough `return CUE_MS` → `raised` gets the ordinary 900ms hold; no change. `soundForEvent` has `default: return null` → `raised` is silent; no change.)

`packages/web/src/sw-pure.ts` — `UpdateGateState.phase` is a hand-written literal union that must stay in sync with `view.phase`. Add `'second_bid'` (line 32):
```ts
  phase: 'bidding' | 'trump_selection' | 'second_bid' | 'playing' | 'match_complete' | null;
```
(`canApplyUpdate` returns `false` for `'second_bid'` — correct: a raise window is mid-hand, so updates/skew-reloads stay gated.)

- [ ] **Step 6: Run the engine suite + the whole typecheck green**

Run: `pnpm -F @kerala28/engine test`
Expected: PASS — `second-bid.test.ts` green; `redact.test.ts` (property sweep now walks `second_bid`, picks RAISE/DECLINE, leaks nothing — `legalMoves` returns ≥1 there and `raised` carries no card), `properties.test.ts`, `bot.test.ts`, `scoring.test.ts`, `play.test.ts`, `call-trump.test.ts`, `trump-selection.test.ts` all green.

Run: `pnpm typecheck`
Expected: exits 0 across engine, server (additive union — no exhaustive `GameEvent`/`Phase` switch), and web (cueText case + sw-pure literal added).

Run: `pnpm -F @kerala28/web test`
Expected: PASS (no web test yet asserts the new phase/event; the additions are inert).

**Do NOT run the server WS suite at this boundary** — the wire-driven server tests (`table-moves` m-d, `table-bots`, `integration`, `table-do` rematch) will hang because `parseClientMsg` still rejects RAISE/DECLINE (fixed in Task 2). The all-bot `table-pacing` test would pass now, but the server suite as a whole is completed and verified green in Task 2, which lands next.

- [ ] **Step 7: Commit**

```bash
git add packages/engine packages/web/src/components/TrickArea.tsx packages/web/src/sw-pure.ts
git commit -m "feat(engine): second_bid phase — RAISE/DECLINE moves, public raised event

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: SERVER + PROTOCOL — accept RAISE/DECLINE; drive the window through bots/timers

**Files:**
- Modify: `packages/server/src/protocol.ts` (`MOVE_TYPES`)
- Modify: `packages/server/tests/protocol.test.ts` (positive RAISE/DECLINE cases)
- Modify: `packages/server/tests/table-moves.test.ts` (a deterministic second_bid pass-through + `raised` fan-out test)

**Interfaces:** `parseClientMsg` accepts `{type:'move',move:{type:'RAISE',seat,value}}` and `{type:'move',move:{type:'DECLINE',seat}}`. No `ClientMsg`/`ServerMsg` shape change (`move: Move` already carries them). No Durable-Object change: `armTurnTimer`/`alarm`/`runBots`/`msgFor`/`eventVisibleTo` are all phase-agnostic — the timer auto-DECLINEs via the existing `chooseBotMove(viewFor(...))` path (never a raise), `runBots` drives bot bidder/partner to DECLINE, and the `raised` event fans to every socket because it is not a `dealt` event.

- [ ] **Step 1: Write the failing protocol test + the pass-through test**

`packages/server/tests/protocol.test.ts` — add inside `describe('parseClientMsg', ...)`:
```ts
  it('accepts the second-bid moves (RAISE carries its value; DECLINE is bare)', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'RAISE', seat: 1, value: 24 } }))).toEqual({
      type: 'move',
      move: { type: 'RAISE', seat: 1, value: 24 },
    });
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'DECLINE', seat: 3 } }))).toEqual({
      type: 'move',
      move: { type: 'DECLINE', seat: 3 },
    });
    // still rejects a bad seat on the new types (shape guard unchanged)
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'DECLINE', seat: 9 } }))).toBeNull();
  });
```

`packages/server/tests/table-moves.test.ts` — add inside `describe('GameTable moves', ...)`:
```ts
  it('passes through the second_bid window and fans a raised event to all four seats', async () => {
    const { clients, welcomes } = await startedTable('m-e');
    const latest: (ServerMsg & { type: 'state' | 'events' })[] = [...welcomes];
    let guard = 0;
    // drive random legal moves until the public phase reaches second_bid
    while (latest[0]!.view.phase !== 'second_bid' && guard++ < 300) {
      const turnSeat = latest[0]!.view.turn;
      const legal = latest[turnSeat]!.legal;
      expect(legal.length).toBeGreaterThan(0);
      clients[turnSeat]!.send({ type: 'move', move: legal[Math.floor(Math.random() * legal.length)]! });
      const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
      updates.forEach((u, i) => (latest[i] = u));
      if (updates[0]!.view.winner !== null) break; // a bid-28 hand played out; next hand opens a window
    }
    expect(latest[0]!.view.phase).toBe('second_bid');
    const bidder = latest[0]!.view.turn;
    const raise = latest[bidder]!.legal.find((m) => m.type === 'RAISE');
    expect(raise).toBeDefined(); // the acting seat carries the raise option
    clients[bidder]!.send({ type: 'move', move: raise! });
    const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
    for (const u of updates) expect(u.events.some((e) => e.type === 'raised')).toBe(true); // public to all
    expect(updates[0]!.view.highBid!.value).toBe((raise as { value: number }).value); // contract carries the raised value
    expect(updates[0]!.view.phase).toBe('playing');
    clients.forEach((c) => c.close());
  });
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server exec vitest run tests/protocol.test.ts tests/table-moves.test.ts`
Expected: FAIL — `parseClientMsg` returns `null` for RAISE/DECLINE (dropped by `MOVE_TYPES`), so the pass-through test's RAISE never applies (an `error` frame arrives, not `events`) and it times out; the protocol positive case fails outright.

- [ ] **Step 3: Implement — one line**

`packages/server/src/protocol.ts:44`:
```ts
const MOVE_TYPES = new Set(['BID', 'PASS', 'REDEAL', 'SET_TRUMP', 'CALL_TRUMP', 'PLAY', 'RAISE', 'DECLINE']);
```
(The `move` branch already spreads `{ ...msg.move, seat }`, preserving `value` on a RAISE; the engine re-validates the `[max(24,bid+1)..28]` range, so no numeric guard is needed here.)

- [ ] **Step 4: Run the FULL server suite green**

Run: `pnpm -F @kerala28/server test`
Expected: PASS. Every full-game test now traverses the window without wedging:
- Wire-driven random-legal loops (`table-moves` m-d + the new m-e, `table-bots`, `integration` play-to-completion, `table-do` rematch `finishBotMatch`/`autoplay`) send RAISE/DECLINE that `parseClientMsg` now accepts and `legalMoves` now emits.
- All-bot loops (`table-pacing`) resolve via `chooseBotMove` → DECLINE.
- Timer auto-play (`table-timers`) uses the same `chooseBotMove` path → auto-DECLINE, never a raise.

Run: `pnpm test`
Expected: PASS — the whole root suite (engine + server + web) is now green.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/protocol.ts packages/server/tests/protocol.test.ts packages/server/tests/table-moves.test.ts
git commit -m "feat(server): accept RAISE/DECLINE moves; drive the second_bid window

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: CLIENT (R3) — SecondBidSheet, the raised cue banner, e2e autoplay through the window

**Files:**
- Create: `packages/web/src/components/SecondBidSheet.tsx`
- Modify: `packages/web/src/screens/Table.tsx` (render the sheet by phase + legal)
- Modify: `packages/web/src/styles.css` (sheet layout)
- Modify: `packages/web/tests/interactions.test.tsx` (SecondBidSheet unit + phase-panels 4th step)
- Modify: `packages/web/tests/tableStore.test.ts` (`raised` → public cue)
- Modify: `packages/web/e2e/helpers.ts` (`playToMatchEnd` second-bid branch)

**Interfaces:** `SecondBidSheet({ legal, highBid, onMove })` renders only for the acting player (engine emits RAISE/DECLINE in `legal` for the turn seat only). Yes → a stepper over the enumerated legal RAISE values (`min = max(24, bid+1)`, `max = 28`) → `RAISE`; No → `DECLINE`. `cueText`'s `raised` case (added in Task 1) drives the public banner for all four players; the `raised` cue is folded automatically by the `tableStore` catch-all `else` (no reducer change).

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/interactions.test.tsx` — add near the `TrumpPicker` describe:
```ts
import { SecondBidSheet } from '../src/components/SecondBidSheet';

describe('SecondBidSheet — the post-deal raise window', () => {
  const secondBidLegal: Move[] = [
    { type: 'DECLINE', seat: 0 },
    { type: 'RAISE', seat: 0, value: 24 },
    { type: 'RAISE', seat: 0, value: 25 },
    { type: 'RAISE', seat: 0, value: 26 },
    { type: 'RAISE', seat: 0, value: 27 },
    { type: 'RAISE', seat: 0, value: 28 },
  ];

  it('No submits DECLINE', () => {
    const onMove = vi.fn();
    render(<SecondBidSheet legal={secondBidLegal} highBid={{ seat: 0, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('second-bid-no').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'DECLINE', seat: 0 });
  });

  it('Yes reveals a stepper (default = min = 24), stepping stays in [24..28], send submits RAISE', () => {
    const onMove = vi.fn();
    render(<SecondBidSheet legal={secondBidLegal} highBid={{ seat: 0, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('second-bid-yes').click());
    expect(screen.getByTestId('second-bid-value').textContent).toBe('24');
    expect((screen.getByTestId('second-bid-minus') as HTMLButtonElement).disabled).toBe(true);
    act(() => screen.getByTestId('second-bid-plus').click());
    act(() => screen.getByTestId('second-bid-plus').click());
    expect(screen.getByTestId('second-bid-value').textContent).toBe('26');
    act(() => screen.getByTestId('second-bid-send').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'RAISE', seat: 0, value: 26 });
  });

  it('renders nothing when it is not our turn (no RAISE/DECLINE in legal)', () => {
    const { container } = render(<SecondBidSheet legal={[]} highBid={{ seat: 1, value: 14 }} onMove={vi.fn()} />);
    expect(container.querySelector('.second-bid-sheet')).toBeNull();
  });
});
```

Extend the existing `describe('phase panels appear from legal, not client rules', ...)` — append a `second_bid` step inside the first `it` (after the CALL TRUMP step):
```ts
    act(() => {
      sock.onMessage!(
        stateMsg(playingView({ phase: 'second_bid', highBid: { seat: 0, value: 14 } }), [
          { type: 'DECLINE', seat: 0 },
          { type: 'RAISE', seat: 0, value: 24 },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('second-bid-sheet')).toBeTruthy();
```

`packages/web/tests/tableStore.test.ts` — add inside `describe('L3 events → cues only, bounded', ...)`:
```ts
  it('a public raised event folds into the cue lane (like bid)', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'raised', seat: 1, value: 24 }], mkView({ turn: 2 }))));
    expect(s.cues.map((c) => c.event.type)).toEqual(['raised']);
  });
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/interactions.test.tsx tests/tableStore.test.ts`
Expected: FAIL — `Cannot find module '../src/components/SecondBidSheet'`; the tableStore `raised` cue test already passes (the catch-all `else` folds it — confirms no reducer change needed).

- [ ] **Step 3: Create SecondBidSheet**

`packages/web/src/components/SecondBidSheet.tsx`:
```tsx
import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';

export interface SecondBidSheetProps {
  legal: Move[];
  highBid: { seat: Seat; value: number } | null;
  onMove(m: Move): void;
}

/** "Go to Honours?" — the post-deal raise window (spec R3). Shown ONLY to the
 *  acting player: the engine emits RAISE/DECLINE in `legal` for the turn seat
 *  only, so non-acting players get an empty legal set → this self-nulls (the
 *  BidSheet/TrumpPicker/CallTrumpButton pattern). Yes reveals a stepper over
 *  the ENUMERATED legal RAISE values (min = max(24, bid+1), max = 28) — bounds
 *  read from the moves, never re-derived client-side; No submits DECLINE. */
export function SecondBidSheet({ legal, highBid, onMove }: SecondBidSheetProps) {
  const raises = legal.filter((m): m is Extract<Move, { type: 'RAISE' }> => m.type === 'RAISE');
  const decline = legal.find((m): m is Extract<Move, { type: 'DECLINE' }> => m.type === 'DECLINE');
  const values = raises.map((r) => r.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const [value, setValue] = useState(min);
  const [going, setGoing] = useState(false);
  useEffect(() => setValue(min), [min]);

  if (decline === undefined && raises.length === 0) return null; // not our turn to act
  const seat = decline?.seat ?? raises[0]!.seat;
  const clamped = Math.min(Math.max(value, min), max);

  return (
    <div class="sheet second-bid-sheet" data-testid="second-bid-sheet">
      <p class="sheet-title">Go to Honours?{highBid !== null ? ` (bid ${highBid.value})` : ''}</p>
      {!going ? (
        <div class="second-bid-choice">
          {raises.length > 0 && (
            <button class="btn primary" data-testid="second-bid-yes" onClick={() => setGoing(true)}>
              Yes — raise
            </button>
          )}
          {decline !== undefined && (
            <button class="btn" data-testid="second-bid-no" onClick={() => onMove(decline)}>
              No
            </button>
          )}
        </div>
      ) : (
        <div class="stepper">
          <button class="btn" data-testid="second-bid-minus" disabled={clamped <= min} onClick={() => setValue(clamped - 1)}>
            −
          </button>
          <span class="stepper-value" data-testid="second-bid-value">
            {clamped}
          </span>
          <button class="btn" data-testid="second-bid-plus" disabled={clamped >= max} onClick={() => setValue(clamped + 1)}>
            +
          </button>
          <button
            class="btn primary"
            data-testid="second-bid-send"
            onClick={() => onMove({ type: 'RAISE', seat, value: clamped })}
          >
            Raise to {clamped}
          </button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Wire it into Table.tsx**

`packages/web/src/screens/Table.tsx` — add the import beside the other component imports:
```tsx
import { SecondBidSheet } from '../components/SecondBidSheet';
```
In the `.felt-zone` phase chain, insert the sheet after the `trump_selection` line (line 396) and before the `playing` CALL TRUMP line:
```tsx
          {view.phase === 'second_bid' && <SecondBidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
```
(The `view.phase !== 'match_complete'` turn-glow guards at lines 365/408 already include `second_bid` correctly.)

- [ ] **Step 5: Styles**

`packages/web/src/styles.css` — add beside the other `.sheet` rules (reusing `.sheet`/`.stepper`/`.btn`; tap targets stay ≥44px via `.btn`):
```css
/* "Go to Honours?" raise window (R3) — Yes reveals the stepper, No declines */
.second-bid-choice { display: flex; gap: 8px; justify-content: center; }
```

- [ ] **Step 6: e2e autoplay — decline through the window (the load-bearing e2e risk)**

`packages/web/e2e/helpers.ts` — `playToMatchEnd` is affordance-driven; without a `second_bid` branch the human seat (which sees the sheet in a large fraction of hands — as bidder, or as partner after a bot bidder auto-declines) spins to the 150s deadline. Add a branch **before** the "playing" hand-fan branch (after the trump-selection block, ~line 43). DECLINE is the safe autoplay choice (never raises stakes; matches the bot/timeout policy — and both RAISE and DECLINE are valid, so declining is a legal random move):
```ts
    // second bid ("Go to Honours?"): decline — the safe, always-legal choice
    const secondBidNo = page.getByTestId('second-bid-no');
    if (await secondBidNo.isVisible()) {
      await secondBidNo.click().catch(() => undefined);
      continue;
    }
```
(Consumers of this loop — `e2e/bot-game.spec.ts:27` and `e2e/sw-lifecycle.spec.ts:45` — need no further edit; they now pass through the window instead of hanging.)

- [ ] **Step 7: Run web unit + typecheck green**

Run: `pnpm -F @kerala28/web exec vitest run tests/interactions.test.tsx tests/tableStore.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/web/src/components/SecondBidSheet.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/interactions.test.tsx packages/web/tests/tableStore.test.ts packages/web/e2e/helpers.ts
git commit -m "feat(web): SecondBidSheet + raised cue; autoplay declines through the window

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: CLIENT (R1 + R2) — hide Moves during play; "Honours" label on 20–24 bids

**Files:**
- Modify: `packages/web/src/cards.ts` (add `isHonoursBid`)
- Modify: `packages/web/src/components/SidePanel.tsx` (gate Moves by match-complete; Honours on the history row)
- Modify: `packages/web/src/components/StatusStrip.tsx` (Honours on the contract)
- Modify: `packages/web/src/components/HandResult.tsx` (Honours on the hand-result line)
- Modify: `packages/web/tests/history-panel.test.tsx` (re-fixture to match-complete; add hide-during-play + Honours coverage)
- Modify: `packages/web/tests/table-render.test.tsx` (Honours contract case)
- Modify: `packages/web/e2e/mobile.spec.ts` (Moves hidden mid-match)

**Interfaces:** `isHonoursBid(bid: number): boolean = bid >= 20 && bid <= 24` (derived purely — no engine data). `SidePanel` shows the Moves tab (button + panel) only when `view.winner !== null` (`phase === 'match_complete'`); during play only the Info tab renders and is selected. The root `history-panel` testid always exists (mobile probe).

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/table-render.test.tsx` — add to `describe('status strip', ...)`:
```ts
  it('a 20–24 contract reads as Honours; <20 is unchanged', () => {
    renderTable({ view: playingView({ highBid: { seat: 0, value: 22 } }), seats: mkSeats() });
    expect(screen.getByTestId('bid-cell').textContent).toBe('Bid 22 (Honours) — You');
  });
```
(The existing `'Bid 16 — You'` assert stays — 16 < 20, unaffected.)

`packages/web/tests/history-panel.test.tsx` — replace the whole file (re-fixtures the Moves-content, tabs, and keyboard tests to a match-complete view; adds a play-phase hide test, a match-complete reveal test, and a Honours-label assert):
```tsx
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { SidePanel } from '../src/components/SidePanel';
import { TableView } from '../src/screens/Table';
import { initialTableState, type HandRecord, type TableUiState, type TrickRecord } from '../src/tableStore';
import { mkSeats, playingView } from './fixtures/server-msgs';

const trick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 0,
  points: 6,
};
const trick2: TrickRecord = {
  plays: [
    { seat: 0, card: '9C' },
    { seat: 1, card: 'KC' },
    { seat: 2, card: '8C' },
    { seat: 3, card: 'QC' },
  ],
  winner: 3,
  points: 3,
};
const hand: HandRecord = {
  result: { hand: 1, bidder: 1, bid: 20, points: 11, made: false, delta: -3, cot: true },
  tricks: [trick],
};

/** The Moves tab is revealed only at match end (R1) — these fixtures set a
 *  match_complete view (winner !== null) so the Moves tab and its content exist. */
const doneView = (over = {}) => playingView({ phase: 'match_complete', winner: 0, ...over });
const doneBase = { code: 'ABC234', view: doneView(), seats: mkSeats() };

describe('SidePanel — Moves tab (revealed at match end)', () => {
  it('keeps the history testids and copy: hand rows, trick rows, honesty line, Honours label', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('(Honours)'); // R2: 20–24 label on the history row
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('since you joined');
    expect(row.querySelector('svg.avatar')).not.toBeNull();
  });

  it('trick rows: index, four cream mini-cards, winner avatar with accessible name, points', () => {
    const { container } = render(<SidePanel {...doneBase} hands={[]} currentTricks={[trick, trick2]} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // newest first
    expect(rows[1]!.textContent).toContain('+6');
    expect(rows[0]!.querySelectorAll('.mini-card')).toHaveLength(4);
    expect(rows[0]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by Thankamma');
    expect(rows[1]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by You');
  });

  it('empty state', () => {
    render(<SidePanel {...doneBase} hands={[]} currentTricks={[]} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });
});

describe('SidePanel — R1 hides Moves during play', () => {
  it('during a live match only the Info tab exists; the Moves tab (button + panel) is gone', () => {
    render(<SidePanel code="ABC234" view={playingView()} seats={mkSeats()} hands={[hand]} currentTricks={[trick]} />);
    expect(screen.getByTestId('history-panel')).toBeTruthy(); // root probe always present
    expect(screen.getByTestId('panel-tab-info')).toBeTruthy();
    expect(screen.queryByTestId('panel-tab-moves')).toBeNull();
    expect(document.getElementById('tabpanel-moves')).toBeNull();
    // Info is selected by default (never a hidden Moves panel with no visible content)
    expect(screen.getByTestId('panel-tab-info').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
  });

  it('at match end the Moves tab reappears and is auto-selected', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
  });
});

describe('SidePanel — tabs (aria pattern, at match end)', () => {
  it('tablist wiring: roles, aria-selected, aria-controls, roving tabindex', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    expect(moves.getAttribute('role')).toBe('tab');
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(moves.getAttribute('tabindex')).toBe('0');
    expect(info.getAttribute('aria-selected')).toBe('false');
    expect(info.getAttribute('tabindex')).toBe('-1');
    const panelId = moves.getAttribute('aria-controls')!;
    expect(document.getElementById(panelId)!.getAttribute('role')).toBe('tabpanel');
  });

  it('click switches to Info: code, format, player list with avatars + status chips', () => {
    const seats = mkSeats([{ seat: 3, isBot: false, botControlled: true, resigned: true }]);
    render(<SidePanel {...doneBase} seats={seats} view={doneView({ target: 6 })} hands={[]} currentTricks={[]} />);
    fireEvent.click(screen.getByTestId('panel-tab-info'));
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
    const infoPane = document.getElementById('tabpanel-info')!;
    expect(infoPane.textContent).toContain('First to 6');
    expect(infoPane.querySelectorAll('svg.avatar')).toHaveLength(4);
    expect(infoPane.textContent).toContain('BOT (left)');
    expect(document.getElementById('tabpanel-moves')!.hasAttribute('hidden')).toBe(true);
  });

  it('keyboard: ArrowRight/ArrowLeft/Home/End move selection AND focus (automatic activation)', () => {
    render(<SidePanel {...doneBase} hands={[]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    moves.focus();
    fireEvent.keyDown(moves, { key: 'ArrowRight' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(info);
    fireEvent.keyDown(info, { key: 'ArrowLeft' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(moves);
    fireEvent.keyDown(moves, { key: 'End' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(info, { key: 'Home' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
  });
});

describe('TableView docked panel', () => {
  it('during play: Info only (Moves hidden); at match end: Moves revealed', () => {
    const noop = (): void => undefined;
    const props = {
      code: 'ABC234',
      onMove: noop,
      onSendEmote: () => true,
      onEmoteDone: noop,
      onFillBots: noop,
      onLeave: noop,
      onResign: async () => null,
      onTakeOver: noop,
      onCueDone: noop,
      onToastExpire: noop,
      onRematch: noop,
      rematchSameSeats: true,
      onHomeAfterMatch: noop,
      showSavePrompt: false,
      onSaveStats: noop,
      onDismissSave: noop,
      isOnline: () => true,
      soundOn: false,
      onToggleSound: noop,
    };
    const playing: TableUiState = {
      ...initialTableState, epoch: 1, conn: 'open', view: playingView(), seats: mkSeats(),
      history: { hands: [hand], tricks: [trick] },
    };
    const { rerender } = render(<TableView state={playing} {...props} />);
    expect(screen.getByTestId('history-panel')).toBeTruthy();
    expect(screen.getByTestId('panel-tab-info')).toBeTruthy();
    expect(screen.queryByTestId('panel-tab-moves')).toBeNull();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();

    const done: TableUiState = { ...playing, view: doneView() };
    rerender(<TableView state={done} {...props} />);
    expect(screen.getByTestId('panel-tab-moves')).toBeTruthy();
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
  });
});
```

`packages/web/e2e/mobile.spec.ts` — R1 hides the Moves tab in a live bot game. Replace lines 56–57:
```ts
  // R1: the panel is always present, but during a LIVE match only the Info tab
  // shows — the Moves history is hidden until match end.
  await expect(page.getByTestId('history-panel')).toBeVisible();
  await expect(page.getByTestId('panel-tab-info')).toBeVisible();
  await expect(page.getByTestId('panel-tab-moves')).toHaveCount(0);
```
(Line 66's tablist-in-viewport check stays valid — the Info tab keeps the tablist populated.)

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx tests/table-render.test.tsx`
Expected: FAIL — no `isHonoursBid`/label yet (`Bid 22 (Honours) — You` mismatch), and `SidePanel` still shows Moves during play (the hide test fails; the match-complete tabs tests fail because the current default tab is `'moves'` regardless).

- [ ] **Step 3: Implement**

(a) `packages/web/src/cards.ts` — add (near `TOTAL_POINTS`):
```ts
/** Standard-28 "Honours" band (spec R2): a 20–24 contract. Label only —
 *  scoring already handles this tier in the engine. */
export const isHonoursBid = (bid: number): boolean => bid >= 20 && bid <= 24;
```

(b) `packages/web/src/components/StatusStrip.tsx` — import and append the label:
```ts
import { TOTAL_POINTS, isHonoursBid } from '../cards';
```
```tsx
      <span data-testid="bid-cell">
        {view.highBid !== null
          ? `Bid ${view.highBid.value}${isHonoursBid(view.highBid.value) ? ' (Honours)' : ''} — ${bidderName}`
          : 'Bidding…'}
      </span>
```

(c) `packages/web/src/components/HandResult.tsx` — import and label the line:
```ts
import { isHonoursBid } from '../cards';
```
```tsx
      <p>
        {bidderName} bid {r.bid}
        {isHonoursBid(r.bid) ? ' (Honours)' : ''} and took {r.points} points.
      </p>
```

(d) `packages/web/src/components/SidePanel.tsx`:

Import `useEffect` and `isHonoursBid`:
```ts
import { useEffect, useRef, useState } from 'preact/hooks';
```
```ts
import { cardLabel, SUIT_COLOR, isHonoursBid } from '../cards';
```

Gate the tab machinery on match-complete. Replace the tab-state block (lines 42–45):
```ts
  // R1: the Moves history is hidden during a live match; it appears only at
  // match-complete. During play the panel shows the Info tab alone.
  const showMoves = view.winner !== null;
  const [tab, setTab] = useState<PanelTab>(showMoves ? 'moves' : 'info');
  const movesRef = useRef<HTMLButtonElement>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const order: PanelTab[] = showMoves ? ['moves', 'info'] : ['info'];
  useEffect(() => {
    // force Info while Moves is hidden; auto-select Moves when it appears at match end
    setTab(showMoves ? 'moves' : 'info');
  }, [showMoves]);
```

Render the Moves tab button only when `showMoves` (line 106):
```tsx
          {showMoves && tabBtn('moves', 'panel-tab-moves', 'Moves')}
          {tabBtn('info', 'panel-tab-info', 'Info')}
```

Gate the entire Moves tabpanel (wrap the whole `tabpanel-moves` div, lines 110–140) so neither the tab nor the content is in the DOM mid-match:
```tsx
      {showMoves && (
        <div role="tabpanel" id="tabpanel-moves" aria-labelledby="tab-moves" tabIndex={0} hidden={tab !== 'moves'} class="tabpanel">
          {/* …existing Moves content unchanged… */}
        </div>
      )}
```

Add the Honours label to the history hand row (line 131):
```tsx
                <span>
                  Hand {r.hand} · {nameOf(r.bidder)} bid {r.bid}
                  {isHonoursBid(r.bid) ? ' (Honours)' : ''} → {r.points} pts · {r.made ? 'made' : 'failed'}
                </span>
```

- [ ] **Step 4: Run web unit + typecheck green**

Run: `pnpm -F @kerala28/web exec vitest run tests/history-panel.test.tsx tests/table-render.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/cards.ts packages/web/src/components/SidePanel.tsx packages/web/src/components/StatusStrip.tsx packages/web/src/components/HandResult.tsx packages/web/tests/history-panel.test.tsx packages/web/tests/table-render.test.tsx packages/web/e2e/mobile.spec.ts
git commit -m "feat(web): hide Moves during play (R1); Honours label on 20–24 bids (R2)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Whole-suite verification + staging redeploy + e2e + live checklist

**Files:** none (verification only).

- [ ] **Step 1: Full unit suites + typecheck**

Run: `pnpm test`
Expected: PASS — engine (incl. `second-bid.test.ts`, `redact.test.ts` property sweep through the window), server (protocol + full-game pass-through), web (SecondBidSheet, raised cue, hidden Moves, Honours).
Run: `pnpm typecheck`
Expected: exits 0 across all three packages.

- [ ] **Step 2: Build the web bundle (service worker)**

Run: `pnpm -F @kerala28/web build`
Expected: succeeds (Vite + `build-sw.mjs`).

- [ ] **Step 3: Redeploy staging FIRST (server changed), then run e2e vs staging**

The server's `parseClientMsg` changed — the e2e suite runs against a deployed worker, so staging MUST be redeployed before e2e or the live table wedges on RAISE/DECLINE.

Run: `pnpm deploy:staging`
Expected: wrangler deploys the Durable Object + worker to the `staging` env.

Run (against staging): `K28_E2E_BASE_URL=<staging-url> pnpm -F @kerala28/web e2e`
Expected: PASS — `bot-game.spec.ts` (both contexts reach MatchEnd, now passing through the raise window via the `second-bid-no` decline branch), `mobile.spec.ts` (Moves tab hidden mid-match), and the rest. `sw-lifecycle.spec.ts` is local-preview only (skips when `K28_E2E_BASE_URL` is set) — run it separately against local preview if the SW path changed (it did not this round).

- [ ] **Step 4: Live checklist on kerala28.com (staging)**

Play a solo bot game and confirm:
1. After the trump is set and the last 4 cards dealt, **"Go to Honours?"** appears for you when your team wins the auction (as bidder, or as partner after the bot bidder auto-declines). Bots always decline; the window never wedges.
2. Tapping **Yes** shows a stepper starting at `max(24, bid+1)`, capped at 28; **No** declines and play begins.
3. When any player raises, **all four players** see the banner "… goes to Honours — N" (public `raised` cue).
4. The contract and hand-result read **"(Honours)"** for a 20–24 bid; scores match the existing tiers (unchanged).
5. During the live match the **Moves tab is hidden** (Info only); at **match end** the Moves tab reappears with the full history.
6. Turn-timeout during the window auto-declines (never raises).

- [ ] **Step 5: Finish the branch**

Use superpowers:finishing-a-development-branch to open the PR (or merge) once all suites and the live checklist are green.

---

## Decisions a verifier should scrutinize

1. **Redaction of the new phase/event (security-critical).** The property test (`redact.test.ts`) now walks `second_bid` on random matches. Verify: (a) `viewFor` during `second_bid` shows `myTrumpCard` ONLY to the bidder and `trumpSuit=null` to everyone (byte-identical trump-wise to the already-proven pre-reveal playing view); (b) the `raised` event is `{seat,value}` with no card field, is public via `eventVisibleTo` (non-`dealt`), and its JSON matches no `CARD_RE`; (c) `legalMoves` returns ≥1 move in `second_bid` (the property test asserts `moves.length > 0`), and the non-vacuity guard (`handsScored > 1000`) still holds despite raises changing tier outcomes. The dedicated `second-bid.test.ts` "leaks nothing hidden" case pins (a)/(b) directly.

2. **The e2e-autoplay-through-`second_bid` risk (load-bearing).** `playToMatchEnd` is affordance-driven, not `legal`-array-driven — a raw "click any legal move" would NOT resolve the sheet. Verify the new `second-bid-no` branch fires BEFORE the hand-fan branch and that the sheet's `data-testid="second-bid-no"` matches. The human seat sees the sheet in a large fraction of hands (bidder OR partner-after-bot-decline), so a missing branch burns the full 150s deadline (`bot-game.spec` hard-fails; `sw-lifecycle` silently wastes 150s). Confirm both specs pass against staging.

3. **Timeout / bot decline (never a raise).** There is deliberately NO bespoke DECLINE-injection in the DO — timeout auto-play reuses `chooseBotMove(viewFor(...))`, which keeps the `seq`/staleness guard intact and race-free. Verify `chooseBotMove` returns `DECLINE` in `second_bid` (unit test), that the DECLINE rung sits above the play/bid ladder, and that `armTurnTimer` re-arms a fresh deadline for the partner turn (the bidder-DECLINE bumps `seq` on persist, so a bidder→partner hop is an ordinary turn change to the timer code — no wedge, no double-arm).

4. **Partner ordering + the scoring seat invariant.** Verify: bidder DECLINE → `turn = partnerOf(bidder) = (bidder+2)%4`, phase stays `second_bid`; partner DECLINE → play. Turn enforcement (`move.seat === s.turn`) is what limits actors to bidder-then-partner; opponents get `not_your_turn` (tested for all three off-turn seats, both before and after the bidder declines). Critically, a **partner RAISE keeps `highBid.seat = the original bidder`** (only `.value` changes), so `bidderTeam`/`scoreHand` are unaffected by which teammate raised — the `raised` event carries the actual raiser's seat (`move.seat`) for the public banner, but the contract seat does not move. The scoring playout test confirms `hand_scored.result.bid` equals the raised value and lands in the correct tier (base `+2/-3` for 24, cot-doubled variants allowed).

5. **Green-at-every-boundary dependency ordering.** Task 1 (engine) leaves the server WS wire tests hanging (protocol still rejects RAISE/DECLINE) — Task 1 verification is scoped to engine tests + full typecheck + web unit, and explicitly defers the server suite to Task 2. Confirm Task 1 does NOT run `pnpm test` (root) or the server WS suite; the whole root suite is green only after Task 2's one-line `MOVE_TYPES` change. The client typecheck-unblockers (`cueText` `raised` case, `sw-pure` phase literal) are landed IN Task 1 so `pnpm typecheck` stays green at that boundary — verify they are the final banner/type form and not placeholders.

6. **Exhaustive-switch coverage.** Confirm the `applyMove` dispatch gained `case 'second_bid'` (its `default: err('bad_phase')` would otherwise silently reject every window move and wedge the table), and `cueText`'s no-`default` switch gained `case 'raised'` (a compile error until added). `soundForEvent` (has `default`), the `tableStore` fold (catch-all `else`), and `viewFor`/`eventVisibleTo` (no switch) correctly need no edit — verify no other exhaustive `switch(phase)`/`switch(e.type)` exists that silently drops the new members.
