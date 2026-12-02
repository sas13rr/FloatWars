create function fw_online_private.fw_guard_lobby_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'waiting' and
      (new.status, new.members, new.host_id, new.max_players, new.save_mode, new.settings->'fwOptions', new.settings->'saveId')
      is distinct from
      (old.status, old.members, old.host_id, old.max_players, old.save_mode, old.settings->'fwOptions', old.settings->'saveId') then
    new.settings := new.settings || jsonb_build_object('fwReady', '[]'::jsonb,
      'fwRevision', coalesce((old.settings->>'fwRevision')::int, 0) + 1);
  end if;
  if old.status = 'waiting' and new.status = 'running' and (
      cardinality(old.members) < 2 or exists (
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
end $$;

create function fw_online_private.fw_broadcast_lobby_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'waiting' and (new.settings->'fwStateVersion') is distinct from (old.settings->'fwStateVersion') then
    perform realtime.send(jsonb_build_object('kind', 'lobby_status', 'body', jsonb_build_object('code', new.code)),
      'fw_online_v1', 'room:' || new.code, true);
  end if;
  return null;
end $$;

create function fw_online_private.fw_validate_start_roster() returns trigger
language plpgsql security definer set search_path = '' as $$
declare room public.fw_lobbies;
begin
  select * into room from public.fw_lobbies where code = new.code;
  if cardinality(room.members) <> jsonb_array_length(coalesce(room.settings->'fwReady', '[]'::jsonb)) + 1 then
    raise exception 'fw_players_not_ready' using errcode = '22023';
  end if;
  if not (room.settings ? 'saveId') and
     (((new.manifest->'settings') || jsonb_build_object('mapId', new.manifest->'mapId'))
       is distinct from ((room.settings->'fwOptions') - 'visibility')) then
    raise exception 'fw_lobby_settings_changed' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger fw_guard_lobby_ready before update on public.fw_lobbies
for each row execute function fw_online_private.fw_guard_lobby_ready();
create trigger fw_broadcast_lobby_ready after update on public.fw_lobbies
for each row execute function fw_online_private.fw_broadcast_lobby_ready();
create trigger fw_validate_start_roster before insert on fw_online_private.sessions
for each row execute function fw_online_private.fw_validate_start_roster();

create function fw_online_private.fw_set_lobby_ready(p_code text, p_ready boolean, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies;
  current_ready jsonb;
begin
  select * into room from public.fw_lobbies where code = p_code for update;
  if uid is null or not found or uid = room.host_id or not (uid = any(room.members)) or room.status <> 'waiting'
      or room.opened_at <= now() - interval '120 minutes' or p_ready is null then
    raise exception 'room_unavailable' using errcode = '42501';
  end if;
  if p_revision is distinct from coalesce((room.settings->>'fwRevision')::int, 0)
     or not (room.settings ? 'fwOptions' or room.settings ? 'saveId') then
    raise exception 'fw_lobby_settings_changed' using errcode = '22023';
  end if;
  current_ready := coalesce(room.settings->'fwReady', '[]'::jsonb) - uid::text;
  if p_ready then current_ready := current_ready || jsonb_build_array(uid::text); end if;
  update public.fw_lobbies set settings = settings || jsonb_build_object('fwReady', current_ready) where code = p_code;
  return fw_online_private.fw_lobby_status(p_code);
end $$;

create function fw_online_private.fw_set_lobby_options(p_code text, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_options) is distinct from 'object' or octet_length(p_options::text) > 1024
    or coalesce(p_options->>'mapId', '') !~ '^[a-z0-9-]{1,60}$'
    or coalesce(p_options->>'botCount', '') !~ '^[0-9]{1,3}$'
    or coalesce(p_options->>'nationCount', '') !~ '^[0-9]{1,2}$'
    or coalesce(p_options->>'difficulty', '') not in ('peaceful','balanced','hard','impossible')
    or coalesce(p_options->>'gameSpeed', '') not in ('slow','normal','fast','super','ultra')
    or jsonb_typeof(p_options->'seasonsEnabled') is distinct from 'boolean'
    or coalesce(p_options->>'visibility', '') not in ('public','private') then
      raise exception 'fw_lobby_settings_changed' using errcode = '22023';
  end if;
  update public.fw_lobbies set settings = settings || jsonb_build_object('fwOptions', p_options)
    where code = p_code and status = 'waiting' and host_id = (select auth.uid())
      and opened_at > now() - interval '120 minutes' and not (settings ? 'saveId');
  if not found then raise exception 'room_unavailable' using errcode = '42501'; end if;
  return fw_online_private.fw_lobby_status(p_code);
end $$;

create function public.fw_set_lobby_ready(p_code text, p_ready boolean, p_revision integer) returns jsonb
language sql set search_path = '' as $$
  select fw_online_private.fw_set_lobby_ready(p_code, p_ready, p_revision);
$$;
create function public.fw_set_lobby_options(p_code text, p_options jsonb) returns jsonb
language sql set search_path = '' as $$
  select fw_online_private.fw_set_lobby_options(p_code, p_options);
$$;
revoke all on function fw_online_private.fw_guard_lobby_ready(), fw_online_private.fw_broadcast_lobby_ready(),
  fw_online_private.fw_validate_start_roster(), fw_online_private.fw_set_lobby_ready(text,boolean,integer),
  fw_online_private.fw_set_lobby_options(text,jsonb), public.fw_set_lobby_ready(text,boolean,integer),
  public.fw_set_lobby_options(text,jsonb) from public, anon, authenticated;
grant execute on function fw_online_private.fw_set_lobby_ready(text,boolean,integer),
  fw_online_private.fw_set_lobby_options(text,jsonb), public.fw_set_lobby_ready(text,boolean,integer),
  public.fw_set_lobby_options(text,jsonb) to authenticated;
notify pgrst, 'reload schema';
