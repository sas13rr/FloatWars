alter table fw_online_private.sessions
  add column landing jsonb,
  add column vote jsonb,
  add column vote_result jsonb,
  add column vote_cooldowns jsonb not null default '{}'::jsonb;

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
  now_ms bigint;
  vote_type text;
  target text;
  yes_count integer;
  no_count integer;
  majority integer;
  changed boolean := false;
  landing_x integer;
  landing_y integer;
begin
  if uid is null or p_kind is null or p_kind not in
     ('start','sync','ready','frame','command','control','end',
      'landing_loaded','landing_pick','vote_start','vote_cast')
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
    insert into fw_online_private.sessions(code, manifest, tick, speed, landing)
    values (p_code, p_body, coalesce((p_body->>'tick')::integer, 0), p_body->'settings'->>'gameSpeed',
      case when p_body->'landing' = 'true'::jsonb and not (p_body ? 'saveId')
        then jsonb_build_object('loaded', '{}'::jsonb, 'picks', '{}'::jsonb, 'endsAt', null,
          'closed', false, 'createdAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint)
      end);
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

  now_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  -- Tylko upływ terminu wymaga blokady podczas odczytu. Kolejność blokad jak przy ramce.
  if p_kind = 'sync' and (
      (game.vote->>'endsAt')::bigint <= now_ms or
      (game.landing->>'closed' = 'false' and (
        (game.landing->>'endsAt')::bigint <= now_ms or
        (game.landing->>'endsAt' is null and game.landing->'loaded' ? room.host_id::text
          and (game.landing->>'createdAt')::bigint + 40000 <= now_ms)))) then
    select * into room from public.fw_lobbies where code = p_code for update;
    select * into game from fw_online_private.sessions where code = p_code for update;
    if not found or room.status <> 'running' or not (uid = any(room.members)) or
       (p_body ? 'matchId' and p_body->>'matchId' is distinct from game.manifest->>'matchId') then
      return '{"status":"closed","reason":"replaced"}'::jsonb;
    end if;
    now_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  end if;

  if game.landing->>'closed' = 'false' then
    if (game.landing->>'endsAt')::bigint <= now_ms then
      update fw_online_private.sessions set landing = landing || '{"closed":true}'::jsonb
        where code = p_code returning * into game;
      changed := true;
    elsif game.landing->>'endsAt' is null and
        (p_kind = 'landing_loaded' or (game.landing->'loaded' ? room.host_id::text
          and (game.landing->>'createdAt')::bigint + 40000 <= now_ms)) then
      if p_kind = 'landing_loaded' and not (game.landing->'loaded' ? uid::text) then
        game.landing := jsonb_set(game.landing, '{loaded}', (game.landing->'loaded') || jsonb_build_object(uid::text, true));
        changed := true;
      end if;
      if (select count(*) from jsonb_each(game.landing->'loaded')) = jsonb_array_length(game.manifest->'players') or
          (game.landing->'loaded' ? room.host_id::text and (game.landing->>'createdAt')::bigint + 40000 <= now_ms) then
        game.landing := jsonb_set(game.landing, '{endsAt}', to_jsonb(now_ms + 18000));
        changed := true;
      end if;
      if changed then
        update fw_online_private.sessions set landing = game.landing where code = p_code returning * into game;
      end if;
    elsif p_kind = 'landing_pick' then
      if game.landing->>'endsAt' is null then return '{"error":"Ładowanie mapy jeszcze trwa."}'::jsonb; end if;
      if coalesce(p_body->>'x', '') !~ '^[0-9]{1,4}$' or coalesce(p_body->>'y', '') !~ '^[0-9]{1,4}$'
      then raise exception 'invalid_online_message' using errcode = '22023'; end if;
      landing_x := (p_body->>'x')::integer;
      landing_y := (p_body->>'y')::integer;
      if exists (select 1 from jsonb_each(game.landing->'picks') as pick(id, point)
        where pick.id <> uid::text and power((point->>'x')::integer - landing_x, 2)
          + power((point->>'y')::integer - landing_y, 2) < 484) then
        return jsonb_build_object('error', 'Wybierz punkt dalej od innego gracza.');
      end if;
      update fw_online_private.sessions set landing = jsonb_set(landing, '{picks}',
        (landing->'picks') || jsonb_build_object(uid::text, jsonb_build_object('x', landing_x, 'y', landing_y)))
        where code = p_code returning * into game;
      changed := true;
    end if;
  end if;

  if (game.vote->>'endsAt')::bigint <= now_ms then
    update fw_online_private.sessions set vote = null, revision = revision + 1,
      vote_result = jsonb_build_object('id', vote->'id', 'passed', false, 'timeout', true)
      where code = p_code returning * into game;
    changed := true;
  end if;

  if changed then
    perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'state_changed',
      'body', jsonb_build_object('matchId', game.manifest->>'matchId')), 'fw_online_v1', 'room:' || p_code, true);
  end if;

  if p_kind in ('landing_loaded', 'landing_pick') then
    if p_kind = 'landing_pick' and (game.landing is null or game.landing->>'closed' = 'true') then
      return jsonb_build_object('error', 'Faza lądowania już się zakończyła.');
    end if;
    return jsonb_build_object('landing', game.landing, 'serverNow', now_ms);
  end if;

  if p_kind in ('vote_start', 'vote_cast') then
    if game.landing->>'closed' = 'false' or (select count(*) from jsonb_each(game.ready)) <>
        jsonb_array_length(game.manifest->'players') then
      return jsonb_build_object('error', 'Poczekaj na rozpoczęcie meczu.');
    end if;
    if p_kind = 'vote_start' then
      vote_type := p_body->>'type';
      target := p_body->>'target';
      if vote_type is null or vote_type not in ('speed', 'pause')
         or (vote_type = 'speed' and (target is null or target not in ('slow','normal','fast','super','ultra') or target = game.speed))
      then raise exception 'invalid_online_message' using errcode = '22023'; end if;
      if game.vote is not null then return jsonb_build_object('error', 'Głosowanie już trwa.'); end if;
      if coalesce((game.vote_cooldowns->>vote_type)::bigint, 0) > now_ms then
        return jsonb_build_object('error', 'Odczekaj do końca przerwy między głosowaniami.');
      end if;
      update fw_online_private.sessions set revision = revision + 1,
        vote_cooldowns = vote_cooldowns || jsonb_build_object(vote_type, now_ms + 120000),
        vote = jsonb_build_object('id', revision + 1, 'type', vote_type,
          'target', case when vote_type = 'speed' then to_jsonb(target) else to_jsonb(not paused) end,
          'endsAt', now_ms + 15000, 'ballots', '{}'::jsonb,
          'total', jsonb_array_length(manifest->'players'), 'tick', tick)
        where code = p_code returning * into game;
    else
      if game.vote is null or p_body->>'voteId' is distinct from game.vote->>'id' then
        return jsonb_build_object('error', 'To głosowanie już się zakończyło.');
      end if;
      if jsonb_typeof(p_body->'yes') is distinct from 'boolean'
      then raise exception 'invalid_online_message' using errcode = '22023'; end if;
      if game.vote->'ballots' ? uid::text then return '{}'::jsonb; end if;
      game.vote := jsonb_set(game.vote, '{ballots}', (game.vote->'ballots') || jsonb_build_object(uid::text, p_body->'yes'));
      select count(*) filter (where value = 'true'::jsonb), count(*) filter (where value = 'false'::jsonb)
        into yes_count, no_count from jsonb_each(game.vote->'ballots');
      majority := (game.vote->>'total')::integer / 2 + 1;
      if yes_count >= majority or no_count > (game.vote->>'total')::integer - majority then
        if yes_count >= majority and game.vote->>'type' = 'speed' then game.speed := game.vote->>'target'; end if;
        if yes_count >= majority and game.vote->>'type' = 'pause' then game.paused := (game.vote->>'target')::boolean; end if;
        game.vote_result := jsonb_build_object('id', game.vote->'id', 'passed', yes_count >= majority);
        game.vote := null;
      end if;
      update fw_online_private.sessions set vote = game.vote, vote_result = game.vote_result,
        speed = game.speed, paused = game.paused, revision = revision + 1 where code = p_code returning * into game;
    end if;
    perform realtime.send(jsonb_build_object('senderId', uid, 'kind', 'state_changed',
      'body', jsonb_build_object('matchId', game.manifest->>'matchId')), 'fw_online_v1', 'room:' || p_code, true);
    return '{}'::jsonb;
  end if;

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
      'landing', game.landing, 'serverNow', now_ms,
      'control', jsonb_build_object('speed', game.speed, 'paused', game.paused or game.vote is not null,
        'basePaused', game.paused, 'revision', game.revision, 'vote', game.vote,
        'voteResult', game.vote_result, 'cooldowns', game.vote_cooldowns),
      'frames', coalesce((select jsonb_agg(item.frame order by item.previous_tick) from (
        select f.previous_tick, f.frame from fw_online_private.frames f
        where f.code = p_code and f.previous_tick >= coalesce((p_body->>'tick')::bigint, 0)
        order by f.previous_tick limit 96
      ) item), '[]'::jsonb)
    );
  end if;

  if game.landing->>'closed' = 'false' and p_kind in ('ready','frame','command','control') then
    return null;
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
    if game.manifest->'rulesVersion' = '18'::jsonb or game.vote is not null then
      raise exception 'online_vote_required' using errcode = '42501';
    end if;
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
    if game.paused or game.vote is not null or (select count(*) from fw_online_private.commands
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
  if game.paused or game.vote is not null or (select count(*) from jsonb_each(game.ready)) <>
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
