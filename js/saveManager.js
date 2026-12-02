import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  CLOUD_TABLES,
  isCloudConfigured,
  buildSupabaseHeaders,
  getBrowserStorage,
} from './cloudConfig.js';
import { getMapConfigById } from './mapsConfig.js';

/**
 * System zapisu i wczytywania meczów FloatWars (Solo + Lobby/Multiplayer) z kompresją RLE.
 * - Kompresuje Int16Array `ownerGrid` do lekkich par [ownerId, runLength] (kilkadziesiąt KB).
 * - Obsługuje chmurę Supabase REST (tabela `fw_saves`) oraz automatyczny fallback `localStorage`.
 * - Obsługuje eksport i import plików zapasowych `.floatwars` ze ścisłą walidacją struktury.
 */

export const SAVE_SCHEMA_VERSION = 5;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024; // 4 MB limit bezpieczeństwa
const LOCAL_SAVES_KEY = 'floatwars.saves.v1';
const LEGACY_CONSTRUCTED_CAP = 10;

export function readConstructedCounts(faction) {
  const legacyCount = (buildings) => Math.min(Array.isArray(buildings) ? buildings.length : 0, LEGACY_CONSTRUCTED_CAP);
  const counts = {
    city: legacyCount(faction.cities),
    fort: legacyCount(faction.forts),
    factory: legacyCount(faction.factories),
    farm: legacyCount(Array.isArray(faction.farms) ? faction.farms.filter((farm) => farm?.type === 'farm' && farm.level >= 1) : []),
    port: legacyCount(faction.ports),
  };
  try {
    for (const type of Object.keys(counts)) {
      const saved = faction.constructed?.[type];
      if (Number.isSafeInteger(saved) && saved >= 0) counts[type] = saved;
    }
  } catch (error) {
    console.warn('Nie udało się odczytać licznika zbudowanych budynków.', error);
  }
  return counts;
}

/**
 * Koduje siatkę właścicieli pikseli (Int16Array) w formacie RLE: [ownerId, count, ownerId, count, ...].
 * @param {Int16Array|number[]} ownerGrid
 * @returns {number[]}
 */
export function encodeOwnerGridRLE(ownerGrid) {
  const len = ownerGrid ? ownerGrid.length : 0;
  if (len === 0) return [];

  const out = [];
  let current = ownerGrid[0];
  let run = 1;

  for (let i = 1; i < len; i += 1) {
    const val = ownerGrid[i];
    if (val === current) {
      run += 1;
    } else {
      out.push(current, run);
      current = val;
      run = 1;
    }
  }
  out.push(current, run);
  return out;
}

/**
 * Dekoduje tablicę RLE z powrotem do Int16Array o oczekiwanej długości.
 * @param {number[]} rleArray
 * @param {number} expectedLength
 * @returns {Int16Array}
 */
export function decodeOwnerGridRLE(rleArray, expectedLength) {
  if (!Array.isArray(rleArray) || rleArray.length % 2 !== 0) {
    throw new Error('Uszkodzony format RLE siatki terytoriów.');
  }
  if (!Number.isInteger(expectedLength) || expectedLength <= 0 || expectedLength > 4_000_000) {
    throw new Error('Nieprawidłowy rozmiar mapy w zapisie.');
  }

  const grid = new Int16Array(expectedLength);
  let offset = 0;

  for (let i = 0; i < rleArray.length; i += 2) {
    const ownerId = Number(rleArray[i]);
    const count = Number(rleArray[i + 1]);
    if (!Number.isInteger(ownerId) || !Number.isInteger(count) || count <= 0) {
      throw new Error('Nieprawidłowy wpis RLE w zapisie.');
    }
    if (offset + count > expectedLength) {
      throw new Error('Przepełnienie bufora podczas dekodowania RLE.');
    }
    grid.fill(ownerId, offset, offset + count);
    offset += count;
  }

  if (offset !== expectedLength) {
    throw new Error('Rozmiar zdekodowanej mapy nie zgadza się z oczekiwanym.');
  }

  return grid;
}

/**
 * Buduje kompletny, serializowalny snapshot stanu meczu z obiektu Simulation.
 */
export function serializeMatchState(simulation, { lobby = null, title = '', onlinePlayers = null } = {}) {
  if (!simulation || !simulation.mapData) {
    throw new Error('Brak aktywnej symulacji do zapisania.');
  }

  const snapshot = simulation.exportSnapshot();
  const mapCfg = getMapConfigById(snapshot.mapId);
  const mode = lobby && lobby.mode !== 'solo' ? 'lobby' : 'solo';
  const lobbyCode = mode === 'lobby' && lobby?.code ? lobby.code : null;

  const cleanTitle =
    String(title || '').trim().slice(0, 60) ||
    (mode === 'lobby'
      ? `Lobby ${lobbyCode || ''} — ${mapCfg.name}`
      : `Solo — ${mapCfg.name}`);

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    mode,
    lobbyCode,
    title: cleanTitle,
    mapId: snapshot.mapId,
    mapName: mapCfg.name,
    elapsedSeconds: Math.round((snapshot.elapsedSeconds || 0) * 10) / 10,
    controlPct: Math.round((snapshot.playerControlPct || 0) * 10) / 10,
    updatedAt: new Date().toISOString(),
    payload: {
      ...snapshot,
      ownerGridRLE: encodeOwnerGridRLE(simulation.ownerGrid),
      ...(mode === 'lobby' && onlinePlayers ? {
        online: {
          tick: simulation.simTickCount,
          players: onlinePlayers.map(({ id, nick, flag }) => ({ id, nick, flag: flag ?? null })),
        },
      } : {}),
      lobby: lobby
        ? {
            mode: lobby.mode,
            visibility: lobby.visibility,
            code: lobby.code,
            settings: { ...lobby.settings },
            players: Array.isArray(lobby.players)
              ? lobby.players.map((p) => ({
                  id: p.id,
                  nick: p.nick,
                  isHost: Boolean(p.isHost),
                  isLocal: Boolean(p.isLocal),
                }))
              : [],
          }
        : null,
    },
  };
}

export function getSavedOnlinePlayers(record) {
  const payload = record?.payload;
  const players = payload?.online?.players ?? payload?.lobby?.players;
  if (!Array.isArray(players) || players.length < 2 || players.length > 100) return null;
  const accountId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (!players.every((player) => player && accountId.test(player.id)) ||
      new Set(players.map(({ id }) => id)).size !== players.length) return null;
  return players;
}

/**
 * Waliduje strukturę obiektu zapisu przed wczytaniem do silnika.
 */
export function validateSaveRecord(record) {
  if (!record || typeof record !== 'object') {
    return { ok: false, error: 'Zapis nie jest poprawnym obiektem JSON.' };
  }
  const payload = record.payload;
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Brak danych stanu meczu (payload).' };
  }
  if (typeof payload.mapId !== 'string' || !payload.mapId) {
    return { ok: false, error: 'Zapis nie określa identyfikatora mapy.' };
  }
  const expectedLen = Number(payload.width) * Number(payload.height);
  if (!Number.isInteger(expectedLen) || expectedLen <= 0) {
    return { ok: false, error: 'Nieprawidłowe wymiary mapy w zapisie.' };
  }
  if (!Array.isArray(payload.ownerGridRLE) || payload.ownerGridRLE.length === 0) {
    return { ok: false, error: 'Brak skompresowanej siatki terytoriów RLE.' };
  }
  if (!Array.isArray(payload.factions) || payload.factions.length === 0) {
    return { ok: false, error: 'Zapis nie zawiera frakcji.' };
  }
  try {
    // Szybka weryfikacja sumy długości RLE
    let sum = 0;
    for (let i = 0; i < payload.ownerGridRLE.length; i += 2) {
      const count = Number(payload.ownerGridRLE[i + 1]);
      if (!Number.isInteger(count) || count <= 0) {
        return { ok: false, error: 'Uszkodzone dane RLE w zapisie.' };
      }
      sum += count;
    }
    if (sum !== expectedLen) {
      return { ok: false, error: 'Rozmiar terytorium nie odpowiada wymiarom mapy.' };
    }
  } catch {
    return { ok: false, error: 'Błąd walidacji danych terytorium.' };
  }
  return { ok: true };
}

export function exportSaveToJsonString(record) {
  return JSON.stringify(record);
}

export function parseImportedSaveJson(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return { ok: false, error: 'Plik zapisu jest pusty.' };
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: 'Plik zapisu przekracza bezpieczny limit rozmiaru (4 MB).' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Nieprawidłowa składnia JSON w pliku .floatwars.' };
  }
  const check = validateSaveRecord(parsed);
  if (!check.ok) return check;
  return { ok: true, record: parsed };
}

function generateSaveId(mode = 'solo') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `fw_${mode}_${Date.now()}_${rand}`;
}

export class SaveManager {
  constructor({
    storage = getBrowserStorage(),
    fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    supabaseUrl = SUPABASE_URL,
    supabaseAnonKey = SUPABASE_ANON_KEY,
    accountManager = null,
  } = {}) {
    this.storage = storage;
    this.fetchImpl = fetchImpl;
    this.supabaseUrl = String(supabaseUrl ?? '').trim().replace(/\/+$/, '');
    this.supabaseAnonKey = String(supabaseAnonKey ?? '').trim();
    this.accountManager = accountManager;
  }

  isCloudMode() {
    return isCloudConfigured(this.supabaseUrl, this.supabaseAnonKey) && Boolean(this.fetchImpl);
  }

  readLocalStore() {
    if (!this.storage) return {};
    try {
      const raw = this.storage.getItem(LOCAL_SAVES_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  writeLocalStore(store) {
    if (!this.storage) return;
    try {
      this.storage.setItem(LOCAL_SAVES_KEY, JSON.stringify(store));
    } catch (err) {
      throw new Error('Brak miejsca w pamięci lokalnej przeglądarki na kolejny zapis.');
    }
  }

  resolveOwnerKey(ownerLogin) {
    const clean = String(ownerLogin || '').trim().toLowerCase();
    return clean || '__guest__';
  }

  async cloudRequest(path, { method = 'POST', body, prefer, ownerKey, signal, lobby = false } = {}) {
    try {
      const session = await (lobby ? this.accountManager?.getLobbySession() : this.accountManager?.getCloudSession());
      if (!session || (ownerKey && session.loginKey !== ownerKey)) {
        return { ok: false, error: 'Zaloguj się na konto w chmurze.' };
      }
      const headers = buildSupabaseHeaders(this.supabaseAnonKey, {
        Authorization: `Bearer ${session.accessToken}`,
      });
      if (prefer) headers.Prefer = prefer;
      const res = await this.fetchImpl(`${this.supabaseUrl}/rest/v1/${path}`, {
        method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) return { ok: true, data, storage: 'cloud', accountId: session.userId };
      const errors = {
        room_unavailable: 'Pokój nie istnieje lub nie masz do niego dostępu.',
        room_full: 'Pokój jest pełny.',
        fw_lobby_settings_changed: 'Ustawienia zmieniły się. Zgłoś gotowość ponownie.',
        fw_players_not_ready: 'Poczekaj, aż wszyscy goście zgłoszą gotowość.',
        room_running: 'Mecz w tym pokoju już trwa.',
        saved_lobby_host_only: 'Zapisany pokój online może otworzyć jego Host.',
        invalid_saved_lobby: 'Zapis nie zawiera prawidłowych danych meczu online.',
        saved_lobby_code_busy: 'Kod jest zajęty. Zamknij poprzedni pokój przed wznowieniem.',
        saved_lobby_changed: 'Zapis zmienił się po otwarciu pokoju. Otwórz pokój ponownie.',
        host_save_only: 'W trybie Host mecz może zapisać tylko gospodarz.',
        vote_unavailable: 'Głosowanie nie jest już dostępne lub nie możesz w nim głosować.',
        invalid_save: 'Serwer odrzucił nieprawidłowy zapis meczu.',
      };
      return { ok: false, temporary: res.status >= 500 || res.status === 429,
        error: errors[data?.message] || 'Nie udało się wykonać operacji w Supabase.' };
    } catch {
      return { ok: false, temporary: true, error: 'Brak połączenia z Supabase. Spróbuj ponownie.' };
    }
  }

  hostLobby(lobby) {
    return this.cloudRequest('rpc/fw_host_lobby', {
      lobby: true,
      body: {
        p_code: lobby.code,
        p_save_mode: lobby.settings.saveMode === 'host' ? 'host' : 'vote',
        p_max_players: Math.max(2, Number(lobby.settings.maxPlayers) || 2),
      },
    });
  }

  joinLobby(code, signal) {
    return this.cloudRequest('rpc/fw_join_lobby', { lobby: true, body: { p_code: code }, signal });
  }

  openSavedLobby(saveId) {
    return this.cloudRequest('rpc/fw_open_saved_lobby', { body: { p_save_id: saveId } });
  }

  getSavedLobbyCheckpoint(code, signal) {
    return this.cloudRequest('rpc/fw_saved_lobby_checkpoint', { lobby: true, body: { p_code: code }, signal });
  }

  leaveLobby(code) {
    return this.cloudRequest('rpc/fw_leave_lobby', { lobby: true, body: { p_code: code } });
  }

  getLobbyStatus(code) {
    return this.cloudRequest('rpc/fw_lobby_status', { lobby: true, body: { p_code: code } });
  }

  toCloudSave(record) {
    return {
      title: record.title,
      map_id: record.mapId,
      elapsed_seconds: record.elapsedSeconds,
      control_pct: record.controlPct,
      payload: record.payload,
    };
  }

  startLobbySaveVote(ownerLogin, record, lobby) {
    const check = validateSaveRecord(record);
    if (!check.ok) return { ok: false, error: check.error };
    if (record.mode !== 'lobby' || record.lobbyCode !== lobby?.code || lobby.settings.saveMode !== 'vote') {
      return { ok: false, error: 'Głosowanie jest dostępne w aktywnym Lobby w trybie głosowania.' };
    }
    return this.cloudRequest('rpc/fw_start_save_vote', {
      ownerKey: this.resolveOwnerKey(ownerLogin),
      body: { p_code: lobby.code, p_save: this.toCloudSave(record) },
    });
  }

  castLobbySaveVote(code, voteId, approve) {
    return this.cloudRequest('rpc/fw_cast_save_vote', { lobby: true,
      body: { p_code: code, p_vote_id: voteId, p_approve: approve },
    });
  }

  async listSaves(ownerLogin, { mode = null } = {}) {
    const ownerKey = this.resolveOwnerKey(ownerLogin);

    if (this.isCloudMode() && ownerKey !== '__guest__') {
      let path = `${CLOUD_TABLES.saves}?select=id,account_id,host_id,lobby_code,mode,title,map_id,elapsed_seconds,control_pct,payload,updated_at&order=updated_at.desc`;
      if (mode === 'solo' || mode === 'lobby') path += `&mode=eq.${mode}`;
      const res = await this.cloudRequest(path, { method: 'GET', ownerKey });
      if (!res.ok) return { ...res, saves: [] };
      const saves = (Array.isArray(res.data) ? res.data : []).map((r) => ({
        id: r.id,
        ownerLogin: r.account_id === res.accountId ? ownerKey : null,
        accountId: r.account_id,
        hostId: r.host_id,
        storage: 'cloud',
        lobbyCode: r.lobby_code || null,
        mode: r.mode === 'lobby' ? 'lobby' : 'solo',
        title: r.title,
        mapId: r.map_id,
        mapName: getMapConfigById(r.map_id).name,
        elapsedSeconds: Number(r.elapsed_seconds || 0),
        controlPct: Number(r.control_pct || 0),
        updatedAt: r.updated_at,
        payload: r.payload,
      }));
      return { ok: true, saves, storage: 'cloud' };
    }

    const store = this.readLocalStore();
    const list = Array.isArray(store[ownerKey]) ? store[ownerKey] : [];
    const filtered = mode ? list.filter((item) => item.mode === mode) : list;
    filtered.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return { ok: true, saves: filtered, storage: 'local' };
  }

  async saveMatch(ownerLogin, serializedRecord, existingId = null, { lobby = null, yesPlayerIds = [] } = {}) {
    try {
      const check = validateSaveRecord(serializedRecord);
      if (!check.ok) return { ok: false, error: check.error };

      const ownerKey = this.resolveOwnerKey(ownerLogin);
      const cloud = this.isCloudMode() && ownerKey !== '__guest__';
      const record = {
        ...serializedRecord,
        id: existingId || generateSaveId(serializedRecord.mode),
        ownerLogin: ownerKey,
        updatedAt: new Date().toISOString(),
      };

      if (record.mode === 'lobby') {
        const room = lobby ?? (cloud ? null : record.payload.lobby);
        if (!room || room.mode === 'solo' || record.lobbyCode !== room.code) {
          return { ok: false, error: 'Zapis wymaga aktywnego Lobby.' };
        }
        const local = room.players.find((player) => player.isLocal);
        if (room.settings.saveMode === 'host') {
          if (!(lobby?.isHost ?? local?.isHost)) {
            return { ok: false, error: 'Tylko Host może zapisać ten mecz.' };
          }
        } else {
          const players = new Set(room.players.map((player) => player.id));
          const yes = new Set(yesPlayerIds.filter((id) => players.has(id)));
          // Dawne wywołanie lokalnego zapisu dla jednego gracza było jego zgodą.
          if (!lobby && players.size === 1 && local) yes.add(local.id);
          if (cloud || yes.size * 2 <= players.size) {
            return { ok: false, error: 'Zapis wymaga ponad połowy ważnych głosów „Tak”.' };
          }
        }
      }

      if (cloud) {
        const save = this.toCloudSave(record);
        const res = record.mode === 'lobby'
          ? await this.cloudRequest('rpc/fw_save_lobby', {
              ownerKey, body: { p_code: record.lobbyCode, p_save: save },
            })
          : await this.cloudRequest(CLOUD_TABLES.saves, {
              ownerKey,
              prefer: 'resolution=merge-duplicates,return=minimal',
              body: { ...save, id: record.id, mode: 'solo', updated_at: record.updatedAt },
            });
        if (!res.ok) return res;
        if (record.mode === 'lobby') record.id = res.data;
        return { ok: true, record, storage: 'cloud' };
      }

      const store = this.readLocalStore();
      const list = Array.isArray(store[ownerKey]) ? [...store[ownerKey]] : [];
      const idx = list.findIndex((item) => item.id === record.id);
      if (idx >= 0) list[idx] = record;
      else list.unshift(record);
      store[ownerKey] = list.slice(0, 20);
      this.writeLocalStore(store);
      return { ok: true, record, storage: 'local' };
    } catch (error) {
      return { ok: false, error: error.message || 'Nie udało się zapisać gry.' };
    }
  }

  async deleteSave(ownerLogin, saveId) {
    const ownerKey = this.resolveOwnerKey(ownerLogin);
    if (!saveId) return { ok: false, error: 'Brak ID zapisu.' };

    if (this.isCloudMode() && ownerKey !== '__guest__') {
      return this.cloudRequest(`${CLOUD_TABLES.saves}?id=eq.${encodeURIComponent(saveId)}`, {
        method: 'DELETE', ownerKey,
      });
    }

    try {
      const store = this.readLocalStore();
      const list = Array.isArray(store[ownerKey]) ? store[ownerKey] : [];
      store[ownerKey] = list.filter((item) => item.id !== saveId);
      this.writeLocalStore(store);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message || 'Nie udało się usunąć zapisu.' };
    }
  }
}
