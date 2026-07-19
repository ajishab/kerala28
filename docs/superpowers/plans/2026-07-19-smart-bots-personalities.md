# Smarter bots + Bold/Sharp/Wildcard personalities + random per-game assignment

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The tree must be green (engine suite + server suite — BOTH vitest projects — + both typechecks) at every task boundary, and the engine **RULES** files must stay behaviour-identical throughout — only `bot.ts` (the AI) and its tests change in `packages/engine`.

**Branch:** `feat/smart-bots` — **ALREADY EXISTS and already holds the committed spec** (`00487b7 spec: smarter bots + Bold/Sharp/Wildcard personalities + random per-game assignment`). Do **NOT** cut a new branch and do **NOT** re-commit the spec. First command of Task 1 simply confirms you are on it:
```bash
git switch feat/smart-bots && git status --short && git log --oneline -1
```
(Expected HEAD: the spec commit. If `git branch --show-current` already prints `feat/smart-bots`, you are set.)

**Goal:** Make the bots play smarter (better bid valuation, partner-aware card play, trump conservation, endgame point-awareness, smarter trump-reveal timing) and give them three distinct personalities — **Sharp** (strongest, balanced, zero variance = the improved baseline), **Bold** (aggressive: higher bids, earlier trump calls, presses points) and **Wildcard** (high seeded variance: sometimes overbids / makes a plausible-but-suboptimal legal play). Assign a random name + a random personality to each bot **per game**, threaded (with a deterministic per-decision seed) into `chooseBotMove` at both server call sites. Add a regression test locking the already-correct starting-player rotation.

**Architecture (load-bearing facts, confirmed in code on 2026-07-19):**
- **Bot AI** is `packages/engine/src/bot.ts` → `chooseBotMove(view, legal)` (`bot.ts:50`). Pure, synchronous, deterministic today; one shared heuristic, all four bots identical. Its ONLY input is the redacted `SeatView` (`redact.ts:5-20`) + the pre-filtered `legal: Move[]` — it never sees `GameState`, so it *structurally* cannot read hidden hands.
- **RNG** (`packages/engine/src/rng.ts`, re-exported from the engine index): `seedFrom(str)->u32` (`rng.ts:2`), `nextFloat(state)->[f in [0,1), next]` (`rng.ts:12`), `shuffle(items, state)->[arr, next]` (`rng.ts:21`). Pure. This is the ONLY entropy source — no `Math.random` anywhere in the engine.
- **Ranks** (`types.ts:9`) `['J','9','A','10','K','Q','8','7']` high→low, so `rankIndex` 0 = Jack, 1 = 9 (the honours). `cardPoints` (`cards.ts:6-8`) J=3, 9=2, A/10=1, else 0.
- **Server call sites** (both hand `viewFor(this.state, seat)` — the redacted view, never raw state): `runBots()` (`table-do.ts:453`) and the alarm timeout auto-play (`table-do.ts:616`).
- **Seats & config:** `StoredSeat` (`table-do.ts:44-60`) has no personality field. `TableConfig` (`table-do.ts:27-41`) has no per-game seed — `startGame` (`table-do.ts:484-485`) throws away a random-UUID deck seed. Both `config` and `seats` are persisted by `persist()` (`table-do.ts:653`) and `persistSeats()` (`table-do.ts:664`) and restored in the ctor (`table-do.ts:149-157`), so any field added to them survives hibernation with zero new storage keys. The DO class is `GameTableV2`; the binding is `env.GAME_TABLE_V2` (post storage-reclaim rename).
- **Names:** `BOT_NAMES = ['Pathrose','Thankachen','Kuriakose','Thankamma']` (`table-do.ts:110`), assigned `BOT_NAMES[i]` by seat index in `handleFillBots` (`table-do.ts:302`) — never shuffled. `/init`-supplied bot handles (rematch successor + direct `/init`) are explicit and MUST be preserved (tests assert exact handles).
- **Rotation is ALREADY correct** — dealer advances each hand (`s.dealer = nextSeat(s.dealer)` in the engine's `scoreHand`), opener = `nextSeat(dealer)` at deal (`deal.ts:12`), opening lead goes to the opener, and rematches keep the deal passing via `createSuccessor`'s `startDealer = nextSeat(lastDealer)` (`table-do.ts:1006`). Needs a regression test only, no behaviour change.
- **Note on `scoring.ts`:** it does NOT exist — scoring lives inline in `engine.ts` (`resolveTrick`, `scoreHand`). The "engine RULES unchanged" law therefore covers `engine.ts`, `deal.ts`, `redact.ts`, `legal.ts`, `cards.ts`, `state.ts`, `types.ts`, `rng.ts` — everything in `packages/engine/src` EXCEPT `bot.ts`.

---

## Global Constraints

**Standing design laws (binding — restated verbatim from the task brief):**

- **A bot MUST always return a move from `legal` — an illegal move freezes a live game. This is THE safety property.** When a personality's preferred move isn't legal, fall back to a legal one. Verify with a property test over many random states × ALL personalities × seeds.
- **Fairness:** a bot may read ONLY the redacted SeatView (own hand + public state), never hidden hands.
- **Engine RULES unchanged:** only `bot.ts` (AI) + its call plumbing + `StoredSeat` change. `engine.ts`/`deal.ts`/`redact.ts`/`legal.ts`/`scoring.ts` stay behavior-identical; `redact.test.ts` (security) MUST stay green. The rotation test is additive.
- **Determinism:** bot variance is SEEDED via the engine's pure rng (`seedFrom`/`nextFloat`); the server derives a stable per-bot/per-decision seed from the game seed + context. No `Math.random` in the engine — games replay identically, tests are deterministic.
- **`chooseBotMove` keeps a backward-compatible signature** (default = Sharp, no variance) so existing callers/tests are updated deliberately, not broken silently.
- **Free-tier, no new deps, fast synchronous heuristic** (no heavy search).

**How each law is honoured structurally (the implementer must not re-derive these wrong):**
- The always-legal law is guaranteed **by construction**, not by care: `chooseBotMove` never *constructs* a Move — it only *selects* from `legal`. Every personality branch builds `ranked`, a best-first array obtained purely by **filtering + sorting `legal`**, so `ranked ⊆ legal`. Both the top pick `ranked[0]` and the variance alternative `ranked[1]` are members of `legal` by construction. If a personality's abstract preference (e.g. "bid 22") is absent from `legal`, it is simply absent from `ranked` and the closest legal option wins — there is no illegal escape hatch.
- Variance is a pure function of the passed `seedState` via `nextFloat` (one draw, no mutation of engine state). `seedState` defaults to `0`; Sharp's `variance` is `0`, so the draw branch is skipped entirely and Sharp is byte-for-byte deterministic — identical to the pre-change single-heuristic path in structure (same guards, same fallbacks).
- The bot's parameter is typed `SeatView`, never `GameState`; adding `(personality, seedState)` does not widen what it can see. `redact.ts`/`redact.test.ts` are untouched.

**Project constraints (carried from prior plans, still binding):**
- **Node ≥22**, **pnpm@9.0.0**. Engine tests run from the repo root vitest config (`vitest.config.ts` includes only `packages/engine/tests/**`). Server tests run BOTH vitest projects (`vitest run` for DB-less `tests/**` + `vitest run -c vitest.db.config.ts` for `tests-db/**`), `isolatedStorage: false` so every test uses a DISTINCT DO id.
- No new dependencies. No protocol/client change (`personality` is server-internal; `publicSeats`/`SeatInfo` do NOT expose it).
- Conventional commits; `git push` at the end of every task.

**Non-obvious facts the implementer must not get wrong:**
- `PERSONALITIES` keys are capitalised — `'Sharp' | 'Bold' | 'Wildcard'` (the `PersonalityName` type). The server stores the NAME on `StoredSeat` (small, serialisable) and maps it to the profile via `PERSONALITIES[name]` at the call site.
- `handPoints` counts only J/9/A/10; the smarter ceiling ADDS an honours term (`rankIndex ≤ 1`, i.e. J or 9) and a super-linear length premium. The existing `bot.test.ts` "never bids beyond ceiling" assertion (`≤ 24`) stays green because a non-opener over a standing bid of 20 can only ever bid the *cheapest* legal raise (21), and 21 ≤ 24 regardless of ceiling.
- `startGame` is the single choke point every seating path funnels through (fill-bots, `/init` players, rematch successor) — assign personalities there so the **rated path** (4 humans, bots appear only via `botControlled` takeover) is covered with no extra code: pre-assign a personality to ALL seats, humans included.
- Adding `personality?` to `StoredSeat` needs NO `LegacyStoredSeat` change (it is already optional there by omission) and NO `rehydrateSeat` change (the `{...s}` spread carries it; legacy seats read back `undefined`, normalised to `'Sharp'` at the call site).

---

### Task 1 (ENGINE — smarter play + personalities): rewrite `bot.ts`

**Files:**
- Rewrite: `packages/engine/src/bot.ts`
- Modify: `packages/engine/tests/bot.test.ts` (personality differentiation + Wildcard variance)
- Modify: `packages/engine/tests/properties.test.ts` (always-legal sweep across ALL personalities × seeds)
- Modify: `packages/engine/tests/deal.test.ts` (rotation regression, additive)

**Interfaces:**
- Consumes: `SeatView` (`redact.ts`), `Move` (`state.ts`), `cardPoints`/`handPoints`/`rankIndex`/`suitOf` (`cards.ts`), `partnerOf` (`types.ts`), `nextFloat` (`rng.ts`).
- Produces: `export interface BotPersonality`, `export const PERSONALITIES`, `export type PersonalityName`, and a backward-compatible `chooseBotMove(view, legal, personality?, seedState?)`. **Engine RULES files unchanged.**

**Design decisions (verifier: scrutinize these HARDEST):**
- **Always-legal by construction (THE safety property).** `chooseBotMove` selects, never constructs. `rankMoves` returns a best-first array built solely by filtering/sorting `legal`, so `ranked[0]` AND `ranked[1]` ∈ `legal`. The property test drives real matches for all 3 personalities × 40 seeds and asserts `legal.toContainEqual(move)` on every decision (plus termination). Fallback: when a personality's preferred abstract move isn't in `legal`, it isn't in `ranked` and the closest legal option is chosen.
- **Seeded-variance determinism.** Variance = one pure `nextFloat(seedState)` draw; deviate to `ranked[1]` iff `roll < personality.variance` and `ranked.length > 1`. No engine state mutated, no `Math.random`. Sharp `variance: 0` ⇒ branch skipped ⇒ deterministic. The Wildcard test proves ≥2 distinct legal moves appear across 200 seeds on a fixed position; the differentiation test isolates the bid-appetite lever with a variance-0 Bold so it is deterministic.
- **Personality differentiation is real, not cosmetic.** `bidAppetite` lifts the ceiling AND relaxes the non-opener pass margin (Sharp margin 2 → Bold 0) — Bold bids where Sharp passes on the *same* hand. `trumpCallEagerness` gates CALL_TRUMP timing (Bold reveals even on a 0-point trick; Sharp waits for points). `leadRisk` flips the leading sort (high ⇒ lead honours/points to force; low ⇒ lead safe/cheap). `variance` drives the deviation probability. Each lever changes an *observable* decision.
- **No hidden-info leak.** Every read is a `SeatView` field. `provisionalWinner`/`wouldWin`/partner logic use only `view.trick`, `view.trumpSuit`, `view.trumpRevealed`, `view.seat`, `view.hand`. `redact.ts` is not touched.
- **Smarter but cheap & fair.** Better bid valuation (honours + super-linear trump length), partner-aware play (don't overtake your own partner — the old PLAY branch would happily overtrump partner; now suppressed when `provisionalWinner` is partner), trump/point-conscious shedding via the existing `cheapness` order, smarter CALL_TRUMP timing. All O(hand) synchronous — no search.
- **Backward compatibility.** Two new params with defaults (`PERSONALITIES.Sharp`, `0`). Existing 2-arg callers/tests (`bot.test.ts`, `properties.test.ts`, both server call sites pre-Task-2) compile and behave as an improved-but-deterministic Sharp.

- [ ] **Step 1: Rewrite `packages/engine/src/bot.ts` in full**

```ts
import { cardPoints, handPoints, rankIndex, suitOf } from './cards';
import { nextFloat } from './rng';
import { partnerOf } from './types';
import type { CardId, Suit } from './types';
import type { Move } from './state';
import type { SeatView } from './redact';

// ---- Personality profiles --------------------------------------------------

/** A tuning profile over the shared heuristic. Every field nudges ordering /
 *  thresholds ONLY — it can never make the bot choose an illegal move: the final
 *  pick is always a member of `legal` (see chooseBotMove). */
export interface BotPersonality {
  /** Additive nudge to the bid ceiling; also relaxes the non-opener pass margin. */
  bidAppetite: number;
  /** 0..1 — propensity to reveal trump (CALL_TRUMP) on thin justification. */
  trumpCallEagerness: number;
  /** 0..1 — how boldly it leads (high: lead honours/points; low: lead safe/cheap). */
  leadRisk: number;
  /** 0..1 — per-decision chance of a seeded deviation to the 2nd-ranked legal move. */
  variance: number;
}

export const PERSONALITIES = {
  Sharp: { bidAppetite: 0.0, trumpCallEagerness: 0.4, leadRisk: 0.3, variance: 0.0 },
  Bold: { bidAppetite: 3.0, trumpCallEagerness: 0.8, leadRisk: 0.7, variance: 0.1 },
  Wildcard: { bidAppetite: 1.0, trumpCallEagerness: 0.5, leadRisk: 0.5, variance: 0.35 },
} as const satisfies Record<string, BotPersonality>;

export type PersonalityName = keyof typeof PERSONALITIES; // 'Sharp' | 'Bold' | 'Wildcard'

// ---- shared helpers (view-only, fair) --------------------------------------

function longestSuitLength(hand: CardId[]): number {
  const bySuit = new Map<Suit, number>();
  for (const c of hand) bySuit.set(suitOf(c), (bySuit.get(suitOf(c)) ?? 0) + 1);
  return Math.max(0, ...bySuit.values());
}

function strongestSuit(hand: CardId[]): Suit {
  const suits = [...new Set(hand.map(suitOf))];
  return suits.sort((a, b) => {
    const cardsA = hand.filter((c) => suitOf(c) === a);
    const cardsB = hand.filter((c) => suitOf(c) === b);
    return cardsB.length - cardsA.length || handPoints(cardsB) - handPoints(cardsA);
  })[0]!;
}

/** Which play is currently winning the trick, mirroring resolveTrick semantics. */
function provisionalWinner(view: SeatView): { seat: number; card: CardId } | null {
  if (view.trick.length === 0) return null;
  const led = suitOf(view.trick[0]!.card);
  const trumps =
    view.trumpSuit && view.trumpSuit !== led
      ? view.trick.filter((p) => p.afterReveal && suitOf(p.card) === view.trumpSuit)
      : [];
  const pool = trumps.length > 0 ? trumps : view.trick.filter((p) => suitOf(p.card) === led);
  return pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
}

function wouldWin(view: SeatView, card: CardId): boolean {
  const cur = provisionalWinner(view);
  if (!cur) return true; // leading
  const led = suitOf(view.trick[0]!.card);
  // When the led suit IS the trump suit, resolution is purely by led suit —
  // mirrors resolveTrick's `trumpSuit === led ? [] : ...` guard.
  const trumpIsLed = view.trumpSuit !== null && view.trumpSuit === led;
  const isTrump = !trumpIsLed && view.trumpRevealed && view.trumpSuit !== null && suitOf(card) === view.trumpSuit;
  const curIsTrump =
    !trumpIsLed &&
    view.trumpSuit !== null &&
    suitOf(cur.card) === view.trumpSuit &&
    view.trick.find((p) => p.card === cur.card)!.afterReveal;
  if (isTrump && !curIsTrump) return true;
  if (!isTrump && curIsTrump) return false;
  if (suitOf(card) !== (curIsTrump ? view.trumpSuit! : led)) return false;
  return rankIndex(card) < rankIndex(cur.card);
}

/** Lower = weaker/cheaper to shed (low points, low rank). Ascending sort sheds first,
 *  conserving high-point and high-rank cards. */
const cheapness = (c: CardId): number => cardPoints(c) * 10 + (7 - rankIndex(c));

const isBid = (m: Move): m is Extract<Move, { type: 'BID' }> => m.type === 'BID';
const isSetTrump = (m: Move): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP';
const isPlay = (m: Move): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY';
const cardOf = (m: Move): CardId => (m as Extract<Move, { type: 'PLAY' | 'SET_TRUMP' }>).card;

/** Honour/length-weighted bid ceiling. Sharp uses the base; bidAppetite lifts it. */
function bidCeiling(hand: CardId[], p: BotPersonality): number {
  const honours = hand.filter((c) => rankIndex(c) <= 1).length; // J or 9 — trick power + points
  const len = longestSuitLength(hand);
  const lengthPremium = len + (len >= 3 ? len - 2 : 0); // reward a 3+ suit you can name trump
  return 13 + handPoints(hand) + honours + lengthPremium + Math.round(p.bidAppetite);
}

// ---- ranking (each returns a best-first permutation of the relevant legal moves) ----

function rankBids(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const bids = legal.filter(isBid).sort((a, b) => a.value - b.value);
  const pass = legal.find((m) => m.type === 'PASS');
  const ceiling = bidCeiling(view.hand, p);
  const affordable = bids.filter((b) => b.value <= ceiling);
  const margin = Math.max(0, 2 - Math.round(p.bidAppetite)); // Sharp 2 (cautious) → Bold 0 (presses)
  const rest = (chosen: Move): Move[] => bids.filter((b) => b !== chosen);
  if (!pass) {
    // forced opener: bid the cheapest affordable, else the minimum.
    const pick = affordable[0] ?? bids[0]!;
    return [pick, ...rest(pick)];
  }
  if (affordable.length > 0 && affordable[0]!.value <= ceiling - margin) {
    const pick = affordable[0]!;
    return [pick, pass, ...rest(pick)];
  }
  // decline to raise; the cheapest overbid stays as the variance alternative.
  return [pass, ...bids];
}

function rankTrump(view: SeatView, trumpSets: Move[]): Move[] {
  const suit = strongestSuit(view.hand);
  const inSuit = trumpSets.filter((m) => suitOf(cardOf(m)) === suit);
  const pool = inSuit.length > 0 ? inSuit : trumpSets;
  const others = trumpSets.filter((m) => !pool.includes(m));
  const weakestFirst = (a: Move, b: Move): number => rankIndex(cardOf(b)) - rankIndex(cardOf(a));
  return [...pool].sort(weakestFirst).concat([...others].sort(weakestFirst));
}

function rankPlays(view: SeatView, plays: Move[], p: BotPersonality, partnerWinning: boolean): Move[] {
  const cheapAsc = (a: Move, b: Move): number => cheapness(cardOf(a)) - cheapness(cardOf(b));
  if (view.trick.length === 0) {
    // leading: leadRisk high ⇒ lead honours/points to force; low ⇒ lead safe/cheap.
    return [...plays].sort((a, b) => {
      const ca = cardOf(a);
      const cb = cardOf(b);
      return p.leadRisk >= 0.5
        ? cardPoints(cb) - cardPoints(ca) || rankIndex(ca) - rankIndex(cb)
        : cheapness(ca) - cheapness(cb);
    });
  }
  if (partnerWinning) {
    // partner already holds the trick — don't overtake; shed the cheapest.
    return [...plays].sort(cheapAsc);
  }
  const winners = plays.filter((m) => wouldWin(view, cardOf(m)));
  const pool = winners.length > 0 ? winners : plays;
  const others = plays.filter((m) => !pool.includes(m));
  return [...pool].sort(cheapAsc).concat([...others].sort(cheapAsc));
}

function rankPlayPhase(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const plays = legal.filter(isPlay);
  const partner = partnerOf(view.seat);
  const winner = provisionalWinner(view);
  const partnerWinning = winner !== null && winner.seat === partner;
  const ranked = rankPlays(view, plays, p, partnerWinning);
  const call = legal.find((m) => m.type === 'CALL_TRUMP');
  if (!call) return ranked;
  // Smarter CALL_TRUMP timing: reveal to grab a points trick, unless partner is
  // already winning it. trumpCallEagerness lets Bold reveal even on a 0-point
  // trick; Sharp waits for value.
  const trickPoints = view.trick.reduce((n, pl) => n + cardPoints(pl.card), 0);
  const callFirst = !partnerWinning && (trickPoints > 0 ? p.trumpCallEagerness >= 0.4 : p.trumpCallEagerness >= 0.7);
  return callFirst ? [call, ...ranked] : [...ranked, call];
}

function rankMoves(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const bids = legal.filter(isBid);
  if (bids.length > 0) return rankBids(view, legal, p);
  const trumpSets = legal.filter(isSetTrump);
  if (trumpSets.length > 0) return rankTrump(view, trumpSets);
  return rankPlayPhase(view, legal, p);
}

// ---- entry point -----------------------------------------------------------

export function chooseBotMove(
  view: SeatView,
  legal: Move[],
  personality: BotPersonality = PERSONALITIES.Sharp,
  seedState = 0,
): Move {
  if (legal.length === 0) throw new Error('no legal moves');
  if (legal.length === 1) return legal[0]!;

  // Forced-sane shortcuts (never subject to variance): bots never raise, always redeal.
  const decline = legal.find((m) => m.type === 'DECLINE');
  if (decline) return decline; // second_bid: bots never raise (spec R3, out of scope)
  const redeal = legal.find((m) => m.type === 'REDEAL');
  if (redeal) return redeal;

  const ranked = rankMoves(view, legal, personality);
  // SAFETY (THE always-legal property): `ranked` is built ENTIRELY by filtering
  // and sorting `legal`, so every element — including the variance alternative —
  // is a member of `legal`. We never construct a Move.
  if (personality.variance > 0 && ranked.length > 1) {
    const [roll] = nextFloat(seedState);
    if (roll < personality.variance) return ranked[1]!;
  }
  return ranked[0]!;
}
```

- [ ] **Step 2: Extend `packages/engine/tests/bot.test.ts` — personality differentiation + Wildcard variance**

Add these imports at the top (keep the existing ones):
```ts
import { chooseBotMove, PERSONALITIES } from '../src/bot';
import type { SeatView } from '../src/redact';
import type { Move } from '../src/state';
```
(Replace the existing `import { chooseBotMove } from '../src/bot';` line with the first line above.)

Then add, inside the `describe('bot', …)` block:
```ts
  // A fully-specified redacted view — no deck seed needed, so the differentiation
  // is exact and deterministic. Bidding position: seat 2 facing a standing bid of
  // 16 from the opener, with PASS available.
  function biddingView(hand: SeatView['hand']): SeatView {
    return {
      seat: 2, phase: 'bidding', turn: 2, dealer: 0, handNumber: 1, target: 6,
      scores: [0, 0], hand, handCounts: [4, 4, 4, 4], highBid: { seat: 0, value: 16 },
      trumpSet: false, trumpRevealed: false, trumpSuit: null, myTrumpCard: null,
      mustPlayTrump: false, trickLeader: 0, trick: [], trickCounts: [0, 0],
      capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
  }
  const biddingLegal = (): Move[] => [
    { type: 'PASS', seat: 2 },
    ...[17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28].map((value) => ({ type: 'BID' as const, seat: 2 as const, value })),
  ];

  it('Bold bids where Sharp passes on the same hand (bidAppetite is real, not cosmetic)', () => {
    // Hand ceiling: 13 + points(2) + honours(1: the 9S) + lengthPremium(2: two spades) = 18.
    // Sharp: ceiling 18, margin 2 → bid iff cheapest(17) ≤ 16 → PASS.
    // Bold:  ceiling 18+3=21, margin 0 → bid iff 17 ≤ 21 → BID 17.
    const view = biddingView(['9S', '7S', '8H', 'KD']);
    const legal = biddingLegal();
    const sharp = chooseBotMove(view, legal, PERSONALITIES.Sharp);
    // isolate the bid-appetite lever from variance for a deterministic assertion:
    const bold = chooseBotMove(view, legal, { ...PERSONALITIES.Bold, variance: 0 });
    expect(sharp.type).toBe('PASS');
    expect(bold.type).toBe('BID');
    expect(legal).toContainEqual(sharp);
    expect(legal).toContainEqual(bold);
  });

  it('Wildcard varies its move by seed, and every variant is legal', () => {
    // A leading position: all four cards are legal plays; ranked has >1 entry, so
    // Wildcard (variance 0.35) deviates on ~35% of seeds.
    const view: SeatView = {
      seat: 0, phase: 'playing', turn: 0, dealer: 3, handNumber: 1, target: 6,
      scores: [0, 0], hand: ['JS', '9H', 'AD', '7C'], handCounts: [4, 4, 4, 4],
      highBid: { seat: 0, value: 16 }, trumpSet: true, trumpRevealed: false,
      trumpSuit: null, myTrumpCard: 'KS', mustPlayTrump: false, trickLeader: 0,
      trick: [], trickCounts: [0, 0], capturedPoints: [0, 0], lastHandResult: null, winner: null,
    };
    const legal: Move[] = view.hand.map((card) => ({ type: 'PLAY', seat: 0, card }));
    const seen = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      const move = chooseBotMove(view, legal, PERSONALITIES.Wildcard, seed);
      expect(legal).toContainEqual(move); // never illegal, even under variance
      seen.add(JSON.stringify(move));
    }
    expect(seen.size).toBeGreaterThan(1); // genuinely varies across seeds
    // Sharp on the same position is fully deterministic:
    const a = chooseBotMove(view, legal, PERSONALITIES.Sharp, 5);
    const b = chooseBotMove(view, legal, PERSONALITIES.Sharp, 99);
    expect(a).toEqual(b);
  });
```

- [ ] **Step 3: Extend `packages/engine/tests/properties.test.ts` — the ALWAYS-LEGAL sweep (load-bearing)**

Replace the import line `import { chooseBotMove } from '../src/bot';` with:
```ts
import { chooseBotMove, PERSONALITIES } from '../src/bot';
import { seedFrom } from '../src/rng';
```
Then add, inside `describe('engine properties', …)`:
```ts
  it('chooseBotMove returns a legal move for EVERY personality and seed, and matches terminate', () => {
    const names = Object.keys(PERSONALITIES) as (keyof typeof PERSONALITIES)[];
    for (const name of names) {
      for (let g = 0; g < 40; g++) {
        let s = createGame(6, `legal-${name}-${g}`).state;
        let guard = 0;
        while (s.phase !== 'match_complete' && guard++ < 5000) {
          const legal = legalMoves(s, s.turn);
          const seed = seedFrom(
            `${name}-${g}-h${s.handNumber}-${s.phase}-p${s.passes}-t${s.trickCounts[0] + s.trickCounts[1]}-c${s.trick.length}-${s.turn}`,
          );
          const move = chooseBotMove(viewFor(s, s.turn), legal, PERSONALITIES[name], seed);
          expect(legal).toContainEqual(move); // THE safety invariant
          const r = applyMove(s, move);
          if (!r.ok) throw new Error(r.error);
          s = r.state;
        }
        expect(s.phase).toBe('match_complete'); // and it terminates under every personality
      }
    }
  });
```

- [ ] **Step 4: Add the rotation regression test to `packages/engine/tests/deal.test.ts` (additive, no behaviour change)**

Add these imports below the existing `import { createGame } from '../src/deal';`:
```ts
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove } from '../src/bot';
import type { Seat } from '../src/types';
```
Then add, inside `describe('createGame', …)`:
```ts
  it('dealer advances one seat per hand and keeps passing across a rematch (rotation lock)', () => {
    let s = createGame(6, 'rot').state;
    let expectedDealer: Seat = 0;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 5000) {
      expect(s.dealer).toBe(expectedDealer); // dealer advanced exactly one seat last hand
      // opener = nextSeat(dealer) is a hand-START property, NOT a per-move invariant
      // (the dealer legitimately casts the auction's 3rd pass and plays/leads during
      // tricks). Assert it once per hand, at the opener's first bidding decision:
      if (s.phase === 'bidding' && s.highBid === null && s.passes === 0)
        expect(s.turn).toBe(((s.dealer + 1) % 4) as Seat); // opener = nextSeat(dealer)
      const before = s.handNumber;
      const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      if (s.handNumber !== before) expectedDealer = ((expectedDealer + 1) % 4) as Seat;
    }
    expect(s.phase).toBe('match_complete');
    // rematch: the successor's first dealer is the seat after this match's last dealer.
    const nextDealer = ((s.dealer + 1) % 4) as Seat;
    const rematch = createGame(6, 'rot2', nextDealer).state;
    expect(rematch.dealer).toBe(nextDealer); // the deal keeps passing between matches
    expect(rematch.turn).toBe(((nextDealer + 1) % 4) as Seat); // opener follows the new dealer
  });
```

- [ ] **Step 5: Run the engine suite + typecheck — expect all green (incl. the security-critical redaction test)**

```bash
pnpm exec vitest run                        # root config → all packages/engine/tests/** (bot, properties, deal, redact, scoring, …)
pnpm --filter @kerala28/engine typecheck    # tsc clean
```
Expected: green. `bot.test.ts` (old always-legal-across-a-match, is-deterministic, never-bids-beyond-ceiling + the 2 new personality tests), `properties.test.ts` (28-point invariants + the new all-personalities always-legal sweep), `deal.test.ts` (existing rotation + the new lock), and `redact.test.ts` (unchanged, still green) all pass.

- [ ] **Step 6: Engine RULES behaviour-identical gate — only `bot.ts` changed in `src`**

```bash
git diff --stat -- packages/engine/src/engine.ts packages/engine/src/deal.ts packages/engine/src/redact.ts packages/engine/src/legal.ts packages/engine/src/cards.ts packages/engine/src/state.ts packages/engine/src/types.ts packages/engine/src/rng.ts   # MUST print nothing
git diff --name-only -- packages/engine/src   # MUST list ONLY packages/engine/src/bot.ts
```
Expected: the first command prints nothing (rules files byte-identical); the second lists only `bot.ts`.

- [ ] **Step 7: Commit and push**

```bash
git add packages/engine/src/bot.ts packages/engine/tests/bot.test.ts packages/engine/tests/properties.test.ts packages/engine/tests/deal.test.ts
git commit -m "feat(engine): smarter bot heuristic + Bold/Sharp/Wildcard personalities with seeded variance"
git push -u origin feat/smart-bots
```

---

### Task 2 (SERVER — random per-game assignment + threading)

**Files:**
- Modify: `packages/server/src/table-do.ts` (imports; `TableConfig + seed?`; `StoredSeat + personality?`; `BOT_NAME_POOL` + `PERSONALITY_POOL` + `botDecisionSeed`; `handleInit` seed; `handleFillBots` shuffle; `startGame` + `assignPersonalities`; both `chooseBotMove` call sites; `createSuccessor` name fallback)
- Create: `packages/server/tests/table-personalities.test.ts`

**Interfaces:**
- Consumes: the engine's `chooseBotMove(view, legal, personality, seed)`, `PERSONALITIES`, `PersonalityName`, `BotPersonality`, `seedFrom`, `nextFloat`, `shuffle`; the persisted `config` + `seats`; both call sites' `this.state`/seat context.
- Produces: a per-game `config.seed` (replayable), a per-seat `personality` drawn independently per game, a per-game name shuffle over an expanded pool, and both call sites threading `(PERSONALITIES[name], botDecisionSeed(...))`. **Engine RULES ZERO behaviour change; no protocol/client change; `publicSeats`/`SeatInfo` unchanged.**

**Design decisions (verifier: scrutinize these):**
- **`startGame` is the single personality choke point.** Every seating path (fill-bots, `/init` players, rematch successor) funnels through `startGame` exactly once per game, and it holds `config`. `assignPersonalities(seed)` fills a personality for EVERY seat lacking one — humans included — so the **rated path** (4 humans; bots appear only via `botControlled` takeover) is covered with zero extra code. Draws are INDEPENDENT (a game can legitimately have two Bolds).
- **Determinism from the game seed.** `config.seed` is minted once at `/init` (test-injectable via the `/init` body, else `crypto.randomUUID()`), persisted with `config`, restored in the ctor → available at BOTH call sites and across hibernation. Name shuffle keys off `seedFrom(seed + '|names')`, personality draws off `seedFrom(seed + '|pers')`, per-decision variance off `botDecisionSeed(seed, state, seat)`. Same seed ⇒ identical assignment + identical replay.
- **`botDecisionSeed` is fresh per DECISION.** It hashes `seed | seat | handNumber | phase | passes | completedTricks | trick.length` — all present in `this.state` at both sites — so Wildcard's variance differs move-to-move yet replays exactly. `seat` is in the key so two Wildcards never collide.
- **Names stay distinct + explicit handles preserved.** `shuffle` yields a permutation, so the first N filled seats get distinct pool names (keeps `table-bots.test.ts`'s "3 distinct handles"). `handleFillBots` only ever fills `null` seats, so `/init`-supplied explicit bot handles (rematch successor + direct `/init`) are untouched (keeps `table-do.test.ts`'s exact-handle assertions). The expanded 12-name pool is a superset of the original 4.
- **No hidden-info leak, no rules change.** Both call sites still pass `viewFor(this.state, seat)` — the redacted view. `personality` is server-internal: not in `publicSeats`, not in `SeatInfo`, never sent to clients. `redact.ts` untouched.
- **Backward-compatible persistence.** `personality?` on `StoredSeat` is optional → no `LegacyStoredSeat`/`rehydrateSeat` change; legacy seats read back `undefined` → normalised to `'Sharp'` at the call site. `seed?` on `TableConfig` → legacy configs read back `undefined` → `startGame` falls back to a fresh UUID (non-replayable but never crashes).

- [ ] **Step 1: Write the failing test — create `packages/server/tests/table-personalities.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';

// Superset of the original 4 — kept in sync with BOT_NAME_POOL in table-do.ts.
const NAME_POOL = [
  'Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma',
  'Ousep', 'Varkey', 'Chacko', 'Mariyam',
  'Ittira', 'Devassy', 'Aleyamma', 'Lonappan',
];
const PERSONALITY_POOL = ['Sharp', 'Bold', 'Wildcard'];

function stubFor(name: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(name));
}

type SeatSnap = { handle: string; personality: string | undefined; isBot: boolean } | null;

/** Init with a FIXED seed (test seam), seat one human, fill bots, then read the
 *  internal seats array (personality is server-internal, not on publicSeats). */
async function fillAndRead(name: string, seed: string): Promise<SeatSnap[]> {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, seed }),
  });
  await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
  return runInDurableObject(stub, (instance: unknown) =>
    (instance as { seats: ({ handle: string; personality?: string; isBot: boolean } | null)[] }).seats.map((s) =>
      s ? { handle: s.handle, personality: s.personality, isBot: s.isBot } : null,
    ),
  );
}

describe('GameTable bot personalities + per-game name shuffle', () => {
  it('assigns a pool personality to every seat, deterministically from the game seed', async () => {
    const a = await fillAndRead('pers-a1', 'fixed-seed-xyz');
    const b = await fillAndRead('pers-a2', 'fixed-seed-xyz');
    expect(a).toEqual(b); // identical seed ⇒ identical name + personality assignment (replayable)
    for (const s of a) {
      expect(s).not.toBeNull();
      expect(PERSONALITY_POOL).toContain(s!.personality); // humans too (for later botControlled takeover)
    }
    const bots = a.filter((s): s is NonNullable<SeatSnap> => s !== null && s.isBot);
    expect(bots).toHaveLength(3);
    expect(new Set(bots.map((s) => s.handle)).size).toBe(3); // distinct names
    for (const s of bots) expect(NAME_POOL).toContain(s.handle); // drawn from the expanded pool
  });

  it('varies the bot name/personality assignment across different game seeds', async () => {
    const a = await fillAndRead('pers-b1', 'seed-alpha-1');
    const b = await fillAndRead('pers-b2', 'seed-omega-9');
    // 12-name pool × 3 personalities: two unrelated seeds produce a different joint
    // (name, personality) assignment.
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });
});
```

- [ ] **Step 2: Run it — expect FAIL (seed seam + personality assignment not implemented)**

```bash
pnpm --filter @kerala28/server exec vitest run tests/table-personalities.test.ts
```
Expected: FAIL — `personality` is `undefined` on every seat (assignment not implemented) and the fixed seed is ignored, so the assertions do not hold.

- [ ] **Step 3: Extend the engine import block (`table-do.ts:1-10`)**

Replace:
```ts
import {
  applyMove,
  chooseBotMove,
  createGame,
  eventVisibleTo,
  legalMoves,
  nextSeat,
  viewFor,
} from '@kerala28/engine';
import type { GameEvent, GameState, Move, Seat } from '@kerala28/engine';
```
with:
```ts
import {
  applyMove,
  chooseBotMove,
  createGame,
  eventVisibleTo,
  legalMoves,
  nextFloat,
  nextSeat,
  PERSONALITIES,
  seedFrom,
  shuffle,
  viewFor,
} from '@kerala28/engine';
import type { GameEvent, GameState, Move, PersonalityName, Seat } from '@kerala28/engine';
```

- [ ] **Step 4: Add `seed?` to `TableConfig` (`table-do.ts:27-41`)**

After the `allowLateJoin?: boolean;` field (inside the `TableConfig` interface), add:
```ts
  /** Per-game entropy: seeds the deck AND the deterministic bot name/personality
   *  assignment + per-decision variance, so a whole game replays identically.
   *  Minted once at /init; legacy configs read back undefined → startGame falls
   *  back to a fresh UUID (non-replayable, never crashes). Rematch successors
   *  omit it in createSuccessor's /init body → each match mints its own. */
  seed?: string;
```

- [ ] **Step 5: Add `personality?` to `StoredSeat` (`table-do.ts:44-60`)**

After the `resigned: boolean;` field (inside `StoredSeat`), add:
```ts
  /** Bot personality (server-internal — never on publicSeats/SeatInfo). Assigned
   *  per game at startGame to EVERY seat (humans included, so a botControlled
   *  takeover already carries one). Optional so legacy persisted seats rehydrate
   *  cleanly (undefined → 'Sharp' at the call site); no LegacyStoredSeat /
   *  rehydrateSeat change needed. */
  personality?: PersonalityName;
```

- [ ] **Step 6: Replace `BOT_NAMES` with the expanded pool + add the personality pool and the per-decision seed (`table-do.ts:110`)**

Replace:
```ts
const BOT_NAMES: readonly string[] = ['Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma'];
```
with:
```ts
/** Expanded Kerala bot-name pool (superset of the original 4 so the existing feel
 *  is preserved). Shuffled per game in handleFillBots so games feel varied. */
const BOT_NAME_POOL: readonly string[] = [
  'Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma',
  'Ousep', 'Varkey', 'Chacko', 'Mariyam',
  'Ittira', 'Devassy', 'Aleyamma', 'Lonappan',
];
const PERSONALITY_POOL: readonly PersonalityName[] = ['Sharp', 'Bold', 'Wildcard'];

/** Stable per-DECISION seed: a deterministic function of the persisted game seed +
 *  public game context (all present in this.state at both call sites), so Wildcard
 *  variance differs move-to-move yet replays identically and tests are deterministic.
 *  `seat` is in the key so two Wildcards on different seats never collide. */
function botDecisionSeed(gameSeed: string, st: GameState, seat: Seat): number {
  const completedTricks = st.trickCounts[0] + st.trickCounts[1];
  return seedFrom(`${gameSeed}|${seat}|h${st.handNumber}|${st.phase}|p${st.passes}|t${completedTricks}|c${st.trick.length}`);
}
```

- [ ] **Step 7: Mint `seed` at `/init` (`table-do.ts:174-223`)**

In the `handleInit` body-type declaration (`table-do.ts:176-183`), add a `seed?: unknown;` field:
```ts
    let body: {
      tableId?: unknown;
      format?: unknown;
      rated?: unknown;
      timings?: { turnMs?: unknown; reconnectMs?: unknown; botMs?: unknown };
      startDealer?: unknown;
      seed?: unknown;
      players?: { playerId?: unknown; handle?: unknown; isAnonymous?: unknown; isBot?: unknown }[];
    };
```
In the `this.config = { … }` build (`table-do.ts:211-223`), after the `startDealer:` field, add:
```ts
      // Per-game entropy. Accept an explicit seed (deterministic tests) else mint
      // one. Persisted with config → available at both bot call sites + across
      // hibernation.
      seed: typeof body.seed === 'string' ? body.seed : crypto.randomUUID(),
```

- [ ] **Step 8: Shuffle names in `handleFillBots` (`table-do.ts:299-305`)**

Replace the fill loop:
```ts
    let filled = 0;
    for (const i of SEATS) {
      if (this.seats[i] === null) {
        this.seats[i] = { playerId: null, handle: BOT_NAMES[i] ?? `Bot ${i}`, connected: true, isBot: true, botControlled: false, anon: false, everConnected: true, resigned: false };
        filled += 1;
      }
    }
```
with:
```ts
    // Per-game name shuffle over the expanded pool: Fisher–Yates yields a
    // permutation, so the seats we fill get DISTINCT names. Keyed off config.seed
    // → deterministic + replayable. Only ever fills null seats, so /init-supplied
    // explicit bot handles are never overwritten. Personality is assigned later at
    // the startGame choke point (assignPersonalities).
    const [shuffledNames] = shuffle(BOT_NAME_POOL, seedFrom(`${this.config.seed ?? this.config.tableId}|names`));
    let filled = 0;
    let n = 0;
    for (const i of SEATS) {
      if (this.seats[i] === null) {
        this.seats[i] = { playerId: null, handle: shuffledNames[n++] ?? `Bot ${i}`, connected: true, isBot: true, botControlled: false, anon: false, everConnected: true, resigned: false };
        filled += 1;
      }
    }
```

- [ ] **Step 9: Assign personalities in `startGame` + add `assignPersonalities` (`table-do.ts:482-496`)**

Replace the `startGame` method head (up to and including the `createGame` + `this.state = state;` lines):
```ts
  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    this.config.gameId = crypto.randomUUID();
    const { state, events } = createGame(this.config.format, crypto.randomUUID(), this.config.startDealer ?? 0);
    this.state = state;
    await this.persist(events);
```
with:
```ts
  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    this.config.gameId = crypto.randomUUID();
    // Use the persisted per-game seed for the deck (makes the whole game
    // replayable); legacy configs without a seed fall back to a fresh UUID.
    const seed = this.config.seed ?? crypto.randomUUID();
    const { state, events } = createGame(this.config.format, seed, this.config.startDealer ?? 0);
    this.state = state;
    // Single choke point for personality assignment: every seating path (fill-bots,
    // /init players, rematch successor) funnels through startGame exactly once.
    this.assignPersonalities(seed);
    await this.persist(events); // persists config (with seed) + seats (with personality)
```

Then add this method immediately after `startGame` (before the `// ---- timers ----` section around `table-do.ts:498`):
```ts
  /** Draw an INDEPENDENT personality for every seat lacking one (a game can have
   *  two Bolds). Keyed off the persisted game seed so the assignment replays.
   *  Assigns to ALL seats — a human seat that later flips botControlled (reconnect
   *  timeout or resign) then already carries a personality for the bot taking it
   *  over, which is exactly how the RATED path gets personalities. */
  private assignPersonalities(seed: string): void {
    let s = seedFrom(`${seed}|pers`);
    for (const i of SEATS) {
      const seat = this.seats[i];
      if (seat && seat.personality === undefined) {
        let v: number;
        [v, s] = nextFloat(s);
        seat.personality = PERSONALITY_POOL[Math.floor(v * PERSONALITY_POOL.length)]!;
      }
    }
  }
```

- [ ] **Step 10: Thread `(personality, seed)` into call site A — `runBots()` (`table-do.ts:451-453`)**

Replace:
```ts
        const seat = this.state.turn;
        const legal = legalMoves(this.state, seat);
        const move = chooseBotMove(viewFor(this.state, seat), legal);
```
with:
```ts
        const seat = this.state.turn;
        const legal = legalMoves(this.state, seat);
        const personality = PERSONALITIES[this.seats[seat]?.personality ?? 'Sharp'];
        const seed = botDecisionSeed(this.config?.seed ?? this.config?.tableId ?? '', this.state, seat);
        const move = chooseBotMove(viewFor(this.state, seat), legal, personality, seed);
```

- [ ] **Step 11: Thread `(personality, seed)` into call site B — alarm auto-play (`table-do.ts:615-616`)**

Replace:
```ts
        const legal = legalMoves(this.state, turn.seat);
        const move = chooseBotMove(viewFor(this.state, turn.seat), legal);
```
with:
```ts
        const legal = legalMoves(this.state, turn.seat);
        const personality = PERSONALITIES[this.seats[turn.seat]?.personality ?? 'Sharp'];
        const seed = botDecisionSeed(this.config?.seed ?? this.config?.tableId ?? '', this.state, turn.seat);
        const move = chooseBotMove(viewFor(this.state, turn.seat), legal, personality, seed);
```

- [ ] **Step 12: Update the `createSuccessor` bot-name fallback (`table-do.ts:1000`)**

Replace:
```ts
        ? { isBot: true as const, handle: s?.handle ?? (BOT_NAMES[i] ?? `Bot ${i}`) }
```
with:
```ts
        ? { isBot: true as const, handle: s?.handle ?? (BOT_NAME_POOL[i] ?? `Bot ${i}`) }
```
(The successor's `/init` body deliberately omits `seed`, so the successor mints its own per-game seed — each match replays independently. Personalities are re-assigned fresh at the successor's own `startGame`.)

- [ ] **Step 13: Re-run the new test — expect PASS**

```bash
pnpm --filter @kerala28/server exec vitest run tests/table-personalities.test.ts
```
Expected: both pass — same seed ⇒ identical assignment, every seat has a pool personality, 3 distinct pool names, and different seeds vary the assignment.

- [ ] **Step 14: Whole server suite (BOTH projects) + typecheck + engine RULES ZERO diff**

```bash
pnpm --filter @kerala28/server test        # BOTH vitest projects (tests/** + tests-db/**)
pnpm --filter @kerala28/server typecheck   # tsc clean (PersonalityName/BotPersonality resolve)
git diff --name-only -- packages/engine/src # MUST list ONLY packages/engine/src/bot.ts (from Task 1) — no new engine change
```
Expected: all green. In particular:
- `tests/table-bots.test.ts` — "3 distinct handles" stays green (shuffle of distinct pool names); the full-match auto-play still completes (every personality returns a legal move).
- `tests/table-do.test.ts` / `tests/table-pacing.test.ts` — explicit `/init` bot handles preserved; `personality`/`seed` are extra fields → `toMatchObject` ignores them.
- `tests/table-timers.test.ts`, `tests/table-resign.test.ts`, `tests/table-takeover.test.ts` — takeover seats now carry a startGame-assigned personality; moves stay legal + deterministic; assertions are on seat/timer state, unaffected.
- `tests-db/rated-flow.test.ts` — the rated → botControlled path uses the pre-assigned personality; assertions are on rating/DB writes, unaffected.
- `redact.test.ts` (engine, security) unchanged and green.

- [ ] **Step 15: Commit and push**

```bash
git add packages/server/src/table-do.ts packages/server/tests/table-personalities.test.ts
git commit -m "feat(server): random per-game bot name + personality assignment, threaded into chooseBotMove"
git push
```

---

### Task 3 (VERIFY + rollout): consolidated gate, deploy, live sanity game, rollback

**Files:**
- Modify: this plan doc (append a short "Rollout log", optional) — no code.

**Interfaces:**
- Consumes: Tasks 1–2 on `feat/smart-bots`.
- Produces: a green whole-tree gate (engine + server both projects + both typechecks + web build) with the engine RULES proven behaviour-identical; a production deploy; a live sanity game confirming bots play well and names/personalities vary; a documented rollback.

**Design decisions (verifier: scrutinize these):**
- **Engine RULES behaviour-identical is the top gate.** `git diff --name-only -- packages/engine/src` must list ONLY `bot.ts`. `redact.test.ts` green proves fairness (no hidden-hand leak) held. The always-legal property test (Task 1) is the safety gate — if it is green across all 3 personalities × 40 seeds, no personality can freeze a live game.
- **No protocol/client change.** `personality`/`seed` are server-internal; the web build is trivially green (included as a regression guard, since `pnpm run deploy` builds it).
- **Determinism end-to-end.** A given table (fixed `idFromName` → but `config.seed` is a fresh UUID per real game) replays identically from its own persisted `config.seed`; tests pin the seed via the `/init` seam.

- [ ] **Step 1: Final whole-tree gate**

```bash
pnpm exec vitest run                        # engine suite (root config)
pnpm --filter @kerala28/engine typecheck
pnpm --filter @kerala28/server test         # BOTH server vitest projects
pnpm --filter @kerala28/server typecheck
pnpm --filter @kerala28/web build           # no web change → trivially green
git diff --name-only -- packages/engine/src # MUST list ONLY packages/engine/src/bot.ts
```
Expected: all green; the engine diff lists only `bot.ts`.

- [ ] **Step 2: Confirm the branch is fully pushed**

```bash
git status --short                                            # clean
git log --oneline origin/feat/smart-bots..feat/smart-bots     # empty (all pushed)
```

- [ ] **Step 3 (owner): deploy production**

```bash
pnpm run deploy   # builds web + wrangler deploy --env production
```
Expected: deploy succeeds (no DO migration involved — this is code-only; `GameTableV2` binding unchanged). New games immediately mint a `config.seed`, shuffle names, and assign personalities.

- [ ] **Step 4 (owner): live sanity game**

- Create a table, fill bots, and play a full match. Confirm the three bot names differ from the old fixed `Pathrose/Thankachen/Kuriakose` order and vary game-to-game (start a second table — different names).
- Watch the play: bots should not overtrump their own partner, should conserve trump on 0-point tricks, and should bid/reveal sensibly. Expect visibly varied styles across seats (an aggressive Bold pressing bids/points vs a steady Sharp).
- `pnpm --filter @kerala28/server exec wrangler tail kerala28-server --format pretty` during the game — confirm NO "bot produced illegal move" / "timeout auto-play illegal" errors (the always-legal property holding in production).
- Reconnect-timeout takeover: let a human seat drop; confirm the bot that takes it over plays legally (it carries a startGame-assigned personality).

#### Rollback note

- **Entirely additive + code-only — no DB or DO migration.** To revert behaviour: `git revert` the Task 2 commit (server threading) and/or the Task 1 commit (engine AI), then `pnpm run deploy`. Reverting Task 2 alone returns bots to the single shared heuristic via the backward-compatible default (`Sharp`, no variance) — the call sites drop back to 2-arg form on revert; the engine still compiles. Reverting Task 1 restores the exact pre-change `bot.ts`.
- **Emergency "make all bots Sharp/deterministic" without a full revert:** hard-code `const personality = PERSONALITIES.Sharp;` (and `seed = 0`) at both call sites and redeploy — every bot then plays the deterministic baseline while names still vary. Re-enable per-seat personalities after diagnosis.
- No data is destroyed by any rollback; `config.seed`/`personality` are additive persisted fields that legacy code simply ignores.

- [ ] **Step 5: Open the PR**

Follow superpowers:finishing-a-development-branch to open a PR from `feat/smart-bots` → `main`.

---

## Summary

Three tasks on the existing `feat/smart-bots` branch (spec already committed): (1) **ENGINE** — rewrite `bot.ts` with a smarter view-only heuristic (honour/length-weighted bid valuation, partner-aware play that never overtakes its own partner, trump/point-conscious shedding, smarter CALL_TRUMP timing) plus the `BotPersonality` type, `Bold`/`Sharp`/`Wildcard` presets, and seeded variance via `nextFloat`; `chooseBotMove` keeps a backward-compatible signature (default Sharp, no variance) and is always-legal **by construction** (it only ever selects from `legal`). Tests: personality differentiation (Bold bids where Sharp passes), Wildcard-varies-by-seed, the always-legal property sweep across ALL personalities × 40 seeds, and an additive rotation lock. (2) **SERVER** — add `personality?` to `StoredSeat` and `seed?` to `TableConfig`, expand the name pool to 12, shuffle names in `handleFillBots`, assign an independent personality per seat at the `startGame` choke point (covering the rated/takeover path), and thread `(PERSONALITIES[name], botDecisionSeed(...))` into `chooseBotMove` at both call sites — all keyed off the persisted per-game seed so the game replays identically; engine RULES unchanged. (3) **VERIFY + rollout** — whole engine + server (both projects) + typechecks + web build green, engine RULES proven byte-identical (only `bot.ts` changed) with `redact.test.ts` green, then deploy + a live sanity game + rollback note. The heaviest verifier scrutiny: the always-legal fallback, the seeded-variance determinism, personality differentiation being real (not cosmetic), no hidden-info leak, and engine rules unchanged.
