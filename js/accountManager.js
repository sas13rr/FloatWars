import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  CLOUD_TABLES,
  isCloudConfigured,
  getCloudStatusInfo,
  buildSupabaseHeaders,
} from './cloudConfig.js';

/**
 * Minimalistyczny system kont FloatWars (WYŁĄCZNIE Login + Hasło — bez e-maila i dodatkowych pól).
 * - Hasła są zawsze haszowane przez SHA-256 (Web Crypto API) z deterministyczną solą powiązaną z loginem.
 * - Gdy skonfigurowano SUPABASE_URL + SUPABASE_ANON_KEY: działa przez REST API Supabase (fetch).
 * - Gdy klucze są puste: automatyczny fallback na localStorage z pełnym zachowaniem sesji po F5.
 */

const STORAGE_KEYS = Object.freeze({
  accounts: 'floatwars.accounts.v1',
  session: 'floatwars.session.v1',
});

const LOGIN_REGEX = /^[a-zA-Z0-9_.-]{3,20}$/;

export function normalizeLogin(rawLogin) {
  return String(rawLogin || '').trim();
}

export function validateCredentials(rawLogin, rawPassword) {
  const login = normalizeLogin(rawLogin);
  const password = String(rawPassword || '');

  if (!LOGIN_REGEX.test(login)) {
    return {
      ok: false,
      error: 'Login musi mieć 3–20 znaków (litery, cyfry, _, ., -).',
    };
  }
  if (password.length < 4 || password.length > 64) {
    return {
      ok: false,
      error: 'Hasło musi mieć od 4 do 64 znaków.',
    };
  }
  return { ok: true, login, loginKey: login.toLowerCase(), password };
}

/**
 * Zwraca bezpieczny skrót SHA-256 (hex) hasła z solą konta (nigdy nie zapisuje hasła w postaci jawnej).
 */
export async function hashPassword(login, password) {
  const loginKey = normalizeLogin(login).toLowerCase();
  const payload = `floatwars:auth:v1:${loginKey}:${String(password || '')}`;
  const bytes = new TextEncoder().encode(payload);

  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    throw new Error('Brak wsparcia Web Crypto (SHA-256) w środowisku uruchomieniowym.');
  }

  const digestBuffer = await subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(digestBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class AccountManager {
  constructor({
    storage = typeof window !== 'undefined' ? window.localStorage : null,
    fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    supabaseUrl = SUPABASE_URL,
    supabaseAnonKey = SUPABASE_ANON_KEY,
  } = {}) {
    this.storage = storage;
    this.fetchImpl = fetchImpl;
    this.supabaseUrl = supabaseUrl;
    this.supabaseAnonKey = supabaseAnonKey;
    this.session = this.loadSession();
  }

  getCloudStatus() {
    return getCloudStatusInfo(this.supabaseUrl, this.supabaseAnonKey);
  }

  isCloudMode() {
    return isCloudConfigured(this.supabaseUrl, this.supabaseAnonKey) && Boolean(this.fetchImpl);
  }

  getSession() {
    return this.session ? { ...this.session } : null;
  }

  isLoggedIn() {
    return Boolean(this.session && this.session.login);
  }

  loadSession() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.session);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.login === 'string' && LOGIN_REGEX.test(parsed.login)) {
        return {
          login: parsed.login,
          loginKey: parsed.login.toLowerCase(),
          loggedInAt: Number(parsed.loggedInAt) || Date.now(),
        };
      }
    } catch {
      // Ignoruj uszkodzoną sesję
    }
    return null;
  }

  persistSession(session) {
    this.session = session;
    if (!this.storage) return;
    try {
      if (session) {
        this.storage.setItem(STORAGE_KEYS.session, JSON.stringify(session));
      } else {
        this.storage.removeItem(STORAGE_KEYS.session);
      }
    } catch {
      // Ignoruj błędy localStorage
    }
  }

  readLocalAccounts() {
    if (!this.storage) return {};
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.accounts);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  writeLocalAccounts(accountsMap) {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEYS.accounts, JSON.stringify(accountsMap));
    } catch {
      // Ignoruj
    }
  }

  async register(rawLogin, rawPassword) {
    const check = validateCredentials(rawLogin, rawPassword);
    if (!check.ok) return { ok: false, error: check.error };

    const passwordHash = await hashPassword(check.login, check.password);

    if (this.isCloudMode()) {
      const base = this.supabaseUrl.replace(/\/+$/, '');
      const checkUrl = `${base}/rest/v1/${CLOUD_TABLES.accounts}?select=login&login=eq.${encodeURIComponent(check.loginKey)}`;
      const existingRes = await this.fetchImpl(checkUrl, {
        method: 'GET',
        headers: buildSupabaseHeaders(this.supabaseAnonKey),
      });
      if (!existingRes.ok) {
        return { ok: false, error: 'Błąd połączenia z chmurą podczas weryfikacji loginu.' };
      }
      const existing = await existingRes.json();
      if (Array.isArray(existing) && existing.length > 0) {
        return { ok: false, error: 'Taki login jest już zajęty.' };
      }

      const insertRes = await this.fetchImpl(`${base}/rest/v1/${CLOUD_TABLES.accounts}`, {
        method: 'POST',
        headers: buildSupabaseHeaders(this.supabaseAnonKey, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          login: check.loginKey,
          password_hash: passwordHash,
        }),
      });
      if (!insertRes.ok) {
        return { ok: false, error: 'Nie udało się utworzyć konta w chmurze.' };
      }
    } else {
      const accounts = this.readLocalAccounts();
      if (accounts[check.loginKey]) {
        return { ok: false, error: 'Konto o takim loginie już istnieje.' };
      }
      accounts[check.loginKey] = {
        login: check.login,
        loginKey: check.loginKey,
        passwordHash,
        createdAt: new Date().toISOString(),
      };
      this.writeLocalAccounts(accounts);
    }

    const session = {
      login: check.login,
      loginKey: check.loginKey,
      loggedInAt: Date.now(),
    };
    this.persistSession(session);
    return { ok: true, session };
  }

  async login(rawLogin, rawPassword) {
    const check = validateCredentials(rawLogin, rawPassword);
    if (!check.ok) return { ok: false, error: check.error };

    const passwordHash = await hashPassword(check.login, check.password);
    let displayLogin = check.login;

    if (this.isCloudMode()) {
      const base = this.supabaseUrl.replace(/\/+$/, '');
      const url = `${base}/rest/v1/${CLOUD_TABLES.accounts}?select=login,password_hash&login=eq.${encodeURIComponent(check.loginKey)}`;
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: buildSupabaseHeaders(this.supabaseAnonKey),
      });
      if (!res.ok) {
        return { ok: false, error: 'Błąd połączenia z chmurą podczas logowania.' };
      }
      const rows = await res.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row || row.password_hash !== passwordHash) {
        return { ok: false, error: 'Nieprawidłowy login lub hasło.' };
      }
      displayLogin = check.login;
    } else {
      const accounts = this.readLocalAccounts();
      const record = accounts[check.loginKey];
      if (!record || record.passwordHash !== passwordHash) {
        return { ok: false, error: 'Nieprawidłowy login lub hasło.' };
      }
      displayLogin = record.login || check.login;
    }

    const session = {
      login: displayLogin,
      loginKey: check.loginKey,
      loggedInAt: Date.now(),
    };
    this.persistSession(session);
    return { ok: true, session };
  }

  logout() {
    this.persistSession(null);
  }
}
