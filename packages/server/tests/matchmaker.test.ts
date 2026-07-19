import { afterEach, describe, it, expect, vi } from 'vitest';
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
  const received: ServerMsg[] = [];
  const matched = new Promise<Extract<ServerMsg, { type: 'matched' }>>((resolve) => {
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data as string) as ServerMsg;
      received.push(m);
      if (m.type === 'matched') resolve(m);
    });
  });
  return { ws, matched, received };
}

async function tableSeatIds(tableId: string): Promise<(string | null | undefined)[]> {
  const stub = env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(tableId));
  const seats = await runInDurableObject(stub, (_i, s) =>
    s.storage.get<({ playerId: string | null } | null)[]>('seats'),
  );
  return (seats ?? []).map((seat) => seat?.playerId);
}

// Isolation mitigation (see task-9-report.md): the Matchmaker is a singleton DO
// (env.MATCHMAKER.idFromName('global')) and vitest.config.ts runs with
// isolatedStorage: false (workaround for cloudflare/workers-sdk#11031). That means
// every test in this file shares the SAME durable object storage and the SAME set of
// hibernating websockets. An alarm armed by armScan() near the end of one test can fire
// during the NEXT test and run tryMatch against whatever is left queued. To keep tests
// self-contained we track every socket opened in a test and, in afterEach, close
// anything still open and delete any armed alarm on the singleton before the next test
// runs.
const openSockets = new Set<WebSocket>();
const trackedQueueSocket: typeof queueSocket = async (...args) => {
  const entry = await queueSocket(...args);
  openSockets.add(entry.ws);
  return entry;
};

afterEach(async () => {
  for (const ws of openSockets) {
    try {
      ws.close(1000, 'test cleanup');
    } catch {
      // already closed
    }
  }
  openSockets.clear();
  await runInDurableObject(mmStub(), (_instance, state) => state.storage.deleteAlarm());
});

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
      ['q1', 'q2', 'q3', 'q4'].map((p, i) => trackedQueueSocket(p, 3, 1500 + i * 10)),
    );
    const results = await Promise.all(entries.map((e) => e.matched));
    const tableIds = new Set(results.map((r) => r.tableId));
    expect(tableIds.size).toBe(1);
    expect(new Set(results.map((r) => r.seat)).size).toBe(4);
    const tableId = results[0]!.tableId;
    const stub = env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(tableId));
    const state = await runInDurableObject(stub, (_i, s) => s.storage.get<GameState>('state'));
    expect(state?.phase).toBe('bidding');
    expect(state?.target).toBe(3);
  });

  it('keeps format queues separate', async () => {
    const three = await Promise.all(['a1', 'a2', 'a3'].map((p) => trackedQueueSocket(p, 3, 1500)));
    const six = await trackedQueueSocket('b1', 6, 1500);
    const fourth = await trackedQueueSocket('a4', 3, 1500);
    const results = await Promise.all([...three.map((e) => e.matched), fourth.matched]);
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
    expect(new Set(results.map((r) => r.seat)).size).toBe(4);
    const tableId = results[0]!.tableId;
    const ids = await tableSeatIds(tableId);
    // The format-3 foursome's roster is exactly {a1,a2,a3,a4} -- b1 (format 6) is absent.
    expect(new Set(ids)).toEqual(new Set(['a1', 'a2', 'a3', 'a4']));
    // With only one format-6 player queued, tryMatch(6) can never seat a foursome, so b1
    // must never have received anything -- checked AFTER the format-3 match concluded, on
    // the real message log (not a resolved-vs-pending microtask race).
    expect(six.received).toHaveLength(0);
    six.ws.close(1000, 'test done');
  });

  it('widens the window with wait time (far ratings match only after waiting)', async () => {
    // overrides from vitest.config.ts: base=50, step=1000, stepMs=200 (set in Step 3)
    const low = await Promise.all(['w1', 'w2'].map((p) => trackedQueueSocket(p, 6, 1000)));
    const high = await Promise.all(['w3', 'w4'].map((p) => trackedQueueSocket(p, 6, 1400)));
    // initial window (50) cannot bridge 400 points; after ~200ms it widens by 1000
    const results = await Promise.all([...low, ...high].map((e) => e.matched));
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
  }, 10_000);

  it('requeueing a player never seats them twice at one table', async () => {
    // p1 + two others: 3 in queue, no match possible yet.
    const first = await trackedQueueSocket('r1', 3, 1500);
    const others = await Promise.all(['r2', 'r3'].map((p) => trackedQueueSocket(p, 3, 1500)));
    // p1 requeues with a different rating: old socket must be evicted (4001), and the
    // stale socket — still present in getWebSockets() until its close handshake lands —
    // must never be matched alongside the new one.
    const evictedPromise = new Promise<{ code: number; reason: string }>((resolve) => {
      first.ws.addEventListener('close', (e) => resolve({ code: e.code, reason: e.reason }));
    });
    const requeued = await trackedQueueSocket('r1', 3, 1510);
    const evicted = await evictedPromise;
    expect(evicted.code).toBe(4001);
    expect(evicted.reason).toBe('requeued');
    // A 4th distinct player completes exactly one foursome.
    const fourth = await trackedQueueSocket('r4', 3, 1500);
    const results = await Promise.all([requeued, ...others, fourth].map((e) => e.matched));
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
    expect(new Set(results.map((r) => r.seat)).size).toBe(4);
    // The created table's roster must hold 4 distinct playerIds, with r1 exactly once.
    const tableId = results[0]!.tableId;
    const stub = env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(tableId));
    const seats = await runInDurableObject(stub, (_i, s) =>
      s.storage.get<({ playerId: string | null } | null)[]>('seats'),
    );
    const ids = (seats ?? []).map((seat) => seat?.playerId);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids.filter((id) => id === 'r1')).toHaveLength(1);
    expect(new Set(ids)).toEqual(new Set(['r1', 'r2', 'r3', 'r4']));
  });

  it('leaving the queue (socket close) prevents matching', async () => {
    // Only 3 queued: no foursome is possible yet.
    const l1 = await trackedQueueSocket('l1', 3, 1500);
    const l2 = await trackedQueueSocket('l2', 3, 1500);
    const l3 = await trackedQueueSocket('l3', 3, 1500);
    // The client-side 'close' event is not a reliable signal here: closing this end starts
    // the closing handshake, but under vitest-pool-workers/workerd a hibernatable DO socket
    // whose webSocketClose handler is a no-op (Matchmaker's is) does not always echo the
    // handshake back to this end within the test's lifetime, so this end's readyState can
    // sit at CLOSING indefinitely from our perspective. What actually matters for
    // format-isolation/leave semantics is the DO's own view: poll its getWebSockets() (the
    // same readyState the queue() filter in matchmaker-do.ts consults) until l3's socket is
    // no longer OPEN there.
    l3.ws.close(1000, 'changed my mind');
    await vi.waitFor(async () => {
      const stillOpen = await runInDurableObject(mmStub(), (_i, s) =>
        s
          .getWebSockets()
          .some(
            (ws) =>
              ws.readyState === WebSocket.READY_STATE_OPEN &&
              (ws.deserializeAttachment() as { playerId: string }).playerId === 'l3',
          ),
      );
      expect(stillOpen).toBe(false);
    });
    const l4 = await trackedQueueSocket('l4', 3, 1500);
    const l5 = await trackedQueueSocket('l5', 3, 1500);
    const results = await Promise.all([l1.matched, l2.matched, l4.matched, l5.matched]);
    expect(new Set(results.map((r) => r.tableId)).size).toBe(1);
    expect(new Set(results.map((r) => r.seat)).size).toBe(4);
    const tableId = results[0]!.tableId;
    const ids = await tableSeatIds(tableId);
    // l3 left the queue before the match formed: the seated roster is exactly {l1,l2,l4,l5}.
    expect(new Set(ids)).toEqual(new Set(['l1', 'l2', 'l4', 'l5']));
    // l3 never received a 'matched' message (or anything else) after leaving.
    expect(l3.received).toHaveLength(0);
  });
});
