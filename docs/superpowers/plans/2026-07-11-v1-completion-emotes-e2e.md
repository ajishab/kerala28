# V1 Completion: Emotes, Playwright E2E + Same-Seats Rematch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three remaining v1 gaps: emote reactions (spec §1.6 — the *sole* in-game communication channel; §4 — the anti-collusion posture is "emotes-only communication"), the Playwright E2E tier (spec §6 — "two browser contexts through a bot game on preview deploys", plus the real-network matrix the pwa plan deferred), and same-seats rematch (research §4.4 — "Rematch in one tap keeps the same 4 seats — critical for the social loop").

**Architecture:** The emote is a fixed-enum, additive protocol extension: `ClientMsg` gains `{ type: 'emote'; kind: EmoteKind }`, `ServerMsg` gains `{ type: 'emote'; v: number; seat: Seat; kind: EmoteKind }` (`v` is always `PROTOCOL_VERSION`, i.e. `1` on the wire). It is **not** a game `Move` — it never touches the engine, `applyAndBroadcast`, the event log, or game state; the GameTable DO reads the sender's seat from the socket attachment, applies a per-seat rate limit, and fans one identical frame out to every socket (the `broadcastSeats` shape, not the per-seat-redacted `msgFor` shape). On the web side emotes are ephemeral per-seat cues in a bounded lane on `TableUiState`, rendered in SeatBadge's already-reserved `.emote-slot` and auto-cleared after 2.5 s. Same-seats rematch follows the same additive-protocol discipline: a `{ type: 'rematch' }` ClientMsg on the existing table WS makes the finishing GameTable DO create (once, idempotently) a successor table pre-seeded with identical seat assignments — humans keep their exact seats via the existing `/init` `players` pre-seed, bot seats re-fill via a new `isBot` placeholder entry — and broadcast `{ type: 'rematch', v: 1, tableId }` to every socket, so all four clients persist their session and navigate without re-joining or seat renegotiation. The Playwright tier lives in `packages/web/e2e/` with its own config, running the production build under `vite preview` (which proxies `/api` HTTP+WS to the deployed Worker, made explicit in `vite.config.ts`) and accepting a `K28_E2E_BASE_URL` override for preview deploys.

**Tech Stack:** existing `packages/server` toolchain (wrangler, `@cloudflare/vitest-pool-workers` — zero new server deps); `packages/web` gains exactly one new devDependency: `@playwright/test` (this plan is the amendment the pwa plan's closed-dependency-set constraint requires).

## Global Constraints

- **No free-form text, ever.** `EmoteKind` is a closed union of 6 kinds: `'clap' | 'laugh' | 'cry' | 'angry' | 'wow' | 'nice'`. `parseClientMsg` rejects unknown kinds. This preserves spec §4's anti-collusion property: emotes carry no information channel beyond the fixed set + timing (rate limiting bounds the timing channel).
- **Emotes never touch game truth.** Not a `Move`, not a `GameEvent`, never persisted, never in `SeatView`/snapshot state; web-side they are cues only (bounded lane, drop-oldest/newest-per-seat, auto-clear 2.5 s).
- **Rate-limited at the DO:** max 1 emote per seat per 2 s, silently dropped when exceeded (no `error` frame — no free feedback channel).
- **Additive protocol only. RESOLVED: `PROTOCOL_VERSION` stays `1`.** The web `parseServerMsg` switch ends in `default: return null` and `socket.ts` only invokes `onMessage` on a non-null parse — an unknown `ServerMsg` type is dropped before the reducer's skew latch can even see it. Both additions are purely additive; no existing field or type changes meaning. See "Resolved elaboration decisions".
- **Web type-parity stays enforced:** `packages/web/tests/type-parity.test.ts` is extended in the same task that mirrors the emote variants (Task 2); the rematch variants ride the existing `Equal<ClientMsg, SrvClientMsg>` / `Equal<ServerMsg, SrvServerMsg>` checks (Task 5) — protocol drift stays a compile-time failure.
- **Playwright is the only new dependency** (`@playwright/test`, devDependency of `@kerala28/web`). No other additions. `npx playwright install chromium` downloads a browser binary, not a package dependency.
- E2E tests run headless from `pnpm -F @kerala28/web e2e` with a `webServer` block (build + `vite preview`; `/api` proxy semantics preserved — made explicit via `preview.proxy` in `vite.config.ts`), and accept a `K28_E2E_BASE_URL` override for preview-deploy runs in CI.
- **No CI / GitHub remote exists yet** (environment fact, 2026-07-12). The `K28_E2E_BASE_URL` override and preview-deploy wiring are written CI-ready but are NOT validated against a pipeline here; a later plan owns standing up CI.
- E2E specs drive the **real deployed Worker** (`https://kerala28-server.ajishab.workers.dev`) through the preview proxy — they are genuinely full-stack; keep `workers: 1` so live games don't contend.
- TypeScript strict incl. `noUncheckedIndexedAccess` is inherited from `tsconfig.base.json` — treat `array[i]` as possibly `undefined`; never widen types to route around it.
- Commit after every task (Task 4: per spec file; Task 5: `feat(server)` then `feat(web)`). Stage specific files by name — never `git add -A`. Conventional commits (`feat(server): …`, `feat(web): …`, `test(web): …`).

## Resolved elaboration decisions

1. **Rematch transport: a `ClientMsg` variant (`{ type: 'rematch' }`) on the existing table WS — not a POST route.** Rationale: at `match_complete` all four clients already hold open, seat-authenticated sockets (the exact precondition the primitive requires); the DO reads the sender's seat from `ws.deserializeAttachment()` so identity is server-authoritative for free; no `worker.ts` change is needed (a POST would require editing the `(join|fill-bots|ws)` route regex at worker.ts:132 plus a new web `Api` method), and the requester and the three peers all learn the successor through the *single* binding broadcast `{ type: 'rematch', v: 1, tableId }` — one code path instead of a response + broadcast pair. It is also the most testable shape: the existing `WsClient` DO-stub machinery drives it directly, and rejections ride the existing `error` frame path (`not_match_complete`, `rematch_unavailable`, `rematch_failed` — rematch is not an emote; feedback is allowed and needed for the honest web fallback).
2. **`PROTOCOL_VERSION` stays `1`.** Verified against source, not the readers' paraphrase: `packages/web/src/protocol.ts` `parseServerMsg` ends its `switch (raw.type)` with `default: return null;`, and `packages/web/src/socket.ts` does `const msg = parseServerMsg(ev.data); if (msg !== null) api.onMessage?.(msg, myEpoch);` — an unknown type never reaches `applyMsg`, so no skew latch, no reload, no crash on an old client. Consequence encoded in this plan: all fixtures keep `v: 1`; the type-parity constant assertion is unchanged; a stale deployed client simply ignores `emote`/`rematch` frames (its MatchEnd still shows the honest interim new-table rematch, so nobody is stranded).

## Requirement traceability

| Spec | Requirement | Owner here |
| --- | --- | --- |
| §1.6 | Emote reactions in v1 (sole communication channel; free-form chat is NOT v1) | Tasks 1–2 |
| §4 | Anti-collusion: emotes-only communication, no information-bearing channel | Task 1 (fixed enum + rate limit) |
| §6 | E2E: Playwright, two browser contexts through a bot game on preview deploys | Task 3 |
| — | Deferred-from-pwa-plan matrix: reconnect, dual-tab `4000 replaced` handoff, SW lifecycle, 4-context ranked-queue handoff, tap-target audit | Task 4 |
| research §4.4 | "Rematch in one tap keeps the same 4 seats — critical for the social loop" (the pwa plan shipped an honestly-labeled interim new-table rematch) | Task 5 |

---

### Task 1: Server emote protocol (`packages/server`)

**Files:**
- Modify: `packages/server/src/protocol.ts` (EMOTE_KINDS, EmoteKind, ClientMsg/ServerMsg emote variants, parseClientMsg guard)
- Modify: `packages/server/src/table-do.ts` (emote branch in `webSocketMessage`: 2 s/seat rate limit, broadcast to all sockets)
- Test: `packages/server/tests/protocol.test.ts` (extend), `packages/server/tests/table-do.test.ts` (create)

**Interfaces:**
- Consumes: existing `parseClientMsg`, `PROTOCOL_VERSION`, `GameTable.send`, `this.ctx.getWebSockets()`, `Attachment.seat`.
- Produces (binding shape, mirrored by Task 2):

```ts
export const EMOTE_KINDS = ['clap', 'laugh', 'cry', 'angry', 'wow', 'nice'] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];
// ClientMsg |= { type: 'emote'; kind: EmoteKind }
// ServerMsg |= { type: 'emote'; v: number; seat: Seat; kind: EmoteKind }   (v is always PROTOCOL_VERSION = 1 on the wire)
```

- [ ] **Step 1: Extend the parse tests (failing first)**

Append to the existing `describe('parseClientMsg', ...)` block in `packages/server/tests/protocol.test.ts`, and add `EMOTE_KINDS` to the import:

```ts
import { describe, it, expect } from 'vitest';
import { EMOTE_KINDS, MAX_MSG_BYTES, parseClientMsg } from '../src/protocol';
```

New tests inside the `describe`:

```ts
  it('accepts exactly the six fixed emote kinds', () => {
    expect(EMOTE_KINDS).toEqual(['clap', 'laugh', 'cry', 'angry', 'wow', 'nice']);
    for (const kind of EMOTE_KINDS) {
      expect(parseClientMsg(JSON.stringify({ type: 'emote', kind }))).toEqual({ type: 'emote', kind });
    }
  });

  it('rejects unknown, missing, and non-string emote kinds (no free-form channel)', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'emote' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 'gg wp' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 'CLAP' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 7 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: null }))).toBeNull();
  });
```

- [ ] **Step 2: Run the parse tests — expect failure**

Run: `pnpm -F @kerala28/server exec vitest run tests/protocol.test.ts`
Expected: FAIL — `'../src/protocol'` has no exported member `EMOTE_KINDS` (import/compile error).

- [ ] **Step 3: Write the failing DO tests**

Create `packages/server/tests/table-do.test.ts`. Conventions honored: fresh unique DO id per test (`isolatedStorage: false` — never reuse a name across `it()` blocks), local `stubFor`/`seatedTable` helpers redefined per file, every `WsClient` explicitly closed, real wall-clock waits (no fake timers — DO alarms ignore them).

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function seatedTable(name: string, players = ['p1', 'p2', 'p3', 'p4']) {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
  for (const p of players) {
    await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
  }
  return stub;
}

describe('GameTable emotes', () => {
  it('broadcasts an emote to all four sockets with the server-authoritative seat', async () => {
    const stub = await seatedTable('em-a');
    const clients = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((p) => WsClient.doSocket(stub, p)));
    await Promise.all(clients.map((c) => c.nextOfType('state')));
    clients.forEach((c) => c.drainQueued()); // discard connect-presence broadcasts
    clients[1]!.send({ type: 'emote', kind: 'clap' });
    for (const c of clients) {
      expect(await c.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 1, kind: 'clap' });
    }
    clients.forEach((c) => c.close());
  });

  it('rate limit: a second emote inside 2 s is silently dropped — no error frame', async () => {
    const stub = await seatedTable('em-b');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.drainQueued();
    c.send({ type: 'emote', kind: 'laugh' });
    c.send({ type: 'emote', kind: 'cry' });
    c.send({ type: 'ping' }); // ordering fence: the DO handles messages sequentially
    expect(await c.next()).toEqual({ type: 'emote', v: 1, seat: 0, kind: 'laugh' });
    expect(await c.next()).toEqual({ type: 'pong', v: 1 }); // no second emote AND no error frame
    c.close();
  });

  it('the rate limit is per seat — another seat is not blocked', async () => {
    const stub = await seatedTable('em-c');
    const c1 = await WsClient.doSocket(stub, 'p1');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c1.nextOfType('state');
    await c2.nextOfType('state');
    c1.drainQueued();
    c2.drainQueued();
    c1.send({ type: 'emote', kind: 'wow' });
    c2.send({ type: 'emote', kind: 'nice' });
    expect(await c1.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 0, kind: 'wow' });
    expect(await c1.nextOfType('emote')).toEqual({ type: 'emote', v: 1, seat: 1, kind: 'nice' });
    c1.close();
    c2.close();
  });

  it('a seat may emote again once the 2 s window has passed', async () => {
    const stub = await seatedTable('em-d');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.drainQueued();
    c.send({ type: 'emote', kind: 'clap' });
    expect((await c.nextOfType('emote')).kind).toBe('clap');
    await new Promise((r) => setTimeout(r, 2_050));
    c.send({ type: 'emote', kind: 'nice' });
    expect((await c.nextOfType('emote')).kind).toBe('nice');
    c.close();
  }, 10_000);

  it('emotes never touch storage: no event-log entry, no seq bump, no stored emote state', async () => {
    const stub = await seatedTable('em-e');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    const snapshot = () =>
      runInDurableObject(stub, async (_i, s) => ({
        seq: await s.storage.get<number>('seq'),
        evCount: (await s.storage.list({ prefix: 'ev:' })).size,
        keys: [...(await s.storage.list()).keys()],
      }));
    const before = await snapshot();
    c.send({ type: 'emote', kind: 'angry' });
    await c.nextOfType('emote'); // broadcast delivered ⇒ the handler has finished
    expect(await snapshot()).toEqual(before);
    c.close();
  });

  it('a malformed emote kind is rejected by the parse guard as bad_message', async () => {
    const stub = await seatedTable('em-f');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.ws.send(JSON.stringify({ type: 'emote', kind: 'free text!' })); // raw — WsClient.send is ClientMsg-typed
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'bad_message' });
    c.close();
  });
});
```

- [ ] **Step 4: Run the DO tests — expect failure**

Run: `pnpm -F @kerala28/server exec vitest run tests/table-do.test.ts`
Expected: FAIL — `send({ type: 'emote', ... })` does not satisfy `ClientMsg` (compile error), and at runtime the DO would answer `error bad_message` where an `emote` broadcast is expected.

- [ ] **Step 5: Implement the protocol extension**

Replace the full contents of `packages/server/src/protocol.ts` with:

```ts
import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;

/** Fixed emote vocabulary (spec §1.6/§4): a closed 6-kind enum is the ONLY
 *  in-game communication channel — no free-form text can ever cross the wire. */
export const EMOTE_KINDS = ['clap', 'laugh', 'cry', 'angry', 'wow', 'nice'] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];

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

export type ClientMsg =
  | { type: 'move'; move: Move }
  | { type: 'resync' }
  | { type: 'ping' }
  | { type: 'emote'; kind: EmoteKind };

export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind };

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
  if (m.type === 'emote' && typeof m.kind === 'string' && (EMOTE_KINDS as readonly string[]).includes(m.kind)) {
    return { type: 'emote', kind: m.kind as EmoteKind };
  }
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

- [ ] **Step 6: Implement the DO emote handling**

In `packages/server/src/table-do.ts`, add a module constant next to the other constants (after `const BOT_NAMES: readonly string[] = ['Appu', 'Bindu', 'Chandu', 'Devu'];`):

```ts
const EMOTE_INTERVAL_MS = 2_000;
```

Add a field to `GameTable` (after `private flushedSeq = 0;`):

```ts
  /** Per-seat last-emote timestamps. In-memory ONLY — an emote is never
   *  persisted (Global Constraint). Resets on DO hibernation/eviction, which
   *  at worst re-admits one early emote after a long-idle table wakes. */
  private emoteLast: Partial<Record<Seat, number>> = {};
```

In `webSocketMessage`, insert the emote branch between the `resync` branch and the `move` branch:

```ts
    if (msg.type === 'emote') {
      const now = Date.now();
      const last = this.emoteLast[seat];
      if (last !== undefined && now - last < EMOTE_INTERVAL_MS) return; // silent drop — no feedback channel
      this.emoteLast[seat] = now;
      // Identical frame to every socket (broadcastSeats shape) — an emote is
      // not a game payload, so it does NOT route through msgFor/viewFor.
      const out: ServerMsg = { type: 'emote', v: PROTOCOL_VERSION, seat, kind: msg.kind };
      for (const sock of this.ctx.getWebSockets()) this.send(sock, out);
      return;
    }
```

(No import changes needed — `parseClientMsg`, `PROTOCOL_VERSION`, and `ServerMsg` are already imported.)

- [ ] **Step 7: Run the full server suite and typecheck — expect pass**

Run: `pnpm -F @kerala28/server test && pnpm -F @kerala28/server typecheck`
Expected: both vitest projects PASS (the `tests-db` project is untouched — emotes never reach the DB layer); `tsc` clean.

Note: `packages/web` typecheck is now RED (type-parity: server `ClientMsg`/`ServerMsg` gained variants the web mirror lacks) until Task 2 lands. That is the parity test doing its job; Tasks 1 and 2 are committed back-to-back.

- [ ] **Step 8: Commit**

```bash
git add packages/server/src/protocol.ts packages/server/src/table-do.ts packages/server/tests/protocol.test.ts packages/server/tests/table-do.test.ts
git commit -m "feat(server): fixed-enum emote protocol with per-seat DO rate limit"
```

---

### Task 2: Web emote UI (`packages/web`)

**Files:**
- Modify: `packages/web/src/protocol.ts` (mirror EMOTE_KINDS/variants, `parseServerMsg` case, `clientEmote` builder)
- Modify: `packages/web/tests/type-parity.test.ts` (EmoteKind parity + constant equality)
- Modify: `packages/web/tests/protocol.test.ts` (emote frame accept/reject + builder)
- Modify: `packages/web/src/tableStore.ts` (per-seat emote cue lane, bounded, `emoteDone` input)
- Create: `packages/web/src/components/EmotePicker.tsx` (6 fixed buttons, local cooldown window)
- Modify: `packages/web/src/components/SeatBadge.tsx` (render cue in the reserved `.emote-slot`, auto-clear 2.5 s)
- Modify: `packages/web/src/screens/Table.tsx` (send path + picker mount + cue plumbing)
- Modify: `packages/web/src/styles.css` (`.emote-slot` real sizing, `.emote-picker`, `.emote-btn`)
- Test: `packages/web/tests/emotes.test.tsx` (create)

**Interfaces:**
- Consumes: Task 1's `EMOTE_KINDS`/`EmoteKind` and the two wire variants (via the type-parity devDep import); existing `reduceTable`, `GameSocket.send`, `seatAt`.
- Produces: `clientEmote(kind: EmoteKind): string`; `EmoteCue { id: number; seat: Seat; kind: EmoteKind }`; `TableUiState.emotes: EmoteCue[]`; `TableInput |= { kind: 'emoteDone'; id: number }`; `EmotePicker({ onEmote(kind: EmoteKind): boolean })` with `EMOTE_COOLDOWN_MS = 2_000` and `EMOTE_GLYPH: Record<EmoteKind, string>`; `SeatBadgeProps` gains `emote: { id: number; kind: EmoteKind } | null` and `onEmoteDone(id: number): void` with `EMOTE_MS = 2_500`; `TableViewProps` gains `onSendEmote(kind: EmoteKind): boolean` and `onEmoteDone(id: number): void`.

- [ ] **Step 1: Extend type-parity (failing first)**

Replace the full contents of `packages/web/tests/type-parity.test.ts` with:

```ts
/** Compile-time protocol parity: if the server's protocol.ts drifts from the
 *  web mirror, `pnpm -F @kerala28/web typecheck` (and this file's compilation
 *  under vitest) fails. @kerala28/server is a type-only devDep — only the
 *  runtime constants are imported for value equality. */
import { expect, it } from 'vitest';
import { EMOTE_KINDS as SRV_EMOTE_KINDS, MAX_MSG_BYTES as SRV_MAX, PROTOCOL_VERSION as SRV_V } from '@kerala28/server/src/protocol';
import type {
  ClientMsg as SrvClientMsg,
  EmoteKind as SrvEmoteKind,
  SeatInfo as SrvSeatInfo,
  ServerMsg as SrvServerMsg,
} from '@kerala28/server/src/protocol';
import { EMOTE_KINDS, MAX_MSG_BYTES, PROTOCOL_VERSION } from '../src/protocol';
import type { ClientMsg, EmoteKind, SeatInfo, ServerMsg } from '../src/protocol';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type _ServerMsgParity = Expect<Equal<ServerMsg, SrvServerMsg>>;
type _ClientMsgParity = Expect<Equal<ClientMsg, SrvClientMsg>>;
type _SeatInfoParity = Expect<Equal<SeatInfo, SrvSeatInfo>>;
type _EmoteKindParity = Expect<Equal<EmoteKind, SrvEmoteKind>>;

it('protocol constants match the server', () => {
  expect(PROTOCOL_VERSION).toBe(SRV_V);
  expect(MAX_MSG_BYTES).toBe(SRV_MAX);
  expect(EMOTE_KINDS).toEqual(SRV_EMOTE_KINDS);
});
```

- [ ] **Step 2: Extend the web protocol tests (failing first)**

In `packages/web/tests/protocol.test.ts`, change the builder import line to:

```ts
import { clientEmote, clientMove, clientPing, clientResync, parseServerMsg } from '../src/protocol';
```

Append inside `describe('parseServerMsg accepts all six variants', ...)` (the describe name stays — it enumerates by example, and the emote case belongs with them):

```ts
  it('emote', () => {
    const m = parseServerMsg(frame({ type: 'emote', v: 1, seat: 2, kind: 'clap' }));
    expect(m).toEqual({ type: 'emote', v: 1, seat: 2, kind: 'clap' });
  });
```

Append to the `it.each` table in `describe('parseServerMsg rejects garbage', ...)`:

```ts
    ['emote with a free-form kind', frame({ type: 'emote', v: 1, seat: 2, kind: 'hello there' })],
    ['emote with a bad seat', frame({ type: 'emote', v: 1, seat: 9, kind: 'clap' })],
    ['emote without a kind', frame({ type: 'emote', v: 1, seat: 2 })],
```

Append inside `describe('client frame builders emit exact wire JSON', ...)`:

```ts
  it('emote', () => {
    expect(clientEmote('nice')).toBe('{"type":"emote","kind":"nice"}');
  });
```

- [ ] **Step 3: Write the failing UI/store tests**

Create `packages/web/tests/emotes.test.tsx` (the `fakeSock`/`stubApi`/`mountTable` helpers are deliberately repeated per file — the existing convention in `interactions.test.tsx`/`endgame.test.tsx`):

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { EMOTE_COOLDOWN_MS, EMOTE_GLYPH, EmotePicker } from '../src/components/EmotePicker';
import { EMOTE_MS } from '../src/components/SeatBadge';
import { EMOTE_KINDS } from '../src/protocol';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { initialTableState, MAX_EMOTES, reduceTable } from '../src/tableStore';
import { playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('EmotePicker', () => {
  it('renders exactly the six fixed kinds and no free-form input', () => {
    const { container } = render(<EmotePicker onEmote={() => true} />);
    expect(container.querySelectorAll('button')).toHaveLength(6);
    for (const kind of EMOTE_KINDS) {
      expect(screen.getByTestId(`emote-${kind}`).textContent).toBe(EMOTE_GLYPH[kind]);
    }
    expect(container.querySelector('input, textarea, [contenteditable]')).toBeNull();
  });

  it('sends the kind, then disables all six for the cooldown window', () => {
    vi.useFakeTimers();
    const onEmote = vi.fn(() => true);
    render(<EmotePicker onEmote={onEmote} />);
    act(() => screen.getByTestId('emote-clap').click());
    expect(onEmote).toHaveBeenCalledWith('clap');
    for (const kind of EMOTE_KINDS) {
      expect((screen.getByTestId(`emote-${kind}`) as HTMLButtonElement).disabled).toBe(true);
    }
    act(() => screen.getByTestId('emote-laugh').click());
    expect(onEmote).toHaveBeenCalledTimes(1); // dropped locally while cooling
    act(() => vi.advanceTimersByTime(EMOTE_COOLDOWN_MS + 50));
    expect((screen.getByTestId('emote-laugh') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not start the cooldown when the send fails (socket not open)', () => {
    render(<EmotePicker onEmote={() => false} />);
    act(() => screen.getByTestId('emote-wow').click());
    expect((screen.getByTestId('emote-wow') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('emote frames in the table reducer', () => {
  const opened = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  const withView = reduceTable(opened, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView(), playingLegal) });

  it('appends an emote cue and never mutates snapshot state', () => {
    const next = reduceTable(withView, {
      kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' },
    });
    expect(next.emotes).toEqual([{ id: withView.nextId, seat: 2, kind: 'clap' }]);
    expect(next.view).toBe(withView.view); // same reference — untouched
    expect(next.seats).toBe(withView.seats);
    expect(next.legal).toBe(withView.legal);
    expect(next.pending).toBe(withView.pending);
    expect(next.cues).toBe(withView.cues); // the GameEvent cue lane is not involved
  });

  it('a newer emote from the same seat replaces the older one (no stale-glyph resurrection)', () => {
    let s = reduceTable(withView, { kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' } });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 6, msg: { type: 'emote', v: 1, seat: 2, kind: 'wow' } });
    expect(s.emotes).toHaveLength(1);
    expect(s.emotes[0]).toEqual({ id: withView.nextId + 1, seat: 2, kind: 'wow' });
  });

  it('emoteDone removes exactly that cue', () => {
    const withEmote = reduceTable(withView, {
      kind: 'msg', epoch: 1, at: 5, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' },
    });
    const done = reduceTable(withEmote, { kind: 'emoteDone', id: withEmote.emotes[0]!.id });
    expect(done.emotes).toEqual([]);
  });

  it('the lane is bounded: at most one cue per seat, hard cap MAX_EMOTES', () => {
    let s = withView;
    for (let round = 0; round < 3; round++) {
      for (const seat of [0, 1, 2, 3] as const) {
        s = reduceTable(s, { kind: 'msg', epoch: 1, at: round, msg: { type: 'emote', v: 1, seat, kind: 'nice' } });
      }
    }
    expect(s.emotes).toHaveLength(4); // newest-per-seat
    expect(s.emotes.length).toBeLessThanOrEqual(MAX_EMOTES);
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

describe('emotes through the Table controller', () => {
  it('tapping a picker button sends the exact ClientMsg JSON', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => screen.getByTestId('emote-clap').click());
    expect(sock.sent).toContain('{"type":"emote","kind":"clap"}');
  });

  it('an incoming emote shows in the correct relative seat bubble and auto-clears', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    vi.useFakeTimers();
    act(() => {
      sock.onMessage!({ type: 'emote', v: 1, seat: 2, kind: 'laugh' }, 1);
    });
    // seat 2 is self(0)'s partner — the top badge; only its slot fills
    expect(screen.getByTestId('emote-slot-2').textContent).toBe('😂');
    expect(screen.getByTestId('emote-slot-1').textContent).toBe('');
    act(() => vi.advanceTimersByTime(EMOTE_MS + 100));
    expect(screen.getByTestId('emote-slot-2').textContent).toBe('');
    // the snapshot was never touched: the legal-driven hand is intact
    expect(screen.getByLabelText('Play J♥')).toBeTruthy();
  });

  it('emote taps while disconnected are dropped, never queued', async () => {
    const sock = await mountTable();
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
      sock.onStatus!({ kind: 'reconnecting', epoch: 1, attempt: 1 });
    });
    const before = sock.sent.length;
    act(() => screen.getByTestId('emote-clap').click());
    expect(sock.sent).toHaveLength(before);
  });
});
```

- [ ] **Step 4: Run — expect failure**

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — type-parity fails to compile (web `ClientMsg`/`ServerMsg` lack the emote variants), `emotes.test.tsx` fails to compile (`EmotePicker`, `MAX_EMOTES`, `EMOTE_MS` do not exist).

- [ ] **Step 5: Mirror the protocol**

Replace the full contents of `packages/web/src/protocol.ts` with:

```ts
import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

/** Client-side mirror of packages/server/src/protocol.ts. The type-parity
 *  test (tests/type-parity.test.ts) makes any drift a typecheck failure. */

export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;

/** Fixed emote vocabulary (spec §1.6/§4): a closed 6-kind enum is the ONLY
 *  in-game communication channel — no free-form text can ever cross the wire. */
export const EMOTE_KINDS = ['clap', 'laugh', 'cry', 'angry', 'wow', 'nice'] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];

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

export type ClientMsg =
  | { type: 'move'; move: Move }
  | { type: 'resync' }
  | { type: 'ping' }
  | { type: 'emote'; kind: EmoteKind };

export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isSeat = (x: unknown): x is Seat => x === 0 || x === 1 || x === 2 || x === 3;
const isEmoteKind = (x: unknown): x is EmoteKind =>
  typeof x === 'string' && (EMOTE_KINDS as readonly string[]).includes(x);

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
    case 'emote':
      return isSeat(raw.seat) && isEmoteKind(raw.kind) ? (raw as unknown as ServerMsg) : null;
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
export const clientEmote = (kind: EmoteKind): string => JSON.stringify({ type: 'emote', kind } satisfies ClientMsg);
```

- [ ] **Step 6: Extend the table store**

In `packages/web/src/tableStore.ts`:

Change the protocol import (line 2) to:

```ts
import { PROTOCOL_VERSION, type EmoteKind, type SeatInfo, type ServerMsg } from './protocol';
```

After `export const MAX_CUES = 20;` add:

```ts
/** Hard cap on the emote lane. Newest-per-seat replacement bounds it at 4 in
 *  practice; the slice is a belt-and-braces drop-oldest guarantee. */
export const MAX_EMOTES = 8;
```

After the `Cue` interface add:

```ts
export interface EmoteCue {
  id: number;
  seat: Seat;
  kind: EmoteKind;
}
```

In `TableUiState`, after `cues: Cue[];` add:

```ts
  emotes: EmoteCue[];
```

In `initialTableState`, after `cues: [],` add:

```ts
  emotes: [],
```

In `TableInput`, after the `cueDone` variant add:

```ts
  | { kind: 'emoteDone'; id: number }
```

In `reduceTable`, after the `case 'cueDone':` arm add:

```ts
    case 'emoteDone':
      return { ...s, emotes: s.emotes.filter((e) => e.id !== input.id) };
```

In `applyMsg`, after the `case 'matched':` arm add:

```ts
    case 'emote': {
      // Ephemeral cue only (Global Constraint): view/seats/legal/pending are
      // untouched. Newest-per-seat replacement — SeatBadge shows one bubble
      // per seat, so a superseded cue must not resurrect after the newer
      // one's auto-clear.
      const cue: EmoteCue = { id: s.nextId, seat: msg.seat, kind: msg.kind };
      const emotes = [...s.emotes.filter((e) => e.seat !== msg.seat), cue].slice(-MAX_EMOTES);
      return { ...s, protocolSkew, emotes, nextId: s.nextId + 1 };
    }
```

- [ ] **Step 7: Create the EmotePicker component**

Create `packages/web/src/components/EmotePicker.tsx`:

```tsx
import { useEffect, useState } from 'preact/hooks';
import { EMOTE_KINDS, type EmoteKind } from '../protocol';

/** Mirrors the server's 1-per-2s-per-seat limit so players see the constraint
 *  instead of having frames silently dropped at the DO. */
export const EMOTE_COOLDOWN_MS = 2_000;

export const EMOTE_GLYPH: Record<EmoteKind, string> = {
  clap: '👏',
  laugh: '😂',
  cry: '😢',
  angry: '😠',
  wow: '😮',
  nice: '👍',
};

export interface EmotePickerProps {
  /** Returns true when the emote actually went out (socket open). */
  onEmote(kind: EmoteKind): boolean;
}

/** Exactly the six fixed kinds (spec §1.6/§4) — no free-form input exists
 *  anywhere in the app. */
export function EmotePicker({ onEmote }: EmotePickerProps) {
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const id = setTimeout(() => setCooling(false), EMOTE_COOLDOWN_MS);
    return () => clearTimeout(id);
  }, [cooling]);
  return (
    <div class="emote-picker" data-testid="emote-picker">
      {EMOTE_KINDS.map((kind) => (
        <button
          key={kind}
          class="emote-btn"
          data-testid={`emote-${kind}`}
          aria-label={`Send ${kind}`}
          disabled={cooling}
          onClick={() => {
            if (!cooling && onEmote(kind)) setCooling(true);
          }}
        >
          {EMOTE_GLYPH[kind]}
        </button>
      ))}
    </div>
  );
}
```

- [ ] **Step 8: Render the cue in SeatBadge**

Replace the full contents of `packages/web/src/components/SeatBadge.tsx` with:

```tsx
import { useEffect } from 'preact/hooks';
import type { EmoteKind, SeatInfo } from '../protocol';
import { EMOTE_GLYPH } from './EmotePicker';

/** How long an emote bubble stays visible before auto-clearing. */
export const EMOTE_MS = 2_500;

export interface SeatBadgeProps {
  info: SeatInfo;
  cards: number;
  isTurn: boolean;
  isSelf: boolean;
  /** Newest emote cue for this seat; null renders the empty reserved slot. */
  emote: { id: number; kind: EmoteKind } | null;
  onEmoteDone(id: number): void;
}

export function SeatBadge({ info, cards, isTurn, isSelf, emote, onEmoteDone }: SeatBadgeProps) {
  useEffect(() => {
    if (emote === null) return;
    const id = setTimeout(() => onEmoteDone(emote.id), EMOTE_MS);
    return () => clearTimeout(id);
  }, [emote?.id]);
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
      <span
        class="emote-slot"
        data-testid={`emote-slot-${info.seat}`}
        role={emote !== null ? 'img' : undefined}
        aria-label={emote !== null ? `${isSelf ? 'You' : info.handle} reacts: ${emote.kind}` : undefined}
      >
        {emote !== null ? EMOTE_GLYPH[emote.kind] : null}
      </span>
    </div>
  );
}
```

- [ ] **Step 9: Wire the Table controller and view**

Replace the full contents of `packages/web/src/screens/Table.tsx` with (changes vs. current: `clientEmote`/`EmoteKind` import, `EmotePicker` import, `sendEmote`, two new `TableView` props threaded, emote lookup in `badge`, picker mounted in `.table-bottom`):

```tsx
import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { isFormat, type Format } from '../format';
import { clientEmote, clientMove, type EmoteKind } from '../protocol';
import type { Route } from '../router';
import { clearSession, loadSession, saveSession } from '../session';
import type { GameSocket, SocketStatus } from '../socket';
import { createStore, useStore } from '../store';
import { initialTableState, reduceTable, type TableInput, type TableUiState } from '../tableStore';
import { seatAt, type TablePos } from '../seats';
import { gateStore, maybeReloadForSkew } from '../sw-register';
import { BidSheet } from '../components/BidSheet';
import { CallTrumpButton } from '../components/CallTrumpButton';
import { ConnectionOverlay } from '../components/ConnectionOverlay';
import { EmotePicker } from '../components/EmotePicker';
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

  // Publish this table's phase into the update gate; skew reloads share it.
  const phase = state.view?.phase ?? null;
  useEffect(() => {
    gateStore.set({ route: 'table', phase });
  }, [phase]);
  useEffect(() => {
    if (state.protocolSkew) maybeReloadForSkew(true, { route: 'table', phase });
  }, [state.protocolSkew, phase]);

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

  /** Fire-and-forget: no pending lock (an emote is not a move), but never
   *  send on a socket that is not open. Returns whether it went out so the
   *  picker only starts its cooldown on a real send. */
  const sendEmote = (kind: EmoteKind): boolean => {
    const s = store.get();
    if (s.conn !== 'open') return false;
    return sockRef.current?.send(clientEmote(kind)) ?? false;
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
      onSendEmote={sendEmote}
      onEmoteDone={(id) => dispatch({ kind: 'emoteDone', id })}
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
  onSendEmote(kind: EmoteKind): boolean;
  onEmoteDone(id: number): void;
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
  const emoteFor = (seat: Seat) => {
    const cue = state.emotes.find((e) => e.seat === seat) ?? null; // newest-per-seat: at most one entry
    return cue === null ? null : { id: cue.id, kind: cue.kind };
  };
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
        emote={emoteFor(seat)}
        onEmoteDone={props.onEmoteDone}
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
        <EmotePicker onEmote={props.onSendEmote} />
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

- [ ] **Step 10: Style the slot and picker**

In `packages/web/src/styles.css`, replace the line

```css
.emote-slot { min-height: 4px; }  /* reserved mount point: emote UI lands via the companion v1-completion plan (needs the server protocol addition first) */
```

with:

```css
.emote-slot { min-height: 1.3rem; font-size: 1.15rem; line-height: 1; }
```

and append at the end of the `/* ===== table screen ===== */` section (after the `.cue-banner` rule):

```css
.emote-picker { display: flex; gap: 8px; justify-content: center; padding: 2px 0; }
.emote-btn {
  min-width: 44px; min-height: 44px; font-size: 1.3rem;
  background: rgba(0, 0, 0, 0.25); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: var(--radius);
}
.emote-btn:disabled { opacity: 0.4; cursor: default; }
```

- [ ] **Step 11: Run web tests and typecheck — expect pass**

Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS (all suites incl. `type-parity`, `protocol`, `emotes`, and the untouched `tableStore`/`table-render`/`interactions`/`endgame` suites); `tsc` clean.

- [ ] **Step 12: Commit**

```bash
git add packages/web/src/protocol.ts packages/web/src/tableStore.ts packages/web/src/components/EmotePicker.tsx packages/web/src/components/SeatBadge.tsx packages/web/src/screens/Table.tsx packages/web/src/styles.css packages/web/tests/type-parity.test.ts packages/web/tests/protocol.test.ts packages/web/tests/emotes.test.tsx
git commit -m "feat(web): emote picker and seat-bubble cues (fixed 6-kind enum, 2.5s auto-clear)"
```

---

### Task 3: Playwright smoke — spec §6 minimum bar

**Files:**
- Modify: `packages/web/package.json` (`@playwright/test` devDependency, `"e2e"` script)
- Modify: `packages/web/vite.config.ts` (explicit `preview.proxy` + pinned port)
- Modify: `packages/web/tsconfig.json` (typecheck covers `e2e/` and the config)
- Create: `packages/web/playwright.config.ts`
- Create: `packages/web/e2e/helpers.ts`
- Create: `packages/web/e2e/bot-game.spec.ts`
- Modify: `.gitignore` (Playwright artifacts)

**Interfaces:**
- Consumes: existing UI affordances by testid/role — `Play now` button, `#/t/:code` hash routes, `.hand-fan`, `seat-N` badges, `bid-pass`/`bid-send`, `trump-picker`/`trump-confirm`, `calltrump`, `match-end`.
- Produces: `startBotGame(page)` and `playToMatchEnd(page)` helpers reused by Task 4; the `pnpm -F @kerala28/web e2e` entry point with `K28_E2E_BASE_URL` override.

**Proxy resolution (checked):** Vite's preview server option `preview.proxy` *defaults to* `server.proxy`, so `vite preview` already forwards `/api` (HTTP + WS, `ws: true`) to the deployed Worker exactly like the dev server. This plan still writes it **explicitly** in `vite.config.ts` so the e2e tier never rests on a config default, and pins the preview port for the `webServer` block.

- [ ] **Step 1: Add the dependency and browser**

```bash
pnpm -F @kerala28/web add -D "@playwright/test@^1.50.0"
pnpm -F @kerala28/web exec playwright install chromium
```

Expected: lockfile updated; Chromium binary downloaded (one-time, ~150 MB). All specs (including the mobile project) run on Chromium — no other browsers are installed.

- [ ] **Step 2: Add the `e2e` script**

In `packages/web/package.json`, the `scripts` block becomes:

```json
  "scripts": {
    "dev": "vite",
    "build": "vite build && node scripts/build-sw.mjs",
    "preview": "vite preview",
    "test": "vitest run",
    "e2e": "playwright test",
    "typecheck": "tsc -p tsconfig.json"
  },
```

- [ ] **Step 3: Make the preview proxy explicit**

Replace the full contents of `packages/web/vite.config.ts` with:

```ts
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev-server proxy: the deployed server sends no CORS headers, so dev keeps
// all /api traffic same-origin and proxies it (HTTP + WebSocket) to the real
// server. Point it at a local `wrangler dev` with:
//   K28_PROXY_TARGET=http://127.0.0.1:8787 pnpm -F @kerala28/web dev
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server.ajishab.workers.dev';

// Shared by dev AND preview. Vite's preview.proxy defaults to server.proxy,
// but the Playwright tier (playwright.config.ts webServer → `vite preview`)
// depends on it, so it is stated explicitly rather than inherited.
const apiProxy = {
  '/api': { target: proxyTarget, changeOrigin: true, ws: true },
};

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
    proxy: apiProxy,
  },
  preview: {
    proxy: apiProxy,
    port: 4173,
    strictPort: true,
  },
});
```

- [ ] **Step 4: Playwright config**

Create `packages/web/playwright.config.ts`:

```ts
import { defineConfig, devices } from '@playwright/test';

/** Local default: Playwright builds the production bundle and serves it with
 *  `vite preview` (which proxies /api — HTTP + WS — to the deployed Worker;
 *  see vite.config.ts preview.proxy). For preview-deploy runs in CI, set
 *  K28_E2E_BASE_URL to the deployed preview URL and no webServer is started.
 *  NOTE: no CI pipeline exists yet — the override is written CI-ready but is
 *  only exercised locally until a later plan stands CI up. */
const baseURL = process.env.K28_E2E_BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // every spec drives live games on ONE deployed Worker — serialize
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /mobile\.spec\.ts/,
    },
    {
      // 375×667 ergonomics project (Task 4's tap-target audit) — Chromium with
      // a phone viewport so only one browser binary is ever needed.
      name: 'mobile-375x667',
      use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true },
      testMatch: /mobile\.spec\.ts/,
    },
  ],
  webServer: process.env.K28_E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm build && pnpm preview',
        url: 'http://127.0.0.1:4173/',
        reuseExistingServer: process.env.CI === undefined,
        timeout: 180_000,
      },
});
```

In `packages/web/tsconfig.json`, the `include` line becomes:

```json
  "include": ["src", "tests", "scripts", "e2e", "vite.config.ts", "vitest.config.ts", "playwright.config.ts"]
```

Append to the repo-root `.gitignore`:

```
packages/web/test-results/
packages/web/playwright-report/
```

- [ ] **Step 5: Shared e2e helpers**

Create `packages/web/e2e/helpers.ts`:

```ts
import { expect, type Page } from '@playwright/test';

/** Start a solo bot game from Home: "Play now" creates a format-1 table and
 *  fills bots before navigating (Home.tsx createAndGo). Resolves once the
 *  table has a live view (the player's hand fan is rendered). */
export async function startBotGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play now' }).click();
  await expect(page).toHaveURL(/#\/t\//, { timeout: 30_000 });
  await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
}

/** Drive a seat to the MatchEnd overlay using ONLY legal-derived affordances:
 *  whatever control the server's `legal` array caused to render is what gets
 *  clicked (Global Constraint: no client rules). Affordances can vanish
 *  between the visibility check and the click when bots move — the
 *  .catch(() => undefined) swallows that race and the loop re-reads the DOM. */
export async function playToMatchEnd(page: Page): Promise<void> {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    if (await page.getByTestId('match-end').isVisible()) return;
    // between-hands overlay (multi-hand formats)
    const cont = page.getByRole('button', { name: 'Continue' });
    if (await cont.isVisible()) {
      await cont.click().catch(() => undefined);
      continue;
    }
    // bidding: pass when the engine offers it, else send the minimum bid
    if (await page.getByTestId('bid-pass').isVisible()) {
      await page.getByTestId('bid-pass').click().catch(() => undefined);
      continue;
    }
    if (await page.getByTestId('bid-send').isVisible()) {
      await page.getByTestId('bid-send').click().catch(() => undefined);
      continue;
    }
    // trump selection: first offered card, then confirm
    const trumpCard = page.locator('[data-testid="trump-picker"] button.card-face').first();
    if (await trumpCard.isVisible()) {
      await trumpCard.click().catch(() => undefined);
      await page.getByTestId('trump-confirm').click().catch(() => undefined);
      continue;
    }
    // playing: only legal cards render as <button> in the fan (Card.tsx)
    const playable = page.locator('.hand-fan button.card-face').first();
    if (await playable.isVisible()) {
      await playable.click().catch(() => undefined);
      continue;
    }
    await page.waitForTimeout(150);
  }
  throw new Error('did not reach MatchEnd within 150s');
}
```

- [ ] **Step 6: The spec-mandated smoke scenario**

Create `packages/web/e2e/bot-game.spec.ts`. Two browser contexts each quick-play their own bot game — the deterministic choice: "Play now" is a single tap into a self-contained format-1 game, with no cross-context join coordination to flake.

```ts
import { expect, test } from '@playwright/test';
import { playToMatchEnd, startBotGame } from './helpers';

test('spec §6: two browser contexts each play a bot game to MatchEnd', async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await Promise.all([startBotGame(a), startBotGame(b)]);

  for (const page of [a, b]) {
    // Redaction: cards render only for self — opponent badges show counts,
    // never faces (SeatView structurally excludes other hands).
    for (const seat of [1, 2, 3]) {
      const badge = page.getByTestId(`seat-${seat}`);
      await expect(badge).toContainText(/cards/);
      await expect(badge.locator('.card-face')).toHaveCount(0);
    }
    // CALL TRUMP appears only when the engine offers it — never in bidding.
    if (await page.getByTestId('bid-sheet').isVisible()) {
      await expect(page.getByTestId('calltrump')).toHaveCount(0);
    }
  }

  await Promise.all([playToMatchEnd(a), playToMatchEnd(b)]);
  await expect(a.getByTestId('match-end')).toBeVisible();
  await expect(b.getByTestId('match-end')).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
```

- [ ] **Step 7: Run — expect pass**

Run: `pnpm -F @kerala28/web e2e`
Expected: webServer builds and serves the production bundle on 4173, then `1 passed` for project `desktop` (the mobile project has no matching spec yet). This is genuinely full-stack: browser → preview proxy → deployed Worker → GameTable DO. To run against a preview deploy instead: `K28_E2E_BASE_URL=https://<preview-url> pnpm -F @kerala28/web e2e` (CI-ready; not validated here — no CI exists).

Also run: `pnpm -F @kerala28/web typecheck`
Expected: clean (tsconfig now covers `e2e/` and `playwright.config.ts`).

- [ ] **Step 8: Commit**

```bash
git add packages/web/package.json pnpm-lock.yaml packages/web/playwright.config.ts packages/web/vite.config.ts packages/web/tsconfig.json packages/web/e2e/helpers.ts packages/web/e2e/bot-game.spec.ts .gitignore
git commit -m "test(web): playwright smoke — two contexts through a bot game (spec §6)"
```

---

### Task 4: Playwright matrix — deferred items from the pwa plan

**Files:**
- Modify: `packages/web/playwright.config.ts` (webServer build forces the guest auth path)
- Create: `packages/web/e2e/reconnect.spec.ts`
- Create: `packages/web/e2e/replaced.spec.ts`
- Create: `packages/web/e2e/sw-lifecycle.spec.ts`
- Create: `packages/web/e2e/queue-handoff.spec.ts`
- Create: `packages/web/e2e/mobile.spec.ts`
- Modify (contingency only): `packages/web/src/styles.css`

**Interfaces:**
- Consumes: Task 3's `startBotGame`/`playToMatchEnd`, `ConnectionOverlay` testids (`offline-overlay`, `reconnect-pill`, `replaced-overlay`), `WaitingPanel` testids (`table-code`, `fill-bots`), the SW update pill copy (`Update ready — applies after this game`), Queue screen buttons.
- Produces: nothing consumed later — this is the terminal test matrix. One commit per spec file.

- [ ] **Step 1a: force the guest auth path for e2e webServer builds**

**Why (amendment, 2026-07-12):** repeated e2e runs against the Supabase-configured build got rate-limited by Supabase anonymous sign-ins (429 on `/auth/v1/signup`), and every run pollutes `auth.users` with throwaway anonymous identities. The identity path is orthogonal to every UI flow this suite covers — the server verifies both token types identically — and the guest path (`POST /api/guest`, active whenever the two Supabase vars are blank) is a first-class supported build mode. The Supabase path stays covered by dev/manual verification.

Vite production builds load `packages/web/.env` too, which carries `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY` — but shell env vars take precedence over `.env` files, and `config.ts` trims empty strings to `null` (→ `isSupabase()` false → guest provider). So extend the existing env-prefixed webServer build command in `packages/web/playwright.config.ts`:

```ts
        command: 'VITE_API_URL= VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY= pnpm build && pnpm preview',
```

(only the `command:` line changes — the rest of the `webServer` block, including its VITE_API_URL deviation comment, stays; extend that comment with one line noting the Supabase blanks force the guest path for e2e). NOTE: `reuseExistingServer` is true locally — kill any preview server already running on 4173 before the next run, or the stale Supabase-built bundle keeps being served.

Run: `pnpm -F @kerala28/web exec playwright test e2e/replaced.spec.ts` — Expected: webServer rebuilds, then `1 passed`; the replaced spec exercises the shared-token dual-tab flow, proving the guest identity path end-to-end (no `/auth/v1/*` traffic).

Commit:

```bash
git add packages/web/playwright.config.ts
git commit -m "test(web): e2e builds force the guest auth path (Supabase anon-signup 429s, auth.users pollution)"
```

- [ ] **Step 1b: reconnect spec (incl. the >60 s bot-takeover — slow)**

**Why the technique changed (amendment, 2026-07-12):** `context.setOffline(true)` does NOT disrupt already-established WebSockets in Chromium — proven with instrumentation: the app's heartbeat ping goes out, no pong returns, `socket.ts` calls `ws.close()` at the 8 s pong timeout, and **no close/error event ever fires**, even after `setOffline(false)`; only `fetch()` is cut. So the original tests 1 and 3 could never pass, and test 2 passed only vacuously. The drop is now simulated at the WS layer with `page.routeWebSocket()` (Playwright ≥1.48; 1.61 installed): every table socket is proxied through the test, which can **sever** the live pair — both sides get REAL close events, so the page runs its genuine reconnect path and the GameTable DO sees the disconnect and starts its 60 s window — and can **refuse** new connections while "offline" (`blocked` closes them on arrival, so reconnect attempts genuinely fail even when the guest token is served from localStorage without a fetch). Close code 4002 is deliberately non-terminal for `socket.ts` (terminal = 4000, 4001, 1000+`'matched'`). `setOffline` is still used in test 1, for what it *does* control: `navigator.onLine` (which drives the `offline-overlay` branch in `ConnectionOverlay` via `TableView`'s `offline={!isOnline()}`), failing token fetches, and the `'online'` event that triggers `reconnectNow()`.

Create `packages/web/e2e/reconnect.spec.ts`:

```ts
import { expect, test, type BrowserContext, type WebSocketRoute } from '@playwright/test';
import { startBotGame } from './helpers';

/** context.setOffline() cannot sever an established WebSocket in Chromium
 *  (verified: heartbeat ping out, no pong, socket.ts ws.close() at the 8s
 *  pong timeout — and no close/error event ever fires; only fetch() is cut).
 *  So network drops are simulated at the WS layer: every table socket is
 *  proxied through the test. drop() severs the live pair — the page gets a
 *  REAL close event (4002 = non-terminal for socket.ts, whose terminal codes
 *  are 4000, 4001, and 1000+'matched') and runs its genuine reconnect path,
 *  while the real server sees the disconnect and starts its 60s window.
 *  blocked=true refuses NEW connections (closed on arrival), so reconnect
 *  attempts fail while "offline" even when the guest token needs no fetch. */
interface WsTap {
  blocked: boolean;
  /** Sever the current proxied pair — page AND real server both see a close. */
  drop(): void;
}

async function tapTableWs(ctx: BrowserContext): Promise<WsTap> {
  let pair: { client: WebSocketRoute; server: WebSocketRoute } | null = null;
  const tap: WsTap = {
    blocked: false,
    drop() {
      const p = pair;
      pair = null;
      p?.client.close({ code: 4002, reason: 'e2e-drop' });
      p?.server.close({ code: 4002, reason: 'e2e-drop' });
    },
  };
  // Must be installed BEFORE the page navigates to the table.
  await ctx.routeWebSocket(/\/api\/tables\/[^/]+\/ws/, (ws) => {
    if (tap.blocked) {
      ws.close({ code: 4002, reason: 'e2e-blocked' });
      return;
    }
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => ws.send(m));
    pair = { client: ws, server };
  });
  return tap;
}

test.describe('reconnect matrix', () => {
  test('offline mid-hand shows the overlay; back online resyncs silently into the same game', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext();
    const tap = await tapTableWs(ctx);
    const page = await ctx.newPage();
    await startBotGame(page);
    await page.evaluate(() => {
      (window as unknown as { __e2eMarker?: boolean }).__e2eMarker = true; // reload detector
    });
    // Going offline takes BOTH layers: setOffline flips navigator.onLine
    // (the offline-overlay branch) and fails token fetches; blocked+drop()
    // severs the live socket, which setOffline alone cannot do.
    tap.blocked = true;
    await ctx.setOffline(true);
    tap.drop();
    await expect(page.getByTestId('offline-overlay')).toBeVisible({ timeout: 15_000 });
    tap.blocked = false;
    await ctx.setOffline(false); // 'online' event → Table's fastReconnect → reconnectNow()
    // silent resync: overlay clears, the same table view is back, no rejoin
    // UI, no reload (the marker survives)
    await expect(page.getByTestId('offline-overlay')).toBeHidden({ timeout: 20_000 });
    await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker)).toBe(true);
    await ctx.close();
  });

  test('a brief blip never flashes the reconnect pill (G3: 1.5s threshold)', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext();
    const tap = await tapTableWs(ctx);
    const page = await ctx.newPage();
    await startBotGame(page);
    // blocked stays false: the close event puts socket.ts on its REAL
    // reconnect path (status 'reconnecting' → reconnectingSince is set) and
    // the very next attempt proxies straight back through — first backoff
    // delay is random()*250ms, comfortably inside the pill's 1.5s threshold.
    tap.drop();
    // the pill must NEVER appear — poll for 2s to assert "never", not "not yet"
    for (let i = 0; i < 10; i++) {
      expect(await page.getByTestId('reconnect-pill').count()).toBe(0);
      await page.waitForTimeout(200);
    }
    await expect(page.locator('.hand-fan')).toBeVisible({ timeout: 20_000 });
    await ctx.close();
  });

  test('>60s away: the bot takes the seat (BOT (away)); reconnecting reclaims it', async ({ browser }) => {
    test.slow(); // real 60s server-side reconnect window — no way to shrink it via the public API
    test.setTimeout(360_000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const tapB = await tapTableWs(ctxB); // only B's sockets are tapped; A stays untouched
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    // A creates a friends table (format 1); B joins by invite URL; A fills bots.
    // B stalling keeps the match alive during its offline window: the server
    // auto-plays at most one move per 45s turn timeout for a stalled human.
    await a.goto('/');
    await a.getByRole('button', { name: 'Play with friends' }).click();
    await a.getByRole('button', { name: /Single hand/ }).click();
    await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
    const code = (await a.getByTestId('table-code').textContent())!.trim();
    await b.goto(`/#/t/${code}`);
    await expect(b.getByTestId('table-code')).toBeVisible({ timeout: 30_000 });
    // b's table-code renders optimistically before its joinTable() HTTP call
    // resolves server-side, so waiting on it alone races fill-bots against
    // B's actual seat reservation — wait for A's own joined-list (populated
    // only by a real server broadcast) to reflect two occupied seats before
    // filling the rest with bots.
    await expect(a.locator('.joined-list li')).toHaveCount(2, { timeout: 30_000 });
    await a.getByTestId('fill-bots').click();
    await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
    await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
    // B (seat 1 — second join) drops for longer than the 60s reconnect
    // window. blocked=true closes every reconnect attempt on arrival, so the
    // DO's window elapses and it hands the seat to a bot.
    tapB.blocked = true;
    tapB.drop();
    await expect(a.getByTestId('seat-1')).toContainText('BOT (away)', { timeout: 120_000 });
    // B returns: the next backoff attempt (cap 8s) proxies through to the
    // real server; handleWs clears botControlled — the seat is reclaimed
    tapB.blocked = false;
    await expect(a.getByTestId('seat-1')).not.toContainText('BOT (away)', { timeout: 30_000 });
    await expect(b.getByTestId('match-end').or(b.locator('.hand-fan')).first()).toBeVisible({ timeout: 30_000 });
    await ctxA.close();
    await ctxB.close();
  });
});
```

Run: `pnpm -F @kerala28/web exec playwright test e2e/reconnect.spec.ts` — Expected: `3 passed` (the third takes 60–120 s).

Commit:

```bash
git add packages/web/e2e/reconnect.spec.ts
git commit -m "test(web): e2e reconnect matrix via routeWebSocket — offline overlay, no pill flash, 60s bot-takeover + reclaim"
```

- [ ] **Step 2: dual-tab replaced handoff**

Create `packages/web/e2e/replaced.spec.ts`:

```ts
import { expect, test } from '@playwright/test';
import { startBotGame } from './helpers';

test('dual tab: first tab gets the 4000 "Playing elsewhere" overlay; take-over swaps back', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext(); // ONE context: both tabs share the guest token + session
  const tab1 = await ctx.newPage();
  await startBotGame(tab1);
  const tab2 = await ctx.newPage();
  await tab2.goto(tab1.url());
  await expect(tab2.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
  // the DO closed tab1's socket with code 4000 'replaced' — terminal, full overlay
  await expect(tab1.getByTestId('replaced-overlay')).toBeVisible({ timeout: 15_000 });
  await expect(tab1.getByTestId('replaced-overlay')).toContainText('Playing elsewhere');
  // deliberate take-over re-enters from the terminal state and evicts tab2
  await tab1.getByRole('button', { name: 'Take over here' }).click();
  await expect(tab1.getByTestId('replaced-overlay')).toBeHidden({ timeout: 15_000 });
  await expect(tab1.locator('.hand-fan')).toBeVisible({ timeout: 15_000 });
  await expect(tab2.getByTestId('replaced-overlay')).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});
```

Run: `pnpm -F @kerala28/web exec playwright test e2e/replaced.spec.ts` — Expected: `1 passed`. (NOTE: `pnpm ... e2e -- <spec>` does not filter — pnpm forwards a literal `--` which breaks Playwright's positional filtering.)

Commit:

```bash
git add packages/web/e2e/replaced.spec.ts
git commit -m "test(web): e2e dual-tab 4000-replaced handoff with take-over"
```

- [ ] **Step 3: SW lifecycle boundary activation**

Create `packages/web/e2e/sw-lifecycle.spec.ts`. Strategy: the preview server serves `dist/` from disk per request, so the spec itself appends a comment to `dist/sw.js` (a byte-different worker) and calls `registration.update()` — a REAL waiting worker, no interception tricks. This necessarily only works against the local preview (the spec skips itself under `K28_E2E_BASE_URL`). `vite preview` on 127.0.0.1 is a secure context, so the production build's `registerSw()` runs.

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { playToMatchEnd, startBotGame } from './helpers';

const SW_PATH = fileURLToPath(new URL('../dist/sw.js', import.meta.url));

test('a waiting SW never activates mid-hand; it applies at match_complete via reload', async ({ browser }) => {
  test.skip(process.env.K28_E2E_BASE_URL !== undefined, 'mutates local dist/sw.js — local preview runs only');
  test.setTimeout(300_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await startBotGame(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 60_000 });

  const original = readFileSync(SW_PATH, 'utf8');
  try {
    // publish a byte-different worker, then ask the registration to update
    writeFileSync(SW_PATH, `${original}\n// e2e-update-${Date.now()}\n`);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    });
    // a REAL waiting worker exists; the app flags it…
    await page.waitForFunction(
      async () => (await navigator.serviceWorker.getRegistration())?.waiting != null,
      undefined,
      { timeout: 60_000 },
    );
    await expect(page.getByText('Update ready — applies after this game')).toBeVisible({ timeout: 15_000 });
    // …but MUST NOT activate mid-hand: still waiting after a grace period,
    // and no reload happened (the marker survives)
    await page.evaluate(() => {
      (window as unknown as { __e2eMarker?: boolean }).__e2eMarker = true;
    });
    await page.waitForTimeout(3_000);
    expect(
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting != null),
    ).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker)).toBe(true);

    // boundary: at match_complete the gate opens → skip-waiting → controller
    // change → reload (the marker vanishes). The reload can interrupt the
    // driver's final DOM polls — that race is expected and tolerated.
    await playToMatchEnd(page).catch(() => undefined);
    await page.waitForFunction(
      () => (window as unknown as { __e2eMarker?: boolean }).__e2eMarker === undefined,
      undefined,
      { timeout: 90_000 },
    );
    await page.waitForFunction(
      async () => (await navigator.serviceWorker.getRegistration())?.waiting == null,
      undefined,
      { timeout: 30_000 },
    );
    // post-reload the session rejoins the finished table
    await expect(page.getByTestId('match-end')).toBeVisible({ timeout: 30_000 });
  } finally {
    writeFileSync(SW_PATH, original);
  }
  await ctx.close();
});
```

Run: `pnpm -F @kerala28/web exec playwright test e2e/sw-lifecycle.spec.ts` — Expected: `1 passed`.

Commit:

```bash
git add packages/web/e2e/sw-lifecycle.spec.ts
git commit -m "test(web): e2e SW lifecycle — real waiting worker activates only at the match boundary"
```

- [ ] **Step 4: 4-context ranked-queue handoff**

Create `packages/web/e2e/queue-handoff.spec.ts`. Caveat (stated, accepted): this queues four guests on the REAL global Matchmaker DO — pre-launch there is no organic traffic to contaminate the match; post-launch this spec would need a dedicated environment.

```ts
import { expect, test } from '@playwright/test';

test('four contexts through the ranked queue land on the same table', async ({ browser }) => {
  test.setTimeout(300_000);
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  await Promise.all(
    pages.map(async (p) => {
      await p.goto('/');
      await p.getByRole('button', { name: 'Short match queue' }).click();
      await expect(p.getByText('Finding players near your rating…')).toBeVisible({ timeout: 30_000 });
    }),
  );
  // the Matchmaker forms a table and every socket gets { type: 'matched' } —
  // each Queue screen saves the session and navigates
  await Promise.all(pages.map((p) => expect(p).toHaveURL(/#\/t\//, { timeout: 120_000 })));
  const codes = pages.map((p) => p.url().split('#/t/')[1]!);
  expect(new Set(codes).size).toBe(1); // same table for all four
  // ranked tables are pre-seeded and auto-start: everyone renders a hand
  await Promise.all(pages.map((p) => expect(p.locator('.hand-fan')).toBeVisible({ timeout: 60_000 })));
  await Promise.all(contexts.map((c) => c.close()));
});
```

Run: `pnpm -F @kerala28/web exec playwright test e2e/queue-handoff.spec.ts` — Expected: `1 passed`.

Commit:

```bash
git add packages/web/e2e/queue-handoff.spec.ts
git commit -m "test(web): e2e 4-context ranked-queue handoff to one table"
```

- [ ] **Step 5: 375×667 ergonomics / tap-target audit**

Create `packages/web/e2e/mobile.spec.ts` (runs under the `mobile-375x667` project from Task 3's config; the desktop project ignores it):

```ts
import { expect, test } from '@playwright/test';
import { startBotGame } from './helpers';

async function noHorizontalScroll(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** Every visible interactive control ≥40px on its short side, EXCEPT card
 *  faces: the fan overlaps by design and a card's exposed strip is full
 *  card height (74px) — the audit would mis-measure the overlap. */
async function auditTapTargets(page: import('@playwright/test').Page): Promise<string[]> {
  const boxes = await page.locator('button:visible:not(.card-face)').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { label: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '<unnamed>', w: r.width, h: r.height };
    }),
  );
  return boxes.filter((b) => Math.min(b.w, b.h) < 40).map((b) => `${b.label} (${Math.round(b.w)}x${Math.round(b.h)})`);
}

test('375x667: no horizontal scroll and comfortable tap targets on Home and at the table', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);
  await startBotGame(page);
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await auditTapTargets(page)).toEqual([]);
  await ctx.close();
});
```

Run: `pnpm -F @kerala28/web exec playwright test e2e/mobile.spec.ts` — Expected: `1 passed` under project `mobile-375x667`.

Contingency (only if the audit reports a real undersized control — `.btn` already carries `min-height: 44px`, but `.profile-chip` on Home does not): append to the `/* ===== buttons ===== */` section of `packages/web/src/styles.css` and re-run:

```css
.profile-chip { min-height: 44px; padding: 8px 14px; }
```

Commit (include `styles.css` only if the contingency fired):

```bash
git add packages/web/e2e/mobile.spec.ts
git commit -m "test(web): e2e 375x667 ergonomics — no horizontal scroll, 40px tap-target audit"
```

- [ ] **Step 6: Full matrix run**

Run: `pnpm -F @kerala28/web e2e`
Expected: all specs pass across both projects (bot-game, reconnect ×3, replaced, sw-lifecycle, queue-handoff on `desktop`; mobile on `mobile-375x667`). Total wall time is dominated by the 60 s takeover test.

---

### Task 5: Same-seats rematch — server primitive (`packages/server`) + MatchEnd wiring swap (`packages/web`)

Closes the pwa plan's tracked rematch gap (research §4.4). **Transport decision (resolved, see "Resolved elaboration decisions"):** `ClientMsg |= { type: 'rematch' }` on the existing table WS. A `GameTable` DO can only ever be `/init`ed once (409 on re-init), so the successor is a **new** DO named `crypto.randomUUID()` (the Matchmaker's existing convention; the worker's table-route regex `[A-Za-z0-9-]{1,64}` already accepts it), pre-seeded through the existing `/init` `players` mechanism — extended with `{ isBot: true, handle }` placeholder entries so bot seats re-fill in place. Humans keep their exact seats; partnerships unchanged; the successor auto-starts (all 4 seats filled at init). The finishing DO stores `rematchTableId` so concurrent taps are idempotent — everyone lands on the SAME successor. Same-seats is refused (`rematch_unavailable`) when a human seat ended the match bot-controlled or never connected — that player is not coming back, and the web falls back to the explicitly relabeled new-table flow, never silently.

**Files (server half):**
- Modify: `packages/server/src/protocol.ts` (rematch variants)
- Modify: `packages/server/src/table-do.ts` (`rematchTableId` field/persistence, `isBot` init entries, `handleRematch`)
- Test: `packages/server/tests/protocol.test.ts`, `packages/server/tests/table-do.test.ts` (extend)

**Files (web half):**
- Modify: `packages/web/src/protocol.ts` (mirror + `clientRematch`), `packages/web/src/tableStore.ts` (`rematchTableId`/`rematchUnavailable`), `packages/web/src/components/MatchEnd.tsx` (same-seats copy + honest fallback), `packages/web/src/screens/Table.tsx` (send/navigate/fallback), `packages/web/src/format.ts` (error copy)
- Test: `packages/web/tests/endgame.test.tsx` (the two INTERIM tests become same-seats assertions), `packages/web/tests/protocol.test.ts` (extend); `tests/type-parity.test.ts` needs no edit — the existing `Equal<ClientMsg,…>`/`Equal<ServerMsg,…>` checks enforce the rematch mirror at compile time.

**Interfaces:**
- Produces (binding shape): `ClientMsg |= { type: 'rematch' }`; `ServerMsg |= { type: 'rematch'; v: number; tableId: string }` (wire `v` = 1); error codes `not_match_complete`, `rematch_unavailable`, `rematch_failed`; web `clientRematch(): string`; `TableUiState.rematchTableId: string | null`, `TableUiState.rematchUnavailable: boolean`; `MatchEndProps.sameSeats: boolean`; `TableViewProps.rematchSameSeats: boolean`; init body `players` entries now `{ playerId, handle, isAnonymous? } | { isBot: true, handle }`.

- [ ] **Step 1: Server failing tests — protocol**

In `packages/server/tests/protocol.test.ts`, append inside `describe('parseClientMsg', ...)`:

```ts
  it('accepts the bare rematch request', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'rematch' }))).toEqual({ type: 'rematch' });
  });
```

- [ ] **Step 2: Server failing tests — DO rematch behavior**

In `packages/server/tests/table-do.test.ts`, replace the import block with:

```ts
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';
```

Append at the end of the file:

```ts
interface StoredSeatShape {
  playerId: string | null;
  handle: string;
  isBot: boolean;
}

/** 1 human + fill-bots, auto-played to completion (table-bots.test.ts pattern). */
async function finishBotMatch(name: string): Promise<{ stub: DurableObjectStub; c: WsClient }> {
  const stub = stubFor(name);
  await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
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
  await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'human' } });
  await done;
  return { stub, c };
}

describe('GameTable init with bot placeholder entries', () => {
  it('accepts { isBot: true, handle } entries, seats them as bots, and auto-starts', async () => {
    const stub = stubFor('rm-init-a');
    const r = await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-a',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'p2', handle: 'P2' },
          { isBot: true, handle: 'Chandu' },
          { isBot: true, handle: 'Devu' },
        ],
      }),
    });
    expect(r.status).toBe(200);
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]?.playerId).toBe('p1');
    expect(seats?.[1]?.playerId).toBe('p2');
    expect(seats?.[2]).toMatchObject({ playerId: null, isBot: true, handle: 'Chandu' });
    expect(seats?.[3]).toMatchObject({ playerId: null, isBot: true, handle: 'Devu' });
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
  });

  it('rejects a bot entry without a handle and still rejects duplicate human ids', async () => {
    const a = stubFor('rm-init-b');
    const rBad = await a.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-b',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'p2', handle: 'P2' },
          { isBot: true },
          { isBot: true, handle: 'Devu' },
        ],
      }),
    });
    expect(rBad.status).toBe(400);
    const b = stubFor('rm-init-c');
    const rDup = await b.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-init-c',
        format: 1,
        rated: false,
        players: [
          { playerId: 'p1', handle: 'A' },
          { playerId: 'p1', handle: 'B' },
          { isBot: true, handle: 'Chandu' },
          { isBot: true, handle: 'Devu' },
        ],
      }),
    });
    expect(rDup.status).toBe(400);
  });
});

describe('GameTable same-seats rematch', () => {
  it('rejects rematch before the match is complete', async () => {
    const stub = await seatedTable('rm-a');
    const c = await WsClient.doSocket(stub, 'p1');
    await c.nextOfType('state');
    c.send({ type: 'rematch' });
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'not_match_complete' });
    c.close();
  });

  it('creates a same-seats successor: human keeps the seat, bots re-filled, game started', async () => {
    const { stub, c } = await finishBotMatch('rm-b');
    c.drainQueued();
    c.send({ type: 'rematch' });
    const re = await c.nextOfType('rematch');
    expect(re.v).toBe(1);
    expect(typeof re.tableId).toBe('string');
    expect(re.tableId).not.toBe('rm-b'); // a NEW table — a DO can never be re-inited
    const successor = stubFor(re.tableId);
    const seats = await runInDurableObject(successor, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]).toMatchObject({ playerId: 'human', isBot: false, handle: 'Ajish' });
    for (const i of [1, 2, 3]) expect(seats?.[i]?.isBot).toBe(true);
    const state = await runInDurableObject(successor, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    // joining the successor is idempotent — the human already owns seat 0
    const joined = await successor.fetch('https://do/join', {
      method: 'POST',
      headers: { 'x-player-id': 'human', 'x-handle': 'Ajish' },
    });
    expect((await joined.json<{ seat: number }>()).seat).toBe(0);
    c.close();
  }, 30_000);

  it('is idempotent: a second tap re-announces the SAME successor', async () => {
    const { c } = await finishBotMatch('rm-c');
    c.drainQueued();
    c.send({ type: 'rematch' });
    const first = await c.nextOfType('rematch');
    c.send({ type: 'rematch' });
    const second = await c.nextOfType('rematch');
    expect(second.tableId).toBe(first.tableId);
    c.close();
  }, 30_000);

  it('broadcasts the successor to every connected socket; both humans keep exact seats', async () => {
    const stub = stubFor('rm-d');
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({ tableId: 'rm-d', format: 1, rated: false }),
    });
    for (const p of ['p1', 'p2']) {
      await stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': p, 'x-handle': p } });
    }
    const c1 = await WsClient.doSocket(stub, 'p1');
    const c2 = await WsClient.doSocket(stub, 'p2');
    await c1.nextOfType('seats');
    await c2.nextOfType('seats');
    const autoplay = (c: WsClient) =>
      new Promise<void>((resolve, reject) => {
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
    const bothDone = Promise.all([autoplay(c1), autoplay(c2)]);
    await stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    await bothDone;
    c1.drainQueued();
    c2.drainQueued();
    c1.send({ type: 'rematch' });
    const r1 = await c1.nextOfType('rematch');
    const r2 = await c2.nextOfType('rematch'); // the peer that never tapped learns it too
    expect(r2.tableId).toBe(r1.tableId);
    const successor = stubFor(r1.tableId);
    const seats = await runInDurableObject(successor, (_i, s) => s.storage.get<(StoredSeatShape | null)[]>('seats'));
    expect(seats?.[0]).toMatchObject({ playerId: 'p1', isBot: false });
    expect(seats?.[1]).toMatchObject({ playerId: 'p2', isBot: false });
    expect(seats?.[2]?.isBot).toBe(true);
    expect(seats?.[3]?.isBot).toBe(true);
    c1.close();
    c2.close();
  }, 30_000);

  it('rematch never writes to the finished table beyond the successor pointer', async () => {
    const { stub, c } = await finishBotMatch('rm-e');
    const snapshot = () =>
      runInDurableObject(stub, async (_i, s) => ({
        seq: await s.storage.get<number>('seq'),
        evCount: (await s.storage.list({ prefix: 'ev:' })).size,
        state: await s.storage.get<GameState>('state'),
      }));
    const before = await snapshot();
    c.drainQueued();
    c.send({ type: 'rematch' });
    await c.nextOfType('rematch');
    expect(await snapshot()).toEqual(before); // no seq bump, no event-log entry, state untouched
    const pointer = await runInDurableObject(stub, (_i, s) => s.storage.get<string>('rematchTableId'));
    expect(typeof pointer).toBe('string');
    c.close();
  }, 30_000);

  it('refuses same-seats when a human never showed up (rematch_unavailable)', async () => {
    const stub = stubFor('rm-f');
    // ghost never connects; turnMs 100 makes the server timeout-play ghost's turns
    await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: 'rm-f',
        format: 1,
        rated: false,
        timings: { turnMs: 100, reconnectMs: 60_000 },
        players: [
          { playerId: 'p1', handle: 'P1' },
          { playerId: 'ghost', handle: 'Ghost' },
          { isBot: true, handle: 'Chandu' },
          { isBot: true, handle: 'Devu' },
        ],
      }),
    });
    const c = await WsClient.doSocket(stub, 'p1');
    const done = new Promise<void>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('match did not complete')), 25_000);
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
    await c.nextOfType('state'); // pre-seeded table auto-started
    c.send({ type: 'resync' }); // kick the autoplay listener with a fresh snapshot
    await done;
    c.drainQueued();
    c.send({ type: 'rematch' });
    expect(await c.nextOfType('error')).toEqual({ type: 'error', v: 1, code: 'rematch_unavailable' });
    c.close();
  }, 30_000);
});
```

- [ ] **Step 3: Run server tests — expect failure**

Run: `pnpm -F @kerala28/server exec vitest run tests/protocol.test.ts tests/table-do.test.ts`
Expected: FAIL — `{ type: 'rematch' }` is not assignable to `ClientMsg` (compile), `init` with `isBot` entries returns 400, and no `rematch` frames exist.

- [ ] **Step 4: Implement the server half**

**4a — `packages/server/src/protocol.ts`:** change the two unions:

```ts
export type ClientMsg =
  | { type: 'move'; move: Move }
  | { type: 'resync' }
  | { type: 'ping' }
  | { type: 'emote'; kind: EmoteKind }
  | { type: 'rematch' };
```

```ts
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind }
  | { type: 'rematch'; v: number; tableId: string };
```

and add to `parseClientMsg`, directly after the `ping` line:

```ts
  if (m.type === 'rematch') return { type: 'rematch' };
```

**4b — `packages/server/src/table-do.ts`:**

Add a field after `private emoteLast: Partial<Record<Seat, number>> = {};`:

```ts
  /** Successor table created by the same-seats rematch primitive — set at
   *  most once per finished match so concurrent taps are idempotent. */
  private rematchTableId: string | null = null;
  /** Single-flight latch for successor creation: awaiting the successor's
   *  /init opens the input gate, so without this a second rematch frame
   *  arriving inside that window would create a second successor. */
  private rematchCreate: Promise<string | null> | null = null;
```

In the constructor, extend the loaded-keys list and hydration:

```ts
      const stored = await ctx.storage.get(['config', 'seats', 'state', 'seq', 'timers', 'flushedSeq', 'rematchTableId']);
```

and after the `this.flushedSeq` line:

```ts
      this.rematchTableId = (stored.get('rematchTableId') as string | undefined) ?? null;
```

In `handleInit`, change the `body` declaration's `players` element type:

```ts
      players?: { playerId?: unknown; handle?: unknown; isAnonymous?: unknown; isBot?: unknown }[];
```

Replace the two `players` validation blocks (the `.some(...)` shape check and the duplicate-id check) with:

```ts
    if (
      body.players &&
      (body.players.length !== 4 ||
        body.players.some((p) =>
          p.isBot === true
            ? typeof p.handle !== 'string'
            : typeof p.playerId !== 'string' ||
              typeof p.handle !== 'string' ||
              (p.isAnonymous !== undefined && typeof p.isAnonymous !== 'boolean'),
        ))
    ) {
      return Response.json({ error: 'bad_players' }, { status: 400 });
    }
    if (body.players) {
      const humanIds = body.players.filter((p) => p.isBot !== true).map((p) => p.playerId);
      if (new Set(humanIds).size !== humanIds.length) {
        return Response.json({ error: 'bad_players' }, { status: 400 });
      }
    }
```

Replace the `if (body.players) { this.seats = body.players.map(...) }` block with:

```ts
    if (body.players) {
      this.seats = body.players.map((p) =>
        p.isBot === true
          ? {
              playerId: null,
              handle: p.handle as string,
              connected: true,
              isBot: true,
              botControlled: false,
              anon: false,
              everConnected: true,
            }
          : {
              playerId: p.playerId as string,
              handle: p.handle as string,
              connected: false,
              isBot: false,
              botControlled: false,
              anon: p.isAnonymous !== false,
              everConnected: false,
            },
      );
    }
```

In `webSocketMessage`, insert a branch between the emote branch and the move branch:

```ts
    if (msg.type === 'rematch') {
      await this.handleRematch(ws);
      return;
    }
```

Add the method after `webSocketMessage`:

```ts
  /** Same-seats rematch (research §4.4): valid only once the match is over.
   *  Creates ONE successor table per finished match (idempotent across
   *  concurrent taps) with identical seat assignments — humans keep their
   *  exact seats via the /init players pre-seed, bot seats re-fill via isBot
   *  placeholder entries — then announces it to every connected socket.
   *  Never touches this table's game state or event log. */
  private async handleRematch(ws: WebSocket): Promise<void> {
    if (!this.config || !this.state || this.state.winner === null) {
      this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: 'not_match_complete' });
      return;
    }
    let tableId = this.rematchTableId;
    if (tableId === null) {
      // A human whose seat ended bot-controlled (or who never connected) is
      // not coming back — same-seats is impossible; the client shows its
      // explicit new-table fallback instead. Never silently reshuffle.
      const humanGone = this.seats.some((s) => s !== null && !s.isBot && (s.botControlled || !s.everConnected));
      if (humanGone) {
        this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: 'rematch_unavailable' });
        return;
      }
      this.rematchCreate ??= this.createSuccessor(this.config);
      tableId = await this.rematchCreate;
      if (tableId === null) {
        this.rematchCreate = null; // failed — allow a later tap to retry
        this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: 'rematch_failed' });
        return;
      }
    }
    const msg: ServerMsg = { type: 'rematch', v: PROTOCOL_VERSION, tableId };
    for (const sock of this.ctx.getWebSockets()) this.send(sock, msg);
  }

  /** Create the same-seats successor table; returns its id, or null if the
   *  successor's /init failed. Sets rematchTableId only on success. Callers
   *  MUST single-flight through rematchCreate (see handleRematch). */
  private async createSuccessor(cfg: TableConfig): Promise<string | null> {
    const successorId = crypto.randomUUID(); // Matchmaker convention; the worker's table route accepts UUIDs
    const players = SEATS.map((i) => {
      const s = this.seats[i];
      // A started match always has 4 seats; playerId is null only on bot
      // seats (StoredSeat contract) — the null arm exists to narrow the type.
      return s === null || s === undefined || s.isBot || s.playerId === null
        ? { isBot: true as const, handle: s?.handle ?? (BOT_NAMES[i] ?? `Bot ${i}`) }
        : { playerId: s.playerId, handle: s.handle, isAnonymous: s.anon };
    });
    const stub = this.env.GAME_TABLE.get(this.env.GAME_TABLE.idFromName(successorId));
    const created = await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: successorId,
        format: cfg.format,
        rated: cfg.rated,
        timings: cfg.timings,
        players,
      }),
    });
    if (!created.ok) return null;
    this.rematchTableId = successorId;
    await this.ctx.storage.put('rematchTableId', successorId);
    return successorId;
  }
```

> **Amendment (final-review fix):** the original verbatim block created the successor inline inside `handleRematch`; the whole-branch review caught that the `await stub.fetch('https://do/init')` opens the DO input gate, so a second concurrent `rematch` frame (double-tap, or two players tapping simultaneously) re-entered with `rematchTableId` still null and minted a SECOND successor — a possible party split plus an orphaned auto-started table that could record a phantom game. The single-flight `rematchCreate` latch above fixes it; the concurrent-tap test in Step 3 (`single-flights concurrent taps`) reproduces the race against the unfixed code and pins the fix.

- [ ] **Step 5: Run server tests and typecheck — expect pass**

Run: `pnpm -F @kerala28/server test && pnpm -F @kerala28/server typecheck`
Expected: PASS (both projects; the `tests-db` project still passes — the successor's own `startGame` drives the usual `insertGame` path, nothing rematch-specific touches the DB). Web typecheck is RED again until Step 7 mirrors — expected.

- [ ] **Step 6: Commit the server half**

```bash
git add packages/server/src/protocol.ts packages/server/src/table-do.ts packages/server/tests/protocol.test.ts packages/server/tests/table-do.test.ts
git commit -m "feat(server): same-seats rematch primitive — idempotent successor table over the table WS"
```

- [ ] **Step 7: Web failing tests — convert the two INTERIM endgame tests**

Replace the full contents of `packages/web/tests/endgame.test.tsx` with:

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
  const base = { sameSeats: true, onRematch: vi.fn(), onHome: vi.fn(), onSaveStats: vi.fn(), onDismissSave: vi.fn() };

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

  it('rematch is one tap, same seats — with an honest new-table fallback label', () => {
    const onRematch = vi.fn();
    const view = mkView({ winner: 1, scores: [1, 3], target: 3, phase: 'match_complete' });
    const { rerender } = render(<MatchEnd view={view} showSavePrompt={false} {...base} onRematch={onRematch} />);
    const btn = screen.getByTestId('match-end-rematch');
    expect(btn.textContent).toContain('same seats');
    act(() => btn.click());
    expect(onRematch).toHaveBeenCalled();
    rerender(<MatchEnd view={view} showSavePrompt={false} {...base} onRematch={onRematch} sameSeats={false} />);
    expect(screen.getByTestId('match-end-rematch').textContent).toContain('new table');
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
  it('Rematch: one tap sends the WS request; the successor frame keeps the seat, persists the session, navigates', async () => {
    const api = stubApi();
    const { navigate, sock } = await mountFinished(api, guestTokens);
    act(() => screen.getByTestId('match-end-rematch').click());
    expect(sock.sent).toContain('{"type":"rematch"}');
    act(() => sock.onMessage!({ type: 'rematch', v: 1, tableId: 'NEXT77' }, 1));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEXT77' }));
    expect(api.createTable).not.toHaveBeenCalled(); // no new-table reshuffle
    expect(api.fillBots).not.toHaveBeenCalled(); // bot seats re-fill server-side
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'NEXT77', seat: 0 }); // same seat kept
  });

  it('a peer that never tapped also follows the successor broadcast', async () => {
    const { navigate, sock } = await mountFinished(stubApi(), guestTokens);
    act(() => sock.onMessage!({ type: 'rematch', v: 1, tableId: 'NEXT77' }, 1));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEXT77' }));
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'NEXT77', seat: 0 });
  });

  it('fallback: after rematch_unavailable the button honestly creates a new table', async () => {
    const api = stubApi();
    const { navigate, sock } = await mountFinished(api, guestTokens);
    act(() => sock.onMessage!({ type: 'error', v: 1, code: 'rematch_unavailable' }, 1));
    const btn = screen.getByTestId('match-end-rematch');
    expect(btn.textContent).toContain('new table'); // relabeled FIRST — never a silent reshuffle
    act(() => btn.click());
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

Also extend `packages/web/tests/protocol.test.ts`: change the builder import to include `clientRematch`:

```ts
import { clientEmote, clientMove, clientPing, clientRematch, clientResync, parseServerMsg } from '../src/protocol';
```

Append inside the accepts describe:

```ts
  it('rematch', () => {
    const m = parseServerMsg(frame({ type: 'rematch', v: 1, tableId: 'abc-123' }));
    expect(m).toEqual({ type: 'rematch', v: 1, tableId: 'abc-123' });
  });
```

Append to the rejects `it.each` table:

```ts
    ['rematch without tableId', frame({ type: 'rematch', v: 1 })],
```

Append inside the builders describe:

```ts
  it('rematch', () => {
    expect(clientRematch()).toBe('{"type":"rematch"}');
  });
```

- [ ] **Step 8: Run web tests — expect failure**

Run: `pnpm -F @kerala28/web test`
Expected: FAIL — type-parity fails to compile (web unions lack the rematch variants), `endgame.test.tsx` fails (`match-end-rematch` testid and `sameSeats` prop do not exist, the WS request is never sent), `protocol.test.ts` fails (`clientRematch` missing).

- [ ] **Step 9: Implement the web half**

**9a — `packages/web/src/protocol.ts`:** mirror the server exactly. Change the two unions:

```ts
export type ClientMsg =
  | { type: 'move'; move: Move }
  | { type: 'resync' }
  | { type: 'ping' }
  | { type: 'emote'; kind: EmoteKind }
  | { type: 'rematch' };
```

```ts
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind }
  | { type: 'rematch'; v: number; tableId: string };
```

Add to `parseServerMsg` before `default:`:

```ts
    case 'rematch':
      return typeof raw.tableId === 'string' ? (raw as unknown as ServerMsg) : null;
```

Add the builder at the end of the file:

```ts
export const clientRematch = (): string => JSON.stringify({ type: 'rematch' } satisfies ClientMsg);
```

**9b — `packages/web/src/tableStore.ts`:** in `TableUiState`, after `emotes: EmoteCue[];` add:

```ts
  /** Successor table announced by the server's rematch broadcast; Table
   *  navigates when this becomes non-null. */
  rematchTableId: string | null;
  /** Latched when the server said same-seats is impossible — MatchEnd
   *  relabels its button to the honest new-table fallback. */
  rematchUnavailable: boolean;
```

In `initialTableState`, after `emotes: [],` add:

```ts
  rematchTableId: null,
  rematchUnavailable: false,
```

In `applyMsg`, replace the `case 'error':` arm with:

```ts
    case 'error': {
      // L4: the move did NOT apply — no new snapshot came, so `legal` is
      // still accurate. Free the hand and toast the code. Rematch refusals
      // additionally latch the honest-fallback flag.
      const rematchUnavailable =
        s.rematchUnavailable || msg.code === 'rematch_unavailable' || msg.code === 'rematch_failed';
      return {
        ...s,
        protocolSkew,
        rematchUnavailable,
        pending: null,
        toasts: [...s.toasts, { id: s.nextId, code: msg.code }],
        nextId: s.nextId + 1,
      };
    }
```

and add after the `case 'emote':` arm:

```ts
    case 'rematch':
      return { ...s, protocolSkew, rematchTableId: msg.tableId };
```

**9c — `packages/web/src/format.ts`:** add to `ERROR_COPY` (after the `rate_limited` entry):

```ts
  not_match_complete: 'The match is still going.',
  rematch_unavailable: 'A player left — same-seats rematch is not available.',
  rematch_failed: 'Could not set up the rematch — try again.',
```

**9d — `packages/web/src/components/MatchEnd.tsx`:** replace the full contents with:

```tsx
import { teamOf, type SeatView, type Team } from '@kerala28/engine';

export const SAVE_PROMPT_KEY = 'k28.saveprompt.v1';

export interface MatchEndProps {
  view: SeatView;
  /** True while the server can still produce a same-seats successor; false
   *  once it reported rematch_unavailable/rematch_failed — the button then
   *  becomes the explicitly-labeled create-new-table fallback. */
  sameSeats: boolean;
  showSavePrompt: boolean;
  onRematch(): void;
  onHome(): void;
  onSaveStats(): void;
  onDismissSave(): void;
}

/** Match-complete overlay. Two honest endings: first-to-+target, or the cut
 *  rule (a team falling to −target loses immediately) — the copy names which
 *  one happened. Rematch is one tap and keeps the same 4 seats/partnerships
 *  (research §4.4, GameTable rematch primitive); when the server says
 *  same-seats is impossible (a human seat abandoned), the button is relabeled
 *  to the honest new-table flow — never a silent reshuffle. */
export function MatchEnd({ view, sameSeats, showSavePrompt, onRematch, onHome, onSaveStats, onDismissSave }: MatchEndProps) {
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
      <button class="btn primary" data-testid="match-end-rematch" onClick={onRematch}>
        {sameSeats ? 'Rematch — same seats' : 'Rematch (new table, same format)'}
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

**9e — `packages/web/src/screens/Table.tsx`:** four edits against the Task 2 version.

(1) Change the protocol import line to:

```ts
import { clientEmote, clientMove, clientRematch, type EmoteKind } from '../protocol';
```

(2) Replace the entire `const rematch = async (): Promise<void> => { ... };` function with:

```tsx
  /** Primary: same-seats rematch over the live socket (research §4.4). The
   *  server answers EVERY socket with { type: 'rematch', tableId }; the
   *  successor effect below navigates tapper and peers identically. */
  const sendRematch = (): void => {
    const s = store.get();
    if (s.conn !== 'open') return;
    sockRef.current?.send(clientRematch());
  };

  /** Explicit fallback ONLY — reached after the server latched
   *  rematchUnavailable (MatchEnd has already relabeled the button): the
   *  honest interim new-table flow, verbatim. */
  const rematchNewTable = async (): Promise<void> => {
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
```

(3) After the "Save your stats?" `useEffect`, add:

```tsx
  // Same-seats successor announced: keep this seat (assignments are identical
  // by construction), persist the session, navigate. Fires on every connected
  // client — tapper and peers alike.
  const successor = state.rematchTableId;
  useEffect(() => {
    if (successor === null) return;
    const seat = store.get().view?.seat;
    if (seat === undefined) return;
    saveSession({ tableId: successor, seat });
    navigate({ name: 'table', code: successor });
  }, [successor]);
```

(4) In the `<TableView ...>` invocation, replace the `onRematch={() => void rematch()}` line with:

```tsx
      onRematch={() => {
        if (state.rematchUnavailable) void rematchNewTable();
        else sendRematch();
      }}
      rematchSameSeats={!state.rematchUnavailable}
```

(5) In `TableViewProps`, after `onRematch(): void;` add:

```ts
  rematchSameSeats: boolean;
```

and in `TableView`'s `<MatchEnd ...>` mount, add the prop:

```tsx
          sameSeats={props.rematchSameSeats}
```

- [ ] **Step 10: Run everything from the root — expect pass**

Run: `pnpm test && pnpm typecheck`
Expected: engine + server + web all PASS; type-parity compiles (the rematch mirror is exact); `tsc` clean across the workspace.

- [ ] **Step 11: Commit the web half**

```bash
git add packages/web/src/protocol.ts packages/web/src/tableStore.ts packages/web/src/components/MatchEnd.tsx packages/web/src/screens/Table.tsx packages/web/src/format.ts packages/web/tests/endgame.test.tsx packages/web/tests/protocol.test.ts
git commit -m "feat(web): same-seats rematch — one tap, session carry-over, honest new-table fallback"
```

---

## Verification (whole plan)

1. - [ ] `pnpm test && pnpm typecheck` (root) — engine + server + web green; type-parity proves the emote and rematch mirrors at compile time.
2. - [ ] `pnpm -F @kerala28/web e2e` — smoke + full matrix green headless (both Playwright projects; the >60 s takeover spec is the long pole). Preview-deploy form (CI-ready, unvalidated until CI exists): `K28_E2E_BASE_URL=<url> pnpm -F @kerala28/web e2e`.
3. - [ ] Manual, two devices on one table: an emote round-trips into the partner's SeatBadge bubble and disappears after ~2.5 s; spamming past 1-per-2s is dropped server-side (partner sees at most one per 2 s); after MatchEnd, one tap of "Rematch — same seats" lands BOTH devices in a fresh match with the same seats and partners, without re-entering a code.
4. - [ ] Cross-plan consistency: `2026-07-11-pwa-frontend.md`'s "Tracked v1-completion dependencies" section stays true — emotes → Tasks 1–2 (protocol variants + picker/bubble UI, SeatBadge's reserved slot consumed), Playwright E2E → Task 3, same-seats rematch → Task 5 (server primitive + MatchEnd wiring swap). Check with: `grep -n -A 14 "Tracked v1-completion dependencies" docs/superpowers/plans/2026-07-11-pwa-frontend.md`. Once this plan lands, v1 has no unowned spec or core-loop research requirement.
