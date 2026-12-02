alter table fw_online_private.sessions add column fw_photo_flags jsonb;

-- Stały zestaw zdjęć dla wszystkich klientów. Nie trafia do cyklicznej synchronizacji meczu.
create function fw_online_private.fw_snapshot_match_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.manifest->'profilePhotoSnapshot' = 'true'::jsonb then
    select coalesce(jsonb_object_agg(a.id::text, a.flag), '{}'::jsonb) into new.fw_photo_flags
    from public.fw_accounts a
    join jsonb_array_elements(new.manifest->'players') as player(entry)
      on a.id::text = player.entry->>'id'
    where a.flag ? 'image';
  end if;
  return new;
end $$;

create trigger fw_snapshot_match_photos before insert on fw_online_private.sessions
for each row execute function fw_online_private.fw_snapshot_match_photos();
revoke all on function fw_online_private.fw_snapshot_match_photos() from public, anon, authenticated;

create function fw_online_private.fw_match_photo_flags(p_code text, p_match_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select s.fw_photo_flags
  from fw_online_private.sessions s join public.fw_lobbies l on l.code = s.code
  where s.code = p_code and s.manifest->>'matchId' = p_match_id
    and (select auth.uid()) = any(l.members)
    and (s.manifest->'players') @> jsonb_build_array(jsonb_build_object('id', (select auth.uid())::text));
$$;
create function public.fw_match_photo_flags(p_code text, p_match_id text) returns jsonb
language sql stable set search_path = '' as $$
  select fw_online_private.fw_match_photo_flags(p_code, p_match_id);
$$;
revoke all on function fw_online_private.fw_match_photo_flags(text, text),
  public.fw_match_photo_flags(text, text) from public, anon, authenticated;
grant execute on function fw_online_private.fw_match_photo_flags(text, text),
  public.fw_match_photo_flags(text, text) to authenticated;
notify pgrst, 'reload schema';
