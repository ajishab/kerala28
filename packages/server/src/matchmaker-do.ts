import type { Seat } from '@kerala28/engine';
import { DurableObject } from 'cloudflare:workers';
import { PROTOCOL_VERSION, type ServerMsg } from './protocol';
import type { Env } from './env';
import { BOT_THINK_MS } from './table-do';

interface QueueAttachment {
  playerId: string;
  handle: string;
  format: 3 | 6;
  rating: number;
  since: number;
  isAnonymous: boolean;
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
    const isAnonymous = req.headers.get('x-is-anonymous') !== '0';

    for (const old of this.ctx.getWebSockets()) {
      if ((old.deserializeAttachment() as QueueAttachment).playerId === playerId) old.close(4001, 'requeued');
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ playerId, handle, format, rating, since: Date.now(), isAnonymous } satisfies QueueAttachment);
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
    // ctx.getWebSockets() does NOT drop a socket the instant close() is called — the close
    // handshake completes asynchronously, and stale sockets were observed (empirically, under
    // vitest-pool-workers/workerd) lingering in the set 100ms+ after close(). Per spec close()
    // sets readyState to CLOSING synchronously (verified empirically: OPEN=1 before close(),
    // CLOSING=2 immediately after), so filtering on READY_STATE_OPEN excludes stale sockets
    // on every path: within a single tryMatch loop, across later tryMatch calls, and the
    // requeue path in fetch() that closes a player's previous socket before accepting the new
    // one. Without this filter the matcher could seat the same players at duplicate tables or
    // the same playerId twice at one rated table.
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.READY_STATE_OPEN)
      .map((ws) => ({ ws, a: ws.deserializeAttachment() as QueueAttachment }))
      .filter((e) => e.a.format === format)
      .sort((x, y) => x.a.since - y.a.since);
  }

  private async tryMatch(format: 3 | 6): Promise<void> {
    for (;;) {
      // Defense-in-depth against seating one playerId twice at a rated table: even if a
      // stale socket somehow survived the readyState filter above, never consider two queue
      // entries with the same playerId. Keep the newest socket per player — a requeue
      // supersedes the previous entry (and resets that player's wait anchor).
      const byPlayer = new Map<string, { ws: WebSocket; a: QueueAttachment }>();
      for (const e of this.queue(format)) byPlayer.set(e.a.playerId, e); // since-ascending: later entry wins
      const q = [...byPlayer.values()].sort((x, y) => x.a.since - y.a.since);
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
      const ordered: { playerId: string; handle: string; isAnonymous: boolean }[] = [
        { playerId: '', handle: '', isAnonymous: true },
        { playerId: '', handle: '', isAnonymous: true },
        { playerId: '', handle: '', isAnonymous: true },
        { playerId: '', handle: '', isAnonymous: true },
      ];
      players.forEach((p, idx) => {
        ordered[seats[idx]!] = { playerId: p.a.playerId, handle: p.a.handle, isAnonymous: p.a.isAnonymous };
      });
      const stub = this.env.GAME_TABLE_V2.get(this.env.GAME_TABLE_V2.idFromName(tableId));
      const res = await stub.fetch('https://do/init', {
        method: 'POST',
        body: JSON.stringify({ tableId, format, rated: true, players: ordered, timings: { botMs: BOT_THINK_MS } }),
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
