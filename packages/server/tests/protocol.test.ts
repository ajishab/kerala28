import { describe, it, expect } from 'vitest';
import { EMOTE_KINDS, MAX_MSG_BYTES, parseClientMsg } from '../src/protocol';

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

  it('accepts exactly the six fixed emote kinds', () => {
    expect(EMOTE_KINDS).toEqual(['clap', 'laugh', 'cry', 'angry', 'wow', 'nice']);
    for (const kind of EMOTE_KINDS) {
      expect(parseClientMsg(JSON.stringify({ type: 'emote', kind }))).toEqual({ type: 'emote', kind });
    }
  });

  it('rejects unknown, missing, and non-string emote kinds (no free-form channel)', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'emote' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 'gg wp' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 'CLAP' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: 7 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ type: 'emote', kind: null }))).toBeNull();
  });

  it('accepts the bare rematch request', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'rematch' }))).toEqual({ type: 'rematch' });
  });

  it('accepts the second-bid moves (RAISE carries its value; DECLINE is bare)', () => {
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'RAISE', seat: 1, value: 24 } }))).toEqual({
      type: 'move',
      move: { type: 'RAISE', seat: 1, value: 24 },
    });
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'DECLINE', seat: 3 } }))).toEqual({
      type: 'move',
      move: { type: 'DECLINE', seat: 3 },
    });
    // still rejects a bad seat on the new types (shape guard unchanged)
    expect(parseClientMsg(JSON.stringify({ type: 'move', move: { type: 'DECLINE', seat: 9 } }))).toBeNull();
  });
});
