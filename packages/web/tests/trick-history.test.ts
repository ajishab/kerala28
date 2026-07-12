import { describe, expect, it } from 'vitest';
import type { GameEvent, HandResult } from '@kerala28/engine';
import { initialTableState, MAX_HISTORY_HANDS, reduceTable, type TableUiState } from '../src/tableStore';
import { eventsMsg, playingView, stateMsg } from './fixtures/server-msgs';

/** L7: trick/hand history is DERIVED presentation state accumulated from
 *  public events beside the snapshot — it never delays, blocks, or mutates
 *  snapshot application (view/seats/legal still replace wholesale). */

const boot = (): TableUiState => {
  const opened = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  return reduceTable(opened, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView()) });
};

const play = (seat: 0 | 1 | 2 | 3, card: string): GameEvent => ({ type: 'played', seat, card }) as GameEvent;
const won = (seat: 0 | 1 | 2 | 3, points: number): GameEvent => ({ type: 'trick_won', seat, points });
const scored = (over: Partial<HandResult> = {}): GameEvent => ({
  type: 'hand_scored',
  result: { hand: 1, bidder: 0, bid: 16, points: 19, made: true, delta: 1, cot: false, ...over },
});
const frame = (s: TableUiState, events: GameEvent[]): TableUiState =>
  reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: eventsMsg(events, playingView()) });

describe('L7 — trick record accumulation', () => {
  it('played events accumulate; trick_won snapshots them into lastTrick + history.tricks and resets', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H')]);
    expect(s.trickPlays).toEqual([{ seat: 0, card: 'JH' }, { seat: 1, card: '9H' }]);
    s = frame(s, [play(2, 'AH'), play(3, '7H'), won(0, 6)]); // bot burst: 4th card + trick_won in ONE frame
    expect(s.lastTrick).toEqual({
      plays: [{ seat: 0, card: 'JH' }, { seat: 1, card: '9H' }, { seat: 2, card: 'AH' }, { seat: 3, card: '7H' }],
      winner: 0,
      points: 6,
    });
    expect(s.history.tricks).toHaveLength(1);
    expect(s.trickPlays).toEqual([]);
  });

  it('hand_scored folds the hand tricks into history.hands with the HandResult, capped drop-oldest', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H'), play(2, 'AH'), play(3, '7H'), won(0, 6)]);
    s = frame(s, [scored()]);
    expect(s.history.hands).toHaveLength(1);
    expect(s.history.hands[0]!.result.bid).toBe(16);
    expect(s.history.hands[0]!.tricks).toHaveLength(1);
    expect(s.history.tricks).toEqual([]); // reset for the next hand
    for (let h = 2; h <= MAX_HISTORY_HANDS + 3; h++) s = frame(s, [scored({ hand: h })]);
    expect(s.history.hands).toHaveLength(MAX_HISTORY_HANDS); // bounded
    expect(s.history.hands[0]!.result.hand).toBe(4); // oldest dropped
  });

  it('each trick_won cue snapshots its OWN trick record — a second trick completing later does not mutate an earlier, still-queued cue (closes the TrickArea render race)', () => {
    let s = boot();
    // Trick 1 completes.
    s = frame(s, [play(0, 'JH'), play(1, '9H'), play(2, 'AH'), play(3, '7H'), won(2, 5)]);
    const cueForTrick1 = s.cues.find((c) => c.event.type === 'trick_won');
    expect(cueForTrick1?.trick).toEqual({
      plays: [{ seat: 0, card: 'JH' }, { seat: 1, card: '9H' }, { seat: 2, card: 'AH' }, { seat: 3, card: '7H' }],
      winner: 2,
      points: 5,
    });
    // Trick 1's cue has NOT been dismissed yet — it is still sitting in
    // s.cues (as it would be while TrickArea is still holding it, e.g.
    // behind a backlog of other cues, or simply mid-hold). A second trick
    // now completes before that cue is dismissed.
    s = frame(s, [play(2, '9C'), play(3, 'KC'), play(0, '8C'), play(1, 'QC'), won(3, 3)]);
    // The scalar bookkeeping field has moved on, as documented...
    expect(s.lastTrick).toEqual({
      plays: [{ seat: 2, card: '9C' }, { seat: 3, card: 'KC' }, { seat: 0, card: '8C' }, { seat: 1, card: 'QC' }],
      winner: 3,
      points: 3,
    });
    // ...but the FIRST cue's own attached trick record is untouched: same
    // object, same winner/cards as when it was created.
    const stillCueForTrick1 = s.cues.find((c) => c.id === cueForTrick1!.id);
    expect(stillCueForTrick1?.trick).toBe(cueForTrick1!.trick);
    expect(stillCueForTrick1?.trick?.winner).toBe(2);
  });

  it('a burst frame with two tricks_won attaches the right record to each cue, even in one frame', () => {
    let s = boot();
    s = frame(s, [
      play(0, 'JH'),
      play(1, '9H'),
      play(2, 'AH'),
      play(3, '7H'),
      won(2, 5),
      play(2, '9C'),
      play(3, 'KC'),
      play(0, '8C'),
      play(1, 'QC'),
      won(3, 3),
    ]);
    const trickCues = s.cues.filter((c) => c.event.type === 'trick_won');
    expect(trickCues).toHaveLength(2);
    expect(trickCues[0]!.trick!.winner).toBe(2);
    expect(trickCues[0]!.trick!.plays).toEqual([
      { seat: 0, card: 'JH' },
      { seat: 1, card: '9H' },
      { seat: 2, card: 'AH' },
      { seat: 3, card: '7H' },
    ]);
    expect(trickCues[1]!.trick!.winner).toBe(3);
    expect(trickCues[1]!.trick!.plays).toEqual([
      { seat: 2, card: '9C' },
      { seat: 3, card: 'KC' },
      { seat: 0, card: '8C' },
      { seat: 1, card: 'QC' },
    ]);
  });

  it('a state resync reseeds trickPlays from view.trick and preserves the in-session history', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H'), play(2, 'AH'), play(3, '7H'), won(2, 5)]);
    const midTrick = playingView({ trick: [{ seat: 3, card: 'KD', afterReveal: false }] });
    const resynced = reduceTable(s, { kind: 'msg', epoch: 1, at: 9, msg: stateMsg(midTrick) });
    expect(resynced.trickPlays).toEqual([{ seat: 3, card: 'KD' }]); // public info from the snapshot
    expect(resynced.history).toBe(s.history); // untouched — "since you joined" honesty
    expect(resynced.lastTrick).toBe(s.lastTrick);
  });

  it('history accumulation never interferes with wholesale snapshot replacement (L2)', () => {
    const s = boot();
    const view = playingView({ handNumber: 2 });
    const next = reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: eventsMsg([play(1, 'QC')], view) });
    expect(next.view).toBe(view); // exact object — replaced wholesale, not merged
    expect(next.trickPlays).toEqual([{ seat: 1, card: 'QC' }]);
  });
});
