import { SELF } from 'cloudflare:test';
import type { ClientMsg, ServerMsg } from '../src/protocol';

export class WsClient {
  private queue: ServerMsg[] = [];
  private waiters: ((m: ServerMsg) => void)[] = [];
  private listeners: ((m: ServerMsg) => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data as string) as ServerMsg;
      for (const fn of this.listeners) fn(msg);
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
  }

  /** Connect through the Worker (public API path). */
  static async connect(path: string): Promise<WsClient> {
    const res = await SELF.fetch(`https://example.com${path}`, { headers: { Upgrade: 'websocket' } });
    if (res.status !== 101) throw new Error(`upgrade failed: ${res.status} ${await res.text()}`);
    if (!res.webSocket) throw new Error('no webSocket on 101 response');
    return new WsClient(res.webSocket);
  }

  /** Connect straight to a GameTable DO stub with trusted identity headers. */
  static async doSocket(stub: DurableObjectStub, playerId: string): Promise<WsClient> {
    const res = await stub.fetch('https://do/ws', {
      headers: { Upgrade: 'websocket', 'x-player-id': playerId },
    });
    if (res.status !== 101) throw new Error(`upgrade failed: ${res.status} ${await res.text()}`);
    if (!res.webSocket) throw new Error('no webSocket on 101 response');
    return new WsClient(res.webSocket);
  }

  next(): Promise<ServerMsg> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for server message')), 5000);
      this.waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  }

  async nextOfType<T extends ServerMsg['type']>(type: T): Promise<Extract<ServerMsg, { type: T }>> {
    for (let i = 0; i < 500; i++) {
      const msg = await this.next();
      if (msg.type === type) return msg as Extract<ServerMsg, { type: T }>;
    }
    throw new Error(`no ${type} message within 500 messages`);
  }

  on(fn: (m: ServerMsg) => void): void {
    this.listeners.push(fn);
  }

  /** Synchronously discard any messages already queued (no waiting for more).
   *  Used to clear incidental setup broadcasts (e.g. peer-connect presence
   *  messages fired while other test sockets are still being established)
   *  before asserting on messages produced by a specific action under test. */
  drainQueued(): ServerMsg[] {
    const drained = this.queue;
    this.queue = [];
    return drained;
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    try {
      this.ws.close(1000, 'test done');
    } catch {
      // already closed
    }
  }
}

export async function guest(): Promise<{ token: string; playerId: string; handle: string }> {
  const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
  if (res.status !== 200) throw new Error(`guest failed: ${res.status}`);
  return res.json();
}
