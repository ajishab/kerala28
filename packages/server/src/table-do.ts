import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

export class GameTable extends DurableObject<Env> {
  override async fetch(_req: Request): Promise<Response> {
    return Response.json({ error: 'not_implemented' }, { status: 501 });
  }
}
