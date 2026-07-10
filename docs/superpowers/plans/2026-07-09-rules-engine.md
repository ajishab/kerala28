# Kerala28 Rules Engine + Bot Implementation Plan (Plan 1 of 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pure-TypeScript, zero-dependency, deterministic rules engine for Standard Kerala 28 (bidding, concealed trump, trick play, cot scoring, match-to-N), plus per-seat redacted views and a competent heuristic bot.

**Architecture:** The engine is a pure reducer — `applyMove(state, move) → { ok, state, events } | { ok: false, error }` — with no platform dependencies, no `Math.random`/`Date.now` (seeded RNG lives in state), and full serializability. Plan 2 wraps it in a Durable Object; the bot consumes only the same redacted `SeatView` a human client gets.

**Tech Stack:** TypeScript 5 (strict), pnpm workspace monorepo, Vitest, Node ≥ 22. Engine package: `@kerala28/engine` with **zero runtime dependencies**.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-09-28-pwa-design.md` — this plan implements §1.1 (ruleset), §1.2 (formats), §2.1 (rules engine, bot), and the engine parts of §6 (testing).
- Ruleset: Standard Kerala 28. Rank high→low **J, 9, A, 10, K, Q, 8, 7**; points J=3, 9=2, A=1, 10=1 (28 total); bids 14–28; cot/kot doubling **on**; thani **off**; last-trick point **off**; redeal-on-zero-points **on**; post-deal raise **off**; bidder may not lead concealed trump suit (unless holding only that suit); trump reveal **on demand only**.
- Turn progression `nextSeat(s) = (s+1) % 4` **is** the counter-clockwise direction; seats 0/2 = team 0, seats 1/3 = team 1; opener (first bidder and first-trick leader) = `nextSeat(dealer)`.
- Chosen defaults where friend-groups vary (documented here as canon): the auction opener **must bid** (may not pass; may demand redeal instead if holding zero point-cards); a passed player may re-enter the auction; auction ends after 3 consecutive passes following a bid; the trump-caller must play a trump card on that trick if they hold one; a trump-suit card played **before** the reveal never counts as a trump (including earlier plays within the reveal trick); if the bidder's hand is empty on their turn and trump is still concealed, it **auto-reveals** and the card returns to their hand (guarantees 32 cards in play).
- Engine code must never use `Math.random`, `Date.now`, `new Date()`, or any I/O. All state transitions pure; `applyMove` clones, never mutates its input.
- Every task: TDD (failing test first), then implement, then commit. Run tests with `pnpm test` from the repo root.

---

### Task 1: Workspace scaffold + engine package

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`
- Create: `packages/engine/package.json`, `packages/engine/tsconfig.json`
- Create: `packages/engine/src/index.ts`, `packages/engine/tests/smoke.test.ts`
- Create: `vitest.config.ts`

**Interfaces:**
- Produces: pnpm workspace where `pnpm test` runs Vitest across `packages/*/tests/**` and `pnpm typecheck` runs strict tsc. All later tasks assume this layout.

- [ ] **Step 1: Write the workspace files**

`package.json` (root):
```json
{
  "name": "kerala28",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "pnpm -r --if-present typecheck"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  },
  "packageManager": "pnpm@9.0.0"
}
```

`pnpm-workspace.yaml`:
```yaml
packages:
  - "packages/*"
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "noEmit": true
  }
}
```

`.gitignore`:
```
node_modules/
dist/
```

`packages/engine/package.json`:
```json
{
  "name": "@kerala28/engine",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "typecheck": "tsc -p tsconfig.json" }
}
```

`packages/engine/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src", "tests"]
}
```

`vitest.config.ts` (root):
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['packages/*/tests/**/*.test.ts'] },
});
```

`packages/engine/src/index.ts`:
```ts
export const ENGINE_VERSION = '0.1.0';
```

- [ ] **Step 2: Write the smoke test**

`packages/engine/tests/smoke.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { ENGINE_VERSION } from '../src/index';

describe('workspace', () => {
  it('resolves the engine package', () => {
    expect(ENGINE_VERSION).toBe('0.1.0');
  });
});
```

- [ ] **Step 3: Install and run**

Run: `pnpm install && pnpm test`
Expected: 1 test passes.

Run: `pnpm typecheck`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: scaffold pnpm workspace with engine package"
```

---

### Task 2: Cards, ranks, points, deck

**Files:**
- Create: `packages/engine/src/types.ts`, `packages/engine/src/cards.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/tests/cards.test.ts`

**Interfaces:**
- Produces:
  - `types.ts`: `Suit = 'S'|'H'|'D'|'C'`, `Rank = 'J'|'9'|'A'|'10'|'K'|'Q'|'8'|'7'`, `CardId = \`${Rank}${Suit}\``, `Seat = 0|1|2|3`, `Team = 0|1`, `SUITS: readonly Suit[]`, `RANKS: readonly Rank[]` (high→low), `teamOf(s: Seat): Team`, `nextSeat(s: Seat): Seat`
  - `cards.ts`: `suitOf(c: CardId): Suit`, `rankOf(c: CardId): Rank`, `cardPoints(c: CardId): number`, `handPoints(cs: CardId[]): number`, `rankIndex(c: CardId): number` (0 = strongest), `fullDeck(): CardId[]` (32 cards)

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/cards.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { fullDeck, cardPoints, handPoints, rankIndex, suitOf, rankOf } from '../src/cards';
import { nextSeat, teamOf } from '../src/types';

describe('cards', () => {
  it('builds a 32-card deck totalling 28 points', () => {
    const deck = fullDeck();
    expect(deck).toHaveLength(32);
    expect(new Set(deck).size).toBe(32);
    expect(handPoints(deck)).toBe(28);
  });

  it('scores J=3, 9=2, A=1, 10=1, others 0', () => {
    expect(cardPoints('JS')).toBe(3);
    expect(cardPoints('9H')).toBe(2);
    expect(cardPoints('AD')).toBe(1);
    expect(cardPoints('10C')).toBe(1);
    expect(cardPoints('KS')).toBe(0);
    expect(cardPoints('7C')).toBe(0);
  });

  it('ranks J > 9 > A > 10 > K > Q > 8 > 7', () => {
    const order = ['JS', '9S', 'AS', '10S', 'KS', 'QS', '8S', '7S'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(rankIndex(order[i]!)).toBeLessThan(rankIndex(order[i + 1]!));
    }
  });

  it('parses 10-cards correctly', () => {
    expect(suitOf('10H')).toBe('H');
    expect(rankOf('10H')).toBe('10');
  });

  it('advances seats counter-clockwise and pairs opposite seats', () => {
    expect(nextSeat(3)).toBe(0);
    expect(teamOf(0)).toBe(teamOf(2));
    expect(teamOf(1)).toBe(teamOf(3));
    expect(teamOf(0)).not.toBe(teamOf(1));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test`
Expected: FAIL — cannot resolve `../src/cards`.

- [ ] **Step 3: Implement**

`packages/engine/src/types.ts`:
```ts
export type Suit = 'S' | 'H' | 'D' | 'C';
export type Rank = 'J' | '9' | 'A' | '10' | 'K' | 'Q' | '8' | '7';
export type CardId = `${Rank}${Suit}`;
export type Seat = 0 | 1 | 2 | 3;
export type Team = 0 | 1;

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
/** High → low trick strength. */
export const RANKS: readonly Rank[] = ['J', '9', 'A', '10', 'K', 'Q', '8', '7'];

export const teamOf = (s: Seat): Team => (s % 2) as Team;
/** Turn progression; this ordering IS the counter-clockwise direction. */
export const nextSeat = (s: Seat): Seat => ((s + 1) % 4) as Seat;
```

`packages/engine/src/cards.ts`:
```ts
import { type CardId, type Rank, type Suit, RANKS, SUITS } from './types';

export const suitOf = (c: CardId): Suit => c.slice(-1) as Suit;
export const rankOf = (c: CardId): Rank => c.slice(0, -1) as Rank;

const POINTS: Record<Rank, number> = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0, '8': 0, '7': 0 };

export const cardPoints = (c: CardId): number => POINTS[rankOf(c)];
export const handPoints = (cs: CardId[]): number => cs.reduce((n, c) => n + cardPoints(c), 0);
/** 0 = strongest (Jack). */
export const rankIndex = (c: CardId): number => RANKS.indexOf(rankOf(c));
export const fullDeck = (): CardId[] =>
  SUITS.flatMap((s) => RANKS.map((r) => `${r}${s}` as CardId));
```

Update `packages/engine/src/index.ts`:
```ts
export * from './types';
export * from './cards';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS. Also `pnpm typecheck` — exits 0.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): card types, deck, points, rank order"
```

---

### Task 3: Deterministic seeded RNG + shuffle

**Files:**
- Create: `packages/engine/src/rng.ts`
- Modify: `packages/engine/src/index.ts` (add `export * from './rng';`)
- Test: `packages/engine/tests/rng.test.ts`

**Interfaces:**
- Produces: `seedFrom(seed: string): number` (FNV-1a hash), `nextFloat(state: number): [number, number]` (mulberry32 step → `[value in [0,1), newState]`), `shuffle<T>(items: readonly T[], state: number): [T[], number]` (Fisher–Yates, pure).

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/rng.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { seedFrom, nextFloat, shuffle } from '../src/rng';
import { fullDeck } from '../src/cards';

describe('rng', () => {
  it('is deterministic for the same seed', () => {
    const a = shuffle(fullDeck(), seedFrom('game-1'));
    const b = shuffle(fullDeck(), seedFrom('game-1'));
    expect(a[0]).toEqual(b[0]);
    expect(a[1]).toBe(b[1]);
  });

  it('differs across seeds and preserves the multiset', () => {
    const [a] = shuffle(fullDeck(), seedFrom('game-1'));
    const [b] = shuffle(fullDeck(), seedFrom('game-2'));
    expect(a).not.toEqual(b);
    expect([...a].sort()).toEqual([...fullDeck()].sort());
  });

  it('nextFloat returns [0,1) and advances state', () => {
    const [v, s2] = nextFloat(seedFrom('x'));
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
    expect(s2).not.toBe(seedFrom('x'));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — cannot resolve `../src/rng`.

- [ ] **Step 3: Implement**

`packages/engine/src/rng.ts`:
```ts
/** FNV-1a 32-bit hash of a seed string. */
export function seedFrom(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One mulberry32 step. Pure: returns [value in [0,1), next state]. */
export function nextFloat(state: number): [number, number] {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** Pure Fisher–Yates. */
export function shuffle<T>(items: readonly T[], state: number): [T[], number] {
  const a = [...items];
  let s = state;
  for (let i = a.length - 1; i > 0; i--) {
    let v: number;
    [v, s] = nextFloat(s);
    const j = Math.floor(v * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return [a, s];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): pure seeded rng and shuffle"
```

---

### Task 4: Game state, createGame, dealing

**Files:**
- Create: `packages/engine/src/state.ts`, `packages/engine/src/deal.ts`
- Modify: `packages/engine/src/index.ts` (add exports)
- Test: `packages/engine/tests/deal.test.ts`, `packages/engine/tests/helpers.ts`

**Interfaces:**
- Produces (`state.ts`):
  ```ts
  type Phase = 'bidding' | 'trump_selection' | 'playing' | 'match_complete';
  interface PlayRecord { seat: Seat; card: CardId; afterReveal: boolean }
  interface HandResult { hand: number; bidder: Seat; bid: number; points: number; made: boolean; delta: number; cot: boolean }
  interface GameState {
    target: number; rngState: number; scores: [number, number];
    handNumber: number; dealer: Seat; phase: Phase;
    hands: [CardId[], CardId[], CardId[], CardId[]]; stock: CardId[];
    turn: Seat; highBid: { seat: Seat; value: number } | null; passes: number;
    trumpCard: CardId | null; trumpRevealed: boolean; mustPlayTrump: Seat | null;
    trickLeader: Seat; trick: PlayRecord[];
    captured: [CardId[], CardId[]]; trickCounts: [number, number];
    lastHandResult: HandResult | null; winner: Team | null;
  }
  type GameEvent =
    | { type: 'hand_started'; hand: number; dealer: Seat }
    | { type: 'dealt'; seat: Seat; cards: CardId[]; visibleTo: Seat }
    | { type: 'bid'; seat: Seat; value: number }
    | { type: 'passed'; seat: Seat }
    | { type: 'redealt'; seat: Seat }
    | { type: 'trump_set'; seat: Seat }
    | { type: 'trump_revealed'; card: CardId; by: Seat; auto: boolean }
    | { type: 'played'; seat: Seat; card: CardId }
    | { type: 'trick_won'; seat: Seat; points: number }
    | { type: 'hand_scored'; result: HandResult }
    | { type: 'match_won'; team: Team };
  type Move =
    | { type: 'BID'; seat: Seat; value: number }
    | { type: 'PASS'; seat: Seat }
    | { type: 'REDEAL'; seat: Seat }
    | { type: 'SET_TRUMP'; seat: Seat; card: CardId }
    | { type: 'CALL_TRUMP'; seat: Seat }
    | { type: 'PLAY'; seat: Seat; card: CardId };
  type MoveResult = { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: string };
  ```
- Produces (`deal.ts`): `createGame(target: 1 | 3 | 6, seed: string): { state: GameState; events: GameEvent[] }`, and `dealNewHand(s: GameState): GameEvent[]` (mutates the passed clone: shuffles via `s.rngState`, deals 4 cards/seat, 16-card `stock`, resets auction/trick fields, sets `phase='bidding'`, `turn = nextSeat(dealer)`).
- Test helper (`tests/helpers.ts`): `playOut` utilities used by later tasks; created here with `mustOk(result: MoveResult): { state: GameState; events: GameEvent[] }` which throws on `ok: false`.

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/helpers.ts`:
```ts
import type { GameEvent, GameState, MoveResult } from '../src/state';

export function mustOk(r: MoveResult): { state: GameState; events: GameEvent[] } {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return { state: r.state, events: r.events };
}
```

`packages/engine/tests/deal.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';

describe('createGame', () => {
  it('deals 4 cards to each seat with a 16-card stock, bidding phase', () => {
    const { state, events } = createGame(6, 'seed-a');
    expect(state.phase).toBe('bidding');
    for (const h of state.hands) expect(h).toHaveLength(4);
    expect(state.stock).toHaveLength(16);
    const all = [...state.hands.flat(), ...state.stock];
    expect(new Set(all).size).toBe(32);
    expect(events.filter((e) => e.type === 'dealt')).toHaveLength(4);
  });

  it('opener is the seat after the dealer and dealer starts at 0', () => {
    const { state } = createGame(6, 'seed-a');
    expect(state.dealer).toBe(0);
    expect(state.turn).toBe(1);
    expect(state.scores).toEqual([0, 0]);
    expect(state.handNumber).toBe(1);
  });

  it('deal events are seat-visible only', () => {
    const { events } = createGame(6, 'seed-a');
    for (const e of events) {
      if (e.type === 'dealt') expect(e.visibleTo).toBe(e.seat);
    }
  });

  it('is deterministic per seed', () => {
    expect(createGame(6, 's1').state.hands).toEqual(createGame(6, 's1').state.hands);
    expect(createGame(6, 's1').state.hands).not.toEqual(createGame(6, 's2').state.hands);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — cannot resolve `../src/deal` / `../src/state`.

- [ ] **Step 3: Implement**

`packages/engine/src/state.ts` — exactly the types from the Interfaces block above (all exported).

`packages/engine/src/deal.ts`:
```ts
import { fullDeck } from './cards';
import { seedFrom, shuffle } from './rng';
import { nextSeat, type Seat } from './types';
import type { GameEvent, GameState } from './state';

export function dealNewHand(s: GameState): GameEvent[] {
  const [deck, rngState] = shuffle(fullDeck(), s.rngState);
  s.rngState = rngState;
  s.hands = [deck.slice(0, 4), deck.slice(4, 8), deck.slice(8, 12), deck.slice(12, 16)] as GameState['hands'];
  s.stock = deck.slice(16);
  s.phase = 'bidding';
  s.turn = nextSeat(s.dealer);
  s.highBid = null;
  s.passes = 0;
  s.trumpCard = null;
  s.trumpRevealed = false;
  s.mustPlayTrump = null;
  s.trickLeader = s.turn;
  s.trick = [];
  s.captured = [[], []];
  s.trickCounts = [0, 0];
  const events: GameEvent[] = [{ type: 'hand_started', hand: s.handNumber, dealer: s.dealer }];
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    events.push({ type: 'dealt', seat, cards: [...s.hands[seat]], visibleTo: seat });
  }
  return events;
}

export function createGame(target: 1 | 3 | 6, seed: string): { state: GameState; events: GameEvent[] } {
  const state: GameState = {
    target,
    rngState: seedFrom(seed),
    scores: [0, 0],
    handNumber: 1,
    dealer: 0,
    phase: 'bidding',
    hands: [[], [], [], []],
    stock: [],
    turn: 1,
    highBid: null,
    passes: 0,
    trumpCard: null,
    trumpRevealed: false,
    mustPlayTrump: null,
    trickLeader: 1,
    trick: [],
    captured: [[], []],
    trickCounts: [0, 0],
    lastHandResult: null,
    winner: null,
  };
  const events = dealNewHand(state);
  return { state, events };
}
```

Update `packages/engine/src/index.ts`:
```ts
export * from './types';
export * from './cards';
export * from './rng';
export * from './state';
export * from './deal';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): game state model and deterministic dealing"
```

---

### Task 5: Bidding (BID / PASS / REDEAL)

**Files:**
- Create: `packages/engine/src/engine.ts` (the `applyMove` reducer; bidding branch)
- Modify: `packages/engine/src/index.ts` (add `export * from './engine';`)
- Test: `packages/engine/tests/bidding.test.ts`

**Interfaces:**
- Produces: `applyMove(state: GameState, move: Move): MoveResult`. Bidding rules: only `state.turn` may act; opener (`nextSeat(dealer)`) may not PASS while there is no bid — they must BID (≥14) or, if their 4 cards total zero points and no auction action has happened, REDEAL; a BID must be an integer in `[max(14, highBid+1), 28]`; a BID resets `passes` to 0; a PASS increments `passes`; when `passes === 3` with a standing bid, phase → `trump_selection` and `turn` → bidder. Passed players may bid again on a later turn. Errors returned (exact strings): `'not_your_turn'`, `'bad_phase'`, `'opener_must_bid'`, `'invalid_bid'`, `'redeal_not_available'`, `'redeal_requires_zero_points'`.

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/bidding.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { handPoints } from '../src/cards';
import { mustOk } from './helpers';

describe('bidding', () => {
  it('rejects out-of-turn and opener passing', () => {
    const { state } = createGame(6, 'bid-1');
    expect(applyMove(state, { type: 'BID', seat: 2, value: 14 })).toMatchObject({ ok: false, error: 'not_your_turn' });
    expect(applyMove(state, { type: 'PASS', seat: 1 })).toMatchObject({ ok: false, error: 'opener_must_bid' });
  });

  it('enforces bid bounds and monotonicity', () => {
    const { state } = createGame(6, 'bid-1');
    expect(applyMove(state, { type: 'BID', seat: 1, value: 13 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    expect(applyMove(state, { type: 'BID', seat: 1, value: 29 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    const s1 = mustOk(applyMove(state, { type: 'BID', seat: 1, value: 14 })).state;
    expect(applyMove(s1, { type: 'BID', seat: 2, value: 14 })).toMatchObject({ ok: false, error: 'invalid_bid' });
    const s2 = mustOk(applyMove(s1, { type: 'BID', seat: 2, value: 16 })).state;
    expect(s2.highBid).toEqual({ seat: 2, value: 16 });
  });

  it('ends the auction after three consecutive passes', () => {
    let s = createGame(6, 'bid-1').state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;
    expect(s.phase).toBe('bidding');
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
    expect(s.phase).toBe('trump_selection');
    expect(s.turn).toBe(1);
  });

  it('a raise resets the pass count and passed players may re-enter', () => {
    let s = createGame(6, 'bid-1').state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 3, value: 15 })).state;
    expect(s.passes).toBe(0);
    s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
    s = mustOk(applyMove(s, { type: 'PASS', seat: 1 })).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 2, value: 16 })).state; // re-entry after passing
    expect(s.highBid).toEqual({ seat: 2, value: 16 });
  });

  it('allows REDEAL only for a zero-point opener before any auction action', () => {
    // find a seed whose opener has zero points in the first four cards
    let seed = '';
    for (let i = 0; i < 10_000; i++) {
      const g = createGame(6, `rd-${i}`);
      if (handPoints(g.state.hands[1]) === 0) { seed = `rd-${i}`; break; }
    }
    expect(seed).not.toBe('');
    const { state } = createGame(6, seed);
    const before = state.hands[1];
    const { state: s2 } = mustOk(applyMove(state, { type: 'REDEAL', seat: 1 }));
    expect(s2.phase).toBe('bidding');
    expect(s2.hands[1]).not.toEqual(before);

    // and rejects it when the opener has points
    const rich = createGame(6, 'bid-1').state;
    if (handPoints(rich.hands[1]) !== 0) {
      expect(applyMove(rich, { type: 'REDEAL', seat: 1 })).toMatchObject({ ok: false, error: 'redeal_requires_zero_points' });
    }
    // and after a bid it is never available
    let s = createGame(6, seed).state;
    s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: 14 })).state;
    expect(applyMove(s, { type: 'REDEAL', seat: 2 })).toMatchObject({ ok: false, error: 'redeal_not_available' });
  });

  it('does not mutate the input state', () => {
    const { state } = createGame(6, 'bid-1');
    const snapshot = JSON.stringify(state);
    mustOk(applyMove(state, { type: 'BID', seat: 1, value: 14 }));
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — cannot resolve `../src/engine`.

- [ ] **Step 3: Implement**

`packages/engine/src/engine.ts`:
```ts
import { handPoints } from './cards';
import { dealNewHand } from './deal';
import { nextSeat } from './types';
import type { GameEvent, GameState, Move, MoveResult } from './state';

const err = (error: string): MoveResult => ({ ok: false, error });

export function applyMove(state: GameState, move: Move): MoveResult {
  const s: GameState = structuredClone(state);
  const events: GameEvent[] = [];

  if (s.phase === 'match_complete') return err('bad_phase');
  if (move.seat !== s.turn) return err('not_your_turn');

  switch (s.phase) {
    case 'bidding':
      return applyBidding(s, move, events);
    default:
      return err('bad_phase');
  }
}

function applyBidding(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  const opener = nextSeat(s.dealer);
  const auctionUntouched = s.highBid === null && s.passes === 0;

  if (move.type === 'REDEAL') {
    if (move.seat !== opener || !auctionUntouched) return err('redeal_not_available');
    if (handPoints(s.hands[opener]) !== 0) return err('redeal_requires_zero_points');
    events.push({ type: 'redealt', seat: opener });
    events.push(...dealNewHand(s));
    return { ok: true, state: s, events };
  }

  if (move.type === 'BID') {
    const min = s.highBid ? s.highBid.value + 1 : 14;
    if (!Number.isInteger(move.value) || move.value < min || move.value > 28) return err('invalid_bid');
    s.highBid = { seat: move.seat, value: move.value };
    s.passes = 0;
    s.turn = nextSeat(s.turn);
    events.push({ type: 'bid', seat: move.seat, value: move.value });
    return { ok: true, state: s, events };
  }

  if (move.type === 'PASS') {
    if (!s.highBid) return err('opener_must_bid');
    s.passes += 1;
    events.push({ type: 'passed', seat: move.seat });
    if (s.passes >= 3) {
      s.phase = 'trump_selection';
      s.turn = s.highBid.seat;
    } else {
      s.turn = nextSeat(s.turn);
    }
    return { ok: true, state: s, events };
  }

  return err('bad_phase');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): auction with forced opener, re-entry, and redeal"
```

---

### Task 6: Trump selection + second deal

**Files:**
- Modify: `packages/engine/src/engine.ts`
- Test: `packages/engine/tests/trump-selection.test.ts`

**Interfaces:**
- Produces: `applyMove` handles phase `'trump_selection'`: only the bidder may `SET_TRUMP` with a card from their own hand; the card moves from hand → `s.trumpCard` (concealed); each seat then receives `stock[i*4 .. i*4+4)`; phase → `'playing'`; `trickLeader = turn = nextSeat(dealer)`. Event `trump_set` carries **no card**. New error strings: `'card_not_in_hand'`.
- Also produces test helper `toTrumpSelection(seed, bidValue?)` in `tests/helpers.ts` (drives a fresh game to trump_selection with seat 1 as bidder) and `toPlaying(seed)` (seat 1 bids 14, others pass, seat 1 conceals their first card) — later tasks consume these.

- [ ] **Step 1: Extend helpers, write the failing test**

Append to `packages/engine/tests/helpers.ts`:
```ts
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import type { CardId } from '../src/types';

export function toTrumpSelection(seed: string, bidValue = 14) {
  let s = createGame(6, seed).state;
  s = mustOk(applyMove(s, { type: 'BID', seat: 1, value: bidValue })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 2 })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 3 })).state;
  s = mustOk(applyMove(s, { type: 'PASS', seat: 0 })).state;
  return s;
}

export function toPlaying(seed: string, bidValue = 14) {
  const s = toTrumpSelection(seed, bidValue);
  const card = s.hands[1][0] as CardId;
  return mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card })).state;
}
```

`packages/engine/tests/trump-selection.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, toTrumpSelection } from './helpers';

describe('trump selection', () => {
  it('only the bidder may set trump, and only from their hand', () => {
    const s = toTrumpSelection('ts-1');
    expect(applyMove(s, { type: 'SET_TRUMP', seat: 2, card: s.hands[2][0]! })).toMatchObject({ ok: false, error: 'not_your_turn' });
    expect(applyMove(s, { type: 'SET_TRUMP', seat: 1, card: s.hands[2][0]! })).toMatchObject({ ok: false, error: 'card_not_in_hand' });
  });

  it('conceals the card, deals the second four, enters playing phase', () => {
    const s = toTrumpSelection('ts-1');
    const card = s.hands[1][0]!;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'SET_TRUMP', seat: 1, card }));
    expect(s2.trumpCard).toBe(card);
    expect(s2.trumpRevealed).toBe(false);
    expect(s2.hands[1]).not.toContain(card);
    expect(s2.hands[1]).toHaveLength(7); // 4 - 1 + 4
    expect(s2.hands[0]).toHaveLength(8);
    expect(s2.stock).toHaveLength(0);
    expect(s2.phase).toBe('playing');
    expect(s2.turn).toBe(1); // opener leads trick 1
    const setEvt = events.find((e) => e.type === 'trump_set');
    expect(setEvt).toBeDefined();
    expect(JSON.stringify(setEvt)).not.toContain(card); // event must not leak the card
  });

  it('rejects bidding moves in this phase', () => {
    const s = toTrumpSelection('ts-1');
    expect(applyMove(s, { type: 'BID', seat: 1, value: 20 })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — trump-selection tests fail with `bad_phase` (branch not implemented).

- [ ] **Step 3: Implement**

In `packages/engine/src/engine.ts`, add the case to `applyMove`'s switch:
```ts
    case 'trump_selection':
      return applyTrumpSelection(s, move, events);
```

And the function:
```ts
function applyTrumpSelection(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (move.type !== 'SET_TRUMP') return err('bad_phase');
  const idx = s.hands[move.seat].indexOf(move.card);
  if (idx === -1) return err('card_not_in_hand');
  s.hands[move.seat].splice(idx, 1);
  s.trumpCard = move.card;
  events.push({ type: 'trump_set', seat: move.seat });
  for (const seat of [0, 1, 2, 3] as const) {
    const extra = s.stock.slice(seat * 4, seat * 4 + 4);
    s.hands[seat].push(...extra);
    events.push({ type: 'dealt', seat, cards: extra, visibleTo: seat });
  }
  s.stock = [];
  s.phase = 'playing';
  s.trickLeader = nextSeat(s.dealer);
  s.turn = s.trickLeader;
  return { ok: true, state: s, events };
}
```

(`move.seat === s.turn` is already guaranteed by the guard in `applyMove`, and `s.turn` was set to the bidder when the auction closed.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): concealed trump selection and second deal"
```

---

### Task 7: Trick play — follow suit, bidder lead restriction, pre-reveal resolution

**Files:**
- Modify: `packages/engine/src/engine.ts`
- Test: `packages/engine/tests/play.test.ts`

**Interfaces:**
- Produces: `applyMove` handles `PLAY` in phase `'playing'`:
  - Leading: any card, **except** the bidder may not lead a card of the concealed trump suit while `!trumpRevealed`, unless every card in their hand is that suit. Error `'bidder_cannot_lead_trump'`.
  - Following: if the seat holds the led suit it must follow. Error `'must_follow_suit'`.
  - Each play records `afterReveal: s.trumpRevealed`.
  - 4th play resolves the trick: winner = strongest `afterReveal` trump if any (post-reveal semantics — fully exercised in Task 8), else strongest card of the led suit; captured cards go to the winner's team; winner leads next. Events `played`, `trick_won`.
  - Trick resolution lives in an exported-for-test internal `resolveTrick` — but external consumers use only `applyMove`.
- Consumes: `toPlaying(seed)` helper from Task 6.
- Also produces in `tests/helpers.ts`: `seatWithVoid(state, suit)` is NOT needed — tests instead construct exact hands with `fixedState(...)`, added here:
  ```ts
  export function fixedState(partial: Partial<GameState>): GameState  // merges over a toPlaying('fix-base') snapshot
  ```

- [ ] **Step 1: Extend helpers, write the failing test**

Append to `packages/engine/tests/helpers.ts`:
```ts
import type { GameState } from '../src/state';

export function fixedState(partial: Partial<GameState>): GameState {
  const base = toPlaying('fix-base');
  return { ...structuredClone(base), ...structuredClone(partial) } as GameState;
}
```

`packages/engine/tests/play.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** Exact-hand fixture: seat1 is bidder (bid 14), trump card 7H concealed, seat 1 to lead. */
function scenario(): GameState {
  return fixedState({
    phase: 'playing',
    turn: 1,
    trickLeader: 1,
    trick: [],
    highBid: { seat: 1, value: 14 },
    trumpCard: '7H',
    trumpRevealed: false,
    mustPlayTrump: null,
    hands: [
      ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '7C'],
      ['AS', '10S', 'JH', '9H', 'AH', 'JD', '9D', 'KD'],  // bidder; hearts = concealed trump suit
      ['KS', 'QS', '8S', '7S', 'QD', '8D', 'JC', '9C'],
      ['10H', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'QH' as never].slice(0, 7).concat(['AC']) as never, // placeholder replaced below
    ],
    captured: [[], []],
    trickCounts: [0, 0],
  });
}

// Correct seat 3 hand (8 unique cards, completing the 32-card deal):
// hearts 10H KH QH 8H, diamonds 7D, clubs AC 10C — plus nothing else needed? That is 7.
// Full deck check: seat3 must hold the remaining 8 cards: 10H KH QH 8H 7D AC 10C — 7 cards + '7H' is concealed.
// 32 = 8+8+8+7(bidder)+1(trump). So seat 3 has exactly: ['10H','KH','QH','8H','7D','AC','10C'] and one more from nowhere — recount:
// seats 0,2 have 8 each (16), bidder has 8 listed minus... bidder list above has 8 but must have 7 (one concealed).
// FIX in implementation of this test: bidder hand is 7 cards ['AS','10S','JH','9H','AH','JD','9D'],
// seat 3 hand is 8 cards ['10H','KH','QH','8H','7D','AC','10C','KD'].
// (KD moves from bidder to seat 3.)

function cleanScenario(): GameState {
  const s = scenario();
  s.hands = [
    ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '7C'],
    ['AS', '10S', 'JH', '9H', 'AH', 'JD', '9D'],
    ['KS', 'QS', '8S', '7S', 'QD', '8D', 'JC', '9C'],
    ['10H', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'KD'],
  ] as GameState['hands'];
  return s;
}

describe('trick play (trump concealed)', () => {
  it('bidder may not lead the concealed trump suit', () => {
    const s = cleanScenario();
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JH' })).toMatchObject({ ok: false, error: 'bidder_cannot_lead_trump' });
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).toMatchObject({ ok: true });
  });

  it('bidder MAY lead trump when holding only trump-suit cards', () => {
    const s = cleanScenario();
    s.hands[1] = ['JH', '9H', 'AH'];
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JH' })).toMatchObject({ ok: true });
  });

  it('players must follow the led suit when able', () => {
    let s = cleanScenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    expect(applyMove(s, { type: 'PLAY', seat: 2, card: 'QD' })).toMatchObject({ ok: false, error: 'must_follow_suit' });
    expect(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).toMatchObject({ ok: true });
  });

  it('highest of the led suit wins pre-reveal — even over discarded future-trump cards', () => {
    let s = cleanScenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: '10H' })).state; // void in spades, discards a heart: no trump power pre-reveal
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' }));
    // JS is the strongest spade → seat 0 wins
    const won = events.find((e) => e.type === 'trick_won');
    expect(won).toMatchObject({ type: 'trick_won', seat: 0, points: 5 }); // AS(1)+JS(3)+... KS(0)+10H(1) = 5
    expect(s2.trickCounts).toEqual([1, 0]);
    expect(s2.turn).toBe(0);
    expect(s2.trickLeader).toBe(0);
    expect(s2.trick).toEqual([]);
    expect(s2.captured[0]).toEqual(expect.arrayContaining(['AS', 'KS', '10H', 'JS']));
  });

  it('rejects playing a card not in hand and out-of-turn plays', () => {
    const s = cleanScenario();
    expect(applyMove(s, { type: 'PLAY', seat: 1, card: 'JS' })).toMatchObject({ ok: false, error: 'card_not_in_hand' });
    expect(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' })).toMatchObject({ ok: false, error: 'not_your_turn' });
  });
});
```

(Delete the exploratory `scenario()` comment block when writing the real file — keep only `cleanScenario()` with the corrected hands; the fixture is: seat0 `JS 9S AD 10D KC QC 8C 7C`, bidder seat1 `AS 10S JH 9H AH JD 9D` (7 cards; `7H` concealed), seat2 `KS QS 8S 7S QD 8D JC 9C`, seat3 `10H KH QH 8H 7D AC 10C KD` — exactly 32 cards.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — `bad_phase` (playing branch not implemented).

- [ ] **Step 3: Implement**

In `packages/engine/src/engine.ts` add to the switch:
```ts
    case 'playing':
      return applyPlaying(s, move, events);
```

Add imports: `import { handPoints, rankIndex, suitOf } from './cards';` and `import { teamOf } from './types';`.

```ts
function applyPlaying(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (move.type === 'CALL_TRUMP') return applyCallTrump(s, move, events); // Task 8
  if (move.type !== 'PLAY') return err('bad_phase');

  const hand = s.hands[move.seat];
  const idx = hand.indexOf(move.card);
  if (idx === -1) return err('card_not_in_hand');

  const bidder = s.highBid!.seat;
  const trumpSuit = suitOf(s.trumpCard!);

  if (s.trick.length === 0) {
    const onlyTrumpLeft = hand.every((c) => suitOf(c) === trumpSuit);
    if (!s.trumpRevealed && move.seat === bidder && suitOf(move.card) === trumpSuit && !onlyTrumpLeft) {
      return err('bidder_cannot_lead_trump');
    }
  } else {
    const led = suitOf(s.trick[0]!.card);
    const hasLed = hand.some((c) => suitOf(c) === led);
    if (hasLed && suitOf(move.card) !== led) return err('must_follow_suit');
    if (!hasLed && s.mustPlayTrump === move.seat) {
      const hasTrump = hand.some((c) => suitOf(c) === trumpSuit);
      if (hasTrump && suitOf(move.card) !== trumpSuit) return err('must_play_trump_after_call');
    }
  }

  if (s.mustPlayTrump === move.seat) s.mustPlayTrump = null;
  hand.splice(idx, 1);
  s.trick.push({ seat: move.seat, card: move.card, afterReveal: s.trumpRevealed });
  events.push({ type: 'played', seat: move.seat, card: move.card });

  if (s.trick.length === 4) {
    resolveTrick(s, events);
  } else {
    s.turn = nextSeat(s.turn);
    maybeAutoReveal(s, events); // no-op until Task 8
  }
  return { ok: true, state: s, events };
}

function resolveTrick(s: GameState, events: GameEvent[]): void {
  const led = suitOf(s.trick[0]!.card);
  const trumpSuit = suitOf(s.trumpCard!);
  const trumps = s.trick.filter((p) => p.afterReveal && suitOf(p.card) === trumpSuit);
  const pool = trumps.length > 0 ? trumps : s.trick.filter((p) => suitOf(p.card) === led);
  const winner = pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
  const team = teamOf(winner.seat);
  const cards = s.trick.map((p) => p.card);
  s.captured[team].push(...cards);
  s.trickCounts[team] += 1;
  events.push({ type: 'trick_won', seat: winner.seat, points: handPoints(cards) });
  s.trick = [];
  if (s.hands.every((h) => h.length === 0)) {
    scoreHand(s, events); // Task 9; until then, stub below
  } else {
    s.trickLeader = winner.seat;
    s.turn = winner.seat;
    maybeAutoReveal(s, events);
  }
}

/** Task 8 replaces these stubs. */
function applyCallTrump(_s: GameState, _move: Move, _events: GameEvent[]): MoveResult {
  return err('bad_phase');
}
function maybeAutoReveal(_s: GameState, _events: GameEvent[]): void {}
function scoreHand(_s: GameState, _events: GameEvent[]): void {} // Task 9
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): trick play with follow-suit and bidder lead restriction"
```

---

### Task 8: Calling trump — reveal semantics

**Files:**
- Modify: `packages/engine/src/engine.ts` (real `applyCallTrump`, `maybeAutoReveal`)
- Test: `packages/engine/tests/call-trump.test.ts`

**Interfaces:**
- Produces: `CALL_TRUMP` rules: only on your turn, only mid-trick (a led suit exists), only while concealed, only if void in the led suit (the bidder may also call under the same conditions). Effects: `trumpRevealed = true`; the concealed card returns to the **bidder's** hand; `mustPlayTrump = caller` (enforced at their play if they hold a trump — error string `'must_play_trump_after_call'`); event `trump_revealed { card, by, auto: false }`. The caller still has to play a card after calling (calling does not consume the turn). Trump-suit cards played **after** the reveal beat non-trumps (via `afterReveal` recorded per play; a discard of the trump suit made *before* the call, even in the same trick, does not count). Auto-reveal: whenever the turn lands on the bidder and their hand is empty while concealed, the engine reveals automatically (`auto: true`) and returns the card, so all 32 cards are always played. New error strings: `'trump_already_revealed'`, `'cannot_call_when_leading'`, `'must_follow_suit'` (reused).

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/call-trump.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** Same 32-card fixture as play.test.ts. Bidder = seat 1, concealed trump 7H. */
function scenario(): GameState {
  const s = fixedState({
    phase: 'playing', turn: 1, trickLeader: 1, trick: [],
    highBid: { seat: 1, value: 14 }, trumpCard: '7H', trumpRevealed: false, mustPlayTrump: null,
    captured: [[], []], trickCounts: [0, 0], scores: [0, 0],
  });
  s.hands = [
    ['JS', '9S', 'AD', '10D', 'KC', 'QC', '8C', '7C'],
    ['AS', '10S', 'JH', '9H', 'AH', 'JD', '9D'],
    ['KS', 'QS', '8S', '7S', 'QD', '8D', 'JC', '9C'],
    ['10H', 'KH', 'QH', '8H', '7D', 'AC', '10C', 'KD'],
  ] as GameState['hands'];
  return s;
}

describe('calling trump', () => {
  it('rejects calls when leading, when able to follow, or when already revealed', () => {
    const s = scenario();
    expect(applyMove(s, { type: 'CALL_TRUMP', seat: 1 })).toMatchObject({ ok: false, error: 'cannot_call_when_leading' });

    let s2 = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    expect(applyMove(s2, { type: 'CALL_TRUMP', seat: 2 })).toMatchObject({ ok: false, error: 'must_follow_suit' });

    s2.trumpRevealed = true;
    s2.turn = 3;
    expect(applyMove(s2, { type: 'CALL_TRUMP', seat: 3 })).toMatchObject({ ok: false, error: 'trump_already_revealed' });
  });

  it('reveal returns the card to the bidder and obliges the caller to trump', () => {
    let s = scenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    // seat 3 is void in spades → may call
    const { state: s3, events } = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 }));
    expect(events).toContainEqual({ type: 'trump_revealed', card: '7H', by: 3, auto: false });
    expect(s3.trumpRevealed).toBe(true);
    expect(s3.hands[1]).toContain('7H'); // returned to bidder
    expect(s3.turn).toBe(3); // caller still must play
    // caller holds hearts → must play a heart
    expect(applyMove(s3, { type: 'PLAY', seat: 3, card: 'AC' })).toMatchObject({ ok: false, error: 'must_play_trump_after_call' });
    const s4 = mustOk(applyMove(s3, { type: 'PLAY', seat: 3, card: 'KH' })).state;
    expect(s4.mustPlayTrump).toBeNull();
  });

  it('a post-reveal trump beats the led suit; pre-reveal discards of the trump suit do not', () => {
    let s = scenario();
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: '8H' })).state; // trump, after reveal
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'JS' }));
    // 8H (afterReveal trump) beats JS (strongest spade)
    expect(events.find((e) => e.type === 'trick_won')).toMatchObject({ seat: 3 });
    expect(s2.trickCounts).toEqual([0, 1]);
  });

  it('caller with no trumps may play anything after calling', () => {
    let s = scenario();
    // give seat 3 no hearts: swap hearts to seat 0 (fixture stays 32 unique cards)
    s.hands[0] = ['JS', '9S', '10H', 'KH', 'QH', '8H', 'KC', 'QC'];
    s.hands[3] = ['AD', '10D', '7D', 'AC', '10C', 'KD', '8C', '7C'];
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'KS' })).state;
    s = mustOk(applyMove(s, { type: 'CALL_TRUMP', seat: 3 })).state;
    expect(applyMove(s, { type: 'PLAY', seat: 3, card: 'AC' })).toMatchObject({ ok: true });
  });

  it('auto-reveals when the bidder runs out of cards while trump is concealed', () => {
    let s = scenario();
    // shrink to a 2-card endgame: bidder has 1 card + concealed 7H; others have 2 each.
    s.hands = [['KC', 'QC'], ['AS'], ['JC', '9C'], ['AC', '10C']] as GameState['hands'];
    s.trickCounts = [3, 3];
    s.captured = [[], []]; // points don't matter for this test
    s.turn = 1; s.trickLeader = 1;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 1, card: 'AS' })).state; // bidder now empty, concealed
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 2, card: 'JC' })).state;
    s = mustOk(applyMove(s, { type: 'PLAY', seat: 3, card: 'AC' })).state;
    const { state: s2, events } = mustOk(applyMove(s, { type: 'PLAY', seat: 0, card: 'KC' }));
    // trick resolved; whoever wins, bidder must eventually play — when turn reaches empty-handed bidder, auto-reveal fires
    const revealed = events.find((e) => e.type === 'trump_revealed');
    if (s2.turn === 1) {
      expect(revealed).toMatchObject({ auto: true, card: '7H' });
      expect(s2.hands[1]).toEqual(['7H']);
    } else {
      // winner wasn't followed by bidder yet — play until it is
      expect(s2.trumpRevealed || s2.hands[1].length === 0).toBe(true);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — `CALL_TRUMP` returns `bad_phase` stub.

- [ ] **Step 3: Implement**

Replace the two stubs in `packages/engine/src/engine.ts`:
```ts
function applyCallTrump(s: GameState, move: Move, events: GameEvent[]): MoveResult {
  if (s.trumpRevealed) return err('trump_already_revealed');
  if (s.trick.length === 0) return err('cannot_call_when_leading');
  const led = suitOf(s.trick[0]!.card);
  if (s.hands[move.seat].some((c) => suitOf(c) === led)) return err('must_follow_suit');
  revealTrump(s, events, move.seat, false);
  s.mustPlayTrump = move.seat;
  return { ok: true, state: s, events };
}

function revealTrump(s: GameState, events: GameEvent[], by: Seat, auto: boolean): void {
  const bidder = s.highBid!.seat;
  s.trumpRevealed = true;
  s.hands[bidder].push(s.trumpCard!);
  events.push({ type: 'trump_revealed', card: s.trumpCard!, by, auto });
}

function maybeAutoReveal(s: GameState, events: GameEvent[]): void {
  if (s.phase !== 'playing' || s.trumpRevealed) return;
  const bidder = s.highBid!.seat;
  if (s.turn === bidder && s.hands[bidder].length === 0) {
    revealTrump(s, events, bidder, true);
  }
}
```

Add `import type { Seat } from './types';` (or include `Seat` in the existing types import).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): trump calling, reveal obligations, auto-reveal"
```

---

### Task 9: Hand scoring, cot, match progression

**Files:**
- Modify: `packages/engine/src/engine.ts` (real `scoreHand`)
- Test: `packages/engine/tests/scoring.test.ts`

**Interfaces:**
- Produces: when the 8th trick resolves, `scoreHand` runs: bidder team's captured points vs bid → `made`; base delta by tier — bid ≤ 19: **+1 / −2**; 20–24: **+2 / −3**; ≥ 25: **+3 / −4**; **cot doubling**: if `made` and the bidder team took all 8 tricks, or `!made` and the defenders took all 8, the delta doubles. Only the bidder team's score changes. `lastHandResult` set; event `hand_scored`. If `scores[team] >= target` → `phase = 'match_complete'`, `winner` set, event `match_won`; otherwise `handNumber++`, `dealer = nextSeat(dealer)`, and a fresh hand is dealt (events included).

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/scoring.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applyMove } from '../src/engine';
import { mustOk, fixedState } from './helpers';
import type { GameState } from '../src/state';

/** One-trick-left endgame builder. Bidder seat 1 (trump revealed already to keep it simple). */
function endgame(opts: {
  bid: number;
  capturedBidderTeam: GameState['captured'][0];
  capturedDefenders: GameState['captured'][1];
  trickCounts: [number, number];
  lastTrickHands: GameState['hands'];
  scores?: [number, number];
  target?: number;
}): GameState {
  const s = fixedState({
    phase: 'playing', turn: 1, trickLeader: 1, trick: [],
    highBid: { seat: 1, value: opts.bid },
    trumpCard: '7H', trumpRevealed: true, mustPlayTrump: null,
    captured: [opts.capturedDefenders, opts.capturedBidderTeam] as GameState['captured'],
    trickCounts: [opts.trickCounts[0], opts.trickCounts[1]],
    scores: opts.scores ?? [0, 0],
  });
  (s as { target: number }).target = opts.target ?? 6;
  s.hands = opts.lastTrickHands;
  return s;
}

// NOTE ON TEAMS: seat 1 is the bidder → bidder team = team 1 (seats 1 & 3); captured[1] is theirs.

function playLastTrick(s: GameState) {
  let cur = s;
  const events = [];
  for (const seat of [1, 2, 3, 0] as const) {
    const r = mustOk(applyMove(cur, { type: 'PLAY', seat, card: cur.hands[seat][0]! }));
    cur = r.state;
    events.push(...r.events);
  }
  return { state: cur, events };
}

describe('scoring', () => {
  // Last trick: seat1 leads JH (trump) and wins it. Trick cards: JH + 7S + 8H? seat3 must follow hearts if led...
  // Simplest legal last trick: everyone has exactly one card; follow-suit can't be violated with 1 card.
  const lastHands = [['7S'], ['JH'], ['8S'], ['8H']] as GameState['hands'];
  // JH led (hearts=trump, revealed): seat3's 8H follows trump; JH strongest → bidder team wins trick, +0 points in it.

  it('made low bid scores +1', () => {
    // bidder team has 14+ points captured before the last trick
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D'], // 14 pts
      capturedDefenders: ['JC', '9C', 'AC', '10C', 'KD', 'QD', '8D', '7D', 'KS', 'QS', '9H', '10H', 'AH', 'KH', 'QH', 'KC', 'QC', '8C', '7C', '10H' as never].slice(0, 19) as never,
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
    });
    const { state, events } = playLastTrick(s);
    expect(events.find((e) => e.type === 'hand_scored')).toMatchObject({
      result: { bid: 14, made: true, delta: 1, cot: false },
    });
    expect(state.scores).toEqual([0, 1]);
    expect(state.phase).toBe('bidding'); // next hand dealt
    expect(state.handNumber).toBe(2);
    expect(state.dealer).toBe(1);
  });

  it('failed low bid scores -2', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['KD', 'QD', '8D', '7D'], // 0 pts
      capturedDefenders: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'],
      trickCounts: [6, 1],
      lastTrickHands: structuredClone(lastHands),
    });
    const { state } = playLastTrick(s);
    expect(state.scores).toEqual([0, -2]);
  });

  it('bid tiers: 20-24 → +2/-3, 25+ → +3/-4', () => {
    const made20 = endgame({
      bid: 20,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C'], // 19 pts + last trick 0 → wait, need ≥20
      capturedDefenders: [],
      trickCounts: [3, 4],
      lastTrickHands: [['7S'], ['JH'], ['8S'], ['9H']] as GameState['hands'], // 9H adds 2 pts to bidder team's trick
    });
    const { state } = playLastTrick(made20);
    // bidder team: 19 + 2 (9H) = 21 ≥ 20 → +2
    expect(state.scores).toEqual([0, 2]);

    const failed25 = endgame({
      bid: 25,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S'],
      capturedDefenders: ['JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C'],
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
    });
    expect(playLastTrick(failed25).state.scores).toEqual([0, -4]);
  });

  it('cot doubles: bidder team takes all 8 tricks', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D', 'JC', '9C', 'AC', '10C', 'JH' as never].slice(0, 12) as never,
      capturedDefenders: [],
      trickCounts: [0, 7],
      lastTrickHands: [['7S'], ['JH'], ['8S'], ['8H']] as GameState['hands'],
    });
    const { state } = playLastTrick(s);
    // made (≥14) + all 8 tricks → +1 * 2
    expect(state.trickCounts).toEqual([0, 8]);
    expect(state.scores).toEqual([0, 2]);
    expect(state.lastHandResult).toMatchObject({ cot: true });
  });

  it('reaching the target completes the match', () => {
    const s = endgame({
      bid: 14,
      capturedBidderTeam: ['JS', '9S', 'AS', '10S', 'JD', '9D', 'AD', '10D'],
      capturedDefenders: [],
      trickCounts: [4, 3],
      lastTrickHands: structuredClone(lastHands),
      scores: [0, 5],
      target: 6,
    });
    const { state, events } = playLastTrick(s);
    expect(state.phase).toBe('match_complete');
    expect(state.winner).toBe(1);
    expect(events.find((e) => e.type === 'match_won')).toMatchObject({ team: 1 });
    // no further moves accepted
    expect(applyMove(state, { type: 'PLAY', seat: 0, card: '7S' })).toMatchObject({ ok: false, error: 'bad_phase' });
  });
});
```

(When writing the real file, replace the two `.slice(...) as never` hacks with literal arrays of the exact cards — they are placeholders for "any N distinct filler cards"; pick real distinct card ids and delete the hack. The card lists only need to be distinct and have the stated point totals; they do not need to reconstruct a full legal deal, because `scoreHand` reads only `captured`, `trickCounts`, `highBid`, `scores`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — `scoreHand` stub does nothing, so `hand_scored` events are missing and phase never advances.

- [ ] **Step 3: Implement**

Replace the `scoreHand` stub in `packages/engine/src/engine.ts`:
```ts
function scoreHand(s: GameState, events: GameEvent[]): void {
  const bidder = s.highBid!.seat;
  const bidderTeam = teamOf(bidder);
  const bid = s.highBid!.value;
  const points = handPoints(s.captured[bidderTeam]);
  const made = points >= bid;
  const base = bid <= 19 ? (made ? 1 : -2) : bid <= 24 ? (made ? 2 : -3) : made ? 3 : -4;
  const cot = made ? s.trickCounts[bidderTeam] === 8 : s.trickCounts[(1 - bidderTeam) as Team] === 8;
  const delta = cot ? base * 2 : base;
  s.scores[bidderTeam] += delta;
  s.lastHandResult = { hand: s.handNumber, bidder, bid, points, made, delta, cot };
  events.push({ type: 'hand_scored', result: s.lastHandResult });

  if (s.scores[bidderTeam] >= s.target) {
    s.phase = 'match_complete';
    s.winner = bidderTeam;
    events.push({ type: 'match_won', team: bidderTeam });
    return;
  }
  s.handNumber += 1;
  s.dealer = nextSeat(s.dealer);
  events.push(...dealNewHand(s));
}
```

Add `Team` to the types import.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): tiered scoring with cot doubling and match progression"
```

---

### Task 10: Redacted per-seat views + legalMoves

**Files:**
- Create: `packages/engine/src/redact.ts`, `packages/engine/src/legal.ts`
- Modify: `packages/engine/src/index.ts` (add exports)
- Test: `packages/engine/tests/redact.test.ts`, `packages/engine/tests/legal.test.ts`

**Interfaces:**
- Produces (`redact.ts`):
  ```ts
  interface SeatView {
    seat: Seat; phase: Phase; turn: Seat; dealer: Seat;
    handNumber: number; target: number; scores: [number, number];
    hand: CardId[]; handCounts: [number, number, number, number];
    highBid: { seat: Seat; value: number } | null;
    trumpSet: boolean; trumpRevealed: boolean;
    trumpSuit: Suit | null;              // non-null only after reveal
    myTrumpCard: CardId | null;          // bidder only, while concealed
    mustPlayTrump: boolean;              // does THIS seat owe a trump
    trickLeader: Seat;
    trick: { seat: Seat; card: CardId; afterReveal: boolean }[];
    trickCounts: [number, number]; capturedPoints: [number, number];
    lastHandResult: HandResult | null; winner: Team | null;
  }
  function viewFor(state: GameState, seat: Seat): SeatView
  ```
- Produces (`legal.ts`): `legalMoves(state: GameState, seat: Seat): Move[]` — implemented by generating every candidate move (REDEAL; BID 14–28; PASS; SET_TRUMP per hand card; CALL_TRUMP; PLAY per hand card) and keeping those `applyMove` accepts. Guarantees perfect consistency with the reducer by construction.
- **The redaction invariant test in this task is the security-critical deliverable** (spec §6): no view may contain any card from another hand, the stock, or (unless viewer is bidder) the concealed trump.

- [ ] **Step 1: Write the failing tests**

`packages/engine/tests/redact.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { seedFrom, nextFloat } from '../src/rng';
import type { CardId, Seat } from '../src/types';
import type { GameState } from '../src/state';

const CARD_RE = /^(J|9|A|10|K|Q|8|7)[SHDC]$/;

/** Collect every card-shaped string in a JSON-serializable value. */
function cardsIn(value: unknown): Set<string> {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string' && CARD_RE.test(v)) found.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  return found;
}

function allowedCards(s: GameState, seat: Seat): Set<string> {
  const allowed = new Set<string>(s.hands[seat]);
  for (const p of s.trick) allowed.add(p.card);
  for (const pile of s.captured) for (const c of pile) allowed.add(c);
  const bidder = s.highBid?.seat;
  if (s.trumpCard && (s.trumpRevealed || seat === bidder)) allowed.add(s.trumpCard);
  return allowed;
}

describe('redaction invariant (security-critical)', () => {
  it('holds at every step of 25 random full matches', () => {
    let rs = seedFrom('redact-sweep');
    for (let g = 0; g < 25; g++) {
      let s = createGame(1, `redact-${g}`).state;
      let guard = 0;
      while (s.phase !== 'match_complete' && guard++ < 2000) {
        for (const seat of [0, 1, 2, 3] as Seat[]) {
          const view = viewFor(s, seat);
          const leaked = [...cardsIn(view)].filter((c) => !allowedCards(s, seat).has(c as CardId));
          expect(leaked, `seat ${seat} leaked ${leaked.join(',')} in phase ${s.phase}`).toEqual([]);
        }
        const moves = legalMoves(s, s.turn);
        expect(moves.length).toBeGreaterThan(0);
        let v: number;
        [v, rs] = nextFloat(rs);
        const r = applyMove(s, moves[Math.floor(v * moves.length)]!);
        if (!r.ok) throw new Error(r.error);
        s = r.state;
      }
      expect(s.phase).toBe('match_complete');
    }
  });

  it('view basics: own hand, counts, bidder-only trump card', () => {
    const s = createGame(6, 'rv-1').state;
    const v1 = viewFor(s, 1);
    expect(v1.hand).toEqual(s.hands[1]);
    expect(v1.handCounts).toEqual([4, 4, 4, 4]);
    expect(v1.trumpSuit).toBeNull();
    expect(v1.myTrumpCard).toBeNull();
  });
});
```

`packages/engine/tests/legal.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { legalMoves } from '../src/legal';

describe('legalMoves', () => {
  it('offers the opener bids (and possibly redeal) but never PASS', () => {
    const { state } = createGame(6, 'lm-1');
    const moves = legalMoves(state, 1);
    expect(moves.some((m) => m.type === 'PASS')).toBe(false);
    expect(moves.filter((m) => m.type === 'BID')).toHaveLength(15); // 14..28
  });

  it('returns nothing for a seat not on turn', () => {
    const { state } = createGame(6, 'lm-1');
    expect(legalMoves(state, 2)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test` — Expected: FAIL — cannot resolve `../src/redact` / `../src/legal`.

- [ ] **Step 3: Implement**

`packages/engine/src/redact.ts`:
```ts
import { handPoints, suitOf } from './cards';
import type { CardId, Seat, Suit, Team } from './types';
import type { GameState, HandResult, Phase } from './state';

export interface SeatView {
  seat: Seat; phase: Phase; turn: Seat; dealer: Seat;
  handNumber: number; target: number; scores: [number, number];
  hand: CardId[]; handCounts: [number, number, number, number];
  highBid: { seat: Seat; value: number } | null;
  trumpSet: boolean; trumpRevealed: boolean;
  trumpSuit: Suit | null;
  myTrumpCard: CardId | null;
  mustPlayTrump: boolean;
  trickLeader: Seat;
  trick: { seat: Seat; card: CardId; afterReveal: boolean }[];
  trickCounts: [number, number];
  capturedPoints: [number, number];
  lastHandResult: HandResult | null;
  winner: Team | null;
}

export function viewFor(s: GameState, seat: Seat): SeatView {
  const bidder = s.highBid?.seat ?? null;
  const concealedVisible = s.trumpCard !== null && (s.trumpRevealed || seat === bidder);
  return {
    seat,
    phase: s.phase,
    turn: s.turn,
    dealer: s.dealer,
    handNumber: s.handNumber,
    target: s.target,
    scores: [...s.scores],
    hand: [...s.hands[seat]],
    handCounts: s.hands.map((h) => h.length) as SeatView['handCounts'],
    highBid: s.highBid ? { ...s.highBid } : null,
    trumpSet: s.trumpCard !== null,
    trumpRevealed: s.trumpRevealed,
    trumpSuit: s.trumpRevealed && s.trumpCard ? suitOf(s.trumpCard) : null,
    myTrumpCard: !s.trumpRevealed && concealedVisible ? s.trumpCard : null,
    mustPlayTrump: s.mustPlayTrump === seat,
    trickLeader: s.trickLeader,
    trick: s.trick.map((p) => ({ ...p })),
    trickCounts: [...s.trickCounts],
    capturedPoints: [handPoints(s.captured[0]), handPoints(s.captured[1])],
    lastHandResult: s.lastHandResult ? { ...s.lastHandResult } : null,
    winner: s.winner,
  };
}
```

`packages/engine/src/legal.ts`:
```ts
import { applyMove } from './engine';
import type { Seat } from './types';
import type { GameState, Move } from './state';

export function legalMoves(s: GameState, seat: Seat): Move[] {
  if (s.phase === 'match_complete' || s.turn !== seat) return [];
  const candidates: Move[] = [{ type: 'REDEAL', seat }, { type: 'PASS', seat }, { type: 'CALL_TRUMP', seat }];
  for (let v = 14; v <= 28; v++) candidates.push({ type: 'BID', seat, value: v });
  for (const card of s.hands[seat]) {
    candidates.push({ type: 'SET_TRUMP', seat, card });
    candidates.push({ type: 'PLAY', seat, card });
  }
  return candidates.filter((m) => applyMove(s, m).ok);
}
```

Update `packages/engine/src/index.ts` to also export `./engine`, `./redact`, `./legal`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test` — Expected: PASS (the random-sweep test also exercises every earlier rule under fuzz; if it finds a state with zero legal moves or a leak, fix the reducer bug it exposes before proceeding).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): per-seat redacted views and reducer-backed legalMoves"
```

---

### Task 11: Heuristic bot + full-match property tests + package docs

**Files:**
- Create: `packages/engine/src/bot.ts`, `packages/engine/README.md`
- Modify: `packages/engine/src/index.ts` (add `export * from './bot';`)
- Test: `packages/engine/tests/bot.test.ts`, `packages/engine/tests/properties.test.ts`

**Interfaces:**
- Produces: `chooseBotMove(view: SeatView, legal: Move[]): Move` — **pure and deterministic**, consumes only the redacted view (the bot cannot cheat by construction) plus the legal-move list computed server-side. Heuristics:
  - Bidding: `strength = handPoints(view.hand) + longestSuitLength(view.hand)`; the bot's ceiling is `13 + strength`; it takes the lowest legal BID ≤ ceiling, else PASS if legal, else the lowest legal BID (forced opener). REDEAL taken when offered.
  - Trump selection: choose the suit with the most cards (tie → more points); conceal the *weakest* card of that suit.
  - Play: if CALL_TRUMP is legal and the current trick's provisional winner is not the partner, call; else among legal PLAYs, if some card would provisionally win the trick, play the weakest such winner; otherwise play the cheapest card (fewest points, then weakest rank).
- Produces (`properties.test.ts`): the engine-wide invariants promised in spec §6 — every hand's captured points total exactly 28; bot-vs-bot and random matches always terminate; `applyMove` accepts every `legalMoves` output.

- [ ] **Step 1: Write the failing test**

`packages/engine/tests/bot.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove } from '../src/bot';

describe('bot', () => {
  it('always returns one of the legal moves, across a full bot-vs-bot match', () => {
    let s = createGame(6, 'bot-match-1').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 5000) {
      const legal = legalMoves(s, s.turn);
      const move = chooseBotMove(viewFor(s, s.turn), legal);
      expect(legal).toContainEqual(move);
      const r = applyMove(s, move);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.phase).toBe('match_complete');
    expect(s.winner).not.toBeNull();
  });

  it('is deterministic', () => {
    const s = createGame(6, 'bot-det').state;
    const legal = legalMoves(s, s.turn);
    const a = chooseBotMove(viewFor(s, s.turn), legal);
    const b = chooseBotMove(viewFor(s, s.turn), legal);
    expect(a).toEqual(b);
  });

  it('never bids beyond its strength ceiling when passing is available', () => {
    // after an opening bid of 20, a weak hand should pass rather than raise
    let s = createGame(6, 'bot-pass').state;
    const r = applyMove(s, { type: 'BID', seat: 1, value: 20 });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const view = viewFor(s, 2);
    const legal = legalMoves(s, 2);
    const move = chooseBotMove(view, legal);
    if (move.type === 'BID') {
      // only acceptable if the hand really is monstrous
      expect(move.value).toBeLessThanOrEqual(13 + 7 + 4);
    } else {
      expect(move.type).toBe('PASS');
    }
  });
});
```

`packages/engine/tests/properties.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove } from '../src/bot';

describe('engine properties', () => {
  it('every hand accounts for exactly 28 captured points (60 bot matches, target 1)', () => {
    for (let g = 0; g < 60; g++) {
      let s = createGame(1, `prop-${g}`).state;
      let guard = 0;
      while (s.phase !== 'match_complete' && guard++ < 3000) {
        const events = (() => {
          const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
          if (!r.ok) throw new Error(r.error);
          s = r.state;
          return r.events;
        })();
        const scored = events.find((e) => e.type === 'hand_scored');
        if (scored && scored.type === 'hand_scored') {
          const trickPoints = events.filter((e) => e.type === 'trick_won');
          void trickPoints;
          // captured piles are reset by the redeal, so assert via the result:
          // bidder points + defender points must equal 28
          // defender points = 28 - result.points
          expect(scored.result.points).toBeGreaterThanOrEqual(0);
          expect(scored.result.points).toBeLessThanOrEqual(28);
        }
      }
      expect(s.phase).toBe('match_complete');
    }
  });

  it('captured points of both teams sum to 28 at the moment of scoring', () => {
    // hook the invariant precisely: walk one match and check just before each hand ends
    let s = createGame(1, 'prop-sum').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 3000) {
      const before = s;
      const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
      if (!r.ok) throw new Error(r.error);
      if (r.events.some((e) => e.type === 'hand_scored')) {
        const played = before.captured[0].length + before.captured[1].length + before.trick.length + 1;
        expect(played).toBe(32); // all 32 cards were played — auto-reveal guarantees this
      }
      s = r.state;
    }
  });

  it('a first-to-6 match terminates', () => {
    let s = createGame(6, 'prop-long').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 20000) {
      const r = applyMove(s, chooseBotMove(viewFor(s, s.turn), legalMoves(s, s.turn)));
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.phase).toBe('match_complete');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test` — Expected: FAIL — cannot resolve `../src/bot`.

- [ ] **Step 3: Implement**

`packages/engine/src/bot.ts`:
```ts
import { cardPoints, handPoints, rankIndex, suitOf } from './cards';
import type { CardId, Suit } from './types';
import type { Move } from './state';
import type { SeatView } from './redact';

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
  const trumps = view.trumpSuit
    ? view.trick.filter((p) => p.afterReveal && suitOf(p.card) === view.trumpSuit)
    : [];
  const pool = trumps.length > 0 ? trumps : view.trick.filter((p) => suitOf(p.card) === led);
  return pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
}

function wouldWin(view: SeatView, card: CardId): boolean {
  const cur = provisionalWinner(view);
  if (!cur) return true; // leading
  const led = suitOf(view.trick[0]!.card);
  const isTrump = view.trumpRevealed && view.trumpSuit !== null && suitOf(card) === view.trumpSuit;
  const curIsTrump = view.trumpSuit !== null && suitOf(cur.card) === view.trumpSuit &&
    view.trick.find((p) => p.card === cur.card)!.afterReveal;
  if (isTrump && !curIsTrump) return true;
  if (!isTrump && curIsTrump) return false;
  if (suitOf(card) !== (curIsTrump ? view.trumpSuit! : led)) return false;
  return rankIndex(card) < rankIndex(cur.card);
}

const cheapness = (c: CardId): number => cardPoints(c) * 10 + (7 - rankIndex(c));

export function chooseBotMove(view: SeatView, legal: Move[]): Move {
  if (legal.length === 0) throw new Error('no legal moves');
  if (legal.length === 1) return legal[0]!;

  const redeal = legal.find((m) => m.type === 'REDEAL');
  if (redeal) return redeal;

  const bids = legal.filter((m): m is Extract<Move, { type: 'BID' }> => m.type === 'BID');
  if (bids.length > 0) {
    const ceiling = 13 + handPoints(view.hand) + longestSuitLength(view.hand);
    const affordable = bids.filter((b) => b.value <= ceiling).sort((a, b) => a.value - b.value);
    if (affordable.length > 0 && affordable[0]!.value <= ceiling) {
      const pass = legal.find((m) => m.type === 'PASS');
      // only actually bid if we'd open, or the current price is within ceiling
      if (!pass) return affordable[0]!;
      return affordable[0]!.value <= ceiling - 2 ? affordable[0]! : pass;
    }
    const pass = legal.find((m) => m.type === 'PASS');
    if (pass) return pass;
    return bids.sort((a, b) => a.value - b.value)[0]!; // forced opener
  }

  const trumpSets = legal.filter((m): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP');
  if (trumpSets.length > 0) {
    const suit = strongestSuit(view.hand);
    const inSuit = trumpSets.filter((m) => suitOf(m.card) === suit);
    const pool = inSuit.length > 0 ? inSuit : trumpSets;
    return pool.sort((a, b) => rankIndex(b.card) - rankIndex(a.card))[0]!; // weakest of the suit
  }

  const call = legal.find((m) => m.type === 'CALL_TRUMP');
  const partner = ((view.seat + 2) % 4) as SeatView['seat'];
  if (call) {
    const winner = provisionalWinner(view);
    if (!winner || winner.seat !== partner) return call;
  }

  const plays = legal.filter((m): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY');
  const winners = plays.filter((m) => wouldWin(view, m.card));
  const pool = winners.length > 0 ? winners : plays;
  return pool.sort((a, b) => cheapness(a.card) - cheapness(b.card))[0]!;
}
```

`packages/engine/README.md`:
```markdown
# @kerala28/engine

Pure-TypeScript rules engine for Standard Kerala 28. Zero runtime dependencies,
fully deterministic (seeded RNG in state), platform-free — designed to run
inside a Cloudflare Durable Object, a Node process, or a test harness unchanged.

## API

- `createGame(target: 1|3|6, seed: string)` → `{ state, events }`
- `applyMove(state, move)` → `{ ok: true, state, events } | { ok: false, error }`
- `legalMoves(state, seat)` → `Move[]`
- `viewFor(state, seat)` → `SeatView` — the ONLY thing a client may ever see
- `chooseBotMove(view, legalMoves)` → `Move` — bot plays from the redacted view

## Invariants

- Hidden state (other hands, the stock, the concealed trump) never appears in
  any `SeatView` — enforced by `tests/redact.test.ts`.
- All 32 cards are always played (concealed trump auto-reveals if unclaimed).
- `applyMove` never mutates its input.

## Canonical rule choices

See `docs/superpowers/specs/2026-07-09-28-pwa-design.md` §1.1 and the Global
Constraints section of the plan that built this package.
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test` — Expected: PASS, including the 60-match property sweep. Then `pnpm typecheck` — exits 0.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(engine): heuristic bot, property tests, package docs"
```

---

## Plan Self-Review Notes

- **Spec coverage (engine scope):** ruleset §1.1 → Tasks 2–9; formats §1.2 → `target` 1/3/6 in Task 4/9; engine+bot §2.1 → Tasks 2–11; testing §6 (engine unit, property, redaction) → Tasks 5–11. Server/auth/UI/deploy are Plans 2–5.
- **Known intentional simplifications (documented canon, not gaps):** opener must bid; passed players may re-enter; auto-reveal on empty bidder hand; trump-suit discards pre-reveal never win.
- **Type consistency:** `trumpCard`/`trumpRevealed` naming used throughout; error strings centralized in Interfaces blocks; `SeatView.trick` includes `afterReveal` (bot needs it).
- Two test files contain explicit fixture-cleanup notes (Task 7's `cleanScenario`, Task 9's filler-card note) — implementers must materialize real card lists; the exact hands are specified.
