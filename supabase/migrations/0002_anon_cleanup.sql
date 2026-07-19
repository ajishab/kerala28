-- Kerala28 schema v2 (Phase 1 — anonymous lifecycle).
-- Adds app-tracked last-activity + a security-definer cleanup function that
-- deletes Supabase anonymous auth users idle > 6h and their score rows.
-- Applied via the Supabase SQL Editor / Management API (docs/supabase-setup.md),
-- exactly like 0001. Re-running is safe (add column if not exists,
-- create or replace, idempotent backfill).

-- 1. Last-activity column on public.users.
--    Backfilled from created_at (a genuine lower bound) so the existing anon
--    backlog expires immediately instead of being spared 6h by a now() default.
alter table public.users add column if not exists last_active timestamptz;
update public.users set last_active = created_at where last_active is null;
alter table public.users alter column last_active set default now();
alter table public.users alter column last_active set not null;

-- 2. Bump last_active on every meaningful gameplay write. The rpc's arg
--    signature is UNCHANGED (db.ts + its tests stay green); only the body of
--    the users upsert gains `last_active = now()`. create or replace preserves
--    the existing EXECUTE grants from 0001.
create or replace function record_result(
  p_user uuid, p_handle text, p_anon boolean, p_context text, p_won boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, handle, is_anonymous, last_active)
  values (p_user, p_handle, p_anon, now())
  on conflict (id) do update set
    handle = excluded.handle,
    is_anonymous = excluded.is_anonymous,
    last_active = now();

  insert into public.records (user_id, context, wins, losses)
  values (p_user, p_context, case when p_won then 1 else 0 end, case when p_won then 0 else 1 end)
  on conflict (user_id, context) do update set
    wins = records.wins + case when p_won then 1 else 0 end,
    losses = records.losses + case when p_won then 0 else 1 end;
end $$;

-- 3. Set-based cleanup: delete anon auth users older than p_cutoff + their
--    score rows, in ONE transaction. Owner = postgres (reaches the auth schema),
--    security definer, search_path locked. Returns the count of anon users swept.
create or replace function public.delete_expired_anonymous(p_cutoff timestamptz)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  -- TWO anonymity gates, both of which EXCLUDE permanent users (a permanent
  -- email/Google account always has an auth.users row with is_anonymous=false):
  --  (1) a Supabase anon auth user (auth.users.is_anonymous is true); last
  --      activity = the app column, falling back to the auth row's own
  --      timestamps so "signed in, never played" anons still expire.
  --  (2) an orphan dev-token guest: a public.users row flagged anonymous with NO
  --      auth.users row at all (minted via POST /api/guest — no auth row is ever
  --      created). "no auth row" proves it is not a permanent account.
  select array_agg(id) into v_ids from (
    select a.id
    from auth.users a
    left join public.users u on u.id = a.id
    where a.is_anonymous is true
      and coalesce(u.last_active, a.last_sign_in_at, a.created_at) < p_cutoff
    union
    select u.id
    from public.users u
    where u.is_anonymous is true
      and u.last_active < p_cutoff
      and not exists (select 1 from auth.users a where a.id = u.id)
  ) c;

  if v_ids is null then
    return 0;  -- nothing expired (or a re-run over an already-swept window)
  end if;

  -- games/game_events carry the player id inside games.seats jsonb (no FK),
  -- so purge them by a jsonb membership test. game_events first (keyed on
  -- game_id), then games, then the FK-RESTRICT children, then users, then auth.
  --
  -- SAFETY (shared matches): casual/private/rated games can seat a mix of anon +
  -- PERMANENT humans (table-do.ts gameRow emits a real uuid playerId for every
  -- non-bot seat). A game is purged ONLY when it has NO surviving human seat —
  -- i.e. every non-bot, non-null playerId is in v_ids. The `not exists (... a
  -- non-bot playerId NOT in v_ids)` guard leaves games shared with a permanent
  -- player (and thus that player's replay/game_events history) intact, honouring
  -- the never-delete-permanent-data law. Bots (isBot=true / null playerId) never
  -- count as survivors.
  -- Membership is compared cast-FREE (text playerId vs v_ids::text[]) so a
  -- future malformed/non-uuid seat entry can never raise and wedge the whole
  -- sweep. uuid::text is canonical lowercase, matching the stored playerId
  -- (crypto.randomUUID / Supabase sub). v_ids is non-null here (guarded above).
  delete from public.game_events e
  using public.games g
  where e.game_id = g.id
    and exists (
      select 1 from jsonb_array_elements(g.seats) s
      where s->>'playerId' = any(v_ids::text[])
    )
    and not exists (
      select 1 from jsonb_array_elements(g.seats) s
      where coalesce((s->>'isBot')::boolean, false) = false
        and s->>'playerId' is not null
        and s->>'playerId' <> all(v_ids::text[])
    );

  delete from public.games g
  where exists (
      select 1 from jsonb_array_elements(g.seats) s
      where s->>'playerId' = any(v_ids::text[])
    )
    and not exists (
      select 1 from jsonb_array_elements(g.seats) s
      where coalesce((s->>'isBot')::boolean, false) = false
        and s->>'playerId' is not null
        and s->>'playerId' <> all(v_ids::text[])
    );

  delete from public.ratings where user_id = any(v_ids);
  delete from public.records where user_id = any(v_ids);
  delete from public.users   where id      = any(v_ids);
  delete from auth.users     where id      = any(v_ids);

  return coalesce(array_length(v_ids, 1), 0);
end $$;

-- 4. Lockdown (mirror 0001:98-108). Postgres auto-grants EXECUTE to PUBLIC and
--    privilege checks OR across grants, so PUBLIC/anon/authenticated MUST be
--    revoked or PostgREST would expose the sweep to any client; then grant to
--    service_role (the Worker's key) only.
revoke execute on function public.delete_expired_anonymous(timestamptz) from public, anon, authenticated;
grant  execute on function public.delete_expired_anonymous(timestamptz) to service_role;
