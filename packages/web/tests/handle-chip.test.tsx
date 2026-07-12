import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import { createTokenProvider, GUEST_KEY, type StorageLike, type SupabaseLike, type TokenProvider } from '../src/auth';
import { HandleChip } from '../src/components/HandleChip';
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

const guestCfg = { apiBase: 'https://api.test', supabaseUrl: null, supabaseKey: null };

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
      },
    };
    const tokens = createTokenProvider(
      { apiBase: '', supabaseUrl: 'https://s.test', supabaseKey: 'k' },
      { loadSupabase: async () => supa },
    );
    const r = await tokens.rename('Ajish');
    expect(r.ok).toBe(true);
    expect(calls).toEqual(['update:{"handle":"Ajish"}', 'refresh']); // order matters
  });
});

// ---- HandleChip component ----

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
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
  };
}

describe('HandleChip', () => {
  it('shows the anonymous handle, renames via tokens.rename, states the next-table honesty', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<HandleChip api={stubApi()} tokens={stubTokens(rename)} />);
    const edit = await screen.findByTestId('handle-edit');
    expect(edit.textContent).toContain('Guest-AB12');
    act(() => edit.click());
    const input = screen.getByLabelText('Your name') as HTMLInputElement;
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByTestId('handle-save').click());
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
    expect((await screen.findByRole('status')).textContent).toContain('applies from the next table you join');
    expect(screen.getByTestId('handle-edit').textContent).toContain('Ajish');
  });

  it('rejects locally-invalid handles before calling the server (HANDLE_RE mirror)', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<HandleChip api={stubApi()} tokens={stubTokens(rename)} />);
    const edit = await screen.findByTestId('handle-edit');
    act(() => edit.click());
    const input = screen.getByLabelText('Your name') as HTMLInputElement;
    act(() => {
      input.value = 'x';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByTestId('handle-save').click());
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('2');
  });

  it('renders nothing for named (non-anonymous) accounts', async () => {
    const api = stubApi({
      getMe: vi.fn(async () => ({
        ok: true as const,
        value: { playerId: 'p1', handle: 'Ajish', isAnonymous: false, records: [], ratings: [] },
      })),
    });
    const { container } = render(<HandleChip api={api} tokens={stubTokens()} />);
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(container.querySelector('.handle-chip')).toBeNull();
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
