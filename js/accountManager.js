import { browserUuid, timeoutSignal } from './browserCompat.js';
import { normalizeNickname, NICKNAME_RULE } from './playerNickname.js';
import { normalizePlayerFlag } from './playerFlag.js';
import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  getBrowserStorage,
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

const CLOUD_SESSION_KEY = 'floatwars.account.cloud-session.v1';
export const CLOUD_PASSWORD_MIN_LENGTH = 6;
const LEGACY_LOGIN_REGEX = /^[a-zA-Z0-9_.-]{3,20}$/;

export function normalizeLogin(rawLogin) {
  return String(rawLogin || '').normalize('NFC').trim();
}

export function validateCredentials(rawLogin, rawPassword) {
  const login = normalizeLogin(rawLogin);
  const password = String(rawPassword || '');

  if (!normalizeNickname(login)) {
    return {
      ok: false,
      error: NICKNAME_RULE,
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
    storage = getBrowserStorage(),
    fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    supabaseUrl = SUPABASE_URL,
    supabaseAnonKey = SUPABASE_ANON_KEY,
  } = {}) {
    this.storage = storage;
    this.fetchImpl = fetchImpl;
    this.supabaseUrl = String(supabaseUrl ?? '').trim().replace(/\/+$/, '');
    this.supabaseAnonKey = String(supabaseAnonKey ?? '').trim();
    this.sessionKey = this.isCloudMode() ? `${CLOUD_SESSION_KEY}:${this.supabaseUrl}` : STORAGE_KEYS.session;
    this.refreshingSession = null;
    this.session = this.loadSession();
  }

  getCloudStatus() {
    return getCloudStatusInfo(this.supabaseUrl, this.supabaseAnonKey);
  }

  isCloudMode() {
    return isCloudConfigured(this.supabaseUrl, this.supabaseAnonKey) && Boolean(this.fetchImpl);
  }

  getSession() {
    if (!this.session) return null;
    const { login, loginKey, loggedInAt, userId, nickname, flag, canChangeNickname } = this.session;
    const identity = { login, loginKey, loggedInAt, flag };
    return { ...identity, ...(userId && { userId }), nickname, canChangeNickname: userId ? canChangeNickname : true };
  }

  isLoggedIn() {
    return Boolean(this.session && this.session.login);
  }

  loadSession() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.sessionKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.login === 'string' && normalizeNickname(parsed.login)) {
        if (this.isCloudMode()) {
          return parsed.userId && parsed.accessToken && parsed.refreshToken && Number.isFinite(parsed.expiresAt)
            ? parsed : null;
        }
        return {
          login: parsed.login,
          loginKey: parsed.login.toLowerCase(),
          loggedInAt: Number(parsed.loggedInAt) || Date.now(),
          flag: normalizePlayerFlag(parsed.flag),
          nickname: normalizeNickname(parsed.nickname),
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
        this.storage.setItem(this.sessionKey, JSON.stringify(session));
      } else {
        this.storage.removeItem(this.sessionKey);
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

  async authRequest(path, body, token = null, signal) {
    const headers = buildSupabaseHeaders(this.supabaseAnonKey);
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await this.fetchImpl(`${this.supabaseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data };
  }

  toCloudSession(data, login) {
    if (!data?.user?.id || !data.access_token || !data.refresh_token || !(data.expires_in > 0)) return null;
    return {
      login,
      loginKey: login.toLowerCase(),
      loggedInAt: Date.now(),
      userId: data.user.id,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + Number(data.expires_in) * 1000,
    };
  }

  async signInToCloud(check, register = false) {
    try {
      if (register && check.password.length < CLOUD_PASSWORD_MIN_LENGTH) {
        return { ok: false, error: `Hasło do konta w chmurze musi mieć co najmniej ${CLOUD_PASSWORD_MIN_LENGTH} znaków.` };
      }

      const loginBytes = new TextEncoder().encode(check.loginKey);
      const legacy = LEGACY_LOGIN_REGEX.test(check.login);
      const bytes = legacy ? loginBytes : new Uint8Array(await crypto.subtle.digest('SHA-256', loginBytes));
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      const email = legacy ? `u${hex}@login.floatwars.example` : `n${hex.slice(0, 60)}@login.floatwars.example`;
      const path = register ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
      const { ok, status, data } = await this.authRequest(path, { email, password: check.password });
      if (!ok) {
        if (status === 429) return { ok: false, error: 'Zbyt wiele prób. Spróbuj ponownie za chwilę.' };
        if (data?.error_code === 'user_already_exists' || data?.error_code === 'email_exists') {
          return { ok: false, error: 'Taki login jest już zajęty.' };
        }
        const error = status < 500 && !register
          ? 'Nieprawidłowy login lub hasło.'
          : 'Nie udało się połączyć z kontem w chmurze. Sprawdź ustawienia Supabase Auth.';
        return { ok: false, error };
      }

      const session = this.toCloudSession(data, check.login);
      if (!session) {
        return { ok: false, error: 'Kontakt z Supabase działa. Wyłącz potwierdzanie adresu e-mail w Supabase Auth.' };
      }
      const profile = await this.authRequest('/rest/v1/rpc/fw_register_profile', { p_login: check.login }, session.accessToken);
      if (!profile.ok || typeof profile.data !== 'string' || !normalizeNickname(profile.data)) {
        return { ok: false, error: 'Nie udało się wczytać profilu w chmurze. Sprawdź konfigurację bazy FloatWars.' };
      }

      session.login = profile.data;
      this.persistSession(session);
      return { ok: true, session: this.getSession() };
    } catch {
      return { ok: false, error: 'Brak połączenia z Supabase. Spróbuj ponownie.' };
    }
  }

  getLobbyGuestSession() {
    try {
      return JSON.parse(sessionStorage.getItem(`floatwars.lobby.guest:${this.supabaseUrl}`) ?? 'null') ?? this.memoryLobbyGuest ?? null;
    } catch { return this.memoryLobbyGuest ?? null; }
  }

  getLobbyClientId() {
    return this.session?.userId ?? this.getLobbyGuestSession()?.userId ?? null;
  }

  storeLobbyGuestSession(session) {
    this.memoryLobbyGuest = session;
    try {
      sessionStorage.setItem(`floatwars.lobby.guest:${this.supabaseUrl}`, JSON.stringify(session));
    } catch { /* Sesja nadal działa w pamięci bieżącej karty. */ }
  }

  async getLobbySession() {
    if (this.session?.userId) return this.getCloudSession();
    const guest = this.getLobbyGuestSession();
    if (!guest?.accessToken) return null;
    if (guest.expiresAt > Date.now() + 30_000) return guest;
    this.refreshingLobbyGuest ??= this.authRequest('/auth/v1/token?grant_type=refresh_token', {
      refresh_token: guest.refreshToken,
    }).then(({ ok, data }) => {
      const session = ok ? this.toCloudSession(data, guest.login) : null;
      if (session?.userId !== guest.userId) return null;
      this.storeLobbyGuestSession(session);
      return session;
    }).catch(() => null).finally(() => { this.refreshingLobbyGuest = null; });
    return this.refreshingLobbyGuest;
  }

  async ensureLobbySession(nickname, flag) {
    if (this.session?.userId) return Boolean(await this.getCloudSession());
    this.registeringLobbyGuest ??= (async () => {
      let session = await this.getLobbySession();
      if (!session) {
        const login = browserUuid();
        const { ok, data } = await this.authRequest('/auth/v1/signup', {
          email: `${login}@guest.floatwars.example`,
          password: browserUuid(),
        });
        session = ok ? this.toCloudSession(data, login) : null;
        if (!session) return false;
        this.storeLobbyGuestSession(session);
      }
      const result = await this.authRequest('/rest/v1/rpc/fw_register_lobby_guest', {
        p_nick: nickname, p_flag: normalizePlayerFlag(flag),
      }, session.accessToken);
      return result.ok && result.data === true;
    })().catch(() => false).finally(() => { this.registeringLobbyGuest = null; });
    return this.registeringLobbyGuest;
  }

  async getCloudSession() {
    const current = this.session;
    if (!this.isCloudMode() || !current?.accessToken) return null;

    if (current.expiresAt <= Date.now() + 30_000) {
      if (!this.refreshingSession || this.refreshingSession.session !== current) {
        this.refreshingSession = { session: current, promise: this.refreshCloudSession(current) };
      }
      await this.refreshingSession.promise;
    }
    const session = this.session;
    if (session?.userId !== current.userId || session.expiresAt <= Date.now()) return null;
    return { userId: session.userId, accessToken: session.accessToken, loginKey: session.loginKey };
  }

  async refreshCloudSession(current) {
    try {
      const { ok, status, data } = await this.authRequest('/auth/v1/token?grant_type=refresh_token', {
        refresh_token: current.refreshToken,
      });
      if (this.session !== current) return;
      const refreshed = ok ? this.toCloudSession(data, current.login) : null;
      if (refreshed?.userId === current.userId) {
        this.persistSession({ ...refreshed, nickname: current.nickname, canChangeNickname: current.canChangeNickname,
          flag: current.flag, pendingProfileFlag: current.pendingProfileFlag });
      }
      else if (status === 400 || status === 401 || status === 403) this.persistSession(null);
    } catch {
      // Zachowaj bieżącą sesję podczas przejściowej utraty połączenia.
    } finally {
      if (this.refreshingSession?.session === current) this.refreshingSession = null;
    }
  }

  async register(rawLogin, rawPassword) {
    const check = validateCredentials(rawLogin, rawPassword);
    if (!check.ok) return { ok: false, error: check.error };
    if (this.isCloudMode()) return this.signInToCloud(check, true);

    try {
      const accounts = this.readLocalAccounts();
      if (Object.hasOwn(accounts, check.loginKey)) {
        return { ok: false, error: 'Konto o takim loginie już istnieje.' };
      }
      const account = {
        login: check.login,
        loginKey: check.loginKey,
        passwordHash: await hashPassword(check.login, check.password),
        createdAt: new Date().toISOString(),
      };
      this.writeLocalAccounts({ ...accounts, [check.loginKey]: account });
      return this.startLocalSession(check.login, check.loginKey);
    } catch {
      return { ok: false, error: 'Nie udało się utworzyć konta lokalnego.' };
    }
  }

  async login(rawLogin, rawPassword) {
    const check = validateCredentials(rawLogin, rawPassword);
    if (!check.ok) return { ok: false, error: check.error };
    if (this.isCloudMode()) return this.signInToCloud(check);

    try {
      const record = this.readLocalAccounts()[check.loginKey];
      if (!record || record.passwordHash !== await hashPassword(check.login, check.password)) {
        return { ok: false, error: 'Nieprawidłowy login lub hasło.' };
      }
      return this.startLocalSession(record.login || check.login, check.loginKey);
    } catch {
      return { ok: false, error: 'Nie udało się zalogować na konto lokalne.' };
    }
  }

  startLocalSession(login, loginKey) {
    const account = this.readLocalAccounts()[loginKey];
    const flag = normalizePlayerFlag(account?.flag);
    const session = { login, loginKey, loggedInAt: Date.now(), flag, nickname: normalizeNickname(account?.nickname) };
    this.persistSession(session);
    return { ok: true, session };
  }

  async profileRpc(name, body = {}, expectedUser = this.session?.userId) {
    try {
      const session = await this.getCloudSession();
      if (!session || session.userId !== expectedUser) return { ok: false, error: 'Zaloguj się ponownie.' };
      const { ok, data } = await this.authRequest(`/rest/v1/rpc/${name}`, body, session.accessToken, timeoutSignal(4000));
      if (this.session?.userId !== expectedUser) return { ok: false, error: 'Sesja konta się zmieniła.' };
      if (ok) return { ok: true, data };
      const messages = {
        invalid_password: 'Nieprawidłowe obecne hasło.',
        nickname_taken: 'Ten nick jest już zajęty.',
        invalid_nickname: NICKNAME_RULE,
        invalid_new_password: 'Nowe hasło musi mieć 6–64 znaki i najwyżej 72 bajty.',
      };
      return { ok: false, error: Object.hasOwn(messages, data?.message) ? messages[data.message]
        : 'Operacja na profilu jest teraz niedostępna.' };
    } catch {
      return { ok: false, error: 'Nie udało się połączyć z profilem w chmurze.' };
    }
  }

  async loadCloudProfile() {
    const revision = this.profileFlagRevision;
    const result = await this.profileRpc('fw_get_profile');
    if (result.ok && result.data && this.session) {
      const current = this.session;
      const unchanged = revision === this.profileFlagRevision;
      this.persistSession({
        ...current,
        nickname: unchanged ? normalizeNickname(result.data.nickname) ?? current.login : current.nickname,
        canChangeNickname: result.data.nickname_available === true,
        flag: unchanged && !current.pendingProfileFlag ? normalizePlayerFlag(result.data.flag) : current.flag,
      });
    }
    return result;
  }

  applyLiveProfile(accountId, username, flag) {
    try {
      if (this.session?.userId !== accountId) return false;
      const design = this.session.pendingProfileFlag ? this.session.flag : normalizePlayerFlag(flag);
      this.profileFlagRevision = (this.profileFlagRevision ?? 0) + 1;
      this.persistSession({ ...this.session, nickname: username || this.session.nickname, flag: design });
      return true;
    } catch { return false; }
  }

  async saveProfileFlag(design) {
    try {
      const flag = normalizePlayerFlag(design);
      const session = this.session;
      if (!flag || !session) return { ok: false, error: 'Nie udało się zapisać flagi.' };
      if (this.isCloudMode()) {
        this.profileFlagRevision = (this.profileFlagRevision ?? 0) + 1;
        this.persistSession({ ...session, flag, pendingProfileFlag: true });
        return await this.syncPendingProfileFlag();
      } else {
        const accounts = this.readLocalAccounts();
        const record = accounts[session.loginKey];
        if (!record || !this.storage) return { ok: false, error: 'Konto lokalne jest niedostępne.' };
        this.storage.setItem(STORAGE_KEYS.accounts, JSON.stringify({ ...accounts, [session.loginKey]: { ...record, flag } }));
      }
      this.persistSession({ ...this.session, flag });
      return { ok: true };
    } catch {
      return { ok: false, error: 'Nie udało się zapisać flagi.' };
    }
  }

  async syncPendingProfileFlag() {
    if (this.profileFlagWrite) return this.profileFlagWrite;
    try {
      const pending = this.session;
      if (!pending?.pendingProfileFlag) return { ok: true };
      this.profileFlagWrite = this.profileRpc('fw_set_player_flag', { p_flag: pending.flag }, pending.userId)
        .then((result) => {
          if (result.ok && this.session?.userId === pending.userId && this.session.flag === pending.flag) {
            this.persistSession({ ...this.session, pendingProfileFlag: false });
          }
          return result;
        });
      return await this.profileFlagWrite;
    } catch (error) {
      console.warn('Nie udało się zsynchronizować flagi konta.', error);
      return { ok: false, error: 'Nie udało się wysłać flagi do chmury.' };
    } finally {
      this.profileFlagWrite = null;
    }
  }

  async changeNickname(nickname, password) {
    const check = validateCredentials(nickname, password);
    if (!check.ok) return check;
    if (!this.isCloudMode()) {
      try {
        const session = this.session;
        if (!session) return { ok: false, error: 'Zaloguj się, aby zmienić nick.' };
        const accounts = this.readLocalAccounts();
        const account = accounts[session.loginKey];
        const hash = await hashPassword(session.login, check.password);
        if (!account || hash !== account.passwordHash || this.session !== session) {
          return { ok: false, error: 'Błędne obecne hasło.' };
        }
        const occupied = Object.entries(accounts).some(([key, record]) =>
          key !== session.loginKey && (record.nickname || record.login).toLowerCase() === check.loginKey);
        if (occupied) return { ok: false, error: 'Ten nick jest już zajęty.' };
        this.storage.setItem(STORAGE_KEYS.accounts, JSON.stringify({
          ...accounts, [session.loginKey]: { ...account, nickname: check.login },
        }));
        this.persistSession({ ...session, nickname: check.login });
        return { ok: true, data: check.login };
      } catch {
        return { ok: false, error: 'Nie udało się zmienić nicku lokalnego.' };
      }
    }
    const result = await this.profileRpc('fw_change_nickname', {
      p_account_id: this.session?.userId,
      p_password: check.password,
      p_new_nickname: check.login,
    });
    if (result.ok) {
      if (typeof result.data !== 'string' || !normalizeNickname(result.data)) {
        return { ok: false, error: 'Nie udało się potwierdzić nowego nicku.' };
      }
      this.profileFlagRevision = (this.profileFlagRevision ?? 0) + 1;
      this.persistSession({ ...this.session, nickname: result.data });
    }
    return result;
  }

  logout() {
    const token = this.session?.accessToken;
    this.persistSession(null);
    if (token) this.authRequest('/auth/v1/logout?scope=local', {}, token).catch(() => {});
  }
}
