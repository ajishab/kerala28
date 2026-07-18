import { describe, expect, it, vi } from 'vitest';
import { readConfig } from '../src/config';
import { AuthError, createTokenProvider, GUEST_KEY, googleReturnError, type StorageLike, type SupabaseLike } from '../src/auth';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const GUEST_CFG = readConfig({});
const SB_CFG = readConfig({
  VITE_SUPABASE_URL: 'https://p.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_pub_x',
});
const SB_OAUTH_CFG = readConfig({
  VITE_SUPABASE_URL: 'https://p.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_pub_x',
  VITE_OAUTH_GOOGLE: 'true',
});

const neverCalledFetch: typeof fetch = (() => {
  throw new Error('fetch should not be called');
}) as unknown as typeof fetch;

function guestFetch(bodies: Array<{ status: number; body: unknown }>): { fn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    const next = bodies.shift() ?? { status: 500, body: { error: 'exhausted' } };
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { fn, calls };
}

describe('provider selection is build-env-driven', () => {
  it('guest when supabase env is absent; loadSupabase is never touched', async () => {
    const load = vi.fn();
    const { fn } = guestFetch([{ status: 200, body: { token: 'p.s', playerId: 'id1', handle: 'Guest-AAAA' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage(), loadSupabase: load });
    expect(p.kind).toBe('guest');
    await p.getToken();
    expect(load).not.toHaveBeenCalled();
  });

  it('supabase when env is present', () => {
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fakeSupabase().client });
    expect(p.kind).toBe('supabase');
    expect(p.upgrade.available).toBe(true);
  });
});

describe('guest path', () => {
  it('mints once, persists under k28.guest.v1, then reuses without network', async () => {
    const storage = memStorage();
    const { fn, calls } = guestFetch([{ status: 200, body: { token: 'pay.sig', playerId: 'id1', handle: 'Guest-AAAA' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    expect(await p.getToken()).toBe('pay.sig');
    expect(await p.getToken()).toBe('pay.sig');
    expect(await p.getToken()).toBe('pay.sig');
    expect(calls).toEqual(['/api/guest']); // exactly one mint
    expect(JSON.parse(storage.getItem(GUEST_KEY)!)).toEqual({ token: 'pay.sig', playerId: 'id1', handle: 'Guest-AAAA' });
    expect(await p.getHandle()).toBe('Guest-AAAA');
  });

  it('onUnauthorized clears the record and re-mints once (new identity)', async () => {
    const storage = memStorage();
    const { fn, calls } = guestFetch([
      { status: 200, body: { token: 'old.sig', playerId: 'id1', handle: 'Guest-AAAA' } },
      { status: 200, body: { token: 'new.sig', playerId: 'id2', handle: 'Guest-BBBB' } },
    ]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    await p.getToken();
    await p.onUnauthorized();
    expect(await p.getToken()).toBe('new.sig');
    expect(calls).toHaveLength(2);
  });

  it('single-flights the mint: concurrent getToken on empty storage → ONE POST, ONE identity', async () => {
    // The first-visit race: NameBox's mount-time getMe() and the user's
    // Play-now createTable() both see no stored record. Without coalescing,
    // each mints a distinct identity and the later setItem overwrites the one
    // that took the seat → 403 not_seated on the very next call.
    const storage = memStorage();
    const { fn, calls } = guestFetch([
      { status: 200, body: { token: 'a.sig', playerId: 'idA', handle: 'Guest-AAAA' } },
      { status: 200, body: { token: 'b.sig', playerId: 'idB', handle: 'Guest-BBBB' } },
    ]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    const [t1, t2, t3] = await Promise.all([p.getToken(), p.getToken(), p.getToken()]);
    expect(calls).toEqual(['/api/guest']); // exactly one mint despite three concurrent callers
    expect(t1).toBe('a.sig');
    expect(t2).toBe('a.sig');
    expect(t3).toBe('a.sig');
    expect(JSON.parse(storage.getItem(GUEST_KEY)!)).toEqual({ token: 'a.sig', playerId: 'idA', handle: 'Guest-AAAA' });
  });

  it('a failed mint does not poison the single-flight slot: the next call re-mints', async () => {
    const storage = memStorage();
    const { fn, calls } = guestFetch([
      { status: 500, body: { error: 'boom' } },
      { status: 200, body: { token: 'ok.sig', playerId: 'id1', handle: 'Guest-DDDD' } },
    ]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    const results = await Promise.allSettled([p.getToken(), p.getToken()]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']); // both callers share the one failure
    expect(calls).toHaveLength(1);
    expect(await p.getToken()).toBe('ok.sig'); // fresh attempt after the failure
    expect(calls).toHaveLength(2);
  });

  it('surfaces 429 as AuthError code rate_limited (the socket holds 30 s on it)', async () => {
    const { fn } = guestFetch([{ status: 429, body: { error: 'rate_limited' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage() });
    await expect(p.getToken()).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(p.getToken()).rejects.toBeInstanceOf(AuthError);
  });

  it('ignores corrupt stored records and re-mints', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, '{not json');
    const { fn, calls } = guestFetch([{ status: 200, body: { token: 't.s', playerId: 'p', handle: 'Guest-CCCC' } }]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    expect(await p.getToken()).toBe('t.s');
    expect(calls).toHaveLength(1);
  });

  it('upgrade is unavailable on the guest path', async () => {
    const { fn } = guestFetch([]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage: memStorage() });
    expect(p.upgrade.available).toBe(false);
    expect((await p.upgrade.withEmail('a@b.c', 'password1')).ok).toBe(false);
    expect((await p.upgrade.setHandle('X')).ok).toBe(false);
  });

  it('getToken awaits an in-flight rename → a table created right after Play uses the NEW name', async () => {
    // The Home bug: NameBox.save() fires rename() on blur, then the Play click
    // reads the token to create the table. Without the barrier, getToken() reads
    // the still-old stored record and the seat is snapshotted under Guest-XXXX.
    const storage = memStorage();
    const { fn } = guestFetch([
      { status: 200, body: { token: 'old.sig', playerId: 'id1', handle: 'Guest-AAAA' } },
      { status: 200, body: { token: 'new.sig', playerId: 'id1', handle: 'Alice' } },
    ]);
    const p = createTokenProvider(GUEST_CFG, { fetchFn: fn, storage });
    expect(await p.getToken()).toBe('old.sig'); // fresh guest minted, default handle

    const renaming = p.rename('Alice'); // NOT awaited — mirrors the blur→click gesture
    const tokenForCreate = await p.getToken(); // the Play click's createTable
    expect(tokenForCreate).toBe('new.sig'); // barrier waited for the rename to land
    await renaming;
  });
});

function fakeSupabase(opts?: { startSignedIn?: boolean }) {
  let session: { access_token: string; user?: { user_metadata?: Record<string, unknown> } } | null =
    opts?.startSignedIn ? { access_token: 'jwt.a.1', user: { user_metadata: { handle: 'Ajish' } } } : null;
  const counters = { getSession: 0, signIn: 0, refresh: 0, updates: [] as unknown[], link: 0, oauth: 0 };
  let signInResult: {
    session: { access_token: string } | null;
    error: { message: string; status?: number; code?: string } | null;
  } = { session: null, error: null };
  let linkError: { message: string; status?: number; code?: string } | null = null;
  const signOutCalls: Array<{ scope: 'global' | 'local' | 'others' } | undefined> = [];
  const client: SupabaseLike = {
    auth: {
      getSession: async () => {
        counters.getSession += 1;
        return { data: { session } };
      },
      signInAnonymously: async () => {
        counters.signIn += 1;
        session = { access_token: `jwt.a.${counters.signIn}`, user: { user_metadata: {} } };
        return { data: { session }, error: null };
      },
      refreshSession: async () => {
        counters.refresh += 1;
        if (session) session = { ...session, access_token: `jwt.r.${counters.refresh}` };
        return { data: { session }, error: session ? null : { message: 'no session' } };
      },
      updateUser: async (attrs) => {
        counters.updates.push(attrs);
        return { error: null };
      },
      signInWithPassword: async () => {
        if (signInResult.error === null && signInResult.session !== null) {
          session = { access_token: signInResult.session.access_token, user: { user_metadata: {} } };
        }
        return { data: { session: signInResult.session }, error: signInResult.error };
      },
      resetPasswordForEmail: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signOut: async (options) => {
        signOutCalls.push(options);
        session = null;
        return { error: null };
      },
      linkIdentity: async () => {
        counters.link += 1;
        return linkError !== null
          ? { data: { provider: null, url: null }, error: linkError }
          : { data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null };
      },
      signInWithOAuth: async () => {
        counters.oauth += 1;
        return { data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null };
      },
    },
  };
  return {
    client,
    counters,
    get signOutCalls() {
      return signOutCalls;
    },
    set signInResult(r: typeof signInResult) {
      signInResult = r;
    },
    set linkError(e: { message: string; status?: number; code?: string } | null) {
      linkError = e;
    },
  };
}

describe('supabase path', () => {
  it('signs in anonymously when no session exists, then reuses the session', async () => {
    const { client, counters } = fakeSupabase();
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect(await p.getToken()).toBe('jwt.a.1');
    expect(await p.getToken()).toBe('jwt.a.1');
    expect(counters.signIn).toBe(1); // one anonymous identity, not one per call
  });

  it('lazy-loads the SDK exactly once', async () => {
    const { client } = fakeSupabase();
    const load = vi.fn(async () => client);
    const p = createTokenProvider(SB_CFG, { loadSupabase: load });
    expect(load).not.toHaveBeenCalled(); // nothing at construction
    await p.getToken();
    await p.getToken();
    await p.getHandle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('onUnauthorized refreshes the session; falls back to a fresh anonymous sign-in', async () => {
    const withSession = fakeSupabase({ startSignedIn: true });
    const p1 = createTokenProvider(SB_CFG, { loadSupabase: async () => withSession.client });
    await p1.onUnauthorized();
    expect(withSession.counters.refresh).toBe(1);
    expect(withSession.counters.signIn).toBe(0);

    const noSession = fakeSupabase();
    const p2 = createTokenProvider(SB_CFG, { loadSupabase: async () => noSession.client });
    await p2.onUnauthorized(); // refresh fails (no session) → anonymous sign-in
    expect(noSession.counters.signIn).toBe(1);
  });

  it('getHandle reads user_metadata.handle', async () => {
    const { client } = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect(await p.getHandle()).toBe('Ajish');
  });

  it('upgrade retries email-only when the password is already set (fixes the stuck resubmit)', async () => {
    // A prior attempt already set the password, but the email change awaited
    // confirmation. Resubmitting the same password makes Supabase reject the
    // WHOLE call with same_password, so the email confirmation never re-sends.
    // The upgrade must fall back to an email-only update and succeed.
    const calls: Array<{ email?: string; password?: string }> = [];
    const client: SupabaseLike = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'jwt', user: { user_metadata: {} } } } }),
        signInAnonymously: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        refreshSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        updateUser: async (attrs) => {
          calls.push(attrs);
          if (attrs.password !== undefined) {
            return { error: { message: 'New password should be different from the old password.', code: 'same_password', status: 422 } };
          }
          return { error: null };
        },
        signInWithPassword: async () => ({ data: { session: null }, error: null }),
        resetPasswordForEmail: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        signOut: async () => ({ error: null }),
        linkIdentity: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
        signInWithOAuth: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
      },
    };
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    const r = await p.upgrade.withEmail('new@acct.com', 'password1');
    expect(r.ok).toBe(true);
    expect(calls).toEqual([{ email: 'new@acct.com', password: 'password1' }, { email: 'new@acct.com' }]); // fell back to email-only
  });

  it('upgrade maps errors to honest copy — never the raw Supabase message', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    fake.client.auth.updateUser = async () => ({
      error: { message: 'A user with this email address has already been registered', code: 'email_exists', status: 422 },
    });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
    const r = await p.upgrade.withEmail('taken@acct.com', 'password1');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/already has an account/);
    expect(r.message).not.toMatch(/registered/); // not the raw Supabase text
  });

  it('upgrade seam: withEmail and setHandle call updateUser (sub is preserved by Supabase)', async () => {
    const { client, counters } = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect((await p.upgrade.withEmail('a@b.c', 'password1')).ok).toBe(true);
    expect((await p.upgrade.setHandle('NewName')).ok).toBe(true);
    expect(counters.updates).toEqual([{ email: 'a@b.c', password: 'password1' }, { data: { handle: 'NewName' } }]);
  });

  it('signIn.withEmail success replaces the session: the next getToken() returns the account token', async () => {
    const fake = fakeSupabase({ startSignedIn: true }); // anonymous session active
    fake.signInResult = { session: { access_token: 'account-token' }, error: null };
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
    expect((await p.signIn.withEmail('a@b.com', 'secret123')).ok).toBe(true);
    expect(await p.getToken()).toBe('account-token');
  });

  it("wrong password: honest copy, and the anonymous session survives (no signOut-first)", async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    fake.signInResult = { session: null, error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' } };
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
    const r = await p.signIn.withEmail('a@b.com', 'wrong');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/didn't match/);
    expect(await p.getToken()).toBeTruthy(); // still the anonymous session — no stranding on failure
  });

  it('sign-in rate limit maps to the shared slow-down copy', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    fake.signInResult = { session: null, error: { message: 'over rate limit', status: 429, code: 'over_request_rate_limit' } };
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
    expect((await p.signIn.withEmail('a@b.com', 'x')).message).toMatch(/Slow down/);
  });

  it('password recovery: resetPassword sends the email, onPasswordRecovery fires only on PASSWORD_RECOVERY, setNewPassword updates', async () => {
    const hold: { cb: ((event: string, session: unknown) => void) | null } = { cb: null };
    const calls: string[] = [];
    const client: SupabaseLike = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'jwt', user: { user_metadata: {} } } } }),
        signInAnonymously: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        refreshSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        updateUser: async (a) => {
          calls.push(`update:${a.password ?? ''}`);
          return { error: null };
        },
        signInWithPassword: async () => ({ data: { session: null }, error: null }),
        resetPasswordForEmail: async (email) => {
          calls.push(`reset:${email}`);
          return { error: null };
        },
        onAuthStateChange: (cb) => {
          hold.cb = cb;
          return { data: { subscription: { unsubscribe: () => calls.push('unsub') } } };
        },
        signOut: async () => ({ error: null }),
        linkIdentity: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
        signInWithOAuth: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
      },
    };
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });

    expect((await p.signIn.resetPassword('a@b.com')).ok).toBe(true);
    expect(calls).toContain('reset:a@b.com');

    const recovered = vi.fn();
    const unsub = p.onPasswordRecovery(recovered);
    await Promise.resolve(); // client() promise resolves → subscription attaches
    await Promise.resolve();
    hold.cb?.('SIGNED_IN', null);
    expect(recovered).not.toHaveBeenCalled(); // only the recovery event routes to the reset screen
    hold.cb?.('PASSWORD_RECOVERY', null);
    expect(recovered).toHaveBeenCalledTimes(1);
    unsub();
    expect(calls).toContain('unsub');

    expect((await p.setNewPassword('newpass12')).ok).toBe(true);
    expect(calls).toContain('update:newpass12');
  });

  it('guest path: resetPassword unavailable, onPasswordRecovery is a safe no-op, setNewPassword unavailable', async () => {
    const p = createTokenProvider(GUEST_CFG, { fetchFn: neverCalledFetch, storage: memStorage() });
    expect((await p.signIn.resetPassword('a@b.com')).ok).toBe(false);
    expect((await p.setNewPassword('x')).ok).toBe(false);
    expect(() => p.onPasswordRecovery(() => undefined)()).not.toThrow();
  });

  it('signOut is local-scope only (never global — other devices stay signed in)', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client });
    await p.signOut();
    expect(fake.signOutCalls).toEqual([{ scope: 'local' }]);
  });

  it('guest provider: signIn unavailable, signOut is a safe no-op', async () => {
    const p = createTokenProvider(GUEST_CFG, { fetchFn: neverCalledFetch, storage: memStorage() });
    expect(p.signIn.available).toBe(false);
    expect((await p.signIn.withEmail('a@b.com', 'x')).ok).toBe(false);
    await expect(p.signOut()).resolves.toBeUndefined();
  });

  it('getToken awaits an in-flight rename → the refreshed token (with the handle claim) is used', async () => {
    // Supabase mirror of the Home bug: rename() does updateUser + refreshSession
    // (two hops); the Play click's getToken() must return the POST-refresh token,
    // not the pre-rename anonymous session.
    const { client } = fakeSupabase({ startSignedIn: true }); // session jwt.a.1
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => client });
    expect(await p.getToken()).toBe('jwt.a.1');

    const renaming = p.rename('NewName'); // NOT awaited — the blur→click gesture
    const tokenForCreate = await p.getToken(); // createTable reads the token
    expect(tokenForCreate).toBe('jwt.r.1'); // barrier waited for refreshSession; pre-fix returns jwt.a.1
    await renaming;
  });

  it('a failed rename does not wedge getToken (it falls through with the current token)', async () => {
    const withSession = fakeSupabase({ startSignedIn: true });
    // make updateUser reject so the rename promise settles as a failure
    withSession.client.auth.updateUser = async () => ({ error: { message: 'boom' } });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => withSession.client });
    const renaming = p.rename('NewName');
    await expect(p.getToken()).resolves.toBe('jwt.a.1'); // barrier swallows the failure, current token returned
    await renaming;
  });

  it('continueWithGoogle.start LINKS the current identity (carry-over) — one linkIdentity, no switch', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_OAUTH_CFG, { loadSupabase: async () => fake.client });
    expect(p.continueWithGoogle.available).toBe(true);
    expect(await p.continueWithGoogle.start()).toEqual({ ok: true });
    expect(fake.counters.link).toBe(1);
    expect(fake.counters.oauth).toBe(0); // linking is primary; no signInWithOAuth
  });

  it('a start error (manual linking disabled) maps to honest copy — never the raw SDK message', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    fake.linkError = { message: 'Manual linking is disabled', code: 'manual_linking_disabled', status: 422 };
    const p = createTokenProvider(SB_OAUTH_CFG, { loadSupabase: async () => fake.client });
    const r = await p.continueWithGoogle.start();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/isn't available/);
    expect(r.message).not.toMatch(/disabled/i); // not the raw Supabase text
  });

  it('the already-exists fallback signs in via signInWithOAuth and never re-calls linkIdentity (no loop)', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_OAUTH_CFG, { loadSupabase: async () => fake.client });
    expect(await p.continueWithGoogle.signInWithGoogle()).toEqual({ ok: true });
    expect(fake.counters.oauth).toBe(1);
    expect(fake.counters.link).toBe(0); // the switch never loops back into a link
  });

  it('availability is gated by VITE_OAUTH_GOOGLE — off on a Supabase build without the flag', async () => {
    const fake = fakeSupabase({ startSignedIn: true });
    const p = createTokenProvider(SB_CFG, { loadSupabase: async () => fake.client }); // flag absent
    expect(p.continueWithGoogle.available).toBe(false);
  });

  it('onGoogleReturn fires the handler once per SIGNED_IN and ignores every other event (USER_UPDATED never lands from the OAuth return)', async () => {
    const hold: { cb: ((event: string, session: unknown) => void) | null } = { cb: null };
    const client: SupabaseLike = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'jwt', user: { user_metadata: {} } } } }),
        signInAnonymously: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        refreshSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
        updateUser: async () => ({ error: null }),
        signInWithPassword: async () => ({ data: { session: null }, error: null }),
        resetPasswordForEmail: async () => ({ error: null }),
        onAuthStateChange: (cb) => {
          hold.cb = cb;
          return { data: { subscription: { unsubscribe: () => undefined } } };
        },
        signOut: async () => ({ error: null }),
        linkIdentity: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
        signInWithOAuth: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
      },
    };
    const p = createTokenProvider(SB_OAUTH_CFG, { loadSupabase: async () => client });
    let calls = 0;
    const unsub = p.onGoogleReturn(() => { calls += 1; });
    await Promise.resolve(); // client() resolves → subscription attaches
    await Promise.resolve();
    hold.cb?.('TOKEN_REFRESHED', null); // ignored
    hold.cb?.('USER_UPDATED', null); // ignored — the linkIdentity OAuth return never emits this
    hold.cb?.('SIGNED_IN', null); // the one true return signal (link AND switch both land here)
    expect(calls).toBe(1);
    unsub();
  });

  it('guest path: continueWithGoogle unavailable, onGoogleReturn is a safe no-op', async () => {
    const p = createTokenProvider(GUEST_CFG, { fetchFn: neverCalledFetch, storage: memStorage() });
    expect(p.continueWithGoogle.available).toBe(false);
    expect((await p.continueWithGoogle.start()).ok).toBe(false);
    expect((await p.continueWithGoogle.signInWithGoogle()).ok).toBe(false);
    expect(() => p.onGoogleReturn(() => undefined)()).not.toThrow();
  });
});

describe('googleReturnError — OAuth return classification', () => {
  it('detects the whole already-registered family (identity_already_exists / email_exists / user_already_exists) in hash or query; null otherwise', () => {
    expect(
      googleReturnError('#error=server_error&error_code=identity_already_exists&error_description=x', ''),
    ).toBe('already_exists');
    expect(googleReturnError('', '?error=server_error&error_code=identity_already_exists')).toBe('already_exists');
    // The real code Supabase returned in production when the Google email already
    // had an email+password account:
    expect(googleReturnError('#error=invalid_request&error_code=email_exists&error_description=x', '')).toBe('already_exists');
    expect(googleReturnError('', '?error=invalid_request&error_code=email_exists')).toBe('already_exists');
    expect(googleReturnError('', '?error_code=user_already_exists')).toBe('already_exists');
    expect(googleReturnError('#error=server_error&error_code=access_denied', '')).toBeNull(); // other errors don't trigger the fallback
    expect(googleReturnError('#access_token=abc&token_type=bearer', '')).toBeNull();
    expect(googleReturnError('', '')).toBeNull();
  });
});
