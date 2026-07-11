# Game Server (Workers + Durable Objects) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Server-authoritative multiplayer for Kerala 28 — a `GameTable` Durable Object per table (WebSocket Hibernation, per-seat redacted fan-out, bots, timers), a singleton `Matchmaker` Durable Object (ranked queues, widening rating window), and a stateless API Worker (dev identity tokens, table create/join, WS forwarding).

**Architecture:** New pnpm workspace package `@kerala28/server` consuming `@kerala28/engine` unchanged. The Worker verifies identity and forwards requests to DOs with trusted `x-player-id`/`x-handle` headers; DOs never parse tokens. All game state lives inside the GameTable DO; the ONLY serialization paths to clients are `viewFor(state, seat)` and `eventVisibleTo(event, seat)`-filtered event lists. Every mutation persists a state snapshot + append-only event log to DO storage (SQLite backend, free tier) before broadcasting.

**Tech Stack:** Cloudflare Workers + Durable Objects (WebSocket Hibernation, alarms, SQLite storage), wrangler v4, Vitest via `@cloudflare/vitest-pool-workers` (tests run inside workerd with real DO bindings), TypeScript strict.

## Global Constraints

- Node >= 22 for tooling; runtime is workerd — no Node APIs in `packages/server/src/` (Web APIs only: `crypto.subtle`, `WebSocketPair`, etc.).
- TypeScript strict per `tsconfig.base.json` (includes `noUncheckedIndexedAccess`).
- Zero runtime dependencies beyond `@kerala28/engine` (workspace). Dev deps: `wrangler`, `@cloudflare/workers-types`, `@cloudflare/vitest-pool-workers` only.
- Free-tier only: DOs use the SQLite backend (`new_sqlite_classes` migration), WebSocket Hibernation, no paid features.
- **Security invariant (release-blocking):** no hidden state (other hands, stock, concealed trump) may ever serialize to a client. Client-bound game payloads are built exclusively from `viewFor` + `eventVisibleTo`. Move-rejection errors go only to the seat that sent the move. The move's `seat` field is always overwritten server-side from the socket's attachment.
- Identity in this plan is a **dev token** (HMAC-signed by the Worker). Plan 3 swaps issuance/verification to Supabase JWT; the DO-facing contract (`x-player-id`, `x-handle` headers) must not change.
- Postgres flush of the event log, ratings, and abandonment rated-loss are **Plan 3** (need Supabase). The DO event log written here is their source of truth.
- Commit after every task. Stage specific files by name — never `git add -A`.
- Engine package is read-only for this plan: do not modify anything under `packages/engine/`.

## Engine surface consumed (exact, from `@kerala28/engine`)

```ts
createGame(target: 1 | 3 | 6, seed: string): { state: GameState; events: GameEvent[] }  // deals hand 1
applyMove(state: GameState, move: Move): MoveResult  // { ok: true; state; events } | { ok: false; error: string }
legalMoves(s: GameState, seat: Seat): Move[]
viewFor(s: GameState, seat: Seat): SeatView
eventVisibleTo(e: GameEvent, seat: Seat): boolean
chooseBotMove(view: SeatView, legal: Move[]): Move
ENGINE_VERSION: string
type Seat = 0 | 1 | 2 | 3
type Move = { type: 'BID'|'PASS'|'REDEAL'|'SET_TRUMP'|'CALL_TRUMP'|'PLAY'; seat: Seat; ... }
GameState.winner: Team | null   // non-null => match over
GameState.turn: Seat            // whose move
SeatView.winner, SeatView.seat, SeatView.hand  // used in tests
```

## File structure

```
packages/server/
  package.json            — @kerala28/server scripts + deps
  tsconfig.json           — extends base; workers types
  wrangler.jsonc          — worker + DO bindings + sqlite migration
  vitest.config.ts        — defineWorkersConfig (pool-workers)
  .dev.vars.example       — DEV_AUTH_SECRET placeholder for local dev
  src/
    env.ts                — Env interface (bindings + secrets)
    auth.ts               — dev token mint/verify (HMAC-SHA256, Web Crypto)
    protocol.ts           — ClientMsg/ServerMsg/SeatInfo + parseClientMsg guard
    ratelimit.ts          — tiny in-memory (per-isolate) token bucket
    worker.ts             — HTTP router: /health, /api/guest, /api/tables*, /api/queue/ws
    table-do.ts           — GameTable DO: seats, WS fan-out, moves, bots, timers, persistence
    matchmaker-do.ts      — Matchmaker DO: queue-as-sockets, widening window, table init
  tests/
    env.d.ts              — ProvidedEnv typing for cloudflare:test
    ws-helpers.ts         — WsClient (queue + subscribe), guest(), createTable(), join helpers
    smoke.test.ts         — /health
    auth.test.ts          — token roundtrip/tamper, /api/guest
    protocol.test.ts      — parseClientMsg accept/reject
    table-join.test.ts    — init/join/rejoin/full/start/persistence
    table-ws.test.ts      — connect, welcome state, resync, seat updates, redacted views
    table-moves.test.ts   — move apply/broadcast, error-to-mover-only, seat spoof, wire redaction
    table-bots.test.ts    — fill-bots, human+3-bots full game to completion
    table-timers.test.ts  — turn timeout auto-play, disconnect→bot takeover→reclaim
    matchmaker.test.ts    — 4-player match, random seats, widening window, requeue/leave
    integration.test.ts   — guest→queue→matched→4 sockets→random play to match_complete + wire sweep
```

Root file changes (Task 1): `vitest.config.ts` (root vitest runs engine only), `package.json` (root `test` chains server tests), `.gitignore` (+`.dev.vars`, `.wrangler/`).

## Message protocol (defined once in Task 3, used everywhere)

Client → server (JSON text frames, ≤ 4096 bytes): `{type:'move', move}`, `{type:'resync'}`, `{type:'ping'}`.
Server → client: `state` (full view + seats + legal), `events` (filtered events + fresh view + seats + legal), `seats` (lobby/presence update), `error` (to sender only), `matched` (matchmaker), `pong`. Every server message carries `v: 1` (`PROTOCOL_VERSION`).
`legal` is non-empty only on the recipient's turn — the frontend highlights from it and tests drive random play with it.

---

### Task 1: Server package scaffold + health check

**Files:**
- Create: `packages/server/package.json`
- Create: `packages/server/tsconfig.json`
- Create: `packages/server/wrangler.jsonc`
- Create: `packages/server/vitest.config.ts`
- Create: `packages/server/.dev.vars.example`
- Create: `packages/server/src/env.ts`
- Create: `packages/server/src/worker.ts`
- Create: `packages/server/src/table-do.ts` (stub — replaced in Task 4)
- Create: `packages/server/src/matchmaker-do.ts` (stub — replaced in Task 9)
- Create: `packages/server/tests/env.d.ts`
- Create: `packages/server/tests/smoke.test.ts`
- Modify: `vitest.config.ts` (root)
- Modify: `package.json` (root)
- Modify: `.gitignore` (root)

**Interfaces:**
- Consumes: `ENGINE_VERSION` from `@kerala28/engine`.
- Produces: `Env` interface (`GAME_TABLE`, `MATCHMAKER`, `DEV_AUTH_SECRET`, optional `MM_*` overrides); exported `GameTable`/`Matchmaker` classes; `pnpm -F @kerala28/server test` runs pool-workers vitest.

- [ ] **Step 1: Write package files**

`packages/server/package.json`:

```json
{
  "name": "@kerala28/server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@kerala28/engine": "workspace:*"
  },
  "devDependencies": {
    "@cloudflare/vitest-pool-workers": "^0.8.19",
    "@cloudflare/workers-types": "^4.20250620.0",
    "wrangler": "^4.20.0"
  }
}
```

`packages/server/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2022"],
    "types": ["@cloudflare/workers-types/experimental", "@cloudflare/vitest-pool-workers"]
  },
  "include": ["src/**/*.ts", "tests/**/*.ts", "vitest.config.ts"]
}
```

`packages/server/wrangler.jsonc`:

```jsonc
{
  "name": "kerala28-server",
  "main": "src/worker.ts",
  "compatibility_date": "2026-06-01",
  "durable_objects": {
    "bindings": [
      { "name": "GAME_TABLE", "class_name": "GameTable" },
      { "name": "MATCHMAKER", "class_name": "Matchmaker" }
    ]
  },
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameTable", "Matchmaker"] }
  ]
}
```

`packages/server/vitest.config.ts`:

```ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    poolOptions: {
      workers: {
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: { bindings: { DEV_AUTH_SECRET: 'test-secret' } },
      },
    },
  },
});
```

`packages/server/.dev.vars.example`:

```
DEV_AUTH_SECRET=change-me-for-local-dev
```

- [ ] **Step 2: Write source stubs**

`packages/server/src/env.ts`:

```ts
import type { GameTable } from './table-do';
import type { Matchmaker } from './matchmaker-do';

export interface Env {
  GAME_TABLE: DurableObjectNamespace<GameTable>;
  MATCHMAKER: DurableObjectNamespace<Matchmaker>;
  DEV_AUTH_SECRET: string;
  /** Matchmaker tuning overrides (strings; parsed with defaults). Tests set these. */
  MM_WINDOW_BASE?: string;
  MM_WINDOW_STEP?: string;
  MM_WINDOW_STEP_MS?: string;
}
```

`packages/server/src/table-do.ts` (stub):

```ts
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

export class GameTable extends DurableObject<Env> {
  override async fetch(_req: Request): Promise<Response> {
    return Response.json({ error: 'not_implemented' }, { status: 501 });
  }
}
```

`packages/server/src/matchmaker-do.ts` (stub):

```ts
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

export class Matchmaker extends DurableObject<Env> {
  override async fetch(_req: Request): Promise<Response> {
    return Response.json({ error: 'not_implemented' }, { status: 501 });
  }
}
```

`packages/server/src/worker.ts`:

```ts
import { ENGINE_VERSION } from '@kerala28/engine';
import type { Env } from './env';

export { GameTable } from './table-do';
export { Matchmaker } from './matchmaker-do';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, engine: ENGINE_VERSION });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
```

`packages/server/tests/env.d.ts`:

```ts
import type { Env } from '../src/env';

declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {}
}
```

- [ ] **Step 3: Adjust root config**

Root `vitest.config.ts` — engine tests keep running under the plain node pool; server tests run only under pool-workers:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['packages/engine/tests/**/*.test.ts'] },
});
```

Root `package.json` — replace the `test` script line only:

```json
"test": "vitest run && pnpm --filter @kerala28/server test",
```

Root `.gitignore` — append:

```
.dev.vars
.wrangler/
```

- [ ] **Step 4: Write the failing smoke test**

`packages/server/tests/smoke.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';

describe('worker smoke', () => {
  it('serves /health with engine version', async () => {
    const res = await SELF.fetch('https://example.com/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, engine: '0.1.0' });
  });

  it('404s unknown routes', async () => {
    const res = await SELF.fetch('https://example.com/nope');
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 5: Install and run**

Run: `pnpm install` (repo root)
Expected: installs wrangler, pool-workers, workers-types. If pnpm reports a peer-dependency mismatch between `vitest` and `@cloudflare/vitest-pool-workers`, pin the root `vitest` version to the pool's supported range (check its `peerDependencies`) and re-run — do not ignore the warning.

Run: `pnpm -F @kerala28/server test`
Expected: 2/2 passing (smoke).

Run: `pnpm test` (root)
Expected: engine 51 tests pass, then server 2 tests pass.

Run: `pnpm typecheck`
Expected: clean for both packages.

- [ ] **Step 6: Commit**

```bash
git add packages/server/package.json packages/server/tsconfig.json packages/server/wrangler.jsonc packages/server/vitest.config.ts packages/server/.dev.vars.example packages/server/src/env.ts packages/server/src/worker.ts packages/server/src/table-do.ts packages/server/src/matchmaker-do.ts packages/server/tests/env.d.ts packages/server/tests/smoke.test.ts vitest.config.ts package.json .gitignore pnpm-lock.yaml
git commit -m "feat(server): scaffold Workers package with DO bindings and pool-workers tests"
```

---

### Task 2: Dev identity tokens + `/api/guest`

**Files:**
- Create: `packages/server/src/auth.ts`
- Modify: `packages/server/src/worker.ts`
- Test: `packages/server/tests/auth.test.ts`

**Interfaces:**
- Consumes: `Env.DEV_AUTH_SECRET`.
- Produces: `interface Identity { playerId: string; handle: string; iat: number }`; `mintToken(identity: Identity, secret: string): Promise<string>`; `verifyToken(token: string, secret: string): Promise<Identity | null>`; HTTP `POST /api/guest` → `{ token, playerId, handle }`. Tasks 9–10 forward identity as `x-player-id`/`x-handle` headers after `verifyToken`.

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/auth.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { mintToken, verifyToken } from '../src/auth';

describe('dev tokens', () => {
  const id = { playerId: 'p-123', handle: 'Guest-AB12', iat: 1_700_000_000_000 };

  it('roundtrips mint -> verify', async () => {
    const token = await mintToken(id, 's3cret');
    expect(await verifyToken(token, 's3cret')).toEqual(id);
  });

  it('rejects a tampered payload', async () => {
    const token = await mintToken(id, 's3cret');
    const [payload = '', sig = ''] = token.split('.');
    const forged = payload.slice(0, -2) + 'xx' + '.' + sig;
    expect(await verifyToken(forged, 's3cret')).toBeNull();
  });

  it('rejects a wrong secret and garbage', async () => {
    const token = await mintToken(id, 's3cret');
    expect(await verifyToken(token, 'other')).toBeNull();
    expect(await verifyToken('garbage', 's3cret')).toBeNull();
    expect(await verifyToken('a.b', 's3cret')).toBeNull();
  });
});

describe('POST /api/guest', () => {
  it('issues distinct verifiable identities', async () => {
    const r1 = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
    const r2 = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
    expect(r1.status).toBe(200);
    const g1 = await r1.json<{ token: string; playerId: string; handle: string }>();
    const g2 = await r2.json<{ token: string; playerId: string; handle: string }>();
    expect(g1.playerId).not.toBe(g2.playerId);
    expect(g1.handle).toMatch(/^Guest-[A-Z2-9]{4}$/);
    const verified = await verifyToken(g1.token, 'test-secret');
    expect(verified?.playerId).toBe(g1.playerId);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/auth.test.ts`
Expected: FAIL — `auth.ts` does not exist / 404 on /api/guest.

- [ ] **Step 3: Implement `auth.ts`**

`packages/server/src/auth.ts`:

```ts
const enc = new TextEncoder();

export interface Identity {
  playerId: string;
  handle: string;
  iat: number;
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array | null {
  try {
    const padded = s.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** Dev-only identity token: base64url(JSON payload).base64url(HMAC-SHA256).
 *  Plan 3 replaces this with Supabase JWT verification; callers only see Identity. */
export async function mintToken(identity: Identity, secret: string): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify(identity)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

export async function verifyToken(token: string, secret: string): Promise<Identity | null> {
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = b64urlDecode(token.slice(dot + 1));
  if (!sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(payload));
  if (!ok) return null;
  const raw = b64urlDecode(payload);
  if (!raw) return null;
  try {
    const id = JSON.parse(new TextDecoder().decode(raw)) as Identity;
    if (typeof id.playerId !== 'string' || typeof id.handle !== 'string' || typeof id.iat !== 'number') return null;
    return id;
  } catch {
    return null;
  }
}

const HANDLE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function guestHandle(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  let suffix = '';
  for (const b of bytes) suffix += HANDLE_CHARS[b % HANDLE_CHARS.length];
  return `Guest-${suffix}`;
}
```

- [ ] **Step 4: Add the route to `worker.ts`**

In `packages/server/src/worker.ts`, add the import and route:

```ts
import { ENGINE_VERSION } from '@kerala28/engine';
import { guestHandle, mintToken } from './auth';
import type { Env } from './env';

export { GameTable } from './table-do';
export { Matchmaker } from './matchmaker-do';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, engine: ENGINE_VERSION });
    }
    if (req.method === 'POST' && url.pathname === '/api/guest') {
      const identity = { playerId: crypto.randomUUID(), handle: guestHandle(), iat: Date.now() };
      const token = await mintToken(identity, env.DEV_AUTH_SECRET);
      return Response.json({ token, playerId: identity.playerId, handle: identity.handle });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
```

- [ ] **Step 5: Run tests**

Run: `pnpm -F @kerala28/server test`
Expected: all passing (smoke + auth).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/auth.ts packages/server/src/worker.ts packages/server/tests/auth.test.ts
git commit -m "feat(server): HMAC dev identity tokens and guest issuance endpoint"
```

---

### Task 3: Wire protocol module

**Files:**
- Create: `packages/server/src/protocol.ts`
- Test: `packages/server/tests/protocol.test.ts`

**Interfaces:**
- Consumes: `GameEvent`, `Move`, `Seat`, `SeatView` types from `@kerala28/engine`.
- Produces (used verbatim by Tasks 4–10):

```ts
export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;
export interface SeatInfo {
  seat: Seat; handle: string; occupied: boolean; connected: boolean; isBot: boolean; botControlled: boolean;
}
export type ClientMsg = { type: 'move'; move: Move } | { type: 'resync' } | { type: 'ping' };
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number };
export function parseClientMsg(data: string | ArrayBuffer): ClientMsg | null;
```

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/protocol.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { MAX_MSG_BYTES, parseClientMsg } from '../src/protocol';

describe('parseClientMsg', () => {
  it('accepts the three client message shapes', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'ping' }))).toEqual({ type: 'ping' });
    expect(parseClientMsg(JSON.stringify({ type: 'resync' }))).toEqual({ type: 'resync' });
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'BID', seat: 1, value: 15 } }))).toEqual({
      type: 'move',
      move: { type: 'BID', seat: 1, value: 15 },
    });
  });

  it('rejects garbage, binary, unknown types, and malformed moves', () => {
    expect(parseClientMsg('not json')).toBeNull();
    expect(parseClientMsg(new ArrayBuffer(8))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'hack' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'EXPLODE', seat: 0 } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'BID', seat: 9 } }))).toBeNull();
    expect(parseClientMsg('"x"'.padEnd(MAX_MSG_BYTES + 10, ' '))).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/protocol.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `protocol.ts`**

`packages/server/src/protocol.ts`:

```ts
import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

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

const MOVE_TYPES = new Set(['BID', 'PASS', 'REDEAL', 'SET_TRUMP', 'CALL_TRUMP', 'PLAY']);

/** Shape guard only — the engine's applyMove re-validates every rule. The
 *  server overwrites move.seat from the socket attachment regardless. */
export function parseClientMsg(data: string | ArrayBuffer): ClientMsg | null {
  if (typeof data !== 'string' || data.length > MAX_MSG_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.type === 'resync') return { type: 'resync' };
  if (m.type === 'ping') return { type: 'ping' };
  if (m.type === 'move' && m.move && typeof m.move === 'object') {
    const mv = m.move as Record<string, unknown>;
    const seatOk = typeof mv.seat === 'number' && Number.isInteger(mv.seat) && mv.seat >= 0 && mv.seat <= 3;
    if (typeof mv.type === 'string' && MOVE_TYPES.has(mv.type) && seatOk) {
      return { type: 'move', move: m.move as Move };
    }
  }
  return null;
}
```

- [ ] **Step 4: Run tests, then commit**

Run: `pnpm -F @kerala28/server test`
Expected: all passing.

```bash
git add packages/server/src/protocol.ts packages/server/tests/protocol.test.ts
git commit -m "feat(server): versioned wire protocol with client message guard"
```

---

### Task 4: GameTable DO — init, join, start, persistence

**Files:**
- Rewrite: `packages/server/src/table-do.ts` (replaces Task 1 stub)
- Test: `packages/server/tests/table-join.test.ts`

**Interfaces:**
- Consumes: `createGame`, `viewFor`, `eventVisibleTo`, `legalMoves` from engine; `SeatInfo`, `ServerMsg`, `PROTOCOL_VERSION` from `./protocol`.
- Produces (HTTP API on the DO, called only by the Worker/Matchmaker with trusted identity headers):
  - `POST /init` body `{ tableId: string; format: 1|3|6; rated: boolean; timings?: { turnMs?: number; reconnectMs?: number }; players?: { playerId: string; handle: string }[] }` → 200 `{ ok: true, tableId }` | 409 `{ error: 'already_exists' }` | 400. With `players` (exactly 4) the game starts immediately.
  - `POST /join` (headers `x-player-id`, `x-handle`) → 200 `{ seat, tableId }` (idempotent per player) | 409 `{ error: 'table_full' }` | 404 before init.
  - Storage layout: keys `config`, `seats`, `state`, `seq`, `timers`, plus append-only `ev:00000001` (events array per mutation). Loaded in the constructor via `blockConcurrencyWhile`.
  - Class fields/methods Tasks 5–8 build on: `config`, `seats: (StoredSeat|null)[]`, `state: GameState|null`, `seq`, `timers`, `publicSeats()`, `msgFor(seat, events|null)`, `send(ws,msg)`, `broadcast(events)`, `broadcastSeats()`, `persist(events)`, `persistSeats()`, `startGame()`.

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/table-join.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

function init(stub: DurableObjectStub, body: Record<string, unknown>) {
  return stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'T1', format: 1, rated: false, ...body }) });
}

function join(stub: DurableObjectStub, playerId: string, handle = 'H') {
  return stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });
}

describe('GameTable init/join', () => {
  it('rejects join before init and double init', async () => {
    const stub = stubFor('t-a');
    expect((await join(stub, 'p1')).status).toBe(404);
    expect((await init(stub, {})).status).toBe(200);
    expect((await init(stub, {})).status).toBe(409);
  });

  it('assigns seats in order, is idempotent per player, and 409s when full', async () => {
    const stub = stubFor('t-b');
    await init(stub, {});
    const seats: number[] = [];
    for (const p of ['p1', 'p2', 'p3', 'p4']) {
      const r = await join(stub, p);
      seats.push((await r.json<{ seat: number }>()).seat);
    }
    expect(seats).toEqual([0, 1, 2, 3]);
    expect((await (await join(stub, 'p2')).json<{ seat: number }>()).seat).toBe(1);
    expect((await join(stub, 'p5')).status).toBe(409);
  });

  it('starts the game when the 4th seat fills and persists snapshot + event log', async () => {
    const stub = stubFor('t-c');
    await init(stub, { format: 3 });
    for (const p of ['p1', 'p2', 'p3', 'p4']) await join(stub, p);
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    expect(state?.target).toBe(3);
    const seq = await runInDurableObject(stub, (_i, s) => s.storage.get<number>('seq'));
    expect(seq).toBe(1);
    const log = await runInDurableObject(stub, (_i, s) => s.storage.list({ prefix: 'ev:' }));
    expect(log.size).toBe(1);
  });

  it('starts immediately with 4 preassigned players (ranked path)', async () => {
    const stub = stubFor('t-d');
    const players = [1, 2, 3, 4].map((n) => ({ playerId: `p${n}`, handle: `H${n}` }));
    const r = await init(stub, { format: 6, rated: true, players });
    expect(r.status).toBe(200);
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    // preassigned players already own their seats
    expect((await (await join(stub, 'p3')).json<{ seat: number }>()).seat).toBe(2);
  });

  it('validates init body', async () => {
    const stub = stubFor('t-e');
    expect((await init(stub, { format: 5 })).status).toBe(400);
    const stub2 = stubFor('t-f');
    expect((await init(stub2, { players: [{ playerId: 'p1', handle: 'H' }] })).status).toBe(400);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/table-join.test.ts`
Expected: FAIL — stub returns 501.

- [ ] **Step 3: Implement the DO**

Replace `packages/server/src/table-do.ts` entirely:

```ts
import {
  applyMove,
  chooseBotMove,
  createGame,
  eventVisibleTo,
  legalMoves,
  viewFor,
} from '@kerala28/engine';
import type { GameEvent, GameState, Move, Seat } from '@kerala28/engine';
import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION, type SeatInfo, type ServerMsg } from './protocol';
import type { Env } from './env';

export interface TableConfig {
  tableId: string;
  format: 1 | 3 | 6;
  rated: boolean;
  timings: { turnMs: number; reconnectMs: number };
}

/** Server-side seat record. playerId never leaves the DO (publicSeats strips it). */
interface StoredSeat {
  playerId: string | null; // null for bot-owned seats
  handle: string;
  connected: boolean;
  isBot: boolean;
  botControlled: boolean;
}

interface Timers {
  turn?: { deadline: number; seat: Seat; seq: number };
  reconnect: Partial<Record<Seat, number>>;
}

const SEATS: readonly Seat[] = [0, 1, 2, 3];
const DEFAULT_TURN_MS = 45_000;
const DEFAULT_RECONNECT_MS = 60_000;

export class GameTable extends DurableObject<Env> {
  private config: TableConfig | null = null;
  private seats: (StoredSeat | null)[] = [null, null, null, null];
  private state: GameState | null = null;
  private seq = 0;
  private timers: Timers = { reconnect: {} };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(['config', 'seats', 'state', 'seq', 'timers']);
      this.config = (stored.get('config') as TableConfig | undefined) ?? null;
      this.seats = (stored.get('seats') as (StoredSeat | null)[] | undefined) ?? [null, null, null, null];
      this.state = (stored.get('state') as GameState | undefined) ?? null;
      this.seq = (stored.get('seq') as number | undefined) ?? 0;
      this.timers = (stored.get('timers') as Timers | undefined) ?? { reconnect: {} };
    });
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/init') return this.handleInit(req);
    if (req.method === 'POST' && url.pathname === '/join') return this.handleJoin(req);
    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  // ---- HTTP handlers ------------------------------------------------------

  private async handleInit(req: Request): Promise<Response> {
    if (this.config) return Response.json({ error: 'already_exists' }, { status: 409 });
    let body: {
      tableId?: unknown;
      format?: unknown;
      rated?: unknown;
      timings?: { turnMs?: unknown; reconnectMs?: unknown };
      players?: { playerId?: unknown; handle?: unknown }[];
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ error: 'bad_body' }, { status: 400 });
    }
    if (typeof body.tableId !== 'string' || ![1, 3, 6].includes(body.format as number)) {
      return Response.json({ error: 'bad_body' }, { status: 400 });
    }
    if (body.players && (body.players.length !== 4 || body.players.some((p) => typeof p.playerId !== 'string' || typeof p.handle !== 'string'))) {
      return Response.json({ error: 'bad_players' }, { status: 400 });
    }
    this.config = {
      tableId: body.tableId,
      format: body.format as 1 | 3 | 6,
      rated: body.rated === true,
      timings: {
        turnMs: typeof body.timings?.turnMs === 'number' ? body.timings.turnMs : DEFAULT_TURN_MS,
        reconnectMs: typeof body.timings?.reconnectMs === 'number' ? body.timings.reconnectMs : DEFAULT_RECONNECT_MS,
      },
    };
    if (body.players) {
      this.seats = body.players.map((p) => ({
        playerId: p.playerId as string,
        handle: p.handle as string,
        connected: false,
        isBot: false,
        botControlled: false,
      }));
    }
    await this.persistSeats();
    if (this.seats.every((s) => s !== null) && !this.state) await this.startGame();
    return Response.json({ ok: true, tableId: this.config.tableId });
  }

  private async handleJoin(req: Request): Promise<Response> {
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    const handle = req.headers.get('x-handle') ?? 'anon';
    if (!playerId) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    const existing = this.seats.findIndex((s) => s !== null && s.playerId === playerId);
    if (existing !== -1) return Response.json({ seat: existing, tableId: this.config.tableId });
    const free = this.seats.findIndex((s) => s === null);
    if (free === -1) return Response.json({ error: 'table_full' }, { status: 409 });
    this.seats[free] = { playerId, handle, connected: false, isBot: false, botControlled: false };
    await this.persistSeats();
    this.broadcastSeats();
    if (this.seats.every((s) => s !== null) && !this.state) await this.startGame();
    return Response.json({ seat: free, tableId: this.config.tableId });
  }

  // ---- game lifecycle -----------------------------------------------------

  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    const { state, events } = createGame(this.config.format, crypto.randomUUID());
    this.state = state;
    await this.persist(events);
    this.broadcast(events);
  }

  // ---- persistence --------------------------------------------------------

  /** Snapshot + append events under one storage write (atomic). */
  private async persist(events: GameEvent[]): Promise<void> {
    this.seq += 1;
    await this.ctx.storage.put({
      config: this.config,
      seats: this.seats,
      state: this.state,
      seq: this.seq,
      timers: this.timers,
      [`ev:${String(this.seq).padStart(8, '0')}`]: events,
    });
  }

  private async persistSeats(): Promise<void> {
    await this.ctx.storage.put({ config: this.config, seats: this.seats });
  }

  // ---- client messaging (sockets attach in Task 5) ------------------------

  private publicSeats(): SeatInfo[] {
    return SEATS.map((i) => {
      const s = this.seats[i];
      return s
        ? { seat: i, handle: s.handle, occupied: true, connected: s.connected, isBot: s.isBot, botControlled: s.botControlled }
        : { seat: i, handle: 'open', occupied: false, connected: false, isBot: false, botControlled: false };
    });
  }

  /** The ONLY builders of client-bound game payloads: viewFor + eventVisibleTo. */
  private msgFor(seat: Seat, events: GameEvent[] | null): ServerMsg {
    if (!this.state) return { type: 'seats', v: PROTOCOL_VERSION, seats: this.publicSeats() };
    const view = viewFor(this.state, seat);
    const legal = this.state.winner === null && this.state.turn === seat ? legalMoves(this.state, seat) : [];
    const seats = this.publicSeats();
    return events === null
      ? { type: 'state', v: PROTOCOL_VERSION, view, seats, legal }
      : { type: 'events', v: PROTOCOL_VERSION, events: events.filter((e) => eventVisibleTo(e, seat)), view, seats, legal };
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket already gone; close handler reconciles seat state
    }
  }

  private broadcast(events: GameEvent[]): void {
    for (const ws of this.ctx.getWebSockets()) {
      const seat = (ws.deserializeAttachment() as { seat: Seat }).seat;
      this.send(ws, this.msgFor(seat, events));
    }
  }

  private broadcastSeats(): void {
    const msg: ServerMsg = { type: 'seats', v: PROTOCOL_VERSION, seats: this.publicSeats() };
    for (const ws of this.ctx.getWebSockets()) this.send(ws, msg);
  }
}
```

Note: `chooseBotMove`, `applyMove`, and `Move` are imported now but first used in Tasks 6–7; if the linter flags unused imports, keep the import list minimal in this task (`createGame`, `eventVisibleTo`, `legalMoves`, `viewFor`, types) and extend it in the tasks that need more.

- [ ] **Step 4: Run tests**

Run: `pnpm -F @kerala28/server test`
Expected: all passing, including the 5 new table-join tests.

Run: `pnpm -F @kerala28/server typecheck`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/table-do.ts packages/server/tests/table-join.test.ts
git commit -m "feat(server): GameTable DO with seat assignment, game start, and persistent event log"
```

---

### Task 5: GameTable WebSockets — attach, welcome, resync, presence

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Create: `packages/server/tests/ws-helpers.ts`
- Test: `packages/server/tests/table-ws.test.ts`

**Interfaces:**
- Consumes: Task 4 DO fields/helpers; `parseClientMsg` from `./protocol`.
- Produces:
  - `GET /ws` on the DO (headers `x-player-id` + `Upgrade: websocket`) → 101 for seated players; welcome message (`state` if started, else `seats`); hibernation attachment `{ seat, playerId }`; duplicate connections for a seat close the older socket (code 4000, reason `replaced`).
  - `webSocketMessage`: `ping` → `pong`; `resync` → fresh `state` message; anything unparseable → `error` code `bad_message`.
  - `webSocketClose`: marks seat disconnected, broadcasts `seats` (reconnect window logic lands in Task 8).
  - Test helper `WsClient` used by every later test file:

```ts
class WsClient {
  static connect(path: string): Promise<WsClient>;   // throws on non-101
  next(): Promise<ServerMsg>;                        // FIFO queue, 5s timeout
  nextOfType<T extends ServerMsg['type']>(type: T): Promise<Extract<ServerMsg, { type: T }>>;
  on(fn: (m: ServerMsg) => void): void;              // additionally observe every message
  send(msg: ClientMsg): void;
  close(): void;
}
async function guest(): Promise<{ token: string; playerId: string; handle: string }>;
```

- [ ] **Step 1: Write the test helper**

`WsClient.connect` goes through the Worker (used from Task 10 on); until then, table tests talk to the DO directly via `env.GAME_TABLE` with identity headers using `WsClient.doSocket`.

`packages/server/tests/ws-helpers.ts`:

```ts
import { SELF } from 'cloudflare:test';
import type { ClientMsg, ServerMsg } from '../src/protocol';

export class WsClient {
  private queue: ServerMsg[] = [];
  private waiters: ((m: ServerMsg) => void)[] = [];
  private listeners: ((m: ServerMsg) => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data as string) as ServerMsg;
      for (const fn of this.listeners) fn(msg);
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
  }

  /** Connect through the Worker (public API path). */
  static async connect(path: string): Promise<WsClient> {
    const res = await SELF.fetch(`https://example.com${path}`, { headers: { Upgrade: 'websocket' } });
    if (res.status !== 101) throw new Error(`upgrade failed: ${res.status} ${await res.text()}`);
    if (!res.webSocket) throw new Error('no webSocket on 101 response');
    return new WsClient(res.webSocket);
  }

  /** Connect straight to a GameTable DO stub with trusted identity headers. */
  static async doSocket(stub: DurableObjectStub, playerId: string): Promise<WsClient> {
    const res = await stub.fetch('https://do/ws', {
      headers: { Upgrade: 'websocket', 'x-player-id': playerId },
    });
    if (res.status !== 101) throw new Error(`upgrade failed: ${res.status} ${await res.text()}`);
    if (!res.webSocket) throw new Error('no webSocket on 101 response');
    return new WsClient(res.webSocket);
  }

  next(): Promise<ServerMsg> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for server message')), 5000);
      this.waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  }

  async nextOfType<T extends ServerMsg['type']>(type: T): Promise<Extract<ServerMsg, { type: T }>> {
    for (let i = 0; i < 500; i++) {
      const msg = await this.next();
      if (msg.type === type) return msg as Extract<ServerMsg, { type: T }>;
    }
    throw new Error(`no ${type} message within 500 messages`);
  }

  on(fn: (m: ServerMsg) => void): void {
    this.listeners.push(fn);
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    try {
      this.ws.close(1000, 'test done');
    } catch {
      // already closed
    }
  }
}

export async function guest(): Promise<{ token: string; playerId: string; handle: string }> {
  const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
  if (res.status !== 200) throw new Error(`guest failed: ${res.status}`);
  return res.json();
}
```

- [ ] **Step 2: Write the failing tests**

`packages/server/tests/table-ws.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function seatedTable(name: string, players = ['p1', 'p2', 'p3', 'p4']) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: name, format: 1, rated: false }) });
  for (const p of players) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

describe('GameTable websockets', () => {
  it('rejects unseated players and non-upgrade requests', async () => {
    const stub = await seatedTable('w-a', ['p1']);
    const noUpgrade = await stub.fetch('https://do/ws', { headers: { 'x-player-id': 'p1' } });
    expect(noUpgrade.status).toBe(426);
    await expect(WsClient.doSocket(stub, 'stranger')).rejects.toThrow('403');
  });

  it('welcomes each seat with its own redacted view and never another hand', async () => {
    const stub = await seatedTable('w-b');
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const views = await Promise.all(clients.map(async (c) => (await c.nextOfType('state')).view));
    views.forEach((view, i) => {
      expect(view.seat).toBe(i);
      expect(view.hand).toHaveLength(4);
      expect(view.phase).toBe('bidding');
    });
    const allHands = views.map((v) => new Set(v.hand));
    for (let a = 0; a < 4; a++)
      for (let b = 0; b < 4; b++)
        if (a !== b) for (const card of allHands[b]!) expect(allHands[a]!.has(card)).toBe(false);
    clients.forEach((c) => c.close());
  });

  it('answers resync and ping', async () => {
    const stub = await seatedTable('w-c');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.send({ type: 'resync' });
    const resynced = await c.nextOfType('state');
    expect(resynced.view.seat).toBe(0);
    c.send({ type: 'ping' });
    expect((await c.next()).type).toBe('pong');
    c.close();
  });

  it('broadcasts presence on connect/disconnect and replaces duplicate connections', async () => {
    const stub = await seatedTable('w-d');
    const c1 = await WsClient.doSocket(stub, 'p1');
    await c1.nextOfType('state');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c2.nextOfType('state');
    const seatsMsg = await c1.nextOfType('seats');
    expect(seatsMsg.seats[1]?.connected).toBe(true);
    const c1dup = await WsClient.doSocket(stub, 'p1');
    await c1dup.nextOfType('state');
    c2.close();
    const afterClose = await c1dup.nextOfType('seats');
    expect(afterClose.seats[1]?.connected).toBe(false);
    c1dup.close();
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/table-ws.test.ts`
Expected: FAIL — `/ws` returns 404.

- [ ] **Step 4: Implement WS handling in `table-do.ts`**

Add to the `fetch` router (before the 404):

```ts
    if (req.method === 'GET' && url.pathname === '/ws') return this.handleWs(req);
```

Add these methods and the attachment type:

```ts
interface Attachment {
  seat: Seat;
  playerId: string;
}
```

```ts
  private handleWs(req: Request): Response {
    if (req.headers.get('Upgrade') !== 'websocket') {
      return Response.json({ error: 'expected_websocket' }, { status: 426 });
    }
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    const seat = this.seats.findIndex((s) => s !== null && s.playerId === playerId);
    if (!playerId || seat === -1) return Response.json({ error: 'not_seated' }, { status: 403 });

    for (const old of this.ctx.getWebSockets(String(seat))) old.close(4000, 'replaced');

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ seat: seat as Seat, playerId } satisfies Attachment);
    this.ctx.acceptWebSocket(server, [String(seat)]);

    const s = this.seats[seat];
    if (s) {
      s.connected = true;
      s.botControlled = false;
    }
    delete this.timers.reconnect[seat as Seat];
    void this.persistSeats();
    this.send(server, this.msgFor(seat as Seat, null));
    this.broadcastSeats();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const msg = parseClientMsg(message);
    const { seat } = ws.deserializeAttachment() as Attachment;
    if (!msg) {
      this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: 'bad_message' });
      return;
    }
    if (msg.type === 'ping') {
      this.send(ws, { type: 'pong', v: PROTOCOL_VERSION });
      return;
    }
    if (msg.type === 'resync') {
      this.send(ws, this.msgFor(seat, null));
      return;
    }
    // msg.type === 'move' lands in Task 6
    this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: 'not_implemented' });
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat } = ws.deserializeAttachment() as Attachment;
    const remaining = this.ctx.getWebSockets(String(seat)).filter((w) => w !== ws);
    if (remaining.length > 0) return; // this socket was replaced; seat still connected
    const s = this.seats[seat];
    if (!s) return;
    s.connected = false;
    await this.persistSeats();
    this.broadcastSeats();
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
```

Also add `parseClientMsg` to the `./protocol` import.

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/table-do.ts packages/server/tests/ws-helpers.ts packages/server/tests/table-ws.test.ts
git commit -m "feat(server): hibernating table websockets with per-seat welcome, resync, presence"
```

---

### Task 6: Move handling — apply, persist, redacted broadcast

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Test: `packages/server/tests/table-moves.test.ts`

**Interfaces:**
- Consumes: `applyMove` from engine; Task 5 socket plumbing.
- Produces: `webSocketMessage` handles `{type:'move'}`: overwrites `move.seat` with the attachment seat, applies, persists, broadcasts `events` messages (per-seat filtered) to all sockets; rejection sends `{type:'error', code: <engine error string>}` to the sender ONLY with no state change. Private method `applyAndBroadcast(move: Move): Promise<boolean>` (returns ok) that Tasks 7–8 reuse for bot moves.

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/table-moves.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState, Move } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function startedTable(name: string) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: name, format: 1, rated: false }) });
  for (const p of ['p1', 'p2', 'p3', 'p4']) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
  const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
  return { stub, clients, welcomes };
}

describe('GameTable moves', () => {
  it('applies a legal move and fans out filtered events + views to every seat', async () => {
    const { clients, welcomes } = await startedTable('m-a');
    const turn = welcomes[0]!.view.turn;
    const mover = clients[turn]!;
    const legal = welcomes[turn]!.legal;
    expect(legal.length).toBeGreaterThan(0);
    mover.send({ type: 'move', move: legal[0]! });
    const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
    for (const u of updates) {
      for (const e of u.events) {
        if (e.type === 'dealt') expect(e.visibleTo).toBe(u.view.seat);
      }
    }
    // exactly the new turn seat received legal moves
    updates.forEach((u) => {
      if (u.view.seat === u.view.turn) expect(u.legal.length).toBeGreaterThan(0);
      else expect(u.legal).toEqual([]);
    });
  });

  it('rejects an illegal move to the sender only, with no state change', async () => {
    const { stub, clients, welcomes } = await startedTable('m-b');
    const turn = welcomes[0]!.view.turn;
    const notTurn = ((turn + 1) % 4) as 0 | 1 | 2 | 3;
    const before = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    clients[notTurn]!.send({ type: 'move', move: { type: 'PASS', seat: notTurn } });
    const err = await clients[notTurn]!.nextOfType('error');
    expect(err.code).toBe('not_your_turn');
    const after = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(after).toEqual(before);
    // others heard nothing: a subsequent ping answers before any broadcast arrives
    clients[turn]!.send({ type: 'ping' });
    expect((await clients[turn]!.next()).type).toBe('pong');
  });

  it('overwrites a spoofed seat with the socket seat', async () => {
    const { clients, welcomes } = await startedTable('m-c');
    const turn = welcomes[0]!.view.turn;
    const spoofer = ((turn + 1) % 4) as 0 | 1 | 2 | 3;
    // spoofer claims to be the turn seat; server must treat it as spoofer's seat
    const forged: Move = { type: 'PASS', seat: turn };
    clients[spoofer]!.send({ type: 'move', move: forged });
    const err = await clients[spoofer]!.nextOfType('error');
    expect(err.code).toBe('not_your_turn');
  });

  it('plays a full hand of random legal moves over the wire without leaking a card', async () => {
    const { clients, welcomes } = await startedTable('m-d');
    const latest: (ServerMsg & { type: 'state' | 'events' })[] = [...welcomes];
    const frames: string[][] = [[], [], [], []];
    clients.forEach((c, i) => c.on((m) => frames[i]!.push(JSON.stringify(m))));
    let winner = welcomes[0]!.view.winner;
    let guard = 0;
    while (winner === null && guard++ < 500) {
      const turnSeat = latest[0]!.view.turn;
      const legal = latest[turnSeat]!.legal;
      expect(legal.length).toBeGreaterThan(0);
      clients[turnSeat]!.send({ type: 'move', move: legal[Math.floor(Math.random() * legal.length)]! });
      const updates = await Promise.all(clients.map((c) => c.nextOfType('events')));
      updates.forEach((u, i) => (latest[i] = u));
      winner = updates[0]!.view.winner;
    }
    expect(winner).not.toBeNull(); // format 1 + cut rule terminates fast
    // wire sweep: no frame delivered to seat i may contain a dealt event for another seat
    frames.forEach((seatFrames, i) => {
      for (const f of seatFrames) {
        const parsed = JSON.parse(f) as ServerMsg;
        if (parsed.type === 'events') {
          for (const e of parsed.events) {
            if (e.type === 'dealt') expect(e.visibleTo).toBe(i);
          }
        }
      }
    });
    clients.forEach((c) => c.close());
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/table-moves.test.ts`
Expected: FAIL — move messages answered with `not_implemented`.

- [ ] **Step 3: Implement move handling**

In `table-do.ts`, add `applyMove` and `Move` to the engine imports if not present. Add this method:

```ts
  /** Apply a move, persist, and fan out. Returns null on success, engine error string on rejection. */
  private async applyAndBroadcast(move: Move): Promise<string | null> {
    if (!this.state) return 'not_started';
    const r = applyMove(this.state, move);
    if (!r.ok) return r.error;
    this.state = r.state;
    await this.persist(r.events);
    this.broadcast(r.events);
    return null;
  }
```

and replace the `// msg.type === 'move' lands in Task 6` block of `webSocketMessage` with:

```ts
    if (msg.type === 'move') {
      const move = { ...msg.move, seat } as Move; // server-authoritative seat
      const error = await this.applyAndBroadcast(move);
      if (error) this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: error });
      return;
    }
```

(Delete the temporary `not_implemented` fallback line from Task 5.)

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/table-do.ts packages/server/tests/table-moves.test.ts
git commit -m "feat(server): server-authoritative move handling with redacted fan-out"
```

---

### Task 7: Bots — fill-bots endpoint and auto-play loop

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Test: `packages/server/tests/table-bots.test.ts`

**Interfaces:**
- Consumes: `chooseBotMove` from engine; `applyAndBroadcast` from Task 6.
- Produces:
  - `POST /fill-bots` (identity headers; caller must be seated) → fills every empty seat with a bot (`playerId: null`, `isBot: true`, handles `Appu`/`Bindu`/`Chandu`/`Devu` by seat), starts the game if it hadn't, runs bots. 403 if caller unseated, 404 before init.
  - `runBots(): Promise<void>` — while it's a bot-driven seat's turn (`isBot || botControlled`) and the match isn't over, compute `chooseBotMove(viewFor(state, seat), legalMoves(state, seat))` and `applyAndBroadcast` it; throw if the bot ever produces an illegal move. Called after `startGame` and after every human move.
  - `isBotSeat(seat: Seat): boolean`.

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/table-bots.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

describe('GameTable bots', () => {
  it('fill-bots requires a seated caller', async () => {
    const stub = stubFor('b-a');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-a', format: 1, rated: false }) });
    const r = await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'stranger' } });
    expect(r.status).toBe(403);
  });

  it('one human + fill-bots plays a full format-1 match to completion', async () => {
    const stub = stubFor('b-b');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-b', format: 1, rated: false }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
    const c = await WsClient.doSocket(stub, 'human');
    await c.nextOfType('seats'); // welcome (game not started yet)

    const done = new Promise<void>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('match did not complete')), 20_000);
      c.on((m: ServerMsg) => {
        if (m.type !== 'events' && m.type !== 'state') return;
        if (m.view.winner !== null) {
          clearTimeout(guard);
          resolve();
          return;
        }
        if (m.legal.length > 0) {
          c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
        }
      });
    });

    const fill = await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
    expect(fill.status).toBe(200);
    expect(await fill.json()).toEqual({ ok: true, filled: 3 });
    await done;

    // every dealt event the human ever received was their own
    // (bot moves flowed through the same redacted broadcast path)
    c.close();
  });

  it('bot seats appear in seats info with isBot true and stable handles', async () => {
    const stub = stubFor('b-c');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 'b-c', format: 1, rated: false }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' } });
    await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
    const c = await WsClient.doSocket(stub, 'human');
    const welcome = await c.nextOfType('state');
    const bots = welcome.seats.filter((s) => s.isBot);
    expect(bots).toHaveLength(3);
    expect(new Set(bots.map((b) => b.handle)).size).toBe(3);
    c.close();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/table-bots.test.ts`
Expected: FAIL — `/fill-bots` 404s.

- [ ] **Step 3: Implement bots**

In `table-do.ts`:

Add the route:

```ts
    if (req.method === 'POST' && url.pathname === '/fill-bots') return this.handleFillBots(req);
```

Add a constant near the top:

```ts
const BOT_NAMES: readonly string[] = ['Appu', 'Bindu', 'Chandu', 'Devu'];
```

Add the handler and bot loop:

```ts
  private async handleFillBots(req: Request): Promise<Response> {
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    if (!playerId || !this.seats.some((s) => s !== null && s.playerId === playerId)) {
      return Response.json({ error: 'not_seated' }, { status: 403 });
    }
    let filled = 0;
    for (const i of SEATS) {
      if (this.seats[i] === null) {
        this.seats[i] = { playerId: null, handle: BOT_NAMES[i] ?? `Bot ${i}`, connected: true, isBot: true, botControlled: false };
        filled += 1;
      }
    }
    await this.persistSeats();
    this.broadcastSeats();
    if (!this.state) await this.startGame();
    else await this.runBots();
    return Response.json({ ok: true, filled });
  }

  private isBotSeat(seat: Seat): boolean {
    const s = this.seats[seat];
    return s !== null && s !== undefined && (s.isBot || s.botControlled);
  }

  /** Let bot-driven seats move until it's a human's turn or the match ends. */
  private async runBots(): Promise<void> {
    let guard = 0;
    while (this.state && this.state.winner === null && this.isBotSeat(this.state.turn)) {
      if (++guard > 10_000) throw new Error('runBots guard exceeded');
      const seat = this.state.turn;
      const legal = legalMoves(this.state, seat);
      const move = chooseBotMove(viewFor(this.state, seat), legal);
      const error = await this.applyAndBroadcast(move);
      if (error) throw new Error(`bot produced illegal move: ${error}`);
    }
  }
```

Call `runBots` at the two spots where humans hand over control:

1. At the end of `startGame()` add `await this.runBots();`
2. In `webSocketMessage`'s move branch, after a successful apply:

```ts
    if (msg.type === 'move') {
      const move = { ...msg.move, seat } as Move; // server-authoritative seat
      const error = await this.applyAndBroadcast(move);
      if (error) {
        this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: error });
        return;
      }
      await this.runBots();
      return;
    }
```

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing (bot match completes in seconds thanks to the cut rule).
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/table-do.ts packages/server/tests/table-bots.test.ts
git commit -m "feat(server): bot seat filling and auto-play loop"
```

---

### Task 8: Timers — turn timeout, disconnect takeover, reclaim

**Files:**
- Modify: `packages/server/src/table-do.ts`
- Test: `packages/server/tests/table-timers.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7 plumbing; `TableConfig.timings` from Task 4; DO alarms.
- Produces:
  - `armTurnTimer()` — after every state change: if the new turn seat is a connected human, set `timers.turn = { deadline: now + timings.turnMs, seat, seq }`; bots/botControlled seats get no timer. Persist timers, schedule the alarm at the earliest pending deadline.
  - On turn-timer expiry (seat unchanged since arming, checked via `seq`): the bot plays **one** move for that seat (seat stays human-owned), then `runBots()` + re-arm.
  - On `webSocketClose` during a live match: `timers.reconnect[seat] = now + timings.reconnectMs`. On expiry while still disconnected: `botControlled = true`, broadcast seats, `runBots()`.
  - On reconnect (`handleWs`): clear reconnect deadline, `botControlled = false` (human reclaims mid-game), fresh `state` message — Task 5 already wrote this; this task makes the timer bookkeeping real.
  - `alarm()` — processes due turn + reconnect deadlines, reschedules the earliest remaining one.

- [ ] **Step 1: Write the failing tests**

Timers are tested with tiny `timings` overrides and real waits via `vi.waitFor` — no fake clocks (workerd alarms fire for real in the test runtime).

`packages/server/tests/table-timers.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function tableWithTimings(name: string, timings: { turnMs?: number; reconnectMs?: number }) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, timings }),
  });
  for (const p of ['p1', 'p2', 'p3', 'p4']) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

const seqOf = (stub: DurableObjectStub) => runInDurableObject(stub, (_i, s) => s.storage.get<number>('seq'));

describe('GameTable timers', () => {
  it('auto-plays one move for a stalled human turn', async () => {
    const stub = await tableWithTimings('t-turn', { turnMs: 150, reconnectMs: 60_000 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    await Promise.all(clients.map((c) => c.nextOfType('state')));
    const before = await seqOf(stub);
    // nobody moves; the turn timer must fire and advance the game exactly once, then re-arm
    await vi.waitFor(async () => expect(await seqOf(stub)).toBeGreaterThan(before!), { timeout: 5000, interval: 50 });
    clients.forEach((c) => c.close());
  });

  it('does not fire a stale turn timer after the human moved', async () => {
    const stub = await tableWithTimings('t-stale', { turnMs: 300, reconnectMs: 60_000 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
    const turn = welcomes[0]!.view.turn;
    clients[turn]!.send({ type: 'move', move: welcomes[turn]!.legal[0]! });
    await Promise.all(clients.map((c) => c.nextOfType('events')));
    const seqAfterMove = await seqOf(stub);
    // wait past the ORIGINAL deadline; only the re-armed timer for the next seat may fire later
    await new Promise((r) => setTimeout(r, 350));
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    // seq may have advanced by exactly the new seat's timeout — never twice for the same seat
    expect((await seqOf(stub))! - seqAfterMove!).toBeLessThanOrEqual(1);
    expect(state).not.toBeNull();
    clients.forEach((c) => c.close());
  });

  it('bot takes over a disconnected seat after the reconnect window and human reclaims', async () => {
    const stub = await tableWithTimings('t-dc', { turnMs: 60_000, reconnectMs: 100 });
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    const welcomes = await Promise.all(clients.map((c) => c.nextOfType('state')));
    const turn = welcomes[0]!.view.turn;
    // the turn player disconnects mid-match
    clients[turn]!.close();
    // after the window the bot takes the seat and plays (game advances without the human)
    const others = clients.filter((_, i) => i !== turn);
    await vi.waitFor(
      async () => {
        const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
        expect(seats?.[turn]?.botControlled).toBe(true);
      },
      { timeout: 5000, interval: 50 },
    );
    // human reclaims: botControlled flips off and a fresh view arrives
    const back = await WsClient.doSocket(stub, `p${turn + 1}`);
    const fresh = await back.nextOfType('state');
    expect(fresh.view.seat).toBe(turn);
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
    expect(seats?.[turn]?.botControlled).toBe(false);
    back.close();
    others.forEach((c) => c.close());
  });

  it('no reconnect takeover before the game starts or after it ends', async () => {
    const stub = stubFor('t-lobby');
    await stub.fetch('https://do/init', { method: 'POST', body: JSON.stringify({ tableId: 't-lobby', format: 1, rated: false, timings: { reconnectMs: 50 } }) });
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': 'p1', 'x-handle': 'p1' } });
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('seats');
    c.close();
    await new Promise((r) => setTimeout(r, 200));
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<{ botControlled: boolean }[]>('seats'));
    expect(seats?.[0]?.botControlled).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/table-timers.test.ts`
Expected: FAIL — no alarm logic exists; seq never advances without a client move.

- [ ] **Step 3: Implement timers**

In `table-do.ts` add:

```ts
  private async scheduleAlarm(): Promise<void> {
    await this.ctx.storage.put('timers', this.timers);
    const deadlines: number[] = [];
    if (this.timers.turn) deadlines.push(this.timers.turn.deadline);
    for (const d of Object.values(this.timers.reconnect)) if (typeof d === 'number') deadlines.push(d);
    if (deadlines.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private async armTurnTimer(): Promise<void> {
    if (!this.config || !this.state || this.state.winner !== null) {
      this.timers.turn = undefined;
      await this.scheduleAlarm();
      return;
    }
    const seat = this.state.turn;
    if (this.isBotSeat(seat)) this.timers.turn = undefined; // bots move via runBots, not timers
    else this.timers.turn = { deadline: Date.now() + this.config.timings.turnMs, seat, seq: this.seq };
    await this.scheduleAlarm();
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    const turn = this.timers.turn;
    if (turn && turn.deadline <= now) {
      this.timers.turn = undefined;
      if (this.state && this.state.winner === null && this.state.turn === turn.seat && this.seq === turn.seq) {
        // stalled human: the bot plays exactly one move on their behalf
        const legal = legalMoves(this.state, turn.seat);
        const move = chooseBotMove(viewFor(this.state, turn.seat), legal);
        const error = await this.applyAndBroadcast(move);
        if (error) throw new Error(`timeout auto-play illegal: ${error}`);
        await this.runBots();
      }
    }
    for (const [key, deadline] of Object.entries(this.timers.reconnect)) {
      if (typeof deadline === 'number' && deadline <= now) {
        const seat = Number(key) as Seat;
        delete this.timers.reconnect[seat];
        const s = this.seats[seat];
        if (s && !s.connected && !s.isBot && this.state && this.state.winner === null) {
          s.botControlled = true;
          await this.persistSeats();
          this.broadcastSeats();
          await this.runBots();
        }
      }
    }
    await this.armTurnTimer(); // also persists timers + schedules next earliest deadline
  }
```

Wire the arming points:

1. End of `startGame()` (after `runBots()`): `await this.armTurnTimer();`
2. End of the successful-move branch in `webSocketMessage` (after `runBots()`): `await this.armTurnTimer();`
3. End of `handleFillBots` (after start/runBots): `await this.armTurnTimer();`
4. In `handleWs` (reconnect): replace `void this.persistSeats();` with

```ts
    void this.persistSeats();
    void this.scheduleAlarm();
```

(the deadline for that seat was already deleted a line above).

5. In `webSocketClose`, after marking disconnected and before `persistSeats`:

```ts
    if (this.config && this.state && this.state.winner === null && !s.isBot) {
      this.timers.reconnect[seat] = Date.now() + this.config.timings.reconnectMs;
      await this.scheduleAlarm();
    }
```

`runBots()` in Task 7 stays timer-free; `armTurnTimer` is always called right after it by the four call sites above (alarm included — its final line re-arms).

- [ ] **Step 4: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing. If the stale-timer test flakes on a slow machine, widen its timings (300→500ms) rather than weakening assertions.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/table-do.ts packages/server/tests/table-timers.test.ts
git commit -m "feat(server): turn timeout auto-play and disconnect bot takeover with reclaim"
```

---

### Task 9: Matchmaker DO — ranked queues with widening rating window

**Files:**
- Rewrite: `packages/server/src/matchmaker-do.ts` (replaces Task 1 stub)
- Test: `packages/server/tests/matchmaker.test.ts`

**Interfaces:**
- Consumes: `Env.GAME_TABLE` (creates tables), `Env.MM_*` overrides, `PROTOCOL_VERSION`/`ServerMsg` from `./protocol`.
- Produces:
  - `GET /queue?format=3|6&rating=<n>` on the DO (headers `x-player-id`, `x-handle`, `Upgrade: websocket`) → 101. The queue IS the set of connected sockets (attachment `{ playerId, handle, format, rating, since }`); closing the socket leaves the queue. A player re-queuing closes their previous socket (code 4001, `requeued`).
  - Matching: anchored on the longest-waiting player; window `base + step * floor(waitedMs / stepMs)` (defaults 150 / 100 / 10000, env-overridable via `MM_WINDOW_BASE`, `MM_WINDOW_STEP`, `MM_WINDOW_STEP_MS`); the 3 rating-nearest others within the window complete a table. Seats are crypto-shuffled (random partners). Table id `crypto.randomUUID()`; GameTable `/init` is called with `rated: true` and the 4 players preassigned; each player receives `{ type: 'matched', v, tableId, seat }` and the socket closes (code 1000, `matched`).
  - A 2s alarm re-scans while anyone is queued (wait-widening needs the clock to move even with no new joins).

- [ ] **Step 1: Write the failing tests**

`packages/server/tests/matchmaker.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';

function mmStub() {
  return env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
}

async function queueSocket(playerId: string, format: 3 | 6, rating: number) {
  const res = await mmStub().fetch(`https://do/queue?format=${format}&rating=${rating}`, {
    headers: { Upgrade: 'websocket', 'x-player-id': playerId, 'x-handle': playerId },
  });
  if (res.status !== 101 || !res.webSocket) throw new Error(`queue upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  const matched = new Promise<Extract<ServerMsg, { type: 'matched' }>>((resolve) => {
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data as string) as ServerMsg;
      if (m.type === 'matched') resolve(m);
    });
  });
  return { ws, matched };
}

describe('Matchmaker', () => {
  it('rejects bad formats and missing identity', async () => {
    const bad = await mmStub().fetch('https://do/queue?format=1&rating=1500', {
      headers: { Upgrade: 'websocket', 'x-player-id': 'p', 'x-handle': 'p' },
    });
    expect(bad.status).toBe(400);
    const anon = await mmStub().fetch('https://do/queue?format=3&rating=1500', { headers: { Upgrade: 'websocket' } });
    expect(anon.status).toBe(401);
  });

  it('matches 4 close-rated players onto one started table with all 4 seats', async () => {
    const entries = await Promise.all(
      ['q1', 'q2', 'q3', 'q4'].map((p, i) => queueSocket(p, 3, 1500 + i * 10)),
    );
    const results = await Promise.all(entries.map((e) => e.matched));
    const tableIds = new Set(results.map((r) => r.tableId));
    expect(tableIds.size).toBe(1);
    expect(new Set(results.map((r) => r.seat)).size).toBe(4);
    const tableId = results[0]!.tableId;
    const stub = env.GAME_TABLE.get(env.GAME_TABLE.idFromName(tableId));
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    expect(state?.target).toBe(3);
  });

  it('keeps format queues separate', async () => {
    const three = await Promise.all(['a1', 'a2', 'a3'].map((p) => queueSocket(p, 3, 1500)));
    const six = await queueSocket('b1', 6, 1500);
    // 3 in format-3 + 1 in format-6: nobody matches
    await new Promise((r) => setTimeout(r, 300));
    const settled = await Promise.race([
      Promise.any([...three.map((e) => e.matched), six.matched]).then(() => 'matched'),
      Promise.resolve('pending'),
    ]);
    expect(settled).toBe('pending');
    const fourth = await queueSocket('a4', 3, 1500);
    const results = await Promise.all([...three.map((e) => e.matched), fourth.matched]);
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
    six.ws.close(1000, 'test done');
  });

  it('widens the window with wait time (far ratings match only after waiting)', async () => {
    // overrides from vitest.config.ts: base=50, step=1000, stepMs=200 (set in Step 3)
    const low = await Promise.all(['w1', 'w2'].map((p) => queueSocket(p, 6, 1000)));
    const high = await Promise.all(['w3', 'w4'].map((p) => queueSocket(p, 6, 1400)));
    // initial window (50) cannot bridge 400 points; after ~200ms it widens by 1000
    const results = await Promise.all([...low, ...high].map((e) => e.matched));
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
  }, 10_000);

  it('leaving the queue (socket close) prevents matching', async () => {
    const stayers = await Promise.all(['l1', 'l2', 'l3'].map((p) => queueSocket(p, 3, 1500)));
    const leaver = await queueSocket('l4', 3, 1500);
    leaver.ws.close(1000, 'changed my mind');
    await new Promise((r) => setTimeout(r, 300));
    const settled = await Promise.race([
      Promise.any(stayers.map((e) => e.matched)).then(() => 'matched'),
      Promise.resolve('pending'),
    ]);
    expect(settled).toBe('pending');
    stayers.forEach((e) => e.ws.close(1000, 'test done'));
  });
});
```

- [ ] **Step 2: Add matchmaker window overrides for tests**

In `packages/server/vitest.config.ts`, extend the miniflare bindings:

```ts
        miniflare: {
          bindings: {
            DEV_AUTH_SECRET: 'test-secret',
            MM_WINDOW_BASE: '50',
            MM_WINDOW_STEP: '1000',
            MM_WINDOW_STEP_MS: '200',
          },
        },
```

(Production leaves the `MM_*` vars unset and gets 150/100/10000.)

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/matchmaker.test.ts`
Expected: FAIL — stub returns 501.

- [ ] **Step 4: Implement the Matchmaker**

Replace `packages/server/src/matchmaker-do.ts` entirely:

```ts
import type { Seat } from '@kerala28/engine';
import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION, type ServerMsg } from './protocol';
import type { Env } from './env';

interface QueueAttachment {
  playerId: string;
  handle: string;
  format: 3 | 6;
  rating: number;
  since: number;
}

const SCAN_MS = 2000;

function shuffledSeats(): Seat[] {
  const seats: Seat[] = [0, 1, 2, 3];
  for (let i = seats.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
    const a = seats[i]!;
    seats[i] = seats[j]!;
    seats[j] = a;
  }
  return seats;
}

export class Matchmaker extends DurableObject<Env> {
  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.pathname !== '/queue') {
      return Response.json({ error: 'not_found' }, { status: 404 });
    }
    if (req.headers.get('Upgrade') !== 'websocket') {
      return Response.json({ error: 'expected_websocket' }, { status: 426 });
    }
    const playerId = req.headers.get('x-player-id');
    const handle = req.headers.get('x-handle') ?? 'anon';
    if (!playerId) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    const format = Number(url.searchParams.get('format'));
    if (format !== 3 && format !== 6) return Response.json({ error: 'bad_format' }, { status: 400 });
    const rating = Number(url.searchParams.get('rating')) || 1500;

    for (const old of this.ctx.getWebSockets()) {
      if ((old.deserializeAttachment() as QueueAttachment).playerId === playerId) old.close(4001, 'requeued');
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ playerId, handle, format, rating, since: Date.now() } satisfies QueueAttachment);
    this.ctx.acceptWebSocket(server);
    await this.tryMatch(format);
    await this.armScan();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async alarm(): Promise<void> {
    await this.tryMatch(3);
    await this.tryMatch(6);
    await this.armScan();
  }

  override async webSocketClose(): Promise<void> {
    // queue membership derives from live sockets; nothing to clean up
  }

  private windowFor(waitedMs: number): number {
    const base = Number(this.env.MM_WINDOW_BASE ?? '') || 150;
    const step = Number(this.env.MM_WINDOW_STEP ?? '') || 100;
    const stepMs = Number(this.env.MM_WINDOW_STEP_MS ?? '') || 10_000;
    return base + step * Math.floor(waitedMs / stepMs);
  }

  private queue(format: 3 | 6): { ws: WebSocket; a: QueueAttachment }[] {
    return this.ctx
      .getWebSockets()
      .map((ws) => ({ ws, a: ws.deserializeAttachment() as QueueAttachment }))
      .filter((e) => e.a.format === format)
      .sort((x, y) => x.a.since - y.a.since);
  }

  private async tryMatch(format: 3 | 6): Promise<void> {
    for (;;) {
      const q = this.queue(format);
      if (q.length < 4) return;
      const anchor = q[0]!;
      const window = this.windowFor(Date.now() - anchor.a.since);
      const partners = q
        .slice(1)
        .filter((e) => Math.abs(e.a.rating - anchor.a.rating) <= window)
        .sort((x, y) => Math.abs(x.a.rating - anchor.a.rating) - Math.abs(y.a.rating - anchor.a.rating))
        .slice(0, 3);
      if (partners.length < 3) return;
      const players = [anchor, ...partners];
      const seats = shuffledSeats(); // random partners: seat i of the table goes to players[idx]
      const tableId = crypto.randomUUID();
      const ordered: { playerId: string; handle: string }[] = [
        { playerId: '', handle: '' },
        { playerId: '', handle: '' },
        { playerId: '', handle: '' },
        { playerId: '', handle: '' },
      ];
      players.forEach((p, idx) => {
        ordered[seats[idx]!] = { playerId: p.a.playerId, handle: p.a.handle };
      });
      const stub = this.env.GAME_TABLE.get(this.env.GAME_TABLE.idFromName(tableId));
      const res = await stub.fetch('https://do/init', {
        method: 'POST',
        body: JSON.stringify({ tableId, format, rated: true, players: ordered }),
      });
      if (!res.ok) return; // extraordinarily unlikely (fresh uuid); players stay queued, next scan retries
      players.forEach((p, idx) => {
        const msg: ServerMsg = { type: 'matched', v: PROTOCOL_VERSION, tableId, seat: seats[idx]! };
        try {
          p.ws.send(JSON.stringify(msg));
          p.ws.close(1000, 'matched');
        } catch {
          // player vanished at the last instant; the table's reconnect window handles it
        }
      });
      // loop: more than one foursome may be ready
    }
  }

  private async armScan(): Promise<void> {
    if (this.ctx.getWebSockets().length === 0) return;
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + SCAN_MS);
    }
  }
}
```

- [ ] **Step 5: Run tests, typecheck, commit**

Run: `pnpm -F @kerala28/server test` — all passing.
Run: `pnpm -F @kerala28/server typecheck` — clean.

```bash
git add packages/server/src/matchmaker-do.ts packages/server/vitest.config.ts packages/server/tests/matchmaker.test.ts
git commit -m "feat(server): matchmaker DO with widening rating window and random seats"
```

---

### Task 10: Worker API routes, rate limiting, and end-to-end integration

**Files:**
- Create: `packages/server/src/ratelimit.ts`
- Rewrite: `packages/server/src/worker.ts`
- Create: `packages/server/README.md`
- Test: `packages/server/tests/integration.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces the public HTTP surface (all under the Worker; DOs are never internet-reachable directly):
  - `GET  /health` → `{ ok, engine }`
  - `POST /api/guest` → `{ token, playerId, handle }` (rate-limited 20/min/IP)
  - `POST /api/tables` body `{ format: 1|3|6 }`, Bearer token → creates a private table (6-char code, retries on collision), auto-joins the creator → `{ tableId, seat }` (rate-limited 10/min/player)
  - `POST /api/tables/:code/join` Bearer → `{ seat, tableId }` | 404/409
  - `POST /api/tables/:code/fill-bots` Bearer → `{ ok, filled }`
  - `GET  /api/tables/:code/ws?token=` (browsers cannot set WS headers) → 101 proxied to the table DO
  - `GET  /api/queue/ws?format=3|6&token=` → 101 proxied to the Matchmaker (rating hardcoded 1500 until Plan 3)
  - All authenticated routes 401 on missing/invalid token. Client-supplied `x-player-id`/`x-handle` headers are always overwritten.

- [ ] **Step 1: Write the failing integration tests**

`packages/server/tests/integration.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import type { ServerMsg } from '../src/protocol';
import { WsClient, guest } from './ws-helpers';

async function api(path: string, token: string, body?: unknown) {
  return SELF.fetch(`https://example.com${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** Drive a set of connected clients with uniform-random legal moves until every
 *  client sees a winner. Returns all frames each client received. */
function playToCompletion(clients: WsClient[], timeoutMs = 30_000): { done: Promise<void>; frames: ServerMsg[][] } {
  const frames: ServerMsg[][] = clients.map(() => []);
  const done = new Promise<void>((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error('match did not complete in time')), timeoutMs);
    let finished = 0;
    clients.forEach((c, i) => {
      c.on((m) => {
        frames[i]!.push(m);
        if (m.type !== 'state' && m.type !== 'events') return;
        if (m.view.winner !== null) {
          if (++finished === clients.length) {
            clearTimeout(guard);
            resolve();
          }
          return;
        }
        if (m.legal.length > 0) c.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
      });
    });
  });
  return { done, frames };
}

function assertNoForeignDeals(frames: ServerMsg[][], seatOf: (clientIdx: number) => number) {
  frames.forEach((clientFrames, i) => {
    for (const m of clientFrames) {
      if (m.type === 'events') {
        for (const e of m.events) {
          if (e.type === 'dealt') expect(e.visibleTo).toBe(seatOf(i));
        }
      }
      if (m.type === 'state' || m.type === 'events') expect(m.view.seat).toBe(seatOf(i));
    }
  });
}

describe('worker API', () => {
  it('rejects unauthenticated table creation and bad formats', async () => {
    expect((await SELF.fetch('https://example.com/api/tables', { method: 'POST', body: '{"format":3}' })).status).toBe(401);
    const g = await guest();
    expect((await api('/api/tables', g.token, { format: 5 })).status).toBe(400);
  });

  it('private table lifecycle: create, share code, join, fill bots, play to completion', async () => {
    const host = await guest();
    const friend = await guest();
    const created = await api('/api/tables', host.token, { format: 1 });
    expect(created.status).toBe(200);
    const { tableId, seat } = await created.json<{ tableId: string; seat: number }>();
    expect(tableId).toMatch(/^[A-Z2-9]{6}$/);
    expect(seat).toBe(0);

    const joined = await api(`/api/tables/${tableId}/join`, friend.token);
    expect((await joined.json<{ seat: number }>()).seat).toBe(1);
    expect((await api(`/api/tables/BADCOD/join`, friend.token)).status).toBe(404);

    const hostWs = await WsClient.connect(`/api/tables/${tableId}/ws?token=${host.token}`);
    const friendWs = await WsClient.connect(`/api/tables/${tableId}/ws?token=${friend.token}`);
    const clients = [hostWs, friendWs];
    const { done, frames } = playToCompletion(clients);
    expect((await api(`/api/tables/${tableId}/fill-bots`, host.token)).status).toBe(200);
    await done;
    assertNoForeignDeals(frames, (i) => i);
    clients.forEach((c) => c.close());
  });

  it('ranked flow: 4 guests queue, match, and play a full rated match with zero foreign deals', async () => {
    const guests = await Promise.all([guest(), guest(), guest(), guest()]);
    const queueClients = await Promise.all(
      guests.map((g) => WsClient.connect(`/api/queue/ws?format=3&token=${g.token}`)),
    );
    const matches = await Promise.all(queueClients.map((c) => c.nextOfType('matched')));
    expect(new Set(matches.map((m) => m.tableId)).size).toBe(1);
    expect(new Set(matches.map((m) => m.seat)).size).toBe(4);

    const tableClients = await Promise.all(
      guests.map((g, i) => WsClient.connect(`/api/tables/${matches[i]!.tableId}/ws?token=${g.token}`)),
    );
    const { done, frames } = playToCompletion(tableClients);
    // welcome states already queued before .on() attaches? WsClient.on sees only new
    // messages — kick each client with a resync so the driver observes a fresh state.
    tableClients.forEach((c) => c.send({ type: 'resync' }));
    await done;
    assertNoForeignDeals(frames, (i) => matches[i]!.seat);
    tableClients.forEach((c) => c.close());
  }, 60_000);

  it('rate-limits guest issuance per IP', async () => {
    let limited = false;
    for (let i = 0; i < 25; i++) {
      const res = await SELF.fetch('https://example.com/api/guest', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '10.0.0.9' },
      });
      if (res.status === 429) limited = true;
    }
    expect(limited).toBe(true);
  });

  it('never trusts client-supplied identity headers', async () => {
    const g = await guest();
    const created = await api('/api/tables', g.token, { format: 1 });
    const { tableId } = await created.json<{ tableId: string }>();
    // attacker sets x-player-id on a join; worker must overwrite it with the token identity
    const res = await SELF.fetch(`https://example.com/api/tables/${tableId}/join`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}`, 'x-player-id': 'someone-else' },
    });
    // same player as creator -> idempotent seat 0, NOT a second seat for 'someone-else'
    expect((await res.json<{ seat: number }>()).seat).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test -- tests/integration.test.ts`
Expected: FAIL — routes missing.

- [ ] **Step 3: Implement `ratelimit.ts`**

`packages/server/src/ratelimit.ts`:

```ts
/** Per-isolate sliding-window counter. Good enough for v1 free tier: state is
 *  per Worker isolate, so a determined attacker across many colos sees higher
 *  effective limits. Revisit with a Durable Object or KV if it ever matters. */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
```

- [ ] **Step 4: Implement the router**

Replace `packages/server/src/worker.ts` entirely:

```ts
import { ENGINE_VERSION } from '@kerala28/engine';
import { guestHandle, mintToken, verifyToken, type Identity } from './auth';
import { rateLimit } from './ratelimit';
import type { Env } from './env';

export { GameTable } from './table-do';
export { Matchmaker } from './matchmaker-do';

const TABLE_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TABLE_CODE_RE = /^[A-Z2-9]{6}$/;

function tableCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (const b of bytes) code += TABLE_CODE_CHARS[b % TABLE_CODE_CHARS.length];
  return code;
}

async function identify(req: Request, env: Env): Promise<Identity | null> {
  const bearer = req.headers.get('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : new URL(req.url).searchParams.get('token');
  if (!token) return null;
  return verifyToken(token, env.DEV_AUTH_SECRET);
}

/** Forward a WebSocket upgrade to a DO with trusted identity headers
 *  (client-supplied values always overwritten). Only used for GET/upgrade
 *  requests — POSTs whose body the worker may have consumed use
 *  identityHeaders() with a fresh request instead. */
function forwardUpgrade(req: Request, url: string, id: Identity): Request {
  const fwd = new Request(url, req);
  fwd.headers.set('x-player-id', id.playerId);
  fwd.headers.set('x-handle', id.handle);
  return fwd;
}

/** Fresh trusted headers for POST forwards (drops every client header,
 *  so spoofed x-player-id/x-handle can never reach a DO). */
function identityHeaders(id: Identity): Headers {
  const h = new Headers();
  h.set('x-player-id', id.playerId);
  h.set('x-handle', id.handle);
  return h;
}

function tableStub(env: Env, code: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(code));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') ?? 'local';

    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, engine: ENGINE_VERSION });
    }

    if (req.method === 'POST' && url.pathname === '/api/guest') {
      if (!rateLimit(`guest:${ip}`, 20, 60_000)) return Response.json({ error: 'rate_limited' }, { status: 429 });
      const identity: Identity = { playerId: crypto.randomUUID(), handle: guestHandle(), iat: Date.now() };
      const token = await mintToken(identity, env.DEV_AUTH_SECRET);
      return Response.json({ token, playerId: identity.playerId, handle: identity.handle });
    }

    if (url.pathname.startsWith('/api/tables') || url.pathname.startsWith('/api/queue')) {
      const id = await identify(req, env);
      if (!id) return Response.json({ error: 'unauthenticated' }, { status: 401 });

      if (req.method === 'POST' && url.pathname === '/api/tables') {
        if (!rateLimit(`table:${id.playerId}`, 10, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        let format: unknown;
        try {
          format = (await req.json<{ format?: unknown }>()).format;
        } catch {
          return Response.json({ error: 'bad_body' }, { status: 400 });
        }
        if (format !== 1 && format !== 3 && format !== 6) {
          return Response.json({ error: 'bad_format' }, { status: 400 });
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          const code = tableCode();
          const stub = tableStub(env, code);
          const created = await stub.fetch('https://do/init', {
            method: 'POST',
            body: JSON.stringify({ tableId: code, format, rated: false }),
          });
          if (created.status === 409) continue; // code collision; retry
          if (!created.ok) return Response.json({ error: 'create_failed' }, { status: 500 });
          const joined = await stub.fetch('https://do/join', { method: 'POST', headers: identityHeaders(id) });
          const body = await joined.json<{ seat: number }>();
          return Response.json({ tableId: code, seat: body.seat });
        }
        return Response.json({ error: 'create_failed' }, { status: 500 });
      }

      const tableMatch = url.pathname.match(/^\/api\/tables\/([A-Z2-9]{6})\/(join|fill-bots|ws)$/);
      if (tableMatch) {
        const code = tableMatch[1]!;
        const action = tableMatch[2]!;
        if (!TABLE_CODE_RE.test(code)) return Response.json({ error: 'bad_code' }, { status: 400 });
        const stub = tableStub(env, code);
        if (action === 'ws') {
          if (req.method !== 'GET') return Response.json({ error: 'method' }, { status: 405 });
          return stub.fetch(forwardUpgrade(req, 'https://do/ws', id));
        }
        if (req.method !== 'POST') return Response.json({ error: 'method' }, { status: 405 });
        return stub.fetch(`https://do/${action}`, { method: 'POST', headers: identityHeaders(id) });
      }

      if (req.method === 'GET' && url.pathname === '/api/queue/ws') {
        const format = url.searchParams.get('format');
        if (format !== '3' && format !== '6') return Response.json({ error: 'bad_format' }, { status: 400 });
        const mm = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
        // rating hardcoded until Plan 3 wires Glicko-2
        return mm.fetch(forwardUpgrade(req, `https://do/queue?format=${format}&rating=1500`, id));
      }
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
```

Why two forwarding shapes: `new Request(url, req)` re-wraps the original request and is required for WebSocket upgrades (the `Upgrade` header and socket semantics must carry through), but it throws `TypeError: body already used` if the worker consumed the request body first (as the create-table route does with `req.json()`). POST forwards therefore always build a fresh request with `identityHeaders()` — the DO join/fill-bots handlers read only headers, never a body.

- [ ] **Step 5: Write the package README**

`packages/server/README.md`:

```markdown
# @kerala28/server

Cloudflare Worker + Durable Objects game server for Kerala 28.

- `worker.ts` — public HTTP/WS API. Verifies dev identity tokens (Plan 3: Supabase JWT)
  and forwards to DOs with trusted `x-player-id`/`x-handle` headers.
- `GameTable` DO — one per table. Owns all hidden state. Clients only ever receive
  `viewFor(state, seat)` and `eventVisibleTo`-filtered events. WebSocket Hibernation;
  every move persists a snapshot + append-only event log (`ev:<seq>`) to DO storage.
  Turn timeout: the bot plays one move for a stalled human (45s). Disconnect: 60s
  reconnect window, then bot takeover; the human reclaims by reconnecting.
- `Matchmaker` DO — singleton. Ranked queues (first-to-3 / first-to-6) as live
  WebSockets; widening rating window (±150 base, +100 per 10s); random partners.

## Local dev

    cp .dev.vars.example .dev.vars   # set DEV_AUTH_SECRET
    pnpm -F @kerala28/server dev

## Tests

    pnpm -F @kerala28/server test    # vitest-pool-workers: real workerd + DOs

Plan 3 adds: Supabase auth swap-in, Postgres event-log flush, ratings, records,
abandonment rated-loss.
```

- [ ] **Step 6: Run everything**

Run: `pnpm -F @kerala28/server test`
Expected: all test files passing, including both end-to-end matches.

Run: `pnpm test` (root)
Expected: engine 51 + all server tests green.

Run: `pnpm typecheck`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add packages/server/src/worker.ts packages/server/src/ratelimit.ts packages/server/tests/integration.test.ts packages/server/README.md
git commit -m "feat(server): public API routes, rate limiting, and end-to-end ranked + private flows"
```

---

## Verification (whole plan)

After Task 10, from the repo root:

1. `pnpm test` — engine (51) + server suites all green.
2. `pnpm typecheck` — both packages clean.
3. `pnpm -F @kerala28/server dev` then in another shell:
   - `curl -s localhost:8787/health` → `{"ok":true,"engine":"0.1.0"}`
   - `curl -s -X POST localhost:8787/api/guest` → token JSON
4. Grep the server source for the redaction invariant: the strings `state.hands`, `state.stock`, and `state.trumpCard` must not appear in any client-bound serialization outside `viewFor`/`eventVisibleTo` usage (only `msgFor` builds game payloads).

## Deferred to later plans (explicitly NOT here)

- Supabase auth (JWT verification replaces `auth.ts` issuance) — Plan 3
- Postgres flush of `ev:*` logs, `games`/`game_events` rows, ratings, win/loss records, abandonment rated-loss — Plan 3
- Real ratings into matchmaking (`rating=1500` placeholder) — Plan 3
- PWA client — Plan 4; deploy/CI/custom domain — Plan 5
- Emotes, spectating, rematch — out of v1 server scope (rematch is Plan 4+ once UX exists)
