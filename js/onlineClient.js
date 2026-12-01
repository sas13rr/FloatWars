import { SUPABASE_URL, SUPABASE_ANON_KEY, buildSupabaseHeaders } from './cloudConfig.js';

export const INPUT_DELAY_TICKS = 3;
export const HASH_CHECK_INTERVAL = 100;
const FRAME_DURATION_MS = INPUT_DELAY_TICKS * 50;
const CLOCK_INTERVAL_MS = 20;
const PING_INTERVAL_MS = 25_000;
const ROOM_TIMEOUT_MS = 15_000;
const START_TIMEOUT_MS = 45_000;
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

/**
 * Po instalacji schematu z cloudConfig.js uruchom poniższy SQL w SQL Editor.
 * W ustawieniach Realtime wyłącz publiczny dostęp do kanałów. Każdy gracz używa
 * własnego konta FloatWars. Podpis nadawcy pochodzi z sesji Auth w RPC.
 *
 * begin;
 * create schema if not exists fw_online_private;
 * revoke all on schema fw_online_private from public, anon, authenticated;
 * grant usage on schema fw_online_private to authenticated;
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
 * commit;
 */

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
  constructor({ code, hostId, player, accountManager, onPresence, onStart, onClock, onProblem }) {
    this.code = code;
    this.topic = `realtime:room:${code}`;
    this.hostId = hostId;
    this.player = player;
    this.accountManager = accountManager;
    this.onPresence = onPresence;
    this.onStart = onStart;
    this.onClock = onClock;
    this.onProblem = onProblem;
    this.isHost = player.id === hostId;
    this.presence = new Map();
    this.readyPlayers = new Map();
    this.hashes = new Map();
    this.commands = [];
    this.frames = [];
    this.tick = 0;
    this.releasedTick = 0;
    this.ref = 1;
  }

  async connect() {
    try {
      if (!ROOM_CODE.test(this.code)) throw new Error('Nieprawidłowy kod pokoju.');
      const session = await this.accountManager.getCloudSession();
      if (this.closed) return;
      if (session?.userId !== this.player.id) throw new Error('Zaloguj się ponownie, aby dołączyć online.');
      this.accessToken = session.accessToken;
      const endpoint = new URL(`${SUPABASE_URL}/realtime/v1/websocket`);
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      endpoint.search = new URLSearchParams({ apikey: SUPABASE_ANON_KEY, vsn: '1.0.0' });
      this.socket = new WebSocket(endpoint);
      this.connectTimer = setTimeout(() => this.fail('Nie udało się połączyć z Realtime.'), ROOM_TIMEOUT_MS);
      this.socket.addEventListener('open', () => {
        try {
          this.send('phx_join', {
            config: {
              private: true,
              presence: { key: this.player.id, enabled: true },
              broadcast: { self: false, replication_ready: true },
            },
            access_token: this.accessToken,
          }, this.topic, '1');
        } catch {
          this.fail('Nie udało się otworzyć kanału pokoju.');
        }
      });
      this.socket.addEventListener('message', ({ data }) => this.receive(data));
      this.socket.addEventListener('close', () => this.fail('Utracono połączenie z pokojem online.'));
      this.socket.addEventListener('error', () => this.fail('Błąd połączenia z Supabase Realtime.'));
    } catch (error) {
      this.fail(error.message || 'Nie udało się połączyć z pokojem.');
    }
  }

  send(event, payload, topic = this.topic, ref = String(++this.ref)) {
    this.socket.send(JSON.stringify({ event, payload, topic, ref, join_ref: topic === this.topic ? '1' : null }));
  }

  async ping() {
    try {
      if (this.closed) return;
      if (this.awaitingHeartbeat) return this.fail('Brak odpowiedzi Supabase Realtime.');
      const session = await this.accountManager.getCloudSession();
      if (this.closed) return;
      if (session?.userId !== this.player.id) return this.fail('Sesja online wygasła.');
      if (this.accessToken !== session.accessToken) {
        this.accessToken = session.accessToken;
        this.send('access_token', { access_token: this.accessToken });
      }
      this.awaitingHeartbeat = true;
      this.send('heartbeat', {}, 'phoenix');
    } catch {
      this.fail('Nie udało się odświeżyć połączenia Realtime.');
    }
  }

  receive(raw) {
    try {
      if (this.closed) return;
      const { topic, event, ref, payload } = JSON.parse(raw);
      if (topic === 'phoenix' && event === 'phx_reply') this.awaitingHeartbeat = false;
      if (topic !== this.topic) return;
      if (event === 'phx_reply' && ref === '1') {
        if (payload.status !== 'ok') return this.fail('Brak dostępu do kanału Realtime tego pokoju.');
        this.joined = true;
        this.trackPresence();
      } else if (event === 'system' && payload?.extension === 'system') {
        if (payload.status === 'error') return this.fail('Nie udało się uruchomić Broadcast w Supabase.');
        if (payload.status === 'ok' && payload.message === 'Replication connection established') {
          this.replicationReady = true;
          this.trackPresence();
        }
      } else if (event === 'phx_close' || event === 'phx_error') {
        this.fail('Zamknięto kanał Realtime pokoju.');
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
    this.connected = true;
    this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
    this.send('presence', { event: 'track', payload: { flag: this.player.flag } });
  }

  updatePresence(event, payload) {
    if (event === 'presence_state') this.presence.clear();
    for (const [id, { metas }] of Object.entries(event === 'presence_state' ? payload : payload.joins)) {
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
    const online = new Map([...this.presence].map(([id, metas]) => [id, metas.values().next().value]));
    this.onPresence(online);
    if (this.manifest && !this.finished && this.manifest.players.some(({ id }) => !online.has(id))) {
      this.fail('Gracz rozłączył się. Mecz online został zatrzymany.');
    }
  }

  async broadcast(kind, body) {
    try {
      const session = await this.accountManager.getCloudSession();
      if (this.closed) return false;
      if (session?.userId !== this.player.id) throw new Error('Sesja online wygasła.');
      const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/fw_online_broadcast`, {
        method: 'POST',
        headers: buildSupabaseHeaders(SUPABASE_ANON_KEY, { Authorization: `Bearer ${session.accessToken}` }),
        body: JSON.stringify({ p_code: this.code, p_kind: kind, p_body: body }),
        signal: AbortSignal.timeout(ROOM_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('Supabase odrzuciło wiadomość pokoju online.');
      return true;
    } catch (error) {
      this.fail(error.message || 'Nie udało się wysłać polecenia online.');
      return false;
    }
  }

  async start(manifest) {
    if (!this.isHost || !this.connected || this.closed || this.starting || this.manifest) return false;
    this.starting = true;
    this.lastProgress = performance.now();
    this.startClock();
    return this.broadcast('start', manifest);
  }

  async loadMatch(manifest) {
    try {
      if (this.manifest || !manifest?.matchId || !Number.isInteger(manifest.seed) ||
          !Array.isArray(manifest.players) || manifest.players[0]?.id !== this.hostId) return;
      const index = manifest.players.findIndex(({ id }) => id === this.player.id);
      if (index < 0) return this.fail('Mecz w tym pokoju już trwa.');
      this.localPlayerId = index + 1;
      this.playerIds = new Map(manifest.players.map(({ id }, i) => [id, i + 1]));
      if (this.playerIds.size !== manifest.players.length) return this.fail('Lista graczy online jest nieprawidłowa.');
      this.manifest = manifest;
      this.lastProgress = performance.now();
      this.startClock();
      const hash = await this.onStart(manifest, this.localPlayerId);
      if (this.closed) return;
      await this.broadcast('ready', { matchId: manifest.matchId, hash });
    } catch (error) {
      console.warn('Błąd wspólnego startu meczu.', error);
      this.fail('Nie udało się uruchomić wspólnego meczu online.');
    }
  }

  handleBroadcast(message) {
    const { senderId, kind, body } = message ?? {};
    if (!body) return;
    if (kind === 'start' && senderId === this.hostId) {
      this.loadMatch(body);
      return;
    }
    if (!this.manifest) {
      if (kind === 'frame' && senderId === this.hostId) this.fail('Mecz w tym pokoju już trwa.');
      return;
    }
    const playerId = this.playerIds.get(senderId);
    if (!playerId || body.matchId !== this.manifest.matchId) return;
    if (kind === 'ready' && HEX_HASH.test(body.hash)) {
      this.readyPlayers.set(playerId, body.hash);
      if (this.readyPlayers.size === this.playerIds.size) {
        if (new Set(this.readyPlayers.values()).size !== 1) return this.fail('Desynchronizacja mapy startowej.');
        this.ready = true;
        this.lastProgress = performance.now();
      }
    }
    if (kind === 'command' && this.isHost && this.ready) this.acceptCommand(playerId, body.command);
    if (kind === 'frame' && senderId === this.hostId) this.receiveFrame(body);
    if (kind === 'hash') this.compareHash(playerId, body.tick, body.hash);
  }

  acceptCommand(playerId, command) {
    if (!command || command.playerId !== playerId || !Number.isSafeInteger(command.tick) ||
        !validInput(command.type, command.payload)) return false;
    if (this.commands.filter((item) => item.playerId === playerId).length >= MAX_INPUTS_PER_PLAYER) return false;
    this.commands.push({
      ...command,
      tick: Math.max(this.tick, this.releasedTick) + INPUT_DELAY_TICKS,
    });
    return true;
  }

  queue(type, payload) {
    if (!this.ready || this.closed || this.finished || !validInput(type, payload)) return false;
    const command = { tick: this.tick + INPUT_DELAY_TICKS, playerId: this.localPlayerId, type, payload };
    if (this.isHost) return this.acceptCommand(this.localPlayerId, command);
    this.broadcast('command', { matchId: this.manifest.matchId, command });
    return true;
  }

  receiveFrame({ tick, commands }) {
    const expected = (this.frames.at(-1)?.tick ?? this.tick) + INPUT_DELAY_TICKS;
    if (!Number.isSafeInteger(tick) || tick < expected) return;
    if (tick !== expected || !Array.isArray(commands) || commands.length > this.playerIds.size * MAX_INPUTS_PER_PLAYER ||
        commands.some((item) => !item || item.tick !== tick || item.playerId < 1 || item.playerId > this.playerIds.size ||
          !Number.isInteger(item.playerId) || !validInput(item.type, item.payload))) {
      return this.fail('Desynchronizacja kolejki poleceń online.');
    }
    this.frames.push({ tick, commands });
    this.onClock();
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
      if (this.closed || this.finished || (!this.manifest && !this.starting)) return false;
      // Ten zegar steruje tylko wysyłaniem ramek i limitami połączenia.
      const now = performance.now();
      if (now - this.lastProgress > (this.ready ? ROOM_TIMEOUT_MS : START_TIMEOUT_MS)) {
        this.fail(this.ready ? 'Brak synchronizacji z gospodarzem pokoju.' : 'Nie wszyscy gracze wczytali mecz online.');
        return false;
      }

      let advanced = false;
      const frame = this.frames.shift();
      if (frame) {
        this.ready = true;
        while (this.tick < frame.tick && !sim.onlineFinished) {
          this.tick += 1;
          sim.stepOnline(this.tick === frame.tick ? frame.commands : [], onResult);
          if (sim.simTickCount !== this.tick) return this.fail('Desynchronizacja licznika ticków online.');
          if (this.tick % HASH_CHECK_INTERVAL === 0) {
            const hash = sim.getOnlineStateHash();
            this.broadcast('hash', { matchId: this.manifest.matchId, tick: this.tick, hash });
            this.hashes.delete(this.tick - 3 * HASH_CHECK_INTERVAL);
          }
        }
        advanced = true;
        this.lastProgress = now;
        this.finished = sim.onlineFinished;
        if (this.finished) clearInterval(this.clockTimer);
      }

      const frameDue = this.ready && this.isHost && !this.finished && this.releasedTick === this.tick;
      if (frameDue && now - (this.lastRelease ?? 0) >= FRAME_DURATION_MS / sim.speedMultiplier) {
        this.releasedTick = this.tick + INPUT_DELAY_TICKS;
        this.lastRelease = now;
        const commands = this.commands.splice(0);
        this.broadcast('frame', { matchId: this.manifest.matchId, tick: this.releasedTick, commands });
      }
      return advanced;
    } catch (error) {
      console.error('Nie udało się wykonać wspólnego ticku.', error);
      this.fail('Błąd synchronizacji meczu online.');
      return false;
    }
  }

  startClock() {
    this.clockTimer ??= setInterval(() => this.onClock(), CLOCK_INTERVAL_MS);
  }

  fail(message) {
    if (this.closed) return;
    this.close();
    this.onProblem(message);
  }

  close() {
    this.closed = true;
    this.connected = false;
    clearInterval(this.clockTimer);
    clearTimeout(this.connectTimer);
    clearInterval(this.pingTimer);
    this.socket?.close();
  }
}
