import { ENGINE_VERSION } from '@kerala28/engine';
import type { Env } from './env';

export { GameTable } from './table-do';
export { Matchmaker } from './matchmaker-do';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, engine: ENGINE_VERSION });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
