import { normalizePlayerFlag } from './playerFlag.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, buildSupabaseHeaders, isCloudConfigured } from './cloudConfig.js';

export const INPUT_DELAY_TICKS = 3;
export const HASH_CHECK_INTERVAL = 100;
const FRAME_DURATION_MS = INPUT_DELAY_TICKS * 50;
const CLOCK_INTERVAL_MS = 20;
export const RECONNECT_TIMEOUT_MS = 15000;
export const LOBBY_TTL_MINUTES = 120;
const PING_INTERVAL_MS = 5000;
const SOCKET_ATTEMPT_MS = 4000;
const SYNC_INTERVAL_MS = 1200;
const MAX_FRAME_TICKS = 24;
const MAX_INPUTS_PER_PLAYER = 8;
const EVENT_NAME = 'fw_online_v1';
const ROOM_CODE = /^[A-Z]{8}$/;
const HEX_HASH = /^[0-9a-f]{1,8}$/;
const ACTION_ARGS = {
  'attack:launch': ['n', 'n', 'fraction'],
  'attack:cancel': ['id'],
  'attack:cancelTransport': ['id'],
  'attack:patrol': ['n', 'n'],
  'attack:deployShip': ['n', 'n'],
  'build:place': ['s', 'n', 'n'],
  'build:research': ['s'],
  'build:city': ['id'],
  'build:farm': ['id'],
  'build:ship': ['id'],
  'build:disarm': ['n'],
  'build:ratio': ['fraction'],
  'diplomacy:propose': ['n'],
  'diplomacy:break': ['n'],
  'diplomacy:troops': ['n', 'fraction'],
  'diplomacy:gold': ['n', 'fraction'],
  'diplomacy:embargo': ['n'],
  'diplomacy:chat': ['n', 's', 'target'],
  'diplomacy:respond': ['id', 'bool'],
  'missile:launch': ['id', 's', 'n', 'n'],
};

// Aktualne migracje prywatnych kanałów i wznowień są w cloudConfig.js (D2, D3).
const DIAGNOSTIC_TOPIC = 'realtime:floatwars:diagnostics';
const CLOUD_TEST_TIMEOUT_MS = 6000;

function realtimeEndpoint() {
  const endpoint = new URL(`${SUPABASE_URL}/realtime/v1/websocket`);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  endpoint.search = new URLSearchParams({ apikey: SUPABASE_ANON_KEY, vsn: '1.0.0' });
  return endpoint;
}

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
    previous?.close();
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

const ONLINE_PRESENCE_TOPIC = 'realtime:fw:online-presence';
// Supabase accepts up to five Presence calls per client in a rolling 30-second window.
const PRESENCE_TRACK_INTERVAL_MS = 6200;

export function subscribeToOnlinePresence({ sessionId, getProfile, onPresence, onGuestEdit }) {
  if (!isCloudConfigured()) return () => {};
  let socket;
  let timer;
  let retry;
  let lastTrack = -Infinity;
  let previousProfile;
  let presenceReady = false;
  let awaitingPong = false;
  const members = new Map();
  let stopped = false;
  let ref = 2;

  function send(topic, event, payload, explicitRef = String(++ref)) {
    socket.send(JSON.stringify({
      topic, event, payload, ref: explicitRef,
      join_ref: topic === ONLINE_PRESENCE_TOPIC ? '1' : topic === LIVE_PROFILE_TOPIC ? '2' : null,
    }));
  }

  function track() {
    if (!getProfile || !presenceReady || performance.now() - lastTrack < PRESENCE_TRACK_INTERVAL_MS) return;
    const profile = { sessionId, ...getProfile() };
    const signature = JSON.stringify(profile);
    if (signature === previousProfile) return;
    send(ONLINE_PRESENCE_TOPIC, 'presence', { event: 'track', payload: profile });
    previousProfile = signature;
    lastTrack = performance.now();
  }

  function updateMembers(event, payload) {
    if (!onPresence) return;
    if (event === 'presence_state') members.clear();
    const joins = event === 'presence_state' ? payload : payload.joins;
    for (const [id, entry] of Object.entries(joins ?? {})) {
      if (!ACCOUNT_UUID.test(id)) continue;
      const profile = entry?.metas?.find((meta) => meta.sessionId === id);
      if (profile) members.set(id, profile);
    }
    for (const [id, entry] of Object.entries(payload.leaves ?? {})) {
      const current = members.get(id);
      if (current && entry?.metas?.some((meta) => meta.phx_ref === current.phx_ref)) members.delete(id);
    }
    onPresence([...members.values()]);
  }

  function restart(active) {
    if (socket !== active) return;
    socket = null;
    clearInterval(timer);
    active?.close();
    clearTimeout(retry);
    members.clear();
    onPresence?.([]);
    if (!stopped) retry = setTimeout(connect, 2500);
  }

  function connect() {
    try {
      const active = new WebSocket(realtimeEndpoint());
      socket = active;
      presenceReady = false;
      awaitingPong = false;
      previousProfile = null;
      let joinedAt = performance.now();
      let nextPing = joinedAt + LIVE_PROFILE_HEARTBEAT_MS;
      active.addEventListener('open', () => {
        try {
          if (socket !== active) return;
          send(ONLINE_PRESENCE_TOPIC, 'phx_join', {
            config: { private: true, presence: { enabled: true, key: sessionId }, broadcast: { self: false } },
          }, '1');
          if (onGuestEdit) send(LIVE_PROFILE_TOPIC, 'phx_join', {
            config: { private: true, presence: { enabled: false }, broadcast: { self: false } },
          }, '2');
        } catch { restart(active); }
      });
      active.addEventListener('message', ({ data }) => {
        try {
          if (socket !== active) return;
          const { topic, event, payload, ref: responseRef } = JSON.parse(data);
          if (topic === 'phoenix' && event === 'phx_reply') awaitingPong = false;
          if (event === 'phx_error' || event === 'phx_close') return restart(active);
          if (topic === ONLINE_PRESENCE_TOPIC) {
            if (event === 'phx_reply' && responseRef === '1') {
              if (payload.status !== 'ok') return restart(active);
              joinedAt = performance.now();
              presenceReady = true;
              track();
            } else if (event === 'presence_state' || event === 'presence_diff') {
              updateMembers(event, payload);
            }
          } else if (topic === LIVE_PROFILE_TOPIC) {
            if (event === 'phx_reply' && responseRef === '2' && payload.status === 'ok') onGuestEdit?.();
            if (event === 'broadcast' && payload?.event === 'guest_profile_updated' &&
                payload.payload?.sessionId === sessionId) onGuestEdit?.();
          }
        } catch (error) {
          console.warn('Nie udało się odczytać obecności graczy.', error);
        }
      });
      active.addEventListener('close', () => restart(active));
      active.addEventListener('error', () => restart(active));
      timer = setInterval(() => {
        try {
          const now = performance.now();
          if (!presenceReady && now - joinedAt > CLOUD_TEST_TIMEOUT_MS) return restart(active);
          if (now >= nextPing) {
            if (awaitingPong) return restart(active);
            send('phoenix', 'heartbeat', {});
            awaitingPong = true;
            nextPing = now + LIVE_PROFILE_HEARTBEAT_MS;
          }
          track();
        } catch { restart(active); }
      }, 1000);
    } catch { restart(socket); }
  }

  connect();
  return () => {
    stopped = true;
    restart(socket);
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
      socket?.close();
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
      headers: buildSupabaseHeaders(), signal: AbortSignal.timeout(CLOUD_TEST_TIMEOUT_MS),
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

export class OnlineClient {
  constructor({ code, hostId, player, accountManager, onPresence, onLobbyStatus, onStart, onClock, onProblem, onExit, onControl }) {
    Object.assign(this, { code, hostId, player, accountManager, onPresence, onLobbyStatus, onStart, onClock, onProblem, onExit, onControl });
    this.topic = `realtime:room:${code}`;
    this.isHost = player.id === hostId;
    this.presence = new Map();
    this.hashes = new Map();
    this.frames = new Map();
    this.pendingCommands = [];
    this.tick = 0;
    this.liveTick = 0;
    this.ref = 1;
  }

  async connect() {
    if (this.closed || this.finished || this.socket) return;
    this.clockTimer ??= setInterval(() => this.onClock(), CLOCK_INTERVAL_MS);
    this.syncTimer ??= setInterval(() => this.sync(), SYNC_INTERVAL_MS);
    const attempt = setTimeout(() => this.disconnect(this.socket), SOCKET_ATTEMPT_MS);
    this.connectTimer = attempt;
    try {
      if (!ROOM_CODE.test(this.code)) return this.fail('Nieprawidłowy kod pokoju.');
      const session = await this.accountManager.getCloudSession();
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
              broadcast: { self: false, replication_ready: true },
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
    this.connected = this.joined = this.replicationReady = this.awaitingHeartbeat = false;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    clearInterval(this.pingTimer);
    socket?.close();
    if (!this.reconnectDeadline) {
      this.reconnectDeadline = performance.now() + RECONNECT_TIMEOUT_MS;
      this.onProblem('Utracono połączenie. Łączenie z pokojem…');
    }
    if (performance.now() >= this.reconnectDeadline) return this.fail('Nie udało się ponownie połączyć z pokojem.');
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), 600);
  }

  send(event, payload, topic = this.topic, ref = String(++this.ref)) {
    this.socket.send(JSON.stringify({ event, payload, topic, ref, join_ref: topic === this.topic ? '1' : null }));
  }

  async ping() {
    const socket = this.socket;
    try {
      if (!socket || this.closed) return;
      if (this.awaitingHeartbeat) return this.disconnect(socket);
      const session = await this.accountManager.getCloudSession();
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
        if (payload.status === 'ok' && payload.message === 'Replication connection established') {
          this.replicationReady = true;
          this.trackPresence();
        }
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
    if (!this.joined || !this.replicationReady || this.connected) return;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.connected = true;
    if (this.reconnectDeadline) this.onProblem('Przywrócono połączenie z pokojem.');
    this.reconnectDeadline = null;
    this.nextRelease = performance.now();
    this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
    this.send('presence', { event: 'track', payload: { flag: this.player.flag, profilePhotoSnapshot: true } });
    this.sync();
    this.flushCommands();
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
    for (const { id, nick } of this.manifest.players) {
      if (id === this.player.id || previous.has(id) === this.presence.has(id)) continue;
      this.onProblem(`Gracz ${nick} ${this.presence.has(id) ? 'wrócił' : 'rozłączył się'}.`);
    }
  }

  async request(kind, body = {}, rpc = 'fw_online_session') {
    const session = await this.accountManager.getCloudSession();
    if (session?.userId !== this.player.id) throw new Error('Sesja online wygasła.');
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(SUPABASE_ANON_KEY, { Authorization: `Bearer ${session.accessToken}` }),
      body: JSON.stringify({ p_code: this.code, p_kind: kind, p_body: body }),
      signal: AbortSignal.timeout(SOCKET_ATTEMPT_MS),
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
    if (!this.isHost || !this.connected || this.closed || this.starting || this.manifest) return false;
    this.starting = manifest;
    try {
      const result = await this.request('start', manifest);
      if (result?.status !== 'running') throw new Error('Pokój jest już zamknięty lub wygasł.');
      await this.sync();
      return true;
    } catch (error) {
      // Odpowiedź mogła zaginąć po zatwierdzeniu startu. Odczyt stanu rozstrzyga wynik.
      await this.sync();
      if (this.manifest) return true;
      this.onProblem(error.message || 'Nie udało się potwierdzić startu. Spróbuj ponownie.');
      this.onLobbyStatus?.();
      return false;
    } finally {
      this.starting = null;
    }
  }

  async sync() {
    if (this.closed || this.finished || this.syncing || (this.isHost && !this.connected)) return;
    this.syncing = true;
    try {
      const expected = this.manifest?.matchId ?? this.expectedMatchId;
      const data = await this.request('sync', { tick: this.tick, ...(expected && { matchId: expected }) });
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
        if (expected || data.status === 'running') {
          const message = 'Nie udało się odczytać danych startowych meczu. Ponawiam próbę…';
          if (this.loaded) return this.fail('Nie można wznowić tego meczu online.');
          this.showStartProblem(message);
        }
        return;
      }
      if (!this.manifest && performance.now() >= (this.nextStartAttempt ?? 0)) await this.loadMatch(data.manifest);
      if (this.closed || !this.loaded) return;
      this.liveTick = Math.max(this.liveTick, data.tick);
      this.applyControl(data.control);
      const hashes = this.manifest.players.map(({ id }) => data.ready[id]);
      if (hashes.every((hash) => HEX_HASH.test(hash ?? ''))) {
        if (new Set(hashes).size !== 1 || hashes[0] !== this.initialHash) {
          this.showStartProblem('Dane startowe graczy różnią się. Wszyscy gracze powinni odświeżyć grę do tej samej wersji.');
          return;
        }
        this.ready = true;
      }
      if (!data.ready[this.player.id] && this.initialHash) {
        await this.request('ready', { matchId: this.manifest.matchId, hash: this.initialHash });
      }
      for (const frame of data.frames) this.receiveFrame(frame);
      this.flushCommands();
    } catch (error) {
      if (this.closed) return;
      if (error.retryable === false) {
        const message = 'Pokój nie jest już dostępny dla tego konta.';
        if (this.loaded) return this.fail(message);
        return this.showStartProblem(message);
      }
      this.syncFailedAt ??= performance.now();
      if (performance.now() - this.syncFailedAt >= RECONNECT_TIMEOUT_MS) {
        const message = 'Nie udało się przywrócić synchronizacji z pokojem.';
        if (this.loaded) return this.fail(message);
        this.showStartProblem(`${message} Ponawiam próbę…`);
      }
    } finally {
      this.syncing = false;
    }
  }

  async loadMatch(manifest) {
    try {
      if (!manifest?.matchId || !Number.isInteger(manifest.seed) ||
          !Array.isArray(manifest.players) || manifest.players[0]?.id !== this.hostId) {
        throw new Error('Nieprawidłowe dane meczu.');
      }
      const checkpointTick = manifest.tick ?? 0;
      if (!Number.isSafeInteger(checkpointTick) || checkpointTick < 0 ||
          (!manifest.saveId && checkpointTick !== 0)) throw new Error('Nieprawidłowy tick startowy.');
      this.playerIds = new Map(manifest.players.map(({ id }, i) => [id, i + 1]));
      this.localPlayerId = this.playerIds.get(this.player.id);
      if (!this.localPlayerId || this.playerIds.size !== manifest.players.length) {
        throw new Error('Nieprawidłowa lista graczy online.');
      }
      this.tick = checkpointTick;
      this.manifest = manifest;
      let matchOptions = manifest;
      if (manifest.profilePhotoSnapshot === true && !manifest.saveId) {
        const { ok, data } = await this.accountManager.profileRpc('fw_match_photo_flags', {
          p_code: this.code,
          p_match_id: manifest.matchId,
        }, this.player.id);
        if (!ok || !data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Nie udało się pobrać flag startowych.');
        }
        if (this.closed) return;
        matchOptions = {
          ...manifest,
          players: manifest.players.map((player) => ({
            ...player,
            flag: normalizePlayerFlag(data[player.id]) ?? player.flag,
          })),
        };
      }
      this.initialHash = await this.onStart(matchOptions, this.localPlayerId);
      this.loaded = true;
      this.lastStartProblem = null;
    } catch (error) {
      if (this.closed) return;
      this.loaded = false;
      this.manifest = null;
      this.nextStartAttempt = performance.now() + 2500;
      this.showStartProblem(error.message || 'Nie udało się wczytać meczu online.');

    }
  }

  showStartProblem(message) {
    if (this.lastStartProblem === message) return;
    this.lastStartProblem = message;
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
    if (fromHost && kind === 'start') {
      this.sync();
      return;
    }
    if (!this.manifest || body.matchId !== this.manifest.matchId) return;
    if (fromHost && kind === 'frame') this.receiveFrame(body);
    if (fromHost && kind === 'control') this.applyControl(body);
    if (fromHost && kind === 'end') {
      if (body.reason === 'host_left') return this.fail('Host opuścił pokój. Powrót do Menu.');
      this.sync();
    }
    const playerId = this.playerIds.get(senderId);
    if (kind === 'hash' && playerId) this.compareHash(playerId, body.tick, body.hash);
  }

  applyControl(control) {
    if (!this.loaded || !control || control.revision <= (this.control?.revision ?? -1)) return;
    this.control = control;
    this.nextRelease = performance.now();
    this.onControl(control);
  }

  async setControl(change) {
    if (!this.isHost || !this.ready || this.closed || this.finished || !this.connected || this.controlling) return false;
    this.controlling = true;
    try {
      const data = await this.request('control', { ...change, matchId: this.manifest.matchId });
      if (this.closed || data.status === 'closed') return false;
      this.applyControl(data);
      return true;
    } catch {
      this.sync();
      this.onProblem('Nie udało się potwierdzić zmiany ustawień meczu.');
      return false;
    } finally {
      this.controlling = false;
    }
  }

  queue(type, payload) {
    try {
      if (!this.ready || !this.connected || this.closed || this.finished || this.control?.paused ||
          this.pendingCommands.length >= MAX_INPUTS_PER_PLAYER || !validInput(type, payload)) return false;
      this.pendingCommands.push({ id: crypto.randomUUID(), matchId: this.manifest.matchId, type, payload });
      this.flushCommands();
      return true;
    } catch (error) {
      console.warn('Nie udało się dodać polecenia online.', error);
      return false;
    }
  }

  async flushCommands() {
    if (!this.connected || this.sendingCommands || this.closed || this.finished) return;
    this.sendingCommands = true;
    try {
      while (this.connected && !this.closed && this.pendingCommands.length) {
        const command = this.pendingCommands[0];
        try {
          const result = await this.request('command', command);
          this.pendingCommands.shift();
          if (!result?.accepted && !this.closed) this.onProblem('Polecenie online jest teraz niedostępne.');
        } catch (error) {
          if (error.retryable !== false) break; // Ponowna próba zachowuje identyfikator komendy.
          this.pendingCommands.shift();
          if (!this.closed) this.onProblem('Serwer odrzucił polecenie online.');
        }
      }
    } finally {
      this.sendingCommands = false;
    }
  }

  receiveFrame({ from, tick, commands }) {
    if (!Number.isSafeInteger(from) || from < this.tick || this.frames.has(from) ||
        !Number.isSafeInteger(tick) || tick - from < INPUT_DELAY_TICKS || tick - from > MAX_FRAME_TICKS ||
        (tick - from) % INPUT_DELAY_TICKS || !Array.isArray(commands) ||
        commands.length > this.playerIds.size * MAX_INPUTS_PER_PLAYER) return;
    const ids = new Set();
    const ordered = commands.filter((item) => {
      if (!item || item.tick !== tick || item.playerId < 1 || item.playerId > this.playerIds.size ||
          !Number.isInteger(item.playerId) || typeof item.id !== 'string' || ids.has(item.id) ||
          !validInput(item.type, item.payload)) return false;
      ids.add(item.id);
      return true;
    }).sort((a, b) => a.tick - b.tick || a.playerId - b.playerId);
    this.frames.set(from, { tick, commands: ordered });
    this.liveTick = Math.max(this.liveTick, tick);
  }

  compareHash(playerId, tick, hash) {
    if (!Number.isInteger(tick) || tick < 1 || tick % HASH_CHECK_INTERVAL !== 0 ||
        Math.abs(tick - this.tick) > 2 * HASH_CHECK_INTERVAL || !HEX_HASH.test(hash)) return;
    const values = this.hashes.get(tick) ?? new Map();
    values.set(playerId, hash);
    this.hashes.set(tick, values);
    if (new Set(values.values()).size > 1) this.fail(`Desynchronizacja stanu meczu (tick ${tick}).`);
  }

  advance(sim, onResult) {
    try {
      if (this.closed || this.finished || !this.loaded || !this.ready) return false;
      let advanced = false;
      // Przy nadrabianiu po F5 przetwarzaj ograniczoną liczbę ramek w jednej iteracji.
      for (let count = 0; count < 4 && !this.closed && !sim.onlineFinished; count += 1) {
        const frame = this.frames.get(this.tick);
        if (!frame) break;
        this.frames.delete(this.tick);
        while (this.tick < frame.tick && !this.closed && !sim.onlineFinished) {
          this.tick += 1;
          const live = this.tick >= this.liveTick - HASH_CHECK_INTERVAL;
          sim.stepOnline(this.tick === frame.tick ? frame.commands : [], live ? onResult : null);
          if (sim.simTickCount !== this.tick) return this.fail('Desynchronizacja licznika ticków online.');
          if (live && this.tick % HASH_CHECK_INTERVAL === 0) {
            const hash = sim.getOnlineStateHash();
            this.compareHash(this.localPlayerId, this.tick, hash);
            this.request('hash', { matchId: this.manifest.matchId, tick: this.tick, hash }, 'fw_online_broadcast')
              .catch(() => {}); // Hash można porównać w następnym wspólnym punkcie kontrolnym.
            this.hashes.delete(this.tick - 3 * HASH_CHECK_INTERVAL);
          }
        }
        advanced = true;
      }
      if (sim.onlineFinished) {
        this.finished = true;
        clearInterval(this.syncTimer);
        clearInterval(this.clockTimer);
        if (this.isHost) this.ending = this.end('finished');
      } else if (this.isHost && this.connected && !this.control?.paused && !this.controlling && this.tick === this.liveTick) {
        this.releaseFrame(sim.speedMultiplier);
      }
      if (!this.finished && this.tick < this.liveTick && !this.frames.has(this.tick) &&
          performance.now() >= (this.nextReplayFetch ?? 0)) {
        this.nextReplayFetch = performance.now() + 200;
        this.sync();
      }
      return advanced;
    } catch (error) {
      console.error('Nie udało się wykonać wspólnego ticku.', error);
      this.fail('Błąd synchronizacji meczu online.');
      return false;
    }
  }

  async releaseFrame(speed) {
    const now = performance.now();
    const duration = FRAME_DURATION_MS / speed;
    if (this.releasing || now < this.nextRelease + duration) return;
    const from = this.tick;
    const chunks = Math.min(MAX_FRAME_TICKS / INPUT_DELAY_TICKS, Math.floor((now - this.nextRelease) / duration));
    this.releasing = true;
    this.nextRelease = Math.max(now - duration, this.nextRelease + chunks * duration);
    try {
      const frame = await this.request('frame', {
        matchId: this.manifest.matchId, from, tick: from + chunks * INPUT_DELAY_TICKS,
      });
      if (frame?.commands && !this.closed) this.receiveFrame(frame);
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
    this.socket?.close();
    this.socket = null;
  }
}
