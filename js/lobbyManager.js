import { DEFAULT_MAP_ID, TERRAIN, getMapConfigById } from './mapsConfig.js';
import {
  AI_DIFFICULTIES,
  MAX_BOT_COUNT,
  getDefaultBotCountForMap,
  getDefaultNationCountForMap,
  getMaxNationsForMap,
  getPlayerSlotsConfigForMap,
  pickAutoPlayerColor,
} from './aiConfig.js';

/**
 * Moduł zarządzania Lobby, profilem gracza (wyłącznie nick + auto-kolor terytorium),
 * suwakami do 200 Botów / 80 Nacji / 2–100 Graczy (skalowanymi pod mapę), trudnością AI oraz walidacją spawnu.
 */

const ROOM_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 8;

export const GAME_SPEEDS = Object.freeze({
  slow: Object.freeze({ id: 'slow', mult: 0.75, label: '0.75×', name: 'Spokojna' }),
  normal: Object.freeze({ id: 'normal', mult: 1.0, label: '1×', name: 'Normalna' }),
  fast: Object.freeze({ id: 'fast', mult: 1.5, label: '1.5×', name: 'Szybka' }),
  turbo: Object.freeze({ id: 'turbo', mult: 2.0, label: '2×', name: 'Turbo' }),
});

export const GAME_SPEED_LIST = Object.freeze([
  GAME_SPEEDS.slow,
  GAME_SPEEDS.normal,
  GAME_SPEEDS.fast,
  GAME_SPEEDS.turbo,
]);

export const SPEED_VOTE_DURATION_SEC = 20;
export const SPEED_VOTE_COOLDOWN_SEC = 30;

export function normalizeGameSpeed(raw) {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(GAME_SPEEDS, clean)) return clean;
    if (clean === '0.75' || clean === '0.75x') return 'slow';
    if (clean === '1' || clean === '1x') return 'normal';
    if (clean === '1.5' || clean === '1.5x') return 'fast';
    if (clean === '2' || clean === '2x') return 'turbo';
  }
  const num = Number(raw);
  if (Number.isFinite(num)) {
    if (num <= 0.85) return 'slow';
    if (num <= 1.2) return 'normal';
    if (num <= 1.75) return 'fast';
    return 'turbo';
  }
  return 'normal';
}

export function getGameSpeedConfig(raw) {
  return GAME_SPEEDS[normalizeGameSpeed(raw)] || GAME_SPEEDS.normal;
}

/**
 * Wymagana większość głosów (>50%) w głosowaniu Multiplayer:
 * np. 1->1, 2->2, 3->2, 4->3, 5->3.
 */
export function computeMajorityThreshold(totalPlayers) {
  const n = Math.max(1, Math.round(Number(totalPlayers) || 1));
  return Math.floor(n / 2) + 1;
}

const STORAGE_KEYS = Object.freeze({
  nick: 'floatwars.player.nick',
});

export function sanitizeRoomCode(rawValue) {
  if (typeof rawValue !== 'string') return '';
  return rawValue
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code) {
  return typeof code === 'string' && /^[A-Z]{8}$/.test(code);
}

export function generateRoomCode(rng = Math.random) {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const idx = Math.floor(rng() * ROOM_CODE_ALPHABET.length);
    out += ROOM_CODE_ALPHABET[Math.max(0, Math.min(ROOM_CODE_ALPHABET.length - 1, idx))];
  }
  return out;
}

export function validateSpawnPoint(gridX, gridY, mapData) {
  if (!mapData || !mapData.grid) {
    return { valid: false, reason: 'no-map', message: 'Mapa nie jest jeszcze gotowa' };
  }

  const gx = Math.floor(gridX);
  const gy = Math.floor(gridY);

  if (gx < 0 || gx >= mapData.width || gy < 0 || gy >= mapData.height) {
    return { valid: false, reason: 'out-of-bounds', message: 'Wybierz ląd' };
  }

  const cell = mapData.grid[gy * mapData.width + gx];
  if (cell === TERRAIN.WATER) {
    return { valid: false, reason: 'water', message: 'Wybierz ląd' };
  }

  const capitals = mapData.capitals || [];
  for (let i = 0; i < capitals.length; i += 1) {
    const cap = capitals[i];
    if (!cap.isBotCapital) continue;
    const radius = cap.spawnBlockedRadius || 20;
    const dx = gridX - cap.x;
    const dy = gridY - cap.y;
    if (dx * dx + dy * dy <= radius * radius) {
      return {
        valid: false,
        reason: 'bot-zone',
        message: 'Zablokowane – strefa Garnizonu Miasta',
        blockingCapital: cap,
      };
    }
  }

  return { valid: true, reason: 'ok', message: '' };
}

export class LobbyManager {
  constructor(storage = typeof window !== 'undefined' ? window.localStorage : null) {
    this.storage = storage;
    this.profile = this.loadProfile();
    this.lobby = null;
  }

  loadProfile() {
    let nick = 'Dowódca';

    if (this.storage) {
      try {
        const savedNick = this.storage.getItem(STORAGE_KEYS.nick);
        if (savedNick && savedNick.trim().length > 0) {
          nick = savedNick.trim().slice(0, 18);
        }
      } catch {
        // Ignoruj błędy dostępu do localStorage
      }
    }

    const assignedColor = pickAutoPlayerColor(nick);
    return {
      nick,
      color: assignedColor.hex,
      colorDef: assignedColor,
    };
  }

  setNickname(rawNick) {
    const cleaned = String(rawNick || '').trim().slice(0, 18) || 'Dowódca';
    this.profile.nick = cleaned;
    const assignedColor = pickAutoPlayerColor(cleaned);
    this.profile.color = assignedColor.hex;
    this.profile.colorDef = assignedColor;

    if (this.storage) {
      try {
        this.storage.setItem(STORAGE_KEYS.nick, cleaned);
      } catch {
        // Ignoruj
      }
    }
    this.syncLocalPlayerInLobby();
    return cleaned;
  }

  syncLocalPlayerInLobby() {
    if (!this.lobby || !this.lobby.players.length) return;
    const localPlayer = this.lobby.players.find((p) => p.isLocal);
    if (localPlayer) {
      localPlayer.nick = this.profile.nick;
    }
  }

  getMapMaxNations() {
    return getMaxNationsForMap();
  }

  getMapPlayerSlotsConfig(mapId) {
    return getPlayerSlotsConfigForMap(mapId);
  }

  /**
   * Tworzy nowe lobby (tryb: 'solo' | 'create' | 'public' | 'join').
   */
  openLobby({ mode = 'create', code = null, visibility = null, mapId = DEFAULT_MAP_ID } = {}) {
    const cfg = getMapConfigById(mapId);
    const resolvedVisibility = visibility || (mode === 'public' ? 'public' : 'private');
    const resolvedCode = code && isValidRoomCode(code) ? code : generateRoomCode();
    const isHost = mode !== 'join';
    const slotsCfg = getPlayerSlotsConfigForMap(cfg.id);
    const maxSlots = mode === 'solo' ? 1 : slotsCfg.defaultSlots;

    this.lobby = {
      mode,
      showPlayerSlots: mode !== 'solo',
      visibility: resolvedVisibility,
      code: resolvedCode,
      isHost,
      isSavedLobby: false,
      savedMatchRecord: null,
      savedElapsedSeconds: 0,
      maxSlots,
      minPlayersForMap: slotsCfg.min,
      maxPlayersForMap: slotsCfg.max,
      mapId: cfg.id,
      maxNationsForMap: getMaxNationsForMap(),
      settings: {
        botCount: getDefaultBotCountForMap(cfg.id),
        nationCount: getDefaultNationCountForMap(cfg.id),
        maxPlayers: slotsCfg.defaultSlots,
        difficulty: 'balanced',
        gameSpeed: 'normal',
        saveMode: 'vote',
      },
      players: [
        {
          id: 'local-player',
          nick: this.profile.nick,
          isHost: true,
          isLocal: true,
        },
      ],
      canLocalStart: true,
    };

    if (mode === 'join') {
      this.lobby.players = [
        {
          id: 'remote-host',
          nick: 'HostPokoju',
          isHost: true,
          isLocal: false,
        },
        {
          id: 'local-player',
          nick: this.profile.nick,
          isHost: false,
          isLocal: true,
        },
      ];
    }

    return this.lobby;
  }

  /**
   * Otwiera zapisany mecz Lobby z powrotem w ekranie Lobby (stary kod pokoju, zablokowana mapa, lista graczy).
   */
  openSavedLobby(saveRecord) {
    if (!saveRecord || !saveRecord.payload) return null;
    const payload = saveRecord.payload;
    const cfg = getMapConfigById(saveRecord.mapId || payload.mapId || DEFAULT_MAP_ID);
    const slotsCfg = getPlayerSlotsConfigForMap(cfg.id);
    const lobbyMeta = payload.lobby || {};
    const resolvedCode =
      saveRecord.lobbyCode && isValidRoomCode(saveRecord.lobbyCode)
        ? saveRecord.lobbyCode
        : lobbyMeta.code && isValidRoomCode(lobbyMeta.code)
          ? lobbyMeta.code
          : generateRoomCode();

    const savedPlayers = Array.isArray(lobbyMeta.players) && lobbyMeta.players.length > 0
      ? lobbyMeta.players.map((p, idx) => ({
          id: p.id || (idx === 0 ? 'local-player' : `player-${idx}`),
          nick: p.isLocal ? this.profile.nick : String(p.nick || `Gracz ${idx + 1}`).slice(0, 18),
          isHost: Boolean(p.isHost),
          isLocal: Boolean(p.isLocal),
        }))
      : [
          {
            id: 'local-player',
            nick: this.profile.nick,
            isHost: true,
            isLocal: true,
          },
        ];

    const settings = lobbyMeta.settings || {};
    this.lobby = {
      mode: 'create',
      showPlayerSlots: true,
      visibility: lobbyMeta.visibility === 'public' ? 'public' : 'private',
      code: resolvedCode,
      isHost: true,
      isSavedLobby: true,
      savedMatchRecord: saveRecord,
      savedElapsedSeconds: Number(saveRecord.elapsedSeconds || payload.elapsedSeconds || 0),
      maxSlots: Math.max(2, Number(settings.maxPlayers) || slotsCfg.defaultSlots),
      minPlayersForMap: slotsCfg.min,
      maxPlayersForMap: slotsCfg.max,
      mapId: cfg.id,
      maxNationsForMap: getMaxNationsForMap(),
      settings: {
        botCount: Number.isFinite(settings.botCount)
          ? settings.botCount
          : getDefaultBotCountForMap(cfg.id),
        nationCount: Number.isFinite(settings.nationCount)
          ? settings.nationCount
          : getDefaultNationCountForMap(cfg.id),
        maxPlayers: Math.max(2, Number(settings.maxPlayers) || slotsCfg.defaultSlots),
        difficulty: settings.difficulty || 'balanced',
        gameSpeed: normalizeGameSpeed(settings.gameSpeed),
        saveMode: settings.saveMode === 'host' ? 'host' : 'vote',
      },
      players: savedPlayers,
      canLocalStart: true,
    };

    return this.lobby;
  }

  setVisibility(visibility) {
    if (!this.lobby) return null;
    if (visibility !== 'private' && visibility !== 'public') return this.lobby.visibility;
    this.lobby.visibility = visibility;
    return this.lobby.visibility;
  }

  rerollRoomCode() {
    if (!this.lobby || !this.lobby.isHost || this.lobby.isSavedLobby) return this.lobby?.code || '';
    this.lobby.code = generateRoomCode();
    return this.lobby.code;
  }

  setMapId(mapId) {
    if (!this.lobby) return DEFAULT_MAP_ID;
    if (this.lobby.isSavedLobby) return this.lobby.mapId;
    const cfg = getMapConfigById(mapId);
    const maxNations = getMaxNationsForMap();
    const slotsCfg = getPlayerSlotsConfigForMap(cfg.id);

    this.lobby.mapId = cfg.id;
    this.lobby.maxNationsForMap = maxNations;
    this.lobby.minPlayersForMap = slotsCfg.min;
    this.lobby.maxPlayersForMap = slotsCfg.max;
    this.lobby.settings.maxPlayers = slotsCfg.defaultSlots;
    this.lobby.maxSlots = this.lobby.mode === 'solo' ? 1 : slotsCfg.defaultSlots;

    // Skaluj domyślne boty i Nacje pod rozmiar wybranej mapy (suwak Nacji zawsze 0–80)
    this.lobby.settings.botCount = getDefaultBotCountForMap(cfg.id);
    this.lobby.settings.nationCount = Math.min(
      maxNations,
      getDefaultNationCountForMap(cfg.id)
    );
    return cfg.id;
  }

  setMaxPlayers(count) {
    if (!this.lobby) return 2;
    const min = this.lobby.minPlayersForMap ?? 2;
    const max = this.lobby.maxPlayersForMap ?? 100;
    const clamped = Math.max(min, Math.min(max, Math.round(Number(count) || min)));
    this.lobby.settings.maxPlayers = clamped;
    if (this.lobby.mode !== 'solo') {
      this.lobby.maxSlots = clamped;
    }
    return clamped;
  }

  setBotCount(count) {
    if (!this.lobby) return 0;
    const clamped = Math.max(0, Math.min(MAX_BOT_COUNT, Math.round(Number(count) || 0)));
    this.lobby.settings.botCount = clamped;
    return clamped;
  }

  setNationCount(count) {
    if (!this.lobby) return 0;
    const maxForMap = this.lobby.maxNationsForMap ?? getMaxNationsForMap();
    const clamped = Math.max(0, Math.min(maxForMap, Math.round(Number(count) || 0)));
    this.lobby.settings.nationCount = clamped;
    return clamped;
  }

  setDifficulty(diffId) {
    if (!this.lobby) return 'balanced';
    const valid = Object.prototype.hasOwnProperty.call(AI_DIFFICULTIES, diffId)
      ? diffId
      : 'balanced';
    this.lobby.settings.difficulty = valid;
    return valid;
  }

  setGameSpeed(speed) {
    if (!this.lobby) return 'normal';
    const next = normalizeGameSpeed(speed);
    this.lobby.settings.gameSpeed = next;
    return next;
  }

  setSaveMode(mode) {
    if (!this.lobby) return 'vote';
    const next = mode === 'host' ? 'host' : 'vote';
    this.lobby.settings.saveMode = next;
    return next;
  }

  getActiveLobby() {
    return this.lobby;
  }
}
