import type { Seat } from '@kerala28/engine';

/** Fixed portrait seating (spec §3, not configurable): self bottom, partner
 *  (s+2)%4 top, next seat (s+1)%4 left, (s+3)%4 right — turn order is
 *  counter-clockwise (engine nextSeat). */

export type TablePos = 'bottom' | 'left' | 'top' | 'right';

const POS: readonly TablePos[] = ['bottom', 'left', 'top', 'right'];

export function posFor(self: Seat, other: Seat): TablePos {
  return POS[(other - self + 4) % 4]!;
}

export function seatAt(self: Seat, pos: TablePos): Seat {
  return ((self + POS.indexOf(pos)) % 4) as Seat;
}
