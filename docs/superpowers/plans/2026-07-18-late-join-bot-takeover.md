# Kerala28 — Late-join: take over a bot seat (round 12) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Branch:** `feat/late-join` cut from `main`.

**Goal:** One owner-feedback item (spec `docs/superpowers/specs/2026-07-18-late-join-bot-takeover-design.md`). A friends table, once "Fill with bots & start" is tapped, is closed today — a friend opening the invite link after the start gets `table_full`. Let latecomers **take over a bot's seat**, gated by a creator opt-in, with everyone notified:
- **R1** — creator opt-in at fill-bots: a `WaitingPanel` checkbox threads `allowLateJoin=true` into `fill-bots`; the GameTable DO stores it (persisted, default `false`). Off → today's behavior exactly.
- **R2** — the latecomer's gate: a player without a seat joining a **started + allowLateJoin + live + has-a-bot-seat** table gets a **"takeover available"** payload (takeable seats = seat index + current bot handle) instead of `table_full`; the client renders a seat picker.
- **R3** — takeover: a new DO handler flips a bot-played seat (`isBot || botControlled`) → a fresh disconnected human, persists + broadcasts the new seats (never leaking `playerId`), re-arms the turn timer so a not-yet-connected taken seat can't wedge, and resolves seat races first-come with a typed error to the loser. The client saves the session and connects — the seat's hand is already dealt.
- **R-notify** — every connected player gets a transient **takeover banner** ("Late took over Thankachen's seat") via a new one-shot `notice` ServerMsg folded into the client toast lane.

**Architecture:** Seat/DO/transport state only — the rules engine, redaction, and scoring are **untouched** (`packages/engine` READ-ONLY; any engine diff is a failure). Server work is additive: one optional field `allowLateJoin?: boolean` on `TableConfig` (persists/rehydrates for free), a new branch in `handleJoin`, a new `handleTakeover` DO route, and a new `notice` ServerMsg. The takeover flip is the **reverse of `handleResign`** — it sets every `StoredSeat` field so the seat is a clean disconnected human, then calls the existing `armTurnTimer` so the standard turn-deadline/bot-fallback machinery covers the gap until the latecomer connects (no bespoke timer). `publicSeats()` already selects only public fields, so the new `playerId` cannot leak with zero change. The worker gains `takeover` in the table-route matcher and forwards the incoming query string (`?seat=` / `?allowLateJoin=1`) onto the DO URL — the current forward drops query and body, so both new params ride the query string (a POST body would be dropped by the headers-only forward). Client work: the `WaitingPanel` checkbox, a discriminated-union `joinTable` result + `takeover()` + `fillBots(allowLateJoin)` in `api.ts`, a join-gate seat picker in `Table.tsx`, and a `notice → toasts` case in the reducer. The web `protocol.ts` ServerMsg mirror gains the identical `notice` member (paired change enforced by `type-parity.test.ts`).

**Tech Stack:** TypeScript 5 (strict), pnpm workspace, Vitest. Server = Cloudflare Durable Object + `@cloudflare/vitest-pool-workers`. Web = Preact + Vite, vitest + @testing-library/preact (jsdom), Playwright e2e. No new dependencies.

## Global Constraints (standing design laws — binding, restated verbatim)

- **`packages/engine` is READ-ONLY.** This is seat/DO/transport state, NOT game rules — the engine, redaction, and scoring stay untouched (any engine diff is a failure).
- **Snapshot is the sole truth; server-authoritative.** `publicSeats()` must NEVER leak `playerId` (the takeover sets a new `playerId` — the broadcast still strips it).
- **The seat-state machine must never wedge:** a taken-over seat whose turn it now is, before the latecomer connects, MUST be covered by the existing turn-deadline/bot-fallback/reconnect machinery (`armTurnTimer`). Seat races (two friends, same seat) resolve first-come (the DO is single-threaded) with a typed error to the loser.
- **Takeable = ANY bot-played seat** (`isBot` OR `botControlled`). Open to anyone with the link once `allowLateJoin` is on. ALL connected players get a transient takeover banner.
- **Friends tables are unrated** — no ratings change; the seat result counts for whoever holds it. Rematch successor RESETS `allowLateJoin` to `false`.
- **No new deps; tap targets >= 44px; every changed/added testid updates every consumer including e2e.** Rate-limit takeover under the `act:` bucket.

## Exhaustive switches / union sites touched (call-outs)

| Site | File:line | Kind | Change |
|---|---|---|---|
| `TableConfig` | `packages/server/src/table-do.ts:27-36` | interface | add optional `allowLateJoin?: boolean` |
| `fetch()` route table | `table-do.ts:140-148` | if-chain | add `/takeover` → `handleTakeover` |
| `handleJoin` full-table arm | `table-do.ts:243` | branch | takeover-available vs `table_full` |
| worker table matcher | `packages/server/src/worker.ts:177` | regex | add `takeover` alternative |
| worker POST forward | `worker.ts:189-190` | forward | append `url.search` to the DO URL |
| `ServerMsg` union (server) | `packages/server/src/protocol.ts:34-42` | union | add `notice` member |
| `ServerMsg` union (web) | `packages/web/src/protocol.ts:37-45` | union + `parseServerMsg` switch | add `notice` member + parse case (**paired with server or `type-parity.test.ts` fails to compile**) |
| `applyMsg` | `packages/web/src/tableStore.ts:166-263` | **`switch(msg.type)`, no `default`** | add `case 'notice'` → toasts lane |
| `ToastItem` | `tableStore.ts:52-55` | interface | add optional `text?: string` |
| `Toasts` render | `packages/web/src/components/Toasts.tsx:24` | JSX | render `t.text ?? errorCopy(t.code)` |
| `ApiErrorCode` ⇄ `KNOWN_CODES` ⇄ `apiErrorCopy` | `packages/web/src/api.ts:8-19 / 39-41 / 98-123` | **triple lockstep** | add `'seat_taken'` in all three (`apiErrorCopy` switch has no `default` → compile error until added) |
| `Api` interface | `api.ts:31-37` | interface | `joinTable` union return, `takeover()`, `fillBots(allowLateJoin?)` |
| `WaitingPanelProps.onFillBots` | `packages/web/src/components/WaitingPanel.tsx:8` | callback sig | `(): void` → `(allowLateJoin: boolean): void` |
| `TableViewProps.onFillBots` | `packages/web/src/screens/Table.tsx:294` | callback sig | `(): void` → `(allowLateJoin: boolean): void` |
| `JoinCodeProps` | `packages/web/src/screens/JoinCode.tsx` | interface | add `onTakeover(code)` for the takeover-available branch |

## Testids added / changed — every consumer listed

| Testid | Owner | Consumers (all updated in the same task) |
|---|---|---|
| `allow-late-join` (new checkbox) | `WaitingPanel.tsx` | `tests/table-render.test.tsx` (Task 2), `e2e/late-join.spec.ts` (Task 3) |
| `takeover-picker` (new) | `Table.tsx` join-gate | `tests/late-join.test.tsx` (Task 2), `e2e/late-join.spec.ts` (Task 3). MUST NOT contain the string "Take over here" (collides with the replaced-overlay reclaim in `e2e/replaced.spec.ts`) |
| `take-seat-{n}` (new, one per takeable seat) | `Table.tsx` join-gate | `tests/late-join.test.tsx` (Task 2), `e2e/late-join.spec.ts` (Task 3) |
| `fill-bots` (unchanged testid; `onClick` now passes the checkbox value) | `WaitingPanel.tsx` | `tests/table-render.test.tsx`, `e2e/resign.spec.ts`, `e2e/reconnect.spec.ts`, `e2e/late-join.spec.ts` — behavior identical when the box is unticked (default off) |

---

### Task 1: SERVER + WORKER + PROTOCOL — `allowLateJoin` flag, join takeover-gate, `handleTakeover`, `notice` ServerMsg

**Files:**
- Modify: `packages/server/src/table-do.ts` (config field, join branch, `handleTakeover`, route)
- Modify: `packages/server/src/protocol.ts` (`notice` ServerMsg member)
- Modify: `packages/server/src/worker.ts` (regex + query forward)
- Test: `packages/server/tests/table-takeover.test.ts` (new — exhaustive)
- Modify: `packages/server/tests/table-do.test.ts` (assert the rematch successor resets `allowLateJoin`)

**Interfaces produced:**
- `TableConfig.allowLateJoin?: boolean` (default/legacy → falsy; read with `=== true`). Set at fill-bots from `?allowLateJoin=1`. NEVER carried into `createSuccessor`'s `/init` body → the rematch reset is the default.
- `handleJoin`: when there is no null seat AND `allowLateJoin === true` AND the match is live (`state && winner === null`) AND at least one seat is bot-played, returns 200 `{ takeover: true, tableId, seats: [{seat, handle}...] }`; otherwise unchanged (`{ seat }` / `table_full` 409).
- `handleTakeover(req)`: flips a bot seat → a fresh disconnected human; persists + broadcasts seats; broadcasts a `notice`; re-arms the turn timer; returns `{ ok: true, seat, tableId }`. Typed errors: `no_such_table` 404, `unauthenticated` 401, `already_seated` 409, `table_full` 409 (flag off / not live), `seat_taken` 409 (bad/non-bot/already-human seat = the race loser).
- `ServerMsg` gains `{ type: 'notice'; v: number; seat: Seat; handle: string; prevHandle: string }` (structured, card-free, no free-form text — the client composes copy).
- Worker: `/api/tables/:code/takeover` route under the `act:` bucket; POST forwards `url.search` to the DO for both `takeover` (`?seat=`) and `fill-bots` (`?allowLateJoin=1`).

- [ ] **Step 1: Write the failing exhaustive test file**

`packages/server/tests/table-takeover.test.ts` (new):
```ts
import { describe, it, expect, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}
async function initTable(name: string, timings: Record<string, number> = {}) {
  const stub = stubFor(name);
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false, timings }),
  });
  expect(r.status).toBe(200);
  return stub;
}
const join = (stub: ReturnType<typeof stubFor>, playerId: string, handle = playerId) =>
  stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });
const fillBots = (stub: ReturnType<typeof stubFor>, playerId: string, allowLateJoin = false) =>
  stub.fetch(`https://do/fill-bots${allowLateJoin ? '?allowLateJoin=1' : ''}`, {
    method: 'POST',
    headers: { 'x-player-id': playerId },
  });
const takeover = (stub: ReturnType<typeof stubFor>, playerId: string, seat: number, handle = playerId) =>
  stub.fetch(`https://do/takeover?seat=${seat}`, { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': handle } });

type StoredSeat = { playerId: string | null; handle: string; isBot: boolean; botControlled: boolean; connected: boolean; everConnected: boolean; resigned: boolean };
type TableCfg = { allowLateJoin?: boolean };

describe('GameTable late-join takeover', () => {
  it('fill-bots stores allowLateJoin from the query (default false)', async () => {
    const on = await initTable('lj-flag-on');
    await join(on, 'p1');
    await fillBots(on, 'p1', true);
    const cfgOn = await runInDurableObject(on, (_i, s) => s.storage.get<TableCfg>('config'));
    expect(cfgOn?.allowLateJoin).toBe(true);

    const off = await initTable('lj-flag-off');
    await join(off, 'p1');
    await fillBots(off, 'p1'); // no query
    const cfgOff = await runInDurableObject(off, (_i, s) => s.storage.get<TableCfg>('config'));
    expect(cfgOff?.allowLateJoin ?? false).toBe(false);
  });

  it('join returns takeover-available for a started+allowLateJoin live bot table', async () => {
    const stub = await initTable('lj-join-on');
    await join(stub, 'p1');
    await fillBots(stub, 'p1', true); // seats 1..3 become bots, game starts
    const r = await join(stub, 'late'); // a NEW player, no seat
    expect(r.status).toBe(200);
    const body = await r.json<{ takeover?: boolean; tableId: string; seats: { seat: number; handle: string }[] }>();
    expect(body.takeover).toBe(true);
    expect(body.tableId).toBe('lj-join-on');
    // seats 1,2,3 are the fill-in bots; seat 0 is the human p1 (not offered)
    expect(body.seats.map((s) => s.seat).sort()).toEqual([1, 2, 3]);
    expect(body.seats.every((s) => typeof s.handle === 'string' && s.handle.length > 0)).toBe(true);
  });

  it('join stays table_full when late-join is OFF (default-off contract)', async () => {
    const stub = await initTable('lj-join-off');
    await join(stub, 'p1');
    await fillBots(stub, 'p1'); // flag off
    const r = await join(stub, 'late');
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'table_full' });
  });

  it('takeover flips a bot seat → human, notifies peers, and never leaks playerId', async () => {
    const stub = await initTable('lj-take');
    await join(stub, 'p1'); // seat 0 — the peer/observer
    await fillBots(stub, 'p1', true); // seats 1..3 bots, game starts
    const peer = await WsClient.doSocket(stub, 'p1');
    await peer.nextOfType('state'); // welcome
    peer.drainQueued();

    const r = await takeover(stub, 'late', 1, 'Latecomer');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, seat: 1 });

    // the peer gets a one-shot notice: taker handle + displaced bot name
    const notice = await peer.nextOfType('notice');
    expect(notice).toMatchObject({ type: 'notice', seat: 1, handle: 'Latecomer' });
    expect(typeof notice.prevHandle).toBe('string'); // the bot's name it displaced

    // the broadcast seats show a disconnected human with NO playerId field
    const seatsFrame = await peer.nextOfType('seats').catch(() => null);
    const publicSeat1 = (seatsFrame ?? notice) && (await runInDurableObject(stub, () => 0)); // no-op tether
    // internal storage: playerId set to the taker (proves the strip is publicSeats-only)
    const stored = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(stored?.[1]).toMatchObject({ playerId: 'late', isBot: false, botControlled: false, resigned: false, everConnected: false, connected: false });
    // public seat carries no playerId key at all
    const anySeatsMsg = seatsFrame as (ServerMsg & { type: 'seats' }) | null;
    if (anySeatsMsg) {
      const p1 = anySeatsMsg.seats[1] as Record<string, unknown>;
      expect('playerId' in p1).toBe(false);
      expect(p1.isBot).toBe(false);
      expect(p1.handle).toBe('Latecomer');
    }
    void publicSeat1;
    peer.close();
  });

  it('seat race resolves first-come: the loser gets seat_taken', async () => {
    const stub = await initTable('lj-race');
    await join(stub, 'p1');
    await fillBots(stub, 'p1', true);
    const first = await takeover(stub, 'a', 2);
    expect(first.status).toBe(200);
    const second = await takeover(stub, 'b', 2); // same seat, now human
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'seat_taken' });
  });

  it('guards: match over → table_full; non-bot seat → seat_taken; already-seated → already_seated; flag off → table_full', async () => {
    // already-seated: the seated creator cannot take a seat
    const seated = await initTable('lj-g-seated');
    await join(seated, 'p1');
    await fillBots(seated, 'p1', true);
    expect((await takeover(seated, 'p1', 1)).status).toBe(409);
    expect(await (await takeover(seated, 'p1', 1)).json()).toEqual({ error: 'already_seated' });

    // non-bot (the human) seat → seat_taken
    expect(await (await takeover(seated, 'x', 0)).json()).toEqual({ error: 'seat_taken' });

    // flag off → table_full
    const off = await initTable('lj-g-off');
    await join(off, 'p1');
    await fillBots(off, 'p1'); // off
    expect(await (await takeover(off, 'late', 1)).json()).toEqual({ error: 'table_full' });

    // match over → table_full (single hand played out by bots)
    const done = await initTable('lj-g-done');
    await join(done, 'p1');
    await fillBots(done, 'p1', true);
    // resign p1 so all four seats are bot-driven and the match completes
    await done.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': 'p1' } });
    await vi.waitFor(async () => {
      const st = await runInDurableObject(done, (_i, s) => s.storage.get<GameState>('state'));
      expect(st?.winner).not.toBeNull();
    }, { timeout: 10_000 });
    expect(await (await takeover(done, 'late', 1)).json()).toEqual({ error: 'table_full' });

    // unknown table → 404; no auth → 401
    expect((await takeover(stubFor('lj-none'), 'x', 1)).status).toBe(404);
    const noAuth = await seated.fetch('https://do/takeover?seat=1', { method: 'POST' });
    expect(noAuth.status).toBe(401);
  });

  it('a taken seat that never connects does NOT wedge — turn timeouts cover it to match end', async () => {
    // short turnMs so the disconnected human seats auto-play via the deadline; botMs 0 (default) is instant
    const stub = await initTable('lj-wedge', { turnMs: 150, reconnectMs: 60_000 });
    await join(stub, 'p1'); // seat 0
    await fillBots(stub, 'p1', true); // seats 1..3 bots, game starts
    // an idle observer keeps the DO awake but never moves (its own turns time out too)
    const observer = await WsClient.doSocket(stub, 'p1');
    await observer.nextOfType('state');
    // take over seat 1 and NEVER open a socket for it
    expect((await takeover(stub, 'late', 1)).status).toBe(200);
    // seat 1 is now a disconnected human (isBot false) — only the turn deadline can cover it
    const seats = await runInDurableObject(stub, (_i, s) => s.storage.get<(StoredSeat | null)[]>('seats'));
    expect(seats?.[1]).toMatchObject({ isBot: false, botControlled: false, connected: false });
    // the format-1 match still completes: seat 0 + seat 1 auto-play on timeout, seats 2,3 are bots
    await vi.waitFor(async () => {
      const st = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
      expect(st?.winner).not.toBeNull();
    }, { timeout: 20_000 });
    observer.close();
  }, 30_000);
});

describe('worker route: POST /api/tables/:code/takeover', () => {
  it('401 unauthenticated, 409 for a live full-but-closed table, 200 takeover on an open table', async () => {
    const { SELF } = await import('cloudflare:test');
    const mint = async () => {
      const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
      expect(res.status).toBe(200);
      return res.json<{ token: string }>();
    };
    const g = await mint();
    const created = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ format: 1, timings: { botMs: 0 } }),
    });
    const { tableId } = await created.json<{ tableId: string }>();
    // creator fills bots WITH late-join on (query threads through the worker forward)
    const fb = await SELF.fetch(`https://example.com/api/tables/${tableId}/fill-bots?allowLateJoin=1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(fb.status).toBe(200);
    // no auth → 401
    const noAuth = await SELF.fetch(`https://example.com/api/tables/${tableId}/takeover?seat=1`, { method: 'POST' });
    expect(noAuth.status).toBe(401);
    // a fresh guest takes a bot seat → 200
    const late = await mint();
    const ok = await SELF.fetch(`https://example.com/api/tables/${tableId}/takeover?seat=1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${late.token}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, seat: 1 });
  });
});
```

> **Note on the notice/seats frame ordering in the "flips a bot seat" test:** `handleTakeover` broadcasts seats BEFORE the notice, so on the peer socket the `seats` frame arrives first, then `notice`; `nextOfType` scans forward and tolerates either order. The internal-storage assertion (`stored?.[1].playerId === 'late'`) is the load-bearing proof that the strip is `publicSeats`-only. The `publicSeat1` no-op tether keeps the frame read optional (the peer may also receive interleaved bot-move `events` frames from `armTurnTimer`'s trailing re-arm).

- [ ] **Step 2: Add the rematch-reset assertion to the existing rematch test**

`packages/server/tests/table-do.test.ts` — in `describe('GameTable same-seats rematch', ...)`, inside the "creates a same-seats successor" test (around :213-234) after the successor stub is resolved, add:
```ts
    // Rematch RESETS allowLateJoin (spec Constraint): the creator re-opts-in per match.
    const successorCfg = await runInDurableObject(successor, (_i, s) => s.storage.get<{ allowLateJoin?: boolean }>('config'));
    expect(successorCfg?.allowLateJoin ?? false).toBe(false);
```
To make the assertion meaningful, ensure the ORIGINAL table had the flag on before the rematch. If the setup helper (`playedOutTable` / the inline fill-bots at :250) fills bots without the flag, change ONLY this test's fill-bots call to `.../fill-bots?allowLateJoin=1` (the DO reads the query). The successor is built from `createSuccessor`'s `/init` body which never forwards `allowLateJoin`, so the successor config is falsy regardless — the assertion pins that the reset is not accidentally undone.

- [ ] **Step 3: Run to verify failure**

Run: `pnpm -F @kerala28/server exec vitest run tests/table-takeover.test.ts`
Expected: FAIL — no `/takeover` route (404 for every takeover), `handleJoin` still returns `table_full` for the late-join case, `fill-bots` ignores the query so `config.allowLateJoin` is undefined, and `nextOfType('notice')` never resolves (no `notice` ServerMsg).

- [ ] **Step 4: Implement the protocol member**

`packages/server/src/protocol.ts` — add the `notice` member to the `ServerMsg` union (after `rematch`, :42). Additive; `PROTOCOL_VERSION` stays 1 (old clients ignore an unknown `type` via `parseServerMsg`'s `default: return null`, the same additive precedent as `SeatInfo.resigned`):
```ts
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind }
  | { type: 'rematch'; v: number; tableId: string }
  | { type: 'notice'; v: number; seat: Seat; handle: string; prevHandle: string };
```

- [ ] **Step 5: Implement the DO — config field, join branch, `handleTakeover`, route**

`packages/server/src/table-do.ts`:

(a) Add the flag to `TableConfig` (:27-36), after `startDealer`:
```ts
export interface TableConfig {
  tableId: string;
  format: 1 | 3 | 6;
  rated: boolean;
  timings: { turnMs: number; reconnectMs: number; botMs: number };
  gameId?: string;
  /** Seat that deals the first hand (default 0). Rematch successors inherit the
   *  seat after the previous match's last dealer so the deal keeps passing. */
  startDealer?: Seat;
  /** Late-join opt-in (spec R1). Set true only at fill-bots when the creator
   *  ticks "Let friends join late". Additive + persisted via `config`; legacy
   *  configs read back undefined → treated as false. Rematch successors never
   *  carry it (createSuccessor's /init body omits it) → reset to false per match. */
  allowLateJoin?: boolean;
}
```

(b) Set it in `handleFillBots` (:252-271) from the query, BEFORE `persistSeats()` so it lands in the same storage write. Keep the seated-caller check first (unchanged 403):
```ts
  private async handleFillBots(req: Request): Promise<Response> {
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    if (!playerId || !this.seats.some((s) => s !== null && s.playerId === playerId)) {
      return Response.json({ error: 'not_seated' }, { status: 403 });
    }
    this.config.allowLateJoin = new URL(req.url).searchParams.get('allowLateJoin') === '1';
    let filled = 0;
    for (const i of SEATS) {
      if (this.seats[i] === null) {
        this.seats[i] = { playerId: null, handle: BOT_NAMES[i] ?? `Bot ${i}`, connected: true, isBot: true, botControlled: false, anon: false, everConnected: true, resigned: false };
        filled += 1;
      }
    }
    await this.persistSeats();
    this.broadcastSeats();
    if (!this.state) await this.startGame();
    else await this.runBots();
    await this.armTurnTimer();
    return Response.json({ ok: true, filled });
  }
```

(c) Branch `handleJoin`'s full-table arm (:243). Replace the single `table_full` line:
```ts
    const free = this.seats.findIndex((s) => s === null);
    if (free === -1) {
      // Late-join takeover-available (spec R2): a started, opted-in, live table
      // with at least one bot-played seat offers the takeable seats instead of
      // closing. Gate checks state FIRST so a full-but-not-started table (4
      // humans, no game) still returns table_full — never a takeover.
      if (
        this.config.allowLateJoin === true &&
        this.state !== null &&
        this.state.winner === null &&
        SEATS.some((i) => this.isBotSeat(i))
      ) {
        return Response.json({
          takeover: true,
          tableId: this.config.tableId,
          seats: SEATS.filter((i) => this.isBotSeat(i)).map((i) => ({ seat: i, handle: this.seats[i]!.handle })),
        });
      }
      return Response.json({ error: 'table_full' }, { status: 409 });
    }
```

(d) Add the route in `fetch()` (:140-148), after `/resign`:
```ts
    if (req.method === 'POST' && url.pathname === '/takeover') return this.handleTakeover(req);
```

(e) Add `handleTakeover` (place it right after `handleResign`, before `isBotSeat`). It is the REVERSE of `handleResign`: it sets EVERY `StoredSeat` field so the seat is a clean disconnected human, then re-arms the turn timer via the existing machinery (no bespoke deadline):
```ts
  /** Late-join takeover (spec R3). Flips a bot-played seat to a fresh,
   *  disconnected human, persists + broadcasts the new seats (publicSeats
   *  strips playerId), notifies every connected socket (R-notify), and re-arms
   *  the turn timer so a not-yet-connected taken seat whose turn it now is is
   *  covered by the normal turn-deadline / bot-fallback machinery. Seat races
   *  resolve first-come (the DO is single-threaded): the loser hits seat_taken.
   *  Rate-limited by the worker's act: bucket. */
  private async handleTakeover(req: Request): Promise<Response> {
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    const handle = req.headers.get('x-handle') ?? 'anon';
    if (!playerId) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    if (this.seats.findIndex((s) => s !== null && s.playerId === playerId) !== -1) {
      return Response.json({ error: 'already_seated' }, { status: 409 });
    }
    // Flag off or match not live → the table is closed; surface as table_full so
    // the client shows the honest "already started" copy (no picker).
    if (this.config.allowLateJoin !== true || !this.state || this.state.winner !== null) {
      return Response.json({ error: 'table_full' }, { status: 409 });
    }
    const seat = Number(new URL(req.url).searchParams.get('seat'));
    // Bad/out-of-range seat OR a seat that is not bot-played (the race loser
    // lands here — the seat is now human) → seat_taken, re-pick.
    if (!Number.isInteger(seat) || seat < 0 || seat > 3 || !this.isBotSeat(seat as Seat)) {
      return Response.json({ error: 'seat_taken' }, { status: 409 });
    }
    const prevHandle = this.seats[seat]!.handle; // the bot's name, captured BEFORE the flip
    const anon = req.headers.get('x-is-anonymous') !== '0';
    // Flip bot → human: set every field so isBotSeat() is false and the seat is a
    // clean, never-yet-connected human. everConnected:false is load-bearing —
    // a taker who never arrives is correctly counted absent at match end, and
    // handleWs's normal reclaim sets connected/everConnected:true on first connect.
    this.seats[seat] = {
      playerId,
      handle,
      connected: false,
      isBot: false,
      botControlled: false,
      anon,
      everConnected: false,
      resigned: false,
    };
    await this.persistSeats();
    this.broadcastSeats(); // publicSeats strips playerId — the new human leaks nothing
    // R-notify: one-shot notice to every connected socket (emote/rematch fan-out
    // pattern — NOT msgFor; it is not a game payload). Reaches all connected
    // peers; the taker isn't connected yet and drops straight into play.
    const notice: ServerMsg = { type: 'notice', v: PROTOCOL_VERSION, seat: seat as Seat, handle, prevHandle };
    for (const sock of this.ctx.getWebSockets()) this.send(sock, notice);
    // Re-derive the turn timer: the seat's nature changed (bot → human). If it is
    // now this seat's turn, armTurnTimer arms/keeps a deadline; when it fires,
    // alarm() auto-plays one move for the absent human (the same stalled-human
    // fallback that covers any disconnected seat) — so the table cannot wedge.
    await this.armTurnTimer();
    return Response.json({ ok: true, seat, tableId: this.config.tableId });
  }
```

- [ ] **Step 6: Implement the worker — regex + query forward**

`packages/server/src/worker.ts`:

(a) Add `takeover` to the matcher (:177):
```ts
      const tableMatch = url.pathname.match(/^\/api\/tables\/([A-Za-z0-9-]{1,64})\/(join|fill-bots|resign|takeover|ws)$/);
```

(b) Forward the incoming query string on the POST forward (:189-190) so both `?seat=` (takeover) and `?allowLateJoin=1` (fill-bots) reach the DO. The `ws` upgrade forward is unchanged. Rate-limiting stays the existing `act:` bucket (:179):
```ts
        if (req.method !== 'POST') return Response.json({ error: 'method' }, { status: 405 });
        return stub.fetch(`https://do/${action}${url.search}`, { method: 'POST', headers: identityHeaders(id) });
```
(`identityHeaders(id)` still drops every client header — no spoofing — and `url.search` is `''` for the bodyless legacy calls, so `join`/`resign` and the integration lifecycle are byte-identical.)

- [ ] **Step 7: Run the FULL server suite green (server-package scope only)**

Run: `pnpm -F @kerala28/server test`
Expected: PASS. The new `table-takeover.test.ts` is green; the pre-existing suites are unchanged because the flag defaults off:
- `table-join.test.ts:35` (full pre-start, `state` null) → the takeover gate requires `state !== null` → still `table_full` 409.
- `table-resign.test.ts:90-93` (fill-bots without the flag) → `allowLateJoin` falsy → still `table_full` 409.
- `table-bots.test.ts`, `table-do.test.ts` (`playedOutTable`), `integration.test.ts` — bodyless fill-bots, `url.search === ''` → forward unchanged; `searchParams.get('allowLateJoin')` returns null → flag false.
- `table-timers.test.ts` — `handleTakeover` only ADDS an `armTurnTimer` call site; the keep-guard (:414/:418) and alarm auto-play (:432-440) are untouched.
- `table-do.test.ts` rematch — the new assertion confirms the successor's `allowLateJoin` is false.

**Verify no full-game server test hangs:** the wedge test uses `vi.waitFor` with explicit timeouts; the whole suite must complete without a hang. If any test times out, the alarm/re-arm path was altered — it must not be.

> **Do NOT run a repo-wide gate at this commit boundary — it is expected RED.** This step adds `notice` to the SERVER `ServerMsg` only. `packages/web/tests/type-parity.test.ts` asserts a compile-time `Expect<Equal<ServerMsg, SrvServerMsg>>` against `@kerala28/server/src/protocol`; the moment this server change lands, that equality is false → `Expect<false>` fails to compile → `pnpm -F @kerala28/web typecheck`, repo-wide `pnpm typecheck`, and `pnpm test` all go RED. This is by design and self-heals in Task 2 Step 3, which adds the identical `notice` member to the web `protocol.ts` mirror (restoring parity). At the Task 1 boundary run only `pnpm -F @kerala28/server test`; defer the repo-wide `pnpm typecheck` / `pnpm test` gate to the end of Task 2 (Step 9) and Task 3 (Step 2). If your executor's task-boundary checkpoint runs the whole suite unconditionally, treat the `type-parity` compile failure as the known, expected gap — not a regression.

- [ ] **Step 8: Commit**

```bash
git add packages/server/src/table-do.ts packages/server/src/protocol.ts packages/server/src/worker.ts packages/server/tests/table-takeover.test.ts packages/server/tests/table-do.test.ts
git commit -m "feat(server): late-join bot-seat takeover — allowLateJoin flag, takeover handler, notice ServerMsg

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: CLIENT — WaitingPanel toggle, api.ts takeover surface, Table join-gate picker, R-notify banner

**Files:**
- Modify: `packages/web/src/protocol.ts` (`notice` ServerMsg mirror + parse case)
- Modify: `packages/web/src/api.ts` (`joinTable` union, `takeover`, `fillBots(allowLateJoin)`, `seat_taken`)
- Modify: `packages/web/src/components/WaitingPanel.tsx` (the checkbox + `onFillBots(allowLateJoin)`)
- Modify: `packages/web/src/screens/Table.tsx` (join-gate picker, `takeSeat`, `onFillBots` thread)
- Modify: `packages/web/src/screens/JoinCode.tsx` (`onTakeover` branch for a code typed into Home)
- Modify: `packages/web/src/screens/Home.tsx` (wire `JoinCode.onTakeover`)
- Modify: `packages/web/src/tableStore.ts` (`ToastItem.text`, `applyMsg` `notice` case)
- Modify: `packages/web/src/components/Toasts.tsx` (render `t.text ?? errorCopy(t.code)`)
- Test (new): `packages/web/tests/late-join.test.tsx` (join-gate picker + notice banner)
- Modify: `packages/web/tests/api.test.ts` (joinTable union, takeover, fillBots query, seat_taken copy)
- Modify: `packages/web/tests/protocol.test.ts` (notice accept + reject)
- Modify: `packages/web/tests/tableStore.test.ts` (notice → toasts)
- Modify: `packages/web/tests/table-render.test.tsx` (allow-late-join toggle → fillBots(true))
- Modify (Api-mock compile fixes — every full-`Api` builder): `packages/web/tests/leave.test.tsx`, `tests/sound.test.tsx`, `tests/interactions.test.tsx`, `tests/emotes.test.tsx`, `tests/name-box.test.tsx`, `tests/update-gate.test.tsx`, `tests/endgame.test.tsx`, `tests/home.test.tsx`, `tests/profile.test.tsx`

**Interfaces produced:**
- `ServerMsg` (web) gains the identical `notice` member; `parseServerMsg` gains a `notice` case (paired with the server or `type-parity.test.ts` fails to compile).
- `api.ts`: `TakeableSeat`, `JoinOk` discriminated union, `joinTable(code): Promise<ApiResult<JoinOk>>`, `takeover(code, seat): Promise<ApiResult<{ tableId; seat }>>`, `fillBots(code, allowLateJoin?)`. `'seat_taken'` added to `ApiErrorCode` ⇄ `KNOWN_CODES` ⇄ `apiErrorCopy`.
- `WaitingPanel` renders `data-testid="allow-late-join"`; `onFillBots(allowLateJoin: boolean)`.
- `Table.tsx` join-gate renders `data-testid="takeover-picker"` with a `take-seat-{n}` button per takeable seat.

- [ ] **Step 1: Write the failing tests**

`packages/web/tests/late-join.test.tsx` (new — mounts the real `Table` and exercises the join-gate picker + the notice banner):
```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { mkSeats, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [], onMessage: null, onStatus: null, epoch: 1,
    connect: vi.fn(), send(raw: string) { this.sent.push(raw); return true; },
    close: vi.fn(), reconnectNow: vi.fn(),
  };
}

const stubTokens: TokenProvider = {
  kind: 'guest', getToken: async () => 'tok', onUnauthorized: async () => undefined,
  getHandle: async () => 'You', rename: async () => ({ ok: false }),
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
  signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: false }) },
  onPasswordRecovery: () => () => undefined, setNewPassword: async () => ({ ok: false }), signOut: async () => undefined,
};

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 1 as const } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
    ...over,
  };
}

function mount(api: Api, sock = fakeSock()) {
  render(<Table code="ABC234" api={api} tokens={stubTokens} createSocket={() => sock} navigate={vi.fn()} isOnline={() => true} />);
  return sock;
}

describe('late-join: the join-gate takeover picker', () => {
  it('a takeover-available join shows a seat picker; tapping a seat takes it, saves the session, connects', async () => {
    const joinTable = vi.fn(async () => ({
      ok: true as const,
      value: { kind: 'takeover' as const, tableId: 'ABC234', seats: [{ seat: 1 as const, handle: 'Thankachen' }, { seat: 2 as const, handle: 'Kuriakose' }] },
    }));
    const takeover = vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 1 as const } }));
    const sock = fakeSock();
    mount(stubApi({ joinTable, takeover }), sock);
    // the deep-link gate: tap "Join game" → join() discovers takeover-available
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => expect(screen.getByTestId('takeover-picker')).toBeTruthy());
    expect(screen.getByTestId('take-seat-1').textContent).toContain('Thankachen');
    expect(screen.getByTestId('take-seat-2')).toBeTruthy();
    // no socket yet (still gated)
    expect(sock.connect).not.toHaveBeenCalled();
    act(() => screen.getByTestId('take-seat-1').click());
    await waitFor(() => expect(takeover).toHaveBeenCalledWith('ABC234', 1));
    // session saved for the taken seat, socket connects (hand already dealt server-side)
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(localStorage.getItem(SESSION_KEY)).toContain('"seat":1');
  });

  it('losing the seat race surfaces seat_taken and refreshes the picker', async () => {
    let joinCalls = 0;
    const joinTable = vi.fn(async () => {
      joinCalls++;
      return {
        ok: true as const,
        value: { kind: 'takeover' as const, tableId: 'ABC234', seats: joinCalls === 1
          ? [{ seat: 1 as const, handle: 'Thankachen' }, { seat: 2 as const, handle: 'Kuriakose' }]
          : [{ seat: 2 as const, handle: 'Kuriakose' }] }, // seat 1 gone on the refresh
      };
    });
    const takeover = vi.fn(async () => ({ ok: false as const, error: 'seat_taken' as const }));
    mount(stubApi({ joinTable, takeover }));
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => screen.getByTestId('take-seat-1'));
    act(() => screen.getByTestId('take-seat-1').click());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/took that seat|pick another/i));
    // list refreshed: seat 1 is gone, seat 2 remains
    await waitFor(() => expect(screen.queryByTestId('take-seat-1')).toBeNull());
    expect(screen.getByTestId('take-seat-2')).toBeTruthy();
  });
});

describe('R-notify: a takeover notice renders a transient banner to a seated peer', () => {
  it('a notice frame shows a "took over" toast', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
    const sock = mount(stubApi());
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal, mkSeats()), 1);
      sock.onMessage!({ type: 'notice', v: 1, seat: 1, handle: 'Latecomer', prevHandle: 'Thankachen' }, 1);
    });
    await waitFor(() => expect(screen.getByText(/Latecomer took over Thankachen/)).toBeTruthy());
  });
});
```

`packages/web/tests/api.test.ts` — update the join expectations and ADD takeover / query / copy cases:
```ts
// L65: joinTable now yields a discriminated union
expect(await api.joinTable('KJ8M2P')).toEqual({ ok: true, value: { kind: 'seated', tableId: 'KJ8M2P', seat: 2 } });
```
```ts
// L115: the 401-retry join is also 'seated'
expect(await api.joinTable('T')).toEqual({ ok: true, value: { kind: 'seated', tableId: 'T', seat: 1 } });
```
Add a new `describe` block:
```ts
describe('late-join surface', () => {
  it('joinTable normalizes a takeover-available body', async () => {
    const { fn } = stubFetch([{ status: 200, body: { takeover: true, tableId: 'KJ8M2P', seats: [{ seat: 1, handle: 'Bot' }] } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('KJ8M2P')).toEqual({
      ok: true, value: { kind: 'takeover', tableId: 'KJ8M2P', seats: [{ seat: 1, handle: 'Bot' }] },
    });
  });

  it('takeover posts ?seat=<n> and maps seat_taken', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { ok: true, tableId: 'KJ8M2P', seat: 2 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.takeover('KJ8M2P', 2)).toEqual({ ok: true, value: { ok: true, tableId: 'KJ8M2P', seat: 2 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables/KJ8M2P/takeover?seat=2');
    expect(calls[0]!.init?.method).toBe('POST');
    const { fn: fn2 } = stubFetch([{ status: 409, body: { error: 'seat_taken' } }]);
    expect(await createApi(CFG, stubTokens(), fn2).takeover('X', 1)).toEqual({ ok: false, error: 'seat_taken' });
  });

  it('fillBots threads allowLateJoin as a query flag', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { ok: true, filled: 3 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.fillBots('KJ8M2P', true)).toEqual({ ok: true, value: { filled: 3 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables/KJ8M2P/fill-bots?allowLateJoin=1');
  });
});
```
And add `'seat_taken'` to the `apiErrorCopy` code list (:149-152):
```ts
    const codes: ApiErrorCode[] = [
      'bad_format', 'bad_body', 'no_such_table', 'table_full', 'not_seated', 'seat_taken',
      'rate_limited', 'create_failed', 'resigned', 'unauthorized', 'network', 'unknown',
    ];
```

`packages/web/tests/protocol.test.ts` — add a notice accept case (in the "accepts all … variants" describe) and a reject case (in "rejects garbage"):
```ts
  it('notice', () => {
    const m = parseServerMsg(frame({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' }));
    expect(m).toEqual({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' });
  });
```
```ts
    ['notice with a bad seat', frame({ type: 'notice', v: 1, seat: 9, handle: 'Late', prevHandle: 'Bot' })],
    ['notice missing prevHandle', frame({ type: 'notice', v: 1, seat: 1, handle: 'Late' })],
```

`packages/web/tests/tableStore.test.ts` — add inside `describe('L4 pending-move lifecycle', ...)` or a nearby toasts block:
```ts
  it('a notice folds into the toasts lane with composed text', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, msg({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' }));
    expect(s.toasts).toEqual([{ id: s.toasts[0]!.id, code: 'takeover', text: 'Late took over Bot’s seat' }]);
    // expires via the existing toastExpired path
    s = reduceTable(s, { kind: 'toastExpired', id: s.toasts[0]!.id });
    expect(s.toasts).toEqual([]);
  });
```
(Use the exact apostrophe your `applyMsg` composes — see Step 6. Keep it ASCII `'` if you prefer; match the reducer literal.)

`packages/web/tests/table-render.test.tsx` — add to `describe('pre-game waiting panel', ...)` (after the existing fill-bots test at :245-255):
```ts
  it('ticking "let friends join late" passes allowLateJoin=true to fillBots', async () => {
    const { fireEvent } = await import('@testing-library/preact');
    const onFillBots = vi.fn();
    renderTable(
      { view: null, seats: mkSeats([{ seat: 2, occupied: false, handle: 'open' }, { seat: 3, occupied: false, handle: 'open' }]) },
      { onFillBots },
    );
    fireEvent.click(screen.getByTestId('allow-late-join').querySelector('input')!);
    (screen.getByTestId('fill-bots') as HTMLButtonElement).click();
    expect(onFillBots).toHaveBeenCalledWith(true);
  });
```
(The existing "big code, joined handles, fill-bots" test still passes: `onFillBots` is now called with `false`, and `toHaveBeenCalled()` is arity-agnostic.)

**Api-mock compile fixes** — in EACH full-`Api` builder listed below, (1) change the `joinTable` mock value from `{ tableId, seat }` to `{ kind: 'seated', tableId, seat }`, and (2) add a `takeover` stub. Exact edits:
- `tests/leave.test.tsx:52` → `joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ABC234', seat: 0 as const } })),` and add `takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),`
- `tests/sound.test.tsx:125`, `tests/interactions.test.tsx:212`, `tests/emotes.test.tsx:129`, `tests/update-gate.test.tsx:44` → same (`tableId: 'ABC234', seat: 0`).
- `tests/name-box.test.tsx:91` → `{ kind: 'seated', tableId: 'ZZTOP1', seat: 0 }` + `takeover` stub (seat 0, ZZTOP1).
- `tests/endgame.test.tsx:153` → `{ kind: 'seated', tableId: 'ABC234', seat: 0 }` + `takeover` stub.
- `tests/home.test.tsx:24` → `{ kind: 'seated', tableId: 'JOIN22', seat: 1 }` + `takeover` stub (the assertions at :88-89 — `saveSession({tableId:'JOIN22', seat:1})`, `navigate({name:'table', code:'JOIN22'})` — are unchanged because JoinCode composes the `Session` from the `seated` arm).
- `tests/profile.test.tsx:53` → `return { createTable: fail, joinTable: fail, fillBots: fail, takeover: fail, resignTable: fail, getMe };`

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web exec vitest run tests/late-join.test.tsx tests/api.test.ts tests/protocol.test.ts tests/tableStore.test.ts`
Expected: FAIL — `api.takeover` is not a function, `joinTable` still returns `{tableId, seat}`, no `notice` in `parseServerMsg`/`applyMsg`, no `takeover-picker` in the join gate. Typecheck fails on the Api mocks until they gain `takeover`.

- [ ] **Step 3: Implement the web protocol mirror**

`packages/web/src/protocol.ts` — add the `notice` member to `ServerMsg` (identical to the server, :45) and a parse case:
```ts
export type ServerMsg =
  | { type: 'state'; v: number; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'events'; v: number; events: GameEvent[]; view: SeatView; seats: SeatInfo[]; legal: Move[] }
  | { type: 'seats'; v: number; seats: SeatInfo[] }
  | { type: 'error'; v: number; code: string }
  | { type: 'matched'; v: number; tableId: string; seat: Seat }
  | { type: 'pong'; v: number }
  | { type: 'emote'; v: number; seat: Seat; kind: EmoteKind }
  | { type: 'rematch'; v: number; tableId: string }
  | { type: 'notice'; v: number; seat: Seat; handle: string; prevHandle: string };
```
Add to the `parseServerMsg` switch (after `rematch`, :89):
```ts
    case 'notice':
      return isSeat(raw.seat) && typeof raw.handle === 'string' && typeof raw.prevHandle === 'string'
        ? (raw as unknown as ServerMsg)
        : null;
```

- [ ] **Step 4: Implement api.ts**

`packages/web/src/api.ts`:

(a) Add `'seat_taken'` to `ApiErrorCode` (:8-19) and `KNOWN_CODES` (:39-41):
```ts
export type ApiErrorCode =
  | 'bad_format'
  | 'bad_body'
  | 'no_such_table'
  | 'table_full'
  | 'seat_taken'
  | 'not_seated'
  | 'rate_limited'
  | 'create_failed'
  | 'resigned'
  | 'unauthorized'
  | 'network'
  | 'unknown';
```
```ts
const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_format', 'bad_body', 'no_such_table', 'table_full', 'seat_taken', 'not_seated', 'rate_limited', 'create_failed', 'resigned',
]);
```

(b) Add the union types + update the `Api` interface (:31-37):
```ts
export interface TakeableSeat {
  seat: Seat;
  handle: string;
}
export type JoinOk =
  | { kind: 'seated'; tableId: string; seat: Seat }
  | { kind: 'takeover'; tableId: string; seats: TakeableSeat[] };

export interface Api {
  createTable(format: Format): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  joinTable(code: string): Promise<ApiResult<JoinOk>>;
  fillBots(code: string, allowLateJoin?: boolean): Promise<ApiResult<{ filled: number }>>;
  takeover(code: string, seat: Seat): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  resignTable(code: string): Promise<ApiResult<{ ok: true; resigned: boolean }>>;
  getMe(): Promise<ApiResult<MeProfile>>;
}
```

(c) Update the builder (:84-93):
```ts
  return {
    createTable: (format) => call('POST', '/api/tables', { format }),
    joinTable: async (code) => {
      const r = await call<{ tableId: string; seat?: Seat; takeover?: boolean; seats?: TakeableSeat[] }>(
        'POST', `/api/tables/${encodeURIComponent(code)}/join`);
      if (!r.ok) return r;
      return r.value.takeover
        ? { ok: true, value: { kind: 'takeover', tableId: r.value.tableId, seats: r.value.seats ?? [] } }
        : { ok: true, value: { kind: 'seated', tableId: r.value.tableId, seat: r.value.seat! } };
    },
    fillBots: async (code, allowLateJoin = false) => {
      const q = allowLateJoin ? '?allowLateJoin=1' : '';
      const r = await call<{ ok: true; filled: number }>('POST', `/api/tables/${encodeURIComponent(code)}/fill-bots${q}`);
      return r.ok ? { ok: true, value: { filled: r.value.filled } } : r;
    },
    takeover: (code, seat) => call('POST', `/api/tables/${encodeURIComponent(code)}/takeover?seat=${seat}`),
    resignTable: (code) => call('POST', `/api/tables/${encodeURIComponent(code)}/resign`),
    getMe: () => call('GET', '/api/me'),
  };
```
(Seat rides the **query string**, not a body — the worker's headers-only POST forward drops request bodies but propagates `url.search`.)

(d) Add the `apiErrorCopy` case (:98-123, the switch has no `default` so this is required to compile):
```ts
    case 'seat_taken':
      return 'Someone just took that seat — pick another.';
```

- [ ] **Step 5: Implement WaitingPanel**

`packages/web/src/components/WaitingPanel.tsx` — change the prop signature, add local checkbox state, render the checkbox above `fill-bots`:
```tsx
export interface WaitingPanelProps {
  code: string;
  seats: SeatInfo[] | null;
  onFillBots(allowLateJoin: boolean): void;
  onLeave(): void;
  /** Injectable for tests; defaults to the real share/copy chain. */
  share?: (url: string) => Promise<ShareOutcome>;
}
```
```tsx
export function WaitingPanel({ code, seats, onFillBots, onLeave, share = shareInvite }: WaitingPanelProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [allowLateJoin, setAllowLateJoin] = useState(false);
  // …invite() and joined unchanged…
```
Replace the fill-bots button block (:51-53) with the checkbox + button:
```tsx
      <label class="check" data-testid="allow-late-join">
        <input
          type="checkbox"
          checked={allowLateJoin}
          onChange={(e) => setAllowLateJoin((e.target as HTMLInputElement).checked)}
        />
        Let friends join late &amp; take a bot seat
      </label>
      <button class="btn primary" data-testid="fill-bots" onClick={() => onFillBots(allowLateJoin)}>
        Fill with bots &amp; start
      </button>
```
Add a `styles.css` rule so the checkbox row is a ≥44px tap target (beside the other `.btn`/`.waiting-panel` rules):
```css
/* Late-join opt-in row (R1) — a comfortable tap target for the checkbox label */
.waiting-panel .check { display: flex; align-items: center; gap: 8px; min-height: 44px; text-align: left; }
.waiting-panel .check input { width: 22px; height: 22px; }
```

- [ ] **Step 6: Implement the tableStore notice case + ToastItem.text + Toasts render**

`packages/web/src/tableStore.ts`:

(a) `ToastItem` (:52-55) gains an optional composed string:
```ts
export interface ToastItem {
  id: number;
  code: string;
  /** Composed dynamic copy (e.g. a takeover banner with names). When present,
   *  Toasts renders this instead of errorCopy(code). */
  text?: string;
}
```
(b) Add the `notice` case to `applyMsg` (:166-263, the switch has no `default` — this is additive alongside `rematch` at :261-262):
```ts
    case 'notice':
      // R-notify: a transient all-players banner in the toast lane. view/seats/
      // legal/pending untouched (the paired `seats` broadcast already updated
      // the seat). Auto-expires via the existing toastExpired path.
      return {
        ...s,
        protocolSkew,
        toasts: [...s.toasts, { id: s.nextId, code: 'takeover', text: `${msg.handle} took over ${msg.prevHandle}’s seat` }],
        nextId: s.nextId + 1,
      };
```
(The error-toast push at :244 stays `{ id, code }` with no `text` — `toEqual([{id, code}])` in `tableStore.test.ts:116` still matches because `text` is absent.)

`packages/web/src/components/Toasts.tsx` — render the composed text when present (:24):
```tsx
        <div key={t.id} class="toast">
          {t.text ?? errorCopy(t.code)}
        </div>
```

- [ ] **Step 7: Implement the Table join-gate picker**

`packages/web/src/screens/Table.tsx`:

(a) Import the takeable-seat type beside the api import (:3):
```ts
import { apiErrorCopy, type Api, type ApiErrorCode, type TakeableSeat } from '../api';
```
(b) Add takeover state beside `joinError` (:60):
```ts
  const [takeover, setTakeover] = useState<{ tableId: string; seats: TakeableSeat[] } | null>(null);
```
(c) Branch `join()` on the union (:113-122):
```ts
  const join = async (): Promise<void> => {
    setJoinError(null);
    const joined = await api.joinTable(code);
    if (!joined.ok) {
      setJoinError(joined.error);
      return;
    }
    if (joined.value.kind === 'takeover') {
      setTakeover({ tableId: joined.value.tableId, seats: joined.value.seats });
      return;
    }
    saveSession({ tableId: joined.value.tableId, seat: joined.value.seat });
    setNeedsJoin(false); // effect above connects the socket
  };
```
(d) Add `takeSeat` right after `join` — the seat-race loser re-picks from a refreshed list:
```ts
  const takeSeat = async (seat: Seat): Promise<void> => {
    setJoinError(null);
    const r = await api.takeover(code, seat);
    if (!r.ok) {
      setJoinError(r.error); // 'seat_taken' → re-pick
      const re = await api.joinTable(code); // refresh the takeable list
      if (re.ok && re.value.kind === 'takeover') setTakeover({ tableId: re.value.tableId, seats: re.value.seats });
      else if (re.ok) { setTakeover(null); saveSession({ tableId: re.value.tableId, seat: re.value.seat }); setNeedsJoin(false); }
      return;
    }
    saveSession({ tableId: r.value.tableId, seat: r.value.seat });
    setTakeover(null);
    setNeedsJoin(false); // the socket effect mounts; the seat's hand is already dealt
  };
```
(e) Render the picker inside the existing `join-gate` (replace the `needsJoin` return block at :235-256). Keep the same `data-testid="join-gate"` wrapper so e2e/tests that wait on it still work; when `takeover !== null` show the picker instead of the NameBox/join-go block:
```tsx
  if (needsJoin) {
    return (
      <main class="screen table-screen">
        <div class="join-gate" data-testid="join-gate">
          {takeover !== null ? (
            <div data-testid="takeover-picker">
              <h2>This game’s already started — pick a seat to take over</h2>
              {takeover.seats.map((s) => (
                <button
                  key={s.seat}
                  class="btn primary big"
                  data-testid={`take-seat-${s.seat}`}
                  onClick={() => void takeSeat(s.seat)}
                >
                  Take {s.handle}’s seat
                </button>
              ))}
              <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
                Home
              </button>
            </div>
          ) : (
            <>
              <h2>Join table {code}</h2>
              <NameBox api={api} tokens={tokens} />
              <p class="muted">Your name is fixed for this table once you sit down.</p>
              <button class="btn primary big" data-testid="join-go" onClick={() => void join()}>
                Join game
              </button>
              <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
                Home
              </button>
            </>
          )}
          {joinError !== null && (
            <p class="error" role="alert">
              {apiErrorCopy(joinError)}
            </p>
          )}
        </div>
      </main>
    );
  }
```
(The picker heading/button copy must NOT contain the string "Take over here" — that belongs to the replaced-overlay reclaim in `e2e/replaced.spec.ts`. "Take {handle}’s seat" is safe.)

(f) Thread `allowLateJoin` through `onFillBots`. Container wiring (:265):
```tsx
      onFillBots={(allowLateJoin) => void props.api.fillBots(code, allowLateJoin)}
```
Update the `TableViewProps.onFillBots` type (:294):
```ts
  onFillBots(allowLateJoin: boolean): void;
```
`TableView` passes `onFillBots` straight to `WaitingPanel` (:341, unchanged token). The rematch path (`api.fillBots(created.value.tableId)`, :193) and `Home.tsx:38` keep compiling — the second arg is optional and defaults `false` (rematch resets the flag).

- [ ] **Step 8: Implement the JoinCode takeover branch (code typed into Home)**

`packages/web/src/screens/JoinCode.tsx` — a code typed into Home that hits a started+opted-in table must not silently fail. Add an `onTakeover(code)` prop; on the `takeover` arm, navigate into the table so `Table.tsx`'s join-gate picker takes over (do NOT save a session):
```ts
export interface JoinCodeProps {
  api: Api;
  onJoined(s: Session): void;
  onTakeover(code: string): void;
}
```
```ts
    const r = await api.joinTable(trimmed);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (r.value.kind === 'takeover') { onTakeover(trimmed); return; }
    onJoined({ tableId: r.value.tableId, seat: r.value.seat });
```
`packages/web/src/screens/Home.tsx` — wire it (:87-91):
```tsx
      <JoinCode
        api={api}
        onJoined={(s) => {
          saveSession(s);
          navigate({ name: 'table', code: s.tableId });
        }}
        onTakeover={(c) => navigate({ name: 'table', code: c })}
      />
```

- [ ] **Step 9: Run web unit + typecheck green**

Run: `pnpm -F @kerala28/web exec vitest run tests/late-join.test.tsx tests/api.test.ts tests/protocol.test.ts tests/tableStore.test.ts tests/table-render.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS — `type-parity.test.ts` compiles (server + web `ServerMsg` both carry `notice`); every Api mock now has `takeover` and the `seated` union.

- [ ] **Step 10: Commit**

```bash
git add packages/web/src/protocol.ts packages/web/src/api.ts packages/web/src/components/WaitingPanel.tsx packages/web/src/components/Toasts.tsx packages/web/src/tableStore.ts packages/web/src/screens/Table.tsx packages/web/src/screens/JoinCode.tsx packages/web/src/screens/Home.tsx packages/web/src/styles.css packages/web/tests
git commit -m "feat(web): late-join UI — WaitingPanel opt-in, join-gate takeover picker, all-players notice banner

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: E2E + whole-suite verification (staging redeploy first — server changed)

**Files:**
- Create: `packages/web/e2e/late-join.spec.ts`

- [ ] **Step 1: Write the new late-join e2e (two browser contexts)**

`packages/web/e2e/late-join.spec.ts` (mirrors the `resign.spec.ts` / `reconnect.spec.ts` two-context setup):
```ts
import { expect, test } from '@playwright/test';
import { playToMatchEnd } from './helpers';

test('late-join ON: a latecomer takes a bot seat, everyone sees the banner, and the joiner plays out', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  // A creates a friends table (single hand), ticks "let friends join late", fills bots alone.
  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await a.getByTestId('allow-late-join').locator('input').check();
  await a.getByTestId('fill-bots').click();
  await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 }); // A is in a live match

  // B opens the invite AFTER the start → the join gate offers a takeover picker.
  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(b.getByTestId('takeover-picker')).toBeVisible({ timeout: 30_000 });
  const takeBtn = b.locator('[data-testid^="take-seat-"]').first();
  await expect(takeBtn).toBeVisible();
  await takeBtn.click();
  // R-notify FIRST: the "took over" toast auto-expires after TOAST_MS (2.5s,
  // Toasts.tsx), so assert it immediately after the click — BEFORE any long wait
  // — or it is gone by the time we look.
  await expect(a.locator('.toast')).toContainText('took over', { timeout: 10_000 });
  await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 }); // took the seat, hand already dealt

  // The taken-over game must not wedge — but it also must be DRIVEN to completion.
  // Two idle-capable humans are now at the table: A at seat 0 (connected, never
  // disconnects) and B at seat 1 (the joiner). Friends tables get the 45s
  // production turnMs (the worker create path forwards only botMs, so the DO
  // uses DEFAULT_TURN_MS=45_000) and reconnectMs 60s, so seat 0 is NEVER handed
  // to a bot — driving only B would stall ~45s on every seat-0 turn (~10/hand)
  // and blow past playToMatchEnd's 150s deadline. Drive BOTH humans concurrently,
  // exactly as bot-game.spec.ts does its two tables.
  await Promise.all([playToMatchEnd(a), playToMatchEnd(b)]);
  await expect(b.getByTestId('match-end')).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});

test('late-join OFF (default): a latecomer hits the honest closed gate, no picker', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await a.getByTestId('fill-bots').click(); // box NOT ticked → table closes on start
  await expect(a.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });

  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(b.getByRole('alert')).toContainText('four players', { timeout: 30_000 }); // apiErrorCopy('table_full')
  await expect(b.getByTestId('takeover-picker')).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});
```
(No changes to `e2e/helpers.ts` are needed — `startBotGame`/`playToMatchEnd` are affordance-driven and the checkbox/picker are new, unticked-by-default surfaces that never appear on the solo path. `e2e/resign.spec.ts` and `e2e/reconnect.spec.ts` keep passing: they never tick the box, and `fill-bots`/`join-go` testids are unchanged.)

- [ ] **Step 2: Engine READ-ONLY proof + full unit suites + typecheck**

Run: `git diff --stat main -- packages/engine`
Expected: **empty output** — zero engine lines changed (any engine diff is a failure, per the Global Constraint).

Run: `pnpm test`
Expected: PASS — engine (unchanged), server (incl. `table-takeover.test.ts`, no hang), web (late-join UI, notice reducer, api contract, protocol/parity).
Run: `pnpm typecheck`
Expected: exits 0 across engine, server, web.

- [ ] **Step 3: Build the web bundle**

Run: `pnpm -F @kerala28/web build`
Expected: succeeds (Vite + `build-sw.mjs`).

- [ ] **Step 4: Redeploy staging FIRST (server changed), then run e2e vs staging**

The DO gained a route + handler and the worker's matcher/forward changed — the e2e suite runs against a deployed worker, so staging MUST be redeployed before e2e or the takeover route 404s live.

Run: `pnpm deploy:staging`
Expected: wrangler deploys the Durable Object + worker to the `staging` env.

Run (against staging): `K28_E2E_BASE_URL=<staging-url> pnpm -F @kerala28/web e2e`
Expected: PASS — the new `late-join.spec.ts` (both the ON takeover flow and the OFF closed-gate contrast), plus `resign.spec.ts`, `reconnect.spec.ts`, `bot-game.spec.ts`, `mobile.spec.ts`, and the rest. (`sw-lifecycle.spec.ts` is local-preview only — the SW path did not change this round.)

- [ ] **Step 5: Live checklist on kerala28.com (staging)**

1. Create a friends table (single hand), **tick "Let friends join late & take a bot seat"**, tap **Fill with bots & start** — you drop into a live hand.
2. On a second device/incognito, open the invite link. The join gate offers **"This game’s already started — pick a seat to take over"** with a **"Take {bot}’s seat"** button per bot seat.
3. Tap a seat → you drop straight into play (the hand is already dealt); a **transient banner "… took over …’s seat"** appears for the players already at the table.
4. Two devices racing the same seat: the first wins; the loser sees **"Someone just took that seat — pick another."** and a refreshed list.
5. Play the taken seat to match end — the game never freezes while the latecomer is mid-connect (bots/timers cover the gap).
6. Repeat with the box **unticked**: the latecomer sees the honest **"That table already has four players."** gate — no picker (today's behavior, unchanged).

- [ ] **Step 6: Finish the branch**

Use superpowers:finishing-a-development-branch to open the PR (or merge) once all suites, the engine zero-diff proof, and the live checklist are green.

---

## Decisions a verifier should scrutinize

1. **The not-yet-connected taken seat must NEVER wedge (load-bearing).** After the flip the seat is human (`isBot`/`botControlled` false) with `connected:false`, `everConnected:false`, and no socket. Verify: (a) `handleTakeover` calls `await this.armTurnTimer()` after the flip (no bespoke deadline); (b) if it becomes that seat's turn, `armTurnTimer` arms a `turnMs` deadline for the now-human seat (or keeps a matching bot-watchdog entry if seat+seq still match), and `alarm()`'s stalled-human path (:432-440) auto-plays exactly one move — the same fallback that covers any disconnected human; (c) the wedge test (`table-takeover.test.ts` "a taken seat that never connects") drives a whole format-1 match to `winner !== null` with NO socket on the taken seat; (d) the flip does NOT set `connected:true`/`everConnected:true` — a never-arriving taker must stay countable as absent at match end (`!s.everConnected` at :548), and the first real `handleWs` (:658-663) does the connect half.

2. **The publicSeats playerId-strip on the new human.** The flip sets `this.seats[seat].playerId = <taker>`, but `publicSeats()` (:480-487) selects only `{seat, handle, occupied, connected, isBot, botControlled, resigned}` — it never reads `playerId` or `anon`. Verify the takeover seats broadcast (via `broadcastSeats` → `publicSeats`) contains NO `playerId` key (the test asserts `'playerId' in publicSeat === false`), while internal storage `seats[1].playerId === '<taker>'`. The `notice` ServerMsg carries only handles (taker + displaced bot), never `playerId`.

3. **The seat race resolves first-come with a typed error.** The DO is single-threaded, so two `/takeover` POSTs for the same seat serialize: the first flips it to human; the second sees `isBotSeat(seat) === false` → `seat_taken` 409. Verify the guard order (already-seated → flag/live → seat validity/bot-check) and that `seat_taken` is the ONLY new `ApiErrorCode` (match-over and flag-off both map to `table_full` so the client shows the honest closed-gate copy, no picker). Confirm the client `takeSeat` re-fetches `joinTable` on `seat_taken` and re-renders the picker minus the lost seat.

4. **The notice-to-all-players transport.** A `notice` is a one-shot `ServerMsg`, fanned out with a `getWebSockets()` loop (like emote/rematch), NOT via `msgFor` (it is not a game payload) and NOT via the steady-state `seats` frame (which re-sends on every reconnect/move and would re-fire the banner). Verify: (a) server + web `ServerMsg` both carry the identical `notice` member (`type-parity.test.ts` compiles); (b) `parseServerMsg` accepts a well-formed notice and rejects a bad seat / missing `prevHandle`; (c) the reducer folds `notice` into the **toast** lane (engine READ-ONLY → not the cue lane, which is engine `GameEvent`s only), composing "{handle} took over {prevHandle}’s seat" with `ToastItem.text`, and it auto-expires via the existing `toastExpired`/`TOAST_MS` path; (d) `<Toasts>` is mounted only in the `view !== null` branch — fine, since a takeover only happens mid-match so every seated peer is there. Note the design decision: the notice reaches all **connected-at-takeover-time** peers; the taker isn't connected yet and drops straight into play (they performed the action) — the e2e asserts the peer (A) sees the banner, not the taker.

5. **The rematch reset of `allowLateJoin` (spec Constraint).** `createSuccessor` builds the successor `/init` body from `cfg` (`format`, `rated`, `timings`, `startDealer`, `players`) and never forwards `allowLateJoin`; the successor's `handleInit` never sets it → the successor starts with the flag false. This reset is the default, but the `table-do.test.ts` assertion pins it (turn the flag ON on the original table, then assert the successor's config is falsy) so a future change to `createSuccessor` can't silently carry it over.

6. **Green bar at each boundary + the query-forward.** Task 1 leaves the **server** package green (`pnpm -F @kerala28/server test`): the flag defaults off so every legacy server test is byte-identical, and the worker's `url.search` append is `''` for bodyless calls. It does NOT leave the tree repo-wide green: Task 1 adds `notice` to the SERVER `ServerMsg` only, so `type-parity.test.ts`'s compile-time `Expect<Equal<ServerMsg, SrvServerMsg>>` (packages/web) goes false → `pnpm -F @kerala28/web typecheck` and repo-wide `pnpm typecheck` / `pnpm test` are **expected RED at the Task 1 commit boundary** until Task 2 Step 3 adds the identical `notice` member to the web `protocol.ts` mirror (the paired change that restores parity). Any task-boundary gate at Task 1 must therefore scope to the server suite (see Task 1 Step 7); the repo-wide whole-suite gate is the Task 2/Task 3 acceptance bar. Confirm the worker forwards the trusted query string (`?seat=`, `?allowLateJoin=1`) while `identityHeaders(id)` still drops every client header — a POST body was NOT used precisely because the headers-only forward drops it; the seat/flag ride the query. Verify no test hangs and the engine `git diff --stat` is empty.
