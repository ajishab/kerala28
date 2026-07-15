import { describe, it, expect } from 'vitest';
import { createGame } from '../src/deal';

describe('createGame', () => {
  it('deals 4 cards to each seat with a 16-card stock, bidding phase', () => {
    const { state, events } = createGame(6, 'seed-a');
    expect(state.phase).toBe('bidding');
    for (const h of state.hands) expect(h).toHaveLength(4);
    expect(state.stock).toHaveLength(16);
    const all = [...state.hands.flat(), ...state.stock];
    expect(new Set(all).size).toBe(32);
    expect(events.filter((e) => e.type === 'dealt')).toHaveLength(4);
  });

  it('opener is the seat after the dealer and dealer starts at 0', () => {
    const { state } = createGame(6, 'seed-a');
    expect(state.dealer).toBe(0);
    expect(state.turn).toBe(1);
    expect(state.scores).toEqual([0, 0]);
    expect(state.handNumber).toBe(1);
  });

  it('deal events are seat-visible only', () => {
    const { events } = createGame(6, 'seed-a');
    for (const e of events) {
      if (e.type === 'dealt') expect(e.visibleTo).toBe(e.seat);
    }
  });

  it('is deterministic per seed', () => {
    expect(createGame(6, 's1').state.hands).toEqual(createGame(6, 's1').state.hands);
    expect(createGame(6, 's1').state.hands).not.toEqual(createGame(6, 's2').state.hands);
  });

  it('startDealer sets who deals; the opener and trick-leader follow them (rematch rotation)', () => {
    const { state, events } = createGame(6, 'seed-a', 2);
    expect(state.dealer).toBe(2);
    expect(state.turn).toBe(3); // nextSeat(2)
    expect(state.trickLeader).toBe(3);
    expect(events.find((e) => e.type === 'hand_started')).toMatchObject({ dealer: 2 });
  });

  it('startDealer defaults to 0 (first match, unchanged)', () => {
    expect(createGame(6, 'seed-a').state.dealer).toBe(0);
    expect(createGame(6, 'seed-a').state.turn).toBe(1);
  });
});
