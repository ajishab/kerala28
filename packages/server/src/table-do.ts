import {
  applyMove,
  chooseBotMove,
  createGame,
  eventVisibleTo,
  legalMoves,
  nextFloat,
  nextSeat,
  PERSONALITIES,
  seedFrom,
  shuffle,
  viewFor,
} from '@kerala28/engine';
import type { GameEvent, GameState, Move, PersonalityName, Seat } from '@kerala28/engine';
import { DurableObject } from 'cloudflare:workers';
import { parseClientMsg, PROTOCOL_VERSION, type SeatInfo, type ServerMsg } from './protocol';
import {
  applyRatingUpdate,
  dbConfig,
  finishGame,
  getRating,
  insertGame,
  insertGameEvents,
  recordResult,
  type DbConfig,
  type GameRow,
} from './db';
import { DEFAULT_RATING, ratedMatchUpdate, type RatedPlayer } from './glicko';
import type { Env } from './env';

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
  /** Per-game entropy: seeds the deck AND the deterministic bot name shuffle +
   *  personality assignment + per-decision variance, so a whole game replays
   *  identically. Minted once at /init; legacy configs read back undefined →
   *  startGame falls back to a fresh UUID (non-replayable, never crashes).
   *  Rematch successors omit it in createSuccessor's /init body → each match
   *  mints its own. */
  seed?: string;
}

/** Server-side seat record. playerId never leaves the DO (publicSeats strips it). */
interface StoredSeat {
  playerId: string | null; // null for bot-owned seats
  handle: string;
  connected: boolean;
  isBot: boolean;
  botControlled: boolean;
  anon: boolean;
  /** Has this seat's websocket ever connected? Bots start true; humans start
   *  false until their first handleWs. Distinguishes "never showed up" from
   *  "connected, then disconnected" for abandonment purposes. */
  everConnected: boolean;
  /** Explicit resign (2026-07-13 account-session work): permanent for this
   *  match. Sets botControlled alongside it so the abandonment snapshot and
   *  the rematch humanGone gate apply unchanged; this flag's only job is
   *  making the takeover irreversible — handleWs refuses reclaim. */
  resigned: boolean;
  /** Bot personality (server-internal — never on publicSeats/SeatInfo). Assigned
   *  per game at startGame to EVERY seat (humans included, so a botControlled
   *  takeover already carries one). Optional so legacy persisted seats rehydrate
   *  cleanly (undefined → 'Sharp' at the call site); no LegacyStoredSeat /
   *  rehydrateSeat change needed. */
  personality?: PersonalityName;
}

/** Persisted-seat shape across deploys: seats may predate `everConnected`
 *  (pre-2026-07-11) and/or `resigned` (pre-2026-07-13). */
type LegacyStoredSeat = Omit<StoredSeat, 'everConnected' | 'resigned'> & {
  everConnected?: boolean;
  resigned?: boolean;
};

/** Rehydration default for legacy seats: `everConnected ?? true`. A legacy
 *  seat can only have been persisted mid-game by the previous deploy, so
 *  assume its human showed up — a mid-flight redeploy must never turn a
 *  seated human into an abandoner (finalizeMatch samples `!s.everConnected`)
 *  or block same-seats rematch (`humanGone` uses the same predicate). */
export function rehydrateSeat(s: LegacyStoredSeat | null): StoredSeat | null {
  return s === null ? null : { ...s, everConnected: s.everConnected ?? true, resigned: s.resigned ?? false };
}

interface Timers {
  turn?: { deadline: number; seat: Seat; seq: number };
  reconnect: Partial<Record<Seat, number>>;
  /** Idle-teardown deadline (doneSince + grace), multiplexed into the single DO
   *  alarm slot alongside turn/reconnect. Present only while the table is
   *  finished + fully flushed + has no OPEN socket; cleared the instant any of
   *  those stops holding (e.g. a post-match reconnect). */
  teardown?: number;
}

/** Hibernation attachment — the only state carried across DO hibernation per socket. */
interface Attachment {
  seat: Seat;
  playerId: string;
}

const SEATS: readonly Seat[] = [0, 1, 2, 3];
const DEFAULT_TURN_MS = 45_000;
const DEFAULT_RECONNECT_MS = 60_000;

/** Production bot think-delay per bot move. The DO default for timings.botMs
 *  is 0 (instant — every direct-DO test keeps its tight timing windows); the
 *  worker and matchmaker inject this value at /init, and rematch successors
 *  inherit it via `timings: cfg.timings` in createSuccessor. */
export const BOT_THINK_MS = 650;
/** Liveness slack added to a bot-turn watchdog deadline beyond botMs. With a
 *  paced runBots every think-sleep is a quiescent point where the DO instance
 *  can be lost (deploys restart DOs; eviction is legal whenever no event is
 *  executing, and hibernatable sockets survive it invisibly). The watchdog is
 *  persisted BEFORE each sleep so a fresh instance's alarm() resumes the bots
 *  — without it a solo bot game would freeze forever mid-bot-turn. */
const BOT_WATCHDOG_SLACK_MS = 3_000;
/** The four hand-drawn bot personas (each has an Avatar portrait). Shuffled
 *  across the filled seats per game (seeded from config.seed) so seat order
 *  varies game-to-game while every name still maps to a real portrait. */
const BOT_NAMES: readonly string[] = ['Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma'];
const PERSONALITY_POOL: readonly PersonalityName[] = ['Sharp', 'Bold', 'Wildcard'];

/** Stable per-DECISION seed: a deterministic function of the persisted game seed +
 *  public game context (all present in this.state at both call sites), so Wildcard
 *  variance differs move-to-move yet replays identically and tests are deterministic.
 *  `seat` is in the key so two Wildcards on different seats never collide. */
function botDecisionSeed(gameSeed: string, st: GameState, seat: Seat): number {
  const completedTricks = st.trickCounts[0] + st.trickCounts[1];
  return seedFrom(`${gameSeed}|${seat}|h${st.handNumber}|${st.phase}|p${st.passed.filter(Boolean).length}|t${completedTricks}|c${st.trick.length}`);
}
const EMOTE_INTERVAL_MS = 2_000;
/** Idle-teardown grace: after a table becomes done (match over + fully flushed +
 *  no OPEN socket) its storage is reclaimed only once this window elapses, so a
 *  post-match reconnect (lingering to see the result) or a rematch handshake can
 *  still find the DO. Floor of 5 min; always at least the table's own reconnect
 *  window + 60 s (see teardownGraceMs). */
const TEARDOWN_GRACE_MS = 5 * 60 * 1000;

export class GameTableV2 extends DurableObject<Env> {
  private config: TableConfig | null = null;
  private seats: (StoredSeat | null)[] = [null, null, null, null];
  private state: GameState | null = null;
  private seq = 0;
  private timers: Timers = { reconnect: {} };
  // TODO(rematch): if a table ever hosts a second game (fresh config.gameId), flushedSeq must reset with it.
  private flushedSeq = 0;
  /** Timestamp the table first became provably done (match over + fully flushed +
   *  no OPEN socket). Persisted so the grace clock survives hibernation; null
   *  whenever the table is not in that state. Drives timers.teardown. */
  private doneSince: number | null = null;
  /** Per-seat last-emote timestamps. In-memory ONLY — an emote is never
   *  persisted (Global Constraint). Resets on DO hibernation/eviction, which
   *  at worst re-admits one early emote after a long-idle table wakes. */
  private emoteLast: Partial<Record<Seat, number>> = {};
  /** Successor table created by the same-seats rematch primitive — set at
   *  most once per finished match so concurrent taps are idempotent. */
  private rematchTableId: string | null = null;
  /** Single-flight latch for successor creation: awaiting the successor's
   *  /init opens the input gate, so without this a second rematch frame
   *  arriving inside that window would create a second successor. */
  private rematchCreate: Promise<string | null> | null = null;
  /** True while a runBots loop is awaiting its think-delay — prevents a second
   *  interleaved loop (each would be legal, but pacing would double up). */
  private botsRunning = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(['config', 'seats', 'state', 'seq', 'timers', 'flushedSeq', 'rematchTableId', 'doneSince']);
      this.config = (stored.get('config') as TableConfig | undefined) ?? null;
      this.seats = ((stored.get('seats') as (LegacyStoredSeat | null)[] | undefined) ?? [null, null, null, null]).map(rehydrateSeat);
      this.state = (stored.get('state') as GameState | undefined) ?? null;
      this.seq = (stored.get('seq') as number | undefined) ?? 0;
      this.timers = (stored.get('timers') as Timers | undefined) ?? { reconnect: {} };
      this.flushedSeq = (stored.get('flushedSeq') as number | undefined) ?? 0;
      this.rematchTableId = (stored.get('rematchTableId') as string | undefined) ?? null;
      this.doneSince = (stored.get('doneSince') as number | undefined) ?? null;
    });
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/init') return this.handleInit(req);
    if (req.method === 'POST' && url.pathname === '/join') return this.handleJoin(req);
    if (req.method === 'POST' && url.pathname === '/fill-bots') return this.handleFillBots(req);
    if (req.method === 'POST' && url.pathname === '/resign') return this.handleResign(req);
    if (req.method === 'POST' && url.pathname === '/takeover') return this.handleTakeover(req);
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
      timings?: { turnMs?: unknown; reconnectMs?: unknown; botMs?: unknown };
      startDealer?: unknown;
      seed?: unknown;
      players?: { playerId?: unknown; handle?: unknown; isAnonymous?: unknown; isBot?: unknown }[];
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ error: 'bad_body' }, { status: 400 });
    }
    if (typeof body.tableId !== 'string' || ![1, 3, 6].includes(body.format as number)) {
      return Response.json({ error: 'bad_body' }, { status: 400 });
    }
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
    this.config = {
      tableId: body.tableId,
      format: body.format as 1 | 3 | 6,
      rated: body.rated === true,
      timings: {
        turnMs: typeof body.timings?.turnMs === 'number' ? body.timings.turnMs : DEFAULT_TURN_MS,
        reconnectMs: typeof body.timings?.reconnectMs === 'number' ? body.timings.reconnectMs : DEFAULT_RECONNECT_MS,
        botMs: typeof body.timings?.botMs === 'number' ? body.timings.botMs : 0,
      },
      // 0..3 only; any other value (or absent) means seat 0 deals first.
      startDealer:
        body.startDealer === 1 || body.startDealer === 2 || body.startDealer === 3 ? body.startDealer : 0,
      // Per-game entropy. Accept an explicit seed (deterministic tests) else mint
      // one. Persisted with config → available at both bot call sites + across
      // hibernation.
      seed: typeof body.seed === 'string' ? body.seed : crypto.randomUUID(),
    };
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
              resigned: false,
            }
          : {
              playerId: p.playerId as string,
              handle: p.handle as string,
              connected: false,
              isBot: false,
              botControlled: false,
              anon: p.isAnonymous !== false,
              everConnected: false,
              resigned: false,
            },
      );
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
    if (existing !== -1) {
      if (this.seats[existing]!.resigned) return Response.json({ error: 'resigned' }, { status: 403 });
      return Response.json({ seat: existing, tableId: this.config.tableId });
    }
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
    const anon = req.headers.get('x-is-anonymous') !== '0';
    this.seats[free] = { playerId, handle, connected: false, isBot: false, botControlled: false, anon, everConnected: false, resigned: false };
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
    this.config.allowLateJoin = new URL(req.url).searchParams.get('allowLateJoin') === '1';
    // Per-game shuffle of the four portrait names: Fisher–Yates yields a
    // permutation, so the seats we fill get DISTINCT names in a game-varying
    // order (every name still maps to a hand-drawn portrait). Keyed off
    // config.seed → deterministic + replayable. Only ever fills null seats, so
    // /init-supplied explicit bot handles are never overwritten. Personality is
    // assigned later at the startGame choke point (assignPersonalities).
    const [shuffledNames] = shuffle(BOT_NAMES, seedFrom(`${this.config.seed ?? this.config.tableId}|names`));
    let filled = 0;
    let n = 0;
    for (const i of SEATS) {
      if (this.seats[i] === null) {
        this.seats[i] = { playerId: null, handle: shuffledNames[n++] ?? `Bot ${i}`, connected: true, isBot: true, botControlled: false, anon: false, everConnected: true, resigned: false };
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
    const url = new URL(req.url);
    // (Orchestrator D) A missing ?seat= param is a client bug — reject it as
    // bad_seat 400 rather than letting Number(null) === 0 silently target seat 0.
    if (!url.searchParams.has('seat')) return Response.json({ error: 'bad_seat' }, { status: 400 });
    const seat = Number(url.searchParams.get('seat'));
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
    // (Orchestrator B) Drop any bot-watchdog deadline still pointing at this seat
    // so armTurnTimer arms a FRESH full turnMs for the now-human latecomer —
    // otherwise they inherit the short (~botMs+slack) bot deadline and get
    // auto-played on their very first turn before they can connect.
    if (this.timers.turn && this.timers.turn.seat === (seat as Seat)) this.timers.turn = undefined;
    // Re-derive the turn timer: the seat's nature changed (bot → human). If it is
    // now this seat's turn, armTurnTimer arms a deadline; when it fires, alarm()
    // auto-plays one move for the absent human (the same stalled-human fallback
    // that covers any disconnected seat) — so the table cannot wedge.
    await this.armTurnTimer();
    return Response.json({ ok: true, seat, tableId: this.config.tableId });
  }

  private isBotSeat(seat: Seat): boolean {
    const s = this.seats[seat];
    return s !== null && s !== undefined && (s.isBot || s.botControlled);
  }

  /** Let bot-driven seats move until it's a human's turn or the match ends.
   *  timings.botMs > 0 inserts a think-delay BEFORE each bot move so clients
   *  receive one human-paced `events` frame per move instead of a burst.
   *  Legacy configs persisted before botMs existed rehydrate without it → 0. */
  private async runBots(): Promise<void> {
    if (this.botsRunning) return;
    this.botsRunning = true;
    try {
      let guard = 0;
      const botMs = this.config?.timings.botMs ?? 0;
      while (this.state && this.state.winner === null && this.isBotSeat(this.state.turn)) {
        if (++guard > 10_000) throw new Error('runBots guard exceeded');
        if (botMs > 0) {
          // Persist a short-deadline watchdog BEFORE sleeping: if the instance
          // is lost mid-sleep, the new instance's alarm() finds a live bot-turn
          // entry (seat+seq still match — no move happened) and resumes play.
          this.timers.turn = { deadline: Date.now() + botMs + BOT_WATCHDOG_SLACK_MS, seat: this.state.turn, seq: this.seq };
          await this.scheduleAlarm();
          await new Promise((r) => setTimeout(r, botMs));
        }
        const seat = this.state.turn;
        const legal = legalMoves(this.state, seat);
        const personality = PERSONALITIES[this.seats[seat]?.personality ?? 'Sharp'];
        const seed = botDecisionSeed(this.config?.seed ?? this.config?.tableId ?? '', this.state, seat);
        const move = chooseBotMove(viewFor(this.state, seat), legal, personality, seed);
        const error = await this.applyAndBroadcast(move);
        if (error) throw new Error(`bot produced illegal move: ${error}`);
      }
    } finally {
      this.botsRunning = false;
    }
  }

  // ---- game lifecycle -----------------------------------------------------

  /** Builds the games-row snapshot shared by startGame's insert and finalizeMatch's
   *  finish-upsert, so both writes describe the same seats/table_id/rated/format. */
  private gameRow(gameId: string): GameRow {
    if (!this.config) throw new Error('gameRow before init');
    return {
      id: gameId,
      tableId: this.config.tableId,
      format: this.config.format,
      rated: this.config.rated,
      seats: this.seats.map((s, i) => ({
        seat: i,
        playerId: s?.isBot ? null : (s?.playerId ?? null),
        handle: s?.handle ?? 'open',
        isBot: s?.isBot ?? false,
      })),
    };
  }

  private async startGame(): Promise<void> {
    if (!this.config) throw new Error('startGame before init');
    this.config.gameId = crypto.randomUUID();
    // Use the persisted per-game seed for the deck (makes the whole game
    // replayable); legacy configs without a seed fall back to a fresh UUID.
    const seed = this.config.seed ?? crypto.randomUUID();
    const { state, events } = createGame(this.config.format, seed, this.config.startDealer ?? 0);
    this.state = state;
    // Single choke point for personality assignment: every seating path (fill-bots,
    // /init players, rematch successor) funnels through startGame exactly once.
    this.assignPersonalities(seed);
    await this.persist(events); // persists config (with seed) + seats (with personality)
    this.broadcast(events);
    const cfg = dbConfig(this.env);
    if (cfg) {
      const g = this.gameRow(this.config.gameId);
      this.ctx.waitUntil(insertGame(cfg, g).catch((err) => console.error('insertGame failed', err)));
    }
    await this.runBots();
    await this.armTurnTimer();
  }

  /** Draw an INDEPENDENT personality for every seat lacking one (a game can have
   *  two Bolds). Keyed off the persisted game seed so the assignment replays.
   *  Assigns to ALL seats — a human seat that later flips botControlled (reconnect
   *  timeout or resign) then already carries a personality for the bot taking it
   *  over, which is exactly how the RATED path gets personalities. */
  private assignPersonalities(seed: string): void {
    let s = seedFrom(`${seed}|pers`);
    for (const i of SEATS) {
      const seat = this.seats[i];
      if (seat && seat.personality === undefined) {
        let v: number;
        [v, s] = nextFloat(s);
        seat.personality = PERSONALITY_POOL[Math.floor(v * PERSONALITY_POOL.length)]!;
      }
    }
  }

  // ---- timers ---------------------------------------------------------

  /** OPEN-socket liveness (hibernation-safe ground truth). A socket lingers in
   *  getWebSockets() in CLOSING state through its close handshake (100 ms+ under
   *  workerd — see Matchmaker.queue), so a plain .length over-counts a departed
   *  client and would wrongly keep a done table alive (or block its wipe). */
  private liveSocketCount(): number {
    return this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.READY_STATE_OPEN).length;
  }

  /** Grace before a done table's storage is reclaimed — past its own reconnect
   *  window and the rematch-handshake linger. */
  private teardownGraceMs(): number {
    return Math.max(TEARDOWN_GRACE_MS, (this.config?.timings.reconnectMs ?? 0) + 60_000);
  }

  /** Single-slot alarm multiplexer. Recomputes the idle-teardown deadline from
   *  current state on every (re)schedule — so every caller (armTurnTimer,
   *  webSocketClose, reconnect processing, resign, flush completion) keeps it in
   *  sync with zero extra call sites — then sets the alarm to the EARLIEST of the
   *  turn, reconnect, and teardown deadlines (or clears it when none remain). */
  private async scheduleAlarm(): Promise<void> {
    // idleDone is the ARM gate: intentionally LOOSER than the FIRE gate
    // provablyDone() — it omits the "no live reconnect window" check (cond. 6).
    // Arm-loose / fire-strict: a stale reconnect window only delays the wipe
    // (the alarm re-checks provablyDone() before deleting), never wrongly wipes.
    const idleDone =
      this.state !== null && this.state.winner !== null && this.flushedSeq === this.seq && this.liveSocketCount() === 0;
    if (idleDone) {
      if (this.doneSince === null) {
        this.doneSince = Date.now();
        await this.ctx.storage.put('doneSince', this.doneSince);
      }
      this.timers.teardown = this.doneSince + this.teardownGraceMs();
    } else {
      if (this.doneSince !== null) {
        this.doneSince = null;
        await this.ctx.storage.delete('doneSince');
      }
      this.timers.teardown = undefined;
    }
    await this.ctx.storage.put('timers', this.timers);
    const deadlines: number[] = [];
    if (this.timers.turn) deadlines.push(this.timers.turn.deadline);
    for (const d of Object.values(this.timers.reconnect)) if (typeof d === 'number') deadlines.push(d);
    if (typeof this.timers.teardown === 'number') deadlines.push(this.timers.teardown);
    if (deadlines.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  /** Teardown safety predicate (lifecycle.md §6). ALL must hold; when uncertain,
   *  KEEP data. Condition 4 (no flush in flight) is structural — teardown fires
   *  only from the alarm and condition 2 (flushedSeq === seq) is true only once
   *  the final waitUntil flush landed. Condition 5 (past grace) is the
   *  `deadline <= now` gate at the call site. */
  private provablyDone(): boolean {
    return (
      this.state !== null &&
      this.state.winner !== null && // 1: match over
      this.flushedSeq === this.seq && // 2: fully flushed
      this.liveSocketCount() === 0 && // 3: no live connections
      Object.values(this.timers.reconnect).every((d) => typeof d !== 'number') // 6: no live reconnect window
    );
  }

  /** Reset in-memory state to the fresh-ctor defaults after deleteAll(), so a
   *  request racing in post-teardown behaves exactly like a brand-new DO
   *  (config === null → no_such_table) instead of operating on stale memory whose
   *  backing storage is gone (which persistSeats would re-create as corrupt). */
  private resetInMemory(): void {
    this.config = null;
    this.seats = [null, null, null, null];
    this.state = null;
    this.seq = 0;
    this.timers = { reconnect: {} };
    this.flushedSeq = 0;
    this.rematchTableId = null;
    this.doneSince = null;
    this.emoteLast = {};
    this.rematchCreate = null;
    this.botsRunning = false;
  }

  private async armTurnTimer(): Promise<void> {
    if (!this.config || !this.state || this.state.winner !== null) {
      this.timers.turn = undefined;
      await this.scheduleAlarm();
      return;
    }
    const seat = this.state.turn;
    if (this.isBotSeat(seat)) {
      // Bots move via runBots, but a bot on turn must ALWAYS have a persisted
      // watchdog deadline (liveness invariant — see BOT_WATCHDOG_SLACK_MS).
      // Keep an existing matching entry (runBots armed it before its sleep);
      // arm a fresh one only if none matches this seat+seq.
      if (!(this.timers.turn && this.timers.turn.seat === seat && this.timers.turn.seq === this.seq)) {
        const botMs = this.config.timings.botMs ?? 0;
        this.timers.turn = { deadline: Date.now() + botMs + BOT_WATCHDOG_SLACK_MS, seat, seq: this.seq };
      }
    } else if (!(this.timers.turn && this.timers.turn.seat === seat && this.timers.turn.seq === this.seq)) {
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
        // Stalled human (turnMs elapsed) OR a bot-turn watchdog firing after
        // instance loss mid-runBots-sleep: either way, play exactly one move
        // for the stalled seat; runBots below resumes any remaining bot turns.
        const legal = legalMoves(this.state, turn.seat);
        const personality = PERSONALITIES[this.seats[turn.seat]?.personality ?? 'Sharp'];
        const seed = botDecisionSeed(this.config?.seed ?? this.config?.tableId ?? '', this.state, turn.seat);
        const move = chooseBotMove(viewFor(this.state, turn.seat), legal, personality, seed);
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
    await this.armTurnTimer(); // also persists timers + schedules next earliest deadline (incl. teardown)
    // Idle teardown — LAST, after any auto-play / bot takeover above (which would
    // have cleared timers.teardown via scheduleAlarm by resuming the match). Wipe
    // only a provably-done table whose grace has elapsed. deleteAll also clears
    // the alarm (compat_date 2026-06-01 >= 2026-02-24). resetInMemory makes a
    // post-teardown request behave like a fresh DO.
    const teardown = this.timers.teardown;
    if (typeof teardown === 'number' && teardown <= now && this.provablyDone()) {
      await this.ctx.storage.deleteAll();
      this.resetInMemory();
    }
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
        ? { seat: i, handle: s.handle, occupied: true, connected: s.connected, isBot: s.isBot, botControlled: s.botControlled, resigned: s.resigned }
        : { seat: i, handle: 'open', occupied: false, connected: false, isBot: false, botControlled: false, resigned: false };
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
    this.maybePersistBoundary(r.events);
    return null;
  }

  /** Fire-and-forget Postgres writes at hand boundaries. Gameplay never awaits these. */
  private maybePersistBoundary(events: GameEvent[]): void {
    const cfg = dbConfig(this.env);
    const gameId = this.config?.gameId;
    if (!cfg || !gameId) return;
    if (!events.some((e) => e.type === 'hand_scored' || e.type === 'match_won')) return;
    this.ctx.waitUntil(this.flushEvents(cfg, gameId).catch((err) => console.error('event flush failed', err)));
    const won = events.find((e) => e.type === 'match_won');
    if (won) {
      // Abandonment must be sampled synchronously at match end — finalizeMatch
      // runs after real network awaits, during which a deserter could reconnect.
      // Grace-window-lenient (product decision 2026-07-11): only a bot-taken-over
      // seat or a never-connected player is an abandoner; a disconnect still
      // inside the reconnect window at match end is not.
      const abandoned = SEATS.map((i) => {
        const s = this.seats[i];
        return s != null && !s.isBot && (s.botControlled || !s.everConnected);
      }) as [boolean, boolean, boolean, boolean];
      this.ctx.waitUntil(this.finalizeMatch(cfg, gameId, won.team, abandoned).catch((err) => console.error('finalize failed', err)));
    }
  }

  /** Flush every not-yet-flushed ev:<seq> batch, then PRUNE the flushed keys.
   *  flushedSeq only advances on success, so a failed flush is retried at the
   *  next boundary for free — and, having thrown before the prune, leaves every
   *  ev: key intact for that retry. */
  private async flushEvents(cfg: DbConfig, gameId: string): Promise<void> {
    const from = this.flushedSeq;
    const stored = await this.ctx.storage.list<unknown>({ prefix: 'ev:' });
    const rows: { seq: number; events: unknown }[] = [];
    for (const [key, events] of stored) {
      const seq = Number(key.slice(3));
      if (seq > from) rows.push({ seq, events });
    }
    if (rows.length === 0) return;
    rows.sort((a, b) => a.seq - b.seq);
    await insertGameEvents(cfg, gameId, rows);
    // Advance + PERSIST flushedSeq BEFORE deleting anything: the retry invariant
    // is that flushedSeq only moves on a durable Postgres write. If the insert
    // above threw we never reach here and every ev: key survives for the next
    // boundary's retry (all rows still seq > flushedSeq). Order is load-bearing.
    this.flushedSeq = rows[rows.length - 1]!.seq;
    await this.ctx.storage.put('flushedSeq', this.flushedSeq);
    // PRUNE: delete every ev: key now durable in Postgres (seq <= flushedSeq).
    // Built from the PRE-flush `stored` snapshot, so a batch persist()ed DURING
    // this flush's network await (seq > flushedSeq, absent from `stored`) can
    // never be deleted — the unflushed log stays complete. A crash between the
    // put above and here is self-healing: the next real flush re-prunes the
    // residue. Also shrinks the O(n) re-list to unflushed-only.
    const pruned = [...stored.keys()].filter((key) => Number(key.slice(3)) <= this.flushedSeq);
    if (pruned.length > 0) await this.ctx.storage.delete(pruned);
    // TEARDOWN arm: if this flush just completed the final batch of a finished,
    // empty table, arm the idle-teardown alarm now — nothing else will (a done
    // table has no turn/reconnect deadline). scheduleAlarm recomputes the
    // teardown deadline from current state and no-ops if a client is still OPEN.
    // A persistently-FAILED final flush (flushedSeq !== seq after match_won, with
    // no further hand boundary to re-trigger a flush) never reaches here, so
    // idleDone stays false and that table is intentionally NEVER torn down —
    // keep-data: its unflushed ev: log outlives the leak rather than risk loss.
    if (this.state && this.state.winner !== null) await this.scheduleAlarm();
  }

  private async finalizeMatch(
    cfg: DbConfig,
    gameId: string,
    winnerTeam: 0 | 1,
    abandoned: [boolean, boolean, boolean, boolean],
  ): Promise<void> {
    if (!this.config) return;
    // Phases fail independently: a transient failure in one write must not
    // skip the others — finalize runs exactly once per match.
    await finishGame(cfg, this.gameRow(gameId), winnerTeam).catch((err) => console.error('finishGame failed', err));
    const context = this.config.rated ? 'ranked' : this.seats.some((s) => s?.isBot) ? 'bot' : 'private';
    const results: Promise<void>[] = [];
    for (const i of SEATS) {
      const s = this.seats[i];
      if (!s || s.isBot || s.playerId === null) continue;
      results.push(
        recordResult(cfg, {
          userId: s.playerId,
          handle: s.handle,
          isAnonymous: s.anon,
          context,
          won: i % 2 === winnerTeam,
        }).catch((err) => console.error('recordResult failed', err)),
      );
    }
    await Promise.all(results);

    if (this.config.rated && (this.config.format === 3 || this.config.format === 6)) {
      await this.applyRatedUpdates(cfg, this.config.format, winnerTeam, abandoned).catch((err) =>
        console.error('applyRatedUpdates failed', err),
      );
    }
  }

  /** Spec §2.3 + §5: per-player Glicko-2 vs the pooled opposing pair;
   *  abandoned = bot took over the seat (or it never connected) at match end
   *  -> rated loss, partner frozen.
   *  `abandoned` is snapshotted synchronously at match_won detection (see
   *  maybePersistBoundary) — never re-read live here, or a deserter
   *  reconnecting during finalizeMatch's awaits would erase abandonment. */
  private async applyRatedUpdates(
    cfg: DbConfig,
    format: 3 | 6,
    winnerTeam: 0 | 1,
    abandoned: [boolean, boolean, boolean, boolean],
  ): Promise<void> {
    const ids = SEATS.map((i) => this.seats[i]?.playerId ?? null);
    if (ids.some((id) => id === null)) return; // ranked tables are always 4 humans; bail if not
    const ratings = await Promise.all(
      ids.map((id) => getRating(cfg, id as string, format).then((r) => r ?? DEFAULT_RATING)),
    );
    const playerAt = (i: 0 | 1 | 2 | 3): RatedPlayer => ({
      userId: ids[i] as string,
      rating: ratings[i]!,
      abandoned: abandoned[i],
    });
    const teams: [[RatedPlayer, RatedPlayer], [RatedPlayer, RatedPlayer]] = [
      [playerAt(0), playerAt(2)], // team 0 = seats 0,2 (engine teamOf = seat % 2)
      [playerAt(1), playerAt(3)],
    ];
    const updates = ratedMatchUpdate(teams, winnerTeam);
    await Promise.all(
      updates
        .filter((u): u is { userId: string; rating: NonNullable<(typeof u)['rating']> } => u.rating !== null)
        .map((u) =>
          applyRatingUpdate(cfg, u.userId, format, u.rating).catch((err) =>
            console.error('applyRatingUpdate failed', err),
          ),
        ),
    );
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
    const found = this.seats[seat];
    if (found?.resigned) return Response.json({ error: 'resigned' }, { status: 403 });

    for (const old of this.ctx.getWebSockets(String(seat))) old.close(4000, 'replaced');

    const s = this.seats[seat];
    if (s) {
      s.connected = true;
      s.everConnected = true;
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
    // Post-match reconnect: armTurnTimer above ran BEFORE acceptWebSocket (this
    // socket not yet in getWebSockets()), so on a finished table it may have
    // (re)armed idle-teardown against a stale grace clock. Re-run the scheduler
    // now that this OPEN socket is live to clear doneSince/teardown.
    if (this.state && this.state.winner !== null) void this.scheduleAlarm();

    this.send(server, this.msgFor(seat as Seat, null));
    // Liveness kick: if the instance was lost mid-runBots-sleep (bot on turn,
    // no loop alive), a returning client heals the game immediately instead of
    // waiting out the watchdog alarm. botsRunning makes this a no-op when the
    // loop is healthy.
    if (this.state && this.state.winner === null && this.isBotSeat(this.state.turn) && !this.botsRunning) {
      this.ctx.waitUntil(
        this.runBots()
          .then(() => this.armTurnTimer())
          .catch((err) => console.error('welcome bot kick failed', err)),
      );
    }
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
    if (msg.type === 'rematch') {
      await this.handleRematch(ws);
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
    // The deal keeps passing between matches: the successor's first dealer is the
    // seat after this match's last dealer, so a rematch changes who deals/leads
    // (createGame resets to seat 0 without this).
    const startDealer = nextSeat(this.state?.dealer ?? 0);
    const stub = this.env.GAME_TABLE_V2.get(this.env.GAME_TABLE_V2.idFromName(successorId));
    const created = await stub.fetch('https://do/init', {
      method: 'POST',
      body: JSON.stringify({
        tableId: successorId,
        format: cfg.format,
        rated: cfg.rated,
        timings: cfg.timings,
        startDealer,
        players,
      }),
    });
    if (!created.ok) return null;
    this.rematchTableId = successorId;
    await this.ctx.storage.put('rematchTableId', successorId);
    return successorId;
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat } = ws.deserializeAttachment() as Attachment;
    const remaining = this.ctx.getWebSockets(String(seat)).filter((w) => w !== ws);
    if (remaining.length > 0) return; // this socket was replaced; seat still connected
    const s = this.seats[seat];
    if (!s) return;
    s.connected = false;
    if (this.config && this.state && this.state.winner === null && !s.isBot && !s.resigned) {
      this.timers.reconnect[seat] = Date.now() + this.config.timings.reconnectMs;
    }
    // Always (re)schedule: on a live match this commits the reconnect window just
    // set; on a FINISHED table this is where the idle-teardown alarm first arms
    // once the last OPEN socket is gone (a done table carries no turn/reconnect
    // deadline otherwise). liveSocketCount() ignores this socket — it is
    // CLOSING/CLOSED here, not OPEN.
    await this.scheduleAlarm();
    await this.persistSeats();
    this.broadcastSeats();
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
