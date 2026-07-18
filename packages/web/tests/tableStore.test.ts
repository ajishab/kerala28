import { describe, expect, it } from 'vitest';
import { initialTableState, MAX_CUES, reduceTable, type TableInput, type TableUiState } from '../src/tableStore';
import { eventsMsg, mkSeats, mkView, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

const msg = (m: ReturnType<typeof stateMsg>, epoch = 1, at = 1000): TableInput => ({ kind: 'msg', epoch, at, msg: m });
const conn = (status: 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed', epoch = 1, at = 1000): TableInput => ({
  kind: 'conn', epoch, at, status,
});

function boot(): TableUiState {
  let s = initialTableState;
  s = reduceTable(s, conn('connecting', 1, 0));
  s = reduceTable(s, conn('open', 1, 10));
  return s;
}

describe('L1 epoch fencing', () => {
  it('drops msg/conn inputs from a superseded epoch, unchanged by identity', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal), 1));
    const after = reduceTable(s, conn('connecting', 2, 2000)); // new socket attempt
    const zombieMsg = reduceTable(after, msg(stateMsg(mkView({ turn: 3 })), 1, 2001));
    expect(zombieMsg).toBe(after); // identity — nothing regressed
    const zombieConn = reduceTable(after, conn('open', 1, 2002));
    expect(zombieConn).toBe(after);
  });

  it('a higher-epoch msg raises the accepted epoch', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView()), 3));
    expect(s.epoch).toBe(3);
  });
});

describe('L2 wholesale snapshot replacement', () => {
  it('state replaces view, seats, and legal completely', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal)));
    const v2 = mkView({ turn: 2, highBid: { seat: 1, value: 15 } });
    s = reduceTable(s, msg(stateMsg(v2, [], mkSeats([{ seat: 2, connected: false }]))));
    expect(s.view).toEqual(v2);
    expect(s.legal).toEqual([]); // not our turn — replaced, not merged
    expect(s.seats![2]!.connected).toBe(false);
  });

  it('seats msg replaces seats ONLY', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView(), playingLegal)));
    const before = s.view;
    s = reduceTable(s, msg({ type: 'seats', v: 1, seats: mkSeats([{ seat: 1, botControlled: true }]) }));
    expect(s.view).toBe(before);
    expect(s.legal).toEqual(playingLegal);
    expect(s.seats![1]!.botControlled).toBe(true);
  });

  it('matched frames are ignored on a table store', () => {
    const s = boot();
    const after = reduceTable(s, msg({ type: 'matched', v: 1, tableId: 'x', seat: 1 }));
    expect(after.view).toBeNull();
  });
});

describe('L3 events → cues only, bounded', () => {
  it('events append cues with monotonic ids and never patch view piecemeal', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'bid', seat: 0, value: 16 }, { type: 'passed', seat: 1 }], mkView({ turn: 2 }))));
    expect(s.cues.map((c) => c.event.type)).toEqual(['bid', 'passed']);
    expect(s.cues[0]!.id).toBeLessThan(s.cues[1]!.id);
    expect(s.view!.turn).toBe(2); // from the snapshot, not derived from events
  });

  it(`bounded at ${MAX_CUES}: oldest dropped`, () => {
    let s = boot();
    const events = Array.from({ length: 25 }, (_, i) => ({ type: 'passed', seat: (i % 4) as 0 | 1 | 2 | 3 }) as const);
    s = reduceTable(s, msg(eventsMsg([...events], mkView())));
    expect(s.cues).toHaveLength(MAX_CUES);
    // the first 5 were dropped: remaining ids are 6..25 relative to the batch
    expect(s.cues[0]!.id).toBe(6);
  });

  it('a public raised event folds into the cue lane (like bid)', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'raised', seat: 1, value: 24 }], mkView({ turn: 2 }))));
    expect(s.cues.map((c) => c.event.type)).toEqual(['raised']);
  });

  it('cueDone/toastExpired remove exactly by id', () => {
    let s = boot();
    s = reduceTable(s, msg(eventsMsg([{ type: 'passed', seat: 1 }, { type: 'passed', seat: 2 }], mkView())));
    const firstId = s.cues[0]!.id;
    s = reduceTable(s, { kind: 'cueDone', id: firstId });
    expect(s.cues.map((c) => c.id)).not.toContain(firstId);
    expect(s.cues).toHaveLength(1);
  });
});

describe('L4 pending-move lifecycle', () => {
  const play = { type: 'PLAY', seat: 0, card: 'JH' } as const;

  it('moveSent sets pending; the next events snapshot clears it', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    expect(s.pending).toEqual(play);
    s = reduceTable(s, msg(eventsMsg([{ type: 'played', seat: 0, card: 'JH' }], playingView({ turn: 1 }))));
    expect(s.pending).toBeNull();
  });

  it('error clears pending but RETAINS legal (the move did not apply)', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    s = reduceTable(s, msg({ type: 'error', v: 1, code: 'must_follow_suit' }));
    expect(s.pending).toBeNull();
    expect(s.legal).toEqual(playingLegal); // still our turn, same options
    expect(s.toasts).toEqual([{ id: s.toasts[0]!.id, code: 'must_follow_suit' }]);
  });

  it('a notice folds into the toasts lane with composed text', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, msg({ type: 'notice', v: 1, seat: 1, handle: 'Late', prevHandle: 'Bot' }));
    expect(s.toasts).toEqual([{ id: s.toasts[0]!.id, code: 'takeover', text: 'Late took over Bot’s seat' }]);
    // expires via the existing toastExpired path
    s = reduceTable(s, { kind: 'toastExpired', id: s.toasts[0]!.id });
    expect(s.toasts).toEqual([]);
  });

  it('reconnecting and open transitions clear pending (in-flight frames are gone)', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal)));
    s = reduceTable(s, { kind: 'moveSent', move: play });
    s = reduceTable(s, conn('reconnecting', 1, 5000));
    expect(s.pending).toBeNull();
    s = reduceTable(s, { kind: 'moveSent', move: play }); // hypothetical — cleared again on open
    s = reduceTable(s, conn('open', 2, 6000));
    expect(s.pending).toBeNull();
  });
});

describe('L5 turn anchor', () => {
  it('set on first snapshot, kept on an identical resync, reset on turn change', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal), 1, 1000));
    expect(s.turnAnchor).toEqual({ seat: 0, at: 1000 });
    s = reduceTable(s, msg(stateMsg(playingView(), playingLegal), 1, 9000)); // resync, same moment
    expect(s.turnAnchor).toEqual({ seat: 0, at: 1000 }); // countdown NOT restarted
    s = reduceTable(s, msg(stateMsg(playingView({ turn: 1 }), []), 1, 12_000));
    expect(s.turnAnchor).toEqual({ seat: 1, at: 12_000 });
  });

  it('resets when the same seat leads the next trick (trick length changed)', () => {
    let s = boot();
    const midTrick = playingView({ turn: 0, trick: [{ seat: 3, card: '7D', afterReveal: false }], trickLeader: 3 });
    s = reduceTable(s, msg(stateMsg(midTrick, playingLegal), 1, 1000));
    const wonAndLeads = playingView({ turn: 0, trick: [], trickLeader: 0, trickCounts: [1, 0] });
    s = reduceTable(s, msg(stateMsg(wonAndLeads, playingLegal), 1, 8000));
    expect(s.turnAnchor).toEqual({ seat: 0, at: 8000 });
  });

  it('null at match_complete', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView({ phase: 'match_complete', winner: 0 }))));
    expect(s.turnAnchor).toBeNull();
  });
});

describe('L6 protocol skew latch', () => {
  it('latches on v !== 1 and never unlatches', () => {
    let s = boot();
    s = reduceTable(s, msg({ type: 'pong', v: 2 }));
    expect(s.protocolSkew).toBe(true);
    s = reduceTable(s, msg(stateMsg(mkView())));
    expect(s.protocolSkew).toBe(true);
  });
});

describe('connection phases', () => {
  it('reconnecting stamps reconnectingSince once; open clears it', () => {
    let s = boot();
    s = reduceTable(s, msg(stateMsg(mkView())));
    s = reduceTable(s, conn('reconnecting', 1, 5000));
    expect(s.conn).toBe('reconnecting');
    expect(s.reconnectingSince).toBe(5000);
    s = reduceTable(s, conn('connecting', 2, 5200)); // retry attempt — table stays rendered
    expect(s.conn).toBe('reconnecting');
    s = reduceTable(s, conn('reconnecting', 2, 6000));
    expect(s.reconnectingSince).toBe(5000); // first drop time kept for the 1.5 s pill delay
    s = reduceTable(s, conn('open', 2, 6500));
    expect(s.conn).toBe('open');
    expect(s.reconnectingSince).toBeNull();
  });

  it('replaced is terminal-visible', () => {
    let s = boot();
    s = reduceTable(s, conn('replaced', 1, 7000));
    expect(s.conn).toBe('replaced');
  });

  it('before any view exists, connecting renders as connecting', () => {
    let s = initialTableState;
    s = reduceTable(s, conn('connecting', 1, 0));
    expect(s.conn).toBe('connecting');
  });
});
