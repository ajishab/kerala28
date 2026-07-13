import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { GameSocket } from '../src/socket';
import { initialQueueState, reduceQueue } from '../src/queueStore';
import { Queue } from '../src/screens/Queue';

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

describe('reduceQueue (pure)', () => {
  it('open → waiting; matched msg → matched (terminal, nothing regresses it)', () => {
    let s = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 100 });
    expect(s).toEqual({ kind: 'waiting', since: 100 });
    s = reduceQueue(s, { kind: 'msg', msg: { type: 'matched', v: 1, tableId: 'uuid-t', seat: 2 } });
    expect(s).toEqual({ kind: 'matched', tableId: 'uuid-t', seat: 2 });
    // the server closes 1000 "matched" right after — must not regress
    s = reduceQueue(s, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'matched' }, at: 200 });
    expect(s.kind).toBe('matched');
  });

  it('4001 requeued → failed(requeued); replaced-style close → failed(closed); deliberate close ignored', () => {
    const waiting = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 0 });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'requeued' }, at: 1 }))
      .toEqual({ kind: 'failed', reason: 'requeued' });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'replaced' }, at: 1 }))
      .toEqual({ kind: 'failed', reason: 'closed' });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'terminal', epoch: 1, reason: 'closed' }, at: 1 }))
      .toBe(waiting); // our own unmount teardown
  });

  it('reconnecting keeps waiting (GameSocket auto-requeues; the anchor resets server-side)', () => {
    const waiting = reduceQueue(initialQueueState, { kind: 'status', status: { kind: 'open', epoch: 1 }, at: 0 });
    expect(reduceQueue(waiting, { kind: 'status', status: { kind: 'reconnecting', epoch: 1, attempt: 1 }, at: 1 }))
      .toBe(waiting);
  });
});

describe('Queue screen', () => {
  it('connects on mount, saves session + navigates on matched', async () => {
    const sock = fakeSock();
    const navigate = vi.fn();
    const saveSession = vi.fn();
    render(
      <Queue format={3} createSocket={() => sock} navigate={navigate} saveSession={saveSession} now={() => 42} />,
    );
    expect(sock.connect).toHaveBeenCalledTimes(1);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!({ type: 'matched', v: 1, tableId: 'uuid-t', seat: 2 }, 1);
    });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'table', code: 'uuid-t' }));
    expect(saveSession).toHaveBeenCalledWith({ tableId: 'uuid-t', seat: 2 });
  });

  it('requeued elsewhere → copy + Requeue button opens a fresh socket', async () => {
    const socks = [fakeSock(), fakeSock()];
    let i = 0;
    const createSocket = (): GameSocket => socks[i++]!;
    render(<Queue format={6} createSocket={createSocket} navigate={vi.fn()} saveSession={vi.fn()} />);
    act(() => {
      socks[0]!.onStatus!({ kind: 'terminal', epoch: 1, reason: 'requeued' });
    });
    const btn = await screen.findByTestId('requeue');
    expect(screen.getByText(/somewhere else/i)).toBeTruthy();
    act(() => {
      btn.click();
    });
    await waitFor(() => expect(socks[1]!.connect).toHaveBeenCalled());
  });

  it('unmount closes the socket', () => {
    const sock = fakeSock();
    const { unmount } = render(
      <Queue format={3} createSocket={() => sock} navigate={vi.fn()} saveSession={vi.fn()} />,
    );
    unmount();
    expect(sock.close).toHaveBeenCalled();
  });

  it('Cancel exits the queue: navigates home, and unmount closes the socket (the implicit queue leave)', () => {
    const sock = fakeSock();
    const navigate = vi.fn();
    const { unmount } = render(
      <Queue format={3} createSocket={() => sock} navigate={navigate} saveSession={vi.fn()} />,
    );
    act(() => screen.getByRole('button', { name: 'Cancel' }).click());
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
    unmount();
    expect(sock.close).toHaveBeenCalled();
  });
});
