-- PL Predictor: shared leaderboard database
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run again (it only creates things that don't exist yet / replaces functions).

create extension if not exists pgcrypto with schema extensions;

-- Players: a display name + a hashed PIN.
create table if not exists public.players (
  id         bigint generated always as identity primary key,
  name       text not null,
  pin_hash   text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists players_name_key on public.players (lower(name));

-- Kick-off times, kept up to date by the GitHub Action. Used to lock picks.
create table if not exists public.matches (
  id      bigint primary key,
  kickoff timestamptz not null
);

-- One row per player per match.
create table if not exists public.picks (
  player_id  bigint not null references public.players(id) on delete cascade,
  match_id   bigint not null references public.matches(id),
  winner     text check (winner in ('HOME_TEAM','AWAY_TEAM','DRAW')),
  home       smallint check (home between 0 and 20),
  away       smallint check (away between 0 and 20),
  halftime   text check (halftime in ('HOME_TEAM','AWAY_TEAM','DRAW')),
  scorer     text check (char_length(scorer) <= 20),
  updated_at timestamptz not null default now(),
  primary key (player_id, match_id)
);

-- Nobody can touch the tables directly from the website. The site only talks
-- to the functions below; the GitHub Action uses the service key.
alter table public.players enable row level security;
alter table public.matches enable row level security;
alter table public.picks   enable row level security;
revoke all on public.players, public.matches, public.picks from anon, authenticated;

-- Returns the player's id if name + PIN are right, otherwise raises an error.
create or replace function public._check_player(p_name text, p_pin text)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint; v_hash text;
begin
  select id, pin_hash into v_id, v_hash from players where lower(name) = lower(trim(p_name));
  if v_id is null or v_hash <> crypt(p_pin, v_hash) then
    raise exception 'Wrong name or PIN' using errcode = '28000';
  end if;
  return v_id;
end $$;

-- Join (new name) or log in (existing name). Returns the player's display name.
create or replace function public.join_or_login(p_name text, p_pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := trim(p_name);
begin
  if char_length(v_name) not between 2 and 20 then
    raise exception 'Name must be 2-20 characters' using errcode = '22000';
  end if;
  if char_length(coalesce(p_pin, '')) < 4 then
    raise exception 'PIN must be at least 4 characters' using errcode = '22000';
  end if;
  if not exists (select 1 from players where lower(name) = lower(v_name)) then
    insert into players (name, pin_hash) values (v_name, crypt(p_pin, gen_salt('bf')));
    return v_name;
  end if;
  perform _check_player(v_name, p_pin);
  return (select name from players where lower(name) = lower(v_name));
end $$;

-- Save (or change) a pick. Refused once the match has kicked off.
create or replace function public.save_pick(
  p_name text, p_pin text, p_match_id bigint,
  p_winner text, p_home int, p_away int, p_halftime text, p_scorer text
) returns timestamptz language plpgsql security definer set search_path = public, extensions as $$
declare v_player bigint := _check_player(p_name, p_pin); v_kickoff timestamptz;
begin
  select kickoff into v_kickoff from matches where id = p_match_id;
  if v_kickoff is null then raise exception 'Unknown match' using errcode = '22000'; end if;
  if now() >= v_kickoff then raise exception 'Picks are locked - this match has kicked off' using errcode = '22000'; end if;

  insert into picks (player_id, match_id, winner, home, away, halftime, scorer, updated_at)
  values (v_player, p_match_id, p_winner, p_home, p_away, p_halftime, p_scorer, now())
  on conflict (player_id, match_id) do update set
    winner = excluded.winner, home = excluded.home, away = excluded.away,
    halftime = excluded.halftime, scorer = excluded.scorer, updated_at = now();
  return now();
end $$;

-- A player's own picks (so they follow you between phone and laptop).
create or replace function public.get_my_picks(p_name text, p_pin text)
returns table (match_id bigint, winner text, home smallint, away smallint, halftime text, scorer text, updated_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
declare v_player bigint := _check_player(p_name, p_pin);
begin
  return query
    select p.match_id, p.winner, p.home, p.away, p.halftime, p.scorer, p.updated_at
    from picks p where p.player_id = v_player;
end $$;

revoke all on function public._check_player(text, text) from public, anon, authenticated;
grant execute on function public.join_or_login(text, text) to anon;
grant execute on function public.save_pick(text, text, bigint, text, int, int, text, text) to anon;
grant execute on function public.get_my_picks(text, text) to anon;
