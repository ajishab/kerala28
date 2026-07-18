import { useEffect, useState } from 'preact/hooks';
import type { Api } from '../api';
import { GOOGLE_PENDING_KEY, type TokenProvider } from '../auth';

/** Client mirror of the server handle rule — keep in sync with
 *  packages/server/src/auth.ts HANDLE_RE. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;

export interface NameBoxProps {
  api: Api;
  tokens: TokenProvider;
  /** When provided AND the build is sign-in-capable (tokens.signIn.available),
   *  NameBox renders a "Have an account? Sign in" link + a guest caption ABOVE
   *  the Name field (Home identity block). Omitted at the invite join gate, so
   *  neither shows there. Navigation-agnostic — the caller decides the target. */
  onSignIn?: () => void;
}

/** A plain, always-editable "Name" field on Home and the invite join gate —
 *  no display/edit ceremony (owner: "just make it a text box with a label
 *  'Name'"). Anonymous identities only. Saves on blur (Enter saves too);
 *  an unchanged value never round-trips. Honesty: renames apply from the
 *  next table joined — the hint says so, never pretends live. */
export function NameBox({ api, tokens, onSignIn }: NameBoxProps) {
  const [saved, setSaved] = useState<string | null>(null); // last server-accepted handle
  const [anonymous, setAnonymous] = useState(false);
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setSaved(r.value.handle);
        setValue(r.value.handle);
        setAnonymous(r.value.isAnonymous);
      }
    });
  }, []);

  if (saved === null || !anonymous) return null;

  const save = async (): Promise<void> => {
    const next = value.trim();
    if (next === saved) return; // nothing changed — no round trip, no notice churn
    if (!HANDLE_RE.test(next)) {
      setNotice('2-24 letters, numbers, spaces, - or _ (must start and end with a letter or number).');
      return;
    }
    const r = await tokens.rename(next);
    if (r.ok) {
      setSaved(next);
      setNotice('Saved — applies from the next table you join.');
    } else {
      setNotice(r.message ?? 'Could not save the name.');
    }
  };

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

  return (
    <>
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
      <div class="name-box" data-testid="name-box">
        <label for="name-box-input">Name</label>
        <input
          id="name-box-input"
          maxLength={24}
          value={value}
          onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save(); // save() no-ops on unchanged, so a following blur is safe
          }}
        />
        {notice !== null && (
          <p class="muted" role="status">
            {notice}
          </p>
        )}
      </div>
    </>
  );
}
