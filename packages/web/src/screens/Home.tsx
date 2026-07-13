import { useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { NameBox } from '../components/NameBox';
import { InstallButton } from '../components/InstallButton';
import { FORMATS, type Format } from '../format';
import type { Route } from '../router';
import type { Session } from '../session';
import { JoinCode } from './JoinCode';

export interface HomeProps {
  api: Api;
  tokens: TokenProvider;
  navigate(r: Route): void;
  session: Session | null;
  saveSession(s: Session): void;
}

/** Merged landing + lobby (G8): logo, Play Now (primary, G4), Play with
 *  friends, Join code, Ranked, How to play, profile chip, rejoin banner (G2),
 *  reserved ad-headroom zone (spec §9 — layout only, no ad code in v1). */
export function Home({ api, tokens, navigate, session, saveSession }: HomeProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [showFormats, setShowFormats] = useState(false);

  const createAndGo = async (format: Format, fillBots: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    const created = await api.createTable(format);
    if (!created.ok) {
      setError(created.error);
      setBusy(false);
      return;
    }
    saveSession({ tableId: created.value.tableId, seat: created.value.seat });
    if (fillBots) {
      const filled = await api.fillBots(created.value.tableId);
      if (!filled.ok) {
        setError(filled.error);
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    navigate({ name: 'table', code: created.value.tableId });
  };

  return (
    <main class="screen home">
      <header class="home-header">
        <img src="/logo.svg" alt="Kerala28" class="brand-logo" />
        <button class="profile-chip" onClick={() => navigate({ name: 'profile' })}>
          Profile
        </button>
      </header>

      <NameBox api={api} tokens={tokens} />

      {tokens.signIn.available && (
        <button class="btn ghost signin-link" data-testid="signin-link" onClick={() => navigate({ name: 'profile' })}>
          Have an account? Sign in
        </button>
      )}

      {session !== null && (
        <button
          class="banner rejoin"
          data-testid="rejoin-banner"
          onClick={() => navigate({ name: 'table', code: session.tableId })}
        >
          Return to your game — table {session.tableId}
        </button>
      )}

      <button class="btn primary big" disabled={busy} onClick={() => void createAndGo(1, true)}>
        {busy ? 'Dealing…' : 'Play now'}
      </button>
      <p class="muted">One hand vs bots — no signup, about 5 minutes.</p>

      <section class="home-section">
        <button class="btn" onClick={() => setShowFormats((v) => !v)}>
          Play with friends
        </button>
        {showFormats &&
          FORMATS.map((f) => (
            <button key={f.format} class="btn" disabled={busy} onClick={() => void createAndGo(f.format, false)}>
              {f.label} — {f.blurb}
            </button>
          ))}
      </section>

      <JoinCode
        api={api}
        onJoined={(s) => {
          saveSession(s);
          navigate({ name: 'table', code: s.tableId });
        }}
      />

      {!showFormats && (
        <section class="home-section">
          <h2>Ranked</h2>
          <button class="btn" onClick={() => navigate({ name: 'queue', format: 3 })}>
            Short match queue
          </button>
          <button class="btn" onClick={() => navigate({ name: 'queue', format: 6 })}>
            Full match queue
          </button>
        </section>
      )}

      <button class="btn ghost" onClick={() => navigate({ name: 'how' })}>
        How to play
      </button>

      {error !== null && (
        <p class="error" role="alert">
          {apiErrorCopy(error)}
        </p>
      )}

      <InstallButton />

      <div class="ad-headroom" aria-hidden="true" />
    </main>
  );
}
