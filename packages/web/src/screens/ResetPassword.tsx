import { useState } from 'preact/hooks';
import type { TokenProvider } from '../auth';
import type { Route } from '../router';

export interface ResetPasswordProps {
  tokens: TokenProvider;
  navigate(r: Route): void;
}

/** Shown when a password-reset link is opened (app.tsx routes here on the
 *  Supabase PASSWORD_RECOVERY event). The recovery session is already active,
 *  so setting a new password completes the reset and leaves the user signed in. */
export function ResetPassword({ tokens, navigate }: ResetPasswordProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const r = await tokens.setNewPassword(password);
    setBusy(false);
    if (!r.ok) {
      setError(r.message ?? 'Could not set your password — try again.');
      return;
    }
    navigate({ name: 'home' }); // recovery session is now a full sign-in
  };

  return (
    <main class="screen reset-password" data-testid="reset-password">
      <h1>Set a new password</h1>
      <p class="muted">Choose a new password for your Kerala28 account.</p>
      <div class="signin">
        <label for="reset-password-input">New password</label>
        <input
          id="reset-password-input"
          data-testid="reset-password-input"
          type="password"
          value={password}
          onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
        />
        <button
          class="btn primary"
          data-testid="reset-password-submit"
          disabled={busy || password.length < 8}
          onClick={() => void submit()}
        >
          {busy ? 'Saving…' : 'Set password'}
        </button>
      </div>
      {error !== null && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
        Cancel
      </button>
    </main>
  );
}
