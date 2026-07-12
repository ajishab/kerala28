import type { Seat } from '@kerala28/engine';
import type { ServerMsg } from './protocol';
import type { SocketStatus } from './socket';

/** Pure reducer for the queue screen. 'matched' is terminal — the server
 *  closes the socket 1000 "matched" immediately after the frame, and that
 *  close must not regress the state. */

export type QueueUiState =
  | { kind: 'connecting' }
  | { kind: 'waiting'; since: number }
  | { kind: 'matched'; tableId: string; seat: Seat }
  | { kind: 'failed'; reason: 'requeued' | 'closed' };

export const initialQueueState: QueueUiState = { kind: 'connecting' };

export type QueueInput =
  | { kind: 'msg'; msg: ServerMsg }
  | { kind: 'status'; status: SocketStatus; at: number };

export function reduceQueue(s: QueueUiState, input: QueueInput): QueueUiState {
  if (s.kind === 'matched') return s;
  if (input.kind === 'msg') {
    return input.msg.type === 'matched' ? { kind: 'matched', tableId: input.msg.tableId, seat: input.msg.seat } : s;
  }
  const st = input.status;
  if (st.kind === 'open') return s.kind === 'waiting' ? s : { kind: 'waiting', since: input.at };
  if (st.kind === 'terminal') {
    if (st.reason === 'matched') return s; // the msg variant already handled it
    if (st.reason === 'closed') return s; // our own deliberate teardown
    if (st.reason === 'requeued') return { kind: 'failed', reason: 'requeued' };
    return { kind: 'failed', reason: 'closed' };
  }
  return s; // connecting/reconnecting keep the current display
}
