-- Kanał tylko do odczytu dla zalogowanych graczy. Nadawcą jest zapis flagi przez RPC.
create policy fw_live_profile_read on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'fw:live-profile-updates');

create policy fw_live_profile_server_only on realtime.messages
  as restrictive for insert to anon, authenticated
  with check ((select realtime.topic()) is distinct from 'fw:live-profile-updates');

create or replace function fw_online_private.fw_admin_set_player_flag(p_admin_pass text, p_account_id uuid, p_flag jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  player_login text;
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false) then return false; end if;
  update public.fw_accounts set flag = p_flag, flag_version = gen_random_uuid()
    where id = p_account_id returning login into player_login;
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
      'nickname', a.login, 'flag', a.flag) order by a.login_key), '[]'::jsonb) from public.fw_accounts a),
    'lobbies', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'host_id', r.host_id,
      'status', r.status, 'opened_at', r.opened_at, 'max_players', r.max_players,
      'player_count', cardinality(r.members)) order by r.opened_at desc, r.code), '[]'::jsonb)
      from public.fw_lobbies r where r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes'),
    'reset_available', to_regprocedure('public.fw_admin_reset_password(text,uuid,text)') is not null
  );
end $$;
