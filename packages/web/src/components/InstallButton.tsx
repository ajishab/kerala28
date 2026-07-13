import { useState } from 'preact/hooks';
import type { StorageLike } from '../auth';
import { dismissInstall, installStore } from '../install';
import { useStore } from '../store';

export interface InstallButtonProps {
  storage?: StorageLike;
}

/** Quiet ghost pill on Home (chrome, not game — never accent-colored).
 *  Chromium: real install via the captured beforeinstallprompt. iOS Safari:
 *  the Share -> Add to Home Screen instruction sheet. Hidden when standalone,
 *  after appinstalled, or once dismissed. */
export function InstallButton({ storage }: InstallButtonProps = {}) {
  const aff = useStore(installStore);
  const [showIosHelp, setShowIosHelp] = useState(false);
  if (aff.kind === 'hidden') return null;
  return (
    <div class="install-row" data-testid="install-row">
      {aff.kind === 'native' ? (
        <button class="btn install-btn" data-testid="install-btn" onClick={() => void aff.prompt.prompt()}>
          Install the app
        </button>
      ) : (
        <button class="btn install-btn" data-testid="install-ios" onClick={() => setShowIosHelp((v) => !v)}>
          Add to Home Screen
        </button>
      )}
      {aff.kind === 'ios' && showIosHelp && (
        <p class="muted install-ios-help" data-testid="install-ios-help">
          In Safari: tap the Share button, then "Add to Home Screen".
        </p>
      )}
      <button class="btn ghost" data-testid="install-dismiss" onClick={() => dismissInstall(storage)}>
        Not now
      </button>
    </div>
  );
}
