import { describe, expect, it } from 'vitest';
import { hasSupabase, httpUrl, readConfig, wsUrl } from '../src/config';

describe('readConfig', () => {
  it('defaults to same-origin and strips trailing slashes', () => {
    expect(readConfig({}).apiBase).toBe('');
    expect(readConfig({ VITE_API_URL: '' }).apiBase).toBe('');
    expect(readConfig({ VITE_API_URL: 'https://x.dev/' }).apiBase).toBe('https://x.dev');
    expect(readConfig({ VITE_API_URL: ' https://x.dev// ' }).apiBase).toBe('https://x.dev');
  });

  it('supabase presence requires both url and key', () => {
    expect(hasSupabase(readConfig({}))).toBe(false);
    expect(hasSupabase(readConfig({ VITE_SUPABASE_URL: 'https://p.supabase.co' }))).toBe(false);
    expect(hasSupabase(readConfig({ VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_x' }))).toBe(false);
    expect(
      hasSupabase(readConfig({ VITE_SUPABASE_URL: 'https://p.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_x' })),
    ).toBe(true);
  });

  it('oauthGoogle is off unless VITE_OAUTH_GOOGLE is exactly "true"', () => {
    expect(readConfig({}).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: '' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: 'false' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: '1' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: 'true' }).oauthGoogle).toBe(true);
  });
});

describe('URL builders', () => {
  const prod = readConfig({ VITE_API_URL: 'https://kerala28-server.ajishab.workers.dev' });
  const dev = readConfig({});

  it('httpUrl joins base + path', () => {
    expect(httpUrl(prod, '/api/guest')).toBe('https://kerala28-server.ajishab.workers.dev/api/guest');
    expect(httpUrl(dev, '/api/guest')).toBe('/api/guest');
  });

  it('wsUrl converts http→ws / https→wss and falls back to the page origin', () => {
    expect(wsUrl(prod, '/api/tables/ABC234/ws', 'http://localhost:5173')).toBe(
      'wss://kerala28-server.ajishab.workers.dev/api/tables/ABC234/ws',
    );
    expect(wsUrl(dev, '/api/queue/ws?format=3', 'http://localhost:5173')).toBe(
      'ws://localhost:5173/api/queue/ws?format=3',
    );
    expect(wsUrl(dev, '/api/queue/ws?format=3', 'https://kerala28.com')).toBe(
      'wss://kerala28.com/api/queue/ws?format=3',
    );
  });
});
