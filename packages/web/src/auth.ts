import { hasSupabase, httpUrl, type AppConfig } from './config';

/** One TokenProvider interface, two implementations. Selection is decided by
 *  build-time env (hasSupabase) — NEVER by runtime fallback on error, so a
 *  Supabase outage surfaces as a visible auth failure instead of silently
 *  minting throwaway guest identities.
 *
 *  Token handling rules (Global Constraints): tokens are never logged; the
 *  guest record lives only under k28.guest.v1; Supabase sessions live in the
 *  SDK's own persisted storage. */

export const GUEST_KEY = 'k28.guest.v1';

export class AuthError extends Error {
  readonly code: 'rate_limited' | 'mint_failed' | 'signin_failed';
  constructor(code: 'rate_limited' | 'mint_failed' | 'signin_failed') {
    super(`auth: ${code}`);
    this.code = code;
  }
}

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Structural slice of a supabase-js client — lets tests inject a fake and
 *  keeps the SDK behind a lazy dynamic import (its chunk never loads on the
 *  guest-dev path). */
export interface SupabaseLike {
  auth: {
    getSession(): Promise<{
      data: { session: { access_token: string; user?: { user_metadata?: Record<string, unknown> } } | null };
    }>;
    signInAnonymously(): Promise<{
      data: { session: { access_token: string } | null };
      error: { message: string } | null;
    }>;
    refreshSession(): Promise<{
      data: { session: { access_token: string } | null };
      error: { message: string } | null;
    }>;
    updateUser(attrs: {
      email?: string;
      password?: string;
      data?: Record<string, unknown>;
    }): Promise<{ error: { message: string } | null }>;
  };
}

export interface TokenProvider {
  readonly kind: 'supabase' | 'guest';
  /** A currently-valid token for Authorization headers / the WS ?token=
   *  handshake. Fetched fresh on every call — callers must not cache it. */
  getToken(): Promise<string>;
  /** Call after a server 401. Guest: clear + re-mint once (new identity —
   *  unavoidable, dev tokens have no refresh). Supabase: refresh the session,
   *  or start a fresh anonymous session if refresh fails. */
  onUnauthorized(): Promise<void>;
  getHandle(): Promise<string | null>;
  /** Round-trip the display handle to the identity the SERVER reads, so
   *  tablemates see it at the NEXT table joined (a seat's handle is
   *  snapshotted at join and never re-read — honesty copy lives in the UI).
   *  Supabase: updateUser writes user_metadata.handle, then refreshSession
   *  forces the next access token to carry the claim. Guest: the dev token is
   *  immutable, so POST /api/guest/rename re-signs the SAME playerId. */
  rename(handle: string): Promise<{ ok: boolean; message?: string }>;
  /** Account-upgrade seam. Supabase updateUser preserves sub === playerId, so
   *  records/ratings carry over — no new profile, no visible reset. */
  upgrade: {
    available: boolean;
    withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
    setHandle(handle: string): Promise<{ ok: boolean; message?: string }>;
  };
}

export interface AuthDeps {
  fetchFn?: typeof fetch;
  storage?: StorageLike;
  loadSupabase?: (url: string, key: string) => Promise<SupabaseLike>;
}

interface GuestRecord {
  token: string;
  playerId: string;
  handle: string;
}

const defaultLoadSupabase = async (url: string, key: string): Promise<SupabaseLike> => {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(url, key) as unknown as SupabaseLike;
};

export function createTokenProvider(cfg: AppConfig, deps: AuthDeps = {}): TokenProvider {
  if (hasSupabase(cfg)) {
    return supabaseProvider(cfg, deps.loadSupabase ?? defaultLoadSupabase);
  }
  return guestProvider(cfg, deps.fetchFn ?? fetch, deps.storage ?? localStorage);
}

function guestProvider(cfg: AppConfig, fetchFn: typeof fetch, storage: StorageLike): TokenProvider {
  const read = (): GuestRecord | null => {
    const raw = storage.getItem(GUEST_KEY);
    if (raw === null) return null;
    try {
      const p = JSON.parse(raw) as Partial<GuestRecord>;
      if (typeof p.token === 'string' && typeof p.playerId === 'string' && typeof p.handle === 'string') {
        return { token: p.token, playerId: p.playerId, handle: p.handle };
      }
    } catch {
      // corrupt record → re-mint below
    }
    return null;
  };

  const mint = async (): Promise<GuestRecord> => {
    let res: Response;
    try {
      res = await fetchFn(httpUrl(cfg, '/api/guest'), { method: 'POST' });
    } catch {
      throw new AuthError('mint_failed');
    }
    if (!res.ok) throw new AuthError(res.status === 429 ? 'rate_limited' : 'mint_failed');
    const body = (await res.json()) as GuestRecord;
    const rec: GuestRecord = { token: body.token, playerId: body.playerId, handle: body.handle };
    storage.setItem(GUEST_KEY, JSON.stringify(rec));
    return rec;
  };

  /** Single-flight guard: concurrent callers with no stored record (fresh
   *  browser — e.g. HandleChip's mount-time getMe racing the user's first
   *  createTable) must share ONE mint. Without it, each POST /api/guest mints
   *  a distinct identity and the last write to k28.guest.v1 wins — the seat
   *  taken under the other identity is orphaned (403 not_seated). A failed
   *  mint clears the slot so the next caller retries. */
  let inflight: Promise<GuestRecord> | null = null;
  const mintOnce = (): Promise<GuestRecord> =>
    (inflight ??= mint().finally(() => {
      inflight = null;
    }));

  return {
    kind: 'guest',
    async getToken() {
      return (read() ?? (await mintOnce())).token;
    },
    async onUnauthorized() {
      storage.removeItem(GUEST_KEY);
      await mintOnce();
    },
    async getHandle() {
      return read()?.handle ?? null;
    },
    async rename(handle) {
      const rec = read() ?? (await mintOnce());
      let res: Response;
      try {
        res = await fetchFn(httpUrl(cfg, '/api/guest/rename'), {
          method: 'POST',
          headers: { authorization: `Bearer ${rec.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ handle }),
        });
      } catch {
        return { ok: false, message: 'Network problem — try again.' };
      }
      if (!res.ok) {
        return {
          ok: false,
          message: res.status === 429 ? 'Slow down a moment and try again.' : 'Could not save the name.',
        };
      }
      const body = (await res.json()) as GuestRecord;
      storage.setItem(
        GUEST_KEY,
        JSON.stringify({ token: body.token, playerId: body.playerId, handle: body.handle }),
      );
      return { ok: true };
    },
    upgrade: {
      available: false,
      withEmail: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
      setHandle: async () => ({ ok: false, message: 'Handles need the Supabase build.' }),
    },
  };
}

function supabaseProvider(cfg: AppConfig, load: (url: string, key: string) => Promise<SupabaseLike>): TokenProvider {
  let clientP: Promise<SupabaseLike> | null = null;
  // cfg.supabaseUrl/supabaseKey are non-null here: hasSupabase gated the branch.
  const client = (): Promise<SupabaseLike> => (clientP ??= load(cfg.supabaseUrl!, cfg.supabaseKey!));

  const session = async () => {
    const c = await client();
    const { data } = await c.auth.getSession();
    if (data.session !== null) return data.session;
    const signed = await c.auth.signInAnonymously();
    if (signed.error !== null || signed.data.session === null) throw new AuthError('signin_failed');
    return signed.data.session;
  };

  // Shared by rename() and upgrade.setHandle(): the server reads
  // user_metadata.handle off the JWT, which only changes on a fresh access
  // token — so both handle-writing entry points force a refresh afterward.
  const writeHandle = async (handle: string): Promise<{ ok: boolean; message?: string }> => {
    const c = await client();
    const { error } = await c.auth.updateUser({ data: { handle } });
    if (error !== null) return { ok: false, message: error.message };
    await c.auth.refreshSession();
    return { ok: true };
  };

  return {
    kind: 'supabase',
    async getToken() {
      return (await session()).access_token;
    },
    async onUnauthorized() {
      const c = await client();
      const r = await c.auth.refreshSession();
      if (r.error !== null || r.data.session === null) {
        const signed = await c.auth.signInAnonymously();
        if (signed.error !== null || signed.data.session === null) throw new AuthError('signin_failed');
      }
    },
    async getHandle() {
      const c = await client();
      const { data } = await c.auth.getSession();
      const h = data.session?.user?.user_metadata?.handle;
      return typeof h === 'string' && h.length > 0 ? h : null;
    },
    rename: writeHandle,
    upgrade: {
      available: true,
      async withEmail(email, password) {
        const c = await client();
        const { error } = await c.auth.updateUser({ email, password });
        return error !== null ? { ok: false, message: error.message } : { ok: true };
      },
      setHandle: writeHandle,
    },
  };
}
