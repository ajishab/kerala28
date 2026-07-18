import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import { createTokenProvider, GUEST_KEY, type StorageLike, type SupabaseLike, type TokenProvider } from '../src/auth';
import { NameBox } from '../src/components/NameBox';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';

beforeEach(() => localStorage.clear());

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const guestCfg = { apiBase: 'https://api.test', supabaseUrl: null, supabaseKey: null, oauthGoogle: false };

describe('TokenProvider.rename — guest path (dev token re-signed by the server)', () => {
  it('POSTs the bearer token + handle, stores the fresh record, keeps playerId', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, JSON.stringify({ token: 'old.tok', playerId: 'p1', handle: 'Guest-AB12' }));
    const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.test/api/guest/rename');
      expect((init!.headers as Record<string, string>).authorization).toBe('Bearer old.tok');
      expect(JSON.parse(init!.body as string)).toEqual({ handle: 'Ajish' });
      return new Response(JSON.stringify({ token: 'new.tok', playerId: 'p1', handle: 'Ajish' }));
    }) as unknown as typeof fetch;
    const tokens = createTokenProvider(guestCfg, { fetchFn, storage });
    const r = await tokens.rename('Ajish');
    expect(r.ok).toBe(true);
    expect(JSON.parse(storage.getItem(GUEST_KEY)!)).toEqual({ token: 'new.tok', playerId: 'p1', handle: 'Ajish' });
  });

  it('surfaces server rejection without touching the stored record', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, JSON.stringify({ token: 'old.tok', playerId: 'p1', handle: 'Guest-AB12' }));
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'bad_handle' }), { status: 400 }),
    ) as unknown as typeof fetch;
    const tokens = createTokenProvider(guestCfg, { fetchFn, storage });
    const r = await tokens.rename('bad<handle>');
    expect(r.ok).toBe(false);
    expect(JSON.parse(storage.getItem(GUEST_KEY)!).handle).toBe('Guest-AB12');
  });
});

describe('TokenProvider.rename — supabase path (claim write + forced refresh)', () => {
  it('updateUser writes user_metadata.handle THEN refreshSession forces a fresh JWT', async () => {
    const calls: string[] = [];
    const supa: SupabaseLike = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: 't', user: { user_metadata: { handle: 'Old' } } } },
        }),
        signInAnonymously: async () => ({ data: { session: { access_token: 't' } }, error: null }),
        refreshSession: async () => {
          calls.push('refresh');
          return { data: { session: { access_token: 't2' } }, error: null };
        },
        updateUser: async (attrs) => {
          calls.push(`update:${JSON.stringify(attrs.data)}`);
          return { error: null };
        },
        signInWithPassword: async () => ({ data: { session: null }, error: { message: 'not used' } }),
        resetPasswordForEmail: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        signOut: async () => ({ error: null }),
        linkIdentity: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
        signInWithOAuth: async () => ({ data: { provider: 'google', url: 'https://accounts.google.test/o' }, error: null }),
      },
    };
    const tokens = createTokenProvider(
      { apiBase: '', supabaseUrl: 'https://s.test', supabaseKey: 'k', oauthGoogle: false },
      { loadSupabase: async () => supa },
    );
    const r = await tokens.rename('Ajish');
    expect(r.ok).toBe(true);
    expect(calls).toEqual(['update:{"handle":"Ajish"}', 'refresh']); // order matters
  });
});

// ---- NameBox component ----

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { kind: 'seated' as const, tableId: 'ZZTOP1', seat: 0 as const } })),
    takeover: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    resignTable: vi.fn(async () => ({ ok: false as const, error: 'unknown' as const })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p1', handle: 'Guest-AB12', isAnonymous: true, records: [], ratings: [] },
    })),
    ...over,
  };
}

function stubTokens(rename = vi.fn(async () => ({ ok: true as const }))): TokenProvider & { rename: typeof rename } {
  return {
    kind: 'guest',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'Guest-AB12',
    rename,
    upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
    signIn: { available: false, withEmail: vi.fn(async () => ({ ok: false })), resetPassword: async () => ({ ok: false }) },
    continueWithGoogle: {
      available: false,
      start: async () => ({ ok: false }),
      signInWithGoogle: async () => ({ ok: false }),
    },
    onGoogleReturn: () => () => undefined,
    onPasswordRecovery: () => () => undefined,
    setNewPassword: async () => ({ ok: false }),
    signOut: vi.fn(async () => undefined),
  };
}

describe('NameBox', () => {
  it('prefills the anonymous handle in a labeled input and renames on blur, stating the next-table honesty', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(input.value).toBe('Guest-AB12');
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
    expect((await screen.findByRole('status')).textContent).toContain('applies from the next table you join');
  });

  it('Enter saves without leaving the field', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
  });

  it('rejects locally-invalid handles before calling the server (HANDLE_RE mirror)', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      input.value = 'x';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      fireEvent.blur(input);
    });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('2');
  });

  it('an unchanged value on blur is a no-op — no round trip, no notice churn', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<NameBox api={stubApi()} tokens={stubTokens(rename)} />);
    const input = (await screen.findByLabelText('Name')) as HTMLInputElement;
    act(() => {
      fireEvent.blur(input);
    });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders nothing for named (non-anonymous) accounts', async () => {
    const api = stubApi({
      getMe: vi.fn(async () => ({
        ok: true as const,
        value: { playerId: 'p1', handle: 'Ajish', isAnonymous: false, records: [], ratings: [] },
      })),
    });
    const { container } = render(<NameBox api={api} tokens={stubTokens()} />);
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(container.querySelector('.name-box')).toBeNull();
  });
});

describe('NameBox — guest sign-in block (R4)', () => {
  const signinTokens = (rename = vi.fn(async () => ({ ok: true as const }))) => ({
    ...stubTokens(rename),
    kind: 'supabase' as const,
    signIn: { available: true, withEmail: vi.fn(async () => ({ ok: false })), resetPassword: vi.fn(async () => ({ ok: true })) },
    continueWithGoogle: {
      available: true,
      start: vi.fn(async () => ({ ok: true as const })),
      signInWithGoogle: vi.fn(async () => ({ ok: true as const })),
    },
  });

  it('for an anonymous guest on a sign-in-capable build, renders sign-in link -> guest caption -> Name, in order', async () => {
    const onSignIn = vi.fn();
    render(<NameBox api={stubApi()} tokens={signinTokens()} onSignIn={onSignIn} />);
    await screen.findByTestId('name-box');
    const link = screen.getByTestId('signin-link');
    const caption = screen.getByTestId('guest-caption');
    const input = screen.getByLabelText('Name');
    // DOM order: link before caption before the Name input
    expect(link.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(caption.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => screen.getByTestId('signin-link').click());
    expect(onSignIn).toHaveBeenCalled();
  });

  it('omits the sign-in link + caption at the join gate (no onSignIn) even on a sign-in-capable build', async () => {
    render(<NameBox api={stubApi()} tokens={signinTokens()} />);
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();
  });

  it('omits the guest caption on a guest-only build (signIn unavailable) even with onSignIn', async () => {
    render(<NameBox api={stubApi()} tokens={stubTokens()} onSignIn={vi.fn()} />);
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('signin-link')).toBeNull();
    expect(screen.queryByTestId('guest-caption')).toBeNull();
  });

  it('renders Continue with Google in the Home identity block; a tap calls start', async () => {
    const tokens = signinTokens();
    render(<NameBox api={stubApi()} tokens={tokens} onSignIn={vi.fn()} />);
    await screen.findByTestId('name-box');
    const btn = screen.getByTestId('continue-google');
    act(() => btn.click());
    await waitFor(() => expect(tokens.continueWithGoogle.start).toHaveBeenCalled());
  });

  it('omits Continue with Google at the join gate (no onSignIn) and on the guest-only build', async () => {
    render(<NameBox api={stubApi()} tokens={signinTokens()} />); // no onSignIn → join gate
    await screen.findByTestId('name-box');
    expect(screen.queryByTestId('continue-google')).toBeNull();

    render(<NameBox api={stubApi()} tokens={stubTokens()} onSignIn={vi.fn()} />); // guest-only build
    await screen.findAllByTestId('name-box');
    expect(screen.queryByTestId('continue-google')).toBeNull();
  });
});

// ---- Table join gate (invite links: rename BEFORE the seat snapshot) ----

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

describe('Table join gate', () => {
  it('deep-link arrival: no join, no socket, until the explicit Join tap', async () => {
    const api = stubApi();
    const sock = fakeSock();
    render(
      <Table
        code="ZZTOP1"
        api={api}
        tokens={stubTokens()}
        createSocket={() => sock}
        navigate={vi.fn()}
        isOnline={() => true}
      />,
    );
    expect(await screen.findByTestId('join-gate')).toBeTruthy();
    expect(api.joinTable).not.toHaveBeenCalled();
    expect(sock.connect).not.toHaveBeenCalled();
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => expect(api.joinTable).toHaveBeenCalledWith('ZZTOP1'));
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'ZZTOP1', seat: 0 });
  });

  it('a resumed session skips the gate entirely', async () => {
    const api = stubApi();
    const sock = fakeSock();
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ZZTOP1', seat: 0 }));
    render(
      <Table
        code="ZZTOP1"
        api={api}
        tokens={stubTokens()}
        createSocket={() => sock}
        navigate={vi.fn()}
        isOnline={() => true}
      />,
    );
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(screen.queryByTestId('join-gate')).toBeNull();
    expect(api.joinTable).not.toHaveBeenCalled();
  });
});
