# Kerala28 Account & Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three account/session gaps from owner feedback (2026-07-13): a returning player can sign in with email+password, a signed-in player can log out, and a seated player can leave a game — resign a started match (bots finish it, abandonment scoring applies) or vacate a not-yet-started seat.

**Architecture:** The one server addition is a resign primitive: `POST /api/tables/:code/resign` forwarded through the worker's existing table-action route into a new `GameTable.handleResign()`. A started-game resign is seat state, not a game event — it sets the existing `botControlled` flag (so the grace-window-lenient abandonment snapshot at `match_won` and the rematch `humanGone` gate apply verbatim) plus one new persisted `resigned` flag whose ONLY job is making the takeover permanent (`handleWs` refuses reclaim). A pre-start leave vacates the seat back to `null`, which `handleJoin`/`fill-bots` already treat as open. No new `ServerMsg` variant: peers learn via the existing `seats` broadcast, carrying one additive optional `SeatInfo.resigned` field that old clients provably ignore. Sign-in/sign-out are client-only: two new `TokenProvider` seams (`signIn`, `signOut`) implemented with `supabase.auth.signInWithPassword` / `signOut({ scope: 'local' })`, hidden entirely on the guest dev-token build, with `k28.session.v1` cleared on every identity swap.

**Tech Stack:** Cloudflare Workers + Durable Objects (`packages/server`, vitest-pool-workers + fetchMock), Preact + TypeScript + Vite (`packages/web`, vitest jsdom), Playwright e2e vs the DB-less staging worker, `@supabase/supabase-js@2.110.2` (already a dependency, lazy-loaded).

## Global Constraints

- `packages/engine` is READ-ONLY. `packages/server` changes are in scope but additive and minimal: resign never touches game truth (no engine moves — resignation is seat state, not a game event), reuses the existing `botControlled`/abandonment machinery (abandonment sampled synchronously at `match_won` in `maybePersistBoundary`, grace-window-lenient, never re-read live in `finalizeMatch`), and is rate-limited by the existing `act:${playerId}` bucket (30/60s — the resign route lives inside the existing `tableMatch` handling, so the bucket applies with zero new code).
- Additive protocol discipline: `PROTOCOL_VERSION` stays 1. No new `ServerMsg` variant. The one wire change is an optional `SeatInfo.resigned?: boolean` field; old clients provably ignore it — `packages/web/src/protocol.ts` `parseServerMsg`/`isSeatInfoArray` performs positive-only field checks (`seat` + `handle`), never rejects unknown fields (verified against source). Type parity (`packages/web/tests/type-parity.test.ts`) is compile-time-enforced across packages, so the web mirror's `SeatInfo` is updated in the SAME task as the server's.
- The server snapshot stays the only game truth; no client rules engine. Auth flows go through the existing `TokenProvider` seam only. Guest dev-token path: sign-in/sign-out are Supabase-only and their UI is hidden (`signIn.available === false`); resign works on BOTH paths (it is a plain authenticated POST — `identify()` dispatches on token shape).
- Closed dependency set: no new dependencies. Kerala-identity tokens for new UI (existing `.btn`/`.btn ghost`/`.tool-btn`/`.overlay` classes and `--well`/`--kasavu-line` vocabulary; no new visual language).
- Confirm-before-destructive: mid-game resign and sign-out each require an explicit confirm step. Pre-start leave does not (the seat is vacated, rejoinable via the invite code — not destructive).
- Every changed/added `data-testid`'s consumers updated in the same task. New testids: `leave-game`, `leave-confirm`, `leave-confirm-yes`, `signin-form`, `signin-link`, `signout`, `signout-btn`, `signout-confirm`. No existing testid changes or is removed.
- localStorage key decisions documented in `packages/web/README.md` invariants (Task 4). Keys and fates are fixed in Design Decision (e) below.
- Tokens are never logged. Error copy follows the existing `apiErrorCopy` conventions: specific, actionable, never a raw SDK message.
- Root `pnpm test` and `pnpm typecheck` green after every task. Final gate: `pnpm run deploy:staging` FIRST (the server changed), then full e2e (`pnpm -F @kerala28/web e2e`) green, then owner checklist, then production deploy.
- Conventional commits; scope `server` for Task 1, `web` for Tasks 2-4.

---

## Design Decisions (resolved against the actual machinery — read before any task)

**(a) Resign transport: POST route, not a WS ClientMsg.** `POST /api/tables/:code/resign`. Rationale: rematch chose WS because it fires post-match when everyone is idle on an open socket and the action IS a broadcast; resign is the opposite — the initiator's socket may be the thing that is dying ("I have to go" is the primary real-world trigger), the client must get an explicit ack before it dares clear `k28.session.v1` and navigate home (WS sends are fire-and-forget and `socket.ts` silently drops sends when `conn !== 'open'`), and a POST works identically on both auth paths through `identify()` with the existing `act:` rate-limit bucket for free. The worker change is two characters: the `tableMatch` regex `(join|fill-bots|ws)` becomes `(join|fill-bots|resign|ws)` — the generic POST forward (`stub.fetch('https://do/${action}', { headers: identityHeaders(id) })`) already handles it. Safe to retry (no in-DO cooldown needed): a second STARTED-game resign returns `{ ok: true, resigned: true }`; a second PRE-START resign returns 403 `not_seated` (the seat was vacated — a different response, deliberately), which the client's `resignAndHome` already treats as an accepted terminal outcome.

**(b) Pre-start leave semantics: vacate (`seats[seat] = null`).** `handleJoin`'s free-slot search (`findIndex((s) => s === null)`) and `handleFillBots`'s fill loop already treat `null` as genuinely open, and auto-start (`seats.every((s) => s !== null) && !this.state`) is unaffected — so vacating is the smallest change that lets someone else take the seat, which is the honest semantics for a table that has not dealt a card. Pre-start seats are only humans-or-null (fill-bots starts the game in the same call), so no bot edge cases. Mark-and-leave is rejected pre-start: it would burn a seat at a table that never started. Post-start, vacating is WRONG — `finalizeMatch`/`applyRatedUpdates` read `s.playerId` off the seat for records and ratings, so a started-game resign must keep the `StoredSeat` (with `playerId`) and mark it instead.

**(c) Resign on each auth path + the rated-abandonment trace.** Both paths identical: resign is an authenticated POST, `identify()` verifies a Supabase JWT (2 dots) or dev token (1 dot), and the DO sees only trusted `x-player-id`. The abandonment trace (kept exactly true to `table-do.ts`): resign sets `botControlled = true` synchronously → bots play the seat on → when `match_won` lands, `maybePersistBoundary` samples `abandoned[i] = s != null && !s.isBot && (s.botControlled || !s.everConnected)` in the same tick — true for the resigned seat — and threads it by value into `finalizeMatch` → `applyRatedUpdates` → `ratedMatchUpdate`: rated loss for the resigner even if their team won, partner's rating frozen (no write). The snapshot is never re-read live, and unlike a timeout-takeover the resigner cannot reconnect to flip `botControlled` back (the `resigned` guard in `handleWs`), so the snapshot is strictly MORE stable than the existing disconnect case. `recordResult` (W/L records) keeps its existing behavior — actual team outcome, unaffected by abandonment — same as timeout-abandoners today. Rematch: `humanGone` uses the same `botControlled || !everConnected` predicate, so same-seats rematch is refused after a resign with zero extra code.

**(d) Sign-in placement + identity-swap sequence.** Placement: a "Already have an account?" email+password section on Profile (Supabase build, anonymous users only — it sits beside the existing "Save your stats" upgrade form, which remains the explicit keep-my-stats path), plus a "Have an account? Sign in" ghost button under the Name box on Home that navigates to Profile. Swap sequence: `signInWithPassword({ email, password })` ONLY — no signOut-of-anonymous first (on failure the anonymous session must remain intact, and supabase-js replaces the persisted session atomically on success; the old anonymous identity is simply left behind, exactly as required). On success: `clearSession()` (the old identity's saved seat is not this account's), clear the password field, bump a `meVersion` state so Profile's `getMe()` effect re-runs and renders the account's handle/records/ratings from `/api/me` (keyed by the JWT `sub` — works on a new device with zero server changes, verified in `identity-account.md` §4). Open sockets: sign-in is only reachable on Home/Profile, which never hold a game/queue socket (Table and Queue create their sockets inside their own effects and tear them down on unmount), and `socket.ts` fetches a fresh token via `deps.getToken()` before EVERY connect attempt — so no live socket can exist at swap time and every future connection carries the new identity. If the current anonymous identity has played games: no blocking interstitial — the section carries static honest copy ("Games played as {handle} stay with that guest profile"), because the adjacent upgrade form already covers "keep my stats" and sign-in is explicitly the "I already have an account" path. Guest dev-token build: `signIn.available === false`, nothing renders.

**(e) Logout per-key localStorage fate.** `supabase.auth.signOut({ scope: 'local' })` — explicitly local; the SDK default `'global'` would revoke every device. Then: `k28.session.v1` CLEARED (the seat belonged to the signed-out identity); `k28.saveprompt.v1` CLEARED (the next, fresh anonymous identity should be prompted to save its stats again); `k28.sound.v1`, `k28.install.v1`, `k28.calltrump.v1` KEPT (device preferences/education, not identity); `k28.guest.v1` UNTOUCHED (guest-build-only key; the Supabase build never writes it, and the guest build never shows sign-out). The Supabase SDK clears its own persisted session storage. Next action after sign-out: `getToken()` finds no session → `signInAnonymously()` mints a fresh anonymous identity — exactly a first visit. Sign-out renders only for `signIn.available && !me.isAnonymous` (anonymous users have nothing to log out of).

**(f) ServerMsg needs nothing new for resign.** Zero new frame types. The existing `seats` broadcast (and the `seats` array on `state`/`events` frames) already fans out the takeover; the one addition is the optional `SeatInfo.resigned?: boolean` field so peers can render "BOT (left)" instead of the dishonest "BOT (away)" (away implies temporary; a resigner never returns — this also keeps `reconnect.spec.ts`'s vocabulary intact, since timeout takeovers still render "BOT (away)"). Old clients provably ignore the field (positive-only shape checks, verified). The resigning player's own socket is closed server-side with close code `4003 'resigned'` (4000/4001 taken; 4002 is the e2e harness's fake-drop code) — new clients map it to a terminal status; old clients treat it as non-terminal and retry the upgrade, which now 403s and backs off (bounded, and the resigning client has already navigated away — same class of behavior as today's stale-session retries).

---

### Task 1: Server resign primitive (protocol field, DO handler, worker route, tests)

**Files:**
- Modify: `packages/server/src/protocol.ts` (SeatInfo field)
- Modify: `packages/web/src/protocol.ts` (SeatInfo mirror — same task: type parity is compile-time cross-package)
- Modify: `packages/server/src/table-do.ts` (StoredSeat, rehydrate, fetch dispatch, handleResign, handleWs guard, webSocketClose guard, publicSeats)
- Modify: `packages/server/src/worker.ts:177` (route regex)
- Test: `packages/server/tests/table-resign.test.ts` (new)
- Test: `packages/server/tests/rehydrate.test.ts` (extend)
- Test: `packages/server/tests-db/rated-flow.test.ts` (extend — the rated-abandonment assertion)

**Interfaces:**
- Consumes: existing `botControlled`/abandonment/rematch machinery, `identityHeaders`, `rateLimit('act:...')`.
- Produces: `POST /api/tables/:code/resign` → `200 {ok: true, resigned: boolean}` (`resigned: true` = started-game mark; `false` = pre-start vacate or post-match no-op) | `401 unauthenticated` | `403 not_seated` | `404 no_such_table` | `429 rate_limited`. `SeatInfo.resigned?: boolean` on every seats payload. WS close code `4003 'resigned'`. WS upgrade for a resigned seat → `403 {error: 'resigned'}`. Task 2 relies on all of these.

- [ ] **Step 1: Add `resigned` to both protocol SeatInfos (server + web mirror)**

In `packages/server/src/protocol.ts`, extend `SeatInfo`:

```ts
/** Public seat descriptor — never contains playerId or any card data. */
export interface SeatInfo {
  seat: Seat;
  handle: string;
  occupied: boolean;
  connected: boolean;
  isBot: boolean;
  /** Human seat currently driven by the bot (disconnect takeover). */
  botControlled: boolean;
  /** Human seat permanently handed to the bot for this match (explicit
   *  resign — never reversible, unlike a disconnect takeover). Optional and
   *  additive: PROTOCOL_VERSION stays 1 because old clients' shape guards
   *  check known fields positively and ignore unknown ones. */
  resigned?: boolean;
}
```

Apply the identical change (same doc comment) to `SeatInfo` in `packages/web/src/protocol.ts`. `parseClientMsg`, `parseServerMsg`, and `isSeatInfoArray` need NO changes — there is no new message type and the field is optional.

- [ ] **Step 2: Write the failing DO tests**

Create `packages/server/tests/table-resign.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import type { GameState } from '@kerala28/engine';
import type { ServerMsg } from '../src/protocol';
import { WsClient } from './ws-helpers';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

async function initTable(name: string) {
  const stub = stubFor(name);
  const r = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId: name, format: 1, rated: false }),
  });
  expect(r.status).toBe(200);
  return stub;
}

const join = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/join', { method: 'POST', headers: { 'x-player-id': playerId, 'x-handle': playerId } });
const fillBots = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/fill-bots', { method: 'POST', headers: { 'x-player-id': playerId } });
const resign = (stub: ReturnType<typeof stubFor>, playerId: string) =>
  stub.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': playerId } });

describe('GameTable resign', () => {
  it('pre-start leave vacates the seat: a new player can take it', async () => {
    const stub = await initTable('rs-a');
    expect((await join(stub, 'p1')).status).toBe(200); // seat 0
    expect((await join(stub, 'p2')).status).toBe(200); // seat 1
    const r = await resign(stub, 'p1');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, resigned: false }); // vacated, not marked
    const j = await join(stub, 'p3');
    expect(await j.json()).toMatchObject({ seat: 0 }); // the vacated slot is genuinely open
    // p1 is no longer seated at all — a repeat resign honestly 403s
    expect((await resign(stub, 'p1')).status).toBe(403);
  });

  it('unknown table 404s; unseated player 403s', async () => {
    expect((await resign(stubFor('rs-none'), 'p1')).status).toBe(404);
    const stub = await initTable('rs-403');
    await join(stub, 'p1');
    expect((await resign(stub, 'ghost')).status).toBe(403);
    expect(await (await resign(stub, 'ghost')).json()).toEqual({ error: 'not_seated' });
  });

  it('mid-game resign: permanent bot control, playerId retained, bots finish the match, idempotent', async () => {
    const stub = await initTable('rs-b');
    await join(stub, 'p1');
    await fillBots(stub, 'p1'); // starts the game (DO-default botMs 0 — instant bots)
    const ws = await WsClient.doSocket(stub, 'p1');
    const r = await resign(stub, 'p1');
    expect(await r.json()).toEqual({ ok: true, resigned: true });
    const seats = (await runInDurableObject(stub, (_i, s) => s.storage.get('seats'))) as Array<Record<string, unknown>>;
    // playerId retained — finalizeMatch reads it for records/ratings
    expect(seats[0]).toMatchObject({ playerId: 'p1', resigned: true, botControlled: true });
    // a second resign is a no-op success (seat lookup still finds the playerId)
    expect(await (await resign(stub, 'p1')).json()).toEqual({ ok: true, resigned: true });
    // all four seats are now bot-driven: the match plays itself to completion
    await vi.waitFor(async () => {
      const st = (await runInDurableObject(stub, (_i, s) => s.storage.get('state'))) as GameState;
      expect(st.winner).not.toBeNull();
    }, { timeout: 10_000 });
    ws.close();
  });

  it('a resigned seat can never be reclaimed: the websocket upgrade is refused', async () => {
    const stub = await initTable('rs-c');
    await join(stub, 'p1');
    await fillBots(stub, 'p1');
    await resign(stub, 'p1');
    const up = await stub.fetch('https://do/ws', {
      headers: { Upgrade: 'websocket', 'x-player-id': 'p1' },
    });
    expect(up.status).toBe(403);
    expect(await up.json()).toEqual({ error: 'resigned' });
  });

  it('peers see the resigned flag on the seats broadcast, and a resigned human blocks same-seats rematch', async () => {
    const stub = await initTable('rs-d');
    await join(stub, 'p1'); // seat 0 — will resign
    await join(stub, 'p2'); // seat 1 — plays on
    await fillBots(stub, 'p1'); // seats 2,3 bots; game starts
    const c2 = await WsClient.doSocket(stub, 'p2');
    let sawResigned = false;
    let matchDone!: () => void;
    let gotError!: (code: string) => void;
    const done = new Promise<void>((res) => (matchDone = res));
    const errCode = new Promise<string>((res) => (gotError = res));
    c2.on((m: ServerMsg) => {
      if (m.type === 'error') { gotError(m.code); return; }
      if (m.type === 'seats' && m.seats[0]?.resigned === true) sawResigned = true;
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.seats[0]?.resigned === true) sawResigned = true;
      if (m.view.winner !== null) { matchDone(); return; }
      if (m.legal.length > 0) c2.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
    });
    await resign(stub, 'p1'); // bot plays seat 0 immediately — no reconnect window
    c2.send({ type: 'resync' });
    await done;
    expect(sawResigned).toBe(true); // the existing frames carried it — no new ServerMsg needed
    c2.send({ type: 'rematch' });
    expect(await errCode).toBe('rematch_unavailable'); // humanGone: botControlled predicate, unchanged
    c2.close();
  }, 30_000);

  it('post-match resign is a no-op success and never flips the rematch gate', async () => {
    const stub = await initTable('rs-e');
    await join(stub, 'p1');
    await fillBots(stub, 'p1');
    const c1 = await WsClient.doSocket(stub, 'p1');
    let matchDone!: () => void;
    const done = new Promise<void>((res) => (matchDone = res));
    c1.on((m: ServerMsg) => {
      if (m.type !== 'events' && m.type !== 'state') return;
      if (m.view.winner !== null) { matchDone(); return; }
      if (m.legal.length > 0) c1.send({ type: 'move', move: m.legal[Math.floor(Math.random() * m.legal.length)]! });
    });
    c1.send({ type: 'resync' });
    await done;
    const r = await resign(stub, 'p1');
    expect(await r.json()).toEqual({ ok: true, resigned: false });
    const seats = (await runInDurableObject(stub, (_i, s) => s.storage.get('seats'))) as Array<Record<string, unknown>>;
    expect(seats[0]).toMatchObject({ resigned: false, botControlled: false }); // post-match seat state untouched
    c1.close();
  }, 30_000);
});

describe('worker route: POST /api/tables/:code/resign', () => {
  // guest-rename.test.ts pattern: real worker routing via SELF, dev guest tokens.
  it('401 unauthenticated, 403 not seated, 200 for the seated player (pre-start vacate)', async () => {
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
    expect(created.status).toBe(200);
    const { tableId } = await created.json<{ tableId: string }>();
    const noAuth = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, { method: 'POST' });
    expect(noAuth.status).toBe(401);
    const other = await mint();
    const notSeated = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(notSeated.status).toBe(403);
    const ok = await SELF.fetch(`https://example.com/api/tables/${tableId}/resign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, resigned: false }); // creator was alone pre-start: vacated
  });
});
```

Also extend `packages/server/tests/rehydrate.test.ts` with (match the file's existing style for constructing a legacy seat):

```ts
it('legacy seats without `resigned` rehydrate to false — a redeploy never brands a seated human a resigner', () => {
  const legacy = { playerId: 'p', handle: 'H', connected: true, isBot: false, botControlled: false, anon: true, everConnected: true };
  expect(rehydrateSeat(legacy)).toMatchObject({ resigned: false, everConnected: true });
});
```

AND, in this same step, update the file's EXISTING test `'defaults a missing everConnected to true — a legacy human seat is never an abandoner'` (line ~16): its `toEqual({ ...legacySeat, everConnected: true })` assertion fails once `rehydrateSeat` also returns `resigned: false` (vitest `toEqual` does NOT ignore extra defined properties). Change that expected literal to `{ ...legacySeat, everConnected: true, resigned: false }`.

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `pnpm --filter @kerala28/server test -- table-resign rehydrate`
Expected: FAIL — `/resign` returns 404 `not_found` (no dispatch branch), `resigned` fields absent.

- [ ] **Step 4: Implement — StoredSeat + rehydrate**

In `packages/server/src/table-do.ts`, extend `StoredSeat` and the legacy shape:

```ts
interface StoredSeat {
  playerId: string | null; // null for bot-owned seats
  handle: string;
  connected: boolean;
  isBot: boolean;
  botControlled: boolean;
  anon: boolean;
  /** Has this seat's websocket ever connected? ... (existing comment) */
  everConnected: boolean;
  /** Explicit resign (2026-07-13 account-session work): permanent for this
   *  match. Sets botControlled alongside it so the abandonment snapshot and
   *  the rematch humanGone gate apply unchanged; this flag's only job is
   *  making the takeover irreversible — handleWs refuses reclaim. */
  resigned: boolean;
}

/** Persisted-seat shape across deploys: seats may predate `everConnected`
 *  (pre-2026-07-11) and/or `resigned` (pre-2026-07-13). */
type LegacyStoredSeat = Omit<StoredSeat, 'everConnected' | 'resigned'> & {
  everConnected?: boolean;
  resigned?: boolean;
};

export function rehydrateSeat(s: LegacyStoredSeat | null): StoredSeat | null {
  return s === null ? null : { ...s, everConnected: s.everConnected ?? true, resigned: s.resigned ?? false };
}
```

Add `resigned: false` to every `StoredSeat` literal (four sites): both arms of the `handleInit` players map, the `handleJoin` seat assignment, and the `handleFillBots` bot seat. Add the field to `publicSeats()`:

```ts
private publicSeats(): SeatInfo[] {
  return SEATS.map((i) => {
    const s = this.seats[i];
    return s
      ? { seat: i, handle: s.handle, occupied: true, connected: s.connected, isBot: s.isBot, botControlled: s.botControlled, resigned: s.resigned }
      : { seat: i, handle: 'open', occupied: false, connected: false, isBot: false, botControlled: false, resigned: false };
  });
}
```

- [ ] **Step 5: Implement — handleResign + dispatch + guards**

Add the dispatch line in `fetch()` after `/fill-bots`:

```ts
if (req.method === 'POST' && url.pathname === '/resign') return this.handleResign(req);
```

Add the handler (place after `handleFillBots`):

```ts
/** Explicit leave (Design Decision a/b, 2026-07-13). Pre-start: vacate the
 *  seat back to null — handleJoin's free-slot search and fill-bots already
 *  treat null as open, so someone else can sit down. Started: permanent bot
 *  takeover — botControlled feeds the existing abandonment snapshot at
 *  match_won and the rematch humanGone gate unchanged; `resigned` only
 *  blocks handleWs reclaim. Post-match: no-op success (mutating seats after
 *  match_won would corrupt the rematch gate). Idempotent while the seat
 *  still holds this playerId. Rate-limited by the worker's act: bucket. */
private async handleResign(req: Request): Promise<Response> {
  if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
  const playerId = req.headers.get('x-player-id');
  const seat = this.seats.findIndex((s) => s !== null && s.playerId === playerId);
  if (!playerId || seat === -1) return Response.json({ error: 'not_seated' }, { status: 403 });
  const s = this.seats[seat]!;
  if (s.resigned) return Response.json({ ok: true, resigned: true }); // repeat tap / retry
  if (this.state && this.state.winner !== null) {
    return Response.json({ ok: true, resigned: false }); // match over — nothing to resign
  }
  if (!this.state) {
    this.seats[seat] = null; // pre-start: genuinely open again
  } else {
    s.resigned = true;
    s.botControlled = true;
    delete this.timers.reconnect[seat as Seat]; // no window — this seat is never coming back
    await this.scheduleAlarm();
  }
  await this.persistSeats();
  // Close the leaver's sockets BEFORE broadcasting so the seats fan-out only
  // reaches peers. 4003 'resigned' is the next free app close code (4000
  // replaced / 4001 requeued taken; 4002 is the e2e harness's drop code).
  for (const old of this.ctx.getWebSockets(String(seat))) old.close(4003, 'resigned');
  this.broadcastSeats();
  if (this.state) {
    // Bots may now own the turn — possibly EVERY seat (solo-human table).
    // Never await the paced loop in a request handler: a solo resign would
    // otherwise hold this response until the bots finish the whole match.
    // Same waitUntil idiom as handleWs's welcome bot kick.
    this.ctx.waitUntil(
      this.runBots()
        .then(() => this.armTurnTimer())
        .catch((err) => console.error('resign bot kick failed', err)),
    );
  }
  return Response.json({ ok: true, resigned: this.state !== null });
}
```

Guard `handleWs` (immediately after the seat lookup, before the replaced-close loop):

```ts
const found = this.seats[seat];
if (found?.resigned) return Response.json({ error: 'resigned' }, { status: 403 });
```

Guard `handleJoin` the same way — WITHOUT this, a resigned player revisiting the table URL (back button, bookmark, invite link; their session was cleared so the join gate renders) gets a FALSE-SUCCESS 200 from the already-seated branch (it matches on playerId alone), saves a session, and starts a socket that the handleWs guard then 403s — but a browser WebSocket never exposes that HTTP status to JS, so the client would silently retry forever. In `handleJoin`'s already-seated branch, before returning the existing seat:

```ts
    const existing = this.seats.findIndex((s) => s !== null && s.playerId === playerId);
    if (existing !== -1) {
      if (this.seats[existing]!.resigned) return Response.json({ error: 'resigned' }, { status: 403 });
      return Response.json({ seat: existing, tableId: this.config.tableId });
    }
```
(Adapt to the file's actual already-seated branch shape — the guard line is the addition; the surrounding lines are today's behavior.) The `resigned` error code must be mapped in the web Api error copy (Task 2 adds `resigned: 'You resigned from this table.'` to `apiErrorCopy`), so Table.tsx's existing join-gate error UI surfaces it honestly. Add a DO test in table-resign.test.ts: after a started-game resign, `POST /join` for the same playerId returns 403 `{error:'resigned'}` (and a fresh playerId still cannot take the seat mid-match — expect `table_full`/existing behavior, assert whichever the code actually returns and say so in the test name).

Guard `webSocketClose` so a resigned seat's closing socket never arms a pointless reconnect window (change the existing condition):

```ts
if (this.config && this.state && this.state.winner === null && !s.isBot && !s.resigned) {
  this.timers.reconnect[seat] = Date.now() + this.config.timings.reconnectMs;
  await this.scheduleAlarm();
}
```

No changes to `alarm()`, `maybePersistBoundary`, `finalizeMatch`, `applyRatedUpdates`, `handleRematch`, or `createSuccessor` — the abandonment and rematch machinery consumes `botControlled` exactly as before.

- [ ] **Step 6: Implement — worker route**

In `packages/server/src/worker.ts:177`, change the regex only:

```ts
const tableMatch = url.pathname.match(/^\/api\/tables\/([A-Za-z0-9-]{1,64})\/(join|fill-bots|resign|ws)$/);
```

The existing `act:${id.playerId}` rate-limit check and generic POST forward cover the new action with no further changes.

- [ ] **Step 7: Run the server suite**

Run: `pnpm --filter @kerala28/server test`
Expected: PASS (all files, including the new table-resign tests).

- [ ] **Step 8: Add the rated-abandonment assertion (tests-db)**

Append to `packages/server/tests-db/rated-flow.test.ts` (reuses the file's `ratedTable`/`driver`/`P`/fetchMock scaffolding):

```ts
it('an explicit resign is an abandonment: rated loss for the resigner, partner frozen, opponents rated', async () => {
  ratingWrites.length = 0;
  // turnMs huge so the three remaining humans drive their own moves; no
  // reconnectMs games needed — resign flips botControlled instantly.
  const stub = await ratedTable('rf-d', { turnMs: 60_000 });
  const clients = await Promise.all([1, 2, 3, 4].map((n) => WsClient.doSocket(stub, P(n))));
  const done = driver(clients.slice(1), () => {}, 45_000); // P(1)'s seat is bot-driven after resign
  clients.forEach((c) => c.send({ type: 'resync' }));
  const r = await stub.fetch('https://do/resign', { method: 'POST', headers: { 'x-player-id': P(1) } });
  expect(r.status).toBe(200); // seat 0 resigns; server closes their socket with 4003
  await done;
  clients.slice(1).forEach((c) => c.close());

  await vi.waitFor(() => expect(ratingWrites.filter((w) => w.p_user.startsWith('00000000'))).toHaveLength(3), {
    timeout: 5000,
  });
  const writes = ratingWrites.filter((w) => w.p_user.startsWith('00000000'));
  const resigner = writes.find((w) => w.p_user === P(1));
  expect(resigner).toBeDefined();
  expect(resigner!.p_rating).toBeLessThan(1500); // loss regardless of the table outcome
  expect(writes.find((w) => w.p_user === P(3))).toBeUndefined(); // partner rating frozen — no write
  expect(writes.filter((w) => w.p_user === P(2) || w.p_user === P(4))).toHaveLength(2); // opponents rated normally
}, 60_000);
```

Run: `pnpm --filter @kerala28/server test:db` (or the script name used by `tests-db` — check `packages/server/package.json`; it runs with `vitest.db.config.ts`).
Expected: PASS.

- [ ] **Step 9: Root gates + commit**

Run: `pnpm typecheck && pnpm test`
Expected: PASS — the web `type-parity` test compiles because Step 1 updated both SeatInfos together.

```bash
git add packages/server/src packages/server/tests packages/server/tests-db packages/web/src/protocol.ts
git commit -m "feat(server): resign primitive — pre-start vacate, started-match permanent bot takeover

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: Web leave/resign — Api method, socket 4003, leave affordance with confirm, seat badge, e2e

**Files:**
- Modify: `packages/web/src/api.ts` (resignTable)
- Modify: `packages/web/src/socket.ts` (4003 terminal 'resigned')
- Modify: `packages/web/src/components/SeatBadge.tsx` (BOT (left))
- Modify: `packages/web/src/screens/Table.tsx` (leave button + confirm, resign flow, WaitingPanel leave wiring)
- Test: `packages/web/tests/api.test.ts`, `packages/web/tests/socket.test.ts`, `packages/web/tests/leave.test.tsx` (new), `packages/web/tests/queue.test.tsx` (Cancel coverage)
- Create: `packages/web/e2e/resign.spec.ts`

**Interfaces:**
- Consumes: Task 1's `POST /api/tables/:code/resign` responses, `SeatInfo.resigned`, close code 4003.
- Produces: `Api.resignTable(code: string): Promise<ApiResult<{ ok: true; resigned: boolean }>>`; `TerminalReason` gains `'resigned'`; `TableViewProps.onResign(): Promise<string | null>` (null = success, string = apiErrorCopy text); testids `leave-game`, `leave-confirm`, `leave-confirm-yes`.

- [ ] **Step 1: Failing tests — api + socket**

Append to `packages/web/tests/api.test.ts` (follow the file's existing fetch-spy harness):

```ts
it('resignTable POSTs the resign action with the bearer token and maps not_seated', async () => {
  // success
  const { api, calls } = apiWithResponses([{ status: 200, body: { ok: true, resigned: true } }]);
  const r = await api.resignTable('ABC234');
  expect(r).toEqual({ ok: true, value: { ok: true, resigned: true } });
  expect(calls[0]).toMatchObject({ method: 'POST', path: '/api/tables/ABC234/resign' });
  // 403
  const failing = apiWithResponses([{ status: 403, body: { error: 'not_seated' } }]);
  expect(await failing.api.resignTable('ABC234')).toEqual({ ok: false, error: 'not_seated' });
});
```

(Adapt `apiWithResponses` to whatever helper `api.test.ts` already uses for stubbing `fetchFn` — the assertions above are the contract.)

Append to `packages/web/tests/socket.test.ts` (mirror the existing 4000/4001 terminal-code tests exactly):

```ts
it('close code 4003 is terminal "resigned" — no reconnect is scheduled', () => {
  // same harness as the 4000 'replaced' test: connect, then fire onclose
  // with { code: 4003, reason: 'resigned' }; assert onStatus received
  // { kind: 'terminal', reason: 'resigned' } and no retry timer was set.
});
```

Write the body by copying the file's 4000 test and swapping code/reason. Run: `pnpm -F @kerala28/web test -- api socket` — Expected: FAIL (no `resignTable`, 4003 falls through to `scheduleRetry`).

- [ ] **Step 2: Implement api + socket + badge**

`packages/web/src/api.ts` — add to the `Api` interface and factory:

```ts
resignTable(code: string): Promise<ApiResult<{ ok: true; resigned: boolean }>>;
```
```ts
resignTable: (code) => call('POST', `/api/tables/${encodeURIComponent(code)}/resign`),
```

`packages/web/src/socket.ts` — extend the type and the close handler (between the 4001 and 1000-matched branches), and mention 4003 in the header doc comment:

```ts
export type TerminalReason = 'replaced' | 'requeued' | 'matched' | 'closed' | 'resigned';
```
```ts
if (ev.code === 4003) {
  terminal = 'resigned';
  api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'resigned' });
  return;
}
```

`Table.tsx`'s `statusToConn` already maps every non-replaced terminal to `'closed'` — no change needed there (the resigning client navigates home before any status matters; other tabs of the same player go quiet instead of retry-looping against the 403).

`packages/web/src/components/SeatBadge.tsx` — the chip ladder becomes:

```ts
const chip = !info.occupied
  ? 'open seat'
  : info.isBot
    ? 'BOT'
    : info.botControlled
      ? info.resigned === true
        ? 'BOT (left)'
        : 'BOT (away)'
      : !info.connected
        ? 'away'
        : null;
```

Run: `pnpm -F @kerala28/web test -- api socket` — Expected: PASS.

- [ ] **Step 3: Failing test — the leave flow**

Create `packages/web/tests/leave.test.tsx` (prop-injection style like `profile.test.tsx`; build fakes locally):

```tsx
import { render, fireEvent, waitFor } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { Table } from '../src/screens/Table';
import { SESSION_KEY, saveSession } from '../src/session';
import type { Api } from '../src/api';
import type { GameSocket } from '../src/socket';

// Minimal fakes: an Api whose resignTable resolves ok, a socket that feeds a
// live view via onMessage so the tools row (and leave-game) renders. Reuse
// the message fixtures/helpers other Table tests use to produce a playing
// view (see tests/table-render.test.tsx for the canned `state` frame shape).

describe('leave a game', () => {
  it('mid-game: leave-game opens a confirm; confirming resigns, clears the session, navigates home', async () => {
    saveSession({ tableId: 'ABC234', seat: 0 });
    const resignTable = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, resigned: true } }));
    const navigate = vi.fn();
    // render <Table code="ABC234" ... api={{ ...cannedApi, resignTable }} createSocket={fakeSocketWithLiveView} navigate={navigate} />
    // drive: click getByTestId('leave-game') → expect getByTestId('leave-confirm') visible
    // click getByTestId('leave-confirm-yes')
    // await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'home' }));
    // expect(resignTable).toHaveBeenCalledWith('ABC234');
    // expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('confirm can be dismissed: Keep playing closes the dialog and nothing is sent', async () => {
    // click leave-game, then the 'Keep playing' button; expect leave-confirm gone,
    // resignTable NOT called, session intact.
  });

  it('a failed resign (rate_limited) shows error copy and does NOT clear the session or navigate', async () => {
    // resignTable resolves { ok: false, error: 'rate_limited' }
    // expect role="alert" text /Slow down/; session key still present; navigate not called.
  });

  it('pre-start: WaitingPanel Leave resigns (vacate) and clears the session — no confirm', async () => {
    // socket feeds only a seats frame (view stays null → WaitingPanel renders)
    // click the 'Leave' button; expect resignTable called, session cleared, navigate home.
  });
});
```

Flesh the bodies out against the real fixtures in `tests/table-render.test.tsx`/`tests/helpers` (the comments above are the required assertions — every one must be real code in the committed test). Run: `pnpm -F @kerala28/web test -- leave` — Expected: FAIL (`leave-game` testid does not exist).

- [ ] **Step 4: Implement the leave flow in Table.tsx**

In `Table()` add the resign handler (below `homeAfterMatch`); import `apiErrorCopy` is already imported:

```ts
/** Resign/leave (Design Decisions a/b): POST resign, and only on an ack —
 *  or on proof the seat is already not ours — clear the saved seat and go
 *  home. On transient failure (rate limit/network) we stay: leaving anyway
 *  would silently downgrade an explicit resign into a timeout abandonment. */
const resignAndHome = async (): Promise<string | null> => {
  const r = await api.resignTable(code);
  if (!r.ok && r.error !== 'not_seated' && r.error !== 'no_such_table') return apiErrorCopy(r.error);
  clearSession(); // an explicit leave never haunts Home with a rejoin banner
  navigate({ name: 'home' });
  return null;
};
```

Also add the new error code's copy to `packages/web/src/format.ts`'s `apiErrorCopy` table (matching its existing style):

```ts
  resigned: 'You resigned from this table — it can’t be rejoined.',
```
(This is what the join gate shows when a resigned player revisits the table URL — see Task 1's `handleJoin` guard.)

Pass it to `TableView`: `onResign={resignAndHome}`. Extend `TableViewProps`:

```ts
onResign(): Promise<string | null>;
```

In `TableView`, add local confirm state (Preact hooks are already imported in this file):

```tsx
const [confirmLeave, setConfirmLeave] = useState(false);
const [leaveError, setLeaveError] = useState<string | null>(null);
const doResign = async (): Promise<void> => {
  const err = await props.onResign();
  if (err !== null) setLeaveError(err); // success unmounts this screen — no state update needed
};
```

Wire the pre-start panel (view === null branch) — the WaitingPanel's Leave now genuinely vacates (no confirm: rejoinable via the invite code, not destructive), and surfaces failures:

```tsx
<WaitingPanel code={code} seats={seats} onFillBots={onFillBots} onLeave={() => void doResign()} />
{leaveError !== null && (
  <p class="error" role="alert">
    {leaveError}
  </p>
)}
```

`ConnectionOverlay` keeps the untouched `onLeave={onLeave}` (navigate-only): the replaced overlay means ANOTHER tab/device owns the seat and is playing — resigning from here would torpedo that live game. Document this with a one-line comment at the overlay's construction.

In the live-view branch, add the leave button to `.table-tools` (after the sound toggle) and the confirm overlay (next to the MatchEnd/HandResult overlays; hidden once the match is over — `homeAfterMatch` covers that exit):

```tsx
{view.winner === null && (
  <button class="tool-btn" data-testid="leave-game" onClick={() => { setLeaveError(null); setConfirmLeave(true); }}>
    Leave game
  </button>
)}
```

```tsx
{confirmLeave && view.winner === null && (
  <div class="overlay" data-testid="leave-confirm" role="alertdialog" aria-label="Leave this game?">
    <h2>Leave this game?</h2>
    <p>A bot plays your cards for the rest of the match and you can't come back. In a ranked game, leaving counts as an abandon.</p>
    {leaveError !== null && (
      <p class="error" role="alert">
        {leaveError}
      </p>
    )}
    <button class="btn" data-testid="leave-confirm-yes" onClick={() => void doResign()}>
      Leave game
    </button>
    <button class="btn ghost" onClick={() => setConfirmLeave(false)}>
      Keep playing
    </button>
  </div>
)}
```

The `TableViewProps` change also breaks every site that renders `<TableView>` directly (bypassing the `Table` wrapper that supplies `onResign`) — there are THREE, and one is production code: add `onResign: async () => null` (a no-op resolving to success) to (1) `packages/web/src/screens/HowToPlay.tsx`'s `<TableView ...>` invocation (the interactive tutorial passes an exhaustive hand-written prop list using the same `noop` idiom for every other handler — without this, `pnpm -F @kerala28/web typecheck` fails at a PRODUCTION file); (2) the default props in `packages/web/tests/table-render.test.tsx`'s `renderTable()` helper; (3) the inline `<TableView ...>` prop list in `packages/web/tests/history-panel.test.tsx`. In HowToPlay the leave button will render inert in the tutorial — acceptable (it resolves success and the tutorial has no session/navigation), but hide it there if the plan's affordance placement makes it confusing (implementer's call; state it in the commit).

Additionally in this step, bound the stale-session reconnect hole: a player whose seat was resigned from ANOTHER device may still hold a saved session here; on revisit the client skips the join gate and dials the WS directly — the server 403s, but browsers surface that as a generic close (~1006), which today retries forever. In `socket.ts`: if a socket has NEVER successfully opened in its lifetime and `MAX_UNOPENED_ATTEMPTS = 6` consecutive attempts fail, stop retrying and go terminal (new `TerminalReason` `'unreachable'`). `Table.tsx` maps `'unreachable'` to the join-gate error UI with generic copy (do NOT clear the saved session — a transient outage at mount must keep resume working). Unit test in `socket.test.ts` (fake timers): a fake WS that errors+closes(1006) on every attempt → exactly 6 attempts, then terminal `'unreachable'`, no 7th scheduled; and a control where the 3rd attempt opens → the counter resets and later drops retry indefinitely as today.

Run: `pnpm -F @kerala28/web test -- leave` — Expected: PASS. Then the full web suite: `pnpm -F @kerala28/web test` — fix any Api fakes that now fail typecheck by adding a canned `resignTable` (e.g. `resignTable: async () => ({ ok: false as const, error: 'unknown' as const })`) — typecheck enumerates every site.

- [ ] **Step 5: Queue Cancel coverage (verify the implicit leave is exposed — it is; pin it)**

`Queue.tsx` already renders an unconditional Cancel button whose navigate triggers the effect cleanup's `sock.close()` (verified). Add a pinning test to `packages/web/tests/queue.test.tsx` using that file's existing fake-socket harness:

```tsx
it('Cancel exits the queue: navigates home, and unmount closes the socket (the implicit queue leave)', () => {
  // render <Queue format={3} createSocket={() => fakeSock} navigate={navigate} saveSession={vi.fn()} />
  // fireEvent.click(getByRole('button', { name: 'Cancel' }));
  // expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  // unmount(); expect(fakeSock.close).toHaveBeenCalled();
});
```

Run: `pnpm -F @kerala28/web test -- queue` — Expected: PASS (this is a pin, not a fix).

- [ ] **Step 6: e2e — resign mid-match**

Create `packages/web/e2e/resign.spec.ts`:

```ts
import { expect, test } from '@playwright/test';

test('resign mid-match: leaver goes home with no rejoin banner; peers see BOT (left); bots play on', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  // A creates a friends table; B joins by invite URL; A fills bots (reconnect.spec setup, verbatim).
  await a.goto('/');
  await a.getByRole('button', { name: 'Play with friends' }).click();
  await a.getByRole('button', { name: /Single hand/ }).click();
  await expect(a).toHaveURL(/#\/t\//, { timeout: 30_000 });
  const code = (await a.getByTestId('table-code').textContent())!.trim();
  await b.goto(`/#/t/${code}`);
  await b.getByTestId('join-go').click();
  await expect(a.locator('.joined-list li')).toHaveCount(2, { timeout: 30_000 });
  await a.getByTestId('fill-bots').click();
  await expect(b.locator('.hand-fan')).toBeVisible({ timeout: 30_000 });
  // B (seat 1) resigns through the confirm step.
  await b.getByTestId('leave-game').click();
  await expect(b.getByTestId('leave-confirm')).toBeVisible();
  await b.getByTestId('leave-confirm-yes').click();
  // B lands on Home with NO rejoin banner (session cleared — the haunting is over).
  await expect(b.getByRole('button', { name: /Play now/ })).toBeVisible({ timeout: 15_000 });
  await expect(b.getByTestId('rejoin-banner')).toHaveCount(0);
  // A sees the honest permanent chip, and the game continues around them.
  await expect(a.getByTestId('seat-1')).toContainText('BOT (left)', { timeout: 30_000 });
  await expect(a.locator('.hand-fan')).toBeVisible();
  await ctxA.close();
  await ctxB.close();
});
```

`reconnect.spec.ts` needs NO changes: its `>60s away` test exercises timeout takeover ("BOT (away)") and reclaim, both untouched — the `handleWs` guard only refuses seats with `resigned === true`. (e2e runs at the final gate, Task 5, after staging is redeployed.)

- [ ] **Step 7: Root gates + commit**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

```bash
git add packages/web/src packages/web/tests packages/web/e2e/resign.spec.ts
git commit -m "feat(web): leave a game — confirmed resign mid-match, vacate pre-start, BOT (left) badge

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: Sign-in — TokenProvider signIn/signOut seams + Profile form + Home link

**Files:**
- Modify: `packages/web/src/auth.ts` (SupabaseLike, TokenProvider, both providers, error copy)
- Modify: `packages/web/src/screens/Profile.tsx` (sign-in section, meVersion refetch)
- Modify: `packages/web/src/screens/Home.tsx` (sign-in link)
- Test: `packages/web/tests/auth.test.ts`, `packages/web/tests/profile.test.tsx`, `packages/web/tests/home.test.tsx`

**Interfaces:**
- Consumes: existing `TokenProvider`/`SupabaseLike` seam, `clearSession` from `src/session.ts`.
- Produces (Task 4 relies on these exact shapes):
  ```ts
  signIn: { available: boolean; withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }> };
  signOut(): Promise<void>;
  ```
  on `TokenProvider`, plus `signInWithPassword`/`signOut` on `SupabaseLike`.

- [ ] **Step 1: Failing auth tests**

Extend `fakeSupabase` in `packages/web/tests/auth.test.ts` with a configurable `signInWithPassword` (on success it replaces the fake's internal session with a new `access_token` and records the call; on failure it returns the injected error and leaves the session untouched) and a `signOut` spy that records its `options` argument and clears the internal session. Add cases:

```ts
it('signIn.withEmail success replaces the session: the next getToken() returns the account token', async () => {
  const fake = fakeSupabase({ startSignedIn: true }); // anonymous session active
  fake.signInResult = { session: { access_token: 'account-token' }, error: null };
  const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
  expect((await p.signIn.withEmail('a@b.com', 'secret123')).ok).toBe(true);
  expect(await p.getToken()).toBe('account-token');
});

it('wrong password: honest copy, and the anonymous session survives (no signOut-first)', async () => {
  const fake = fakeSupabase({ startSignedIn: true });
  fake.signInResult = { session: null, error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' } };
  const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
  const r = await p.signIn.withEmail('a@b.com', 'wrong');
  expect(r.ok).toBe(false);
  expect(r.message).toMatch(/didn't match/);
  expect(await p.getToken()).toBeTruthy(); // still the anonymous session — no stranding on failure
});

it('sign-in rate limit maps to the shared slow-down copy', async () => {
  const fake = fakeSupabase({ startSignedIn: true });
  fake.signInResult = { session: null, error: { message: 'over rate limit', status: 429, code: 'over_request_rate_limit' } };
  const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
  expect((await p.signIn.withEmail('a@b.com', 'x')).message).toMatch(/Slow down/);
});

it('signOut is local-scope only (never global — other devices stay signed in)', async () => {
  const fake = fakeSupabase({ startSignedIn: true });
  const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
  await p.signOut();
  expect(fake.signOutCalls).toEqual([{ scope: 'local' }]);
});

it('guest provider: signIn unavailable, signOut is a safe no-op', async () => {
  const p = createTokenProvider(GUEST_CFG, { fetchFn: neverCalledFetch, storage: memStorage() });
  expect(p.signIn.available).toBe(false);
  expect((await p.signIn.withEmail('a@b.com', 'x')).ok).toBe(false);
  await expect(p.signOut()).resolves.toBeUndefined();
});
```

(Adapt names `GUEST_CFG`/`memStorage`/`neverCalledFetch` to the file's existing fixtures.) Run: `pnpm -F @kerala28/web test -- auth` — Expected: FAIL (no `signIn` on the provider).

- [ ] **Step 2: Implement auth.ts**

Extend `SupabaseLike.auth`:

```ts
signInWithPassword(credentials: { email: string; password: string }): Promise<{
  data: { session: { access_token: string } | null };
  error: { message: string; status?: number; code?: string } | null;
}>;
signOut(options?: { scope: 'global' | 'local' | 'others' }): Promise<{ error: { message: string } | null }>;
```

Extend `TokenProvider`:

```ts
/** Returning-account seam ("I already have an account" — distinct from
 *  upgrade, which attaches credentials to the CURRENT identity). Supabase
 *  signInWithPassword REPLACES the SDK's persisted session; the previously
 *  active anonymous identity is left behind, never merged. On failure the
 *  anonymous session is untouched. Guest builds: available=false, UI hidden. */
signIn: {
  available: boolean;
  withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
};
/** Sign out of THIS device only (scope 'local' — the SDK default 'global'
 *  revokes every device). After it resolves, the next getToken() mints a
 *  fresh anonymous identity: first-visit behavior. Guest: no-op, never rendered. */
signOut(): Promise<void>;
```

Module-level helper (below `AuthError`):

```ts
/** Honest copy for password sign-in failures (apiErrorCopy conventions —
 *  never a raw SDK message; tokens/emails never logged). */
function signInErrorCopy(error: { message: string; status?: number; code?: string } | null): string {
  if (error?.code === 'invalid_credentials' || error?.status === 400) {
    return "Email or password didn't match an account — check them and try again.";
  }
  if (error?.status === 429 || error?.code === 'over_request_rate_limit') {
    return 'Slow down a moment and try again.';
  }
  return 'Could not sign you in — try again.';
}
```

`guestProvider` return object gains:

```ts
signIn: {
  available: false,
  withEmail: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
},
async signOut() {
  // Nothing to sign out of: guest identity is device-local by construction,
  // and the affordance never renders (signIn.available gates all sign-in/out UI).
},
```

`supabaseProvider` return object gains:

```ts
signIn: {
  available: true,
  async withEmail(email, password) {
    const c = await client();
    const { data, error } = await c.auth.signInWithPassword({ email, password });
    if (error !== null || data.session === null) return { ok: false, message: signInErrorCopy(error) };
    return { ok: true };
  },
},
async signOut() {
  const c = await client();
  await c.auth.signOut({ scope: 'local' }); // errors ignored: the SDK clears the local session either way
},
```

Run: `pnpm -F @kerala28/web test -- auth` — Expected: PASS. Then `pnpm -F @kerala28/web typecheck` — every `TokenProvider` fake in tests now fails; fix EVERY site typecheck reports (grep confirms fakes in at least: `profile.test.tsx` (`tokensWith`), `home.test.tsx`, `name-box.test.tsx`, `api.test.ts` (`stubTokens`), `emotes.test.tsx`, `endgame.test.tsx` (two: `guestTokens` and `supabaseAnonTokens`), `interactions.test.tsx`, `sound.test.tsx`, `update-gate.test.tsx` — trust the compiler's list over this one):

```ts
signIn: { available: false, withEmail: vi.fn(async () => ({ ok: false })) },
signOut: vi.fn(async () => undefined),
```

- [ ] **Step 3: Failing Profile + Home tests**

Extend `packages/web/tests/profile.test.tsx`:

```tsx
it('sign-in form renders only on the Supabase build for anonymous users', async () => {
  // signIn.available=false → no 'signin-form' testid
  // signIn.available=true + isAnonymous=false → no 'signin-form' testid
  // signIn.available=true + isAnonymous=true → findByTestId('signin-form') resolves
});

it('sign-in success: calls withEmail with the trimmed email, clears the saved seat, refetches the profile', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 2 }));
  const withEmail = vi.fn(async () => ({ ok: true }));
  const getMe = vi.fn(async () => ({ ok: true as const, value: baseMe }));
  // render Profile with tokens where signIn = { available: true, withEmail } and api = apiWith(getMe)
  // fill '  a@b.com  ' into the 'signin-email' input and 'secret123' into 'signin-password'; click 'Sign in'
  // await waitFor(() => expect(withEmail).toHaveBeenCalledWith('a@b.com', 'secret123'));
  // expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  // await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2)); // meVersion bump refetched
});

it('sign-in failure surfaces the provider message and touches nothing', async () => {
  // withEmail resolves { ok: false, message: 'Email or password didn't match...' }
  // expect notice role="status" contains it; SESSION_KEY untouched; getMe called once.
});
```

Extend `packages/web/tests/home.test.tsx`:

```tsx
it('shows "Have an account? Sign in" only when sign-in is available; it navigates to Profile', () => {
  // tokens.signIn.available=false → queryByTestId('signin-link') === null
  // tokens.signIn.available=true → click getByTestId('signin-link') → navigate({ name: 'profile' })
});
```

Import `SESSION_KEY` from `'../src/session'` and `baseMe`/`apiWith` per the file's existing fixtures; write full bodies. Run: `pnpm -F @kerala28/web test -- profile home` — Expected: FAIL.

- [ ] **Step 4: Implement Profile sign-in section + Home link**

`packages/web/src/screens/Profile.tsx` — add imports and state:

```tsx
import { clearSession } from '../session';
```
```tsx
const [signinEmail, setSigninEmail] = useState('');
const [signinPassword, setSigninPassword] = useState('');
const [meVersion, setMeVersion] = useState(0); // bumped after an identity swap → re-run getMe
```

Change the load effect's dependency array from `[]` to `[meVersion]`. Add the handler:

```tsx
const signIn = async (): Promise<void> => {
  const r = await tokens.signIn.withEmail(signinEmail.trim(), signinPassword);
  if (!r.ok) {
    setNotice(r.message ?? 'Could not sign you in — try again.');
    return;
  }
  // Identity-swap hygiene (Design Decision d): the previously active
  // identity's saved seat is not this account's — clear it before anything
  // can offer a rejoin. No socket teardown needed: Profile never holds one,
  // and every future connect fetches a fresh token.
  clearSession();
  setSigninPassword('');
  setNotice('Signed in — this device now plays as your account.');
  setMeVersion((v) => v + 1);
};
```

Render the section directly after the existing upgrade section (both gated on anonymity — the upgrade form is "keep my stats", this is "I already have an account"):

```tsx
{tokens.signIn.available && me.isAnonymous && (
  <section class="signin" data-testid="signin-form">
    <h2>Already have an account?</h2>
    <p class="muted">Sign in to use it on this device. Games played as {me.handle} stay with that guest profile.</p>
    <label for="signin-email">Email</label>
    <input
      id="signin-email"
      data-testid="signin-email"
      type="email"
      value={signinEmail}
      onInput={(e) => setSigninEmail((e.target as HTMLInputElement).value)}
    />
    <label for="signin-password">Password</label>
    <input
      id="signin-password"
      data-testid="signin-password"
      type="password"
      value={signinPassword}
      onInput={(e) => setSigninPassword((e.target as HTMLInputElement).value)}
    />
    <button
      class="btn"
      disabled={signinEmail.trim().length === 0 || signinPassword.length === 0}
      onClick={() => void signIn()}
    >
      Sign in
    </button>
  </section>
)}
```

`packages/web/src/screens/Home.tsx` — directly below `<NameBox api={api} tokens={tokens} />`:

```tsx
{tokens.signIn.available && (
  <button class="btn ghost signin-link" data-testid="signin-link" onClick={() => navigate({ name: 'profile' })}>
    Have an account? Sign in
  </button>
)}
```

(Shown regardless of anonymity — Home does not fetch `/api/me`; for a signed-in user the tap lands on their profile, which is honest. Supabase build only.)

Run: `pnpm -F @kerala28/web test -- profile home` — Expected: PASS.

- [ ] **Step 5: Root gates + commit**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

```bash
git add packages/web/src packages/web/tests
git commit -m "feat(web): sign in with an existing account — signInWithPassword seam, Profile form, Home link

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: Sign-out — confirmed affordance, per-key localStorage fates, README invariants

**Files:**
- Modify: `packages/web/src/screens/Profile.tsx` (sign-out section)
- Modify: `packages/web/README.md` (invariants: key fates)
- Test: `packages/web/tests/profile.test.tsx`

**Interfaces:**
- Consumes: Task 3's `tokens.signOut()`, `clearSession`, `SAVE_PROMPT_KEY` from `src/components/MatchEnd.tsx`.
- Produces: testids `signout`, `signout-btn`, `signout-confirm`.

- [ ] **Step 1: Failing tests**

Extend `packages/web/tests/profile.test.tsx` (non-anonymous fixture: `{ ...baseMe, isAnonymous: false }`):

```tsx
it('sign-out renders only for signed-in (non-anonymous) users on the Supabase build', async () => {
  // anon or signIn.available=false → queryByTestId('signout') === null
  // non-anon + available → findByTestId('signout-btn') resolves
});

it('sign-out requires a confirm, then signs out locally, clears session+saveprompt, keeps device prefs, navigates home', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 1 }));
  localStorage.setItem(SAVE_PROMPT_KEY, '1');
  localStorage.setItem('k28.sound.v1', '1');
  const signOut = vi.fn(async () => undefined);
  const navigate = vi.fn();
  // render Profile (non-anon me) with tokens.signOut = signOut
  // click signout-btn → expect signOut NOT yet called and getByTestId('signout-confirm') visible
  // click signout-confirm
  // await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  // expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  // expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBeNull();
  // expect(localStorage.getItem('k28.sound.v1')).toBe('1'); // device preference survives
  // expect(navigate).toHaveBeenCalledWith({ name: 'home' });
});

it('sign-out confirm can be cancelled: nothing is called, nothing is cleared', async () => {
  // click signout-btn then 'Cancel'; expect signOut not called, keys intact, confirm gone.
});
```

Import `SAVE_PROMPT_KEY` from `'../src/components/MatchEnd'`. Run: `pnpm -F @kerala28/web test -- profile` — Expected: FAIL.

- [ ] **Step 2: Implement**

`packages/web/src/screens/Profile.tsx` — add import and state:

```tsx
import { SAVE_PROMPT_KEY } from '../components/MatchEnd';
```
```tsx
const [confirmSignOut, setConfirmSignOut] = useState(false);
```

Handler (key fates are Design Decision e — keep the comments):

```tsx
const doSignOut = async (): Promise<void> => {
  await tokens.signOut();                   // Supabase session gone — THIS device only (scope 'local')
  clearSession();                           // k28.session.v1: the seat belonged to the signed-out identity
  localStorage.removeItem(SAVE_PROMPT_KEY); // k28.saveprompt.v1: the next fresh guest is prompted again
  // KEPT: k28.sound.v1 / k28.install.v1 / k28.calltrump.v1 (device, not identity);
  // k28.guest.v1 is guest-build-only — the Supabase build never wrote it.
  navigate({ name: 'home' });               // next action mints a fresh anonymous identity (first visit)
};
```

Section, rendered after the ratings section (visible only when there is something to log out of):

```tsx
{tokens.signIn.available && !me.isAnonymous && (
  <section class="signout" data-testid="signout">
    {!confirmSignOut ? (
      <button class="btn ghost" data-testid="signout-btn" onClick={() => setConfirmSignOut(true)}>
        Sign out
      </button>
    ) : (
      <div class="confirm-strip" role="alertdialog" aria-label="Sign out?">
        <p>Sign out on this device? You'll play as a new guest until you sign in again.</p>
        <button class="btn" data-testid="signout-confirm" onClick={() => void doSignOut()}>
          Sign out
        </button>
        <button class="btn ghost" onClick={() => setConfirmSignOut(false)}>
          Cancel
        </button>
      </div>
    )}
  </section>
)}
```

Run: `pnpm -F @kerala28/web test -- profile` — Expected: PASS.

- [ ] **Step 3: Document the key decisions in README invariants**

In `packages/web/README.md`, replace the final invariants bullet (the localStorage key list) with:

```markdown
- localStorage keys owned by this package: `k28.guest.v1`, `k28.session.v1`,
  `k28.calltrump.v1`, `k28.saveprompt.v1`, `k28.sound.v1` (sound toggle,
  default off), `k28.install.v1` (install-nudge dismissal).
- Identity-change hygiene: sign-in and sign-out both clear `k28.session.v1`
  (a saved seat never survives an identity swap), and an explicit
  resign/leave clears it too (no stale rejoin banner). Sign-out additionally
  clears `k28.saveprompt.v1` (a fresh guest is prompted to save stats again)
  and keeps `k28.sound.v1` / `k28.install.v1` / `k28.calltrump.v1` (device
  preferences, not identity). `k28.guest.v1` is guest-build-only — the
  Supabase build never writes it, and the guest build has no sign-in/out.
```

- [ ] **Step 4: Root gates + commit**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

```bash
git add packages/web/src packages/web/tests packages/web/README.md
git commit -m "feat(web): sign out — local-scope, confirmed, per-key session hygiene documented

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: Whole-plan verification and deploy

**Files:** none (verification + deploy only).

- [ ] **Step 1: Full local gates**

Run: `pnpm typecheck && pnpm test`
Expected: PASS across root, server (including `tests-db` via its own script), and web.

- [ ] **Step 2: Redeploy staging FIRST (the server changed — e2e must hit the new resign route)**

Run: `pnpm run deploy:staging`
Expected: wrangler deploys the staging worker (DB-less, `env.staging`). Sanity-check: `curl -s https://<staging-host>/health` returns `{ ok: true, ... }`.

- [ ] **Step 3: Full e2e vs staging**

Run: `pnpm -F @kerala28/web e2e`
Expected: ALL specs pass — `bot-game`, `mobile`, `queue-handoff`, `reconnect` (unchanged: timeout takeover/reclaim semantics untouched by the resign guard), `replaced`, `sw-lifecycle`, and the new `resign.spec.ts`. Note: e2e runs the guest dev-token build, so it also proves resign on the guest auth path end-to-end; sign-in/out are Supabase-only (hidden here) and covered by unit tests + the owner checklist below.

- [ ] **Step 4: Owner manual checklist (against production after Step 5, or a local Supabase-configured build)**

1. Create a guest, play a hand, upgrade via "Save your stats" (existing flow). Then in a SECOND browser profile: Home shows "Have an account? Sign in" → Profile → sign in with that email+password → the same handle/records/ratings appear (playerId = the account's sub).
2. Enter a wrong password first: the form says "Email or password didn't match an account — check them and try again." and the guest identity is unharmed.
3. Sign out from Profile (confirm step) → back to Home → next game runs as a fresh guest name; the first browser profile is still signed in (local scope).
4. Start "Play now", mid-hand tap "Leave game" → confirm → Home has NO "Return to your game" banner; re-open the table URL from history if curious — the seat is refused (resigned).
5. Two devices at a friends table: one resigns mid-hand, the other sees "BOT (left)" and the bots finish the match.
6. Queue: enter a ranked queue, tap Cancel — back Home, no ghost queue entry (requeueing works).

- [ ] **Step 5: Production deploy**

Run: `pnpm run deploy`
Expected: web build + `wrangler deploy --env production`. Re-run checklist items 1-4 against production.

- [ ] **Step 6: Commit any doc touch-ups and close out**

```bash
git status   # should be clean; commit stragglers with scope docs if any
```

---

## Deferred (explicit, with owner-visible consequences)

- **Password reset via email** (`supabase.auth.resetPasswordForEmail` + a reset route/screen): deferred. Owner-visible consequence: a player who forgets their password permanently loses access to that account and its record — the sign-in form's error copy stays honest ("didn't match"), but there is no recovery path until this ships. The guest-upgrade flow remains available for starting over. This is the first post-launch account follow-up.
- **Reactive identity bus** (`onAuthStateChange`-driven refetch across screens): deferred — this plan's swap points (Profile `meVersion` bump, sign-out navigation) cover every reachable flow because sign-in/out only render on socketless screens. Revisit if identity ever changes from anywhere else.
- **Seat refill mid-match** (letting a NEW human take a resigned seat): deferred — `handleJoin` has no mid-match seating and `gameRow`/ratings have no concept of seat occupant history. Resigned seats stay bot-controlled for the match.
- **Queue-side rated resign** (resigning DURING matchmaking has no rating stakes — Cancel already covers it): nothing deferred, noting for completeness.

## Self-review notes

- All three owner requirements have tasks: sign-in (Task 3), log-out (Task 4), leave/resign incl. pre-start vacate + queue-cancel pin (Tasks 1-2). Both auth paths: resign is path-agnostic (worker `identify()`), sign-in/out Supabase-only with UI hidden on guest builds — stated in Decisions (c)/(d).
- Abandonment truth check: resign sets `botControlled` BEFORE `match_won` can occur; `maybePersistBoundary` samples synchronously; `finalizeMatch` receives the array by value; the tests-db case asserts loss + frozen partner + rated opponents. `recordResult` behavior deliberately unchanged (matches existing timeout-abandoner behavior).
- Protocol/type parity: one optional SeatInfo field, changed in BOTH `protocol.ts` files in Task 1 (compile-time parity would fail otherwise); no `ClientMsg`/`ServerMsg` variant; `PROTOCOL_VERSION` 1; close code 4003 documented in Decisions (f).
- Placeholder scan: the leave/queue/profile test steps that reference existing harnesses name the exact assertions required and the fixture files to copy from (`table-render.test.tsx`, `queue.test.tsx`, `profile.test.tsx`) — implementers must commit full bodies; no TBDs remain elsewhere.
