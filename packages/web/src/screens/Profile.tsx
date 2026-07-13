import { useEffect, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type MeProfile } from '../api';
import type { TokenProvider } from '../auth';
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

  const saveHandle = async (): Promise<void> => {
    const r = await tokens.upgrade.setHandle(handle.trim());
    setNotice(r.ok ? 'Handle saved — it applies from your next game.' : (r.message ?? 'Could not save the handle.'));
  };

  const upgradeAccount = async (): Promise<void> => {
    const r = await tokens.upgrade.withEmail(email.trim(), password);
    setNotice(
      r.ok
        ? 'Account saved — same identity, your record carries over.'
        : (r.message ?? 'Could not save the account.'),
    );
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
            </section>
          )}
          {notice !== null && <p role="status">{notice}</p>}
        </>
      )}
      <div class="ad-headroom" aria-hidden="true" />
    </main>
  );
}
