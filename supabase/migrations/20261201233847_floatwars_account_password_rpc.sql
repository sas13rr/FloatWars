alter table public.fw_accounts
  add column nickname text check (nickname is null or nickname ~ '^[A-Za-z0-9_.-]{3,20}$');
create unique index fw_accounts_nickname_key on public.fw_accounts (lower(coalesce(nickname, login)));

-- Login identyfikuje konto w Supabase Auth. Nick służy wyłącznie do wyświetlania.
create or replace function fw_online_private.fw_register_profile(p_login text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  existing_login text;
begin
  if uid is null or p_login is null or p_login !~ '^[A-Za-z0-9_.-]{3,20}$'
     or coalesce(auth.jwt()->>'email', '') <>
        'u' || encode(convert_to(lower(p_login), 'UTF8'), 'hex') || '@login.floatwars.example'
  then raise exception 'invalid_profile' using errcode = '42501'; end if;
  select login into existing_login from public.fw_accounts where id = uid;
  if found then return existing_login; end if;

  insert into public.fw_accounts (id, login) values (uid, p_login)
    on conflict do nothing returning login into existing_login;
  if found then return existing_login; end if;

  -- Wybrany login może już służyć innej osobie jako nick. Nowe konto dostaje tymczasowy nick.
  insert into public.fw_accounts (id, login, nickname)
    values (uid, p_login, 'Gracz-' || left(replace(gen_random_uuid()::text, '-', ''), 14))
    on conflict (id) do nothing;
  select login into existing_login from public.fw_accounts where id = uid;
  return existing_login;
end $$;

create or replace function fw_online_private.fw_get_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nickname', coalesce(nickname, login), 'nickname_available', true, 'flag', flag)
  from public.fw_accounts where id = (select auth.uid());
$$;

create function fw_online_private.fw_change_nickname(p_account_id uuid, p_password text, p_new_nickname text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_hash text;
begin
  if uid is null or uid is distinct from p_account_id then
    raise exception 'profile_unavailable' using errcode = '42501';
  end if;
  if p_new_nickname is null or p_new_nickname !~ '^[A-Za-z0-9_.-]{3,20}$' then
    raise exception 'invalid_nickname' using errcode = '22023';
  end if;
  if p_password is null or octet_length(p_password) not between 1 and 72 then
    raise exception 'invalid_password' using errcode = '42501';
  end if;
  select u.encrypted_password into current_hash
    from public.fw_accounts a join auth.users u on u.id = a.id
    where a.id = uid for share of u;
  if current_hash is null or current_hash !~ '^\$2a\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
     or extensions.crypt(p_password, current_hash) is distinct from current_hash then
    raise exception 'invalid_password' using errcode = '42501';
  end if;
  begin
    update public.fw_accounts set nickname = p_new_nickname where id = uid;
  exception when unique_violation then
    raise exception 'nickname_taken' using errcode = '23505';
  end;
  return p_new_nickname;
end $$;

create function fw_online_private.fw_admin_reset_password(p_admin_pass text, p_account_id uuid, p_new_password text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if p_new_password is null or char_length(p_new_password) not between 6 and 64
     or octet_length(p_new_password) > 72 then
    raise exception 'invalid_new_password' using errcode = '22023';
  end if;
  update auth.users u
    set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10))
    from public.fw_accounts a where u.id = a.id and a.id = p_account_id;
  return found;
end $$;

create function public.fw_change_nickname(p_account_id uuid, p_password text, p_new_nickname text) returns text
language sql set search_path = '' as $$
  select fw_online_private.fw_change_nickname(p_account_id, p_password, p_new_nickname);
$$;
create function public.fw_admin_reset_password(p_admin_pass text, p_account_id uuid, p_new_password text) returns boolean
language sql set search_path = '' as $$
  select fw_online_private.fw_admin_reset_password(p_admin_pass, p_account_id, p_new_password);
$$;

revoke all on function fw_online_private.fw_change_nickname(uuid,text,text),
  fw_online_private.fw_admin_reset_password(text,uuid,text), public.fw_change_nickname(uuid,text,text),
  public.fw_admin_reset_password(text,uuid,text) from public, anon, authenticated;
grant execute on function fw_online_private.fw_change_nickname(uuid,text,text),
  fw_online_private.fw_admin_reset_password(text,uuid,text), public.fw_change_nickname(uuid,text,text),
  public.fw_admin_reset_password(text,uuid,text) to authenticated;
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
  select jsonb_agg(jsonb_build_object('id', a.id, 'nick', coalesce(a.nickname, a.login), 'flag_version', a.flag_version) order by m.position)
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
create or replace function fw_online_private.fw_admin_set_player_flag(p_admin_pass text, p_account_id uuid, p_flag jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  player_login text;
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false) then return false; end if;
  update public.fw_accounts set flag = p_flag, flag_version = gen_random_uuid()
    where id = p_account_id returning coalesce(nickname, login) into player_login;
  if not found then return false; end if;
  perform realtime.send(
    jsonb_build_object('accountId', p_account_id, 'username', player_login, 'flag', p_flag),
    'flag_updated', 'fw:live-profile-updates', true
  );
  return true;
end $$;

create or replace function fw_online_private.fw_admin_get_overview(p_admin_pass text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return null; end if;
  return jsonb_build_object(
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'login', a.login,
      'nickname', coalesce(a.nickname, a.login), 'flag', a.flag) order by a.login_key), '[]'::jsonb) from public.fw_accounts a),
    'lobbies', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'host_id', r.host_id,
      'status', r.status, 'opened_at', r.opened_at, 'max_players', r.max_players,
      'player_count', cardinality(r.members)) order by r.opened_at desc, r.code), '[]'::jsonb)
      from public.fw_lobbies r where r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes'),
    'reset_available', to_regprocedure('public.fw_admin_reset_password(text,uuid,text)') is not null
  );
end $$;

notify pgrst, 'reload schema';
