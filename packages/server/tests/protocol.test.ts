import { describe, it, expect } from 'vitest';
import { MAX_MSG_BYTES, parseClientMsg } from '../src/protocol';

describe('parseClientMsg', () => {
  it('accepts the three client message shapes', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'ping' }))).toEqual({ type: 'ping' });
    expect(parseClientMsg(JSON.stringify({ type: 'resync' }))).toEqual({ type: 'resync' });
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'BID', seat: 1, value: 15 } }))).toEqual({
      type: 'move',
      move: { type: 'BID', seat: 1, value: 15 },
    });
  });

  it('rejects garbage, binary, unknown types, and malformed moves', () => {
    expect(parseClientMsg('not json')).toBeNull();
    expect(parseClientMsg(new ArrayBuffer(8))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'hack' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'EXPLODE', seat: 0 } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'BID', seat: 9 } }))).toBeNull();
    expect(parseClientMsg('"x"'.padEnd(MAX_MSG_BYTES + 10, ' '))).toBeNull();
  });
});
