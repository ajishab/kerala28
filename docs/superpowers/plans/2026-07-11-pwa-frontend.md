# Kerala28 PWA Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A production-quality mobile-first PWA (`packages/web`, `@kerala28/web`) for Kerala28 — guest-first onboarding (playing within 2 taps of landing), private tables with shareable join codes, ranked matchmaking queue, the full in-game table (bidding sheet, concealed-trump selection, tap-to-play, context-sensitive CALL TRUMP), robust reconnect/resync against the deployed Cloudflare Workers server, an offline-capable app shell with boundary-gated updates, and an interactive tutorial that replays canned server messages through the real table components.

**Architecture:** The server snapshot is the only source of game truth. Every `state`/`events` message carries a complete `SeatView` + `seats` + `legal`; the client replaces its state wholesale and never folds events into game state — events drive ephemeral animation cues only (bounded queue, drop-oldest at 20, fast-forwardable). The client implements **no game rules**: every affordance (playable cards, bid stepper range, REDEAL visibility, the CALL TRUMP button's very existence in the DOM) derives from the server-sent `legal: Move[]`. All correctness is concentrated in one pure reducer `reduceTable(TableUiState, TableInput) → TableUiState` with individually-testable laws: epoch fencing (a zombie `onmessage` from a dying socket cannot regress state after a new socket's welcome), wholesale snapshot replacement, events→cues only, pending-move lifecycle (`legal` retained on rejection since the move didn't apply), turn anchor set only on turn change, protocol-skew latch on `v !== 1`. A hand-rolled reconnecting `GameSocket` (fresh token per attempt, epoch per connect, jittered capped backoff, heartbeat with pong timeout, exact close-code semantics for `4000 replaced` / `4001 requeued` / `1000 "matched"`) serves both table and queue URLs. Auth is one `TokenProvider` interface: Supabase anonymous sign-in primary (lazy-imported SDK, upgrade-in-place seam), dev/guest token fallback when Supabase env is absent — selection is build-env-driven, never runtime-fallback-on-error. Navigation is a hand-rolled hash router; `#/t/:code` doubles as the shareable invite link. The service worker is hand-rolled around pure, unit-tested functions (`classifyRequest`, `canApplyUpdate` in `sw-pure.ts`; `sw.ts` inlines an identical copy of `classifyRequest` so the built `dist/sw.js` is a single import-free file — the stamper hard-fails otherwise) and only ever activates at game boundaries.

**Tech Stack:** Vite 6 + Preact 10 + TypeScript (strict, `noUncheckedIndexedAccess`, inherited from `tsconfig.base.json`), `@supabase/supabase-js` v2 (lazy-loaded), `@kerala28/engine` for shared types and pure card helpers, Vitest 3 + jsdom + `@testing-library/preact` for tests, `@kerala28/server` as a **type-only** devDependency for the protocol parity test. Hand-rolled store, router, socket, and service worker — no state/router/socket libraries.

## Global Constraints

- **Node `>=22`** (root `engines`; only root declares it). TypeScript strict mode incl. `noUncheckedIndexedAccess` is inherited from `tsconfig.base.json` — never restate or relax it; treat `array[i]` as possibly `undefined` (guard or `!` with a stated reason), never widen types to route around it.
- **Closed dependency set.** Runtime: `preact` `^10`, `@supabase/supabase-js` `^2`, `@kerala28/engine` `workspace:*`. Dev: `typescript` `^5.5.0` (root's version), `vite` `^6`, `@preact/preset-vite` `^2`, `vitest` `^3.0.0` (root's version), `jsdom` `^25`, `@testing-library/preact` `^3`, `@types/node` `^22`, `@kerala28/server` `workspace:*` (**type-only** import for the parity test; never bundled). **No task may add any other dependency without amending this plan.**
- **`packages/engine` and `packages/server` are READ-ONLY for this plan.** Zero server or engine changes; the parity test consumes server types without modifying them.
- **No client rules engine.** Every affordance derives from `legal: Move[]`. Snapshots replace wholesale; events are animation cues only.
- **Security — redaction is structural, render nothing beyond it:** other seats' hole cards and the unrevealed trump suit never arrive from the server (`SeatView` excludes them); the client must never re-derive, cache, or render hidden information — assert in tests (opponents render counts, never faces; no suit glyph while `trumpRevealed === false`).
- **Security — tokens:** never log tokens or put them in UI/state dumps. Storage strategy is exactly: guest dev-token record under localStorage `k28.guest.v1`; Supabase session in the SDK's own persisted storage. A token appears in a URL only in the WS `?token=` handshake (the server requires it — browsers cannot set headers on WS upgrades).
- **Service worker updates apply only between games.** No `skipWaiting()` on install; a waiting worker flips an `updateReady` flag; the pure gate `canApplyUpdate(state)` allows activation only on home/profile/how screens or a table at `phase === 'match_complete'` / pre-game — never mid-hand, never mid-queue. Protocol skew (`v !== 1`) routes through the same gate.
- **Known launch dependencies (external, NOT tasks):** (1) the worker's new-subdomain TLS cert was still provisioning as of 2026-07-11 — an https-served PWA cannot open `ws://`; (2) the server sends no CORS headers, so cross-origin `fetch` from a Pages-hosted PWA is blocked until server CORS lands (a later plan). Dev is unaffected: the Vite dev server proxies `/api` (HTTP + WS) to the deployed server, making everything same-origin.
- **Same-seats rematch is NOT a v1 cut — it is a hard v1-completion dependency owned by a companion plan.** The product-UX research this spec is built on (`docs/agents/product-ux-research.md` §4.4) makes it core-loop-critical ("Rematch in one tap keeps the same 4 seats — critical for the social loop"), but no server rematch primitive exists today and `packages/server` is read-only for this plan. The server same-seat primitive + the web MatchEnd wiring swap are owned by `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md` (Task 5), which must land before v1 is declared complete. Until it lands, this plan's MatchEnd ships an honestly-labeled interim — "Rematch (new table, same format)" creates a *new* table (new seats, new partners); no fake same-seats UI ships here.
- **Emotes are NOT a v1 cut — they are a hard v1-completion dependency owned by a companion plan.** Spec §1.6 puts emote reactions in v1 as the sole in-game communication channel (and §4's anti-collusion design is "emotes-only communication"), but `ClientMsg`/`ServerMsg` carry no emote variant today and `packages/server` is read-only for this plan. The server protocol addition + the web emote UI are owned by `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md` (Tasks 1–2), which must land before v1 is declared complete. In this plan, SeatBadge keeps an empty emote-bubble slot as the mount point; no fake emote UI ships.
- **Spec §6's Playwright E2E requirement (two browser contexts through a bot game on preview deploys) is owned by the same companion plan** (`2026-07-11-v1-completion-emotes-e2e.md`, Task 3) — `@playwright/test` is outside this plan's closed dependency set. It is a v1 testing requirement with a named owner, not an unowned deferral.
- Commit after every task. Stage specific files by name — never `git add -A`. Conventional commits, scope `web` (e.g. `feat(web): …`).

## Existing surface consumed (exact)

Everything below is copied verbatim from the live server/engine sources. The frontend consumes it; nothing here may be edited.

```ts
// ── packages/engine/src/types.ts (verbatim) ─────────────────────────────────
export type Suit = 'S' | 'H' | 'D' | 'C';
export type Rank = 'J' | '9' | 'A' | '10' | 'K' | 'Q' | '8' | '7';
export type CardId = `${Rank}${Suit}`;   // e.g. "JS", "10H", "AC"
export type Seat = 0 | 1 | 2 | 3;
export type Team = 0 | 1;
export const SUITS: readonly Suit[];                       // ['S','H','D','C']
export const RANKS: readonly Rank[];                       // ['J','9','A','10','K','Q','8','7'] high → low trick strength
export const teamOf: (s: Seat) => Team;                    // seats 0,2 = team 0; 1,3 = team 1
export const nextSeat: (s: Seat) => Seat;                  // (s+1)%4 — this ordering IS counter-clockwise

// ── packages/engine/src/cards.ts (exports consumed) ─────────────────────────
export const suitOf: (c: CardId) => Suit;
export const rankOf: (c: CardId) => Rank;
export const cardPoints: (c: CardId) => number;            // J=3, 9=2, A=1, 10=1, K/Q/8/7=0
export const handPoints: (cs: CardId[]) => number;
export const rankIndex: (c: CardId) => number;             // 0 = strongest (Jack)
export const fullDeck: () => CardId[];                     // 32 cards

// ── packages/engine/src/state.ts (verbatim) ─────────────────────────────────
export type Phase = 'bidding' | 'trump_selection' | 'playing' | 'match_complete';
export type Move =
  | { type: 'BID'; seat: Seat; value: number }
  | { type: 'PASS'; seat: Seat }
  | { type: 'REDEAL'; seat: Seat }
  | { type: 'SET_TRUMP'; seat: Seat; card: CardId }
  | { type: 'CALL_TRUMP'; seat: Seat }
  | { type: 'PLAY'; seat: Seat; card: CardId };
export type GameEvent =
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
export interface HandResult {
  hand: number;
  bidder: Seat;
  bid: number;
  points: number;
  made: boolean;
  delta: number;
  cot: boolean;   // "cut"/kot — failed-bid penalty doubled when defenders called trump
}

// ── packages/engine/src/redact.ts — SeatView (verbatim) ─────────────────────
export interface SeatView {
  seat: Seat; phase: Phase; turn: Seat; dealer: Seat;
  handNumber: number; target: number; scores: [number, number];
  hand: CardId[]; handCounts: [number, number, number, number];
  highBid: { seat: Seat; value: number } | null;
  trumpSet: boolean; trumpRevealed: boolean;
  trumpSuit: Suit | null;          // populated ONLY once trumpRevealed is true
  myTrumpCard: CardId | null;      // bidder-only, pre-reveal; null for everyone else and post-reveal
  mustPlayTrump: boolean;
  trickLeader: Seat;
  trick: { seat: Seat; card: CardId; afterReveal: boolean }[];
  trickCounts: [number, number];
  capturedPoints: [number, number];   // running card-points this hand (NOT match score)
  lastHandResult: HandResult | null;
  winner: Team | null;
}
// Security invariant: viewFor()/eventVisibleTo() are the ONLY builders of
// client-bound game payloads. Other seats' hole cards and the unrevealed trump
// card are structurally excluded from every SeatView.

// ── packages/server/src/protocol.ts (verbatim) ──────────────────────────────
export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;
/** Public seat descriptor — never contains playerId or any card data. */
export interface SeatInfo {
  seat: Seat;
  handle: string;
  occupied: boolean;
  connected: boolean;
  isBot: boolean;
  /** Human seat currently driven by the bot (disconnect takeover). */
  botControlled: boolean;
}
export type ClientMsg = { type: 'move'; move: Move } | { type: 'resync' } | { type: 'ping' };
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number };

// ── packages/engine/src/legal.ts — how `legal` is built (verbatim) ──────────
// candidates = REDEAL, PASS, CALL_TRUMP, BID 14..28, SET_TRUMP/PLAY per card in
// hand, filtered by applyMove(s, m).ok — so `legal` ENUMERATES every legal BID
// value individually, every legal SET_TRUMP card, every legal PLAY card.

// ── Engine rejection codes (sent as { type:'error', code }) ─────────────────
// 'bad_phase' | 'not_your_turn' | 'redeal_not_available' |
// 'redeal_requires_zero_points' | 'invalid_bid' | 'opener_must_bid' |
// 'card_not_in_hand' | 'bidder_cannot_lead_trump' | 'must_follow_suit' |
// 'must_play_trump_after_call' | 'trump_already_revealed' |
// 'cannot_call_when_leading'
// plus server-level 'bad_message' (malformed/oversized client frame).
```

**HTTP routes** (base: `https://kerala28-server.ajishab.workers.dev`; all errors are `{ "error": "<code>" }` JSON; auth = `Authorization: Bearer <token>` or `?token=` query param):

- `GET /health` — no auth → `200 { "ok": true, "engine": "<ENGINE_VERSION>" }`.
- `POST /api/guest` — no auth, 20/60s per IP. → `200 { "token": "<payload>.<sig>", "playerId": "<uuid>", "handle": "Guest-XXXX" }`. Dev token has exactly **one dot**; a Supabase JWT has two — dot-count is the server's dispatch key, both paths live simultaneously. **Every call mints a brand-new identity** — mint once, persist, reuse.
- `GET /api/me` — auth, 30/60s per playerId (`act:` bucket) → `200 { playerId, handle, isAnonymous, records: [...], ratings: [...] }` (`records`/`ratings` are `[]` when the DB is unavailable — never 500s for that).
- `POST /api/tables` — auth, 10/60s (`table:` bucket). Body `{ "format": 1 | 3 | 6 }`; other values → `400 bad_format`; unparsable JSON → `400 bad_body`. → `200 { "tableId": "<6-char code>", "seat": 0 }`; `500 create_failed` on repeated collision.
- `POST /api/tables/:code/join` — auth, shared `act:` 30/60s bucket. **Idempotent**: already-seated players get their seat again. → `200 { "seat": 0-3, "tableId": "<code>" }`; `404 no_such_table`; `409 table_full`. The 4th join auto-starts the game.
- `POST /api/tables/:code/fill-bots` — auth, `act:` bucket; caller must be seated (`403 not_seated`). Fills empty seats with bots (`Appu`,`Bindu`,`Chandu`,`Devu`), starts the game. → `200 { "ok": true, "filled": n }`; `404 no_such_table`.
- `GET /api/tables/:code/ws?token=...` — WS upgrade (shares the `act:` 30/60s bucket). Caller **must already be seated** (join first, or arrive via matchmaker) else `403 not_seated`; `404 no_such_table` if never inited.
- `GET /api/queue/ws?format=3|6&token=...` — WS upgrade to ranked queue, 10/60s (`queue:` bucket); `format` must be the literal string `"3"` or `"6"` else `400 bad_format`.
- Rate-limit breaches → `429 { "error": "rate_limited" }`. Everything else → `404 { "error": "not_found" }`.

**Table WS lifecycle:** on accept the DO sends **one welcome message** — a full-snapshot `state` msg (`legal` populated iff it's your turn), or a `seats` msg if the game hasn't started. **The welcome on every open IS the resync** — no `resync` call needed after reconnect (`{ "type": "resync" }` re-requests a snapshot on the *current* socket). Client moves: `{ "type": "move", "move": { ... } }` — `move.seat` is **overwritten server-side** with the socket's real seat (still required by the shape guard); ≤4096-byte JSON strings only, else `error bad_message`. Engine rejections go **only to the sender** as `{ type:'error', code }` — no broadcast, so your `view`/`legal` are unchanged. Accepted moves broadcast per-seat-tailored `events` msgs (each recipient gets their own `view`/`legal`; `dealt` events reach only their `visibleTo` seat). Seat-occupancy changes broadcast `seats` msgs. `{ "type": "ping" }` → `{ "type": "pong", "v": 1 }`. Opening a second socket for the same seat closes the first with **`4000 "replaced"`** — do NOT auto-reconnect on it. Turn timer: 45 s, then the server auto-plays a bot-chosen legal move. Reconnect window: 60 s, then `botControlled: true` until the human reconnects (reconnecting always reclaims the seat).

**Queue WS lifecycle:** silent until matched. A newer queue connection for the same player closes the old one with **`4001 "requeued"`**. On match each player gets `{ "type": "matched", "v": 1, "tableId": "<uuid>", "seat": n }` followed by `ws.close(1000, "matched")`. The client then opens the **table** socket with the same token — the player is pre-seated (no `/join` needed; seats were randomly shuffled).

**Supabase (production auth path):** project `ltpsgndxoyqoojrrqmer` at `https://ltpsgndxoyqoojrrqmer.supabase.co`, anonymous sign-ins enabled, publishable key `sb_publishable_iieuRa8Fj0jaLeoVBZKgcg_Dfm3ke1e` (browser-safe by design). **JWT signing-key constraint:** the server (`packages/server/src/auth.ts:verifySupabaseJwt`) accepts **only ES256/RS256** asymmetric JWTs — legacy HS256 shared-secret tokens are silently rejected (every `/api/*` and WS call would 401 with no other symptom). Verified 2026-07-11: `https://ltpsgndxoyqoojrrqmer.supabase.co/auth/v1/.well-known/jwks.json` serves one `"alg": "ES256"` P-256 key, so this project's tokens verify. If Supabase auth ever 401s across the board, re-check that endpoint first — an HS256 project must rotate to asymmetric signing keys (dashboard → Auth → JWT Keys) before this path can work; until then the guest dev-token fallback is the only viable path. `supabase.auth.signInAnonymously()` → `data.session.access_token` is the server token; `supabase.auth.updateUser({ data: { handle } })` sets the display handle the server reads from JWT claims; upgrading via `updateUser({ email, password })` preserves `sub` = `playerId` (identity upgrade-in-place). Access tokens expire (~1 h) — fetch a fresh token before every connect attempt; the SDK refreshes sessions itself.

## File structure

```
packages/web/
  package.json               — NEW: @kerala28/web manifest (closed dep set, scripts)
  tsconfig.json              — NEW: extends ../../tsconfig.base.json, DOM libs, preact JSX
  vite.config.ts             — NEW: preact preset, /api dev proxy → deployed server (Task 11 adds sw entry)
  vitest.config.ts           — NEW: jsdom env, preact JSX for tests, setupFiles → tests/setup.ts
  .env.example               — NEW: documented VITE_* vars
  .env                       — NEW (Task 12): committed browser-safe defaults (Supabase URL + publishable key)
  .env.production            — NEW (Task 12): VITE_API_URL = deployed server URL
  index.html                 — NEW: app shell entry (Task 11 adds manifest/icon links)
  public/manifest.webmanifest — NEW (Task 11): PWA manifest ("Kerala28", standalone, portrait)
  public/icons/icon.svg      — NEW (Task 11): app icon
  public/icons/maskable.svg  — NEW (Task 11): maskable icon
  scripts/build-sw.mjs       — NEW (Task 11): post-build sw.js stamper (asset list + build id)
  scripts/build-sw.d.mts     — NEW (Task 11): type declarations for the stamper
  src/
    main.tsx                 — NEW: render(<App/>) (Task 11 adds registerSw())
    app.tsx                  — NEW: shell (Task 7 wires router/screens; Task 11 adds update gate + offline banner)
    styles.css               — NEW: complete token + component stylesheet (written once, Task 1)
    config.ts                — NEW: VITE_* env → AppConfig; http/ws URL builders
    protocol.ts              — NEW: ServerMsg/ClientMsg mirror + parseServerMsg + frame builders
    cards.ts                 — NEW: glyphs, colors, display sort, points table (sums to 28)
    format.ts                — NEW: format labels + engine-error → human copy
    auth.ts                  — NEW: TokenProvider (Supabase anon primary / guest fallback, upgrade seam)
    api.ts                   — NEW: typed HTTP client, every documented error code mapped
    socket.ts                — NEW: GameSocket (epochs, backoff, heartbeat, close-code semantics)
    store.ts                 — NEW: observable store primitive + useStore hook
    tableStore.ts            — NEW: reduceTable — the correctness core
    seats.ts                 — NEW: relative seat-position math (self bottom, CCW)
    timer.ts                 — NEW: cosmetic 45 s countdown derivation
    session.ts               — NEW: {tableId, seat} persistence (k28.session.v1)
    router.ts                — NEW: hash router (#/, #/t/:code, #/queue/:fmt, #/profile, #/how)
    queueStore.ts            — NEW: pure queue-screen reducer
    tutorial.ts              — NEW (Task 12): canned ServerMsg walkthrough script (ships in bundle)
    sw-pure.ts               — NEW (Task 11): classifyRequest + canApplyUpdate (pure)
    sw.ts                    — NEW (Task 11): module service worker, second Vite entry; zero imports (inlines classifyRequest) so dist/sw.js is one self-contained file
    sw-register.ts           — NEW (Task 11): registration shell, updateStore, gateStore
    screens/
      Home.tsx               — NEW: merged landing+lobby (Play Now, friends, join, ranked, rejoin banner)
      JoinCode.tsx           — NEW: join-by-code section with friendly error copy
      Queue.tsx              — NEW: ranked queue screen
      Table.tsx              — NEW: table controller + TableView (grows in Tasks 8→11)
      Profile.tsx            — NEW: records/ratings, handle edit, account upgrade
      HowToPlay.tsx          — NEW: interactive tutorial replaying fixtures through TableView
    components/
      Card.tsx, HandFan.tsx, TrickArea.tsx, SeatBadge.tsx, StatusStrip.tsx,
      TurnTimer.tsx, ConnectionOverlay.tsx, Toasts.tsx, WaitingPanel.tsx   — NEW (Task 8)
      BidSheet.tsx, TrumpPicker.tsx, CallTrumpButton.tsx                   — NEW (Task 9)
      HandResult.tsx, MatchEnd.tsx                                          — NEW (Task 10)
  tests/
    setup.ts                                                    — NEW (Task 1): afterEach(cleanup) — globals are off, so RTL can't self-register
    config.test.ts, app.test.tsx                                — NEW (Task 1; app.test.tsx replaced in Task 11 with App gate-wiring integration tests)
    protocol.test.ts, type-parity.test.ts, cards.test.ts, format.test.ts — NEW (Task 2)
    auth.test.ts                                                — NEW (Task 3)
    api.test.ts                                                 — NEW (Task 4)
    socket.test.ts, helpers/fake-websocket.ts                   — NEW (Task 5)
    tableStore.test.ts, seats.test.ts, timer.test.ts, session.test.ts,
    fixtures/server-msgs.ts                                     — NEW (Task 6)
    router.test.ts, home.test.tsx, queue.test.tsx               — NEW (Task 7)
    table-render.test.tsx                                       — NEW (Task 8)
    interactions.test.tsx                                       — NEW (Task 9)
    endgame.test.tsx, profile.test.tsx                          — NEW (Task 10)
    sw-pure.test.ts, sw-register.test.ts, build-sw.test.ts,
    update-gate.test.tsx                                        — NEW (Task 11; update-gate.test.tsx = real-<Table/> gate-wiring integration)
    how-to-play.test.tsx                                        — NEW (Task 12)
  README.md                  — NEW (Task 12): invariant-style package docs
package.json (root)          — MODIFY (Task 1): chain `pnpm --filter @kerala28/web test` onto `test`
.gitignore (root)            — MODIFY (Task 12): ignore `.env.local`
```

Structural decisions: `packages/web` gets its **own** `vitest.config.ts` (jsdom environment + preact JSX — the root config can't express either) and is chained into the root `test` script exactly as `@kerala28/server` is; the root `vitest.config.ts` include-allowlist is deliberately **not** modified. `styles.css` is written complete in Task 1 (tokens + every component class) so later tasks never edit it. `screens/Table.tsx` contains both the socket-owning controller (`Table`) and the pure presentation layer (`TableView`) — Tasks 9/10/11 each replace this file in full with the grown version, keeping every task self-contained. The tutorial script lives in `src/tutorial.ts` (not under `tests/`) because it ships in the bundle — the offline tutorial is product content shared with tests, not a test fixture.

---
### Task 1: Scaffold `packages/web` + workspace wiring

**Files:**
- Create: `packages/web/package.json`, `packages/web/tsconfig.json`, `packages/web/vite.config.ts`, `packages/web/vitest.config.ts`, `packages/web/.env.example`, `packages/web/index.html`
- Create: `packages/web/src/main.tsx`, `packages/web/src/app.tsx`, `packages/web/src/config.ts`, `packages/web/src/styles.css`
- Test: `packages/web/tests/setup.ts` (afterEach cleanup — see Step 1), `packages/web/tests/config.test.ts`, `packages/web/tests/app.test.tsx`
- Modify: root `package.json` (chain web tests; root `vitest.config.ts` is intentionally untouched)

**Interfaces:**
- Consumes: nothing in-repo (workspace conventions only).
- Produces (every later task uses these verbatim):

```ts
// src/config.ts
export interface AppConfig { apiBase: string; supabaseUrl: string | null; supabaseKey: string | null }
export function readConfig(env: Record<string, string | undefined>): AppConfig;
export function hasSupabase(cfg: AppConfig): boolean;
export function httpUrl(cfg: AppConfig, path: string): string;
export function wsUrl(cfg: AppConfig, path: string, locationOrigin: string): string;
export const CONFIG: AppConfig;   // readConfig(import.meta.env)
```

- [ ] **Step 1: Write the package manifest and configs**

`packages/web/package.json`:

```json
{
  "name": "@kerala28/web",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@kerala28/engine": "workspace:*",
    "@supabase/supabase-js": "^2.45.0",
    "preact": "^10.24.0"
  },
  "devDependencies": {
    "@kerala28/server": "workspace:*",
    "@preact/preset-vite": "^2.9.0",
    "@testing-library/preact": "^3.2.4",
    "@types/node": "^22.0.0",
    "jsdom": "^25.0.0",
    "typescript": "^5.5.0",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
```

This is the **complete, closed** dependency set for the whole plan (Global Constraints). `@kerala28/server` is dev-only and used exclusively for type-only imports in the parity test.

`packages/web/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "jsxImportSource": "preact",
    "types": ["vite/client", "node"]
  },
  "include": ["src", "tests", "scripts", "vite.config.ts", "vitest.config.ts"]
}
```

(`strict` + `noUncheckedIndexedAccess` arrive via the extends — do not restate. `"node"` in types is needed by `vite.config.ts`'s `process.env` and the Task 11 build-script test; `"scripts"` in include is empty until Task 11 — tsc tolerates include patterns that match nothing as long as other inputs exist.)

`packages/web/vite.config.ts`:

```ts
import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

// Dev-server proxy: the deployed server sends no CORS headers, so dev keeps
// all /api traffic same-origin and proxies it (HTTP + WebSocket) to the real
// server. Point it at a local `wrangler dev` with:
//   K28_PROXY_TARGET=http://127.0.0.1:8787 pnpm -F @kerala28/web dev
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server.ajishab.workers.dev';

export default defineConfig({
  plugins: [preact()],
  server: {
    proxy: {
      '/api': { target: proxyTarget, changeOrigin: true, ws: true },
    },
  },
});
```

`packages/web/vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['./tests/setup.ts'],
  },
});
```

`packages/web/tests/setup.ts`:

```ts
import { cleanup } from '@testing-library/preact';
import { afterEach } from 'vitest';

// @testing-library/preact auto-registers its DOM cleanup ONLY when Vitest's
// `globals` option is on (it checks the *global* afterEach at import time).
// This suite deliberately keeps globals OFF and imports test APIs explicitly,
// so cleanup must be wired here. Without it, every render() accumulates in the
// shared jsdom document for the whole test file: cross-test getByRole/testid
// queries throw "Found multiple elements", and never-unmounted components'
// intervals (TurnTimer, ConnectionOverlay, Queue) keep firing against stale
// closures. Do not remove; do not switch individual files to manual cleanup.
afterEach(cleanup);
```

`packages/web/.env.example`:

```
# Server origin for HTTP + WS, no trailing slash. Leave EMPTY in dev: the Vite
# dev server proxies same-origin /api to the deployed server (no CORS needed).
# Production builds set this in .env.production (Task 12).
VITE_API_URL=

# Supabase anonymous auth. The publishable key is browser-safe by design.
# Leave BOTH unset to use the dev/guest token fallback (POST /api/guest).
VITE_SUPABASE_URL=https://ltpsgndxoyqoojrrqmer.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_iieuRa8Fj0jaLeoVBZKgcg_Dfm3ke1e
```

`packages/web/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#0b3d2e" />
    <meta name="description" content="Kerala28 — the classic 28 card game. Play in seconds, no signup." />
    <title>Kerala28</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 2: Write the failing tests**

`packages/web/tests/config.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { hasSupabase, httpUrl, readConfig, wsUrl } from '../src/config';

describe('readConfig', () => {
  it('defaults to same-origin and strips trailing slashes', () => {
    expect(readConfig({}).apiBase).toBe('');
    expect(readConfig({ VITE_API_URL: '' }).apiBase).toBe('');
    expect(readConfig({ VITE_API_URL: 'https://x.dev/' }).apiBase).toBe('https://x.dev');
    expect(readConfig({ VITE_API_URL: ' https://x.dev// ' }).apiBase).toBe('https://x.dev');
  });

  it('supabase presence requires both url and key', () => {
    expect(hasSupabase(readConfig({}))).toBe(false);
    expect(hasSupabase(readConfig({ VITE_SUPABASE_URL: 'https://p.supabase.co' }))).toBe(false);
    expect(hasSupabase(readConfig({ VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_x' }))).toBe(false);
    expect(
      hasSupabase(readConfig({ VITE_SUPABASE_URL: 'https://p.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_x' })),
    ).toBe(true);
  });
});

describe('URL builders', () => {
  const prod = readConfig({ VITE_API_URL: 'https://kerala28-server.ajishab.workers.dev' });
  const dev = readConfig({});

  it('httpUrl joins base + path', () => {
    expect(httpUrl(prod, '/api/guest')).toBe('https://kerala28-server.ajishab.workers.dev/api/guest');
    expect(httpUrl(dev, '/api/guest')).toBe('/api/guest');
  });

  it('wsUrl converts http→ws / https→wss and falls back to the page origin', () => {
    expect(wsUrl(prod, '/api/tables/ABC234/ws', 'http://localhost:5173')).toBe(
      'wss://kerala28-server.ajishab.workers.dev/api/tables/ABC234/ws',
    );
    expect(wsUrl(dev, '/api/queue/ws?format=3', 'http://localhost:5173')).toBe(
      'ws://localhost:5173/api/queue/ws?format=3',
    );
    expect(wsUrl(dev, '/api/queue/ws?format=3', 'https://kerala28.com')).toBe(
      'wss://kerala28.com/api/queue/ws?format=3',
    );
  });
});
```

`packages/web/tests/app.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { expect, it } from 'vitest';
import { App } from '../src/app';

it('renders the Kerala28 shell', () => {
  render(<App />);
  expect(screen.getByText('Kerala28')).toBeTruthy();
});
```

- [ ] **Step 3: Run to verify failure**

From the repo root: `pnpm install` (registers the new workspace package, updates `pnpm-lock.yaml`), then:

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — `../src/config` and `../src/app` not found.

- [ ] **Step 4: Implement the source files**

`packages/web/src/config.ts`:

```ts
/** Build-time configuration. All values arrive via Vite's VITE_* env vars;
 *  readConfig is pure so tests can exercise every combination. */

export interface AppConfig {
  /** Server origin, no trailing slash. '' = same-origin (Vite dev proxy). */
  apiBase: string;
  supabaseUrl: string | null;
  supabaseKey: string | null;
}

export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const apiBase = (env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
  const supabaseUrl = (env.VITE_SUPABASE_URL ?? '').trim() || null;
  const supabaseKey = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim() || null;
  return { apiBase, supabaseUrl, supabaseKey };
}

/** True when the Supabase anonymous-auth path is configured; otherwise the
 *  guest dev-token fallback (POST /api/guest) is used. Build-env-driven —
 *  never a runtime fallback on error. */
export function hasSupabase(cfg: AppConfig): boolean {
  return cfg.supabaseUrl !== null && cfg.supabaseKey !== null;
}

export function httpUrl(cfg: AppConfig, path: string): string {
  return `${cfg.apiBase}${path}`;
}

/** ws(s):// URL for a server path. Uses apiBase when set, else the page
 *  origin (dev proxy). http→ws, https→wss. */
export function wsUrl(cfg: AppConfig, path: string, locationOrigin: string): string {
  const base = cfg.apiBase || locationOrigin;
  return `${base.replace(/^http/, 'ws')}${path}`;
}

export const CONFIG: AppConfig = readConfig(import.meta.env as Record<string, string | undefined>);
```

`packages/web/src/main.tsx`:

```tsx
import { render } from 'preact';
import { App } from './app';
import './styles.css';

render(<App />, document.getElementById('app')!);
```

`packages/web/src/app.tsx` (interim shell — Task 7 replaces this file with the routed app):

```tsx
export function App() {
  return (
    <main class="screen">
      <h1 class="brand">Kerala28</h1>
    </main>
  );
}
```

`packages/web/src/styles.css` — the complete stylesheet for the whole plan; later tasks reference these classes and never edit this file:

```css
/* ===== tokens ===== */
:root {
  --felt: #0b3d2e;
  --felt-deep: #072a20;
  --ink: #10221c;
  --paper: #f7f4ec;
  --paper-dim: #cfc9b8;
  --accent: #e0a72e;
  --accent-ink: #3a2c07;
  --danger: #c0392b;
  --card-red: #b3362a;
  --card-black: #17251f;
  --glow: #ffe9a8;
  --radius: 10px;
  --shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: radial-gradient(circle at 50% 30%, var(--felt), var(--felt-deep));
  color: var(--paper);
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  -webkit-tap-highlight-color: transparent;
}
#app { min-height: 100%; }
button { font: inherit; cursor: pointer; }

/* ===== layout ===== */
.screen {
  max-width: 480px; margin: 0 auto; min-height: 100vh;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom));
  display: flex; flex-direction: column; gap: 12px;
}
.brand { font-size: 2rem; letter-spacing: 0.04em; margin: 0; color: var(--glow); }
h1, h2 { margin: 0.2em 0; }
.error { color: #ffb4a8; margin: 4px 0; }
.muted { color: var(--paper-dim); }
.hint { color: var(--glow); font-size: 0.9rem; margin: 2px 0; }

/* ===== buttons ===== */
.btn {
  border: 1px solid rgba(255, 255, 255, 0.25); border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.08); color: var(--paper);
  padding: 10px 16px; min-height: 44px;
}
.btn:disabled { opacity: 0.45; cursor: default; }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); font-weight: 700; }
.btn.danger { background: var(--danger); border-color: var(--danger); font-weight: 700; }
.btn.accent { background: var(--glow); color: var(--accent-ink); font-weight: 700; }
.btn.ghost { background: transparent; border-color: transparent; text-decoration: underline; }
.btn.big { font-size: 1.3rem; padding: 16px; }

/* ===== home ===== */
.home-header { display: flex; justify-content: space-between; align-items: center; }
.profile-chip { border-radius: 999px; padding: 6px 14px; background: rgba(255,255,255,0.12); border: none; color: var(--paper); }
.banner.rejoin {
  border: 1px solid var(--accent); border-radius: var(--radius); background: rgba(224, 167, 46, 0.15);
  color: var(--glow); padding: 12px; text-align: left; width: 100%;
}
.home-section { display: flex; flex-direction: column; gap: 8px; }
.join-code input {
  border-radius: var(--radius); border: 1px solid rgba(255,255,255,0.3); background: rgba(0,0,0,0.25);
  color: var(--paper); padding: 10px; font-size: 1.2rem; letter-spacing: 0.3em; text-transform: uppercase; width: 100%;
}
.ad-headroom { min-height: 64px; margin-top: auto; }  /* reserved banner zone — no ads in v1 */

/* ===== table screen ===== */
.table-screen { gap: 6px; }
.table-top, .table-bottom { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.table-mid { display: grid; grid-template-columns: 72px 1fr 72px; align-items: center; flex: 1; min-height: 180px; }
.table-side { display: flex; justify-content: center; }

.seat-badge {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 6px 10px; border-radius: var(--radius); background: rgba(0,0,0,0.25);
  border: 2px solid transparent; font-size: 0.85rem;
}
.seat-badge.turn { border-color: var(--glow); box-shadow: 0 0 12px var(--glow); }
.seat-chip { background: rgba(255,255,255,0.15); border-radius: 999px; padding: 1px 8px; font-size: 0.7rem; }
.seat-count { color: var(--paper-dim); font-size: 0.75rem; }
.emote-slot { min-height: 4px; }  /* reserved mount point: emote UI lands via the companion v1-completion plan (needs the server protocol addition first) */

.trick-area { position: relative; height: 100%; min-height: 170px; }
.trick-card { position: absolute; }
.trick-card.pos-bottom { bottom: 4px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-top { top: 4px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-left { left: 4px; top: 50%; transform: translateY(-50%); }
.trick-card.pos-right { right: 4px; top: 50%; transform: translateY(-50%); }
.cue-banner {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  background: rgba(0,0,0,0.75); border-radius: var(--radius); padding: 6px 14px; white-space: nowrap;
}

.status-strip {
  display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: center;
  background: rgba(0,0,0,0.3); border-radius: var(--radius); padding: 6px 10px; font-size: 0.85rem;
}
.trump-chip { background: rgba(255,255,255,0.15); border-radius: 999px; padding: 0 10px; }
.trump-glyph { font-size: 1.1rem; }
.turn-timer { text-align: center; font-variant-numeric: tabular-nums; color: var(--paper-dim); }
.turn-timer[data-low='1'] { color: var(--danger); font-weight: 700; }

/* ===== cards ===== */
.card {
  display: inline-flex; align-items: center; justify-content: center;
  width: 52px; height: 74px; border-radius: 8px; background: var(--paper);
  border: 1px solid #b9b29e; box-shadow: var(--shadow); font-weight: 700; font-size: 1rem;
}
.card.red { color: var(--card-red); }
.card.black { color: var(--card-black); }
.card.dimmed { opacity: 0.35; }
.card-back { background: repeating-linear-gradient(45deg, #274b8f, #274b8f 6px, #1d3a70 6px, #1d3a70 12px); }
.hand-fan { display: flex; flex-wrap: nowrap; gap: 4px; overflow-x: auto; padding: 6px 2px; align-items: flex-end; }
.hand-fan[data-pending='1'] { opacity: 0.6; }
.hand-fan button.card { transition: transform 120ms; }
.hand-fan button.card:not(:disabled):active { transform: translateY(-10px); }
.my-trump { position: relative; }
.my-trump::after { content: 'trump'; position: absolute; bottom: -2px; left: 0; right: 0; text-align: center; font-size: 0.6rem; color: var(--glow); }

/* ===== sheets / pickers ===== */
.sheet {
  background: rgba(0,0,0,0.55); border: 1px solid rgba(255,255,255,0.2); border-radius: var(--radius);
  padding: 12px; display: flex; flex-direction: column; gap: 10px;
}
.sheet-title { margin: 0; color: var(--paper-dim); }
.stepper { display: flex; align-items: center; gap: 10px; }
.stepper-value { font-size: 1.6rem; min-width: 2ch; text-align: center; font-variant-numeric: tabular-nums; }
.picker-cards { display: flex; gap: 6px; flex-wrap: wrap; }
.call-trump { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.callout { background: var(--glow); color: var(--accent-ink); border-radius: var(--radius); padding: 8px 12px; font-size: 0.85rem; display: flex; gap: 8px; align-items: center; }
.callout button { border: none; background: transparent; text-decoration: underline; }

/* ===== overlays / pills / toasts ===== */
.overlay {
  position: fixed; inset: 0; background: rgba(7, 42, 32, 0.92); z-index: 20;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center;
}
.reconnect-pill, .update-pill {
  position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 15;
  background: rgba(0,0,0,0.8); border: 1px solid var(--accent); border-radius: 999px;
  padding: 6px 16px; animation: pulse 1.2s infinite;
}
@keyframes pulse { 50% { opacity: 0.55; } }
.offline-banner {
  position: fixed; bottom: 0; left: 0; right: 0; z-index: 25;
  background: var(--danger); color: white; text-align: center; padding: 8px;
}
.toasts { position: fixed; bottom: 90px; left: 50%; transform: translateX(-50%); z-index: 18; display: flex; flex-direction: column; gap: 6px; }
.toast { background: rgba(0,0,0,0.85); border-radius: var(--radius); padding: 8px 14px; white-space: nowrap; }

/* ===== waiting / end / profile / tutorial ===== */
.waiting-panel { display: flex; flex-direction: column; align-items: center; gap: 12px; margin: auto 0; }
.table-code { font-size: 2.4rem; letter-spacing: 0.3em; font-weight: 800; color: var(--glow); margin: 0; }
.joined-list { list-style: none; padding: 0; margin: 0; text-align: center; }
.save-stats { border-top: 1px solid rgba(255,255,255,0.25); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.records, .rank-table { border-collapse: collapse; width: 100%; }
.records td, .records th, .rank-table td, .rank-table th { border-bottom: 1px solid rgba(255,255,255,0.15); padding: 6px 10px; text-align: left; }
.handle-edit, .upgrade { display: flex; flex-direction: column; gap: 6px; }
.handle-edit input, .upgrade input { border-radius: var(--radius); border: 1px solid rgba(255,255,255,0.3); background: rgba(0,0,0,0.25); color: var(--paper); padding: 10px; }
.how-header { display: flex; justify-content: space-between; align-items: center; }
.how-caption { color: var(--paper-dim); min-height: 3em; }
.how-nav { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: auto; }
.tutorial-stage { border: 1px dashed rgba(255,255,255,0.2); border-radius: var(--radius); overflow: hidden; }
.tutorial-stage .screen { min-height: unset; }
```

- [ ] **Step 5: Chain web tests into the root test script**

Modify root `package.json` — the `scripts.test` line changes from:

```json
"test": "vitest run && pnpm --filter @kerala28/server test",
```

to:

```json
"test": "vitest run && pnpm --filter @kerala28/server test && pnpm --filter @kerala28/web test",
```

No other root changes. Root `vitest.config.ts` keeps its include-allowlist (`packages/engine/tests/**/*.test.ts`) untouched — web needs jsdom + preact JSX, which its own config provides. `typecheck` needs no wiring: root `pnpm -r --if-present typecheck` picks up the new package automatically.

- [ ] **Step 6: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — 2 files, all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.
Run: `pnpm test` (root) — engine + server + web all green.

```bash
git add packages/web/package.json packages/web/tsconfig.json packages/web/vite.config.ts packages/web/vitest.config.ts packages/web/.env.example packages/web/index.html packages/web/src/main.tsx packages/web/src/app.tsx packages/web/src/config.ts packages/web/src/styles.css packages/web/tests/setup.ts packages/web/tests/config.test.ts packages/web/tests/app.test.tsx package.json pnpm-lock.yaml
git commit -m "feat(web): vite+preact scaffold with env config and workspace wiring"
```

---
### Task 2: Protocol mirror + type parity + card/format helpers

**Files:**
- Create: `packages/web/src/protocol.ts`, `packages/web/src/cards.ts`, `packages/web/src/format.ts`
- Test: `packages/web/tests/protocol.test.ts`, `packages/web/tests/type-parity.test.ts`, `packages/web/tests/cards.test.ts`, `packages/web/tests/format.test.ts`

**Interfaces:**
- Consumes: `@kerala28/engine` types/helpers; `@kerala28/server/src/protocol` (type-only + two runtime constants, test-only).
- Produces (Tasks 5–12 use these verbatim):

```ts
// src/protocol.ts
export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;
export interface SeatInfo { seat: Seat; handle: string; occupied: boolean; connected: boolean; isBot: boolean; botControlled: boolean }
export type ClientMsg = { type: 'move'; move: Move } | { type: 'resync' } | { type: 'ping' };
export type ServerMsg = /* exact six-variant mirror of the server union */;
export function parseServerMsg(data: unknown): ServerMsg | null;
export const clientMove: (move: Move) => string;
export const clientResync: () => string;
export const clientPing: () => string;

// src/cards.ts
export const SUIT_GLYPH: Record<Suit, string>;
export const SUIT_NAME: Record<Suit, string>;
export const SUIT_COLOR: Record<Suit, 'black' | 'red'>;
export const RANK_POINTS: Record<Rank, number>;
export const TOTAL_POINTS = 28;
export const cardLabel: (c: CardId) => string;
export function displaySort(hand: CardId[]): CardId[];

// src/format.ts
export type Format = 1 | 3 | 6;
export const FORMATS: readonly { format: Format; label: string; blurb: string }[];
export function formatLabel(f: Format): string;
export function isFormat(x: unknown): x is Format;
export function errorCopy(code: string): string;
```

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/protocol.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { clientMove, clientPing, clientResync, parseServerMsg } from '../src/protocol';

const frame = (o: unknown): string => JSON.stringify(o);

describe('parseServerMsg accepts all six variants', () => {
  const view = { seat: 0, phase: 'bidding' };
  const seats = [{ seat: 0, handle: 'You', occupied: true, connected: true, isBot: false, botControlled: false }];

  it('state', () => {
    const m = parseServerMsg(frame({ type: 'state', v: 1, view, seats, legal: [] }));
    expect(m?.type).toBe('state');
  });
  it('events', () => {
    const m = parseServerMsg(frame({ type: 'events', v: 1, events: [{ type: 'passed', seat: 1 }], view, seats, legal: [] }));
    expect(m?.type).toBe('events');
  });
  it('seats', () => {
    expect(parseServerMsg(frame({ type: 'seats', v: 1, seats }))?.type).toBe('seats');
  });
  it('error', () => {
    const m = parseServerMsg(frame({ type: 'error', v: 1, code: 'not_your_turn' }));
    expect(m).toEqual({ type: 'error', v: 1, code: 'not_your_turn' });
  });
  it('matched', () => {
    const m = parseServerMsg(frame({ type: 'matched', v: 1, tableId: 'uuid-1', seat: 2 }));
    expect(m).toEqual({ type: 'matched', v: 1, tableId: 'uuid-1', seat: 2 });
  });
  it('pong', () => {
    expect(parseServerMsg(frame({ type: 'pong', v: 1 }))).toEqual({ type: 'pong', v: 1 });
  });
  it('keeps a mismatched v (the reducer latches protocolSkew from it)', () => {
    expect(parseServerMsg(frame({ type: 'pong', v: 2 }))).toEqual({ type: 'pong', v: 2 });
  });
});

describe('parseServerMsg rejects garbage', () => {
  it.each([
    ['non-string', 123 as unknown],
    ['binary-ish', new ArrayBuffer(4) as unknown],
    ['not json', 'nope{' as unknown],
    ['null json', 'null' as unknown],
    ['unknown type', frame({ type: 'shrug', v: 1 })],
    ['missing v', frame({ type: 'pong' })],
    ['state without view', frame({ type: 'state', v: 1, seats: [], legal: [] })],
    ['state without legal', frame({ type: 'state', v: 1, view: {}, seats: [] })],
    ['events without events', frame({ type: 'events', v: 1, view: {}, seats: [], legal: [] })],
    ['seats with bad seat entries', frame({ type: 'seats', v: 1, seats: [{ seat: 9 }] })],
    ['error without code', frame({ type: 'error', v: 1 })],
    ['matched with bad seat', frame({ type: 'matched', v: 1, tableId: 't', seat: 4 })],
  ])('%s → null', (_name, data) => {
    expect(parseServerMsg(data)).toBeNull();
  });
});

describe('client frame builders emit exact wire JSON', () => {
  it('move (seat included — the server shape guard requires it, then overwrites it)', () => {
    expect(clientMove({ type: 'PLAY', seat: 0, card: 'JS' })).toBe(
      '{"type":"move","move":{"type":"PLAY","seat":0,"card":"JS"}}',
    );
  });
  it('resync and ping', () => {
    expect(clientResync()).toBe('{"type":"resync"}');
    expect(clientPing()).toBe('{"type":"ping"}');
  });
});
```

`packages/web/tests/type-parity.test.ts`:

```ts
/** Compile-time protocol parity: if the server's protocol.ts drifts from the
 *  web mirror, `pnpm -F @kerala28/web typecheck` (and this file's compilation
 *  under vitest) fails. @kerala28/server is a type-only devDep — only the two
 *  runtime constants are imported for value equality. */
import { expect, it } from 'vitest';
import { MAX_MSG_BYTES as SRV_MAX, PROTOCOL_VERSION as SRV_V } from '@kerala28/server/src/protocol';
import type {
  ClientMsg as SrvClientMsg,
  SeatInfo as SrvSeatInfo,
  ServerMsg as SrvServerMsg,
} from '@kerala28/server/src/protocol';
import { MAX_MSG_BYTES, PROTOCOL_VERSION } from '../src/protocol';
import type { ClientMsg, SeatInfo, ServerMsg } from '../src/protocol';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type _ServerMsgParity = Expect<Equal<ServerMsg, SrvServerMsg>>;
type _ClientMsgParity = Expect<Equal<ClientMsg, SrvClientMsg>>;
type _SeatInfoParity = Expect<Equal<SeatInfo, SrvSeatInfo>>;

it('protocol constants match the server', () => {
  expect(PROTOCOL_VERSION).toBe(SRV_V);
  expect(MAX_MSG_BYTES).toBe(SRV_MAX);
});
```

`packages/web/tests/cards.test.ts`:

```ts
import { cardPoints, fullDeck, handPoints, RANKS } from '@kerala28/engine';
import { describe, expect, it } from 'vitest';
import { cardLabel, displaySort, RANK_POINTS, SUIT_COLOR, SUIT_GLYPH, TOTAL_POINTS } from '../src/cards';

describe('card constants reconcile with the engine', () => {
  it('the full deck totals exactly 28 points (the game is named after it)', () => {
    expect(handPoints(fullDeck())).toBe(TOTAL_POINTS);
    expect(TOTAL_POINTS).toBe(28);
  });

  it('RANK_POINTS matches engine cardPoints for every rank', () => {
    for (const r of RANKS) {
      expect(RANK_POINTS[r]).toBe(cardPoints(`${r}S`));
    }
  });

  it('glyphs and colors', () => {
    expect(SUIT_GLYPH.S).toBe('♠');
    expect(SUIT_GLYPH.H).toBe('♥');
    expect(SUIT_GLYPH.D).toBe('♦');
    expect(SUIT_GLYPH.C).toBe('♣');
    expect(SUIT_COLOR.H).toBe('red');
    expect(SUIT_COLOR.D).toBe('red');
    expect(SUIT_COLOR.S).toBe('black');
    expect(SUIT_COLOR.C).toBe('black');
  });
});

describe('display helpers', () => {
  it('cardLabel', () => {
    expect(cardLabel('JS')).toBe('J♠');
    expect(cardLabel('10H')).toBe('10♥');
  });

  it('displaySort groups suits in alternating colors (S,H,C,D) with J-high rank order', () => {
    expect(displaySort(['7C', 'JS', '10H', '9S', 'AD', 'QH'])).toEqual(['JS', '9S', 'QH', '10H', '7C', 'AD']);
  });

  it('displaySort does not mutate its input', () => {
    const hand = ['7C', 'JS'] as const;
    const input = [...hand];
    displaySort(input);
    expect(input).toEqual([...hand]);
  });
});
```

`packages/web/tests/format.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { errorCopy, FORMATS, formatLabel, isFormat } from '../src/format';

describe('formats', () => {
  it('exactly three formats, matching the server contract 1|3|6', () => {
    expect(FORMATS.map((f) => f.format)).toEqual([1, 3, 6]);
  });
  it('labels', () => {
    expect(formatLabel(1)).toBe('Single hand');
    expect(formatLabel(3)).toBe('Short match');
    expect(formatLabel(6)).toBe('Full match');
  });
  it('isFormat narrows', () => {
    expect(isFormat(1)).toBe(true);
    expect(isFormat(3)).toBe(true);
    expect(isFormat(6)).toBe(true);
    expect(isFormat(2)).toBe(false);
    expect(isFormat('3')).toBe(false);
  });
});

describe('errorCopy', () => {
  it('maps every documented engine rejection code to human copy', () => {
    const codes = [
      'bad_message', 'bad_phase', 'not_your_turn', 'invalid_bid', 'opener_must_bid',
      'redeal_not_available', 'redeal_requires_zero_points', 'card_not_in_hand',
      'must_follow_suit', 'must_play_trump_after_call', 'bidder_cannot_lead_trump',
      'trump_already_revealed', 'cannot_call_when_leading', 'rate_limited',
    ];
    for (const c of codes) {
      const copy = errorCopy(c);
      expect(copy).not.toContain(c); // human words, not the raw code
      expect(copy.length).toBeGreaterThan(8);
    }
  });
  it('unknown codes fall back without crashing', () => {
    expect(errorCopy('mystery_code_42')).toContain('mystery_code_42');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — `../src/protocol`, `../src/cards`, `../src/format` not found.

- [ ] **Step 3: Implement**

`packages/web/src/protocol.ts`:

```ts
import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

/** Client-side mirror of packages/server/src/protocol.ts. The type-parity
 *  test (tests/type-parity.test.ts) makes any drift a typecheck failure. */

export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;

/** Public seat descriptor — never contains playerId or any card data. */
export interface SeatInfo {
  seat: Seat;
  handle: string;
  occupied: boolean;
  connected: boolean;
  isBot: boolean;
  /** Human seat currently driven by the bot (disconnect takeover). */
  botControlled: boolean;
}

export type ClientMsg = { type: 'move'; move: Move } | { type: 'resync' } | { type: 'ping' };

export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isSeat = (x: unknown): x is Seat => x === 0 || x === 1 || x === 2 || x === 3;

function isSeatInfoArray(x: unknown): boolean {
  return Array.isArray(x) && x.every((s) => isObj(s) && isSeat(s.seat) && typeof s.handle === 'string');
}

/** Runtime shape guard for inbound frames. Deep-checks the discriminant and
 *  every field the client dereferences unconditionally; nested game payloads
 *  (SeatView, GameEvent, Move) are trusted — they come from the same
 *  TypeScript source of truth, enforced by the type-parity test. */
export function parseServerMsg(data: unknown): ServerMsg | null {
  if (typeof data !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(raw) || typeof raw.v !== 'number') return null;
  switch (raw.type) {
    case 'state':
      return isObj(raw.view) && isSeatInfoArray(raw.seats) && Array.isArray(raw.legal)
        ? (raw as unknown as ServerMsg)
        : null;
    case 'events':
      return Array.isArray(raw.events) && isObj(raw.view) && isSeatInfoArray(raw.seats) && Array.isArray(raw.legal)
        ? (raw as unknown as ServerMsg)
        : null;
    case 'seats':
      return isSeatInfoArray(raw.seats) ? (raw as unknown as ServerMsg) : null;
    case 'error':
      return typeof raw.code === 'string' ? (raw as unknown as ServerMsg) : null;
    case 'matched':
      return typeof raw.tableId === 'string' && isSeat(raw.seat) ? (raw as unknown as ServerMsg) : null;
    case 'pong':
      return raw as unknown as ServerMsg;
    default:
      return null;
  }
}

/** Outbound frames. The server overwrites move.seat with the socket's real
 *  seat; we still populate it because the server's shape guard requires an
 *  integer 0–3 there. */
export const clientMove = (move: Move): string => JSON.stringify({ type: 'move', move } satisfies ClientMsg);
export const clientResync = (): string => JSON.stringify({ type: 'resync' } satisfies ClientMsg);
export const clientPing = (): string => JSON.stringify({ type: 'ping' } satisfies ClientMsg);
```

`packages/web/src/cards.ts`:

```ts
import { rankIndex, rankOf, suitOf, type CardId, type Rank, type Suit } from '@kerala28/engine';

export const SUIT_GLYPH: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_NAME: Record<Suit, string> = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
export const SUIT_COLOR: Record<Suit, 'black' | 'red'> = { S: 'black', H: 'red', D: 'red', C: 'black' };

/** Display copy of the point table. The engine's cardPoints is authoritative;
 *  tests reconcile the two and the fixed 28 total (spec §10). */
export const RANK_POINTS: Record<Rank, number> = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0, '8': 0, '7': 0 };
export const TOTAL_POINTS = 28;

export const cardLabel = (c: CardId): string => `${rankOf(c)}${SUIT_GLYPH[suitOf(c)]}`;

/** Fan order: suits grouped in alternating colors (S, H, C, D), J-high trick
 *  order inside each suit. Returns a new array. */
const SUIT_ORDER: Record<Suit, number> = { S: 0, H: 1, C: 2, D: 3 };
export function displaySort(hand: CardId[]): CardId[] {
  return [...hand].sort((a, b) => SUIT_ORDER[suitOf(a)] - SUIT_ORDER[suitOf(b)] || rankIndex(a) - rankIndex(b));
}
```

`packages/web/src/format.ts`:

```ts
export type Format = 1 | 3 | 6;

export const FORMATS: readonly { format: Format; label: string; blurb: string }[] = [
  { format: 1, label: 'Single hand', blurb: 'One hand, about 5 minutes' },
  { format: 3, label: 'Short match', blurb: 'First team to +3 game points' },
  { format: 6, label: 'Full match', blurb: 'First team to +6 game points' },
];

export function formatLabel(f: Format): string {
  const found = FORMATS.find((x) => x.format === f);
  return found ? found.label : `Format ${f}`;
}

export function isFormat(x: unknown): x is Format {
  return x === 1 || x === 3 || x === 6;
}

/** Engine/server rejection codes → human copy. Every code the engine can emit
 *  is mapped; unknown codes fall back to a generic line that still shows the
 *  code (future-proof against new engine rules). */
const ERROR_COPY: Record<string, string> = {
  bad_message: 'That did not reach the table — try again.',
  bad_phase: 'You cannot do that right now.',
  not_your_turn: 'Not your turn yet.',
  invalid_bid: 'That bid is not allowed.',
  opener_must_bid: 'As opener you must bid at least 14.',
  redeal_not_available: 'A redeal is not available now.',
  redeal_requires_zero_points: 'A redeal needs a hand with zero points.',
  card_not_in_hand: 'That card is not in your hand.',
  must_follow_suit: 'You must follow the led suit.',
  must_play_trump_after_call: 'You called trump — you must play a trump card.',
  bidder_cannot_lead_trump: 'As bidder you cannot lead trump while it is concealed.',
  trump_already_revealed: 'Trump is already revealed.',
  cannot_call_when_leading: 'You cannot call trump when leading a trick.',
  rate_limited: 'Slow down a moment and try again.',
};

export function errorCopy(code: string): string {
  return ERROR_COPY[code] ?? `Move rejected (${code}).`;
}
```

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing (the parity test compiles against the real server source).
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/protocol.ts packages/web/src/cards.ts packages/web/src/format.ts packages/web/tests/protocol.test.ts packages/web/tests/type-parity.test.ts packages/web/tests/cards.test.ts packages/web/tests/format.test.ts
git commit -m "feat(web): protocol mirror with type parity and card/format helpers"
```

---
### Task 3: Auth — TokenProvider (Supabase anonymous primary, guest fallback)

**Files:**
- Create: `packages/web/src/auth.ts`
- Test: `packages/web/tests/auth.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `hasSupabase`, `httpUrl` from `./config` (Task 1).
- Produces (Tasks 4, 5, 7, 10 use these verbatim):

```ts
// src/auth.ts
export const GUEST_KEY = 'k28.guest.v1';
export class AuthError extends Error { readonly code: 'rate_limited' | 'mint_failed' | 'signin_failed' }
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface SupabaseLike { auth: { getSession; signInAnonymously; refreshSession; updateUser } }  // exact shape below
export interface TokenProvider {
  readonly kind: 'supabase' | 'guest';
  getToken(): Promise<string>;             // fresh on every call; throws AuthError
  onUnauthorized(): Promise<void>;         // guest: clear + re-mint once; supabase: refresh (or re-sign-in)
  getHandle(): Promise<string | null>;
  upgrade: {
    available: boolean;
    withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
    setHandle(handle: string): Promise<{ ok: boolean; message?: string }>;
  };
}
export interface AuthDeps { fetchFn?: typeof fetch; storage?: StorageLike; loadSupabase?: (url: string, key: string) => Promise<SupabaseLike> }
export function createTokenProvider(cfg: AppConfig, deps?: AuthDeps): TokenProvider;
```

Selection is **build-env-driven** (`hasSupabase(cfg)`): env present → Supabase anonymous sign-in (lazy `import('@supabase/supabase-js')`, SDK-managed session persistence + refresh); env absent → guest dev token minted **once** via `POST /api/guest`, persisted under `k28.guest.v1`, reused forever (each mint is a new identity). Never a runtime fallback from one path to the other. The upgrade seam (`updateUser` preserves `sub` = `playerId`) backs the Profile screen and the post-first-game "Save your stats?" prompt.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/auth.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { readConfig } from '../src/config';
import { AuthError, createTokenProvider, GUEST_KEY, type StorageLike, type SupabaseLike } from '../src/auth';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const GUEST_CFG = readConfig({});
const SB_CFG = readConfig({
  VITE_SUPABASE_URL: 'https://p.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_pub_x',
});

function guestFetch(bodies: Array<{ status: number; body: unknown }>): { fn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    const next = bodies.shift() ?? { status: 500, body: { error: 'exhausted' } };
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { fn, calls };
}

describe('provider selection is build-env-driven', () => {
  it('guest when supabase env is absent; loadSupabase is never touched', async () => {
    const load = vi.fn();
    const { fn } = guestFetch([{ status: 200, body: { token: 'p.s', playerId: 'id1', handle: 'Guest-AAAA' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage(), loadSupabase: load });
    expect(p.kind).toBe('guest');
    await p.getToken();
    expect(load).not.toHaveBeenCalled();
  });

  it('supabase when env is present', () => {
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fakeSupabase().client });
    expect(p.kind).toBe('supabase');
    expect(p.upgrade.available).toBe(true);
  });
});

describe('guest path', () => {
  it('mints once, persists under k28.guest.v1, then reuses without network', async () => {
    const storage = memStorage();
    const { fn, calls } = guestFetch([{ status: 200, body: { token: 'pay.sig', playerId: 'id1', handle: 'Guest-AAAA' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    expect(await p.getToken()).toBe('pay.sig');
    expect(await p.getToken()).toBe('pay.sig');
    expect(await p.getToken()).toBe('pay.sig');
    expect(calls).toEqual(['/api/guest']); // exactly one mint
    expect(JSON.parse(storage.getItem(GUEST_KEY)!)).toEqual({ token: 'pay.sig', playerId: 'id1', handle: 'Guest-AAAA' });
    expect(await p.getHandle()).toBe('Guest-AAAA');
  });

  it('onUnauthorized clears the record and re-mints once (new identity)', async () => {
    const storage = memStorage();
    const { fn, calls } = guestFetch([
      { status: 200, body: { token: 'old.sig', playerId: 'id1', handle: 'Guest-AAAA' } },
      { status: 200, body: { token: 'new.sig', playerId: 'id2', handle: 'Guest-BBBB' } },
    ]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    await p.getToken();
    await p.onUnauthorized();
    expect(await p.getToken()).toBe('new.sig');
    expect(calls).toHaveLength(2);
  });

  it('surfaces 429 as AuthError code rate_limited (the socket holds 30 s on it)', async () => {
    const { fn } = guestFetch([{ status: 429, body: { error: 'rate_limited' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage() });
    await expect(p.getToken()).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(p.getToken()).rejects.toBeInstanceOf(AuthError);
  });

  it('ignores corrupt stored records and re-mints', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, '{not json');
    const { fn, calls } = guestFetch([{ status: 200, body: { token: 't.s', playerId: 'p', handle: 'Guest-CCCC' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    expect(await p.getToken()).toBe('t.s');
    expect(calls).toHaveLength(1);
  });

  it('upgrade is unavailable on the guest path', async () => {
    const { fn } = guestFetch([]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage() });
    expect(p.upgrade.available).toBe(false);
    expect((await p.upgrade.withEmail('a@b.c', 'password1')).ok).toBe(false);
    expect((await p.upgrade.setHandle('X')).ok).toBe(false);
  });
});

function fakeSupabase(opts?: { startSignedIn?: boolean }) {
  let session: { access_token: string; user?: { user_metadata?: Record<string, unknown> } } | null =
    opts?.startSignedIn ? { access_token: 'jwt.a.1', user: { user_metadata: { handle: 'Ajish' } } } : null;
  const counters = { getSession: 0, signIn: 0, refresh: 0, updates: [] as unknown[] };
  const client: SupabaseLike = {
    auth: {
      getSession: async () => {
        counters.getSession += 1;
        return { data: { session } };
      },
      signInAnonymously: async () => {
        counters.signIn += 1;
        session = { access_token: `jwt.a.${counters.signIn}`, user: { user_metadata: {} } };
        return { data: { session }, error: null };
      },
      refreshSession: async () => {
        counters.refresh += 1;
        if (session) session = { ...session, access_token: `jwt.r.${counters.refresh}` };
        return { data: { session }, error: session ? null : { message: 'no session' } };
      },
      updateUser: async (attrs) => {
        counters.updates.push(attrs);
        return { error: null };
      },
    },
  };
  return { client, counters };
}

describe('supabase path', () => {
  it('signs in anonymously when no session exists, then reuses the session', async () => {
    const { client, counters } = fakeSupabase();
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect(await p.getToken()).toBe('jwt.a.1');
    expect(await p.getToken()).toBe('jwt.a.1');
    expect(counters.signIn).toBe(1); // one anonymous identity, not one per call
  });

  it('lazy-loads the SDK exactly once', async () => {
    const { client } = fakeSupabase();
    const load = vi.fn(async () => client);
    const p = createTokenProvider(SB_CFG, { loadSupabase: load });
    expect(load).not.toHaveBeenCalled(); // nothing at construction
    await p.getToken();
    await p.getToken();
    await p.getHandle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('onUnauthorized refreshes the session; falls back to a fresh anonymous sign-in', async () => {
    const withSession = fakeSupabase({ startSignedIn: true });
    const p1 = createTokenProvider(SB_CFG, { loadSupabase: async () => withSession.client });
    await p1.onUnauthorized();
    expect(withSession.counters.refresh).toBe(1);
    expect(withSession.counters.signIn).toBe(0);

    const noSession = fakeSupabase();
    const p2 = createTokenProvider(SB_CFG, { loadSupabase: async () => noSession.client });
    await p2.onUnauthorized(); // refresh fails (no session) → anonymous sign-in
    expect(noSession.counters.signIn).toBe(1);
  });

  it('getHandle reads user_metadata.handle', async () => {
    const { client } = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect(await p.getHandle()).toBe('Ajish');
  });

  it('upgrade seam: withEmail and setHandle call updateUser (sub is preserved by Supabase)', async () => {
    const { client, counters } = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect((await p.upgrade.withEmail('a@b.c', 'password1')).ok).toBe(true);
    expect((await p.upgrade.setHandle('NewName')).ok).toBe(true);
    expect(counters.updates).toEqual([{ email: 'a@b.c', password: 'password1' }, { data: { handle: 'NewName' } }]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/auth.test.ts`
Expected: FAIL — `../src/auth` not found.

- [ ] **Step 3: Implement `src/auth.ts`**

```ts
import { hasSupabase, httpUrl, type AppConfig } from './config';

/** One TokenProvider interface, two implementations. Selection is decided by
 *  build-time env (hasSupabase) — NEVER by runtime fallback on error, so a
 *  Supabase outage surfaces as a visible auth failure instead of silently
 *  minting throwaway guest identities.
 *
 *  Token handling rules (Global Constraints): tokens are never logged; the
 *  guest record lives only under k28.guest.v1; Supabase sessions live in the
 *  SDK's own persisted storage. */

export const GUEST_KEY = 'k28.guest.v1';

export class AuthError extends Error {
  readonly code: 'rate_limited' | 'mint_failed' | 'signin_failed';
  constructor(code: 'rate_limited' | 'mint_failed' | 'signin_failed') {
    super(`auth: ${code}`);
    this.code = code;
  }
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Structural slice of a supabase-js client — lets tests inject a fake and
 *  keeps the SDK behind a lazy dynamic import (its chunk never loads on the
 *  guest-dev path). */
export interface SupabaseLike {
  auth: {
    getSession(): Promise<{
      data: { session: { access_token: string; user?: { user_metadata?: Record<string, unknown> } } | null };
    }>;
    signInAnonymously(): Promise<{
      data: { session: { access_token: string } | null };
      error: { message: string } | null;
    }>;
    refreshSession(): Promise<{
      data: { session: { access_token: string } | null };
      error: { message: string } | null;
    }>;
    updateUser(attrs: {
      email?: string;
      password?: string;
      data?: Record<string, unknown>;
    }): Promise<{ error: { message: string } | null }>;
  };
}

export interface TokenProvider {
  readonly kind: 'supabase' | 'guest';
  /** A currently-valid token for Authorization headers / the WS ?token=
   *  handshake. Fetched fresh on every call — callers must not cache it. */
  getToken(): Promise<string>;
  /** Call after a server 401. Guest: clear + re-mint once (new identity —
   *  unavoidable, dev tokens have no refresh). Supabase: refresh the session,
   *  or start a fresh anonymous session if refresh fails. */
  onUnauthorized(): Promise<void>;
  getHandle(): Promise<string | null>;
  /** Account-upgrade seam. Supabase updateUser preserves sub === playerId, so
   *  records/ratings carry over — no new profile, no visible reset. */
  upgrade: {
    available: boolean;
    withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
    setHandle(handle: string): Promise<{ ok: boolean; message?: string }>;
  };
}

export interface AuthDeps {
  fetchFn?: typeof fetch;
  storage?: StorageLike;
  loadSupabase?: (url: string, key: string) => Promise<SupabaseLike>;
}

interface GuestRecord {
  token: string;
  playerId: string;
  handle: string;
}

const defaultLoadSupabase = async (url: string, key: string): Promise<SupabaseLike> => {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(url, key) as unknown as SupabaseLike;
};

export function createTokenProvider(cfg: AppConfig, deps: AuthDeps = {}): TokenProvider {
  if (hasSupabase(cfg)) {
    return supabaseProvider(cfg, deps.loadSupabase ?? defaultLoadSupabase);
  }
  return guestProvider(cfg, deps.fetchFn ?? fetch, deps.storage ?? localStorage);
}

function guestProvider(cfg: AppConfig, fetchFn: typeof fetch, storage: StorageLike): TokenProvider {
  const read = (): GuestRecord | null => {
    const raw = storage.getItem(GUEST_KEY);
    if (raw === null) return null;
    try {
      const p = JSON.parse(raw) as Partial<GuestRecord>;
      if (typeof p.token === 'string' && typeof p.playerId === 'string' && typeof p.handle === 'string') {
        return { token: p.token, playerId: p.playerId, handle: p.handle };
      }
    } catch {
      // corrupt record → re-mint below
    }
    return null;
  };

  const mint = async (): Promise<GuestRecord> => {
    let res: Response;
    try {
      res = await fetchFn(httpUrl(cfg, '/api/guest'), { method: 'POST' });
    } catch {
      throw new AuthError('mint_failed');
    }
    if (!res.ok) throw new AuthError(res.status === 429 ? 'rate_limited' : 'mint_failed');
    const body = (await res.json()) as GuestRecord;
    const rec: GuestRecord = { token: body.token, playerId: body.playerId, handle: body.handle };
    storage.setItem(GUEST_KEY, JSON.stringify(rec));
    return rec;
  };

  return {
    kind: 'guest',
    async getToken() {
      return (read() ?? (await mint())).token;
    },
    async onUnauthorized() {
      storage.removeItem(GUEST_KEY);
      await mint();
    },
    async getHandle() {
      return read()?.handle ?? null;
    },
    upgrade: {
      available: false,
      withEmail: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
      setHandle: async () => ({ ok: false, message: 'Handles need the Supabase build.' }),
    },
  };
}

function supabaseProvider(cfg: AppConfig, load: (url: string, key: string) => Promise<SupabaseLike>): TokenProvider {
  let clientP: Promise<SupabaseLike> | null = null;
  // cfg.supabaseUrl/supabaseKey are non-null here: hasSupabase gated the branch.
  const client = (): Promise<SupabaseLike> => (clientP ??= load(cfg.supabaseUrl!, cfg.supabaseKey!));

  const session = async () => {
    const c = await client();
    const { data } = await c.auth.getSession();
    if (data.session !== null) return data.session;
    const signed = await c.auth.signInAnonymously();
    if (signed.error !== null || signed.data.session === null) throw new AuthError('signin_failed');
    return signed.data.session;
  };

  return {
    kind: 'supabase',
    async getToken() {
      return (await session()).access_token;
    },
    async onUnauthorized() {
      const c = await client();
      const r = await c.auth.refreshSession();
      if (r.error !== null || r.data.session === null) {
        const signed = await c.auth.signInAnonymously();
        if (signed.error !== null || signed.data.session === null) throw new AuthError('signin_failed');
      }
    },
    async getHandle() {
      const c = await client();
      const { data } = await c.auth.getSession();
      const h = data.session?.user?.user_metadata?.handle;
      return typeof h === 'string' && h.length > 0 ? h : null;
    },
    upgrade: {
      available: true,
      async withEmail(email, password) {
        const c = await client();
        const { error } = await c.auth.updateUser({ email, password });
        return error !== null ? { ok: false, message: error.message } : { ok: true };
      },
      async setHandle(handle) {
        const c = await client();
        const { error } = await c.auth.updateUser({ data: { handle } });
        return error !== null ? { ok: false, message: error.message } : { ok: true };
      },
    },
  };
}
```

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test -- tests/auth.test.ts` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/auth.ts packages/web/tests/auth.test.ts
git commit -m "feat(web): token provider — supabase anonymous primary, guest fallback"
```

---

### Task 4: HTTP API client

**Files:**
- Create: `packages/web/src/api.ts`
- Test: `packages/web/tests/api.test.ts`

**Interfaces:**
- Consumes: `TokenProvider` (Task 3), `AppConfig`/`httpUrl` (Task 1), `Format` (Task 2), `Seat` from `@kerala28/engine`.
- Produces (Tasks 7, 8, 10 use these verbatim):

```ts
// src/api.ts
export type ApiErrorCode =
  | 'bad_format' | 'bad_body' | 'no_such_table' | 'table_full' | 'not_seated'
  | 'rate_limited' | 'create_failed' | 'unauthorized' | 'network' | 'unknown';
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiErrorCode };
export interface MeProfile {
  playerId: string; handle: string; isAnonymous: boolean;
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[];
}
export interface Api {
  createTable(format: Format): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  joinTable(code: string): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  fillBots(code: string): Promise<ApiResult<{ filled: number }>>;
  getMe(): Promise<ApiResult<MeProfile>>;
}
export function createApi(cfg: AppConfig, tokens: TokenProvider, fetchFn?: typeof fetch): Api;
export function apiErrorCopy(code: ApiErrorCode): string;
```

Behavior: Bearer token attached from `tokens.getToken()` per call; a `401` triggers `tokens.onUnauthorized()` and exactly one retry; every documented error code maps to a typed result; network throws map to `'network'`; nothing here ever throws.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/api.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { readConfig } from '../src/config';
import type { TokenProvider } from '../src/auth';
import { apiErrorCopy, createApi, type ApiErrorCode } from '../src/api';

const CFG = readConfig({ VITE_API_URL: 'https://srv.test' });

function stubTokens(overrides: Partial<TokenProvider> = {}): TokenProvider {
  return {
    kind: 'guest',
    getToken: vi.fn(async () => 'tok-1'),
    onUnauthorized: vi.fn(async () => undefined),
    getHandle: async () => 'Guest-TEST',
    upgrade: {
      available: false,
      withEmail: async () => ({ ok: false }),
      setHandle: async () => ({ ok: false }),
    },
    ...overrides,
  };
}

function stubFetch(queue: Array<{ status: number; body?: unknown } | Error>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = queue.shift();
    if (next === undefined) throw new Error('fetch queue exhausted');
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { fn, calls };
}

describe('happy paths + bearer attach', () => {
  it('createTable posts the format with Authorization and content-type', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { tableId: 'KJ8M2P', seat: 0 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    const r = await api.createTable(3);
    expect(r).toEqual({ ok: true, value: { tableId: 'KJ8M2P', seat: 0 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables');
    expect(calls[0]!.init?.method).toBe('POST');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer tok-1');
    expect(headers['content-type']).toBe('application/json');
    expect(calls[0]!.init?.body).toBe('{"format":3}');
  });

  it('joinTable / fillBots / getMe hit the exact documented routes', async () => {
    const { fn, calls } = stubFetch([
      { status: 200, body: { seat: 2, tableId: 'KJ8M2P' } },
      { status: 200, body: { ok: true, filled: 3 } },
      { status: 200, body: { playerId: 'p', handle: 'H', isAnonymous: true, records: [], ratings: [] } },
    ]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('KJ8M2P')).toEqual({ ok: true, value: { seat: 2, tableId: 'KJ8M2P' } });
    expect(await api.fillBots('KJ8M2P')).toEqual({ ok: true, value: { filled: 3 } });
    const me = await api.getMe();
    expect(me.ok && me.value.handle).toBe('H');
    expect(calls.map((c) => c.url)).toEqual([
      'https://srv.test/api/tables/KJ8M2P/join',
      'https://srv.test/api/tables/KJ8M2P/fill-bots',
      'https://srv.test/api/me',
    ]);
    expect(calls[2]!.init?.method).toBe('GET');
  });
});

describe('error mapping — every documented code', () => {
  const cases: [number, string, ApiErrorCode][] = [
    [400, 'bad_format', 'bad_format'],
    [400, 'bad_body', 'bad_body'],
    [404, 'no_such_table', 'no_such_table'],
    [409, 'table_full', 'table_full'],
    [403, 'not_seated', 'not_seated'],
    [429, 'rate_limited', 'rate_limited'],
    [500, 'create_failed', 'create_failed'],
    [500, 'never_heard_of_it', 'unknown'],
  ];
  it.each(cases)('%i %s → %s', async (status, code, expected) => {
    const { fn } = stubFetch([{ status, body: { error: code } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('X')).toEqual({ ok: false, error: expected });
  });

  it('non-JSON error body → unknown; thrown fetch → network', async () => {
    const { fn } = stubFetch([{ status: 500 }]);
    expect(await createApi(CFG, stubTokens(), fn).getMe()).toEqual({ ok: false, error: 'unknown' });
    const broken = stubFetch([new Error('boom')]);
    expect(await createApi(CFG, stubTokens(), broken.fn).getMe()).toEqual({ ok: false, error: 'network' });
  });
});

describe('401 handling', () => {
  it('calls onUnauthorized then retries exactly once with a fresh token', async () => {
    let calls = 0;
    const tokens = stubTokens({
      getToken: vi.fn(async () => (calls++ === 0 ? 'stale' : 'fresh')),
    });
    const { fn, calls: fetches } = stubFetch([
      { status: 401, body: { error: 'unauthenticated' } },
      { status: 200, body: { seat: 1, tableId: 'T' } },
    ]);
    const api = createApi(CFG, tokens, fn);
    expect(await api.joinTable('T')).toEqual({ ok: true, value: { seat: 1, tableId: 'T' } });
    expect(tokens.onUnauthorized).toHaveBeenCalledTimes(1);
    expect((fetches[1]!.init?.headers as Record<string, string>).authorization).toBe('Bearer fresh');
  });

  it('a second 401 gives up as unauthorized (no retry loop)', async () => {
    const tokens = stubTokens();
    const { fn, calls } = stubFetch([
      { status: 401, body: { error: 'unauthenticated' } },
      { status: 401, body: { error: 'unauthenticated' } },
    ]);
    expect(await createApi(CFG, tokens, fn).getMe()).toEqual({ ok: false, error: 'unauthorized' });
    expect(calls).toHaveLength(2);
  });
});

describe('apiErrorCopy', () => {
  it('has human copy for every ApiErrorCode', () => {
    const codes: ApiErrorCode[] = [
      'bad_format', 'bad_body', 'no_such_table', 'table_full', 'not_seated',
      'rate_limited', 'create_failed', 'unauthorized', 'network', 'unknown',
    ];
    for (const c of codes) expect(apiErrorCopy(c).length).toBeGreaterThan(8);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/api.test.ts`
Expected: FAIL — `../src/api` not found.

- [ ] **Step 3: Implement `src/api.ts`**

```ts
import type { Seat } from '@kerala28/engine';
import type { TokenProvider } from './auth';
import { httpUrl, type AppConfig } from './config';
import type { Format } from './format';

/** Typed HTTP client. Never throws — every path returns ApiResult. */

export type ApiErrorCode =
  | 'bad_format'
  | 'bad_body'
  | 'no_such_table'
  | 'table_full'
  | 'not_seated'
  | 'rate_limited'
  | 'create_failed'
  | 'unauthorized'
  | 'network'
  | 'unknown';

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiErrorCode };

export interface MeProfile {
  playerId: string;
  handle: string;
  isAnonymous: boolean;
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[];
}

export interface Api {
  createTable(format: Format): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  joinTable(code: string): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  fillBots(code: string): Promise<ApiResult<{ filled: number }>>;
  getMe(): Promise<ApiResult<MeProfile>>;
}

const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_format', 'bad_body', 'no_such_table', 'table_full', 'not_seated', 'rate_limited', 'create_failed',
]);

export function createApi(cfg: AppConfig, tokens: TokenProvider, fetchFn: typeof fetch = fetch): Api {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, retried = false): Promise<ApiResult<T>> {
    let res: Response;
    try {
      const token = await tokens.getToken();
      const headers: Record<string, string> = { authorization: `Bearer ${token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      res = await fetchFn(httpUrl(cfg, path), {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
      });
    } catch {
      return { ok: false, error: 'network' };
    }
    if (res.status === 401) {
      if (retried) return { ok: false, error: 'unauthorized' };
      try {
        await tokens.onUnauthorized();
      } catch {
        return { ok: false, error: 'unauthorized' };
      }
      return call(method, path, body, true);
    }
    if (!res.ok) {
      let code = 'unknown';
      try {
        const parsed = (await res.json()) as { error?: unknown };
        if (typeof parsed.error === 'string') code = parsed.error;
      } catch {
        // non-JSON error body → unknown
      }
      return { ok: false, error: KNOWN_CODES.has(code) ? (code as ApiErrorCode) : 'unknown' };
    }
    try {
      return { ok: true, value: (await res.json()) as T };
    } catch {
      return { ok: false, error: 'unknown' };
    }
  }

  return {
    createTable: (format) => call('POST', '/api/tables', { format }),
    joinTable: (code) => call('POST', `/api/tables/${encodeURIComponent(code)}/join`),
    fillBots: async (code) => {
      const r = await call<{ ok: true; filled: number }>('POST', `/api/tables/${encodeURIComponent(code)}/fill-bots`);
      return r.ok ? { ok: true, value: { filled: r.value.filled } } : r;
    },
    getMe: () => call('GET', '/api/me'),
  };
}

/** Human copy for HTTP-level failures (engine move rejections use
 *  format.ts errorCopy — different vocabulary). */
export function apiErrorCopy(code: ApiErrorCode): string {
  switch (code) {
    case 'no_such_table':
      return 'No table with that code — check it and try again.';
    case 'table_full':
      return 'That table already has four players.';
    case 'not_seated':
      return 'You are not seated at that table.';
    case 'rate_limited':
      return 'Slow down a moment and try again.';
    case 'bad_format':
      return 'Pick a valid game format.';
    case 'bad_body':
      return 'Something went wrong sending that — try again.';
    case 'create_failed':
      return 'Could not create a table right now — try again.';
    case 'unauthorized':
      return 'Could not sign you in — try again.';
    case 'network':
      return 'Network problem — check your connection.';
    case 'unknown':
      return 'Something went wrong — try again.';
  }
}
```

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test -- tests/api.test.ts` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/api.ts packages/web/tests/api.test.ts
git commit -m "feat(web): typed http api client with error mapping"
```

---
### Task 5: GameSocket — epochs, backoff, heartbeat, close-code semantics

**Files:**
- Create: `packages/web/src/socket.ts`
- Test: `packages/web/tests/socket.test.ts`, `packages/web/tests/helpers/fake-websocket.ts`

**Interfaces:**
- Consumes: `parseServerMsg`, `clientPing`, `ServerMsg` (Task 2). Token supply is injected (`deps.getToken` — wired to `TokenProvider.getToken` in Task 7).
- Produces (Tasks 7, 8 use these verbatim):

```ts
// src/socket.ts
export const BACKOFF_BASE_MS = 250;
export const BACKOFF_CAP_MS = 8_000;
export const RATE_LIMIT_HOLD_MS = 30_000;
export const PING_INTERVAL_MS = 20_000;
export const PONG_TIMEOUT_MS = 8_000;
export type TerminalReason = 'replaced' | 'requeued' | 'matched' | 'closed';
export type SocketStatus =
  | { kind: 'connecting'; epoch: number }
  | { kind: 'open'; epoch: number }
  | { kind: 'reconnecting'; epoch: number; attempt: number }
  | { kind: 'terminal'; epoch: number; reason: TerminalReason };
export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: (() => void) | null;
}
export interface SocketDeps {
  createWebSocket(url: string): WebSocketLike;
  getToken(): Promise<string>;      // may reject with { code: 'rate_limited' } → 30 s hold
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  random(): number;                 // [0, 1) — full backoff jitter
}
export interface GameSocket {
  connect(): void;                  // call once
  send(raw: string): boolean;       // false = dropped (not open) — never queued
  close(): void;                    // deliberate teardown → terminal 'closed'
  reconnectNow(): void;             // fast path + deliberate take-over after 'replaced'
  onMessage: ((msg: ServerMsg, epoch: number) => void) | null;
  onStatus: ((status: SocketStatus) => void) | null;
  readonly epoch: number;
}
export function createGameSocket(baseUrl: string, deps: SocketDeps): GameSocket;
```

Semantics (each is a test): a **fresh token is fetched before every connect attempt** (Supabase tokens expire — a cached token 401s on mobile-resume reconnects) and appended as `?token=`/`&token=`; **epoch increments per attempt** and is stamped on every message/status so the reducer can fence zombies; backoff is full-jitter `random() * min(8000, 250·2^(attempt−1))`, with a **30 s hold** when the token fetch rejects `rate_limited` (the only 429 a browser can observe on the WS path — WS handshake failures expose no HTTP status); heartbeat pings every 20 s with an 8 s pong window (any inbound frame counts as liveness) and force-closes half-open sockets; close codes: `4000 "replaced"` → terminal (never auto-reconnect; `reconnectNow()` is the deliberate "Take over here"), `4001 "requeued"` and `1000 "matched"` → terminal (queue socket); everything else reconnects. The 8 s cap keeps worst-case upgrade attempts ≈7/min, inside the shared `act:` 30/60s bucket.

- [ ] **Step 1: Write the FakeWebSocket helper**

`packages/web/tests/helpers/fake-websocket.ts`:

```ts
import type { WebSocketLike } from '../../src/socket';

/** Scriptable WebSocket double. Client-initiated close() fires onclose
 *  synchronously (the real browser does it async — socket.ts tolerates both
 *  because deliberate closes are flagged before calling close()). */
export class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  static reset(): void {
    FakeWebSocket.instances = [];
  }
  static latest(): FakeWebSocket {
    const last = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    if (!last) throw new Error('no FakeWebSocket constructed yet');
    return last;
  }

  readonly url: string;
  readonly sent: string[] = [];
  closedByClient: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedByClient = { code, reason };
    this.onclose?.({ code: code ?? 1000, reason: reason ?? '' });
  }

  // ---- server-side script controls ----
  serverOpen(): void {
    this.onopen?.();
  }
  serverMessage(data: string): void {
    this.onmessage?.({ data });
  }
  serverClose(code: number, reason = ''): void {
    this.onclose?.({ code, reason });
  }
}
```

- [ ] **Step 2: Write the failing tests**

`packages/web/tests/socket.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKOFF_CAP_MS,
  createGameSocket,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  RATE_LIMIT_HOLD_MS,
  type SocketDeps,
  type SocketStatus,
} from '../src/socket';
import { FakeWebSocket } from './helpers/fake-websocket';

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

function makeDeps(overrides: Partial<SocketDeps> = {}): SocketDeps {
  let n = 0;
  return {
    createWebSocket: (url) => new FakeWebSocket(url),
    getToken: async () => `tok-${++n}`,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    random: () => 1, // deterministic: delay = full cap for the attempt
    ...overrides,
  };
}

function harness(deps = makeDeps(), url = 'wss://srv/api/tables/ABC234/ws') {
  const sock = createGameSocket(url, deps);
  const statuses: SocketStatus[] = [];
  const messages: { type: string; epoch: number }[] = [];
  sock.onStatus = (s) => statuses.push(s);
  sock.onMessage = (m, epoch) => messages.push({ type: m.type, epoch });
  return { sock, statuses, messages };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('connect', () => {
  it('fetches a FRESH token per attempt and appends ?token= (or &token= on queue urls)', async () => {
    const { sock } = harness();
    sock.connect();
    await flush();
    expect(FakeWebSocket.latest().url).toBe('wss://srv/api/tables/ABC234/ws?token=tok-1');
    FakeWebSocket.latest().serverOpen();
    FakeWebSocket.latest().serverClose(1006); // network drop
    await vi.advanceTimersByTimeAsync(BACKOFF_CAP_MS);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.latest().url).toBe('wss://srv/api/tables/ABC234/ws?token=tok-2');

    const q = harness(makeDeps(), 'wss://srv/api/queue/ws?format=3');
    q.sock.connect();
    await flush();
    expect(FakeWebSocket.latest().url).toBe('wss://srv/api/queue/ws?format=3&token=tok-1');
  });

  it('emits connecting→open with an incrementing epoch and resets attempts on open', async () => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    expect(statuses).toEqual([
      { kind: 'connecting', epoch: 1 },
      { kind: 'open', epoch: 1 },
    ]);
    expect(sock.epoch).toBe(1);
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(BACKOFF_CAP_MS);
    await flush();
    FakeWebSocket.latest().serverOpen();
    expect(statuses.at(-1)).toEqual({ kind: 'open', epoch: 2 });
  });
});

describe('frames', () => {
  it('parses valid frames, forwards them with the epoch, and drops garbage', async () => {
    const { sock, messages } = harness();
    sock.connect();
    await flush();
    const ws = FakeWebSocket.latest();
    ws.serverOpen();
    ws.serverMessage('{"type":"pong","v":1}');
    ws.serverMessage('garbage{');
    ws.serverMessage('{"type":"unknown","v":1}');
    ws.serverMessage('{"type":"error","v":1,"code":"not_your_turn"}');
    expect(messages).toEqual([
      { type: 'pong', epoch: 1 },
      { type: 'error', epoch: 1 },
    ]);
  });

  it('send() returns true only while open (taps are dropped, never queued)', async () => {
    const { sock } = harness();
    expect(sock.send('x')).toBe(false); // before connect
    sock.connect();
    await flush();
    expect(sock.send('x')).toBe(false); // connecting
    const ws = FakeWebSocket.latest();
    ws.serverOpen();
    expect(sock.send('{"type":"ping"}')).toBe(true);
    expect(ws.sent).toEqual(['{"type":"ping"}']);
    ws.serverClose(1006);
    expect(sock.send('x')).toBe(false); // reconnecting
  });
});

describe('backoff', () => {
  it('grows 250·2^(n−1) up to the 8 s cap (random()=1 makes delays exact)', async () => {
    const { sock } = harness();
    sock.connect();
    await flush();
    // attempt 1 fails before open → retry in 250ms
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(249);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    // attempt 2 fails → 500ms
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(3);
    // attempts 3..7 fail → 1000, 2000, 4000, 8000, 8000 (capped)
    for (const delay of [1000, 2000, 4000, 8000, 8000]) {
      FakeWebSocket.latest().serverClose(1006);
      await vi.advanceTimersByTimeAsync(delay);
      await flush();
    }
    expect(FakeWebSocket.instances).toHaveLength(8);
  });

  it('holds 30 s when the token fetch is rate-limited', async () => {
    let calls = 0;
    const deps = makeDeps({
      getToken: async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('rate limited'), { code: 'rate_limited' });
        return 'tok-ok';
      },
    });
    const { sock, statuses } = harness(deps);
    sock.connect();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting', epoch: 1, attempt: 1 });
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_HOLD_MS - 1);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(FakeWebSocket.latest().url).toContain('token=tok-ok');
  });
});

describe('heartbeat', () => {
  it('pings after 20 s idle and force-closes when no frame arrives within 8 s', async () => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    const ws = FakeWebSocket.latest();
    ws.serverOpen();
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS);
    expect(ws.sent).toEqual(['{"type":"ping"}']);
    await vi.advanceTimersByTimeAsync(PONG_TIMEOUT_MS);
    await flush();
    expect(ws.closedByClient).not.toBeNull(); // half-open socket killed
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting', epoch: 1, attempt: 1 });
  });

  it('any inbound frame satisfies the pong window and restarts the ping clock', async () => {
    const { sock } = harness();
    sock.connect();
    await flush();
    const ws = FakeWebSocket.latest();
    ws.serverOpen();
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS);
    ws.serverMessage('{"type":"seats","v":1,"seats":[]}'); // not a pong — still proves liveness
    await vi.advanceTimersByTimeAsync(PONG_TIMEOUT_MS);
    expect(ws.closedByClient).toBeNull();
    await vi.advanceTimersByTimeAsync(PING_INTERVAL_MS - PONG_TIMEOUT_MS);
    expect(ws.sent).toHaveLength(2); // ping clock restarted from the frame
  });
});

describe('close-code semantics', () => {
  it('4000 replaced → terminal, no auto-reconnect; reconnectNow() deliberately re-enters', async () => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    FakeWebSocket.latest().serverClose(4000, 'replaced');
    expect(statuses.at(-1)).toEqual({ kind: 'terminal', epoch: 1, reason: 'replaced' });
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1); // stayed terminal
    sock.reconnectNow(); // "Take over here"
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(statuses.at(-1)).toEqual({ kind: 'connecting', epoch: 2 });
  });

  it.each([
    [4001, 'requeued', 'requeued'],
    [1000, 'matched', 'matched'],
  ] as const)('%i %s → terminal %s', async (code, reason, expected) => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    FakeWebSocket.latest().serverClose(code, reason);
    expect(statuses.at(-1)).toEqual({ kind: 'terminal', epoch: 1, reason: expected });
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('a plain 1000 without "matched" reason reconnects (table sockets)', async () => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    FakeWebSocket.latest().serverClose(1000, '');
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting', epoch: 1, attempt: 1 });
  });

  it('deliberate close() → terminal closed, timers dead', async () => {
    const { sock, statuses } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    sock.close();
    expect(statuses.at(-1)).toEqual({ kind: 'terminal', epoch: 1, reason: 'closed' });
    await vi.advanceTimersByTimeAsync(120_000);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe('reconnectNow fast path', () => {
  it('skips the pending backoff timer (online/visibilitychange wiring)', async () => {
    const { sock } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverClose(1006);
    // backoff timer pending (250ms) — fast path fires immediately
    sock.reconnectNow();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('no-ops while open or after deliberate close', async () => {
    const { sock } = harness();
    sock.connect();
    await flush();
    FakeWebSocket.latest().serverOpen();
    sock.reconnectNow();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    sock.close();
    sock.reconnectNow();
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe('epoch fencing at the source', () => {
  it('handlers from a superseded socket are ignored', async () => {
    const { sock, messages } = harness();
    sock.connect();
    await flush();
    const zombie = FakeWebSocket.latest();
    zombie.serverOpen();
    zombie.serverClose(1006); // → reconnecting, epoch 2 attempt begins
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    const fresh = FakeWebSocket.latest();
    fresh.serverOpen();
    zombie.serverMessage('{"type":"pong","v":1}'); // late frame from the dead socket
    expect(messages).toEqual([]); // dropped — epoch mismatch
    fresh.serverMessage('{"type":"pong","v":1}');
    expect(messages).toEqual([{ type: 'pong', epoch: 2 }]);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/socket.test.ts`
Expected: FAIL — `../src/socket` not found.

- [ ] **Step 4: Implement `src/socket.ts`**

```ts
import { clientPing, parseServerMsg, type ServerMsg } from './protocol';

/** Reconnecting WebSocket used for BOTH table and queue URLs.
 *
 *  Invariants (each covered by tests/socket.test.ts):
 *  - A fresh token is fetched before EVERY attempt and appended to the URL —
 *    the only place a token may appear in a URL (WS handshakes can't carry
 *    headers). Tokens are never logged.
 *  - epoch increments per attempt; every message/status carries it so the
 *    table reducer can fence inputs from superseded sockets.
 *  - Full-jitter backoff capped at 8 s (≈7 attempts/min worst case — inside
 *    the server's shared act: 30/60s rate bucket); 30 s hold when the token
 *    fetch reports rate_limited.
 *  - Heartbeat: ping after 20 s idle; if no frame lands within 8 s the socket
 *    is half-open (mobile radio sleep) → force-close → reconnect.
 *  - 4000 "replaced" is terminal: another tab/device owns the seat now; only
 *    a deliberate reconnectNow() ("Take over here") re-enters.
 *  - 4001 "requeued" / 1000 "matched" are terminal queue outcomes.
 *  - send() drops when not open — moves are never queued (Global Constraint:
 *    the welcome snapshot after reconnect is the truth; a queued stale move
 *    could act on a state the player never saw). */

export const BACKOFF_BASE_MS = 250;
export const BACKOFF_CAP_MS = 8_000;
export const RATE_LIMIT_HOLD_MS = 30_000;
export const PING_INTERVAL_MS = 20_000;
export const PONG_TIMEOUT_MS = 8_000;

export type TerminalReason = 'replaced' | 'requeued' | 'matched' | 'closed';

export type SocketStatus =
  | { kind: 'connecting'; epoch: number }
  | { kind: 'open'; epoch: number }
  | { kind: 'reconnecting'; epoch: number; attempt: number }
  | { kind: 'terminal'; epoch: number; reason: TerminalReason };

export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: (() => void) | null;
}

export interface SocketDeps {
  createWebSocket(url: string): WebSocketLike;
  /** May reject with { code: 'rate_limited' } to trigger the 30 s hold. */
  getToken(): Promise<string>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  random(): number;
}

export interface GameSocket {
  connect(): void;
  send(raw: string): boolean;
  close(): void;
  reconnectNow(): void;
  onMessage: ((msg: ServerMsg, epoch: number) => void) | null;
  onStatus: ((status: SocketStatus) => void) | null;
  readonly epoch: number;
}

export function createGameSocket(baseUrl: string, deps: SocketDeps): GameSocket {
  let epoch = 0;
  let attempt = 0;
  let ws: WebSocketLike | null = null;
  let isOpen = false;
  let deliberate = false;
  let terminal: TerminalReason | null = null;
  let started = false;
  let retryTimer: unknown = null;
  let pingTimer: unknown = null;
  let pongTimer: unknown = null;

  const api: GameSocket = {
    onMessage: null,
    onStatus: null,
    get epoch() {
      return epoch;
    },
    connect() {
      if (started) return;
      started = true;
      void attemptConnect();
    },
    send(raw: string): boolean {
      if (!isOpen || ws === null) return false;
      ws.send(raw);
      return true;
    },
    close() {
      deliberate = true;
      stopHeartbeat();
      clearRetry();
      if (ws !== null) {
        ws.close(1000, 'bye'); // onclose (sync or async) emits terminal 'closed'
      } else if (terminal === null) {
        terminal = 'closed';
        api.onStatus?.({ kind: 'terminal', epoch, reason: 'closed' });
      }
    },
    reconnectNow() {
      if (deliberate) return;
      if (terminal === 'replaced') {
        terminal = null;
        attempt = 0;
        void attemptConnect();
        return;
      }
      if (terminal !== null) return;
      if (retryTimer !== null) {
        clearRetry();
        void attemptConnect();
      }
    },
  };

  function clearRetry(): void {
    if (retryTimer !== null) {
      deps.clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function stopHeartbeat(): void {
    if (pingTimer !== null) {
      deps.clearTimeout(pingTimer);
      pingTimer = null;
    }
    if (pongTimer !== null) {
      deps.clearTimeout(pongTimer);
      pongTimer = null;
    }
  }

  function scheduleHeartbeat(myEpoch: number): void {
    stopHeartbeat();
    pingTimer = deps.setTimeout(() => {
      if (myEpoch !== epoch || !isOpen || ws === null) return;
      ws.send(clientPing());
      pongTimer = deps.setTimeout(() => {
        if (myEpoch === epoch && ws !== null) ws.close(); // half-open → force reconnect
      }, PONG_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
  }

  function scheduleRetry(holdMs: number | null): void {
    attempt += 1;
    api.onStatus?.({ kind: 'reconnecting', epoch, attempt });
    const cap = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
    const delay = holdMs ?? deps.random() * cap;
    retryTimer = deps.setTimeout(() => {
      retryTimer = null;
      void attemptConnect();
    }, delay);
  }

  async function attemptConnect(): Promise<void> {
    if (deliberate || terminal !== null) return;
    epoch += 1;
    const myEpoch = epoch;
    api.onStatus?.({ kind: 'connecting', epoch: myEpoch });
    let token: string;
    try {
      token = await deps.getToken();
    } catch (e) {
      if (myEpoch !== epoch || deliberate) return;
      const rateLimited = typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'rate_limited';
      scheduleRetry(rateLimited ? RATE_LIMIT_HOLD_MS : null);
      return;
    }
    if (myEpoch !== epoch || deliberate || terminal !== null) return;
    const url = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    const sock = deps.createWebSocket(url);
    ws = sock;

    sock.onopen = () => {
      if (myEpoch !== epoch) return;
      isOpen = true;
      attempt = 0;
      api.onStatus?.({ kind: 'open', epoch: myEpoch });
      scheduleHeartbeat(myEpoch);
    };

    sock.onmessage = (ev) => {
      if (myEpoch !== epoch) return; // zombie socket — fenced
      if (pongTimer !== null) {
        deps.clearTimeout(pongTimer);
        pongTimer = null;
      }
      scheduleHeartbeat(myEpoch); // any frame proves liveness
      const msg = parseServerMsg(ev.data);
      if (msg !== null) api.onMessage?.(msg, myEpoch);
    };

    sock.onerror = () => {
      // onclose always follows onerror; nothing to do here.
    };

    sock.onclose = (ev) => {
      if (myEpoch !== epoch) return;
      isOpen = false;
      ws = null;
      stopHeartbeat();
      if (deliberate) {
        terminal = 'closed';
        api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'closed' });
        return;
      }
      if (ev.code === 4000) {
        terminal = 'replaced';
        api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'replaced' });
        return;
      }
      if (ev.code === 4001) {
        terminal = 'requeued';
        api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'requeued' });
        return;
      }
      if (ev.code === 1000 && ev.reason === 'matched') {
        terminal = 'matched';
        api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'matched' });
        return;
      }
      scheduleRetry(null);
    };
  }

  return api;
}
```

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test -- tests/socket.test.ts` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/socket.ts packages/web/tests/socket.test.ts packages/web/tests/helpers/fake-websocket.ts
git commit -m "feat(web): reconnecting game socket with epochs, backoff, heartbeat"
```

---
### Task 6: Table store reducer + seat math + timer + session persistence

**Files:**
- Create: `packages/web/src/store.ts`, `packages/web/src/tableStore.ts`, `packages/web/src/seats.ts`, `packages/web/src/timer.ts`, `packages/web/src/session.ts`
- Test: `packages/web/tests/tableStore.test.ts`, `packages/web/tests/seats.test.ts`, `packages/web/tests/timer.test.ts`, `packages/web/tests/session.test.ts`, `packages/web/tests/fixtures/server-msgs.ts`

**Interfaces:**
- Consumes: `ServerMsg`/`SeatInfo`/`PROTOCOL_VERSION` (Task 2), engine types.
- Produces (Tasks 7–12 use these verbatim):

```ts
// src/store.ts
export interface Store<T> { get(): T; set(next: T): void; update(fn: (cur: T) => T): void; subscribe(fn: (v: T) => void): () => void }
export function createStore<T>(initial: T): Store<T>;
export function useStore<T>(store: Store<T>): T;   // preact hook

// src/tableStore.ts
export const MAX_CUES = 20;
export const RECONNECT_PILL_DELAY_MS = 1_500;
export interface Cue { id: number; event: GameEvent }
export interface ToastItem { id: number; code: string }
export type ConnPhase = 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed';
export interface TableUiState {
  epoch: number; conn: ConnPhase; reconnectingSince: number | null;
  view: SeatView | null; seats: SeatInfo[] | null; legal: Move[];
  pending: Move | null; cues: Cue[]; toasts: ToastItem[];
  turnAnchor: { seat: Seat; at: number } | null;
  protocolSkew: boolean; nextId: number;
}
export const initialTableState: TableUiState;
export type TableInput =
  | { kind: 'msg'; epoch: number; at: number; msg: ServerMsg }
  | { kind: 'conn'; epoch: number; at: number; status: 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' }
  | { kind: 'moveSent'; move: Move }
  | { kind: 'cueDone'; id: number }
  | { kind: 'toastExpired'; id: number };
export function reduceTable(s: TableUiState, input: TableInput): TableUiState;

// src/seats.ts — fixed portrait seating: self bottom, (s+1)%4 left, partner (s+2)%4 top, (s+3)%4 right
export type TablePos = 'bottom' | 'left' | 'top' | 'right';
export function posFor(self: Seat, other: Seat): TablePos;
export function seatAt(self: Seat, pos: TablePos): Seat;

// src/timer.ts — cosmetic countdown; the SERVER enforces the 45 s timeout
export const TURN_MS = 45_000;
export function timerFraction(anchorAt: number, now: number, turnMs?: number): number; // 1 → 0 clamped
export function secondsLeft(anchorAt: number, now: number, turnMs?: number): number;

// src/session.ts — G2: localStorage (not sessionStorage) so an app-killed PWA relaunch still resumes
export const SESSION_KEY = 'k28.session.v1';
export interface Session { tableId: string; seat: Seat }
export function loadSession(storage?: StorageLike): Session | null;
export function saveSession(s: Session, storage?: StorageLike): void;
export function clearSession(storage?: StorageLike): void;
```

Reducer laws (each is a named test): **(L1) epoch fencing** — any `msg`/`conn` input with `epoch < state.epoch` is dropped unchanged; **(L2) snapshot replacement** — `state`/`events` messages replace `view`/`seats`/`legal` wholesale; **(L3) events→cues only** — events append to the bounded cue queue (drop-oldest at 20) and never patch `view`; **(L4) pending lifecycle** — `moveSent` sets `pending`; any `state`/`events` clears it; an `error` message clears it while **retaining `legal`** (the move didn't apply — the server sent no new snapshot); `reconnecting`/`open` conn transitions clear it (in-flight frames on a dead socket are gone); **(L5) turn anchor** — reset only when the turn "moment" changes (turn, phase, handNumber, or trick length differ), so resyncs don't restart the countdown; null at `match_complete`; **(L6) protocolSkew latch** — any frame with `v !== PROTOCOL_VERSION` latches `protocolSkew = true` forever (Task 11 gates the reload).

- [ ] **Step 1: Write the shared fixtures**

`packages/web/tests/fixtures/server-msgs.ts`:

```ts
import type { GameEvent, Move, SeatView } from '@kerala28/engine';
import type { SeatInfo, ServerMsg } from '../../src/protocol';

/** Canonical fixtures shared by tableStore/table-render/interactions/endgame
 *  tests. Defaults: seat 0 = "You", bidding just opened, dealer 3. */

export function mkSeats(overrides: Partial<SeatInfo>[] = []): SeatInfo[] {
  const handles = ['You', 'Bindu', 'Chandu', 'Devu'] as const;
  return ([0, 1, 2, 3] as const).map((seat) => ({
    seat,
    handle: handles[seat],
    occupied: true,
    connected: true,
    isBot: seat !== 0,
    botControlled: false,
    ...overrides.find((o) => o.seat === seat),
  }));
}

export function mkView(over: Partial<SeatView> = {}): SeatView {
  return {
    seat: 0,
    phase: 'bidding',
    turn: 0,
    dealer: 3,
    handNumber: 1,
    target: 1,
    scores: [0, 0],
    hand: ['JH', '9H', 'AS', '7C'],
    handCounts: [4, 4, 4, 4],
    highBid: null,
    trumpSet: false,
    trumpRevealed: false,
    trumpSuit: null,
    myTrumpCard: null,
    mustPlayTrump: false,
    trickLeader: 0,
    trick: [],
    trickCounts: [0, 0],
    capturedPoints: [0, 0],
    lastHandResult: null,
    winner: null,
    ...over,
  };
}

export const stateMsg = (view: SeatView, legal: Move[] = [], seats: SeatInfo[] = mkSeats()): ServerMsg => ({
  type: 'state',
  v: 1,
  view,
  seats,
  legal,
});

export const eventsMsg = (
  events: GameEvent[],
  view: SeatView,
  legal: Move[] = [],
  seats: SeatInfo[] = mkSeats(),
): ServerMsg => ({ type: 'events', v: 1, events, view, seats, legal });

/** A mid-hand playing view where seat 0 may play hearts (legal enumerates them). */
export function playingView(over: Partial<SeatView> = {}): SeatView {
  return mkView({
    phase: 'playing',
    turn: 0,
    highBid: { seat: 0, value: 16 },
    trumpSet: true,
    myTrumpCard: 'AS',
    hand: ['JH', '9H', '10H', '8H', '7C', '8C', 'QC'],
    handCounts: [7, 8, 8, 8],
    ...over,
  });
}

export const playingLegal: Move[] = [
  { type: 'PLAY', seat: 0, card: 'JH' },
  { type: 'PLAY', seat: 0, card: '9H' },
  { type: 'PLAY', seat: 0, card: '10H' },
  { type: 'PLAY', seat: 0, card: '8H' },
];
```

- [ ] **Step 2: Write the failing tests**

`packages/web/tests/tableStore.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { initialTableState, MAX_CUES, reduceTable, type TableInput, type TableUiState } from '../src/tableStore';
import { eventsMsg, mkSeats, mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

const msg = (m: ReturnType<typeof stateMsg>, epoch = 1, at = 1000): TableInput => ({ kind: 'msg', epoch, at, msg: m });
const conn = (status: 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed', epoch = 1, at = 1000): TableInput => ({
  kind: 'conn', epoch, at, status,
});

function boot(): TableUiState {
  let s = initialTableState;
  s = reduceTable(s, conn('connecting', 1, 0));
  s = reduceTable(s, conn('open', 1, 10));
  return s;
}

describe('L1 epoch fencing', () => {
  it('drops msg/conn inputs from a superseded epoch, unchanged by identity', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal), 1));
    const after = reduceTable(s, conn('connecting', 2, 2000)); // new socket attempt
    const zombieMsg = reduceTable(after, msg(stateMsg(mkView({ turn: 3 })), 1, 2001));
    expect(zombieMsg).toBe(after); // identity — nothing regressed
    const zombieConn = reduceTable(after, conn('open', 1, 2002));
    expect(zombieConn).toBe(after);
  });

  it('a higher-epoch msg raises the accepted epoch', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView()), 3));
    expect(s.epoch).toBe(3);
  });
});

describe('L2 wholesale snapshot replacement', () => {
  it('state replaces view, seats, and legal completely', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal)));
    const v2 = mkView({ turn: 2, highBid: { seat: 1, value: 15 } });
    s = reduceTable(s, msg(stateMsg(v2, [], mkSeats([{ seat: 2, connected: false }]))));
    expect(s.view).toEqual(v2);
    expect(s.legal).toEqual([]); // not our turn — replaced, not merged
    expect(s.seats![2]!.connected).toBe(false);
  });

  it('seats msg replaces seats ONLY', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal)));
    const before = s.view;
    s = reduceTable(s, msg({ type: 'seats', v: 1, seats: mkSeats([{ seat: 1, botControlled: true }]) }));
    expect(s.view).toBe(before);
    expect(s.legal).toEqual(playingLegal);
    expect(s.seats![1]!.botControlled).toBe(true);
  });

  it('matched frames are ignored on a table store', () => {
    const s = boot();
    const after = reduceTable(s, msg({ type: 'matched', v: 1, tableId: 'x', seat: 1 }));
    expect(after.view).toBeNull();
  });
});

describe('L3 events → cues only, bounded', () => {
  it('events append cues with monotonic ids and never patch view piecemeal', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'bid', seat: 0, value: 16 }, { type: 'passed', seat: 1 }], mkView({ turn: 2 }))));
    expect(s.cues.map((c) => c.event.type)).toEqual(['bid', 'passed']);
    expect(s.cues[0]!.id).toBeLessThan(s.cues[1]!.id);
    expect(s.view!.turn).toBe(2); // from the snapshot, not derived from events
  });

  it(`bounded at ${MAX_CUES}: oldest dropped`, () => {
    let s = boot();
    const events = Array.from({ length: 25 }, (_, i) => ({ type: 'passed', seat: (i % 4) as 0 | 1 | 2 | 3 }) as const);
    s = reduceTable(s, msg(eventsMsg([...events], mkView())));
    expect(s.cues).toHaveLength(MAX_CUES);
    // the first 5 were dropped: remaining ids are 6..25 relative to the batch
    expect(s.cues[0]!.id).toBe(6);
  });

  it('cueDone/toastExpired remove exactly by id', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'passed', seat: 1 }, { type: 'passed', seat: 2 }], mkView())));
    const firstId = s.cues[0]!.id;
    s = reduceTable(s, { kind: 'cueDone', id: firstId });
    expect(s.cues.map((c) => c.id)).not.toContain(firstId);
    expect(s.cues).toHaveLength(1);
  });
});

describe('L4 pending-move lifecycle', () => {
  const play = { type: 'PLAY', seat: 0, card: 'JH' } as const;

  it('moveSent sets pending; the next events snapshot clears it', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    expect(s.pending).toEqual(play);
    s = reduceTable(s, msg(eventsMsg([{ type: 'played', seat: 0, card: 'JH' }], playingView({ turn: 1 }))));
    expect(s.pending).toBeNull();
  });

  it('error clears pending but RETAINS legal (the move did not apply)', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    s = reduceTable(s, msg({ type: 'error', v: 1, code: 'must_follow_suit' }));
    expect(s.pending).toBeNull();
    expect(s.legal).toEqual(playingLegal); // still our turn, same options
    expect(s.toasts).toEqual([{ id: s.toasts[0]!.id, code: 'must_follow_suit' }]);
  });

  it('reconnecting and open transitions clear pending (in-flight frames are gone)', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    s = reduceTable(s, conn('reconnecting', 1, 5000));
    expect(s.pending).toBeNull();
    s = reduceTable(s, { kind: 'moveSent', move: play }); // hypothetical — cleared again on open
    s = reduceTable(s, conn('open', 2, 6000));
    expect(s.pending).toBeNull();
  });
});

describe('L5 turn anchor', () => {
  it('set on first snapshot, kept on an identical resync, reset on turn change', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal), 1, 1000));
    expect(s.turnAnchor).toEqual({ seat: 0, at: 1000 });
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal), 1, 9000)); // resync, same moment
    expect(s.turnAnchor).toEqual({ seat: 0, at: 1000 }); // countdown NOT restarted
    s = reduceTable(s, msg(stateMsg(playingView({ turn: 1 }), []), 1, 12_000));
    expect(s.turnAnchor).toEqual({ seat: 1, at: 12_000 });
  });

  it('resets when the same seat leads the next trick (trick length changed)', () => {
    let s = boot();
    const midTrick = playingView({ turn: 0, trick: [{ seat: 3, card: '7D', afterReveal: false }], trickLeader: 3 });
    s = reduceTable(s, msg(stateMsg(midTrick, playingLegal), 1, 1000));
    const wonAndLeads = playingView({ turn: 0, trick: [], trickLeader: 0, trickCounts: [1, 0] });
    s = reduceTable(s, msg(stateMsg(wonAndLeads, playingLegal), 1, 8000));
    expect(s.turnAnchor).toEqual({ seat: 0, at: 8000 });
  });

  it('null at match_complete', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView({ phase: 'match_complete', winner: 0 }))));
    expect(s.turnAnchor).toBeNull();
  });
});

describe('L6 protocol skew latch', () => {
  it('latches on v !== 1 and never unlatches', () => {
    let s = boot();
    s = reduceTable(s, msg({ type: 'pong', v: 2 }));
    expect(s.protocolSkew).toBe(true);
    s = reduceTable(s, msg(stateMsg(mkView())));
    expect(s.protocolSkew).toBe(true);
  });
});

describe('connection phases', () => {
  it('reconnecting stamps reconnectingSince once; open clears it', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView())));
    s = reduceTable(s, conn('reconnecting', 1, 5000));
    expect(s.conn).toBe('reconnecting');
    expect(s.reconnectingSince).toBe(5000);
    s = reduceTable(s, conn('connecting', 2, 5200)); // retry attempt — table stays rendered
    expect(s.conn).toBe('reconnecting');
    s = reduceTable(s, conn('reconnecting', 2, 6000));
    expect(s.reconnectingSince).toBe(5000); // first drop time kept for the 1.5 s pill delay
    s = reduceTable(s, conn('open', 2, 6500));
    expect(s.conn).toBe('open');
    expect(s.reconnectingSince).toBeNull();
  });

  it('replaced is terminal-visible', () => {
    let s = boot();
    s = reduceTable(s, conn('replaced', 1, 7000));
    expect(s.conn).toBe('replaced');
  });

  it('before any view exists, connecting renders as connecting', () => {
    let s = initialTableState;
    s = reduceTable(s, conn('connecting', 1, 0));
    expect(s.conn).toBe('connecting');
  });
});
```

`packages/web/tests/seats.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { posFor, seatAt } from '../src/seats';

describe('fixed portrait seating (self bottom, CCW: next seat left)', () => {
  it('all four rotations', () => {
    for (const self of [0, 1, 2, 3] as const) {
      expect(posFor(self, self)).toBe('bottom');
      expect(posFor(self, ((self + 1) % 4) as 0 | 1 | 2 | 3)).toBe('left');
      expect(posFor(self, ((self + 2) % 4) as 0 | 1 | 2 | 3)).toBe('top');   // partner
      expect(posFor(self, ((self + 3) % 4) as 0 | 1 | 2 | 3)).toBe('right');
    }
  });

  it('seatAt inverts posFor', () => {
    for (const self of [0, 1, 2, 3] as const) {
      for (const other of [0, 1, 2, 3] as const) {
        expect(seatAt(self, posFor(self, other))).toBe(other);
      }
    }
  });
});
```

`packages/web/tests/timer.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { secondsLeft, timerFraction, TURN_MS } from '../src/timer';

describe('cosmetic turn timer', () => {
  it('fraction runs 1 → 0 and clamps', () => {
    expect(timerFraction(1000, 1000)).toBe(1);
    expect(timerFraction(1000, 1000 + TURN_MS / 2)).toBeCloseTo(0.5);
    expect(timerFraction(1000, 1000 + TURN_MS)).toBe(0);
    expect(timerFraction(1000, 1000 + TURN_MS * 2)).toBe(0); // server already auto-played
    expect(timerFraction(1000, 500)).toBe(1); // clock skew — clamp high
  });

  it('secondsLeft ceils and floors at 0', () => {
    expect(secondsLeft(0, 0)).toBe(45);
    expect(secondsLeft(0, 44_100)).toBe(1);
    expect(secondsLeft(0, 45_000)).toBe(0);
    expect(secondsLeft(0, 99_000)).toBe(0);
  });
});
```

`packages/web/tests/session.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { clearSession, loadSession, saveSession, SESSION_KEY } from '../src/session';
import type { StorageLike } from '../src/auth';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

describe('session persistence (k28.session.v1)', () => {
  it('round-trips {tableId, seat}', () => {
    const st = memStorage();
    saveSession({ tableId: 'KJ8M2P', seat: 2 }, st);
    expect(loadSession(st)).toEqual({ tableId: 'KJ8M2P', seat: 2 });
    clearSession(st);
    expect(loadSession(st)).toBeNull();
  });

  it('rejects and clears corrupt or out-of-range records', () => {
    const st = memStorage();
    st.setItem(SESSION_KEY, '{broken');
    expect(loadSession(st)).toBeNull();
    expect(st.getItem(SESSION_KEY)).toBeNull(); // self-healed
    st.setItem(SESSION_KEY, JSON.stringify({ tableId: 'X', seat: 7 }));
    expect(loadSession(st)).toBeNull();
    st.setItem(SESSION_KEY, JSON.stringify({ tableId: '', seat: 0 }));
    expect(loadSession(st)).toBeNull();
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — the four new `src/` modules don't exist.

- [ ] **Step 4: Implement**

`packages/web/src/store.ts`:

```ts
import { useEffect, useState } from 'preact/hooks';

/** ~25-line observable store. No library: subscribers get the new value after
 *  every set; useStore re-renders a component on change. */

export interface Store<T> {
  get(): T;
  set(next: T): void;
  update(fn: (cur: T) => T): void;
  subscribe(fn: (v: T) => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const subs = new Set<(v: T) => void>();
  const get = (): T => value;
  const set = (next: T): void => {
    if (Object.is(next, value)) return;
    value = next;
    for (const fn of [...subs]) fn(value);
  };
  const update = (fn: (cur: T) => T): void => set(fn(value));
  const subscribe = (fn: (v: T) => void): (() => void) => {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  };
  return { get, set, update, subscribe };
}

export function useStore<T>(store: Store<T>): T {
  const [v, setV] = useState(store.get());
  useEffect(() => {
    setV(store.get()); // catch changes between render and effect
    return store.subscribe(setV);
  }, [store]);
  return v;
}
```

`packages/web/src/seats.ts`:

```ts
import type { Seat } from '@kerala28/engine';

/** Fixed portrait seating (spec §3, not configurable): self bottom, partner
 *  (s+2)%4 top, next seat (s+1)%4 left, (s+3)%4 right — turn order is
 *  counter-clockwise (engine nextSeat). */

export type TablePos = 'bottom' | 'left' | 'top' | 'right';

const POS: readonly TablePos[] = ['bottom', 'left', 'top', 'right'];

export function posFor(self: Seat, other: Seat): TablePos {
  return POS[(other - self + 4) % 4]!;
}

export function seatAt(self: Seat, pos: TablePos): Seat {
  return ((self + POS.indexOf(pos)) % 4) as Seat;
}
```

`packages/web/src/timer.ts`:

```ts
/** Cosmetic countdown from the reducer's turn anchor. The SERVER enforces the
 *  45 s timeout (auto-plays a bot move) — this display may drift; it never
 *  gates input. */

export const TURN_MS = 45_000;

export function timerFraction(anchorAt: number, now: number, turnMs = TURN_MS): number {
  return Math.min(1, Math.max(0, 1 - (now - anchorAt) / turnMs));
}

export function secondsLeft(anchorAt: number, now: number, turnMs = TURN_MS): number {
  return Math.max(0, Math.ceil((turnMs - (now - anchorAt)) / 1000));
}
```

`packages/web/src/session.ts`:

```ts
import type { Seat } from '@kerala28/engine';
import type { StorageLike } from './auth';

/** G2: persist the live seat so reload / app-kill / join-by-link can reclaim
 *  it ("reclaim your seat at any time"). localStorage, NOT sessionStorage —
 *  a killed PWA relaunch must still find it. */

export const SESSION_KEY = 'k28.session.v1';

export interface Session {
  tableId: string;
  seat: Seat;
}

const isSeat = (x: unknown): x is Seat => x === 0 || x === 1 || x === 2 || x === 3;

export function loadSession(storage: StorageLike = localStorage): Session | null {
  const raw = storage.getItem(SESSION_KEY);
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as Partial<Session>;
    if (typeof p.tableId === 'string' && p.tableId.length > 0 && isSeat(p.seat)) {
      return { tableId: p.tableId, seat: p.seat };
    }
  } catch {
    // corrupt — clear below
  }
  storage.removeItem(SESSION_KEY);
  return null;
}

export function saveSession(s: Session, storage: StorageLike = localStorage): void {
  storage.setItem(SESSION_KEY, JSON.stringify(s));
}

export function clearSession(storage: StorageLike = localStorage): void {
  storage.removeItem(SESSION_KEY);
}
```

`packages/web/src/tableStore.ts`:

```ts
import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';
import { PROTOCOL_VERSION, type SeatInfo, type ServerMsg } from './protocol';

/** The correctness core: one pure reducer. Laws L1–L6 (see tests) keep every
 *  realtime failure mode — zombie sockets, missed frames, rejected moves,
 *  version skew — from corrupting what the player sees. The server snapshot
 *  is the ONLY source of game truth; events feed the cue queue and nothing
 *  else. */

export const MAX_CUES = 20;
export const RECONNECT_PILL_DELAY_MS = 1_500;

export interface Cue {
  id: number;
  event: GameEvent;
}

export interface ToastItem {
  id: number;
  code: string;
}

export type ConnPhase = 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed';

export interface TableUiState {
  epoch: number;
  conn: ConnPhase;
  reconnectingSince: number | null;
  view: SeatView | null;
  seats: SeatInfo[] | null;
  legal: Move[];
  pending: Move | null;
  cues: Cue[];
  toasts: ToastItem[];
  turnAnchor: { seat: Seat; at: number } | null;
  protocolSkew: boolean;
  nextId: number;
}

export const initialTableState: TableUiState = {
  epoch: 0,
  conn: 'connecting',
  reconnectingSince: null,
  view: null,
  seats: null,
  legal: [],
  pending: null,
  cues: [],
  toasts: [],
  turnAnchor: null,
  protocolSkew: false,
  nextId: 1,
};

export type TableInput =
  | { kind: 'msg'; epoch: number; at: number; msg: ServerMsg }
  | { kind: 'conn'; epoch: number; at: number; status: 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' }
  | { kind: 'moveSent'; move: Move }
  | { kind: 'cueDone'; id: number }
  | { kind: 'toastExpired'; id: number };

export function reduceTable(s: TableUiState, input: TableInput): TableUiState {
  switch (input.kind) {
    case 'conn': {
      if (input.epoch < s.epoch) return s; // L1: stale socket
      const epoch = Math.max(s.epoch, input.epoch);
      switch (input.status) {
        case 'open':
          // L4: anything in flight on the previous socket is gone; the welcome
          // snapshot that follows this status is the truth.
          return { ...s, epoch, conn: 'open', reconnectingSince: null, pending: null };
        case 'reconnecting':
          return {
            ...s,
            epoch,
            conn: 'reconnecting',
            pending: null,
            reconnectingSince: s.conn === 'reconnecting' ? s.reconnectingSince : input.at,
          };
        case 'connecting':
          // Retry attempts keep the table rendered (G3); only a first-ever
          // connect shows the joining state.
          return { ...s, epoch, conn: s.view === null && s.conn !== 'reconnecting' ? 'connecting' : s.conn };
        case 'replaced':
          return { ...s, epoch, conn: 'replaced', reconnectingSince: null, pending: null };
        case 'closed':
          return { ...s, epoch, conn: 'closed' };
      }
      return s; // unreachable — exhaustive above
    }
    case 'msg': {
      if (input.epoch < s.epoch) return s; // L1
      const base = input.epoch > s.epoch ? { ...s, epoch: input.epoch } : s;
      return applyMsg(base, input.msg, input.at);
    }
    case 'moveSent':
      return { ...s, pending: input.move };
    case 'cueDone':
      return { ...s, cues: s.cues.filter((c) => c.id !== input.id) };
    case 'toastExpired':
      return { ...s, toasts: s.toasts.filter((t) => t.id !== input.id) };
  }
}

function applyMsg(s: TableUiState, msg: ServerMsg, at: number): TableUiState {
  const protocolSkew = msg.v !== PROTOCOL_VERSION ? true : s.protocolSkew; // L6: latch
  switch (msg.type) {
    case 'state':
      return {
        ...s,
        protocolSkew,
        view: msg.view,
        seats: msg.seats,
        legal: msg.legal, // L2: replaced wholesale
        pending: null, // L4
        turnAnchor: nextAnchor(s, msg.view, at),
      };
    case 'events': {
      let nextId = s.nextId;
      const added: Cue[] = msg.events.map((event) => ({ id: nextId++, event }));
      const cues = [...s.cues, ...added].slice(-MAX_CUES); // L3: bounded, drop-oldest
      return {
        ...s,
        protocolSkew,
        view: msg.view,
        seats: msg.seats,
        legal: msg.legal,
        pending: null,
        cues,
        nextId,
        turnAnchor: nextAnchor(s, msg.view, at),
      };
    }
    case 'seats':
      return { ...s, protocolSkew, seats: msg.seats };
    case 'error':
      // L4: the move did NOT apply — no new snapshot came, so `legal` is
      // still accurate. Free the hand and toast the code.
      return {
        ...s,
        protocolSkew,
        pending: null,
        toasts: [...s.toasts, { id: s.nextId, code: msg.code }],
        nextId: s.nextId + 1,
      };
    case 'pong':
      return protocolSkew === s.protocolSkew ? s : { ...s, protocolSkew };
    case 'matched':
      return s; // queue-only frame; ignore on a table socket
  }
}

/** L5: reset the anchor only when the turn "moment" changes. A resync of the
 *  same moment keeps the anchor so reconnects don't restart the countdown. */
function nextAnchor(s: TableUiState, view: SeatView, at: number): { seat: Seat; at: number } | null {
  if (view.phase === 'match_complete') return null;
  const sameMoment =
    s.turnAnchor !== null &&
    s.view !== null &&
    s.view.turn === view.turn &&
    s.view.phase === view.phase &&
    s.view.handNumber === view.handNumber &&
    s.view.trick.length === view.trick.length;
  return sameMoment ? s.turnAnchor : { seat: view.turn, at };
}
```

Note the `return s;` after the inner `conn` switch: TypeScript's control-flow analysis already proves the inner switch exhaustive, but the line keeps the outer switch's return-type narrowing happy without a non-null assertion. If your tsc version flags it unreachable, delete it.

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing (largest matrix in the package).
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/store.ts packages/web/src/tableStore.ts packages/web/src/seats.ts packages/web/src/timer.ts packages/web/src/session.ts packages/web/tests/tableStore.test.ts packages/web/tests/seats.test.ts packages/web/tests/timer.test.ts packages/web/tests/session.test.ts packages/web/tests/fixtures/server-msgs.ts
git commit -m "feat(web): table reducer, seat math, timer, session persistence"
```

---
### Task 7: Router + Home/Join/Queue screens + queue store (2-tap flow)

**Files:**
- Create: `packages/web/src/router.ts`, `packages/web/src/queueStore.ts`
- Create: `packages/web/src/screens/Home.tsx`, `packages/web/src/screens/JoinCode.tsx`, `packages/web/src/screens/Queue.tsx`
- Create (interim stubs, replaced by Tasks 8/10/12): `packages/web/src/screens/Table.tsx`, `packages/web/src/screens/Profile.tsx`, `packages/web/src/screens/HowToPlay.tsx`
- Modify: `packages/web/src/app.tsx` (full replacement — routed app)
- Test: `packages/web/tests/router.test.ts`, `packages/web/tests/home.test.tsx`, `packages/web/tests/queue.test.tsx`

**Interfaces:**
- Consumes: `Api`/`apiErrorCopy` (Task 4), `TokenProvider`/`createTokenProvider` (Task 3), `GameSocket`/`createGameSocket`/`SocketDeps` (Task 5), `Store`/`createStore`/`useStore` (Task 6), `Session`/`loadSession`/`saveSession` (Task 6), `CONFIG`/`wsUrl` (Task 1), `FORMATS` (Task 2).
- Produces (Tasks 8–12 use these verbatim):

```ts
// src/router.ts
export type Route =
  | { name: 'home' }
  | { name: 'table'; code: string }
  | { name: 'queue'; format: 3 | 6 }
  | { name: 'profile' }
  | { name: 'how' };
export function parseHash(hash: string): Route;
export function routeHash(r: Route): string;
export interface WindowLike { location: { hash: string }; addEventListener(type: 'hashchange', fn: () => void): void }
export function createRouter(win?: WindowLike): { route: Store<Route>; navigate(r: Route): void };

// src/queueStore.ts
export type QueueUiState =
  | { kind: 'connecting' }
  | { kind: 'waiting'; since: number }
  | { kind: 'matched'; tableId: string; seat: Seat }
  | { kind: 'failed'; reason: 'requeued' | 'closed' };
export const initialQueueState: QueueUiState;
export type QueueInput = { kind: 'msg'; msg: ServerMsg } | { kind: 'status'; status: SocketStatus; at: number };
export function reduceQueue(s: QueueUiState, input: QueueInput): QueueUiState;

// screen prop contracts (stubs already declare them; later tasks keep them)
// Home:    { api: Api; navigate(r: Route): void; session: Session | null; saveSession(s: Session): void }
// Queue:   { format: 3 | 6; createSocket(format: 3 | 6): GameSocket; navigate(r: Route): void; saveSession(s: Session): void; now?: () => number }
// Table:   { code: string; api: Api; tokens: TokenProvider; createSocket(code: string): GameSocket; navigate(r: Route): void }
// Profile: { api: Api; tokens: TokenProvider; navigate(r: Route): void }
// HowToPlay: { navigate(r: Route): void }
```

Flow requirements bound here: **Play Now = 2 taps** (Home → "Play now" creates a format-1 table, fills bots, navigates — cards are dealing on arrival, G4/G8); **join-by-link** — `#/t/:code` is the shareable invite URL (deep-link boot happens in the Table controller, Task 8); queue `matched` → persist session + navigate to the table (the player is pre-seated — no `/join`); non-matched queue close → friendly copy + Requeue.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/router.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { createRouter, parseHash, routeHash, type Route, type WindowLike } from '../src/router';

describe('parseHash', () => {
  it.each([
    ['', { name: 'home' }],
    ['#/', { name: 'home' }],
    ['#/t/KJ8M2P', { name: 'table', code: 'KJ8M2P' }],
    ['#/t/3f2a-uuid', { name: 'table', code: '3f2a-uuid' }],
    ['#/queue/3', { name: 'queue', format: 3 }],
    ['#/queue/6', { name: 'queue', format: 6 }],
    ['#/profile', { name: 'profile' }],
    ['#/how', { name: 'how' }],
    ['#/queue/9', { name: 'home' }],   // invalid format → home
    ['#/t/', { name: 'home' }],        // missing code → home
    ['#/junk/x', { name: 'home' }],
  ] as [string, Route][])('%s → %o', (hash, route) => {
    expect(parseHash(hash)).toEqual(route);
  });

  it('routeHash round-trips every route', () => {
    const routes: Route[] = [
      { name: 'home' },
      { name: 'table', code: 'AB12CD' },
      { name: 'queue', format: 3 },
      { name: 'queue', format: 6 },
      { name: 'profile' },
      { name: 'how' },
    ];
    for (const r of routes) expect(parseHash(routeHash(r))).toEqual(r);
  });
});

describe('createRouter', () => {
  function fakeWindow(hash = ''): WindowLike & { fire(): void } {
    let handler = (): void => undefined;
    return {
      location: { hash },
      addEventListener: (_t, fn) => {
        handler = fn;
      },
      fire() {
        handler();
      },
    };
  }

  it('starts from the current hash and follows hashchange', () => {
    const win = fakeWindow('#/profile');
    const { route } = createRouter(win);
    expect(route.get()).toEqual({ name: 'profile' });
    win.location.hash = '#/t/ABCDEF';
    win.fire();
    expect(route.get()).toEqual({ name: 'table', code: 'ABCDEF' });
  });

  it('navigate writes the hash and updates the store synchronously', () => {
    const win = fakeWindow('');
    const { route, navigate } = createRouter(win);
    navigate({ name: 'queue', format: 3 });
    expect(win.location.hash).toBe('#/queue/3');
    expect(route.get()).toEqual({ name: 'queue', format: 3 });
  });
});
```

`packages/web/tests/queue.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { GameSocket } from '../src/socket';
import { initialQueueState, reduceQueue } from '../src/queueStore';
import { Queue } from '../src/screens/Queue';

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

describe('reduceQueue (pure)', () => {
  it('open → waiting; matched msg → matched (terminal, nothing regresses it)', () => {
    let s = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 100 });
    expect(s).toEqual({ kind: 'waiting', since: 100 });
    s = reduceQueue(s, { kind: 'msg', msg: { type: 'matched', v: 1, tableId: 'uuid-t', seat: 2 } });
    expect(s).toEqual({ kind: 'matched', tableId: 'uuid-t', seat: 2 });
    // the server closes 1000 "matched" right after — must not regress
    s = reduceQueue(s, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'matched' }, at: 200 });
    expect(s.kind).toBe('matched');
  });

  it('4001 requeued → failed(requeued); replaced-style close → failed(closed); deliberate close ignored', () => {
    const waiting = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 0 });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'requeued' }, at: 1 }))
      .toEqual({ kind: 'failed', reason: 'requeued' });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'replaced' }, at: 1 }))
      .toEqual({ kind: 'failed', reason: 'closed' });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'closed' }, at: 1 }))
      .toBe(waiting); // our own unmount teardown
  });

  it('reconnecting keeps waiting (GameSocket auto-requeues; the anchor resets server-side)', () => {
    const waiting = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 0 });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'reconnecting', epoch: 1, attempt: 1 }, at: 1 }))
      .toBe(waiting);
  });
});

describe('Queue screen', () => {
  it('connects on mount, saves session + navigates on matched', async () => {
    const sock = fakeSock();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(
      <Queue format={3} createSocket={() => sock} navigate={navigate} saveSession={saveSession} now={() => 42} />,
    );
    expect(sock.connect).toHaveBeenCalledTimes(1);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!({ type: 'matched', v: 1, tableId: 'uuid-t', seat: 2 }, 1);
    });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'uuid-t' }));
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'uuid-t', seat: 2 });
  });

  it('requeued elsewhere → copy + Requeue button opens a fresh socket', async () => {
    const socks = [fakeSock(), fakeSock()];
    let i = 0;
    const createSocket = (): GameSocket => socks[i++]!;
    render(<Queue format={6} createSocket={createSocket} navigate={vi.fn()} saveSession={vi.fn()} />);
    act(() => {
      socks[0]!.onStatus!({ kind: 'terminal', epoch: 1, reason: 'requeued' });
    });
    const btn = await screen.findByTestId('requeue');
    expect(screen.getByText(/somewhere else/i)).toBeTruthy();
    act(() => {
      btn.click();
    });
    await waitFor(() => expect(socks[1]!.connect).toHaveBeenCalled());
  });

  it('unmount closes the socket', () => {
    const sock = fakeSock();
    const { unmount } = render(
      <Queue format={3} createSocket={() => sock} navigate={vi.fn()} saveSession={vi.fn()} />,
    );
    unmount();
    expect(sock.close).toHaveBeenCalled();
  });
});
```

`packages/web/tests/home.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import { Home } from '../src/screens/Home';

function stubApi(overrides: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEW111', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'JOIN22', seat: 1 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
    ...overrides,
  };
}

describe('Play Now — 2-tap flow (G4)', () => {
  it('creates a format-1 table, fills bots, saves session, navigates', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(<Home api={api} navigate={navigate} session={null} saveSession={saveSession} />);
    act(() => {
      screen.getByText('Play now').click();
    });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEW111' }));
    expect(api.createTable).toHaveBeenCalledWith(1);
    expect(api.fillBots).toHaveBeenCalledWith('NEW111');
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'NEW111', seat: 0 });
  });

  it('surfaces creation failures as friendly copy', async () => {
    const api = stubApi({ createTable: vi.fn(async () => ({ ok: false as const, error: 'rate_limited' as const })) });
    render(<Home api={api} navigate={vi.fn()} session={null} saveSession={vi.fn()} />);
    act(() => {
      screen.getByText('Play now').click();
    });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Slow down a moment and try again.');
  });
});

describe('Play with friends', () => {
  it('shows the three formats and creates a table with the chosen one', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    render(<Home api={api} navigate={navigate} session={null} saveSession={vi.fn()} />);
    act(() => {
      screen.getByText('Play with friends').click();
    });
    act(() => {
      screen.getByText(/Short match/).click();
    });
    await waitFor(() => expect(api.createTable).toHaveBeenCalledWith(3));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEW111' }));
  });
});

describe('Join code', () => {
  it('joins (uppercased), saves session, navigates', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(<Home api={api} navigate={navigate} session={null} saveSession={saveSession} />);
    const input = screen.getByLabelText('Join with a code') as HTMLInputElement;
    act(() => {
      input.value = 'kj8m2p';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      screen.getByText('Join').click();
    });
    await waitFor(() => expect(api.joinTable).toHaveBeenCalledWith('KJ8M2P'));
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'JOIN22', seat: 1 });
    expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'JOIN22' });
  });

  it('maps join errors to friendly copy', async () => {
    const api = stubApi({ joinTable: vi.fn(async () => ({ ok: false as const, error: 'no_such_table' as const })) });
    render(<Home api={api} navigate={vi.fn()} session={null} saveSession={vi.fn()} />);
    const input = screen.getByLabelText('Join with a code') as HTMLInputElement;
    act(() => {
      input.value = 'XXXXXX';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      screen.getByText('Join').click();
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/No table with that code/);
  });
});

describe('rejoin banner (G2) + navigation entries', () => {
  it('shows "Return to your game" when a session exists and navigates to it', () => {
    const navigate = vi.fn();
    render(
      <Home api={stubApi()} navigate={navigate} session={{ tableId: 'LIVE01', seat: 2 }} saveSession={vi.fn()} />,
    );
    const banner = screen.getByTestId('rejoin-banner');
    expect(banner.textContent).toContain('LIVE01');
    act(() => {
      banner.click();
    });
    expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'LIVE01' });
  });

  it('hides the banner without a session; ranked/how/profile entries navigate', () => {
    const navigate = vi.fn();
    render(<Home api={stubApi()} navigate={navigate} session={null} saveSession={vi.fn()} />);
    expect(screen.queryByTestId('rejoin-banner')).toBeNull();
    act(() => screen.getByText('Short match queue').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'queue', format: 3 });
    act(() => screen.getByText('How to play').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'how' });
    act(() => screen.getByText('Profile').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'profile' });
  });

  it('reserves the ad-headroom zone (spec §9) without rendering ad content', () => {
    const { container } = render(<Home api={stubApi()} navigate={vi.fn()} session={null} saveSession={vi.fn()} />);
    expect(container.querySelector('.ad-headroom')).not.toBeNull();
    expect(container.querySelector('.ad-headroom')!.textContent).toBe('');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — `../src/router`, `../src/queueStore`, `../src/screens/*` not found.

- [ ] **Step 3: Implement router and queue store**

`packages/web/src/router.ts`:

```ts
import { createStore, type Store } from './store';

/** Hash router. #/t/:code doubles as the shareable invite link (G6). */

export type Route =
  | { name: 'home' }
  | { name: 'table'; code: string }
  | { name: 'queue'; format: 3 | 6 }
  | { name: 'profile' }
  | { name: 'how' };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#/, '').split('/').filter((p) => p.length > 0);
  const head = parts[0];
  const second = parts[1];
  if (head === 't' && typeof second === 'string' && second.length > 0) return { name: 'table', code: second };
  if (head === 'queue' && (second === '3' || second === '6')) return { name: 'queue', format: Number(second) as 3 | 6 };
  if (head === 'profile') return { name: 'profile' };
  if (head === 'how') return { name: 'how' };
  return { name: 'home' };
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'home':
      return '#/';
    case 'table':
      return `#/t/${r.code}`;
    case 'queue':
      return `#/queue/${r.format}`;
    case 'profile':
      return '#/profile';
    case 'how':
      return '#/how';
  }
}

export interface WindowLike {
  location: { hash: string };
  addEventListener(type: 'hashchange', fn: () => void): void;
}

export function createRouter(win: WindowLike = window): { route: Store<Route>; navigate(r: Route): void } {
  const route = createStore<Route>(parseHash(win.location.hash));
  win.addEventListener('hashchange', () => route.set(parseHash(win.location.hash)));
  return {
    route,
    navigate(r: Route) {
      win.location.hash = routeHash(r);
      route.set(r); // hashchange fires async; update synchronously for the UI
    },
  };
}
```

`packages/web/src/queueStore.ts`:

```ts
import type { Seat } from '@kerala28/engine';
import type { ServerMsg } from './protocol';
import type { SocketStatus } from './socket';

/** Pure reducer for the queue screen. 'matched' is terminal — the server
 *  closes the socket 1000 "matched" immediately after the frame, and that
 *  close must not regress the state. */

export type QueueUiState =
  | { kind: 'connecting' }
  | { kind: 'waiting'; since: number }
  | { kind: 'matched'; tableId: string; seat: Seat }
  | { kind: 'failed'; reason: 'requeued' | 'closed' };

export const initialQueueState: QueueUiState = { kind: 'connecting' };

export type QueueInput =
  | { kind: 'msg'; msg: ServerMsg }
  | { kind: 'status'; status: SocketStatus; at: number };

export function reduceQueue(s: QueueUiState, input: QueueInput): QueueUiState {
  if (s.kind === 'matched') return s;
  if (input.kind === 'msg') {
    return input.msg.type === 'matched' ? { kind: 'matched', tableId: input.msg.tableId, seat: input.msg.seat } : s;
  }
  const st = input.status;
  if (st.kind === 'open') return s.kind === 'waiting' ? s : { kind: 'waiting', since: input.at };
  if (st.kind === 'terminal') {
    if (st.reason === 'matched') return s; // the msg variant already handled it
    if (st.reason === 'closed') return s; // our own deliberate teardown
    if (st.reason === 'requeued') return { kind: 'failed', reason: 'requeued' };
    return { kind: 'failed', reason: 'closed' };
  }
  return s; // connecting/reconnecting keep the current display
}
```

- [ ] **Step 4: Implement the screens**

`packages/web/src/screens/JoinCode.tsx`:

```tsx
import { useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { Session } from '../session';

export interface JoinCodeProps {
  api: Api;
  onJoined(s: Session): void;
}

export function JoinCode({ api, onJoined }: JoinCodeProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  const join = async (): Promise<void> => {
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length === 0) return;
    setBusy(true);
    setError(null);
    const r = await api.joinTable(trimmed);
    setBusy(false);
    if (r.ok) onJoined({ tableId: r.value.tableId, seat: r.value.seat });
    else setError(r.error);
  };

  return (
    <section class="home-section join-code">
      <label for="join-code-input">Join with a code</label>
      <input
        id="join-code-input"
        value={code}
        maxLength={64}
        autocapitalize="characters"
        onInput={(e) => setCode((e.target as HTMLInputElement).value)}
      />
      <button class="btn" disabled={busy || code.trim().length === 0} onClick={() => void join()}>
        Join
      </button>
      {error !== null && (
        <p class="error" role="alert">
          {apiErrorCopy(error)}
        </p>
      )}
    </section>
  );
}
```

`packages/web/src/screens/Home.tsx`:

```tsx
import { useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import { FORMATS, type Format } from '../format';
import type { Route } from '../router';
import type { Session } from '../session';
import { JoinCode } from './JoinCode';

export interface HomeProps {
  api: Api;
  navigate(r: Route): void;
  session: Session | null;
  saveSession(s: Session): void;
}

/** Merged landing + lobby (G8): logo, Play Now (primary, G4), Play with
 *  friends, Join code, Ranked, How to play, profile chip, rejoin banner (G2),
 *  reserved ad-headroom zone (spec §9 — layout only, no ad code in v1). */
export function Home({ api, navigate, session, saveSession }: HomeProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [showFormats, setShowFormats] = useState(false);

  const createAndGo = async (format: Format, fillBots: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    const created = await api.createTable(format);
    if (!created.ok) {
      setError(created.error);
      setBusy(false);
      return;
    }
    saveSession({ tableId: created.value.tableId, seat: created.value.seat });
    if (fillBots) {
      const filled = await api.fillBots(created.value.tableId);
      if (!filled.ok) {
        setError(filled.error);
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    navigate({ name: 'table', code: created.value.tableId });
  };

  return (
    <main class="screen home">
      <header class="home-header">
        <h1 class="brand">Kerala28</h1>
        <button class="profile-chip" onClick={() => navigate({ name: 'profile' })}>
          Profile
        </button>
      </header>

      {session !== null && (
        <button
          class="banner rejoin"
          data-testid="rejoin-banner"
          onClick={() => navigate({ name: 'table', code: session.tableId })}
        >
          Return to your game — table {session.tableId}
        </button>
      )}

      <button class="btn primary big" disabled={busy} onClick={() => void createAndGo(1, true)}>
        {busy ? 'Dealing…' : 'Play now'}
      </button>
      <p class="muted">One hand vs bots — no signup, about 5 minutes.</p>

      <section class="home-section">
        <button class="btn" onClick={() => setShowFormats((v) => !v)}>
          Play with friends
        </button>
        {showFormats &&
          FORMATS.map((f) => (
            <button key={f.format} class="btn" disabled={busy} onClick={() => void createAndGo(f.format, false)}>
              {f.label} — {f.blurb}
            </button>
          ))}
      </section>

      <JoinCode
        api={api}
        onJoined={(s) => {
          saveSession(s);
          navigate({ name: 'table', code: s.tableId });
        }}
      />

      <section class="home-section">
        <h2>Ranked</h2>
        <button class="btn" onClick={() => navigate({ name: 'queue', format: 3 })}>
          Short match queue
        </button>
        <button class="btn" onClick={() => navigate({ name: 'queue', format: 6 })}>
          Full match queue
        </button>
      </section>

      <button class="btn ghost" onClick={() => navigate({ name: 'how' })}>
        How to play
      </button>

      {error !== null && (
        <p class="error" role="alert">
          {apiErrorCopy(error)}
        </p>
      )}

      <div class="ad-headroom" aria-hidden="true" />
    </main>
  );
}
```

`packages/web/src/screens/Queue.tsx`:

```tsx
import { useEffect, useRef, useState } from 'preact/hooks';
import type { GameSocket } from '../socket';
import type { Route } from '../router';
import type { Session } from '../session';
import { initialQueueState, reduceQueue, type QueueInput, type QueueUiState } from '../queueStore';
import { formatLabel } from '../format';

export interface QueueProps {
  format: 3 | 6;
  createSocket(format: 3 | 6): GameSocket;
  navigate(r: Route): void;
  saveSession(s: Session): void;
  now?: () => number;
}

export function Queue({ format, createSocket, navigate, saveSession, now = Date.now }: QueueProps) {
  const [attempt, setAttempt] = useState(0); // bumping re-runs the socket effect (Requeue)
  const [state, setState] = useState<QueueUiState>(initialQueueState);
  const [, tick] = useState(0);
  const sockRef = useRef<GameSocket | null>(null);

  useEffect(() => {
    setState(initialQueueState);
    let st: QueueUiState = initialQueueState;
    const dispatch = (input: QueueInput): void => {
      st = reduceQueue(st, input);
      setState(st);
    };
    const sock = createSocket(format);
    sockRef.current = sock;
    sock.onMessage = (msg) => dispatch({ kind: 'msg', msg });
    sock.onStatus = (status) => dispatch({ kind: 'status', status, at: now() });
    sock.connect();
    return () => {
      sockRef.current = null;
      sock.close();
    };
  }, [format, attempt]);

  useEffect(() => {
    if (state.kind === 'matched') {
      saveSession({ tableId: state.tableId, seat: state.seat });
      navigate({ name: 'table', code: state.tableId });
    }
  }, [state]);

  useEffect(() => {
    if (state.kind !== 'waiting') return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [state.kind]);

  const waited = state.kind === 'waiting' ? Math.max(0, Math.round((now() - state.since) / 1000)) : 0;

  return (
    <main class="screen">
      <h1>Ranked — {formatLabel(format)}</h1>
      {(state.kind === 'connecting' || state.kind === 'waiting') && (
        <>
          <p role="status">Finding players near your rating…</p>
          {state.kind === 'waiting' && <p class="muted">{waited}s — the search widens the longer you wait.</p>}
        </>
      )}
      {state.kind === 'matched' && <p role="status">Match found — joining your table…</p>}
      {state.kind === 'failed' && (
        <>
          <p class="error" role="alert">
            {state.reason === 'requeued'
              ? 'You joined the queue somewhere else — only the newest spot counts.'
              : 'The queue connection ended.'}
          </p>
          <button class="btn primary" data-testid="requeue" onClick={() => setAttempt((n) => n + 1)}>
            Requeue
          </button>
        </>
      )}
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        Cancel
      </button>
    </main>
  );
}
```

- [ ] **Step 5: Create the interim screen stubs and wire the routed app**

`packages/web/src/screens/Table.tsx` (interim — Task 8 replaces this file entirely; the props contract is already final):

```tsx
import type { Api } from '../api';
import type { TokenProvider } from '../auth';
import type { Route } from '../router';
import type { GameSocket } from '../socket';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
}

export function Table({ code, navigate }: TableProps) {
  return (
    <main class="screen">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Leave
      </button>
      <h1>Table {code}</h1>
      <p role="status">Connecting…</p>
    </main>
  );
}
```

`packages/web/src/screens/Profile.tsx` (interim — Task 10 replaces this file entirely):

```tsx
import type { Api } from '../api';
import type { TokenProvider } from '../auth';
import type { Route } from '../router';

export interface ProfileProps {
  api: Api;
  tokens: TokenProvider;
  navigate(r: Route): void;
}

export function Profile({ navigate }: ProfileProps) {
  return (
    <main class="screen profile">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
      <h1>Profile</h1>
    </main>
  );
}
```

`packages/web/src/screens/HowToPlay.tsx` (interim — Task 12 replaces this file entirely):

```tsx
import type { Route } from '../router';

export interface HowToPlayProps {
  navigate(r: Route): void;
}

export function HowToPlay({ navigate }: HowToPlayProps) {
  return (
    <main class="screen how-screen">
      <h1>How to play</h1>
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
    </main>
  );
}
```

`packages/web/src/app.tsx` (full replacement):

```tsx
import { createApi } from './api';
import { createTokenProvider } from './auth';
import { CONFIG, wsUrl } from './config';
import { createRouter } from './router';
import { loadSession, saveSession } from './session';
import { createGameSocket, type GameSocket, type SocketDeps, type WebSocketLike } from './socket';
import { useStore } from './store';
import { Home } from './screens/Home';
import { HowToPlay } from './screens/HowToPlay';
import { Profile } from './screens/Profile';
import { Queue } from './screens/Queue';
import { Table } from './screens/Table';

const tokens = createTokenProvider(CONFIG);
const api = createApi(CONFIG, tokens);
const router = createRouter();

const socketDeps: SocketDeps = {
  // Native onopen/onclose handler property types are declaration-incompatible
  // with the minimal WebSocketLike (they carry `this`/event params) even
  // though every handler we assign is compatible — hence the cast.
  createWebSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  getToken: () => tokens.getToken(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
  random: Math.random,
};

const tableSocket = (code: string): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/tables/${encodeURIComponent(code)}/ws`, location.origin), socketDeps);
const queueSocket = (format: 3 | 6): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/queue/ws?format=${format}`, location.origin), socketDeps);

export function App() {
  const route = useStore(router.route);
  switch (route.name) {
    case 'table':
      return <Table code={route.code} api={api} tokens={tokens} createSocket={tableSocket} navigate={router.navigate} />;
    case 'queue':
      return <Queue format={route.format} createSocket={queueSocket} navigate={router.navigate} saveSession={saveSession} />;
    case 'profile':
      return <Profile api={api} tokens={tokens} navigate={router.navigate} />;
    case 'how':
      return <HowToPlay navigate={router.navigate} />;
    case 'home':
      return <Home api={api} navigate={router.navigate} session={loadSession()} saveSession={saveSession} />;
  }
}
```

(The Task 1 smoke test still passes: Home renders the `Kerala28` brand. `createTokenProvider(CONFIG)` does no I/O at construction — the guest mint / SDK load is lazy.)

- [ ] **Step 6: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing (incl. the Task 1 smoke test against the new App).
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/router.ts packages/web/src/queueStore.ts packages/web/src/screens/Home.tsx packages/web/src/screens/JoinCode.tsx packages/web/src/screens/Queue.tsx packages/web/src/screens/Table.tsx packages/web/src/screens/Profile.tsx packages/web/src/screens/HowToPlay.tsx packages/web/src/app.tsx packages/web/tests/router.test.ts packages/web/tests/home.test.tsx packages/web/tests/queue.test.tsx
git commit -m "feat(web): hash router, home and queue screens"
```

---
### Task 8: Table screen — static render layer

**Files:**
- Create: `packages/web/src/components/Card.tsx`, `HandFan.tsx`, `TrickArea.tsx`, `SeatBadge.tsx`, `StatusStrip.tsx`, `TurnTimer.tsx`, `ConnectionOverlay.tsx`, `Toasts.tsx`, `WaitingPanel.tsx` (all under `packages/web/src/components/`)
- Modify: `packages/web/src/screens/Table.tsx` (full replacement — controller + `TableView`)
- Test: `packages/web/tests/table-render.test.tsx`

**Interfaces:**
- Consumes: everything from Tasks 2–7 (`reduceTable`, `posFor`/`seatAt`, `secondsLeft`, session, `GameSocket`, `Api`, fixtures).
- Produces (Tasks 9–12 use these verbatim):

```ts
// screens/Table.tsx
export interface TableProps {
  code: string; api: Api; tokens: TokenProvider;
  createSocket(code: string): GameSocket; navigate(r: Route): void;
  now?: () => number; isOnline?: () => boolean;
}
export function Table(props: TableProps): JSX.Element;
export interface TableViewProps {
  state: TableUiState; code: string;
  onMove(move: Move): void; onFillBots(): void; onLeave(): void; onTakeOver(): void;
  onCueDone(id: number): void; onToastExpire(id: number): void;
  isOnline?: () => boolean; now?: () => number;
}
export function TableView(props: TableViewProps): JSX.Element;   // pure — tests render this directly

// components (props exactly as implemented below)
export function Card({ card, dimmed, onTap }: { card: CardId; dimmed?: boolean; onTap?: () => void });
export function CardBack(): JSX.Element;
export function HandFan(props: { hand: CardId[]; legal: Move[]; pending: boolean; myTrumpCard: CardId | null; onPlay?: (card: CardId) => void });
export function TrickArea(props: { self: Seat; trick: SeatView['trick']; cues: Cue[]; seats: SeatInfo[] | null; onCueDone(id: number): void });
export function cueText(e: GameEvent, seats: SeatInfo[] | null): string | null;
export function SeatBadge(props: { info: SeatInfo; cards: number; isTurn: boolean; isSelf: boolean });
export function StatusStrip(props: { view: SeatView; seats: SeatInfo[] | null });
export function TurnTimer(props: { anchor: { seat: Seat; at: number } | null; now?: () => number });
export function ConnectionOverlay(props: { conn: ConnPhase; reconnectingSince: number | null; offline: boolean; onTakeOver(): void; onLeave(): void; now?: () => number });
export function Toasts(props: { toasts: ToastItem[]; onExpire(id: number): void });
export function WaitingPanel(props: { code: string; seats: SeatInfo[] | null; onFillBots(): void; onLeave(): void; copyText?: (text: string) => void });
```

Spec-critical DOM facts asserted by this task's tests: **all four own-seat rotations** place partner top / next seat left; **opponents render card counts, never faces** (the data isn't even present — assert the render matches that reality); **no trump suit glyph anywhere in the status strip while `trumpRevealed === false`** (concealed chip instead); **illegal cards are dimmed, not removed**; the hand goes inert while a move is pending; the bidder's concealed `myTrumpCard` renders face-down next to the fan; the reconnect pill appears only after 1.5 s (G3); negative match scores render.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/table-render.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { initialTableState, type TableUiState } from '../src/tableStore';
import { TableView } from '../src/screens/Table';
import { mkSeats, mkView, playingLegal, playingView } from './fixtures/server-msgs';

function uiState(over: Partial<TableUiState>): TableUiState {
  return { ...initialTableState, epoch: 1, conn: 'open', ...over };
}

function renderTable(over: Partial<TableUiState>, props: Partial<Parameters<typeof TableView>[0]> = {}) {
  const noop = (): void => undefined;
  return render(
    <TableView
      state={uiState(over)}
      code="ABC234"
      onMove={noop}
      onFillBots={noop}
      onLeave={noop}
      onTakeOver={noop}
      onCueDone={noop}
      onToastExpire={noop}
      isOnline={() => true}
      {...props}
    />,
  );
}

describe('seat rotation — self always bottom, partner top, next seat left', () => {
  it.each([0, 1, 2, 3] as const)('own seat %i', (self) => {
    const { container } = renderTable({ view: mkView({ seat: self }), seats: mkSeats() });
    const at = (sel: string): string =>
      container.querySelector(`${sel} .seat-badge`)!.getAttribute('data-seat')!;
    expect(at('.table-bottom')).toBe(String(self));
    expect(at('.table-mid > .table-side:first-child')).toBe(String((self + 1) % 4)); // left
    expect(at('.table-top')).toBe(String((self + 2) % 4)); // partner
    expect(at('.table-mid > .table-side:last-child')).toBe(String((self + 3) % 4)); // right
  });
});

describe('hidden information never renders', () => {
  it('opponents show counts, never card faces; only own hand + trick are face-up', () => {
    const view = playingView({ trick: [{ seat: 1, card: 'KD', afterReveal: false }] });
    const { container } = renderTable({ view, seats: mkSeats(), legal: playingLegal });
    const faces = container.querySelectorAll('.card-face');
    expect(faces).toHaveLength(view.hand.length + 1); // 7 own cards + 1 trick card
    expect(screen.getByTestId('seat-1').textContent).toContain('8 cards');
  });

  it('NO suit glyph in the status strip while trump is concealed', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    expect(screen.getByTestId('trump-concealed')).toBeTruthy();
    expect(screen.queryByTestId('trump-revealed')).toBeNull();
    const strip = container.querySelector('.status-strip')!;
    for (const glyph of ['♠', '♥', '♦', '♣']) expect(strip.textContent).not.toContain(glyph);
  });

  it('revealed trump shows the glyph', () => {
    const view = playingView({ trumpRevealed: true, trumpSuit: 'S', myTrumpCard: null });
    renderTable({ view, seats: mkSeats() });
    expect(screen.getByTestId('trump-revealed').textContent).toBe('♠');
    expect(screen.queryByTestId('trump-concealed')).toBeNull();
  });

  it("the bidder's concealed trump renders face-down beside the fan", () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats() });
    const slot = screen.getByTestId('my-trump');
    expect(slot.querySelector('.card-back')).not.toBeNull();
    expect(container.querySelectorAll('.card-back')).toHaveLength(1);
  });
});

describe('hand fan affordances', () => {
  it('legal cards tappable, illegal cards dimmed but PRESENT', () => {
    const { container } = renderTable({ view: playingView(), seats: mkSeats(), legal: playingLegal });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.querySelectorAll('.card-face')).toHaveLength(7); // nothing removed
    expect(fan.querySelectorAll('button.card-face:not(.dimmed)')).toHaveLength(4); // the 4 legal hearts
    expect(fan.querySelectorAll('.card-face.dimmed')).toHaveLength(3); // 7C 8C QC dimmed
  });

  it('nothing dimmed and nothing tappable when it is not our turn', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats(), legal: [] });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.querySelectorAll('.card-face.dimmed')).toHaveLength(0);
    expect(fan.querySelectorAll('button.card-face')).toHaveLength(0);
  });

  it('pending move makes the whole fan inert', () => {
    const { container } = renderTable({
      view: playingView(),
      seats: mkSeats(),
      legal: playingLegal,
      pending: { type: 'PLAY', seat: 0, card: 'JH' },
    });
    const fan = container.querySelector('.hand-fan')!;
    expect(fan.getAttribute('data-pending')).toBe('1');
    expect(fan.querySelectorAll('button.card-face')).toHaveLength(0);
  });
});

describe('status strip', () => {
  it('bid + bidder handle, captured points /28, negative match scores, target', () => {
    const view = playingView({ scores: [-2, 4], capturedPoints: [9, 6], target: 6 });
    renderTable({ view, seats: mkSeats() });
    expect(screen.getByTestId('bid-cell').textContent).toBe('Bid 16 — You');
    expect(screen.getByTestId('points-cell').textContent).toBe('Us 9 · Them 6 / 28');
    expect(screen.getByTestId('score-cell').textContent).toBe('Match -2 : 4 → 6');
  });
});

describe('turn glow + timer', () => {
  it('exactly the turn seat glows (unless match complete)', () => {
    const { container } = renderTable({ view: playingView({ turn: 2 }), seats: mkSeats() });
    const glowing = container.querySelectorAll('.seat-badge.turn');
    expect(glowing).toHaveLength(1);
    expect(glowing[0]!.getAttribute('data-seat')).toBe('2');
  });

  it('timer counts down from the anchor', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), turnAnchor: { seat: 0, at: 1000 } },
      { now: () => 11_000 },
    );
    expect(screen.getByTestId('turn-timer').textContent).toBe('35s');
  });
});

describe('connection states (G3)', () => {
  it('reconnecting < 1.5 s: table rendered, no pill, no overlay', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), conn: 'reconnecting', reconnectingSince: 1000 },
      { now: () => 2000 },
    );
    expect(screen.queryByTestId('reconnect-pill')).toBeNull();
    expect(screen.queryByTestId('replaced-overlay')).toBeNull();
    expect(screen.getByTestId('bid-cell')).toBeTruthy(); // table still visible underneath
  });

  it('reconnecting ≥ 1.5 s: small pill, table still rendered', () => {
    renderTable(
      { view: playingView(), seats: mkSeats(), conn: 'reconnecting', reconnectingSince: 1000 },
      { now: () => 3000 },
    );
    expect(screen.getByTestId('reconnect-pill')).toBeTruthy();
    expect(screen.getByTestId('bid-cell')).toBeTruthy();
  });

  it('replaced: full overlay with Take over here', () => {
    const onTakeOver = vi.fn();
    renderTable({ view: playingView(), seats: mkSeats(), conn: 'replaced' }, { onTakeOver });
    const overlay = screen.getByTestId('replaced-overlay');
    expect(overlay.textContent).toContain('another tab or device');
    (screen.getByText('Take over here') as HTMLButtonElement).click();
    expect(onTakeOver).toHaveBeenCalled();
  });

  it('offline: honest blocking overlay', () => {
    renderTable({ view: playingView(), seats: mkSeats() }, { isOnline: () => false });
    expect(screen.getByTestId('offline-overlay').textContent).toContain('offline');
  });
});

describe('pre-game waiting panel', () => {
  it('big code, joined handles, fill-bots', () => {
    const onFillBots = vi.fn();
    renderTable(
      { view: null, seats: mkSeats([{ seat: 2, occupied: false, handle: 'open' }, { seat: 3, occupied: false, handle: 'open' }]) },
      { onFillBots },
    );
    expect(screen.getByTestId('table-code').textContent).toBe('ABC234');
    (screen.getByTestId('fill-bots') as HTMLButtonElement).click();
    expect(onFillBots).toHaveBeenCalled();
  });
});

describe('bot/away chips', () => {
  it('bot, bot-controlled (away takeover), and disconnected chips render', () => {
    const seats = mkSeats([
      { seat: 1, isBot: true },
      { seat: 2, isBot: false, botControlled: true },
      { seat: 3, isBot: false, connected: false },
    ]);
    renderTable({ view: playingView(), seats });
    expect(screen.getByTestId('seat-1').textContent).toContain('BOT');
    expect(screen.getByTestId('seat-2').textContent).toContain('BOT (away)');
    expect(screen.getByTestId('seat-3').textContent).toContain('away');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/table-render.test.tsx`
Expected: FAIL — `TableView` is not exported by `../src/screens/Table` (the Task 7 stub has no such export).

- [ ] **Step 3: Implement the components**

`packages/web/src/components/Card.tsx`:

```tsx
import { suitOf, type CardId } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. */
export function Card({ card, dimmed, onTap }: CardProps) {
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${dimmed ? ' dimmed' : ''}`;
  if (!onTap) {
    return (
      <span class={cls} aria-label={cardLabel(card)}>
        {cardLabel(card)}
      </span>
    );
  }
  return (
    <button class={cls} onClick={onTap} aria-label={`Play ${cardLabel(card)}`}>
      {cardLabel(card)}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
```

`packages/web/src/components/HandFan.tsx`:

```tsx
import type { CardId, Move } from '@kerala28/engine';
import { displaySort } from '../cards';
import { Card, CardBack } from './Card';

export interface HandFanProps {
  hand: CardId[];
  legal: Move[];
  pending: boolean;
  myTrumpCard: CardId | null;
  onPlay?: (card: CardId) => void;
}

/** The player's own 8 cards. Playability derives ONLY from `legal` (Global
 *  Constraint — no client rules): legal cards bright + tappable, illegal
 *  cards dimmed but present, everything inert while a move is pending. The
 *  bidder's concealed trump renders face-down at the end of the fan. */
export function HandFan({ hand, legal, pending, myTrumpCard, onPlay }: HandFanProps) {
  const playable = new Set(
    legal.filter((m): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY').map((m) => m.card),
  );
  const anyPlay = playable.size > 0;
  return (
    <div class="hand-fan" data-pending={pending ? '1' : '0'}>
      {displaySort(hand).map((c) => (
        <Card
          key={c}
          card={c}
          dimmed={anyPlay && !playable.has(c)}
          onTap={!pending && playable.has(c) && onPlay ? () => onPlay(c) : undefined}
        />
      ))}
      {myTrumpCard !== null && (
        <div class="my-trump" data-testid="my-trump" title="Your concealed trump">
          <CardBack />
        </div>
      )}
    </div>
  );
}
```

`packages/web/src/components/TrickArea.tsx`:

```tsx
import { suitOf, type GameEvent, type Seat, type SeatView } from '@kerala28/engine';
import { useEffect } from 'preact/hooks';
import { SUIT_GLYPH } from '../cards';
import type { SeatInfo } from '../protocol';
import { posFor } from '../seats';
import type { Cue } from '../tableStore';
import { Card } from './Card';

export const CUE_MS = 900;

/** Human copy for a cue banner; null = no banner (silent fast-forward, or an
 *  overlay owns it). */
export function cueText(e: GameEvent, seats: SeatInfo[] | null): string | null {
  const name = (s: Seat): string => seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`;
  switch (e.type) {
    case 'hand_started':
      return `Hand ${e.hand} — ${name(e.dealer)} deals`;
    case 'bid':
      return `${name(e.seat)} bids ${e.value}`;
    case 'passed':
      return `${name(e.seat)} passes`;
    case 'redealt':
      return `${name(e.seat)} redeals`;
    case 'trump_set':
      return `${name(e.seat)} sets the trump face-down`;
    case 'trump_revealed':
      return `${name(e.by)} calls trump — ${SUIT_GLYPH[suitOf(e.card)]}`;
    case 'trick_won':
      return `${name(e.seat)} takes the trick (+${e.points})`;
    case 'played':
      return null; // the card appearing in the trick IS the cue
    case 'dealt':
      return null; // the fan re-render IS the cue
    case 'hand_scored':
      return null; // HandResult overlay (Task 10) owns this cue
    case 'match_won':
      return null; // MatchEnd overlay renders from view.winner
  }
}

export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  cues: Cue[];
  seats: SeatInfo[] | null;
  onCueDone(id: number): void;
}

/** State is already final (snapshot); cues only drive the transient banner.
 *  One cue at a time, auto-dismissed after CUE_MS; tapping fast-forwards.
 *  hand_scored cues are left alone — the HandResult overlay dismisses them. */
export function TrickArea({ self, trick, cues, seats, onCueDone }: TrickAreaProps) {
  const current = cues[0] ?? null;
  useEffect(() => {
    if (current === null) return;
    if (current.event.type === 'hand_scored') return; // overlay-owned
    const text = cueText(current.event, seats);
    if (text === null) {
      onCueDone(current.id); // silent cue — fast-forward immediately
      return;
    }
    const id = setTimeout(() => onCueDone(current.id), CUE_MS);
    return () => clearTimeout(id);
  }, [current?.id]);

  const banner = current !== null && current.event.type !== 'hand_scored' ? cueText(current.event, seats) : null;
  return (
    <div
      class="trick-area"
      onClick={() => {
        if (current !== null && current.event.type !== 'hand_scored') onCueDone(current.id);
      }}
    >
      {trick.map((p) => (
        <div key={`${p.seat}-${p.card}`} class={`trick-card pos-${posFor(self, p.seat)}`}>
          <Card card={p.card} />
        </div>
      ))}
      {banner !== null && (
        <div class="cue-banner" role="status">
          {banner}
        </div>
      )}
    </div>
  );
}
```

`packages/web/src/components/SeatBadge.tsx`:

```tsx
import type { SeatInfo } from '../protocol';

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
}

export function SeatBadge({ info, cards, isTurn, isSelf }: SeatBadgeProps) {
  const chip = !info.occupied
    ? 'open seat'
    : info.isBot
      ? 'BOT'
      : info.botControlled
        ? 'BOT (away)'
        : !info.connected
          ? 'away'
          : null;
  return (
    <div
      class={`seat-badge${isTurn ? ' turn' : ''}`}
      data-testid={`seat-${info.seat}`}
      data-seat={String(info.seat)}
    >
      <span class="seat-name">{isSelf ? 'You' : info.handle}</span>
      {chip !== null && <span class="seat-chip">{chip}</span>}
      {!isSelf && info.occupied && <span class="seat-count">{cards} cards</span>}
      <span class="emote-slot" /> {/* reserved mount point: emote UI lands via the companion v1-completion plan (server protocol addition first) */}
    </div>
  );
}
```

`packages/web/src/components/StatusStrip.tsx`:

```tsx
import { teamOf, type SeatView, type Team } from '@kerala28/engine';
import { SUIT_COLOR, SUIT_GLYPH, TOTAL_POINTS } from '../cards';
import type { SeatInfo } from '../protocol';

export interface StatusStripProps {
  view: SeatView;
  seats: SeatInfo[] | null;
}

/** Bid + bidder, trump state, captured points /28, match scores (negatives
 *  included — the cut rule can drive scores below zero).
 *  INVARIANT: never a suit glyph while trumpRevealed === false. trumpSuit is
 *  null pre-reveal anyway (server redaction) — the double condition is
 *  belt-and-braces, tested. */
export function StatusStrip({ view, seats }: StatusStripProps) {
  const myTeam = teamOf(view.seat);
  const otherTeam = (1 - myTeam) as Team;
  const bidderName =
    view.highBid !== null
      ? view.highBid.seat === view.seat
        ? 'You'
        : (seats?.find((s) => s.seat === view.highBid!.seat)?.handle ?? `Seat ${view.highBid.seat}`)
      : null;
  return (
    <div class="status-strip">
      <span data-testid="bid-cell">
        {view.highBid !== null ? `Bid ${view.highBid.value} — ${bidderName}` : 'Bidding…'}
      </span>
      {view.trumpRevealed && view.trumpSuit !== null ? (
        <span class={`trump-glyph ${SUIT_COLOR[view.trumpSuit]}`} data-testid="trump-revealed">
          {SUIT_GLYPH[view.trumpSuit]}
        </span>
      ) : view.trumpSet ? (
        <span class="trump-chip" data-testid="trump-concealed">
          Trump concealed
        </span>
      ) : (
        <span class="trump-chip">No trump yet</span>
      )}
      <span data-testid="points-cell">
        Us {view.capturedPoints[myTeam]} · Them {view.capturedPoints[otherTeam]} / {TOTAL_POINTS}
      </span>
      <span data-testid="score-cell">
        Match {view.scores[0]} : {view.scores[1]} → {view.target}
      </span>
    </div>
  );
}
```

`packages/web/src/components/TurnTimer.tsx`:

```tsx
import type { Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import { secondsLeft } from '../timer';

export interface TurnTimerProps {
  anchor: { seat: Seat; at: number } | null;
  now?: () => number;
}

/** Cosmetic 45 s countdown from the reducer's turn anchor. The server
 *  enforces the timeout; this never gates input. */
export function TurnTimer({ anchor, now = Date.now }: TurnTimerProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (anchor === null) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [anchor]);
  if (anchor === null) return null;
  const secs = secondsLeft(anchor.at, now());
  return (
    <div class="turn-timer" data-testid="turn-timer" data-low={secs <= 10 ? '1' : '0'}>
      {secs}s
    </div>
  );
}
```

`packages/web/src/components/ConnectionOverlay.tsx`:

```tsx
import { useEffect, useState } from 'preact/hooks';
import { RECONNECT_PILL_DELAY_MS, type ConnPhase } from '../tableStore';

export interface ConnectionOverlayProps {
  conn: ConnPhase;
  reconnectingSince: number | null;
  offline: boolean;
  onTakeOver(): void;
  onLeave(): void;
  now?: () => number;
}

/** G3: nothing for the first 1.5 s of reconnecting (most mobile blips are
 *  shorter), then a small pill with the table still rendered underneath.
 *  Full-screen overlay ONLY for replaced / offline / first connect. */
export function ConnectionOverlay({ conn, reconnectingSince, offline, onTakeOver, onLeave, now = Date.now }: ConnectionOverlayProps) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (conn !== 'reconnecting') return;
    const id = setInterval(() => tick((n) => n + 1), 300);
    return () => clearInterval(id);
  }, [conn]);

  if (conn === 'replaced') {
    return (
      <div class="overlay" data-testid="replaced-overlay">
        <h2>Playing elsewhere</h2>
        <p>This seat was opened in another tab or device.</p>
        <button class="btn primary" onClick={onTakeOver}>
          Take over here
        </button>
        <button class="btn" onClick={onLeave}>
          Leave
        </button>
      </div>
    );
  }
  if (offline) {
    return (
      <div class="overlay" data-testid="offline-overlay">
        <h2>You're offline</h2>
        <p>Waiting for the network. Your seat is held for 60 seconds, then a bot fills in until you return.</p>
      </div>
    );
  }
  if (conn === 'connecting') {
    return (
      <div class="overlay" data-testid="connecting-overlay">
        <p role="status">Joining table…</p>
      </div>
    );
  }
  if (conn === 'reconnecting' && reconnectingSince !== null && now() - reconnectingSince >= RECONNECT_PILL_DELAY_MS) {
    return (
      <div class="reconnect-pill" data-testid="reconnect-pill" role="status">
        Reconnecting…
      </div>
    );
  }
  return null;
}
```

`packages/web/src/components/Toasts.tsx`:

```tsx
import { useEffect } from 'preact/hooks';
import { errorCopy } from '../format';
import type { ToastItem } from '../tableStore';

export const TOAST_MS = 2500;

export interface ToastsProps {
  toasts: ToastItem[];
  onExpire(id: number): void;
}

export function Toasts({ toasts, onExpire }: ToastsProps) {
  const first = toasts[0] ?? null;
  useEffect(() => {
    if (first === null) return;
    const id = setTimeout(() => onExpire(first.id), TOAST_MS);
    return () => clearTimeout(id);
  }, [first?.id]);
  if (toasts.length === 0) return null;
  return (
    <div class="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} class="toast">
          {errorCopy(t.code)}
        </div>
      ))}
    </div>
  );
}
```

`packages/web/src/components/WaitingPanel.tsx`:

```tsx
import type { SeatInfo } from '../protocol';

export interface WaitingPanelProps {
  code: string;
  seats: SeatInfo[] | null;
  onFillBots(): void;
  onLeave(): void;
  copyText?: (text: string) => void;
}

/** Pre-game panel for private tables: the big shareable code (G6 — the table
 *  route IS the invite link), joined handles, fill-bots start. */
export function WaitingPanel({ code, seats, onFillBots, onLeave, copyText }: WaitingPanelProps) {
  const copy =
    copyText ??
    ((text: string) => {
      void navigator.clipboard?.writeText(text);
    });
  const joined = seats?.filter((s) => s.occupied) ?? [];
  return (
    <div class="waiting-panel">
      <h2>Waiting for players</h2>
      <p class="table-code" data-testid="table-code">
        {code}
      </p>
      <button class="btn" onClick={() => copy(`${location.origin}/#/t/${code}`)}>
        Copy invite link
      </button>
      <ul class="joined-list">
        {joined.map((s) => (
          <li key={s.seat}>
            {s.handle}
            {s.isBot ? ' (bot)' : ''}
          </li>
        ))}
        {joined.length === 0 && <li class="muted">Just you so far…</li>}
      </ul>
      <button class="btn primary" data-testid="fill-bots" onClick={onFillBots}>
        Fill with bots &amp; start
      </button>
      <button class="btn ghost" onClick={onLeave}>
        Leave
      </button>
    </div>
  );
}
```

- [ ] **Step 4: Replace `screens/Table.tsx` (controller + TableView)**

`packages/web/src/screens/Table.tsx` (full replacement):

```tsx
import type { Move } from '@kerala28/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { clientMove } from '../protocol';
import type { Route } from '../router';
import { loadSession, saveSession } from '../session';
import type { GameSocket, SocketStatus } from '../socket';
import { createStore, useStore } from '../store';
import { initialTableState, reduceTable, type TableInput, type TableUiState } from '../tableStore';
import { seatAt, type TablePos } from '../seats';
import { ConnectionOverlay } from '../components/ConnectionOverlay';
import { HandFan } from '../components/HandFan';
import { SeatBadge } from '../components/SeatBadge';
import { StatusStrip } from '../components/StatusStrip';
import { Toasts } from '../components/Toasts';
import { TrickArea } from '../components/TrickArea';
import { TurnTimer } from '../components/TurnTimer';
import { WaitingPanel } from '../components/WaitingPanel';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
  now?: () => number;
  isOnline?: () => boolean;
}

function statusToConn(st: SocketStatus): 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' {
  if (st.kind === 'terminal') return st.reason === 'replaced' ? 'replaced' : 'closed';
  return st.kind;
}

/** Controller: owns session/join/socket lifecycle. Mount = deep-link boot
 *  (G6): read session → idempotent POST /join if this table isn't ours yet →
 *  persist {tableId, seat} → open the socket. Unmount = close + detach. */
export function Table(props: TableProps) {
  const { code, api, createSocket, navigate, now = Date.now } = props;
  const store = useMemo(() => createStore<TableUiState>(initialTableState), [code]);
  const sockRef = useRef<GameSocket | null>(null);
  const [joinError, setJoinError] = useState<ApiErrorCode | null>(null);

  const dispatch = (input: TableInput): void => store.update((s) => reduceTable(s, input));

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const sess = loadSession();
      if (sess === null || sess.tableId !== code) {
        const joined = await api.joinTable(code);
        if (disposed) return;
        if (!joined.ok) {
          setJoinError(joined.error);
          return;
        }
        saveSession({ tableId: joined.value.tableId, seat: joined.value.seat });
      }
      if (disposed) return;
      const sock = createSocket(code);
      sockRef.current = sock;
      sock.onMessage = (msg, epoch) => dispatch({ kind: 'msg', epoch, at: now(), msg });
      sock.onStatus = (st) => dispatch({ kind: 'conn', epoch: st.epoch, at: now(), status: statusToConn(st) });
      sock.connect();
    })();
    const fastReconnect = (): void => sockRef.current?.reconnectNow();
    window.addEventListener('online', fastReconnect);
    document.addEventListener('visibilitychange', fastReconnect);
    return () => {
      disposed = true;
      window.removeEventListener('online', fastReconnect);
      document.removeEventListener('visibilitychange', fastReconnect);
      sockRef.current?.close();
      sockRef.current = null;
    };
  }, [code]);

  const state = useStore(store);

  const sendMove = (move: Move): void => {
    const s = store.get();
    if (s.pending !== null || s.conn !== 'open') return; // input lock; never queued
    if (sockRef.current?.send(clientMove(move))) dispatch({ kind: 'moveSent', move });
  };

  if (joinError !== null) {
    return (
      <main class="screen">
        <h1>Table {code}</h1>
        <p class="error" role="alert">
          {apiErrorCopy(joinError)}
        </p>
        <button class="btn" onClick={() => navigate({ name: 'home' })}>
          Home
        </button>
      </main>
    );
  }

  return (
    <TableView
      state={state}
      code={code}
      onMove={sendMove}
      onFillBots={() => void props.api.fillBots(code)}
      onLeave={() => navigate({ name: 'home' })}
      onTakeOver={() => sockRef.current?.reconnectNow()}
      onCueDone={(id) => dispatch({ kind: 'cueDone', id })}
      onToastExpire={(id) => dispatch({ kind: 'toastExpired', id })}
      isOnline={props.isOnline}
      now={props.now}
    />
  );
}

export interface TableViewProps {
  state: TableUiState;
  code: string;
  onMove(move: Move): void;
  onFillBots(): void;
  onLeave(): void;
  onTakeOver(): void;
  onCueDone(id: number): void;
  onToastExpire(id: number): void;
  isOnline?: () => boolean;
  now?: () => number;
}

/** Pure presentation — tests (and the tutorial, Task 12) render this
 *  directly with fixture states. */
export function TableView(props: TableViewProps) {
  const { state, code, onMove, onFillBots, onLeave, onTakeOver, onCueDone, onToastExpire } = props;
  const isOnline = props.isOnline ?? (() => navigator.onLine);
  const now = props.now ?? Date.now;
  const { view, seats } = state;

  const overlay = (
    <ConnectionOverlay
      conn={state.conn}
      reconnectingSince={state.reconnectingSince}
      offline={!isOnline()}
      onTakeOver={onTakeOver}
      onLeave={onLeave}
      now={now}
    />
  );

  if (view === null) {
    return (
      <main class="screen table-screen">
        <WaitingPanel code={code} seats={seats} onFillBots={onFillBots} onLeave={onLeave} />
        {overlay}
      </main>
    );
  }

  const self = view.seat;
  const badge = (pos: TablePos) => {
    const seat = seatAt(self, pos);
    const info = seats?.find((s) => s.seat === seat) ?? null;
    if (info === null) return null;
    return (
      <SeatBadge
        info={info}
        cards={view.handCounts[seat]}
        isTurn={view.turn === seat && view.phase !== 'match_complete'}
        isSelf={seat === self}
      />
    );
  };

  return (
    <main class="screen table-screen">
      <div class="table-top">{badge('top')}</div>
      <div class="table-mid">
        <div class="table-side">{badge('left')}</div>
        <TrickArea self={self} trick={view.trick} cues={state.cues} seats={seats} onCueDone={onCueDone} />
        <div class="table-side">{badge('right')}</div>
      </div>
      <StatusStrip view={view} seats={seats} />
      <TurnTimer anchor={state.turnAnchor} now={now} />
      <div class="table-bottom">
        {badge('bottom')}
        <HandFan
          hand={view.hand}
          legal={state.legal}
          pending={state.pending !== null}
          myTrumpCard={view.myTrumpCard}
          onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
        />
      </div>
      <Toasts toasts={state.toasts} onExpire={onToastExpire} />
      {overlay}
    </main>
  );
}
```

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/components/Card.tsx packages/web/src/components/HandFan.tsx packages/web/src/components/TrickArea.tsx packages/web/src/components/SeatBadge.tsx packages/web/src/components/StatusStrip.tsx packages/web/src/components/TurnTimer.tsx packages/web/src/components/ConnectionOverlay.tsx packages/web/src/components/Toasts.tsx packages/web/src/components/WaitingPanel.tsx packages/web/src/screens/Table.tsx packages/web/tests/table-render.test.tsx
git commit -m "feat(web): table screen static render layer"
```

---
### Task 9: Interactions — bid, trump set, play, CALL TRUMP

**Files:**
- Create: `packages/web/src/components/BidSheet.tsx`, `packages/web/src/components/TrumpPicker.tsx`, `packages/web/src/components/CallTrumpButton.tsx`
- Modify: `packages/web/src/components/Card.tsx` (adds the optional `tapLabel` prop — full replacement below)
- Modify: `packages/web/src/screens/Table.tsx` (full replacement below — TableView gains the phase panels)
- Test: `packages/web/tests/interactions.test.tsx`

**Interfaces:**
- Consumes: Task 8's `TableView`/`Table`, fixtures, `clientMove`, `errorCopy`.
- Produces (Task 10/12 render these):

```ts
export function BidSheet(props: { legal: Move[]; highBid: { seat: Seat; value: number } | null; onMove(m: Move): void });
export function TrumpPicker(props: { legal: Move[]; onMove(m: Move): void });
export const CALLOUT_KEY = 'k28.calltrump.v1';
export function CallTrumpButton(props: { legal: Move[]; onMove(m: Move): void; storage?: StorageLike });
```

Binding behaviors: the bid stepper's bounds come from the **enumerated legal BID values** (the engine emits one `BID` move per legal value, 14–28 contiguous); PASS/REDEAL buttons exist iff those moves are in `legal` (the opener cannot pass — the engine simply doesn't offer PASS, and no client rule re-derives that); TrumpPicker's card choices are exactly the `SET_TRUMP` entries; tap-to-play sends the **exact `ClientMsg` JSON** and locks input until the events/error round-trip; a rejected move toasts and unlocks (reducer L4 keeps `legal`); **CallTrumpButton is in the DOM iff `CALL_TRUMP ∈ legal`** — never disabled/greyed at other times (teaching-by-availability), with a confirm step (irreversible action) and a one-time per-device callout (G5); `mustPlayTrump` narrowing needs no client logic — `legal` already contains only trump plays — the UI adds a hint line only.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/interactions.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Move } from '@kerala28/engine';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { BidSheet } from '../src/components/BidSheet';
import { CALLOUT_KEY, CallTrumpButton } from '../src/components/CallTrumpButton';
import { TrumpPicker } from '../src/components/TrumpPicker';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { eventsMsg, mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => {
  localStorage.clear();
});

const bidLegal = (min: number): Move[] => [
  ...Array.from({ length: 28 - min + 1 }, (_, i) => ({ type: 'BID', seat: 0, value: min + i }) as const),
];

describe('BidSheet', () => {
  it('stepper bounds come from the enumerated legal BID values', () => {
    const onMove = vi.fn();
    render(<BidSheet legal={[...bidLegal(17), { type: 'PASS', seat: 0 }]} highBid={{ seat: 2, value: 16 }} onMove={onMove} />);
    expect(screen.getByTestId('bid-value').textContent).toBe('17'); // min = lowest legal
    expect((screen.getByTestId('bid-minus') as HTMLButtonElement).disabled).toBe(true);
    act(() => screen.getByTestId('bid-plus').click());
    act(() => screen.getByTestId('bid-plus').click());
    expect(screen.getByTestId('bid-value').textContent).toBe('19');
    act(() => screen.getByTestId('bid-send').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'BID', seat: 0, value: 19 });
  });

  it('cannot step past 28', () => {
    render(<BidSheet legal={bidLegal(28)} highBid={{ seat: 1, value: 27 }} onMove={vi.fn()} />);
    expect(screen.getByTestId('bid-value').textContent).toBe('28');
    expect((screen.getByTestId('bid-plus') as HTMLButtonElement).disabled).toBe(true);
  });

  it('PASS exists iff legal (opener gets no PASS)', () => {
    const onMove = vi.fn();
    const { rerender } = render(<BidSheet legal={bidLegal(14)} highBid={null} onMove={onMove} />);
    expect(screen.queryByTestId('bid-pass')).toBeNull(); // opener: engine offered no PASS
    rerender(<BidSheet legal={[...bidLegal(15), { type: 'PASS', seat: 0 }]} highBid={{ seat: 1, value: 14 }} onMove={onMove} />);
    act(() => screen.getByTestId('bid-pass').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'PASS', seat: 0 });
  });

  it('REDEAL exists iff legal', () => {
    const onMove = vi.fn();
    render(<BidSheet legal={[...bidLegal(14), { type: 'REDEAL', seat: 0 }]} highBid={null} onMove={onMove} />);
    act(() => screen.getByTestId('bid-redeal').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'REDEAL', seat: 0 });
  });

  it('renders nothing when it is not our turn to bid', () => {
    const { container } = render(<BidSheet legal={[]} highBid={{ seat: 1, value: 14 }} onMove={vi.fn()} />);
    expect(container.querySelector('.bid-sheet')).toBeNull();
  });
});

describe('TrumpPicker', () => {
  const setLegal: Move[] = [
    { type: 'SET_TRUMP', seat: 0, card: 'JH' },
    { type: 'SET_TRUMP', seat: 0, card: '9H' },
    { type: 'SET_TRUMP', seat: 0, card: 'AS' },
    { type: 'SET_TRUMP', seat: 0, card: '7C' },
  ];

  it('offers exactly the legal SET_TRUMP cards; tap → confirm → move', () => {
    const onMove = vi.fn();
    render(<TrumpPicker legal={setLegal} onMove={onMove} />);
    const picker = screen.getByTestId('trump-picker');
    expect(picker.querySelectorAll('button.card-face')).toHaveLength(4);
    act(() => screen.getByLabelText('Choose A♠').click());
    expect(onMove).not.toHaveBeenCalled(); // selection is not commitment
    act(() => screen.getByTestId('trump-confirm').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'SET_TRUMP', seat: 0, card: 'AS' });
  });

  it('renders nothing for non-bidders (no SET_TRUMP in legal)', () => {
    const { container } = render(<TrumpPicker legal={[]} onMove={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('CallTrumpButton — teaching by availability', () => {
  const callLegal: Move[] = [{ type: 'CALL_TRUMP', seat: 0 }, { type: 'PLAY', seat: 0, card: '9H' }];

  it('NOT in the DOM when CALL_TRUMP is not legal (never disabled/greyed)', () => {
    const { container } = render(<CallTrumpButton legal={[{ type: 'PLAY', seat: 0, card: '9H' }]} onMove={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('appears when legal, requires confirmation, sends the move', () => {
    const onMove = vi.fn();
    render(<CallTrumpButton legal={callLegal} onMove={onMove} />);
    act(() => screen.getByTestId('calltrump').click());
    expect(onMove).not.toHaveBeenCalled();
    act(() => screen.getByTestId('calltrump-confirm').click());
    expect(onMove).toHaveBeenCalledWith({ type: 'CALL_TRUMP', seat: 0 });
  });

  it('one-time callout (G5): shown on first appearance, dismiss persists per device', () => {
    render(<CallTrumpButton legal={callLegal} onMove={vi.fn()} />);
    expect(screen.getByTestId('calltrump-callout').textContent).toContain("Can't follow suit?");
    act(() => screen.getByText('Got it').click());
    expect(screen.queryByTestId('calltrump-callout')).toBeNull();
    expect(localStorage.getItem(CALLOUT_KEY)).toBe('1');
  });

  it('callout never returns once dismissed', () => {
    localStorage.setItem(CALLOUT_KEY, '1');
    render(<CallTrumpButton legal={callLegal} onMove={vi.fn()} />);
    expect(screen.queryByTestId('calltrump-callout')).toBeNull();
  });
});

// ---- full round-trip through the Table controller with a fake socket ----

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

const stubTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};

function stubApi(): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
  };
}

async function mountTable(sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 })); // already seated → no join call
  render(
    <Table code="ABC234" api={stubApi()} tokens={stubTokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

describe('tap-to-play round trip', () => {
  it('sends the exact ClientMsg JSON, locks input, unlocks on the events snapshot', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByLabelText('Play J♥').click());
    expect(sock.sent).toEqual(['{"type":"move","move":{"type":"PLAY","seat":0,"card":"JH"}}']);
    // locked: no legal buttons remain while pending
    expect(screen.queryByLabelText('Play 9♥')).toBeNull();
    act(() => {
      sock.onMessage!(eventsMsg([{ type: 'played', seat: 0, card: 'JH' }], playingView({ turn: 1, hand: ['9H', '10H', '8H', '7C', '8C', 'QC'] }), []), 1);
    });
    expect(sock.sent).toHaveLength(1); // still exactly one frame
  });

  it('rejected move: error frame → toast with human copy → hand unlocked, legal retained', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByLabelText('Play J♥').click());
    act(() => {
      sock.onMessage!({ type: 'error', v: 1, code: 'must_follow_suit' }, 1);
    });
    expect(screen.getByText('You must follow the led suit.')).toBeTruthy();
    // unlocked with the SAME legal set — tap again succeeds
    act(() => screen.getByLabelText('Play J♥').click());
    expect(sock.sent).toHaveLength(2);
  });

  it('taps while reconnecting are dropped, never queued', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
      sock.onStatus!({ kind: 'reconnecting', epoch: 1, attempt: 1 });
    });
    const before = sock.sent.length;
    const btn = screen.queryByLabelText('Play J♥');
    if (btn) act(() => (btn as HTMLButtonElement).click());
    expect(sock.sent).toHaveLength(before);
  });
});

describe('phase panels appear from legal, not client rules', () => {
  it('bidding: sheet with stepper; trump_selection: picker; playing+void: CALL TRUMP', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(mkView(), bidLegal(14)), 1);
    });
    expect(screen.getByTestId('bid-sheet')).toBeTruthy();
    act(() => {
      sock.onMessage!(
        stateMsg(mkView({ phase: 'trump_selection', highBid: { seat: 0, value: 16 } }), [
          { type: 'SET_TRUMP', seat: 0, card: 'JH' },
          { type: 'SET_TRUMP', seat: 0, card: '9H' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('trump-picker')).toBeTruthy();
    act(() => {
      sock.onMessage!(
        stateMsg(playingView({ trick: [{ seat: 1, card: 'KD', afterReveal: false }], trickLeader: 1 }), [
          { type: 'CALL_TRUMP', seat: 0 },
          { type: 'PLAY', seat: 0, card: '7C' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('calltrump')).toBeTruthy();
  });

  it('mustPlayTrump renders the hint line', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(
        stateMsg(playingView({ mustPlayTrump: true, trumpRevealed: true, trumpSuit: 'S', myTrumpCard: null }), [
          { type: 'PLAY', seat: 0, card: 'JH' },
        ]),
        1,
      );
    });
    expect(screen.getByTestId('must-play-trump')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/interactions.test.tsx`
Expected: FAIL — `BidSheet`/`TrumpPicker`/`CallTrumpButton` modules not found.

- [ ] **Step 3: Implement the interaction components**

`packages/web/src/components/BidSheet.tsx`:

```tsx
import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';

export interface BidSheetProps {
  legal: Move[];
  highBid: { seat: Seat; value: number } | null;
  onMove(m: Move): void;
}

/** Bottom sheet over the 4 dealt cards (which stay visible above it).
 *  Stepper bounds derive from the ENUMERATED legal BID values — the engine
 *  emits one BID per legal value (contiguous min..28). PASS/REDEAL exist iff
 *  present in legal; no client re-derivation of auction rules. */
export function BidSheet({ legal, highBid, onMove }: BidSheetProps) {
  const bids = legal.filter((m): m is Extract<Move, { type: 'BID' }> => m.type === 'BID');
  const pass = legal.find((m): m is Extract<Move, { type: 'PASS' }> => m.type === 'PASS');
  const redeal = legal.find((m): m is Extract<Move, { type: 'REDEAL' }> => m.type === 'REDEAL');
  const values = bids.map((b) => b.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const [value, setValue] = useState(min);
  useEffect(() => setValue(min), [min]);

  const first = bids[0] ?? pass ?? redeal;
  if (first === undefined) return null; // not our turn to bid
  const seat = first.seat;
  const clamped = Math.min(Math.max(value, min), max);

  return (
    <div class="sheet bid-sheet" data-testid="bid-sheet">
      <p class="sheet-title">{highBid !== null ? `High bid: ${highBid.value}` : 'Open the bidding'}</p>
      {bids.length > 0 && (
        <div class="stepper">
          <button class="btn" data-testid="bid-minus" disabled={clamped <= min} onClick={() => setValue(clamped - 1)}>
            −
          </button>
          <span class="stepper-value" data-testid="bid-value">
            {clamped}
          </span>
          <button class="btn" data-testid="bid-plus" disabled={clamped >= max} onClick={() => setValue(clamped + 1)}>
            +
          </button>
          <button class="btn primary" data-testid="bid-send" onClick={() => onMove({ type: 'BID', seat, value: clamped })}>
            Bid {clamped}
          </button>
        </div>
      )}
      {pass !== undefined && (
        <button class="btn" data-testid="bid-pass" onClick={() => onMove(pass)}>
          Pass
        </button>
      )}
      {redeal !== undefined && (
        <button class="btn ghost" data-testid="bid-redeal" onClick={() => onMove(redeal)}>
          Redeal (no points dealt)
        </button>
      )}
    </div>
  );
}
```

First, a small backward-compatible amendment to `packages/web/src/components/Card.tsx` (modify: add the optional `tapLabel` prop so the picker's tappable cards read "Choose A♠" while the fan keeps "Play A♠") — the complete new file:

```tsx
import { suitOf, type CardId } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${dimmed ? ' dimmed' : ''}`;
  if (!onTap) {
    return (
      <span class={cls} aria-label={cardLabel(card)}>
        {cardLabel(card)}
      </span>
    );
  }
  return (
    <button class={cls} onClick={onTap} aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}>
      {cardLabel(card)}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
```

`packages/web/src/components/TrumpPicker.tsx`:

```tsx
import type { CardId, Move } from '@kerala28/engine';
import { useState } from 'preact/hooks';
import { cardLabel } from '../cards';
import { Card } from './Card';

export interface TrumpPickerProps {
  legal: Move[];
  onMove(m: Move): void;
}

/** Bidder-only (SET_TRUMP appears only in the bidder's legal set). Tap a card
 *  to select, confirm to commit — the card then renders face-down in the fan
 *  (HandFan's myTrumpCard slot) once the server snapshot lands. */
export function TrumpPicker({ legal, onMove }: TrumpPickerProps) {
  const opts = legal.filter((m): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP');
  const [sel, setSel] = useState<CardId | null>(null);
  if (opts.length === 0) return null;
  const seat = opts[0]!.seat;
  return (
    <div class="sheet trump-picker" data-testid="trump-picker">
      <p class="sheet-title">Choose your trump — it stays face-down until someone calls it.</p>
      <div class="picker-cards">
        {opts.map((m) => (
          <Card
            key={m.card}
            card={m.card}
            dimmed={sel !== null && sel !== m.card}
            tapLabel="Choose"
            onTap={() => setSel(m.card)}
          />
        ))}
      </div>
      {sel !== null && (
        <button class="btn primary" data-testid="trump-confirm" onClick={() => onMove({ type: 'SET_TRUMP', seat, card: sel })}>
          Set {cardLabel(sel)} face-down
        </button>
      )}
    </div>
  );
}
```

`packages/web/src/components/CallTrumpButton.tsx`:

```tsx
import type { Move } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import type { StorageLike } from '../auth';

export const CALLOUT_KEY = 'k28.calltrump.v1';

export interface CallTrumpButtonProps {
  legal: Move[];
  onMove(m: Move): void;
  storage?: StorageLike;
}

/** Exists in the DOM iff CALL_TRUMP ∈ legal — the button's appearance IS the
 *  teaching affordance (spec §3: never disabled/greyed at other times).
 *  Revealing is irreversible → confirm step. First appearance per device gets
 *  a dismissible callout (G5). */
export function CallTrumpButton({ legal, onMove, storage }: CallTrumpButtonProps) {
  const store: StorageLike = storage ?? localStorage;
  const move = legal.find((m): m is Extract<Move, { type: 'CALL_TRUMP' }> => m.type === 'CALL_TRUMP');
  const [confirming, setConfirming] = useState(false);
  const [showCallout, setShowCallout] = useState(() => store.getItem(CALLOUT_KEY) === null);
  const available = move !== undefined;
  useEffect(() => {
    if (!available) setConfirming(false);
  }, [available]);
  if (move === undefined) return null;

  const dismiss = (): void => {
    store.setItem(CALLOUT_KEY, '1');
    setShowCallout(false);
  };

  return (
    <div class="call-trump">
      {showCallout && (
        <div class="callout" data-testid="calltrump-callout">
          Can't follow suit? You may reveal the trump.
          <button onClick={dismiss}>Got it</button>
        </div>
      )}
      {confirming ? (
        <span>
          <button
            class="btn danger"
            data-testid="calltrump-confirm"
            onClick={() => {
              dismiss();
              setConfirming(false);
              onMove(move);
            }}
          >
            Reveal the trump — sure?
          </button>
          <button class="btn" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button class="btn accent" data-testid="calltrump" onClick={() => setConfirming(true)}>
          CALL TRUMP
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Replace `screens/Table.tsx` with the interactive version**

Full replacement — identical to the Task 8 file except: three new imports, and the block between `<StatusStrip …/>` and `<TurnTimer …/>` in `TableView` gains the phase panels and hint. The complete new file:

```tsx
import type { Move } from '@kerala28/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { clientMove } from '../protocol';
import type { Route } from '../router';
import { loadSession, saveSession } from '../session';
import type { GameSocket, SocketStatus } from '../socket';
import { createStore, useStore } from '../store';
import { initialTableState, reduceTable, type TableInput, type TableUiState } from '../tableStore';
import { seatAt, type TablePos } from '../seats';
import { BidSheet } from '../components/BidSheet';
import { CallTrumpButton } from '../components/CallTrumpButton';
import { ConnectionOverlay } from '../components/ConnectionOverlay';
import { HandFan } from '../components/HandFan';
import { SeatBadge } from '../components/SeatBadge';
import { StatusStrip } from '../components/StatusStrip';
import { Toasts } from '../components/Toasts';
import { TrickArea } from '../components/TrickArea';
import { TrumpPicker } from '../components/TrumpPicker';
import { TurnTimer } from '../components/TurnTimer';
import { WaitingPanel } from '../components/WaitingPanel';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
  now?: () => number;
  isOnline?: () => boolean;
}

function statusToConn(st: SocketStatus): 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' {
  if (st.kind === 'terminal') return st.reason === 'replaced' ? 'replaced' : 'closed';
  return st.kind;
}

export function Table(props: TableProps) {
  const { code, api, createSocket, navigate, now = Date.now } = props;
  const store = useMemo(() => createStore<TableUiState>(initialTableState), [code]);
  const sockRef = useRef<GameSocket | null>(null);
  const [joinError, setJoinError] = useState<ApiErrorCode | null>(null);

  const dispatch = (input: TableInput): void => store.update((s) => reduceTable(s, input));

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const sess = loadSession();
      if (sess === null || sess.tableId !== code) {
        const joined = await api.joinTable(code);
        if (disposed) return;
        if (!joined.ok) {
          setJoinError(joined.error);
          return;
        }
        saveSession({ tableId: joined.value.tableId, seat: joined.value.seat });
      }
      if (disposed) return;
      const sock = createSocket(code);
      sockRef.current = sock;
      sock.onMessage = (msg, epoch) => dispatch({ kind: 'msg', epoch, at: now(), msg });
      sock.onStatus = (st) => dispatch({ kind: 'conn', epoch: st.epoch, at: now(), status: statusToConn(st) });
      sock.connect();
    })();
    const fastReconnect = (): void => sockRef.current?.reconnectNow();
    window.addEventListener('online', fastReconnect);
    document.addEventListener('visibilitychange', fastReconnect);
    return () => {
      disposed = true;
      window.removeEventListener('online', fastReconnect);
      document.removeEventListener('visibilitychange', fastReconnect);
      sockRef.current?.close();
      sockRef.current = null;
    };
  }, [code]);

  const state = useStore(store);

  const sendMove = (move: Move): void => {
    const s = store.get();
    if (s.pending !== null || s.conn !== 'open') return; // input lock; never queued
    if (sockRef.current?.send(clientMove(move))) dispatch({ kind: 'moveSent', move });
  };

  if (joinError !== null) {
    return (
      <main class="screen">
        <h1>Table {code}</h1>
        <p class="error" role="alert">
          {apiErrorCopy(joinError)}
        </p>
        <button class="btn" onClick={() => navigate({ name: 'home' })}>
          Home
        </button>
      </main>
    );
  }

  return (
    <TableView
      state={state}
      code={code}
      onMove={sendMove}
      onFillBots={() => void props.api.fillBots(code)}
      onLeave={() => navigate({ name: 'home' })}
      onTakeOver={() => sockRef.current?.reconnectNow()}
      onCueDone={(id) => dispatch({ kind: 'cueDone', id })}
      onToastExpire={(id) => dispatch({ kind: 'toastExpired', id })}
      isOnline={props.isOnline}
      now={props.now}
    />
  );
}

export interface TableViewProps {
  state: TableUiState;
  code: string;
  onMove(move: Move): void;
  onFillBots(): void;
  onLeave(): void;
  onTakeOver(): void;
  onCueDone(id: number): void;
  onToastExpire(id: number): void;
  isOnline?: () => boolean;
  now?: () => number;
}

export function TableView(props: TableViewProps) {
  const { state, code, onMove, onFillBots, onLeave, onTakeOver, onCueDone, onToastExpire } = props;
  const isOnline = props.isOnline ?? (() => navigator.onLine);
  const now = props.now ?? Date.now;
  const { view, seats } = state;

  const overlay = (
    <ConnectionOverlay
      conn={state.conn}
      reconnectingSince={state.reconnectingSince}
      offline={!isOnline()}
      onTakeOver={onTakeOver}
      onLeave={onLeave}
      now={now}
    />
  );

  if (view === null) {
    return (
      <main class="screen table-screen">
        <WaitingPanel code={code} seats={seats} onFillBots={onFillBots} onLeave={onLeave} />
        {overlay}
      </main>
    );
  }

  const self = view.seat;
  const badge = (pos: TablePos) => {
    const seat = seatAt(self, pos);
    const info = seats?.find((s) => s.seat === seat) ?? null;
    if (info === null) return null;
    return (
      <SeatBadge
        info={info}
        cards={view.handCounts[seat]}
        isTurn={view.turn === seat && view.phase !== 'match_complete'}
        isSelf={seat === self}
      />
    );
  };

  return (
    <main class="screen table-screen">
      <div class="table-top">{badge('top')}</div>
      <div class="table-mid">
        <div class="table-side">{badge('left')}</div>
        <TrickArea self={self} trick={view.trick} cues={state.cues} seats={seats} onCueDone={onCueDone} />
        <div class="table-side">{badge('right')}</div>
      </div>
      <StatusStrip view={view} seats={seats} />
      {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
      {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
      {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
      {view.mustPlayTrump && (
        <p class="hint" data-testid="must-play-trump">
          You called — you must play a trump card.
        </p>
      )}
      <TurnTimer anchor={state.turnAnchor} now={now} />
      <div class="table-bottom">
        {badge('bottom')}
        <HandFan
          hand={view.hand}
          legal={state.legal}
          pending={state.pending !== null}
          myTrumpCard={view.myTrumpCard}
          onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
        />
      </div>
      <Toasts toasts={state.toasts} onExpire={onToastExpire} />
      {overlay}
    </main>
  );
}
```

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing (incl. Task 8's render tests against the grown TableView).
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/components/BidSheet.tsx packages/web/src/components/TrumpPicker.tsx packages/web/src/components/CallTrumpButton.tsx packages/web/src/components/Card.tsx packages/web/src/screens/Table.tsx packages/web/tests/interactions.test.tsx
git commit -m "feat(web): bid, trump, play, and call-trump interactions"
```

---
### Task 10: Overlays, match end, profile

**Files:**
- Create: `packages/web/src/components/HandResult.tsx`, `packages/web/src/components/MatchEnd.tsx`
- Modify: `packages/web/src/screens/Profile.tsx` (full replacement — real profile)
- Modify: `packages/web/src/screens/Table.tsx` (full replacement below — endgame wiring)
- Test: `packages/web/tests/endgame.test.tsx`, `packages/web/tests/profile.test.tsx`

**Interfaces:**
- Consumes: Tasks 4/8/9 surfaces; `HandResult` type from `@kerala28/engine`; `isFormat` (Task 2); `clearSession` (Task 6).
- Produces (Task 12 renders TableView with the grown prop set):

```ts
export function HandResult(props: { cue: Cue | null; seats: SeatInfo[] | null; view: SeatView; onDismiss(id: number): void });
export const SAVE_PROMPT_KEY = 'k28.saveprompt.v1';
export function MatchEnd(props: {
  view: SeatView; showSavePrompt: boolean;
  onRematch(): void; onHome(): void; onSaveStats(): void; onDismissSave(): void;
});
// TableViewProps gains: onRematch(): void; onHomeAfterMatch(): void; showSavePrompt: boolean;
//                       onSaveStats(): void; onDismissSave(): void;
```

Binding behaviors: HandResult renders from the `hand_scored` cue (bid, made/failed, a "doubled (cut rule)" badge when `cot && !made`, signed deltas) and its Continue button is what dismisses that cue (TrickArea deliberately leaves it alone); MatchEnd shows the winner via **either** ending — first to `+target`, or the **cut rule** (`scores[loser] <= -target` → explicit "cut" copy); "Rematch" is honestly labeled — it creates a **new** table with the same format (`view.target` IS the format: the server calls `createGame(format)` with target = format) and re-fills bots when the finished table was a bot game (no same-seats server primitive exists yet — the same-seats swap is a tracked hard v1-completion dependency owned by `2026-07-11-v1-completion-emotes-e2e.md` Task 5, which also updates this task's rematch tests; see Global Constraints); the guest "Save your stats?" prompt appears only after a completed match, only on the Supabase build for anonymous users, with a persistent dismiss (`k28.saveprompt.v1`); Profile shows `/api/me` records/ratings with em-dash empty states, handle editing, and the upgrade-in-place form.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/endgame.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { HandResult } from '../src/components/HandResult';
import { MatchEnd, SAVE_PROMPT_KEY } from '../src/components/MatchEnd';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { mkSeats, mkView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

describe('HandResult overlay', () => {
  const cueOf = (result: import('@kerala28/engine').HandResult) => ({
    id: 7,
    event: { type: 'hand_scored' as const, result },
  });

  it('made bid: bidder, bid, points, positive delta', () => {
    const onDismiss = vi.fn();
    render(
      <HandResult
        cue={cueOf({ hand: 1, bidder: 0, bid: 16, points: 19, made: true, delta: 1, cot: false })}
        seats={mkSeats()}
        view={mkView()}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByTestId('hand-result').textContent).toContain('Bid made');
    expect(screen.getByText(/You bid 16 and took 19 points/)).toBeTruthy();
    expect(screen.getByTestId('hand-delta').textContent).toBe('Your team +1 game point');
    act(() => screen.getByText('Continue').click());
    expect(onDismiss).toHaveBeenCalledWith(7);
  });

  it('failed bid with cot: doubled badge and negative delta', () => {
    render(
      <HandResult
        cue={cueOf({ hand: 2, bidder: 1, bid: 20, points: 11, made: false, delta: -2, cot: true })}
        seats={mkSeats()}
        view={mkView()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByTestId('hand-result').textContent).toContain('Bid failed');
    expect(screen.getByTestId('cot-badge').textContent).toContain('doubled');
    expect(screen.getByTestId('hand-delta').textContent).toBe('Their team -2 game points');
  });

  it('renders nothing without a hand_scored cue', () => {
    const { container } = render(<HandResult cue={null} seats={mkSeats()} view={mkView()} onDismiss={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('MatchEnd overlay', () => {
  const base = { onRematch: vi.fn(), onHome: vi.fn(), onSaveStats: vi.fn(), onDismissSave: vi.fn() };

  it('normal +target win', () => {
    render(
      <MatchEnd view={mkView({ winner: 0, scores: [6, 2], target: 6, phase: 'match_complete' })} showSavePrompt={false} {...base} />,
    );
    expect(screen.getByTestId('match-end').textContent).toContain('You win');
    expect(screen.getByTestId('match-end-copy').textContent).toBe('First to 6: final score 6 : 2.');
  });

  it('cut ending: explicit −target copy (spec §10)', () => {
    render(
      <MatchEnd view={mkView({ winner: 0, scores: [2, -6], target: 6, phase: 'match_complete' })} showSavePrompt={false} {...base} />,
    );
    expect(screen.getByTestId('match-end-copy').textContent).toBe(
      'Cut! They fell to -6 — reaching -6 ends the match.',
    );
  });

  it('losing side sees the loss and the cut copy from their side', () => {
    render(
      <MatchEnd
        view={mkView({ seat: 1, winner: 0, scores: [2, -6], target: 6, phase: 'match_complete' })}
        showSavePrompt={false}
        {...base}
      />,
    );
    expect(screen.getByTestId('match-end').textContent).toContain('You lose');
    expect(screen.getByTestId('match-end-copy').textContent).toBe(
      'Cut! You fell to -6 — reaching -6 ends the match.',
    );
  });

  // INTERIM until the same-seats primitive lands (companion plan
  // 2026-07-11-v1-completion-emotes-e2e.md Task 5, which updates this test).
  it('rematch button is honestly labeled (new table)', () => {
    const onRematch = vi.fn();
    render(
      <MatchEnd view={mkView({ winner: 1, scores: [1, 3], target: 3, phase: 'match_complete' })} showSavePrompt={false} {...base} onRematch={onRematch} />,
    );
    const btn = screen.getByText(/Rematch/);
    expect(btn.textContent).toContain('new table');
    act(() => btn.click());
    expect(onRematch).toHaveBeenCalled();
  });

  it('save-stats prompt renders only when showSavePrompt', () => {
    const view = mkView({ winner: 0, scores: [1, 0], target: 1, phase: 'match_complete' });
    const { rerender } = render(<MatchEnd view={view} showSavePrompt={false} {...base} />);
    expect(screen.queryByTestId('save-stats')).toBeNull();
    rerender(<MatchEnd view={view} showSavePrompt={true} {...base} />);
    expect(screen.getByTestId('save-stats').textContent).toContain('Save your stats?');
  });
});

// ---- controller wiring ----

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

const guestTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};

const supabaseAnonTokens: TokenProvider = {
  ...guestTokens,
  kind: 'supabase',
  upgrade: { available: true, withEmail: async () => ({ ok: true }), setHandle: async () => ({ ok: true }) },
};

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEXT77', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p', handle: 'You', isAnonymous: true, records: [], ratings: [] },
    })),
    ...over,
  };
}

async function mountFinished(api: Api, tokens: TokenProvider, sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
  const navigate = vi.fn();
  render(
    <Table code="ABC234" api={api} tokens={tokens} createSocket={() => sock} navigate={navigate} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  act(() => {
    sock.onStatus!({ kind: 'open', epoch: 1 });
    sock.onMessage!(stateMsg(mkView({ phase: 'match_complete', winner: 0, scores: [1, 0], target: 1 })), 1);
  });
  return { navigate, sock };
}

describe('Table endgame wiring', () => {
  // INTERIM until the same-seats primitive lands (companion plan Task 5).
  it('Rematch: clears session, creates same-format table, re-fills bots (bot game), navigates', async () => {
    const api = stubApi();
    const { navigate } = await mountFinished(api, guestTokens);
    act(() => screen.getByText(/Rematch/).click());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEXT77' }));
    expect(api.createTable).toHaveBeenCalledWith(1); // view.target === format
    expect(api.fillBots).toHaveBeenCalledWith('NEXT77'); // fixtures: 3 bot opponents
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'NEXT77', seat: 0 });
  });

  it('Home after match clears the session (no stale rejoin banner)', async () => {
    const { navigate } = await mountFinished(stubApi(), guestTokens);
    act(() => screen.getByTestId('match-end-home').click());
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  });

  it('save prompt: supabase+anonymous only, persistent dismiss', async () => {
    await mountFinished(stubApi(), supabaseAnonTokens);
    const prompt = await screen.findByTestId('save-stats');
    expect(prompt).toBeTruthy();
    act(() => screen.getByText('Not now').click());
    expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBe('1');
    expect(screen.queryByTestId('save-stats')).toBeNull();
  });

  it('no save prompt on the guest build (nothing to upgrade to)', async () => {
    await mountFinished(stubApi(), guestTokens);
    expect(screen.getByTestId('match-end')).toBeTruthy();
    expect(screen.queryByTestId('save-stats')).toBeNull();
  });
});
```

`packages/web/tests/profile.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Api, MeProfile } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { Profile } from '../src/screens/Profile';

function tokensWith(upgradeAvailable: boolean): TokenProvider {
  return {
    kind: upgradeAvailable ? 'supabase' : 'guest',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'You',
    upgrade: {
      available: upgradeAvailable,
      withEmail: vi.fn(async () => ({ ok: true as const })),
      setHandle: vi.fn(async () => ({ ok: true as const })),
    },
  };
}

const baseMe: MeProfile = {
  playerId: 'p1',
  handle: 'Guest-7K2M',
  isAnonymous: true,
  records: [{ context: 'bot', wins: 3, losses: 1 }],
  ratings: [{ format: 3, rating: 1522.4, rd: 180 }],
};

function apiWith(getMe: Api['getMe']): Api {
  const fail = async () => ({ ok: false as const, error: 'unknown' as const });
  return { createTable: fail, joinTable: fail, fillBots: fail, getMe };
}
const apiOk = (over: Partial<MeProfile> = {}): Api =>
  apiWith(async () => ({ ok: true, value: { ...baseMe, ...over } }));
const apiFail = (): Api => apiWith(async () => ({ ok: false, error: 'network' }));

describe('Profile', () => {
  it('renders records and ratings from /api/me', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    const records = await screen.findByTestId('records');
    expect(records.textContent).toContain('bot');
    expect(records.textContent).toContain('3');
    expect(records.textContent).toContain('1');
    expect(screen.getByTestId('ratings').textContent).toContain('Short match: 1522');
    expect(screen.getByTestId('ratings').textContent).toContain('Full match: Unrated');
  });

  it('em-dash empty states for missing record contexts', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    const records = await screen.findByTestId('records');
    expect(records.textContent).toContain('—'); // private/ranked rows empty
  });

  it('guest build: device-local note, no handle edit, no upgrade form', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    expect(screen.getByText(/lives on this device/)).toBeTruthy();
    expect(screen.queryByLabelText('Display handle')).toBeNull();
    expect(screen.queryByTestId('upgrade-form')).toBeNull();
  });

  it('supabase anonymous: handle edit saves via setHandle; upgrade form calls withEmail', async () => {
    const tokens = tokensWith(true);
    render(<Profile api={apiOk()} tokens={tokens} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    const handleInput = screen.getByLabelText('Display handle') as HTMLInputElement;
    act(() => {
      handleInput.value = 'Ajish';
      handleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Save').click());
    await waitFor(() => expect(tokens.upgrade.setHandle).toHaveBeenCalledWith('Ajish'));

    const email = screen.getByLabelText('Email') as HTMLInputElement;
    const pw = screen.getByLabelText('Password') as HTMLInputElement;
    act(() => {
      email.value = 'a@b.c';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      pw.value = 'password1';
      pw.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Create account').click());
    await waitFor(() => expect(tokens.upgrade.withEmail).toHaveBeenCalledWith('a@b.c', 'password1'));
    expect((await screen.findByRole('status')).textContent).toContain('carries over'); // no visible reset
  });

  it('load failure shows friendly copy', async () => {
    render(<Profile api={apiFail()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Network problem/);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/endgame.test.tsx tests/profile.test.tsx`
Expected: FAIL — `HandResult`/`MatchEnd` modules not found; Profile stub has no records UI.

- [ ] **Step 3: Implement the overlays**

`packages/web/src/components/HandResult.tsx`:

```tsx
import { teamOf, type SeatView } from '@kerala28/engine';
import type { SeatInfo } from '../protocol';
import type { Cue } from '../tableStore';

export interface HandResultProps {
  cue: Cue | null;
  seats: SeatInfo[] | null;
  view: SeatView;
  onDismiss(id: number): void;
}

/** Hand summary overlay, driven by the hand_scored cue (TrickArea leaves that
 *  cue for us; Continue dismisses it and lets the cue queue flow on). Shows
 *  bid, made/failed, the cut-rule "doubled" badge, and the signed game-point
 *  delta from the viewer's perspective. */
export function HandResult({ cue, seats, view, onDismiss }: HandResultProps) {
  if (cue === null || cue.event.type !== 'hand_scored') return null;
  const r = cue.event.result;
  const bidderName =
    r.bidder === view.seat ? 'You' : (seats?.find((s) => s.seat === r.bidder)?.handle ?? `Seat ${r.bidder}`);
  const mine = teamOf(r.bidder) === teamOf(view.seat);
  const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
  const unit = Math.abs(r.delta) === 1 ? 'game point' : 'game points';
  return (
    <div class="overlay" data-testid="hand-result">
      <h2>
        {r.made ? 'Bid made' : 'Bid failed'}
        {r.cot && !r.made && (
          <span class="seat-chip" data-testid="cot-badge">
            {' '}
            doubled (cut rule)
          </span>
        )}
      </h2>
      <p>
        {bidderName} bid {r.bid} and took {r.points} points.
      </p>
      <p data-testid="hand-delta">
        {mine ? 'Your team' : 'Their team'} {signed} {unit}
      </p>
      <button class="btn primary" onClick={() => onDismiss(cue.id)}>
        Continue
      </button>
    </div>
  );
}
```

`packages/web/src/components/MatchEnd.tsx`:

```tsx
import { teamOf, type SeatView, type Team } from '@kerala28/engine';

export const SAVE_PROMPT_KEY = 'k28.saveprompt.v1';

export interface MatchEndProps {
  view: SeatView;
  showSavePrompt: boolean;
  onRematch(): void;
  onHome(): void;
  onSaveStats(): void;
  onDismissSave(): void;
}

/** Match-complete overlay. Two honest endings: first-to-+target, or the cut
 *  rule (a team falling to −target loses immediately) — the copy names which
 *  one happened. INTERIM: "Rematch" creates a NEW table with the same format —
 *  no same-seats primitive exists server-side yet. Same-seats rematch is a
 *  tracked hard v1-completion dependency (research §4.4, core social loop),
 *  owned by plans/2026-07-11-v1-completion-emotes-e2e.md Task 5, which swaps
 *  this button to keep the same 4 seats. */
export function MatchEnd({ view, showSavePrompt, onRematch, onHome, onSaveStats, onDismissSave }: MatchEndProps) {
  if (view.winner === null) return null;
  const myTeam = teamOf(view.seat);
  const won = view.winner === myTeam;
  const loser = (1 - view.winner) as Team;
  const cut = view.scores[loser] <= -view.target;
  return (
    <div class="overlay match-end" data-testid="match-end">
      <h2>{won ? 'You win!' : 'You lose'}</h2>
      <p data-testid="match-end-copy">
        {cut
          ? `Cut! ${loser === myTeam ? 'You' : 'They'} fell to ${view.scores[loser]} — reaching -${view.target} ends the match.`
          : `First to ${view.target}: final score ${view.scores[0]} : ${view.scores[1]}.`}
      </p>
      <button class="btn primary" onClick={onRematch}>
        Rematch (new table, same format)
      </button>
      <button class="btn" data-testid="match-end-home" onClick={onHome}>
        Home
      </button>
      {showSavePrompt && (
        <div class="save-stats" data-testid="save-stats">
          <p>Save your stats? Add an email — your record carries over to the account.</p>
          <button class="btn accent" onClick={onSaveStats}>
            Save my stats
          </button>
          <button class="btn ghost" onClick={onDismissSave}>
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Replace `screens/Profile.tsx`**

```tsx
import { useEffect, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type MeProfile } from '../api';
import type { TokenProvider } from '../auth';
import { FORMATS } from '../format';
import type { Route } from '../router';

export interface ProfileProps {
  api: Api;
  tokens: TokenProvider;
  navigate(r: Route): void;
}

/** Minimal v1 profile: /api/me records + ratings with honest empty states,
 *  handle edit and email upgrade on the Supabase build (upgrade-in-place —
 *  same playerId, history carries over, no visible reset). */
export function Profile({ api, tokens, navigate }: ProfileProps) {
  const [me, setMe] = useState<MeProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setMe(r.value);
        setHandle(r.value.handle);
      } else {
        setLoadError(apiErrorCopy(r.error));
      }
    });
  }, []);

  const saveHandle = async (): Promise<void> => {
    const r = await tokens.upgrade.setHandle(handle.trim());
    setNotice(r.ok ? 'Handle saved — it applies from your next game.' : (r.message ?? 'Could not save the handle.'));
  };

  const upgradeAccount = async (): Promise<void> => {
    const r = await tokens.upgrade.withEmail(email.trim(), password);
    setNotice(
      r.ok
        ? 'Account saved — same identity, your record carries over.'
        : (r.message ?? 'Could not save the account.'),
    );
  };

  return (
    <main class="screen profile">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
      <h1>Profile</h1>
      {loadError !== null && (
        <p class="error" role="alert">
          {loadError}
        </p>
      )}
      {me === null && loadError === null && <p role="status">Loading…</p>}
      {me !== null && (
        <>
          <section class="profile-identity">
            <h2>{me.handle}</h2>
            {tokens.upgrade.available ? (
              <div class="handle-edit">
                <label for="handle-input">Display handle</label>
                <input
                  id="handle-input"
                  value={handle}
                  maxLength={24}
                  onInput={(e) => setHandle((e.target as HTMLInputElement).value)}
                />
                <button class="btn" onClick={() => void saveHandle()}>
                  Save
                </button>
              </div>
            ) : (
              <p class="muted">Guest identity — your record lives on this device.</p>
            )}
          </section>
          <section>
            <h2>Record</h2>
            <table class="records" data-testid="records">
              <thead>
                <tr>
                  <th>Games</th>
                  <th>W</th>
                  <th>L</th>
                </tr>
              </thead>
              <tbody>
                {(['bot', 'private', 'ranked'] as const).map((ctx) => {
                  const row = me.records.find((r) => r.context === ctx);
                  return (
                    <tr key={ctx}>
                      <td>{ctx}</td>
                      <td>{row !== undefined ? row.wins : '—'}</td>
                      <td>{row !== undefined ? row.losses : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <section>
            <h2>Ratings</h2>
            <ul data-testid="ratings">
              {([3, 6] as const).map((f) => {
                const row = me.ratings.find((r) => r.format === f);
                const label = FORMATS.find((x) => x.format === f)?.label ?? `Format ${f}`;
                return (
                  <li key={f}>
                    {label}: {row !== undefined ? Math.round(row.rating) : 'Unrated'}
                  </li>
                );
              })}
            </ul>
          </section>
          {tokens.upgrade.available && me.isAnonymous && (
            <section class="upgrade" data-testid="upgrade-form">
              <h2>Save your stats</h2>
              <p class="muted">Add an email — same identity, your record carries over.</p>
              <label for="email-input">Email</label>
              <input id="email-input" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
              <label for="password-input">Password</label>
              <input
                id="password-input"
                type="password"
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              />
              <button
                class="btn primary"
                disabled={email.trim().length === 0 || password.length < 8}
                onClick={() => void upgradeAccount()}
              >
                Create account
              </button>
            </section>
          )}
          {notice !== null && <p role="status">{notice}</p>}
        </>
      )}
      <div class="ad-headroom" aria-hidden="true" />
    </main>
  );
}
```

- [ ] **Step 5: Replace `screens/Table.tsx` with the endgame-wired version**

Full replacement — the Task 9 file plus: imports (`HandResult`, `MatchEnd`/`SAVE_PROMPT_KEY`, `clearSession`, `isFormat`/`Format`), controller endgame state/handlers, and TableView's new props + overlay rendering. The complete new file:

```tsx
import type { Move } from '@kerala28/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { isFormat, type Format } from '../format';
import { clientMove } from '../protocol';
import type { Route } from '../router';
import { clearSession, loadSession, saveSession } from '../session';
import type { GameSocket, SocketStatus } from '../socket';
import { createStore, useStore } from '../store';
import { initialTableState, reduceTable, type TableInput, type TableUiState } from '../tableStore';
import { seatAt, type TablePos } from '../seats';
import { BidSheet } from '../components/BidSheet';
import { CallTrumpButton } from '../components/CallTrumpButton';
import { ConnectionOverlay } from '../components/ConnectionOverlay';
import { HandFan } from '../components/HandFan';
import { HandResult } from '../components/HandResult';
import { MatchEnd, SAVE_PROMPT_KEY } from '../components/MatchEnd';
import { SeatBadge } from '../components/SeatBadge';
import { StatusStrip } from '../components/StatusStrip';
import { Toasts } from '../components/Toasts';
import { TrickArea } from '../components/TrickArea';
import { TrumpPicker } from '../components/TrumpPicker';
import { TurnTimer } from '../components/TurnTimer';
import { WaitingPanel } from '../components/WaitingPanel';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
  now?: () => number;
  isOnline?: () => boolean;
}

function statusToConn(st: SocketStatus): 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' {
  if (st.kind === 'terminal') return st.reason === 'replaced' ? 'replaced' : 'closed';
  return st.kind;
}

export function Table(props: TableProps) {
  const { code, api, tokens, createSocket, navigate, now = Date.now } = props;
  const store = useMemo(() => createStore<TableUiState>(initialTableState), [code]);
  const sockRef = useRef<GameSocket | null>(null);
  const [joinError, setJoinError] = useState<ApiErrorCode | null>(null);
  const [anonForPrompt, setAnonForPrompt] = useState<boolean | null>(null);
  const [saveDismissed, setSaveDismissed] = useState(() => localStorage.getItem(SAVE_PROMPT_KEY) !== null);

  const dispatch = (input: TableInput): void => store.update((s) => reduceTable(s, input));

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const sess = loadSession();
      if (sess === null || sess.tableId !== code) {
        const joined = await api.joinTable(code);
        if (disposed) return;
        if (!joined.ok) {
          setJoinError(joined.error);
          return;
        }
        saveSession({ tableId: joined.value.tableId, seat: joined.value.seat });
      }
      if (disposed) return;
      const sock = createSocket(code);
      sockRef.current = sock;
      sock.onMessage = (msg, epoch) => dispatch({ kind: 'msg', epoch, at: now(), msg });
      sock.onStatus = (st) => dispatch({ kind: 'conn', epoch: st.epoch, at: now(), status: statusToConn(st) });
      sock.connect();
    })();
    const fastReconnect = (): void => sockRef.current?.reconnectNow();
    window.addEventListener('online', fastReconnect);
    document.addEventListener('visibilitychange', fastReconnect);
    return () => {
      disposed = true;
      window.removeEventListener('online', fastReconnect);
      document.removeEventListener('visibilitychange', fastReconnect);
      sockRef.current?.close();
      sockRef.current = null;
    };
  }, [code]);

  const state = useStore(store);
  const winner = state.view?.winner ?? null;

  // "Save your stats?" gating: only the Supabase build (guest tokens have no
  // upgrade path), only anonymous users, only after a completed match, with a
  // persistent per-device dismiss.
  useEffect(() => {
    if (winner === null || !tokens.upgrade.available || anonForPrompt !== null || saveDismissed) return;
    void api.getMe().then((r) => setAnonForPrompt(r.ok ? r.value.isAnonymous : false));
  }, [winner]);

  const sendMove = (move: Move): void => {
    const s = store.get();
    if (s.pending !== null || s.conn !== 'open') return;
    if (sockRef.current?.send(clientMove(move))) dispatch({ kind: 'moveSent', move });
  };

  const rematch = async (): Promise<void> => {
    const s = store.get();
    const view = s.view;
    if (view === null) return;
    const fmt: Format = isFormat(view.target) ? view.target : 1; // target === format (createGame(format))
    const wasBotGame = (s.seats ?? []).every((x) => x.seat === view.seat || x.isBot || !x.occupied);
    clearSession();
    const created = await api.createTable(fmt);
    if (!created.ok) return;
    saveSession({ tableId: created.value.tableId, seat: created.value.seat });
    if (wasBotGame) await api.fillBots(created.value.tableId);
    navigate({ name: 'table', code: created.value.tableId });
  };

  const homeAfterMatch = (): void => {
    clearSession(); // the match is over — no stale rejoin banner
    navigate({ name: 'home' });
  };

  const dismissSave = (): void => {
    localStorage.setItem(SAVE_PROMPT_KEY, '1');
    setSaveDismissed(true);
  };

  if (joinError !== null) {
    return (
      <main class="screen">
        <h1>Table {code}</h1>
        <p class="error" role="alert">
          {apiErrorCopy(joinError)}
        </p>
        <button class="btn" onClick={() => navigate({ name: 'home' })}>
          Home
        </button>
      </main>
    );
  }

  return (
    <TableView
      state={state}
      code={code}
      onMove={sendMove}
      onFillBots={() => void props.api.fillBots(code)}
      onLeave={() => navigate({ name: 'home' })}
      onTakeOver={() => sockRef.current?.reconnectNow()}
      onCueDone={(id) => dispatch({ kind: 'cueDone', id })}
      onToastExpire={(id) => dispatch({ kind: 'toastExpired', id })}
      onRematch={() => void rematch()}
      onHomeAfterMatch={homeAfterMatch}
      showSavePrompt={tokens.upgrade.available && anonForPrompt === true && !saveDismissed}
      onSaveStats={() => navigate({ name: 'profile' })}
      onDismissSave={dismissSave}
      isOnline={props.isOnline}
      now={props.now}
    />
  );
}

export interface TableViewProps {
  state: TableUiState;
  code: string;
  onMove(move: Move): void;
  onFillBots(): void;
  onLeave(): void;
  onTakeOver(): void;
  onCueDone(id: number): void;
  onToastExpire(id: number): void;
  onRematch(): void;
  onHomeAfterMatch(): void;
  showSavePrompt: boolean;
  onSaveStats(): void;
  onDismissSave(): void;
  isOnline?: () => boolean;
  now?: () => number;
}

export function TableView(props: TableViewProps) {
  const { state, code, onMove, onFillBots, onLeave, onTakeOver, onCueDone, onToastExpire } = props;
  const isOnline = props.isOnline ?? (() => navigator.onLine);
  const now = props.now ?? Date.now;
  const { view, seats } = state;

  const overlay = (
    <ConnectionOverlay
      conn={state.conn}
      reconnectingSince={state.reconnectingSince}
      offline={!isOnline()}
      onTakeOver={onTakeOver}
      onLeave={onLeave}
      now={now}
    />
  );

  if (view === null) {
    return (
      <main class="screen table-screen">
        <WaitingPanel code={code} seats={seats} onFillBots={onFillBots} onLeave={onLeave} />
        {overlay}
      </main>
    );
  }

  const self = view.seat;
  const badge = (pos: TablePos) => {
    const seat = seatAt(self, pos);
    const info = seats?.find((s) => s.seat === seat) ?? null;
    if (info === null) return null;
    return (
      <SeatBadge
        info={info}
        cards={view.handCounts[seat]}
        isTurn={view.turn === seat && view.phase !== 'match_complete'}
        isSelf={seat === self}
      />
    );
  };

  return (
    <main class="screen table-screen">
      <div class="table-top">{badge('top')}</div>
      <div class="table-mid">
        <div class="table-side">{badge('left')}</div>
        <TrickArea self={self} trick={view.trick} cues={state.cues} seats={seats} onCueDone={onCueDone} />
        <div class="table-side">{badge('right')}</div>
      </div>
      <StatusStrip view={view} seats={seats} />
      {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
      {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
      {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
      {view.mustPlayTrump && (
        <p class="hint" data-testid="must-play-trump">
          You called — you must play a trump card.
        </p>
      )}
      <TurnTimer anchor={state.turnAnchor} now={now} />
      <div class="table-bottom">
        {badge('bottom')}
        <HandFan
          hand={view.hand}
          legal={state.legal}
          pending={state.pending !== null}
          myTrumpCard={view.myTrumpCard}
          onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
        />
      </div>
      <Toasts toasts={state.toasts} onExpire={onToastExpire} />
      {view.winner === null && (
        <HandResult
          cue={state.cues.find((c) => c.event.type === 'hand_scored') ?? null}
          seats={seats}
          view={view}
          onDismiss={onCueDone}
        />
      )}
      {view.winner !== null && (
        <MatchEnd
          view={view}
          showSavePrompt={props.showSavePrompt}
          onRematch={props.onRematch}
          onHome={props.onHomeAfterMatch}
          onSaveStats={props.onSaveStats}
          onDismissSave={props.onDismissSave}
        />
      )}
      {overlay}
    </main>
  );
}
```

**Ripple fix for earlier tests:** Task 8's `tests/table-render.test.tsx` renders `TableView` directly, and its helper's prop object lacks the five new required props. In `tests/table-render.test.tsx`, replace the `renderTable` helper with exactly this (the five new attributes are inserted immediately after the `isOnline={() => true}` line and before `{...props}`, so per-test overrides still win; everything else is unchanged from Task 8):

```tsx
function renderTable(over: Partial<TableUiState>, props: Partial<Parameters<typeof TableView>[0]> = {}) {
  const noop = (): void => undefined;
  return render(
    <TableView
      state={uiState(over)}
      code="ABC234"
      onMove={noop}
      onFillBots={noop}
      onLeave={noop}
      onTakeOver={noop}
      onCueDone={noop}
      onToastExpire={noop}
      isOnline={() => true}
      onRematch={noop}
      onHomeAfterMatch={noop}
      showSavePrompt={false}
      onSaveStats={noop}
      onDismissSave={noop}
      {...props}
    />,
  );
}
```

No other file needs touching: `tests/how-to-play.test.tsx` is written later (Task 12) against this final signature, and `tests/interactions.test.tsx` mounts the `Table` controller, not `TableView`. Modify `tests/table-render.test.tsx` accordingly in this task and stage it.

- [ ] **Step 6: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/web test` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.

```bash
git add packages/web/src/components/HandResult.tsx packages/web/src/components/MatchEnd.tsx packages/web/src/screens/Profile.tsx packages/web/src/screens/Table.tsx packages/web/tests/endgame.test.tsx packages/web/tests/profile.test.tsx packages/web/tests/table-render.test.tsx
git commit -m "feat(web): hand result, match end, and profile screens"
```

---
### Task 11: PWA — manifest, service worker, boundary-gated updates

**Files:**
- Create: `packages/web/public/manifest.webmanifest`, `packages/web/public/icons/icon.svg`, `packages/web/public/icons/maskable.svg`
- Create: `packages/web/src/sw-pure.ts`, `packages/web/src/sw.ts`, `packages/web/src/sw-register.ts`
- Create: `packages/web/scripts/build-sw.mjs`, `packages/web/scripts/build-sw.d.mts`
- Modify: `packages/web/vite.config.ts` (full replacement — adds the sw build entry), `packages/web/index.html` (manifest/icon links), `packages/web/src/main.tsx` (registerSw call), `packages/web/src/app.tsx` (full replacement — update gate + offline banner), `packages/web/src/screens/Table.tsx` (two exact insertions — gate publishing + skew reload), `packages/web/package.json` (build script)
- Test: `packages/web/tests/sw-pure.test.ts`, `packages/web/tests/sw-register.test.ts`, `packages/web/tests/build-sw.test.ts`, `packages/web/tests/update-gate.test.tsx` (NEW — real `<Table/>` gate-wiring integration), `packages/web/tests/app.test.tsx` (full replacement — real `<App/>` gate-wiring integration)

**Interfaces:**
- Consumes: `Store`/`createStore` (Task 6), routes (Task 7), `TableUiState.protocolSkew` (Task 6); the integration tests additionally consume the real `Table` (Task 10 signature) and the `tests/fixtures/server-msgs.ts` fixtures (Task 6).
- Produces:

```ts
// src/sw-pure.ts (pure — no side effects, unit-tested)
export type FetchClass = 'shell' | 'asset' | 'network';
export function classifyRequest(url: string, origin: string): FetchClass;
export type GateRoute = 'home' | 'how' | 'profile' | 'queue' | 'table';
export interface UpdateGateState { route: GateRoute; phase: 'bidding' | 'trump_selection' | 'playing' | 'match_complete' | null }
export function canApplyUpdate(s: UpdateGateState): boolean;

// src/sw-register.ts
export interface UpdateState { ready: boolean; applying: boolean }
export const updateStore: Store<UpdateState>;
export const gateStore: Store<UpdateGateState>;
export interface WaitingWorkerLike { postMessage(msg: unknown): void }
export interface RegistrationLike {
  waiting: WaitingWorkerLike | null;
  installing: (WaitingWorkerLike & { state: string; addEventListener(t: 'statechange', fn: () => void): void }) | null;
  addEventListener(t: 'updatefound', fn: () => void): void;
}
export function watchRegistration(reg: RegistrationLike, store?: Store<UpdateState>): void;
export function maybeApplyUpdate(reg: { waiting: WaitingWorkerLike | null }, gate: UpdateGateState, store?: Store<UpdateState>): boolean;
export function maybeReloadForSkew(skew: boolean, gate: UpdateGateState, reload?: () => void): boolean;
export function registerSw(): void;

// scripts/build-sw.mjs (declared by build-sw.d.mts)
export function collectAssets(distDir: string): string[];
export function stampSw(swSource: string, assets: string[]): string;
```

Policy (Global Constraint, spec §7): the SW **never** calls `skipWaiting()` on install; a waiting worker flips `updateStore.ready`; `canApplyUpdate` allows activation only on home/how/profile, or a table with `phase === null` (pre-game) or `'match_complete'` — **never mid-hand, never mid-queue**. Protocol skew (`v !== 1`, latched by reducer L6) routes through the **same gate** via `maybeReloadForSkew`. Fetch policy: cache-first for content-hashed `/assets/*`, network-first-fallback-cache for the shell, **never intercept `/api/*` or cross-origin** (WS upgrades never hit the fetch handler anyway). The SW is a **module** worker built as a second Vite entry that must come out of the build **self-contained (no static imports)** — with multiple rollup inputs, any module shared with the `main` graph gets hoisted into a separate chunk, so `sw.ts` inlines its own copy of `classifyRequest` instead of importing `sw-pure.ts` (the contract stays unit-tested against the identical `sw-pure.ts` export); `scripts/build-sw.mjs` stamps the built `dist/sw.js` with the hashed asset list + a build id after `vite build` **and hard-fails if `dist/sw.js` contains any static `import`**, so drift is caught at build time rather than assumed.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/sw-pure.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { canApplyUpdate, classifyRequest, type UpdateGateState } from '../src/sw-pure';

const ORIGIN = 'https://kerala28.example';

describe('classifyRequest truth table', () => {
  it.each([
    ['cross-origin', 'https://elsewhere.example/x.js', 'network'],
    ['supabase auth', 'https://ltpsgndxoyqoojrrqmer.supabase.co/auth/v1/token', 'network'],
    ['api route', `${ORIGIN}/api/tables/ABC234/join`, 'network'],
    ['api guest', `${ORIGIN}/api/guest`, 'network'],
    ['the worker itself', `${ORIGIN}/sw.js`, 'network'],
    ['hashed asset', `${ORIGIN}/assets/index-Ab12Cd34.js`, 'asset'],
    ['hashed css', `${ORIGIN}/assets/index-Ef56Gh78.css`, 'asset'],
    ['navigation root', `${ORIGIN}/`, 'shell'],
    ['index.html', `${ORIGIN}/index.html`, 'shell'],
    ['manifest', `${ORIGIN}/manifest.webmanifest`, 'shell'],
    ['icons', `${ORIGIN}/icons/icon.svg`, 'shell'],
    ['unparseable', 'not a url', 'network'],
  ] as const)('%s → %s', (_name, url, expected) => {
    expect(classifyRequest(url, ORIGIN)).toBe(expected);
  });
});

describe('canApplyUpdate truth table — updates only between games', () => {
  const cases: [UpdateGateState, boolean][] = [
    [{ route: 'home', phase: null }, true],
    [{ route: 'how', phase: null }, true],
    [{ route: 'profile', phase: null }, true],
    [{ route: 'queue', phase: null }, false],            // never lose a queue slot to an update
    [{ route: 'table', phase: null }, true],             // pre-game waiting panel
    [{ route: 'table', phase: 'bidding' }, false],       // NEVER mid-hand
    [{ route: 'table', phase: 'trump_selection' }, false],
    [{ route: 'table', phase: 'playing' }, false],
    [{ route: 'table', phase: 'match_complete' }, true], // game boundary
  ];
  it.each(cases)('%o → %s', (state, expected) => {
    expect(canApplyUpdate(state)).toBe(expected);
  });
});
```

`packages/web/tests/sw-register.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/store';
import {
  maybeApplyUpdate,
  maybeReloadForSkew,
  watchRegistration,
  type RegistrationLike,
  type UpdateState,
} from '../src/sw-register';

function freshStore() {
  return createStore<UpdateState>({ ready: false, applying: false });
}

function fakeReg(withWaiting = false) {
  const listeners: Record<string, () => void> = {};
  const waiting = { postMessage: vi.fn() };
  const installing = {
    state: 'installing',
    postMessage: vi.fn(),
    listeners: {} as Record<string, () => void>,
    addEventListener(t: 'statechange', fn: () => void) {
      this.listeners[t] = fn;
    },
  };
  const reg: RegistrationLike & { fire(t: string): void; waitingRef: typeof waiting; installingRef: typeof installing } = {
    waiting: withWaiting ? waiting : null,
    installing,
    addEventListener: (t, fn) => {
      listeners[t] = fn;
    },
    fire: (t) => listeners[t]?.(),
    waitingRef: waiting,
    installingRef: installing,
  };
  return reg;
}

describe('watchRegistration', () => {
  it('an already-waiting worker flips ready immediately', () => {
    const store = freshStore();
    watchRegistration(fakeReg(true), store);
    expect(store.get().ready).toBe(true);
  });

  it('updatefound → statechange installed flips ready', () => {
    const store = freshStore();
    const reg = fakeReg(false);
    watchRegistration(reg, store);
    expect(store.get().ready).toBe(false);
    reg.fire('updatefound');
    reg.installingRef.state = 'installed';
    reg.installingRef.listeners['statechange']!();
    expect(store.get().ready).toBe(true);
  });
});

describe('maybeApplyUpdate — the boundary gate', () => {
  it('posts K28_SKIP_WAITING and flags applying only when ready AND the gate is open', () => {
    const store = freshStore();
    const reg = fakeReg(true);
    // not ready yet
    expect(maybeApplyUpdate(reg, { route: 'home', phase: null }, store)).toBe(false);
    store.set({ ready: true, applying: false });
    // ready but mid-hand → blocked
    expect(maybeApplyUpdate(reg, { route: 'table', phase: 'playing' }, store)).toBe(false);
    expect(reg.waitingRef.postMessage).not.toHaveBeenCalled();
    // ready at a boundary → applied
    expect(maybeApplyUpdate(reg, { route: 'table', phase: 'match_complete' }, store)).toBe(true);
    expect(reg.waitingRef.postMessage).toHaveBeenCalledWith({ type: 'K28_SKIP_WAITING' });
    expect(store.get().applying).toBe(true);
    // idempotent: applying blocks a second post
    expect(maybeApplyUpdate(reg, { route: 'home', phase: null }, store)).toBe(false);
  });
});

describe('maybeReloadForSkew — protocol skew shares the gate', () => {
  it('reloads only at a boundary', () => {
    const reload = vi.fn();
    expect(maybeReloadForSkew(true, { route: 'table', phase: 'playing' }, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(maybeReloadForSkew(true, { route: 'table', phase: 'match_complete' }, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(maybeReloadForSkew(false, { route: 'home', phase: null }, reload)).toBe(false);
  });
});
```

`packages/web/tests/build-sw.test.ts`:

```ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectAssets, stampSw } from '../scripts/build-sw.mjs';

function fixtureDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'k28-dist-'));
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, 'icons'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  writeFileSync(join(dir, 'sw.js'), 'sw-body-excluded-from-assets');
  writeFileSync(join(dir, 'assets', 'index-Ab12Cd34.js'), 'js');
  writeFileSync(join(dir, 'assets', 'index-Ef56Gh78.css'), 'css');
  writeFileSync(join(dir, 'icons', 'icon.svg'), '<svg/>');
  return dir;
}

describe('collectAssets', () => {
  it('returns only hashed /assets/* paths, sorted', () => {
    expect(collectAssets(fixtureDist())).toEqual(['/assets/index-Ab12Cd34.js', '/assets/index-Ef56Gh78.css']);
  });
});

describe('stampSw', () => {
  const minifiedish = 'const A=["__K28_ASSETS__"],C=`k28-__K28_BUILD__`;register(A,C);';

  it('replaces the asset token array and every build-id token, even minified/folded', () => {
    const out = stampSw(minifiedish, ['/assets/a.js', '/assets/b.css']);
    expect(out).toContain('["/assets/a.js","/assets/b.css"]');
    expect(out).not.toContain('__K28_ASSETS__');
    expect(out).not.toContain('__K28_BUILD__');
    expect(out).toMatch(/k28-[0-9a-f]{12}/);
  });

  it('is deterministic per asset list (build id = content hash)', () => {
    const a = stampSw(minifiedish, ['/assets/a.js']);
    const b = stampSw(minifiedish, ['/assets/a.js']);
    const c = stampSw(minifiedish, ['/assets/other.js']);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('throws loudly when the tokens are missing (guards against a broken build)', () => {
    expect(() => stampSw('no tokens here', ['/assets/a.js'])).toThrow(/token/);
  });

  it('throws when the built sw.js is not self-contained (Rollup hoisted a shared chunk)', () => {
    const chunked = 'import{classifyRequest as c}from"./assets/sw-pure-Ab12Cd34.js";const A=["__K28_ASSETS__"],C=`k28-__K28_BUILD__`;';
    expect(() => stampSw(chunked, ['/assets/a.js'])).toThrow(/self-contained/);
  });
});
```

Note: the fixture `sw.js` body is irrelevant to assertions — `collectAssets` must exclude non-`/assets/` files including `sw.js` itself.

The two files below are the **wiring integration tests** for the single safety-critical guarantee of this feature ("never reload mid-hand"). The unit tests above prove `canApplyUpdate`/`maybeApplyUpdate`/`maybeReloadForSkew` against hand-built fakes; these prove the *actual* plumbing — that mounting `<App/>` publishes the correct `GateRoute` into `gateStore` on real route changes (and never clobbers table routes), that App's effect drives `navigator.serviceWorker.getRegistration()` → `maybeApplyUpdate` for real, and that the real `<Table/>` publishes its server-snapshot phase into `gateStore`. A wiring typo (wrong field name, stale dependency array, App's non-table `gateStore.set` firing for table routes) fails here even though every unit test passes.

`packages/web/tests/app.test.tsx` (full replacement — Task 1 wrote the shell smoke test; it is kept as the first test):

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app';
import { gateStore, updateStore } from '../src/sw-register';

// The real Table controller joins tables and opens sockets on mount; these
// tests are about App's OWN gate wiring, so stub the screen. The real
// <Table/>'s gate publishing is covered by tests/update-gate.test.tsx.
vi.mock('../src/screens/Table', () => ({
  Table: () => <div data-testid="table-stub" />,
}));

const goto = (hash: string): void => {
  act(() => {
    location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  });
};

beforeEach(() => {
  localStorage.clear();
  gateStore.set({ route: 'home', phase: null });
  updateStore.set({ ready: false, applying: false });
});

afterEach(() => {
  goto('');
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

it('renders the Kerala28 shell', () => {
  render(<App />);
  expect(screen.getByText('Kerala28')).toBeTruthy();
});

describe('App publishes the update gate (integration — real router, real gateStore)', () => {
  it('mounting on a non-table route publishes it with phase null, and hash navigation tracks', async () => {
    render(<App />);
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'home', phase: null }));
    goto('#/how');
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'how', phase: null }));
  });

  it('table routes NEVER clobber the gate — the Table screen owns its phase', async () => {
    render(<App />);
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'home', phase: null }));
    // Sentinel simulating what a mounted mid-hand Table publishes; App's route
    // effect must leave it alone when navigating to a table route.
    act(() => gateStore.set({ route: 'table', phase: 'playing' }));
    goto('#/t/ABC234');
    await waitFor(() => expect(screen.getByTestId('table-stub')).toBeTruthy());
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'playing' }); // App did NOT reset it
  });
});

describe('App applies a ready update through the real registration chain', () => {
  function stubServiceWorker() {
    const postMessage = vi.fn();
    const registration = { waiting: { postMessage } };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: vi.fn(async () => registration), addEventListener: vi.fn() },
    });
    return { postMessage };
  }

  it('posts K28_SKIP_WAITING only at a boundary, never mid-hand', async () => {
    const { postMessage } = stubServiceWorker();
    render(<App />);
    // Mid-hand: the update becomes ready while the gate is closed → nothing posted.
    act(() => gateStore.set({ route: 'table', phase: 'playing' }));
    act(() => updateStore.set({ ready: true, applying: false }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0)); // flush any (wrong) async chain
    expect(postMessage).not.toHaveBeenCalled();
    // Boundary: match_complete opens the gate → the real effect runs
    // getRegistration → maybeApplyUpdate → skip-waiting post.
    act(() => gateStore.set({ route: 'table', phase: 'match_complete' }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'K28_SKIP_WAITING' }));
    expect(updateStore.get().applying).toBe(true);
  });
});
```

`packages/web/tests/update-gate.test.tsx`:

```tsx
import { render, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { gateStore, updateStore } from '../src/sw-register';
import { mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

const tokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};

function stubApi(): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEXT77', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p', handle: 'You', isAnonymous: true, records: [], ratings: [] },
    })),
  };
}

async function mountTable(sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 })); // pre-seated → no join call
  render(
    <Table code="ABC234" api={stubApi()} tokens={tokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

beforeEach(() => {
  localStorage.clear();
  gateStore.set({ route: 'home', phase: null });
  updateStore.set({ ready: false, applying: false });
});

describe('the REAL Table publishes its phase into the update gate (integration)', () => {
  it('mounting a table publishes route table / phase null (pre-game — gate open)', async () => {
    await mountTable();
    await waitFor(() => expect(gateStore.get()).toEqual({ route: 'table', phase: null }));
  });

  it('server snapshots drive the phase: mid-hand closes the gate, match_complete reopens it', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'playing' }); // an update must NOT apply now
    act(() => {
      sock.onMessage!(stateMsg(mkView({ phase: 'match_complete', winner: 0, scores: [1, 0], target: 1 })), 1);
    });
    expect(gateStore.get()).toEqual({ route: 'table', phase: 'match_complete' }); // boundary — gate open
  });
});
```

(The skew path needs no separate integration test: `maybeReloadForSkew` is unit-tested above, and its only wiring inputs — `state.protocolSkew` from reducer law L6 and the same `{ route: 'table', phase }` this file proves correct — are each already covered.)

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/sw-pure.test.ts tests/sw-register.test.ts tests/build-sw.test.ts tests/update-gate.test.tsx tests/app.test.tsx`
Expected: FAIL — modules not found (`../src/sw-pure`, `../src/sw-register`); `app.test.tsx` and `update-gate.test.tsx` fail on the missing `../src/sw-register` import.

- [ ] **Step 3: Implement the pure core, worker, register shell, and stamper**

`packages/web/src/sw-pure.ts`:

```ts
/** Pure request-routing + update-gating logic (G9). No side effects — plain
 *  vitest truth tables. Consumed by the page-side code (sw-register, app,
 *  Table) and by the routing-contract tests. NOTE: src/sw.ts deliberately does
 *  NOT import from here — it carries an inlined, identical copy of
 *  classifyRequest so the built dist/sw.js stays import-free (see the sw.ts
 *  header). If you change classifyRequest, change both copies. */

export type FetchClass = 'shell' | 'asset' | 'network';

/** shell   → network-first with cache fallback (the app boots offline)
 *  asset   → cache-first (content-hashed /assets/* are immutable)
 *  network → never intercept: /api/*, /sw.js, cross-origin, unparseable. */
export function classifyRequest(url: string, origin: string): FetchClass {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'network';
  }
  if (u.origin !== origin) return 'network';
  if (u.pathname.startsWith('/api/')) return 'network';
  if (u.pathname === '/sw.js') return 'network';
  if (u.pathname.startsWith('/assets/')) return 'asset';
  return 'shell';
}

export type GateRoute = 'home' | 'how' | 'profile' | 'queue' | 'table';

export interface UpdateGateState {
  route: GateRoute;
  /** Current table phase; null when no live game view (pre-game/waiting). */
  phase: 'bidding' | 'trump_selection' | 'playing' | 'match_complete' | null;
}

/** Updates (and protocol-skew reloads) apply ONLY at game boundaries —
 *  never mid-hand, never mid-queue (spec §7). */
export function canApplyUpdate(s: UpdateGateState): boolean {
  if (s.route === 'queue') return false;
  if (s.route !== 'table') return true;
  return s.phase === null || s.phase === 'match_complete';
}
```

`packages/web/src/sw.ts`:

```ts
/** Module service worker, built as a second Vite entry and registered with
 *  { type: 'module' }.
 *
 *  SELF-CONTAINED — ZERO IMPORTS, ON PURPOSE. With multiple rollup inputs,
 *  Vite/Rollup hoists any module shared between the `main` and `sw` entry
 *  graphs into a separate chunk, which would leave dist/sw.js carrying a
 *  static `import` to `assets/sw-pure-<hash>.js` instead of being one file.
 *  So this file inlines its own copy of classifyRequest rather than importing
 *  it from ./sw-pure. The routing CONTRACT stays unit-tested via the identical
 *  classifyRequest in src/sw-pure.ts (which the page-side code imports); keep
 *  the two bodies in sync — scripts/build-sw.mjs hard-fails the build if any
 *  static import ever appears in the built dist/sw.js.
 *
 *  scripts/build-sw.mjs stamps the two __K28_*__ tokens after `vite build` —
 *  this file must never run unstamped (dev never registers it). */

/** Inlined copy of sw-pure.ts's classifyRequest — see the header comment.
 *  shell   → network-first with cache fallback (the app boots offline)
 *  asset   → cache-first (content-hashed /assets/* are immutable)
 *  network → never intercept: /api/*, /sw.js, cross-origin, unparseable. */
function classifyRequest(url: string, origin: string): 'shell' | 'asset' | 'network' {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'network';
  }
  if (u.origin !== origin) return 'network';
  if (u.pathname.startsWith('/api/')) return 'network';
  if (u.pathname === '/sw.js') return 'network';
  if (u.pathname.startsWith('/assets/')) return 'asset';
  return 'shell';
}

interface ExtendableEventLike {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(r: Promise<Response> | Response): void;
}
interface MessageEventLike {
  data: unknown;
}
interface SwScope {
  location: { origin: string };
  caches: CacheStorage;
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'activate', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEventLike) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEventLike) => void): void;
}

const sw = self as unknown as SwScope;

const ASSETS: string[] = ['__K28_ASSETS__'];
const BUILD_ID = '__K28_BUILD__';
const CACHE = `k28-${BUILD_ID}`;

const PRECACHE = ['/'].concat(ASSETS.filter((a) => a !== '__K28_ASSETS__'));

sw.addEventListener('install', (e) => {
  // NO skipWaiting(): the page posts K28_SKIP_WAITING only when
  // canApplyUpdate says we're at a game boundary (Global Constraint).
  e.waitUntil(sw.caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

sw.addEventListener('activate', (e) => {
  e.waitUntil(
    sw.caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => sw.caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('message', (e) => {
  const data = e.data as { type?: unknown } | null;
  if (data !== null && typeof data === 'object' && data.type === 'K28_SKIP_WAITING') void sw.skipWaiting();
});

sw.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const cls = classifyRequest(req.url, sw.location.origin);
  if (cls === 'network') return; // /api/* and cross-origin pass straight through (WS never hits fetch)
  if (cls === 'asset') {
    e.respondWith(
      sw.caches.match(req).then(
        (hit) =>
          hit ??
          fetch(req).then((res) => {
            const copy = res.clone();
            void sw.caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }
  // shell: network-first, cache fallback for offline boot
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        void sw.caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(async () => (await sw.caches.match(req)) ?? (await sw.caches.match('/')) ?? Response.error()),
  );
});
```

`packages/web/src/sw-register.ts`:

```ts
import { createStore, type Store } from './store';
import { canApplyUpdate, type UpdateGateState } from './sw-pure';

/** Registration shell around the pure gate. The app (app.tsx) subscribes to
 *  updateStore + gateStore and calls maybeApplyUpdate at boundaries; Table
 *  publishes its phase into gateStore. */

export interface UpdateState {
  ready: boolean;
  applying: boolean;
}

export const updateStore: Store<UpdateState> = createStore<UpdateState>({ ready: false, applying: false });
export const gateStore: Store<UpdateGateState> = createStore<UpdateGateState>({ route: 'home', phase: null });

export interface WaitingWorkerLike {
  postMessage(msg: unknown): void;
}

export interface RegistrationLike {
  waiting: WaitingWorkerLike | null;
  installing: (WaitingWorkerLike & { state: string; addEventListener(t: 'statechange', fn: () => void): void }) | null;
  addEventListener(t: 'updatefound', fn: () => void): void;
}

export function watchRegistration(reg: RegistrationLike, store: Store<UpdateState> = updateStore): void {
  if (reg.waiting !== null) store.update((s) => ({ ...s, ready: true }));
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w === null) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed') store.update((s) => ({ ...s, ready: true }));
    });
  });
}

/** Apply a ready update iff the boundary gate is open. Returns whether the
 *  skip-waiting message was posted; the controllerchange listener (below)
 *  performs the actual reload once the new worker takes control. */
export function maybeApplyUpdate(
  reg: { waiting: WaitingWorkerLike | null },
  gate: UpdateGateState,
  store: Store<UpdateState> = updateStore,
): boolean {
  const s = store.get();
  if (!s.ready || s.applying || !canApplyUpdate(gate)) return false;
  if (reg.waiting === null) return false;
  store.set({ ready: true, applying: true });
  reg.waiting.postMessage({ type: 'K28_SKIP_WAITING' });
  return true;
}

/** Protocol skew (ServerMsg.v !== compiled PROTOCOL_VERSION) shares the same
 *  gate: hard-refresh at the next game boundary, never mid-hand. */
export function maybeReloadForSkew(skew: boolean, gate: UpdateGateState, reload: () => void = () => location.reload()): boolean {
  if (!skew || !canApplyUpdate(gate)) return false;
  reload();
  return true;
}

export function registerSw(): void {
  if (!import.meta.env.PROD) return; // dev serves unstamped sw.ts — never register it
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .register('/sw.js', { type: 'module' })
    .then((reg) => watchRegistration(reg as unknown as RegistrationLike))
    .catch(() => undefined); // PWA is progressive — registration failure is non-fatal
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateStore.get().applying) location.reload();
  });
}
```

`packages/web/scripts/build-sw.mjs`:

```js
// Post-build stamper: injects the hashed asset list + a deterministic build
// id into dist/sw.js. Usage: node scripts/build-sw.mjs [distDir=dist]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function collectAssets(distDir) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(`/${path.relative(distDir, p).split(path.sep).join('/')}`);
    }
  };
  walk(distDir);
  return out.filter((p) => p.startsWith('/assets/')).sort();
}

export function stampSw(swSource, assets) {
  const assetToken = /\[\s*["']__K28_ASSETS__["']\s*\]/;
  if (!assetToken.test(swSource) || !swSource.includes('__K28_BUILD__')) {
    throw new Error('sw.js stamp token(s) missing — was src/sw.ts built as the "sw" entry?');
  }
  // Self-containment guard: the registered worker script must be ONE file.
  // A static import here means Rollup hoisted a module shared with the main
  // entry (e.g. sw-pure) into its own chunk — src/sw.ts must keep zero
  // imports (see its header comment). Safe as a bare-word check: the built,
  // minified sw.js contains no other legitimate occurrence of "import".
  if (/\bimport\b/.test(swSource)) {
    throw new Error('dist/sw.js is not self-contained — it contains a static import; src/sw.ts must have zero imports');
  }
  const buildId = createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0, 12);
  return swSource.replace(assetToken, JSON.stringify(assets)).split('__K28_BUILD__').join(buildId);
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const distDir = path.resolve(process.argv[2] ?? 'dist');
  const swPath = path.join(distDir, 'sw.js');
  const assets = collectAssets(distDir);
  writeFileSync(swPath, stampSw(readFileSync(swPath, 'utf8'), assets));
  console.log(`sw.js stamped with ${assets.length} assets`);
}
```

`packages/web/scripts/build-sw.d.mts`:

```ts
export function collectAssets(distDir: string): string[];
export function stampSw(swSource: string, assets: string[]): string;
```

- [ ] **Step 4: Manifest, icons, and build wiring**

`packages/web/public/manifest.webmanifest`:

```json
{
  "name": "Kerala28",
  "short_name": "Kerala28",
  "description": "The classic Kerala 28 card game — play in seconds, no signup.",
  "start_url": "/#/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#0b3d2e",
  "theme_color": "#0b3d2e",
  "icons": [
    { "src": "/icons/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any" },
    { "src": "/icons/maskable.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "maskable" }
  ]
}
```

(SVG icons install fine on Chromium; a rasterized 192/512 PNG set is deferred polish — no rasterizer dependency is permitted by the closed dep set.)

`packages/web/public/icons/icon.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0b3d2e"/>
  <rect x="96" y="72" width="220" height="310" rx="24" fill="#f7f4ec" transform="rotate(-8 206 227)"/>
  <rect x="196" y="120" width="220" height="310" rx="24" fill="#ffe9a8" transform="rotate(7 306 275)"/>
  <text x="256" y="330" font-family="system-ui, sans-serif" font-size="180" font-weight="800" fill="#0b3d2e" text-anchor="middle">28</text>
</svg>
```

`packages/web/public/icons/maskable.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#0b3d2e"/>
  <circle cx="256" cy="256" r="200" fill="#e0a72e"/>
  <text x="256" y="320" font-family="system-ui, sans-serif" font-size="170" font-weight="800" fill="#0b3d2e" text-anchor="middle">28</text>
</svg>
```

`packages/web/vite.config.ts` (full replacement):

```ts
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev-server proxy: the deployed server sends no CORS headers, so dev keeps
// all /api traffic same-origin and proxies it (HTTP + WebSocket) to the real
// server. Point it at a local `wrangler dev` with:
//   K28_PROXY_TARGET=http://127.0.0.1:8787 pnpm -F @kerala28/web dev
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server.ajishab.workers.dev';

export default defineConfig({
  plugins: [preact()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        sw: fileURLToPath(new URL('src/sw.ts', import.meta.url)),
      },
      output: {
        // sw.js must be a stable, unhashed path at the scope root.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  server: {
    proxy: {
      '/api': { target: proxyTarget, changeOrigin: true, ws: true },
    },
  },
});
```

Modify `packages/web/index.html` — inside `<head>`, after the `<meta name="theme-color" …/>` line, insert:

```html
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" href="/icons/icon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/icons/icon.svg" />
```

Modify `packages/web/package.json` — the `build` script line changes from `"build": "vite build",` to:

```json
    "build": "vite build && node scripts/build-sw.mjs",
```

Modify `packages/web/src/main.tsx` (full replacement):

```tsx
import { render } from 'preact';
import { App } from './app';
import { registerSw } from './sw-register';
import './styles.css';

render(<App />, document.getElementById('app')!);
registerSw();
```

- [ ] **Step 5: Wire the gate through App and Table**

`packages/web/src/app.tsx` (full replacement):

```tsx
import { useEffect, useState } from 'preact/hooks';
import { createApi } from './api';
import { createTokenProvider } from './auth';
import { CONFIG, wsUrl } from './config';
import { createRouter, type Route } from './router';
import { loadSession, saveSession } from './session';
import { createGameSocket, type GameSocket, type SocketDeps, type WebSocketLike } from './socket';
import { useStore } from './store';
import { canApplyUpdate, type GateRoute } from './sw-pure';
import { gateStore, maybeApplyUpdate, updateStore, type RegistrationLike } from './sw-register';
import { Home } from './screens/Home';
import { HowToPlay } from './screens/HowToPlay';
import { Profile } from './screens/Profile';
import { Queue } from './screens/Queue';
import { Table } from './screens/Table';

const tokens = createTokenProvider(CONFIG);
const api = createApi(CONFIG, tokens);
const router = createRouter();

const socketDeps: SocketDeps = {
  createWebSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  getToken: () => tokens.getToken(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
  random: Math.random,
};

const tableSocket = (code: string): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/tables/${encodeURIComponent(code)}/ws`, location.origin), socketDeps);
const queueSocket = (format: 3 | 6): GameSocket =>
  createGameSocket(wsUrl(CONFIG, `/api/queue/ws?format=${format}`, location.origin), socketDeps);

const gateRouteOf = (name: Route['name']): GateRoute =>
  name === 'table' ? 'table' : name === 'queue' ? 'queue' : name === 'profile' ? 'profile' : name === 'how' ? 'how' : 'home';

function OfflineBanner() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  if (online) return null;
  return (
    <div class="offline-banner" role="status">
      You're offline — gameplay needs a connection. The tutorial still works.
    </div>
  );
}

export function App() {
  const route = useStore(router.route);
  const update = useStore(updateStore);
  const gate = useStore(gateStore);

  // Non-table routes publish their gate state here; Table publishes its own
  // phase (it owns the view).
  useEffect(() => {
    if (route.name !== 'table') gateStore.set({ route: gateRouteOf(route.name), phase: null });
  }, [route]);

  // Boundary-gated update application (spec §7 / Global Constraint).
  useEffect(() => {
    if (!update.ready || update.applying || !canApplyUpdate(gate)) return;
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg !== undefined) maybeApplyUpdate(reg as unknown as RegistrationLike, gate);
    });
  }, [update, gate]);

  const screen = (() => {
    switch (route.name) {
      case 'table':
        return <Table code={route.code} api={api} tokens={tokens} createSocket={tableSocket} navigate={router.navigate} />;
      case 'queue':
        return <Queue format={route.format} createSocket={queueSocket} navigate={router.navigate} saveSession={saveSession} />;
      case 'profile':
        return <Profile api={api} tokens={tokens} navigate={router.navigate} />;
      case 'how':
        return <HowToPlay navigate={router.navigate} />;
      case 'home':
        return <Home api={api} navigate={router.navigate} session={loadSession()} saveSession={saveSession} />;
    }
  })();

  return (
    <>
      <OfflineBanner />
      {update.ready && !update.applying && (
        <div class="update-pill" role="status">
          Update ready — applies after this game
        </div>
      )}
      {screen}
    </>
  );
}
```

Modify `packages/web/src/screens/Table.tsx` — two exact insertions (the rest of the Task 10 file is unchanged):

1. Add to the import block (after the `import { seatAt, type TablePos } from '../seats';` line):

```ts
import { gateStore, maybeReloadForSkew } from '../sw-register';
```

2. Immediately after the line `const winner = state.view?.winner ?? null;` insert:

```ts
  // Publish this table's phase into the update gate; skew reloads share it.
  const phase = state.view?.phase ?? null;
  useEffect(() => {
    gateStore.set({ route: 'table', phase });
  }, [phase]);
  useEffect(() => {
    if (state.protocolSkew) maybeReloadForSkew(true, { route: 'table', phase });
  }, [state.protocolSkew, phase]);
```

With App and Table wired, the Step 1 integration tests (`tests/app.test.tsx`, `tests/update-gate.test.tsx`) go green — they exercise this exact wiring (mounted `<App/>` publishing `GateRoute` on real route changes and leaving table routes alone; the real registration chain posting `K28_SKIP_WAITING` only at a boundary; the real `<Table/>` publishing its snapshot phase), not just the pure helpers.

- [ ] **Step 6: Run tests, typecheck, build, commit**

Run: `pnpm -F @kerala28/web test` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.
Run: `pnpm -F @kerala28/web build` — succeeds; verify `dist/sw.js` exists and contains no `__K28_` token: `grep -c __K28_ packages/web/dist/sw.js` prints `0` (grep exits 1 — that is the pass condition).
Run: `grep -c 'import' packages/web/dist/sw.js` — prints `0` (grep exits 1): the built worker is self-contained, no static imports. (Belt-and-braces: `scripts/build-sw.mjs` already hard-fails the build on this, so a successful build implies it — this grep just makes the check visible.)

```bash
git add packages/web/public/manifest.webmanifest packages/web/public/icons/icon.svg packages/web/public/icons/maskable.svg packages/web/src/sw-pure.ts packages/web/src/sw.ts packages/web/src/sw-register.ts packages/web/scripts/build-sw.mjs packages/web/scripts/build-sw.d.mts packages/web/vite.config.ts packages/web/index.html packages/web/package.json packages/web/src/main.tsx packages/web/src/app.tsx packages/web/src/screens/Table.tsx packages/web/tests/sw-pure.test.ts packages/web/tests/sw-register.test.ts packages/web/tests/build-sw.test.ts packages/web/tests/update-gate.test.tsx packages/web/tests/app.test.tsx
git commit -m "feat(web): pwa manifest and boundary-gated service worker"
```

---
### Task 12: Interactive tutorial + env defaults + README + build finalization

**Files:**
- Create: `packages/web/src/tutorial.ts` (ships in the bundle — offline tutorial content shared with tests)
- Modify: `packages/web/src/screens/HowToPlay.tsx` (full replacement — fixture-replay tutorial, G1)
- Create: `packages/web/.env`, `packages/web/.env.production`
- Modify: root `.gitignore` (ignore `.env.local`)
- Create: `packages/web/README.md`
- Test: `packages/web/tests/how-to-play.test.tsx`

**Interfaces:**
- Consumes: `TableView` (final Task 10 signature), `reduceTable`/`initialTableState`, `RANK_POINTS`/`TOTAL_POINTS`, `RANKS` from engine, `Route`.
- Produces:

```ts
// src/tutorial.ts
export type TutorialStep =
  | { kind: 'table'; title: string; caption: string; msg: ServerMsg }
  | { kind: 'ranks'; title: string; caption: string };
export const TUTORIAL_STEPS: readonly TutorialStep[];
```

The tutorial (spec-non-negotiable) drives the **real** Table components through a canned script of `ServerMsg` fixtures — deal 4 → bid → conceal trump → play a trick → the CALL TRUMP moment → reveal → the J,9,A,10,K,Q,8,7 rank/point table. Zero new rendering code, fully offline (no sockets, no fetch), skippable at every step. Steps replay through `reduceTable` itself, so the tutorial doubles as an integration test of the table UI.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/how-to-play.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { HowToPlay } from '../src/screens/HowToPlay';
import { TUTORIAL_STEPS } from '../src/tutorial';

const next = (): void => act(() => screen.getByTestId('tutorial-next').click());

describe('tutorial script shape', () => {
  it('covers the required beats in order and ends with the rank table', () => {
    const titles = TUTORIAL_STEPS.map((s) => s.title.toLowerCase());
    expect(titles[0]).toContain('bid');
    expect(titles.some((t) => t.includes('trump set'))).toBe(true);
    expect(titles.some((t) => t.includes('call trump'))).toBe(true);
    expect(titles.some((t) => t.includes('revealed'))).toBe(true);
    expect(TUTORIAL_STEPS[TUTORIAL_STEPS.length - 1]!.kind).toBe('ranks');
  });
});

describe('HowToPlay drives the REAL table components', () => {
  it('step 1: four dealt cards + the bid sheet (opener cannot pass)', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    expect(screen.getByTestId('bid-sheet')).toBeTruthy();
    expect(screen.getByTestId('bid-value').textContent).toBe('14'); // minimum opening bid
    expect(screen.queryByTestId('bid-pass')).toBeNull();
    const { hand } = extractStepView(0);
    expect(document.querySelectorAll('.hand-fan .card-face')).toHaveLength(hand);
  });

  it('trump-selection step shows the picker; after it, the concealed chip + face-down trump', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    next(); // → trump selection
    expect(screen.getByTestId('trump-picker')).toBeTruthy();
    next(); // → trump set, 8 dealt
    expect(screen.getByTestId('trump-concealed')).toBeTruthy();
    expect(screen.getByTestId('my-trump')).toBeTruthy();
    expect(screen.queryByTestId('trump-revealed')).toBeNull(); // suit never leaks pre-reveal
  });

  it('the CALL TRUMP moment: the button exists exactly at that step', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    expect(screen.queryByTestId('calltrump')).toBeNull(); // step 1: bidding
    next();
    next();
    next(); // → trick step (playing, no CALL_TRUMP in legal)
    expect(screen.queryByTestId('calltrump')).toBeNull();
    next(); // → void-in-diamonds step
    expect(screen.getByTestId('calltrump')).toBeTruthy();
    next(); // → revealed
    expect(screen.getByTestId('trump-revealed').textContent).toBe('♠');
    expect(screen.getByTestId('must-play-trump')).toBeTruthy();
  });

  it('final step: rank order J,9,A,10,K,Q,8,7 with points totalling 28', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    for (let i = 1; i < TUTORIAL_STEPS.length; i++) next();
    const table = screen.getByTestId('rank-table');
    const ranks = [...table.querySelectorAll('tbody tr')].slice(0, 8).map((tr) => tr.querySelector('td')!.textContent);
    expect(ranks).toEqual(['J', '9', 'A', '10', 'K', 'Q', '8', '7']);
    expect(table.textContent).toContain('28');
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('skippable at every step (spec §5); Back works', () => {
    const navigate = vi.fn();
    render(<HowToPlay navigate={navigate} />);
    next();
    expect(screen.getByTestId('tutorial-skip')).toBeTruthy();
    act(() => screen.getByText('Back').click());
    expect(screen.getByTestId('tutorial-progress').textContent).toBe(`1 / ${TUTORIAL_STEPS.length}`);
    act(() => screen.getByTestId('tutorial-skip').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  });
});

/** Test helper: hand size of the Nth table step's view. */
function extractStepView(i: number): { hand: number } {
  const step = TUTORIAL_STEPS[i]!;
  if (step.kind !== 'table' || (step.msg.type !== 'state' && step.msg.type !== 'events')) throw new Error('not a view step');
  return { hand: step.msg.view.hand.length };
}
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test -- tests/how-to-play.test.tsx`
Expected: FAIL — `../src/tutorial` not found.

- [ ] **Step 3: Implement the tutorial script**

`packages/web/src/tutorial.ts`:

```ts
import type { Move, SeatView } from '@kerala28/engine';
import type { SeatInfo, ServerMsg } from './protocol';

/** Canned single-hand walkthrough (G1), replayed through the REAL reducer and
 *  Table components by screens/HowToPlay.tsx. Fully offline. Seat 0 = the
 *  learner. One consistent story:
 *    initial 4: J♥ 9♥ A♠ 7♣ → bid 16 → A♠ set face-down as trump →
 *    dealt 10♥ 8♥ 8♣ Q♣ → lead J♥ and win the trick →
 *    later, void in ♦ when K♦ is led → CALL TRUMP → A♠ flips, returns to
 *    hand, must play trump → rank/point table. */

const SEATS: SeatInfo[] = [
  { seat: 0, handle: 'You', occupied: true, connected: true, isBot: false, botControlled: false },
  { seat: 1, handle: 'Bindu', occupied: true, connected: true, isBot: true, botControlled: false },
  { seat: 2, handle: 'Chandu', occupied: true, connected: true, isBot: true, botControlled: false },
  { seat: 3, handle: 'Devu', occupied: true, connected: true, isBot: true, botControlled: false },
];

function view(over: Partial<SeatView>): SeatView {
  return {
    seat: 0,
    phase: 'bidding',
    turn: 0,
    dealer: 3,
    handNumber: 1,
    target: 1,
    scores: [0, 0],
    hand: ['JH', '9H', 'AS', '7C'],
    handCounts: [4, 4, 4, 4],
    highBid: null,
    trumpSet: false,
    trumpRevealed: false,
    trumpSuit: null,
    myTrumpCard: null,
    mustPlayTrump: false,
    trickLeader: 0,
    trick: [],
    trickCounts: [0, 0],
    capturedPoints: [0, 0],
    lastHandResult: null,
    winner: null,
    ...over,
  };
}

const state = (v: SeatView, legal: Move[]): ServerMsg => ({ type: 'state', v: 1, view: v, seats: SEATS, legal });

const OPENING_BIDS: Move[] = Array.from({ length: 15 }, (_, i) => ({ type: 'BID', seat: 0, value: 14 + i }) as const);

const plays = (cards: readonly SeatView['hand'][number][]): Move[] =>
  cards.map((card) => ({ type: 'PLAY', seat: 0, card }));

export type TutorialStep =
  | { kind: 'table'; title: string; caption: string; msg: ServerMsg }
  | { kind: 'ranks'; title: string; caption: string };

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    kind: 'table',
    title: 'Four cards, then bid',
    caption:
      'Everyone gets 4 cards first. Bid how many of the 28 card points your team will capture — 14 minimum. You open this auction, so you must bid.',
    msg: state(view({}), OPENING_BIDS),
  },
  {
    kind: 'table',
    title: 'You hold the contract',
    caption:
      'You bid 16 and the rest passed. As high bidder you now hide one card face-down — its suit becomes the secret trump.',
    msg: state(view({ phase: 'trump_selection', highBid: { seat: 0, value: 16 } }), [
      { type: 'SET_TRUMP', seat: 0, card: 'JH' },
      { type: 'SET_TRUMP', seat: 0, card: '9H' },
      { type: 'SET_TRUMP', seat: 0, card: 'AS' },
      { type: 'SET_TRUMP', seat: 0, card: '7C' },
    ]),
  },
  {
    kind: 'table',
    title: 'Trump set — four more cards each',
    caption:
      'Your A♠ waits face-down beside your hand; nobody else knows the suit. Everyone gets 4 more cards and play begins. Only your own cards are ever face-up.',
    msg: state(
      view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['JH', '9H', '10H', '8H', '7C', '8C', 'QC'],
        handCounts: [7, 8, 8, 8],
      }),
      plays(['JH', '9H', '10H', '8H', '7C', '8C', 'QC']),
    ),
  },
  {
    kind: 'table',
    title: 'Jack beats everything',
    caption:
      'You led J♥ and took the trick — ranks run J, 9, A, 10, K, Q, 8, 7. The jack is worth 3 points to your team.',
    msg: {
      type: 'events',
      v: 1,
      events: [
        { type: 'played', seat: 3, card: 'QH' },
        { type: 'trick_won', seat: 0, points: 3 },
      ],
      view: view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['9H', '10H', '8H', '7C', '8C', 'QC'],
        handCounts: [6, 7, 7, 7],
        trickCounts: [1, 0],
        capturedPoints: [3, 0],
      }),
      seats: SEATS,
      legal: plays(['9H', '10H', '8H', '7C', '8C', 'QC']),
    },
  },
  {
    kind: 'table',
    title: "Can't follow? CALL TRUMP appears",
    caption:
      "Later, Bindu leads K♦ and you have no diamonds. Only now does the CALL TRUMP button exist — revealing the hidden card is how trump enters the game. (You may also just discard.)",
    msg: state(
      view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['9H', '10H', '7C', '8C', 'QC'],
        handCounts: [5, 4, 4, 4],
        trickLeader: 1,
        trick: [
          { seat: 1, card: 'KD', afterReveal: false },
          { seat: 2, card: '8D', afterReveal: false },
          { seat: 3, card: 'QD', afterReveal: false },
        ],
        trickCounts: [1, 2],
        capturedPoints: [3, 6],
      }),
      [{ type: 'CALL_TRUMP', seat: 0 }, ...plays(['9H', '10H', '7C', '8C', 'QC'])],
    ),
  },
  {
    kind: 'table',
    title: 'Trump revealed',
    caption:
      'A♠ flips — spades are trump for the whole table, and the ace returns to your hand. Because you called, you must play a trump now if you hold one.',
    msg: {
      type: 'events',
      v: 1,
      events: [{ type: 'trump_revealed', card: 'AS', by: 0, auto: false }],
      view: view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        trumpRevealed: true,
        trumpSuit: 'S',
        myTrumpCard: null,
        mustPlayTrump: true,
        hand: ['9H', '10H', '7C', '8C', 'QC', 'AS'],
        handCounts: [6, 4, 4, 4],
        trickLeader: 1,
        trick: [
          { seat: 1, card: 'KD', afterReveal: false },
          { seat: 2, card: '8D', afterReveal: false },
          { seat: 3, card: 'QD', afterReveal: false },
        ],
        trickCounts: [1, 2],
        capturedPoints: [3, 6],
      }),
      seats: SEATS,
      legal: [{ type: 'PLAY', seat: 0, card: 'AS' }],
    },
  },
  {
    kind: 'ranks',
    title: 'The strange rank order',
    caption:
      'Every suit ranks J, 9, A, 10, K, Q, 8, 7 — high to low. Points: J=3, 9=2, A=1, 10=1, others 0. The deck totals 28 points, which names the game.',
  },
];
```

- [ ] **Step 4: Replace `screens/HowToPlay.tsx`**

```tsx
import { RANKS } from '@kerala28/engine';
import { useMemo, useState } from 'preact/hooks';
import { RANK_POINTS, TOTAL_POINTS } from '../cards';
import type { Route } from '../router';
import { initialTableState, reduceTable, type TableUiState } from '../tableStore';
import { TUTORIAL_STEPS } from '../tutorial';
import { TableView } from './Table';

export interface HowToPlayProps {
  navigate(r: Route): void;
}

const noop = (): void => undefined;

/** Interactive tutorial (G1): replays the canned ServerMsg script through the
 *  REAL reducer and TableView — zero bespoke rendering, works fully offline,
 *  and doubles as an integration test of the table UI. Skippable at every
 *  step (spec §5). */
export function HowToPlay({ navigate }: HowToPlayProps) {
  const [i, setI] = useState(0);
  const step = TUTORIAL_STEPS[i]!;

  const state: TableUiState | null = useMemo(() => {
    if (step.kind !== 'table') return null;
    let s: TableUiState = { ...initialTableState, epoch: 1, conn: 'open' };
    for (const prior of TUTORIAL_STEPS.slice(0, i + 1)) {
      if (prior.kind === 'table') s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: prior.msg });
    }
    // Static frames: no cue animations, no live countdown.
    return { ...s, cues: [], turnAnchor: null };
  }, [i, step]);

  return (
    <main class="screen how-screen">
      <header class="how-header">
        <h1>{step.title}</h1>
        <button class="btn ghost" data-testid="tutorial-skip" onClick={() => navigate({ name: 'home' })}>
          Skip
        </button>
      </header>
      <p class="how-caption">{step.caption}</p>
      {state !== null ? (
        <div class="tutorial-stage" style="pointer-events:none">
          <TableView
            state={state}
            code="LESSON"
            onMove={noop}
            onFillBots={noop}
            onLeave={noop}
            onTakeOver={noop}
            onCueDone={noop}
            onToastExpire={noop}
            onRematch={noop}
            onHomeAfterMatch={noop}
            showSavePrompt={false}
            onSaveStats={noop}
            onDismissSave={noop}
            isOnline={() => true}
          />
        </div>
      ) : (
        <table class="rank-table" data-testid="rank-table">
          <thead>
            <tr>
              <th>Rank (high → low)</th>
              <th>Points</th>
            </tr>
          </thead>
          <tbody>
            {RANKS.map((r) => (
              <tr key={r}>
                <td>{r}</td>
                <td>{RANK_POINTS[r]}</td>
              </tr>
            ))}
            <tr>
              <td>Whole deck</td>
              <td>{TOTAL_POINTS}</td>
            </tr>
          </tbody>
        </table>
      )}
      <nav class="how-nav">
        <button class="btn" disabled={i === 0} onClick={() => setI(i - 1)}>
          Back
        </button>
        <span data-testid="tutorial-progress">
          {i + 1} / {TUTORIAL_STEPS.length}
        </span>
        {i + 1 < TUTORIAL_STEPS.length ? (
          <button class="btn primary" data-testid="tutorial-next" onClick={() => setI(i + 1)}>
            Next
          </button>
        ) : (
          <button class="btn primary" onClick={() => navigate({ name: 'home' })}>
            Done
          </button>
        )}
      </nav>
    </main>
  );
}
```

- [ ] **Step 5: Production env defaults**

`packages/web/.env` (committed — every value here is public/browser-safe by design; the Supabase publishable key is meant for browsers, and RLS + the server's JWKS verification are the security boundary):

```
# Dev default: same-origin — the Vite proxy forwards /api (HTTP + WS) to the
# deployed server, sidestepping the server's missing CORS headers.
VITE_API_URL=

# Supabase anonymous auth (production identity path). Delete/blank BOTH lines
# to fall back to the dev/guest token path (POST /api/guest).
# NOTE: the server accepts only ES256/RS256 JWTs (auth.ts). This project's
# JWKS was confirmed ES256 on 2026-07-11; if auth ever 401s across the board,
# re-check /auth/v1/.well-known/jwks.json before suspecting client code.
VITE_SUPABASE_URL=https://ltpsgndxoyqoojrrqmer.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_iieuRa8Fj0jaLeoVBZKgcg_Dfm3ke1e
```

`packages/web/.env.production` (committed — used by `vite build`):

```
# Production builds talk to the deployed Worker directly. NOTE two external
# launch gates (Global Constraints): the new-subdomain TLS cert must be live
# (wss:// requires it) and the server must send CORS headers before a
# Pages-hosted PWA can fetch cross-origin. Until then, production usage is
# same-origin or via the dev proxy.
VITE_API_URL=https://kerala28-server.ajishab.workers.dev
```

Modify root `.gitignore` — append one line (personal overrides stay uncommitted):

```
.env.local
```

- [ ] **Step 6: Package README**

`packages/web/README.md`:

```markdown
# @kerala28/web

Mobile-first PWA for Kerala28. Vite + Preact + TypeScript. Runtime deps:
`preact`, `@supabase/supabase-js` (lazy-loaded), `@kerala28/engine`.

## Commands

- `pnpm -F @kerala28/web dev` — dev server on :5173; `/api` (HTTP+WS) proxies
  to the deployed Worker (override: `K28_PROXY_TARGET=http://127.0.0.1:8787`).
- `pnpm -F @kerala28/web test` — vitest (jsdom).
- `pnpm -F @kerala28/web build` — `vite build` + `scripts/build-sw.mjs`
  (stamps `dist/sw.js` with the hashed asset list + build id).
- `pnpm -F @kerala28/web preview` — serve `dist/` locally.

## Config (`.env*`, all values browser-safe)

- `VITE_API_URL` — server origin; empty = same-origin (dev proxy).
- `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase anonymous
  auth. Both unset → guest dev-token fallback (`POST /api/guest`, minted once,
  stored under `k28.guest.v1`).

## Invariants

- The server snapshot is the only game truth: every `state`/`events` frame
  replaces `view`/`seats`/`legal` wholesale; events drive animation cues only.
- No client rules engine — every affordance (playable cards, bid bounds,
  REDEAL, CALL TRUMP's existence in the DOM) derives from `legal: Move[]`.
- Hidden information never renders because it never arrives: opponents'
  hands and the unrevealed trump suit are structurally absent from `SeatView`.
- Protocol parity with `@kerala28/server` is compile-time enforced
  (`tests/type-parity.test.ts`); protocol skew (`v !== 1`) latches and
  hard-refreshes only at a game boundary.
- Socket correctness: fresh token per connect attempt, epoch fencing against
  zombie sockets, jittered backoff (cap 8 s, 30 s on rate-limit), 20 s/8 s
  heartbeat, `4000 replaced` is terminal (explicit take-over only).
- Service-worker updates apply ONLY between games (`canApplyUpdate`); no
  `skipWaiting` on install; `/api/*` is never intercepted or cached.
- Tokens are never logged; guest record in `k28.guest.v1`, session
  `{tableId, seat}` in `k28.session.v1` (localStorage — app-kill resume).
- localStorage keys owned by this package: `k28.guest.v1`, `k28.session.v1`,
  `k28.calltrump.v1`, `k28.saveprompt.v1`.

## Tracked v1-completion dependencies

Hard v1-completion dependencies — NOT cuts; spec/research-mandated for v1,
owned by the companion plan
`docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md`, which must
land before v1 is declared complete:

- Emotes (spec §1.6: emote reactions are v1's sole communication channel;
  spec §4: emotes-only anti-collusion design): needs the `ClientMsg`/`ServerMsg`
  emote variant (server plan amendment, Task 1 there) + the web picker/bubble UI
  (Task 2 there). This plan's SeatBadge reserves the empty bubble slot as the
  mount point.
- Playwright E2E tier (spec §6: two browser contexts through a bot game on
  preview deploys): Task 3 there; `@playwright/test` is outside this plan's
  closed dependency set.
- Same-seats rematch (product-UX research §4.4: "Rematch in one tap keeps the
  same 4 seats — critical for the social loop"): needs a server rematch
  primitive + the MatchEnd wiring swap (Task 5 there). Until it lands,
  "Rematch (new table, same format)" honestly creates a NEW table — the label
  says so, and no fake same-seats UI ships.

## Deploy

Static output in `dist/` (Cloudflare Pages-ready: `pnpm -F @kerala28/web
build`, upload `dist/`). Launch gates: server TLS cert on the new subdomain
(wss://) and server CORS headers for cross-origin fetch — both server-side,
outside this package.
```

- [ ] **Step 7: Run everything, commit**

Run: `pnpm -F @kerala28/web test` — all passing.
Run: `pnpm -F @kerala28/web typecheck` — clean.
Run: `pnpm -F @kerala28/web build` — succeeds; `dist/` contains `index.html`, hashed `assets/*`, stamped `sw.js`, `manifest.webmanifest`, `icons/*`.
Run: `pnpm test && pnpm typecheck` (root) — engine + server + web all green.

```bash
git add packages/web/src/tutorial.ts packages/web/src/screens/HowToPlay.tsx packages/web/tests/how-to-play.test.tsx packages/web/.env packages/web/.env.production packages/web/README.md .gitignore
git commit -m "feat(web): interactive tutorial, env defaults, docs, build finalization"
```

---

## Verification (whole plan)

1. **Automated, from the repo root:**
   - `pnpm install` — lockfile consistent, no peer warnings that block.
   - `pnpm test` — chains all packages: root vitest (engine) `&&` `@kerala28/server` (both vitest projects) `&&` `@kerala28/web` (jsdom suite). Everything green.
   - `pnpm typecheck` — fans out to every package incl. web; the type-parity test makes any web↔server protocol drift a failure here.
   - `pnpm -F @kerala28/web build` — produces `dist/` with a stamped, self-contained `sw.js` (no `__K28_` tokens remain; the stamper hard-fails if the worker carries any static `import`).

2. **Manual, against the deployed server** (no local server needed — the dev proxy handles CORS/TLS):
   - `pnpm -F @kerala28/web dev` → open `http://localhost:5173`.
   - **2-tap flow:** tap "Play now" → cards dealing vs 3 bots within seconds; play a full hand to the HandResult and MatchEnd overlays (single-hand format).
   - **Bidding/trump/CALL TRUMP:** verify the bid sheet bounds, pick a trump face-down, and confirm the CALL TRUMP button appears only when you cannot follow suit.
   - **Reconnect:** mid-hand, toggle the browser's offline mode for ~3 s — expect no flash for short blips, the pill after 1.5 s, and a silent full-state resync on reconnect. Toggle for >60 s — expect the seat to show bot-controlled to others and to be reclaimed on return.
   - **Replaced seat:** open the same table URL in a second tab — first tab shows the "Playing elsewhere" overlay (`4000`); "Take over here" swaps control back.
   - **Session resume:** reload mid-game → straight back to the live table; kill the tab, reopen `localhost:5173` → "Return to your game" banner.
   - **Join by link:** copy the invite link from a friends table into a second browser profile → seated and connected without any manual code entry.
   - **Queue smoke test:** open the ranked queue — expect the waiting screen (a full 4-player match needs four identities; full handoff is covered by the Playwright tier in `2026-07-11-v1-completion-emotes-e2e.md`).
   - **Tutorial offline:** `pnpm -F @kerala28/web build && pnpm -F @kerala28/web preview`, load once, go offline, reload — the shell boots and How to play works end-to-end.
   - **Profile:** finish a match → "Save your stats?" prompt (Supabase build); Profile shows the bot-game record from `/api/me`.

3. **Deploy readiness (not a task):** upload `packages/web/dist` to Cloudflare Pages when the two server-side launch gates land (new-subdomain TLS; CORS headers or same-origin serving). Until then the production `.env.production` values are correct but cross-origin fetch is blocked by the browser.

## Deferred (explicitly out of this plan)

- **Playwright e2e tier → `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md` (Task 3)** — a spec §6 v1 requirement with a named owner, not an indefinite deferral: two-context bot-game smoke on preview deploys, plus the real-network reconnect matrix, dual-tab `4000 replaced` handoff, real service-worker lifecycle (waiting → boundary activation), 4-browser ranked-queue → table handoff, mobile-viewport ergonomics/tap-target audit.
- **Server CORS headers + custom domain (kerala28.com) + Pages wiring** — server-side/infra; this plan is server-read-only.
- **Emote protocol + UI → `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md` (Tasks 1–2)** — a spec §1.6/§4 **hard v1-completion dependency**, not a cut: requires the `ServerMsg`/`ClientMsg` addition (server is read-only here); the SeatBadge bubble slot is reserved as the mount point.
- **Same-seats rematch primitive + MatchEnd swap → `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md` (Task 5)** — a product-UX-research §4.4 **hard v1-completion dependency** (core social loop), not a cut: requires a server rematch primitive (server is read-only here); this plan's honestly-labeled new-table rematch stands in only until Task 5 lands.
- **Ads + consent layer (v2)** — only the `ad-headroom` layout zones ship now (spec §9).
- **Localization (Malayalam v2)** — copy is centralized in `format.ts`/component strings but no i18n table ships.
- **Spectating, replays/game review, variants (29/40/56), quick-chat presets** — spec §8 non-goals.
- **PNG icon set + richer install UX** — SVG icons ship; rasterization needs tooling outside the closed dep set.
- **Leaderboards/read policies** — Supabase RLS currently exposes nothing to browsers by design; profile data flows through `/api/me` only.
