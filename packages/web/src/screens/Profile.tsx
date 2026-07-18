import { useEffect, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type MeProfile } from '../api';
import { GOOGLE_PENDING_KEY, type TokenProvider } from '../auth';
import { SAVE_PROMPT_KEY } from '../components/MatchEnd';
import { FORMATS } from '../format';
import type { Route } from '../router';
import { clearSession } from '../session';

export interface ProfileProps {
  api: Api;
  tokens: TokenProvider;
  navigate(r: Route): void;
}

/** Minimal v1 profile: /api/me records + ratings with honest empty states,
 *  handle edit and email upgrade on the Supabase build (upgrade-in-place —
 *  same playerId, history carries over, no visible reset). */
export function Profile({ api, tokens, navigate }: ProfileProps) {
  const [me, setMe] = useState<MeProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [signinEmail, setSigninEmail] = useState('');
  const [signinPassword, setSigninPassword] = useState('');
  const [meVersion, setMeVersion] = useState(0); // bumped after an identity swap → re-run getMe
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setMe(r.value);
        setHandle(r.value.handle);
      } else {
        setLoadError(apiErrorCopy(r.error));
      }
    });
  }, [meVersion]);

  const signIn = async (): Promise<void> => {
    const r = await tokens.signIn.withEmail(signinEmail.trim(), signinPassword);
    if (!r.ok) {
      setNotice(r.message ?? 'Could not sign you in — try again.');
      return;
    }
    // Identity-swap hygiene (Design Decision d): the previously active
    // identity's saved seat is not this account's — clear it before anything
    // can offer a rejoin. No socket teardown needed: Profile never holds one,
    // and every future connect fetches a fresh token.
    clearSession();
    setSigninPassword('');
    setNotice('Signed in — this device now plays as your account.');
    setMeVersion((v) => v + 1);
  };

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

  const forgotPassword = async (): Promise<void> => {
    const email = signinEmail.trim();
    if (email.length === 0) {
      setNotice('Enter your email above, then tap “Forgot password”.');
      return;
    }
    const r = await tokens.signIn.resetPassword(email);
    setNotice(r.ok ? 'Check your email for a link to reset your password.' : (r.message ?? 'Could not send the reset email.'));
  };

  const saveHandle = async (): Promise<void> => {
    const r = await tokens.upgrade.setHandle(handle.trim());
    setNotice(r.ok ? 'Handle saved — it applies from your next game.' : (r.message ?? 'Could not save the handle.'));
  };

  const upgradeAccount = async (): Promise<void> => {
    const r = await tokens.upgrade.withEmail(email.trim(), password);
    setNotice(
      r.ok
        ? 'Check your email and tap the link to finish — your record carries over to the account.'
        : (r.message ?? 'Could not save the account.'),
    );
  };

  const doSignOut = async (): Promise<void> => {
    await tokens.signOut();                   // Supabase session gone — THIS device only (scope 'local')
    clearSession();                           // k28.session.v1: the seat belonged to the signed-out identity
    localStorage.removeItem(SAVE_PROMPT_KEY); // k28.saveprompt.v1: the next fresh guest is prompted again
    // KEPT: k28.sound.v1 / k28.install.v1 / k28.calltrump.v1 (device, not identity);
    // k28.guest.v1 is guest-build-only — the Supabase build never wrote it.
    navigate({ name: 'home' });               // next action mints a fresh anonymous identity (first visit)
  };

  return (
    <main class="screen profile">
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        ← Home
      </button>
      <h1>Profile</h1>
      {loadError !== null && (
        <p class="error" role="alert">
          {loadError}
        </p>
      )}
      {me === null && loadError === null && <p role="status">Loading…</p>}
      {me !== null && (
        <>
          <section class="profile-identity">
            <h2>{me.handle}</h2>
            {tokens.upgrade.available ? (
              <div class="handle-edit">
                <label for="handle-input">Display handle</label>
                <input
                  id="handle-input"
                  value={handle}
                  maxLength={24}
                  onInput={(e) => setHandle((e.target as HTMLInputElement).value)}
                />
                <button class="btn" onClick={() => void saveHandle()}>
                  Save
                </button>
              </div>
            ) : (
              <p class="muted">Guest identity — your record lives on this device.</p>
            )}
          </section>
          <section>
            <h2>Record</h2>
            <table class="records" data-testid="records">
              <thead>
                <tr>
                  <th>Games</th>
                  <th>W</th>
                  <th>L</th>
                </tr>
              </thead>
              <tbody>
                {(['bot', 'private', 'ranked'] as const).map((ctx) => {
                  const row = me.records.find((r) => r.context === ctx);
                  return (
                    <tr key={ctx}>
                      <td>{ctx}</td>
                      <td>{row !== undefined ? row.wins : '—'}</td>
                      <td>{row !== undefined ? row.losses : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <section>
            <h2>Ratings</h2>
            <ul data-testid="ratings">
              {([3, 6] as const).map((f) => {
                const row = me.ratings.find((r) => r.format === f);
                const label = FORMATS.find((x) => x.format === f)?.label ?? `Format ${f}`;
                return (
                  <li key={f}>
                    {label}: {row !== undefined ? Math.round(row.rating) : 'Unrated'}
                  </li>
                );
              })}
            </ul>
          </section>
          {tokens.signIn.available && !me.isAnonymous && (
            <section class="signout" data-testid="signout">
              {!confirmSignOut ? (
                <button class="btn ghost" data-testid="signout-btn" onClick={() => setConfirmSignOut(true)}>
                  Sign out
                </button>
              ) : (
                <div class="confirm-strip" role="alertdialog" aria-label="Sign out?">
                  <p>Sign out on this device? You'll play as a new guest until you sign in again.</p>
                  <button class="btn" data-testid="signout-confirm" onClick={() => void doSignOut()}>
                    Sign out
                  </button>
                  <button class="btn ghost" onClick={() => setConfirmSignOut(false)}>
                    Cancel
                  </button>
                </div>
              )}
            </section>
          )}
          {tokens.upgrade.available && me.isAnonymous && (
            <section class="upgrade" data-testid="upgrade-form">
              <h2>Save your stats</h2>
              <p class="muted">Add an email — same identity, your record carries over.</p>
              <label for="email-input">Email</label>
              <input id="email-input" type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
              <label for="password-input">Password</label>
              <input
                id="password-input"
                type="password"
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              />
              <button
                class="btn primary"
                disabled={email.trim().length === 0 || password.length < 8}
                onClick={() => void upgradeAccount()}
              >
                Create account
              </button>
            </section>
          )}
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
          {tokens.signIn.available && me.isAnonymous && (
            <section class="signin" data-testid="signin-form">
              <h2>Already have an account?</h2>
              <p class="muted">Sign in to use it on this device. Games played as {me.handle} stay with that guest profile.</p>
              <label for="signin-email">Email</label>
              <input
                id="signin-email"
                data-testid="signin-email"
                type="email"
                value={signinEmail}
                onInput={(e) => setSigninEmail((e.target as HTMLInputElement).value)}
              />
              <label for="signin-password">Password</label>
              <input
                id="signin-password"
                data-testid="signin-password"
                type="password"
                value={signinPassword}
                onInput={(e) => setSigninPassword((e.target as HTMLInputElement).value)}
              />
              <button
                class="btn"
                disabled={signinEmail.trim().length === 0 || signinPassword.length === 0}
                onClick={() => void signIn()}
              >
                Sign in
              </button>
              <button class="btn ghost" data-testid="forgot-password" onClick={() => void forgotPassword()}>
                Forgot password?
              </button>
            </section>
          )}
          {notice !== null && <p role="status">{notice}</p>}
        </>
      )}
      <div class="ad-headroom" aria-hidden="true" />
    </main>
  );
}
