import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

export const PROTOCOL_VERSION = 1;
export const MAX_MSG_BYTES = 4096;

/** Fixed emote vocabulary (spec §1.6/§4): a closed 6-kind enum is the ONLY
 *  in-game communication channel — no free-form text can ever cross the wire. */
export const EMOTE_KINDS = ['clap', 'laugh', 'cry', 'angry', 'wow', 'nice'] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];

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

export type ClientMsg =
  | { type: 'move'; move: Move }
  | { type: 'resync' }
  | { type: 'ping' }
  | { type: 'emote'; kind: EmoteKind }
  | { type: 'rematch' };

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

const MOVE_TYPES = new Set(['BID', 'PASS', 'REDEAL', 'SET_TRUMP', 'CALL_TRUMP', 'PLAY', 'RAISE', 'DECLINE']);

/** Shape guard only — the engine's applyMove re-validates every rule. The
 *  server overwrites move.seat from the socket attachment regardless. */
export function parseClientMsg(data: string | ArrayBuffer): ClientMsg | null {
  if (typeof data !== 'string' || data.length > MAX_MSG_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.type === 'resync') return { type: 'resync' };
  if (m.type === 'ping') return { type: 'ping' };
  if (m.type === 'rematch') return { type: 'rematch' };
  if (m.type === 'emote' && typeof m.kind === 'string' && (EMOTE_KINDS as readonly string[]).includes(m.kind)) {
    return { type: 'emote', kind: m.kind as EmoteKind };
  }
  if (m.type === 'move' && m.move && typeof m.move === 'object') {
    const mv = m.move as Record<string, unknown>;
    const seatOk = typeof mv.seat === 'number' && Number.isInteger(mv.seat) && mv.seat >= 0 && mv.seat <= 3;
    if (typeof mv.type === 'string' && MOVE_TYPES.has(mv.type) && seatOk) {
      return { type: 'move', move: m.move as Move };
    }
  }
  return null;
}
