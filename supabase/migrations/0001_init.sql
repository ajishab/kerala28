-- Kerala28 schema v1 (Plan 3). Idempotent-ish: guarded creates where cheap.
-- Applied via the Supabase SQL editor (docs/supabase-setup.md) or `supabase db push`.

create table if not exists users (
  id uuid primary key,
  handle text not null,
  is_anonymous boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists ratings (
  user_id uuid not null references users(id),
  format smallint not null check (format in (3, 6)),
  rating real not null default 1500,
  rd real not null default 350,
  vol real not null default 0.06,
  games integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, format)
);

create table if not exists records (
  user_id uuid not null references users(id),
  context text not null check (context in ('ranked', 'casual', 'private', 'bot')),
  wins integer not null default 0,
  losses integer not null default 0,
  primary key (user_id, context)
);

create table if not exists games (
  id uuid primary key,
  table_id text not null,
  format smallint not null check (format in (1, 3, 6)),
  rated boolean not null,
  seats jsonb not null,           -- [{seat, playerId|null, handle, isBot}]
  winner_team smallint check (winner_team is null or winner_team in (0, 1)),  -- null until finished; 0|1
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

-- Deliberately NO foreign key to games: event batches are flushed fire-and-forget
-- from the game DO and may race the games insert; the log must never be rejected
-- on ordering grounds. game_id is trustworthy (server-generated uuid).
create table if not exists game_events (
  game_id uuid not null,
  seq integer not null,
  events jsonb not null,
  primary key (game_id, seq)
);

-- Upsert user + increment win/loss counters in one call (PostgREST rpc).
create or replace function record_result(
  p_user uuid, p_handle text, p_anon boolean, p_context text, p_won boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, handle, is_anonymous)
  values (p_user, p_handle, p_anon)
  on conflict (id) do update set handle = excluded.handle, is_anonymous = excluded.is_anonymous;

  insert into public.records (user_id, context, wins, losses)
  values (p_user, p_context, case when p_won then 1 else 0 end, case when p_won then 0 else 1 end)
  on conflict (user_id, context) do update set
    wins = records.wins + case when p_won then 1 else 0 end,
    losses = records.losses + case when p_won then 0 else 1 end;
end $$;

-- Upsert a player's rating for a format (PostgREST rpc).
create or replace function apply_rating_update(
  p_user uuid, p_format smallint, p_rating real, p_rd real, p_vol real, p_games_inc integer
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, handle, is_anonymous)
  values (p_user, 'unknown', true)
  on conflict (id) do nothing;

  insert into public.ratings (user_id, format, rating, rd, vol, games)
  values (p_user, p_format, p_rating, p_rd, p_vol, p_games_inc)
  on conflict (user_id, format) do update set
    rating = excluded.rating,
    rd = excluded.rd,
    vol = excluded.vol,
    games = ratings.games + p_games_inc,
    updated_at = now();
end $$;

-- RLS on everything; NO public policies. The Worker uses the service_role key
-- (bypasses RLS); anon/authenticated clients can read nothing until Plan 4/5
-- deliberately adds read policies for profiles/leaderboards.
alter table users enable row level security;
alter table ratings enable row level security;
alter table records enable row level security;
alter table games enable row level security;
alter table game_events enable row level security;

-- Locked down by default; rpc functions are security definer and therefore
-- still work for the service key. Postgres auto-grants EXECUTE to PUBLIC on
-- new functions and privilege checks OR across grants, so PUBLIC must be
-- revoked too — otherwise anon/authenticated could still call the write rpcs
-- via PostgREST despite the role-specific revokes.
revoke execute on function record_result(uuid, text, boolean, text, boolean) from public, anon, authenticated;
revoke execute on function apply_rating_update(uuid, smallint, real, real, real, integer) from public, anon, authenticated;

-- Explicit grants for the Worker's role (removes reliance on Supabase's
-- default bootstrap grants).
grant execute on function record_result(uuid, text, boolean, text, boolean) to service_role;
grant execute on function apply_rating_update(uuid, smallint, real, real, real, integer) to service_role;
