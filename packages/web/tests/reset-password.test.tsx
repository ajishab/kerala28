import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { TokenProvider } from '../src/auth';
import { ResetPassword } from '../src/screens/ResetPassword';

// ResetPassword only touches tokens.setNewPassword — a focused partial is enough.
const stubTokens = (setNewPassword: TokenProvider['setNewPassword']): TokenProvider =>
  ({ setNewPassword } as unknown as TokenProvider);

const typePw = (value: string): void => {
  const input = screen.getByTestId('reset-password-input') as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('ResetPassword', () => {
  it('submit is disabled until the password is at least 8 characters', () => {
    render(<ResetPassword tokens={stubTokens(vi.fn())} navigate={vi.fn()} />);
    expect((screen.getByTestId('reset-password-submit') as HTMLButtonElement).disabled).toBe(true);
    typePw('short');
    expect((screen.getByTestId('reset-password-submit') as HTMLButtonElement).disabled).toBe(true);
    typePw('longenough');
    expect((screen.getByTestId('reset-password-submit') as HTMLButtonElement).disabled).toBe(false);
  });

  it('sets the new password then navigates home (the recovery session becomes a full sign-in)', async () => {
    const setNewPassword = vi.fn(async () => ({ ok: true as const }));
    const navigate = vi.fn();
    render(<ResetPassword tokens={stubTokens(setNewPassword)} navigate={navigate} />);
    typePw('newpass12');
    act(() => screen.getByTestId('reset-password-submit').click());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'home' }));
    expect(setNewPassword).toHaveBeenCalledWith('newpass12');
  });

  it('shows an error and stays put when setting the password fails', async () => {
    const setNewPassword = vi.fn(async () => ({ ok: false as const, message: 'Pick a stronger password — at least 8 characters.' }));
    const navigate = vi.fn();
    render(<ResetPassword tokens={stubTokens(setNewPassword)} navigate={navigate} />);
    typePw('newpass12');
    act(() => screen.getByTestId('reset-password-submit').click());
    expect((await screen.findByRole('alert')).textContent).toContain('stronger password');
    expect(navigate).not.toHaveBeenCalled();
  });
});
