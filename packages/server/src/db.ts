import type { Rating } from './glicko';

/** Minimal PostgREST client. Zero dependencies: Supabase is just HTTP.
 *  Every function throws on non-2xx; callers own the fire-and-forget policy. */

export interface DbConfig {
  url: string;
  serviceKey: string;
}

export function dbConfig(env: { SUPABASE_URL?: string; SUPABASE_SERVICE_KEY?: string }): DbConfig | null {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return null;
  return { url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY };
}

/** Ids interpolated into PostgREST filter strings must be plain uuid-like
 *  tokens — PostgREST gives , . ( ) * special meaning in filters. Callers
 *  pass verified-identity playerIds or server-generated uuids; this guard
 *  enforces that assumption instead of merely assuming it. */
function safeId(id: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new Error('unsafe id for postgrest filter');
  return id;
}

async function rest(cfg: DbConfig, method: string, path: string, body?: unknown, prefer = 'return=minimal'): Promise<Response> {
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: cfg.serviceKey,
      authorization: `Bearer ${cfg.serviceKey}`,
      'content-type': 'application/json',
      prefer,
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`postgrest ${path} -> ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res;
}

async function restJson<T>(cfg: DbConfig, path: string): Promise<T> {
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    headers: { apikey: cfg.serviceKey, authorization: `Bearer ${cfg.serviceKey}` },
  });
  if (!res.ok) {
    throw new Error(`postgrest ${path} -> ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json<T>();
}

export interface GameRow {
  id: string;
  tableId: string;
  format: 1 | 3 | 6;
  rated: boolean;
  seats: { seat: number; playerId: string | null; handle: string; isBot: boolean }[];
}

/** A fast bot match can finish before this insert's round-trip lands, so the
 *  finish-upsert may beat it to the row — on_conflict + ignore-duplicates makes
 *  a late arrival a no-op instead of clobbering the already-finished row. */
export async function insertGame(cfg: DbConfig, g: GameRow): Promise<void> {
  await rest(
    cfg,
    'POST',
    'games?on_conflict=id',
    {
      id: g.id,
      table_id: g.tableId,
      format: g.format,
      rated: g.rated,
      seats: g.seats,
    },
    'return=minimal,resolution=ignore-duplicates',
  );
}

/** Ships the full row (not a partial PATCH) so it can land BEFORE insertGame:
 *  on_conflict + merge-duplicates inserts the finished row outright if absent,
 *  or updates it in place if insertGame already landed — either order converges. */
export async function finishGame(cfg: DbConfig, g: GameRow, winnerTeam: 0 | 1): Promise<void> {
  await rest(
    cfg,
    'POST',
    'games?on_conflict=id',
    {
      id: g.id,
      table_id: g.tableId,
      format: g.format,
      rated: g.rated,
      seats: g.seats,
      winner_team: winnerTeam,
      ended_at: new Date().toISOString(),
    },
    'return=minimal,resolution=merge-duplicates',
  );
}

export async function insertGameEvents(
  cfg: DbConfig,
  gameId: string,
  rows: { seq: number; events: unknown }[],
): Promise<void> {
  if (rows.length === 0) return;
  // Idempotent: a retried batch (response lost after a server-side commit)
  // must not 409 on the (game_id, seq) PK and wedge the flush cursor forever.
  await rest(
    cfg,
    'POST',
    'game_events?on_conflict=game_id,seq',
    rows.map((r) => ({ game_id: gameId, seq: r.seq, events: r.events })),
    'return=minimal,resolution=ignore-duplicates',
  );
}

export async function recordResult(
  cfg: DbConfig,
  r: { userId: string; handle: string; isAnonymous: boolean; context: 'ranked' | 'casual' | 'private' | 'bot'; won: boolean },
): Promise<void> {
  await rest(cfg, 'POST', 'rpc/record_result', {
    p_user: r.userId,
    p_handle: r.handle,
    p_anon: r.isAnonymous,
    p_context: r.context,
    p_won: r.won,
  });
}

/** Sweep Supabase anonymous auth users whose last activity is older than
 *  cutoffIso, plus their score rows (records/ratings/games/game_events), in one
 *  server-side transaction (the delete_expired_anonymous security-definer rpc).
 *  Idempotent + re-runnable; NEVER touches non-anonymous users (the
 *  `is_anonymous is true` predicate lives in the SQL). Returns the number of
 *  anonymous users deleted (0 if none / body empty). */
export async function deleteExpiredAnonymous(cfg: DbConfig, cutoffIso: string): Promise<number> {
  const res = await rest(cfg, 'POST', 'rpc/delete_expired_anonymous', { p_cutoff: cutoffIso }, 'return=representation');
  const n = Number((await res.text()).trim());
  return Number.isFinite(n) ? n : 0;
}

export async function getRating(cfg: DbConfig, userId: string, format: 3 | 6): Promise<Rating | null> {
  const rows = await restJson<{ rating: number; rd: number; vol: number }[]>(
    cfg,
    `ratings?user_id=eq.${safeId(userId)}&format=eq.${format}&select=rating,rd,vol`,
  );
  const row = rows[0];
  return row ? { rating: row.rating, rd: row.rd, vol: row.vol } : null;
}

export async function applyRatingUpdate(cfg: DbConfig, userId: string, format: 3 | 6, r: Rating): Promise<void> {
  await rest(cfg, 'POST', 'rpc/apply_rating_update', {
    p_user: userId,
    p_format: format,
    p_rating: r.rating,
    p_rd: r.rd,
    p_vol: r.vol,
    p_games_inc: 1,
  });
}

export async function getProfile(
  cfg: DbConfig,
  userId: string,
): Promise<{
  records: { context: string; wins: number; losses: number }[];
  ratings: { format: number; rating: number; rd: number }[];
}> {
  const [records, ratings] = await Promise.all([
    restJson<{ context: string; wins: number; losses: number }[]>(
      cfg,
      `records?user_id=eq.${safeId(userId)}&select=context,wins,losses`,
    ),
    restJson<{ format: number; rating: number; rd: number }[]>(
      cfg,
      `ratings?user_id=eq.${safeId(userId)}&select=format,rating,rd`,
    ),
  ]);
  return { records, ratings };
}
