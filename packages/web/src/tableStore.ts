import type { CardId, GameEvent, HandResult, Move, Seat, SeatView } from '@kerala28/engine';
import { PROTOCOL_VERSION, type EmoteKind, type SeatInfo, type ServerMsg } from './protocol';
import { replayStep, type ReplayAction } from './replay';

/** The correctness core: one pure reducer. Laws L1–L6 (see tests) keep every
 *  realtime failure mode — zombie sockets, missed frames, rejected moves,
 *  version skew — from corrupting what the player sees. The server snapshot
 *  is the ONLY source of game truth; events feed the cue queue and nothing
 *  else. */

export const MAX_CUES = 20;
export const RECONNECT_PILL_DELAY_MS = 1_500;

/** Hard cap on the emote lane. Newest-per-seat replacement bounds it at 4 in
 *  practice; the slice is a belt-and-braces drop-oldest guarantee. */
export const MAX_EMOTES = 8;

/** History bound: last N completed hands (a format-6 match is ~11 hands typical). */
export const MAX_HISTORY_HANDS = 12;

/** One completed trick, reconstructed from public `played` events — the
 *  snapshot has already moved past the trick by the time trick_won arrives. */
export interface TrickRecord {
  plays: { seat: Seat; card: CardId }[];
  winner: Seat;
  points: number;
}

export interface HandRecord {
  result: HandResult;
  tricks: TrickRecord[];
}

export interface Cue {
  id: number;
  event: GameEvent;
  /** For a `trick_won` event only: the TrickRecord snapshotted onto THIS cue
   *  at the moment it was created (same reducer fold that builds it for
   *  `history.tricks`). Immutable for the cue's lifetime — painting a held
   *  trick must read this, never the scalar `TableUiState.lastTrick` field,
   *  which is overwritten by every later trick_won regardless of whether an
   *  earlier trick's cue has been dismissed yet (bot bursts routinely queue
   *  several trick_won cues before the first one's hold finishes). */
  trick?: TrickRecord;
}

export interface EmoteCue {
  id: number;
  seat: Seat;
  kind: EmoteKind;
}

export interface ToastItem {
  id: number;
  code: string;
}

export type ConnPhase = 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed';

export interface TableUiState {
  epoch: number;
  conn: ConnPhase;
  reconnectingSince: number | null;
  view: SeatView | null;
  seats: SeatInfo[] | null;
  legal: Move[];
  pending: Move | null;
  cues: Cue[];
  emotes: EmoteCue[];
  /** L7 derived presentation state — accumulated BESIDE the snapshot, never
   *  instead of it. trickPlays: the trick in progress; lastTrick: the most
   *  recently completed trick (bookkeeping only — TrickArea does NOT read
   *  this for rendering; see `Cue.trick`, which snapshots the record onto
   *  the owning cue so a later trick_won can never overwrite what an
   *  earlier, still-queued trick_won cue paints); history: the in-session
   *  record the SidePanel shows ("since you joined" — a reload starts it
   *  fresh; the welcome snapshot has no backlog). */
  trickPlays: { seat: Seat; card: CardId }[];
  lastTrick: TrickRecord | null;
  history: { hands: HandRecord[]; tricks: TrickRecord[] };
  /** R4 replay selection: index into replayList(history) or null = live.
   *  Pure presentation — never delays or mutates snapshot application.
   *  Cleared by ANY events frame (so a stale index across a history
   *  mutation is unrepresentable), by any state resync, and locked out
   *  while `legal` offers a move (your-turn rule). */
  replay: number | null;
  /** Successor table announced by the server's rematch broadcast; Table
   *  navigates when this becomes non-null. */
  rematchTableId: string | null;
  /** Latched when the server said same-seats is impossible — MatchEnd
   *  relabels its button to the honest new-table fallback. */
  rematchUnavailable: boolean;
  toasts: ToastItem[];
  turnAnchor: { seat: Seat; at: number } | null;
  protocolSkew: boolean;
  nextId: number;
}

export const initialTableState: TableUiState = {
  epoch: 0,
  conn: 'connecting',
  reconnectingSince: null,
  view: null,
  seats: null,
  legal: [],
  pending: null,
  cues: [],
  emotes: [],
  trickPlays: [],
  lastTrick: null,
  history: { hands: [], tricks: [] },
  replay: null,
  rematchTableId: null,
  rematchUnavailable: false,
  toasts: [],
  turnAnchor: null,
  protocolSkew: false,
  nextId: 1,
};

export type TableInput =
  | { kind: 'msg'; epoch: number; at: number; msg: ServerMsg }
  | { kind: 'conn'; epoch: number; at: number; status: 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' }
  | { kind: 'moveSent'; move: Move }
  | { kind: 'cueDone'; id: number }
  | { kind: 'emoteDone'; id: number }
  | { kind: 'replay'; action: ReplayAction }
  | { kind: 'toastExpired'; id: number };

export function reduceTable(s: TableUiState, input: TableInput): TableUiState {
  switch (input.kind) {
    case 'conn': {
      if (input.epoch < s.epoch) return s; // L1: stale socket
      const epoch = Math.max(s.epoch, input.epoch);
      switch (input.status) {
        case 'open':
          // L4: anything in flight on the previous socket is gone; the welcome
          // snapshot that follows this status is the truth.
          return { ...s, epoch, conn: 'open', reconnectingSince: null, pending: null };
        case 'reconnecting':
          return {
            ...s,
            epoch,
            conn: 'reconnecting',
            pending: null,
            reconnectingSince: s.conn === 'reconnecting' ? s.reconnectingSince : input.at,
          };
        case 'connecting':
          // Retry attempts keep the table rendered (G3); only a first-ever
          // connect shows the joining state.
          return { ...s, epoch, conn: s.view === null && s.conn !== 'reconnecting' ? 'connecting' : s.conn };
        case 'replaced':
          return { ...s, epoch, conn: 'replaced', reconnectingSince: null, pending: null };
        case 'closed':
          return { ...s, epoch, conn: 'closed' };
      }
      return s; // unreachable — exhaustive above
    }
    case 'msg': {
      if (input.epoch < s.epoch) return s; // L1
      const base = input.epoch > s.epoch ? { ...s, epoch: input.epoch } : s;
      return applyMsg(base, input.msg, input.at);
    }
    case 'moveSent':
      return { ...s, pending: input.move };
    case 'cueDone':
      return { ...s, cues: s.cues.filter((c) => c.id !== input.id) };
    case 'emoteDone':
      return { ...s, emotes: s.emotes.filter((e) => e.id !== input.id) };
    case 'replay': {
      if (s.legal.length > 0) return s.replay === null ? s : { ...s, replay: null }; // your-turn lockout
      const len = s.history.hands.reduce((n, h) => n + h.tricks.length, 0) + s.history.tricks.length;
      const replay = replayStep(len, s.replay, input.action);
      return replay === s.replay ? s : { ...s, replay };
    }
    case 'toastExpired':
      return { ...s, toasts: s.toasts.filter((t) => t.id !== input.id) };
  }
}

function applyMsg(s: TableUiState, msg: ServerMsg, at: number): TableUiState {
  const protocolSkew = msg.v !== PROTOCOL_VERSION ? true : s.protocolSkew; // L6: latch
  switch (msg.type) {
    case 'state':
      return {
        ...s,
        protocolSkew,
        view: msg.view,
        seats: msg.seats,
        legal: msg.legal, // L2: replaced wholesale
        pending: null, // L4
        replay: null,
        turnAnchor: nextAnchor(s, msg.view, at),
        trickPlays: msg.view.trick.map((p) => ({ seat: p.seat, card: p.card })),
      };
    case 'events': {
      let nextId = s.nextId;
      // L7: derived history — never touches view/seats/legal (still replaced
      // wholesale below). A SINGLE fold in event order (not two passes) so a
      // bot-burst frame carrying several tricks — e.g.
      // [played, trick_won, played, played, played, trick_won] — attaches
      // each trick_won's OWN record to its OWN cue as it's created. That
      // record then travels immutably with the cue; it is never read back
      // off a scalar field that a later trick in the same or a subsequent
      // frame could overwrite while the earlier cue is still queued.
      let trickPlays = s.trickPlays;
      let lastTrick = s.lastTrick;
      let history = s.history;
      const added: Cue[] = [];
      for (const event of msg.events) {
        if (event.type === 'played') {
          trickPlays = [...trickPlays, { seat: event.seat, card: event.card }];
          added.push({ id: nextId++, event });
        } else if (event.type === 'trick_won') {
          const trick: TrickRecord = { plays: trickPlays, winner: event.seat, points: event.points };
          lastTrick = trick;
          history = { ...history, tricks: [...history.tricks, trick] };
          trickPlays = [];
          added.push({ id: nextId++, event, trick });
        } else if (event.type === 'hand_scored') {
          history = {
            hands: [...history.hands, { result: event.result, tricks: history.tricks }].slice(-MAX_HISTORY_HANDS),
            tricks: [],
          };
          trickPlays = [];
          added.push({ id: nextId++, event });
        } else {
          added.push({ id: nextId++, event });
        }
      }
      const cues = [...s.cues, ...added].slice(-MAX_CUES); // L3: bounded, drop-oldest
      return {
        ...s,
        protocolSkew,
        view: msg.view,
        seats: msg.seats,
        legal: msg.legal,
        pending: null,
        cues,
        nextId,
        replay: msg.events.length > 0 ? null : s.replay,
        turnAnchor: nextAnchor(s, msg.view, at),
        trickPlays,
        lastTrick,
        history,
      };
    }
    case 'seats':
      return { ...s, protocolSkew, seats: msg.seats };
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
    case 'pong':
      return protocolSkew === s.protocolSkew ? s : { ...s, protocolSkew };
    case 'matched':
      return s; // queue-only frame; ignore on a table socket
    case 'emote': {
      // Ephemeral cue only (Global Constraint): view/seats/legal/pending are
      // untouched. Newest-per-seat replacement — SeatBadge shows one bubble
      // per seat, so a superseded cue must not resurrect after the newer
      // one's auto-clear.
      const cue: EmoteCue = { id: s.nextId, seat: msg.seat, kind: msg.kind };
      const emotes = [...s.emotes.filter((e) => e.seat !== msg.seat), cue].slice(-MAX_EMOTES);
      return { ...s, protocolSkew, emotes, nextId: s.nextId + 1 };
    }
    case 'rematch':
      return { ...s, protocolSkew, rematchTableId: msg.tableId };
  }
}

/** L5: reset the anchor only when the turn "moment" changes. A resync of the
 *  same moment keeps the anchor so reconnects don't restart the countdown. */
function nextAnchor(s: TableUiState, view: SeatView, at: number): { seat: Seat; at: number } | null {
  if (view.phase === 'match_complete') return null;
  const sameMoment =
    s.turnAnchor !== null &&
    s.view !== null &&
    s.view.turn === view.turn &&
    s.view.phase === view.phase &&
    s.view.handNumber === view.handNumber &&
    s.view.trick.length === view.trick.length;
  return sameMoment ? s.turnAnchor : { seat: view.turn, at };
}
