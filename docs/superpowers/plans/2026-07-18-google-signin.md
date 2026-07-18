# Kerala28 — Continue with Google (OAuth, record carries over) — Plan 13

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Branch:** `feat/google-signin` (cut from `main`).

**Goal:** One-tap **"Continue with Google"** for anonymous guests on the Supabase build, with the guest's record carrying over — all in `packages/web`:
1. **R1** — a Google-branded, ≥44px "Continue with Google" button shown ONLY to anonymous users on the Supabase build, in the Profile identity area AND the Home identity block; hidden once signed in; absent on the guest-only build; gated behind a new build/config flag `VITE_OAUTH_GOOGLE` (default off) so no dead button ships before Google is configured.
2. **R2** — a new `TokenProvider` capability `continueWithGoogle` (Supabase only; guest = unavailable): the **primary** path `linkIdentity({ provider:'google' })` links Google to the CURRENT anonymous identity (`sub === playerId` preserved → records/ratings carry over, same guarantee as `upgrade.withEmail`); the **fallback** — triggered only on the OAuth return when the Google account is already a Supabase user (`identity_already_exists`) — is a one-tap `signInWithOAuth({ provider:'google' })` switch. `SupabaseLike` gains `linkIdentity` + `signInWithOAuth`.
3. **R3** — OAuth return handling piggybacking on the existing recovery flow: the SDK's `detectSessionInUrl` (already on) processes the return during init; the app detects **success** (BOTH the carry-over link and the fallback switch return as a session-in-URL → the SDK fires a single `SIGNED_IN`, so link-vs-switch is discriminated by the value of a redirect-armed "pending" marker — NOT by the auth event) or the **already-exists error** (URL error params, exactly like the password-recovery return) and messages accordingly, with the same identity-swap hygiene the existing sign-in uses on a switch.

**Architecture:** The whole change is client presentation + the client-side auth seam. The Worker never touches OAuth — Supabase does. The seam mirrors four established shapes in `packages/web/src/auth.ts`: `signIn.withEmail` (availability flag + `{ ok, message }` contract), `resetPassword` (a fire-and-return-later redirect primitive), `onPasswordRecovery` (subscribe-on-ready to `onAuthStateChange`), and the guest no-op family. The fallback is NOT inside `start()` because `identity_already_exists` is unknowable at call time — `linkIdentity` only redirects to Google; Supabase discovers the collision after Google authenticates and reports it via URL error params on the return. The fallback therefore lives on the RETURN as a **distinct user gesture** (one tap), calling a second primitive `signInWithGoogle()` → `signInWithOAuth`, which cannot itself return `identity_already_exists` (signing in to an existing Google account is exactly its job) — so the flow is honest and cannot loop. Config lives out of the codebase (a Google Cloud OAuth client + a Supabase Management-API PATCH), enumerated in Task 3; because the change is client-only, no staging redeploy is needed and the guest e2e path is unaffected.

**Tech Stack:** Preact + TypeScript + Vite (`packages/web`), vitest + @testing-library/preact (jsdom, fake timers), Playwright e2e. `@supabase/supabase-js` is already bundled (behind a lazy dynamic import). Inline SVG + CSS only. No new dependencies.

## Global Constraints

Standing design laws (binding — restated verbatim):

- **CLIENT-ONLY CODE:** `packages/server` and `packages/engine` are **READ-ONLY** (the Worker never touches OAuth — Supabase does). Any server/engine diff is a failure.
- **No new dependencies** (supabase-js is already bundled). **Tap targets ≥ 44px.** **Tokens/emails never logged.**
- The Google button + flow render **ONLY for anonymous users on the Supabase build**, gated behind a config flag (`VITE_OAUTH_GOOGLE`) so no dead button ships before Google is configured; the guest-only build shows nothing.
- **Record carry-over is via `linkIdentity`** (preserves `sub === playerId`); the `identity_already_exists` case falls back to `signInWithOAuth` (a switch) — HONEST, no infinite loop.
- **Every changed/added testid updates every consumer including e2e.** New behavior gets discriminating unit tests against a fake `SupabaseLike`. The OAuth redirect itself is NOT e2e-able (needs real Google) — cover with unit tests; e2e stays on the guest path (must be unaffected).

Operational:

- Root `pnpm -F @kerala28/web test` and `pnpm -F @kerala28/web typecheck` are **green after every task** (the tree is green at every boundary).
- `data-testid`s **added** this plan: `continue-google` (the button, Profile + NameBox), `google-signin-existing` (the return-time fallback prompt's button). No existing testid is renamed. Confirm no e2e testid collides (Task 3).
- Conventional commits, scope `web`. `git diff --stat main -- packages/server packages/engine` must be empty at the end.
- Full e2e is green vs staging at the **end** — **client-only, so NO staging redeploy**; the guest path (which never sets `VITE_OAUTH_GOOGLE`) never renders the button or exercises any OAuth method.

---

### Task 1: The auth seam — config flag, `SupabaseLike` widening, `continueWithGoogle`, and EVERY test-fake update

**Files:**
- Modify: `packages/web/src/config.ts`
- Modify: `packages/web/src/auth.ts`
- Test (new behavior): `packages/web/tests/auth.test.ts`, `packages/web/tests/config.test.ts`
- Test (fakes that MUST be widened so typecheck passes — the same failure mode as the forgot-password round): `packages/web/tests/name-box.test.tsx`, `packages/web/tests/home.test.tsx`, `packages/web/tests/profile.test.tsx`, `packages/web/tests/api.test.ts`, `packages/web/tests/sound.test.tsx`, `packages/web/tests/leave.test.tsx`, `packages/web/tests/interactions.test.tsx`, `packages/web/tests/endgame.test.tsx`, `packages/web/tests/emotes.test.tsx`, `packages/web/tests/update-gate.test.tsx`, `packages/web/tests/late-join.test.tsx`

**Interfaces added:**
- `AppConfig.oauthGoogle: boolean`.
- `SupabaseLike.auth.linkIdentity` + `SupabaseLike.auth.signInWithOAuth` (structural slices matching supabase-js v2 `OAuthResponse`).
- `TokenProvider.continueWithGoogle: { available; start(); signInWithGoogle() }` and `TokenProvider.onGoogleReturn(handler: () => void): () => void` (fires once per session-landing `SIGNED_IN`; the caller reads the pending marker to tell link from switch).
- `googleReturnError(hash, search)` and `GOOGLE_PENDING_KEY`, both exported from `auth.ts`.

> **Why the fakes break at typecheck:** widening `SupabaseLike.auth` with two required members and `TokenProvider` with two required members makes every hand-written `auth: { … }` literal and every hand-written `TokenProvider` literal incomplete. That is the identical failure mode as the round-9 forgot-password work (~12 files). This task updates **every one** so `pnpm -F @kerala28/web typecheck` is green at the boundary. The enumeration below is exhaustive (grep-verified).

- [ ] **Step 1: Add the `VITE_OAUTH_GOOGLE` config flag**

In `packages/web/src/config.ts`, extend `AppConfig` (currently lines 4-9):

```ts
export interface AppConfig {
  /** Server origin, no trailing slash. '' = same-origin (Vite dev proxy). */
  apiBase: string;
  supabaseUrl: string | null;
  supabaseKey: string | null;
  /** Continue-with-Google gate. Off unless VITE_OAUTH_GOOGLE === 'true', so a
   *  build never renders the button before the Google provider is configured. */
  oauthGoogle: boolean;
}
```

and `readConfig` (currently lines 11-16):

```ts
export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const apiBase = (env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
  const supabaseUrl = (env.VITE_SUPABASE_URL ?? '').trim() || null;
  const supabaseKey = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim() || null;
  const oauthGoogle = (env.VITE_OAUTH_GOOGLE ?? '').trim() === 'true';
  return { apiBase, supabaseUrl, supabaseKey, oauthGoogle };
}
```

- [ ] **Step 2: Add a config test for the new flag**

In `packages/web/tests/config.test.ts`, add inside `describe('readConfig', …)` (after the `supabase presence` test, before its closing `})`):

```ts
  it('oauthGoogle is off unless VITE_OAUTH_GOOGLE is exactly "true"', () => {
    expect(readConfig({}).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: '' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: 'false' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: '1' }).oauthGoogle).toBe(false);
    expect(readConfig({ VITE_OAUTH_GOOGLE: 'true' }).oauthGoogle).toBe(true);
  });
```

- [ ] **Step 3: Widen `SupabaseLike`, add the copy helper + return classifier + pending key, and grow both providers**

In `packages/web/src/auth.ts`:

(a) Add the two OAuth methods to `SupabaseLike.auth` (currently the block ends at line 94 with `signOut`). Insert AFTER the `signOut(...)` line, still inside `auth: {`:

```ts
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
```

(b) Add the honest-copy helper next to `signInErrorCopy` (after it, ~line 32):

```ts
/** Honest copy for continue-with-Google failures (never a raw SDK message;
 *  tokens/emails never logged). identity_already_exists never reaches here — it
 *  surfaces on the OAuth return as URL params, not as a start-time error. */
function continueWithGoogleErrorCopy(error: { message: string; status?: number; code?: string } | null): string {
  if (error?.code === 'manual_linking_disabled') return "Google sign-in isn't available right now.";
  if (error?.status === 429 || error?.code === 'over_request_rate_limit') return 'Slow down a moment and try again.';
  return 'Could not continue with Google — try again.';
}
```

(c) Add the return classifier + pending-marker key just after `export const GUEST_KEY = …` (line 12):

```ts
/** Marker persisted (sessionStorage, same-tab) the instant a button arms the
 *  Google redirect, so the return handler only banners a REAL Google return —
 *  never a first-visit anonymous sign-in (which also fires SIGNED_IN). Its VALUE
 *  also carries which operation was armed: 'link' (carry-over) or 'switch' (the
 *  already-exists fallback). Both come back as one SIGNED_IN, so the value — not
 *  the auth event — is the ONLY honest signal of link-vs-switch. */
export const GOOGLE_PENDING_KEY = 'k28.google.pending';

/** Classify an OAuth (Continue-with-Google) return from the URL. Supabase leaves
 *  the already-exists collision in the redirect's error params (hash for
 *  implicit-style returns, query for PKCE); detectSessionInUrl consumes only
 *  SUCCESS tokens, so this is the honest, deterministic signal for the fallback. */
export function googleReturnError(hash: string, search: string): 'identity_already_exists' | null {
  for (const raw of [hash.replace(/^#/, ''), search.replace(/^\?/, '')]) {
    if (new URLSearchParams(raw).get('error_code') === 'identity_already_exists') {
      return 'identity_already_exists';
    }
  }
  return null;
}
```

(d) Add the `TokenProvider` members. Insert AFTER the `signIn` block (which ends at line 133) and BEFORE `onPasswordRecovery` (line 134):

```ts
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
```

(e) Grow `guestProvider`'s return object — insert AFTER the `signIn` block (ends line 294) and before `onPasswordRecovery` (line 295):

```ts
    continueWithGoogle: {
      available: false,
      start: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
      signInWithGoogle: async () => ({ ok: false, message: 'Accounts need the Supabase build.' }),
    },
    onGoogleReturn: () => () => undefined, // no OAuth on the guest path
```

(f) Grow `supabaseProvider`'s return object — insert AFTER the `signIn` block (ends line 382) and before `onPasswordRecovery` (line 383):

```ts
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
```

`withRenameBarrier` spreads `...base`, so `continueWithGoogle`/`onGoogleReturn` pass through unchanged — no edit there.

- [ ] **Step 4: Widen the four `SupabaseLike` fakes (typecheck gate)**

Each hand-written `auth: { … }` literal gains `linkIdentity` + `signInWithOAuth`. Add these two lines inside each `auth: {` object (anywhere among the members):

```ts
        linkIdentity: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
        signInWithOAuth: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
```

Apply to:
1. `packages/web/tests/auth.test.ts` — fake #2, the upgrade-retry test's inline client (`auth: {` at line ~255).
2. `packages/web/tests/auth.test.ts` — fake #3, the recovery test's inline client (`auth: {` at line ~327).
3. `packages/web/tests/name-box.test.tsx` — the supabase-rename fake (`auth: {` at line ~57).

Fake #1 — the shared `fakeSupabase()` factory in `auth.test.ts` (`auth: {` at line 163) — gets a **richer** version (it drives the discriminating tests). Make these three edits to the factory:

(i) counters (line 156) → add `link`/`oauth`:
```ts
  const counters = { getSession: 0, signIn: 0, refresh: 0, updates: [] as unknown[], link: 0, oauth: 0 };
```
(ii) after the `signInResult` declaration (ends line 160) add a settable link error:
```ts
  let linkError: { message: string; status?: number; code?: string } | null = null;
```
(iii) inside the `client.auth` object (after `signOut`, line 194) add:
```ts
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
```
(iv) expose the setter on the returned object (after the `set signInResult` setter, before the closing `}` at line 206):
```ts
    set linkError(e: { message: string; status?: number; code?: string } | null) {
      linkError = e;
    },
```

- [ ] **Step 5: Widen every hand-written `TokenProvider` literal (typecheck gate)**

Each hand-written `TokenProvider` literal gains a `continueWithGoogle` object + an `onGoogleReturn` line. For the guest/default literals use the unavailable shape:

```ts
  continueWithGoogle: {
    available: false,
    start: async () => ({ ok: false }),
    signInWithGoogle: async () => ({ ok: false }),
  },
  onGoogleReturn: () => () => undefined,
```

Apply the guest-shape addition to (insert alongside the existing `onPasswordRecovery`/`setNewPassword` lines):
1. `packages/web/tests/sound.test.tsx` (literal at ~115-118).
2. `packages/web/tests/leave.test.tsx` (~42-45).
3. `packages/web/tests/interactions.test.tsx` (~202-205).
4. `packages/web/tests/endgame.test.tsx` — `guestTokens` (~137-141). `supabaseAnonTokens` spreads `guestTokens`, so it inherits `continueWithGoogle.available=false` — no separate edit.
5. `packages/web/tests/emotes.test.tsx` (~119-122).
6. `packages/web/tests/update-gate.test.tsx` (~34-37).
7. `packages/web/tests/late-join.test.tsx` (~24-26).
8. `packages/web/tests/home.test.tsx` — the module `stubTokens` literal (~8-19).
9. `packages/web/tests/api.test.ts` — inside the `stubTokens()` factory return (~9-27).
10. `packages/web/tests/name-box.test.tsx` — inside the `stubTokens()` factory return (~104-115).

Two AppConfig object literals in `name-box.test.tsx` also break (AppConfig gained a required field) — add `oauthGoogle: false`:
- line 22: `const guestCfg = { apiBase: 'https://api.test', supabaseUrl: null, supabaseKey: null, oauthGoogle: false };`
- line ~77: `{ apiBase: '', supabaseUrl: 'https://s.test', supabaseKey: 'k', oauthGoogle: false }`.

`packages/web/tests/reset-password.test.tsx` builds a partial provider via `{ setNewPassword } as unknown as TokenProvider` — the cast means it still typechecks without the new members and `ResetPassword` never touches them. **No change needed.**

The `profile.test.tsx` `tokensWith` factory is upgraded in Step 6 (it needs per-test overridability for the new Profile tests, so it is done alongside them).

- [ ] **Step 6: Upgrade the `profile.test.tsx` factory once (inherited by every Profile test)**

In `packages/web/tests/profile.test.tsx`, extend the `tokensWith` factory (lines 12-41). Add two opts and the two provider members:

```ts
function tokensWith(
  upgradeAvailable: boolean,
  opts?: {
    signInAvailable?: boolean;
    withEmail?: TokenProvider['signIn']['withEmail'];
    resetPassword?: TokenProvider['signIn']['resetPassword'];
    signOut?: TokenProvider['signOut'];
    googleAvailable?: boolean;
    startGoogle?: TokenProvider['continueWithGoogle']['start'];
  },
): TokenProvider {
  return {
    kind: upgradeAvailable ? 'supabase' : 'guest',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'You',
    rename: async () => ({ ok: false }),
    upgrade: {
      available: upgradeAvailable,
      withEmail: vi.fn(async () => ({ ok: true as const })),
      setHandle: vi.fn(async () => ({ ok: true as const })),
    },
    signIn: {
      available: opts?.signInAvailable ?? false,
      withEmail: opts?.withEmail ?? vi.fn(async () => ({ ok: false as const })),
      resetPassword: opts?.resetPassword ?? vi.fn(async () => ({ ok: true as const })),
    },
    continueWithGoogle: {
      available: opts?.googleAvailable ?? false,
      start: opts?.startGoogle ?? vi.fn(async () => ({ ok: true as const })),
      signInWithGoogle: vi.fn(async () => ({ ok: true as const })),
    },
    onGoogleReturn: () => () => undefined,
    onPasswordRecovery: () => () => undefined,
    setNewPassword: vi.fn(async () => ({ ok: true as const })),
    signOut: opts?.signOut ?? vi.fn(async () => undefined),
  };
}
```

- [ ] **Step 7: Run typecheck + the full suite (green boundary before adding new behavior tests)**

Run: `pnpm -F @kerala28/web typecheck && pnpm -F @kerala28/web test`
Expected: PASS. All fakes now satisfy the widened interfaces; no behavior changed yet. If a `TokenProvider`/`SupabaseLike` literal was missed, typecheck names the file — add the members there too.

- [ ] **Step 8: Add the discriminating auth-seam tests, run to green**

In `packages/web/tests/auth.test.ts`:

(a) Extend the import (line 3) to pull the classifier:
```ts
import { AuthError, createTokenProvider, GUEST_KEY, googleReturnError, type StorageLike, type SupabaseLike } from '../src/auth';
```

(b) Add the flag-on config next to `SB_CFG` (after line 18):
```ts
const SB_OAUTH_CFG = readConfig({
  VITE_SUPABASE_URL: 'https://p.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_pub_x',
  VITE_OAUTH_GOOGLE: 'true',
});
```

(c) Append inside the `describe('supabase path', …)` block (before its closing `})` at line 411):
```ts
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
```

(d) Add a top-level describe for the pure classifier (after the `describe('supabase path', …)` block, at end of file):
```ts
describe('googleReturnError — OAuth return classification', () => {
  it('detects identity_already_exists in the hash and in the query; null otherwise', () => {
    expect(
      googleReturnError('#error=server_error&error_code=identity_already_exists&error_description=x', ''),
    ).toBe('identity_already_exists');
    expect(googleReturnError('', '?error=server_error&error_code=identity_already_exists')).toBe('identity_already_exists');
    expect(googleReturnError('#access_token=abc&token_type=bearer', '')).toBeNull();
    expect(googleReturnError('', '')).toBeNull();
  });
});
```

Run: `pnpm -F @kerala28/web exec vitest run tests/auth.test.ts tests/config.test.ts`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add packages/web/src/config.ts packages/web/src/auth.ts \
  packages/web/tests/auth.test.ts packages/web/tests/config.test.ts \
  packages/web/tests/name-box.test.tsx packages/web/tests/home.test.tsx packages/web/tests/profile.test.tsx \
  packages/web/tests/api.test.ts packages/web/tests/sound.test.tsx packages/web/tests/leave.test.tsx \
  packages/web/tests/interactions.test.tsx packages/web/tests/endgame.test.tsx packages/web/tests/emotes.test.tsx \
  packages/web/tests/update-gate.test.tsx packages/web/tests/late-join.test.tsx
git commit -m "feat(web): continue-with-google auth seam — linkIdentity carry-over, signInWithOAuth fallback, VITE_OAUTH_GOOGLE gate"
```

---

### Task 2: The "Continue with Google" button + OAuth return handling

**Files:**
- Modify: `packages/web/src/screens/Profile.tsx`
- Modify: `packages/web/src/components/NameBox.tsx`
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/profile.test.tsx`, `packages/web/tests/name-box.test.tsx`, `packages/web/tests/home.test.tsx`
- Test (new — the app-level return-banner discrimination): `packages/web/tests/google-return.test.tsx`

**Interfaces:** No prop-signature change on Profile. NameBox reuses its existing `onSignIn` prop as the "this is the Home identity block" gate (the invite join gate passes none). App gains local UI state for the return-time success banner + already-exists fallback prompt. New testids: `continue-google` (button) and `google-signin-existing` (fallback prompt button).

**Render gate (mirror the sign-in gate):** the button shows only where all hold — anonymous user, Supabase build, flag on: `me.isAnonymous && tokens.continueWithGoogle.available` in Profile; `onSignIn !== undefined && tokens.continueWithGoogle.available` in NameBox (NameBox already returns `null` for non-anonymous users, so anonymity is implicit; `onSignIn` distinguishes Home from the join gate exactly as it gates the sign-in link).

- [ ] **Step 1: Write the Profile + NameBox + Home button tests, verify failure**

(a) In `packages/web/tests/profile.test.tsx`, add after the `sign-in form renders only …` test (after line 159):

```ts
  it('Continue with Google shows only for anonymous users when the seam is available; tapping calls start', async () => {
    // available:false → hidden even for an anonymous user
    render(<Profile api={apiOk({ isAnonymous: true })} tokens={tokensWith(true, { googleAvailable: false })} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    // available:true + isAnonymous:false → hidden
    render(<Profile api={apiOk({ isAnonymous: false })} tokens={tokensWith(true, { googleAvailable: true })} navigate={vi.fn()} />);
    await screen.findAllByTestId('records');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    // available:true + isAnonymous:true → shown, and a tap calls start()
    const startGoogle = vi.fn(async () => ({ ok: true as const }));
    render(
      <Profile api={apiOk({ isAnonymous: true })} tokens={tokensWith(true, { googleAvailable: true, startGoogle })} navigate={vi.fn()} />,
    );
    const btn = await screen.findByTestId('continue-google');
    act(() => btn.click());
    await waitFor(() => expect(startGoogle).toHaveBeenCalled());
  });
```

(b) In `packages/web/tests/name-box.test.tsx`, extend the `signinTokens` helper (lines 189-193) so it carries an available Google seam, and add tests to the `NameBox — guest sign-in block (R4)` describe:

Change the helper to:
```ts
  const signinTokens = (rename = vi.fn(async () => ({ ok: true as const }))) => ({
    ...stubTokens(rename),
    kind: 'supabase' as const,
    signIn: { available: true, withEmail: vi.fn(async () => ({ ok: false })), resetPassword: vi.fn(async () => ({ ok: true })) },
    continueWithGoogle: {
      available: true,
      start: vi.fn(async () => ({ ok: true as const })),
      signInWithGoogle: vi.fn(async () => ({ ok: true as const })),
    },
  });
```

Add, inside that describe:
```ts
  it('renders Continue with Google in the Home identity block; a tap calls start', async () => {
    const tokens = signinTokens();
    render(<NameBox api={stubApi()} tokens={tokens} onSignIn={vi.fn()} />);
    await screen.findByTestId('name-box');
    const btn = screen.getByTestId('continue-google');
    act(() => btn.click());
    await waitFor(() => expect(tokens.continueWithGoogle.start).toHaveBeenCalled());
  });

  it('omits Continue with Google at the join gate (no onSignIn) and on the guest-only build', async () => {
    render(<NameBox api={stubApi()} tokens={signinTokens()} />); // no onSignIn → join gate
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    render(<NameBox api={stubApi()} tokens={stubTokens()} onSignIn={vi.fn()} />); // guest-only build
    await screen.findAllByTestId('name-box');
    expect(screen.queryByTestId('continue-google')).toBeNull();
  });
```

(c) `home.test.tsx` — the existing sign-in test (`signinTokens`, line 167-171) already spreads `stubTokens`, which after Task 1 carries `continueWithGoogle.available:false`. To assert Home threads the button, extend that `signinTokens` literal to enable it and assert presence. In the `shows the sign-in link + guest caption …` test, change the `signinTokens` object (line 167-171) to add:
```ts
      continueWithGoogle: { available: true, start: vi.fn(async () => ({ ok: true })), signInWithGoogle: vi.fn(async () => ({ ok: true })) },
```
and after the `expect(screen.getByTestId('guest-caption')).toBeTruthy();` line add:
```ts
    expect(screen.getByTestId('continue-google')).toBeTruthy();
```

Run: `pnpm -F @kerala28/web exec vitest run tests/profile.test.tsx tests/name-box.test.tsx tests/home.test.tsx`
Expected: FAIL — `continue-google` renders nowhere yet.

- [ ] **Step 2: Add the button + handler to Profile**

In `packages/web/src/screens/Profile.tsx`:

(a) Extend the auth import (line 3) — the handler needs the pending key:
```ts
import { GOOGLE_PENDING_KEY, type TokenProvider } from '../auth';
```

(b) Add the handler next to `signIn` (after `signIn`, ~line 55):
```ts
  const continueWithGoogle = async (): Promise<void> => {
    // Mark the redirect as ours AND record that this is the carry-over LINK, so
    // the return handler banners a real Google return (not a first-visit sign-in)
    // and shows the "record carried over" copy — both link and switch return as
    // one SIGNED_IN, so the marker value is the only signal. If the SDK navigates,
    // this await never resolves; only a couldn't-start error falls through here.
    sessionStorage.setItem(GOOGLE_PENDING_KEY, 'link');
    const r = await tokens.continueWithGoogle.start();
    if (!r.ok) {
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      setNotice(r.message ?? 'Could not continue with Google — try again.');
    }
  };
```

(c) Add the button as a sibling block between the upgrade-form (ends line 201) and the signin-form (line 202). Insert:
```tsx
          {tokens.continueWithGoogle.available && me.isAnonymous && (
            <section class="google-continue">
              <button class="btn google" data-testid="continue-google" onClick={() => void continueWithGoogle()}>
                <svg class="g-logo" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
                  <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62Z" />
                  <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.34A9 9 0 0 0 9 18Z" />
                  <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.94H.96a9 9 0 0 0 0 8.12l3.01-2.34Z" />
                  <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.94l3.01 2.34C4.68 5.16 6.66 3.58 9 3.58Z" />
                </svg>
                Continue with Google
              </button>
              <p class="muted">One tap — your record carries over to the Google account.</p>
            </section>
          )}
```

- [ ] **Step 3: Add the button + handler to NameBox (Home identity block)**

In `packages/web/src/components/NameBox.tsx`:

(a) Extend the auth import (line 3):
```ts
import { GOOGLE_PENDING_KEY, type TokenProvider } from '../auth';
```

(b) Add the handler inside the component, next to `save` (after the `save` fn, ~line 56):
```ts
  const continueWithGoogle = async (): Promise<void> => {
    // 'link' = the carry-over path (see Profile's handler); the return handler
    // reads this value to show the "record carried over" banner.
    sessionStorage.setItem(GOOGLE_PENDING_KEY, 'link');
    const r = await tokens.continueWithGoogle.start();
    if (!r.ok) {
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      setNotice(r.message ?? 'Could not continue with Google — try again.');
    }
  };
```

(c) Add the button inside the existing identity-block fragment — extend the `onSignIn !== undefined && tokens.signIn.available` block (lines 60-69) with a sibling Google block gated independently on the seam. Replace lines 60-69 with:
```tsx
      {onSignIn !== undefined && tokens.signIn.available && (
        <>
          <button class="btn ghost signin-link" data-testid="signin-link" onClick={onSignIn}>
            Have an account? Sign in
          </button>
          <p class="muted guest-caption" data-testid="guest-caption">
            Playing as a guest — sign in or sign up to record your stats.
          </p>
        </>
      )}
      {onSignIn !== undefined && tokens.continueWithGoogle.available && (
        <button class="btn google" data-testid="continue-google" onClick={() => void continueWithGoogle()}>
          <svg class="g-logo" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
            <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62Z" />
            <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.34A9 9 0 0 0 9 18Z" />
            <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.94H.96a9 9 0 0 0 0 8.12l3.01-2.34Z" />
            <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.94l3.01 2.34C4.68 5.16 6.66 3.58 9 3.58Z" />
          </svg>
          Continue with Google
        </button>
      )}
```

- [ ] **Step 4: OAuth return handling in `app.tsx` (R3)**

In `packages/web/src/app.tsx`:

(a) Extend imports (lines 3, and add session/save-prompt imports):
```ts
import { createTokenProvider, GOOGLE_PENDING_KEY, googleReturnError } from './auth';
```
add near the other imports:
```ts
import { clearSession } from './session';
import { SAVE_PROMPT_KEY } from './components/MatchEnd';
```
(`loadSession`/`saveSession` are already imported from `./session` at line 6 — merge `clearSession` into that import instead of a second line if preferred.)

(b) Add local state at the top of `App()` (after the `gate` line, ~line 61):
```ts
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [googleExists, setGoogleExists] = useState(false);
```

(c) Add the return effect as a sibling of the recovery effect (after line 70):
```ts
  // A Continue-with-Google return: success lands a session and the SDK fires a
  // single SIGNED_IN for BOTH the carry-over link and the fallback switch (the
  // linkIdentity OAuth return never emits USER_UPDATED). The already-exists
  // collision comes back as URL error params (like the recovery return). Gate
  // success on the redirect-armed pending marker so a first-visit anonymous
  // sign-in never banners, and read the marker's VALUE — 'link' vs 'switch' — to
  // choose the copy and the hygiene (the auth event can't tell them apart).
  useEffect(() => {
    if (googleReturnError(location.hash, location.search) !== null) {
      setGoogleExists(true);
      history.replaceState(null, '', location.pathname); // strip so a reload doesn't re-prompt
    }
    return tokens.onGoogleReturn(() => {
      const pending = sessionStorage.getItem(GOOGLE_PENDING_KEY);
      if (pending === null) return;
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      if (pending === 'switch') {
        // Fallback account switch — identity-swap hygiene (same as Profile.signIn):
        // the prior guest seat is not this account's; clear the reconnect pointer
        // and re-prompt the next fresh guest to save.
        clearSession();
        localStorage.removeItem(SAVE_PROMPT_KEY);
        setGoogleNotice('Signed in with Google.');
      } else {
        // Carry-over link ('link'): sub === playerId is preserved, so the seat and
        // record stay — do NOT clear the session; confirm the carry-over.
        setGoogleNotice('Signed in with Google — your record carried over.');
      }
    });
  }, []);

  const doGoogleSignIn = async (): Promise<void> => {
    sessionStorage.setItem(GOOGLE_PENDING_KEY, 'switch'); // the fallback is a fresh redirect → a SWITCH
    const r = await tokens.continueWithGoogle.signInWithGoogle();
    if (!r.ok) {
      sessionStorage.removeItem(GOOGLE_PENDING_KEY);
      setGoogleExists(false);
      setGoogleNotice(r.message ?? 'Could not continue with Google — try again.');
    }
  };
```

(d) Render the prompt + banner alongside the update-pill (inside the returned fragment, after the update-pill block, ~line 107):
```tsx
      {googleExists && (
        <div class="google-exists" role="alertdialog" aria-label="Google account already registered">
          <p>That Google account is already registered. Sign in to it? Your current guest games stay with the guest.</p>
          <button class="btn" data-testid="google-signin-existing" onClick={() => void doGoogleSignIn()}>
            Sign in with Google
          </button>
          <button class="btn ghost" onClick={() => setGoogleExists(false)}>
            Not now
          </button>
        </div>
      )}
      {googleNotice !== null && (
        <div class="update-pill" role="status">
          {googleNotice}
        </div>
      )}
```

- [ ] **Step 4b: App-level return-banner test — link vs switch is decided by the marker VALUE**

The banner/hygiene split moved out of the auth event and into `app.tsx` (it reads `GOOGLE_PENDING_KEY`'s value), so it needs app-level coverage. Add a new file `packages/web/tests/google-return.test.tsx` that injects a `TokenProvider` whose `onGoogleReturn` we fire on demand, then asserts each marker value drives the right banner AND the right session hygiene:

```tsx
import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Injected across App's module-level `createTokenProvider(CONFIG)` singleton.
// `h.fire` is the handler App registers via onGoogleReturn — call it to simulate
// the SDK's single SIGNED_IN on the OAuth return (link AND switch both land here).
const h = vi.hoisted(() => ({ fire: null as null | (() => void) }));
vi.mock('../src/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/auth')>();
  return {
    ...actual,
    createTokenProvider: () => ({
      kind: 'supabase',
      getToken: async () => 'tok',
      onUnauthorized: async () => undefined,
      getHandle: async () => 'You',
      rename: async () => ({ ok: false }),
      upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
      signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: true }) },
      continueWithGoogle: { available: true, start: async () => ({ ok: true }), signInWithGoogle: async () => ({ ok: true }) },
      onGoogleReturn: (handler: () => void) => {
        h.fire = handler;
        return () => { h.fire = null; };
      },
      onPasswordRecovery: () => () => undefined,
      setNewPassword: async () => ({ ok: true }),
      signOut: async () => undefined,
    }),
  };
});
vi.mock('../src/screens/Table', () => ({ Table: () => <div />, TableView: () => <div /> }));

import { App } from '../src/app';
import { GOOGLE_PENDING_KEY } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import { SAVE_PROMPT_KEY } from '../src/components/MatchEnd';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.fire = null;
});
afterEach(() => {
  location.hash = '';
});

it('a "link" return banners carry-over and KEEPS the live seat (no hygiene)', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABCD', seat: 0 }));
  localStorage.setItem(SAVE_PROMPT_KEY, '1');
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'link');
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(await screen.findByText(/record carried over/)).toBeTruthy();
  expect(localStorage.getItem(SESSION_KEY)).not.toBeNull(); // seat preserved (sub === playerId)
  expect(sessionStorage.getItem(GOOGLE_PENDING_KEY)).toBeNull(); // marker consumed
});

it('a "switch" return banners a plain sign-in and RUNS identity-swap hygiene', async () => {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABCD', seat: 0 }));
  localStorage.setItem(SAVE_PROMPT_KEY, '1');
  sessionStorage.setItem(GOOGLE_PENDING_KEY, 'switch');
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(await screen.findByText('Signed in with Google.')).toBeTruthy();
  expect(localStorage.getItem(SESSION_KEY)).toBeNull(); // prior seat cleared
  expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBeNull();
});

it('no pending marker → a bare SIGNED_IN never banners (first-visit anonymous sign-in)', async () => {
  render(<App />);
  await vi.waitFor(() => expect(h.fire).not.toBeNull());
  act(() => h.fire?.());
  expect(screen.queryByText(/Signed in with Google/)).toBeNull();
});
```

Run: `pnpm -F @kerala28/web exec vitest run tests/google-return.test.tsx`
Expected: PASS. (This is the coverage that would have caught the dead `USER_UPDATED` mapping: it drives the real `app.tsx` return effect and asserts the carry-over path keeps the seat — the exact behavior a per-event mapping silently broke.)

- [ ] **Step 5: Add the Google button CSS (branding, ≥44px)**

In `packages/web/src/styles.css`, add after the `.btn.big` rule (line 133):
```css
/* Continue with Google — Google branding (white chrome, 4-color G), inline SVG
   only (no asset dep). min-height 44px is inherited from .btn (tap-target law). */
.btn.google {
  display: inline-flex; align-items: center; justify-content: center; gap: 10px;
  background: #fff; color: #1f1f1f; border-color: #dadce0; text-decoration: none; font-weight: 600;
}
.btn.google:not(:disabled):active { background: #f7f8f8; }
.btn.google .g-logo { flex-shrink: 0; }
.google-continue { display: flex; flex-direction: column; gap: 6px; }
/* return-time already-exists prompt (mirrors the sign-out confirm strip) */
.google-exists { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; }
```

- [ ] **Step 6: Run the touched tests, then the full suite + typecheck**

Run: `pnpm -F @kerala28/web exec vitest run tests/profile.test.tsx tests/name-box.test.tsx tests/home.test.tsx tests/google-return.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web typecheck`
Expected: PASS. `app.test.tsx` renders `<App />` against the guest `CONFIG` (no Supabase) → `continueWithGoogle.available:false`, `onGoogleReturn` no-op, `googleReturnError('','')` null — no banner, no prompt, unaffected (it does NOT mock `../src/auth`, unlike `google-return.test.tsx`).

- [ ] **Step 7: Commit**

```bash
git add packages/web/src/screens/Profile.tsx packages/web/src/components/NameBox.tsx \
  packages/web/src/app.tsx packages/web/src/styles.css \
  packages/web/tests/profile.test.tsx packages/web/tests/name-box.test.tsx packages/web/tests/home.test.tsx \
  packages/web/tests/google-return.test.tsx
git commit -m "feat(web): Continue with Google button + OAuth return handling (link carry-over, already-exists fallback)"
```

---

### Task 3: Whole-suite verification + out-of-code config + live device checklist

**Files:** none (verification + operational checklists).

- [ ] **Step 1: Confirm server/engine untouched (client-only law)**

Run: `git diff --stat main -- packages/server packages/engine`
Expected: empty output. Any line here is a failure — revert it.

- [ ] **Step 2: Root typecheck + full unit suite**

Run: `pnpm -F @kerala28/web typecheck && pnpm -F @kerala28/web test`
Expected: all green. Spot-check the touched files: `config` (oauthGoogle parsing), `auth` (link carry-over, honest copy, no-loop fallback, availability gating, onGoogleReturn forwarding, guest no-op, `googleReturnError`), `profile`/`name-box`/`home` (button gating + tap calls `start`), and confirm the ~11 widened fakes still pass their own suites.

- [ ] **Step 3: Full e2e vs staging (client-only — NO staging redeploy)**

The Playwright `webServer` builds the web client with empty `VITE_API_URL`/`VITE_SUPABASE_*` (and no `VITE_OAUTH_GOOGLE`) and serves it via `vite preview`, proxying the existing DB-less staging Worker (guest auth path). No `deploy:staging` is run — this is a client-only change.
Run: `pnpm -F @kerala28/web e2e`
Expected: all specs green across `desktop`, `mobile-375x667`, `mobile-388x745`. Because the guest build has `continueWithGoogle.available:false` and `signIn.available:false`, the `continue-google`/`google-signin-existing` testids never render and no OAuth method is exercised — the guest happy path (`bot-game`, `queue-handoff`, `reconnect`, `replaced`, `resign`, `sw-lifecycle`, `mobile`) is untouched. Confirm no e2e spec references `continue-google` or `google-signin-existing` (grep).

- [ ] **Step 4: OUT-OF-CODE config (done alongside — required before the button does anything)**

This is the half of the feature that lives outside the codebase. The button ships dark until both are done AND a build sets `VITE_OAUTH_GOOGLE=true`.

**A. Google Cloud — a Web OAuth 2.0 client (owner):** ✅ DONE — client id `548896978490-...apps.googleusercontent.com` created (JS origins kerala28.com/www; redirect URI = the Supabase callback below).

**B. Supabase — enable Google + manual linking:** ✅ DONE (orchestrator PATCHed `config/auth` this round): `external_google_enabled=true`, `external_google_client_id` + `external_google_secret` set, `security_manual_linking_enabled=true`. The redirect allow-list is already `https://kerala28.com/**,https://www.kerala28.com/**` (apex AND www — from the earlier Site-URL fix), so both hosts' `redirectTo` are covered. No further Supabase action needed; verify with a GET if desired.

**C. Build flag:** the production/staging build that should expose the button sets `VITE_OAUTH_GOOGLE=true`. Leave it unset everywhere Google is not yet configured (default off → no dead button; guest-only build shows nothing).

- [ ] **Step 5: Deploy the client, then the live kerala28.com device check**

Deploy the client (`pnpm run deploy`, root — the SW update pill still gates between games), built with `VITE_OAUTH_GOOGLE=true` on the Supabase build. Then on live kerala28.com (real device, incl. iPhone Safari + installed PWA):

1. **Anonymous guest sees the button:** on Home (identity block, under "Have an account? Sign in") AND on Profile (between the upgrade form and the sign-in form), a white "Continue with Google" button with the 4-color G, ≥44px. On a guest-only build (no flag) it appears nowhere.
2. **Carry-over (new Google account):** note your guest record/handle → tap Continue with Google → complete Google → return to kerala28.com signed in; the record/ratings are the SAME (playerId preserved). A "Signed in with Google — your record carried over." status shows. Profile no longer shows the button (non-anonymous); the sign-out control appears.
3. **Already-registered path (no loop):** with a Google account that is already a Supabase user, tap Continue with Google → on return the app shows the honest "That Google account is already registered. Sign in to it?" prompt (NOT an automatic re-redirect) → tap "Sign in with Google" → you land signed in to that existing account; the guest's games stayed with the guest. Confirm it never loops back into a link attempt.
4. **Signed-in user:** the button is gone from Home and Profile.
5. No console errors; tokens/emails never appear in logs.

---

## Decisions a verifier should scrutinize

- **The `already_exists` fallback mechanics / no-loop (Task 1 Step 3f, Task 2 Step 4):** `identity_already_exists` is unknowable at `start()` time — `linkIdentity` only redirects; Supabase reports the collision on the RETURN as URL error params. So the fallback is NOT inside `start()`; it is a **second, distinct primitive** (`signInWithGoogle` → `signInWithOAuth`) invoked only by a user tap on the return-time prompt. No loop because (1) `signInWithOAuth` cannot return `identity_already_exists` (signing in to an existing Google account is its job → clean `SIGNED_IN`), and (2) the fallback is never an automatic second redirect. The unit test asserts `counters.oauth === 1 && counters.link === 0` for the fallback.
- **Return detection split (Task 2 Step 4):** success uses the **event** channel (`onGoogleReturn` fires on `SIGNED_IN`) because `detectSessionInUrl` strips success tokens from the URL before the mount effect runs; the already-exists error uses the **URL** channel (`googleReturnError`) because `detectSessionInUrl` leaves error params in place (exactly like the password-recovery error return). Verify the classifier reads BOTH `location.hash` and `location.search`. **Do NOT try to tell link from switch by the auth event** — auth-js `_initialize → _getSessionFromURL` emits a single `SIGNED_IN` for BOTH the carry-over link and the fallback switch (`USER_UPDATED` is only emitted by `updateUser` and the id_token link path, never by the `linkIdentity` OAuth redirect return this feature uses). Link-vs-switch is discriminated by the **value** of `GOOGLE_PENDING_KEY` (`'link'` set by the Profile/NameBox button, `'switch'` set by `doGoogleSignIn`); mapping the event would make the `USER_UPDATED`→"carried over" branch dead and misclassify every carry-over as a switch — destroying the live seat and never showing success criterion #2's banner.
- **The pending-marker gate + value (Task 2):** `onGoogleReturn` fires only on `SIGNED_IN`, which ALSO fires on first-visit anonymous sign-in — so the success banner is gated on the **presence** of `GOOGLE_PENDING_KEY` (set in `sessionStorage` the instant a button arms the redirect, cleared on return), and its **value** (`'link'` vs `'switch'`) selects the banner copy and whether identity-swap hygiene (`clearSession()` + `removeItem(SAVE_PROMPT_KEY)`) runs — hygiene runs ONLY on `'switch'`, never on the carry-over link (which must keep the seat). Because the handler ignores `USER_UPDATED`, an ordinary handle save can no longer produce a spurious banner; the one remaining false-positive window (user arms Google, bails at Google, then a later `SIGNED_IN` fires in the same tab before the marker is cleared) is accepted and documented. Confirm `start()`/`signInWithGoogle()` in `auth.ts` stay storage-free (the UI owns the marker → the auth seam stays fake-injectable).
- **Config-flag gating (Task 1 Steps 1, 3f):** `continueWithGoogle.available = cfg.oauthGoogle === true` on the Supabase branch (the provider only exists when `hasSupabase(cfg)`), and `false` on the guest branch. Default off satisfies "no dead button before Google is configured." The button's render gate additionally requires `me.isAnonymous` (Profile) / `onSignIn !== undefined` (NameBox — Home vs join gate). Verify all three unit-tested matrices (available off, non-anonymous, guest-only build) hide it.
- **Full test-fake enumeration (Task 1 Steps 4-6):** widening `SupabaseLike.auth` (+2 required members) and `TokenProvider` (+2 required members) breaks every hand-written literal at typecheck — the forgot-password failure mode. The enumerated set: **4 `SupabaseLike` fakes** (`auth.test.ts` ×3 + `name-box.test.tsx` ×1) and **11 `TokenProvider` literals** (`sound`, `leave`, `interactions`, `endgame`, `emotes`, `update-gate`, `late-join`, `home`, `api`, `name-box`, `profile`-factory), plus **2 `AppConfig` object literals** in `name-box.test.tsx` (new required `oauthGoogle`). `reset-password.test.tsx`'s `{ setNewPassword } as unknown as TokenProvider` cast is intentionally exempt. If typecheck names any other literal, it was missed — add the members there.
- **Client-only proof (Task 3 Step 1):** the Worker never touches OAuth; `git diff --stat main -- packages/server packages/engine` must be empty. The e2e runs against the existing staging Worker with **no redeploy** — the guest path has the seam unavailable, so nothing new is exercised there.
