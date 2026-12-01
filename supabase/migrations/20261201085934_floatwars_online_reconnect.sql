begin;

alter table public.fw_lobbies add column opened_at timestamptz not null default now();
alter table public.fw_lobbies drop constraint fw_lobbies_status_check;
alter table public.fw_lobbies add constraint fw_lobbies_status_check
  check (status in ('waiting', 'running', 'closed'));
create index fw_lobbies_opened_idx on public.fw_lobbies (opened_at) where status <> 'closed';

create table fw_online_private.sessions (
  code text primary key references public.fw_lobbies(code) on delete cascade,
  manifest jsonb not null,
  tick integer not null,
  ready jsonb not null default '{}',
  paused boolean not null default false,
  speed text not null,
  revision integer not null default 0,
  host_seen_at timestamptz not null default now()
);
create table fw_online_private.frames (
  code text not null references fw_online_private.sessions(code) on delete cascade,
  previous_tick integer not null,
  frame jsonb not null,
  primary key (code, previous_tick)
);
create table fw_online_private.commands (
  code text not null references fw_online_private.sessions(code) on delete cascade,
  sender uuid not null,
  id uuid not null,
  position bigint generated always as identity,
  player_id integer not null,
  command jsonb,
  primary key (code, sender, id)
);
create index fw_online_pending_commands_idx
  on fw_online_private.commands (code, player_id, position) where command is not null;
revoke all on fw_online_private.sessions, fw_online_private.frames, fw_online_private.commands
  from public, anon, authenticated;
alter table fw_online_private.sessions enable row level security;
alter table fw_online_private.frames enable row level security;
alter table fw_online_private.commands enable row level security;

create function fw_online_private.close_expired_rooms()
returns void language sql security definer set search_path = '' as $$
  update public.fw_lobbies set status = 'closed', ballot = null,
    settings = settings || '{"closedReason":"expired"}'::jsonb
  where status <> 'closed' and opened_at <= now() - interval '120 minutes';
  delete from fw_online_private.sessions s using public.fw_lobbies r
  where r.code = s.code and r.status = 'closed' and r.opened_at <= now() - interval '120 minutes';
$$;
revoke all on function fw_online_private.close_expired_rooms() from public, anon, authenticated;

create function fw_online_private.online_session(p_code text, p_kind text, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
       or coalesce(p_body->'settings'->>'gameSpeed', '') not in ('slow','normal','fast','super','ultra')
    then raise exception 'invalid_online_start' using errcode = '22023'; end if;
    select jsonb_agg(entry->>'id' order by position) into player_ids
      from jsonb_array_elements(p_body->'players') with ordinality as players(entry, position);
    if jsonb_array_length(player_ids) not between 2 and room.max_players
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
end $$;

create function public.fw_online_session(p_code text, p_kind text, p_body jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select fw_online_private.online_session(p_code, p_kind, p_body);
$$;
revoke all on function public.fw_online_session(text,text,jsonb),
  fw_online_private.online_session(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.fw_online_session(text,text,jsonb),
  fw_online_private.online_session(text,text,jsonb) to authenticated;

create or replace function fw_online_private.fw_leave_lobby(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  update public.fw_lobbies set status = 'closed', ballot = null,
    settings = settings || '{"closedReason":"host_left"}'::jsonb
    where code = p_code and host_id = uid and status <> 'closed';
  update public.fw_lobbies set members = array_remove(members, uid)
    where code = p_code and status = 'waiting' and uid = any(members);
end $$;

create or replace function fw_online_private.fw_join_lobby(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
begin
  select * into room from public.fw_lobbies where code = p_code for update;
  if uid is null or not found or room.status = 'closed'
     or room.opened_at <= now() - interval '120 minutes' or not exists (select 1 from public.fw_accounts where id = uid)
  then raise exception 'room_unavailable' using errcode = '42501'; end if;
  if not (uid = any (room.members)) then
    if room.settings ? 'saveId' and not ((room.settings->'savedPlayers') ? uid::text)
    then raise exception 'room_unavailable' using errcode = '42501'; end if;
    if room.status <> 'waiting' then raise exception 'room_running' using errcode = '22023'; end if;
    if cardinality(room.members) >= room.max_players
    then raise exception 'room_full' using errcode = '22023'; end if;
    update public.fw_lobbies set members = array_append(members, uid) where code = p_code;
  end if;
  return fw_online_private.fw_lobby_status(p_code);
end $$;

create or replace function fw_online_private.open_saved_lobby(p_save_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  saved public.fw_saves;
  roster jsonb;
  player_ids jsonb;
  roster_size integer;
  resume_tick numeric;
  mode text;
  slots integer;
  room_settings jsonb;
begin
  select * into saved from public.fw_saves where id = p_save_id;
  if uid is null or not found or saved.mode <> 'lobby'
     or coalesce(saved.host_id, saved.account_id) <> uid
  then raise exception 'saved_lobby_host_only' using errcode = '42501'; end if;

  roster := coalesce(saved.payload->'online'->'players', saved.payload->'lobby'->'players');
  if jsonb_typeof(roster) is distinct from 'array' or roster->0->>'id' is distinct from uid::text
  then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
  roster_size := jsonb_array_length(roster);
  if roster_size not between 2 and 100
     or exists (select 1 from jsonb_array_elements(roster) p
       where coalesce(p->>'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
     or roster_size <> (select count(distinct p->>'id') from jsonb_array_elements(roster) p)
     or (select count(*) from public.fw_accounts a where roster @> jsonb_build_array(jsonb_build_object('id', a.id))) <> roster_size
     or coalesce(saved.payload->>'seed', '') !~ '^[0-9]{1,10}$'
     or (saved.payload->>'seed')::bigint > 4294967295
     or coalesce(saved.payload->>'elapsedSeconds', '') !~ '^[0-9]+([.][0-9]+)?$'
  then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;

  if saved.payload->'online' ? 'tick' then
    if coalesce(saved.payload->'online'->>'tick', '') !~ '^[0-9]{1,10}$'
    then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
    resume_tick := (saved.payload->'online'->>'tick')::numeric;
  else
    resume_tick := round((saved.payload->>'elapsedSeconds')::numeric * 20);
  end if;
  if resume_tick not between 0 and 2147483647 then
    raise exception 'invalid_saved_lobby' using errcode = '22023';
  end if;
  select jsonb_agg(p->>'id' order by position) into player_ids
    from jsonb_array_elements(roster) with ordinality as players(p, position);
  mode := case when saved.payload->'lobby'->'settings'->>'saveMode' = 'host' then 'host' else 'vote' end;
  slots := roster_size;
  room_settings := jsonb_build_object(
    'saveId', saved.id, 'savedPlayers', player_ids, 'resumeTick', resume_tick,
    'saveFingerprint', md5(saved.payload::text), 'mapId', saved.map_id,
    'maxPlayers', slots, 'saveMode', mode
  );
  insert into public.fw_lobbies as room (code, host_id, members, save_mode, max_players, seed, settings)
    values (saved.lobby_code, uid, array[uid], mode, slots, (saved.payload->>'seed')::bigint, room_settings)
    on conflict (code) do update set settings = excluded.settings, status = 'waiting',
      members = case when room.status = 'waiting' and room.opened_at > now() - interval '120 minutes'
                     then room.members else excluded.members end,
      host_id = excluded.host_id, max_players = excluded.max_players, save_mode = excluded.save_mode,
      seed = excluded.seed, ballot = null,
      opened_at = case when room.status = 'closed' or room.opened_at <= now() - interval '120 minutes'
                       then now() else room.opened_at end
    where room.status = 'closed' or room.opened_at <= now() - interval '120 minutes'
       or (room.host_id = uid and room.status = 'waiting' and room.settings->>'saveId' = saved.id
           and room.settings->>'saveFingerprint' = room_settings->>'saveFingerprint');
  if not found then raise exception 'saved_lobby_code_busy' using errcode = '22023'; end if;
  delete from fw_online_private.sessions where code = saved.lobby_code;
  return fw_online_private.fw_lobby_status(saved.lobby_code);
end $$;

create or replace function fw_online_private.fw_save_lobby(p_code text, p_save jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
begin
  select * into room from public.fw_lobbies where code = p_code for update;
  if uid is null or not found or room.host_id <> uid or room.save_mode <> 'host'
     or room.status = 'closed' or room.opened_at <= now() - interval '120 minutes'
  then raise exception 'host_save_only' using errcode = '42501'; end if;
  return fw_online_private.fw_store_lobby_snapshot(p_code, uid, p_save);
end $$;

create or replace function fw_online_private.fw_start_save_vote(p_code text, p_save jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
begin
  select * into room from public.fw_lobbies where code = p_code for update;
  if uid is null or not found or room.host_id <> uid or room.save_mode <> 'vote'
     or room.status = 'closed' or room.opened_at <= now() - interval '120 minutes'
  then raise exception 'vote_unavailable' using errcode = '42501'; end if;
  if room.ballot->>'status' = 'pending' and (room.ballot->>'expires_at')::timestamptz > now()
  then return fw_online_private.fw_lobby_status(p_code); end if;
  if coalesce(char_length(p_save->>'title'), 61) > 60 or nullif(p_save->>'map_id', '') is null
     or jsonb_typeof(p_save->'payload') is distinct from 'object'
     or jsonb_typeof(p_save->'elapsed_seconds') is distinct from 'number'
     or jsonb_typeof(p_save->'control_pct') is distinct from 'number'
  then raise exception 'invalid_save' using errcode = '22023'; end if;
  update public.fw_lobbies set ballot = jsonb_build_object(
    'id', gen_random_uuid(), 'status', 'pending', 'expires_at', now() + interval '90 seconds',
    'owner', uid, 'eligible', to_jsonb(room.members), 'votes', '{}'::jsonb, 'save', p_save
  ) where code = p_code;
  return fw_online_private.fw_lobby_status(p_code);
end $$;


-- Oznacz także porzucone pokoje, w których nikt już nie wywołuje RPC.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('floatwars-expire-lobbies', '* * * * *',
  'select fw_online_private.close_expired_rooms()');

commit;
