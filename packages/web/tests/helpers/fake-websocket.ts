import type { WebSocketLike } from '../../src/socket';

/** Scriptable WebSocket double. Client-initiated close() fires onclose
 *  synchronously (the real browser does it async — socket.ts tolerates both
 *  because deliberate closes are flagged before calling close()). */
export class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  static reset(): void {
    FakeWebSocket.instances = [];
  }
  static latest(): FakeWebSocket {
    const last = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    if (!last) throw new Error('no FakeWebSocket constructed yet');
    return last;
  }

  readonly url: string;
  readonly sent: string[] = [];
  closedByClient: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedByClient = { code, reason };
    this.onclose?.({ code: code ?? 1000, reason: reason ?? '' });
  }

  // ---- server-side script controls ----
  serverOpen(): void {
    this.onopen?.();
  }
  serverMessage(data: string): void {
    this.onmessage?.({ data });
  }
  serverClose(code: number, reason = ''): void {
    this.onclose?.({ code, reason });
  }
}
