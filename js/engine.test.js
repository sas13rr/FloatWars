import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAPS_CONFIG,
  TERRAIN,
  WORLD_CAPITALS,
  computeDynamicPointCount,
  generateRandomGarrisonCapitals,
  getMapConfigById,
} from './mapsConfig.js';
import {
  classifyTerrainGrid,
  decodeTopoJsonLand,
  formatCapitalsCountPl,
  getCapitalsInMap,
  projectLatLonToGrid,
  snapCapitalToNearestLand,
  unprojectGridToLatLon,
} from './geoMath.js';
import {
  REGIONAL_LANDMARKS,
  findNearestRegionalBuilding,
  hasSeaBarrierBetween,
} from './landmarksConfig.js';
import { getOfflineLandPolygons } from './offlineAtlas.js';
import { Camera } from './camera.js';
import {
  AI_DIFFICULTIES,
  BOT_FACTION_CONFIG,
  BOT_MUTED_PALETTE,
  MAX_BOT_COUNT,
  MAX_NATION_COUNT,
  NATION_FACTION_CONFIG,
  REAL_COUNTRIES,
  generateBotTribalName,
  generateExtraNationName,
  getDefaultBotCountForMap,
  getDefaultNationCountForMap,
  getMapParticipantLimits,
  getRegionalCountriesForMap,
  getMaxNationsForMap,
  getMinBotCountForMap,
  getPlayerSlotsConfigForMap,
  pickAutoPlayerColor,
  pickBotMutedColor,
  pickNationColor,
  pickRealCountryForLocation,
  selectNationCapitals,
} from './aiConfig.js';
import { getCloudStatusInfo } from './cloudConfig.js';
import {
  GAME_SPEEDS,
  GAME_SPEED_LIST,
  LobbyManager,
  SPEED_VOTE_COOLDOWN_SEC,
  SPEED_VOTE_DURATION_SEC,
  computeMajorityThreshold,
  generateRoomCode,
  getGameSpeedConfig,
  isValidRoomCode,
  normalizeGameSpeed,
  sanitizeRoomCode,
  validateSpawnPoint,
} from './lobbyManager.js';
import {
  BUILDING_RESEARCH,
  BUILDING_TECH,
  PORT_TECH_NODE,
  TECH_BRANCHES,
  TECH_NODES_BY_ID,
  TECH_POP_COST_BY_TIER,
  canBuildPort,
  canUnlockTech,
  getTechModifiers,
  hasAffordableTech,
} from './techTree.js';
import {
  ALLIANCE_DURATION_SEC,
  DiplomacyManager,
  GLOBAL_OFFER_COOLDOWN_SEC,
  MAX_PENDING_OFFERS,
  REJECT_COOLDOWN_SEC,
  TRAITOR_DURATION_SEC,
  formatAllianceTimer,
} from './diplomacy.js';
import {
  MAX_ASTAR_PER_TICK,
  MAX_TRACKS_PER_FACTORY,
  RailwayManager,
  computeTrainDeliveryGold,
  findLandRailPath,
} from './railways.js';
import {
  MAX_TRANSPORTS_PER_FACTION,
  MAX_WATER_ASTAR_PER_TICK,
  NAVAL_CANCEL_REFUND_RATIO,
  PORT_SPEED_BONUS_MULT,
  TRADE_SHIP_SPEED,
  TRANSPORT_BASE_SPEED,
  computeTradeShipGold,
  findWaterPath,
  isCoastalLandCell,
} from './naval.js';
import {
  AccountManager,
  hashPassword,
  validateCredentials,
} from './accountManager.js';
import {
  SAVE_SCHEMA_VERSION,
  SaveManager,
  decodeOwnerGridRLE,
  encodeOwnerGridRLE,
  exportSaveToJsonString,
  parseImportedSaveJson,
  serializeMatchState,
} from './saveManager.js';
import {
  BUILDING_BASE_COSTS,
  BUILDING_COST_SCALING,
  BUILDING_MIN_SPACING,
  CAPITAL_GOLD_MULT,
  CAPITAL_GROWTH_MULT,
  CAPITAL_POP_MULT,
  CAPITAL_REQ_GOLD,
  CAPITAL_REQ_MIN_CITIES,
  CITY_POP_BONUS,
  FACTORY_GOLD_STEP,
  FORT_BASE_RADIUS,
  FORT_MIN_SPACING_FORT,
  FORT_MIN_SPACING_OTHER,
  GRAND_CITY_UPGRADE_COST,
  GameSimulation,
  PLAYER_ID,
  RETREAT_LOSS_RATIO,
  SPAWN_SHIELD_SECONDS,
  COLLAPSE_TILE_THRESHOLD,
  TRAITOR_ENEMY_SPEED_MULT,
  TRAITOR_DEFENSE_MULT,
  VICTORY_LAND_PERCENT,
  computeBuildingCost,
  computeBuildingLimit,
  computeCapitalRequiredTiles,
  computeGoldPerSec,
  computeMaxPop,
  computeTroopGrowthPerSec,
  createMulberry32,
  formatMatchTime,
  formatRate,
  formatTroops,
} from './simulation.js';

function createSyntheticMap(width = 120, height = 120, nationCount = 2) {
  const grid = new Uint8Array(width * height);
  for (let y = 4; y < height - 4; y += 1) {
    for (let x = 4; x < width - 4; x += 1) {
      grid[y * width + x] = x >= Math.floor(width * 0.65) ? TERRAIN.HIGHLAND : TERRAIN.LAND;
    }
  }
  const europeCfg = getMapConfigById('europe');
  const capitals = [
    {
      id: 'warsaw',
      name: 'Warszawa',
      landmark: 'Pałac Kultury',
      modelType: 'pkin',
      x: Math.floor(width * 0.78),
      y: Math.floor(height * 0.24),
      tier: 1,
      isBotCapital: true,
      spawnBlockedRadius: 10,
    },
    {
      id: 'paris',
      name: 'Paryż',
      landmark: 'Wieża Eiffla',
      modelType: 'eiffel',
      x: Math.floor(width * 0.78),
      y: Math.floor(height * 0.76),
      tier: 1,
      isBotCapital: true,
      spawnBlockedRadius: 10,
    },
  ];
  for (let i = 2; i < nationCount; i += 1) {
    capitals.push({
      id: `cap-${i}`,
      name: `Stolica ${i}`,
      landmark: `Cytadela ${i}`,
      modelType: 'fortress_citadel',
      x: 20 + ((i * 37) % Math.max(20, width - 40)),
      y: 20 + ((i * 29) % Math.max(20, height - 40)),
      tier: 2,
      isBotCapital: true,
      spawnBlockedRadius: 9,
    });
  }
  return {
    config: { ...europeCfg, width, height },
    width,
    height,
    grid,
    capitals,
  };
}

test('Jedenaście map ma aktualne wymiary, rozmiary starych zapisów i alias Europy', () => {
  assert.equal(MAPS_CONFIG.length, 11);
  const expected = {
    'world-small': [914, 470, 720, 370],
    'world-large': [1860, 936, 1590, 800],
    'europe-large': [1381, 983, 1180, 840],
    'europe-west': [983, 796, 840, 680],
    'europe-east': [983, 796, 840, 680],
    asia: [1123, 796, 960, 680],
    'north-america': [983, 784, 840, 670],
    'south-america': [796, 983, 680, 840],
    africa: [924, 948, 790, 810],
    'middle-east': [983, 702, 840, 600],
    oceania: [1076, 772, 920, 660],
  };

  for (const mapCfg of MAPS_CONFIG) {
    const [width, height, legacyWidth, legacyHeight] = expected[mapCfg.id];
    assert.deepEqual([mapCfg.width, mapCfg.height], [width, height], mapCfg.id);
    assert.deepEqual(mapCfg.legacySize, { width: legacyWidth, height: legacyHeight }, mapCfg.id);
    assert.equal(mapCfg.maxCapitalTier, 3);
    assert.ok(mapCfg.bounds.maxLon > mapCfg.bounds.minLon);
    assert.ok(mapCfg.bounds.maxLat > mapCfg.bounds.minLat);
  }
  assert.equal(getMapConfigById('europe').id, 'europe-large');
});

test('Katalog stolic jest oddzielony od limitu losowanych Garnizonów na każdej mapie', () => {
  for (const [id, min, max] of [
    ['world-small', 17, 22], ['world-large', 22, 34], ['europe-large', 10, 16], ['middle-east', 6, 10],
  ]) {
    const config = getMapConfigById(id);
    const { width, height } = config;
    const catalogue = getCapitalsInMap(WORLD_CAPITALS, config);
    assert.ok(catalogue.length > max, id);
    if (id.startsWith('world-')) assert.ok(catalogue.length > 205, id);
    assert.ok(catalogue.every((capital) => capital.tier <= 3 && capital.isBotCapital), id);
    const map = { config, width, height, grid: new Uint8Array(width * height).fill(TERRAIN.LAND) };
    const match = { playerCount: 6, nationCount: 12, botCount: 40 };
    const draw = (seed) => generateRandomGarrisonCapitals(map, match, createMulberry32(seed));
    const capitals = draw(1001);
    assert.ok(capitals.length >= min && capitals.length <= max, `${id}: ${capitals.length}`);
    const catalogueIds = new Set(catalogue.map(({ id }) => id));
    assert.equal(new Set(capitals.map(({ id }) => id)).size, capitals.length);
    assert.ok(capitals.every(({ id }) => catalogueIds.has(id)));
    assert.deepEqual(draw(1001), capitals);
  }

  const europeCaps = getCapitalsInMap(WORLD_CAPITALS, getMapConfigById('europe')).map((c) => c.id);
  for (const expectedId of [
    'warsaw',
    'paris',
    'london',
    'berlin',
    'madrid',
    'rome',
    'prague',
    'vienna',
    'athens',
    'stockholm',
    'kyiv',
    'lisbon',
    'dublin',
    'oslo',
    'bucharest',
  ]) {
    assert.ok(europeCaps.includes(expectedId), `Europa should include ${expectedId}`);
  }
  assert.ok(!europeCaps.includes('tokyo'));
  assert.ok(!europeCaps.includes('sydney'));
});

test('findNearestRegionalBuilding enforces max radius, sea-barrier raycheck, and regional fallback', () => {
  const europe = getMapConfigById('europe');
  const krakowPos = projectLatLonToGrid(50.06, 19.94, europe);
  const nearest = findNearestRegionalBuilding(krakowPos.x, krakowPos.y, new Set(), europe);
  assert.ok(nearest);
  assert.equal(nearest.id, 'wawel-castle');
  assert.equal(nearest.name, 'Zamek na Wawelu');
  assert.equal(nearest.isRegionalFallback, false);

  // Gdy wszystkie zabytki są użyte, zwraca uniwersalny pałac/cytadelę dla regionu
  const allIds = REGIONAL_LANDMARKS.map((l) => l.id);
  const fallback = findNearestRegionalBuilding(krakowPos.x, krakowPos.y, allIds, europe);
  assert.ok(fallback);
  assert.equal(fallback.isRegionalFallback, true);
  assert.ok(fallback.name.length > 0);

  // Z flagą allowFallback: false zwraca null gdy brak zabytków
  const none = findNearestRegionalBuilding(krakowPos.x, krakowPos.y, allIds, europe, null, {
    allowFallback: false,
  });
  assert.equal(none, null);

  // Bariera morska (np. Szwecja oddzielona pasem wody od Polski) blokuje przeskakiwanie przez morze
  const w = europe.width;
  const h = europe.height;
  const seaGrid = new Uint8Array(w * h); // 0 = WATER wszędzie
  // Ustaw tylko dwa punkty lądowe (Szwecja na północy i Malbork na południu), między nimi morze
  const swedenPos = projectLatLonToGrid(57.2, 16.5, europe);
  const malborkPos = projectLatLonToGrid(54.04, 19.03, europe);
  seaGrid[Math.round(swedenPos.y) * w + Math.round(swedenPos.x)] = TERRAIN.LAND;
  seaGrid[Math.round(malborkPos.y) * w + Math.round(malborkPos.x)] = TERRAIN.LAND;
  assert.equal(
    hasSeaBarrierBetween(seaGrid, w, h, swedenPos.x, swedenPos.y, malborkPos.x, malborkPos.y),
    true
  );

  // W Szwecji nie powinno nigdy zwrócić Zamku w Malborku przez Bałtyk
  const swedenResult = findNearestRegionalBuilding(
    swedenPos.x,
    swedenPos.y,
    new Set(['kalmar-castle', 'uppsala-cathedral']),
    europe,
    seaGrid
  );
  assert.notEqual(swedenResult.id, 'malbork-castle');
  assert.equal(swedenResult.isRegionalFallback, true);
});

test('projectLatLonToGrid maps bounding corners accurately', () => {
  const cfg = getMapConfigById('europe');
  const topLeft = projectLatLonToGrid(cfg.bounds.maxLat, cfg.bounds.minLon, cfg);
  const bottomRight = projectLatLonToGrid(cfg.bounds.minLat, cfg.bounds.maxLon, cfg);
  assert.equal(topLeft.x, 0);
  assert.equal(topLeft.y, 0);
  assert.equal(bottomRight.x, cfg.width);
  assert.equal(bottomRight.y, cfg.height);
});

test('classifyTerrainGrid marks water, coast border, land, and highlands in Uint8Array', () => {
  const w = 16;
  const h = 16;
  const mask = new Uint8Array(w * h);
  for (let y = 3; y <= 12; y += 1) {
    for (let x = 3; x <= 12; x += 1) {
      mask[y * w + x] = 1;
    }
  }

  const grid = classifyTerrainGrid(mask, w, h, {
    noiseSeed: 42,
    highlandScale: 0.2,
    highlandThreshold: 0.5,
  });

  assert.ok(grid instanceof Uint8Array);
  assert.equal(grid[0], TERRAIN.WATER);
  assert.equal(grid[3 * w + 3], TERRAIN.COAST);
  const interiorCell = grid[7 * w + 7];
  assert.ok(interiorCell === TERRAIN.LAND || interiorCell === TERRAIN.HIGHLAND);
});

test('snapCapitalToNearestLand moves a coastal water coordinate to nearest land cell', () => {
  const w = 10;
  const h = 10;
  const grid = new Uint8Array(w * h);
  grid[5 * w + 7] = TERRAIN.COAST;

  const snapped = snapCapitalToNearestLand(grid, w, h, 5, 5, 4);
  assert.deepEqual(snapped, { x: 7, y: 5 });
});

test('decodeTopoJsonLand decodes quantized delta-encoded Topology rings', () => {
  const sampleTopo = {
    type: 'Topology',
    transform: { scale: [1, 1], translate: [10, 20] },
    arcs: [
      [
        [0, 0],
        [10, 0],
        [0, 10],
        [-10, 0],
        [0, -10],
      ],
    ],
    objects: {
      land: {
        type: 'Polygon',
        arcs: [[0]],
      },
    },
  };

  const polys = decodeTopoJsonLand(sampleTopo);
  assert.equal(polys.length, 1);
  assert.deepEqual(polys[0][0][0], [10, 20]);
  assert.deepEqual(polys[0][0][1], [20, 20]);
  assert.deepEqual(polys[0][0][2], [20, 30]);
});

test('offline atlas provides non-empty world continent polygons', () => {
  const polys = getOfflineLandPolygons();
  assert.ok(polys.length >= 10);
  for (const poly of polys) {
    assert.ok(poly[0].length >= 4);
  }
});

test('Camera zoomAtScreenPoint keeps world point under cursor stationary', () => {
  const cam = new Camera();
  cam.setViewport(1000, 600);
  cam.setMapSize(2400, 1200);
  cam.fitToViewport(true);

  const cursorX = 720;
  const cursorY = 180;
  const before = cam.screenToWorld(cursorX, cursorY);

  cam.zoomAtScreenPoint(cursorX, cursorY, 2.0);
  for (let i = 0; i < 60; i += 1) {
    cam.update(0.016);
  }

  const after = cam.screenToWorld(cursorX, cursorY);
  assert.ok(Math.abs(before.x - after.x) < 0.05);
  assert.ok(Math.abs(before.y - after.y) < 0.05);
  assert.ok(cam.zoom > cam.getFitZoom() * 1.8);
});

test('formatCapitalsCountPl and room code helpers work accurately', () => {
  assert.equal(formatCapitalsCountPl(1), '1 stolica');
  assert.equal(formatCapitalsCountPl(2), '2 stolice');
  assert.equal(formatCapitalsCountPl(5), '5 stolic');
  assert.equal(sanitizeRoomCode('ab12-cd!ef34ghij'), 'ABCDEFGH');
  assert.equal(isValidRoomCode('KLMNPQRT'), true);
  assert.equal(isValidRoomCode('KLMNPQR1'), false);
  const code = generateRoomCode();
  assert.equal(code.length, 8);
  assert.equal(isValidRoomCode(code), true);
});

test('aiConfig scales up to 400 Bots (with dynamic per-map limits), 75 Nations, 4 AI difficulties, real countries, and rebalanced Bot/Nation stats', () => {
  assert.equal(MAX_BOT_COUNT, 400);
  assert.equal(MAX_NATION_COUNT, 75);
  assert.equal(Object.keys(AI_DIFFICULTIES).length, 4);
  assert.equal(AI_DIFFICULTIES.peaceful.statMultiplier, 0.8);
  assert.equal(AI_DIFFICULTIES.balanced.statMultiplier, 1.0);
  assert.equal(AI_DIFFICULTIES.hard.statMultiplier, 1.3);
  assert.equal(AI_DIFFICULTIES.impossible.statMultiplier, 1.65);

  const worldLargeLim = getMapParticipantLimits('world-large', 1);
  const europeLargeLim = getMapParticipantLimits('europe-large', 1);
  const europeWestLim = getMapParticipantLimits('europe-west', 1);
  const oceaniaLim = getMapParticipantLimits('oceania', 1);
  const worldSmallLim = getMapParticipantLimits('world-small', 1);

  assert.equal(worldSmallLim.minBots, 20);
  assert.equal(oceaniaLim.minBots, 20);
  assert.equal(europeWestLim.minBots, 40);
  assert.equal(worldLargeLim.minBots, 80);
  assert.ok(worldLargeLim.maxBots >= 300 && worldLargeLim.maxBots <= MAX_BOT_COUNT);
  assert.ok(europeLargeLim.maxBots >= 260 && europeLargeLim.maxBots <= MAX_BOT_COUNT);
  assert.ok(oceaniaLim.maxBots <= 190 && oceaniaLim.maxBots >= oceaniaLim.minBots);
  assert.equal(oceaniaLim.maxNations, 12);
  assert.equal(europeWestLim.maxNations, 24);
  assert.equal(getMapParticipantLimits('europe-east', 1).maxNations, 28);
  assert.equal(worldLargeLim.maxNations, 75);
  assert.ok(getMapParticipantLimits('world-large', 100).maxBots <= worldLargeLim.maxBots);
  assert.equal(getMapParticipantLimits('oceania', 30, 12).maxBots, 165);
  assert.equal(getMapParticipantLimits('oceania', 30, 0).maxBots, 165);
  assert.ok(getMapParticipantLimits('world-small', 30, worldSmallLim.maxNations).maxBots <
    getMapParticipantLimits('world-small', 30, 0).maxBots);
  assert.equal(worldSmallLim.minNations, 0);

  assert.equal(getMinBotCountForMap('world-large'), worldLargeLim.minBots);
  assert.equal(getDefaultBotCountForMap('world-large'), worldLargeLim.defaultBots);
  assert.equal(getDefaultBotCountForMap('europe'), europeLargeLim.defaultBots);
  assert.equal(getMaxNationsForMap('world-large'), worldLargeLim.maxNations);
  assert.equal(getDefaultNationCountForMap('world-large'), worldLargeLim.defaultNations);

  const pColor = pickAutoPlayerColor('Dowódca');
  assert.equal(pColor.flag.length, 3);
  const nColor = pickNationColor(0, pColor.id);
  assert.notEqual(nColor.id, pColor.id);
  assert.equal(nColor.flag.length, 3);

  assert.ok(BOT_MUTED_PALETTE.length >= 6);
  assert.ok(pickBotMutedColor(0).hex.startsWith('#'));
  assert.ok(generateBotTribalName(0).length > 3);
  assert.notEqual(generateBotTribalName(0), generateBotTribalName(1));
  assert.ok(generateExtraNationName(0).length > 3);
  assert.notEqual(generateExtraNationName(0), generateExtraNationName(1));

  // Wzmocnione Boty + lekko osłabione Nacje
  assert.equal(BOT_FACTION_CONFIG.maxPopMultiplier, 0.62);
  assert.equal(BOT_FACTION_CONFIG.growthMultiplier, 0.68);
  assert.equal(NATION_FACTION_CONFIG.maxPopMultiplier, 0.94);
  assert.equal(NATION_FACTION_CONFIG.growthMultiplier, 0.83);

  assert.deepEqual(getPlayerSlotsConfigForMap('world-large'), { min: 2, max: 100, defaultSlots: 50 });
  assert.deepEqual(getPlayerSlotsConfigForMap('europe-large'), { min: 2, max: 80, defaultSlots: 40 });
  assert.deepEqual(getPlayerSlotsConfigForMap('europe-west'), { min: 2, max: 60, defaultSlots: 30 });
  assert.deepEqual(getPlayerSlotsConfigForMap('world-small'), { min: 2, max: 30, defaultSlots: 16 });

  const europeCaps = getCapitalsInMap(WORLD_CAPITALS, getMapConfigById('europe-large'));
  assert.equal(selectNationCapitals(europeCaps, 6).length, 6);
});

test('LobbyManager dynamically enforces per-map bot/nation limits from land area + player slots and supports disabling Nations', () => {
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };

  const mgr = new LobbyManager(fakeStorage);
  mgr.setNickname('Generał');

  const soloLobby = mgr.openLobby({ mode: 'solo', mapId: 'europe-large' });
  assert.equal(soloLobby.showPlayerSlots, false, 'Solo mode must hide multiplayer player slots');

  const lobby = mgr.openLobby({ mode: 'create', mapId: 'europe-large' });
  assert.equal(lobby.showPlayerSlots, true, 'Create lobby must show multiplayer player slots');
  assert.equal(lobby.visibility, 'private');
  assert.equal(lobby.settings.difficulty, 'balanced');
  assert.equal(lobby.minPlayersForMap, 2);
  assert.equal(lobby.maxPlayersForMap, 80);
  assert.equal(lobby.maxSlots, 40);
  assert.equal(lobby.settings.maxPlayers, 40);

  const euExpected = getMapParticipantLimits('europe-large', 40);
  assert.equal(lobby.minBotsForMap, euExpected.minBots);
  assert.equal(lobby.maxNationsForMap, euExpected.maxNations);
  assert.equal(lobby.settings.nationCount, euExpected.defaultNations);
  assert.ok(lobby.settings.botCount >= lobby.minBotsForMap && lobby.settings.botCount <= lobby.maxBotsForMap);

  const maxNationsAt40 = lobby.maxNationsForMap;
  mgr.setMaxPlayers(80);
  assert.equal(lobby.maxSlots, 80);
  assert.ok(lobby.maxNationsForMap <= maxNationsAt40, 'More player slots must shrink or cap max Nations');
  mgr.setMaxPlayers(999);
  assert.equal(lobby.maxSlots, 80);
  mgr.setMaxPlayers(1);
  assert.equal(lobby.maxSlots, 2);

  mgr.setBotCount(500);
  assert.equal(lobby.settings.botCount, lobby.maxBotsForMap);
  mgr.setBotCount(-5);
  assert.equal(lobby.settings.botCount, lobby.minBotsForMap, 'Bots can never be disabled below map minBots');

  // Przełącznik Wyłącz Nacje (0 Nacji) + ponowne włączenie
  mgr.setNationsEnabled(false);
  assert.equal(lobby.settings.nationCount, 0);
  assert.equal(lobby.settings.nationsDisabled, true);
  mgr.setNationsEnabled(true);
  assert.ok(lobby.settings.nationCount >= 1);
  assert.equal(lobby.settings.nationsDisabled, false);

  mgr.setNationCount(99);
  assert.equal(lobby.settings.nationCount, lobby.maxNationsForMap);

  mgr.setMapId('oceania');
  assert.equal(lobby.maxNationsForMap, 12);
  assert.equal(lobby.settings.nationCount, 12);
  assert.ok(lobby.maxBotsForMap <= 190, `Oceania must cap Bots realistically, got ${lobby.maxBotsForMap}`);

  mgr.setMapId('world-large');
  assert.equal(lobby.maxPlayersForMap, 100);
  assert.equal(lobby.maxSlots, 50);
  mgr.setMaxPlayers(100);
  assert.equal(lobby.maxSlots, 100);

  mgr.setMapId('world-small');
  assert.equal(lobby.maxPlayersForMap, 30);
  assert.equal(lobby.maxSlots, 16);
  mgr.setBotCount(0);
  assert.equal(lobby.settings.botCount, lobby.minBotsForMap, 'world-small must enforce minBotsForMap');

  mgr.setDifficulty('impossible');
  assert.equal(lobby.settings.difficulty, 'impossible');
  mgr.setDifficulty('invalid-diff');
  assert.equal(lobby.settings.difficulty, 'balanced');
});

test('validateSpawnPoint rejects water and nation capital zones and accepts free land', () => {
  const width = 100;
  const height = 100;
  const grid = new Uint8Array(width * height);
  for (let y = 40; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      grid[y * width + x] = TERRAIN.LAND;
    }
  }
  const fakeMap = {
    width,
    height,
    grid,
    capitals: [{ id: 'warsaw', name: 'Warszawa', x: 50, y: 60, isBotCapital: true, spawnBlockedRadius: 12 }],
  };

  assert.equal(validateSpawnPoint(20, 10, fakeMap).reason, 'water');
  assert.equal(validateSpawnPoint(55, 62, fakeMap).reason, 'bot-zone');
  assert.equal(validateSpawnPoint(15, 75, fakeMap).valid, true);
});

test('Pięć gałęzi badań i osobne karty budynków pobierają złoto oraz ludność', () => {
  assert.equal(TECH_BRANCHES.length, 5);
  assert.equal(BUILDING_RESEARCH.length, 10);
  assert.equal(Object.keys(TECH_NODES_BY_ID).length, 36);
  assert.equal(getTechModifiers(new Set(['missile_silos'])).canBuildSilo, true);
  assert.equal(getTechModifiers(new Set(['sam_defense'])).canBuildSam, true);
  assert.equal(TECH_NODES_BY_ID.militarization.name, 'Baza wojskowa');
  assert.equal(TECH_NODES_BY_ID.sappers.name, 'Saperzy');
  assert.equal(getTechModifiers(new Set(['sappers'])).canDisarmMines, true);
  assert.equal(PORT_TECH_NODE.id, 'naval_ports');
  assert.equal(PORT_TECH_NODE.cost, 4800);
  assert.equal(PORT_TECH_NODE.popCostPct, 0.1);
  assert.deepEqual(Object.values(TECH_POP_COST_BY_TIER), [0.08, 0.1, 0.12, 0.15, 0.18]);
  for (const { nodes } of TECH_BRANCHES) {
    assert.deepEqual(nodes.map(({ cost }) => cost), [5200, 13000, 19500, 42000, 82000]);
    assert.deepEqual(nodes.map(({ requiresCapital }) => requiresCapital), [false, false, false, true, true]);
  }

  const unlocked = new Set();
  assert.equal(getTechModifiers(unlocked).canBuildMilitaryBase, false);
  assert.equal(getTechModifiers(new Set(['militarization'])).canBuildMilitaryBase, true);
  assert.equal(canUnlockTech('eco_1', unlocked, 99999, false, 5000, 0).reason, 'no-city');
  assert.equal(canUnlockTech('atk_4', new Set(['atk_1', 'atk_2', 'atk_3']), 99999, false, 5000, 1).reason, 'no-capital');
  assert.equal(canUnlockTech('naval_ports', unlocked, 99999, false, 5000, 0).reason, 'no-city');
  assert.equal(hasAffordableTech(unlocked, 99999, false, 5000, 0), false);

  const portTechCheck = canUnlockTech('naval_ports', unlocked, 4800, false, 5000, 1);
  assert.equal(portTechCheck.ok, true);
  assert.equal(portTechCheck.popLoss, 500);
  assert.equal(hasAffordableTech(unlocked, 4799, false, 5000, 1), false);
  assert.equal(hasAffordableTech(unlocked, 4800, false, 5000, 1), true);
  assert.equal(canBuildPort(unlocked), false);

  assert.equal(hasAffordableTech(unlocked, 99999, true, 5000, 0), false);
  assert.equal(canUnlockTech('atk_2', unlocked, 99999, true, 5000, 2).reason, 'missing-prerequisite');

  assert.equal(canUnlockTech('atk_1', unlocked, 5199, false, 4000, 1).reason, 'insufficient-gold');
  const atk1Check = canUnlockTech('atk_1', unlocked, 5200, false, 4000, 1);
  assert.equal(atk1Check.ok, true);
  assert.equal(atk1Check.popLoss, 320);

  unlocked.add('naval_ports');
  assert.equal(canBuildPort(unlocked), true);
  unlocked.add('atk_1');
  unlocked.add('atk_2');
  unlocked.add('atk_3');
  unlocked.add('def_2');
  unlocked.add('eco_1');
  unlocked.add('eco_2');
  unlocked.add('eco_3');

  const mods = getTechModifiers(unlocked);
  assert.ok(Math.abs(mods.attackPowerMult - 1.37) < 0.001);
  assert.equal(mods.frontSpeedMult, 1.15);
  assert.equal(mods.highlandLossMult, 0.65);
  assert.equal(mods.fortRangeMult, 1.35);
  assert.equal(mods.fortDamageMult, 3.0);
  assert.equal(mods.fortSlowMult, 2.25);
  assert.equal(mods.portsUnlocked, true);
  assert.equal(mods.maxPopMult, 1.15);
  assert.equal(mods.buildingCostMult, 0.85);
  assert.ok(Math.abs(mods.workerGoldMult - 1.65) < 0.001);
});

test('DiplomacyManager enforces human pacing: 75s global cooldown, max 1 offer, 210s reject cooldown, and ally counting', () => {
  const dip = new DiplomacyManager();
  assert.equal(GLOBAL_OFFER_COOLDOWN_SEC, 75);
  assert.equal(REJECT_COOLDOWN_SEC, 210);
  assert.equal(MAX_PENDING_OFFERS, 1);
  assert.equal(formatAllianceTimer(272), '4:32');
  assert.equal(formatAllianceTimer(5), '0:05');

  dip.formAlliance(1, 2, 10);
  assert.equal(dip.isAllied(1, 2, 100), true);
  assert.equal(dip.countAllies(1, 100), 1);
  assert.equal(dip.countAllies(2, 100), 1);
  assert.equal(dip.getAllianceRemaining(1, 2, 100), ALLIANCE_DURATION_SEC - 90);

  // Wygasanie po 300s
  const expired = dip.update(10 + ALLIANCE_DURATION_SEC + 1, 1);
  assert.deepEqual(expired, [2]);
  assert.equal(dip.isAllied(1, 2, 10 + ALLIANCE_DURATION_SEC + 1), false);
  assert.equal(dip.countAllies(1, 10 + ALLIANCE_DURATION_SEC + 1), 0);

  // Przychodząca oferta sojuszu: max 1 aktywna naraz + globalny cooldown 75s
  const offer1 = dip.queueOfferToPlayer(3, 1, 50);
  assert.ok(offer1);
  assert.equal(dip.queueOfferToPlayer(4, 1, 51), null, 'Should enforce MAX_PENDING_OFFERS = 1');

  // Odrzucenie nakłada długi cooldown 210s dla tej Nacji
  const rejected = dip.resolveOffer(offer1.id, false, 55);
  assert.equal(rejected.accepted, false);
  assert.equal(dip.queueOfferToPlayer(4, 1, 80), null, 'Should enforce 75s global offer cooldown');
  assert.equal(dip.queueOfferToPlayer(3, 1, 140), null, 'Should enforce 210s reject cooldown for same nation');

  // Inna Nacja może wysłać ofertę po 75s od 50s (czyli przy t=130)
  const offer2 = dip.queueOfferToPlayer(4, 1, 130);
  assert.ok(offer2);
  const accepted = dip.resolveOffer(offer2.id, true, 132);
  assert.equal(accepted.accepted, true);
  assert.equal(dip.isAllied(1, 4, 140), true);

  // Zerwanie sojuszu
  assert.equal(dip.breakAlliance(1, 4, 150), true);
  assert.equal(dip.isAllied(1, 4, 151), false);
});

test('Ceny budynków, ograniczenia terytorialne, przyrost ludności i podatki', () => {
  assert.equal(formatTroops(850), '850');
  assert.equal(formatTroops(2450), '2.45K');
  assert.equal(formatRate(1110), '+1.11K/s');
  assert.equal(formatMatchTime(76), '1m 16s');

  // Ceny bazowe, podwajanie i sufit ×8
  assert.equal(BUILDING_COST_SCALING, 2);
  assert.equal(BUILDING_MIN_SPACING, 15);
  assert.equal(FORT_MIN_SPACING_OTHER, 7);
  assert.equal(FORT_MIN_SPACING_FORT, 12);
  assert.equal(BUILDING_BASE_COSTS.city, 2400);
  assert.equal(BUILDING_BASE_COSTS.fort, 1850);
  assert.equal(BUILDING_BASE_COSTS.factory, 2200);
  assert.equal(BUILDING_BASE_COSTS.port, 2600);
  assert.equal(GRAND_CITY_UPGRADE_COST, 8500);
  assert.equal(CAPITAL_REQ_GOLD, 15000);
  assert.equal(computeBuildingCost('city', 0), 2400);
  assert.equal(computeBuildingCost('city', 1), 4800);
  assert.equal(computeBuildingCost('city', 3), 19200);
  assert.equal(computeBuildingCost('city', 7), 19200);
  assert.equal(computeBuildingCost('fort', 0), 1850);
  assert.equal(computeBuildingCost('fort', 1), 3700);
  assert.equal(computeBuildingCost('factory', 0), 2200);
  assert.equal(computeBuildingCost('factory', 1), 4400);
  assert.equal(computeBuildingCost('port', 0), 2600);
  assert.equal(computeBuildingCost('port', 1), 5200);
  assert.ok(computeBuildingCost('city', 0, 0.85) < BUILDING_BASE_COSTS.city);

  // Limity liczby budynków od terytorium (przeskalowane pod mapy -12%)
  assert.equal(computeBuildingLimit('city', 500), 1);
  assert.equal(computeBuildingLimit('city', 680), 2);
  assert.equal(computeBuildingLimit('city', 1360), 3);
  assert.equal(computeBuildingLimit('fort', 919), 1);
  assert.equal(computeBuildingLimit('fort', 920), 2);
  assert.equal(computeBuildingLimit('port', 999), 1);
  assert.equal(computeBuildingLimit('port', 1000), 2);

  // Wymagane pola na Stolicę: [700, 1500] (~3.8% lądu)
  assert.equal(computeCapitalRequiredTiles(10000), 700);
  const midCapTiles = computeCapitalRequiredTiles(32000);
  assert.ok(midCapTiles >= 1000 && midCapTiles <= 1400);
  assert.equal(computeCapitalRequiredTiles(200000), 1500);

  // Realistyczny maxPop + malejący przyrost z kolejnych Miast
  const earlyPop = computeMaxPop(300, 0, false);
  assert.ok(earlyPop >= 2000 && earlyPop <= 3200, `Early maxPop should be ~2.4K, got ${earlyPop}`);
  const midPop = computeMaxPop(3500, 2, true);
  assert.ok(midPop >= 12000 && midPop <= 25000, `Mid-game maxPop should stay realistic, got ${midPop}`);

  const pop0Cities = computeMaxPop(1000, 0, false);
  const pop1City = computeMaxPop(1000, 1, false);
  const pop2Cities = computeMaxPop(1000, 2, false);
  const gain1 = pop1City - pop0Cities;
  const gain2 = pop2Cities - pop1City;
  assert.equal(gain1, CITY_POP_BONUS);
  assert.ok(gain2 < gain1, 'Additional Cities must have diminishing returns');

  // Krzywa sweet-spot FrontWars (szczyt przy ~41–42% zapełnienia)
  const growthLow = computeTroopGrowthPerSec(10000 * 0.05, 10000, false);
  const growthSweet = computeTroopGrowthPerSec(10000 * 0.42, 10000, false);
  const growthHigh = computeTroopGrowthPerSec(10000 * 0.95, 10000, false);
  assert.ok(growthSweet > growthLow * 1.5, 'Sweet spot ~42% should grow much faster than 5% fill');
  assert.ok(growthSweet > growthHigh * 2.5, 'Sweet spot ~42% should grow much faster than 95% fill');
  assert.ok(growthSweet >= 145 && growthSweet <= 260, `Sweet-spot growth at 10K maxPop should be ~190/s, got ${growthSweet}`);

  const growthWithCap = computeTroopGrowthPerSec(10000 * 0.42, 10000, true);
  assert.ok(Math.abs(growthWithCap - growthSweet * CAPITAL_GROWTH_MULT) < 0.05);

  // Fabryka i Stolica zwiększają przychód względem tych samych pól i pracowników.
  const goldNoFac = computeGoldPerSec(3000, 4000, 0, false, 1.0);
  const goldOneFac = computeGoldPerSec(3000, 4000, 1, false, 1.0);
  const goldCap = computeGoldPerSec(3000, 4000, 0, true, 1.0);
  assert.ok(goldNoFac >= 45 && goldNoFac <= 90, `Przychód przy 4 tys. pracowników: ${goldNoFac} zł/s`);
  assert.ok(goldOneFac > goldNoFac);
  assert.ok(Math.abs(goldCap - goldNoFac * CAPITAL_GOLD_MULT) < 0.01);
});

test('Start frakcji, osłona, przesunięcie populacji, budowa, badania, sojusz i koniec meczu', () => {
  const map = createSyntheticMap(160, 140, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Marszałek',
    spawnPoint: { x: 28, y: 70 },
    botCount: 4,
    nationCount: 2,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 101,
  });

  const player = sim.getPlayerFaction();
  assert.ok(player);
  assert.equal(sim.spawnShieldRemaining, SPAWN_SHIELD_SECONDS);
  assert.equal(player.soldiers, 2500);
  assert.ok(player.maxSoldiers >= player.soldiers);
  const bots = [...sim.factions.values()].filter((faction) => faction.type === 'bot');
  assert.ok(bots.length > 0);
  assert.ok(bots.every(({ soldiers }) => soldiers === 350));

  // Równy start: wszystkie Nacje zaczynają BEZ Stolicy (capital === null) i z osobowością AI
  const nations = [...sim.factions.values()].filter((f) => f.type === 'nation');
  assert.ok(nations.length >= 2);
  for (const n of nations) {
    assert.equal(n.capital, null, `Nation ${n.name} must start without pre-founded Capital`);
    assert.ok(['aggressive', 'expansionist', 'diplomatic'].includes(n.personality));
  }
  const nation = nations[0];

  // Podczas 30s ochrony startowej AI nie może zaatakować gracza
  const shieldAttack = sim.launchAttackForFaction(nation.id, 28, 70, 0.4);
  assert.equal(shieldAttack.ok, false);
  assert.equal(shieldAttack.reason, 'shield');

  // Po wygaśnięciu rezerwy startowej nadmiar żołnierzy przechodzi do pracowników.
  sim.simTickCount = player.openingReserveUntilTick;
  sim.recomputeFactionStats(player);
  player.soldiers = Math.round(player.maxPop * 0.82);
  player.workers = Math.round(player.maxPop * 0.12);
  sim.setPlayerSoldierRatio(0.4);
  const soldiersBeforeShift = player.soldiers;
  const workersBeforeShift = player.workers;
  for (let i = 0; i < 10; i += 1) {
    sim.stepSimulation(0.05);
  }
  assert.ok(player.workers > workersBeforeShift, 'Workers should increase as slider shifts');
  assert.ok(player.soldiers < soldiersBeforeShift, 'Excess soldiers should smoothly shift to workers');

  // Przypisz graczowi duży obszar (90x60 = 5400 pól) -> limity pozwalają na 4 Miasta, 3 Forty, 3 Fabryki
  for (let y = 30; y <= 110; y += 1) {
    for (let x = 10; x <= 82; x += 1) {
      sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    }
  }
  sim.recomputeFactionStats(player);

  // Budynki (Miasto, Fort, Fabryka), odstęp 15 px i podwajanie kosztów
  player.gold = 65000;
  assert.equal(sim.canBuildStructure(PLAYER_ID, 'fort', 20, 80).reason, 'tech-locked');
  assert.equal(sim.canBuildStructure(PLAYER_ID, 'factory', 56, 80).reason, 'tech-locked');
  assert.equal(sim.unlockPlayerTech('def_1').reason, 'no-city');
  const city1 = sim.buildPlayerCity(20, 45);
  assert.equal(city1.ok, true);
  assert.equal(city1.cost, BUILDING_BASE_COSTS.city);
  assert.equal(sim.getNextBuildingCost('city'), 4800);

  // Zbyt blisko pierwszego Miasta (< 15 px) -> zablokowane
  const tooClose = sim.buildPlayerCity(30, 45);
  assert.equal(tooClose.ok, false);

  // Drugie Miasto w prawidłowym odstępie (>= 15 px)
  const city2 = sim.buildPlayerCity(56, 45);
  assert.equal(city2.ok, true);

  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.fort).ok);
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.factory).ok);
  const fortRes = sim.buildPlayerFort(20, 80);
  assert.equal(fortRes.ok, true);
  assert.equal(fortRes.cost, BUILDING_BASE_COSTS.fort);
  assert.equal(sim.getFortRadiusForFaction(player), FORT_BASE_RADIUS);

  const facRes = sim.buildPlayerFactory(56, 80);
  assert.equal(facRes.ok, true);
  assert.equal(facRes.cost, BUILDING_BASE_COSTS.factory);

  // Stolica wymaga wykupienia karty, dwóch Miast, złota i odpowiedniego terytorium.
  assert.equal(sim.foundPlayerCapital(38, 102).reason, 'tech-locked');
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.capital).ok);
  const savedTiles = player.tileCount;
  player.tileCount = 400;
  player.gold = CAPITAL_REQ_GOLD + 500;
  assert.equal(sim.foundPlayerCapital(38, 96).ok, false);

  player.tileCount = Math.max(savedTiles, sim.capitalReqTiles);
  assert.ok(player.cities.length >= CAPITAL_REQ_MIN_CITIES);
  const capRes = sim.foundPlayerCapital(38, 102);
  assert.equal(capRes.ok, true);
  assert.ok(player.capital);

  // Poziom I obrony kosztuje 5200 zł i 8% każdej grupy ludności.
  player.gold = 25000;
  player.soldiers = 4000;
  player.workers = 2000;
  const def1Res = sim.unlockPlayerTech('def_1');
  assert.equal(def1Res.ok, true);
  assert.equal(player.gold, 19800);
  assert.equal(player.soldiers, 3680);
  assert.equal(player.workers, 1840);

  const def2Res = sim.unlockPlayerTech('def_2');
  assert.equal(def2Res.ok, true);
  assert.equal(sim.getFortRadiusForFaction(player), Math.round(FORT_BASE_RADIUS * 1.35));

  // Dyplomacja: darowizna złota i sojusz blokujący atak
  player.gold = 5000;
  const giftRes = sim.sendGoldToNation(nation.id, 0.5);
  assert.equal(giftRes.ok, true);
  sim.diplomacy.formAlliance(PLAYER_ID, nation.id, sim.elapsedSeconds);
  const targetX = Math.floor(nation.sumX / Math.max(1, nation.tileCount));
  const targetY = Math.floor(nation.sumY / Math.max(1, nation.tileCount));
  const alliedAtk = sim.launchExpansionAttack(targetX, targetY);
  assert.equal(alliedAtk.ok, false);
  assert.equal(alliedAtk.reason, 'allied');

  // Warunki zwycięstwa (85% lądu) i porażki (0 pól)
  player.tileCount = Math.ceil((sim.totalLandPixels * VICTORY_LAND_PERCENT) / 100);
  sim.stepSimulation(0.05);
  assert.equal(sim.matchResult, 'victory');

  sim.matchResult = 'none';
  player.tileCount = 0;
  sim.stepSimulation(0.05);
  assert.equal(sim.matchResult, 'defeat');
});

test('Combat Overhaul: Reinforce merges fronts, Counter-Attack clashes directly, Forts never stack, and Buildings capture/destroy', () => {
  const map = createSyntheticMap(140, 120, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Taktyk',
    spawnPoint: { x: 30, y: 60 },
    botCount: 0,
    nationCount: 1,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 707,
  });

  // Wyłącz ochronę startową do testów walki
  sim.spawnShieldRemaining = 0;

  const player = sim.getPlayerFaction();
  const enemy = [...sim.factions.values()].find((f) => f.type === 'nation');
  assert.ok(enemy);

  // Stwórz wspólną, czystą granicę między Graczem (x: 15..55) a Nacją (x: 56..95)
  for (let y = 30; y <= 90; y += 1) {
    for (let x = 15; x <= 55; x += 1) {
      sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    }
    for (let x = 56; x <= 95; x += 1) {
      sim.claimPixel(y * map.width + x, enemy.id, false);
    }
  }
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(enemy);

  // 1. REINFORCE: Dwa ataki na tego samego przeciwnika łączą się w JEDEN front
  player.soldiers = 4000;
  const atk1 = sim.launchAttackForFaction(PLAYER_ID, 60, 50, 0.25);
  assert.equal(atk1.ok, true);
  assert.equal(atk1.reinforced, false);
  const troopsAfterFirst = atk1.attack.troopsRemaining;

  const atk2 = sim.launchAttackForFaction(PLAYER_ID, 60, 70, 0.25);
  assert.equal(atk2.ok, true);
  assert.equal(atk2.reinforced, true);
  assert.equal(
    sim.attacks.filter((a) => a.attackerId === PLAYER_ID && a.targetOwnerId === enemy.id).length,
    1,
    'Two attacks on the same target must merge into 1 single active front'
  );
  assert.ok(atk2.attack.troopsRemaining > troopsAfterFirst, 'Reinforced front should hold combined troops');

  // Anuluj front gracza przed testem Kontrataku
  sim.cancelAttack(atk1.attack.id);

  // 2. KONTRATAK / STARCIE BEZPOŚREDNIE: Wróg atakuje gracza -> gracz klika wroga -> fala wroga zostaje rozbita
  enemy.soldiers = 1200;
  const enemyWave = sim.launchAttackForFaction(enemy.id, 50, 60, 0.5); // 600 żołnierzy wroga
  assert.equal(enemyWave.ok, true);

  player.soldiers = 3000;
  const counter = sim.launchAttackForFaction(PLAYER_ID, 60, 60, 0.5); // 1500 żołnierzy gracza
  assert.equal(counter.ok, true);
  assert.equal(counter.clashed, true);
  assert.equal(counter.incomingWiped, true);
  assert.equal(
    sim.attacks.filter((a) => a.attackerId === enemy.id && a.targetOwnerId === PLAYER_ID).length,
    0,
    'Overwhelming counter-attack must wipe out incoming enemy wave'
  );
  assert.ok(counter.attack && counter.attack.troopsRemaining > 700, 'Surplus counter-attack troops should push back');
  sim.cancelAttack(counter.attack.id);

  // 3. BRAK STACKOWANIA FORTÓW: dwa nakładające się Forty dają pojedynczy mnożnik
  enemy.forts.push({ id: 901, x: 70, y: 60 }, { id: 902, x: 74, y: 60 });
  const fortMult = sim.getFortDefenseMultiplierAt(enemy, 72, 60);
  const expectedSingleFortMult = getTechModifiers(enemy.techs).fortDamageMult;
  assert.equal(fortMult, expectedSingleFortMult, 'Overlapping Forts must NEVER stack multiplicatively');

  // 4. PRZEJMOWANIE I NISZCZENIE BUDYNKÓW
  enemy.cities.push({ id: 903, name: 'Miasto', x: 60, y: 60 });
  enemy.factories.push({ id: 904, name: 'Fabryka', x: 62, y: 60 });
  const playerCitiesBefore = player.cities.length;
  const playerFactoriesBefore = player.factories.length;
  const playerMaxPopBefore = player.maxPop;

  sim.handleBuildingCaptureAt(60, 60, player, enemy); // Przejmij Miasto
  sim.handleBuildingCaptureAt(62, 60, player, enemy); // Przejmij Fabrykę
  sim.handleBuildingCaptureAt(70, 60, player, enemy); // Zniszcz Fort

  assert.equal(player.cities.length, playerCitiesBefore + 1, 'Captured enemy City should transfer to attacker');
  assert.equal(player.factories.length, playerFactoriesBefore + 1, 'Captured enemy Factory should transfer to attacker');
  assert.ok(player.maxPop > playerMaxPopBefore, 'Capturing enemy City must recalculate attacker maxPop');
  assert.equal(enemy.cities.some((c) => c.id === 903), false);
  assert.equal(enemy.factories.some((f) => f.id === 904), false);
  assert.equal(enemy.forts.some((f) => f.id === 901), false, 'Captured enemy Fort should be destroyed');
  assert.equal(player.forts.some((f) => f.id === 901), false, 'Destroyed Fort must not transfer to attacker');
});

test('Brick 3.5: Solid circular spawn and smooth Min-Heap expansion with enclosed 1px hole closing', () => {
  const map = createSyntheticMap(140, 140, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Strateg',
    spawnPoint: { x: 45, y: 70 },
    botCount: 0,
    nationCount: 0,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 350,
  });

  const player = sim.getPlayerFaction();
  assert.ok(player.tileCount >= 100, `Circular spawn should be a solid disk, got ${player.tileCount} tiles`);

  const countEnclosedHoles = () => {
    let holes = 0;
    for (let y = 5; y < map.height - 5; y += 1) {
      for (let x = 5; x < map.width - 5; x += 1) {
        const idx = y * map.width + x;
        if (sim.ownerGrid[idx] !== 0) continue;
        const c =
          (sim.ownerGrid[idx + 1] === PLAYER_ID ? 1 : 0) +
          (sim.ownerGrid[idx - 1] === PLAYER_ID ? 1 : 0) +
          (sim.ownerGrid[idx + map.width] === PLAYER_ID ? 1 : 0) +
          (sim.ownerGrid[idx - map.width] === PLAYER_ID ? 1 : 0);
        if (c === 4) holes += 1;
      }
    }
    return holes;
  };

  assert.equal(countEnclosedHoles(), 0, 'Circular spawn should have zero enclosed 1px neutral holes');

  player.soldiers = 4000;
  const atk = sim.launchExpansionAttack(62, 70);
  assert.equal(atk.ok, true);
  for (let i = 0; i < 60; i += 1) {
    sim.stepSimulation(0.05);
  }
  assert.ok(player.tileCount > 250, 'Expansion should claim significant smooth territory');
  assert.equal(countEnclosedHoles(), 0, 'Smooth expansion should auto-close enclosed 1px neutral holes');
});

test('Kolej po wykupieniu Fabryki respektuje zasięg, limity, kolejkę A* i nagrody', () => {
  // 1. Test A* wokół zatoki wodnej oraz pełnej bariery morskiej
  const w = 120;
  const h = 80;
  const grid = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      grid[y * w + x] = TERRAIN.LAND;
    }
  }
  for (let y = 0; y < 58; y += 1) {
    for (let x = 52; x <= 68; x += 1) {
      grid[y * w + x] = TERRAIN.WATER;
    }
  }

  const aroundPath = findLandRailPath(grid, w, h, 24, 24, 96, 24);
  assert.ok(aroundPath && aroundPath.length >= 2, 'A* should route around bay on land');
  for (const pt of aroundPath) {
    assert.notEqual(grid[pt.y * w + pt.x], TERRAIN.WATER, 'Rail path point must stay on land');
  }

  for (let y = 58; y < h; y += 1) {
    for (let x = 52; x <= 68; x += 1) {
      grid[y * w + x] = TERRAIN.WATER;
    }
  }
  const blockedPath = findLandRailPath(grid, w, h, 24, 24, 96, 24);
  assert.equal(blockedPath, null, 'A* must return null across an impassable sea channel');

  // 2. Lokalny zasięg i limity.
  const rm = new RailwayManager();
  assert.equal(MAX_TRACKS_PER_FACTORY, 3);
  assert.equal(MAX_ASTAR_PER_TICK, 2);
  assert.equal(rm.getMaxRailRange(720, 370), 44);
  assert.equal(rm.getMaxRailRange(1320, 670), 80);
  assert.equal(rm.getMaxRailRange(160, 120), 44); // min clamp 44px

  // 3. Test dynamiczniejszej nagrody Złota z dostawy pociągu (+70%) + premia Dużego Miasta
  const domCity = computeTrainDeliveryGold({ isCapital: false, isGrandCity: false, isInternational: false, isAllied: false, workers: 500, workerGoldMult: 1.0 });
  const domGrand = computeTrainDeliveryGold({ isCapital: false, isGrandCity: true, isInternational: false, isAllied: false, workers: 500, workerGoldMult: 1.0 });
  const domCap = computeTrainDeliveryGold({ isCapital: true, isInternational: false, isAllied: false, workers: 500, workerGoldMult: 1.0 });
  const intlNeutral = computeTrainDeliveryGold({ isCapital: true, isInternational: true, isAllied: false, workers: 500, workerGoldMult: 1.0 });
  const intlAllied = computeTrainDeliveryGold({ isCapital: true, isInternational: true, isAllied: true, workers: 500, workerGoldMult: 1.0 });
  const intlAlliedTech = computeTrainDeliveryGold({ isCapital: true, isInternational: true, isAllied: true, workers: 1400, workerGoldMult: 1.4 });
  assert.ok(domCity >= 15 && domCity <= 55, `Brick 5 train payout should be ~18-45, got ${domCity}`);
  assert.ok(domGrand > domCity, 'Grand City station should pay more than Regular City');
  assert.ok(domCap > domCity, 'Capital delivery should pay more than City');
  assert.ok(intlNeutral > domCap, 'International delivery should pay more than domestic');
  assert.ok(intlAllied > intlNeutral, 'Allied international delivery should pay more than neutral');
  assert.ok(intlAlliedTech > intlAllied, 'More workers + Economy tech should increase train payout');

  // 4. Test integracyjny kolejkowanego A* i ścisłego limitu zasięgu
  assert.equal(FACTORY_GOLD_STEP, 0.05);
  const map = createSyntheticMap(220, 140, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Kolejarz',
    spawnPoint: { x: 40, y: 70 },
    botCount: 0,
    nationCount: 0,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 555,
  });
  const player = sim.getPlayerFaction();
  for (let y = 20; y <= 120; y += 1) {
    for (let x = 14; x <= 200; x += 1) {
      sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    }
  }
  sim.recomputeFactionStats(player);

  player.gold = 25000;
  // Tylko Miasto odległe o 40 px mieści się w zasięgu 44 px.
  const nearCity = sim.buildPlayerCity(68, 70);
  assert.equal(nearCity.ok, true);
  const farCity = sim.buildPlayerCity(175, 70);
  assert.equal(farCity.ok, true);

  assert.equal(sim.canBuildStructure(PLAYER_ID, 'factory', 28, 70).reason, 'tech-locked');
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.factory).ok);
  const versionBefore = sim.railways.tracksVersion;
  const facRes = sim.buildPlayerFactory(28, 70);
  assert.equal(facRes.ok, true);

  // Przetwórz kolejkę A* przez kilka ticków
  for (let i = 0; i < 4; i += 1) {
    sim.stepSimulation(0.05);
  }
  assert.equal(sim.railways.tracks.length, 1, 'Only the nearby City within local range should connect (not farCity)');
  assert.ok(sim.railways.tracksVersion > versionBefore, 'tracksVersion must increment when tracks change');
  assert.equal(sim.railways.trains.length, 1, 'Connected track should dispatch 1 train');
});

test('Performance & Leaderboard: 60 equal-start Nations + 200 Bots run smoothly within budget', () => {
  const map = createSyntheticMap(320, 220, 8);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Imperator',
    spawnPoint: { x: 34, y: 110 },
    botCount: 200,
    nationCount: 60,
    difficulty: 'hard',
    gameSpeed: 'normal',
    seed: 909,
  });

  const nations = [...sim.factions.values()].filter((f) => f.type === 'nation');
  assert.ok(nations.length >= 45, `Expected large number of Nations spawned, got ${nations.length}`);
  assert.ok(
    nations.every((n) => n.capital === null),
    'All Nations must begin without pre-founded Capitals (equal start)'
  );

  const uniqueNames = new Set(nations.map((n) => n.name));
  assert.equal(uniqueNames.size, nations.length, 'Every Nation should have a unique name');

  const lb = sim.getLeaderboard(5);
  assert.equal(lb.top.length, 5);
  for (let i = 1; i < lb.top.length; i += 1) {
    assert.ok(lb.top[i - 1].controlPct >= lb.top[i].controlPct);
  }
  assert.ok(lb.playerRow && lb.playerRow.isPlayer === true);

  const t0 = performance.now();
  for (let i = 0; i < 25; i += 1) {
    sim.stepSimulation(0.05);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 2000, `25 ticks with 60 Nations + 200 Bots took too long: ${elapsedMs.toFixed(1)}ms`);
});

test('Brick 4: Water A* routing, coastal Port validation, Naval Landings + 85% cancel refund, Port +35% speed bonus, and Maritime Trade', () => {
  // Stwórz syntetyczną mapę z dwoma kontynentami oddzielonymi cieśniną (x=55..85 to WODA)
  const width = 160;
  const height = 100;
  const grid = new Uint8Array(width * height); // 0 = WATER
  for (let y = 10; y < height - 10; y += 1) {
    for (let x = 10; x <= 54; x += 1) {
      grid[y * width + x] = TERRAIN.LAND;
    }
    for (let x = 86; x <= 148; x += 1) {
      grid[y * width + x] = TERRAIN.LAND;
    }
  }
  // Dodaj małą wyspę-przeszkodę na środku cieśniny (x=66..74, y=38..62), którą A* musi ominąć po wodzie
  for (let y = 38; y <= 62; y += 1) {
    for (let x = 66; x <= 74; x += 1) {
      grid[y * width + x] = TERRAIN.LAND;
    }
  }

  // 1. Test water A*: trasa omija wyspę-przeszkodę wyłącznie po wodzie
  const waterPath = findWaterPath(grid, width, height, 57, 50, 83, 50);
  assert.ok(waterPath && waterPath.length >= 2, 'Water A* should route around central island across strait');
  for (const pt of waterPath) {
    assert.equal(grid[pt.y * width + pt.x], TERRAIN.WATER, 'Every water A* waypoint must lie on water');
  }

  // Zamknięty staw w głębi lądu (x=25..31, y=25..31) nie ma połączenia wodnego z cieśniną
  for (let y = 25; y <= 31; y += 1) {
    for (let x = 25; x <= 31; x += 1) {
      grid[y * width + x] = TERRAIN.WATER;
    }
  }
  const landlockedPath = findWaterPath(grid, width, height, 28, 28, 83, 50);
  assert.equal(landlockedPath, null, 'Water A* must return null for landlocked pond');

  // 2. Test isCoastalLandCell i walidacji Portu (ląd w głębi vs wybrzeże)
  assert.equal(isCoastalLandCell(grid, width, height, 20, 50, 2), false, 'Inland cell should not be coastal');
  assert.equal(isCoastalLandCell(grid, width, height, 54, 50, 2), true, 'Shoreline cell must be coastal');

  const europeCfg = getMapConfigById('europe');
  const seaMap = {
    config: { ...europeCfg, width, height },
    width,
    height,
    grid,
    capitals: [],
  };

  const sim = new GameSimulation();
  sim.startMatch(seaMap, {
    playerNick: 'Admirał',
    spawnPoint: { x: 46, y: 50 },
    botCount: 0,
    nationCount: 0,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 404,
  });

  const player = sim.getPlayerFaction();
  // Nadaj graczowi pas zachodniego wybrzeża (x=15..54, y=15..85)
  for (let y = 15; y <= 85; y += 1) {
    for (let x = 15; x <= 54; x += 1) {
      if (grid[y * width + x] !== TERRAIN.WATER) {
        sim.claimPixel(y * width + x, PLAYER_ID, false);
      }
    }
  }
  sim.recomputeFactionStats(player);
  player.gold = 20000;

  // Przed zbadaniem „Żegluga i Porty” budowa Portu jest zablokowana
  const lockedPort = sim.buildPlayerPort(54, 24);
  assert.equal(lockedPort.ok, false);
  assert.equal(lockedPort.reason, 'tech-locked');

  // Zbuduj 1 Miasto i zbadaj „Żegluga i Porty” (bez Stolicy!)
  const coastalCity = sim.buildPlayerCity(26, 36);
  assert.equal(coastalCity.ok, true);
  player.soldiers = 4000;
  player.workers = 1000;
  const portTechRes = sim.unlockPlayerTech('naval_ports');
  assert.equal(portTechRes.ok, true, `Expected naval_ports tech to unlock with 1 City: ${portTechRes.message || ''}`);

  // Próba budowy Portu w głębi lądu -> odrzucona z komunikatem "Port wymaga wybrzeża"
  const inlandPort = sim.buildPlayerPort(20, 60);
  assert.equal(inlandPort.ok, false);
  assert.equal(inlandPort.message, 'Port wymaga wybrzeża');

  // 3. Test desantu morskiego BEZ Portu -> prędkość bazowa + anulowanie ze zwrotem 85%
  player.soldiers = 4000;
  sim.setSendPercent(0.25); // 1000 żołnierzy
  const soldiersBeforeLaunch = player.soldiers;
  const landing1 = sim.launchExpansionAttack(95, 50);
  assert.equal(landing1.ok, true, `Expected overseas click to launch naval transport: ${landing1.message || ''}`);
  assert.equal(landing1.naval, true);
  assert.equal(sim.naval.transports.length, 1);
  assert.equal(landing1.transport.speed, TRANSPORT_BASE_SPEED);
  assert.equal(landing1.transport.fromPort, false);

  const sentTroops = landing1.transport.troops;
  assert.equal(player.soldiers, soldiersBeforeLaunch - sentTroops);

  // Anulowanie statku desantowego: statek fizycznie zawraca do brzegu startowego i zwraca wojsko po powrocie (Patch 5.6)
  const soldiersBeforeReturn = player.soldiers;
  const cancelRes = sim.cancelNavalTransport(landing1.transport.id);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.returning, true);
  assert.equal(sim.naval.transports.length, 1);
  assert.equal(sim.naval.transports[0].returning, true);

  for (let i = 0; i < 60; i += 1) {
    sim.stepSimulation(0.1);
    if (sim.naval.transports.length === 0) break;
  }
  assert.equal(sim.naval.transports.length, 0, 'Returning transport must finish docking at home shore');
  assert.ok(
    player.soldiers >= soldiersBeforeReturn + Math.floor(sentTroops * NAVAL_CANCEL_REFUND_RATIO) - 5,
    'Returning transport must refund troops upon reaching home shore'
  );

  // 4. Zbuduj 2 Porty na wybrzeżu -> premia +35% prędkości desantu oraz kolejkowany szlak handlu morskiego
  const portA = sim.buildPlayerPort(54, 24);
  assert.equal(portA.ok, true, `Coastal Port A should succeed: ${portA.message || ''}`);
  const portB = sim.buildPlayerPort(54, 72);
  assert.equal(portB.ok, true, `Coastal Port B should succeed: ${portB.message || ''}`);
  assert.equal(player.ports.length, 2);

  // Desant startujący w pobliżu Portu otrzymuje +35% prędkości
  const landingWithPort = sim.launchExpansionAttack(95, 24);
  assert.equal(landingWithPort.ok, true);
  assert.equal(landingWithPort.naval, true);
  assert.equal(landingWithPort.transport.fromPort, true);
  assert.ok(
    Math.abs(landingWithPort.transport.speed - TRANSPORT_BASE_SPEED * PORT_SPEED_BONUS_MULT) < 0.01,
    'Transport departing near owned Port must gain +35% speed bonus'
  );

  // Przetwórz 2 ticki -> kolejka A* tworzy szlak morski i wysyła statek handlowy (MAX_WATER_ASTAR_PER_TICK = 2)
  const goldBeforeTrade = player.gold;
  sim.stepSimulation(0.05);
  sim.stepSimulation(0.05);
  assert.equal(MAX_WATER_ASTAR_PER_TICK, 2);
  assert.ok(sim.naval.tradeRoutes.length >= 1, 'Two coastal Ports connected by sea should establish a trade route');
  assert.ok(sim.naval.tradeShips.length >= 1, 'Active maritime trade route should dispatch a merchant ship');

  // Symuluj rejs statku desantowego (o 50% wolniejszego w Patch 5.6) przez cieśninę aż do lądowania oraz dostawę handlową
  let reachedEastContinent = false;
  for (let i = 0; i < 180; i += 1) {
    sim.stepSimulation(0.1);
    if (sim.ownerGrid[24 * width + 86] === PLAYER_ID || sim.ownerGrid[24 * width + 87] === PLAYER_ID) {
      reachedEastContinent = true;
    }
  }
  assert.equal(reachedEastContinent, true, 'Naval transport must arrive and claim beachhead on opposite coast');
  assert.equal(sim.naval.transports.length, 0, 'Transport should disembark and clear upon arrival');
  assert.ok(player.gold > goldBeforeTrade, 'Maritime trade ship should deliver gold to player ports');

  // Test dynamicznej nagrody złota za handel morski (+70%)
  const domesticTrade = computeTradeShipGold({ isInternational: false, isAllied: false, routeLength: 80, workers: 400, workerGoldMult: 1.0 });
  const intlTrade = computeTradeShipGold({ isInternational: true, isAllied: false, routeLength: 80, workers: 400, workerGoldMult: 1.0 });
  const alliedTrade = computeTradeShipGold({ isInternational: true, isAllied: true, routeLength: 80, workers: 400, workerGoldMult: 1.0 });
  assert.ok(domesticTrade >= 18 && domesticTrade <= 160, `Brick 5 domestic trade gold should be ~30-110, got ${domesticTrade}`);
  assert.ok(intlTrade > domesticTrade);
  assert.ok(alliedTrade > intlTrade);

  // 5. Gęsty spawn Botów na mapie Europa — 150+ botów upakowanych gęsto jak we FrontWars
  const denseMap = createSyntheticMap(420, 300, 4);
  const denseSim = new GameSimulation();
  denseSim.startMatch(denseMap, {
    playerNick: 'Tester',
    spawnPoint: { x: 40, y: 150 },
    botCount: 200,
    nationCount: 4,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 123,
  });
  const spawnedBots = [...denseSim.factions.values()].filter((f) => f.type === 'bot');
  assert.ok(
    spawnedBots.length >= 150,
    `Dense bot spawning should pack >=150 bots when 200 requested, got ${spawnedBots.length}`
  );
});

test('Brick 5: City Garrisons hold historical cities strictly within homeRadius, Nations spawn on free land, and Grand Cities grant bonuses + upgrade', () => {
  const map = createSyntheticMap(180, 140, 2);
  // Nadaj obu historycznym miastom konkretne cityBonus (tak jak WORLD_CAPITALS w Cegle 5)
  map.capitals[0].cityBonus = { goldPct: 0.04 };
  map.capitals[0].cityBonusLabel = '+4% przychodu złota';
  map.capitals[0].resourceMultiplier = 1.5;
  map.capitals[1].cityBonus = { attackPct: 0.035 };
  map.capitals[1].cityBonusLabel = '+3.5% siły ataku';
  map.capitals[1].resourceMultiplier = 1.5;

  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Wódz',
    spawnPoint: { x: 26, y: 70 },
    botCount: 4,
    nationCount: 3,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 515,
  });

  const player = sim.getPlayerFaction();
  const garrisons = [...sim.factions.values()].filter((f) => f.type === 'garrison');
  const nations = [...sim.factions.values()].filter((f) => f.type === 'nation');

  // 1. Każda historyczna stolica jest obsadzona przez Garnizon Miasta, a Nacje startują wyłącznie na zwykłym lądzie
  assert.equal(garrisons.length, 2, 'Every historical city must spawn a City Garrison');
  assert.equal(nations.length, 3);
  for (const n of nations) {
    assert.equal(n.capital, null, 'Nations must never start with a free Capital');
    const nx = n.sumX / Math.max(1, n.tileCount);
    const ny = n.sumY / Math.max(1, n.tileCount);
    for (const cap of map.capitals) {
      const d = Math.hypot(nx - cap.x, ny - cap.y);
      assert.ok(d > cap.spawnBlockedRadius, `Nation ${n.name} must not spawn on historical city ${cap.name}`);
    }
  }

  // 2. Garnizon NIGDY nie przejmie piksela poza swoim stałym homeRadius
  const gar = garrisons[0];
  assert.ok(gar.homeRadius >= 8, 'Garrison must have a fixed homeRadius');
  const outsideX = Math.max(8, gar.homeX - gar.homeRadius - 6);
  const outsideY = gar.homeY;
  const illegalGarrisonAtk = sim.launchAttackForFaction(gar.id, outsideX, outsideY, 0.5);
  assert.equal(illegalGarrisonAtk.ok, false, 'Garrison must NEVER launch attacks outside its homeRadius');

  // 3. Podbicie historycznego miasta Garnizonu daje Duże Miasto z resourceMultiplier: 1.5 i premią %
  sim.spawnShieldRemaining = 0;
  const hx = gar.homeX;
  const hy = gar.homeY;
  sim.handleBuildingCaptureAt(hx, hy, player, gar);
  assert.equal(player.grandCities.length, 1, 'Capturing Garrison historical city must grant a Grand City');
  assert.equal(player.grandCities[0].isHistorical, true);
  assert.equal(player.grandCities[0].resourceMultiplier, 1.5);
  assert.equal(sim.getIntegrationSeconds(player.grandCities[0]), 10);
  assert.equal(sim.getFactionCityBonuses(player).goldPct, 0);
  sim.simTickCount = player.grandCities[0].integrationUntilTick - 1;
  assert.equal(sim.getFactionCityBonuses(player).goldPct, 0);
  sim.simTickCount += 1;
  const bonuses = sim.getFactionCityBonuses(player);
  assert.ok(bonuses.goldPct >= 0.039, `Expected +4% gold bonus from captured Warsaw, got ${bonuses.goldPct}`);

  // 4. Ulepszenie własnego Zwykłego Miasta do Dużego Miasta (limit 1 na 5.5% lądu + resourceMultiplier: 1.5)
  for (let y = 20; y <= 115; y += 1) {
    for (let x = 10; x <= 95; x += 1) {
      sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    }
  }
  sim.recomputeFactionStats(player);
  player.gold = 35000;
  const regCityRes = sim.buildPlayerCity(30, 50);
  assert.equal(regCityRes.ok, true);
  const regCityId = regCityRes.building.id;

  assert.equal(sim.canUpgradeCityToGrandCity(PLAYER_ID, regCityId).reason, 'tech-locked');
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.factory).ok);
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.capital).ok);
  const canUp = sim.canUpgradeCityToGrandCity(PLAYER_ID, regCityId);
  assert.equal(canUp.ok, true, `Expected own Regular City to be upgradeable: ${canUp.message || ''}`);
  assert.equal(canUp.cost, GRAND_CITY_UPGRADE_COST);

  const upRes = sim.upgradeCityToGrandCity(PLAYER_ID, regCityId);
  assert.equal(upRes.ok, true);
  assert.equal(upRes.city.isGrandCity, true);
  assert.equal(upRes.city.isHistorical, false);
  assert.equal(upRes.city.resourceMultiplier, 1.5);
  const upgraded = player.cities.find((c) => c.id === regCityId);
  assert.ok(upgraded && upgraded.isGrandCity === true && upgraded.resourceMultiplier === 1.5);
});

test('Brick 5: Visible Fort defense (slowMult 2.0/2.25, damageMult 2.3/3.0, combatTracers, enemiesStopped) and Starting Bot Ports', () => {
  // Mapa z wybrzeżem (x=4..90 woda, x=91..240 ląd) do testu startowych Portów u szarych botów i ostrzału Fortu
  const width = 220;
  const height = 160;
  const grid = new Uint8Array(width * height);
  for (let y = 8; y < height - 8; y += 1) {
    for (let x = 70; x < width - 8; x += 1) {
      grid[y * width + x] = TERRAIN.LAND;
    }
  }
  const map = {
    config: { ...getMapConfigById('europe'), width, height },
    width,
    height,
    grid,
    capitals: [],
  };

  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Obrońca',
    spawnPoint: { x: 185, y: 80 },
    botCount: 35,
    nationCount: 1,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 525,
  });

  // 1. Rzadkie startowe Porty u szarych nadbrzeżnych Botów
  const botsWithPorts = [...sim.factions.values()].filter((f) => f.type === 'bot' && f.ports.length > 0);
  assert.ok(botsWithPorts.length >= 1 && botsWithPorts.length <= 4, `Expected 1..4 starting coastal bot ports, got ${botsWithPorts.length}`);

  // 2. Ostrzał Fortu: spowolnienie -50%, 2.3× strat, ślad smugowy (combatTracers) i statystyka enemiesStopped
  sim.spawnShieldRemaining = 0;
  const player = sim.getPlayerFaction();
  const enemy = [...sim.factions.values()].find((f) => f.type === 'nation');
  assert.ok(enemy);

  for (let y = 50; y <= 110; y += 1) {
    for (let x = 140; x <= 170; x += 1) {
      sim.claimPixel(y * width + x, PLAYER_ID, false);
    }
    for (let x = 171; x <= 200; x += 1) {
      sim.claimPixel(y * width + x, enemy.id, false);
    }
  }
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(enemy);

  const fort = { id: 888, x: 165, y: 80, enemiesStopped: 0, lastFiredAt: -99 };
  player.forts.push(fort);

  const defInfo = sim.getFortDefenseInfoAt(player, 170, 80);
  assert.equal(defInfo.mult, 2.3);
  assert.equal(defInfo.slowMult, 2.0);
  assert.equal(defInfo.source.id, 888);

  enemy.soldiers = 5000;
  const enemyAtk = sim.launchAttackForFaction(enemy.id, 168, 80, 0.6);
  assert.equal(enemyAtk.ok, true);

  let sawTracers = false;
  for (let i = 0; i < 20; i += 1) {
    sim.stepSimulation(0.05);
    if (sim.combatTracers.length > 0) sawTracers = true;
  }
  assert.equal(sawTracers, true, 'Active Fort defending against enemy front must emit gunfire combatTracers');
  assert.ok(fort.enemiesStopped > 0, `Fort must track enemiesStopped > 0, got ${fort.enemiesStopped}`);
});

test('Brick 5: AccountManager (Login+Password ONLY, salted SHA-256) and SaveManager (RLE round-trip, Solo & Saved Lobby resume)', async () => {
  // 1. Walidacja i haszowanie SHA-256 (nigdy plaintext)
  assert.equal(validateCredentials('ab', '1234').ok, false);
  assert.equal(validateCredentials('Dowodca_1', '123').ok, false);
  assert.equal(validateCredentials('Dowodca_1', 'tajneHaslo').ok, true);

  const hashA = await hashPassword('Dowodca_1', 'tajneHaslo');
  const hashB = await hashPassword('dowodca_1', 'tajneHaslo');
  const hashDiffUser = await hashPassword('InnyGracz', 'tajneHaslo');
  assert.equal(hashA.length, 64, 'SHA-256 hex digest must be 64 chars');
  assert.equal(hashA, hashB, 'Salt normalization must be case-insensitive for login');
  assert.notEqual(hashA, hashDiffUser, 'Different logins must produce different salted hashes');
  assert.ok(!hashA.includes('tajneHaslo'), 'Hash must never contain plaintext password');

  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };

  const accounts = new AccountManager({ storage: fakeStorage, supabaseUrl: '', supabaseAnonKey: '' });
  assert.equal(accounts.isCloudMode(), false);
  assert.equal(accounts.getCloudStatus().configured, false);

  const regRes = await accounts.register('Dowodca_1', 'tajneHaslo');
  assert.equal(regRes.ok, true);
  assert.equal(accounts.isLoggedIn(), true);
  assert.equal(accounts.getSession().login, 'Dowodca_1');
  // Sprawdź, że w localStorage nie zapisano jawnego hasła
  const storedAccountsRaw = fakeStorage.getItem('floatwars.accounts.v1');
  assert.ok(storedAccountsRaw && !storedAccountsRaw.includes('tajneHaslo'));

  // Powtórna rejestracja tego samego loginu musi zostać odrzucona
  const dupRes = await accounts.register('dowodca_1', 'inneHaslo');
  assert.equal(dupRes.ok, false);

  // Wylogowanie, błędne hasło, poprawne logowanie + trwałość sesji po "F5"
  accounts.logout();
  assert.equal(accounts.isLoggedIn(), false);
  assert.equal((await accounts.login('Dowodca_1', 'zleHaslo')).ok, false);
  assert.equal((await accounts.login('Dowodca_1', 'tajneHaslo')).ok, true);

  const reloadedAccounts = new AccountManager({ storage: fakeStorage, supabaseUrl: '', supabaseAnonKey: '' });
  assert.equal(reloadedAccounts.isLoggedIn(), true);
  assert.equal(reloadedAccounts.getSession().login, 'Dowodca_1');

  // 2. Kompresja RLE (exact round-trip)
  const sampleGrid = new Int16Array([0, 0, 0, 1, 1, 1, 1, 2, 0, 0, 5, 5, 5]);
  const rle = encodeOwnerGridRLE(sampleGrid);
  assert.deepEqual(rle, [0, 3, 1, 4, 2, 1, 0, 2, 5, 3]);
  const decoded = decodeOwnerGridRLE(rle, sampleGrid.length);
  assert.deepEqual(Array.from(decoded), Array.from(sampleGrid));

  // 3. Pełny round-trip zapisu i wczytania stanu meczu (Solo + Lobby z kodem)
  const map = createSyntheticMap(140, 120, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Dowodca_1',
    spawnPoint: { x: 28, y: 60 },
    botCount: 5,
    nationCount: 2,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 777,
  });
  const p = sim.getPlayerFaction();
  p.gold = 9876;
  p.techs.add('naval_ports');
  sim.elapsedSeconds = 142.5;
  sim.stepSimulation(0.05);

  const lobbyMgr = new LobbyManager(fakeStorage);
  lobbyMgr.setNickname('Dowodca_1');
  const createdLobby = lobbyMgr.openLobby({ mode: 'create', mapId: 'europe' });
  lobbyMgr.setSaveMode('vote');
  assert.equal(createdLobby.settings.saveMode, 'vote');

  const serialized = serializeMatchState(sim, { lobby: createdLobby, title: 'Mecz Testowy' });
  assert.equal(serialized.schemaVersion, SAVE_SCHEMA_VERSION);
  assert.equal(serialized.mode, 'lobby');
  assert.equal(serialized.lobbyCode, createdLobby.code);

  const saves = new SaveManager({ storage: fakeStorage, supabaseUrl: '', supabaseAnonKey: '' });
  const saveRes = await saves.saveMatch('Dowodca_1', serialized);
  assert.equal(saveRes.ok, true);

  const listRes = await saves.listSaves('Dowodca_1', { mode: 'lobby' });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.saves.length, 1);

  // Eksport i import pliku zapasowego .floatwars
  const jsonStr = exportSaveToJsonString(saveRes.record);
  const importRes = parseImportedSaveJson(jsonStr);
  assert.equal(importRes.ok, true);
  assert.equal(importRes.record.lobbyCode, createdLobby.code);
  assert.equal(parseImportedSaveJson('{bad json').ok, false);

  // Wznawianie zapisanego Lobby zachowuje kod pokoju i blokuje zmianę mapy
  const resumedLobby = lobbyMgr.openSavedLobby(importRes.record);
  assert.equal(resumedLobby.isSavedLobby, true);
  assert.equal(resumedLobby.code, createdLobby.code);
  assert.equal(resumedLobby.savedMatchRecord.id, saveRes.record.id);

  // Wczytanie snapshotu do świeżej instancji GameSimulation dokładnie odtwarza stan
  const simRestored = new GameSimulation();
  simRestored.loadFromSnapshot(importRes.record.payload, map);
  const pRestored = simRestored.getPlayerFaction();
  assert.ok(Math.abs(pRestored.gold - p.gold) < 0.2, `Expected restored gold ~${p.gold}, got ${pRestored.gold}`);
  assert.equal(pRestored.tileCount, p.tileCount);
  assert.equal(pRestored.techs.has('naval_ports'), true);
  assert.ok(Math.abs(simRestored.elapsedSeconds - sim.elapsedSeconds) < 0.01);
  assert.deepEqual(Array.from(simRestored.ownerGrid), Array.from(sim.ownerGrid));

  // Usuwanie zapisu
  const delRes = await saves.deleteSave('Dowodca_1', saveRes.record.id);
  assert.equal(delRes.ok, true);
  const afterDel = await saves.listSaves('Dowodca_1');
  assert.equal(afterDel.saves.length, 0);
});

test('Brick 5.5: Dynamic Garrison count (computeDynamicPointCount) and randomized non-overlapping positions per match seed', () => {
  // 1. Wzór siły meczu: strength = players + nationCount + round(botCount * 0.2)
  const fixedZeroJitterRng = () => 0.26; // floor(0.26 * 4) - 1 = 0
  const smallMatch = computeDynamicPointCount(
    { playerCount: 1, nationCount: 8, botCount: 20, totalLandPixels: 300000 },
    null,
    0.32,
    fixedZeroJitterRng
  );
  // strength = 1 + 8 + 4 = 13 -> round(13 * 0.32) = 4
  assert.equal(smallMatch, 4);

  const largeMatch = computeDynamicPointCount(
    { playerCount: 10, nationCount: 35, botCount: 140, totalLandPixels: 500000 },
    null,
    0.32,
    fixedZeroJitterRng
  );
  // strength = 10 + 35 + 28 = 73 -> round(73 * 0.32) = 23
  assert.equal(largeMatch, 23);
  assert.ok(largeMatch > smallMatch, 'More players/nations/bots should dynamically scale up point count');

  // Ograniczenie powierzchnią lądu zapobiega przepełnieniu małych map
  const areaCapped = computeDynamicPointCount(
    { playerCount: 20, nationCount: 50, botCount: 200, totalLandPixels: 14000 },
    null,
    0.32,
    fixedZeroJitterRng,
    { minCount: 3, maxCount: 42, minLandPerPoint: 3400 }
  );
  assert.equal(areaCapped, 4, 'Small land area must cap dynamic count safely');

  // 2. Dwa kolejne mecze na tej samej mapie z innymi seedami dają różne, nienakładające się Garnizony
  const bigMap = createSyntheticMap(320, 220, 2);
  const makeRng = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const capsMatch1 = generateRandomGarrisonCapitals(
    bigMap,
    { playerCount: 1, nationCount: 20, botCount: 80 },
    makeRng(1001)
  );
  const capsMatch2 = generateRandomGarrisonCapitals(
    bigMap,
    { playerCount: 1, nationCount: 20, botCount: 80 },
    makeRng(2002)
  );

  assert.ok(capsMatch1.length >= 3, `Expected at least 3 randomized garrisons, got ${capsMatch1.length}`);
  assert.ok(capsMatch2.length >= 3, `Expected at least 3 randomized garrisons, got ${capsMatch2.length}`);

  const sig1 = capsMatch1.map((c) => `${c.x},${c.y}`).join('|');
  const sig2 = capsMatch2.map((c) => `${c.x},${c.y}`).join('|');
  assert.notEqual(sig1, sig2, 'Two consecutive matches with different seeds must produce different Garrison placements');

  // Każdy wylosowany Garnizon ma unikalny model/ID, premię +2.5%..+5%, stoi na lądzie i nie nakłada się z innym
  for (let i = 0; i < capsMatch1.length; i += 1) {
    const a = capsMatch1[i];
    assert.notEqual(bigMap.grid[a.y * bigMap.width + a.x], TERRAIN.WATER, 'Garrison must lie on land');
    assert.ok(a.modelType && a.name && a.cityBonusLabel, 'Garrison must carry 2.5D model, name, and bonus label');
    for (let j = i + 1; j < capsMatch1.length; j += 1) {
      const b = capsMatch1[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(dist >= 20, `Two randomized garrisons overlapped (dist=${dist.toFixed(1)})`);
    }
  }

  // Integracja z GameSimulation: startMatch(..., { randomizeGarrisons: true })
  const simA = new GameSimulation();
  simA.startMatch(bigMap, {
    playerNick: 'TesterA',
    spawnPoint: { x: 40, y: 110 },
    botCount: 10,
    nationCount: 6,
    difficulty: 'balanced',
    gameSpeed: '1x',
    seed: 12345,
    randomizeGarrisons: true,
  });
  const simB = new GameSimulation();
  simB.startMatch(bigMap, {
    playerNick: 'TesterB',
    spawnPoint: { x: 40, y: 110 },
    botCount: 10,
    nationCount: 6,
    difficulty: 'balanced',
    gameSpeed: '1x',
    seed: 54321,
    randomizeGarrisons: true,
  });
  const garPosA = [...simA.factions.values()]
    .filter((f) => f.type === 'garrison')
    .map((g) => `${g.homeX},${g.homeY}`)
    .join('|');
  const garPosB = [...simB.factions.values()]
    .filter((f) => f.type === 'garrison')
    .map((g) => `${g.homeX},${g.homeY}`)
    .join('|');
  assert.ok(garPosA.length > 0 && garPosB.length > 0);
  assert.notEqual(garPosA, garPosB, 'Randomized startMatch seeds must relocate Garrison factions');
});

test('Pre-Brick-6 Patch: 5 Game Speeds (0.5x/1x/2x/4x/8x), live speed switch, 8x sub-ticking, and Majority Vote (15s / 120s cooldown)', () => {
  assert.equal(GAME_SPEED_LIST.length, 5);
  assert.equal(GAME_SPEEDS.slow.mult, 0.5);
  assert.equal(GAME_SPEEDS.normal.mult, 1.0);
  assert.equal(GAME_SPEEDS.fast.mult, 2.0);
  assert.equal(GAME_SPEEDS.super.mult, 4.0);
  assert.equal(GAME_SPEEDS.ultra.mult, 8.0);
  assert.equal(SPEED_VOTE_DURATION_SEC, 15);
  assert.equal(SPEED_VOTE_COOLDOWN_SEC, 120);

  // Normalizacja starych i nowych kluczy prędkości
  assert.equal(normalizeGameSpeed('0.5x'), 'slow');
  assert.equal(normalizeGameSpeed('0.75x'), 'slow');
  assert.equal(normalizeGameSpeed('1x'), 'normal');
  assert.equal(normalizeGameSpeed('2x'), 'fast');
  assert.equal(normalizeGameSpeed('turbo'), 'fast');
  assert.equal(normalizeGameSpeed('4x'), 'super');
  assert.equal(normalizeGameSpeed('8x'), 'ultra');
  assert.equal(normalizeGameSpeed('invalid'), 'normal');
  assert.equal(getGameSpeedConfig('8x').mult, 8.0);

  // Większość (>50%): Math.floor(N / 2) + 1
  assert.equal(computeMajorityThreshold(1), 1);
  assert.equal(computeMajorityThreshold(2), 2);
  assert.equal(computeMajorityThreshold(3), 2);
  assert.equal(computeMajorityThreshold(4), 3);
  assert.equal(computeMajorityThreshold(5), 3);
  assert.equal(computeMajorityThreshold(6), 4);

  // LobbyManager przechowuje wszystkie 5 prędkości
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };
  const lobbyMgr = new LobbyManager(fakeStorage);
  const lobby = lobbyMgr.openLobby({ mode: 'create', mapId: 'europe-large' });
  assert.equal(lobby.settings.gameSpeed, 'normal');
  lobbyMgr.setGameSpeed('ultra');
  assert.equal(lobby.settings.gameSpeed, 'ultra');
  lobbyMgr.setGameSpeed('4x');
  assert.equal(lobby.settings.gameSpeed, 'super');
  lobbyMgr.setGameSpeed('0.5x');
  assert.equal(lobby.settings.gameSpeed, 'slow');

  // Symulacja skaluje upływ czasu proporcjonalnie do 0.5x vs 1x vs 8x (sub-ticking) i wspiera setGameSpeed na żywo
  const map = createSyntheticMap(120, 120, 2);
  const simNormal = new GameSimulation();
  simNormal.startMatch(map, {
    playerNick: 'Normal',
    spawnPoint: { x: 25, y: 60 },
    botCount: 0,
    nationCount: 0,
    gameSpeed: 'normal',
    seed: 11,
  });
  const simUltra = new GameSimulation();
  simUltra.startMatch(map, {
    playerNick: 'Ultra8x',
    spawnPoint: { x: 25, y: 60 },
    botCount: 0,
    nationCount: 0,
    gameSpeed: 'ultra',
    seed: 11,
  });

  for (let i = 0; i < 20; i += 1) {
    simNormal.update(0.05);
    simUltra.update(0.05);
  }
  assert.ok(
    simUltra.elapsedSeconds > simNormal.elapsedSeconds * 6.5,
    `8x elapsed (${simUltra.elapsedSeconds.toFixed(2)}s) should scale ~8x faster than 1x (${simNormal.elapsedSeconds.toFixed(2)}s)`
  );
  assert.ok(
    simUltra.stats.totalGoldEarned > simNormal.stats.totalGoldEarned * 6.0,
    `8x speed gold earned (${simUltra.stats.totalGoldEarned.toFixed(1)}) should outpace 1x (${simNormal.stats.totalGoldEarned.toFixed(1)})`
  );
  assert.ok(
    simUltra.getPlayerFaction().soldiers > simNormal.getPlayerFaction().soldiers,
    '8x speed troop regeneration should outpace 1x'
  );

  const switched = simNormal.setGameSpeed('super');
  assert.equal(switched.id, 'super');
  assert.equal(simNormal.gameSpeed, 'super');
  assert.equal(simNormal.speedMultiplier, 4.0);
});

test('Brick 5.5: Endgame 6-stat tracking (time, conquered, goldEarned, peakTiles, attacks, buildings) + Save/Load round-trip', () => {
  const map = createSyntheticMap(140, 120, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Kronikarz',
    spawnPoint: { x: 28, y: 60 },
    botCount: 2,
    nationCount: 1,
    difficulty: 'balanced',
    gameSpeed: 'fast',
    seed: 888,
    randomizeGarrisons: true,
  });

  const player = sim.getPlayerFaction();
  assert.ok(sim.stats.peakTiles >= player.tileCount && sim.stats.peakTiles > 0, 'Initial peakTiles should match starting disk');

  // Powiększ terytorium i zasoby, wykonaj atak i wybuduj Miasto + ulepszenie Dużego Miasta
  for (let y = 25; y <= 95; y += 1) {
    for (let x = 10; x <= 75; x += 1) {
      sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    }
  }
  sim.recomputeFactionStats(player);
  assert.ok(player.peakTiles >= player.tileCount, 'player.peakTiles must update when territory grows');

  player.gold = 35000;
  player.soldiers = 4000;
  const atk = sim.launchExpansionAttack(82, 60);
  assert.equal(atk.ok, true);
  assert.equal(sim.stats.attacksLaunched, 1, 'Launching an attack must increment stats.attacksLaunched');

  const cityRes = sim.buildPlayerCity(30, 55);
  assert.equal(cityRes.ok, true);
  assert.equal(sim.stats.buildingsBuilt, 1, 'Building a City must increment stats.buildingsBuilt');

  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.factory).ok);
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.capital).ok);
  const upRes = sim.upgradeCityToGrandCity(PLAYER_ID, cityRes.building.id);
  assert.equal(upRes.ok, true);
  assert.equal(sim.stats.buildingsBuilt, 2, 'Upgrading to Grand City must increment stats.buildingsBuilt');

  // Symuluj kilka ticków żeby naliczył się pasywny przychód złota i peakTiles
  for (let i = 0; i < 20; i += 1) {
    sim.stepSimulation(0.05);
  }
  assert.ok(sim.stats.totalGoldEarned > 0, `totalGoldEarned should track passive income, got ${sim.stats.totalGoldEarned}`);
  assert.ok(sim.stats.peakTiles >= player.tileCount, 'stats.peakTiles must update on stepSimulation');

  // Round-trip zapisu i wczytania zachowuje 6 statystyk, gameSpeed oraz wylosowane activeCapitals
  const serialized = serializeMatchState(sim, { title: 'Test 5.5' });
  assert.equal(serialized.payload.gameSpeed, 'fast');
  assert.ok(Array.isArray(serialized.payload.activeCapitals) && serialized.payload.activeCapitals.length >= 3);

  const restored = new GameSimulation();
  assert.ok(restored.loadFromSnapshot(serialized.payload, map));
  assert.equal(restored.gameSpeed, 'fast');
  assert.equal(restored.speedMultiplier, 2.0);
  assert.equal(restored.elapsedSeconds, sim.elapsedSeconds);
  assert.equal(restored.mapData.capitals.length, sim.mapData.capitals.length);
  assert.equal(restored.stats.attacksLaunched, sim.stats.attacksLaunched);
  assert.equal(restored.stats.buildingsBuilt, sim.stats.buildingsBuilt);
  assert.equal(restored.stats.peakTiles, sim.stats.peakTiles);
  assert.ok(Math.abs(restored.stats.totalGoldEarned - sim.stats.totalGoldEarned) < 1);
});

test('Pre-Brick-6 Patch: Country labels anchor strictly on owned land of largest connected component (never on water) with hysteresis', () => {
  // Mapa z dwoma wyspami oddzielonymi szerokim pasem wody (x: 45..74 to ocean)
  const w = 120;
  const h = 80;
  const grid = new Uint8Array(w * h); // 0 = WATER
  for (let y = 12; y <= 68; y += 1) {
    for (let x = 10; x <= 44; x += 1) grid[y * w + x] = TERRAIN.LAND; // Lewa (większa) wyspa
    for (let x = 75; x <= 102; x += 1) grid[y * w + x] = TERRAIN.LAND; // Prawa (mniejsza) wyspa
  }
  const map = {
    config: { ...getMapConfigById('europe-west'), width: w, height: h },
    width: w,
    height: h,
    grid,
    capitals: [],
  };

  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Morski',
    spawnPoint: { x: 26, y: 40 },
    botCount: 0,
    nationCount: 0,
    seed: 42,
    randomizeGarrisons: false,
  });

  // Nadaj graczowi dużą wyspę po lewej (30x40 = 1200 px) oraz mniejszą po prawej (20x24 = 480 px)
  for (let y = 20; y < 60; y += 1) {
    for (let x = 12; x < 42; x += 1) {
      sim.claimPixel(y * w + x, PLAYER_ID, false);
    }
  }
  for (let y = 28; y < 52; y += 1) {
    for (let x = 78; x < 98; x += 1) {
      sim.claimPixel(y * w + x, PLAYER_ID, false);
    }
  }

  const player = sim.getPlayerFaction();
  sim.updateFactionLabelAnchor(player, true);
  const pos = sim.getFactionLabelPosition(player);
  const ax = Math.round(pos.x);
  const ay = Math.round(pos.y);

  // Zwykła średnia (avgX ~ 42..50) wpadłaby w ocean lub krawędź — zakotwiczona etykieta MUSI leżeć na własnym lądzie większej wyspy!
  assert.equal(sim.ownerGrid[ay * w + ax], PLAYER_ID, `Anchor (${ax},${ay}) must be strictly owned by player`);
  assert.notEqual(grid[ay * w + ax], TERRAIN.WATER, 'Anchor must never sit on water');
  assert.ok(ax >= 15 && ax <= 39, `Anchor x=${ax} must lie well inside the larger left island [12..41]`);
  assert.ok(ay >= 24 && ay <= 56, `Anchor y=${ay} must lie well inside the larger left island [20..59]`);

  // Jeśli piksel kotwicy zostanie przejęty przez wroga, kotwica natychmiast przeskakuje na bezpieczny własny ląd
  const enemyId = 2;
  sim.ownerGrid[ay * w + ax] = enemyId;
  sim.updateFactionLabelAnchor(player, false);
  const movedPos = sim.getFactionLabelPosition(player);
  const mx = Math.round(movedPos.x);
  const my = Math.round(movedPos.y);
  assert.equal(sim.ownerGrid[my * w + mx], PLAYER_ID, 'Lost anchor pixel must immediately trigger re-anchor onto owned land');
});

test('Pre-Brick-6 Patch: Tiny surrounded enemy enclaves (<15 px, no buildings) auto-capture while enclaves with a City survive', () => {
  const map = createSyntheticMap(100, 100, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Oblegacz',
    spawnPoint: { x: 25, y: 50 },
    botCount: 0,
    nationCount: 1,
    seed: 101,
    randomizeGarrisons: false,
  });

  const enemy = [...sim.factions.values()].find((f) => f.id !== PLAYER_ID);
  assert.ok(enemy, 'Need at least one enemy faction');

  // Najpierw nadaj wrogowi duży blok 50..74 x 40..64, a następnie gracz w walce okrąża dwie kieszenie 3x3 (9 px)
  for (let y = 40; y <= 64; y += 1) {
    for (let x = 50; x <= 74; x += 1) {
      sim.claimPixel(y * map.width + x, enemy.id, false);
    }
  }
  enemy.cities.push({
    id: 99999,
    x: 67,
    y: 49,
  });

  // Gracz przejmuje w walce (fromCombat=true) cały obszar poza dwoma 3x3 kieszeniami: (55..57, 48..50) i (66..68, 48..50)
  for (let y = 40; y <= 64; y += 1) {
    for (let x = 50; x <= 74; x += 1) {
      const inEmptyPocket = x >= 55 && x <= 57 && y >= 48 && y <= 50;
      const inCityPocket = x >= 66 && x <= 68 && y >= 48 && y <= 50;
      if (!inEmptyPocket && !inCityPocket) {
        sim.claimPixel(y * map.width + x, PLAYER_ID, true);
      }
    }
  }

  assert.equal(sim.enclaveCheckQueue.has(enemy.id), true, 'Combat pixel capture must enqueue victim for enclave sweep');
  sim.sweepTinyEnclaves(50);

  // Enklawa bez budynków musi zostać automatycznie wchłonięta przez gracza
  for (let y = 48; y <= 50; y += 1) {
    for (let x = 55; x <= 57; x += 1) {
      assert.equal(
        sim.ownerGrid[y * map.width + x],
        PLAYER_ID,
        `Empty 9px enemy pocket at (${x},${y}) must be auto-captured`
      );
    }
  }

  // Enklawa chroniona przez Miasto NIE może zostać wchłonięta
  assert.equal(
    sim.ownerGrid[49 * map.width + 67],
    enemy.id,
    'Enemy pocket containing a City must NOT be auto-captured'
  );
});

test('Nations use unique countries within map bounds, with real-location Garrisons and Cloud Status', () => {
  // 1. unprojectGridToLatLon jest dokładną odwrotnością projectLatLonToGrid
  const euWest = getMapConfigById('europe-west');
  const parisGrid = projectLatLonToGrid(48.8566, 2.3522, euWest);
  const parisBack = unprojectGridToLatLon(parisGrid.x, parisGrid.y, euWest);
  assert.ok(Math.abs(parisBack.lat - 48.8566) < 0.05);
  assert.ok(Math.abs(parisBack.lon - 2.3522) < 0.05);

  // 2. pickRealCountryForLocation zwraca prawdziwe państwa z danego miejsca + flagi 3-paskowe
  assert.ok(REAL_COUNTRIES.length >= 80, `Expected rich REAL_COUNTRIES database, got ${REAL_COUNTRIES.length}`);
  const usedIds = new Set();
  const usedNames = new Set();

  const fr = pickRealCountryForLocation(46.8, 2.3, euWest.bounds, usedIds, usedNames);
  assert.equal(fr.name, 'Francja');
  assert.equal(fr.color.flag.length, 3);

  const be = pickRealCountryForLocation(50.8, 4.4, euWest.bounds, usedIds, usedNames);
  assert.equal(be.name, 'Belgia');

  const pl = pickRealCountryForLocation(52.23, 21.01, null, usedIds, usedNames);
  assert.equal(pl.name, 'Polska');

  const au = pickRealCountryForLocation(-33.86, 151.2, null, usedIds, usedNames);
  assert.equal(au.name, 'Australia');

  // Wyczerpanie puli Oceanii kończy przydział państw.
  const oceaniaBounds = getMapConfigById('oceania').bounds;
  const oceaniaCountries = getRegionalCountriesForMap(oceaniaBounds);
  const oceaniaIds = new Set();
  const oceaniaNames = new Set();
  for (let i = 0; i < oceaniaCountries.length; i += 1) {
    const country = pickRealCountryForLocation(-33.86, 151.2, oceaniaBounds, oceaniaIds, oceaniaNames);
    assert.ok(oceaniaCountries.some(({ id, name }) => country.countryId === id && country.name === name));
  }
  assert.equal(oceaniaNames.size, oceaniaCountries.length);
  assert.equal(pickRealCountryForLocation(-33.86, 151.2, oceaniaBounds, oceaniaIds, oceaniaNames), null);

  // 3. Losowane Garnizony stoją na prawdziwych współrzędnych geograficznych (bez rozrzucania Warszawy na środek Hiszpanii)
  const euWestMap = {
    config: euWest,
    width: euWest.width,
    height: euWest.height,
    grid: new Uint8Array(euWest.width * euWest.height).fill(TERRAIN.LAND),
    capitals: getCapitalsInMap(WORLD_CAPITALS, euWest).map((c) => {
      const p = projectLatLonToGrid(c.lat, c.lon, euWest);
      return { ...c, x: Math.round(p.x), y: Math.round(p.y) };
    }),
  };
  const randomWestGarrisons = generateRandomGarrisonCapitals(
    euWestMap,
    { playerCount: 1, nationCount: 18, botCount: 90 },
    () => 0.37
  );
  assert.ok(randomWestGarrisons.length >= 4);
  for (const g of randomWestGarrisons) {
    const expectedPos = projectLatLonToGrid(g.lat, g.lon, euWest);
    const drift = Math.hypot(g.x - expectedPos.x, g.y - expectedPos.y);
    assert.ok(drift <= 2, `Garrison "${g.name}" must stay at its real geographic position (drift=${drift.toFixed(1)}px)`);
  }

  // 4. Status chmury (Tryb lokalny gdy brak kluczy Supabase)
  const cloud = getCloudStatusInfo();
  assert.equal(cloud.configured, false);
  assert.equal(cloud.isCloud, false);
  assert.equal(cloud.label, 'Tryb lokalny');
});

test('Patch 5.6: Retreat 25% penalty, <30 tile instant collapse, 30s Traitor status, Embargo, and QuickChat', () => {
  assert.equal(COLLAPSE_TILE_THRESHOLD, 30);
  assert.equal(RETREAT_LOSS_RATIO, 0.25);
  assert.equal(TRAITOR_DURATION_SEC, 30);
  assert.equal(TRAITOR_DEFENSE_MULT, 0.5);
  assert.equal(TRAITOR_ENEMY_SPEED_MULT, 1.25);

  const map = createSyntheticMap(140, 120, 2);
  const sim = new GameSimulation();
  sim.startMatch(map, {
    playerNick: 'Strateg56',
    spawnPoint: { x: 26, y: 60 },
    botCount: 2,
    nationCount: 2,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 5601,
    randomizeGarrisons: false,
  });
  sim.spawnShieldRemaining = 0;

  const player = sim.getPlayerFaction();
  const nations = [...sim.factions.values()].filter((f) => f.type === 'nation');
  assert.ok(nations.length >= 2);
  const enemy = nations[0];
  const ally = nations[1];

  // Stwórz wspólną granicę z enemy oraz zachowaj neutralny teren na południu i osobne terytorium dla ally
  for (let y = 30; y <= 72; y += 1) {
    for (let x = 15; x <= 50; x += 1) sim.claimPixel(y * map.width + x, PLAYER_ID, false);
    for (let x = 51; x <= 82; x += 1) sim.claimPixel(y * map.width + x, enemy.id, false);
  }
  for (let y = 30; y <= 60; y += 1) {
    for (let x = 92; x <= 112; x += 1) sim.claimPixel(y * map.width + x, ally.id, false);
  }
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(enemy);
  sim.recomputeFactionStats(ally);

  // 1. Kara 25% przy wycofaniu ataku przeciwko innej frakcji vs 0% na neutralnym lądzie
  player.soldiers = 4000;
  const enemyAtk = sim.launchAttackForFaction(PLAYER_ID, 56, 50, 0.25); // 1000 żołnierzy
  assert.equal(enemyAtk.ok, true);
  const sentEnemy = enemyAtk.attack.troopsRemaining;
  const soldiersAfterEnemyLaunch = player.soldiers;
  const retreatRes = sim.cancelAttack(enemyAtk.attack.id);
  assert.equal(retreatRes.ok, true);
  assert.equal(retreatRes.lost, Math.floor(sentEnemy * 0.25));
  assert.equal(retreatRes.refunded, sentEnemy - retreatRes.lost);
  assert.equal(player.soldiers, Math.min(player.maxSoldiers, soldiersAfterEnemyLaunch + retreatRes.refunded));

  // Neutralny atak -> brak kary przy anulowaniu
  const neutralAtk = sim.launchAttackForFaction(PLAYER_ID, 30, 95, 0.25);
  assert.equal(neutralAtk.ok, true);
  const neutralCancel = sim.cancelAttack(neutralAtk.attack.id);
  assert.equal(neutralCancel.ok, true);
  assert.equal(neutralCancel.lost, 0, 'Canceling attack against neutral land must not lose troops');

  // 2. Zerwanie sojuszu nadaje 30s status Zdrajcy (Traitor), blokuje kolejne sojusze i nakłada embargo/karę obrony
  sim.diplomacy.formAlliance(PLAYER_ID, ally.id, sim.elapsedSeconds);
  assert.equal(sim.diplomacy.isAllied(PLAYER_ID, ally.id, sim.elapsedSeconds), true);
  const breakRes = sim.breakAllianceWithNation(ally.id);
  assert.equal(breakRes.ok, true);
  assert.equal(sim.diplomacy.isTraitor(PLAYER_ID, sim.elapsedSeconds), true);
  assert.ok(sim.diplomacy.getTraitorRemaining(PLAYER_ID, sim.elapsedSeconds) >= 29);

  // AI odrzuca ofertę sojuszu od Zdrajcy
  const traitorOffer = sim.proposeAllianceToNation(enemy.id);
  assert.equal(traitorOffer.accepted, false);
  assert.ok(traitorOffer.message.includes('Zdrajcy'), `Expected traitor rejection message, got: ${traitorOffer.message}`);

  // 3. Wojna z enemy automatycznie nakłada Embargo i blokuje handel; ręczne Embargo na neutralnej Nacji przełącza blokadę handlu
  assert.equal(sim.diplomacy.hasEmbargo(PLAYER_ID, enemy.id), true, 'War with enemy must auto-enable Embargo');
  assert.equal(sim.diplomacy.isTradeBlocked(PLAYER_ID, enemy.id), true);

  // Zresetuj relację z ally do neutralnej, aby zweryfikować ręczne Embargo 0 -> 1 -> 0
  sim.diplomacy.setEmbargo(ally.id, PLAYER_ID, false);
  sim.diplomacy.setEmbargo(PLAYER_ID, ally.id, false);
  assert.equal(sim.diplomacy.isTradeBlocked(PLAYER_ID, ally.id), false);

  const embOn = sim.toggleEmbargoWithNation(ally.id);
  assert.equal(embOn.ok, true);
  assert.equal(embOn.active, true);
  assert.equal(sim.diplomacy.hasEmbargo(PLAYER_ID, ally.id), true);
  assert.equal(sim.diplomacy.isTradeBlocked(PLAYER_ID, ally.id), true);

  const embOff = sim.toggleEmbargoWithNation(ally.id);
  assert.equal(embOff.ok, true);
  assert.equal(embOff.active, false);
  assert.equal(sim.diplomacy.hasEmbargo(PLAYER_ID, ally.id), false);
  assert.equal(sim.diplomacy.isTradeBlocked(PLAYER_ID, ally.id), false);

  // 4. Szybki Czat (4 komunikaty dyplomatyczne)
  sim.diplomacy.traitorUntil.clear();
  sim.diplomacy.formAlliance(PLAYER_ID, ally.id, sim.elapsedSeconds);
  for (let x = 83; x < 92; x += 1) {
    const idx = 50 * map.width + x;
    map.grid[idx] = TERRAIN.LAND;
    sim.claimPixel(idx, ally.id, false);
  }
  ally.soldiers = ally.maxSoldiers;
  const qcAtk = sim.sendQuickChatToNation(ally.id, 'attack', enemy.id);
  assert.equal(qcAtk.accepted, true);
  assert.equal(ally.allyTargetId, enemy.id);
  assert.ok(sim.attacks.some((a) => a.attackerId === ally.id && a.targetOwnerId === enemy.id));
  assert.match(sim.events[0].text, /^✔/);
  assert.equal(ally.mapReaction?.kind, 'yes');
  assert.equal(ally.mapReaction?.recipientId, PLAYER_ID);
  assert.equal(sim.sendQuickChatToNation(ally.id, 'help').reason, 'cooldown');
  sim.elapsedSeconds += 10;
  assert.equal(sim.sendQuickChatToNation(ally.id, 'help').ok, true);
  sim.elapsedSeconds += 10;
  assert.equal(sim.sendQuickChatToNation(ally.id, 'thanks').ok, true);
  assert.equal(sim.sendQuickChatToNation(enemy.id, 'truce').ok, true);

  // 5. Automatyczny upadek mikro-frakcji (< 30 pól) podczas walki
  const tinyBot = [...sim.factions.values()].find((f) => f.type === 'bot');
  assert.ok(tinyBot);
  // Zredukuj bota do 12 pikseli stykających się z graczem
  for (let i = 0; i < sim.ownerGrid.length; i += 1) {
    if (sim.ownerGrid[i] === tinyBot.id) sim.claimPixel(i, 0, false);
  }
  for (let y = 40; y <= 43; y += 1) {
    for (let x = 51; x <= 53; x += 1) {
      sim.claimPixel(y * map.width + x, tinyBot.id, false);
    }
  }
  assert.equal(tinyBot.tileCount, 12);
  // Gracz atakuje mikro-bota (< 30 pól) w prawdziwej walce -> natychmiastowy upadek i wchłonięcie wszystkich 12 pikseli!
  player.soldiers = 2000;
  const collapseAtk = sim.launchAttackForFaction(PLAYER_ID, 51, 41, 0.25);
  assert.equal(collapseAtk.ok, true);
  sim.stepSimulation(0.05);
  assert.equal(tinyBot.tileCount, 0, 'Defender below 30 tiles must collapse immediately in combat');
  assert.equal(sim.ownerGrid[41 * map.width + 51], PLAYER_ID, 'The attacker absorbs the edge on its side');
  assert.equal(sim.ownerGrid[43 * map.width + 53], enemy.id, 'The other neighbor absorbs the opposite edge');
});

test('Patch 5.6: Fort 7px/12px spacing, slower ships (12/9), max 3 concurrent transports, incoming naval alerts, AI reserves & Camera.centerOn', () => {
  assert.equal(TRANSPORT_BASE_SPEED, 12);
  assert.equal(TRADE_SHIP_SPEED, 9);
  assert.equal(MAX_TRANSPORTS_PER_FACTION, 3);

  // 1. Fort spacing: 7px od Miasta/Fabryki, 12px od innego Fortu, zwykłe budynki 15px
  const width = 160;
  const height = 110;
  const grid = new Uint8Array(width * height);
  for (let y = 10; y < height - 10; y += 1) {
    for (let x = 10; x <= 56; x += 1) grid[y * width + x] = TERRAIN.LAND;
    for (let x = 84; x <= 148; x += 1) grid[y * width + x] = TERRAIN.LAND;
  }
  const seaMap = {
    config: { ...getMapConfigById('europe'), width, height },
    width,
    height,
    grid,
    capitals: [],
  };
  const sim = new GameSimulation();
  sim.startMatch(seaMap, {
    playerNick: 'Inżynier',
    spawnPoint: { x: 40, y: 55 },
    botCount: 0,
    nationCount: 1,
    difficulty: 'balanced',
    gameSpeed: 'normal',
    seed: 5602,
    randomizeGarrisons: false,
  });

  const player = sim.getPlayerFaction();
  for (let y = 14; y <= 96; y += 1) {
    for (let x = 14; x <= 56; x += 1) sim.claimPixel(y * width + x, PLAYER_ID, false);
  }
  sim.recomputeFactionStats(player);
  player.gold = 80000;

  // Postaw Miasto w (30, 50)
  assert.equal(sim.buildPlayerCity(30, 50).ok, true);
  assert.equal(sim.canBuildStructure(PLAYER_ID, 'fort', 38, 50).reason, 'tech-locked');
  assert.ok(sim.unlockPlayerTech(BUILDING_TECH.fort).ok);
  // Inne Miasto 10px dalej -> odrzucone (< 15px)
  assert.equal(sim.buildPlayerCity(40, 50).ok, false);
  // Fort 5px od Miasta -> odrzucony (< 7px)
  assert.equal(sim.buildPlayerFort(35, 50).ok, false);
  // Fort 8px od Miasta -> DOZWOLONY (>= 7px)
  assert.equal(sim.buildPlayerFort(38, 50).ok, true);
  // Drugi Fort 9px od pierwszego Fortu -> odrzucony (< 12px)
  assert.equal(sim.buildPlayerFort(47, 50).ok, false);
  // Drugi Fort 13px od pierwszego Fortu -> DOZWOLONY (>= 12px)
  assert.equal(sim.buildPlayerFort(38, 63).ok, true);

  // 2. Limit max 3 jednoczesnych transportów morskich na frakcję
  player.soldiers = 9000;
  sim.setSendPercent(0.15);
  assert.equal(sim.launchExpansionAttack(94, 24).ok, true);
  assert.equal(sim.launchExpansionAttack(94, 52).ok, true);
  assert.equal(sim.launchExpansionAttack(94, 78).ok, true);
  assert.equal(sim.naval.transports.length, 3);
  const fourth = sim.launchExpansionAttack(94, 40);
  assert.equal(fourth.ok, false, 'Faction must be capped at MAX_TRANSPORTS_PER_FACTION = 3 concurrent transports');
  assert.equal(fourth.reason, 'max-transports');

  // 3. Incoming naval landing alert detection dla obrońcy
  const enemy = [...sim.factions.values()].find((f) => f.type === 'nation');
  assert.ok(enemy);
  assert.ok(enemy.triggerRatio >= 0.5 && enemy.triggerRatio <= 0.6, `Nation triggerRatio should be 0.50-0.60, got ${enemy.triggerRatio}`);
  assert.ok(enemy.reserveRatio >= 0.3 && enemy.reserveRatio <= 0.4, `Nation reserveRatio should be 0.30-0.40, got ${enemy.reserveRatio}`);
  assert.equal(sim.aiController.canNationAffordBuilding(2400, 2400, 0), true);
  assert.equal(sim.aiController.canNationAffordBuilding(4000, 2400, 1), false, 'Owned=1 requires >= 2x building cost');
  assert.equal(sim.aiController.canNationAffordBuilding(4800, 2400, 1), true);
  assert.equal(sim.aiController.canNationAffordBuilding(12000, 2400, 10), true, 'Multiplier caps at 5x');

  // Zarejestruj wrogi transport płynący na wybrzeże gracza
  sim.naval.transports.push({
    id: 9991,
    ownerId: enemy.id,
    targetOwnerId: PLAYER_ID,
    returning: false,
    x: 70,
    y: 50,
    targetLandX: 55,
    targetLandY: 50,
    troops: 600,
    points: [{ x: 82, y: 50 }, { x: 58, y: 50 }],
    cumDist: [0, 24],
    totalLen: 24,
    distance: 12,
    speed: 12,
  });
  const alerts = sim.naval.getIncomingTransportsForFaction(PLAYER_ID);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, 9991);

  // 4. Camera.centerOn (używane przez klikalną Minimapkę i alerty desantów)
  const cam = new Camera();
  cam.setViewport(1000, 600);
  cam.setMapSize(1200, 800);
  cam.fitToViewport(true);
  cam.zoom = 2.5;
  cam.targetZoom = 2.5;
  cam.centerOn(800, 500, true);
  const centerWorld = cam.screenToWorld(500, 300);
  assert.ok(Math.abs(centerWorld.x - 800) < 2, `Camera.centerOn should center X on 800, got ${centerWorld.x}`);
  assert.ok(Math.abs(centerWorld.y - 500) < 2, `Camera.centerOn should center Y on 500, got ${centerWorld.y}`);
});

test('Handel lotniczy przewozi ładunek nad wodą, wypłaca obu krajom i respektuje embargo', () => {
  function prepareFlight(seed) {
    const map = createSyntheticMap(220, 140, 2);
    const sim = new GameSimulation();
    sim.startMatch(map, {
      seed, playerNick: 'Gość482', spawnPoint: { x: 25, y: 70 }, nationCount: 2, botCount: 0,
    });
    const origin = sim.getPlayerFaction();
    const partner = [...sim.factions.values()].find((faction) => faction.type === 'nation');
    assert.ok(partner);

    const source = { id: 100, x: 25, y: 70 };
    const destination = { x: 185, y: 70 };
    origin.airbases = [source];
    partner.capital = destination;
    sim.ownerGrid[source.y * sim.width + source.x] = origin.id;
    sim.ownerGrid[destination.y * sim.width + destination.x] = partner.id;
    for (let x = 70; x < 150; x += 1) map.grid[70 * map.width + x] = TERRAIN.WATER;
    sim.simTickCount = 480;
    sim.stepAirTrade(0.05);
    sim.simTickCount += 1;
    return { sim, origin, partner };
  }

  const { sim, origin, partner } = prepareFlight(421);
  const gold = { origin: origin.gold, partner: partner.gold };
  assert.equal(sim.airTradeFlights.length, 1);
  assert.deepEqual(sim.airTradeFlights, prepareFlight(421).sim.airTradeFlights);
  assert.equal(sim.airTradeFlights[0].partnerId, partner.id);
  sim.stepAirTrade(0.6);
  assert.equal(sim.airTradeFlights.length, 1);
  assert.equal(sim.mapData.grid[70 * sim.width + Math.floor(sim.airTradeFlights[0].x)], TERRAIN.WATER);
  assert.deepEqual(sim.exportSnapshot().airTradeFlights, sim.airTradeFlights);
  sim.stepAirTrade(0.6);
  assert.equal(sim.airTradeFlights.length, 0);
  assert.ok(origin.gold - gold.origin > 900);
  assert.equal(origin.gold - gold.origin, partner.gold - gold.partner);

  const blocked = prepareFlight(421);
  const blockedGold = blocked.origin.gold;
  blocked.sim.diplomacy.toggleEmbargo(blocked.origin.id, blocked.partner.id);
  blocked.sim.stepAirTrade(3);
  assert.equal(blocked.origin.gold, blockedGold);
  assert.equal(blocked.sim.airTradeFlights.length, 0);
});

test('Atak AI przerywa trzy rodzaje handlu, a kolej i statki wracają po walce', () => {
  const sim = new GameSimulation();
  const map = createSyntheticMap(220, 140, 2);
  sim.startMatch(map, { seed: 782, nationCount: 2, botCount: 0 });
  const [origin, partner] = [...sim.factions.values()].filter((faction) => faction.type === 'nation');
  assert.ok(origin && partner);

  const factory = { id: 901, x: 70, y: 65 };
  const station = { key: 'city:100:65', type: 'city', x: 100, y: 65 };
  origin.factories = [factory];
  partner.cities = [{ id: 902, x: station.x, y: station.y }];
  const a = { id: 903, x: 70, y: 4 };
  const b = { id: 904, x: 100, y: 4 };
  origin.ports = [a];
  partner.ports = [b];
  for (const [site, owner] of [[factory, origin], [station, partner], [a, origin], [b, partner], [{ x: 71, y: 65 }, partner]]) {
    sim.claimPixel(site.y * sim.width + site.x, owner.id);
  }
  origin.soldiers = 2400;
  const track = sim.railways.createTrackRecord(origin.id, factory.id, station, [factory, station], 0);
  sim.railways.tracks.push(track);
  sim.railways.trackKeys.add(`${factory.id}->${station.key}`);
  sim.railways.spawnTrainOnTrack(track, 0);
  sim.naval.onPortBuilt(sim, origin, a, partner.id);
  sim.naval.processRouteQueue(sim);
  assert.equal(sim.naval.tradeShips.length, 1, 'Wyjściowa trasa i statek morski');
  const routeId = sim.naval.tradeRoutes[0].id;

  const flight = {
    ownerId: origin.id, partnerId: partner.id, airbaseId: 905, x: 70, y: 65,
    targetX: 100, targetY: 65, angle: 0, gold: 990,
  };
  sim.airTradeFlights.push(flight);
  const goldBefore = partner.gold;
  const result = sim.launchAttackForFaction(origin.id, 71, 65, 0.5);
  assert.ok(result.ok && result.attack, result.message);
  assert.notEqual(sim.diplomacy.getRelation(origin.id, partner.id).status, 'war', 'Sam aktywny front blokuje handel');
  assert.equal(sim.railways.tracks.length, 0);
  assert.equal(sim.railways.trains.length, 0);
  assert.equal(sim.naval.tradeRoutes.length, 0);
  assert.equal(sim.naval.tradeShips.length, 0);
  assert.equal(sim.airTradeFlights.length, 0);
  assert.equal(partner.gold, goldBefore);
  assert.ok(sim.railways.pathQueue.some((job) => job.factoryId === factory.id));
  assert.ok(sim.naval.routeQueue.some((job) => job.portAId === a.id));
  sim.railways.processPathQueue(sim);
  sim.naval.processRouteQueue(sim);
  assert.equal(sim.railways.tracks.length, 0);
  assert.equal(sim.naval.tradeRoutes.length, 0);
  sim.cancelAttack(result.attack.id, { noPenalty: true });
  sim.railways.processPathQueue(sim);
  sim.naval.processRouteQueue(sim);
  assert.equal(sim.railways.trains.length, 1);
  assert.equal(sim.naval.tradeShips.length, 1);
  assert.notEqual(sim.naval.tradeRoutes[0].id, routeId);

  sim.airTradeFlights.push(flight);
  sim.diplomacy.markWar(origin.id, partner.id, sim.elapsedSeconds);
  assert.equal(sim.railways.trains.length + sim.naval.tradeShips.length + sim.airTradeFlights.length, 0);
  assert.equal(partner.gold, goldBefore);
});

test('Dominacja kończy mecz dokładnie na 85% lądu w Solo i Online', () => {
  for (const online of [false, true]) {
    const sim = new GameSimulation();
    const map = createSyntheticMap(108, 108, 0);
    map.capitals = [];
    const options = { seed: 52, botCount: 0, nationCount: 0, playerNick: 'Test' };
    if (online) {
      sim.startOnlineMatch(map, { ...options, onlinePlayers: [{ nick: 'Test' }, { nick: 'Rywal' }] }, 1);
    } else sim.startMatch(map, options);
    const player = sim.getPlayerFaction();
    assert.equal(sim.totalLandPixels, 10000);
    sim.claimPixel(0, player.id);
    assert.ok(sim.ownerGrid[0] <= 0, 'Woda nie może należeć do frakcji');
    sim.startPositionsReady = false;
    player.tileCount = 8500;
    sim.checkMatchResult();
    assert.equal(sim.matchResult, 'none', 'Dominacja czeka na zakończenie rozmieszczania graczy');
    assert.equal(sim.onlineFinished, false);
    sim.startPositionsReady = true;
    player.tileCount = 8499;
    sim.checkMatchResult();
    assert.equal(sim.onlineFinished, false);
    assert.equal(sim.matchResult, 'none');
    player.tileCount += 1;
    assert.equal(sim.getFactionControlPercent(player), 85);
    if (online) {
      sim.stepOnline([]);
      assert.equal(sim.onlineFinished, true);
      assert.equal(sim.onlineWinner, player.id);
    } else sim.stepSimulation(0.05);
    assert.equal(sim.matchResult, 'victory');
  }
});

test('Premia 18% dotyczy żołnierzy obu graczy Online, a bot i pracownicy mają własne tempo', () => {
  const sim = new GameSimulation();
  const map = createSyntheticMap(180, 160, 0);
  sim.startOnlineMatch(map, {
    onlinePlayers: [{ nick: 'Pierwszy' }, { nick: 'Drugi' }],
    seed: 582, nationCount: 0, botCount: 1, seasonsEnabled: false,
  }, 1);
  const humans = [...sim.factions.values()].filter(({ type }) => type === 'player');
  assert.equal(humans.length, 2);
  for (const faction of humans) {
    sim.recomputeFactionStats(faction);
    const baseline = computeTroopGrowthPerSec(faction.soldiers, faction.maxSoldiers, false, 0.82);
    assert.ok(Math.abs(faction.soldierGrowthPerSec / baseline - 1.18) < 1e-10);
    const baselineWorkers = computeTroopGrowthPerSec(faction.workers, faction.maxWorkers, false, 0.82);
    assert.ok(Math.abs(faction.growthPerSec - faction.soldierGrowthPerSec - baselineWorkers) < 1e-10);
  }
  const bot = [...sim.factions.values()].find(({ type }) => type === 'bot');
  assert.ok(bot);
  sim.recomputeFactionStats(bot);
  assert.equal(bot.soldiers, 350);
  const trainingCap = Math.round(computeMaxPop(bot.tileCount, 0, false) * bot.soldierRatio);
  const botGrowth = computeTroopGrowthPerSec(bot.soldiers, trainingCap, false, 0.82);
  assert.equal(bot.soldierGrowthPerSec, botGrowth);
});

test('Złoża mają własną obronę, odraczają premię i resetują integrację po odbiciu', () => {
  const sim = new GameSimulation();
  const map = createSyntheticMap(240, 180, 0);
  map.capitals = [];
  sim.startMatch(map, { seed: 782, nationCount: 0, botCount: 0, seasonsEnabled: false });
  const player = sim.getPlayerFaction();
  const coal = sim.resourceDeposits.find(({ type }) => type === 'coal');
  const oil = sim.resourceDeposits.find(({ type }) => type === 'oil');
  assert.ok(coal && oil);
  const coalIndex = coal.y * sim.width + coal.x;
  const oilIndex = oil.y * sim.width + oil.x;
  const initialCoalDefense = sim.getResourceDefense(coal);
  const initialOilDefense = sim.getResourceDefense(oil);
  assert.ok(initialCoalDefense > 0 && initialOilDefense > 0);
  sim.simTickCount = 399;
  sim.stepResourceGuards();
  assert.equal(sim.getResourceDefense(coal), initialCoalDefense);
  sim.simTickCount = 400;
  sim.stepResourceGuards();
  assert.ok(sim.getResourceDefense(coal) > initialCoalDefense);
  assert.ok(sim.getResourceDefense(oil) > initialOilDefense);
  player.soldiers = 100;
  const weakAttack = sim.launchAttackForFaction(player.id, coal.x, coal.y, 0.9);
  assert.equal(weakAttack.ok, false);
  assert.match(weakAttack.message, /co najmniej/);

  sim.claimPixel(coalIndex, player.id);
  sim.claimPixel(oilIndex, player.id);
  assert.equal(sim.getIntegrationSeconds(coal), 15);
  assert.equal(sim.getIntegrationSeconds(oil), 30);
  assert.equal(sim.railways.getCoalOwnerId(sim, coal.x, coal.y), 0);
  sim.simTickCount = coal.integrationUntilTick - 1;
  assert.equal(sim.getDepositIncomeByOwner().get(player.id) ?? 0, 0);
  sim.simTickCount += 1;
  assert.equal(sim.getDepositIncomeByOwner().get(player.id), 12);
  assert.equal(sim.railways.getCoalOwnerId(sim, coal.x, coal.y), player.id);
  sim.claimPixel(oilIndex, 0);
  sim.claimPixel(oilIndex, player.id);
  assert.equal(sim.getIntegrationSeconds(oil), 30);

  const saved = serializeMatchState(sim, { title: 'Test integracji' }).payload;
  assert.equal(saved.resourceDeposits.find(({ type }) => type === 'oil').integrationUntilTick, oil.integrationUntilTick);
  const loaded = new GameSimulation();
  assert.ok(loaded.loadFromSnapshot(saved, map));
  assert.equal(loaded.getIntegrationSeconds(loaded.getResourceDepositAt(oil.x, oil.y)), 30);
  sim.simTickCount = oil.integrationUntilTick - 1;
  assert.equal(sim.getDepositIncomeByOwner().get(player.id), 12);
  sim.simTickCount += 1;
  assert.equal(sim.getDepositIncomeByOwner().get(player.id), 34);
});
