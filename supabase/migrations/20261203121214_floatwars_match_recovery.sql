alter table fw_online_private.sessions
  add column fw_recovery_snapshot jsonb,
  add column fw_recovery_requests jsonb not null default '{}'::jsonb;

-- Starsze klienty nadal korzystają z wcześniejszego ogłoszenia przez relay.
do $migration$
declare
  definition text := pg_get_functiondef('fw_online_private.relay(text,text,jsonb)'::regprocedure);
  anchor constant text := '  perform realtime.send(';
begin
  if (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) then
    raise exception 'fw_unexpected_relay_definition';
  end if;
  execute replace(definition, anchor, $patch$  if p_kind = 'start' and p_body ? 'appVersion' then return; end if;
  perform realtime.send($patch$);
end $migration$;

create function fw_online_private.fw_publish_match_manifest() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.manifest ? 'appVersion' then
    update public.fw_lobbies set settings = jsonb_set(settings, '{matchManifest}', new.manifest)
    where code = new.code;
    perform realtime.send(jsonb_build_object('senderId', new.manifest->'hostClientId',
      'kind', 'match_start', 'body', new.manifest), 'fw_online_v1', 'room:' || new.code, true);
  end if;
  return new;
end $$;

create trigger fw_publish_match_manifest after insert on fw_online_private.sessions
for each row execute function fw_online_private.fw_publish_match_manifest();
revoke all on function fw_online_private.fw_publish_match_manifest() from public, anon, authenticated;

create function fw_online_private.fw_online_recovery(p_code text, p_kind text, p_body jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
  game fw_online_private.sessions;
  at_tick integer;
  turn_number integer;
  now_ms bigint;
begin
  if uid is null or p_kind is null or p_kind not in ('request_resync','store_snapshot','sync_snapshot')
      or jsonb_typeof(p_body) is distinct from 'object'
      or octet_length(p_body::text) > 4195328 then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  if p_kind <> 'store_snapshot' and octet_length(p_body::text) > 1024 then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  if p_kind = 'sync_snapshot' then
    select * into room from public.fw_lobbies where code = p_code;
  else
    select * into room from public.fw_lobbies where code = p_code for update;
  end if;
  if not found or not (uid = any(room.members)) or (p_kind = 'store_snapshot' and uid <> room.host_id) then
    raise exception 'online_access_denied' using errcode = '42501';
  end if;
  if room.opened_at <= now() - interval '120 minutes' or room.status not in ('running','closed') then return null; end if;

  select * into game from fw_online_private.sessions where code = p_code;
  if not found or game.manifest->>'matchId' is distinct from p_body->>'matchId' or not (game.manifest ? 'appVersion') or
       game.landing->>'closed' = 'false' or not ((game.manifest->'players') @> jsonb_build_array(jsonb_build_object('id', uid::text))) then
    return null;
  end if;
  if p_kind = 'sync_snapshot' then return game.fw_recovery_snapshot; end if;
  if room.status <> 'running' then return null; end if;

  if p_kind = 'request_resync' then
    if uid = room.host_id or coalesce(p_body->>'mode', '') not in ('turns','snapshot') then return null; end if;
    now_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
    if now_ms - coalesce((game.fw_recovery_requests->>uid::text)::bigint, 0) < 5000 then return null; end if;
    update fw_online_private.sessions set fw_recovery_requests = fw_recovery_requests || jsonb_build_object(uid::text, now_ms)
      where code = p_code;
    if p_body->>'mode' = 'turns' then
      return fw_online_private.online_session(p_code, 'sync', jsonb_build_object('matchId', p_body->>'matchId', 'tick', p_body->'tick'));
    end if;
    perform realtime.send(jsonb_build_object('senderId', uid::text, 'kind', 'request_resync',
      'body', jsonb_build_object('matchId', game.manifest->'matchId', 'mode', 'snapshot')),
      'fw_online_v1', 'room:' || p_code, true);
    return '{}'::jsonb;
  end if;

  if coalesce(p_body->>'tick', '') !~ '^[0-9]{1,9}$'
      or coalesce(p_body->>'turn', '') !~ '^[0-9]{1,9}$'
      or coalesce(p_body->>'stateHash', '') !~ '^[0-9a-f]{1,8}$'
      or coalesce(p_body->>'initialHash', '') !~ '^[0-9a-f]{1,8}$'
      or p_body->'seed' is distinct from game.manifest->'seed'
      or p_body->'mapId' is distinct from game.manifest->'mapId'
      or p_body->'playerCount' is distinct from to_jsonb(jsonb_array_length(game.manifest->'players'))
      or p_body->>'codec' is distinct from 'gzip'
      or jsonb_typeof(p_body->'data') is distinct from 'string'
      or octet_length(p_body->>'data') not between 32 and 4194304 then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;

  at_tick := (p_body->>'tick')::integer;
  turn_number := (p_body->>'turn')::integer;
  if at_tick > game.tick or at_tick < coalesce((game.fw_recovery_snapshot->>'tick')::integer, 0) or
     (turn_number = 0 and at_tick <> coalesce((game.manifest->>'tick')::integer, 0)) or
     (turn_number > 0 and not exists (
       select 1 from fw_online_private.frames f where f.code = p_code and f.previous_tick between at_tick - 24 and at_tick - 3
         and f.frame->'tick' = p_body->'tick' and f.frame->'turn' = p_body->'turn')) then return null; end if;

  update fw_online_private.sessions set fw_recovery_snapshot = p_body where code = p_code;
  perform realtime.send(jsonb_build_object('senderId', uid::text, 'kind', 'sync_snapshot',
    'body', p_body - 'data'), 'fw_online_v1', 'room:' || p_code, true);
  return '{}'::jsonb;
end $$;

create function public.fw_online_recovery(p_code text, p_kind text, p_body jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  select fw_online_private.fw_online_recovery(p_code, p_kind, p_body);
$$;

revoke all on function public.fw_online_recovery(text,text,jsonb), fw_online_private.fw_online_recovery(text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.fw_online_recovery(text,text,jsonb), fw_online_private.fw_online_recovery(text,text,jsonb)
  to authenticated;
notify pgrst, 'reload schema';
