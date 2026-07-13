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
 *  - 4003 "resigned" is terminal: the server closed this seat's socket after
 *    an explicit resign — never reconnect.
 *  - A socket that has NEVER successfully opened, after MAX_UNOPENED_ATTEMPTS
 *    consecutive failures, gives up and goes terminal "unreachable" (stale
 *    session pointing at a table that now 403s a resigned/gone seat) —
 *    once a socket has opened even once, this bound no longer applies and
 *    reconnection is attempted indefinitely, as before.
 *  - send() drops when not open — moves are never queued (Global Constraint:
 *    the welcome snapshot after reconnect is the truth; a queued stale move
 *    could act on a state the player never saw). */

export const BACKOFF_BASE_MS = 250;
export const BACKOFF_CAP_MS = 8_000;
export const RATE_LIMIT_HOLD_MS = 30_000;
export const PING_INTERVAL_MS = 20_000;
export const PONG_TIMEOUT_MS = 8_000;
/** A socket that has never once opened gives up after this many consecutive
 *  failed attempts (stale session / resigned-elsewhere reconnect hole). */
export const MAX_UNOPENED_ATTEMPTS = 6;

export type TerminalReason = 'replaced' | 'requeued' | 'matched' | 'closed' | 'resigned' | 'unreachable';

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
  let everOpened = false;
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
    if (!everOpened && attempt + 1 >= MAX_UNOPENED_ATTEMPTS) {
      terminal = 'unreachable';
      api.onStatus?.({ kind: 'terminal', epoch, reason: 'unreachable' });
      return;
    }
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
      everOpened = true;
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
      if (ev.code === 4003) {
        terminal = 'resigned';
        api.onStatus?.({ kind: 'terminal', epoch: myEpoch, reason: 'resigned' });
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
