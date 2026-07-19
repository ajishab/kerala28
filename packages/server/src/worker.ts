import { ENGINE_VERSION } from '@kerala28/engine';
import { getJwks, guestHandle, HANDLE_RE, mintToken, verifySupabaseJwt, verifyToken, type Identity } from './auth';
import { dbConfig, deleteExpiredAnonymous, getProfile, getRating } from './db';
import { rateLimit } from './ratelimit';
import type { Env } from './env';

export { GameTableV2 } from './table-do';
export { Matchmaker } from './matchmaker-do';
import { BOT_THINK_MS } from './table-do';

const TABLE_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Anonymous records expire 6h after last activity (spec §Anonymous users). */
const ANON_TTL_MS = 6 * 60 * 60 * 1000;

function tableCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (const b of bytes) code += TABLE_CODE_CHARS[b % TABLE_CODE_CHARS.length];
  return code;
}

async function identify(req: Request, env: Env): Promise<Identity | null> {
  const bearer = req.headers.get('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : new URL(req.url).searchParams.get('token');
  if (!token) return null;
  const dots = token.split('.').length - 1;
  if (dots === 2) return verifySupabaseJwt(token, await getJwks(env)); // Supabase JWT
  if (dots === 1) return verifyToken(token, env.DEV_AUTH_SECRET); // dev/test token
  return null;
}

/** Forward a WebSocket upgrade to a DO with trusted identity headers
 *  (client-supplied values always overwritten). Only used for GET/upgrade
 *  requests — POSTs whose body the worker may have consumed use
 *  identityHeaders() with a fresh request instead. */
function forwardUpgrade(req: Request, url: string, id: Identity): Request {
  const fwd = new Request(url, req);
  fwd.headers.set('x-player-id', id.playerId);
  fwd.headers.set('x-handle', id.handle);
  fwd.headers.set('x-is-anonymous', id.isAnonymous === false ? '0' : '1');
  return fwd;
}

/** Fresh trusted headers for POST forwards (drops every client header,
 *  so spoofed x-player-id/x-handle can never reach a DO). */
function identityHeaders(id: Identity): Headers {
  const h = new Headers();
  h.set('x-player-id', id.playerId);
  h.set('x-handle', id.handle);
  h.set('x-is-anonymous', id.isAnonymous === false ? '0' : '1');
  return h;
}

function tableStub(env: Env, code: string) {
  return env.GAME_TABLE_V2.get(env.GAME_TABLE_V2.idFromName(code));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') ?? 'local';

    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, engine: ENGINE_VERSION });
    }

    if (req.method === 'POST' && url.pathname === '/api/guest') {
      if (!rateLimit(`guest:${ip}`, 20, 60_000)) return Response.json({ error: 'rate_limited' }, { status: 429 });
      const identity: Identity = {
        playerId: crypto.randomUUID(),
        handle: guestHandle(),
        iat: Date.now(),
        isAnonymous: true,
      };
      const token = await mintToken(identity, env.DEV_AUTH_SECRET);
      return Response.json({ token, playerId: identity.playerId, handle: identity.handle });
    }

    // Second permitted server exception (table-ux-polish plan): the dev-token
    // handle is baked into the signed payload at mint, so a guest rename must
    // re-sign. SAME playerId always; handle validated server-side; dev tokens
    // only (Supabase users rename via auth.updateUser client-side).
    if (req.method === 'POST' && url.pathname === '/api/guest/rename') {
      const bearer = req.headers.get('authorization');
      const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : null;
      if (!token || token.split('.').length - 1 !== 1) {
        return Response.json({ error: 'unauthenticated' }, { status: 401 });
      }
      const id = await verifyToken(token, env.DEV_AUTH_SECRET);
      if (!id) return Response.json({ error: 'unauthenticated' }, { status: 401 });
      if (!rateLimit(`rename:${id.playerId}`, 5, 60_000)) {
        return Response.json({ error: 'rate_limited' }, { status: 429 });
      }
      let handle: unknown;
      try {
        handle = (await req.json<{ handle?: unknown }>()).handle;
      } catch {
        return Response.json({ error: 'bad_body' }, { status: 400 });
      }
      if (typeof handle !== 'string' || !HANDLE_RE.test(handle)) {
        return Response.json({ error: 'bad_handle' }, { status: 400 });
      }
      const identity: Identity = {
        playerId: id.playerId, // never changes
        handle,
        iat: Date.now(),
        isAnonymous: id.isAnonymous !== false,
      };
      const fresh = await mintToken(identity, env.DEV_AUTH_SECRET);
      return Response.json({ token: fresh, playerId: identity.playerId, handle });
    }

    if (url.pathname.startsWith('/api/tables') || url.pathname.startsWith('/api/queue') || url.pathname === '/api/me') {
      const id = await identify(req, env);
      if (!id) return Response.json({ error: 'unauthenticated' }, { status: 401 });

      if (req.method === 'GET' && url.pathname === '/api/me') {
        if (!rateLimit(`act:${id.playerId}`, 30, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        const cfg = dbConfig(env);
        const profile = cfg
          ? await getProfile(cfg, id.playerId).catch(() => ({ records: [], ratings: [] }))
          : { records: [], ratings: [] };
        return Response.json({
          playerId: id.playerId,
          handle: id.handle,
          isAnonymous: id.isAnonymous !== false,
          ...profile,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/tables') {
        if (!rateLimit(`table:${id.playerId}`, 10, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        let body: { format?: unknown; timings?: { botMs?: unknown } };
        try {
          body = await req.json<{ format?: unknown; timings?: { botMs?: unknown } }>();
        } catch {
          return Response.json({ error: 'bad_body' }, { status: 400 });
        }
        const format = body.format;
        if (format !== 1 && format !== 3 && format !== 6) {
          return Response.json({ error: 'bad_format' }, { status: 400 });
        }
        // Bot pacing: default to the production think-delay, but honor a
        // sane explicit override (0..2000 ms). Cosmetic only — bot moves are
        // server-authoritative regardless — and the real-route integration
        // tests rely on botMs: 0 to stay fast.
        const requestedBotMs = body.timings?.botMs;
        const botMs =
          typeof requestedBotMs === 'number' && Number.isInteger(requestedBotMs) && requestedBotMs >= 0 && requestedBotMs <= 2000
            ? requestedBotMs
            : BOT_THINK_MS;
        for (let attempt = 0; attempt < 3; attempt++) {
          const code = tableCode();
          const stub = tableStub(env, code);
          const created = await stub.fetch('https://do/init', {
            method: 'POST',
            body: JSON.stringify({ tableId: code, format, rated: false, timings: { botMs } }),
          });
          if (created.status === 409) continue; // code collision; retry
          if (!created.ok) return Response.json({ error: 'create_failed' }, { status: 500 });
          const joined = await stub.fetch('https://do/join', { method: 'POST', headers: identityHeaders(id) });
          const body = await joined.json<{ seat: number }>();
          return Response.json({ tableId: code, seat: body.seat });
        }
        return Response.json({ error: 'create_failed' }, { status: 500 });
      }

      // Table ids come in exactly two legitimate shapes: human-shareable 6-char
      // private-table codes ([A-Z2-9]{6}, tableCode() above) and full UUIDs
      // assigned by the Matchmaker for ranked tables (matchmaker-do.ts tryMatch:
      // `tableId: crypto.randomUUID()`). The bounded charset below covers both,
      // rejecting garbage early (before any DO fetch round trip) and bounding
      // what can ever reach idFromName; the GameTableV2 DO itself still 404s
      // ("no_such_table") for any well-formed id that was never initialized.
      const tableMatch = url.pathname.match(/^\/api\/tables\/([A-Za-z0-9-]{1,64})\/(join|fill-bots|resign|takeover|ws)$/);
      if (tableMatch) {
        if (!rateLimit(`act:${id.playerId}`, 30, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        const code = tableMatch[1]!;
        const action = tableMatch[2]!;
        const stub = tableStub(env, code);
        if (action === 'ws') {
          if (req.method !== 'GET') return Response.json({ error: 'method' }, { status: 405 });
          return stub.fetch(forwardUpgrade(req, 'https://do/ws', id));
        }
        if (req.method !== 'POST') return Response.json({ error: 'method' }, { status: 405 });
        // Forward the incoming query so ?seat= (takeover) and ?allowLateJoin=1
        // (fill-bots) reach the DO. identityHeaders(id) still drops every client
        // header (no spoofing); url.search is '' for the bodyless legacy calls,
        // so join/resign forward byte-identically.
        return stub.fetch(`https://do/${action}${url.search}`, { method: 'POST', headers: identityHeaders(id) });
      }

      if (req.method === 'GET' && url.pathname === '/api/queue/ws') {
        if (!rateLimit(`queue:${id.playerId}`, 10, 60_000)) {
          return Response.json({ error: 'rate_limited' }, { status: 429 });
        }
        const format = url.searchParams.get('format');
        if (format !== '3' && format !== '6') return Response.json({ error: 'bad_format' }, { status: 400 });
        const cfg = dbConfig(env);
        const rating = cfg
          ? await getRating(cfg, id.playerId, Number(format) as 3 | 6).catch(() => null)
          : null;
        const mm = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));
        return mm.fetch(forwardUpgrade(req, `https://do/queue?format=${format}&rating=${rating?.rating ?? 1500}`, id));
      }
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const cfg = dbConfig(env);
    if (!cfg) return; // staging/dev/CI: DB-less (no service key) → nothing to sweep
    const cutoff = new Date(Date.now() - ANON_TTL_MS).toISOString();
    // Never unhandled-throws: the sweep runs in waitUntil with a terminal
    // catch, so a PostgREST error is logged and the next scheduled run retries.
    ctx.waitUntil(
      deleteExpiredAnonymous(cfg, cutoff)
        .then((n) => console.log(`anon sweep: deleted ${n} expired anonymous record(s) older than ${cutoff}`))
        .catch((err) => console.error('anon sweep failed', err)),
    );
  },
} satisfies ExportedHandler<Env>;
