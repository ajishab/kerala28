import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, MeProfile } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { Profile } from '../src/screens/Profile';
import { SESSION_KEY } from '../src/session';

beforeEach(() => localStorage.clear());

function tokensWith(
  upgradeAvailable: boolean,
  opts?: { signInAvailable?: boolean; withEmail?: TokenProvider['signIn']['withEmail'] },
): TokenProvider {
  return {
    kind: upgradeAvailable ? 'supabase' : 'guest',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'You',
    rename: async () => ({ ok: false }),
    upgrade: {
      available: upgradeAvailable,
      withEmail: vi.fn(async () => ({ ok: true as const })),
      setHandle: vi.fn(async () => ({ ok: true as const })),
    },
    signIn: {
      available: opts?.signInAvailable ?? false,
      withEmail: opts?.withEmail ?? vi.fn(async () => ({ ok: false as const })),
    },
    signOut: vi.fn(async () => undefined),
  };
}

const baseMe: MeProfile = {
  playerId: 'p1',
  handle: 'Guest-7K2M',
  isAnonymous: true,
  records: [{ context: 'bot', wins: 3, losses: 1 }],
  ratings: [{ format: 3, rating: 1522.4, rd: 180 }],
};

function apiWith(getMe: Api['getMe']): Api {
  const fail = async () => ({ ok: false as const, error: 'unknown' as const });
  return { createTable: fail, joinTable: fail, fillBots: fail, resignTable: fail, getMe };
}
const apiOk = (over: Partial<MeProfile> = {}): Api =>
  apiWith(async () => ({ ok: true, value: { ...baseMe, ...over } }));
const apiFail = (): Api => apiWith(async () => ({ ok: false, error: 'network' }));

describe('Profile', () => {
  it('renders records and ratings from /api/me', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    const records = await screen.findByTestId('records');
    expect(records.textContent).toContain('bot');
    expect(records.textContent).toContain('3');
    expect(records.textContent).toContain('1');
    expect(screen.getByTestId('ratings').textContent).toContain('Short match: 1522');
    expect(screen.getByTestId('ratings').textContent).toContain('Full match: Unrated');
  });

  it('em-dash empty states for missing record contexts', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    const records = await screen.findByTestId('records');
    expect(records.textContent).toContain('—'); // private/ranked rows empty
  });

  it('guest build: device-local note, no handle edit, no upgrade form', async () => {
    render(<Profile api={apiOk()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    expect(screen.getByText(/lives on this device/)).toBeTruthy();
    expect(screen.queryByLabelText('Display handle')).toBeNull();
    expect(screen.queryByTestId('upgrade-form')).toBeNull();
  });

  it('supabase anonymous: handle edit saves via setHandle; upgrade form calls withEmail', async () => {
    const tokens = tokensWith(true);
    render(<Profile api={apiOk()} tokens={tokens} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    const handleInput = screen.getByLabelText('Display handle') as HTMLInputElement;
    act(() => {
      handleInput.value = 'Ajish';
      handleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Save').click());
    await waitFor(() => expect(tokens.upgrade.setHandle).toHaveBeenCalledWith('Ajish'));

    const email = screen.getByLabelText('Email') as HTMLInputElement;
    const pw = screen.getByLabelText('Password') as HTMLInputElement;
    act(() => {
      email.value = 'a@b.c';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      pw.value = 'password1';
      pw.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Create account').click());
    await waitFor(() => expect(tokens.upgrade.withEmail).toHaveBeenCalledWith('a@b.c', 'password1'));
    expect((await screen.findByRole('status')).textContent).toContain('carries over'); // no visible reset
  });

  it('load failure shows friendly copy', async () => {
    render(<Profile api={apiFail()} tokens={tokensWith(false)} navigate={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Network problem/);
  });

  it('sign-in form renders only on the Supabase build for anonymous users', async () => {
    // signIn.available=false → no 'signin-form' testid
    render(<Profile api={apiOk()} tokens={tokensWith(false, { signInAvailable: false })} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    expect(screen.queryByTestId('signin-form')).toBeNull();

    // signIn.available=true + isAnonymous=false → no 'signin-form' testid
    render(
      <Profile
        api={apiOk({ isAnonymous: false })}
        tokens={tokensWith(true, { signInAvailable: true })}
        navigate={vi.fn()}
      />,
    );
    await screen.findAllByTestId('records');
    expect(screen.queryByTestId('signin-form')).toBeNull();

    // signIn.available=true + isAnonymous=true → findByTestId('signin-form') resolves
    render(
      <Profile
        api={apiOk({ isAnonymous: true })}
        tokens={tokensWith(true, { signInAvailable: true })}
        navigate={vi.fn()}
      />,
    );
    expect(await screen.findByTestId('signin-form')).toBeTruthy();
  });

  it('sign-in success: calls withEmail with the trimmed email, clears the saved seat, refetches the profile', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    const withEmail = vi.fn(async () => ({ ok: true as const }));
    const getMe = vi.fn(async () => ({ ok: true as const, value: baseMe }));
    render(
      <Profile
        api={apiWith(getMe)}
        tokens={tokensWith(true, { signInAvailable: true, withEmail })}
        navigate={vi.fn()}
      />,
    );
    await screen.findByTestId('signin-form');
    const email = screen.getByTestId('signin-email') as HTMLInputElement;
    const password = screen.getByTestId('signin-password') as HTMLInputElement;
    act(() => {
      email.value = '  a@b.com  ';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      password.value = 'secret123';
      password.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Sign in').click());
    await waitFor(() => expect(withEmail).toHaveBeenCalledWith('a@b.com', 'secret123'));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2)); // meVersion bump refetched
  });

  it('sign-in failure surfaces the provider message and touches nothing', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    const withEmail = vi.fn(async () => ({
      ok: false as const,
      message: "Email or password didn't match an account — check them and try again.",
    }));
    const getMe = vi.fn(async () => ({ ok: true as const, value: baseMe }));
    render(
      <Profile
        api={apiWith(getMe)}
        tokens={tokensWith(true, { signInAvailable: true, withEmail })}
        navigate={vi.fn()}
      />,
    );
    await screen.findByTestId('signin-form');
    const email = screen.getByTestId('signin-email') as HTMLInputElement;
    const password = screen.getByTestId('signin-password') as HTMLInputElement;
    act(() => {
      email.value = 'a@b.com';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      password.value = 'wrong';
      password.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByText('Sign in').click());
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain("didn't match");
    expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    expect(getMe).toHaveBeenCalledTimes(1);
  });
});
