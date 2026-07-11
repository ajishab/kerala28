import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { verifySupabaseJwt } from '../src/auth';
import { makeKeys, signJwt } from './jwt-helpers';

const NOW = () => Math.floor(Date.now() / 1000);

describe('verifySupabaseJwt', () => {
  it('accepts a valid ES256 token and maps claims to Identity', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', {
      sub: '4f5e6d7c-0000-0000-0000-000000000001',
      exp: NOW() + 3600,
      iat: NOW(),
      is_anonymous: true,
      user_metadata: {},
    });
    const id = await verifySupabaseJwt(token, [jwk]);
    expect(id?.playerId).toBe('4f5e6d7c-0000-0000-0000-000000000001');
    expect(id?.isAnonymous).toBe(true);
    expect(id?.handle).toMatch(/^Guest-/);
  });

  it('uses user_metadata.handle when present and is_anonymous false', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', {
      sub: 'u-2',
      exp: NOW() + 3600,
      is_anonymous: false,
      user_metadata: { handle: 'Ajish' },
    });
    const id = await verifySupabaseJwt(token, [jwk]);
    expect(id?.handle).toBe('Ajish');
    expect(id?.isAnonymous).toBe(false);
  });

  it('rejects expired tokens', async () => {
    const { privateKey, jwk } = await makeKeys();
    const token = await signJwt(privateKey, 'test-key-1', { sub: 'u', exp: NOW() - 10 });
    expect(await verifySupabaseJwt(token, [jwk])).toBeNull();
  });

  it('rejects a token signed by a different key', async () => {
    const good = await makeKeys('k1');
    const evil = await makeKeys('k1'); // same kid, different key material
    const token = await signJwt(evil.privateKey, 'k1', { sub: 'u', exp: NOW() + 3600 });
    expect(await verifySupabaseJwt(token, [good.jwk])).toBeNull();
  });

  it('rejects alg=none and HS256 headers outright', async () => {
    const { jwk } = await makeKeys();
    const enc = (o: object) =>
      btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const none = `${enc({ alg: 'none' })}.${enc({ sub: 'u', exp: NOW() + 3600 })}.`;
    expect(await verifySupabaseJwt(none, [jwk])).toBeNull();
    const hs = `${enc({ alg: 'HS256', kid: 'test-key-1' })}.${enc({ sub: 'u', exp: NOW() + 3600 })}.AAAA`;
    expect(await verifySupabaseJwt(hs, [jwk])).toBeNull();
  });

  it('rejects garbage and missing claims', async () => {
    const { privateKey, jwk } = await makeKeys();
    expect(await verifySupabaseJwt('a.b.c', [jwk])).toBeNull();
    expect(await verifySupabaseJwt('', [jwk])).toBeNull();
    const noSub = await signJwt(privateKey, 'test-key-1', { exp: NOW() + 3600 });
    expect(await verifySupabaseJwt(noSub, [jwk])).toBeNull();
  });
});

describe('identify() dual path (worker level, no Supabase configured)', () => {
  it('a 2-dot token 401s when SUPABASE_URL is unset; dev tokens still work', async () => {
    const { privateKey } = await makeKeys();
    const jwt = await signJwt(privateKey, 'k', { sub: 'u', exp: NOW() + 3600 });
    const res = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ format: 1 }),
    });
    expect(res.status).toBe(401);
    // dev token path unchanged (guest -> create table works) — covered by integration.test.ts,
    // but assert the guest endpoint still mints usable identities:
    const g = await (await SELF.fetch('https://example.com/api/guest', { method: 'POST' })).json<{ token: string }>();
    const ok = await SELF.fetch('https://example.com/api/tables', {
      method: 'POST',
      headers: { authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ format: 1 }),
    });
    expect(ok.status).toBe(200);
  });
});
