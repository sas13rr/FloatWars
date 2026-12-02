create function fw_online_private.fw_valid_nickname(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_name = btrim(p_name) and p_name ~ '^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż0-9_. -]{3,36}$', false);
$$;
revoke all on function fw_online_private.fw_valid_nickname(text) from public, anon, authenticated;

alter table public.fw_accounts
  drop constraint fw_accounts_login_check,
  drop constraint fw_accounts_nickname_check,
  add constraint fw_accounts_login_check check (login = btrim(login) and login ~ '^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż0-9_. -]{3,36}$'),
  add constraint fw_accounts_nickname_check check (nickname is null or
    (nickname = btrim(nickname) and nickname ~ '^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż0-9_. -]{3,36}$'));

create or replace function fw_online_private.fw_register_profile(p_login text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  existing_login text;
  email_prefix text;
begin
  p_login := btrim(p_login);
  email_prefix := case when p_login ~ '^[A-Za-z0-9_.-]{3,20}$'
    then 'u' || encode(convert_to(lower(p_login), 'UTF8'), 'hex')
    else 'n' || left(encode(extensions.digest(convert_to(lower(p_login), 'UTF8'), 'sha256'), 'hex'), 60)
  end;
  if uid is null or not fw_online_private.fw_valid_nickname(p_login)
     or coalesce(auth.jwt()->>'email', '') <> email_prefix || '@login.floatwars.example'
  then raise exception 'invalid_profile' using errcode = '42501'; end if;
  select login into existing_login from public.fw_accounts where id = uid;
  if found then return existing_login; end if;

  insert into public.fw_accounts (id, login) values (uid, p_login)
    on conflict do nothing returning login into existing_login;
  if found then return existing_login; end if;

  -- Wybrany login może już służyć innej osobie jako nick. Nowe konto dostaje tymczasowy nick.
  insert into public.fw_accounts (id, login, nickname)
    values (uid, p_login, 'Gracz-' || left(replace(gen_random_uuid()::text, '-', ''), 14))
    on conflict (id) do nothing;
  select login into existing_login from public.fw_accounts where id = uid;
  return existing_login;
end $$;

create or replace function fw_online_private.fw_change_nickname(p_account_id uuid, p_password text, p_new_nickname text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_hash text;
begin
  if uid is null or uid is distinct from p_account_id then
    raise exception 'profile_unavailable' using errcode = '42501';
  end if;
  p_new_nickname := btrim(p_new_nickname);
  if not fw_online_private.fw_valid_nickname(p_new_nickname) then
    raise exception 'invalid_nickname' using errcode = '22023';
  end if;
  if p_password is null or octet_length(p_password) not between 1 and 72 then
    raise exception 'invalid_password' using errcode = '42501';
  end if;
  select u.encrypted_password into current_hash
    from public.fw_accounts a join auth.users u on u.id = a.id
    where a.id = uid for share of u;
  if current_hash is null or current_hash !~ '^\$2a\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
     or extensions.crypt(p_password, current_hash) is distinct from current_hash then
    raise exception 'invalid_password' using errcode = '42501';
  end if;
  begin
    update public.fw_accounts set nickname = p_new_nickname where id = uid;
  exception when unique_violation then
    raise exception 'nickname_taken' using errcode = '23505';
  end;
  return p_new_nickname;
end $$;

create or replace function fw_online_private.fw_admin_set_player_nickname(p_admin_pass text, p_account_id uuid, p_new_nickname text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  saved_flag jsonb;
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  p_new_nickname := btrim(p_new_nickname);
  if not fw_online_private.fw_valid_nickname(p_new_nickname) then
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

create policy fw_global_presence_read on realtime.messages
  for select to anon, authenticated
  using (extension = 'presence' and (select realtime.topic()) = 'fw:online-presence');
create policy fw_global_presence_track on realtime.messages
  for insert to anon, authenticated
  with check (extension = 'presence' and (select realtime.topic()) = 'fw:online-presence');
create policy fw_guest_profile_read on realtime.messages
  for select to anon
  using (extension = 'broadcast' and (select realtime.topic()) = 'fw:live-profile-updates');

create table fw_online_private.fw_guest_profile_edits (
  session_id uuid primary key,
  username text,
  flag jsonb,
  version uuid not null default gen_random_uuid(),
  expires_at timestamptz not null
);
alter table fw_online_private.fw_guest_profile_edits enable row level security;
revoke all on fw_online_private.fw_guest_profile_edits from public, anon, authenticated;
create index fw_guest_profile_edits_expiry on fw_online_private.fw_guest_profile_edits(expires_at);

create function public.fw_get_guest_profile_edit(p_session_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('username', username, 'flag', flag, 'version', version)
  from fw_online_private.fw_guest_profile_edits
  where session_id = p_session_id and expires_at > now();
$$;

create function public.fw_admin_edit_guest_profile(p_admin_pass text, p_session_id uuid,
    p_username text default null, p_flag jsonb default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not fw_online_private.fw_admin_verify(p_admin_pass) then return false; end if;
  if p_session_id is null or (p_username is null and p_flag is null) then return false; end if;
  p_username := btrim(p_username);
  if p_username is not null and not fw_online_private.fw_valid_nickname(p_username) then
    raise exception 'invalid_nickname' using errcode = '22023';
  end if;
  if p_flag is not null and not coalesce(fw_online_private.fw_valid_player_flag(p_flag), false) then return false; end if;
  delete from fw_online_private.fw_guest_profile_edits where expires_at <= now();
  insert into fw_online_private.fw_guest_profile_edits as edits(session_id, username, flag, expires_at)
  values (p_session_id, p_username, p_flag, now() + interval '2 hours')
  on conflict (session_id) do update set username = coalesce(excluded.username, edits.username),
    flag = coalesce(excluded.flag, edits.flag), version = gen_random_uuid(), expires_at = excluded.expires_at;
  perform realtime.send(jsonb_build_object('sessionId', p_session_id), 'guest_profile_updated', 'fw:live-profile-updates', true);
  return true;
end $$;

revoke all on function public.fw_get_guest_profile_edit(uuid),
  public.fw_admin_edit_guest_profile(text,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.fw_get_guest_profile_edit(uuid),
  public.fw_admin_edit_guest_profile(text,uuid,text,jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
