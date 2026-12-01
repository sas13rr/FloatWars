alter table public.fw_accounts
  add column flag jsonb,
  add column flag_version uuid;

create table fw_online_private.fw_admin_secret (
  singleton boolean primary key default true check (singleton),
  password_hash text not null
);
create table fw_online_private.fw_admin_attempts (
  account_id uuid primary key references public.fw_accounts(id) on delete cascade,
  opened_at timestamptz not null,
  attempts integer not null check (attempts between 1 and 5)
);
alter table fw_online_private.fw_admin_secret enable row level security;
alter table fw_online_private.fw_admin_attempts enable row level security;
revoke all on fw_online_private.fw_admin_secret, fw_online_private.fw_admin_attempts
  from public, anon, authenticated;

create function fw_online_private.fw_valid_player_flag(p_flag jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_flag) is distinct from 'object' then return false; end if;
  if p_flag ? 'image' then
    return (p_flag - 'image') = '{}'::jsonb
      and jsonb_typeof(p_flag->'image') = 'string'
      and length(p_flag->>'image') <= 40960
      and p_flag->>'image' ~ '^data:image/(webp;base64,UklGR|jpeg;base64,/9j/)[A-Za-z0-9+/]+={0,2}$';
  end if;
  if jsonb_typeof(p_flag->'colors') is distinct from 'array' then return false; end if;
  return (p_flag - array['layout','symbol','colors']) = '{}'::jsonb
    and coalesce(p_flag->>'layout' in ('h3','v3','bicolor'), false)
    and coalesce(p_flag->>'symbol' in ('none','star','cross','crown','shield'), false)
    and jsonb_array_length(p_flag->'colors') = 3
    and not exists (
      select 1 from jsonb_array_elements_text(p_flag->'colors') as color(value)
      where value is null or value not in (
        '#3b82f6','#f8fafc','#1d4ed8','#dc2626','#fbbf24','#15803d','#7e22ce','#ea580c','#111827'
      )
    );
end $$;

create function fw_online_private.fw_get_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nickname', login, 'nickname_available', false, 'flag', flag)
  from public.fw_accounts where id = (select auth.uid());
$$;

create function fw_online_private.fw_set_player_flag(p_flag jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false) then
    raise exception 'invalid_flag' using errcode = '22023';
  end if;
  update public.fw_accounts set flag = p_flag, flag_version = gen_random_uuid() where id = auth.uid();
  if not found then raise exception 'profile_unavailable' using errcode = '42501'; end if;
  return true;
end $$;

create function fw_online_private.fw_lobby_flags(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'flag', a.flag) order by a.id), '[]'::jsonb)
  from public.fw_lobbies r join public.fw_accounts a on a.id = any(r.members)
  where r.code = p_code and (select auth.uid()) = any(r.members)
    and r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes'
    and a.flag is not null;
$$;

create function fw_online_private.fw_admin_verify(p_admin_pass text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  now_at timestamptz := statement_timestamp();
  allowed integer;
  expected text;
begin
  if uid is null or p_admin_pass is null or octet_length(p_admin_pass) not between 1 and 72
     or not exists (select 1 from public.fw_accounts where id = uid) then return false; end if;
  insert into fw_online_private.fw_admin_attempts as tries(account_id, opened_at, attempts)
  values (uid, now_at, 1)
  on conflict (account_id) do update
    set attempts = case when tries.opened_at <= now_at - interval '10 minutes' then 1 else tries.attempts + 1 end,
        opened_at = case when tries.opened_at <= now_at - interval '10 minutes' then now_at else tries.opened_at end
    where tries.attempts < 5 or tries.opened_at <= now_at - interval '10 minutes'
  returning attempts into allowed;
  if allowed is null then return false; end if;
  select password_hash into expected from fw_online_private.fw_admin_secret where singleton;
  if expected is null or extensions.crypt(p_admin_pass, expected) is distinct from expected then return false; end if;
  delete from fw_online_private.fw_admin_attempts where account_id = uid;
  return true;
end $$;

create function fw_online_private.fw_admin_get_overview(p_admin_pass text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return null; end if;
  return jsonb_build_object(
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'login', a.login,
      'nickname', a.login, 'flag', a.flag) order by a.login_key), '[]'::jsonb) from public.fw_accounts a),
    'lobbies', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'host_id', r.host_id,
      'status', r.status, 'opened_at', r.opened_at, 'max_players', r.max_players,
      'player_count', cardinality(r.members)) order by r.opened_at desc, r.code), '[]'::jsonb)
      from public.fw_lobbies r where r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes')
  );
end $$;

create function fw_online_private.fw_admin_set_player_flag(p_admin_pass text, p_account_id uuid, p_flag jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false) then return false; end if;
  update public.fw_accounts set flag = p_flag, flag_version = gen_random_uuid() where id = p_account_id;
  return found;
end $$;

create or replace function fw_online_private.fw_lobby_status(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
  vote_status text;
  players jsonb;
  yes_count integer;
begin
  select * into room from public.fw_lobbies where code = p_code;
  if uid is null or not found or not (uid = any (room.members))
  then raise exception 'room_unavailable' using errcode = '42501'; end if;
  select jsonb_agg(jsonb_build_object('id', a.id, 'nick', a.login, 'flag_version', a.flag_version) order by m.position)
    into players from unnest(room.members) with ordinality as m(id, position)
    join public.fw_accounts a on a.id = m.id;
  vote_status := room.ballot->>'status';
  if vote_status = 'pending' and (room.ballot->>'expires_at')::timestamptz <= now()
  then vote_status := 'rejected'; end if;
  select count(*) into yes_count from jsonb_each(room.ballot->'votes') v where v.value = 'true'::jsonb;
  return jsonb_build_object(
    'code', room.code, 'host_id', room.host_id, 'save_mode', room.save_mode,
    'max_players', room.max_players, 'players', players, 'seed', room.seed,
    'status', room.status, 'settings', room.settings,
    'vote', case when room.ballot is not null then jsonb_build_object(
      'id', room.ballot->>'id', 'status', vote_status, 'yes', yes_count,
      'total', jsonb_array_length(room.ballot->'eligible'),
      'eligible', (room.ballot->'eligible') ? uid::text,
      'voted', (room.ballot->'votes') ? uid::text
    ) end
  );
end $$;

create function public.fw_get_profile() returns jsonb
language sql stable set search_path = '' as $$ select fw_online_private.fw_get_profile(); $$;
create function public.fw_set_player_flag(p_flag jsonb) returns boolean
language sql set search_path = '' as $$ select fw_online_private.fw_set_player_flag(p_flag); $$;
create function public.fw_lobby_flags(p_code text) returns jsonb
language sql stable set search_path = '' as $$ select fw_online_private.fw_lobby_flags(p_code); $$;
create function public.fw_admin_verify(p_admin_pass text) returns boolean
language sql set search_path = '' as $$ select fw_online_private.fw_admin_verify(p_admin_pass); $$;
create function public.fw_admin_get_overview(p_admin_pass text) returns jsonb
language sql set search_path = '' as $$ select fw_online_private.fw_admin_get_overview(p_admin_pass); $$;
create function public.fw_admin_set_player_flag(p_admin_pass text, p_account_id uuid, p_flag jsonb) returns boolean
language sql set search_path = '' as $$
  select fw_online_private.fw_admin_set_player_flag(p_admin_pass, p_account_id, p_flag);
$$;

revoke all on function fw_online_private.fw_valid_player_flag(jsonb)
  from public, anon, authenticated;
revoke all on function fw_online_private.fw_get_profile(), fw_online_private.fw_set_player_flag(jsonb),
  fw_online_private.fw_lobby_flags(text), fw_online_private.fw_admin_verify(text),
  fw_online_private.fw_admin_get_overview(text), fw_online_private.fw_admin_set_player_flag(text,uuid,jsonb),
  public.fw_get_profile(), public.fw_set_player_flag(jsonb), public.fw_lobby_flags(text),
  public.fw_admin_verify(text), public.fw_admin_get_overview(text), public.fw_admin_set_player_flag(text,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function fw_online_private.fw_get_profile(), fw_online_private.fw_set_player_flag(jsonb),
  fw_online_private.fw_lobby_flags(text), fw_online_private.fw_admin_verify(text),
  fw_online_private.fw_admin_get_overview(text), fw_online_private.fw_admin_set_player_flag(text,uuid,jsonb),
  public.fw_get_profile(), public.fw_set_player_flag(jsonb), public.fw_lobby_flags(text),
  public.fw_admin_verify(text), public.fw_admin_get_overview(text), public.fw_admin_set_player_flag(text,uuid,jsonb)
  to authenticated;
notify pgrst, 'reload schema';
