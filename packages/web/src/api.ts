import type { Seat } from '@kerala28/engine';
import type { TokenProvider } from './auth';
import { httpUrl, type AppConfig } from './config';
import type { Format } from './format';

/** Typed HTTP client. Never throws — every path returns ApiResult. */

export type ApiErrorCode =
  | 'bad_format'
  | 'bad_body'
  | 'no_such_table'
  | 'table_full'
  | 'not_seated'
  | 'rate_limited'
  | 'create_failed'
  | 'resigned'
  | 'unauthorized'
  | 'network'
  | 'unknown';

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiErrorCode };

export interface MeProfile {
  playerId: string;
  handle: string;
  isAnonymous: boolean;
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[];
}

export interface Api {
  createTable(format: Format): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  joinTable(code: string): Promise<ApiResult<{ tableId: string; seat: Seat }>>;
  fillBots(code: string): Promise<ApiResult<{ filled: number }>>;
  resignTable(code: string): Promise<ApiResult<{ ok: true; resigned: boolean }>>;
  getMe(): Promise<ApiResult<MeProfile>>;
}

const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_format', 'bad_body', 'no_such_table', 'table_full', 'not_seated', 'rate_limited', 'create_failed', 'resigned',
]);

export function createApi(cfg: AppConfig, tokens: TokenProvider, fetchFn: typeof fetch = fetch): Api {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, retried = false): Promise<ApiResult<T>> {
    let res: Response;
    try {
      const token = await tokens.getToken();
      const headers: Record<string, string> = { authorization: `Bearer ${token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      res = await fetchFn(httpUrl(cfg, path), {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
      });
    } catch {
      return { ok: false, error: 'network' };
    }
    if (res.status === 401) {
      if (retried) return { ok: false, error: 'unauthorized' };
      try {
        await tokens.onUnauthorized();
      } catch {
        return { ok: false, error: 'unauthorized' };
      }
      return call(method, path, body, true);
    }
    if (!res.ok) {
      let code = 'unknown';
      try {
        const parsed = (await res.json()) as { error?: unknown };
        if (typeof parsed.error === 'string') code = parsed.error;
      } catch {
        // non-JSON error body → unknown
      }
      return { ok: false, error: KNOWN_CODES.has(code) ? (code as ApiErrorCode) : 'unknown' };
    }
    try {
      return { ok: true, value: (await res.json()) as T };
    } catch {
      return { ok: false, error: 'unknown' };
    }
  }

  return {
    createTable: (format) => call('POST', '/api/tables', { format }),
    joinTable: (code) => call('POST', `/api/tables/${encodeURIComponent(code)}/join`),
    fillBots: async (code) => {
      const r = await call<{ ok: true; filled: number }>('POST', `/api/tables/${encodeURIComponent(code)}/fill-bots`);
      return r.ok ? { ok: true, value: { filled: r.value.filled } } : r;
    },
    resignTable: (code) => call('POST', `/api/tables/${encodeURIComponent(code)}/resign`),
    getMe: () => call('GET', '/api/me'),
  };
}

/** Human copy for HTTP-level failures (engine move rejections use
 *  format.ts errorCopy — different vocabulary). */
export function apiErrorCopy(code: ApiErrorCode): string {
  switch (code) {
    case 'no_such_table':
      return 'No table with that code — check it and try again.';
    case 'table_full':
      return 'That table already has four players.';
    case 'not_seated':
      return 'You are not seated at that table.';
    case 'rate_limited':
      return 'Slow down a moment and try again.';
    case 'bad_format':
      return 'Pick a valid game format.';
    case 'bad_body':
      return 'Something went wrong sending that — try again.';
    case 'create_failed':
      return 'Could not create a table right now — try again.';
    case 'resigned':
      return 'You resigned from this table — it can’t be rejoined.';
    case 'unauthorized':
      return 'Could not sign you in — try again.';
    case 'network':
      return 'Network problem — check your connection.';
    case 'unknown':
      return 'Something went wrong — try again.';
  }
}
