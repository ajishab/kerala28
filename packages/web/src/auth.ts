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

/** Marker persisted (sessionStorage, same-tab) the instant a button arms the
 *  Google redirect, so the return handler only banners a REAL Google return —
 *  never a first-visit anonymous sign-in (which also fires SIGNED_IN). Its VALUE
 *  also carries which operation was armed: 'link' (carry-over) or 'switch' (the
 *  already-exists fallback). Both come back as one SIGNED_IN, so the value — not
 *  the auth event — is the ONLY honest signal of link-vs-switch. */
export const GOOGLE_PENDING_KEY = 'k28.google.pending';

/** The Supabase error codes that all mean "this Google account is already tied to
 *  a Kerala28 account" — linkIdentity reports `identity_already_exists` when the
 *  Google identity is on another user, and `email_exists`/`user_already_exists`
 *  when the account collides by email (e.g. an email+password account made with
 *  the same address). All three take the same fallback: sign into that account. */
const OAUTH_EXISTS_CODES = new Set(['identity_already_exists', 'email_exists', 'user_already_exists']);

/** Classify an OAuth (Continue-with-Google) return from the URL. Supabase leaves
 *  the already-exists collision in the redirect's error params (hash for
 *  implicit-style returns, query for PKCE); detectSessionInUrl consumes only
 *  SUCCESS tokens, so this is the honest, deterministic signal for the fallback. */
export function googleReturnError(hash: string, search: string): 'already_exists' | null {
  for (const raw of [hash.replace(/^#/, ''), search.replace(/^\?/, '')]) {
    const code = new URLSearchParams(raw).get('error_code');
    if (code !== null && OAUTH_EXISTS_CODES.has(code)) return 'already_exists';
  }
  return null;
}

export class AuthError extends Error {
  readonly code: 'rate_limited' | 'mint_failed' | 'signin_failed';
  constructor(code: 'rate_limited' | 'mint_failed' | 'signin_failed') {
    super(`auth: ${code}`);
    this.code = code;
  }
}

/** Honest copy for password sign-in failures (apiErrorCopy conventions —
 *  never a raw SDK message; tokens/emails never logged). */
function signInErrorCopy(error: { message: string; status?: number; code?: string } | null): string {
  if (error?.code === 'invalid_credentials' || error?.status === 400) {
    return "Email or password didn't match an account — check them and try again.";
  }
  if (error?.status === 429 || error?.code === 'over_request_rate_limit') {
    return 'Slow down a moment and try again.';
  }
  return 'Could not sign you in — try again.';
}

/** Honest copy for continue-with-Google failures (never a raw SDK message;
 *  tokens/emails never logged). identity_already_exists never reaches here — it
 *  surfaces on the OAuth return as URL params, not as a start-time error. */
function continueWithGoogleErrorCopy(error: { message: string; status?: number; code?: string } | null): string {
  if (error?.code === 'manual_linking_disabled') return "Google sign-in isn't available right now.";
  if (error?.status === 429 || error?.code === 'over_request_rate_limit') return 'Slow down a moment and try again.';
  return 'Could not continue with Google — try again.';
}

/** True when updateUser rejected because the new password equals the current
 *  one — Supabase's `same_password`. Hit when a guest re-submits the upgrade
 *  after a prior attempt already set the password (the email change was still
 *  awaiting confirmation), which otherwise aborts the whole call. */
function isSamePassword(error: { message: string; code?: string } | null): boolean {
  return error?.code === 'same_password' || /different from the old/i.test(error?.message ?? '');
}

/** Honest copy for account-upgrade failures (never the raw Supabase message). */
function upgradeErrorCopy(error: { message: string; code?: string; status?: number } | null): string {
  const code = error?.code;
  if (code === 'email_exists' || code === 'user_already_exists') {
    return 'That email already has an account — sign in with it instead.';
  }
  if (code === 'weak_password') return 'Pick a stronger password — at least 8 characters.';
  if (code === 'validation_failed') return 'Check the email address and try again.';
  if (error?.status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Too many attempts — wait a minute and try again.';
  }
  return 'Could not save the account — try again.';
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
    }): Promise<{ error: { message: string; code?: string; status?: number } | null }>;
    signInWithPassword(credentials: { email: string; password: string }): Promise<{
      data: { session: { access_token: string } | null };
      error: { message: string; status?: number; code?: string } | null;
    }>;
    resetPasswordForEmail(
      email: string,
      options?: { redirectTo?: string },
    ): Promise<{ error: { message: string; status?: number; code?: string } | null }>;
    onAuthStateChange(
      cb: (event: string, session: unknown) => void,
    ): { data: { subscription: { unsubscribe(): void } } };
    signOut(options?: { scope: 'global' | 'local' | 'others' }): Promise<{ error: { message: string } | null }>;
    /** OAuth carry-over LINK (primary): attaches Google to the CURRENT user,
     *  preserving sub === playerId. Same OAuthResponse union as signInWithOAuth.
     *  Requires security_manual_linking_enabled=true on the project. By default
     *  the SDK performs window.location navigation itself on success. */
    linkIdentity(credentials: {
      provider: 'google';
      options?: { redirectTo?: string; skipBrowserRedirect?: boolean; scopes?: string; queryParams?: Record<string, string> };
    }): Promise<{
      data: { provider: 'google' | null; url: string | null };
      error: { message: string; status?: number; code?: string } | null;
    }>;
    /** OAuth SIGN-IN (fallback = a switch to an existing Google account). By
     *  default the SDK performs window.location navigation itself on success. */
    signInWithOAuth(credentials: {
      provider: 'google';
      options?: { redirectTo?: string; skipBrowserRedirect?: boolean; scopes?: string; queryParams?: Record<string, string> };
    }): Promise<{
      data: { provider: 'google' | null; url: string | null };
      error: { message: string; status?: number; code?: string } | null;
    }>;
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
  /** Returning-account seam ("I already have an account" — distinct from
   *  upgrade, which attaches credentials to the CURRENT identity). Supabase
   *  signInWithPassword REPLACES the SDK's persisted session; the previously
   *  active anonymous identity is left behind, never merged. On failure the
   *  anonymous session is untouched. Guest builds: available=false, UI hidden. */
  signIn: {
    available: boolean;
    withEmail(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
    /** Send the branded password-reset email. The link returns to site_url
     *  (kerala28.com) in recovery mode. Guest: unavailable. */
    resetPassword(email: string): Promise<{ ok: boolean; message?: string }>;
  };
  /** Continue-with-Google seam (Supabase only; guest = unavailable). `start`
   *  is the PRIMARY path — linkIdentity LINKS Google to the current anonymous
   *  identity (sub === playerId preserved, so records/ratings carry over, same
   *  guarantee as upgrade.withEmail). It ARMS a redirect (app → Google → app);
   *  the RESULT is processed on the next load by detectSessionInUrl, not by this
   *  promise. `signInWithGoogle` is the honest FALLBACK — a switch to an already-
   *  registered Google account, triggered only by a distinct user tap on the
   *  return-time prompt (never an automatic second redirect → cannot loop). */
  continueWithGoogle: {
    available: boolean;
    start(): Promise<{ ok: boolean; message?: string }>;
    signInWithGoogle(): Promise<{ ok: boolean; message?: string }>;
  };
  /** Fire when an OAuth return lands a session. BOTH the carry-over link and the
   *  fallback switch come back as a session-in-URL, and the SDK emits ONE
   *  `SIGNED_IN` for both (auth-js: _initialize → _getSessionFromURL → SIGNED_IN;
   *  USER_UPDATED is only from updateUser / the id_token link path, never the
   *  linkIdentity OAuth redirect return) — so this handler takes NO kind and the
   *  caller discriminates link-vs-switch from the pending-marker VALUE. SIGNED_IN
   *  also fires on first-visit anonymous sign-in, so the caller still gates on the
   *  marker's presence. Returns an unsubscribe fn. Guest: no-op unsubscribe. */
  onGoogleReturn(handler: () => void): () => void;
  /** Subscribe to Supabase's PASSWORD_RECOVERY event — fired when a reset link
   *  is opened. The app routes to the reset screen. Returns an unsubscribe fn.
   *  Guest: no-op (returns a no-op unsubscribe). */
  onPasswordRecovery(handler: () => void): () => void;
  /** Set a new password while in a recovery session (after a reset link).
   *  Guest: unavailable. */
  setNewPassword(password: string): Promise<{ ok: boolean; message?: string }>;
  /** Sign out of THIS device only (scope 'local' — the SDK default 'global'
   *  revokes every device). After it resolves, the next getToken() mints a
   *  fresh anonymous identity: first-visit behavior. Guest: no-op, never rendered. */
  signOut(): Promise<void>;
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
  const base = hasSupabase(cfg)
    ? supabaseProvider(cfg, deps.loadSupabase ?? defaultLoadSupabase)
    : guestProvider(cfg, deps.fetchFn ?? fetch, deps.storage ?? localStorage);
  return withRenameBarrier(base);
}

/** Close the rename→create race. NameBox saves the typed name on blur — which,
 *  in the same click gesture, precedes the Play/Join/queue handler that calls
 *  getToken() to create or join a seat. A seat's handle is snapshotted from that
 *  token at join and never re-read, so if getToken() returns before the rename
 *  lands (Supabase: updateUser + refreshSession; guest: the re-signed token),
 *  the seat is stuck under the old Guest-XXXX name. rename()/setHandle() register
 *  the in-flight write synchronously; getToken() awaits it first. A rename that
 *  fails must not wedge auth — getToken() falls through with the current token. */
function withRenameBarrier(base: TokenProvider): TokenProvider {
  let pending: Promise<unknown> | null = null;
  const track = <T>(p: Promise<T>): Promise<T> => {
    pending = p;
    void Promise.resolve(p)
      .catch(() => undefined)
      .finally(() => {
        if (pending === p) pending = null;
      });
    return p;
  };
  return {
    ...base,
    async getToken() {
      if (pending !== null) {
        try {
          await pending;
        } catch {
          // rename failed (user saw the notice); create/join proceeds with the current token
        }
      }
      return base.getToken();
    },
    rename: (handle) => track(base.rename(handle)),
    upgrade: { ...base.upgrade, setHandle: (handle) => track(base.upgrade.setHandle(handle)) },
  };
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
   *  browser — e.g. NameBox's mount-time getMe racing the user's first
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
    signIn: {
      available: false,
      withEmail: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
      resetPassword: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
    },
    continueWithGoogle: {
      available: false,
      start: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
      signInWithGoogle: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
    },
    onGoogleReturn: () => () => undefined, // no OAuth on the guest path
    onPasswordRecovery: () => () => undefined, // no recovery on the guest path
    setNewPassword: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
    async signOut() {
      // Nothing to sign out of: guest identity is device-local by construction,
      // and the affordance never renders (signIn.available gates all sign-in/out UI).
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
        const first = await c.auth.updateUser({ email, password });
        if (first.error === null) return { ok: true };
        // A re-submit after the password was already set on a prior attempt:
        // Supabase rejects the WHOLE call with same_password, so the email
        // change (and its confirmation) never lands. Retry email-only so the
        // upgrade completes and the confirmation re-sends.
        if (isSamePassword(first.error)) {
          const retry = await c.auth.updateUser({ email });
          return retry.error === null ? { ok: true } : { ok: false, message: upgradeErrorCopy(retry.error) };
        }
        return { ok: false, message: upgradeErrorCopy(first.error) };
      },
      setHandle: writeHandle,
    },
    signIn: {
      available: true,
      async withEmail(email, password) {
        const c = await client();
        const { data, error } = await c.auth.signInWithPassword({ email, password });
        if (error !== null || data.session === null) return { ok: false, message: signInErrorCopy(error) };
        return { ok: true };
      },
      async resetPassword(email) {
        const c = await client();
        // redirectTo omitted: the link returns to the project's site_url
        // (kerala28.com), where the SDK detects recovery and fires the event.
        const { error } = await c.auth.resetPasswordForEmail(email);
        return error !== null ? { ok: false, message: upgradeErrorCopy(error) } : { ok: true };
      },
    },
    continueWithGoogle: {
      available: cfg.oauthGoogle === true,
      async start() {
        const c = await client();
        // linkIdentity redirects to Google; identity_already_exists does NOT
        // surface here — it comes back as URL error params on the return (§R3).
        // On a started link the SDK has already navigated; the error branch below
        // is the couldn't-even-start case (e.g. manual linking disabled).
        const { error } = await c.auth.linkIdentity({
          provider: 'google',
          options: { redirectTo: window.location.origin }, // site_url covers kerala28.com
        });
        if (error !== null) return { ok: false, message: continueWithGoogleErrorCopy(error) };
        return { ok: true };
      },
      async signInWithGoogle() {
        // The honest fallback: a switch to the existing Google account. Cannot
        // return identity_already_exists (that is exactly what this is for), so
        // the return is a clean SIGNED_IN — no loop.
        const c = await client();
        const { error } = await c.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: window.location.origin },
        });
        if (error !== null) return { ok: false, message: continueWithGoogleErrorCopy(error) };
        return { ok: true };
      },
    },
    onGoogleReturn(handler) {
      let unsub: (() => void) | null = null;
      // Client init processes the return in the URL; subscribe as soon as ready
      // so the SIGNED_IN event isn't missed (mirrors onPasswordRecovery). BOTH the
      // carry-over link and the fallback switch land a session-in-URL and emit a
      // single SIGNED_IN — USER_UPDATED is never fired by the linkIdentity OAuth
      // return, so we do NOT map it (that would be a dead branch); the caller reads
      // the pending-marker VALUE to tell link from switch.
      void client().then((c) => {
        const { data } = c.auth.onAuthStateChange((event) => {
          if (event === 'SIGNED_IN') handler();
        });
        unsub = () => data.subscription.unsubscribe();
      });
      return () => unsub?.();
    },
    onPasswordRecovery(handler) {
      let unsub: (() => void) | null = null;
      // Client init processes the recovery token in the URL; subscribe as soon
      // as it's ready so the PASSWORD_RECOVERY event isn't missed.
      void client().then((c) => {
        const { data } = c.auth.onAuthStateChange((event) => {
          if (event === 'PASSWORD_RECOVERY') handler();
        });
        unsub = () => data.subscription.unsubscribe();
      });
      return () => unsub?.();
    },
    async setNewPassword(password) {
      const c = await client();
      const { error } = await c.auth.updateUser({ password });
      return error !== null ? { ok: false, message: upgradeErrorCopy(error) } : { ok: true };
    },
    async signOut() {
      const c = await client();
      await c.auth.signOut({ scope: 'local' }); // errors ignored: the SDK clears the local session either way
    },
  };
}
