import { normalizeNickname, NICKNAME_MAX_LENGTH } from './playerNickname.js';
import { DEFAULT_PLAYER_FLAG, normalizePlayerFlag } from './playerFlag.js';
import { DEFAULT_MAP_ID, TERRAIN, getMapConfigById } from './mapsConfig.js';
import {
  AI_DIFFICULTIES,
  getDefaultBotCountForMap,
  getDefaultNationCountForMap,
  getMapParticipantLimits,
  getMaxNationsForMap,
  getMinBotCountForMap,
  getPlayerSlotsConfigForMap,
  pickAutoPlayerColor,
} from './aiConfig.js';

/**
 * Moduł zarządzania Lobby, profilem gracza (wyłącznie nick + auto-kolor terytorium),
 * suwakami do 400 Botów / 80 Nacji / 2–100 Graczy (skalowanymi pod mapę), prędkościami 0.5×–8×,
 * trudnością AI oraz walidacją spawnu.
 */

const ROOM_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 8;

export const GAME_SPEEDS = Object.freeze({
  slow: Object.freeze({ id: 'slow', mult: 0.5, label: '0.5×', name: 'Spokojna' }),
  normal: Object.freeze({ id: 'normal', mult: 1.0, label: '1×', name: 'Normalna' }),
  fast: Object.freeze({ id: 'fast', mult: 2.0, label: '2×', name: 'Szybka' }),
  super: Object.freeze({ id: 'super', mult: 4.0, label: '4×', name: 'Bardzo szybka' }),
  ultra: Object.freeze({ id: 'ultra', mult: 8.0, label: '8×', name: 'Turbo 8×' }),
});

export const GAME_SPEED_LIST = Object.freeze([
  GAME_SPEEDS.slow,
  GAME_SPEEDS.normal,
  GAME_SPEEDS.fast,
  GAME_SPEEDS.super,
  GAME_SPEEDS.ultra,
]);

export const SPEED_VOTE_DURATION_SEC = 15;
export const SPEED_VOTE_COOLDOWN_SEC = 120;

export function normalizeGameSpeed(raw) {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(GAME_SPEEDS, clean)) return clean;
    if (clean === '0.5' || clean === '0.5x' || clean === '0.75' || clean === '0.75x') return 'slow';
    if (clean === '1' || clean === '1x') return 'normal';
    if (clean === '1.5' || clean === '1.5x' || clean === '2' || clean === '2x' || clean === 'turbo') {
      return 'fast';
    }
    if (clean === '4' || clean === '4x') return 'super';
    if (clean === '8' || clean === '8x') return 'ultra';
  }
  const num = Number(raw);
  if (Number.isFinite(num)) {
    if (num <= 0.75) return 'slow';
    if (num <= 1.4) return 'normal';
    if (num <= 3.0) return 'fast';
    if (num <= 6.0) return 'super';
    return 'ultra';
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

const FLAG_STORAGE_KEY = 'floatwars.player.flag';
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
    const savedNick = this.getSavedGuestNickname();
    const nick = savedNick ?? 'Dowódca';
    let flag = DEFAULT_PLAYER_FLAG;

    if (this.storage) {
      try {
        flag = normalizePlayerFlag(JSON.parse(this.storage.getItem(FLAG_STORAGE_KEY))) || flag;
      } catch {
        // Zachowaj domyślną flagę, jeśli zapis jest niedostępny lub uszkodzony.
      }
    }

    const assignedColor = pickAutoPlayerColor(nick);
    return {
      nick,
      color: assignedColor.hex,
      colorDef: assignedColor,
      flag,
    };
  }

  getSavedGuestNickname() {
    try { return normalizeNickname(this.storage?.getItem(STORAGE_KEYS.nick)); }
    catch { return null; }
  }

  setFlag(design, persist = true) {
    const flag = normalizePlayerFlag(design);
    if (!flag) return this.profile.flag;
    this.profile.flag = flag;
    try {
      if (persist) this.storage?.setItem(FLAG_STORAGE_KEY, JSON.stringify(flag));
    } catch {
      // Flaga pozostaje dostępna w bieżącej sesji.
    }
    return flag;
  }

  setNickname(rawNick, persist = true) {
    const cleaned = normalizeNickname(rawNick) || 'Dowódca';
    this.profile.nick = cleaned;
    const assignedColor = pickAutoPlayerColor(cleaned);
    this.profile.color = assignedColor.hex;
    this.profile.colorDef = assignedColor;

    if (persist && this.storage) {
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

  applyOnlinePresence(roster, presence, localId, hostId) {
    if (!this.lobby) return false;
    const players = roster.map((player) => ({
      connected: presence.has(player.id),
      id: player.id, nick: player.nick, isHost: player.id === hostId, isLocal: player.id === localId,
    }));
    if (JSON.stringify(this.lobby.players) === JSON.stringify(players)) return false;
    this.lobby.players = players;
    return true;
  }

  getMapMaxNations(mapId = null, playerSlots = 1) {
    const resolvedMapId = mapId || this.lobby?.mapId || DEFAULT_MAP_ID;
    const resolvedSlots =
      playerSlots ||
      (this.lobby ? (this.lobby.mode === 'solo' ? 1 : this.lobby.settings.maxPlayers) : 1);
    return getMaxNationsForMap(resolvedMapId, resolvedSlots);
  }

  getMapPlayerSlotsConfig(mapId) {
    return getPlayerSlotsConfigForMap(mapId);
  }

  getParticipantLimits(mapId = null, playerSlots = null, activeNations = null) {
    const resolvedMapId = mapId || this.lobby?.mapId || DEFAULT_MAP_ID;
    const resolvedSlots =
      playerSlots !== null
        ? playerSlots
        : this.lobby
          ? this.lobby.mode === 'solo'
            ? 1
            : this.lobby.settings.maxPlayers
          : 1;
    const resolvedNations =
      activeNations !== null
        ? activeNations
        : this.lobby
          ? this.lobby.settings.nationCount
          : null;
    return getMapParticipantLimits(resolvedMapId, resolvedSlots, resolvedNations);
  }

  recalculateDynamicLimits() {
    if (!this.lobby) return null;
    try {
      const { mode, mapId, settings } = this.lobby;
      const playerSlots = mode === 'solo' ? 1 : settings.maxPlayers;
      const requestedNations = !settings.nationsDisabled && Number.isFinite(settings.nationCount)
        ? Math.round(settings.nationCount)
        : 0;
      const limits = getMapParticipantLimits(mapId, playerSlots, requestedNations);
      const nationCount = Math.max(limits.minNations, Math.min(limits.maxNations, requestedNations));
      const requestedBots = Number.isFinite(settings.botCount) ? Math.round(settings.botCount) : limits.defaultBots;
      const botCount = Math.max(limits.minBots, Math.min(limits.maxBots, requestedBots));

      this.lobby.minBotsForMap = limits.minBots;
      this.lobby.maxBotsForMap = limits.maxBots;
      this.lobby.maxNationsForMap = limits.maxNations;
      this.lobby.regionalCountryCount = limits.regionalCountryCount;
      settings.nationCount = nationCount;
      settings.botCount = botCount;
      if (nationCount > 0) this.lobby.lastNonZeroNationCount = nationCount;
      return limits;
    } catch (error) {
      console.error('Nie udało się przeliczyć limitów lobby.', error);
      return null;
    }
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
    const limits = getMapParticipantLimits(cfg.id, maxSlots, null);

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
      minBotsForMap: limits.minBots,
      maxBotsForMap: limits.maxBots,
      maxNationsForMap: limits.maxNations,
      regionalCountryCount: limits.regionalCountryCount,
      lastNonZeroNationCount: Math.max(1, limits.defaultNations),
      settings: {
        botCount: limits.defaultBots,
        nationCount: limits.defaultNations,
        nationsDisabled: false,
        maxPlayers: slotsCfg.defaultSlots,
        difficulty: 'balanced',
        gameSpeed: 'normal',
        seasonsEnabled: true,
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
          nick: p.isLocal ? this.profile.nick : String(p.nick || `Gracz ${idx + 1}`).slice(0, NICKNAME_MAX_LENGTH),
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
    const resolvedMaxPlayers = Math.max(2, Number(settings.maxPlayers) || slotsCfg.defaultSlots);
    const prelimLimits = getMapParticipantLimits(cfg.id, resolvedMaxPlayers, null);
    const savedNationsDisabled = settings.nationsDisabled === true || settings.nationsEnabled === false;
    const savedNationCount = savedNationsDisabled
      ? 0
      : Number.isFinite(settings.nationCount)
        ? Math.max(0, Math.min(prelimLimits.maxNations, Math.round(settings.nationCount)))
        : prelimLimits.defaultNations;
    const limits = getMapParticipantLimits(cfg.id, resolvedMaxPlayers, savedNationCount);
    const rawSavedBots = Number.isFinite(settings.botCount)
      ? settings.botCount
      : limits.defaultBots;
    this.lobby = {
      mode: 'create',
      showPlayerSlots: true,
      visibility: lobbyMeta.visibility === 'public' ? 'public' : 'private',
      code: resolvedCode,
      isHost: true,
      isSavedLobby: true,
      savedMatchRecord: saveRecord,
      savedElapsedSeconds: Number(saveRecord.elapsedSeconds || payload.elapsedSeconds || 0),
      maxSlots: resolvedMaxPlayers,
      minPlayersForMap: slotsCfg.min,
      maxPlayersForMap: slotsCfg.max,
      mapId: cfg.id,
      minBotsForMap: limits.minBots,
      maxBotsForMap: limits.maxBots,
      maxNationsForMap: limits.maxNations,
      regionalCountryCount: limits.regionalCountryCount,
      lastNonZeroNationCount: Math.max(1, savedNationCount || limits.defaultNations),
      settings: {
        botCount: Math.max(limits.minBots, Math.min(limits.maxBots, Math.round(rawSavedBots))),
        nationCount: savedNationCount,
        nationsDisabled: savedNationCount === 0,
        maxPlayers: resolvedMaxPlayers,
        difficulty: settings.difficulty || 'balanced',
        gameSpeed: normalizeGameSpeed(settings.gameSpeed),
        seasonsEnabled: payload.seasonsEnabled === true,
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
    const slotsCfg = getPlayerSlotsConfigForMap(cfg.id);

    this.lobby.mapId = cfg.id;
    this.lobby.minPlayersForMap = slotsCfg.min;
    this.lobby.maxPlayersForMap = slotsCfg.max;
    this.lobby.settings.maxPlayers = slotsCfg.defaultSlots;
    this.lobby.maxSlots = this.lobby.mode === 'solo' ? 1 : slotsCfg.defaultSlots;

    this.recalculateDynamicLimits();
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
    this.recalculateDynamicLimits();
    return clamped;
  }

  setBotCount(count) {
    if (!this.lobby) return 0;
    const minForMap = this.lobby.minBotsForMap ?? getMinBotCountForMap(this.lobby.mapId);
    const maxForMap = this.lobby.maxBotsForMap ?? getDefaultBotCountForMap(this.lobby.mapId);
    const clamped = Math.max(
      minForMap,
      Math.min(maxForMap, Math.round(Number(count) || minForMap))
    );
    this.lobby.settings.botCount = clamped;
    return clamped;
  }

  setNationCount(count) {
    if (!this.lobby) return 0;
    const maxForMap = this.lobby.maxNationsForMap ?? getDefaultNationCountForMap(this.lobby.mapId);
    const clamped = Math.max(0, Math.min(maxForMap, Math.round(Number(count) || 0)));
    this.lobby.settings.nationCount = clamped;
    this.lobby.settings.nationsDisabled = clamped === 0;
    if (clamped > 0) {
      this.lobby.lastNonZeroNationCount = clamped;
    }
    this.recalculateDynamicLimits();
    return this.lobby.settings.nationCount;
  }

  setNationsEnabled(enabled) {
    if (!this.lobby) return 0;
    if (!enabled) {
      if (this.lobby.settings.nationCount > 0) {
        this.lobby.lastNonZeroNationCount = this.lobby.settings.nationCount;
      }
      this.lobby.settings.nationsDisabled = true;
      this.lobby.settings.nationCount = 0;
    } else {
      this.lobby.settings.nationsDisabled = false;
      const fallback = Math.max(
        1,
        this.lobby.lastNonZeroNationCount || getDefaultNationCountForMap(this.lobby.mapId)
      );
      this.lobby.settings.nationCount = Math.min(
        this.lobby.maxNationsForMap ?? fallback,
        fallback
      );
    }
    this.recalculateDynamicLimits();
    return this.lobby.settings.nationCount;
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

  setSeasonsEnabled(enabled) {
    if (this.lobby && !this.lobby.isSavedLobby) this.lobby.settings.seasonsEnabled = Boolean(enabled);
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
