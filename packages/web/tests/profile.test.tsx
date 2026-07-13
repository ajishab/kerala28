import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Api, MeProfile } from '../src/api';
import type { TokenProvider } from '../src/auth';
import { Profile } from '../src/screens/Profile';

function tokensWith(upgradeAvailable: boolean): TokenProvider {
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
});
