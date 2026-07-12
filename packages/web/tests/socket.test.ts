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
