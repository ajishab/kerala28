import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';
import { applyMove } from '../src/engine';
import { legalMoves } from '../src/legal';
import { viewFor } from '../src/redact';
import { chooseBotMove } from '../src/bot';

describe('bot', () => {
  it('always returns one of the legal moves, across a full bot-vs-bot match', () => {
    let s = createGame(6, 'bot-match-1').state;
    let guard = 0;
    while (s.phase !== 'match_complete' && guard++ < 5000) {
      const legal = legalMoves(s, s.turn);
      const move = chooseBotMove(viewFor(s, s.turn), legal);
      expect(legal).toContainEqual(move);
      const r = applyMove(s, move);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.phase).toBe('match_complete');
    expect(s.winner).not.toBeNull();
  });

  it('is deterministic', () => {
    const s = createGame(6, 'bot-det').state;
    const legal = legalMoves(s, s.turn);
    const a = chooseBotMove(viewFor(s, s.turn), legal);
    const b = chooseBotMove(viewFor(s, s.turn), legal);
    expect(a).toEqual(b);
  });

  it('never bids beyond its strength ceiling when passing is available', () => {
    // after an opening bid of 20, a weak hand should pass rather than raise
    let s = createGame(6, 'bot-pass').state;
    const r = applyMove(s, { type: 'BID', seat: 1, value: 20 });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    const view = viewFor(s, 2);
    const legal = legalMoves(s, 2);
    const move = chooseBotMove(view, legal);
    if (move.type === 'BID') {
      // only acceptable if the hand really is monstrous
      expect(move.value).toBeLessThanOrEqual(13 + 7 + 4);
    } else {
      expect(move.type).toBe('PASS');
    }
  });
});
