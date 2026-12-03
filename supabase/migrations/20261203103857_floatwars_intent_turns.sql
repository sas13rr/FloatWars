alter table fw_online_private.sessions add column fw_turn_number integer not null default 0;

create function fw_online_private.fw_profile_display_name(p_guest text, p_nickname text, p_login text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(btrim(p_guest), ''),
    case when p_nickname !~ '^Gracz-[0-9a-f]{14}$' then nullif(btrim(p_nickname), '') end,
    nullif(btrim(p_login), ''));
$$;
revoke all on function fw_online_private.fw_profile_display_name(text,text,text) from public, anon, authenticated;

create or replace function fw_online_private.fw_get_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nickname', fw_online_private.fw_profile_display_name(null, nickname, login),
    'nickname_available', true, 'flag', flag)
  from public.fw_accounts where id = (select auth.uid());
$$;

create or replace function fw_online_private.fw_lobby_flags(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'flag', a.flag,
    'username', fw_online_private.fw_profile_display_name(a.fw_guest_nick, a.nickname, a.login)) order by a.id), '[]'::jsonb)
  from public.fw_lobbies r join public.fw_accounts a on a.id = any(r.members)
  where r.code = p_code and (select auth.uid()) = any(r.members)
    and r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes';
$$;

-- Utrwalony profil pochodzi z kont członków pokoju. Zdjęcia pobieramy raz osobnym RPC.
create or replace function fw_online_private.fw_snapshot_match_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.manifest->'profilePhotoSnapshot' = 'true'::jsonb then
    select coalesce(jsonb_object_agg(a.id::text, a.flag) filter (where a.flag ? 'image'), '{}'::jsonb),
      jsonb_set(new.manifest, '{players}', jsonb_agg(
        (p.entry - 'flag') || jsonb_build_object('username', profile.username, 'nick', profile.username,
          'flag', case when a.flag ? 'image' then null else a.flag end) order by p.position))
    into new.fw_photo_flags, new.manifest
    from jsonb_array_elements(new.manifest->'players') with ordinality as p(entry, position)
    join public.fw_accounts a on a.id::text = p.entry->>'id'
    cross join lateral (select coalesce(
      fw_online_private.fw_profile_display_name(a.fw_guest_nick, a.nickname, a.login),
      'Gracz-' || (p.entry->>'id')) as username) profile;
  end if;
  return new;
end $$;

create function fw_online_private.fw_intent_turns(p_code text, p_kind text, p_body jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
  game fw_online_private.sessions;
  player integer;
  intent jsonb;
  accepted jsonb := '[]'::jsonb;
  next_tick integer;
  turn_number integer;
  turn_data jsonb;
begin
  if p_kind = 'sync_turns' then
    return fw_online_private.online_session(p_code, 'sync', p_body);
  end if;
  if uid is null or p_kind is null or p_kind not in ('intents', 'turn') or
     jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 10240
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;

  select * into room from public.fw_lobbies where code = p_code for update;
  if not found or not (uid = any(room.members)) or (p_kind = 'turn' and uid <> room.host_id)
  then raise exception 'online_access_denied' using errcode = '42501'; end if;
  if room.status <> 'running' or room.opened_at <= now() - interval '120 minutes' then return null; end if;
  select * into game from fw_online_private.sessions where code = p_code for update;
  if not found or game.manifest->'turnProtocol' is distinct from '1'::jsonb or
      game.manifest->>'matchId' is distinct from p_body->>'matchId' then return null; end if;

  select position into player
    from jsonb_array_elements(game.manifest->'players') with ordinality as p(entry, position)
    where entry->>'id' = uid::text;
  if not found then raise exception 'online_access_denied' using errcode = '42501'; end if;
  if game.landing->>'closed' = 'false' or game.paused or game.vote is not null then return null; end if;

  if p_kind = 'intents' then
    if jsonb_typeof(p_body->'intents') is distinct from 'array' or jsonb_array_length(p_body->'intents') > 8
    then raise exception 'invalid_online_message' using errcode = '22023'; end if;
    for intent in select value from jsonb_array_elements(p_body->'intents') loop
      -- Zachowaj istniejące limity, walidację, kolejność i deduplikację komend gracza.
      if fw_online_private.online_session(p_code, 'command',
          intent || jsonb_build_object('matchId', p_body->>'matchId'))->>'accepted' = 'true' then
        accepted := accepted || jsonb_build_array(intent->>'id');
      end if;
    end loop;
    return jsonb_build_object('accepted', accepted);
  end if;

  if coalesce(p_body->>'from', '') !~ '^[0-9]{1,9}$' or coalesce(p_body->>'tick', '') !~ '^[0-9]{1,9}$' or
     coalesce(p_body->>'turn', '') !~ '^[0-9]{1,9}$' or coalesce(p_body->>'hash', '') !~ '^[0-9a-f]{1,8}$'
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;
  if (p_body->>'from')::integer < game.tick then
    return (select frame from fw_online_private.frames where code = p_code
      and previous_tick = (p_body->>'from')::integer);
  end if;
  next_tick := (p_body->>'tick')::integer;
  turn_number := game.fw_turn_number + 1;
  if (p_body->>'from')::integer <> game.tick or (p_body->>'turn')::integer <> turn_number or
      next_tick - game.tick not between 3 and 24 or (next_tick - game.tick) % 3 <> 0
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;

  select jsonb_build_object('matchId', game.manifest->>'matchId', 'turn', turn_number,
    'from', game.tick, 'tick', next_tick,
    'intents', coalesce(jsonb_agg(c.command || jsonb_build_object('tick', next_tick)
      order by c.player_id, c.position), '[]'::jsonb))
  into turn_data from fw_online_private.commands c where c.code = p_code and c.command is not null;
  update fw_online_private.commands set command = null where code = p_code and command is not null;
  insert into fw_online_private.frames(code, previous_tick, frame) values (p_code, game.tick, turn_data);
  update fw_online_private.sessions set tick = next_tick, fw_turn_number = turn_number, host_seen_at = now(),
    ready = ready || jsonb_build_object(uid::text, p_body->>'hash') where code = p_code;
  perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'turn', 'body', turn_data),
    'fw_online_v1', 'room:' || p_code, true);
  return turn_data;
end $$;

create function public.fw_intent_turns(p_code text, p_kind text, p_body jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  select fw_online_private.fw_intent_turns(p_code, p_kind, p_body);
$$;

revoke all on function public.fw_intent_turns(text,text,jsonb),
  fw_online_private.fw_intent_turns(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.fw_intent_turns(text,text,jsonb),
  fw_online_private.fw_intent_turns(text,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
