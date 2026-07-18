import type { GameEvent, Move, Seat, SeatView } from '@kerala28/engine';

/** Client-side mirror of packages/server/src/protocol.ts. The type-parity
 *  test (tests/type-parity.test.ts) makes any drift a typecheck failure. */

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

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isSeat = (x: unknown): x is Seat => x === 0 || x === 1 || x === 2 || x === 3;
const isEmoteKind = (x: unknown): x is EmoteKind =>
  typeof x === 'string' && (EMOTE_KINDS as readonly string[]).includes(x);

function isSeatInfoArray(x: unknown): boolean {
  return Array.isArray(x) && x.every((s) => isObj(s) && isSeat(s.seat) && typeof s.handle === 'string');
}

/** Runtime shape guard for inbound frames. Deep-checks the discriminant and
 *  every field the client dereferences unconditionally; nested game payloads
 *  (SeatView, GameEvent, Move) are trusted — they come from the same
 *  TypeScript source of truth, enforced by the type-parity test. */
export function parseServerMsg(data: unknown): ServerMsg | null {
  if (typeof data !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(raw) || typeof raw.v !== 'number') return null;
  switch (raw.type) {
    case 'state':
      return isObj(raw.view) && isSeatInfoArray(raw.seats) && Array.isArray(raw.legal)
        ? (raw as unknown as ServerMsg)
        : null;
    case 'events':
      return Array.isArray(raw.events) && isObj(raw.view) && isSeatInfoArray(raw.seats) && Array.isArray(raw.legal)
        ? (raw as unknown as ServerMsg)
        : null;
    case 'seats':
      return isSeatInfoArray(raw.seats) ? (raw as unknown as ServerMsg) : null;
    case 'error':
      return typeof raw.code === 'string' ? (raw as unknown as ServerMsg) : null;
    case 'matched':
      return typeof raw.tableId === 'string' && isSeat(raw.seat) ? (raw as unknown as ServerMsg) : null;
    case 'pong':
      return raw as unknown as ServerMsg;
    case 'emote':
      return isSeat(raw.seat) && isEmoteKind(raw.kind) ? (raw as unknown as ServerMsg) : null;
    case 'rematch':
      return typeof raw.tableId === 'string' ? (raw as unknown as ServerMsg) : null;
    case 'notice':
      return isSeat(raw.seat) && typeof raw.handle === 'string' && typeof raw.prevHandle === 'string'
        ? (raw as unknown as ServerMsg)
        : null;
    default:
      return null;
  }
}

/** Outbound frames. The server overwrites move.seat with the socket's real
 *  seat; we still populate it because the server's shape guard requires an
 *  integer 0–3 there. */
export const clientMove = (move: Move): string => JSON.stringify({ type: 'move', move } satisfies ClientMsg);
export const clientResync = (): string => JSON.stringify({ type: 'resync' } satisfies ClientMsg);
export const clientPing = (): string => JSON.stringify({ type: 'ping' } satisfies ClientMsg);
export const clientEmote = (kind: EmoteKind): string => JSON.stringify({ type: 'emote', kind } satisfies ClientMsg);
export const clientRematch = (): string => JSON.stringify({ type: 'rematch' } satisfies ClientMsg);
