import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';

describe('worker smoke', () => {
  it('serves /health with engine version', async () => {
    const res = await SELF.fetch('https://example.com/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, engine: '0.1.0' });
  });

  it('404s unknown routes', async () => {
    const res = await SELF.fetch('https://example.com/nope');
    expect(res.status).toBe(404);
  });
});
