/** Send an invite link. On devices with the Web Share API — iPhone especially,
 *  where Safari's Clipboard API is unreliable (rejects with NotAllowedError, or
 *  is absent in a standalone PWA) — this opens the native share sheet, the
 *  expected mobile way to send an invite. Elsewhere it copies to the clipboard,
 *  with a synchronous execCommand fallback for engines without the async API.
 *  Returns what actually happened so the caller can show honest feedback.
 *
 *  navigator.share is invoked synchronously (no await before it) so the click's
 *  user activation still covers it on iOS. */

export type ShareOutcome = 'shared' | 'copied' | 'failed';

interface NavLike {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

export interface ShareDeps {
  nav?: NavLike;
  /** Legacy synchronous copy — injected in tests; defaults to an execCommand textarea. */
  exec?: (text: string) => boolean;
}

export async function shareInvite(url: string, deps: ShareDeps = {}): Promise<ShareOutcome> {
  const nav: NavLike | undefined = deps.nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);

  if (nav?.share) {
    try {
      await nav.share({ title: 'Kerala28', text: 'Join my Kerala28 game', url });
      return 'shared';
    } catch (e) {
      // The user dismissed the sheet → done; don't surprise them with a copy.
      // Any other failure → fall through and try to copy instead.
      if (e instanceof DOMException && e.name === 'AbortError') return 'shared';
    }
  }

  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(url);
      return 'copied';
    } catch {
      // fall through to the legacy path
    }
  }

  const exec = deps.exec ?? execCommandCopy;
  return exec(url) ? 'copied' : 'failed';
}

function execCommandCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.opacity = '0';
  document.body.appendChild(el);
  el.select();
  el.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(el);
  return ok;
}
