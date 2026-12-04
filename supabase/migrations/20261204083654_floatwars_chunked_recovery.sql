create table fw_online_private.recovery_uploads (
  code text primary key references fw_online_private.sessions(code) on delete cascade,
  transfer_id uuid not null,
  total_chunks integer not null check (total_chunks between 1 and 191),
  meta jsonb not null
);

create table fw_online_private.recovery_parts (
  code text not null references fw_online_private.recovery_uploads(code) on delete cascade,
  chunk_idx integer not null check (chunk_idx between 0 and 190),
  data text not null check (octet_length(data) between 4 and 22000),
  primary key (code, chunk_idx)
);

alter table fw_online_private.recovery_uploads enable row level security;
alter table fw_online_private.recovery_parts enable row level security;
revoke all on fw_online_private.recovery_uploads, fw_online_private.recovery_parts from public, anon, authenticated;

create function fw_online_private.fw_online_recovery_chunks(p_code text, p_kind text, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  room public.fw_lobbies%rowtype;
  game fw_online_private.sessions%rowtype;
  upload fw_online_private.recovery_uploads%rowtype;
  transfer uuid;
  chunk integer;
  parts integer;
  header jsonb;
  complete text;
  accepted jsonb;
begin
  if uid is null or p_kind is null or p_kind not in ('meta','read_part','begin','store_part')
      or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 24000 then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  select * into room from public.fw_lobbies where code = p_code;
  if not found or (uid = any(room.members)) is not true or
      (p_kind in ('begin','store_part') and uid <> room.host_id) then
    raise exception 'online_access_denied' using errcode = '42501';
  end if;
  select * into game from fw_online_private.sessions where code = p_code;
  if not found or room.opened_at <= now() - interval '120 minutes' or room.status not in ('running','closed') or
      game.manifest->>'matchId' is distinct from p_body->>'matchId' or game.landing->>'closed' = 'false' or
      ((game.manifest->'players') @> jsonb_build_array(jsonb_build_object('id', uid::text))) is not true then
    return null;
  end if;
  if p_kind = 'meta' then
    return game.fw_recovery_snapshot - 'data';
  end if;
  if coalesce(p_body->>'transferId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  transfer := (p_body->>'transferId')::uuid;
  if p_kind in ('read_part','store_part') then
    if coalesce(p_body->>'chunkIdx','') !~ '^[0-9]{1,3}$' then
      raise exception 'invalid_online_message' using errcode = '22023';
    end if;
    chunk := (p_body->>'chunkIdx')::integer;
  end if;

  if p_kind = 'read_part' then
    header := game.fw_recovery_snapshot;
    if header->>'transferId' is distinct from transfer::text or
        chunk >= coalesce((header->>'totalChunks')::integer, 0) then return null; end if;
    return jsonb_build_object('transferId', transfer, 'chunkIdx', chunk, 'totalChunks', header->'totalChunks',
      'data', substr(header->>'data', 1 + chunk * 22000, 22000));
  end if;
  if room.status <> 'running' then return null; end if;
  if coalesce(p_body->>'totalChunks','') !~ '^[0-9]{1,3}$' then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  parts := (p_body->>'totalChunks')::integer;
  if parts not between 1 and 191 then raise exception 'invalid_online_message' using errcode = '22023'; end if;

  if p_kind = 'begin' then
    header := p_body->'meta';
    if jsonb_typeof(header) is distinct from 'object' or octet_length(header::text) > 1024 or
        header->>'matchId' is distinct from p_body->>'matchId' then
      raise exception 'invalid_online_message' using errcode = '22023';
    end if;
    -- Serialize concurrent publications for this room, without locking the turn table.
    perform pg_advisory_xact_lock(hashtext('fw_recovery_transfer'), hashtext(p_code));
    delete from fw_online_private.recovery_uploads where code = p_code;
    insert into fw_online_private.recovery_uploads(code, transfer_id, total_chunks, meta)
      values (p_code, transfer, parts, header || jsonb_build_object('transferId', transfer, 'totalChunks', parts));
    return jsonb_build_object('accepted', true);
  end if;

  if chunk >= parts or jsonb_typeof(p_body->'data') is distinct from 'string' or
      (p_body->>'data') !~ '^[A-Za-z0-9+/]+={0,2}$' or
      length(p_body->>'data') not between 4 and 22000 or length(p_body->>'data') % 4 <> 0 or
      (chunk <> parts - 1 and length(p_body->>'data') <> 22000) then
    raise exception 'invalid_online_message' using errcode = '22023';
  end if;
  select * into upload from fw_online_private.recovery_uploads where code = p_code for update;
  if not found or upload.transfer_id <> transfer or upload.total_chunks <> parts or
      upload.meta->>'matchId' is distinct from p_body->>'matchId' then
    return jsonb_build_object('accepted', game.fw_recovery_snapshot->>'transferId' = transfer::text);
  end if;
  insert into fw_online_private.recovery_parts(code, chunk_idx, data) values (p_code, chunk, p_body->>'data')
    on conflict (code, chunk_idx) do nothing;
  if (select count(*) from fw_online_private.recovery_parts where code = p_code) = parts then
    select string_agg(data, '' order by chunk_idx) into complete from fw_online_private.recovery_parts where code = p_code;
    accepted := fw_online_private.fw_online_recovery(p_code, 'store_snapshot', upload.meta || jsonb_build_object('data', complete));
    delete from fw_online_private.recovery_uploads where code = p_code;
    return jsonb_build_object('accepted', accepted is not null);
  end if;
  return jsonb_build_object('accepted', true);
end $$;

create function public.fw_online_recovery_chunks(p_code text, p_kind text, p_body jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select fw_online_private.fw_online_recovery_chunks(p_code, p_kind, p_body);
$$;

revoke all on function public.fw_online_recovery_chunks(text,text,jsonb),
  fw_online_private.fw_online_recovery_chunks(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.fw_online_recovery_chunks(text,text,jsonb),
  fw_online_private.fw_online_recovery_chunks(text,text,jsonb) to authenticated;
