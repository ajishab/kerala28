# Anonymous play + account authentication lifecycle (owner spec, round 14)

**Date:** 2026-07-18 · **Owner-authored spec** (verbatim requirements below) · server + DB + client. **Supersedes** the recent Continue-with-Google flow (linkIdentity-first carry-over + collision prompt): the Google flow is redefined here (verify-then-link, consent-on-create).

## Architecture decisions (owner-approved)
- **Cleanup = a Cloudflare Cron Trigger** on the existing `kerala28-server` Worker — free on the Workers plan, reliable (traffic-independent), off the request hot path. (Opportunistic-on-signin rejected: risks stale records in quiet periods, no cheaper.) Interval tuned so deletion lands within ~1h of the 6h mark (e.g. every 30–60 min); owner OK with a longer TTL if ever needed. All cleanup uses the Supabase **service key** (already a Worker secret) via the admin API + DB.
- **"Anonymous record" = the Supabase anonymous auth user + its score rows** (records/ratings/games/game_events keyed by that user id = playerId). Deleting an anon record deletes the user AND its rows.
- **Last-activity** is tracked by the app (a timestamp bumped on meaningful gameplay writes) — Supabase's `last_sign_in_at` is not enough.
- Everything requiring admin (delete users, cross-account transfer) lives **server-side** (Worker), never the client.

## Requirements (owner, verbatim)

### Anonymous users and scores
- Anonymous users and their scores may be stored temporarily in the DB when needed for gameplay.
- Anonymous records must not be treated as permanent user accounts.
- Anonymous records use a temporary anonymous identifier and must not be associated with an email or social identity.
- Anonymous users and their scores must be automatically deleted **six hours after their last activity**.
- Each meaningful gameplay action may update the anonymous record's last-activity timestamp.
- Expired anonymous records are removed through an automated cleanup process.
- Anonymous records must not remain indefinitely due to failed/abandoned account-creation.

### Creating a new account (anonymous → new, email/password OR Google)
- Ask whether to **transfer** the anonymous scores to the new account. The prompt must state: this is the only opportunity; scores can't be transferred after; declining deletes the anon scores after creation; anon scores are also deleted if the record expires before creation completes.
- **If transfer:** create the permanent account; transfer the scores; ensure it happens only once; delete the anon record only after the transfer succeeds; if creation/transfer fails, retain the anon record for retry (subject to the 6h expiry).
- **If decline:** create the account without transferring; delete the anon record + scores after creation; no later import.

### Signing into an EXISTING account (anonymous → existing)
- Do NOT transfer/merge/import anonymous scores; do NOT offer the option.
- Complete login via normal auth.
- After login succeeds, **delete** the anonymous user record + scores. (Prevents using another's device/anon session to pad an existing account.)

### Google Sign-In — email matches an existing account
- Do NOT auto-link. The user must first **verify ownership** of the existing account via: the existing account's **password**, OR a **verification link** sent to the existing verified email.
- Only after verification: link the Google identity to the existing account; complete sign-in; delete the anon record + scores without transferring.
- If verification fails/expires/cancels: don't link; don't sign in; show a **generic** auth error; keep the anon record until its 6h expiry.
- The email verification link is single-use, short-lived, and authorizes only that specific Google-link request.

### Google Sign-In — email does NOT match an existing account
- Treat as brand-new account creation.
- Before completing, ask about transferring anon scores (only opportunity, clearly stated).
- Create the account (normal), **no password initially**, link the Google identity, transfer scores only if approved (only once), delete the anon record after creation + any approved transfer succeed, no later transfer.

### Password login for Google-created accounts
- A Google-created account initially has no password.
- Until a password is set: password login fails with the standard "invalid email or password" — must not reveal whether the account exists or was Google-created.
- The user may use password-reset to establish a password; afterward they may sign in with either method.

## Phased decomposition (each phase = its own plan + ultracode pipeline)
1. **Phase 1 — Anonymous lifecycle (foundation):** last-activity tracking on gameplay writes; a Cloudflare Cron Trigger that deletes anon users inactive > 6h and their score rows (admin API + DB cleanup); idempotent, safe (never touch permanent/non-anonymous users). The current 136 accumulated anon users get swept.
2. **Phase 2 — Account creation with transfer consent:** the transfer-or-decline prompt + one-time transfer + delete-anon-on-success/decline, for both email/password and Google-no-match (no-password Google account); plus password-login honesty for Google-created accounts.
3. **Phase 3 — Sign-into-existing deletes the anon record:** email sign-in and (post-verify) Google sign-in delete the leftover anon user + scores; never transfer.
4. **Phase 4 — Google email-matches-existing verify-then-link:** the ownership-verification state machine (password OR single-use scoped email link) before linking Google + signing in; generic errors on failure. (Security-critical — heaviest adversarial verification.)

## Constraints
- Free-tier only (~$0/mo). Cron Trigger is free; admin-API calls are cheap. No new paid infra.
- Server-authoritative; the service key never leaves the Worker; tokens/emails never logged.
- Cleanup must be idempotent and **never delete permanent (non-anonymous) users**. Transfers must be exactly-once. Anon-record deletion must be gated on success (creation/transfer) per the spec's retry rules.
- Engine stays READ-ONLY (this is identity/records/transport, not game rules).

## Success criteria (phase 1)
- Anon users inactive > 6h (and their records/ratings/games/events) are deleted automatically by a scheduled Worker; permanent users are never touched; last-activity advances on gameplay; the sweep is idempotent and load-tested against the current backlog. Server tests + a live verification on staging/prod.
