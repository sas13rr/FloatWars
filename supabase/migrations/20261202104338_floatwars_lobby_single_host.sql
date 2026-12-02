-- Aktywny pokój zachowuje właściciela, a start akceptuje cały gotowy skład, również 1/1.
CREATE OR REPLACE FUNCTION fw_online_private.fw_guard_lobby_ready()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.host_id is distinct from old.host_id and old.status <> 'closed'
     and old.opened_at > now() - interval '120 minutes' then
    raise exception 'online_access_denied' using errcode = '42501';
  end if;
  if new.status = 'waiting' and
      (new.status, new.members, new.host_id, new.max_players, new.save_mode, new.settings->'fwOptions', new.settings->'saveId')
      is distinct from
      (old.status, old.members, old.host_id, old.max_players, old.save_mode, old.settings->'fwOptions', old.settings->'saveId') then
    new.settings := new.settings || jsonb_build_object('fwReady', '[]'::jsonb,
      'fwRevision', coalesce((old.settings->>'fwRevision')::int, 0) + 1);
  end if;
  if old.status = 'waiting' and new.status = 'running' and (
      exists (
        select 1 from unnest(old.members) as member(id)
        where member.id <> old.host_id
          and not (coalesce(old.settings->'fwReady', '[]'::jsonb) ? member.id::text)
      )
    ) then
    raise exception 'fw_players_not_ready' using errcode = '22023';
  end if;
  if (new.status, new.members, new.settings->'fwReady', new.settings->'fwRevision')
     is distinct from (old.status, old.members, old.settings->'fwReady', old.settings->'fwRevision') then
    new.settings := new.settings || jsonb_build_object('fwStateVersion', coalesce((old.settings->>'fwStateVersion')::int, 0) + 1);
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION fw_online_private.online_session(p_code text, p_kind text, p_body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
  game fw_online_private.sessions;
  player integer;
  next_tick integer;
  frame jsonb;
  control jsonb;
  player_ids jsonb;
  outcome text;
begin
  if uid is null or p_kind is null or p_kind not in
     ('start','sync','ready','frame','command','control','end')
     or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 65536
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;

  if p_kind = 'sync' then
    select * into room from public.fw_lobbies where code = p_code;
  else
    select * into room from public.fw_lobbies where code = p_code for update;
  end if;
  if not found or not (uid = any(room.members))
     or (p_kind in ('start','frame','control','end') and uid <> room.host_id)
  then raise exception 'online_access_denied' using errcode = '42501'; end if;
  if room.opened_at <= now() - interval '120 minutes' then
    return '{"status":"closed","reason":"expired"}'::jsonb;
  end if;
  if room.status = 'closed' and (p_kind <> 'sync' or room.settings->>'closedReason' is distinct from 'finished') then
    return jsonb_build_object('status', room.status, 'reason', room.settings->>'closedReason');
  end if;

  select * into game from fw_online_private.sessions where code = p_code;

  if p_kind = 'start' then
    if room.status = 'running' and game.manifest->>'matchId' = p_body->>'matchId' then
      return '{"status":"running"}'::jsonb;
    end if;
    if jsonb_typeof(p_body->'players') is distinct from 'array'
       or p_body->'players'->0->>'id' is distinct from uid::text
       or (p_body ? 'hostClientId' and p_body->>'hostClientId' is distinct from room.host_id::text)
       or coalesce(p_body->'settings'->>'gameSpeed', '') not in ('slow','normal','fast','super','ultra')
    then raise exception 'invalid_online_start' using errcode = '22023'; end if;
    select jsonb_agg(entry->>'id' order by position) into player_ids
      from jsonb_array_elements(p_body->'players') with ordinality as players(entry, position);
    if exists (select 1 from jsonb_array_elements(p_body->'players') as players(entry)
       where entry ? 'clientId' and entry->>'clientId' is distinct from entry->>'id')
       or jsonb_array_length(player_ids) is distinct from cardinality(room.members)
       or cardinality(room.members) not between 1 and room.max_players
       or (select count(distinct value) from jsonb_array_elements_text(player_ids)) <> jsonb_array_length(player_ids)
       or exists (select 1 from jsonb_array_elements_text(player_ids) p(id)
         where not exists (select 1 from unnest(room.members) m(id) where m.id::text = p.id))
    then raise exception 'invalid_online_start' using errcode = '22023'; end if;

    -- Zachowaj walidację seeda, mapy i gotowego zapisu z D2/D3.
    perform fw_online_private.relay(p_code, 'start', p_body);
    update public.fw_lobbies set members = array(
      select value::uuid from jsonb_array_elements_text(player_ids)
    ) where code = p_code;
    insert into fw_online_private.sessions(code, manifest, tick, speed)
    values (p_code, p_body, coalesce((p_body->>'tick')::integer, 0), p_body->'settings'->>'gameSpeed');
    return '{"status":"running"}'::jsonb;
  end if;

  if game.code is not null and p_body ? 'matchId'
     and p_body->>'matchId' is distinct from game.manifest->>'matchId'
  then return '{"status":"closed","reason":"replaced"}'::jsonb; end if;
  if p_kind = 'sync' and game.code is null then
    return jsonb_build_object('status', room.status);
  end if;
  select position into player
    from jsonb_array_elements(game.manifest->'players') with ordinality as players(entry, position)
    where entry->>'id' = uid::text;
  if not found or (p_kind <> 'sync' and p_body->>'matchId' is distinct from game.manifest->>'matchId')
  then raise exception 'online_access_denied' using errcode = '42501'; end if;

  if p_kind = 'sync' then
    if room.status = 'running' and uid = room.host_id then
      update fw_online_private.sessions set host_seen_at = now()
      where code = p_code and host_seen_at < now() - interval '1 second';
    elsif room.status = 'running' and game.host_seen_at < now() - interval '15 seconds' then
      -- Blokady w tej samej kolejności co przy zapisie ramki. Sprawdź ponownie po blokadzie.
      perform 1 from public.fw_lobbies where code = p_code for update;
      perform 1 from fw_online_private.sessions where code = p_code for update;
      update public.fw_lobbies r set status = 'closed', ballot = null,
        settings = r.settings || '{"closedReason":"host_left"}'::jsonb
      where r.code = p_code and r.status = 'running'
        and r.settings->>'matchId' = game.manifest->>'matchId'
        and exists (select 1 from fw_online_private.sessions s where s.code = r.code
          and s.host_seen_at < now() - interval '15 seconds');
      if found then return '{"status":"closed","reason":"host_left"}'::jsonb; end if;
    end if;
    if coalesce(p_body->>'tick', '0') !~ '^[0-9]{1,10}$'
    then raise exception 'invalid_online_message' using errcode = '22023'; end if;
    return jsonb_build_object(
      'status', room.status, 'reason', room.settings->>'closedReason', 'manifest', game.manifest,
      'ready', game.ready, 'tick', game.tick,
      'control', jsonb_build_object('speed', game.speed, 'paused', game.paused, 'revision', game.revision),
      'frames', coalesce((select jsonb_agg(item.frame order by item.previous_tick) from (
        select f.previous_tick, f.frame from fw_online_private.frames f
        where f.code = p_code and f.previous_tick >= coalesce((p_body->>'tick')::bigint, 0)
        order by f.previous_tick limit 96
      ) item), '[]'::jsonb)
    );
  end if;

  if p_kind = 'ready' then
    if coalesce(p_body->>'hash', '') !~ '^[0-9a-f]{1,8}$'
    then raise exception 'invalid_online_message' using errcode = '22023'; end if;
    update fw_online_private.sessions set ready = ready || jsonb_build_object(uid::text, p_body->>'hash')
    where code = p_code;
    return '{}'::jsonb;
  end if;

  if p_kind = 'end' then
    outcome := case when p_body->>'reason' = 'finished' then 'finished' else 'host_left' end;
    update public.fw_lobbies set status = 'closed', ballot = null,
      settings = settings || jsonb_build_object('closedReason', outcome) where code = p_code;
    perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'end',
      'body', jsonb_build_object('matchId', game.manifest->>'matchId', 'reason', outcome, 'tick', game.tick)),
      'fw_online_v1', 'room:' || p_code, true);
    return '{}'::jsonb;
  end if;

  if p_kind = 'control' then
    if (p_body ? 'paused' and jsonb_typeof(p_body->'paused') is distinct from 'boolean')
       or (p_body ? 'speed' and coalesce(p_body->>'speed', '') not in ('slow','normal','fast','super','ultra'))
       or not (p_body ?| array['paused','speed'])
    then raise exception 'invalid_online_message' using errcode = '22023'; end if;
    update fw_online_private.sessions set paused = coalesce((p_body->>'paused')::boolean, paused),
      speed = coalesce(p_body->>'speed', speed), revision = revision + 1, host_seen_at = now()
      where code = p_code returning * into game;
    control := jsonb_build_object('matchId', game.manifest->>'matchId',
      'paused', game.paused, 'speed', game.speed, 'revision', game.revision);
    perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'control', 'body', control),
      'fw_online_v1', 'room:' || p_code, true);
    return control;
  end if;

  if p_kind = 'command' then
    if coalesce(p_body->>'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or coalesce(p_body->>'type', '') not in ('attack','build','diplomacy','missile')
       or jsonb_typeof(p_body->'payload') is distinct from 'object' or octet_length(p_body::text) > 1024
    then raise exception 'invalid_online_message' using errcode = '22023'; end if;
    if exists (select 1 from fw_online_private.commands
      where code = p_code and sender = uid and id = (p_body->>'id')::uuid)
    then return '{"accepted":true}'::jsonb; end if;
    if game.paused or (select count(*) from fw_online_private.commands
      where code = p_code and player_id = player and command is not null) >= 8
    then return '{"accepted":false}'::jsonb; end if;
    insert into fw_online_private.commands (code, sender, id, player_id, command)
    values (p_code, uid, (p_body->>'id')::uuid, player,
      jsonb_build_object('id', p_body->>'id', 'type', p_body->>'type', 'payload', p_body->'payload', 'playerId', player));
    return '{"accepted":true}'::jsonb;
  end if;

  if coalesce(p_body->>'from', '') !~ '^[0-9]{1,9}$' or coalesce(p_body->>'tick', '') !~ '^[0-9]{1,9}$'
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;
  if (p_body->>'from')::integer < game.tick then
    select f.frame into frame from fw_online_private.frames f
      where f.code = p_code and f.previous_tick = (p_body->>'from')::integer;
    return frame;
  end if;
  if game.paused or (select count(*) from jsonb_each(game.ready)) <>
       jsonb_array_length(game.manifest->'players')
  then return null; end if;
  next_tick := (p_body->>'tick')::integer;
  if (p_body->>'from')::integer <> game.tick or next_tick - game.tick not between 3 and 24
     or (next_tick - game.tick) % 3 <> 0
  then raise exception 'invalid_online_message' using errcode = '22023'; end if;
  select jsonb_build_object('matchId', game.manifest->>'matchId', 'from', game.tick, 'tick', next_tick,
    'commands', coalesce(jsonb_agg(c.command || jsonb_build_object('tick', next_tick)
      order by c.player_id, c.position), '[]'::jsonb))
  into frame from fw_online_private.commands c where c.code = p_code and c.command is not null;
  update fw_online_private.commands set command = null where code = p_code and command is not null;
  insert into fw_online_private.frames(code, previous_tick, frame) values (p_code, game.tick, frame);
  update fw_online_private.sessions set tick = next_tick, host_seen_at = now() where code = p_code;
  perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'frame', 'body', frame),
    'fw_online_v1', 'room:' || p_code, true);
  return frame;
end $function$;
