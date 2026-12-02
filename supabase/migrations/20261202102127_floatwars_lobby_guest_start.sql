alter table public.fw_accounts add column fw_guest_nick text;

create function fw_online_private.fw_register_lobby_guest(p_nick text, p_flag jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  email text := auth.jwt()->>'email';
  guest_login text;
begin
  p_nick := btrim(p_nick);
  if uid is null or email is null or email !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}@guest[.]floatwars[.]example$'
    or not fw_online_private.fw_valid_nickname(p_nick)
    or (p_flag is not null and not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false))
  then return false; end if;
  guest_login := 'g-' || replace(uid::text, '-', '');
  insert into public.fw_accounts as account (id, login, fw_guest_nick, flag, flag_version)
    values (uid, guest_login, p_nick, p_flag, gen_random_uuid())
    on conflict (id) do update set fw_guest_nick = excluded.fw_guest_nick, flag = excluded.flag,
      flag_version = case when account.flag is distinct from excluded.flag
        or account.fw_guest_nick is distinct from excluded.fw_guest_nick
        then excluded.flag_version else account.flag_version end
      where account.fw_guest_nick is not null;
  return found;
end $$;

create function public.fw_register_lobby_guest(p_nick text, p_flag jsonb) returns boolean
language sql set search_path = '' as $$
  select fw_online_private.fw_register_lobby_guest(p_nick, p_flag);
$$;
revoke all on function fw_online_private.fw_register_lobby_guest(text,jsonb),
  public.fw_register_lobby_guest(text,jsonb) from public, anon, authenticated;
grant execute on function fw_online_private.fw_register_lobby_guest(text,jsonb),
  public.fw_register_lobby_guest(text,jsonb) to authenticated;


CREATE OR REPLACE FUNCTION fw_online_private.fw_host_lobby(p_code text, p_save_mode text, p_max_players integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required' using errcode = '42501'; end if;
  insert into public.fw_lobbies as room (code, host_id, members, save_mode, max_players, settings)
    values (p_code, uid, array[uid], p_save_mode, p_max_players,
            jsonb_build_object('saveMode', p_save_mode, 'maxPlayers', p_max_players, 'hostClientId', uid))
  on conflict (code) do update
    set save_mode = case when room.ballot->>'status' = 'pending'
                             and (room.ballot->>'expires_at')::timestamptz > now()
                         then room.save_mode else excluded.save_mode end,
        max_players = greatest(cardinality(room.members), excluded.max_players),
        settings = room.settings || jsonb_build_object(
          'saveMode', case when room.ballot->>'status' = 'pending'
                           and (room.ballot->>'expires_at')::timestamptz > now()
                      then room.save_mode else excluded.save_mode end,
          'maxPlayers', greatest(cardinality(room.members), excluded.max_players), 'hostClientId', uid
        )
    where room.host_id = uid;
  if not found then raise exception 'room_unavailable' using errcode = '42501'; end if;
  return fw_online_private.fw_lobby_status(p_code);
end $function$;

CREATE OR REPLACE FUNCTION fw_online_private.fw_lobby_status(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select jsonb_agg(jsonb_build_object('id', a.id, 'clientId', a.id, 'nick', coalesce(a.fw_guest_nick, a.nickname, a.login), 'flag_version', a.flag_version,
    'ready', a.id = room.host_id or (coalesce(room.settings->'fwReady', '[]'::jsonb) ? a.id::text)) order by m.position)
    into players from unnest(room.members) with ordinality as m(id, position)
    join public.fw_accounts a on a.id = m.id;
  vote_status := room.ballot->>'status';
  if vote_status = 'pending' and (room.ballot->>'expires_at')::timestamptz <= now()
  then vote_status := 'rejected'; end if;
  select count(*) into yes_count from jsonb_each(room.ballot->'votes') v where v.value = 'true'::jsonb;
  return jsonb_build_object(
    'code', room.code, 'host_id', room.host_id, 'hostClientId', room.host_id, 'save_mode', room.save_mode,
    'max_players', room.max_players, 'players', players, 'seed', room.seed,
    'status', room.status, 'settings', room.settings,
    'vote', case when room.ballot is not null then jsonb_build_object(
      'id', room.ballot->>'id', 'status', vote_status, 'yes', yes_count,
      'total', jsonb_array_length(room.ballot->'eligible'),
      'eligible', (room.ballot->'eligible') ? uid::text,
      'voted', (room.ballot->'votes') ? uid::text
    ) end
  );
end $function$;

CREATE OR REPLACE FUNCTION fw_online_private.relay(p_code text, p_kind text, p_body jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
begin
  if uid is null or p_kind is null or p_kind not in ('start','ready','frame','command','hash')
     or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 65536
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;
  select * into room from public.fw_lobbies where code = p_code;
  if not found or not (uid = any(room.members))
     or (p_kind in ('start','frame') and uid <> room.host_id)
  then raise exception 'online_access_denied' using errcode = '42501'; end if;
  if p_kind = 'start' then
    if room.settings ? 'saveId' then
      if p_body->>'saveId' is distinct from room.settings->>'saveId'
         or p_body->>'tick' is distinct from room.settings->>'resumeTick'
         or p_body->>'seed' is distinct from room.seed::text
         or p_body->>'mapId' is distinct from room.settings->>'mapId'
         or jsonb_typeof(p_body->'players') is distinct from 'array'
      then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
      if (select jsonb_agg(player->>'id' order by position)
          from jsonb_array_elements(p_body->'players') with ordinality as roster(player, position))
          is distinct from room.settings->'savedPlayers'
      then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
    elsif p_body ? 'saveId' then
      raise exception 'invalid_saved_lobby' using errcode = '22023';
    end if;
    if jsonb_typeof(p_body->'seed') is distinct from 'number'
       or (p_body->>'seed') !~ '^[0-9]{1,10}$'
       or (p_body->>'seed')::bigint > 4294967295
       or jsonb_typeof(p_body->'settings') is distinct from 'object'
       or coalesce(p_body->>'mapId', '') !~ '^[a-z0-9-]{1,60}$'
       or coalesce(p_body->>'matchId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then raise exception 'invalid_online_start' using errcode = '22023'; end if;
    update public.fw_lobbies
    set seed = (p_body->>'seed')::bigint, status = 'running',
        settings = settings || jsonb_build_object(
          'matchId', p_body->>'matchId', 'mapId', p_body->>'mapId',
          'hostClientId', uid, 'phase', 'playing', 'matchManifest', p_body,
          'botCount', p_body->'settings'->'botCount', 'nationCount', p_body->'settings'->'nationCount',
          'difficulty', p_body->'settings'->'difficulty', 'gameSpeed', p_body->'settings'->'gameSpeed',
          'seasonsEnabled', p_body->'settings'->'seasonsEnabled'
        )
    where code = p_code and status = 'waiting' and host_id = uid;
    if not found then raise exception 'room_running' using errcode = '22023'; end if;
  elsif room.status <> 'running' or room.settings->>'matchId' is distinct from p_body->>'matchId'
  then raise exception 'invalid_online_match' using errcode = '22023'; end if;
  perform realtime.send(
    jsonb_build_object('senderId', uid, 'kind', case when p_kind = 'start' then 'match_start' else p_kind end, 'body', p_body),
    'fw_online_v1', 'room:' || room.code, true
  );
end $function$;


create or replace function fw_online_private.fw_admin_get_overview(p_admin_pass text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return null; end if;
  return jsonb_build_object(
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'login', a.login,
      'nickname', coalesce(a.nickname, a.login), 'flag', a.flag) order by a.login_key), '[]'::jsonb) from public.fw_accounts a where a.fw_guest_nick is null),
    'lobbies', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'host_id', r.host_id,
      'status', r.status, 'opened_at', r.opened_at, 'max_players', r.max_players,
      'player_count', cardinality(r.members)) order by r.opened_at desc, r.code), '[]'::jsonb)
      from public.fw_lobbies r where r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes'),
    'reset_available', to_regprocedure('public.fw_admin_reset_password(text,uuid,text)') is not null
  );
end $$;

create or replace function fw_online_private.fw_lobby_flags(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'flag', a.flag,
    'username', coalesce(a.fw_guest_nick, a.nickname, a.login)) order by a.id), '[]'::jsonb)
  from public.fw_lobbies r join public.fw_accounts a on a.id = any(r.members)
  where r.code = p_code and (select auth.uid()) = any(r.members)
    and r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes';
$$;

notify pgrst, 'reload schema';
