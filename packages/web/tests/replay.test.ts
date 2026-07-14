import { describe, expect, it } from 'vitest';
import { replayList, replayStep } from '../src/replay';
import { initialTableState, reduceTable, type HandRecord, type TableUiState, type TrickRecord } from '../src/tableStore';
import { eventsMsg, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

const t = (winner: 0 | 1 | 2 | 3, points: number): TrickRecord => ({
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner,
  points,
});
const hand1: HandRecord = { result: { hand: 1, bidder: 1, bid: 16, points: 15, made: false, delta: -1, cot: false }, tricks: [t(0, 6), t(1, 3)] };

describe('replayStep — the pure machine', () => {
  it('live is null; empty history can never enter', () => {
    for (const a of ['first', 'prev', 'next', 'last', 'live'] as const) expect(replayStep(0, null, a)).toBeNull();
    expect(replayStep(0, 2, 'prev')).toBeNull();
  });
  it('entering from live: prev/last land on the newest trick, first on the oldest', () => {
    expect(replayStep(5, null, 'prev')).toBe(4);
    expect(replayStep(5, null, 'last')).toBe(4);
    expect(replayStep(5, null, 'first')).toBe(0);
  });
  it('next from live stays live; next past the end returns to live', () => {
    expect(replayStep(5, null, 'next')).toBeNull();
    expect(replayStep(5, 4, 'next')).toBeNull();
    expect(replayStep(5, 2, 'next')).toBe(3);
  });
  it('prev clamps at the oldest; live always exits', () => {
    expect(replayStep(5, 0, 'prev')).toBe(0);
    expect(replayStep(5, 3, 'live')).toBeNull();
  });
  it('stale selection clamps defensively', () => {
    expect(replayStep(3, 9, 'prev')).toBe(1);
    expect(replayStep(3, 9, 'next')).toBeNull();
  });
});

describe('replayList — chronological flatten', () => {
  it('hands first (their own hand numbers, 1-based trick index), then the in-progress hand', () => {
    const list = replayList({ hands: [hand1], tricks: [t(2, 5)] }, 2);
    expect(list.map((e) => [e.hand, e.index])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(list[2]!.trick.winner).toBe(2);
  });
  it('the trick in progress is absent — replayList only sees completed tricks', () => {
    expect(replayList({ hands: [], tricks: [] }, 1)).toEqual([]);
  });
});

// ---- reducer laws (state lives in tableStore — Architecture decision) ----

function seeded(): TableUiState {
  let s = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  // not our turn: legal empty — replay may enter
  s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView({ turn: 2 }), []) });
  return { ...s, history: { hands: [hand1], tricks: [t(2, 5)] } };
}

describe('replay in the table reducer', () => {
  it('is additive: initial state is live', () => {
    expect(initialTableState.replay).toBeNull();
  });

  it('steps through the recorded session (prev enters at the newest trick)', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBe(2);
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBe(1);
    s = reduceTable(s, { kind: 'replay', action: 'next' });
    expect(s.replay).toBe(2);
    s = reduceTable(s, { kind: 'replay', action: 'next' });
    expect(s.replay).toBeNull(); // past the end → live
  });

  it('YOUR-TURN LOCKOUT: with any legal move on offer, replay input cannot enter', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: stateMsg(playingView(), playingLegal) });
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBeNull();
  });

  it('LIVE FRAME WHILE BROWSING: any events frame snaps back to live AND still records', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'first' });
    expect(s.replay).toBe(0);
    // afterReveal belongs to SeatView.trick entries only (redact.ts); the engine's
    // 'played' GameEvent has no such field — adding it fails typecheck.
    const view = playingView({ turn: 3, trick: [{ seat: 2, card: '8C', afterReveal: false }] });
    s = reduceTable(s, {
      kind: 'msg',
      epoch: 1,
      at: 2,
      msg: eventsMsg([{ type: 'played', seat: 2, card: '8C' }], view, []),
    });
    expect(s.replay).toBeNull(); // snapped back
    expect(s.trickPlays).toEqual([{ seat: 2, card: '8C' }]); // recording never paused
    expect(s.view).toBe(view); // snapshot applied wholesale, untouched by replay
  });

  it('a resync (state frame) also lands on live', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'last' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 3, msg: stateMsg(playingView({ turn: 2 }), []) });
    expect(s.replay).toBeNull();
  });

  it('an emote frame does NOT exit replay (not a game event)', () => {
    let s = seeded();
    s = reduceTable(s, { kind: 'replay', action: 'last' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 4, msg: { type: 'emote', v: 1, seat: 2, kind: 'clap' } });
    expect(s.replay).toBe(2);
  });

  it('with nothing recorded, replay input is a no-op', () => {
    let s = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
    s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView({ turn: 2 }), []) });
    s = reduceTable(s, { kind: 'replay', action: 'prev' });
    expect(s.replay).toBeNull();
  });
});
