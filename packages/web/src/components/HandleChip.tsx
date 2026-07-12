import { useEffect, useState } from 'preact/hooks';
import type { Api } from '../api';
import type { TokenProvider } from '../auth';

/** Client mirror of the server handle rule — keep in sync with
 *  packages/server/src/auth.ts HANDLE_RE. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;

export interface HandleChipProps {
  api: Api;
  tokens: TokenProvider;
}

/** "Playing as Guest-XXXX — change": the see-and-fix-your-name moment on Home
 *  and on the invite join gate, BEFORE a seat snapshots the handle. Anonymous
 *  identities only (owner: "if the user is not logged in"). Honesty: renames
 *  apply from the next table joined — the copy says so, never pretends live. */
export function HandleChip({ api, tokens }: HandleChipProps) {
  const [handle, setHandle] = useState<string | null>(null);
  const [anonymous, setAnonymous] = useState(false);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setHandle(r.value.handle);
        setAnonymous(r.value.isAnonymous);
      }
    });
  }, []);

  if (handle === null || !anonymous) return null;

  const save = async (): Promise<void> => {
    const next = value.trim();
    if (!HANDLE_RE.test(next)) {
      setNotice('2-24 letters, numbers, spaces, - or _ (must start and end with a letter or number).');
      return;
    }
    const r = await tokens.rename(next);
    if (r.ok) {
      setHandle(next);
      setEditing(false);
      setNotice('Saved — applies from the next table you join.');
    } else {
      setNotice(r.message ?? 'Could not save the name.');
    }
  };

  return (
    <div class="handle-chip" data-testid="handle-chip">
      {editing ? (
        <>
          <label for="handle-chip-input" class="muted">
            Your name
          </label>
          <input
            id="handle-chip-input"
            maxLength={24}
            value={value}
            onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          />
          <button class="btn" data-testid="handle-save" onClick={() => void save()}>
            Save
          </button>
          <button class="btn ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button
          class="handle-chip-name"
          data-testid="handle-edit"
          onClick={() => {
            setValue(handle);
            setEditing(true);
            setNotice(null);
          }}
        >
          Playing as <strong>{handle}</strong> — change
        </button>
      )}
      {notice !== null && (
        <p class="muted" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
