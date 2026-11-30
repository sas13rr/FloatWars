/**
 * Opcjonalna chmura FloatWars. Uzupełnij .env.local na podstawie .env.example.
 * W Supabase Auth włącz logowanie e-mailem i hasłem oraz wyłącz potwierdzanie
 * adresu. FloatWars używa technicznych adresów @login.floatwars.example, żeby
 * zachować logowanie nickiem. Projekt powinien być przeznaczony dla FloatWars.
 *
 * Skrypt do uruchomienia w Supabase SQL Editor przed włączeniem chmury.
 * Jeśli istnieje stary schemat z password_hash, skrypt zachowuje go w prywatnym
 * schemacie fw_legacy. Administrator może po potwierdzeniu tożsamości przypisać
 * stare zapisy z fw_legacy.fw_saves do UUID nowego konta, kopiując payload bez
 * zmian. Stare skróty haseł nie służą do logowania w Supabase Auth.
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
 *   check (host_id = any (members) and cardinality(members) <= max_players)
 * );
 *
 * create table if not exists public.fw_saves (
 *   id text primary key,
 *   owner_id uuid not null default auth.uid() references public.fw_accounts(id) on delete cascade,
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
 * create index if not exists fw_saves_owner_updated_idx on public.fw_saves (owner_id, updated_at desc);
 *
 * alter table public.fw_accounts enable row level security;
 * alter table public.fw_saves enable row level security;
 * alter table public.fw_lobbies enable row level security;
 * revoke all on public.fw_accounts, public.fw_lobbies, public.fw_saves from public, anon, authenticated;
 * grant select on public.fw_accounts to authenticated;
 * grant select, insert, update, delete on public.fw_saves to authenticated;
 * drop policy if exists fw_own_profile on public.fw_accounts;
 * create policy fw_own_profile on public.fw_accounts for select to authenticated using (id = (select auth.uid()));
 * drop policy if exists fw_read_own_saves on public.fw_saves;
 * create policy fw_read_own_saves on public.fw_saves for select to authenticated using (owner_id = (select auth.uid()));
 * drop policy if exists fw_delete_own_saves on public.fw_saves;
 * create policy fw_delete_own_saves on public.fw_saves for delete to authenticated using (owner_id = (select auth.uid()));
 * drop policy if exists fw_insert_solo on public.fw_saves;
 * create policy fw_insert_solo on public.fw_saves for insert to authenticated
 *   with check (owner_id = (select auth.uid()) and mode = 'solo' and lobby_code is null);
 * drop policy if exists fw_update_solo on public.fw_saves;
 * create policy fw_update_solo on public.fw_saves for update to authenticated
 *   using (owner_id = (select auth.uid()) and mode = 'solo')
 *   with check (owner_id = (select auth.uid()) and mode = 'solo' and lobby_code is null);
 *
 * create or replace function public.fw_register_profile(p_login text)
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
 * create or replace function public.fw_lobby_status(p_code text)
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
 *     'max_players', room.max_players, 'players', players,
 *     'vote', case when room.ballot is not null then jsonb_build_object(
 *       'id', room.ballot->>'id', 'status', vote_status, 'yes', yes_count,
 *       'total', jsonb_array_length(room.ballot->'eligible'),
 *       'eligible', (room.ballot->'eligible') ? uid::text,
 *       'voted', (room.ballot->'votes') ? uid::text
 *     ) end
 *   );
 * end $$;
 *
 * create or replace function public.fw_host_lobby(p_code text, p_save_mode text, p_max_players integer)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare uid uuid := auth.uid();
 * begin
 *   if uid is null then raise exception 'login_required' using errcode = '42501'; end if;
 *   insert into public.fw_lobbies as room (code, host_id, members, save_mode, max_players)
 *     values (p_code, uid, array[uid], p_save_mode, p_max_players)
 *   on conflict (code) do update
 *     set save_mode = case when room.ballot->>'status' = 'pending'
 *                              and (room.ballot->>'expires_at')::timestamptz > now()
 *                          then room.save_mode else excluded.save_mode end,
 *         max_players = greatest(cardinality(room.members), excluded.max_players)
 *     where room.host_id = uid;
 *   if not found then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   return public.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function public.fw_join_lobby(p_code text)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or not exists (select 1 from public.fw_accounts where id = uid)
 *   then raise exception 'room_unavailable' using errcode = '42501'; end if;
 *   if not (uid = any (room.members)) then
 *     if cardinality(room.members) >= room.max_players
 *     then raise exception 'room_full' using errcode = '22023'; end if;
 *     update public.fw_lobbies set members = array_append(members, uid) where code = p_code;
 *   end if;
 *   return public.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function public.fw_leave_lobby(p_code text)
 * returns void language plpgsql security definer set search_path = '' as $$
 * declare uid uuid := auth.uid();
 * begin
 *   delete from public.fw_lobbies where code = p_code and host_id = uid;
 *   update public.fw_lobbies set members = array_remove(members, uid)
 *     where code = p_code and uid = any (members);
 * end $$;
 *
 * create or replace function public.fw_store_lobby_snapshot(p_code text, p_owner uuid, p_save jsonb)
 * returns text language plpgsql security definer set search_path = '' as $$
 * declare new_id text := 'fw_lobby_' || gen_random_uuid()::text;
 * begin
 *   insert into public.fw_saves (id, owner_id, lobby_code, mode, title, map_id, elapsed_seconds, control_pct, payload)
 *     values (new_id, p_owner, p_code, 'lobby', p_save->>'title', p_save->>'map_id',
 *             (p_save->>'elapsed_seconds')::numeric, (p_save->>'control_pct')::numeric, p_save->'payload');
 *   return new_id;
 * end $$;
 *
 * create or replace function public.fw_save_lobby(p_code text, p_save jsonb)
 * returns text language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or room.host_id <> uid or room.save_mode <> 'host'
 *   then raise exception 'host_save_only' using errcode = '42501'; end if;
 *   return public.fw_store_lobby_snapshot(p_code, uid, p_save);
 * end $$;
 *
 * create or replace function public.fw_start_save_vote(p_code text, p_save jsonb)
 * returns jsonb language plpgsql security definer set search_path = '' as $$
 * declare
 *   uid uuid := auth.uid();
 *   room public.fw_lobbies;
 * begin
 *   select * into room from public.fw_lobbies where code = p_code for update;
 *   if uid is null or not found or not (uid = any (room.members)) or room.save_mode <> 'vote'
 *   then raise exception 'vote_unavailable' using errcode = '42501'; end if;
 *   if room.ballot->>'status' = 'pending' and (room.ballot->>'expires_at')::timestamptz > now()
 *   then return public.fw_lobby_status(p_code); end if;
 *   if coalesce(char_length(p_save->>'title'), 61) > 60 or nullif(p_save->>'map_id', '') is null
 *      or jsonb_typeof(p_save->'payload') is distinct from 'object'
 *      or jsonb_typeof(p_save->'elapsed_seconds') is distinct from 'number'
 *      or jsonb_typeof(p_save->'control_pct') is distinct from 'number'
 *   then raise exception 'invalid_save' using errcode = '22023'; end if;
 *   update public.fw_lobbies set ballot = jsonb_build_object(
 *     'id', gen_random_uuid(), 'status', 'pending', 'expires_at', now() + interval '90 seconds',
 *     'owner', uid, 'eligible', to_jsonb(room.members), 'votes', '{}'::jsonb, 'save', p_save
 *   ) where code = p_code;
 *   return public.fw_lobby_status(p_code);
 * end $$;
 *
 * create or replace function public.fw_cast_save_vote(p_code text, p_vote_id text, p_approve boolean)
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
 *   if votes ? uid::text then return public.fw_lobby_status(p_code); end if;
 *   votes := votes || jsonb_build_object(uid::text, p_approve);
 *   room.ballot := jsonb_set(room.ballot, '{votes}', votes);
 *   total := jsonb_array_length(room.ballot->'eligible');
 *   select count(*) filter (where value = 'true'::jsonb), count(*) filter (where value = 'false'::jsonb)
 *     into yes_count, no_count from jsonb_each(votes);
 *   if yes_count * 2 > total then
 *     perform public.fw_store_lobby_snapshot(p_code, (room.ballot->>'owner')::uuid, room.ballot->'save');
 *     room.ballot := (room.ballot - 'save') || '{"status":"approved"}'::jsonb;
 *   elsif no_count * 2 >= total then
 *     room.ballot := (room.ballot - 'save') || '{"status":"rejected"}'::jsonb;
 *   end if;
 *   update public.fw_lobbies set ballot = room.ballot where code = p_code;
 *   return public.fw_lobby_status(p_code);
 * end $$;
 *
 * revoke execute on function public.fw_store_lobby_snapshot(text, uuid, jsonb) from public, anon, authenticated;
 * revoke execute on function public.fw_register_profile(text), public.fw_lobby_status(text),
 *   public.fw_host_lobby(text, text, integer), public.fw_join_lobby(text), public.fw_leave_lobby(text), public.fw_save_lobby(text, jsonb),
 *   public.fw_start_save_vote(text, jsonb), public.fw_cast_save_vote(text, text, boolean)
 *   from public, anon, authenticated;
 * grant execute on function public.fw_register_profile(text), public.fw_lobby_status(text),
 *   public.fw_host_lobby(text, text, integer), public.fw_join_lobby(text), public.fw_leave_lobby(text), public.fw_save_lobby(text, jsonb),
 *   public.fw_start_save_vote(text, jsonb), public.fw_cast_save_vote(text, text, boolean)
 *   to authenticated;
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
