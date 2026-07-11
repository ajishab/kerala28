import type { GameEvent, GameState, MoveResult } from '../src/state';

export function mustOk(r: MoveResult): { state: GameState; events: GameEvent[] } {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return { state: r.state, events: r.events };
}
