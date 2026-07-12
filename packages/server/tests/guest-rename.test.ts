import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';

async function mintGuest(): Promise<{ token: string; playerId: string; handle: string }> {
  const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
  expect(res.status).toBe(200);
  return res.json();
}

const rename = (token: string, body: unknown) =>
  SELF.fetch('https://example.com/api/guest/rename', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

describe('POST /api/guest/rename', () => {
  it('re-signs the SAME playerId with the new handle; /api/me sees it on the fresh token', async () => {
    const g = await mintGuest();
    const res = await rename(g.token, { handle: 'Ajish' });
    expect(res.status).toBe(200);
    const body = await res.json<{ token: string; playerId: string; handle: string }>();
    expect(body.playerId).toBe(g.playerId); // never a new identity
    expect(body.handle).toBe('Ajish');
    expect(body.token).not.toBe(g.token);
    const me = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(me.status).toBe(200);
    const meBody = await me.json<{ playerId: string; handle: string; isAnonymous: boolean }>();
    expect(meBody.playerId).toBe(g.playerId);
    expect(meBody.handle).toBe('Ajish');
    expect(meBody.isAnonymous).toBe(true); // preserved — rename is not an upgrade
  });

  it('rejects invalid handles: length/charset/edges (mirror of HANDLE_RE)', async () => {
    // Fresh guest per call: the endpoint charges the rename:${playerId} bucket
    // (5/60s) BEFORE parsing/validating the body — the worker's convention for
    // every rate-limited route (see POST /api/tables) — so 7 calls against one
    // player would hit 429 instead of exercising bad_handle. Total /api/guest
    // mints in this file stay well under its guest:${ip} 20/60s bucket.
    for (const bad of ['x', 'a'.repeat(25), ' lead', 'trail ', 'no<angle>', '']) {
      const g = await mintGuest();
      const res = await rename(g.token, { handle: bad });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_handle' });
    }
    const g = await mintGuest();
    expect((await rename(g.token, { handle: 'Guest-AB12' })).status).toBe(200); // guestHandle() shape passes
  });

  it('rejects missing tokens and JWT-shaped tokens (Supabase renames client-side)', async () => {
    const noAuth = await SELF.fetch('https://example.com/api/guest/rename', {
      method: 'POST',
      body: '{"handle":"Hi"}',
    });
    expect(noAuth.status).toBe(401);
    expect((await rename('aaa.bbb.ccc', { handle: 'Hi' })).status).toBe(401);
  });

  it('is rate-limited per player (5/60s)', async () => {
    const g = await mintGuest();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await rename(g.token, { handle: `Name${i}` })).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });
});
