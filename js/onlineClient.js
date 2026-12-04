import { browserUuid, timeoutSignal } from './browserCompat.js';
import { Gunzip, gzipSync } from 'fflate';
import { APP_VERSION } from './soundManager.js';
import { normalizeNickname } from './playerNickname.js';
import { realtimeEndpoint } from './onlinePresence.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, buildSupabaseHeaders, isCloudConfigured } from './cloudConfig.js';

import { ONLINE_SIMULATION_VERSION } from './simulation.js';

export const ONLINE_RULES_VERSION = 18;
export const INPUT_DELAY_TICKS = 3;
export const HASH_CHECK_INTERVAL = 100;
const TURN_INTERVAL_MS = INPUT_DELAY_TICKS * 50;
const MIN_TURN_REQUEST_INTERVAL_MS = 125;
const ATTACK_INTENT_INTERVAL_MS = 50;
const RECONNECT_MAX_ATTEMPTS = 5;
const MAX_PENDING_INTENTS = 64;
const CLOCK_INTERVAL_MS = 15;
export const RECONNECT_TIMEOUT_MS = 15000;
export const LOBBY_TTL_MINUTES = 120;
const PING_INTERVAL_MS = 5000;
const SOCKET_ATTEMPT_MS = 4000;
const SYNC_INTERVAL_MS = 1200;
const FIRST_TURN_TIMEOUT_MS = 2500;
const SYNC_DETAIL_TIMEOUT_MS = 8000;
const RECOVERY_RPC = 'fw_online_recovery_chunks';
export const SNAPSHOT_CHUNK_SIZE = 22000;
const SNAPSHOT_PARALLEL_PARTS = 4;
const MAX_SNAPSHOT_CHUNKS = Math.ceil(4 * 1024 * 1024 / SNAPSHOT_CHUNK_SIZE);
const RESYNC_COOLDOWN_MS = 5000;
const SNAPSHOT_POLL_MS = 900;
const MAX_SNAPSHOT_BASE64 = 4 * 1024 * 1024;
const MAX_DECOMPRESSED_BYTES = 48 * 1024 * 1024;
const MAX_FRAME_TICKS = 24;
const MAX_INPUTS_PER_PLAYER = 8;
const EVENT_NAME = 'fw_online_v1';
const ROOM_CODE = /^[A-Z]{8}$/;
const HEX_HASH = /^[0-9a-f]{1,8}$/;
const ACTION_ARGS = {
  'attack:launch': ['n', 'n', 'fraction'],
  'attack:cancel': ['id'],
  'attack:cancelTransport': ['id'],
  'attack:airdrop': ['n', 'n', 'fraction'],
  'attack:patrol': ['n', 'n'],
  'attack:deployShip': ['n', 'n'],
  'build:place': ['s', 'n', 'n'],
  'build:research': ['s'],
  'build:city': ['id'],
  'build:farm': ['id'],
  'build:ship': ['id'],
  'build:disarm': ['n'],
  'build:ratio': ['fraction'],
  'diplomacy:propose_alliance': ['n'],
  'diplomacy:break_alliance': ['n'],
  'diplomacy:send_troops': ['n', 'fraction'],
  'diplomacy:send_gold': ['n', 'fraction'],
  'diplomacy:toggle_embargo': ['n'],
  'diplomacy:quick_chat': ['n', 's', 'target'],
  'diplomacy:respond_alliance': ['id', 'bool'],
  'missile:launch': ['id', 's', 'n', 'n'],
};

// Aktualne migracje prywatnych kanałów i wznowień są w cloudConfig.js (D2, D3).
const DIAGNOSTIC_TOPIC = 'realtime:floatwars:diagnostics';
const CLOUD_TEST_TIMEOUT_MS = 6000;

const LIVE_PROFILE_TOPIC = 'realtime:fw:live-profile-updates';
const LIVE_PROFILE_HEARTBEAT_MS = 25_000;
const ACCOUNT_UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function subscribeToLiveProfiles(accountManager, accountId, onUpdate, onReady) {
  let socket;
  let retry;
  let handshake;
  let heartbeat;
  let stopped = false;

  function reconnect(previous) {
    if (socket !== previous) return;
    socket = undefined;
    clearTimeout(handshake);
    clearInterval(heartbeat);
    try { previous?.close(); } catch { /* Kanał może już być zamknięty. */ }
    clearTimeout(retry);
    if (!stopped && accountManager.getSession()?.userId === accountId) retry = setTimeout(connect, 2500);
  }

  async function connect() {
    let active;
    try {
      const session = await accountManager.getCloudSession();
      if (stopped) return;
      if (session?.userId !== accountId) return reconnect(undefined);
      let accessToken = session.accessToken;
      let waiting = false;
      let joined = false;
      let ref = 1;
      active = new WebSocket(realtimeEndpoint());
      socket = active;
      const send = (event, payload, topic = LIVE_PROFILE_TOPIC, messageRef = String(++ref)) => {
        active.send(JSON.stringify({ event, payload, topic, ref: messageRef, join_ref: topic === LIVE_PROFILE_TOPIC ? '1' : null }));
      };
      handshake = setTimeout(() => reconnect(active), CLOUD_TEST_TIMEOUT_MS);
      active.addEventListener('open', () => {
        try {
          if (socket !== active) return;
          send('phx_join', {
            config: { private: true, presence: { enabled: false }, broadcast: { self: false } },
            access_token: accessToken,
          }, LIVE_PROFILE_TOPIC, '1');
        } catch { reconnect(active); }
      });
      active.addEventListener('message', ({ data }) => {
        try {
          if (socket !== active) return;
          const message = JSON.parse(data);
          if (message.topic === 'phoenix' && message.event === 'phx_reply') waiting = false;
          if (message.topic !== LIVE_PROFILE_TOPIC) return;
          if (['phx_error', 'phx_close'].includes(message.event) || message.payload?.status === 'error') {
            reconnect(active);
            return;
          }
          if (message.event === 'phx_reply' && message.ref === '1' && message.payload?.status === 'ok' && !joined) {
            joined = true;
            clearTimeout(handshake);
            heartbeat = setInterval(async () => {
              try {
                if (waiting) return reconnect(active);
                const current = await accountManager.getCloudSession();
                if (socket !== active) return;
                if (current?.userId !== accountId) return reconnect(active);
                if (current.accessToken !== accessToken) {
                  accessToken = current.accessToken;
                  send('access_token', { access_token: accessToken });
                }
                waiting = true;
                send('heartbeat', {}, 'phoenix');
              } catch { reconnect(active); }
            }, LIVE_PROFILE_HEARTBEAT_MS);
            onReady?.();
          }
          const update = message.payload?.payload;
          if (joined && message.event === 'broadcast' && message.payload?.event === 'flag_updated' &&
              typeof update?.accountId === 'string' && ACCOUNT_UUID.test(update.accountId)) onUpdate(update);
        } catch (error) {
          console.warn('Nie udało się obsłużyć powiadomienia o fladze.', error);
        }
      });
      active.addEventListener('close', () => reconnect(active));
      active.addEventListener('error', () => reconnect(active));
    } catch { reconnect(active); }
  }

  void connect();
  return () => {
    stopped = true;
    reconnect(socket);
  };
}

function checkRealtimeChannel(privateChannel, token) {
  return new Promise((resolve, reject) => {
    let socket;
    let timer;
    let done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket?.close(); } catch { /* Kanał może już być zamknięty. */ }
      if (error) reject(error);
      else resolve();
    };
    const send = (event, payload, ref) => {
      socket.send(JSON.stringify({ event, payload, ref, topic: DIAGNOSTIC_TOPIC, join_ref: '1' }));
    };
    try {
      socket = new WebSocket(realtimeEndpoint());
      timer = setTimeout(() => finish(new Error('Brak odpowiedzi kanału Realtime.')), CLOUD_TEST_TIMEOUT_MS);
      socket.addEventListener('open', () => {
        try {
          send('phx_join', {
            config: { private: privateChannel, presence: { enabled: false } },
            ...(token ? { access_token: token } : {}),
          }, '1');
        } catch { finish(new Error('Nie udało się podpiąć kanału testowego.')); }
      });
      socket.addEventListener('message', ({ data }) => {
        try {
          const message = JSON.parse(data);
          if (message.topic !== DIAGNOSTIC_TOPIC) return;
          if (message.event === 'phx_error' || message.payload?.status === 'error') {
            finish(new Error('Supabase odrzuciło kanał testowy.'));
          } else if (message.event === 'phx_reply' && message.payload?.status === 'ok') {
            if (message.ref === '1') send('phx_leave', {}, '2');
            if (message.ref === '2') finish();
          }
        } catch { finish(new Error('Nie udało się obsłużyć odpowiedzi Realtime.')); }
      });
      socket.addEventListener('error', () => finish(new Error('Błąd połączenia Realtime.')));
      socket.addEventListener('close', () => finish(new Error('Realtime zamknęło kanał przed potwierdzeniem.')));
    } catch { finish(new Error('Nie udało się otworzyć połączenia Realtime.')); }
  });
}

export async function runCloudTest() {
  const checks = [];
  let test = 'Konfiguracja';
  try {
    if (!isCloudConfigured()) throw new Error('Tryb lokalny. Brak poprawnych publicznych zmiennych Supabase.');
    checks.push({ test, status: 'PASS' });
    test = 'Ping Supabase';
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: buildSupabaseHeaders(), signal: timeoutSignal(CLOUD_TEST_TIMEOUT_MS),
    }).catch(() => {
      throw new Error('Nie udało się wykonać zapytania do Supabase.');
    });
    if (!response.ok) throw new Error(`Supabase zwróciło HTTP ${response.status}.`);
    checks.push({ test, status: 'PASS' });
    test = 'Podpięcie i odpięcie Realtime';
    const account = globalThis.window?.__floatWars?.accountManager;
    const session = await account?.getCloudSession();
    const token = session?.accessToken || (SUPABASE_ANON_KEY.startsWith('eyJ') ? SUPABASE_ANON_KEY : null);
    try {
      await checkRealtimeChannel(Boolean(token), token);
    } catch {
      await checkRealtimeChannel(!token, token);
    }
    checks.push({ test, status: 'PASS' });
  } catch (error) {
    checks.push({ test, status: 'FAIL', message: error.message || 'Nie udało się sprawdzić chmury.' });
  }
  const ok = checks.every((check) => check.status === 'PASS');
  const status = ok ? 'PASS' : 'FAIL';
  console.table(checks);
  console[ok ? 'log' : 'warn'](`${status} — diagnostyka chmury FloatWars.`);
  return { ok, status, checks };
}

if (typeof window !== 'undefined') window.__fwCloudTest = runCloudTest;

function validInput(type, payload) {
  const format = ACTION_ARGS[`${type}:${payload?.action}`];
  if (!Array.isArray(format) || !Array.isArray(payload?.args) || payload.args.length !== format.length) return false;
  return format.every((field, i) => {
    const value = payload.args[i];
    const id = Number.isSafeInteger(value) && value >= 0;
    const text = typeof value === 'string' && value.length > 0 && value.length <= 80;
    switch (field) {
      case 'n': return Number.isFinite(value) && Math.abs(value) <= 1e8;
      case 'fraction': return Number.isFinite(value) && value >= 0 && value <= 1;
      case 's': return text;
      case 'id': return id || text;
      case 'target': return value === null || id;
      case 'bool': return typeof value === 'boolean';
      default: return false;
    }
  });
}

function compareClientIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compressRecovery(snapshot) {
  const json = new TextEncoder().encode(JSON.stringify(snapshot));
  if (json.length > MAX_DECOMPRESSED_BYTES) throw new Error('Zapis synchronizacji przekracza limit rozmiaru.');
  const bytes = gzipSync(json, { level: 4, mtime: 0 });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  }
  const data = btoa(binary);
  if (data.length > MAX_SNAPSHOT_BASE64) throw new Error('Zapis synchronizacji przekracza limit rozmiaru.');
  return data;
}

function decompressRecovery(data) {
  if (typeof data !== 'string' || data.length > MAX_SNAPSHOT_BASE64) throw new Error('Nieprawidłowy rozmiar stanu Hosta.');
  const bytes = Uint8Array.from(atob(data), (value) => value.charCodeAt(0));
  const decoder = new TextDecoder();
  let length = 0;
  let json = '';
  const gunzip = new Gunzip((chunk) => {
    length += chunk.length;
    if (length > MAX_DECOMPRESSED_BYTES) throw new Error('Rozpakowany stan Hosta jest zbyt duży.');
    json += decoder.decode(chunk, { stream: true });
  });
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    gunzip.push(bytes.subarray(offset, offset + 4096), offset + 4096 >= bytes.length);
  }
  return JSON.parse(json + decoder.decode());
}

export class OnlineClient {
  constructor({ code, hostId, player, accountManager, onPresence, onLobbyStatus, onLanding, onStart, onClock, onProblem, onExit, onControl, onConnection, onVersionMismatch, onSnapshot, onRestoreSnapshot }) {
    Object.assign(this, { code, hostId, player, accountManager, onPresence, onLobbyStatus, onLanding, onStart, onClock, onProblem, onExit, onControl, onConnection, onVersionMismatch, onSnapshot, onRestoreSnapshot });
    this.topic = `realtime:room:${code}`;
    this.hostClientId = hostId;
    this.appVersion = APP_VERSION;
    this.isHost = player.id === this.hostClientId;
    this.presence = new Map();
    this.hashes = new Map();
    this.frames = new Map();
    this.pendingIntents = [];
    this.turnNumber = 0;
    this.tick = 0;
    this.liveTick = 0;
    this.ref = 1;
  }

  async connect() {
    if (this.closed || this.finished || this.socket || this.connectTimer) return;
    this.clockTimer ??= setInterval(() => this.onClock(), CLOCK_INTERVAL_MS);
    this.syncTimer ??= setInterval(() => this.sync(), SYNC_INTERVAL_MS);
    const attempt = setTimeout(() => this.disconnect(this.socket), SOCKET_ATTEMPT_MS);
    this.connectTimer = attempt;
    try {
      if (!ROOM_CODE.test(this.code)) return this.fail('Nieprawidłowy kod pokoju.');
      const session = await this.accountManager.getLobbySession();
      if (this.closed || this.connectTimer !== attempt) return;
      if (session?.userId !== this.player.id) return this.fail('Zaloguj się ponownie, aby dołączyć online.');
      this.accessToken = session.accessToken;
      const socket = new WebSocket(realtimeEndpoint());
      this.socket = socket;
      socket.addEventListener('open', () => {
        try {
          if (this.socket !== socket) return;
          this.send('phx_join', {
            config: {
              private: true,
              presence: { key: this.player.id, enabled: true },
              broadcast: { self: false },
            },
            access_token: this.accessToken,
          }, this.topic, '1');
        } catch {
          this.disconnect(socket);
        }
      });
      socket.addEventListener('message', ({ data }) => {
        if (this.socket === socket) this.receive(data);
      });
      socket.addEventListener('close', () => this.disconnect(socket));
      socket.addEventListener('error', () => this.disconnect(socket));
    } catch (error) {
      console.warn('Nie udało się połączyć z pokojem.', error);
      this.disconnect(this.socket);
    }
  }

  disconnect(socket) {
    if (this.closed || this.finished || this.socket !== socket) return;
    this.socket = null;
    this.connected = this.joined = this.awaitingHeartbeat = false;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    clearInterval(this.pingTimer);
    try { socket?.close(); } catch { /* Safari może już zamknąć połączenie. */ }
    const attempts = this.reconnectAttempts = (this.reconnectAttempts ?? 0) + 1;
    if (!this.recovery?.reported) this.onConnection?.('Ponowne łączenie…');
    if (attempts === RECONNECT_MAX_ATTEMPTS && this.syncFailedAt) {
      this.onProblem('Połączenie z pokojem jest niedostępne. Ponawiam próby…');
    }
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), Math.min(3000, (attempts - 1) * 750));
  }

  send(event, payload, topic = this.topic, ref = String(++this.ref)) {
    const socket = this.socket;
    try {
      if (!socket || socket.readyState !== 1) return false;
      socket.send(JSON.stringify({ event, payload, topic, ref, join_ref: topic === this.topic ? '1' : null }));
      return true;
    } catch {
      this.disconnect(socket);
      return false;
    }
  }

  resumeConnection({ manual = false } = {}) {
    try {
      if (this.closed || this.finished) return;
      this.nextReplayFetch = 0;
      this.nextRecoveryRequest = 0;
      this.nextSnapshotPoll = 0;
      if (manual && this.loaded && !this.isHost && !this.recovery) this.beginRecovery('turns');
      if (this.socket?.readyState === 1 && this.joined && !this.awaitingHeartbeat) {
        void this.ping();
      } else if (this.socket && (this.awaitingHeartbeat || this.socket.readyState >= 2)) {
        this.disconnect(this.socket);
        clearTimeout(this.reconnectTimer);
        void this.connect();
      } else if (!this.socket) {
        clearTimeout(this.reconnectTimer);
        void this.connect();
      }
      void this.sync();
      if (this.recovery) void this.serviceRecovery(performance.now());
    } catch (error) {
      console.warn('Nie udało się natychmiast wznowić połączenia.', error);
    }
  }

  async ping() {
    const socket = this.socket;
    try {
      if (!socket || this.closed) return;
      if (this.awaitingHeartbeat) return this.disconnect(socket);
      const session = await this.accountManager.getLobbySession();
      if (this.socket !== socket) return;
      if (session?.userId !== this.player.id) return this.fail('Sesja online wygasła.');
      if (this.accessToken !== session.accessToken) {
        this.accessToken = session.accessToken;
        this.send('access_token', { access_token: this.accessToken });
      }
      this.awaitingHeartbeat = true;
      this.send('heartbeat', {}, 'phoenix');
    } catch {
      this.disconnect(socket);
    }
  }

  receive(raw) {
    try {
      const { topic, event, ref, payload } = JSON.parse(raw);
      if (topic === 'phoenix' && event === 'phx_reply') this.awaitingHeartbeat = false;
      if (topic !== this.topic) return;
      if (event === 'phx_reply' && ref === '1') {
        if (payload.status !== 'ok') return this.disconnect(this.socket);
        this.joined = true;
        this.trackPresence();
      } else if (event === 'system' && payload?.extension === 'system') {
        if (payload.status === 'error') return this.disconnect(this.socket);
      } else if (event === 'phx_close' || event === 'phx_error') {
        this.disconnect(this.socket);
      } else if (event === 'presence_state' || event === 'presence_diff') {
        this.updatePresence(event, payload);
      } else if (event === 'broadcast' && payload?.event === EVENT_NAME) {
        this.handleBroadcast(payload.payload);
      }
    } catch (error) {
      console.warn('Nie udało się odczytać wiadomości Realtime.', error);
    }
  }

  trackPresence() {
    if (!this.joined || this.connected) return;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.connected = true;
    this.reconnectAttempts = 0;
    if (!this.recovery && !this.firstTurnDeadline) this.onConnection?.('');
    this.nextRelease ??= performance.now();
    this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
    this.send('presence', { event: 'track', payload: { clientId: this.player.id } });
    this.sync();
  }

  updatePresence(event, payload) {
    const previous = new Set(this.presence.keys());
    if (event === 'presence_state') this.presence.clear();
    for (const [id, { metas }] of Object.entries(event === 'presence_state' ? payload : payload.joins ?? {})) {
      const current = this.presence.get(id) ?? new Map();
      for (const meta of metas) current.set(meta.phx_ref, meta);
      this.presence.set(id, current);
    }
    for (const [id, { metas }] of Object.entries(payload.leaves ?? {})) {
      const current = this.presence.get(id);
      if (!current) continue;
      for (const meta of metas) current.delete(meta.phx_ref);
      if (!current.size) this.presence.delete(id);
    }
    this.onPresence(new Map([...this.presence].map(([id, metas]) => [id, metas.values().next().value])));
    if (!this.manifest || this.finished) return;
    for (const { id, username } of this.manifest.players) {
      if (id === this.player.id || previous.has(id) === this.presence.has(id)) continue;
      this.onProblem(`Gracz ${username} ${this.presence.has(id) ? 'wrócił' : 'rozłączył się'}.`);
    }
  }

  async request(kind, body = {}, rpc = 'fw_online_session') {
    const session = await this.accountManager.getLobbySession();
    if (session?.userId !== this.player.id) throw new Error('Sesja online wygasła.');
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(SUPABASE_ANON_KEY, { Authorization: `Bearer ${session.accessToken}` }),
      body: JSON.stringify({ p_code: this.code, p_kind: kind, p_body: body }),
      signal: timeoutSignal(rpc === 'fw_online_recovery' || rpc === RECOVERY_RPC ? RECONNECT_TIMEOUT_MS : SOCKET_ATTEMPT_MS),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const messages = {
        fw_players_not_ready: 'Poczekaj, aż wszyscy goście zgłoszą gotowość.',
        fw_lobby_settings_changed: 'Ustawienia zmieniły się. Odświeżono gotowość w Lobby.',
        invalid_online_start: 'Serwer odrzucił dane startowe pokoju.',
      };
      const error = new Error(messages[failure?.message] ?? 'Supabase odrzuciło operację w pokoju.');
      error.retryable = response.status >= 500 || response.status === 429;
      throw error;
    }
    return response.json();
  }

  async start(manifest) {
    if (!this.isHost || this.closed || this.starting || this.manifest) return false;
    this.starting = manifest;
    try {
      const result = await this.request('start', manifest);
      if (result?.status !== 'running' && result?.status !== 'playing') throw new Error('Pokój jest już zamknięty lub wygasł.');
      await this.sync();
      return true;
    } catch (error) {
      // Odpowiedź mogła zaginąć po zatwierdzeniu startu. Odczyt stanu rozstrzyga wynik.
      await this.sync();
      if (this.manifest) return true;
      console.error('Nie udało się potwierdzić startu online.', error);
      this.onProblem(error.message || 'Nie udało się potwierdzić startu. Spróbuj ponownie.');
      this.onLobbyStatus?.();
      return false;
    } finally {
      this.starting = null;
    }
  }

  async sync() {
    if (this.closed || this.finished) return;
    if (this.syncing) {
      this.syncAgain = true;
      return;
    }
    this.syncing = true;
    try {
      const expected = this.manifest?.matchId ?? this.expectedMatchId;
      const body = { tick: this.tick, ...(expected && { matchId: expected }) };
      const data = this.loaded ? await this.request('sync_turns', body, 'fw_intent_turns')
        : await this.request('sync', body);
      if (this.closed || !data) return;
      this.syncFailedAt = null;
      if (data.status === 'closed' && (data.reason !== 'finished' || !this.manifest)) {
        const messages = {
          expired: `Pokój wygasł po ${LOBBY_TTL_MINUTES} minutach.`,
          host_left: 'Host opuścił pokój. Powrót do Menu.',
          finished: 'Ten mecz już się zakończył.',
          replaced: 'Pod tym kodem działa już inny mecz.',
        };
        return this.fail(messages[data.reason] ?? 'Pokój online został zamknięty.');
      }
      if (!data.manifest) {
        if (expected || data.status === 'running' || data.status === 'playing') {
          const message = 'Nie udało się odczytać danych startowych meczu. Ponawiam próbę…';
          if (this.loaded) return this.fail('Nie można wznowić tego meczu online.');
          this.showStartProblem(message);
        }
        return;
      }
      this.applyLanding(data);
      if ((!this.manifest || (this.preparedMatch && this.landing?.closed)) &&
          performance.now() >= (this.nextStartAttempt ?? 0)) await this.loadMatch(data.manifest);
      if (this.closed) return;
      if (this.preparedMatch && !this.loaded && !this.landing?.closed) {
        if (!this.landing?.loaded?.[this.player.id]) {
          const state = await this.request('landing_loaded', { matchId: this.manifest.matchId });
          this.applyLanding(state);
        }
        return;
      }
      if (!this.loaded) return;
      this.liveTick = Math.max(this.liveTick, data.tick);
      this.applyControl(data.control);
      const hostHash = data.ready?.[this.hostClientId];
      if (!this.initialHashVerified && HEX_HASH.test(hostHash ?? '')) {
        if (!this.isHost && hostHash !== this.initialHash) this.beginRecovery('snapshot');
        else this.initialHashVerified = true;
      }
      for (const turn of data.frames ?? []) this.receiveTurn(turn, true);
      if (!data.ready?.[this.player.id] && !this.isHost && this.recovery?.mode !== 'snapshot' &&
          performance.now() >= (this.nextReadyRetry ?? 0)) {
        this.nextReadyRetry = performance.now() + SYNC_INTERVAL_MS;
        await this.request('ready', { matchId: this.manifest.matchId, hash: this.initialHash });
      }
    } catch (error) {
      if (this.closed) return;
      if (error.retryable === false) {
        const message = 'Pokój nie jest już dostępny dla tego konta.';
        if (this.ready) return this.fail(message);
        return this.showStartProblem(message, error);
      }
      this.syncFailedAt ??= performance.now();
      if (performance.now() - this.syncFailedAt >= RECONNECT_TIMEOUT_MS) {
        const message = 'Nie udało się przywrócić synchronizacji z pokojem.';
        this.showStartProblem(`${message} Ponawiam próbę…`, error);
      }
    } finally {
      this.syncing = false;
      if (this.syncAgain) {
        this.syncAgain = false;
        this.sync();
      }
    }
  }

  async loadMatch(manifest) {
    try {
      if (!manifest?.matchId || !Number.isInteger(manifest.seed) ||
          (manifest.hostClientId ?? this.hostClientId) !== this.hostClientId ||
          !Array.isArray(manifest.players) || manifest.players[0]?.id !== this.hostClientId) {
        throw new Error('Nieprawidłowe dane meczu.');
      }
      if (manifest.appVersion !== this.appVersion || manifest.turnProtocol !== 1 ||
          manifest.rulesVersion !== ONLINE_RULES_VERSION || manifest.simulationVersion !== ONLINE_SIMULATION_VERSION) {
        this.close();
        this.onVersionMismatch?.();
        return;
      }
      const checkpointTick = manifest.tick ?? 0;
      if (!Number.isSafeInteger(checkpointTick) || checkpointTick < 0 ||
          (!manifest.saveId && checkpointTick !== 0)) throw new Error('Nieprawidłowy tick startowy.');
      this.clientIds = manifest.players.map(({ id, clientId }) => clientId ?? id);
      this.playerIds = new Map(manifest.players.map(({ id }, i) => [id, i + 1]));
      this.localPlayerId = this.playerIds.get(this.player.id);
      if (!this.localPlayerId || this.playerIds.size !== manifest.players.length) {
        throw new Error('Nieprawidłowa lista graczy online.');
      }
      this.tick = this.liveTick = checkpointTick;
      this.turnNumber = 0;
      this.manifest = manifest;
      if (!this.preparedMatch) {
        const matchOptions = { ...manifest, players: manifest.players.map((player) => ({
          ...player, username: normalizeNickname(player.username) ?? normalizeNickname(player.nick) ?? `Gracz-${player.id}`,
          flag: null,
        })) };
        if (manifest.landing && !this.landing?.closed) {
          if (!this.landing) throw new Error('Serwer nie udostępnił fazy lądowania.');
          await this.onLanding(matchOptions);
          if (this.closed) return;
        }
        this.preparedMatch = matchOptions;
      }
      if (manifest.landing && !this.landing?.closed) return;
      this.initialHash = await this.onStart({
        ...this.preparedMatch,
        ...(manifest.landing && { landingPicks: this.landing.picks }),
      }, this.localPlayerId);
      this.preparedMatch = null;
      this.loaded = this.ready = true;
      const now = performance.now();
      this.nextRelease = now - TURN_INTERVAL_MS;
      if (!this.isHost) {
        this.firstTurnDeadline = now + FIRST_TURN_TIMEOUT_MS;
        this.firstTurnStartedAt = now;
        this.onConnection?.('Oczekiwanie na pierwszą turę…');
      }
      this.lastStartProblem = null;
    } catch (error) {
      if (this.closed) return;
      this.loaded = false;
      this.manifest = null;
      this.preparedMatch = null;
      this.nextStartAttempt = performance.now() + 2500;
      this.showStartProblem(error.message || 'Nie udało się wczytać meczu online.', error);
    }
  }

  showStartProblem(message, error) {
    if (this.lastStartProblem === message) return;
    this.lastStartProblem = message;
    if (error) console.error('Nie udało się uruchomić meczu online.', error);
    this.onProblem(message);
  }

  handleBroadcast(message) {
    const { senderId, kind, body } = message ?? {};
    if (!body) return;
    if (kind === 'lobby_status' && body.code === this.code) {
      this.onLobbyStatus?.();
      return;
    }
    const fromHost = senderId === this.hostId;
    if (fromHost && (kind === 'start' || kind === 'match_start')) {
      // Używaj zapisanego manifestu także wtedy, gdy powiadomienie Realtime przyjdzie pierwsze.
      this.sync();
      return;
    }
    if (kind === 'state_changed' && (!this.manifest || body.matchId === this.manifest.matchId)) {
      this.sync();
      return;
    }
    if (!this.manifest || body.matchId !== this.manifest.matchId) return;
    if (fromHost && kind === 'turn') this.receiveTurn(body);
    if (fromHost && kind === 'control') this.applyControl(body);
    if (fromHost && kind === 'end') {
      if (body.reason === 'host_left') return this.fail('Host opuścił pokój. Powrót do Menu.');
      this.sync();
    }
    const playerId = this.playerIds.get(senderId);
    if (kind === 'hash' && fromHost) this.compareHash(playerId, body.tick, body.hash);
    if (kind === 'request_resync' && this.isHost && playerId && senderId !== this.hostId && body.mode === 'snapshot') {
      void this.publishRecovery();
    }
    if (fromHost && kind === 'sync_snapshot' && this.recovery?.mode === 'snapshot') {
      this.nextSnapshotPoll = 0;
      void this.pollRecoverySnapshot();
    }
  }

  applyLanding(data) {
    if (!Number.isFinite(data?.serverNow) || data.serverNow < (this.serverSample?.at ?? 0)) return;
    this.serverSample = { at: data.serverNow, sampledAt: performance.now() };
    if (data.landing) this.landing = data.landing;
  }

  serverTime() {
    return this.serverSample
      ? this.serverSample.at + performance.now() - this.serverSample.sampledAt
      : Date.now();
  }

  voteCooldown(type) {
    return Math.max(0, Math.ceil(((this.control?.cooldowns?.[type] ?? 0) - this.serverTime()) / 1000));
  }

  async pickLanding(point) {
    if (!this.manifest || this.landingBusy || this.landing?.closed || !this.landing?.endsAt) return;
    this.landingBusy = true;
    try {
      const result = await this.request('landing_pick', { matchId: this.manifest.matchId, ...point });
      if (result?.error) this.onProblem(result.error);
      else this.applyLanding(result);
      this.sync();
    } catch (error) {
      this.onProblem(error.message || 'Nie udało się potwierdzić miejsca lądowania.');
    } finally {
      this.landingBusy = false;
    }
  }

  async voteAction(kind, body) {
    if (!this.ready || this.closed || this.finished || this.controlling) return false;
    this.controlling = true;
    try {
      const result = await this.request(kind, { matchId: this.manifest.matchId, ...body });
      if (result?.error) {
        this.onProblem(result.error);
        return false;
      }
      return result?.status !== 'closed';
    } catch (error) {
      this.onProblem(error.message || 'Nie udało się zaktualizować głosowania.');
      return false;
    } finally {
      this.controlling = false;
      this.sync();
    }
  }

  applyControl(control) {
    if (!this.loaded || !control || control.revision <= (this.control?.revision ?? -1)) return;
    if (this.control) this.nextRelease = performance.now();
    this.control = control;
    this.onControl(control);
  }

  queue(type, payload) {
    try {
      if (!this.loaded || this.closed || this.finished || this.localEliminated ||
          this.pendingIntents.length >= MAX_PENDING_INTENTS || !validInput(type, payload)) return false;
      this.pendingIntents.push({ id: browserUuid(), type, payload });
      if (type === 'attack' && payload.action === 'launch') {
        // Wyślij rozkaz przed zamknięciem najbliższej tury, także przy ustawieniu suwaka na 100%.
        queueMicrotask(() => { void this.flushIntents(performance.now()); });
      }
      return true;
    } catch (error) {
      console.warn('Nie udało się dodać polecenia online.', error);
      return false;
    }
  }

  async flushIntents(now) {
    if (this.sendingIntents || this.closed || !this.pendingIntents.length ||
        this.control?.paused || now < (this.intentRetryAfter ?? 0)) return;
    const intents = this.pendingIntents.slice(0, MAX_INPUTS_PER_PLAYER);
    const attackQueued = intents.some(({ type, payload }) => type === 'attack' && payload.action === 'launch');
    if (now - (this.lastIntentBatch ?? -Infinity) < (attackQueued ? ATTACK_INTENT_INTERVAL_MS : TURN_INTERVAL_MS)) return;
    this.sendingIntents = true;
    this.lastIntentBatch = now;
    try {
      const result = await this.request('intents', { matchId: this.manifest.matchId, intents }, 'fw_intent_turns');
      if (Array.isArray(result?.accepted)) {
        const accepted = new Set(result.accepted);
        this.pendingIntents = this.pendingIntents.filter(({ id }) => !accepted.has(id));
      }
    } catch (error) {
      if (error.retryable === false && !this.closed) {
        this.onProblem('Serwer nie przyjął poleceń. Sprawdzam połączenie z pokojem…');
        this.intentRetryAfter = now + SYNC_INTERVAL_MS;
        void this.sync();
      }
    } finally {
      this.sendingIntents = false;
    }
  }

  receiveTurn({ from, tick, turn, intents }, authoritative = false) {
    if (!Number.isSafeInteger(from) || from < this.tick ||
        !Number.isSafeInteger(turn) || turn < 1 ||
        !Number.isSafeInteger(tick) || tick - from < INPUT_DELAY_TICKS || tick - from > MAX_FRAME_TICKS ||
        (tick - from) % INPUT_DELAY_TICKS || !Array.isArray(intents) ||
        intents.length > this.playerIds.size * MAX_INPUTS_PER_PLAYER) return;
    if (authoritative && from === this.tick && turn !== this.turnNumber + 1) {
      this.beginRecovery('snapshot');
      return;
    }
    if (turn <= this.turnNumber || (this.frames.has(from) && !authoritative)) return;
    const ids = new Set();
    const ordered = [];
    for (const [seq, item] of intents.entries()) {
      if (!item || item.tick !== tick || item.playerId < 1 || item.playerId > this.playerIds.size ||
          !Number.isInteger(item.playerId) || typeof item.id !== 'string' || ids.has(item.id) ||
          !validInput(item.type, item.payload)) continue;
      ids.add(item.id);
      // Pozycja w zatwierdzonej paczce jest sekwencją nadaną przez serwer.
      ordered.push({ item, clientId: this.clientIds?.[item.playerId - 1] ?? String(item.playerId), seq });
    }
    ordered.sort((a, b) => compareClientIds(a.clientId, b.clientId) || a.seq - b.seq);
    this.frames.set(from, { tick, turn, commands: ordered.map(({ item }) => item) });
    this.liveTick = Math.max(this.liveTick, tick);
  }

  compareHash(playerId, tick, hash) {
    if (this.isHost || !Number.isInteger(tick) || tick < 1 || tick % HASH_CHECK_INTERVAL !== 0 ||
        Math.abs(tick - this.tick) > 2 * HASH_CHECK_INTERVAL || !HEX_HASH.test(hash)) return;
    const values = this.hashes.get(tick) ?? new Map();
    values.set(playerId, hash);
    this.hashes.set(tick, values);
    const host = values.get(this.playerIds.get(this.hostId));
    const local = values.get(this.localPlayerId);
    if (host && local && host !== local) this.beginRecovery('snapshot');
  }

  beginRecovery(mode) {
    if (this.closed || !this.loaded || (this.recovery && (this.recovery.mode === mode || this.recovery.mode === 'snapshot'))) return;
    this.recovery = { mode, tick: this.tick, startedAt: this.firstTurnStartedAt ?? performance.now() };
    this.nextRecoveryRequest = 0;
    this.onConnection?.(mode === 'snapshot' ? 'Rozjazd stanu — pobieram stan Hosta…' : 'Pobieram brakujące tury…');
    void this.serviceRecovery(performance.now());
  }

  async serviceRecovery(now) {
    const recovery = this.recovery;
    if (!recovery || this.closed) return;
    if (now - recovery.startedAt >= SYNC_DETAIL_TIMEOUT_MS && !recovery.reported) {
      recovery.reported = true;
      this.onConnection?.(recovery.mode === 'snapshot' ? 'Rozjazd stanu — ponawiam pobieranie.' :
        'Ponowne łączenie z Hostem… (brak tur)', true);
    }
    if (recovery.mode === 'snapshot' && this.downloadingSnapshot) return;
    if (now >= (this.nextRecoveryRequest ?? 0)) {
      this.nextRecoveryRequest = now + RESYNC_COOLDOWN_MS;
      try {
        if (!this.isHost) {
          const data = await this.request('request_resync', {
            matchId: this.manifest.matchId, mode: recovery.mode, tick: recovery.tick,
          }, 'fw_online_recovery');
          if (!this.closed && this.recovery === recovery && recovery.mode === 'turns') {
            for (const turn of data?.frames ?? []) this.receiveTurn(turn, true);
            void this.sync();
          }
        }
      } catch (error) {
        console.warn('Ponawiam synchronizację z Hostem.', error);
      }
    }
    if (recovery.mode === 'snapshot') void this.pollRecoverySnapshot();
  }

  async publishRecovery() {
    if (this.publishingRecovery || !this.loaded || this.closed) return;
    this.publishingRecovery = true;
    try {
      const { snapshot, stateHash } = this.onSnapshot();
      const { matchId, seed, mapId, players } = this.manifest;
      const body = { matchId, seed, mapId, playerCount: players.length, tick: this.tick,
        turn: this.turnNumber, stateHash, initialHash: this.initialHash, codec: 'gzip' };
      const data = compressRecovery(snapshot);
      const totalChunks = Math.ceil(data.length / SNAPSHOT_CHUNK_SIZE);
      const transferId = browserUuid();
      const upload = { matchId, transferId, totalChunks };
      const opened = await this.request('begin', { ...upload, meta: body }, RECOVERY_RPC);
      if (!opened?.accepted) return;
      for (let start = 0; start < totalChunks && !this.closed; start += SNAPSHOT_PARALLEL_PARTS) {
        const batch = [];
        for (let chunkIdx = start; chunkIdx < Math.min(totalChunks, start + SNAPSHOT_PARALLEL_PARTS); chunkIdx += 1) {
          const part = data.slice(chunkIdx * SNAPSHOT_CHUNK_SIZE, (chunkIdx + 1) * SNAPSHOT_CHUNK_SIZE);
          batch.push(this.request('store_part', { ...upload, chunkIdx, data: part }, RECOVERY_RPC));
        }
        const accepted = await Promise.all(batch);
        if (!accepted.every((result) => result?.accepted)) throw new Error('Serwer nie zapisał części stanu Hosta.');
      }
    } catch (error) {
      console.warn('Nie udało się wysłać stanu Hosta.', error);
    } finally {
      this.publishingRecovery = false;
    }
  }

  async pollRecoverySnapshot() {
    const recovery = this.recovery;
    const now = performance.now();
    if (this.closed || recovery?.mode !== 'snapshot' || this.loadingRecovery || now < (this.nextSnapshotPoll ?? 0)) return;
    this.loadingRecovery = true;
    this.nextSnapshotPoll = now + SNAPSHOT_POLL_MS;
    try {
      const { matchId, seed, mapId, players } = this.manifest;
      const data = await this.request('meta', { matchId }, RECOVERY_RPC);
      if (this.closed || this.recovery !== recovery || !data || data.matchId !== matchId ||
          data.seed !== seed || data.mapId !== mapId || data.playerCount !== players.length ||
          !Number.isSafeInteger(data.tick) || data.tick < recovery.tick ||
          !Number.isSafeInteger(data.turn) || data.turn < 0 || data.codec !== 'gzip' ||
          !HEX_HASH.test(data.stateHash ?? '') || !HEX_HASH.test(data.initialHash ?? '')) return;
      if (!Number.isSafeInteger(data.totalChunks) || data.totalChunks < 1 || data.totalChunks > MAX_SNAPSHOT_CHUNKS ||
          typeof data.transferId !== 'string') return;
      this.downloadingSnapshot = true;
      const parts = [];
      for (let start = 0; start < data.totalChunks; start += SNAPSHOT_PARALLEL_PARTS) {
        if (this.closed || this.recovery !== recovery) return;
        const batch = [];
        for (let chunkIdx = start; chunkIdx < Math.min(data.totalChunks, start + SNAPSHOT_PARALLEL_PARTS); chunkIdx += 1) {
          batch.push(this.request('read_part', { matchId, transferId: data.transferId, chunkIdx }, RECOVERY_RPC));
        }
        const replies = await Promise.all(batch);
        for (const [offset, part] of replies.entries()) {
          if (part?.transferId !== data.transferId || part.chunkIdx !== start + offset || part.totalChunks !== data.totalChunks ||
              typeof part.data !== 'string' || !part.data.length || part.data.length > SNAPSHOT_CHUNK_SIZE) return;
          parts.push(part.data);
        }
      }
      const snapshot = decompressRecovery(parts.join(''));
      if (this.closed || this.recovery !== recovery) return;
      this.onRestoreSnapshot(snapshot, data, this.localPlayerId);
      this.tick = data.tick;
      this.turnNumber = data.turn;
      this.liveTick = data.tick;
      this.initialHash = data.initialHash;
      this.initialHashVerified = true;
      this.hashes.clear();
      for (const [from, frame] of this.frames) {
        if (from < this.tick || frame.turn <= this.turnNumber) this.frames.delete(from);
        else this.liveTick = Math.max(this.liveTick, frame.tick);
      }
      this.finishRecovery();
      void this.sync();
    } catch (error) {
      console.warn('Odtwarzanie stanu Hosta zostanie ponowione.', error);
    } finally {
      this.loadingRecovery = false;
      this.downloadingSnapshot = false;
    }
  }

  finishRecovery() {
    this.recovery = null;
    this.firstTurnDeadline = this.firstTurnStartedAt = null;
    this.onConnection?.('');
    this.onProblem?.('Zsynchronizowano z Hostem');
  }

  advance(sim, onResult) {
    try {
      if (this.closed || this.finished || !this.loaded) return false;
      const now = performance.now();
      void this.flushIntents(now);
      if (!this.isHost && this.firstTurnDeadline && now >= this.firstTurnDeadline && !this.frames.has(this.tick) && !this.control?.paused) {
        this.beginRecovery('turns');
      }
      if (this.recovery) void this.serviceRecovery(now);
      if (this.recovery?.mode === 'snapshot') return false;
      let advanced = false;
      // Przy nadrabianiu po F5 przetwarzaj ograniczoną liczbę ramek w jednej iteracji.
      for (let count = 0; count < 4 && !this.closed && !sim.onlineFinished; count += 1) {
        const frame = this.frames.get(this.tick);
        if (!frame) break;
        if (frame.turn !== this.turnNumber + 1) {
          this.frames.delete(this.tick);
          this.beginRecovery('turns');
          void this.sync();
          break;
        }
        this.turnNumber = frame.turn;
        this.frames.delete(this.tick);
        while (this.tick < frame.tick && !this.closed && !sim.onlineFinished) {
          this.tick += 1;
          const live = this.tick >= this.liveTick - HASH_CHECK_INTERVAL;
          sim.stepOnline(this.tick === frame.tick ? frame.commands : [], live ? onResult : null, this.localPlayerId);
          if (sim.simTickCount !== this.tick) {
            this.beginRecovery('snapshot');
            return advanced;
          }
          if (live && this.tick % HASH_CHECK_INTERVAL === 0) {
            const hash = sim.getOnlineStateHash(this.turnNumber);
            this.compareHash(this.localPlayerId, this.tick, hash);
            this.request('hash', { matchId: this.manifest.matchId, tick: this.tick, hash }, 'fw_online_broadcast')
              .catch(() => {}); // Hash można porównać w następnym wspólnym punkcie kontrolnym.
            this.hashes.delete(this.tick - 3 * HASH_CHECK_INTERVAL);
            if (this.recovery?.mode === 'snapshot') return true;
          }
        }
        advanced = true;
        if (this.recovery?.mode === 'turns') this.finishRecovery();
        else if (this.firstTurnDeadline) {
          this.firstTurnDeadline = this.firstTurnStartedAt = null;
          this.onConnection?.('');
        }
      }
      if (!this.localEliminated && sim.isPlayerEliminated(this.localPlayerId)) {
        this.localEliminated = true;
        this.pendingIntents.length = 0;
      }
      if (sim.onlineFinished) {
        this.finished = true;
        clearInterval(this.syncTimer);
        clearInterval(this.clockTimer);
        if (this.isHost) this.ending = this.end('finished');
      } else if (this.isHost && !this.control?.paused && !this.controlling && this.tick === this.liveTick) {
        void this.releaseTurn(now, sim.speedMultiplier);
      }
      if (!this.finished && this.tick < this.liveTick && !this.frames.has(this.tick) &&
          performance.now() >= (this.nextReplayFetch ?? 0)) {
        this.nextReplayFetch = performance.now() + 200;
        this.beginRecovery('turns');
        this.sync();
      }
      return advanced;
    } catch (error) {
      console.error('Nie udało się wykonać wspólnego ticku.', error);
      this.beginRecovery('snapshot');
      return false;
    }
  }

  async releaseTurn(now, speed) {
    const duration = TURN_INTERVAL_MS / speed;
    if (this.releasing || now < this.nextRelease + duration || now < (this.nextTurnRequest ?? 0)) return;
    const from = this.tick;
    const chunks = Math.min(MAX_FRAME_TICKS / INPUT_DELAY_TICKS, Math.floor((now - this.nextRelease) / duration));
    this.releasing = true;
    // Przy głosowaniu za szybszą grą paczka zawiera więcej ticków, zamiast zalewać kanał osobnymi turami.
    this.nextTurnRequest = now + MIN_TURN_REQUEST_INTERVAL_MS;
    this.nextRelease = Math.max(now - duration, this.nextRelease + chunks * duration);
    try {
      const turn = await this.request('turn', {
        matchId: this.manifest.matchId, from, tick: from + chunks * INPUT_DELAY_TICKS,
        turn: this.turnNumber + 1, hash: this.initialHash,
      }, 'fw_intent_turns');
      if (turn?.intents && !this.closed) this.receiveTurn(turn);
    } catch {
      this.sync();
    } finally {
      this.releasing = false;
    }
  }

  async end(reason) {
    if (!this.isHost || !this.manifest) return;
    const body = { reason, matchId: this.manifest.matchId };
    try {
      await this.request('end', body);
    } catch {
      try {
        await this.request('end', body);
      } catch {
        console.warn('Nie udało się potwierdzić zamknięcia pokoju.');
      }
    }
  }

  fail(message) {
    if (this.closed) return false;
    this.close();
    this.onExit(message);
    return false;
  }

  close() {
    this.closed = true;
    this.connected = false;
    clearInterval(this.clockTimer);
    clearInterval(this.syncTimer);
    clearTimeout(this.connectTimer);
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    try { this.socket?.close(); } catch { /* Kanał może już być zamknięty. */ }
    this.socket = null;
  }
}
