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
