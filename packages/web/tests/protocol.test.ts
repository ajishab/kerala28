import { describe, expect, it } from 'vitest';
import { clientEmote, clientMove, clientPing, clientRematch, clientResync, parseServerMsg } from '../src/protocol';

const frame = (o: unknown): string => JSON.stringify(o);

describe('parseServerMsg accepts all six variants', () => {
  const view = { seat: 0, phase: 'bidding' };
  const seats = [{ seat: 0, handle: 'You', occupied: true, connected: true, isBot: false, botControlled: false }];

  it('state', () => {
    const m = parseServerMsg(frame({ type: 'state', v: 1, view, seats, legal: [] }));
    expect(m?.type).toBe('state');
  });
  it('events', () => {
    const m = parseServerMsg(frame({ type: 'events', v: 1, events: [{ type: 'passed', seat: 1 }], view, seats, legal: [] }));
    expect(m?.type).toBe('events');
  });
  it('seats', () => {
    expect(parseServerMsg(frame({ type: 'seats', v: 1, seats }))?.type).toBe('seats');
  });
  it('error', () => {
    const m = parseServerMsg(frame({ type: 'error', v: 1, code: 'not_your_turn' }));
    expect(m).toEqual({ type: 'error', v: 1, code: 'not_your_turn' });
  });
  it('matched', () => {
    const m = parseServerMsg(frame({ type: 'matched', v: 1, tableId: 'uuid-1', seat: 2 }));
    expect(m).toEqual({ type: 'matched', v: 1, tableId: 'uuid-1', seat: 2 });
  });
  it('pong', () => {
    expect(parseServerMsg(frame({ type: 'pong', v: 1 }))).toEqual({ type: 'pong', v: 1 });
  });
  it('keeps a mismatched v (the reducer latches protocolSkew from it)', () => {
    expect(parseServerMsg(frame({ type: 'pong', v: 2 }))).toEqual({ type: 'pong', v: 2 });
  });
  it('emote', () => {
    const m = parseServerMsg(frame({ type: 'emote', v: 1, seat: 2, kind: 'clap' }));
    expect(m).toEqual({ type: 'emote', v: 1, seat: 2, kind: 'clap' });
  });
  it('rematch', () => {
    const m = parseServerMsg(frame({ type: 'rematch', v: 1, tableId: 'abc-123' }));
    expect(m).toEqual({ type: 'rematch', v: 1, tableId: 'abc-123' });
  });
  it('notice', () => {
    const m = parseServerMsg(frame({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' }));
    expect(m).toEqual({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' });
  });
});

describe('parseServerMsg rejects garbage', () => {
  it.each([
    ['non-string', 123 as unknown],
    ['binary-ish', new ArrayBuffer(4) as unknown],
    ['not json', 'nope{' as unknown],
    ['null json', 'null' as unknown],
    ['unknown type', frame({ type: 'shrug', v: 1 })],
    ['missing v', frame({ type: 'pong' })],
    ['state without view', frame({ type: 'state', v: 1, seats: [], legal: [] })],
    ['state without legal', frame({ type: 'state', v: 1, view: {}, seats: [] })],
    ['events without events', frame({ type: 'events', v: 1, view: {}, seats: [], legal: [] })],
    ['seats with bad seat entries', frame({ type: 'seats', v: 1, seats: [{ seat: 9 }] })],
    ['error without code', frame({ type: 'error', v: 1 })],
    ['matched with bad seat', frame({ type: 'matched', v: 1, tableId: 't', seat: 4 })],
    ['emote with a free-form kind', frame({ type: 'emote', v: 1, seat: 2, kind: 'hello there' })],
    ['emote with a bad seat', frame({ type: 'emote', v: 1, seat: 9, kind: 'clap' })],
    ['emote without a kind', frame({ type: 'emote', v: 1, seat: 2 })],
    ['rematch without tableId', frame({ type: 'rematch', v: 1 })],
    ['notice with a bad seat', frame({ type: 'notice', v: 1, seat: 9, handle: 'Late', prevHandle: 'Bot' })],
    ['notice missing prevHandle', frame({ type: 'notice', v: 1, seat: 1, handle: 'Late' })],
  ])('%s → null', (_name, data) => {
    expect(parseServerMsg(data)).toBeNull();
  });
});

describe('client frame builders emit exact wire JSON', () => {
  it('move (seat included — the server shape guard requires it, then overwrites it)', () => {
    expect(clientMove({ type: 'PLAY', seat: 0, card: 'JS' })).toBe(
      '{"type":"move","move":{"type":"PLAY","seat":0,"card":"JS"}}',
    );
  });
  it('resync and ping', () => {
    expect(clientResync()).toBe('{"type":"resync"}');
    expect(clientPing()).toBe('{"type":"ping"}');
  });
  it('emote', () => {
    expect(clientEmote('nice')).toBe('{"type":"emote","kind":"nice"}');
  });
  it('rematch', () => {
    expect(clientRematch()).toBe('{"type":"rematch"}');
  });
});
