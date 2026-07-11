import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { mintToken, verifyToken } from '../src/auth';

describe('dev tokens', () => {
  const id = { playerId: 'p-123', handle: 'Guest-AB12', iat: 1_700_000_000_000 };

  it('roundtrips mint -> verify', async () => {
    const token = await mintToken(id, 's3cret');
    expect(await verifyToken(token, 's3cret')).toEqual(id);
  });

  it('rejects a tampered payload', async () => {
    const token = await mintToken(id, 's3cret');
    const [payload = '', sig = ''] = token.split('.');
    const forged = payload.slice(0, -2) + 'xx' + '.' + sig;
    expect(await verifyToken(forged, 's3cret')).toBeNull();
  });

  it('rejects a wrong secret and garbage', async () => {
    const token = await mintToken(id, 's3cret');
    expect(await verifyToken(token, 'other')).toBeNull();
    expect(await verifyToken('garbage', 's3cret')).toBeNull();
    expect(await verifyToken('a.b', 's3cret')).toBeNull();
  });
});

describe('POST /api/guest', () => {
  it('issues distinct verifiable identities', async () => {
    const r1 = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
    const r2 = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
    expect(r1.status).toBe(200);
    const g1 = await r1.json<{ token: string; playerId: string; handle: string }>();
    const g2 = await r2.json<{ token: string; playerId: string; handle: string }>();
    expect(g1.playerId).not.toBe(g2.playerId);
    expect(g1.handle).toMatch(/^Guest-[A-Z2-9]{4}$/);
    const verified = await verifyToken(g1.token, 'test-secret');
    expect(verified?.playerId).toBe(g1.playerId);
  });
});
