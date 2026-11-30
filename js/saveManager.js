import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  CLOUD_TABLES,
  isCloudConfigured,
  buildSupabaseHeaders,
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
export function serializeMatchState(simulation, { lobby = null, title = '' } = {}) {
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
    storage = typeof window !== 'undefined' ? window.localStorage : null,
    fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
    supabaseUrl = SUPABASE_URL,
    supabaseAnonKey = SUPABASE_ANON_KEY,
  } = {}) {
    this.storage = storage;
    this.fetchImpl = fetchImpl;
    this.supabaseUrl = supabaseUrl;
    this.supabaseAnonKey = supabaseAnonKey;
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

  async listSaves(ownerLogin, { mode = null } = {}) {
    const ownerKey = this.resolveOwnerKey(ownerLogin);

    if (this.isCloudMode() && ownerKey !== '__guest__') {
      const base = this.supabaseUrl.replace(/\/+$/, '');
      let url = `${base}/rest/v1/${CLOUD_TABLES.saves}?select=id,owner_login,lobby_code,mode,title,map_id,elapsed_seconds,control_pct,payload,updated_at&owner_login=eq.${encodeURIComponent(ownerKey)}&order=updated_at.desc`;
      if (mode === 'solo' || mode === 'lobby') {
        url += `&mode=eq.${encodeURIComponent(mode)}`;
      }
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: buildSupabaseHeaders(this.supabaseAnonKey),
      });
      if (!res.ok) {
        return { ok: false, saves: [], error: 'Nie udało się pobrać listy zapisów z chmury.' };
      }
      const rows = await res.json();
      const saves = (Array.isArray(rows) ? rows : []).map((r) => ({
        id: r.id,
        ownerLogin: r.owner_login,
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
      return { ok: true, saves };
    }

    const store = this.readLocalStore();
    const list = Array.isArray(store[ownerKey]) ? store[ownerKey] : [];
    const filtered = mode ? list.filter((item) => item.mode === mode) : list;
    filtered.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return { ok: true, saves: filtered };
  }

  async saveMatch(ownerLogin, serializedRecord, existingId = null) {
    const check = validateSaveRecord(serializedRecord);
    if (!check.ok) return { ok: false, error: check.error };

    const ownerKey = this.resolveOwnerKey(ownerLogin);
    const saveId = existingId || generateSaveId(serializedRecord.mode);
    const updatedAt = new Date().toISOString();

    const record = {
      ...serializedRecord,
      id: saveId,
      ownerLogin: ownerKey,
      updatedAt,
    };

    if (this.isCloudMode() && ownerKey !== '__guest__') {
      const base = this.supabaseUrl.replace(/\/+$/, '');
      const res = await this.fetchImpl(`${base}/rest/v1/${CLOUD_TABLES.saves}`, {
        method: 'POST',
        headers: buildSupabaseHeaders(this.supabaseAnonKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify({
          id: record.id,
          owner_login: ownerKey,
          lobby_code: record.lobbyCode || null,
          mode: record.mode,
          title: record.title,
          map_id: record.mapId,
          elapsed_seconds: record.elapsedSeconds,
          control_pct: record.controlPct,
          payload: record.payload,
          updated_at: updatedAt,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: 'Nie udało się zapisać gry w chmurze.' };
      }
      return { ok: true, record };
    }

    const store = this.readLocalStore();
    const list = Array.isArray(store[ownerKey]) ? [...store[ownerKey]] : [];
    const idx = list.findIndex((item) => item.id === saveId);
    if (idx >= 0) {
      list[idx] = record;
    } else {
      list.unshift(record);
    }
    // Limituj lokalne zapisy na konto do 20 najnowszych, by nie przepełnić localStorage
    store[ownerKey] = list.slice(0, 20);
    this.writeLocalStore(store);
    return { ok: true, record };
  }

  async deleteSave(ownerLogin, saveId) {
    const ownerKey = this.resolveOwnerKey(ownerLogin);
    if (!saveId) return { ok: false, error: 'Brak ID zapisu.' };

    if (this.isCloudMode() && ownerKey !== '__guest__') {
      const base = this.supabaseUrl.replace(/\/+$/, '');
      const url = `${base}/rest/v1/${CLOUD_TABLES.saves}?id=eq.${encodeURIComponent(saveId)}&owner_login=eq.${encodeURIComponent(ownerKey)}`;
      const res = await this.fetchImpl(url, {
        method: 'DELETE',
        headers: buildSupabaseHeaders(this.supabaseAnonKey),
      });
      if (!res.ok) {
        return { ok: false, error: 'Nie udało się usunąć zapisu z chmury.' };
      }
      return { ok: true };
    }

    const store = this.readLocalStore();
    const list = Array.isArray(store[ownerKey]) ? store[ownerKey] : [];
    store[ownerKey] = list.filter((item) => item.id !== saveId);
    this.writeLocalStore(store);
    return { ok: true };
  }
}
