import { describe, expect, it, vi } from 'vitest';
import { readConfig } from '../src/config';
import type { TokenProvider } from '../src/auth';
import { apiErrorCopy, createApi, type ApiErrorCode } from '../src/api';

const CFG = readConfig({ VITE_API_URL: 'https://srv.test' });

function stubTokens(overrides: Partial<TokenProvider> = {}): TokenProvider {
  return {
    kind: 'guest',
    getToken: vi.fn(async () => 'tok-1'),
    onUnauthorized: vi.fn(async () => undefined),
    getHandle: async () => 'Guest-TEST',
    rename: async () => ({ ok: false }),
    upgrade: {
      available: false,
      withEmail: async () => ({ ok: false }),
      setHandle: async () => ({ ok: false }),
    },
    signIn: {
      available: false,
      withEmail: async () => ({ ok: false }),
      resetPassword: async () => ({ ok: false }),
    },
    continueWithGoogle: {
      available: false,
      start: async () => ({ ok: false }),
      signInWithGoogle: async () => ({ ok: false }),
    },
    onGoogleReturn: () => () => undefined,
    onPasswordRecovery: () => () => undefined,
    setNewPassword: async () => ({ ok: false }),
    signOut: async () => undefined,
    ...overrides,
  };
}

function stubFetch(queue: Array<{ status: number; body?: unknown } | Error>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = queue.shift();
    if (next === undefined) throw new Error('fetch queue exhausted');
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { fn, calls };
}

describe('happy paths + bearer attach', () => {
  it('createTable posts the format with Authorization and content-type', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { tableId: 'KJ8M2P', seat: 0 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    const r = await api.createTable(3);
    expect(r).toEqual({ ok: true, value: { tableId: 'KJ8M2P', seat: 0 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables');
    expect(calls[0]!.init?.method).toBe('POST');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer tok-1');
    expect(headers['content-type']).toBe('application/json');
    expect(calls[0]!.init?.body).toBe('{"format":3}');
  });

  it('joinTable / fillBots / getMe hit the exact documented routes', async () => {
    const { fn, calls } = stubFetch([
      { status: 200, body: { seat: 2, tableId: 'KJ8M2P' } },
      { status: 200, body: { ok: true, filled: 3 } },
      { status: 200, body: { playerId: 'p', handle: 'H', isAnonymous: true, records: [], ratings: [] } },
    ]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('KJ8M2P')).toEqual({ ok: true, value: { kind: 'seated', tableId: 'KJ8M2P', seat: 2 } });
    expect(await api.fillBots('KJ8M2P')).toEqual({ ok: true, value: { filled: 3 } });
    const me = await api.getMe();
    expect(me.ok && me.value.handle).toBe('H');
    expect(calls.map((c) => c.url)).toEqual([
      'https://srv.test/api/tables/KJ8M2P/join',
      'https://srv.test/api/tables/KJ8M2P/fill-bots',
      'https://srv.test/api/me',
    ]);
    expect(calls[2]!.init?.method).toBe('GET');
  });
});

describe('error mapping — every documented code', () => {
  const cases: [number, string, ApiErrorCode][] = [
    [400, 'bad_format', 'bad_format'],
    [400, 'bad_body', 'bad_body'],
    [404, 'no_such_table', 'no_such_table'],
    [409, 'table_full', 'table_full'],
    [403, 'not_seated', 'not_seated'],
    [403, 'resigned', 'resigned'],
    [429, 'rate_limited', 'rate_limited'],
    [500, 'create_failed', 'create_failed'],
    [500, 'never_heard_of_it', 'unknown'],
  ];
  it.each(cases)('%i %s → %s', async (status, code, expected) => {
    const { fn } = stubFetch([{ status, body: { error: code } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('X')).toEqual({ ok: false, error: expected });
  });

  it('non-JSON error body → unknown; thrown fetch → network', async () => {
    const { fn } = stubFetch([{ status: 500 }]);
    expect(await createApi(CFG, stubTokens(), fn).getMe()).toEqual({ ok: false, error: 'unknown' });
    const broken = stubFetch([new Error('boom')]);
    expect(await createApi(CFG, stubTokens(), broken.fn).getMe()).toEqual({ ok: false, error: 'network' });
  });
});

describe('401 handling', () => {
  it('calls onUnauthorized then retries exactly once with a fresh token', async () => {
    let calls = 0;
    const tokens = stubTokens({
      getToken: vi.fn(async () => (calls++ === 0 ? 'stale' : 'fresh')),
    });
    const { fn, calls: fetches } = stubFetch([
      { status: 401, body: { error: 'unauthenticated' } },
      { status: 200, body: { seat: 1, tableId: 'T' } },
    ]);
    const api = createApi(CFG, tokens, fn);
    expect(await api.joinTable('T')).toEqual({ ok: true, value: { kind: 'seated', tableId: 'T', seat: 1 } });
    expect(tokens.onUnauthorized).toHaveBeenCalledTimes(1);
    expect((fetches[1]!.init?.headers as Record<string, string>).authorization).toBe('Bearer fresh');
  });

  it('a second 401 gives up as unauthorized (no retry loop)', async () => {
    const tokens = stubTokens();
    const { fn, calls } = stubFetch([
      { status: 401, body: { error: 'unauthenticated' } },
      { status: 401, body: { error: 'unauthenticated' } },
    ]);
    expect(await createApi(CFG, tokens, fn).getMe()).toEqual({ ok: false, error: 'unauthorized' });
    expect(calls).toHaveLength(2);
  });
});

describe('resignTable', () => {
  it('POSTs the resign action with the bearer token and maps not_seated', async () => {
    const { fn: fn1, calls } = stubFetch([{ status: 200, body: { ok: true, resigned: true } }]);
    const api = createApi(CFG, stubTokens(), fn1);
    const r = await api.resignTable('ABC234');
    expect(r).toEqual({ ok: true, value: { ok: true, resigned: true } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables/ABC234/resign');
    expect(calls[0]!.init?.method).toBe('POST');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer tok-1');

    const { fn: fn2 } = stubFetch([{ status: 403, body: { error: 'not_seated' } }]);
    expect(await createApi(CFG, stubTokens(), fn2).resignTable('ABC234')).toEqual({ ok: false, error: 'not_seated' });
  });
});

describe('late-join surface', () => {
  it('joinTable normalizes a takeover-available body', async () => {
    const { fn } = stubFetch([{ status: 200, body: { takeover: true, tableId: 'KJ8M2P', seats: [{ seat: 1, handle: 'Bot' }] } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.joinTable('KJ8M2P')).toEqual({
      ok: true, value: { kind: 'takeover', tableId: 'KJ8M2P', seats: [{ seat: 1, handle: 'Bot' }] },
    });
  });

  it('takeover posts ?seat=<n> and maps seat_taken', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { ok: true, tableId: 'KJ8M2P', seat: 2 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.takeover('KJ8M2P', 2)).toEqual({ ok: true, value: { ok: true, tableId: 'KJ8M2P', seat: 2 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables/KJ8M2P/takeover?seat=2');
    expect(calls[0]!.init?.method).toBe('POST');
    const { fn: fn2 } = stubFetch([{ status: 409, body: { error: 'seat_taken' } }]);
    expect(await createApi(CFG, stubTokens(), fn2).takeover('X', 1)).toEqual({ ok: false, error: 'seat_taken' });
  });

  it('fillBots threads allowLateJoin as a query flag', async () => {
    const { fn, calls } = stubFetch([{ status: 200, body: { ok: true, filled: 3 } }]);
    const api = createApi(CFG, stubTokens(), fn);
    expect(await api.fillBots('KJ8M2P', true)).toEqual({ ok: true, value: { filled: 3 } });
    expect(calls[0]!.url).toBe('https://srv.test/api/tables/KJ8M2P/fill-bots?allowLateJoin=1');
  });
});

describe('apiErrorCopy', () => {
  it('has human copy for every ApiErrorCode', () => {
    const codes: ApiErrorCode[] = [
      'bad_format', 'bad_body', 'no_such_table', 'table_full', 'not_seated', 'seat_taken',
      'rate_limited', 'create_failed', 'resigned', 'unauthorized', 'network', 'unknown',
    ];
    for (const c of codes) expect(apiErrorCopy(c).length).toBeGreaterThan(8);
  });
});
