import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, MeProfile } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { SAVE_PROMPT_KEY } from '../src/components/MatchEnd';
import { Profile } from '../src/screens/Profile';
import { SESSION_KEY } from '../src/session';

beforeEach(() => localStorage.clear());

function tokensWith(
  upgradeAvailable: boolean,
  opts?: {
    signInAvailable?: boolean;
    withEmail?: TokenProvider['signIn']['withEmail'];
    resetPassword?: TokenProvider['signIn']['resetPassword'];
    signOut?: TokenProvider['signOut'];
    googleAvailable?: boolean;
    startGoogle?: TokenProvider['continueWithGoogle']['start'];
  },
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
      resetPassword: opts?.resetPassword ?? vi.fn(async () => ({ ok: true as const })),
    },
    continueWithGoogle: {
      available: opts?.googleAvailable ?? false,
      start: opts?.startGoogle ?? vi.fn(async () => ({ ok: true as const })),
      signInWithGoogle: vi.fn(async () => ({ ok: true as const })),
    },
    onGoogleReturn: () => () => undefined,
    onPasswordRecovery: () => () => undefined,
    setNewPassword: vi.fn(async () => ({ ok: true as const })),
    signOut: opts?.signOut ?? vi.fn(async () => undefined),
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
  return { createTable: fail, joinTable: fail, fillBots: fail, takeover: fail, resignTable: fail, getMe };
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

  it('Forgot password: empty prompts for an email; filled sends the reset', async () => {
    const resetPassword = vi.fn(async () => ({ ok: true as const }));
    render(<Profile api={apiOk()} tokens={tokensWith(true, { signInAvailable: true, resetPassword })} navigate={vi.fn()} />);
    await screen.findByTestId('signin-form');
    // empty email → guidance, no send
    act(() => screen.getByTestId('forgot-password').click());
    expect(resetPassword).not.toHaveBeenCalled();
    expect((await screen.findByRole('status')).textContent).toContain('Enter your email');
    // filled email → sends the reset email
    const email = screen.getByTestId('signin-email') as HTMLInputElement;
    act(() => {
      email.value = 'me@acct.com';
      email.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByTestId('forgot-password').click());
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith('me@acct.com'));
    expect((await screen.findByRole('status')).textContent).toContain('Check your email');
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

  it('Continue with Google shows only for anonymous users when the seam is available; tapping calls start', async () => {
    // available:false → hidden even for an anonymous user
    render(<Profile api={apiOk({ isAnonymous: true })} tokens={tokensWith(true, { googleAvailable: false })} navigate={vi.fn()} />);
    await screen.findByTestId('records');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    // available:true + isAnonymous:false → hidden
    render(<Profile api={apiOk({ isAnonymous: false })} tokens={tokensWith(true, { googleAvailable: true })} navigate={vi.fn()} />);
    await screen.findAllByTestId('records');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    // available:true + isAnonymous:true → shown, and a tap calls start()
    const startGoogle = vi.fn(async () => ({ ok: true as const }));
    render(
      <Profile api={apiOk({ isAnonymous: true })} tokens={tokensWith(true, { googleAvailable: true, startGoogle })} navigate={vi.fn()} />,
    );
    const btn = await screen.findByTestId('continue-google');
    act(() => btn.click());
    await waitFor(() => expect(startGoogle).toHaveBeenCalled());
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

  it('sign-out renders only for signed-in (non-anonymous) users on the Supabase build', async () => {
    // anonymous, Supabase build → no signout
    render(
      <Profile
        api={apiOk({ isAnonymous: true })}
        tokens={tokensWith(true, { signInAvailable: true })}
        navigate={vi.fn()}
      />,
    );
    await screen.findByTestId('records');
    expect(screen.queryByTestId('signout')).toBeNull();

    // non-anonymous, guest build (signIn.available=false) → no signout
    render(
      <Profile
        api={apiOk({ isAnonymous: false })}
        tokens={tokensWith(false, { signInAvailable: false })}
        navigate={vi.fn()}
      />,
    );
    await screen.findAllByTestId('records');
    expect(screen.queryByTestId('signout')).toBeNull();

    // non-anonymous, Supabase build → signout-btn resolves
    render(
      <Profile
        api={apiOk({ isAnonymous: false })}
        tokens={tokensWith(true, { signInAvailable: true })}
        navigate={vi.fn()}
      />,
    );
    expect(await screen.findByTestId('signout-btn')).toBeTruthy();
  });

  it('sign-out requires a confirm, then signs out locally, clears session+saveprompt, keeps device prefs, navigates home', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 1 }));
    localStorage.setItem(SAVE_PROMPT_KEY, '1');
    localStorage.setItem('k28.sound.v1', '1');
    const signOut = vi.fn(async () => undefined);
    const navigate = vi.fn();
    render(
      <Profile
        api={apiOk({ isAnonymous: false })}
        tokens={tokensWith(true, { signInAvailable: true, signOut })}
        navigate={navigate}
      />,
    );
    const signoutBtn = await screen.findByTestId('signout-btn');
    act(() => signoutBtn.click());
    expect(signOut).not.toHaveBeenCalled();
    const confirmBtn = screen.getByTestId('signout-confirm');
    act(() => confirmBtn.click());
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.getItem(SAVE_PROMPT_KEY)).toBeNull();
    expect(localStorage.getItem('k28.sound.v1')).toBe('1');
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  });

  it('sign-out confirm can be cancelled: nothing is called, nothing is cleared', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 1 }));
    localStorage.setItem(SAVE_PROMPT_KEY, '1');
    const signOut = vi.fn(async () => undefined);
    const navigate = vi.fn();
    render(
      <Profile
        api={apiOk({ isAnonymous: false })}
        tokens={tokensWith(true, { signInAvailable: true, signOut })}
        navigate={navigate}
      />,
    );
    const signoutBtn = await screen.findByTestId('signout-btn');
    act(() => signoutBtn.click());
    const cancelBtn = screen.getByText('Cancel');
    act(() => cancelBtn.click());
    expect(signOut).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalledWith({ name: 'home' });
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(localStorage.getItem(SAVE_PROMPT_KEY)).not.toBeNull();
    expect(screen.queryByTestId('signout-confirm')).toBeNull();
  });
});
