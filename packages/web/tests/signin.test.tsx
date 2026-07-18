import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenProvider } from '../src/auth';
import { SignIn } from '../src/screens/SignIn';
import { SESSION_KEY } from '../src/session';

beforeEach(() => localStorage.clear());

function tokens(opts?: {
  signInAvailable?: boolean;
  withEmail?: TokenProvider['signIn']['withEmail'];
  resetPassword?: TokenProvider['signIn']['resetPassword'];
  googleAvailable?: boolean;
  startGoogle?: TokenProvider['continueWithGoogle']['start'];
}): TokenProvider {
  return {
    kind: 'supabase',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'You',
    rename: async () => ({ ok: false }),
    upgrade: { available: true, withEmail: vi.fn(async () => ({ ok: false })), setHandle: vi.fn(async () => ({ ok: false })) },
    signIn: {
      available: opts?.signInAvailable ?? true,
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
    signOut: vi.fn(async () => undefined),
  };
}

const typeInto = (testid: string, value: string): void => {
  const el = screen.getByTestId(testid) as HTMLInputElement;
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('SignIn page', () => {
  it('renders the email sign-in form when accounts are available', () => {
    render(<SignIn tokens={tokens()} navigate={vi.fn()} />);
    expect(screen.getByTestId('signin-form')).toBeTruthy();
    expect(screen.getByTestId('signin-email')).toBeTruthy();
    expect(screen.getByTestId('signin-password')).toBeTruthy();
  });

  it('sign-in success: withEmail with the trimmed email, clears the saved seat, returns home', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    const withEmail = vi.fn(async () => ({ ok: true as const }));
    const navigate = vi.fn();
    render(<SignIn tokens={tokens({ withEmail })} navigate={navigate} />);
    typeInto('signin-email', '  a@b.com  ');
    typeInto('signin-password', 'secret123');
    act(() => screen.getByRole('button', { name: 'Sign in' }).click());
    await waitFor(() => expect(withEmail).toHaveBeenCalledWith('a@b.com', 'secret123'));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull(); // identity-swap hygiene
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'home' }));
  });

  it('sign-in failure surfaces the provider message and touches nothing', async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    const withEmail = vi.fn(async () => ({ ok: false as const, message: "Email or password didn't match an account — check them and try again." }));
    const navigate = vi.fn();
    render(<SignIn tokens={tokens({ withEmail })} navigate={navigate} />);
    typeInto('signin-email', 'a@b.com');
    typeInto('signin-password', 'wrong');
    act(() => screen.getByRole('button', { name: 'Sign in' }).click());
    expect((await screen.findByRole('status')).textContent).toContain("didn't match");
    expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify({ tableId: 'ABC234', seat: 2 }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('Forgot password: empty prompts for an email; filled sends the reset', async () => {
    const resetPassword = vi.fn(async () => ({ ok: true as const }));
    render(<SignIn tokens={tokens({ resetPassword })} navigate={vi.fn()} />);
    act(() => screen.getByTestId('forgot-password').click());
    expect(resetPassword).not.toHaveBeenCalled();
    expect((await screen.findByRole('status')).textContent).toContain('Enter your email');
    typeInto('signin-email', 'me@acct.com');
    act(() => screen.getByTestId('forgot-password').click());
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith('me@acct.com'));
    expect((await screen.findByRole('status')).textContent).toContain('Check your email');
  });

  it('Continue with Google shows only when the seam is available; a tap calls start', () => {
    render(<SignIn tokens={tokens({ googleAvailable: false })} navigate={vi.fn()} />);
    expect(screen.queryByTestId('continue-google')).toBeNull();

    const startGoogle = vi.fn(async () => ({ ok: true as const }));
    render(<SignIn tokens={tokens({ googleAvailable: true, startGoogle })} navigate={vi.fn()} />);
    act(() => screen.getByTestId('continue-google').click());
    expect(startGoogle).toHaveBeenCalled();
  });
});
