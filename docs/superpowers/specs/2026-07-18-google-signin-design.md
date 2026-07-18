# Continue with Google (OAuth, record carries over) — round 13 spec

**Date:** 2026-07-18 · **Owner feedback round 13** · client-only code (+ Supabase config + a Google Cloud OAuth client, both out of the codebase).

## Why
The app is guest-first with anonymous + email/password auth. The owner wants one-tap **"Continue with Google"**. Decisions settled: **Google only** (free; Apple's is $99/yr, declined), and a guest's **record carries over** when they continue with Google.

## What (requirements)

### R1 — "Continue with Google" button (guest state)
- A **"Continue with Google"** button (Google branding, ≥44px) shown to **anonymous** users on the Supabase build, in the Profile identity area (near the existing email upgrade / sign-in) and the Home identity block. Hidden once signed in (non-anonymous) and absent on the guest-only build.
- Gated behind a build/config flag (e.g. `VITE_OAUTH_GOOGLE`) so the button only appears where Google is actually configured — it must NOT render a dead button before the provider is set up. Default off.

### R2 — Auth seam (carry-over primary, sign-in fallback)
- New `TokenProvider` capability `continueWithGoogle()` (Supabase only; guest = unavailable):
  - Primary: `linkIdentity({ provider: 'google', options: { redirectTo } })` — links Google to the CURRENT anonymous user, preserving `sub === playerId` so **records/ratings carry over** (same guarantee as the email upgrade). `redirectTo` = the app origin (site_url covers it; kerala28.com is in the allow-list).
  - Fallback: if linking fails because the Google account is already a Supabase user (`identity_already_exists` — surfaced on the OAuth return, not before), the app signs into that existing account via `signInWithOAuth({ provider: 'google' })` (a switch — the current guest's games stay with the guest, consistent with today's email "Sign in"). The exact mechanics of detecting the return error and triggering the fallback (a clear one-tap prompt vs. an automatic second redirect) are the plan's call — it must be honest and not loop.
- `SupabaseLike` gains `linkIdentity` and `signInWithOAuth` (structural slice, for the fake). `availability` exposed like `signIn.available`.

### R3 — OAuth return handling
- The button starts a redirect (app → Google → app). On return, the supabase-js client (`detectSessionInUrl`, already on) processes the result during init; the app detects **success** (now signed in, record carried) or the **already-exists error** (URL error params, like the password-recovery return) and messages accordingly. This piggybacks on the existing auth-state / on-load handling used by password recovery (`onPasswordRecovery`/app.tsx). No stale state: a successful link/sign-in clears any guest-session hygiene the same way the existing sign-in does.

### Config (out of the codebase — done alongside)
- **Google Cloud** (owner): a Web OAuth 2.0 client — JS origins `https://kerala28.com`/`www`, redirect URI `https://ltpsgndxoyqoojrrqmer.supabase.co/auth/v1/callback`. Provides Client ID + Secret.
- **Supabase** (via Management API, with the owner's creds + a fresh token): `external_google_enabled=true` + `external_google_client_id`/`external_google_secret`; enable **manual identity linking** (`security_manual_linking_enabled=true`, required for `linkIdentity`). Redirect allow-list already includes kerala28.com.

## Constraints (standing laws)
- **Client-only code:** `packages/server` and `packages/engine` are READ-ONLY (the Worker doesn't touch OAuth — Supabase does). No server/engine change.
- No new dependencies (supabase-js already bundled). Tap targets ≥44px; guest-only build hides all of it (`VITE_OAUTH_GOOGLE` off and/or `signIn.available` false).
- Tokens/emails never logged. The button/flow renders only for anonymous users on the Supabase build.
- Every changed/added testid updates consumers incl. e2e. New behavior gets discriminating unit tests against a fake `SupabaseLike` (linkIdentity success; identity_already_exists → signInWithOAuth fallback; guest = unavailable). The OAuth redirect itself isn't e2e-able (needs real Google) — covered by unit tests + an owner device check.

## Out of scope
- Apple / other providers (Google only). Account **unlinking**/management UI. Ranked/records changes. Any Worker/engine change.

## Success criteria
1. On the configured build, an anonymous user sees "Continue with Google"; a guest-only build shows nothing.
2. Continuing with Google links to the guest identity and **carries the record over** (playerId preserved); the already-registered case honestly signs into the existing account without looping.
3. Unit tests green (seam success/fallback/guest), typecheck clean, full suite + e2e green (guest path unaffected), engine + server zero-diff; live verification on kerala28.com once Google is configured.
