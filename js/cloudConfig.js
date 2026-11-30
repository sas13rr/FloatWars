/**
 * Konfiguracja opcjonalnej chmury Supabase (REST API przez fetch) dla FloatWars.
 *
 * Domyślnie SUPABASE_URL i SUPABASE_ANON_KEY pozostają puste — gra działa wówczas
 * w 100% automatycznie na izolowanej bazie lokalnej (localStorage) przypisanej do konta.
 * Po wklejeniu danych swojego projektu Supabase aplikacja od razu przełącza konta i zapisy na chmurę.
 *
 * ============================================================================
 * GOTOWY SKRYPT SQL DO WKLEJENIA W SUPABASE SQL EDITOR:
 * ============================================================================
 *
 * CREATE TABLE IF NOT EXISTS public.fw_accounts (
 *   login TEXT PRIMARY KEY CHECK (char_length(login) BETWEEN 3 AND 20),
 *   password_hash TEXT NOT NULL,
 *   created_at TIMESTAMPTZ NOT NULL DEFAULT now()
 * );
 *
 * CREATE TABLE IF NOT EXISTS public.fw_saves (
 *   id TEXT PRIMARY KEY,
 *   owner_login TEXT NOT NULL REFERENCES public.fw_accounts(login) ON DELETE CASCADE,
 *   lobby_code TEXT,
 *   mode TEXT NOT NULL CHECK (mode IN ('solo', 'lobby')),
 *   title TEXT NOT NULL,
 *   map_id TEXT NOT NULL,
 *   elapsed_seconds NUMERIC NOT NULL DEFAULT 0,
 *   control_pct NUMERIC NOT NULL DEFAULT 0,
 *   payload JSONB NOT NULL,
 *   updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
 * );
 *
 * CREATE INDEX IF NOT EXISTS idx_fw_saves_owner_updated
 *   ON public.fw_saves (owner_login, updated_at DESC);
 *
 * -- Uwaga dot. bezpieczeństwa (RLS):
 * -- Jeśli używasz bezpośredniego klucza anon w czystym kliencie, włącz RLS
 * -- lub dodaj funkcje RPC do logowania i autoryzacji tokenem sesyjnym.
 * ALTER TABLE public.fw_accounts ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE public.fw_saves ENABLE ROW LEVEL SECURITY;
 * ============================================================================
 */

export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';
export const ONLINE_SOON_LABEL = 'Online – w przyszłym patchu';
export const LOCAL_LOBBY_LABEL = 'Tryb lokalny (gra w jednej przeglądarce)';

export const CLOUD_TABLES = Object.freeze({
  accounts: 'fw_accounts',
  saves: 'fw_saves',
});

export function isCloudConfigured(url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY) {
  return (
    typeof url === 'string' &&
    typeof anonKey === 'string' &&
    url.trim().startsWith('https://') &&
    anonKey.trim().length > 16
  );
}

export function getCloudStatusInfo(url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY) {
  const configured = isCloudConfigured(url, anonKey);
  return {
    configured,
    isCloud: configured,
    mode: configured ? 'cloud' : 'local',
    label: configured ? 'Chmura Supabase: Połączono' : 'Tryb lokalny',
  };
}

export function buildSupabaseHeaders(anonKey = SUPABASE_ANON_KEY, extra = {}) {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}
