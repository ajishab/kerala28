import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { Home } from '../src/screens/Home';

const stubTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => null,
  rename: async () => ({ ok: false }),
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
  signIn: { available: false, withEmail: async () => ({ ok: false }), resetPassword: async () => ({ ok: false }) },
  continueWithGoogle: {
    available: false,
    start: async () => ({ ok: false }),
    signInWithGoogle: async () => ({ ok: false }),
  },
  onGoogleReturn: () => () => undefined,
  onPasswordRecovery: () => () => undefined,
  setNewPassword: async () => ({ ok: false }),
  signOut: async () => undefined,
};

function stubApi(overrides: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'NEW111', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'JOIN22', seat: 1 as const } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'JOIN22', seat: 1 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
    ...overrides,
  };
}

describe('Play Now — 2-tap flow (G4)', () => {
  it('creates a format-1 table, fills bots, saves session, navigates', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(<Home api={api} tokens={stubTokens} navigate={navigate} session={null} saveSession={saveSession} />);
    act(() => {
      screen.getByText('Play now').click();
    });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEW111' }));
    expect(api.createTable).toHaveBeenCalledWith(1);
    expect(api.fillBots).toHaveBeenCalledWith('NEW111');
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'NEW111', seat: 0 });
  });

  it('surfaces creation failures as friendly copy', async () => {
    const api = stubApi({ createTable: vi.fn(async () => ({ ok: false as const, error: 'rate_limited' as const })) });
    render(<Home api={api} tokens={stubTokens} navigate={vi.fn()} session={null} saveSession={vi.fn()} />);
    act(() => {
      screen.getByText('Play now').click();
    });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Slow down a moment and try again.');
  });
});

describe('Play with friends', () => {
  it('shows the three formats and creates a table with the chosen one', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    render(<Home api={api} tokens={stubTokens} navigate={navigate} session={null} saveSession={vi.fn()} />);
    act(() => {
      screen.getByText('Play with friends').click();
    });
    act(() => {
      screen.getByText(/Short match/).click();
    });
    await waitFor(() => expect(api.createTable).toHaveBeenCalledWith(3));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'NEW111' }));
  });
});

describe('Join code', () => {
  it('joins (uppercased), saves session, navigates', async () => {
    const api = stubApi();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(<Home api={api} tokens={stubTokens} navigate={navigate} session={null} saveSession={saveSession} />);
    const input = screen.getByLabelText('Join with a code') as HTMLInputElement;
    act(() => {
      input.value = 'kj8m2p';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      screen.getByText('Join').click();
    });
    await waitFor(() => expect(api.joinTable).toHaveBeenCalledWith('KJ8M2P'));
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'JOIN22', seat: 1 });
    expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'JOIN22' });
  });

  it('maps join errors to friendly copy', async () => {
    const api = stubApi({ joinTable: vi.fn(async () => ({ ok: false as const, error: 'no_such_table' as const })) });
    render(<Home api={api} tokens={stubTokens} navigate={vi.fn()} session={null} saveSession={vi.fn()} />);
    const input = screen.getByLabelText('Join with a code') as HTMLInputElement;
    act(() => {
      input.value = 'XXXXXX';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      screen.getByText('Join').click();
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/No table with that code/);
  });
});

describe('rejoin banner (G2) + navigation entries', () => {
  it('shows "Return to your game" when a session exists and navigates to it', () => {
    const navigate = vi.fn();
    render(
      <Home
        api={stubApi()}
        tokens={stubTokens}
        navigate={navigate}
        session={{ tableId: 'LIVE01', seat: 2 }}
        saveSession={vi.fn()}
      />,
    );
    const banner = screen.getByTestId('rejoin-banner');
    expect(banner.textContent).toContain('LIVE01');
    act(() => {
      banner.click();
    });
    expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'LIVE01' });
  });

  it('hides the banner without a session; ranked/how/profile entries navigate', () => {
    const navigate = vi.fn();
    render(<Home api={stubApi()} tokens={stubTokens} navigate={navigate} session={null} saveSession={vi.fn()} />);
    expect(screen.queryByTestId('rejoin-banner')).toBeNull();
    act(() => screen.getByText('Short match queue').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'queue', format: 3 });
    act(() => screen.getByText('How to play').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'how' });
    act(() => screen.getByText('Profile').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'profile' });
  });

  it('reserves the ad-headroom zone (spec §9) without rendering ad content', () => {
    const { container } = render(
      <Home api={stubApi()} tokens={stubTokens} navigate={vi.fn()} session={null} saveSession={vi.fn()} />,
    );
    expect(container.querySelector('.ad-headroom')).not.toBeNull();
    expect(container.querySelector('.ad-headroom')!.textContent).toBe('');
  });

  it('shows the sign-in link + guest caption above Name only when sign-in is available; the link navigates to the Sign in page', async () => {
    const navigate = vi.fn();
    const anonApi = () =>
      stubApi({
        getMe: vi.fn(async () => ({
          ok: true as const,
          value: { playerId: 'p1', handle: 'Guest-AB12', isAnonymous: true, records: [], ratings: [] },
        })),
      });

    // guest-only build (signIn unavailable): Name renders, but no link/caption
    const { rerender } = render(
      <Home api={anonApi()} tokens={stubTokens} navigate={navigate} session={null} saveSession={vi.fn()} />,
    );
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();

    // sign-in-capable build: link + caption appear; the link navigates to profile
    const signinTokens: TokenProvider = {
      ...stubTokens,
      kind: 'supabase',
      signIn: { available: true, withEmail: vi.fn(async () => ({ ok: false })), resetPassword: vi.fn(async () => ({ ok: true })) },
      continueWithGoogle: { available: true, start: vi.fn(async () => ({ ok: true })), signInWithGoogle: vi.fn(async () => ({ ok: true })) },
    };
    rerender(<Home api={anonApi()} tokens={signinTokens} navigate={navigate} session={null} saveSession={vi.fn()} />);
    const link = await screen.findByTestId('signin-link');
    expect(screen.getByTestId('guest-caption')).toBeTruthy();
    expect(screen.queryByTestId('continue-google')).toBeNull(); // Google moved to the Sign in page
    act(() => link.click());
    expect(navigate).toHaveBeenCalledWith({ name: 'signin' }); // Home's Sign in link opens the dedicated page
  });
});
