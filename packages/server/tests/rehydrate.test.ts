import { describe, expect, it } from 'vitest';
import { rehydrateSeat } from '../src/table-do';

/** The persisted seat shape BEFORE the everConnected field existed
 *  (pre-2026-07-11 abandonment work) — no everConnected key at all. */
const legacySeat = {
  playerId: 'p1',
  handle: 'p1',
  connected: true,
  isBot: false,
  botControlled: false,
  anon: true,
};

describe('legacy seat rehydration (mid-flight redeploy)', () => {
  it('defaults a missing everConnected to true — a legacy human seat is never an abandoner', () => {
    expect(rehydrateSeat(legacySeat)).toEqual({ ...legacySeat, everConnected: true, resigned: false });
  });

  it('preserves an explicit everConnected: false (post-field seat that never showed up)', () => {
    expect(rehydrateSeat({ ...legacySeat, everConnected: false })!.everConnected).toBe(false);
  });

  it('preserves an explicit everConnected: true', () => {
    expect(rehydrateSeat({ ...legacySeat, everConnected: true })!.everConnected).toBe(true);
  });

  it('passes empty seats through', () => {
    expect(rehydrateSeat(null)).toBeNull();
  });

  it('legacy seats without `resigned` rehydrate to false — a redeploy never brands a seated human a resigner', () => {
    const legacy = { playerId: 'p', handle: 'H', connected: true, isBot: false, botControlled: false, anon: true, everConnected: true };
    expect(rehydrateSeat(legacy)).toMatchObject({ resigned: false, everConnected: true });
  });
});
