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
import { parseClientMsg, PROTOCOL_VERSION, type SeatInfo, type ServerMsg } from './protocol';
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

/** Hibernation attachment — the only state carried across DO hibernation per socket. */
interface Attachment {
  seat: Seat;
  playerId: string;
}

const SEATS: readonly Seat[] = [0, 1, 2, 3];
const DEFAULT_TURN_MS = 45_000;
const DEFAULT_RECONNECT_MS = 60_000;
const BOT_NAMES: readonly string[] = ['Appu', 'Bindu', 'Chandu', 'Devu'];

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
    if (req.method === 'POST' && url.pathname === '/fill-bots') return this.handleFillBots(req);
    if (req.method === 'GET' && url.pathname === '/ws') return this.handleWs(req);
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
    if (body.players && new Set(body.players.map((p) => p.playerId)).size !== body.players.length) {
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
    await this.armTurnTimer();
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

  // ---- game lifecycle -----------------------------------------------------

  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    const { state, events } = createGame(this.config.format, crypto.randomUUID());
    this.state = state;
    await this.persist(events);
    this.broadcast(events);
    await this.runBots();
    await this.armTurnTimer();
  }

  // ---- timers ---------------------------------------------------------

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
    else if (!(this.timers.turn && this.timers.turn.seat === seat && this.timers.turn.seq === this.seq)) {
      // Arm fresh only when the turn actually changed (seat or seq). Re-arming after an
      // unrelated alarm (e.g. another seat's reconnect deadline) must NOT extend an
      // already-armed unchanged turn, or repeated disconnects could stall the timeout forever.
      this.timers.turn = { deadline: Date.now() + this.config.timings.turnMs, seat, seq: this.seq };
    }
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

  // ---- client messaging -----------------------------------------------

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

  // ---- websockets -----------------------------------------------------

  private handleWs(req: Request): Response {
    if (req.headers.get('Upgrade') !== 'websocket') {
      return Response.json({ error: 'expected_websocket' }, { status: 426 });
    }
    if (!this.config) return Response.json({ error: 'no_such_table' }, { status: 404 });
    const playerId = req.headers.get('x-player-id');
    const seat = this.seats.findIndex((s) => s !== null && s.playerId === playerId);
    if (!playerId || seat === -1) return Response.json({ error: 'not_seated' }, { status: 403 });

    for (const old of this.ctx.getWebSockets(String(seat))) old.close(4000, 'replaced');

    const s = this.seats[seat];
    if (s) {
      s.connected = true;
      s.botControlled = false;
    }
    delete this.timers.reconnect[seat as Seat];
    void this.persistSeats();
    // Not just scheduleAlarm(): a seat reclaimed while bot-controlled had no turn deadline
    // armed (armTurnTimer skips bot seats), so re-derive the timer state now that this seat
    // is human again. The keep-guard in armTurnTimer (same seat/seq) still protects an
    // already-armed deadline for an unrelated seat's turn from being clobbered.
    void this.armTurnTimer();
    // Notify already-registered peers before this socket joins the registry, so the
    // connecting client doesn't receive a stale self-referential presence broadcast
    // (its own connectedness is already reflected in the welcome message below).
    this.broadcastSeats();

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ seat: seat as Seat, playerId } satisfies Attachment);
    this.ctx.acceptWebSocket(server, [String(seat)]);

    this.send(server, this.msgFor(seat as Seat, null));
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
    if (msg.type === 'move') {
      const move = { ...msg.move, seat } as Move; // server-authoritative seat
      const error = await this.applyAndBroadcast(move);
      if (error) {
        this.send(ws, { type: 'error', v: PROTOCOL_VERSION, code: error });
        return;
      }
      await this.runBots();
      await this.armTurnTimer();
      return;
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat } = ws.deserializeAttachment() as Attachment;
    const remaining = this.ctx.getWebSockets(String(seat)).filter((w) => w !== ws);
    if (remaining.length > 0) return; // this socket was replaced; seat still connected
    const s = this.seats[seat];
    if (!s) return;
    s.connected = false;
    if (this.config && this.state && this.state.winner === null && !s.isBot) {
      this.timers.reconnect[seat] = Date.now() + this.config.timings.reconnectMs;
      await this.scheduleAlarm();
    }
    await this.persistSeats();
    this.broadcastSeats();
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
