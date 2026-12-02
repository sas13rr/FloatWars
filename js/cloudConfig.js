/**
 * Opcjonalna chmura FloatWars. Uzupełnij .env.local na podstawie .env.example.
 * Supabase Auth obsługuje hasła i sesje. RPC fw_register_profile tworzy lub
 * odczytuje profil zweryfikowanego użytkownika. Loginy FloatWars mają osobną
 * przestrzeń technicznych adresów @login.floatwars.example. Włącz Email
 * i rejestrację w Supabase Auth, bez potwierdzania tych adresów.
 *
 * Poniższa migracja obejmuje tabele, prywatne kanały room:<CODE> oraz Postgres
 * Changes dla metadanych pokoju dostępnych jego zalogowanym członkom.
 * Zastępuje wcześniejszy skrypt SQL Realtime z komentarza w onlineClient.js.
 * Na współdzielonym projekcie wyklucz adresy FloatWars z triggerów rejestracji
 * innych aplikacji. Jeśli istnieje stary schemat z password_hash, skrypt
 * zachowuje go w prywatnym schemacie fw_legacy. Administrator może przypisać
 * stare zapisy po potwierdzeniu tożsamości. Payload zachowuje swój format.
 *
 * begin;
 * create schema if not exists fw_legacy;
 * revoke all on schema fw_legacy from public, anon, authenticated;
 * do $$
 * begin
 *   if exists (
 *     select 1 from information_schema.columns
 *     where table_schema = 'public' and table_name = 'fw_accounts' and column_name = 'password_hash'
 *   ) then
 *     if to_regclass('public.fw_saves') is not null then
 *       alter table public.fw_saves enable row level security;
 *       revoke all on public.fw_saves from public, anon, authenticated;
 *       alter table public.fw_saves set schema fw_legacy;
 *     end if;
 *     alter table public.fw_accounts enable row level security;
 *     revoke all on public.fw_accounts from public, anon, authenticated;
 *     alter table public.fw_accounts set schema fw_legacy;
 *   end if;
 * end $$;
 *
 * Poniższe definicje bazowe kont rozszerza migracja floatwars_profiles_16 (nicki do 36 znaków i obecność gości).
 *
 * create table if not exists public.fw_accounts (
 *   id uuid primary key references auth.users(id) on delete cascade,
 *   login text not null check (login ~ '^[A-Za-z0-9_.-]{3,20}$'),
 *   login_key text generated always as (lower(login)) stored unique
 * );
 *
 * create table if not exists public.fw_lobbies (
 *   code text primary key check (code ~ '^[A-Z]{8}$'),
 *   host_id uuid not null references public.fw_accounts(id) on delete cascade,
 *   members uuid[] not null,
 *   save_mode text not null check (save_mode in ('host', 'vote')),
 *   max_players integer not null check (max_players between 2 and 100),
 *   ballot jsonb,
 *   seed bigint check (seed between 0 and 4294967295),
 *   status text not null default 'waiting' check (status in ('waiting', 'running')),
 *   settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
 *   check (host_id = any (members) and cardinality(members) <= max_players)
 * );
 *
 * alter table public.fw_lobbies
 *   add column if not exists seed bigint check (seed between 0 and 4294967295),
 *   add column if not exists status text not null default 'waiting' check (status in ('waiting', 'running')),
 *   add column if not exists settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object');
 *
 * create table if not exists public.fw_saves (
 *   id text primary key,
 *   account_id uuid not null default auth.uid() references public.fw_accounts(id) on delete cascade,
 *   host_id uuid references public.fw_accounts(id) on delete set null,
 *   lobby_code text,
 *   mode text not null check (mode in ('solo', 'lobby')),
 *   title text not null check (char_length(title) <= 60),
 *   map_id text not null,
 *   elapsed_seconds numeric not null default 0,
 *   control_pct numeric not null default 0,
 *   payload jsonb not null check (jsonb_typeof(payload) = 'object'),
 *   updated_at timestamptz not null default now(),
 *   check ((mode = 'solo' and lobby_code is null)
 *          or (mode = 'lobby' and lobby_code is not null and lobby_code ~ '^[A-Z]{8}$'))
 * );
 * do $$
 * begin
 *   if exists (
 *     select 1 from information_schema.columns
 *       where table_schema = 'public' and table_name = 'fw_saves' and column_name = 'owner_id'
 *   ) then
 *     alter table public.fw_saves rename column owner_id to account_id;
 *     if to_regclass('public.fw_saves_account_updated_idx') is null then
 *       alter index if exists public.fw_saves_owner_updated_idx rename to fw_saves_account_updated_idx;
 *     end if;
 *   end if;
 * end $$;
 * alter table public.fw_saves add column if not exists host_id uuid
 *   references public.fw_accounts(id) on delete set null;
 * create index if not exists fw_saves_account_updated_idx on public.fw_saves (account_id, updated_at desc);
 * create index if not exists fw_saves_host_updated_idx on public.fw_saves (host_id, updated_at desc)
 *   where host_id is not null;
 * create index if not exists fw_saves_lobby_code_idx on public.fw_saves (lobby_code) where lobby_code is not null;
 * create index if not exists fw_lobbies_host_id_idx on public.fw_lobbies (host_id);
 *
 * alter table public.fw_accounts enable row level security;
 * alter table public.fw_saves enable row level security;
 * alter table public.fw_lobbies enable row level security;
 * revoke all on public.fw_accounts, public.fw_lobbies, public.fw_saves from public, anon, authenticated;
 * grant select on public.fw_accounts to authenticated;
 * grant select (code, host_id, seed, status, settings) on public.fw_lobbies to authenticated;
 * drop policy if exists fw_read_member_rooms on public.fw_lobbies;
 * create policy fw_read_member_rooms on public.fw_lobbies for select to authenticated
 *   using ((select auth.uid()) = any(members));
 * grant select, insert, delete on public.fw_saves to authenticated;
 * grant update (id, mode, title, map_id, elapsed_seconds, control_pct, payload, updated_at)
 *   on public.fw_saves to authenticated;
 * drop policy if exists fw_own_profile on public.fw_accounts;
 * create policy fw_own_profile on public.fw_accounts for select to authenticated using (id = (select auth.uid()));
 * drop policy if exists fw_read_own_saves on public.fw_saves;
 * create policy fw_read_own_saves on public.fw_saves for select to authenticated using ((select auth.uid()) in (account_id, host_id));
 * drop policy if exists fw_delete_own_saves on public.fw_saves;
 * create policy fw_delete_own_saves on public.fw_saves for delete to authenticated using ((select auth.uid()) in (account_id, host_id));
 * drop policy if exists fw_insert_solo on public.fw_saves;
 * create policy fw_insert_solo on public.fw_saves for insert to authenticated
 *   with check (account_id = (select auth.uid()) and mode = 'solo' and lobby_code is null and host_id is null);
 * drop policy if exists fw_update_solo on public.fw_saves;
 * create policy fw_update_solo on public.fw_saves for update to authenticated
 *   using (account_id = (select auth.uid()) and mode = 'solo')
 *   with check (account_id = (select auth.uid()) and mode = 'solo' and lobby_code is null and host_id is null);
 * drop policy if exists fw_update_lobby on public.fw_saves;
 * create policy fw_update_lobby on public.fw_saves for update to authenticated
 *   using (mode = 'lobby' and (select auth.uid()) in (account_id, host_id))
 *   with check (mode = 'lobby' and (select auth.uid()) in (account_id, host_id));
 *
 * create schema if not exists fw_online_private;
 * revoke all on schema fw_online_private from public, anon, authenticated;
 * grant usage on schema fw_online_private to authenticated;
 *
 * create or replace function fw_online_private.fw_register_profile(p_login text)
 * returns text language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   result text;
 * begin
 *   if uid is null or p_login is null or p_login !~ '^[A-Za-z0-9_.-]{3,20}$'
 *      or coalesce(auth.jwt()->>'email', '') <>
 *         'u' || encode(convert_to(lower(p_login), 'UTF8'), 'hex') || '@login.floatwars.example'
 *   then raise exception 'invalid_profile' using errcode = '42501'; end if;
 *   insert into public.fw_accounts (id, login) values (uid, p_login) on conflict (id) do nothing;
 *   select login into result from public.fw_accounts where id = uid;
 *   return result;
 * end $$;
 *
 * create or replace function fw_online_private.fw_lobby_status(p_code text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 *   vote_status text;
 *   players jsonb;
 *   yes_count integer;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code;
 *   if uid is null or not found or not (uid = any (room.members))
 *   then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   select jsonb_agg(jsonb_build_object('id', a.id, 'nick', a.login) order by m.position)
 *     into players from unnest(room.members) with ordinality as m(id, position)
 *     join public.fw_accounts a on a.id = m.id;
 *   vote_status := room.ballot->>'status';
 *   if vote_status = 'pending' and (room.ballot->>'expires_at')::timestamptz <= now()
 *   then vote_status := 'rejected'; end if;
 *   select count(*) into yes_count from jsonb_each(room.ballot->'votes') v where v.value = 'true'::jsonb;
 *   return jsonb_build_object(
 *     'code', room.code, 'host_id', room.host_id, 'save_mode', room.save_mode,
 *     'max_players', room.max_players, 'players', players, 'seed', room.seed,
 *     'status', room.status, 'settings', room.settings,
 *     'vote', case when room.ballot is not null then jsonb_build_object(
 *       'id', room.ballot->>'id', 'status', vote_status, 'yes', yes_count,
 *       'total', jsonb_array_length(room.ballot->'eligible'),
 *       'eligible', (room.ballot->'eligible') ? uid::text,
 *       'voted', (room.ballot->'votes') ? uid::text
 *     ) end
 *   );
 * end $$;
 *
 * create or replace function fw_online_private.fw_host_lobby(p_code text, p_save_mode text, p_max_players integer)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare uid uuid := auth.uid();
 * begin
 *   if uid is null then raise exception 'login_required' using errcode = '42501'; end if;
 *   insert into public.fw_lobbies as room (code, host_id, members, save_mode, max_players, settings)
 *     values (p_code, uid, array[uid], p_save_mode, p_max_players,
 *             jsonb_build_object('saveMode', p_save_mode, 'maxPlayers', p_max_players))
 *   on conflict (code) do update
 *     set save_mode = case when room.ballot->>'status' = 'pending'
 *                              and (room.ballot->>'expires_at')::timestamptz > now()
 *                          then room.save_mode else excluded.save_mode end,
 *         max_players = greatest(cardinality(room.members), excluded.max_players),
 *         settings = room.settings || jsonb_build_object(
 *           'saveMode', case when room.ballot->>'status' = 'pending'
 *                            and (room.ballot->>'expires_at')::timestamptz > now()
 *                       then room.save_mode else excluded.save_mode end,
 *           'maxPlayers', greatest(cardinality(room.members), excluded.max_players)
 *         )
 *     where room.host_id = uid;
 *   if not found then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   return fw_online_private.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function fw_online_private.fw_join_lobby(p_code text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or not exists (select 1 from public.fw_accounts where id = uid)
 *   then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   if not (uid = any (room.members)) then
 *     if room.status <> 'waiting' then raise exception 'room_running' using errcode = '22023'; end if;
 *     if cardinality(room.members) >= room.max_players
 *     then raise exception 'room_full' using errcode = '22023'; end if;
 *     update public.fw_lobbies set members = array_append(members, uid) where code = p_code;
 *   end if;
 *   return fw_online_private.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function fw_online_private.fw_leave_lobby(p_code text)
 * returns void language plpgsql security definer set search_path = '' as $$
 * declare uid uuid := auth.uid();
 * begin
 *   delete from public.fw_lobbies where code = p_code and host_id = uid;
 *   update public.fw_lobbies set members = array_remove(members, uid)
 *     where code = p_code and uid = any (members);
 * end $$;
 *
 * create or replace function fw_online_private.fw_store_lobby_snapshot(p_code text, p_owner uuid, p_save jsonb)
 * returns text language plpgsql security definer set search_path = '' as $$
 * declare new_id text := 'fw_lobby_' || gen_random_uuid()::text;
 * begin
 *   insert into public.fw_saves (id, account_id, host_id, lobby_code, mode, title, map_id, elapsed_seconds, control_pct, payload)
 *     values (new_id, p_owner, (select host_id from public.fw_lobbies where code = p_code),
 *             p_code, 'lobby', p_save->>'title', p_save->>'map_id',
 *             (p_save->>'elapsed_seconds')::numeric, (p_save->>'control_pct')::numeric, p_save->'payload');
 *   return new_id;
 * end $$;
 *
 * create or replace function fw_online_private.fw_save_lobby(p_code text, p_save jsonb)
 * returns text language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or room.host_id <> uid or room.save_mode <> 'host'
 *   then raise exception 'host_save_only' using errcode = '42501'; end if;
 *   return fw_online_private.fw_store_lobby_snapshot(p_code, uid, p_save);
 * end $$;
 *
 * create or replace function fw_online_private.fw_start_save_vote(p_code text, p_save jsonb)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or not (uid = any (room.members)) or room.save_mode <> 'vote'
 *   then raise exception 'vote_unavailable' using errcode = '42501'; end if;
 *   if room.ballot->>'status' = 'pending' and (room.ballot->>'expires_at')::timestamptz > now()
 *   then return fw_online_private.fw_lobby_status(p_code); end if;
 *   if coalesce(char_length(p_save->>'title'), 61) > 60 or nullif(p_save->>'map_id', '') is null
 *      or jsonb_typeof(p_save->'payload') is distinct from 'object'
 *      or jsonb_typeof(p_save->'elapsed_seconds') is distinct from 'number'
 *      or jsonb_typeof(p_save->'control_pct') is distinct from 'number'
 *   then raise exception 'invalid_save' using errcode = '22023'; end if;
 *   update public.fw_lobbies set ballot = jsonb_build_object(
 *     'id', gen_random_uuid(), 'status', 'pending', 'expires_at', now() + interval '90 seconds',
 *     'owner', uid, 'eligible', to_jsonb(room.members), 'votes', '{}'::jsonb, 'save', p_save
 *   ) where code = p_code;
 *   return fw_online_private.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function fw_online_private.fw_cast_save_vote(p_code text, p_vote_id text, p_approve boolean)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 *   votes jsonb;
 *   total integer;
 *   yes_count integer;
 *   no_count integer;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or room.ballot->>'id' is distinct from p_vote_id
 *      or room.ballot->>'status' is distinct from 'pending'
 *      or (room.ballot->>'expires_at')::timestamptz <= now()
 *      or not (uid = any (room.members))
 *      or not ((room.ballot->'eligible') ? uid::text) or p_approve is null
 *   then raise exception 'vote_unavailable' using errcode = '42501'; end if;
 *   votes := room.ballot->'votes';
 *   if votes ? uid::text then return fw_online_private.fw_lobby_status(p_code); end if;
 *   votes := votes || jsonb_build_object(uid::text, p_approve);
 *   room.ballot := jsonb_set(room.ballot, '{votes}', votes);
 *   total := jsonb_array_length(room.ballot->'eligible');
 *   select count(*) filter (where value = 'true'::jsonb), count(*) filter (where value = 'false'::jsonb)
 *     into yes_count, no_count from jsonb_each(votes);
 *   if yes_count * 2 > total then
 *     perform fw_online_private.fw_store_lobby_snapshot(p_code, (room.ballot->>'owner')::uuid, room.ballot->'save');
 *     room.ballot := (room.ballot - 'save') || '{"status":"approved"}'::jsonb;
 *   elsif no_count * 2 >= total then
 *     room.ballot := (room.ballot - 'save') || '{"status":"rejected"}'::jsonb;
 *   end if;
 *   update public.fw_lobbies set ballot = room.ballot where code = p_code;
 *   return fw_online_private.fw_lobby_status(p_code);
 * end $$;
 *
 * revoke all on function fw_online_private.fw_store_lobby_snapshot(text, uuid, jsonb)
 *   from public, anon, authenticated;
 *
 * create or replace function public.fw_register_profile(p_login text)
 * returns text language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_register_profile(p_login);
 * $$;
 * revoke all on function public.fw_register_profile(text) from public, anon, authenticated;
 * grant execute on function public.fw_register_profile(text) to authenticated;
 * revoke all on function fw_online_private.fw_register_profile(text) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_register_profile(text) to authenticated;
 *
 * create or replace function public.fw_lobby_status(p_code text)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_lobby_status(p_code);
 * $$;
 * revoke all on function public.fw_lobby_status(text) from public, anon, authenticated;
 * grant execute on function public.fw_lobby_status(text) to authenticated;
 * revoke all on function fw_online_private.fw_lobby_status(text) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_lobby_status(text) to authenticated;
 *
 * create or replace function public.fw_host_lobby(p_code text, p_save_mode text, p_max_players integer)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_host_lobby(p_code, p_save_mode, p_max_players);
 * $$;
 * revoke all on function public.fw_host_lobby(text, text, integer) from public, anon, authenticated;
 * grant execute on function public.fw_host_lobby(text, text, integer) to authenticated;
 * revoke all on function fw_online_private.fw_host_lobby(text, text, integer) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_host_lobby(text, text, integer) to authenticated;
 *
 * create or replace function public.fw_join_lobby(p_code text)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_join_lobby(p_code);
 * $$;
 * revoke all on function public.fw_join_lobby(text) from public, anon, authenticated;
 * grant execute on function public.fw_join_lobby(text) to authenticated;
 * revoke all on function fw_online_private.fw_join_lobby(text) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_join_lobby(text) to authenticated;
 *
 * create or replace function public.fw_leave_lobby(p_code text)
 * returns void language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_leave_lobby(p_code);
 * $$;
 * revoke all on function public.fw_leave_lobby(text) from public, anon, authenticated;
 * grant execute on function public.fw_leave_lobby(text) to authenticated;
 * revoke all on function fw_online_private.fw_leave_lobby(text) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_leave_lobby(text) to authenticated;
 *
 * create or replace function public.fw_save_lobby(p_code text, p_save jsonb)
 * returns text language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_save_lobby(p_code, p_save);
 * $$;
 * revoke all on function public.fw_save_lobby(text, jsonb) from public, anon, authenticated;
 * grant execute on function public.fw_save_lobby(text, jsonb) to authenticated;
 * revoke all on function fw_online_private.fw_save_lobby(text, jsonb) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_save_lobby(text, jsonb) to authenticated;
 *
 * create or replace function public.fw_start_save_vote(p_code text, p_save jsonb)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_start_save_vote(p_code, p_save);
 * $$;
 * revoke all on function public.fw_start_save_vote(text, jsonb) from public, anon, authenticated;
 * grant execute on function public.fw_start_save_vote(text, jsonb) to authenticated;
 * revoke all on function fw_online_private.fw_start_save_vote(text, jsonb) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_start_save_vote(text, jsonb) to authenticated;
 *
 * create or replace function public.fw_cast_save_vote(p_code text, p_vote_id text, p_approve boolean)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.fw_cast_save_vote(p_code, p_vote_id, p_approve);
 * $$;
 * revoke all on function public.fw_cast_save_vote(text, text, boolean) from public, anon, authenticated;
 * grant execute on function public.fw_cast_save_vote(text, text, boolean) to authenticated;
 * revoke all on function fw_online_private.fw_cast_save_vote(text, text, boolean) from public, anon, authenticated;
 * grant execute on function fw_online_private.fw_cast_save_vote(text, text, boolean) to authenticated;
 *
 * create or replace function fw_online_private.is_member(p_topic text)
 * returns boolean language sql stable security definer set search_path = '' as $$
 *   select exists (
 *     select 1 from public.fw_lobbies l
 *     where p_topic ~ '^room:[A-Z]{8}$' and l.code = substring(p_topic from 6)
 *       and (select auth.uid()) = any(l.members)
 *   );
 * $$;
 * revoke all on function fw_online_private.is_member(text) from public, anon, authenticated;
 * grant execute on function fw_online_private.is_member(text) to authenticated;
 *
 * drop policy if exists fw_realtime_read on realtime.messages;
 * create policy fw_realtime_read on realtime.messages for select to authenticated
 *   using (extension in ('presence', 'broadcast')
 *     and (select fw_online_private.is_member(realtime.topic())));
 * drop policy if exists fw_realtime_presence on realtime.messages;
 * create policy fw_realtime_presence on realtime.messages for insert to authenticated
 *   with check (extension = 'presence'
 *     and (select fw_online_private.is_member(realtime.topic())));
 *
 * create or replace function fw_online_private.relay(p_code text, p_kind text, p_body jsonb)
 * returns void language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   if uid is null or p_kind is null or p_kind not in ('start','ready','frame','command','hash')
 *      or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 65536
 *   then raise exception 'invalid_online_message' using errcode = '22023'; end if;
 *   select * into room from public.fw_lobbies where code = p_code;
 *   if not found or not (uid = any(room.members))
 *      or (p_kind in ('start','frame') and uid <> room.host_id)
 *   then raise exception 'online_access_denied' using errcode = '42501'; end if;
 *   if p_kind = 'start' then
 *     if jsonb_typeof(p_body->'seed') is distinct from 'number'
 *        or (p_body->>'seed') !~ '^[0-9]{1,10}$'
 *        or (p_body->>'seed')::bigint > 4294967295
 *        or jsonb_typeof(p_body->'settings') is distinct from 'object'
 *        or coalesce(p_body->>'mapId', '') !~ '^[a-z0-9-]{1,60}$'
 *        or coalesce(p_body->>'matchId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 *     then raise exception 'invalid_online_start' using errcode = '22023'; end if;
 *     update public.fw_lobbies
 *     set seed = (p_body->>'seed')::bigint, status = 'running',
 *         settings = settings || jsonb_build_object(
 *           'matchId', p_body->>'matchId', 'mapId', p_body->>'mapId',
 *           'botCount', p_body->'settings'->'botCount', 'nationCount', p_body->'settings'->'nationCount',
 *           'difficulty', p_body->'settings'->'difficulty', 'gameSpeed', p_body->'settings'->'gameSpeed',
 *           'seasonsEnabled', p_body->'settings'->'seasonsEnabled'
 *         )
 *     where code = p_code and status = 'waiting' and host_id = uid;
 *     if not found then raise exception 'room_running' using errcode = '22023'; end if;
 *   elsif room.status <> 'running' or room.settings->>'matchId' is distinct from p_body->>'matchId'
 *   then raise exception 'invalid_online_match' using errcode = '22023'; end if;
 *   perform realtime.send(
 *     jsonb_build_object('senderId', uid, 'kind', p_kind, 'body', p_body),
 *     'fw_online_v1', 'room:' || room.code, true
 *   );
 * end $$;
 * revoke all on function fw_online_private.relay(text, text, jsonb) from public, anon, authenticated;
 * grant execute on function fw_online_private.relay(text, text, jsonb) to authenticated;
 *
 * create or replace function public.fw_online_broadcast(p_code text, p_kind text, p_body jsonb)
 * returns void language sql security invoker set search_path = '' as $$
 *   select fw_online_private.relay(p_code, p_kind, p_body);
 * $$;
 * revoke all on function public.fw_online_broadcast(text, text, jsonb) from public, anon, authenticated;
 * grant execute on function public.fw_online_broadcast(text, text, jsonb) to authenticated;
 *
 * do $$
 * begin
 *   if not exists (
 *     select 1 from pg_publication_tables
 *       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'fw_lobbies'
 *   ) then
 *     alter publication supabase_realtime add table public.fw_lobbies (code, host_id, seed, status, settings);
 *   end if;
 * end $$;
 * commit;
 */

/**
 * D3 — uruchom po D2. Wznowienie przez zaproszenie zapisanych uczestników.
 * begin;
 * create or replace function fw_online_private.open_saved_lobby(p_save_id text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   saved public.fw_saves;
 *   roster jsonb;
 *   player_ids jsonb;
 *   roster_size integer;
 *   resume_tick numeric;
 *   mode text;
 *   slots integer;
 *   room_settings jsonb;
 * begin
 *   select * into saved from public.fw_saves where id = p_save_id;
 *   if uid is null or not found or saved.mode <> 'lobby'
 *      or coalesce(saved.host_id, saved.account_id) <> uid
 *   then raise exception 'saved_lobby_host_only' using errcode = '42501'; end if;
 *
 *   roster := coalesce(saved.payload->'online'->'players', saved.payload->'lobby'->'players');
 *   if jsonb_typeof(roster) is distinct from 'array' or roster->0->>'id' is distinct from uid::text
 *   then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
 *   roster_size := jsonb_array_length(roster);
 *   if roster_size not between 2 and 100
 *      or exists (select 1 from jsonb_array_elements(roster) p
 *        where coalesce(p->>'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
 *      or roster_size <> (select count(distinct p->>'id') from jsonb_array_elements(roster) p)
 *      or (select count(*) from public.fw_accounts a where roster @> jsonb_build_array(jsonb_build_object('id', a.id))) <> roster_size
 *      or coalesce(saved.payload->>'seed', '') !~ '^[0-9]{1,10}$'
 *      or (saved.payload->>'seed')::bigint > 4294967295
 *      or coalesce(saved.payload->>'elapsedSeconds', '') !~ '^[0-9]+([.][0-9]+)?$'
 *   then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
 *
 *   if saved.payload->'online' ? 'tick' then
 *     if coalesce(saved.payload->'online'->>'tick', '') !~ '^[0-9]{1,10}$'
 *     then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
 *     resume_tick := (saved.payload->'online'->>'tick')::numeric;
 *   else
 *     resume_tick := round((saved.payload->>'elapsedSeconds')::numeric * 20);
 *   end if;
 *   if resume_tick not between 0 and 2147483647 then
 *     raise exception 'invalid_saved_lobby' using errcode = '22023';
 *   end if;
 *   select jsonb_agg(p->>'id' order by position) into player_ids
 *     from jsonb_array_elements(roster) with ordinality as players(p, position);
 *   mode := case when saved.payload->'lobby'->'settings'->>'saveMode' = 'host' then 'host' else 'vote' end;
 *   slots := roster_size;
 *   room_settings := jsonb_build_object(
 *     'saveId', saved.id, 'savedPlayers', player_ids, 'resumeTick', resume_tick,
 *     'saveFingerprint', md5(saved.payload::text), 'mapId', saved.map_id,
 *     'maxPlayers', slots, 'saveMode', mode
 *   );
 *   insert into public.fw_lobbies as room (code, host_id, members, save_mode, max_players, seed, settings)
 *     values (saved.lobby_code, uid, array[uid], mode, slots, (saved.payload->>'seed')::bigint, room_settings)
 *     on conflict (code) do update set settings = room.settings
 *     where room.host_id = uid and room.status = 'waiting' and room.settings->>'saveId' = saved.id
 *       and room.settings->>'saveFingerprint' = room_settings->>'saveFingerprint';
 *   if not found then raise exception 'saved_lobby_code_busy' using errcode = '22023'; end if;
 *   return fw_online_private.fw_lobby_status(saved.lobby_code);
 * end $$;
 *
 * create or replace function fw_online_private.saved_lobby_checkpoint(p_code text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 *   saved public.fw_saves;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code;
 *   if uid is null or not found or not (uid = any(room.members))
 *      or not ((room.settings->'savedPlayers') ? uid::text) or not (room.settings ? 'saveId')
 *   then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   select * into saved from public.fw_saves where id = room.settings->>'saveId'
 *     and mode = 'lobby' and lobby_code = p_code and coalesce(host_id, account_id) = room.host_id;
 *   if not found or md5(saved.payload::text) is distinct from room.settings->>'saveFingerprint'
 *   then raise exception 'saved_lobby_changed' using errcode = '22023'; end if;
 *   return jsonb_build_object('id', saved.id, 'map_id', saved.map_id,
 *     'lobby_code', saved.lobby_code, 'payload', saved.payload);
 * end $$;
 *
 * create or replace function public.fw_open_saved_lobby(p_save_id text)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.open_saved_lobby(p_save_id);
 * $$;
 * create or replace function public.fw_saved_lobby_checkpoint(p_code text)
 * returns jsonb language sql security invoker set search_path = '' as $$
 *   select fw_online_private.saved_lobby_checkpoint(p_code);
 * $$;
 * revoke all on function public.fw_open_saved_lobby(text), public.fw_saved_lobby_checkpoint(text),
 *   fw_online_private.open_saved_lobby(text), fw_online_private.saved_lobby_checkpoint(text)
 *   from public, anon, authenticated;
 * grant execute on function public.fw_open_saved_lobby(text), public.fw_saved_lobby_checkpoint(text),
 *   fw_online_private.open_saved_lobby(text), fw_online_private.saved_lobby_checkpoint(text)
 *   to authenticated;
 *
 * create policy fw_realtime_diagnostics_read on realtime.messages for select to anon, authenticated
 *   using (extension = 'broadcast' and (select realtime.topic()) = 'floatwars:diagnostics');
 *
 * create or replace function fw_online_private.fw_join_lobby(p_code text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or not exists (select 1 from public.fw_accounts where id = uid)
 *   then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   if not (uid = any (room.members)) then
 *     if room.settings ? 'saveId' and not ((room.settings->'savedPlayers') ? uid::text)
 *     then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *     if room.status <> 'waiting' then raise exception 'room_running' using errcode = '22023'; end if;
 *     if cardinality(room.members) >= room.max_players
 *     then raise exception 'room_full' using errcode = '22023'; end if;
 *     update public.fw_lobbies set members = array_append(members, uid) where code = p_code;
 *   end if;
 *   return fw_online_private.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function fw_online_private.relay(p_code text, p_kind text, p_body jsonb)
 * returns void language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   if uid is null or p_kind is null or p_kind not in ('start','ready','frame','command','hash')
 *      or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text) > 65536
 *   then raise exception 'invalid_online_message' using errcode = '22023'; end if;
 *   select * into room from public.fw_lobbies where code = p_code;
 *   if not found or not (uid = any(room.members))
 *      or (p_kind in ('start','frame') and uid <> room.host_id)
 *   then raise exception 'online_access_denied' using errcode = '42501'; end if;
 *   if p_kind = 'start' then
 *     if room.settings ? 'saveId' then
 *       if p_body->>'saveId' is distinct from room.settings->>'saveId'
 *          or p_body->>'tick' is distinct from room.settings->>'resumeTick'
 *          or p_body->>'seed' is distinct from room.seed::text
 *          or p_body->>'mapId' is distinct from room.settings->>'mapId'
 *          or jsonb_typeof(p_body->'players') is distinct from 'array'
 *       then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
 *       if (select jsonb_agg(player->>'id' order by position)
 *           from jsonb_array_elements(p_body->'players') with ordinality as roster(player, position))
 *           is distinct from room.settings->'savedPlayers'
 *       then raise exception 'invalid_saved_lobby' using errcode = '22023'; end if;
 *     elsif p_body ? 'saveId' then
 *       raise exception 'invalid_saved_lobby' using errcode = '22023';
 *     end if;
 *     if jsonb_typeof(p_body->'seed') is distinct from 'number'
 *        or (p_body->>'seed') !~ '^[0-9]{1,10}$'
 *        or (p_body->>'seed')::bigint > 4294967295
 *        or jsonb_typeof(p_body->'settings') is distinct from 'object'
 *        or coalesce(p_body->>'mapId', '') !~ '^[a-z0-9-]{1,60}$'
 *        or coalesce(p_body->>'matchId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 *     then raise exception 'invalid_online_start' using errcode = '22023'; end if;
 *     update public.fw_lobbies
 *     set seed = (p_body->>'seed')::bigint, status = 'running',
 *         settings = settings || jsonb_build_object(
 *           'matchId', p_body->>'matchId', 'mapId', p_body->>'mapId',
 *           'botCount', p_body->'settings'->'botCount', 'nationCount', p_body->'settings'->'nationCount',
 *           'difficulty', p_body->'settings'->'difficulty', 'gameSpeed', p_body->'settings'->'gameSpeed',
 *           'seasonsEnabled', p_body->'settings'->'seasonsEnabled'
 *         )
 *     where code = p_code and status = 'waiting' and host_id = uid;
 *     if not found then raise exception 'room_running' using errcode = '22023'; end if;
 *   elsif room.status <> 'running' or room.settings->>'matchId' is distinct from p_body->>'matchId'
 *   then raise exception 'invalid_online_match' using errcode = '22023'; end if;
 *   perform realtime.send(
 *     jsonb_build_object('senderId', uid, 'kind', p_kind, 'body', p_body),
 *     'fw_online_v1', 'room:' || room.code, true
 *   );
 * end $$;
 * commit;
 */

export const SUPABASE_URL = (import.meta.env?.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = (import.meta.env?.VITE_SUPABASE_ANON_KEY || '').trim();
export const ONLINE_SOON_LABEL = 'Online – w przyszłym patchu';
export const LOCAL_LOBBY_LABEL = 'Tryb lokalny (gra w jednej przeglądarce)';

export const CLOUD_TABLES = Object.freeze({ saves: 'fw_saves' });

export function isCloudConfigured(url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY) {
  try {
    const endpoint = new URL(url);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (endpoint.protocol !== 'https:' && !(loopback && endpoint.protocol === 'http:')) return false;
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return false;
    const key = String(anonKey || '').trim();
    if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) return true;
    const jwt = /^[\w-]+\.([\w-]+)\.[\w-]+$/.exec(key);
    return Boolean(jwt && JSON.parse(atob(jwt[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon');
  } catch {
    return false;
  }
}

export function getCloudStatusInfo(url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY) {
  const configured = isCloudConfigured(url, anonKey);
  return {
    configured,
    isCloud: configured,
    mode: configured ? 'cloud' : 'local',
    label: configured ? 'Chmura Supabase' : 'Tryb lokalny',
  };
}

export function buildSupabaseHeaders(anonKey = SUPABASE_ANON_KEY, extra = {}) {
  return {
    apikey: anonKey,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export function getBrowserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
