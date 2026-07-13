import { useEffect, useState } from 'preact/hooks';
import type { Api } from '../api';
import type { TokenProvider } from '../auth';

/** Client mirror of the server handle rule — keep in sync with
 *  packages/server/src/auth.ts HANDLE_RE. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;

export interface NameBoxProps {
  api: Api;
  tokens: TokenProvider;
}

/** A plain, always-editable "Name" field on Home and the invite join gate —
 *  no display/edit ceremony (owner: "just make it a text box with a label
 *  'Name'"). Anonymous identities only. Saves on blur (Enter saves too);
 *  an unchanged value never round-trips. Honesty: renames apply from the
 *  next table joined — the hint says so, never pretends live. */
export function NameBox({ api, tokens }: NameBoxProps) {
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

  return (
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
  );
}
