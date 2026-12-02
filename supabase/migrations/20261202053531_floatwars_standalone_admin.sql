create table fw_online_private.fw_admin_gate_attempts (
  singleton boolean primary key check (singleton),
  opened_at timestamptz not null,
  failures integer not null
);
alter table fw_online_private.fw_admin_gate_attempts enable row level security;
revoke all on fw_online_private.fw_admin_gate_attempts from public, anon, authenticated;
insert into fw_online_private.fw_admin_gate_attempts values (true, now(), 0);

create or replace function fw_online_private.fw_admin_verify(p_admin_pass text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  attempt_time timestamptz := clock_timestamp();
  gate fw_online_private.fw_admin_gate_attempts;
  expected text;
begin
  if p_admin_pass is null or octet_length(p_admin_pass) not between 1 and 72 then return false; end if;
  select * into gate from fw_online_private.fw_admin_gate_attempts where singleton for update;
  if gate.opened_at <= attempt_time - interval '1 minute' then
    gate.opened_at := attempt_time;
    gate.failures := 0;
  end if;
  if gate.failures >= 15 then return false; end if;
  select password_hash into expected from fw_online_private.fw_admin_secret where singleton;
  if expected is not null and extensions.crypt(p_admin_pass, expected) = expected then return true; end if;
  update fw_online_private.fw_admin_gate_attempts
    set opened_at = gate.opened_at, failures = gate.failures + 1 where singleton;
  return false;
end $$;

create function fw_online_private.fw_admin_set_player_nickname(p_admin_pass text, p_account_id uuid, p_new_nickname text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  saved_flag jsonb;
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if p_new_nickname is null or p_new_nickname !~ '^[A-Za-z0-9_.-]{3,20}$' then
    raise exception 'invalid_nickname' using errcode = '22023';
  end if;
  begin
    update public.fw_accounts set nickname = p_new_nickname, flag_version = gen_random_uuid()
      where id = p_account_id returning flag into saved_flag;
  exception when unique_violation then
    raise exception 'nickname_taken' using errcode = '23505';
  end;
  if not found then return false; end if;
  perform realtime.send(
    jsonb_build_object('accountId', p_account_id, 'username', p_new_nickname, 'flag', saved_flag),
    'flag_updated', 'fw:live-profile-updates', true
  );
  return true;
end $$;
revoke all on function fw_online_private.fw_admin_set_player_nickname(text, uuid, text) from public, anon, authenticated;

-- Publiczne wejścia mają dostęp wyłącznie do funkcji chronionych hasłem w prywatnym schemacie.
alter function public.fw_admin_verify(text) security definer;
alter function public.fw_admin_get_overview(text) security definer;
alter function public.fw_admin_set_player_flag(text, uuid, jsonb) security definer;
alter function public.fw_admin_reset_password(text, uuid, text) security definer;
create function public.fw_admin_set_player_nickname(p_admin_pass text, p_account_id uuid, p_new_nickname text)
returns boolean language sql security definer set search_path = '' as $$
  select fw_online_private.fw_admin_set_player_nickname(p_admin_pass, p_account_id, p_new_nickname);
$$;
revoke all on function public.fw_admin_set_player_nickname(text, uuid, text) from public;
grant execute on function public.fw_admin_verify(text), public.fw_admin_get_overview(text),
  public.fw_admin_set_player_flag(text, uuid, jsonb), public.fw_admin_reset_password(text, uuid, text),
  public.fw_admin_set_player_nickname(text, uuid, text) to anon, authenticated;

create or replace function fw_online_private.fw_lobby_flags(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'flag', a.flag,
    'username', coalesce(a.nickname, a.login)) order by a.id), '[]'::jsonb)
  from public.fw_lobbies r join public.fw_accounts a on a.id = any(r.members)
  where r.code = p_code and (select auth.uid()) = any(r.members)
    and r.status in ('waiting','running') and r.opened_at > now() - interval '120 minutes';
$$;

notify pgrst, 'reload schema';
