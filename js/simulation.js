import { resolveOnlineLandings } from './onlineLanding.js';
import { normalizePlayerFlag } from './playerFlag.js';
import {
  RES_INCOME,
  TERRAIN,
  getMapBombScale,
  generateResourceDeposits,
  computeDynamicPointCount,
  formatCityBonusLabel,
  generateRandomGarrisonCapitals,
  locateMapCapitals,
  getMapConfigById,
} from './mapsConfig.js';
import { unprojectGridToLatLon } from './geoMath.js';
import { findNearestRegionalBuilding, hasSeaBarrierBetween } from './landmarksConfig.js';
import {
  BOT_FACTION_CONFIG,
  GARRISON_FACTION_CONFIG,
  MAX_BOT_COUNT,
  MAX_NATION_COUNT,
  NATION_FACTION_CONFIG,
  generateBotTribalName,
  getDifficultyConfig,
  pickAutoPlayerColor,
  pickBotMutedColor,
  pickRealCountryForLocation,
} from './aiConfig.js';
import {
  getGameSpeedConfig,
  normalizeGameSpeed,
  validateSpawnPoint,
} from './lobbyManager.js';
import { BUILDING_TECH, TECH_NODES_BY_ID, canUnlockTech, getTechModifiers, restoreResearch } from './techTree.js';
import { DiplomacyManager, isFactionTradeBlocked, TRAITOR_DURATION_SEC } from './diplomacy.js';
import { AIController, AI_TRIGGER_MIN, AI_TRIGGER_MAX, AI_RESERVE_MIN, AI_RESERVE_MAX } from './aiController.js';
import { RailwayManager } from './railways.js';
import { NavalManager, gridDistance, isCoastalLandCell, snapNavalLandingTarget } from './naval.js';
import { decodeOwnerGridRLE, encodeOwnerGridRLE, readConstructedCounts } from './saveManager.js';

export { computeDynamicPointCount, generateRandomGarrisonCapitals };

/**
 * Rdzeń symulacji FloatWars (Cegła 5):
 * - Mapy mniejsze o ~12%, szybsza regeneracja (+80%) i bogatsza ekonomia (+70%) z wyższymi cenami bazowymi.
 * - Równy start wszystkich Nacji i Gracza (na zwykłym lądzie, bez darmowej Stolicy).
 * - 3. typ AI: Garnizony Miast na historycznych metropoliach (stały okrąg, silna obrona, kontratak tylko w granicach okręgu).
 * - Duże Miasta (podbite historyczne z subtelną premią % + ulepszane zwykłe Miasta) i resourceMultiplier: 1.5.
 * - Porty odblokowywane w Badaniach + rzadkie startowe Porty u szarych botów.
 * - Widoczna i odczuwalna obrona Fortów/Garnizonów (spowolnienie -50%, straty 2.3×/3.0×, ostrzał smugowy, statystyki).
 */

export const ONLINE_SIMULATION_VERSION = 199;
const TRADE_REFRESH_INTERVAL_TICKS = 8;
const PRIMARY_PLAYER_ID = 1;
export let PLAYER_ID = PRIMARY_PLAYER_ID;

export function setLocalPlayerId(id = PRIMARY_PLAYER_ID) {
  PLAYER_ID = id;
}

function asPlayer(id, callback) {
  const localId = PLAYER_ID;
  PLAYER_ID = id;
  try {
    return callback();
  } finally {
    PLAYER_ID = localId;
  }
}
export const SIM_TICK_RATE = 20;
export const SIM_TICK_DT = 1 / SIM_TICK_RATE;
const MATCH_PACE_MULT = 0.82;
const ECONOMY_PACE_MULT = 0.88;
const FARM_BASE_COST = 1600;
const FARM_UPGRADE_COSTS = [3600, 5700];
const FARM_TO_FACTORY_COST = 9800;
const FARM_REGEN_BONUS = [0.08, 0.16, 0.28];
const MINE_COST = 1500;
const MINE_MAX_COST = 5000;
const MINE_DISARM_COST = 150;
const SAPPER_REVEAL_RANGE = 20;
const RADAR_COST = 8000;
const RADAR_MAX_COST = 24000;
const RADAR_LIMIT = 4;
export const RADAR_RANGE = 60;
const MAX_MINES_PER_FACTION = 20;
export const MINE_BLAST_RADIUS = 4;
const MINE_TROOP_LOSS_RATIO = 0.12;
const MINE_FLASH_DURATION_SEC = 0.85;
const MILITARY_BASE_COST = 48000;
const MILITARY_BASE_MAX_COST = 120000;
const MILITARY_BASE_LIMIT = 3;
export const MILITARY_BASE_MIN_DIST = 15;
export const MILITARY_BASE_RADIUS = 40;
const MILITARY_BASE_BONUS = 0.10;
const MILITARY_BASE_REGEN_BONUS = 0.16;
const MILITARY_BASE_MAX_STACK = 2;
const AIRBASE_COST = 52000;
const AIRBASE_MAX_COST = 120000;
const AIRBASE_LIMIT = 2;
const AIRBASE_MAX_PLANES = 3;
export const PATROL_RADIUS = 38;
const AIR_TRADE_INTERVAL_TICKS = 24 * SIM_TICK_RATE;
const AIR_TRADE_SPEED = 145;
const AIR_TRADE_MIN_DISTANCE = 24;
const AIR_TRADE_BASE_GOLD = 900;
const AIR_TRADE_GOLD_PER_TILE = 3;
const AIR_TRADE_MAX_GOLD = 4800;
const PATROL_SINK_CHANCE = 0.20;
export const PLANE_UPKEEP_PER_SEC = 10;
const PLANE_SPEED = 55;
const SILO_COST = 60000;
export const MISSILE_COOLDOWN_SEC = Object.freeze({ atom: 5, hydro: 10, mirv: 30 });
const AI_MISSILE_GOLD_RESERVE = 1.6;
const MISSILE_RESEARCH_PATH = [
  BUILDING_TECH.factory, BUILDING_TECH.capital, BUILDING_TECH.radar, BUILDING_TECH.militaryBase,
  BUILDING_TECH.airbase, BUILDING_TECH.silo,
];
const SAM_COST = 175000;
const SAM_COST_CAP = 350000;
export const SAM_RANGE = 70;
const SAM_COOLDOWN_SEC = 9;
const SAM_INTERCEPT_SPEED = 120;
export const NUKE_COSTS = Object.freeze({ atom: 85000, hydro: 290000, mirv: 950000 });
// Proporcje rdzenia i obrzeża z konfiguracji OpenFrontIO, dopasowane do siatki FloatWars.
const NUKE_BLAST = {
  atom: { core: 12, outer: 30, speed: 70 },
  hydro: { core: 80, outer: 100, speed: 70 },
  mirv: { core: 12, outer: 18, speed: 105 },
};
const NUKE_MAP_FACTOR = 0.62;

export function getBombRadii(type, width, height) {
  const scale = NUKE_MAP_FACTOR * getMapBombScale(width, height);
  const core = Math.max(2, Math.round(NUKE_BLAST[type].core * scale));
  const outer = Math.max(core + 1, Math.round(NUKE_BLAST[type].outer * scale));
  return { core, outer, fallout: outer };
}

export function getSamRange(width, height) {
  return SAM_RANGE * getMapBombScale(width, height) * NUKE_MAP_FACTOR;
}

export function getMirvScatterRadius(width, height) {
  return Math.round(MIRV_SCATTER_RADIUS * getMapBombScale(width, height));
}

function falloutNoise(a, b, seed) {
  const n = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ seed;
  return (Math.imul(n ^ (n >>> 15), 0x85ebca6b) >>> 24) / 256;
}

export function getFalloutTileTier(zone, x, y) {
  const distanceSq = (zone.x - x) ** 2 + (zone.y - y) ** 2;
  if (distanceSq > zone.radius ** 2) return 0;
  if (distanceSq <= zone.coreRadius ** 2) return 2;
  if (zone.patchSeed === undefined) return 1; // starsze zapisy miały pełny pierścień
  const seed = zone.patchSeed;
  const cellSize = 4;
  const col = Math.floor(x / cellSize);
  const row = Math.floor(y / cellSize);
  const dx = x / cellSize - col;
  const dy = y / cellSize - row;
  const top = falloutNoise(col, row, seed) * (1 - dx) + falloutNoise(col + 1, row, seed) * dx;
  const bottom = falloutNoise(col, row + 1, seed) * (1 - dx) + falloutNoise(col + 1, row + 1, seed) * dx;
  const fringe = (Math.sqrt(distanceSq) - zone.coreRadius) / (zone.radius - zone.coreRadius);
  return top * (1 - dy) + bottom * dy + 0.22 * falloutNoise(x, y, seed) > 0.45 + 0.24 * fringe ? 1 : 0;
}

export const NUKE_NAMES = { atom: 'Atomówka', hydro: 'Wodorówka', mirv: 'MIRV' };
const FALLOUT_SECONDS = { atom: 150, hydro: 240, mirv: 120 };
const FALLOUT_REFRESH_TICKS = 10;
const FALLOUT_INCOME_PENALTY = 0.6;
const FALLOUT_REGEN_PENALTY = 0.7;
const FALLOUT_TROOP_LOSS_PER_SEC = 0.028;
const MINE_FRONT_DELAY_SEC = 2.5;
const BASE_ATTACK_BONUS = 0.015;
const AIR_ASSAULT_SPEED = 145;
const AIR_ASSAULT_COOLDOWN_SEC = 12;
const AIR_SUPPORT_DAMAGE_CAP = 1400;
const PORT_INCOME_PER_SEC = 7;

const MIRV_MIN_WARHEADS = 6;
const MIRV_WARHEAD_VARIATION = 5;
const MIRV_SCATTER_RADIUS = 53;
const MIRV_MIN_IMPACT_SPACING = 15;
const MIRV_TARGET_SAMPLE_COUNT = 360;
const MIRV_WARHEAD_SPEED = 154;
const MISSILE_FLASH_SEC = 0.8;
const NUKE_EFFECT_SEC = 2.8;
const MISSILE_BUILDING_GROUPS = [
  'cities', 'grandCities', 'forts', 'farms', 'factories', 'ports', 'militaryBases', 'airbases', 'radars', 'silos', 'samSites',
];
const SEASON_LENGTH_SEC = 240;
const SEASONS = [
  {
    id: 'spring', name: 'Wiosna', icon: '🌱', tint: [116, 181, 119, 22],
    tooltip: '+15% regeneracji ludności i dochodu ze zboża, −10% prędkości pociągów',
    regen: 1.15, grainIncome: 1.15, railSpeed: 0.90,
  },
  {
    id: 'summer', name: 'Lato', icon: '☀️', tint: [244, 189, 89, 23],
    tooltip: '+15% prędkości statków i dochodu z handlu morskiego, −10% tempa ataku lądowego',
    shipSpeed: 1.15, seaTradeIncome: 1.15, attackSpeed: 0.90,
  },
  {
    id: 'autumn', name: 'Jesień', icon: '🍂', tint: [209, 117, 65, 25],
    tooltip: '+15% złota z podatków i złóż, −15% prędkości statków',
    taxIncome: 1.15, shipSpeed: 0.85,
  },
  {
    id: 'winter', name: 'Zima', icon: '❄️', tint: [199, 226, 247, 33],
    tooltip: '+20% dochodu z Fabryk i pociągów, −15% siły i tempa ataku',
    industryIncome: 1.20, attackPower: 0.85, attackSpeed: 0.85,
  },
];
const RESOURCE_GUARD_RADIUS = 6;
const RESOURCE_GUARD_SOLDIERS = Object.freeze({ coal: 350, oil: 500, gold: 600 });
const RESOURCE_GUARD_DEFENSE = 1.35;
const RESOURCE_GUARD_GROWTH_TICKS = 20 * SIM_TICK_RATE;
const RESOURCE_INTEGRATION_SEC = Object.freeze({ coal: 15, gold: 15, oil: 30 });
const CAPITAL_INTEGRATION_SEC = 10;
const RESOURCE_CAPTURE_BOUNTY = 300;
const RESOURCE_GUARD_NAMES = { coal: 'Kopalnia Węgla', oil: 'Szyb Naftowy', gold: 'Kopalnia Złota' };
const TERRAIN_COMBAT = Object.freeze({
  [TERRAIN.HIGHLAND]: { speed: 0.60, loss: 1.40, mag: 1.6 },
  [TERRAIN.MOUNTAIN]: { speed: 0.24, loss: 2.00, mag: 2.4 },
  [TERRAIN.PEAK]: { speed: 0.19, loss: 2.70, mag: 3.2 },
});
const MAX_FRONT_MOMENTUM = 3.8;
const MAX_FRONT_VISITS_PER_TICK = 768;
const MAX_DEFERRED_FRONT_CELLS = 8;

function getFrontMomentum(troops, attackPower, defender, defensePower) {
  const defense = defender ? Math.max(40, defender.soldiers * defensePower) : 150;
  const advantage = Math.max(0, troops * attackPower / defense - 1);
  const momentum = 1 + 2.6 * advantage / (advantage + 2);
  const depletedBelow = defender ? Math.max(16, Math.min(120, defender.maxSoldiers * 0.025 || 16)) : 0;
  const depletion = defender ? Math.max(0, 1 - defender.soldiers / depletedBelow) : 0;
  return Math.min(MAX_FRONT_MOMENTUM, momentum + 0.6 * depletion * advantage / (advantage + 1));
}
const DEFAULT_MATCH_SEED = 2026;
export const GAME_ERROR_MESSAGE = 'Błąd – gra działa dalej';
export const GAME_ERROR_TOAST_MS = 3500;

export const VICTORY_LAND_PERCENT = 85;
const HUMAN_SOLDIER_GROWTH_MULT = 1.18;
export const HUMAN_START_SOLDIERS = 2500;
export const BOT_START_SOLDIERS = 350;
const STARTING_RESERVE_TICKS = 90 * SIM_TICK_RATE;
const STARTING_RESERVE_CAP = 3000;
const CONQUEST_BOUNTIES = {
  bot: BOT_FACTION_CONFIG,
  nation: NATION_FACTION_CONFIG,
};
// Dodatkowe jednostki nie przyspieszają samej krzywej. Po stratach zachowaj ich udział w armii.
function getSurvivingGrowthBonus(faction) {
  return faction.isHuman && faction.lastEconomySoldiers > 0
    ? faction.soldierGrowthBonus * Math.min(1, faction.soldiers / faction.lastEconomySoldiers) : 0;
}

export const SPAWN_SHIELD_SECONDS = 30;

export const BUILDING_COST_SCALING = 2;
const MAX_BUILDING_COST_MULT = 8;
const LINEAR_BUILDING_COSTS = Object.freeze({
  mine: [MINE_COST, MINE_MAX_COST, MAX_MINES_PER_FACTION],
  radar: [RADAR_COST, RADAR_MAX_COST, RADAR_LIMIT],
  militaryBase: [MILITARY_BASE_COST, MILITARY_BASE_MAX_COST, MILITARY_BASE_LIMIT],
  airbase: [AIRBASE_COST, AIRBASE_MAX_COST, AIRBASE_LIMIT],
});
const BALANCE_STAGES = [
  { minute: 3, tilesPerSec: 7, cities: 0, factories: 1, techs: [], military: false },
  { minute: 8, tilesPerSec: 40, cities: 4, factories: 4, techs: ['eco_1'], military: false },
  { minute: 15, tilesPerSec: 60, cities: 8, factories: 7, techs: ['eco_1', 'eco_2', 'eco_3'], military: true },
];
export const BUILDING_BASE_COSTS = Object.freeze({
  city: 2400,
  fort: 1850,
  factory: 2200,
  farm: FARM_BASE_COST,
  port: 2600,
});
const GOLD_FORMAT_UNITS = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

export const CITY_POP_BONUS = 2400;
export const GRAND_CITY_POP_MULT = 2.75;
export const GRAND_CITY_PASSIVE_GOLD = 24;
export const GRAND_CITY_UPGRADE_COST = 8500;
export const GRAND_CITY_LAND_PCT_STEP = 5.5;
export const FORT_BASE_RADIUS = 22;
export const FACTORY_GOLD_STEP = 0.05;
export const FARM_GOLD_STEP = FACTORY_GOLD_STEP;
export const BUILDING_MIN_SPACING = 15;
export const FORT_MIN_SPACING_OTHER = 7;
export const FORT_MIN_SPACING_FORT = 12;
export const BUILD_SNAP_RADIUS = 5;
export const BUILD_RELAXED_DIST = 8;
export const FORT_RELAXED_DIST = 6;
const BUILD_SNAP_OFFSETS = [];
for (let y = -BUILD_SNAP_RADIUS; y <= BUILD_SNAP_RADIUS; y += 1) {
  for (let x = -BUILD_SNAP_RADIUS; x <= BUILD_SNAP_RADIUS; x += 1) {
    const distanceSq = x * x + y * y;
    if (distanceSq > 0 && distanceSq <= BUILD_SNAP_RADIUS ** 2) {
      BUILD_SNAP_OFFSETS.push({ x, y, distanceSq });
    }
  }
}
BUILD_SNAP_OFFSETS.sort((a, b) => a.distanceSq - b.distanceSq);
export const COLLAPSE_TILE_THRESHOLD = 30;
export const RETREAT_LOSS_RATIO = 0.25;
export const TRAITOR_DEFENSE_MULT = 0.5;
export const TRAITOR_ENEMY_SPEED_MULT = 1.25;
export const QUICKCHAT_COOLDOWN_SEC = 10;
export const MAP_EMOTES = Object.freeze({ thumbs: '👍', cheer: '🎉', flag: '🚩', wave: '👋' });
export const MAP_REACTION_LABELS = Object.freeze({ help: 'Pomóż mi!', truce: 'Rozejm?', thanks: 'Dzięki!', yes: '✔', no: '✖' });
const MAP_REACTION_DURATION_TICKS = 5 * SIM_TICK_RATE;
const MAP_EMOTE_COOLDOWN_TICKS = 4 * SIM_TICK_RATE;
const MAX_ENCLAVE_SIZE = 15;
const MAX_ENCLAVE_SEEDS = 96;

const QUICKCHAT_KINDS = ['attack', 'help', 'truce', 'thanks'];
const QUICKCHAT_ATTACK_PRIORITY_SEC = 90;
const QUICKCHAT_HELP_PRIORITY_SEC = 75;
const QUICKCHAT_HELP_COOLDOWN_SEC = 40;
const QUICKCHAT_THANKS_BONUS_COOLDOWN_SEC = 25;

// Limity liczby budynków przeskalowane pod mapy -12% (1 bazowy + 1 za każde N pól)
export const BUILDING_TILE_LIMIT_STEP = Object.freeze({
  city: 680,
  fort: 920,
  factory: 960,
  farm: 960,
  port: 1000,
});

// Wysokie, wspólne wymagania na Stolicę dla Gracza i wszystkich Nacji AI (Cegła 5.5: 9000 zł)
export const CAPITAL_REQ_GOLD = 15000;
export const CAPITAL_REQ_MIN_CITIES = 2;
export const CAPITAL_POP_MULT = 1.25;
export const CAPITAL_GROWTH_MULT = 1.2;
export const CAPITAL_GOLD_MULT = 1.42;

const NATION_PERSONALITIES = ['aggressive', 'expansionist', 'diplomatic'];

export const DEFAULT_ATTACK_PERCENT = 0.35;
export const DEFAULT_SOLDIER_RATIO = 0.7;

const CARDINAL_DX = [1, -1, 0, 0];
const CARDINAL_DY = [0, 0, 1, -1];
const OCT_DX = [1, -1, 0, 0, 1, -1, 1, -1];
const OCT_DY = [0, 0, 1, -1, 1, 1, -1, -1];

/**
 * Formatuje duże liczby wojska/złota w stylu Warfront/FrontWars (np. 850, 2.45K, 14.2K, 1.25M).
 */
export function formatTroops(value) {
  const num = Math.max(0, Math.floor(Number(value) || 0));
  if (num < 1000) return String(num);
  if (num < 10000) return `${(num / 1000).toFixed(2)}K`.replace(/\.00K$/, 'K').replace(/(\.\d)0K$/, '$1K');
  if (num < 100000) return `${(num / 1000).toFixed(1)}K`;
  if (num < 1000000) return `${Math.round(num / 1000)}K`;
  return `${(num / 1000000).toFixed(2)}M`;
}

export function formatGold(value) {
  const amount = Math.floor(Number(value));
  if (!Number.isFinite(amount) || amount < 0) return '0';
  if (amount < 1000) return String(amount);
  for (const [divisor, suffix] of GOLD_FORMAT_UNITS) {
    const rounded = Number((amount / divisor).toFixed(2));
    if (rounded >= 1) return `${rounded}${suffix}`;
  }
  return String(amount);
}

export function formatRate(value) {
  const num = Math.max(0, Number(value) || 0);
  if (num < 1000) {
    const rate = Number(num.toFixed(num < 10 ? 2 : 1)).toLocaleString('pl-PL', { useGrouping: false });
    return `+${rate}/s`;
  }
  return `+${(num / 1000).toFixed(2)}K/s`;
}

export function formatMatchTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}m ${secs}s`;
}

/**
 * Skaluje cenę do 8× ceny bazowej przed naliczeniem rabatu z badań.
 */
export function computeBuildingCost(type, existingCount, costMult = 1.0) {
  const base = BUILDING_BASE_COSTS[type] || 950;
  let multiplier = 1;
  for (let i = 0; i < existingCount && multiplier < MAX_BUILDING_COST_MULT; i += 1) multiplier *= BUILDING_COST_SCALING;
  multiplier = Math.min(MAX_BUILDING_COST_MULT, multiplier);
  const raw = base * multiplier;
  return Math.round((raw * costMult) / 10) * 10;
}

/**
 * Oblicza maksymalną liczbę budynków danego typu na podstawie wielkości terytorium.
 */
export function computeBuildingLimit(type, tileCount) {
  const step = BUILDING_TILE_LIMIT_STEP[type] || 1800;
  const extra = Math.floor((Number(tileCount) || 0) / step);
  return Math.max(1, Math.min(12, 1 + extra));
}

/**
 * Oblicza wymagane pola do założenia Stolicy (wspólne dla Gracza i Nacji AI):
 * ~3.8% lądu danej mapy w przedziale [700, 1500] pól (pod mniejsze o 12% mapy Cegły 5).
 */
export function computeCapitalRequiredTiles(totalLandPixels) {
  if (!totalLandPixels || totalLandPixels <= 0) return 1000;
  const scaled = Math.round(totalLandPixels * 0.038);
  return Math.max(700, Math.min(1500, scaled));
}

/**
 * Realistyczny limit populacji (Żołnierze + Pracownicy):
 * - Wczesna gra: 500–8K, środek: 15K–65K, 100K+ dla wielkich imperiów.
 * - Duże Miasta (podbite historyczne i ulepszone) dają 2.75× więcej maxPop niż zwykłe Miasto.
 */
export function computeMaxPop(
  tileCount,
  cityCount,
  hasCapital,
  maxPopMult = 1.0,
  grandCityCount = 0
) {
  const tiles = Math.max(0, tileCount);
  let cityBonus = 0;
  for (let k = 0; k < Math.max(0, cityCount); k += 1) {
    cityBonus += CITY_POP_BONUS / (1 + k * 0.28);
  }
  let grandBonus = 0;
  for (let g = 0; g < Math.max(0, grandCityCount); g += 1) {
    grandBonus += (CITY_POP_BONUS * GRAND_CITY_POP_MULT) / (1 + g * 0.16);
  }
  const base = 500 + tiles * 1.18 + Math.sqrt(tiles) * 88 + cityBonus + grandBonus;
  const withCap = hasCapital ? base * CAPITAL_POP_MULT : base;
  return Math.round(withCap * maxPopMult);
}

// Stała kolejność działań IEEE 754. V8 i JavaScriptCore mogą inaczej zaokrąglać Math.pow.
function growthPowerRatio(ratio) {
  if (ratio <= 0) return 0;
  let scale = 1;
  while (ratio < 0.5) {
    ratio *= 2;
    scale *= 0.60290391384538022;
  }
  const z = (ratio - 1) / (ratio + 1);
  const square = z * z;
  let log = z;
  let term = z;
  for (let odd = 3; odd <= 31; odd += 2) {
    term *= square;
    log += term / odd;
  }
  const exponent = log * 1.46;
  let exp = 1;
  term = 1;
  for (let i = 1; i <= 16; i += 1) {
    term *= exponent / i;
    exp += term;
  }
  return exp * scale;
}

/**
 * Krzywa przyrostu `(base + population^0.73 * k) * (1 - population / maxPop)`
 * ze szczytem przy ok. 41% zapełnienia limitu danej grupy.
 */
export function computeTroopGrowthPerSec(population, maxPop, hasCapital, growthMult = 1.0) {
  if (maxPop <= 0 || population >= maxPop) return 0;
  const pop = Math.max(0, Math.min(maxPop, population));
  const base = maxPop * 0.0012;
  const ratio = pop / maxPop;
  const rawRate = (base + maxPop * 0.07 * growthPowerRatio(ratio)) * (1 - ratio);
  const withCap = hasCapital ? rawRate * CAPITAL_GROWTH_MULT : rawRate;
  return Math.max(0, withCap * growthMult);
}

/**
 * Dynamiczny przychód Złota na sekundę (Cegła 5.5: +23% względem Cegły 5 + dochód z Dużych Miast).
 */
export function computeGoldPerSec(
  tileCount,
  workers,
  factoryCount,
  hasCapital,
  workerGoldMult = 1.0,
  grandCityCount = 0,
  season = null
) {
  const tiles = Math.max(0, tileCount);
  const factorySynergy = 1 + factoryCount * FACTORY_GOLD_STEP * (season?.industryIncome ?? 1);
  const workerIncome = Math.max(0, workers) * 0.008 * factorySynergy * workerGoldMult;
  const taxIncome =
    (5.2 + Math.sqrt(tiles) * 0.245 + tiles * 0.00105) * (season?.taxIncome ?? 1) +
    Math.max(0, grandCityCount) * GRAND_CITY_PASSIVE_GOLD;
  const total = taxIncome + workerIncome;
  return hasCapital ? total * CAPITAL_GOLD_MULT : total;
}

export function createMulberry32(initialState) {
  let state = initialState >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.getState = () => state;
  return next;
}

/**
 * Powtarzalny benchmark gospodarczy. Ekspansja jest skryptowana, a populacja,
 * budowa, badania i wpływy są rozliczane przez silnik w zwykłych tickach.
 */
export function simulateEconomyBalance(config, seed = 123) {
  const width = 640;
  const height = 330;
  const coast = 42;
  const spawnPoint = { x: 248, y: 112 };
  const grid = new Uint8Array(width * height).fill(TERRAIN.LAND, width * coast);
  const map = { config: { ...config, width, height }, width, height, grid, capitals: [] };
  const sim = new GameSimulation();
  sim.startMatch(map, { spawnPoint, botCount: 0, nationCount: 0, seasonsEnabled: false, seed });
  const player = sim.getPlayerFaction();
  sim.setPlayerSoldierRatio(0.30);

  const expansion = [];
  for (let y = coast; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const priority = (x - spawnPoint.x) ** 2 + (y - spawnPoint.y) ** 2 + sim.rng() * 20;
      expansion.push({ idx: y * width + x, priority });
    }
  }
  expansion.sort((a, b) => a.priority - b.priority);

  const build = (type, target) => {
    if (sim.getBuildingCountForFaction(player, type) >= target || player.gold < sim.getBuildingCostForFaction(player, type)) return;
    const spot = sim.findInteriorSpotForFaction(player, 12, type);
    if (spot) sim.buildStructureForFaction(player.id, type, spot.x, spot.y);
  };

  let second = 0;
  let cursor = 0;
  return BALANCE_STAGES.map((stage) => {
    while (second < stage.minute * 60) {
      second += 1;
      let claimed = 0;
      while (claimed < stage.tilesPerSec && cursor < expansion.length) {
        const { idx } = expansion[cursor++];
        if (sim.ownerGrid[idx] !== 0) continue;
        sim.claimPixel(idx, player.id, false);
        claimed += 1;
      }
      if (second % 5 === 0) {
        build('city', stage.cities);
        for (const tech of [BUILDING_TECH.factory, BUILDING_TECH.capital, 'eco_1', 'eco_2']) {
          if (!player.techs.has(tech)) sim.unlockTechForFaction(player.id, tech);
        }
        if (stage.military) {
          for (const tech of ['radar_network', 'militarization', 'aviation']) {
            if (!player.techs.has(tech)) sim.unlockTechForFaction(player.id, tech);
          }
          build('militaryBase', 1);
          if (player.militaryBases.length > 0) build('airbase', 1);
        }
        if (sim.canFactionFoundCapital(player)) {
          const spot = sim.findInteriorSpotForFaction(player, 14, 'capital');
          if (spot) sim.foundCapitalForFaction(player.id, spot.x, spot.y);
        }
        build('factory', stage.factories);
        if (player.capital) {
          for (const tech of stage.techs) {
            if (!player.techs.has(tech)) sim.unlockTechForFaction(player.id, tech);
          }
        }
      }
      for (let tick = 0; tick < SIM_TICK_RATE; tick += 1) sim.stepSimulation();
    }
    const leader = sim.getLeaderFaction();
    if (!leader || sim.matchResult !== 'none') throw new Error('Scenariusz balansu zakończył się przed pomiarem.');
    const prices = Object.fromEntries([
      'city', 'fort', 'farm', 'factory', 'port', 'mine', 'radar', 'militaryBase', 'airbase',
    ].map((type) => [type, sim.getBuildingCostForFaction(leader, type)]));
    prices.capital = CAPITAL_REQ_GOLD;
    prices.grandCity = sim.getCityUpgradeCostForFaction(leader);
    prices.defenseShip = sim.naval.getDefenseShipCost(leader.ports[0]?.id).cost;
    return { minute: stage.minute, leader: leader.name, goldPerSec: leader.goldPerSec, prices };
  });
}

/**
 * Szybki kopiec binarny Min-Heap dla kolejki frontu ataku O(log N) — gwarantuje równą, zwartą falę
 * ekspansji bez poszarpanego efektu szachownicy.
 */
const SINE_TERMS = [
  -1 / 6, 1 / 120, -1 / 5040, 1 / 362880, -1 / 39916800,
  1 / 6227020800, -1 / 1307674368000, 1 / 355687428096000,
];

// Wielomian na [-π/2, π/2] daje te same współrzędne na różnych silnikach JS.
export function deterministicSin(angle) {
  let phase = (angle % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  if (phase > Math.PI) phase -= 2 * Math.PI;
  if (phase > Math.PI / 2) phase = Math.PI - phase;
  else if (phase < -Math.PI / 2) phase = -Math.PI - phase;
  const square = phase * phase;
  let correction = 0;
  for (let i = SINE_TERMS.length - 1; i >= 0; i -= 1) {
    correction = SINE_TERMS[i] + square * correction;
  }
  return phase * (1 + square * correction);
}

export function deterministicCos(angle) {
  return deterministicSin(angle + Math.PI / 2);
}

function getPatrolStartPhase(dy, dx) {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (x === 0 && y === 0) return 0;
  const ratio = Math.min(x, y) / Math.max(x, y);
  // Tożsamość z przesunięciem o π/4 zawęża argument szeregu do tangensa π/8.
  const shift = ratio > 0.41421356237309503;
  const tangent = shift ? (ratio - 1) / (ratio + 1) : ratio;
  const square = tangent * tangent;
  let term = tangent;
  let phase = tangent;
  for (let denominator = 3; denominator <= 27; denominator += 2) {
    term *= -square;
    phase += term / denominator;
  }
  if (shift) phase += Math.PI / 4;
  if (y > x) phase = Math.PI / 2 - phase;
  if (dx < 0) phase = Math.PI - phase;
  return dy < 0 ? -phase : phase;
}

const RECOVERY_FIELDS = [
  'factions', 'attacks', 'airPatrols', 'airTradeFlights', 'airMissions', 'falloutZones', 'falloutExposure',
  'missiles', 'missileFlashes', 'mines', 'capturedLandmarks', 'resourceDeposits', 'usedLandmarkIds',
  'activeNationCapitalIds', 'destroyedLandmarkIds', 'enclaveCheckQueue', 'enclaveSeeds', 'enclaveSweepTick', 'nextAttackId', 'nextBuildingId',
  'nextMissileId', 'nextEventId', 'elapsedSeconds', 'simTickCount', 'spawnShieldRemaining', 'startSeasonIndex',
  'seasonsEnabled', 'difficultyId', 'botCount', 'nationCount', 'totalLandPixels', 'capitalReqTiles',
  'seed', 'onlinePlayerCount', 'onlineWinner', 'onlineFinished', 'active', 'startPositionsReady', 'stats',
];

const RECOVERY_ARRAYS = { Float32Array, Float64Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array };

// Odtwarzanie grafu zachowuje m.in. wspólną referencję toru w liście i w indeksie kolei.
function encodeRecoveryGraph(root) {
  const nodes = [];
  const seen = new WeakMap();
  const encode = (value) => {
    if (value === undefined) return [-1];
    if (typeof value === 'number' && !Number.isFinite(value)) return [-2, String(value)];
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return [seen.get(value)];
    const id = nodes.length;
    seen.set(value, id);
    nodes.push(null);
    if (ArrayBuffer.isView(value)) nodes[id] = [value.constructor.name, Array.from(value)];
    else if (value instanceof Map) nodes[id] = ['map', [...value].map(([key, item]) => [encode(key), encode(item)])];
    else if (value instanceof Set) nodes[id] = ['set', [...value].map(encode)];
    else if (Array.isArray(value)) nodes[id] = ['array', value.map(encode)];
    else nodes[id] = ['object', Object.entries(value).map(([key, item]) => [key, encode(item)])];
    return [id];
  };
  return { root: encode(root), nodes };
}

function decodeRecoveryGraph({ root, nodes }) {
  if (!Array.isArray(nodes)) throw new Error('Nieprawidłowy zapis synchronizacji.');
  const decoded = nodes.map(([kind, data]) => {
    if (kind === 'map') return new Map();
    if (kind === 'set') return new Set();
    if (kind === 'array') return [];
    if (kind === 'object') return {};
    if (Object.hasOwn(RECOVERY_ARRAYS, kind)) return new RECOVERY_ARRAYS[kind](data);
    throw new Error('Nieznany typ w zapisie synchronizacji.');
  });
  const read = (value) => {
    if (!Array.isArray(value)) return value;
    if (value[0] === -1) return undefined;
    if (value[0] === -2) return Number(value[1]);
    return decoded[value[0]];
  };
  for (const [i, [kind, data]] of nodes.entries()) {
    const target = decoded[i];
    if (kind === 'map') for (const [key, value] of data) target.set(read(key), read(value));
    if (kind === 'set') for (const value of data) target.add(read(value));
    if (kind === 'array') for (const value of data) target.push(read(value));
    if (kind === 'object') for (const [key, value] of data) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error('Nieprawidłowe pole zapisu synchronizacji.');
      }
      target[key] = read(value);
    }
  }
  return read(root);
}

class FrontierMinHeap {
  constructor() {
    this.items = [];
  }

  get length() {
    return this.items.length;
  }

  static precedes(a, b) {
    return a.score < b.score || (a.score === b.score && a.idx < b.idx);
  }

  push(node) {
    const arr = this.items;
    arr.push(node);
    let i = arr.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!FrontierMinHeap.precedes(arr[i], arr[parent])) break;
      const tmp = arr[parent];
      arr[parent] = arr[i];
      arr[i] = tmp;
      i = parent;
    }
  }

  pop() {
    const arr = this.items;
    if (arr.length === 0) return null;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0 && last) {
      arr[0] = last;
      let i = 0;
      const len = arr.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < len && FrontierMinHeap.precedes(arr[l], arr[smallest])) smallest = l;
        if (r < len && FrontierMinHeap.precedes(arr[r], arr[smallest])) smallest = r;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

const EMPTY_CITY_BONUSES = Object.freeze({
  popPct: 0, attackPct: 0, defensePct: 0, goldPct: 0, regenPct: 0, tradePct: 0,
});

export class GameSimulation {
  constructor() {
    this.mapData = null;
    this.width = 0;
    this.height = 0;
    this.totalLandPixels = 1;

    /** @type {Int16Array | null} */
    this.ownerGrid = null;
    /** @type {Uint8Array | null} */
    this.frontGrid = null;

    this.factions = new Map();
    this.displayAnchors = new WeakMap();
    this.attacks = [];
    this.airPatrols = [];
    this.airTradeFlights = [];
    this.airMissions = [];
    this.falloutZones = [];
    this.falloutExposure = new Map();
    this.missiles = [];
    this.missileFlashes = [];
    this.nextMissileId = 1;
    this.events = [];
    this.floatingTexts = [];
    this.combatTracers = [];
    this.mines = new Map();
    this.mineBlasts = [];
    this.capturedLandmarks = [];
    this.destroyedLandmarkIds = new Set();
    this.resourceDeposits = [];
    this.usedLandmarkIds = new Set();

    this.diplomacy = new DiplomacyManager((idA, idB) => {
      this.fullOverlayDirty = true;
      this.aiController.clearAlliedTarget(this, this.factions.get(idA));
      this.aiController.clearAlliedTarget(this, this.factions.get(idB));
      try {
        this.cancelMutualAttacks(idA, idB);
      } finally {
        this.naval.returnMutualTransports(this, idA, idB);
      }
    }, (idA, idB, blocked) => {
      if (blocked) {
        this.stopHostileTrade();
      } else {
        this.naval.reconnectTradeBetween(this, idA, idB);
      }
    });
    this.aiController = new AIController();
    this.railways = new RailwayManager();
    this.naval = new NavalManager();

    this.nextAttackId = 1;
    this.nextEventId = 1;
    this.nextBuildingId = 1;
    this.nextFloatingId = 1;
    this.nextTracerId = 1;

    this.elapsedSeconds = 0;
    this.seasonsEnabled = false;
    this.startSeasonIndex = 0;
    this.simTickCount = 0;
    this.spawnShieldRemaining = SPAWN_SHIELD_SECONDS;
    this.tickAccumulator = 0;
    this.speedMultiplier = 1;
    this.gameSpeed = 'normal';
    this.difficultyId = 'balanced';
    this.difficultyConfig = getDifficultyConfig('balanced');

    this.sendPercent = DEFAULT_ATTACK_PERCENT;
    this.paused = false;
    this.active = false;
    this.startPositionsReady = false;
    /** @type {'none' | 'victory' | 'defeat'} */
    this.matchResult = 'none';

    // Statystyki meczu do ekranu końcowego (6 kluczowych metryk w stylu FrontWars)
    this.stats = {
      botsConquered: 0,
      nationsConquered: 0,
      garrisonsConquered: 0,
      buildingsBuilt: 0,
      peakControlPct: 0,
      peakTiles: 0,
      totalGoldEarned: 0,
      attacksLaunched: 0,
      techsResearched: 0,
    };

    this.dirtyPixels = [];
    this.fullOverlayDirty = true;
    this.seed = DEFAULT_MATCH_SEED;
    this.rng = createMulberry32(this.seed);
    this.activeNationCapitalIds = new Set();
    this.enclaveCheckQueue = new Set();
    this.enclaveSeeds = new Map();
    this.enclaveSweepTick = 0;
    this.capitalReqTiles = 1000;
  }

  /**
   * Zmienia prędkość symulacji w trakcie meczu (np. po przegłosowaniu >50% w Multiplayer).
   */
  setGameSpeed(speedRaw) {
    const spd = getGameSpeedConfig(speedRaw);
    this.gameSpeed = spd.id;
    this.speedMultiplier = spd.mult;
    return spd;
  }

  /**
   * Rejestruje przychód złota frakcji (pasywny, pociągi, statki handlowe, nagrody za podboje)
   * do statystyki „Łącznie zarobione złoto” na ekranie końcowym.
   */
  recordGoldEarned(faction, amount) {
    if (!faction || !(amount > 0)) return;
    if (faction.id === PLAYER_ID) {
      this.stats.totalGoldEarned = (this.stats.totalGoldEarned || 0) + amount;
    }
  }

  get season() {
    if (!this.seasonsEnabled) return null;
    const phase = Math.floor((this.elapsedSeconds + 1e-7) / SEASON_LENGTH_SEC);
    return SEASONS[(this.startSeasonIndex + phase) % SEASONS.length];
  }

  /**
   * Inicjalizuje nowy mecz z graczem, do 80 Nacjami, do 200 Zwykłymi Botami i dynamicznymi Garnizonami Miast.
   */
  startMatch(mapData, options = {}) {
    const {
      playerNick = 'Dowódca',
      playerColorDef = null,
      playerFlag = null,
      spawnPoint = null,
      botCount = 50,
      nationCount = 10,
      playerCount = 1,
      difficulty = 'balanced',
      gameSpeed = 'normal',
      seasonsEnabled = true,
      seed = DEFAULT_MATCH_SEED,
      randomizeGarrisons = false,
      onlinePlayers = [],
      landingPicks = null,
    } = options;

    this.active = false;
    this.startPositionsReady = false;
    this.onlinePlayerCount = onlinePlayers.length;
    this.onlineFinished = false;
    this.onlineWinner = 0;

    this.seed = seed >>> 0;
    this.rng = createMulberry32(this.seed);
    this.seasonsEnabled = false;
    this.startSeasonIndex = 0;

    const clampedNations = Math.max(
      0,
      Math.min(MAX_NATION_COUNT, Math.round(Number(nationCount) || 0))
    );

    if (randomizeGarrisons && !mapData.isRandomizedForMatch) {
      const activeCapitals = generateRandomGarrisonCapitals(
        mapData,
        { playerCount, nationCount: clampedNations, botCount },
        this.rng
      );
      this.mapData = {
        ...mapData,
        capitals: activeCapitals,
        isRandomizedForMatch: true,
      };
    } else {
      this.mapData = mapData;
    }

    this.width = this.mapData.width;
    this.height = this.mapData.height;
    this.ownerGrid = new Int16Array(this.width * this.height);
    this.frontGrid = new Uint8Array(this.width * this.height);

    // Policz całkowitą liczbę pikseli lądu na mapie (do paska dominacji i wymagań Stolicy)
    let landCount = 0;
    const grid = this.mapData.grid;
    for (let i = 0; i < grid.length; i += 1) {
      if (grid[i] !== TERRAIN.WATER) landCount += 1;
    }
    this.totalLandPixels = Math.max(1, landCount);
    this.capitalReqTiles = computeCapitalRequiredTiles(this.totalLandPixels);

    this.factions.clear();
    this.attacks = [];
    this.airPatrols = [];
    this.airTradeFlights = [];
    this.airMissions = [];
    this.falloutZones = [];
    this.falloutExposure = new Map();
    this.missiles = [];
    this.missileFlashes = [];
    this.nextMissileId = 1;
    this.events = [];
    this.floatingTexts = [];
    this.combatTracers = [];
    this.mines.clear();
    this.mineBlasts = [];
    this.capturedLandmarks = [];
    this.destroyedLandmarkIds = new Set();
    this.resourceDeposits = [];
    this.usedLandmarkIds.clear();
    this.enclaveCheckQueue.clear();
    this.enclaveSeeds.clear();
    this.enclaveSweepTick = 0;
    this.diplomacy.reset();
    this.railways.reset();
    this.naval.reset();

    this.dirtyPixels = [];
    this.fullOverlayDirty = true;

    this.nextAttackId = 1;
    this.nextEventId = 1;
    this.nextBuildingId = 1;
    this.nextFloatingId = 1;
    this.nextTracerId = 1;

    this.elapsedSeconds = 0;
    this.simTickCount = 0;
    this.spawnShieldRemaining = SPAWN_SHIELD_SECONDS;
    this.tickAccumulator = 0;
    const speedCfg = getGameSpeedConfig(gameSpeed);
    this.gameSpeed = speedCfg.id;
    this.speedMultiplier = speedCfg.mult;
    this.difficultyId = difficulty || 'balanced';
    this.difficultyConfig = getDifficultyConfig(this.difficultyId);
    this.sendPercent = DEFAULT_ATTACK_PERCENT;
    this.paused = false;

    this.matchResult = 'none';
    this.botCount = botCount;
    this.nationCount = nationCount;

    this.stats = {
      botsConquered: 0,
      nationsConquered: 0,
      garrisonsConquered: 0,
      buildingsBuilt: 0,
      peakControlPct: 0,
      peakTiles: 0,
      totalGoldEarned: 0,
      attacksLaunched: 0,
      techsResearched: 0,
    };

    const pColor = playerColorDef || pickAutoPlayerColor(playerNick);
    const playerSpawnRadius = this.getSpawnRadius('player');
    const nationSpawnRadius = this.getSpawnRadius('nation');

    // 1. Frakcja gracza (ID = 1)
    const playerFaction = this.createFactionRecord({
      id: PLAYER_ID,
      type: 'player',
      name: playerNick,
      colorHex: pColor.hex,
      rgb: pColor.rgb,
      borderRgb: pColor.border,
      flagColors: pColor.flag || [pColor.hex, '#ffffff', pColor.hex],
      flag: playerFlag,
      gold: 500,
      soldierRatio: DEFAULT_SOLDIER_RATIO,
    });
    this.factions.set(PLAYER_ID, playerFaction);

    let nextFactionId = Math.max(1, this.onlinePlayerCount) + 1;
    const usedNames = new Set([playerNick]);

    // 2. 3. TYP AI — GARNIZONY MIAST (losowy podzbiór stałych punktów geograficznych)
    const capitals = this.mapData.capitals || [];
    let spawnedGarrisons = 0;
    for (let i = 0; i < capitals.length; i += 1) {
      const cap = capitals[i];
      const garrisonId = nextFactionId++;
      const gColor = GARRISON_FACTION_CONFIG.color;
      const homeRadius = Math.max(
        13,
        Math.min(22, Math.round(cap.spawnBlockedRadius || this.mapData.config?.spawnBlockedRadius || 14))
      );
      const gx = Math.round(cap.x);
      const gy = Math.round(cap.y);

      const garrisonFaction = this.createFactionRecord({
        id: garrisonId,
        type: 'garrison',
        name: `Garnizon: ${cap.name}`,
        colorHex: gColor.hex,
        rgb: gColor.rgb,
        borderRgb: gColor.border,
        flagColors: gColor.flag,
        gold: 0,
        soldierRatio: 0.92,
        homeX: gx,
        homeY: gy,
        homeRadius,
        historicalCap: {
          id: cap.id,
          landmarkId: cap.landmarkId,
          name: cap.name,
          country: cap.country,
          landmarkName: cap.landmark || cap.name,
          modelType: cap.modelType,
          x: cap.x,
          y: cap.y,
          tier: cap.tier || 3,
          cityBonus: cap.cityBonus || null,
          cityBonusLabel: cap.cityBonusLabel || formatCityBonusLabel(cap.cityBonus),
          resourceMultiplier: cap.resourceMultiplier || 1.5,
          isHistorical: true,
        },
      });
      garrisonFaction.nextThinkAt = 2.0 + this.rng() * 1.5;
      this.factions.set(garrisonId, garrisonFaction);

      const claimed = this.seedCircularTerritory(garrisonId, gx, gy, homeRadius);
      const minimumClaimed = cap.landmarkId ? 1 : 20;
      if (claimed < minimumClaimed) {
        this.clearFactionPixels(garrisonId);
        this.factions.delete(garrisonId);
        continue;
      }

      this.recomputeFactionStats(garrisonFaction);
      garrisonFaction.soldiers = Math.round(garrisonFaction.maxSoldiers * 0.8);
      garrisonFaction.workers = Math.round(garrisonFaction.maxWorkers * 0.5);
      garrisonFaction.troops = garrisonFaction.soldiers;
      this.updateFactionLabelAnchor(garrisonFaction, true);
      spawnedGarrisons += 1;
    }
    this.activeNationCapitalIds = new Set();

    // 3. Punkt startowy gracza (pełny, zwarty okrąg na zwykłym wolnym lądzie)
    const landingSpawns = landingPicks && onlinePlayers.length
      ? resolveOnlineLandings(this.mapData, onlinePlayers, landingPicks, this.rng)
      : null;
    let resolvedSpawn = landingSpawns?.[0] ?? spawnPoint;
    if (
      !resolvedSpawn ||
      !validateSpawnPoint(resolvedSpawn.x, resolvedSpawn.y, this.mapData).valid ||
      this.ownerGrid[Math.floor(resolvedSpawn.y) * this.width + Math.floor(resolvedSpawn.x)] !== 0
    ) {
      resolvedSpawn = this.findSafeRandomSpawn();
    }

    if (resolvedSpawn) {
      this.seedCircularTerritory(
        PLAYER_ID,
        Math.round(resolvedSpawn.x),
        Math.round(resolvedSpawn.y),
        playerSpawnRadius
      );
    }

    this.recomputeFactionStats(playerFaction);
    playerFaction.soldiers = HUMAN_START_SOLDIERS;
    playerFaction.openingReserveUntilTick = STARTING_RESERVE_TICKS;
    playerFaction.workers = Math.round(playerFaction.maxWorkers * 0.36);
    playerFaction.troops = playerFaction.soldiers;
    this.stats.peakTiles = playerFaction.tileCount;
    this.stats.peakControlPct = this.getFactionControlPercent(playerFaction);
    this.recomputeFactionStats(playerFaction);
    this.updateFactionLabelAnchor(playerFaction, true);

    for (let i = 1; i < onlinePlayers.length; i += 1) {
      const { username, nick: savedNick, flag, id: clientId } = onlinePlayers[i];
      const nick = username?.trim() || savedNick?.trim() || `Gracz-${clientId ?? i + 1}`;
      const id = i + 1;
      const color = pickAutoPlayerColor(nick);
      const spawn = landingSpawns?.[i] ?? this.findSafeRandomSpawn();
      if (!spawn) throw new Error('Nie znaleziono miejsca startowego dla wszystkich graczy.');
      const faction = this.createFactionRecord({
        id, type: 'player', name: nick, colorHex: color.hex,
        rgb: color.rgb, borderRgb: color.border, flagColors: color.flag, flag,
        gold: 500, soldierRatio: DEFAULT_SOLDIER_RATIO,
      });
      this.factions.set(id, faction);
      usedNames.add(nick);
      this.seedCircularTerritory(id, Math.round(spawn.x), Math.round(spawn.y), playerSpawnRadius);
      this.recomputeFactionStats(faction);
      faction.soldiers = HUMAN_START_SOLDIERS;
      faction.openingReserveUntilTick = STARTING_RESERVE_TICKS;
      faction.workers = Math.round(faction.maxWorkers * 0.36);
      faction.troops = faction.soldiers;
      this.recomputeFactionStats(faction);
      this.updateFactionLabelAnchor(faction, true);
    }

    // 4. RÓWNY START WSZYSTKICH NACJI AI (wyłącznie zwykły wolny ląd — zero darmowych stolic!)
    const nationResult = this.spawnExtraNations(
      clampedNations,
      nextFactionId,
      pColor.id,
      usedNames,
      0,
      nationSpawnRadius
    );
    nextFactionId = nationResult.nextFactionId;
    const totalNationsSpawned = nationResult.spawned;

    // 5. Spawn do 200 Zwykłych Botów na wolnym lądzie (zwarte okręgi w stonowanych barwach)
    const spawnedBots = this.spawnRegularBots(botCount, nextFactionId);

    // 6. Rzadkie startowe Porty u przybrzeżnych szarych Botów (3–4 na małych/reg., 6–8 na Świat Wielka)
    const startingBotPorts = this.spawnStartingBotPorts();

    try {
      const occupiedZones = [];
      for (const faction of this.factions.values()) {
        if (faction.tileCount <= 0) continue;
        if (faction.type === 'garrison') {
          occupiedZones.push({
            x: faction.homeX, y: faction.homeY, radius: faction.homeRadius + RESOURCE_GUARD_RADIUS + 0.35,
          });
        } else {
          const halfWidth = (faction.bboxMaxX - faction.bboxMinX) / 2;
          const halfHeight = (faction.bboxMaxY - faction.bboxMinY) / 2;
          occupiedZones.push({
            x: faction.bboxMinX + halfWidth,
            y: faction.bboxMinY + halfHeight,
            radius: gridDistance(halfWidth, halfHeight) + RESOURCE_GUARD_RADIUS,
          });
        }
      }
      this.resourceDeposits = generateResourceDeposits(this.mapData, {
        playerCount,
        nationCount: totalNationsSpawned,
        botCount: spawnedBots,
        totalLandPixels: this.totalLandPixels,
      }, this.rng, occupiedZones);
      this.spawnResourceGuards();
    } catch (error) {
      console.error('Nie udało się rozmieścić złóż.', error);
    }

    if (seasonsEnabled !== false) {
      try {
        this.startSeasonIndex = Math.floor(this.rng() * SEASONS.length);
        this.seasonsEnabled = true;
        for (const faction of this.factions.values()) {
          if (faction.tileCount > 0) this.recomputeFactionStats(faction);
        }
      } catch (error) {
        this.seasonsEnabled = false;
        console.error('Nie udało się ustawić pory roku.', error);
      }
    }

    // Zainicjalizuj kolejkę rotacyjną AI
    this.aiController.reset(this.onlinePlayerCount
      ? new Map([...this.factions].filter(([id]) => id > this.onlinePlayerCount))
      : this.factions);

    this.pushEvent(
      `Mecz rozpoczęty (${totalNationsSpawned} Nacji, ${spawnedGarrisons} Garnizonów, ${spawnedBots} Botów, ${startingBotPorts} Portów botów)! Ochrona: ${SPAWN_SHIELD_SECONDS}s.`,
      'info'
    );

    if (!playerFaction.tileCount || onlinePlayers.some((_player, index) => !this.factions.get(index + 1)?.tileCount)) {
      throw new Error('Na tej mapie brakuje wolnych miejsc startowych dla graczy.');
    }
    this.startPositionsReady = true;
    this.active = true;

    return {
      spawn: resolvedSpawn,
      nationCount: totalNationsSpawned,
      garrisonCount: spawnedGarrisons,
      botCount: spawnedBots,
      startingBotPorts,
    };
  }

  spawnResourceGuards() {
    let nextId = Math.max(PLAYER_ID, ...this.factions.keys()) + 1;
    for (const { type, x, y } of this.resourceDeposits) {
      const guard = this.createFactionRecord({
        id: nextId++,
        type: 'resource_guard',
        name: RESOURCE_GUARD_NAMES[type],
        colorHex: '#8492a0',
        rgb: [132, 146, 160],
        borderRgb: [73, 85, 96],
        homeX: x,
        homeY: y,
        homeRadius: RESOURCE_GUARD_RADIUS,
        soldierRatio: 1,
      });
      this.factions.set(guard.id, guard);
      if (!this.seedCircularTerritory(guard.id, x, y, RESOURCE_GUARD_RADIUS, 0)) {
        this.factions.delete(guard.id);
        continue;
      }
      guard.soldiers = RESOURCE_GUARD_SOLDIERS[type];
      guard.troops = guard.soldiers;
      this.recomputeFactionStats(guard);
      this.updateFactionLabelAnchor(guard, true);
    }
  }

  /**
   * Wyznacza promień okrągłego terytorium startowego dopasowany do map:
   * (6–8 px dla Gracza/Nacji, ~25% większy promień 6–8 px dla Zwykłych Botów, aby stawiały realny opór).
   */
  getSpawnRadius(type = 'player') {
    const minDim = Math.min(this.width || 720, this.height || 370);
    const base = Math.max(6, Math.min(8, Math.round(minDim * 0.012)));
    if (type === 'bot') {
      return Math.max(6, Math.min(8, base));
    }
    return base;
  }

  createFactionRecord(base) {
    return {
      id: base.id,
      type: base.type,
      isHuman: base.type === 'player',
      soldierGrowthBonus: 0,
      lastEconomySoldiers: 0,
      name: base.name,
      colorHex: base.colorHex,
      rgb: base.rgb,
      borderRgb: base.borderRgb,
      flagColors: base.flagColors || null,
      flag: normalizePlayerFlag(base.flag),
      tileCount: 0,
      peakTiles: 0,
      sumX: 0,
      sumY: 0,
      bboxMinX: Infinity,
      bboxMaxX: -Infinity,
      bboxMinY: Infinity,
      bboxMaxY: -Infinity,
      labelX: null,
      labelY: null,
      labelTilesAtUpdate: 0,
      labelUpdatedAt: -999,
      borderList: [],
      borderIndex: new Map(),
      soldiers: 0,
      workers: 0,
      troops: 0, // alias zsynchronizowany z soldiers dla kompatybilności
      maxPop: 2000,
      maxSoldiers: 1400,
      maxWorkers: 600,
      soldierRatio: base.soldierRatio ?? DEFAULT_SOLDIER_RATIO,
      growthPerSec: 0,
      soldierGrowthPerSec: 0,
      farmRegenBonus: 0,
      gold: base.gold ?? 0,
      goldPerSec: 0,
      cities: [],
      grandCities: [],
      forts: [],
      militaryBases: [],
      airbases: [],
      radars: [],
      silos: [],
      samSites: [],
      missileReadyTicks: {},
      nextMissileDecisionTick: 0,
      factories: [],
      farms: [],
      ports: [],
      constructed: { city: 0, fort: 0, farm: 0, factory: 0, port: 0 },
      capitalId: base.capitalId || null,
      capital: base.capital || null,
      homeLandmark: base.homeLandmark || null,
      homeX: base.homeX ?? null,
      homeY: base.homeY ?? null,
      homeRadius: base.homeRadius ?? null,
      historicalCap: base.historicalCap || null,
      enemiesStopped: base.enemiesStopped ?? 0,
      lastFiredAt: -999,
      lastDamageTextAt: -999,
      pendingBlockedDmg: 0,
      personality: base.personality || 'expansionist',
      triggerRatio:
        Number.isFinite(base.triggerRatio)
          ? Math.max(AI_TRIGGER_MIN, Math.min(AI_TRIGGER_MAX, base.triggerRatio))
          : AI_TRIGGER_MIN + this.rng() * (AI_TRIGGER_MAX - AI_TRIGGER_MIN),
      reserveRatio:
        Number.isFinite(base.reserveRatio)
          ? Math.max(AI_RESERVE_MIN, Math.min(AI_RESERVE_MAX, base.reserveRatio))
          : AI_RESERVE_MIN + this.rng() * (AI_RESERVE_MAX - AI_RESERVE_MIN),
      allyTargetId: null,
      allyTargetUntil: 0,
      lastHelpSentAt: -999,
      lastQuickChatAt: -999,
      lastQuickChatThanksAt: -999,
      techs: new Set(),
      activeAttackCount: 0,
      nextThinkAt: 2.0,
    };
  }

  /**
   * Rozmieszcza Nacje (do 80) na wolnym lądzie z prawdziwymi nazwami i flagami państw
   * dopasowanymi geograficznie do miejsca spawnu `(lat, lon)`.
   */
  spawnExtraNations(requestedCount, startFactionId, playerColorId, usedNames, colorOffset, radius) {
    const count = Math.max(0, Math.round(Number(requestedCount) || 0));
    if (count === 0) return { spawned: 0, nextFactionId: startFactionId };

    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const mapConfig = this.mapData.config;
    const usedCountryIds = new Set();

    // Adaptacyjny bezpieczny dystans — maleje łagodnie przy bardzo dużej liczbie Nacji (np. 60–80)
    const idealDist = Math.sqrt((this.totalLandPixels / Math.max(12, count + colorOffset + 4)) * 0.44);
    let minDist = Math.max(radius * 2 + 5, Math.min(44, Math.round(idealDist)));

    const placedCenters = [];
    for (const f of this.factions.values()) {
      if (f.tileCount > 0) {
        placedCenters.push({ x: f.sumX / f.tileCount, y: f.sumY / f.tileCount });
      }
    }

    let nextId = startFactionId;
    let spawned = 0;
    const maxAttempts = Math.max(900, count * 65);

    for (let attempt = 0; attempt < maxAttempts && spawned < count; attempt += 1) {
      if (attempt === Math.floor(maxAttempts * 0.55) && spawned < count) {
        minDist = Math.max(radius * 2 + 2, Math.round(minDist * 0.78));
      }
      const minDistSq = minDist * minDist;

      const gx = radius + 2 + Math.floor(this.rng() * Math.max(1, w - (radius * 2 + 4)));
      const gy = radius + 2 + Math.floor(this.rng() * Math.max(1, h - (radius * 2 + 4)));
      const idx = gy * w + gx;
      if (grid[idx] === TERRAIN.WATER || owner[idx] !== 0) continue;
      if (!validateSpawnPoint(gx, gy, this.mapData).valid) continue;

      let tooClose = false;
      for (let i = 0; i < placedCenters.length; i += 1) {
        const dx = gx - placedCenters[i].x;
        const dy = gy - placedCenters[i].y;
        if (dx * dx + dy * dy < minDistSq) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const colorIdx = colorOffset + spawned;
      const { lat, lon } = unprojectGridToLatLon(gx, gy, mapConfig);
      const countryChoice = pickRealCountryForLocation(
        lat,
        lon,
        mapConfig?.bounds,
        usedCountryIds,
        usedNames,
        colorIdx,
        playerColorId
      );
      if (!countryChoice) break;
      const nationId = nextId++;
      const nColor = countryChoice.color;
      const nName = countryChoice.name;

      const landmark = this.findCapitalLandmark(gx, gy);
      const landmarkAdded = Boolean(landmark && !landmark.isRegionalFallback);
      if (landmarkAdded) {
        this.usedLandmarkIds.add(landmark.id);
      }

      const personality =
        NATION_PERSONALITIES[Math.floor(this.rng() * NATION_PERSONALITIES.length)];
      const nationFaction = this.createFactionRecord({
        id: nationId,
        type: 'nation',
        name: nName,
        colorHex: nColor.hex,
        rgb: nColor.rgb,
        borderRgb: nColor.border,
        flagColors: countryChoice.flagColors || nColor.flag || [nColor.hex, '#f8fafc', nColor.hex],
        gold: Math.round(500 * this.difficultyConfig.statMultiplier),
        soldierRatio: DEFAULT_SOLDIER_RATIO,
        personality,
        capitalId: null,
        capital: null,
        homeLandmark: landmark
          ? {
              id: landmark.id,
              landmarkId: landmark.landmarkId,
              x: gx,
              y: gy,
              name: landmark.landmarkId ? landmark.name : `Stolica ${nName}`,
              landmarkName: landmark.landmark || landmark.name,
              modelType: landmark.modelType,
            }
          : null,
      });
      nationFaction.nextThinkAt = 2.0 + this.rng() * 2.6;
      this.factions.set(nationId, nationFaction);

      const claimed = this.seedCircularTerritory(nationId, gx, gy, radius);
      if (claimed < Math.max(24, Math.round(radius * radius * 0.9))) {
        this.clearFactionPixels(nationId);
        this.factions.delete(nationId);
        usedNames.delete(nName);
        usedCountryIds.delete(countryChoice.countryId);
        if (landmarkAdded && landmark) {
          this.usedLandmarkIds.delete(landmark.id);
        }
        continue;
      }

      this.recomputeFactionStats(nationFaction);
      nationFaction.soldiers = Math.round(nationFaction.maxSoldiers * 0.34);
      nationFaction.workers = Math.round(nationFaction.maxWorkers * 0.34);
      nationFaction.troops = nationFaction.soldiers;
      this.updateFactionLabelAnchor(nationFaction, true);
      placedCenters.push({ x: gx, y: gy });
      spawned += 1;
    }

    return { spawned, nextFactionId: nextId };
  }

  findCapitalLandmark(x, y) {
    try {
      if (this.mapData.config?.bounds) {
        return locateMapCapitals(this.mapData).find((city) => city.x === x && city.y === y);
      }
      return findNearestRegionalBuilding(x, y, this.usedLandmarkIds, this.mapData.config, this.mapData.grid);
    } catch (error) {
      console.error('Nie udało się wskazać zabytku stolicy.', error);
      return null;
    }
  }

  /**
   * Gęsto rozmieszcza do 400 Zwykłych Botów po całym wolnym lądzie (styl FrontWars):
   * większy promień startowy (~25%) + ciasny odstęp minimalny gwarantuje żywą mapę bez pustyń.
   */
  spawnRegularBots(requestedCount, startFactionId) {
    const count = Math.max(0, Math.min(MAX_BOT_COUNT, Math.round(Number(requestedCount) || 0)));
    if (count === 0) return 0;

    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const botRadius = this.getSpawnRadius('bot');

    const idealDist = Math.sqrt((this.totalLandPixels / Math.max(15, count)) * 0.21);
    let minDist = Math.max(botRadius + 3, Math.min(18, Math.round(idealDist)));

    const placedCenters = [];
    for (const f of this.factions.values()) {
      if (f.tileCount > 0) {
        placedCenters.push({ x: f.sumX / f.tileCount, y: f.sumY / f.tileCount });
      }
    }

    let nextId = startFactionId;
    let spawned = 0;
    const maxAttempts = Math.max(4000, count * 68);
    const relax1 = Math.floor(maxAttempts * 0.42);
    const relax2 = Math.floor(maxAttempts * 0.72);

    for (let attempt = 0; attempt < maxAttempts && spawned < count; attempt += 1) {
      if (attempt === relax1 && spawned < count) {
        minDist = Math.max(botRadius + 1, Math.round(minDist * 0.76));
      } else if (attempt === relax2 && spawned < count) {
        minDist = Math.max(Math.max(4, botRadius - 1), Math.round(minDist * 0.72));
      }
      const minDistSq = minDist * minDist;

      const gx = 3 + Math.floor(this.rng() * Math.max(1, w - 6));
      const gy = 3 + Math.floor(this.rng() * Math.max(1, h - 6));
      const idx = gy * w + gx;
      if (grid[idx] === TERRAIN.WATER || owner[idx] !== 0) continue;

      let tooClose = false;
      for (let i = 0; i < placedCenters.length; i += 1) {
        const dx = gx - placedCenters[i].x;
        const dy = gy - placedCenters[i].y;
        if (dx * dx + dy * dy < minDistSq) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const botId = nextId++;
      const bColor = pickBotMutedColor(spawned);
      const botFaction = this.createFactionRecord({
        id: botId,
        type: 'bot',
        name: generateBotTribalName(spawned),
        colorHex: bColor.hex,
        rgb: bColor.rgb,
        borderRgb: bColor.border,
        gold: 0,
        soldierRatio: 0.85,
      });
      botFaction.nextThinkAt = 1.2 + this.rng() * 2.6;
      this.factions.set(botId, botFaction);

      const claimed = this.seedCircularTerritory(botId, gx, gy, botRadius);
      if (claimed < 12) {
        this.clearFactionPixels(botId);
        this.factions.delete(botId);
        continue;
      }

      this.recomputeFactionStats(botFaction);
      botFaction.soldiers = BOT_START_SOLDIERS;
      botFaction.workers = Math.round(botFaction.maxWorkers * 0.36);
      botFaction.troops = botFaction.soldiers;
      this.updateFactionLabelAnchor(botFaction, true);
      placedCenters.push({ x: gx, y: gy });
      spawned += 1;
    }

    return spawned;
  }

  /**
   * Rozmieszcza rzadkie startowe Porty (3–4 na małych/reg. mapach, 6–8 na Świat Wielka)
   * u przybrzeżnych szarych Botów — ich podbicie od razu daje działający Port jeszcze przed badaniem.
   */
  spawnStartingBotPorts() {
    if (!this.mapData || !this.ownerGrid) return 0;
    const mapId = this.mapData.config?.id || 'world-small';
    const targetCount = mapId === 'world-large' ? 7 : 4;
    const minSpacing = Math.max(45, Math.round(Math.min(this.width, this.height) * 0.14));
    const minSpacingSq = minSpacing * minSpacing;

    const coastalBots = [];
    for (const faction of this.factions.values()) {
      if (faction.type !== 'bot' || faction.tileCount <= 0) continue;
      const spot = this.findCoastalPortSpotForFaction(faction);
      if (spot) {
        coastalBots.push({ faction, spot });
      }
    }

    // Deterministyczne przetasowanie kandydatów (Fisher-Yates na this.rng)
    for (let i = coastalBots.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = coastalBots[i];
      coastalBots[i] = coastalBots[j];
      coastalBots[j] = tmp;
    }

    const placed = [];
    for (let i = 0; i < coastalBots.length && placed.length < targetCount; i += 1) {
      const { faction, spot } = coastalBots[i];
      let tooClose = false;
      for (let p = 0; p < placed.length; p += 1) {
        const dx = spot.x - placed[p].x;
        const dy = spot.y - placed[p].y;
        if (dx * dx + dy * dy < minSpacingSq) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const portRec = {
        id: `port-${this.nextBuildingId++}`,
        type: 'port',
        name: `Port ${faction.name}`,
        x: spot.x,
        y: spot.y,
        isStartingBotPort: true,
      };
      faction.ports.push(portRec);
      this.naval.onPortBuilt(this, faction, portRec);
      placed.push(spot);
    }

    return placed.length;
  }

  clearFactionPixels(factionId) {
    const faction = this.factions.get(factionId);
    if (!faction || !this.ownerGrid) return;
    const owner = this.ownerGrid;
    for (let i = 0; i < owner.length; i += 1) {
      if (owner[i] === factionId) {
        owner[i] = 0;
      }
    }
    faction.tileCount = 0;
    faction.borderList.length = 0;
    faction.borderIndex.clear();
  }

  findSafeRandomSpawn() {
    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;

    for (let attempt = 0; attempt < 900; attempt += 1) {
      const gx = 8 + Math.floor(this.rng() * Math.max(1, w - 16));
      const gy = 8 + Math.floor(this.rng() * Math.max(1, h - 16));
      const idx = gy * w + gx;
      if (grid[idx] === TERRAIN.WATER || this.ownerGrid[idx] !== 0) continue;
      if (validateSpawnPoint(gx, gy, this.mapData).valid) {
        return { x: gx, y: gy };
      }
    }

    for (let y = 4; y < h - 4; y += 3) {
      for (let x = 4; x < w - 4; x += 3) {
        const idx = y * w + x;
        if (grid[idx] !== TERRAIN.WATER && this.ownerGrid[idx] === 0) {
          return { x, y };
        }
      }
    }
    return { x: Math.floor(w * 0.5), y: Math.floor(h * 0.5) };
  }

  /**
   * Zasiewa pełne, zwarte, zaokrąglone kółko terytorium startowego na spójnym lądzie (bez dziur w środku).
   */
  seedCircularTerritory(factionId, startX, startY, radius = 8, margin = 0.35) {
    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;

    const sx = Math.max(0, Math.min(w - 1, Math.round(startX)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(startY)));
    const startIdx = sy * w + sx;
    if (grid[startIdx] === TERRAIN.WATER || owner[startIdx] !== 0) return 0;

    const r = Math.max(3, Math.round(radius));
    const rSq = (r + margin) ** 2;

    const visited = new Set([startIdx]);
    const queue = [startIdx];
    let head = 0;
    let claimed = 0;

    // 4-kierunkowy BFS ograniczony ściśle do koła o promieniu r -> spójna, gładka wyspa bez dziur i bez przeskakiwania wody
    while (head < queue.length) {
      const idx = queue[head++];
      if (owner[idx] !== 0 || grid[idx] === TERRAIN.WATER) continue;

      this.claimPixel(idx, factionId, false);
      claimed += 1;

      const x = idx % w;
      const y = (idx - x) / w;
      for (let d = 0; d < 4; d += 1) {
        const nx = x + CARDINAL_DX[d];
        const ny = y + CARDINAL_DY[d];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const dx = nx - sx;
        const dy = ny - sy;
        if (dx * dx + dy * dy > rSq) continue;
        const nIdx = ny * w + nx;
        if (visited.has(nIdx) || owner[nIdx] !== 0 || grid[nIdx] === TERRAIN.WATER) continue;
        visited.add(nIdx);
        queue.push(nIdx);
      }
    }

    // Domknij ewentualne 1-pikselowe wgłębienia otoczone z 3–4 stron własnym terytorium
    const minX = Math.max(1, sx - r - 1);
    const maxX = Math.min(w - 2, sx + r + 1);
    const minY = Math.max(1, sy - r - 1);
    const maxY = Math.min(h - 2, sy + r + 1);
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const idx = y * w + x;
        if (owner[idx] !== 0 || grid[idx] === TERRAIN.WATER) continue;
        let ownCount = 0;
        if (owner[idx - 1] === factionId) ownCount += 1;
        if (owner[idx + 1] === factionId) ownCount += 1;
        if (owner[idx - w] === factionId) ownCount += 1;
        if (owner[idx + w] === factionId) ownCount += 1;
        if (ownCount >= 3) {
          this.claimPixel(idx, factionId, false);
          claimed += 1;
        }
      }
    }

    return claimed;
  }

  seedOrganicTerritory(factionId, startX, startY, radius = 8) {
    return this.seedCircularTerritory(factionId, startX, startY, radius);
  }

  /**
   * O(1) utrzymanie listy pikseli granicznych `borderList` + `borderIndex` dla danej komórki.
   */
  refreshBorderStatusAt(idx) {
    const ownerId = this.ownerGrid[idx];
    if (ownerId <= 0) return;
    const faction = this.factions.get(ownerId);
    if (!faction) return;

    const w = this.width;
    const h = this.height;
    const x = idx % w;
    const y = (idx - x) / w;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;

    let isBorder = false;
    for (let d = 0; d < 4; d += 1) {
      const nx = x + CARDINAL_DX[d];
      const ny = y + CARDINAL_DY[d];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nIdx = ny * w + nx;
      if (grid[nIdx] !== TERRAIN.WATER && owner[nIdx] !== ownerId) {
        isBorder = true;
        break;
      }
    }

    const existingPos = faction.borderIndex.get(idx);
    if (isBorder && existingPos === undefined) {
      faction.borderIndex.set(idx, faction.borderList.length);
      faction.borderList.push(idx);
    } else if (!isBorder && existingPos !== undefined) {
      const lastIdx = faction.borderList[faction.borderList.length - 1];
      faction.borderList[existingPos] = lastIdx;
      faction.borderIndex.set(lastIdx, existingPos);
      faction.borderList.pop();
      faction.borderIndex.delete(idx);
    }
  }

  removeBorderEntry(faction, idx) {
    const pos = faction.borderIndex.get(idx);
    if (pos === undefined) return;
    const lastIdx = faction.borderList[faction.borderList.length - 1];
    faction.borderList[pos] = lastIdx;
    faction.borderIndex.set(lastIdx, pos);
    faction.borderList.pop();
    faction.borderIndex.delete(idx);
  }

  /**
   * Przypisuje pojedynczy piksel do frakcji, aktualizując statystyki, granice O(1) oraz dirtyPixels.
   */
  claimPixel(idx, newOwnerId, trackDirty = true) {
    const prevOwnerId = this.ownerGrid[idx];
    if (newOwnerId > 0 && this.mapData.grid[idx] === TERRAIN.WATER) return prevOwnerId;
    if (prevOwnerId === newOwnerId) return prevOwnerId;
    if (this.mines.size > 0) this.mines.delete(idx);

    const x = idx % this.width;
    const y = (idx - x) / this.width;

    const prevFaction = prevOwnerId > 0 ? this.factions.get(prevOwnerId) : null;
    if (prevFaction) {
      prevFaction.tileCount = Math.max(0, prevFaction.tileCount - 1);
      prevFaction.sumX -= x;
      prevFaction.sumY -= y;
      this.removeBorderEntry(prevFaction, idx);
      if (trackDirty && prevFaction.tileCount > 0) {
        this.enclaveCheckQueue.add(prevOwnerId);
      }
    }

    this.ownerGrid[idx] = newOwnerId;
    if (this.active && this.resourceDeposits.length) {
      const deposit = this.getResourceDepositAt(x, y);
      if (deposit) {
        const owner = this.factions.get(newOwnerId);
        deposit.integrationUntilTick = owner && owner.type !== 'resource_guard'
          ? this.simTickCount + RESOURCE_INTEGRATION_SEC[deposit.type] * SIM_TICK_RATE : 0;
      }
    }

    if (newOwnerId > 0) {
      const nextFaction = this.factions.get(newOwnerId);
      if (nextFaction) {
        nextFaction.tileCount += 1;
        if (nextFaction.tileCount > nextFaction.peakTiles) {
          nextFaction.peakTiles = nextFaction.tileCount;
        }
        nextFaction.sumX += x;
        nextFaction.sumY += y;
        if (x < nextFaction.bboxMinX) nextFaction.bboxMinX = x;
        if (x > nextFaction.bboxMaxX) nextFaction.bboxMaxX = x;
        if (y < nextFaction.bboxMinY) nextFaction.bboxMinY = y;
        if (y > nextFaction.bboxMaxY) nextFaction.bboxMaxY = y;
        if (prevFaction?.type === 'resource_guard' && prevFaction.homeX === x && prevFaction.homeY === y) {
          this.rewardResourceCapture(nextFaction, x, y);
        }
        if (nextFaction.ports.length > 0 && nextFaction.cities.some((city) => city.x === x && city.y === y)) {
          try {
            for (const port of nextFaction.ports) this.railways.connectPort(this, nextFaction, port);
          } catch (error) {
            console.error('Nie udało się podłączyć Portu po przejęciu Miasta.', error);
          }
        }
      }
    }

    // Odśwież status graniczny dla zmienionego piksela oraz 4 sąsiadów
    this.refreshBorderStatusAt(idx);
    const w = this.width;
    const h = this.height;
    for (let d = 0; d < 4; d += 1) {
      const nx = x + CARDINAL_DX[d];
      const ny = y + CARDINAL_DY[d];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
        const nIdx = ny * w + nx;
        if (trackDirty && prevFaction?.tileCount > 0 && this.ownerGrid[nIdx] === prevOwnerId) {
          let seeds = this.enclaveSeeds.get(prevOwnerId);
          if (!seeds) this.enclaveSeeds.set(prevOwnerId, (seeds = new Set()));
          seeds.add(nIdx);
          if (seeds.size > MAX_ENCLAVE_SEEDS) seeds.delete(seeds.values().next().value);
        }
        this.refreshBorderStatusAt(nIdx);
        if (trackDirty) this.dirtyPixels.push(nIdx);
      }
    }
    if (trackDirty) {
      this.dirtyPixels.push(idx);
    }

    return prevOwnerId;
  }

  getPlayerFaction() {
    return this.factions.get(PLAYER_ID) || null;
  }

  getFactionAt(gridX, gridY) {
    if (!this.ownerGrid) return null;
    const gx = Math.floor(gridX);
    const gy = Math.floor(gridY);
    if (gx < 0 || gx >= this.width || gy < 0 || gy >= this.height) return null;
    const ownerId = this.ownerGrid[gy * this.width + gx];
    if (ownerId <= 0) return null;
    return this.factions.get(ownerId) || null;
  }

  /**
   * Wyznacza kotwicę etykiety państwa ściśle WEWNĄTRZ największego spójnego obszaru lądu
   * danej frakcji (transformacja odległości — pole of inaccessibility). Napis NIGDY nie pływa po oceanie.
   */
  computeFactionLabelAnchor(faction) {
    if (!faction || faction.tileCount <= 0 || !this.ownerGrid) return null;
    const w = this.width;
    const h = this.height;
    const owner = this.ownerGrid;

    if (
      faction.type === 'garrison' &&
      faction.homeX != null &&
      faction.homeY != null
    ) {
      const hx = Math.max(0, Math.min(w - 1, Math.round(faction.homeX)));
      const hy = Math.max(0, Math.min(h - 1, Math.round(faction.homeY)));
      if (owner[hy * w + hx] === faction.id) {
        return { x: hx, y: hy };
      }
    }

    const hasValidBbox =
      Number.isFinite(faction.bboxMinX) &&
      Number.isFinite(faction.bboxMaxX) &&
      faction.bboxMinX <= faction.bboxMaxX &&
      faction.bboxMinY <= faction.bboxMaxY;

    const minX = hasValidBbox ? Math.max(0, Math.floor(faction.bboxMinX)) : 0;
    const maxX = hasValidBbox ? Math.min(w - 1, Math.ceil(faction.bboxMaxX)) : w - 1;
    const minY = hasValidBbox ? Math.max(0, Math.floor(faction.bboxMinY)) : 0;
    const maxY = hasValidBbox ? Math.min(h - 1, Math.ceil(faction.bboxMaxY)) : h - 1;

    const bw = Math.max(1, maxX - minX + 1);
    const bh = Math.max(1, maxY - minY + 1);

    const runPass = (step) => {
      const gw = Math.ceil(bw / step);
      const gh = Math.ceil(bh / step);
      const total = gw * gh;
      const owned = new Uint8Array(total);

      let ownedCount = 0;
      for (let gy = 0; gy < gh; gy += 1) {
        const ry = Math.min(maxY, minY + gy * step);
        const rowOff = ry * w;
        const gRow = gy * gw;
        for (let gx = 0; gx < gw; gx += 1) {
          const rx = Math.min(maxX, minX + gx * step);
          if (owner[rowOff + rx] === faction.id) {
            owned[gRow + gx] = 1;
            ownedCount += 1;
          }
        }
      }
      if (ownedCount === 0) return null;

      // 1. Znajdź największą 4-spójną składową terytorium
      const compId = new Int32Array(total);
      const queue = new Int32Array(ownedCount);
      let nextComp = 1;
      let bestComp = 0;
      let bestSize = 0;
      let bestMeanGx = 0;
      let bestMeanGy = 0;

      for (let i = 0; i < total; i += 1) {
        if (!owned[i] || compId[i] !== 0) continue;
        const cid = nextComp++;
        let head = 0;
        let tail = 0;
        compId[i] = cid;
        queue[tail++] = i;
        let sumGx = 0;
        let sumGy = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % gw;
          const cy = (cur - cx) / gw;
          sumGx += cx;
          sumGy += cy;

          if (cx > 0) {
            const ni = cur - 1;
            if (owned[ni] && compId[ni] === 0) {
              compId[ni] = cid;
              queue[tail++] = ni;
            }
          }
          if (cx + 1 < gw) {
            const ni = cur + 1;
            if (owned[ni] && compId[ni] === 0) {
              compId[ni] = cid;
              queue[tail++] = ni;
            }
          }
          if (cy > 0) {
            const ni = cur - gw;
            if (owned[ni] && compId[ni] === 0) {
              compId[ni] = cid;
              queue[tail++] = ni;
            }
          }
          if (cy + 1 < gh) {
            const ni = cur + gw;
            if (owned[ni] && compId[ni] === 0) {
              compId[ni] = cid;
              queue[tail++] = ni;
            }
          }
        }

        if (tail > bestSize) {
          bestSize = tail;
          bestComp = cid;
          bestMeanGx = sumGx / tail;
          bestMeanGy = sumGy / tail;
        }
      }

      if (bestComp === 0) return null;

      // 2. Dwupzebiegowa transformacja odległości od krawędzi wewnątrz największej składowej
      const dist = new Uint16Array(total);
      for (let gy = 0; gy < gh; gy += 1) {
        const gRow = gy * gw;
        for (let gx = 0; gx < gw; gx += 1) {
          const i = gRow + gx;
          if (compId[i] !== bestComp) continue;
          const top = gy > 0 && compId[i - gw] === bestComp ? dist[i - gw] : 0;
          const left = gx > 0 && compId[i - 1] === bestComp ? dist[i - 1] : 0;
          dist[i] = 1 + (top < left ? top : left);
        }
      }

      let bestDist = 0;
      let bestScore = Infinity;
      let bestGx = 0;
      let bestGy = 0;

      for (let gy = gh - 1; gy >= 0; gy -= 1) {
        const gRow = gy * gw;
        for (let gx = gw - 1; gx >= 0; gx -= 1) {
          const i = gRow + gx;
          if (compId[i] !== bestComp) continue;
          const bottom = gy + 1 < gh && compId[i + gw] === bestComp ? dist[i + gw] : 0;
          const right = gx + 1 < gw && compId[i + 1] === bestComp ? dist[i + 1] : 0;
          const backDist = 1 + (bottom < right ? bottom : right);
          if (backDist < dist[i]) dist[i] = backDist;

          const d = dist[i];
          const dx = gx - bestMeanGx;
          const dy = gy - bestMeanGy;
          const centerDistSq = dx * dx + dy * dy;
          if (d > bestDist || (d === bestDist && centerDistSq < bestScore)) {
            bestDist = d;
            bestScore = centerDistSq;
            bestGx = gx;
            bestGy = gy;
          }
        }
      }

      const rx = Math.min(maxX, minX + bestGx * step);
      const ry = Math.min(maxY, minY + bestGy * step);
      return { x: rx, y: ry };
    };

    let step = 1;
    while (Math.ceil(bw / step) * Math.ceil(bh / step) > 6400) {
      step += 1;
    }

    let anchor = runPass(step);
    if (!anchor && step > 1) {
      anchor = runPass(1);
    }
    if (!anchor && faction.borderList.length > 0) {
      const bIdx = faction.borderList[0];
      const bx = bIdx % w;
      const by = (bIdx - bx) / w;
      if (owner[bIdx] === faction.id) {
        anchor = { x: bx, y: by };
      }
    }
    return anchor;
  }

  /**
   * Aktualizuje kotwicę etykiety z histerezą (co kilka sekund lub przy istotnej zmianie rozmiaru),
   * a natychmiast gdy aktualny piksel kotwicy został utracony.
   */
  updateFactionLabelAnchor(faction, force = false, anchor = faction) {
    if (!faction || faction.tileCount <= 0 || !this.ownerGrid) return null;
    const w = this.width;
    const h = this.height;
    const owner = this.ownerGrid;

    let hasValidAnchor = false;
    if (anchor.labelX != null && anchor.labelY != null) {
      const lx = Math.max(0, Math.min(w - 1, Math.round(anchor.labelX)));
      const ly = Math.max(0, Math.min(h - 1, Math.round(anchor.labelY)));
      hasValidAnchor = owner[ly * w + lx] === faction.id;
    }

    if (!force && hasValidAnchor) {
      const age = this.elapsedSeconds - (anchor.labelUpdatedAt ?? -999);
      if (age < 2.4) {
        return { x: anchor.labelX, y: anchor.labelY };
      }
      const prevTiles = Math.max(1, anchor.labelTilesAtUpdate || 1);
      const tileDeltaRatio = Math.abs(faction.tileCount - prevTiles) / prevTiles;
      if (tileDeltaRatio < 0.14 && age < 6.0) {
        return { x: anchor.labelX, y: anchor.labelY };
      }
    }

    const next = this.computeFactionLabelAnchor(faction);
    if (!next) {
      return hasValidAnchor ? { x: anchor.labelX, y: anchor.labelY } : null;
    }

    if (!hasValidAnchor || force) {
      anchor.labelX = next.x;
      anchor.labelY = next.y;
    } else {
      const dx = next.x - anchor.labelX;
      const dy = next.y - anchor.labelY;
      const distSq = dx * dx + dy * dy;
      if (distSq >= 9) {
        // Płynne przesunięcie wyłącznie jeśli punkt pośredni również należy do tej samej frakcji
        const blendX = Math.round(anchor.labelX + dx * 0.55);
        const blendY = Math.round(anchor.labelY + dy * 0.55);
        if (
          blendX >= 0 &&
          blendX < w &&
          blendY >= 0 &&
          blendY < h &&
          owner[blendY * w + blendX] === faction.id
        ) {
          anchor.labelX = blendX;
          anchor.labelY = blendY;
        } else {
          anchor.labelX = next.x;
          anchor.labelY = next.y;
        }
      }
    }

    anchor.labelTilesAtUpdate = faction.tileCount;
    anchor.labelUpdatedAt = this.elapsedSeconds;
    return { x: anchor.labelX, y: anchor.labelY };
  }

  getFactionLabelPosition(faction) {
    return faction?.type === 'resource_guard' ? null : this.getFactionCentroid(faction);
  }

  getFactionCentroid(faction) {
    if (!faction || faction.tileCount <= 0) return null;
    let anchor = this.displayAnchors.get(faction);
    if (!anchor) {
      const { labelX, labelY, labelTilesAtUpdate, labelUpdatedAt } = faction;
      anchor = { labelX, labelY, labelTilesAtUpdate, labelUpdatedAt };
      this.displayAnchors.set(faction, anchor);
    }
    return this.updateFactionLabelAnchor(faction, false, anchor) ?? this.getAveragePosition(faction);
  }

  getStrategicCentroid(faction) {
    if (!faction || faction.tileCount <= 0) return null;
    return this.updateFactionLabelAnchor(faction) ?? this.getAveragePosition(faction);
  }

  getAveragePosition(faction) {
    return { x: faction.sumX / faction.tileCount, y: faction.sumY / faction.tileCount };
  }

  /**
   * Sprawdza, czy dany zbiór pikseli (enklawa) zawiera jakikolwiek budynek danej frakcji.
   */
  factionHasBuildingInPixels(faction, pixelSet) {
    const w = this.width;
    const checkPos = (bx, by) => {
      const gx = Math.round(bx);
      const gy = Math.round(by);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (pixelSet.has((gy + dy) * w + (gx + dx))) return true;
        }
      }
      return false;
    };

    if (faction.capital && checkPos(faction.capital.x, faction.capital.y)) return true;
    if (faction.historicalCap && checkPos(faction.historicalCap.x, faction.historicalCap.y)) {
      return true;
    }
    const lists = [
      faction.cities,
      faction.grandCities,
      faction.forts,
      faction.militaryBases,
      faction.airbases,
      faction.radars,
      faction.factories,
      faction.silos,
      faction.samSites,
      faction.farms,
      faction.ports,
    ];
    for (let l = 0; l < lists.length; l += 1) {
      const arr = lists[l];
      if (!arr || arr.length === 0) continue;
      for (let i = 0; i < arr.length; i += 1) {
        if (checkPos(arr[i].x, arr[i].y)) return true;
      }
    }
    return false;
  }

  /**
   * Domykanie małych kieszeni (< 15 px bez budynków):
   * jeśli po walce zostanie odcięta, otoczona przez jednego zdobywcę enklawa wroga,
   * przechodzi automatycznie w ręce otaczającej frakcji.
   */
  sweepTinyEnclaves(maxFactionsPerSweep = 8) {
    if (!this.ownerGrid || !this.mapData || this.enclaveCheckQueue.size === 0) return 0;
    const w = this.width;
    const h = this.height;
    const owner = this.ownerGrid;
    const grid = this.mapData.grid;

    let processed = 0;
    let totalClosed = 0;
    const batch = [];
    for (const fid of this.enclaveCheckQueue) {
      batch.push(fid);
      this.enclaveCheckQueue.delete(fid);
      processed += 1;
      if (processed >= maxFactionsPerSweep) break;
    }

    for (let b = 0; b < batch.length; b += 1) {
      const victimId = batch[b];
      const victim = this.factions.get(victimId);
      const seeds = this.enclaveSeeds.get(victimId);
      this.enclaveSeeds.delete(victimId);
      if (!victim || victim.tileCount <= 0) continue;
      const hints = seeds ? [...seeds].reverse() : [];
      const borderSnapshot = hints.concat(victim.borderList.slice(0, 600));
      const visited = new Set();
      let popBudget = 600;

      let i = 0;
      for (; i < borderSnapshot.length && popBudget > 0; i += 1) {
        const startIdx = borderSnapshot[i];
        if (owner[startIdx] !== victimId || visited.has(startIdx)) continue;

        const queue = [startIdx];
        const discovered = new Set(queue);
        let head = 0;
        let tooLarge = false;
        let validSurround = true;
        let surrounderId = -1;

        while (head < queue.length) {
          const cur = queue[head++];
          popBudget -= 1;
          const cx = cur % w;
          const cy = (cur - cx) / w;

          for (let d = 0; d < 4; d += 1) {
            const nx = cx + CARDINAL_DX[d];
            const ny = cy + CARDINAL_DY[d];
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
              validSurround = false;
              continue;
            }
            const nIdx = ny * w + nx;
            if (grid[nIdx] === TERRAIN.WATER) {
              validSurround = false;
              continue;
            }
            const nOwner = owner[nIdx];
            if (nOwner === victimId) {
              if (discovered.has(nIdx)) continue;
              if (visited.has(nIdx)) {
                tooLarge = true;
              } else {
                discovered.add(nIdx);
                queue.push(nIdx);
                if (queue.length > MAX_ENCLAVE_SIZE) {
                  tooLarge = true;
                }
              }
            } else if (nOwner <= 0) {
              validSurround = false;
            } else if (surrounderId === -1) {
              surrounderId = nOwner;
            } else if (surrounderId !== nOwner) {
              validSurround = false;
            }
          }

          if (tooLarge || popBudget <= 0) break;
        }

        for (const idx of discovered) visited.add(idx);
        if (head === queue.length && !tooLarge && validSurround && surrounderId > 0 && queue.length > 0 && queue.length <= MAX_ENCLAVE_SIZE) {
          if (this.diplomacy.isAllied(surrounderId, victimId, this.elapsedSeconds)) continue;
          const conqueror = this.factions.get(surrounderId);
          if (!conqueror || conqueror.tileCount <= 0 || conqueror.type === 'resource_guard') continue;
          const compSet = new Set(queue);
          if (this.factionHasBuildingInPixels(victim, compSet) || queue.some((idx) => this.mines.has(idx))) continue;

          let lastX = 0;
          let lastY = 0;
          for (let k = 0; k < queue.length; k += 1) {
            const pIdx = queue[k];
            if (owner[pIdx] !== victimId) continue;
            lastX = pIdx % w;
            lastY = (pIdx - lastX) / w;
            this.claimPixel(pIdx, surrounderId, true);
            totalClosed += 1;
          }

          this.resolveTerritoryLoss(victim, conqueror, lastX, lastY);
          if (victim.tileCount === 0) break;
        }
      }
      if (popBudget <= 0 && i < hints.length && victim.tileCount > 0) {
        this.enclaveCheckQueue.add(victimId);
        let pending = this.enclaveSeeds.get(victimId);
        if (!pending) this.enclaveSeeds.set(victimId, (pending = new Set()));
        for (let j = hints.length - 1; j >= i - 1 && pending.size < MAX_ENCLAVE_SEEDS; j -= 1) {
          if (owner[hints[j]] === victimId) pending.add(hints[j]);
        }
      }
    }

    return totalClosed;
  }

  getFactionControlPercent(faction) {
    if (!faction || faction.tileCount <= 0) return 0;
    return this.totalLandPixels > 0 ? (faction.tileCount / this.totalLandPixels) * 100 : 0;
  }

  getLeaderFaction(rankedOnly = false) {
    let best = null;
    let bestTiles = 0;
    for (const faction of this.factions.values()) {
      if (faction.type === 'resource_guard' || (rankedOnly && faction.type === 'garrison')) continue;
      if (faction.tileCount > bestTiles) {
        bestTiles = faction.tileCount;
        best = faction;
      }
    }
    return best;
  }

  getLeaderFactionId(rankedOnly = false) {
    const leader = this.getLeaderFaction(rankedOnly);
    return leader ? leader.id : null;
  }

  /**
   * Zwraca posortowaną tabelę liderów (Top N + pozycję Gracza jeśli jest poza Top N).
   */
  getLeaderboard(limit = 5) {
    const leaders = [];
    const player = this.getPlayerFaction();
    let seenPlayer = false;
    let playerRank = player?.tileCount > 0 ? 1 : -1;
    let totalAlive = 0;
    for (const faction of this.factions.values()) {
      if (faction.tileCount <= 0 || faction.type === 'garrison' || faction.type === 'resource_guard') continue;
      totalAlive += 1;
      if (faction === player) {
        seenPlayer = true;
      } else if (playerRank > 0 && (faction.tileCount > player.tileCount ||
          (!seenPlayer && faction.tileCount === player.tileCount))) {
        playerRank += 1;
      }

      let position = leaders.length;
      while (position > 0 && leaders[position - 1].tileCount < faction.tileCount) position -= 1;
      if (position >= limit) continue;
      leaders.splice(position, 0, faction);
      if (leaders.length > limit) leaders.pop();
    }

    const makeRow = (f, rank) => ({
      rank,
      id: f.id,
      name: f.name,
      type: f.type,
      colorHex: f.colorHex,
      flagColors: f.flagColors,
      flag: f.flag,
      controlPct: this.getFactionControlPercent(f),
      gold: Math.floor(f.gold),
      soldiers: Math.floor(f.soldiers),
      isPlayer: f.id === PLAYER_ID,
      isAllied:
        f.id !== PLAYER_ID &&
        (f.type === 'nation' || f.type === 'player') &&
        this.diplomacy.isAllied(PLAYER_ID, f.id, this.elapsedSeconds),
      isTraitor: this.diplomacy.isTraitor(f.id, this.elapsedSeconds),
    });

    const top = leaders.map((faction, index) => makeRow(faction, index + 1));
    const playerRow = playerRank > 0 ? top[playerRank - 1] ?? makeRow(player, playerRank) : null;
    return { top, playerRow, playerRank, totalAlive };
  }

  getBuildingCostForFaction(faction, type) {
    if (type === 'silo') return SILO_COST;
    if (type === 'sam') return Math.min(SAM_COST_CAP, SAM_COST * (1 + (faction?.samSites.length ?? 0)));
    if (Object.hasOwn(LINEAR_BUILDING_COSTS, type)) {
      const [base, max, limit] = LINEAR_BUILDING_COSTS[type];
      const owned = this.getBuildingCountForFaction(faction, type);
      return Math.round(base + (max - base) * Math.min(1, owned / (limit - 1)));
    }
    if (!faction) return BUILDING_BASE_COSTS[type] || 950;
    const mods = getTechModifiers(faction.techs);
    const owned = this.getBuildingCountForFaction(faction, type);
    const constructed = faction.constructed?.[type] ?? 0;
    return computeBuildingCost(type, Math.min(owned, constructed), mods.buildingCostMult);
  }

  getBuildingLimitForFaction(faction, type) {
    if (type === 'mine') return faction?.type === 'player' ? MAX_MINES_PER_FACTION : 0;
    if (type === 'radar') return RADAR_LIMIT;
    if (type === 'airbase') return AIRBASE_LIMIT;
    if (type === 'militaryBase') return MILITARY_BASE_LIMIT;
    if (!faction) return 1;
    return computeBuildingLimit(type, faction.tileCount);
  }

  getBuildingCountForFaction(faction, type) {
    if (!faction) return 0;
    if (type === 'silo') return faction.silos.length;
    if (type === 'sam') return faction.samSites.length;
    if (type === 'radar') return faction.radars.length;
    if (type === 'airbase') return faction.airbases.length;
    if (type === 'militaryBase') return faction.militaryBases.length;
    if (type === 'mine') {
      let count = 0;
      for (const ownerId of this.mines.values()) {
        if (ownerId === faction.id) count += 1;
      }
      return count;
    }
    if (type === 'farm') return faction.farms.length;
    if (type === 'city') return faction.cities.length;
    if (type === 'fort') return faction.forts.length;
    if (type === 'port') return (faction.ports || []).length;
    return faction.factories.length;
  }

  getNextBuildingCost(type) {
    return this.getBuildingCostForFaction(this.getPlayerFaction(), type);
  }

  getNextCityCost() {
    return this.getNextBuildingCost('city');
  }

  getFortRadiusForFaction(faction) {
    const mods = getTechModifiers(faction?.techs);
    return Math.round(FORT_BASE_RADIUS * mods.fortRangeMult);
  }

  canFactionFoundCapital(faction) {
    if (!faction || faction.capital) return false;
    return (
      faction.techs.has(BUILDING_TECH.capital) &&
      faction.tileCount >= this.capitalReqTiles &&
      faction.gold >= CAPITAL_REQ_GOLD &&
      faction.cities.length >= CAPITAL_REQ_MIN_CITIES
    );
  }

  getCapitalProgress() {
    const player = this.getPlayerFaction();
    const tiles = player ? player.tileCount : 0;
    const gold = player ? Math.floor(player.gold) : 0;
    const cities = player ? player.cities.length : 0;
    const founded = Boolean(player && player.capital);
    const reqTiles = this.capitalReqTiles;
    const canFound = this.canFactionFoundCapital(player);

    return {
      founded,
      canFound,
      tiles,
      reqTiles,
      gold,
      reqGold: CAPITAL_REQ_GOLD,
      cities,
      reqCities: CAPITAL_REQ_MIN_CITIES,
      capital: player ? player.capital : null,
    };
  }

  setSendPercent(pct) {
    const clamped = Math.max(0.1, Math.min(1.0, Number(pct) || DEFAULT_ATTACK_PERCENT));
    this.sendPercent = clamped;
    return clamped;
  }

  setPlayerSoldierRatio(ratio) {
    const player = this.getPlayerFaction();
    if (!player) return DEFAULT_SOLDIER_RATIO;
    const clamped = Math.max(0.2, Math.min(0.9, Number(ratio) || DEFAULT_SOLDIER_RATIO));
    player.soldierRatio = clamped;
    this.recomputeFactionStats(player);
    return clamped;
  }

  togglePause() {
    this.paused = !this.paused;
    return this.paused;
  }

  setPaused(value) {
    this.paused = Boolean(value);
  }

  pushEvent(text, tone = 'info', recipients = null) {
    this.events.unshift({
      id: this.nextEventId++,
      timeSec: Math.floor(this.elapsedSeconds),
      createdAtSimSec: this.elapsedSeconds,
      text,
      tone,
      recipients,
    });
    if (this.events.length > 4) {
      this.events.length = 4;
    }
  }

  pushFloatingText(x, y, text, color = '#ffe07d', bubble = false, recipientId = null) {
    this.floatingTexts.push({
      id: this.nextFloatingId++,
      x,
      y,
      text,
      color,
      bubble,
      recipientId,
      age: 0,
      duration: recipientId === null ? 2 : 3.2,
    });
    if (this.floatingTexts.length > 12) {
      this.floatingTexts.shift();
    }
  }

  /**
   * Zbiera łączne subtelne premie % (+2.5% do +5% za miasto) ze wszystkich podbitych historycznych Dużych Miast.
   */
  getFactionCityBonuses(faction, includeCities = true) {
    if (!includeCities && !faction?.grandCities?.length) return EMPTY_CITY_BONUSES;
    const totals = { ...EMPTY_CITY_BONUSES, cities: includeCities ? [] : null };
    if (!faction || !Array.isArray(faction.grandCities)) return totals;
    for (let i = 0; i < faction.grandCities.length; i += 1) {
      const gc = faction.grandCities[i];
      if (this.getIntegrationSeconds(gc)) continue;
      const b = gc.cityBonus;
      if (b) {
        if (b.popPct) totals.popPct += b.popPct;
        if (b.attackPct) totals.attackPct += b.attackPct;
        if (b.defensePct) totals.defensePct += b.defensePct;
        if (b.goldPct) totals.goldPct += b.goldPct;
        if (b.regenPct) totals.regenPct += b.regenPct;
        if (b.tradePct) totals.tradePct += b.tradePct;
      }
      totals.cities?.push({
        id: gc.id,
        name: gc.name,
        label: gc.cityBonusLabel || formatCityBonusLabel(gc.cityBonus),
      });
    }
    return totals;
  }

  getUpgradedGrandCityLimit(faction) {
    if (!faction) return 0;
    const pct = this.getFactionControlPercent(faction);
    return Math.max(1, Math.floor(pct / GRAND_CITY_LAND_PCT_STEP));
  }

  countUpgradedGrandCities(faction) {
    if (!faction || !Array.isArray(faction.cities)) return 0;
    let count = 0;
    for (let i = 0; i < faction.cities.length; i += 1) {
      if (faction.cities[i].isGrandCity) count += 1;
    }
    return count;
  }

  getCityUpgradeCostForFaction(faction) {
    const mods = getTechModifiers(faction?.techs);
    const existing = this.countUpgradedGrandCities(faction);
    let increase = 1;
    for (let i = 0; i < existing; i += 1) increase *= 1.45;
    const raw = GRAND_CITY_UPGRADE_COST * increase * mods.buildingCostMult;
    return Math.round(raw / 50) * 50;
  }

  canUpgradeCityToGrandCity(factionId, cityId) {
    const faction = this.factions.get(factionId);
    if (!faction || faction.tileCount <= 0) return { ok: false, reason: 'no-faction' };
    const city = faction.cities.find((c) => c.id === cityId);
    if (!city) return { ok: false, reason: 'not-found' };
    if (this.isFalloutAt(city.x, city.y)) return { ok: false, reason: 'fallout', message: 'Teren skażony' };
    if (city.isGrandCity) return { ok: false, reason: 'already-upgraded' };
    const techLock = this.getBuildingTechLock(faction, 'capital');
    if (techLock) return { ok: false, reason: 'tech-locked', message: techLock };

    const used = this.countUpgradedGrandCities(faction);
    const limit = this.getUpgradedGrandCityLimit(faction);
    const cost = this.getCityUpgradeCostForFaction(faction);
    if (used >= limit) {
      return {
        ok: false,
        reason: 'limit',
        used,
        limit,
        cost,
        message: `Limit ulepszonych Dużych Miast (${used}/${limit}) — 1 na każde ${GRAND_CITY_LAND_PCT_STEP}% mapy`,
      };
    }
    if (faction.gold < cost) {
      return {
        ok: false,
        reason: 'gold',
        used,
        limit,
        cost,
        message: `Za mało złota (wymagane ${formatGold(cost)})`,
      };
    }
    return { ok: true, city, used, limit, cost };
  }

  upgradeCityToGrandCity(factionId, cityId) {
    const check = this.canUpgradeCityToGrandCity(factionId, cityId);
    if (!check.ok) return check;

    const faction = this.factions.get(factionId);
    const city = check.city;
    faction.gold -= check.cost;
    city.isGrandCity = true;
    city.isHistorical = false;
    city.resourceMultiplier = 1.5;
    if (!city.name.startsWith('Duże ')) {
      city.name = `Duże ${city.name}`;
    }

    this.recomputeFactionStats(faction);
    if (factionId === PLAYER_ID) {
      this.stats.buildingsBuilt += 1;
      this.pushFloatingText(city.x, city.y, '🏛 Duże Miasto!', '#7dd3fc');
      this.pushEvent(
        `Ulepszono ${city.name} (2.75× limit populacji, wyższy dochód z pociągów i zasobów ×1.5)!`,
        'city'
      );
    }
    return { ok: true, city, cost: check.cost };
  }

  rewardResourceCapture(conqueror, x, y) {
    try {
      const deposit = this.resourceDeposits.find((site) => site.x === x && site.y === y);
      if (!deposit || deposit.captureRewardGranted || conqueror.type === 'resource_guard') return;
      deposit.captureRewardGranted = true;
      conqueror.gold += RESOURCE_CAPTURE_BOUNTY;
      this.recordGoldEarned(conqueror, RESOURCE_CAPTURE_BOUNTY);
      this.recomputeFactionStats(conqueror);
      if (conqueror.id === PLAYER_ID) {
        this.pushFloatingText(x, y, `+${RESOURCE_CAPTURE_BOUNTY} złota`, '#ffe07d');
        this.pushEvent(`Przejęto złoże (${RESOURCE_GUARD_NAMES[deposit.type]})! +${RESOURCE_CAPTURE_BOUNTY} złota.`, 'bounty');
      }
    } catch (error) {
      console.error('Nie udało się rozliczyć podboju posterunku.', error);
    }
  }

  getResourceDepositAt(x, y) {
    if (this.indexedResourceDeposits !== this.resourceDeposits) {
      this.indexedResourceDeposits = this.resourceDeposits;
      this.resourceDepositsByIndex = new Map(this.resourceDeposits.map((deposit) =>
        [deposit.y * this.width + deposit.x, deposit]));
    }
    return this.resourceDepositsByIndex.get(y * this.width + x);
  }

  getIntegrationSeconds(site) {
    return Math.max(0, Math.ceil(((site?.integrationUntilTick ?? 0) - this.simTickCount) / SIM_TICK_RATE));
  }

  getResourceDefense(deposit) {
    const owner = this.factions.get(this.ownerGrid[deposit.y * this.width + deposit.x]);
    return owner?.type === 'resource_guard' ? Math.ceil(owner.soldiers) : 0;
  }

  stepResourceGuards() {
    if (this.simTickCount % RESOURCE_GUARD_GROWTH_TICKS !== 0) return;
    for (const deposit of this.resourceDeposits) {
      const owner = this.factions.get(this.ownerGrid[deposit.y * this.width + deposit.x]);
      if (owner?.type !== 'resource_guard') continue;
      const base = RESOURCE_GUARD_SOLDIERS[deposit.type];
      const reserve = base * 2 - owner.soldiers;
      if (reserve > 0) owner.soldiers += Math.min(reserve, Math.round(base * 0.02));
      owner.troops = owner.soldiers;
    }
  }

  getDepositIncomeByOwner(incomeByOwner = new Map()) {
    incomeByOwner.clear();
    for (const deposit of this.resourceDeposits) {
      if (this.getIntegrationSeconds(deposit)) continue;
      const { type, x, y } = deposit;
      const ownerId = this.ownerGrid[y * this.width + x];
      const owner = ownerId > 0 ? this.factions.get(ownerId) : null;
      if (owner && owner.type !== 'resource_guard') {
        incomeByOwner.set(ownerId, (incomeByOwner.get(ownerId) ?? 0) + RES_INCOME[type]);
      }
    }
    return incomeByOwner;
  }

  recomputeFactionStats(faction, depositIncome) {
    if (!faction) return;
    if (faction.type === 'resource_guard') {
      const deposit = this.resourceDeposits.find(({ x, y }) => x === faction.homeX && y === faction.homeY);
      faction.maxSoldiers = (RESOURCE_GUARD_SOLDIERS[deposit?.type] ?? faction.soldiers) * 2;
      faction.maxPop = faction.maxSoldiers;
      faction.maxWorkers = 0;
      faction.goldPerSec = 0;
      return;
    }
    const mods = getTechModifiers(faction.techs);
    const cityBonuses = this.getFactionCityBonuses(faction, false);
    const hasCap = Boolean(faction.capital);

    let aiPopMult = 1.0;
    let aiGrowthMult = 1.0;
    if (faction.type === 'bot') {
      aiPopMult = BOT_FACTION_CONFIG.maxPopMultiplier * this.difficultyConfig.statMultiplier;
      aiGrowthMult = BOT_FACTION_CONFIG.growthMultiplier * this.difficultyConfig.statMultiplier;
    } else if (faction.type === 'nation') {
      aiPopMult = NATION_FACTION_CONFIG.maxPopMultiplier * this.difficultyConfig.statMultiplier;
      aiGrowthMult = NATION_FACTION_CONFIG.growthMultiplier * this.difficultyConfig.statMultiplier;
    } else if (faction.type === 'garrison') {
      const tierMult =
        faction.historicalCap?.tier === 1 ? 1.25 : faction.historicalCap?.tier === 2 ? 1.08 : 0.96;
      aiPopMult = 2.75 * tierMult * Math.max(0.85, this.difficultyConfig.statMultiplier);
      aiGrowthMult = GARRISON_FACTION_CONFIG.regenMultiplier * Math.max(0.85, this.difficultyConfig.statMultiplier);
    }

    let regularCityCount = 0;
    let upgradedGrandCount = 0;
    for (let i = 0; i < faction.cities.length; i += 1) {
      if (faction.cities[i].isGrandCity) upgradedGrandCount += 1;
      else regularCityCount += 1;
    }
    let historicalGrandCount = 0;
    for (const site of faction.grandCities) {
      if (!this.getIntegrationSeconds(site)) historicalGrandCount += 1;
    }
    const totalGrandCities = historicalGrandCount + upgradedGrandCount;

    faction.maxPop = computeMaxPop(
      faction.tileCount,
      regularCityCount,
      hasCap,
      mods.maxPopMult * (1 + cityBonuses.popPct) * aiPopMult,
      totalGrandCities
    );
    faction.maxSoldiers = Math.max(100, Math.round(faction.maxPop * faction.soldierRatio));
    faction.maxWorkers = Math.max(0, faction.maxPop - faction.maxSoldiers);
    if (faction.openingReserveUntilTick > this.simTickCount && faction.tileCount > 0 && faction.maxSoldiers < STARTING_RESERVE_CAP) {
      faction.maxSoldiers = STARTING_RESERVE_CAP;
      faction.maxPop = faction.maxSoldiers + faction.maxWorkers;
    }

    // Przy równym zapełnieniu obu grup ich przyrosty sumują się do tempa całej populacji.
    const season = this.season;
    const falloutShare = Math.min(1, (this.falloutExposure.get(faction.id) ?? 0) / Math.max(1, faction.tileCount));
    faction.soldierGrowthPerSec = 0;
    faction.growthPerSec = 0;
    faction.farmRegenBonus = 0;
    for (const farm of faction.farms) {
      if (this.ownerGrid[farm.y * this.width + farm.x] === faction.id) {
        faction.farmRegenBonus += FARM_REGEN_BONUS[farm.level - 1];
      }
    }
    if (faction.soldiers + faction.workers < faction.maxPop) {
      const growthMult = MATCH_PACE_MULT * mods.regenMult * (1 + cityBonuses.regenPct) *
        (season?.regen ?? 1) * (1 + this.getMilitaryBaseRegenBonus(faction)) * (1 + faction.farmRegenBonus) * (1 - falloutShare * FALLOUT_REGEN_PENALTY);
      const isRegularAI = faction.type === 'bot' || faction.type === 'nation';
      const soldierMult = faction.isHuman ? HUMAN_SOLDIER_GROWTH_MULT
        : isRegularAI ? this.difficultyConfig.statMultiplier : aiGrowthMult;
      const trainingCap = isRegularAI ? Math.max(100, Math.round(computeMaxPop(
        faction.tileCount, regularCityCount, hasCap, mods.maxPopMult * (1 + cityBonuses.popPct), totalGrandCities
      ) * faction.soldierRatio)) : faction.maxSoldiers;
      const trained = faction.soldiers - getSurvivingGrowthBonus(faction);
      if (faction.soldiers < faction.maxSoldiers) {
        faction.soldierGrowthPerSec = computeTroopGrowthPerSec(trained, trainingCap, hasCap, growthMult * soldierMult);
      }
      faction.growthPerSec = faction.soldierGrowthPerSec +
        computeTroopGrowthPerSec(faction.workers, faction.maxWorkers, hasCap, growthMult * aiGrowthMult);
    }
    if (depositIncome === undefined) {
      depositIncome = 0;
      for (const deposit of this.resourceDeposits) {
        const { type, x, y } = deposit;
        if (this.ownerGrid[y * this.width + x] === faction.id &&
            !this.getIntegrationSeconds(deposit)) depositIncome += RES_INCOME[type];
      }
    }
    const factionIncome = faction.type === 'garrison'
      ? (faction.historicalCap && faction.tileCount ? GARRISON_FACTION_CONFIG.passiveGold : 0)
      : computeGoldPerSec(
          faction.tileCount,
          faction.workers,
          faction.factories.length + this.railways.getCoalFactoryBoost(this, faction),
          hasCap,
          mods.workerGoldMult * (1 + cityBonuses.goldPct),
          totalGrandCities,
          season
        );
    let portIncome = 0;
    for (const port of faction.ports) if (this.ownerGrid[port.y * this.width + port.x] === faction.id) portIncome += PORT_INCOME_PER_SEC;
    faction.goldPerSec = (depositIncome * (season?.taxIncome ?? 1) + factionIncome + portIncome) *
      ECONOMY_PACE_MULT * (1 - falloutShare * FALLOUT_INCOME_PENALTY);
    faction.troops = faction.soldiers;
  }

  recomputePlayerStats() {
    this.recomputeFactionStats(this.getPlayerFaction());
  }

  /**
   * Kupuje badanie lub odblokowanie budynku dla dowolnej frakcji.
   */
  unlockTechForFaction(factionId, techId) {
    const faction = this.factions.get(factionId);
    if (!faction || faction.tileCount <= 0) {
      return { ok: false, message: 'Brak aktywnej frakcji' };
    }

    const totalPop = faction.soldiers + faction.workers;
    const check = canUnlockTech(
      techId,
      faction.techs,
      faction.gold,
      Boolean(faction.capital),
      totalPop,
      faction.cities.length
    );
    if (!check.ok) {
      const reasonText =
        check.reason === 'no-city'
          ? 'Wymaga zbudowania min. 1 zwykłego Miasta'
          : check.reason === 'no-capital'
            ? 'Wymaga założenia własnej Stolicy'
            : check.reason === 'insufficient-gold'
              ? 'Za mało złota na to badanie'
              : check.reason === 'insufficient-pop'
                ? 'Za mało ludności na przeprowadzenie badania'
                : 'Badanie niedostępne';
      return { ok: false, reason: check.reason, message: reasonText };
    }

    const popPct = check.node.popCostPct || 0;
    const lostSoldiers = Math.floor(faction.soldiers * popPct);
    const lostWorkers = Math.floor(faction.workers * popPct);
    faction.gold -= check.node.cost;
    faction.soldiers = Math.max(0, faction.soldiers - lostSoldiers);
    faction.workers = Math.max(0, faction.workers - lostWorkers);
    faction.techs.add(techId);
    this.recomputeFactionStats(faction);

    if (factionId === PLAYER_ID) {
      this.stats.techsResearched += 1;
      const pctLabel = Math.round(popPct * 100);
      this.pushEvent(
        `Zbadano: ${check.node.name} (-${pctLabel}% ludności, ${check.node.summary}).`,
        'tech'
      );
    }
    return { ok: true, node: check.node, lostPop: lostSoldiers + lostWorkers };
  }

  unlockPlayerTech(techId) {
    return this.unlockTechForFaction(PLAYER_ID, techId);
  }

  // --- Akcje Dyplomatyczne gracza (wywoływane z panelu PPM i paska ofert) ---

  canUseDiplomacyWith(targetId) {
    const player = this.getPlayerFaction();
    const target = this.factions.get(targetId);
    return Boolean(player?.tileCount > 0 && target?.tileCount > 0 && target.id !== player.id &&
      (target.type === 'nation' || (this.onlinePlayerCount > 0 && target.type === 'player')));
  }

  proposeAllianceToNation(targetId) {
    const player = this.getPlayerFaction();
    const target = this.factions.get(targetId);
    if (!this.canUseDiplomacyWith(targetId)) {
      return { ok: false, message: 'Ta frakcja nie może zawrzeć sojuszu.' };
    }

    if (this.diplomacy.isAllied(PLAYER_ID, targetId, this.elapsedSeconds)) {
      return { ok: false, message: 'Już macie aktywny sojusz' };
    }

    if (target.type === 'player') {
      const offer = this.diplomacy.queuePlayerAllianceOffer(player.id, target.id, this.elapsedSeconds);
      return offer
        ? { ok: true, message: `Wysłano propozycję sojuszu do ${target.name}.` }
        : { ok: false, message: 'Propozycja jest już aktywna lub obowiązuje przerwa między ofertami.' };
    }

    const evalRes = this.diplomacy.evaluateAllianceAcceptance(
      player,
      target,
      this.elapsedSeconds,
      this.difficultyConfig.aggression
    );
    const rel = this.diplomacy.ensureRelation(PLAYER_ID, targetId);
    rel.lastProposalAt = this.elapsedSeconds;

    if (evalRes.accepted) {
      this.diplomacy.formAlliance(PLAYER_ID, targetId, this.elapsedSeconds);
      this.pushEvent(`Zawarto 5-minutowy sojusz z: ${target.name}!`, 'diplomacy');
      return { ok: true, accepted: true, message: `${target.name} zaakceptowała sojusz!` };
    }

    const traitorRem = Math.ceil(this.diplomacy.getTraitorRemaining(PLAYER_ID, this.elapsedSeconds));
    const reasonMsg =
      evalRes.reason === 'traitor'
        ? `${target.name} odrzuca sojusz — masz status Zdrajcy (jeszcze ${traitorRem}s)!`
        : evalRes.reason === 'at-war'
          ? `${target.name} odrzuca sojusz — jesteście w stanie wojny (wyślij złoto lub wojsko).`
          : `${target.name} odrzuciła propozycję sojuszu (popraw relacje darowizną).`;
    this.pushEvent(reasonMsg, 'info');
    return { ok: true, accepted: false, message: reasonMsg };
  }

  breakAllianceWithNation(targetId) {
    const target = this.factions.get(targetId);
    if (!this.canUseDiplomacyWith(targetId)) return { ok: false };
    const broken = this.diplomacy.breakAlliance(PLAYER_ID, targetId, this.elapsedSeconds);
    if (broken) {
      this.fullOverlayDirty = true;
      this.pushEvent(
        `⚠ Zerwano sojusz z ${target.name}! Status Zdrajcy (${TRAITOR_DURATION_SEC} s, −50% obrony, +25% tempa wroga).`,
        'warning'
      );
      return { ok: true, traitorSeconds: TRAITOR_DURATION_SEC };
    }
    return { ok: false };
  }

  toggleEmbargoWithNation(targetId) {
    const target = this.factions.get(targetId);
    if (!this.canUseDiplomacyWith(targetId)) {
      return { ok: false, message: 'Embargo dotyczy wyłącznie aktywnych państw.' };
    }
    const active = this.diplomacy.toggleEmbargo(PLAYER_ID, targetId);
    let message;
    if (active) {
      this.diplomacy.adjustAttitude(PLAYER_ID, targetId, -12);
      message = `Nałożono embargo handlowe na ${target.name}. Handel kolejowy, morski i lotniczy jest zablokowany.`;
    } else {
      this.diplomacy.adjustAttitude(PLAYER_ID, targetId, 6);
      message = `Zniesiono embargo handlowe wobec ${target.name}.`;
      if (this.diplomacy.isTradeBlocked(PLAYER_ID, targetId)) {
        message += ' Handel nadal blokuje wojna lub embargo drugiej strony.';
      }
    }
    this.pushEvent(message, active ? 'warning' : 'diplomacy');
    return { ok: true, active, message };
  }

  isQuickChatEnemy(nationId, faction) {
    return Boolean(faction && faction.tileCount > 0 && faction.id !== PLAYER_ID && faction.id !== nationId &&
      !this.diplomacy.isAllied(PLAYER_ID, faction.id, this.elapsedSeconds) &&
      !this.diplomacy.isAllied(nationId, faction.id, this.elapsedSeconds));
  }

  findSuggestedCoopTarget(nationId) {
    const nation = this.factions.get(nationId);
    if (!nation || nation.tileCount <= 0) return null;

    const isEligible = (f) => f && (f.type === 'nation' || (nation.type === 'player' && f.type === 'player')) &&
      this.isQuickChatEnemy(nationId, f);
    for (const attack of this.attacks) {
      if (attack.attackerId !== PLAYER_ID && attack.targetOwnerId !== PLAYER_ID) continue;
      const faction = this.factions.get(attack.attackerId === PLAYER_ID ? attack.targetOwnerId : attack.attackerId);
      if (isEligible(faction)) return faction;
    }

    // Stałe próbki granicy pozwalają pokazać podpowiedź w HUD bez używania RNG symulacji.
    const border = nation.borderList;
    const stride = Math.max(1, Math.ceil(border.length / 96));
    let bestNeighbor = null;
    let best = null;
    for (let i = 0; i < border.length; i += stride) {
      const idx = border[i];
      const x = idx % this.width;
      const y = Math.floor(idx / this.width);
      for (let d = 0; d < 4; d += 1) {
        const nx = x + CARDINAL_DX[d];
        const ny = y + CARDINAL_DY[d];
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) continue;
        const faction = this.factions.get(this.ownerGrid[ny * this.width + nx]);
        if (isEligible(faction) && (!bestNeighbor || faction.tileCount > bestNeighbor.tileCount)) bestNeighbor = faction;
      }
    }
    if (bestNeighbor) return bestNeighbor;
    for (const faction of this.factions.values()) {
      if (isEligible(faction) && (!best || faction.tileCount > best.tileCount)) best = faction;
    }
    return best;
  }

  showMapReaction(faction, kind, recipientId = null, targetId = null) {
    faction.mapReaction = { kind, recipientId, targetId, expiresTick: this.simTickCount + MAP_REACTION_DURATION_TICKS };
  }

  sendPublicEmote(player, kind) {
    if (!player?.isHuman || !player.tileCount || !Object.hasOwn(MAP_EMOTES, kind) || !this.active || this.hasMatchEnded()) {
      return { ok: false, message: 'Ta reakcja jest niedostępna.' };
    }
    const remaining = (player.nextEmoteTick ?? 0) - this.simTickCount;
    if (remaining > 0) return { ok: false, message: `Następna reakcja za ${Math.ceil(remaining / SIM_TICK_RATE)} s.` };
    player.nextEmoteTick = this.simTickCount + MAP_EMOTE_COOLDOWN_TICKS;
    this.showMapReaction(player, kind);
    return { ok: true, message: 'Wyświetlono reakcję na mapie.' };
  }

  /**
   * Obsługuje 4 komendy QuickChatu z panelu Dyplomacji (attack / help / truce / thanks).
   */
  sendQuickChatToNation(targetId, kind, extraTargetId = null) {
    try {
      const player = this.getPlayerFaction();
      if (targetId === 0) return this.sendPublicEmote(player, kind);
      const target = this.factions.get(targetId);
      if (!this.canUseDiplomacyWith(targetId)) {
        return { ok: false, message: 'Nieprawidłowy odbiorca wiadomości.' };
      }
      if (!QUICKCHAT_KINDS.includes(kind)) return { ok: false, message: 'Nieznana wiadomość szybkiego czatu.' };

      const nowSec = this.elapsedSeconds;
      if (target.type === 'player') {
        const relation = this.diplomacy.ensureRelation(player.id, target.id);
        const cooldownKey = `quickChatUntil:${player.id}`;
        const cooldown = relation[cooldownKey] ?? 0;
        if (nowSec < cooldown) return { ok: false, message: `Następna wiadomość za ${Math.ceil(cooldown - nowSec)} s.` };
        const enemy = kind === 'attack'
          ? (extraTargetId === null ? this.findSuggestedCoopTarget(targetId) : this.factions.get(extraTargetId)) : null;
        if (kind === 'attack' && !this.isQuickChatEnemy(targetId, enemy)) {
          return { ok: false, message: 'Brak wspólnego celu do ataku.' };
        }
        const text = kind === 'attack' ? `Zaatakujmy państwo ${enemy.name}!`
          : kind === 'help' ? 'Pomóż mi!' : kind === 'truce' ? 'Rozejm?' : 'Dzięki!';
        relation[cooldownKey] = nowSec + QUICKCHAT_COOLDOWN_SEC;
        this.showMapReaction(player, kind, target.id, enemy?.id ?? null);
        this.pushEvent(`${player.name}: ${text}`, 'diplomacy', [player.id, target.id]);
        return { ok: true, message: 'Wysłano wiadomość.' };
      }
      const remaining = QUICKCHAT_COOLDOWN_SEC - (nowSec - (target.lastQuickChatAt ?? -999));
      if (remaining > 0) {
        return { ok: false, reason: 'cooldown', message: `Następna wiadomość do ${target.name} za ${Math.ceil(remaining)} s.` };
      }
      target.lastQuickChatAt = nowSec;
      const isAllied = this.diplomacy.isAllied(PLAYER_ID, targetId, nowSec);
      const reply = (accepted, text, details = {}) => {
        const icon = accepted ? '✔' : '✖';
        const message = `${icon} ${target.name}: ${text}`;
        this.showMapReaction(player, kind, targetId, kind === 'attack'
          ? (extraTargetId ?? this.findSuggestedCoopTarget(targetId)?.id ?? null) : null);
        this.showMapReaction(target, accepted ? 'yes' : 'no', player.id);
        this.pushEvent(message, accepted ? 'diplomacy' : 'warning');
        return { ok: true, accepted, message, ...details };
      };
      const prioritize = (enemy, durationSec) => {
        target.allyTargetId = enemy.id;
        target.allyTargetUntil = nowSec + durationSec;
        target.nextThinkAt = Math.min(target.nextThinkAt, nowSec + 0.5);
      };

      if (kind === 'attack') {
        if (!isAllied) return reply(false, 'Najpierw zawrzyj z nami sojusz.');
        const enemy = extraTargetId === null ? this.findSuggestedCoopTarget(targetId) : this.factions.get(extraTargetId);
        if (enemy?.type !== 'nation' || !this.isQuickChatEnemy(targetId, enemy)) {
          return reply(false, 'Brak wspólnego celu do ataku.');
        }
        if (!this.aiController.launchQuickChatAttack(this, target, enemy)) {
          return reply(false, `Nie możemy teraz zaatakować państwa ${enemy.name}.`);
        }
        prioritize(enemy, QUICKCHAT_ATTACK_PRIORITY_SEC);
        return reply(true, `Atakujemy państwo ${enemy.name}!`, { enemyName: enemy.name });
      }

      if (kind === 'help') {
        if (!isAllied) return reply(false, 'Możemy wesprzeć tylko sojusznika.');
        if (nowSec - (target.lastHelpSentAt ?? -999) < QUICKCHAT_HELP_COOLDOWN_SEC) {
          return reply(false, 'Niedawno wysłaliśmy wsparcie. Przegrupowujemy siły.');
        }
        const aggressor = this.attacks.find((attack) =>
          attack.targetOwnerId === PLAYER_ID && attack.troopsRemaining > 10 &&
          this.isQuickChatEnemy(targetId, this.factions.get(attack.attackerId))
        );
        const enemy = aggressor ? this.factions.get(aggressor.attackerId) : null;
        const commitSupport = () => {
          target.lastHelpSentAt = nowSec;
          if (enemy) prioritize(enemy, QUICKCHAT_HELP_PRIORITY_SEC);
        };
        const sendSoldiers = Math.floor(target.soldiers * 0.12);
        if (sendSoldiers >= 40) {
          target.soldiers -= sendSoldiers;
          player.soldiers = Math.min(player.maxSoldiers * 1.15, player.soldiers + sendSoldiers);
          this.recomputeFactionStats(target);
          this.recomputeFactionStats(player);
          commitSupport();
          return reply(true, `Wysyłamy posiłki (+${formatTroops(sendSoldiers)} żołnierzy)!`, { troopsSent: sendSoldiers });
        }
        const sendGold = Math.floor(target.gold * 0.16);
        if (sendGold >= 50) {
          target.gold -= sendGold;
          player.gold += sendGold;
          this.recordGoldEarned(player, sendGold);
          commitSupport();
          return reply(true, `Przesyłamy +${formatGold(sendGold)} złota.`, { goldSent: sendGold });
        }
        if (enemy && this.aiController.launchQuickChatAttack(this, target, enemy)) {
          commitSupport();
          return reply(true, `Atakujemy państwo ${enemy.name}, żeby Cię wesprzeć!`);
        }
        return reply(false, 'Teraz nie możemy wysłać wsparcia.');
      }

      if (kind === 'truce') {
        const rel = this.diplomacy.getRelation(PLAYER_ID, targetId);
        if (rel.status !== 'war') return reply(false, 'Nie jesteśmy w stanie wojny.');
        if (this.diplomacy.isTraitor(PLAYER_ID, nowSec)) return reply(false, 'Nie podpisujemy rozejmu ze Zdrajcą!');
        const playerStrongEnough = player.soldiers >= target.soldiers * 0.78;
        if (rel.attitude >= -42 || playerStrongEnough || target.activeAttackCount >= 2) {
          const wasBlocked = this.diplomacy.isTradeBlocked(PLAYER_ID, targetId);
          rel.status = 'neutral';
          rel.attitude = Math.max(-5, rel.attitude + 24);
          this.cancelMutualAttacks(PLAYER_ID, targetId);
          this.naval.returnMutualTransports(this, PLAYER_ID, targetId, true);
          this.diplomacy.setMutualEmbargo(PLAYER_ID, targetId, false, wasBlocked);
          return reply(true, 'Zgadzamy się na rozejm. Wstrzymujemy walkę!');
        }
        return reply(false, 'Odrzucamy rozejm. Walka trwa!');
      }

      if (nowSec - (target.lastQuickChatThanksAt ?? -999) < QUICKCHAT_THANKS_BONUS_COOLDOWN_SEC) {
        return reply(true, 'Do usług, dowódco!');
      }
      target.lastQuickChatThanksAt = nowSec;
      this.diplomacy.adjustAttitude(PLAYER_ID, targetId, 6);
      return reply(true, 'Do usług, dowódco! (+relacje)');
    } catch (error) {
      console.error('Nie udało się wysłać wiadomości szybkiego czatu.', error);
      return { ok: false, message: 'Nie udało się wysłać wiadomości szybkiego czatu.' };
    }
  }

  recordAllianceGift(sender, target, amount, unit) {
    const relation = this.diplomacy.ensureRelation(sender.id, target.id);
    const scale = unit === 'gold' ? 350 : 65;
    const boost = Math.min(65, Math.round(7 + 4 * Math.sqrt(amount / scale) + 10 * amount / (amount + scale)));
    relation.giftTrust = Math.min(48, (relation.giftTrust ?? 0) + Math.round(boost * 0.65));
    relation.lastGiftAt = this.elapsedSeconds;
    this.diplomacy.adjustAttitude(sender.id, target.id, boost);
    if (relation.status === 'war' && relation.attitude >= 15) relation.status = 'neutral';
    return boost;
  }

  getTroopGiftAmount(sender, target, fraction) {
    if (!sender || !target || !Number.isFinite(fraction) || fraction <= 0) return 0;
    const requested = Math.floor(sender.soldiers * Math.max(0.1, Math.min(1, fraction)));
    return Math.max(0, Math.min(requested, Math.floor(target.maxSoldiers * 1.15 - target.soldiers)));
  }

  sendTroopsToNation(targetId, percent) {
    const player = this.getPlayerFaction();
    const target = this.factions.get(targetId);
    if (!this.canUseDiplomacyWith(targetId)) {
      return { ok: false, message: 'Nieprawidłowy odbiorca' };
    }
    const amount = this.getTroopGiftAmount(player, target, percent);
    if (amount < 25) {
      return { ok: false, message: 'Za mało żołnierzy lub brak miejsca w armii odbiorcy' };
    }

    player.soldiers = Math.max(0, player.soldiers - amount);
    target.soldiers += amount;
    this.recomputeFactionStats(player);
    this.recomputeFactionStats(target);

    if (target.type === 'player') {
      this.pushEvent(`${player.name} przesyła ${formatTroops(amount)} żołnierzy do ${target.name}.`, 'diplomacy', [player.id, target.id]);
      return { ok: true, amount };
    }

    const attitudeBoost = this.recordAllianceGift(player, target, amount, 'troops');

    this.pushEvent(
      `Wysłano ${formatTroops(amount)} żołnierzy do ${target.name} (+${attitudeBoost} relacji).`,
      'diplomacy'
    );
    return { ok: true, amount, attitudeBoost };
  }

  sendGoldToNation(targetId, percent) {
    const player = this.getPlayerFaction();
    const target = this.factions.get(targetId);
    if (!this.canUseDiplomacyWith(targetId)) {
      return { ok: false, message: 'Nieprawidłowy odbiorca' };
    }
    if (!Number.isFinite(percent) || percent <= 0) return { ok: false, message: 'Wybierz kwotę do wysłania' };
    const pct = Math.max(0.1, Math.min(1.0, Number(percent) || 0.25));
    const amount = Math.floor(player.gold * pct);
    if (amount < 20) {
      return { ok: false, message: 'Za mało złota do wysłania' };
    }

    player.gold = Math.max(0, player.gold - amount);
    target.gold += amount;

    if (target.type === 'player') {
      this.pushEvent(`${player.name} przesyła ${formatGold(amount)} złota do ${target.name}.`, 'diplomacy', [player.id, target.id]);
      return { ok: true, amount };
    }

    const attitudeBoost = this.recordAllianceGift(player, target, amount, 'gold');

    this.pushEvent(
      `Przekazano ${formatGold(amount)} złota do ${target.name} (+${attitudeBoost} relacji).`,
      'diplomacy'
    );
    return { ok: true, amount, attitudeBoost };
  }

  respondToAllianceOffer(offerId, accept) {
    const offer = this.diplomacy.pendingOffers.find((entry) => entry.id === offerId && entry.toId === PLAYER_ID);
    if (!offer || offer.expiresAt <= this.elapsedSeconds || !this.canUseDiplomacyWith(offer.fromId)) return false;
    const res = this.diplomacy.resolveOffer(offerId, accept, this.elapsedSeconds);
    if (!res) return false;
    if (res.offer.fromPlayer) {
      const from = this.factions.get(offer.fromId);
      const to = this.factions.get(offer.toId);
      const text = res.accepted ? `${from.name} i ${to.name} zawierają 5-minutowy sojusz.`
        : res.reason === 'traitor' ? 'Nie zawarto sojuszu — obowiązuje status Zdrajcy.'
          : `${to.name} odrzuca propozycję sojuszu od ${from.name}.`;
      this.pushEvent(text, 'diplomacy', [from.id, to.id]);
      return true;
    }
    const nation = this.factions.get(res.offer.fromId);
    const name = nation ? nation.name : 'Nacja';
    if (res.accepted) {
      this.pushEvent(`Zaakceptowano 5-minutowy sojusz z: ${name}!`, 'diplomacy');
    } else if (res.reason === 'traitor') {
      this.pushEvent(`Nie zawarto sojuszu z ${name} — obowiązuje status Zdrajcy.`, 'info');
    } else {
      this.pushEvent(`Odrzucono propozycję sojuszu od: ${name}.`, 'info');
    }
    return true;
  }

  cancelMutualAttacks(idA, idB) {
    for (let i = this.attacks.length - 1; i >= 0; i -= 1) {
      const a = this.attacks[i];
      if (
        (a.attackerId === idA && a.targetOwnerId === idB) ||
        (a.attackerId === idB && a.targetOwnerId === idA)
      ) {
        this.cancelAttack(a.id, { noPenalty: true });
      }
    }
  }

  // --- Ataki i ekspansja (Gracz + AI, 8-kierunkowy organiczny BFS) ---

  launchExpansionAttack(clickX, clickY) {
    return this.launchAttackForFaction(PLAYER_ID, clickX, clickY, this.sendPercent);
  }

  getAttackAtOrderPoint(attackerId, gx, gy) {
    return this.attacks.find((attack) =>
      attack.attackerId === attackerId && attack.originX === gx && attack.originY === gy);
  }

  launchAttackForFaction(attackerId, clickX, clickY, sendPct) {
    if (!this.active || !this.mapData || !this.ownerGrid || this.hasMatchEnded()) {
      return { ok: false, message: 'Mecz nie jest aktywny' };
    }
    const attacker = this.factions.get(attackerId);
    if (!attacker || attacker.tileCount === 0) {
      return { ok: false, message: 'Brak terytorium' };
    }
    if (attacker.type === 'resource_guard') {
      return { ok: false, message: 'Posterunek tylko broni złoża' };
    }

    let gx = Math.floor(clickX);
    let gy = Math.floor(clickY);
    if (gx < 0 || gx >= this.width || gy < 0 || gy >= this.height) {
      return { ok: false, message: 'Kliknij ląd na mapie' };
    }

    let idx = gy * this.width + gx;
    const clickedWater = this.mapData.grid[idx] === TERRAIN.WATER ? idx : null;
    if (clickedWater !== null) {
      try {
        const shore = snapNavalLandingTarget(this.mapData.grid, this.width, this.height, gx, gy);
        if (!shore) return { ok: false, message: 'Brak wybrzeża przy celu — kliknij bliżej brzegu' };
        gx = shore.x;
        gy = shore.y;
        idx = gy * this.width + gx;
      } catch (error) {
        console.error('Nie udało się wskazać wybrzeża dla desantu.', error);
        return { ok: false, message: 'Nie udało się wskazać wybrzeża dla desantu' };
      }
    }

    let targetOwnerId = this.ownerGrid[idx];
    const clickedOwnLand = targetOwnerId === attackerId;
    // Punkt wydania rozkazu mógł już znaleźć się za frontem tej samej fali.
    if (clickedOwnLand) {
      const commandedFront = clickedWater === null && this.getAttackAtOrderPoint(attackerId, gx, gy);
      if (!commandedFront) return { ok: false, reason: 'own-land', message: '' };
      targetOwnerId = commandedFront.targetOwnerId;
    }
    const existingAttack = this.attacks.find((attack) =>
      attack.attackerId === attackerId && attack.targetOwnerId === targetOwnerId);

    // Sprawdź sojusz
    if (targetOwnerId > 0 && this.diplomacy.isAllied(attackerId, targetOwnerId, this.elapsedSeconds)) {
      return {
        ok: false,
        reason: 'allied',
        message: 'Nie możesz atakować Sojusznika (PPM: Dyplomacja)',
      };
    }

    // 30-sekundowa ochrona startowa gracza przed atakiem AI
    const protectedPlayer = this.onlinePlayerCount
      ? this.factions.get(targetOwnerId)?.type === 'player' && attacker.type !== 'player'
      : targetOwnerId === PLAYER_ID && attackerId !== PLAYER_ID;
    if (protectedPlayer && this.spawnShieldRemaining > 0) {
      return { ok: false, reason: 'shield', message: '' };
    }

    const troopsToSend = Math.floor(attacker.soldiers * sendPct);
    const minTroops = attackerId === PLAYER_ID ? 25 : 35;
    const deposit = this.getResourceDepositAt(gx, gy);
    const required = deposit ? this.getResourceDefense(deposit) : 0;
    if (troopsToSend + (existingAttack?.troopsRemaining ?? 0) < required) {
      return { ok: false, message: `Do ataku na złoże wyślij co najmniej ${required} żołnierzy.` };
    }
    if (troopsToSend < minTroops) {
      return { ok: false, message: `Za mało żołnierzy do ataku (min. ${minTroops})` };
    }

    const targetFaction = targetOwnerId > 0 ? this.factions.get(targetOwnerId) : null;

    // 1. KONTRATAK / STARCIE BEZPOŚREDNIE (FrontWars-style):
    // Jeśli kliknięty wróg aktualnie nas atakuje, wojska najpierw ścierają się bezpośrednio z jego falą!
    let remainingTroops = troopsToSend;
    let clashed = false;
    let incomingWiped = false;

    if (targetOwnerId > 0) {
      const incomingIdx = this.attacks.findIndex(
        (a) => a.attackerId === targetOwnerId && a.targetOwnerId === attackerId && a.troopsRemaining > 0
      );
      if (incomingIdx !== -1) {
        const incoming = this.attacks[incomingIdx];
        attacker.soldiers = Math.max(0, attacker.soldiers - troopsToSend);
        clashed = true;

        const atkMods = getTechModifiers(attacker.techs);
        const incMods = getTechModifiers(targetFaction?.techs);
        const powerRatio = (atkMods.attackPowerMult * this.getMilitaryBaseAttackMultiplier(attacker)) /
          Math.max(0.5, incMods.attackPowerMult * this.getMilitaryBaseAttackMultiplier(targetFaction));

        const dmgToIncoming = Math.min(incoming.troopsRemaining, troopsToSend * powerRatio);
        const costToAttacker = Math.min(troopsToSend, incoming.troopsRemaining / powerRatio);

        incoming.troopsRemaining = Math.max(0, incoming.troopsRemaining - dmgToIncoming);
        remainingTroops = Math.floor(troopsToSend - costToAttacker);

        if (incoming.troopsRemaining < 4) {
          this.clearAttackFront(incoming);
          this.attacks.splice(incomingIdx, 1);
          if (targetFaction) {
            targetFaction.activeAttackCount = Math.max(0, targetFaction.activeAttackCount - 1);
          }
          incomingWiped = true;
          if (attackerId === PLAYER_ID && targetFaction) {
            this.pushEvent(`Odparto ofensywę ${targetFaction.name}!`, 'info');
          }
        } else if (attackerId === PLAYER_ID && targetFaction) {
          this.pushEvent(
            `Kontratak osłabił falę ${targetFaction.name} (-${formatTroops(dmgToIncoming)}).`,
            'info'
          );
        }

        if (remainingTroops < 15) {
          if (remainingTroops > 0) {
            attacker.soldiers += remainingTroops;
          }
          if (attackerId === PLAYER_ID) {
            this.stats.attacksLaunched = (this.stats.attacksLaunched || 0) + 1;
          }
          this.recomputeFactionStats(attacker);
          return {
            ok: true,
            clashed: true,
            incomingWiped,
            reinforced: false,
            attack: null,
          };
        }
      }
    }

    // 2. Sprawdź, czy cel leży za barierą wodną (wyspa / inny kontynent) — także dla terenu neutralnego
    const borderSeeds = this.collectTargetBorderSeeds(attacker, targetOwnerId, gx, gy);
    if (existingAttack && borderSeeds.length === 0) {
      this.cancelAttack(existingAttack.id, { noPenalty: true });
    }
    let wantsOverseasLanding = clickedWater !== null || borderSeeds.length === 0;
    const repeatedPoint = existingAttack?.originX === gx && existingAttack?.originY === gy;
    if (!repeatedPoint && !wantsOverseasLanding && targetOwnerId === 0 && borderSeeds[0].dist >= 8) {
      const bestIdx = borderSeeds[0].idx;
      const bestX = bestIdx % this.width;
      const bestY = (bestIdx - bestX) / this.width;
      if (hasSeaBarrierBetween(this.mapData.grid, this.width, this.height, bestX, bestY, gx, gy)) {
        wantsOverseasLanding = true;
      }
    }

    if (!clickedOwnLand && wantsOverseasLanding && !clashed) {
      const navalRes = this.naval.launchTransport(
        this,
        attacker,
        targetOwnerId,
        gx,
        gy,
        remainingTroops,
        clickedWater
      );
      if (navalRes.ok) {
        attacker.soldiers = Math.max(0, attacker.soldiers - remainingTroops);
        this.recomputeFactionStats(attacker);

        if (targetFaction && targetFaction.type !== 'resource_guard' && (attackerId === PLAYER_ID || targetOwnerId === PLAYER_ID)) {
          this.diplomacy.markWar(attackerId, targetOwnerId, this.elapsedSeconds);
        }

        if (targetFaction) this.stopHostileTrade();
        this.launchAirSupport(attacker, targetFaction, gx, gy);

        if (attackerId === PLAYER_ID) {
          this.stats.attacksLaunched = (this.stats.attacksLaunched || 0) + 1;
          const portNote = navalRes.transport.fromPort ? ' (+35% prędkości z Portu)' : '';
          this.pushEvent(
            `⚓ Wysłano desant morski (${formatTroops(remainingTroops)}) → ${navalRes.transport.targetLabel}${portNote}.`,
            'info'
          );
        }

        return {
          ok: true,
          naval: true,
          transport: navalRes.transport,
          clashed: false,
          reinforced: false,
          attack: null,
        };
      }
      if (borderSeeds.length === 0 || navalRes.reason === 'max-transports' || wantsOverseasLanding) {
        return {
          ok: false,
          reason: navalRes.reason || 'no-route',
          message: navalRes.message || 'Brak połączenia lądowego ani drogi wodnej do celu',
        };
      }
    }

    // 3. WZMOCNIENIE ISTNIEJĄCEGO FRONTU (REINFORCE — 1 front na tego samego wroga/neutralny cel):
    if (existingAttack && borderSeeds.length > 0) {
      if (!clashed) {
        attacker.soldiers = Math.max(0, attacker.soldiers - remainingTroops);
      }
      if (attackerId === PLAYER_ID) {
        this.stats.attacksLaunched = (this.stats.attacksLaunched || 0) + 1;
      }
      this.recomputeFactionStats(attacker);

      existingAttack.troopsRemaining += remainingTroops;
      existingAttack.initialTroops += remainingTroops;
      existingAttack.originX = gx;
      existingAttack.originY = gy;

      this.refreshAttackFront(existingAttack, borderSeeds);

      this.launchAirSupport(attacker, targetFaction, gx, gy);
      return { ok: true, clashed, incomingWiped, reinforced: true, attack: existingAttack };
    }

    // 4. NOWY FRONT ATAKU: brak bezpośredniej granicy po starciu kontrataku
    if (borderSeeds.length === 0) {
      if (clashed && remainingTroops > 0) {
        attacker.soldiers += remainingTroops;
        if (attackerId === PLAYER_ID) {
          this.stats.attacksLaunched = (this.stats.attacksLaunched || 0) + 1;
        }
        this.recomputeFactionStats(attacker);
        return { ok: true, clashed: true, incomingWiped, reinforced: false, attack: null };
      }
      return {
        ok: false,
        reason: 'no-route',
        message: 'Brak połączenia lądowego ani drogi wodnej do celu',
      };
    }

    if (!clashed) {
      attacker.soldiers = Math.max(0, attacker.soldiers - remainingTroops);
    }
    if (attackerId === PLAYER_ID) {
      this.stats.attacksLaunched = (this.stats.attacksLaunched || 0) + 1;
    }
    attacker.activeAttackCount += 1;
    this.recomputeFactionStats(attacker);

    if (targetFaction && targetFaction.type !== 'resource_guard' && (attackerId === PLAYER_ID || targetOwnerId === PLAYER_ID)) {
      this.diplomacy.markWar(attackerId, targetOwnerId, this.elapsedSeconds);
    }

    const attackId = this.nextAttackId++;
    const attack = {
      id: attackId,
      attackerId,
      targetOwnerId,
      targetLabel: targetFaction ? targetFaction.name : 'Teren neutralny',
      originX: gx,
      originY: gy,
      troopsRemaining: remainingTroops,
      initialTroops: remainingTroops,
      frontier: new FrontierMinHeap(),
      inFrontier: new Set(),
      frontPixels: new Set(),
      frontSumX: 0,
      frontSumY: 0,
      stepCarry: 0,
    };

    this.refreshAttackFront(attack, borderSeeds);

    this.attacks.push(attack);
    if (targetFaction) this.stopHostileTrade();
    this.launchAirSupport(attacker, targetFaction, gx, gy);
    return { ok: true, clashed, incomingWiped, reinforced: false, attack };
  }

  /**
   * Priorytet pola w kolejce frontu (niższy = przejęty wcześniej):
   * `(rand(0..7) + 10) * (1 - ownNeighbors * 0.5 + terrainMag / 2) + tick`
   */
  computeFrontierScore(nx, ny, attackerId) {
    const w = this.width;
    const h = this.height;
    const owner = this.ownerGrid;
    const idx = ny * w + nx;

    let ownCardinal = 0;
    if (nx > 0 && owner[idx - 1] === attackerId) ownCardinal += 1;
    if (nx + 1 < w && owner[idx + 1] === attackerId) ownCardinal += 1;
    if (ny > 0 && owner[idx - w] === attackerId) ownCardinal += 1;
    if (ny + 1 < h && owner[idx + w] === attackerId) ownCardinal += 1;

    const cell = this.mapData.grid[idx];
    const terrainMag = TERRAIN_COMBAT[cell]?.mag ?? (cell === TERRAIN.COAST ? 0.35 : 0);
    const randFactor = Math.floor(this.rng() * 8) + 10;
    return randFactor * (1 - ownCardinal * 0.5 + terrainMag / 2) + this.simTickCount;
  }

  isInsideGarrisonHomeCircle(faction, x, y) {
    if (!faction || faction.type !== 'garrison') return true;
    const r = (faction.homeRadius || 14) + 0.35;
    const dx = x - faction.homeX;
    const dy = y - faction.homeY;
    return dx * dx + dy * dy <= r * r;
  }

  /**
   * Zbiera graniczne pola celu przylegające bezpośrednio do atakującego:
   * - Dla Garnizonu Miasta: ściśle przycięte do pierwotnego okręgu `homeRadius` (nigdy nie wychodzi poza swój okrąg!).
   * - Dla wrogiej frakcji: pełny aktywny front wzdłuż wspólnej granicy (do 260 pikseli najbliżej kliku).
   * - Dla neutralnego lądu: gładki łuk od strony kliknięcia.
   */
  collectTargetBorderSeeds(attacker, targetOwnerId, targetX, targetY) {
    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const border = attacker.borderList;
    const seen = new Set();
    const candidates = [];
    const isGarrison = attacker.type === 'garrison';

    for (const bIdx of border) {
      if (owner[bIdx] !== attacker.id) continue;
      const bx = bIdx % w;
      const by = (bIdx - bx) / w;

      for (let d = 0; d < 4; d += 1) {
        const nx = bx + CARDINAL_DX[d];
        const ny = by + CARDINAL_DY[d];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        if (isGarrison && !this.isInsideGarrisonHomeCircle(attacker, nx, ny)) continue;
        const nIdx = ny * w + nx;
        if (seen.has(nIdx) || grid[nIdx] === TERRAIN.WATER || owner[nIdx] !== targetOwnerId) {
          continue;
        }
        seen.add(nIdx);
        const dist = gridDistance(nx - targetX, ny - targetY);
        candidates.push({ idx: nIdx, dist });
      }
    }

    if (candidates.length === 0) return [];
    candidates.sort((a, b) => a.dist - b.dist || a.idx - b.idx);
    const maxDist = candidates[0].dist + 42;
    const picked = targetOwnerId > 0 ? candidates.slice(0, 260)
      : candidates.slice(0, 110).filter(({ dist }, i) => i < 16 || dist <= maxDist);
    for (const seed of picked) {
      const x = seed.idx % w;
      seed.score = this.computeFrontierScore(x, (seed.idx - x) / w, attacker.id);
    }
    return picked;
  }

  refreshAttackFront(attack, seeds) {
    this.clearAttackFront(attack);
    attack.inFrontier.clear();
    attack.frontier.items.length = 0;
    for (const { idx, score } of seeds) {
      attack.inFrontier.add(idx);
      attack.frontier.push({ idx, score });
      this.addFrontPixel(attack, idx);
    }
  }

  rebuildAttackFront(attack, attacker) {
    try {
      const seeds = this.collectTargetBorderSeeds(attacker, attack.targetOwnerId, attack.originX, attack.originY);
      this.refreshAttackFront(attack, seeds);
      return seeds.length > 0;
    } catch (error) {
      console.error('Nie udało się odbudować frontu ataku.', error);
      return false;
    }
  }

  addFrontPixel(attack, idx) {
    if (attack.frontPixels.has(idx)) return;
    attack.frontPixels.add(idx);
    const x = idx % this.width;
    const y = (idx - x) / this.width;
    attack.frontSumX += x;
    attack.frontSumY += y;
    this.frontGrid[idx] = Math.min(255, this.frontGrid[idx] + 1);
    this.dirtyPixels.push(idx);
  }

  removeFrontPixel(attack, idx) {
    if (!attack.frontPixels.has(idx)) return;
    attack.frontPixels.delete(idx);
    const x = idx % this.width;
    const y = (idx - x) / this.width;
    attack.frontSumX -= x;
    attack.frontSumY -= y;
    if (this.frontGrid[idx] > 0) {
      this.frontGrid[idx] -= 1;
    }
    this.dirtyPixels.push(idx);
  }

  clearAttackFront(attack) {
    for (const idx of attack.frontPixels) {
      if (this.frontGrid[idx] > 0) {
        this.frontGrid[idx] -= 1;
      }
      this.dirtyPixels.push(idx);
    }
    attack.frontPixels.clear();
    attack.frontSumX = 0;
    attack.frontSumY = 0;
  }

  /**
   * Anuluje aktywny atak.
   * Odwrót z frontu przeciwko innej frakcji kosztuje 25% pozostałego wojska (`0%` na pustym lądzie lub przy sojuszu).
   */
  cancelAttack(attackId, { noPenalty = false } = {}) {
    const index = this.attacks.findIndex((a) => a.id === attackId);
    if (index === -1) return { ok: false, refunded: 0, lost: 0 };

    const [attack] = this.attacks.splice(index, 1);
    const frontCenter = this.getAttackFrontCenter(attack);
    this.clearAttackFront(attack);

    const attacker = this.factions.get(attack.attackerId);
    const totalLeft = Math.max(0, Math.floor(attack.troopsRemaining));
    const applyPenalty = !noPenalty && attack.targetOwnerId > 0 &&
      !this.diplomacy.isAllied(attack.attackerId, attack.targetOwnerId, this.elapsedSeconds);
    const refunded = applyPenalty
      ? Math.max(0, Math.floor(totalLeft * (1 - RETREAT_LOSS_RATIO)))
      : totalLeft;
    const lost = Math.max(0, totalLeft - refunded);

    if (attacker) {
      attacker.activeAttackCount = Math.max(0, attacker.activeAttackCount - 1);
      if (refunded > 0) {
        attacker.soldiers += refunded;
        attacker.troops = attacker.soldiers;
      }
      if (attacker.id === PLAYER_ID && lost >= 10) {
        this.pushFloatingText(frontCenter.x, frontCenter.y, `-${formatTroops(lost)} odwrót`, '#fca5a5');
      }
      this.recomputeFactionStats(attacker);
    }

    return { ok: true, refunded, lost };
  }

  cancelNavalTransport(transportId) {
    return this.naval.cancelTransport(this, transportId);
  }

  /**
   * Lądowanie Statku Transportowego na wybrzeżu docelowym:
   * otwiera mały, półokrągły przyczółek lądowy (4–5 px) i przekształca resztę wojska
   * w zwykłą, aktywną falę ataku lądowego na cel.
   */
  executeNavalBeachhead(transport) {
    if (!this.active || !this.mapData || !this.ownerGrid || !transport || transport.returning) return false;
    const attacker = this.factions.get(transport.ownerId);
    if (!attacker || attacker.tileCount <= 0) return false;

    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;

    const lx = Math.max(0, Math.min(w - 1, Math.round(transport.targetLandX)));
    const ly = Math.max(0, Math.min(h - 1, Math.round(transport.targetLandY)));
    const startIdx = ly * w + lx;
    if (grid[startIdx] === TERRAIN.WATER) return false;

    const currentTargetOwner = owner[startIdx];
    // Zabezpieczenie lądowania, gdy zmienił się właściciel wybrzeża lub zawarto sojusz.
    if (this.naval.hasAlliedTransportTarget(this, transport)) {
      attacker.soldiers = Math.min(
        Math.max(attacker.maxSoldiers, attacker.soldiers + transport.troops),
        attacker.soldiers + transport.troops
      );
      this.recomputeFactionStats(attacker);
      return false;
    }

    // Jeśli przyczółek jest już własny, wzmocnij żołnierzy i spróbuj rozlać w głąb wyspy
    const targetOwnerId =
      currentTargetOwner === attacker.id ? transport.targetOwnerId : currentTargetOwner;
    const targetFaction = targetOwnerId > 0 ? this.factions.get(targetOwnerId) : null;

    if (targetFaction && targetFaction.type !== 'resource_guard' && (attacker.id === PLAYER_ID || targetOwnerId === PLAYER_ID)) {
      this.diplomacy.markWar(attacker.id, targetOwnerId, this.elapsedSeconds);
    }

    let troopsLeft = Math.max(0, transport.troops);
    const attackPower = this.season?.attackPower ?? 1;
    const atkMods = getTechModifiers(attacker.techs);

    // 1. Zajmij mały półokrągły przyczółek na wybrzeżu (promień 4.5 px, do 30 pikseli)
    const r = 4.5;
    const rSq = r * r;
    const visited = new Set([startIdx]);
    const queue = [startIdx];
    let head = 0;
    let beachheadClaimed = 0;

    while (head < queue.length && beachheadClaimed < 30 && troopsLeft >= 4) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (grid[idx] === TERRAIN.WATER) continue;

      const cellOwner = owner[idx];
      if (cellOwner !== attacker.id) {
        if (
          cellOwner > 0 &&
          this.diplomacy.isAllied(attacker.id, cellOwner, this.elapsedSeconds)
        ) {
          continue;
        }
        if (this.detonateMineAt(idx, attacker.id)) {
          troopsLeft *= 1 - MINE_TROOP_LOSS_RATIO;
          attacker.soldiers += troopsLeft;
          attacker.troops = attacker.soldiers;
          this.recomputeFactionStats(attacker);
          return beachheadClaimed > 0;
        }
        let pixelCost = 3.4;
        if (cellOwner > 0) {
          const def = this.factions.get(cellOwner);
          if (def && def.tileCount > 0) {
            const fortMult = this.getFortDefenseMultiplierAt(def, x, y);
            const traitorMult = this.diplomacy.isTraitor(def.id, this.elapsedSeconds)
              ? TRAITOR_DEFENSE_MULT
              : 1.0;
            const defDensity = def.soldiers / Math.max(40, def.tileCount);
            pixelCost = Math.max(
              2.5,
              ((3.2 + defDensity * 1.1) * fortMult * traitorMult) / (atkMods.attackPowerMult * this.getMilitaryBaseAttackMultiplier(attacker))
            );
            const defLoss = Math.min(def.soldiers, Math.max(1.2, defDensity * 0.85));
            def.soldiers = Math.max(0, def.soldiers - defLoss);
            def.troops = def.soldiers;
            this.handleBuildingCaptureAt(x, y, attacker, def);
          }
        }
        pixelCost *= (TERRAIN_COMBAT[grid[idx]]?.loss ?? 1) / attackPower;
        if (troopsLeft < pixelCost && beachheadClaimed > 0) break;
        troopsLeft = Math.max(0, troopsLeft - pixelCost);
        const prevOwner = this.claimPixel(idx, attacker.id, true);
        beachheadClaimed += 1;
        if (prevOwner > 0) this.resolveTerritoryLoss(this.factions.get(prevOwner), attacker, x, y);
      }

      for (let d = 0; d < 4; d += 1) {
        const nx = x + CARDINAL_DX[d];
        const ny = y + CARDINAL_DY[d];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const dx = nx - lx;
        const dy = ny - ly;
        if (dx * dx + dy * dy > rSq) continue;
        const nIdx = ny * w + nx;
        // Góry za przyczółkiem zdobywa regularny front lądowy.
        if (visited.has(nIdx) || grid[nIdx] === TERRAIN.WATER || grid[nIdx] >= TERRAIN.MOUNTAIN) continue;
        visited.add(nIdx);
        queue.push(nIdx);
      }
    }

    if (attacker.id === PLAYER_ID && beachheadClaimed > 0) {
      this.pushEvent(`${transport.airborne ? '✈ Desant powietrzny' : '⚓ Desant morski'} wylądował — utworzono przyczółek (${transport.targetLabel})!`, 'city');
    }

    // 2. Przekształć pozostałe wojska transportu w aktywną falę ataku lądowego od przyczółka
    // (wyłącznie lokalne ziarna przy (lx, ly), aby front nie mieszał się z granicą po drugiej stronie morza)
    if (troopsLeft >= 15) {
      const seeds = [];
      const seenSeeds = new Set();
      for (const bIdx of visited) {
        if (owner[bIdx] !== attacker.id) continue;
        const bx = bIdx % w;
        const by = (bIdx - bx) / w;
        for (let d = 0; d < 4; d += 1) {
          const nx = bx + CARDINAL_DX[d];
          const ny = by + CARDINAL_DY[d];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (seenSeeds.has(nIdx) || grid[nIdx] === TERRAIN.WATER) continue;
          if (owner[nIdx] !== targetOwnerId) continue;
          seenSeeds.add(nIdx);
          seeds.push({ idx: nIdx, score: this.computeFrontierScore(nx, ny, attacker.id) });
        }
      }

      if (seeds.length > 0) {
        const existing = this.attacks.find(
          (a) =>
            a.attackerId === attacker.id &&
            a.targetOwnerId === targetOwnerId &&
            gridDistance(a.originX - lx, a.originY - ly) <= 42 &&
            !hasSeaBarrierBetween(grid, w, h, a.originX, a.originY, lx, ly)
        );
        if (existing) {
          existing.troopsRemaining += troopsLeft;
          existing.initialTroops += troopsLeft;
          existing.originX = lx;
          existing.originY = ly;
          for (let i = 0; i < seeds.length; i += 1) {
            const seed = seeds[i];
            if (!existing.inFrontier.has(seed.idx)) {
              existing.inFrontier.add(seed.idx);
              existing.frontier.push({ idx: seed.idx, score: seed.score });
              this.addFrontPixel(existing, seed.idx);
            }
          }
        } else {
          attacker.activeAttackCount += 1;
          const attack = {
            id: this.nextAttackId++,
            attackerId: attacker.id,
            targetOwnerId,
            targetLabel: targetFaction ? targetFaction.name : 'Teren neutralny',
            originX: lx,
            originY: ly,
            troopsRemaining: troopsLeft,
            initialTroops: troopsLeft,
            frontier: new FrontierMinHeap(),
            inFrontier: new Set(),
            frontPixels: new Set(),
            frontSumX: 0,
            frontSumY: 0,
            stepCarry: 0,
          };
          for (let i = 0; i < seeds.length; i += 1) {
            const seed = seeds[i];
            if (!attack.inFrontier.has(seed.idx)) {
              attack.inFrontier.add(seed.idx);
              attack.frontier.push({ idx: seed.idx, score: seed.score });
              this.addFrontPixel(attack, seed.idx);
            }
          }
          this.attacks.push(attack);
        }
      } else {
        attacker.soldiers = Math.min(
          Math.max(attacker.maxSoldiers, attacker.soldiers + troopsLeft),
          attacker.soldiers + troopsLeft
        );
      }
    }

    this.recomputeFactionStats(attacker);
    return beachheadClaimed > 0;
  }

  getAttackFrontCenter(attack) {
    const count = attack.frontPixels.size;
    if (count === 0) return { x: attack.originX, y: attack.originY };
    return {
      x: attack.frontSumX / count,
      y: attack.frontSumY / count,
    };
  }

  // --- Budynki: Miasto, Fort, Gospodarstwo, Stolica ---

  getActiveMilitaryBases(faction) {
    return faction.militaryBases.filter(({ x, y }) => this.ownerGrid[y * this.width + x] === faction.id);
  }

  getMilitaryBaseUnlocks(faction) {
    const hasBase = this.getActiveMilitaryBases(faction).length > 0;
    return { canBuildAirfield: hasBase && !this.getBuildingTechLock(faction, 'airbase'), canBuildDefenseShips: hasBase && faction.techs.has('militarization') };
  }

  getBuildingTechLock(faction, type) {
    const tech = Object.hasOwn(BUILDING_TECH, type) ? BUILDING_TECH[type] : null;
    return tech && !faction.techs.has(tech) ? `Zbadaj „${TECH_NODES_BY_ID[tech].name}” [T]` : null;
  }

  getStrategicBuildingLock(faction, type) {
    return this.getBuildingTechLock(faction, type) ??
      (this.getActiveMilitaryBases(faction).length === 0 ? 'Wymagana Baza wojskowa' : null);
  }

  getMilitaryBaseAttackMultiplier(faction) {
    return faction?.militaryBases.length ? 1 + this.getActiveMilitaryBases(faction).length * BASE_ATTACK_BONUS : 1;
  }

  getStructureCooldown(faction, kind, site) {
    if (kind === 'airbase') return {
      until: site.nextMissionAt ?? 0,
      duration: AIR_ASSAULT_COOLDOWN_SEC * (faction.techs.has('guidance') ? 0.8 : 1),
    };
    if (kind === 'sam') return {
      until: site.readyAt ?? 0,
      duration: SAM_COOLDOWN_SEC * (faction.techs.has('tech_5') ? 0.9 : 1),
    };
    const { atom = 0, hydro = 0, mirv = 0 } = faction.missileReadyTicks ?? {};
    const readyTick = Math.min(atom, hydro, mirv);
    const next = readyTick === atom ? 'atom' : readyTick === hydro ? 'hydro' : 'mirv';
    return {
      until: this.elapsedSeconds + Math.max(0, readyTick - this.simTickCount) / SIM_TICK_RATE,
      duration: MISSILE_COOLDOWN_SEC[next],
    };
  }

  getMissileLaunchInfo(factionId, siloId, type) {
    if (!Object.hasOwn(NUKE_COSTS, type) || !this.active || this.hasMatchEnded()) {
      return { ok: false, message: 'Nie można odpalić rakiety' };
    }
    const faction = this.factions.get(factionId);
    if (!faction?.techs.has(BUILDING_TECH.silo)) return { ok: false, message: 'Zbadaj „Rakiety i Silos” [T]' };
    const isNation = faction.type === 'nation';
    if (isNation && (!faction.constructed?.city || !faction.capital ||
        !MISSILE_RESEARCH_PATH.every((tech) => faction.techs.has(tech)) ||
        this.getActiveMilitaryBases(faction).length === 0)) {
      return { ok: false, message: 'Wymagane własne Miasto, Stolica, Baza wojskowa i badania rakietowe.' };
    }
    const silo = faction?.silos.find((site) => site.id === siloId);
    if (!silo || this.getFactionAt(silo.x, silo.y)?.id !== factionId) return { ok: false, message: 'Brak aktywnego Silosu' };
    const cooldown = Math.ceil(((faction.missileReadyTicks?.[type] ?? 0) - this.simTickCount) / SIM_TICK_RATE);
    if (cooldown > 0) return { ok: false, cooldown, message: `Czas do odnowienia (${NUKE_NAMES[type]}): ${cooldown} s` };
    const cost = NUKE_COSTS[type];
    if (faction.gold < cost * (isNation ? AI_MISSILE_GOLD_RESERVE : 1)) return { ok: false, message: 'Za mało złota' };
    return { ok: true, cost, faction, silo };
  }

  launchMissile(factionId, siloId, type, gridX, gridY) {
    try {
      const check = this.getMissileLaunchInfo(factionId, siloId, type);
      if (!check.ok) return check;
      const x = Math.floor(gridX);
      const y = Math.floor(gridY);
      const target = this.getFactionAt(x, y);
      if (!target || target.id === factionId || this.diplomacy.isAllied(factionId, target.id, this.elapsedSeconds)) {
        return { ok: false, message: 'Wskaż wrogie terytorium' };
      }
      const { faction, silo, cost } = check;
      if (faction.type === 'nation' && this.diplomacy.getRelation(factionId, target.id).status !== 'war') {
        return { ok: false, message: 'Nacja może odpalić rakietę tylko podczas wojny.' };
      }
      const flight = Math.max(4, gridDistance(silo.x - x, silo.y - y) / NUKE_BLAST[type].speed);
      const missile = {
        id: this.nextMissileId++, ownerId: factionId, targetOwnerId: target.id, type,
        fromX: silo.x, fromY: silo.y, x, y, launchedAt: this.elapsedSeconds,
        impactAt: this.elapsedSeconds + flight, intercepts: [],
        ...(type === 'mirv' && { phase: 'carrier',
          splitTick: this.simTickCount + Math.ceil(flight * SIM_TICK_RATE),
          targets: this.planMirvTargets(x, y, target, factionId),
        }),
      };
      faction.gold -= cost;
      (faction.missileReadyTicks ??= {})[type] = this.simTickCount + MISSILE_COOLDOWN_SEC[type] * SIM_TICK_RATE;
      this.missiles.push(missile);
      if (target.type !== 'resource_guard') this.diplomacy.markWar(factionId, target.id, this.elapsedSeconds);
      return { ok: true, missile, cost };
    } catch (error) {
      console.error('Nie udało się odpalić rakiety.', error);
      return { ok: false, message: 'Nie udało się odpalić rakiety' };
    }
  }

  planMirvTargets(x, y, target, ownerId) {
    const count = MIRV_MIN_WARHEADS + Math.floor(this.rng() * MIRV_WARHEAD_VARIATION);
    const radius = getMirvScatterRadius(this.width, this.height);
    const scale = getMapBombScale(this.width, this.height);
    const spacing = Math.max(3, Math.round(MIRV_MIN_IMPACT_SPACING * scale));
    const radiusSq = radius ** 2;
    const points = [{ x, y }];
    const candidates = [];
    const seen = new Set([y * this.width + x]);
    const add = (tx, ty) => {
      tx = Math.floor(tx);
      ty = Math.floor(ty);
      if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height ||
          (tx - x) ** 2 + (ty - y) ** 2 > radiusSq) return;
      const idx = ty * this.width + tx;
      const owner = this.ownerGrid[idx];
      if (seen.has(idx) || this.mapData.grid[idx] === TERRAIN.WATER || owner === ownerId ||
          (owner && this.diplomacy.isAllied(ownerId, owner, this.elapsedSeconds))) return;
      seen.add(idx);
      candidates.push({ x: tx, y: ty });
    };

    for (const group of MISSILE_BUILDING_GROUPS) {
      for (const site of target?.[group] ?? []) add(site.x, site.y);
    }
    if (target?.capital) add(target.capital.x, target.capital.y);
    const outskirts = [];
    for (let i = 0; i < MIRV_TARGET_SAMPLE_COUNT; i += 1) {
      const tx = x + Math.floor(this.rng() * (2 * radius + 1)) - radius;
      const ty = y + Math.floor(this.rng() * (2 * radius + 1)) - radius;
      if (this.getFactionAt(tx, ty)?.id === target?.id) add(tx, ty);
      else outskirts.push({ x: tx, y: ty });
    }
    for (const point of outskirts) add(point.x, point.y);

    for (const point of candidates) {
      if (points.length === count) break;
      if (points.every((prev) => (prev.x - point.x) ** 2 + (prev.y - point.y) ** 2 >= spacing ** 2)) {
        points.push(point);
      }
    }
    for (const point of candidates) {
      if (points.length === count) break;
      if (!points.includes(point)) points.push(point);
    }
    return points;
  }

  splitMirv(carrier) {
    try {
      const now = this.elapsedSeconds;
      const points = carrier.targets ?? this.planMirvTargets(
        carrier.x, carrier.y, this.factions.get(carrier.targetOwnerId), carrier.ownerId
      );
      this.missileFlashes.push({ x: carrier.x, y: carrier.y, kind: 'mirv-split', radius: 11,
        startedAt: now, expiresAt: now + MISSILE_FLASH_SEC });
      for (const [i, { x, y }] of points.entries()) {
        this.missiles.push({
          id: this.nextMissileId++, ownerId: carrier.ownerId, targetOwnerId: carrier.targetOwnerId,
          type: 'mirv', phase: 'warhead', fromX: carrier.x, fromY: carrier.y, x, y,
          launchedAt: now, impactAt: now + 1.2 + gridDistance(x - carrier.x, y - carrier.y) / MIRV_WARHEAD_SPEED + i * 0.075,
          intercepts: [],
        });
      }
    } catch (error) {
      console.error('Nie udało się rozdzielić głowic MIRV.', error);
    }
  }

  getMissilePosition(missile, at = this.elapsedSeconds) {
    const progress = Math.max(0, Math.min(1, (at - missile.launchedAt) / (missile.impactAt - missile.launchedAt)));
    return { x: missile.fromX + (missile.x - missile.fromX) * progress,
      y: missile.fromY + (missile.y - missile.fromY) * progress, progress };
  }

  getIncomingMissilesForFaction(factionId) {
    return this.missiles.filter((missile) => missile.targetOwnerId === factionId &&
      !this.diplomacy.isAllied(missile.ownerId, factionId, this.elapsedSeconds));
  }

  stepMissiles() {
    const now = this.elapsedSeconds;
    this.missileFlashes = this.missileFlashes.filter((flash) => now < flash.expiresAt);
    for (let i = this.missiles.length - 1; i >= 0; i -= 1) {
      const missile = this.missiles[i];
      if (this.diplomacy.isAllied(missile.ownerId, missile.targetOwnerId, now)) {
        this.missiles.splice(i, 1);
        continue;
      }
      if (missile.phase === 'carrier') {
        if (this.simTickCount >= missile.splitTick) {
          this.missiles.splice(i, 1);
          this.splitMirv(missile);
        }
        continue;
      }
      const position = this.getMissilePosition(missile);
      const hit = missile.intercepts.find((shot) => shot.hit && now >= shot.arrivalAt &&
        !this.diplomacy.isAllied(missile.ownerId, shot.ownerId, now));
      if (hit || now >= missile.impactAt) {
        this.missiles.splice(i, 1);
        if (hit) {
          this.missileFlashes.push({ x: position.x, y: position.y, radius: 8, kind: 'intercept',
            startedAt: now, expiresAt: now + MISSILE_FLASH_SEC });
          if (hit.ownerId === PLAYER_ID || missile.ownerId === PLAYER_ID || missile.targetOwnerId === PLAYER_ID) {
            this.pushEvent('SAM przechwycił rakietę.', 'info');
          }
        } else {
          this.resolveMissileImpact(missile);
        }
        continue;
      }

      this.scheduleSamInterception(missile, position, now);
    }
  }

  scheduleSamInterception(missile, position, now) {
    if (missile.intercepts.some((shot) => now < shot.arrivalAt)) return;
    const lastTick = Math.min(SIM_TICK_RATE, Math.floor((missile.impactAt - now) * SIM_TICK_RATE));
    if (lastTick < 1) return;
    const range = getSamRange(this.width, this.height);
    const speed = missile.phase === 'warhead' ? MIRV_WARHEAD_SPEED : NUKE_BLAST[missile.type].speed;
    const scanRangeSq = (range + speed) ** 2;
    let best = null;

    for (const faction of this.factions.values()) {
      if (faction.id === missile.ownerId || faction.tileCount <= 0 || !faction.samSites.length ||
          this.diplomacy.isAllied(missile.ownerId, faction.id, now)) continue;
      if (faction.id !== missile.targetOwnerId && !this.diplomacy.isAllied(faction.id, missile.targetOwnerId, now) &&
          this.diplomacy.getRelation(faction.id, missile.ownerId).status !== 'war') continue;
      for (const site of faction.samSites) {
        if (now < site.readyAt || (position.x - site.x) ** 2 + (position.y - site.y) ** 2 > scanRangeSq ||
            this.getFactionAt(site.x, site.y)?.id !== faction.id) continue;

        const latest = best ? best.delayTicks - 1 : lastTick;
        for (let tick = 1; tick <= latest; tick += 1) {
          const delay = tick * SIM_TICK_DT;
          const intercept = this.getMissilePosition(missile, now + delay);
          const rangeSq = Math.min(range, SAM_INTERCEPT_SPEED * delay) ** 2;
          const distanceSq = (intercept.x - site.x) ** 2 + (intercept.y - site.y) ** 2;
          if (distanceSq > rangeSq) continue;
          best = { faction, site, delayTicks: tick, arrivalAt: now + delay };
          break;
        }
      }
    }

    if (best) {
      const { faction, site, arrivalAt } = best;
      site.readyAt = now + SAM_COOLDOWN_SEC * (faction.techs.has('tech_5') ? 0.9 : 1);
      missile.intercepts.push({ siteId: site.id, ownerId: faction.id, x: site.x, y: site.y,
        launchedAt: now, arrivalAt, hit: true });
    }
  }

  resolveMissileImpact(missile) {
    try {
      const { x, y, type } = missile;
      const { width, height } = this;
      const { core, outer, fallout } = getBombRadii(type, width, height);
      const distanceSq = (tx, ty) => (tx - x) ** 2 + (ty - y) ** 2;
      const inCore = (tx, ty) => distanceSq(tx, ty) <= core ** 2;
      const inShockwave = (tx, ty) => distanceSq(tx, ty) <= outer ** 2;
      const hitTiles = new Map();
      const zone = { x, y, radius: fallout, coreRadius: core,
        patchSeed: Math.floor(this.rng() * 0x100000000), expiresTick: this.simTickCount + FALLOUT_SECONDS[type] * SIM_TICK_RATE };

      for (let ty = Math.max(0, y - outer); ty <= Math.min(height - 1, y + outer); ty += 1) {
        for (let tx = Math.max(0, x - outer); tx <= Math.min(width - 1, x + outer); tx += 1) {
          const idx = ty * width + tx;
          if (this.mapData.grid[idx] === TERRAIN.WATER) continue;
          const tier = getFalloutTileTier(zone, tx, ty);
          if (!tier) continue;
          const id = this.ownerGrid[idx];
          if (id > 0) {
            const hits = hitTiles.get(id) ?? { core: 0, shock: 0 };
            if (tier === 2) {
              hits.core += 1;
              this.claimPixel(idx, 0, true);
            } else {
              hits.shock += 1;
            }
            hitTiles.set(id, hits);
          }
          if (tier === 2) this.mines.delete(idx);
        }
      }

      this.falloutZones.push(zone);
      this.refreshFalloutExposure();
      this.missileFlashes.push({ x, y, kind: missile.phase === 'warhead' ? 'mirv-impact' : 'impact',
        impactType: type, radius: outer, coreRadius: core,
        startedAt: this.elapsedSeconds, expiresAt: this.elapsedSeconds + NUKE_EFFECT_SEC });

      for (const landmark of this.mapData.capitals ?? []) {
        if (inShockwave(landmark.x, landmark.y)) this.destroyedLandmarkIds.add(landmark.id);
      }
      this.capturedLandmarks = this.capturedLandmarks.filter((landmark) => !inShockwave(landmark.x, landmark.y));
      // Ubytek za każde trafione pole maleje wraz z liczebnością danej puli.
      const survivors = new Map();
      let totalLoss = 0;
      for (const faction of this.factions.values()) {
        const hits = hitTiles.get(faction.id);
        const destroyed = this.destroyMissileBuildings(faction, inShockwave);
        if (!hits && !destroyed) continue;
        if (hits) {
          const territoryBefore = Math.max(1, faction.tileCount + hits.core);
          const effective = hits.core + Math.round(hits.shock / 2);
          let share = 1;
          if (faction.tileCount === 0) {
            share = 0;
          } else if (type !== 'mirv') {
            for (let i = 0; i < effective && share > 0; i += 1) {
              share *= Math.max(0, 1 - 5 / (territoryBefore - i));
            }
          } else {
            share = Math.max(0, 1 - Math.min(1, effective / territoryBefore) * 2);
          }
          const reserve = type === 'mirv' && faction.tileCount ? faction.maxSoldiers * 0.03 : 0;
          survivors.set(faction.id, { share, reserve });
          const troops = faction.soldiers;
          faction.soldiers -= Math.max(0, troops - reserve) * (1 - share);
          faction.troops = faction.soldiers;
          totalLoss += troops - faction.soldiers;
        }
        if (hits?.core && faction.tileCount === 0) this.onFactionEliminated(null, faction, x, y);
        this.recomputeFactionStats(faction);
      }

      const remaining = (troops, id, local) => {
        if (local) return 0;
        const loss = survivors.get(id);
        return loss ? troops - Math.max(0, troops - loss.reserve) * (1 - loss.share) : troops;
      };
      for (const attack of [...this.attacks]) {
        const center = this.getAttackFrontCenter(attack);
        const troops = remaining(attack.troopsRemaining, attack.attackerId, inCore(center.x, center.y));
        totalLoss += attack.troopsRemaining - troops;
        attack.troopsRemaining = troops;
        if (troops < 4) this.cancelAttack(attack.id, { noPenalty: true });
      }
      this.naval.transports = this.naval.transports.filter((ship) => {
        const troops = remaining(ship.troops, ship.ownerId, inCore(ship.x, ship.y));
        totalLoss += ship.troops - troops;
        ship.troops = troops;
        return troops > 0;
      });
      this.naval.defenseShips = this.naval.defenseShips.filter((ship) => !inCore(ship.x, ship.y));
      this.naval.tradeShips = this.naval.tradeShips.filter((ship) => !inCore(ship.x, ship.y));
      this.airPatrols = this.airPatrols.filter((plane) => !inCore(plane.x, plane.y));
      this.airMissions = this.airMissions.filter((plane) => !inCore(plane.x, plane.y));

      if (missile.ownerId === PLAYER_ID || missile.targetOwnerId === PLAYER_ID || hitTiles.has(PLAYER_ID)) {
        this.pushEvent(`Uderzenie rakiety · ${NUKE_NAMES[type]} · straty: ${formatTroops(totalLoss)} żołnierzy.`, 'warning');
      }
    } catch (error) {
      console.error('Nie udało się rozliczyć wybuchu rakiety.', error);
    }
  }

  isFalloutAt(x, y) {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height &&
      this.mapData?.grid[ty * this.width + tx] !== TERRAIN.WATER &&
      this.falloutZones.some((zone) => this.simTickCount < zone.expiresTick && getFalloutTileTier(zone, tx, ty) > 0);
  }

  refreshFalloutExposure() {
    this.falloutExposure.clear();
    if (!this.falloutZones.length) return;
    if (this.falloutVisited?.length !== this.ownerGrid.length) this.falloutVisited = new Uint8Array(this.ownerGrid.length);
    const visited = this.falloutVisited;
    visited.fill(0);
    for (const zone of this.falloutZones) {
      if (zone.expiresTick <= this.simTickCount) continue;
      for (let y = Math.max(0, zone.y - zone.radius); y <= Math.min(this.height - 1, zone.y + zone.radius); y += 1) {
        for (let x = Math.max(0, zone.x - zone.radius); x <= Math.min(this.width - 1, zone.x + zone.radius); x += 1) {
          const idx = y * this.width + x;
          const owner = this.ownerGrid[idx];
          if (!owner || visited[idx] || this.mapData.grid[idx] === TERRAIN.WATER || !getFalloutTileTier(zone, x, y)) continue;
          visited[idx] = 1;
          this.falloutExposure.set(owner, (this.falloutExposure.get(owner) ?? 0) + 1);
        }
      }
    }
  }

  stepFallout(tickDt) {
    if (!this.falloutZones.length) return;
    let expired = false;
    for (let i = this.falloutZones.length - 1; i >= 0; i -= 1) {
      if (this.falloutZones[i].expiresTick > this.simTickCount) continue;
      this.falloutZones.splice(i, 1);
      expired = true;
    }
    if (expired || this.simTickCount % FALLOUT_REFRESH_TICKS === 0) this.refreshFalloutExposure();
    for (const [id, count] of this.falloutExposure) {
      const faction = this.factions.get(id);
      if (!faction?.tileCount) continue;
      const share = Math.min(1, count / faction.tileCount);
      faction.soldiers *= Math.max(0, 1 - share * FALLOUT_TROOP_LOSS_PER_SEC * tickDt);
    }
    for (const attack of this.attacks) {
      const center = this.getAttackFrontCenter(attack);
      if (this.isFalloutAt(center.x, center.y)) attack.troopsRemaining *= 1 - FALLOUT_TROOP_LOSS_PER_SEC * tickDt;
    }
  }

  getAirAssaultBase(faction, x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const base of faction.airbases) {
      if ((base.nextMissionAt ?? 0) > this.elapsedSeconds || this.getFactionAt(base.x, base.y)?.id !== faction.id ||
          this.airMissions.some((mission) => mission.airbaseId === base.id)) continue;
      const distance = (base.x - x) ** 2 + (base.y - y) ** 2;
      if (distance < bestDistance) {
        best = base;
        bestDistance = distance;
      }
    }
    return best;
  }

  launchAirAssault(factionId, gridX, gridY, kind, fraction = 0) {
    try {
      const faction = this.factions.get(factionId);
      const x = Math.floor(gridX);
      const y = Math.floor(gridY);
      if (!this.active || this.hasMatchEnded() || !faction?.tileCount || !Number.isInteger(x) || !Number.isInteger(y) ||
          x < 0 || y < 0 || x >= this.width || y >= this.height || !['drop', 'support'].includes(kind) ||
          this.mapData.grid[y * this.width + x] === TERRAIN.WATER) return { ok: false, message: 'Wskaż cel na lądzie' };
      const target = this.getFactionAt(x, y);
      if ((target && this.diplomacy.isAllied(factionId, target.id, this.elapsedSeconds)) || (kind === 'support' && !target)) {
        return { ok: false, message: 'Wskaż wolny ląd lub wrogie terytorium' };
      }
      const base = this.getAirAssaultBase(faction, x, y);
      if (!base) return { ok: false, message: 'Brak gotowego Lotniska' };
      const troops = kind === 'drop' ? Math.floor(faction.soldiers * Math.max(0.1, Math.min(1, fraction || 0.35))) : 0;
      if (kind === 'drop' && troops < 25) return { ok: false, message: 'Desant wymaga co najmniej 25 żołnierzy' };
      if (kind === 'drop' && target && target.type !== 'resource_guard' &&
          this.diplomacy.getRelation(factionId, target.id).status !== 'war') {
        this.diplomacy.markWar(factionId, target.id, this.elapsedSeconds);
      }
      faction.soldiers -= troops;
      faction.troops = faction.soldiers;
      base.nextMissionAt = this.elapsedSeconds + AIR_ASSAULT_COOLDOWN_SEC * (faction.techs.has('guidance') ? 0.8 : 1);
      this.airMissions.push({
        ownerId: factionId, airbaseId: base.id, kind, troops, targetOwnerId: target?.id ?? 0,
        x: base.x, y: base.y, targetX: x, targetY: y, angle: Math.atan2(y - base.y, x - base.x),
      });
      return { ok: true };
    } catch (error) {
      console.error('Nie udało się wysłać samolotu.', error);
      return { ok: false, message: 'Nie udało się wysłać samolotu.' };
    }
  }

  launchAirSupport(faction, target, x, y) {
    if (target && faction.airbases.length) this.launchAirAssault(faction.id, x, y, 'support');
  }

  stepAirMissions(tickDt) {
    for (let i = this.airMissions.length - 1; i >= 0; i -= 1) {
      const plane = this.airMissions[i];
      const source = this.factions.get(plane.ownerId);
      const speed = AIR_ASSAULT_SPEED * (source?.techs.has('tech_3') ? 1.1 : 1);
      if (!this.moveAirPatrolToward(plane, plane.targetX, plane.targetY, speed * tickDt)) continue;
      this.airMissions.splice(i, 1);
      if (!source?.tileCount) continue;
      const target = this.getFactionAt(plane.targetX, plane.targetY);
      if (plane.kind === 'drop') {
        if (target?.id === source.id) {
          source.soldiers += plane.troops;
          source.troops = source.soldiers;
          continue;
        }
        this.executeNavalBeachhead({ ...plane, airborne: true, targetLandX: plane.targetX, targetLandY: plane.targetY,
          targetLabel: target?.name ?? 'Wolny ląd' });
      } else if (target?.id === plane.targetOwnerId && !this.diplomacy.isAllied(source.id, target.id, this.elapsedSeconds)) {
        const lost = Math.min(AIR_SUPPORT_DAMAGE_CAP, Math.floor(target.soldiers * 0.1));
        target.soldiers -= lost;
        target.troops = target.soldiers;
        this.pushFloatingText(plane.x, plane.y, `✈ −${formatTroops(lost)}`, '#fcd34d');
        if (source.type === 'player' || target.type === 'player') {
          this.pushEvent(`Nalot wsparcia na ${target.name} · −${formatTroops(lost)} żołnierzy.`, 'warning', [source.id, target.id]);
        }
      }
    }
  }

  destroyMissileBuildings(faction, inside) {
    let destroyed = false;
    for (const group of MISSILE_BUILDING_GROUPS) {
      const buildings = faction[group];
      for (let i = buildings.length - 1; i >= 0; i -= 1) {
        const site = buildings[i];
        if (!inside(site.x, site.y)) continue;
        buildings.splice(i, 1);
        destroyed = true;
        if (group === 'ports') this.naval.removePort(site.id);
        if (group === 'ports' || group === 'farms' || group === 'factories') this.railways.removeFactory(site.id);
        if (group === 'cities' || group === 'grandCities') this.railways.removeStationAt(Math.round(site.x), Math.round(site.y));
        if (group === 'airbases') this.airPatrols = this.airPatrols.filter((plane) => plane.airbaseId !== site.id);
      }
    }
    for (const key of ['capital', 'historicalCap']) {
      const capital = faction[key];
      if (!capital || !inside(capital.x, capital.y)) continue;
      this.railways.removeStationAt(Math.round(capital.x), Math.round(capital.y));
      faction[key] = null;
      if (key === 'capital') faction.capitalId = null;
      destroyed = true;
    }
    if (destroyed) {
      for (const port of faction.ports) this.railways.connectPort(this, faction, port);
    }
    return destroyed;
  }

  importMissileState(payload) {
    this.missiles = [];
    this.missileFlashes = [];
    this.nextMissileId = Number.isSafeInteger(payload.nextMissileId) && payload.nextMissileId > 0 ? payload.nextMissileId : 1;
    if (!Array.isArray(payload.missiles)) return;
    for (const missile of payload.missiles) {
      if (!Number.isSafeInteger(missile?.id) || missile.id < 1 || !Object.hasOwn(NUKE_COSTS, missile.type) ||
          !this.factions.has(missile.ownerId) || !this.factions.has(missile.targetOwnerId) ||
          ![missile.x, missile.y, missile.fromX, missile.fromY, missile.launchedAt, missile.impactAt].every(Number.isFinite) ||
          missile.impactAt <= this.elapsedSeconds || missile.impactAt <= missile.launchedAt ||
          !Number.isInteger(missile.x) || !Number.isInteger(missile.y) ||
          missile.x < 0 || missile.y < 0 || missile.x >= this.width || missile.y >= this.height) continue;
      const intercepts = Array.isArray(missile.intercepts) ? missile.intercepts.filter((shot) =>
        (typeof shot?.siteId === 'string' || Number.isSafeInteger(shot?.siteId)) && this.factions.has(shot.ownerId) && typeof shot.hit === 'boolean' &&
        [shot.x, shot.y, shot.launchedAt, shot.arrivalAt].every(Number.isFinite) &&
        shot.arrivalAt > shot.launchedAt && shot.arrivalAt <= missile.impactAt).map((shot) => ({ ...shot })) : [];
      const targets = Array.isArray(missile.targets) ? missile.targets.slice(0, 10).filter((point) =>
        Number.isSafeInteger(point?.x) && Number.isSafeInteger(point?.y) &&
        point.x >= 0 && point.x < this.width && point.y >= 0 && point.y < this.height) : null;
      this.missiles.push({ ...missile, ...(targets?.length && { targets }), intercepts });
      this.nextMissileId = Math.max(this.nextMissileId, missile.id + 1);
    }
  }

  isShipDetectedByRadar(observerId, shipOwnerId, x, y) {
    const observer = this.factions.get(observerId);
    return Boolean(observer?.radars.some((radar) => this.ownerGrid[radar.y * this.width + radar.x] === observerId &&
      (x - radar.x) ** 2 + (y - radar.y) ** 2 <= RADAR_RANGE ** 2)) &&
      this.naval.isHostileShipForPatrol(this, observerId, shipOwnerId);
  }

  getPatrolDispatch(factionId, gridX, gridY) {
    const x = Math.floor(gridX);
    const y = Math.floor(gridY);
    const faction = this.factions.get(factionId);
    if (!this.active || this.hasMatchEnded() || !faction || this.getFactionAt(x, y)?.id !== factionId) {
      return { ok: false, message: 'Wskaż punkt na własnym terenie' };
    }

    const airbases = faction.airbases.filter((base) => this.getFactionAt(base.x, base.y)?.id === factionId);
    if (airbases.length === 0) return { ok: false, message: 'Zbuduj Lotnisko' };
    if (faction.gold <= 0) return { ok: false, message: 'Brak złota na utrzymanie patrolu' };
    let nearest = null;
    let nearestDistSq = Infinity;
    for (const base of airbases) {
      const activePlanes = this.airPatrols.filter((plane) => plane.airbaseId === base.id).length;
      if (activePlanes >= AIRBASE_MAX_PLANES) continue;
      const distSq = (base.x - x) ** 2 + (base.y - y) ** 2;
      if (distSq < nearestDistSq) {
        nearest = base;
        nearestDistSq = distSq;
      }
    }
    if (!nearest) return { ok: false, message: 'Wszystkie samoloty są w locie' };
    return { ok: true, base: nearest, x, y };
  }

  launchAirPatrol(factionId, gridX, gridY) {
    try {
      const dispatch = this.getPatrolDispatch(factionId, gridX, gridY);
      if (!dispatch.ok) return dispatch;
      const { base, x, y } = dispatch;
      const phase = getPatrolStartPhase(base.y - y, base.x - x);
      const plane = {
        ownerId: factionId, airbaseId: base.id, targetX: x, targetY: y,
        x: base.x, y: base.y, phase, angle: 0, scanElapsed: 0, mode: 'outbound',
      };
      this.airPatrols.push(plane);
      return { ok: true, plane };
    } catch (error) {
      console.error('Nie udało się wysłać patrolu.', error);
      return { ok: false, message: 'Nie udało się wysłać patrolu' };
    }
  }

  moveAirPatrolToward(plane, x, y, maxDistance) {
    const dx = x - plane.x;
    const dy = y - plane.y;
    const distance = gridDistance(dx, dy);
    if (distance > 0) plane.angle = Math.atan2(dy, dx);
    if (distance <= maxDistance) {
      plane.x = x;
      plane.y = y;
      return true;
    }
    plane.x += dx * maxDistance / distance;
    plane.y += dy * maxDistance / distance;
    return false;
  }

  stepAirPatrols(tickDt) {
    const upkeep = PLANE_UPKEEP_PER_SEC * tickDt;
    const travel = PLANE_SPEED * tickDt;
    for (let i = this.airPatrols.length - 1; i >= 0; i -= 1) {
      const plane = this.airPatrols[i];
      const faction = this.factions.get(plane.ownerId);
      const base = faction?.airbases.find((airbase) => airbase.id === plane.airbaseId);
      if (!base || this.getFactionAt(base.x, base.y)?.id !== plane.ownerId) {
        this.airPatrols.splice(i, 1);
        continue;
      }

      if (plane.mode !== 'returning') {
        if (faction.gold < upkeep) plane.mode = 'returning';
        else faction.gold -= upkeep;
      }
      if (plane.mode === 'returning') {
        if (this.moveAirPatrolToward(plane, base.x, base.y, travel)) this.airPatrols.splice(i, 1);
        continue;
      }

      if (plane.mode === 'outbound') {
        const x = plane.targetX + deterministicCos(plane.phase) * PATROL_RADIUS;
        const y = plane.targetY + deterministicSin(plane.phase) * PATROL_RADIUS;
        if (this.moveAirPatrolToward(plane, x, y, travel)) plane.mode = 'patrolling';
        continue;
      }

      plane.phase = (plane.phase + travel / PATROL_RADIUS) % (2 * Math.PI);
      plane.x = plane.targetX + deterministicCos(plane.phase) * PATROL_RADIUS;
      plane.y = plane.targetY + deterministicSin(plane.phase) * PATROL_RADIUS;
      plane.angle = plane.phase + Math.PI / 2;
      plane.scanElapsed += tickDt;
      if (plane.scanElapsed + 1e-9 < 1) continue;
      plane.scanElapsed = Math.max(0, plane.scanElapsed - 1);

      const transport = this.naval.findPatrolTransport(this, plane.ownerId, plane.targetX, plane.targetY, PATROL_RADIUS);
      if (!transport || this.rng() >= PATROL_SINK_CHANCE || !this.naval.sinkPatrolTransport(transport)) continue;
      if (plane.ownerId === PLAYER_ID) this.pushEvent('✈ Patrol zatopił wrogi desant!', 'info');
      if (transport.ownerId === PLAYER_ID) this.pushEvent('✈ Wrogi patrol zatopił twój desant!', 'warning');
    }
  }

  stopHostileTrade() {
    this.runTickSubsystem('Blokada kolei', () => this.railways?.stopBlockedTrains(this));
    this.runTickSubsystem('Blokada handlu morskiego', () => this.naval?.stopBlockedTradeRoutes(this));
    this.runTickSubsystem('Blokada handlu lotniczego', () => {
      this.airTradeFlights = (this.airTradeFlights ?? []).filter((flight) =>
        !isFactionTradeBlocked(this, flight.ownerId, flight.partnerId));
    });
  }

  airTradeSites(faction) {
    return [...faction.airbases, faction.capital, ...faction.cities.filter((city) => city.isGrandCity)]
      .filter((site) => site && this.getFactionAt(site.x, site.y)?.id === faction.id);
  }

  stepAirTrade(tickDt) {
    const dispatch = this.simTickCount % AIR_TRADE_INTERVAL_TICKS === 0;
    if (!dispatch && this.airTradeFlights.length === 0) return;
    const activeBases = dispatch ? new Set() : null;
    for (let i = this.airTradeFlights.length - 1; i >= 0; i -= 1) {
      const flight = this.airTradeFlights[i];
      const origin = this.factions.get(flight.ownerId);
      const partner = this.factions.get(flight.partnerId);
      const base = origin?.airbases.find((site) => site.id === flight.airbaseId);
      if (!base || !partner || this.getFactionAt(base.x, base.y)?.id !== origin.id ||
          this.getFactionAt(flight.targetX, flight.targetY)?.id !== partner.id ||
          isFactionTradeBlocked(this, origin.id, partner.id)) {
        this.airTradeFlights.splice(i, 1);
        continue;
      }
      const speed = AIR_TRADE_SPEED * (origin.techs.has('tech_2') ? 1.1 : 1);
      if (!this.moveAirPatrolToward(flight, flight.targetX, flight.targetY, speed * tickDt)) {
        activeBases?.add(flight.airbaseId);
        continue;
      }
      this.airTradeFlights.splice(i, 1);
      if (!this.airTradeSites(partner).some((site) => site.x === flight.targetX && site.y === flight.targetY)) continue;
      origin.gold += flight.gold;
      partner.gold += flight.gold;
      this.recordGoldEarned(origin, flight.gold);
      this.recordGoldEarned(partner, flight.gold);
      if (origin.id === PLAYER_ID || partner.id === PLAYER_ID) {
        this.pushEvent(`✈ Handel lotniczy: +${flight.gold} zł`, 'info');
      }
    }

    if (!dispatch) return;
    if (![...this.factions.values()].some((faction) => faction.airbases.length)) return;
    const destinations = [...this.factions.values()].filter((faction) => faction.tileCount > 0 &&
      (faction.type === 'nation' || faction.type === 'player'))
      .map((faction) => ({ id: faction.id, sites: this.airTradeSites(faction) }));
    for (const origin of this.factions.values()) {
      if (origin.tileCount <= 0) continue;
      for (const base of origin.airbases) {
        if (activeBases.has(base.id) || this.getFactionAt(base.x, base.y)?.id !== origin.id) continue;
        const partners = [];
        for (const { id, sites } of destinations) {
          if (id === origin.id || isFactionTradeBlocked(this, origin.id, id)) continue;
          const site = sites.find((item) => gridDistance(item.x - base.x, item.y - base.y) >= AIR_TRADE_MIN_DISTANCE);
          if (site) partners.push({ id, site });
        }
        if (!partners.length) continue;
        const { id, site } = partners[Math.floor(this.rng() * partners.length)];
        const dx = site.x - base.x;
        const dy = site.y - base.y;
        const distance = gridDistance(dx, dy);
        this.airTradeFlights.push({
          ownerId: origin.id, partnerId: id, airbaseId: base.id,
          x: base.x, y: base.y, targetX: site.x, targetY: site.y, angle: Math.atan2(dy, dx),
          gold: Math.min(AIR_TRADE_MAX_GOLD, Math.round(AIR_TRADE_BASE_GOLD + distance * AIR_TRADE_GOLD_PER_TILE)),
        });
      }
    }
  }

  isShipDetectedByPatrol(observerId, shipOwnerId, x, y) {
    return this.airPatrols.some((plane) => plane.ownerId === observerId && plane.mode === 'patrolling' &&
      (x - plane.targetX) ** 2 + (y - plane.targetY) ** 2 <= PATROL_RADIUS ** 2) &&
      this.naval.isHostileShipForPatrol(this, observerId, shipOwnerId);
  }

  importAirPatrols(records) {
    this.airPatrols = [];
    if (!Array.isArray(records)) return;
    for (const plane of records) {
      const faction = this.factions.get(plane?.ownerId);
      const base = faction?.airbases.find((airbase) => airbase.id === plane.airbaseId);
      if (!base || this.getFactionAt(base.x, base.y)?.id !== plane.ownerId ||
          !['outbound', 'patrolling', 'returning'].includes(plane.mode) ||
          ![plane.x, plane.y, plane.targetX, plane.targetY, plane.angle, plane.phase, plane.scanElapsed].every(Number.isFinite) ||
          plane.targetX < 0 || plane.targetX >= this.width || plane.targetY < 0 || plane.targetY >= this.height ||
          plane.scanElapsed < 0 || plane.scanElapsed >= 1) continue;
      if (this.airPatrols.filter((active) => active.airbaseId === base.id).length >= AIRBASE_MAX_PLANES) continue;
      this.airPatrols.push({ ...plane });
    }
  }

  getMilitaryBaseFrontBonus(faction, { x, y }) {
    const radiusSq = MILITARY_BASE_RADIUS ** 2;
    const count = this.getActiveMilitaryBases(faction).filter((base) =>
      (x - base.x) ** 2 + (y - base.y) ** 2 <= radiusSq
    ).length;
    return Math.min(count, MILITARY_BASE_MAX_STACK) * MILITARY_BASE_BONUS;
  }

  getMilitaryBaseRegenBonus(faction) {
    if (faction.militaryBases.length === 0 || faction.tileCount === 0) return 0;
    const bases = this.getActiveMilitaryBases(faction);
    const radiusSq = MILITARY_BASE_RADIUS ** 2;
    let coveredTiles = 0;

    // Ludność jest wspólna dla frakcji. Ważymy premię udziałem jej pól objętych zasięgiem.
    for (const [i, base] of bases.entries()) {
      const minX = Math.max(0, base.x - MILITARY_BASE_RADIUS);
      const maxX = Math.min(this.width - 1, base.x + MILITARY_BASE_RADIUS);
      const minY = Math.max(0, base.y - MILITARY_BASE_RADIUS);
      const maxY = Math.min(this.height - 1, base.y + MILITARY_BASE_RADIUS);
      for (let y = minY; y <= maxY; y += 1) {
        const heightSq = (y - base.y) ** 2;
        for (let x = minX; x <= maxX; x += 1) {
          if (this.ownerGrid[y * this.width + x] !== faction.id ||
              (x - base.x) ** 2 + heightSq > radiusSq) continue;
          let previousCoverage = 0;
          for (let j = 0; j < i; j += 1) {
            if ((x - bases[j].x) ** 2 + (y - bases[j].y) ** 2 <= radiusSq) previousCoverage += 1;
          }
          if (previousCoverage < MILITARY_BASE_MAX_STACK) coveredTiles += 1;
        }
      }
    }
    return MILITARY_BASE_REGEN_BONUS * coveredTiles / faction.tileCount;
  }

  isSpotClearOfFactionBuildings(faction, gx, gy, buildingType = 'city', relaxed = false) {
    const isFort = buildingType === 'fort';
    const isMilitaryBase = buildingType === 'militaryBase';
    const otherDist = isMilitaryBase ? MILITARY_BASE_MIN_DIST : isFort
      ? (relaxed ? FORT_RELAXED_DIST : FORT_MIN_SPACING_OTHER)
      : (relaxed ? BUILD_RELAXED_DIST : BUILDING_MIN_SPACING);
    const fortDist = isMilitaryBase ? MILITARY_BASE_MIN_DIST
      : relaxed ? FORT_RELAXED_DIST : (isFort ? FORT_MIN_SPACING_FORT : FORT_MIN_SPACING_OTHER);
    const otherDistSq = otherDist ** 2;
    const fortDistSq = fortDist ** 2;

    const isTooClose = (building) => (gx - building.x) ** 2 + (gy - building.y) ** 2 < otherDistSq;
    const checkBuildings = (owner) => {
      if (
        (owner.capital && isTooClose(owner.capital)) ||
        (owner.historicalCap && isTooClose(owner.historicalCap))
      ) {
        return { ok: false, message: 'Zbyt blisko Stolicy', requiredDist: otherDist };
      }
      if (owner.cities.some(isTooClose) || owner.grandCities?.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko innego Miasta', requiredDist: otherDist };
      }
      for (const b of owner.forts) {
        if ((gx - b.x) ** 2 + (gy - b.y) ** 2 < fortDistSq) {
          return { ok: false, message: 'Zbyt blisko innego Fortu', requiredDist: fortDist };
        }
      }
      if (owner.factories.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko innej Fabryki', requiredDist: otherDist };
      }
      if (owner.farms.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko innego Gospodarstwa', requiredDist: otherDist };
      }
      if (owner.ports?.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko innego Portu', requiredDist: otherDist };
      }
      if (owner.militaryBases.some((base) => (gx - base.x) ** 2 + (gy - base.y) ** 2 < MILITARY_BASE_MIN_DIST ** 2)) {
        return { ok: false, message: 'Zbyt blisko Bazy wojskowej', requiredDist: MILITARY_BASE_MIN_DIST };
      }
      if (owner.airbases.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko Lotniska', requiredDist: otherDist };
      }
      if (owner.radars.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko Radaru', requiredDist: otherDist };
      }
      if (owner.silos.some(isTooClose) || owner.samSites.some(isTooClose)) {
        return { ok: false, message: 'Zbyt blisko Silosu lub SAM', requiredDist: otherDist };
      }
      return null;
    };

    const ownConflict = checkBuildings(faction);
    if (ownConflict) return ownConflict;
    for (const owner of this.factions.values()) {
      if (owner === faction || owner.tileCount <= 0) continue;
      const conflict = checkBuildings(owner);
      if (conflict) return conflict;
    }
    return { ok: true };
  }

  isEnemyMineRevealed(factionId, idx) {
    const mineOwnerId = this.mines.get(idx);
    const faction = this.factions.get(factionId);
    if (!mineOwnerId || mineOwnerId === factionId || this.ownerGrid?.[idx] !== mineOwnerId ||
        !faction || !getTechModifiers(faction.techs).canDisarmMines ||
        this.diplomacy.isAllied(factionId, mineOwnerId, this.elapsedSeconds)) return false;

    const x = idx % this.width;
    const y = Math.floor(idx / this.width);
    const r = SAPPER_REVEAL_RANGE;
    for (let gy = Math.max(0, y - r); gy <= Math.min(this.height - 1, y + r); gy += 1) {
      for (let gx = Math.max(0, x - r); gx <= Math.min(this.width - 1, x + r); gx += 1) {
        if (this.ownerGrid[gy * this.width + gx] === factionId && (gx - x) ** 2 + (gy - y) ** 2 <= r ** 2) return true;
      }
    }
    return false;
  }

  disarmMine(factionId, idx) {
    try {
      if (!this.active || this.hasMatchEnded() || !this.isEnemyMineRevealed(factionId, idx)) {
        return { ok: false, message: 'Mina jest poza zasięgiem Saperów' };
      }
      const faction = this.factions.get(factionId);
      if (faction.gold < MINE_DISARM_COST) return { ok: false, message: 'Rozbrojenie miny kosztuje 150 zł' };
      this.mines.delete(idx);
      faction.gold -= MINE_DISARM_COST;
      if (factionId === PLAYER_ID) this.pushEvent('Saperzy rozbroili minę.', 'info');
      return { ok: true };
    } catch (error) {
      console.error('Nie udało się rozbroić miny.', error);
      return { ok: false, message: 'Nie udało się rozbroić miny' };
    }
  }

  detonateMineAt(idx, attackerId) {
    if (this.mines.size === 0) return false;
    const ownerId = this.mines.get(idx);
    if (ownerId === undefined || ownerId === attackerId ||
        this.diplomacy.isAllied(ownerId, attackerId, this.elapsedSeconds)) return false;

    try {
      this.mines.delete(idx);
      const x = idx % this.width;
      const y = Math.floor(idx / this.width);
      for (let dy = -MINE_BLAST_RADIUS; dy <= MINE_BLAST_RADIUS; dy += 1) {
        const gy = y + dy;
        if (gy < 0 || gy >= this.height) continue;
        for (let dx = -MINE_BLAST_RADIUS; dx <= MINE_BLAST_RADIUS; dx += 1) {
          const gx = x + dx;
          if (gx < 0 || gx >= this.width || dx * dx + dy * dy > MINE_BLAST_RADIUS ** 2) continue;
          const cell = gy * this.width + gx;
          if (this.mapData.grid[cell] !== TERRAIN.WATER) this.claimPixel(cell, 0);
        }
      }
      this.mineBlasts.push({ x, y, age: 0, duration: MINE_FLASH_DURATION_SEC });
      this.pushEvent('💥 Mina!', 'warning');
      return true;
    } catch (error) {
      console.error('Nie udało się rozliczyć wybuchu miny.', error);
      return false;
    }
  }

  canBuildStructure(factionId, rawType, gridX, gridY, { snap = false } = {}) {
    try {
      if (!this.active || !this.ownerGrid) {
        return { ok: false, message: 'Mecz nie jest aktywny' };
      }
      const faction = this.factions.get(factionId);
      if (!faction) return { ok: false, message: 'Nieznana frakcja' };

      const type = rawType;
      const techLock = this.getBuildingTechLock(faction, type);
      if (techLock) return { ok: false, reason: 'tech-locked', message: techLock };
      if (type === 'mine') {
        if (faction.type !== 'player') return { ok: false, message: 'Miny może stawiać tylko gracz' };
        const x = Math.floor(gridX);
        const y = Math.floor(gridY);
        const idx = y * this.width + x;
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= this.width || y >= this.height ||
            this.ownerGrid[idx] !== factionId || this.mapData.grid[idx] === TERRAIN.WATER) {
          return { ok: false, reason: 'territory', message: 'Poza terytorium' };
        }
        if (this.isFalloutAt(x, y)) return { ok: false, reason: 'fallout', message: 'Teren skażony — budowa zablokowana' };
        if (this.mines.has(idx)) return { ok: false, reason: 'occupied', message: 'Tu już jest mina' };
        if (this.getBuildingCountForFaction(faction, type) >= MAX_MINES_PER_FACTION) {
          return { ok: false, reason: 'limit', message: 'Limit min' };
        }
        const cost = this.getBuildingCostForFaction(faction, type);
        if (faction.gold < cost) return { ok: false, reason: 'gold', message: 'Za mało złota' };
        return { ok: true, x, y, cost };
      }
      const isCapital = type === 'capital';
      const isMilitaryBase = type === 'militaryBase';
      const isAirbase = type === 'airbase';
      const isStrategic = type === 'silo' || type === 'sam';
      if (!isCapital && !isMilitaryBase && !isAirbase && !isStrategic && type !== 'radar' && !Object.hasOwn(BUILDING_BASE_COSTS, type)) {
        return { ok: false, message: 'Nieznany typ budynku' };
      }
      if (isStrategic) {
        const message = this.getStrategicBuildingLock(faction, type);
        if (message) return { ok: false, reason: 'tech-locked', message };
      }
      if (isAirbase && !this.getMilitaryBaseUnlocks(faction).canBuildAirfield) {
        return { ok: false, reason: 'requires-military-base', message: 'Lotnisko wymaga Bazy wojskowej' };
      }
      const atLimit = isCapital
        ? Boolean(faction.capital)
        : this.getBuildingCountForFaction(faction, type) >= this.getBuildingLimitForFaction(faction, type);
      if (atLimit) return { ok: false, reason: 'limit', message: 'Limit budynków' };

      const cost = isCapital ? CAPITAL_REQ_GOLD : this.getBuildingCostForFaction(faction, type);
      if (faction.gold < cost) return { ok: false, reason: 'gold', message: 'Za mało złota' };
      if (isCapital && !this.canFactionFoundCapital(faction)) {
        return {
          ok: false,
          message: `Wymagane: ${this.capitalReqTiles} pól, ${formatGold(CAPITAL_REQ_GOLD)} złota i min. ${CAPITAL_REQ_MIN_CITIES} Miasta`,
        };
      }

      const gx = Math.floor(gridX);
      const gy = Math.floor(gridY);
      const { width, height, ownerGrid } = this;
      const checkSpot = (x, y, relaxed) => {
        if (x < 0 || x >= width || y < 0 || y >= height || ownerGrid[y * width + x] !== factionId) {
          return { ok: false, reason: 'territory', message: 'Poza terytorium' };
        }
        if (type === 'port' && !isCoastalLandCell(this.mapData.grid, width, height, x, y)) {
          return { ok: false, reason: 'requires-coast', message: 'Port wymaga wybrzeża' };
        }
        if (this.isFalloutAt(x, y)) return { ok: false, reason: 'fallout', message: 'Teren skażony — budowa zablokowana' };
        if (type === 'radar') {
          const occupied = (site) => site?.x === x && site.y === y;
          if (occupied(faction.capital) || MISSILE_BUILDING_GROUPS.some((group) => faction[group].some(occupied))) {
            return { ok: false, reason: 'spacing', message: 'Na tym polu stoi już budynek' };
          }
          return { ok: true, x, y, cost, relaxed };
        }
        const spacing = this.isSpotClearOfFactionBuildings(faction, x, y, type, relaxed);
        return spacing.ok
          ? { ok: true, x, y, cost, relaxed }
          : { ok: false, reason: 'spacing', message: 'Za blisko budynku', requiredDist: spacing.requiredDist };
      };

      const exact = checkSpot(gx, gy, false);
      if (exact.ok || exact.reason === 'fallout' || !snap || !Number.isFinite(gx) || !Number.isFinite(gy)) return exact;
      for (const offset of BUILD_SNAP_OFFSETS) {
        const candidate = checkSpot(gx + offset.x, gy + offset.y, false);
        if (candidate.ok) return candidate;
      }
      if (isMilitaryBase) return exact;
      const relaxedExact = checkSpot(gx, gy, true);
      if (relaxedExact.ok) return relaxedExact;
      for (const offset of BUILD_SNAP_OFFSETS) {
        const candidate = checkSpot(gx + offset.x, gy + offset.y, true);
        if (candidate.ok) return candidate;
      }
      return relaxedExact;
    } catch (error) {
      console.error('Nie udało się sprawdzić miejsca budowy.', error);
      return { ok: false, message: 'Nie udało się sprawdzić miejsca budowy' };
    }
  }

  buildStructureForFaction(factionId, rawType, gridX, gridY, options) {
    if (rawType === 'capital') return this.foundCapitalForFaction(factionId, gridX, gridY, options);
    const placement = this.canBuildStructure(factionId, rawType, gridX, gridY, options);
    if (!placement.ok) return placement;
    const { x: gx, y: gy, cost } = placement;
    const faction = this.factions.get(factionId);
    const type = rawType;

    faction.gold -= cost;
    if (type === 'mine') {
      this.mines.set(gy * this.width + gx, factionId);
      return { ok: true, building: { type, x: gx, y: gy }, cost };
    }
    const record = {
      id: `${type}-${this.nextBuildingId++}`,
      type,
      x: gx,
      y: gy,
    };
    if (Object.hasOwn(faction.constructed, type)) faction.constructed[type] += 1;

    if (type === 'city') {
      record.name = `Miasto #${faction.cities.length + 1}`;
      record.isGrandCity = false;
      record.resourceMultiplier = 1.0;
      faction.cities.push(record);
      this.railways.onNewStationBuilt(this, gx, gy, 'city');
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        const nextBonus = Math.round(CITY_POP_BONUS / (1 + (faction.cities.length - 1) * 0.28));
        this.pushEvent(`Zbudowano ${record.name} (+${formatTroops(nextBonus)} maxPop).`, 'city');
      }
    } else if (type === 'fort') {
      record.name = `Fort #${faction.forts.length + 1}`;
      record.enemiesStopped = 0;
      record.lastFiredAt = -999;
      record.lastDamageTextAt = -999;
      record.pendingBlockedDmg = 0;
      faction.forts.push(record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent(
          `Wzniesiono ${record.name} (-50% tempa i 2.3× straty wroga w zasięgu).`,
          'city'
        );
      }
    } else if (type === 'militaryBase') {
      record.name = 'Baza wojskowa';
      faction.militaryBases.push(record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent('Zbudowano Bazę wojskową.', 'city');
      }
    } else if (type === 'airbase') {
      record.name = 'Lotnisko';
      faction.airbases.push(record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent('Zbudowano Lotnisko. Otwórz rozkazy lotnicze PPM na własnym terenie.', 'city');
      }
    } else if (type === 'silo' || type === 'sam') {
      record.name = type === 'silo' ? 'Silos rakietowy' : 'Baza Antyrakietowa';
      record.readyAt = 0;
      (type === 'silo' ? faction.silos : faction.samSites).push(record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent(`Ukończono budowę: ${record.name}.`, 'city');
      }
    } else if (type === 'radar') {
      record.name = 'Radar';
      faction.radars.push(record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent('Zbudowano Radar.', 'city');
      }
    } else if (type === 'farm') {
      record.name = 'Gospodarstwo';
      record.level = 1;
      faction.farms.push(record);
      this.railways.connectFactory(this, faction, record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        this.pushEvent('Zbudowano Gospodarstwo Poz. I.', 'city');
      }
    } else if (type === 'factory') {
      record.name = `Fabryka #${faction.factories.length + 1}`;
      faction.factories.push(record);
      const tracksPlanned = this.railways.connectFactory(this, faction, record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        const railNote =
          tracksPlanned > 0
            ? `lokalna kolej: ${tracksPlanned} ${tracksPlanned === 1 ? 'trasa' : 'trasy'}`
            : 'brak stacji w zasięgu lokalnym';
        this.pushEvent(`Zbudowano ${record.name} (${railNote}).`, 'city');
      }
    } else if (type === 'port') {
      record.name = `Port #${faction.ports.length + 1}`;
      faction.ports.push(record);
      const routesPlanned = this.naval.onPortBuilt(this, faction, record);
      if (factionId === PLAYER_ID) {
        this.stats.buildingsBuilt += 1;
        const seaNote =
          routesPlanned > 0
            ? `handel morski: ${routesPlanned} ${routesPlanned === 1 ? 'szlak' : 'szlaki'}, +35% desantów`
            : '+35% prędkości pobliskich desantów';
        this.pushEvent(`⚓ Zbudowano ${record.name} (${seaNote}).`, 'city');
      }
    }

    this.recomputeFactionStats(faction);
    return { ok: true, building: record, cost };
  }

  buildPlayerCity(gridX, gridY) {
    return this.buildStructureForFaction(PLAYER_ID, 'city', gridX, gridY);
  }

  buildPlayerFort(gridX, gridY) {
    return this.buildStructureForFaction(PLAYER_ID, 'fort', gridX, gridY);
  }

  buildPlayerFactory(gridX, gridY) {
    return this.buildStructureForFaction(PLAYER_ID, 'factory', gridX, gridY);
  }

  buildPlayerFarm(gridX, gridY) {
    return this.buildStructureForFaction(PLAYER_ID, 'farm', gridX, gridY);
  }

  getFarmUpgradeInfo(factionId, farmId) {
    const faction = this.factions.get(factionId);
    const farm = faction?.farms.find((building) => building.id === farmId);
    if (!this.active || this.hasMatchEnded() || !farm || this.getFactionAt(farm.x, farm.y)?.id !== factionId) {
      return { ok: false, message: 'Gospodarstwo jest poza twoim terytorium' };
    }
    const converting = farm.level === FARM_REGEN_BONUS.length;
    const cost = converting ? FARM_TO_FACTORY_COST : FARM_UPGRADE_COSTS[farm.level - 1];
    const regenBonus = FARM_REGEN_BONUS[farm.level - 1];
    const share = regenBonus / (1 + faction.farmRegenBonus);
    const info = {
      farm, cost, converting, regenBonus, nextRegenBonus: FARM_REGEN_BONUS[farm.level] ?? 0,
      extraSoldiers: faction.soldierGrowthPerSec * share,
      extraWorkers: (faction.growthPerSec - faction.soldierGrowthPerSec) * share,
      grainRoutes: this.railways.countFactoryTracks(farm.id, 'grain'),
    };
    if (this.isFalloutAt(farm.x, farm.y)) return { ...info, ok: false, message: 'Teren skażony' };
    const techLock = converting && this.getBuildingTechLock(faction, 'factory');
    if (techLock) return { ...info, ok: false, message: techLock };
    if (converting && this.getBuildingCountForFaction(faction, 'factory') >= this.getBuildingLimitForFaction(faction, 'factory')) {
      return { ...info, ok: false, message: 'Osiągnięto limit Fabryk' };
    }
    if (faction.gold < cost) return { ...info, ok: false, message: `Wymagane ${formatGold(cost)} zł` };
    return { ...info, ok: true };
  }

  upgradeFarm(factionId, farmId) {
    try {
      const info = this.getFarmUpgradeInfo(factionId, farmId);
      if (!info.ok) return info;
      const faction = this.factions.get(factionId);
      const { farm, cost, converting } = info;
      if (converting) {
        const { id, x, y } = farm;
        const factory = { id, type: 'factory', x, y, name: `Fabryka #${faction.factories.length + 1}` };
        this.railways.removeFactory(id);
        faction.farms.splice(faction.farms.indexOf(farm), 1);
        faction.factories.push(factory);
        faction.constructed.factory += 1;
        faction.gold -= cost;
        this.railways.connectFactory(this, faction, factory);
        this.recomputeFactionStats(faction);
        if (factionId === PLAYER_ID) this.pushEvent('Przekształcono Gospodarstwo w Fabrykę.', 'city');
        return { ok: true, building: factory, cost };
      }

      faction.gold -= cost;
      farm.level += 1;
      this.recomputeFactionStats(faction);
      if (factionId === PLAYER_ID) this.pushEvent(`Ulepszono Gospodarstwo do Poz. ${farm.level === 2 ? 'II' : 'III'}.`, 'city');
      return { ok: true, building: farm, cost };
    } catch (error) {
      console.error('Nie udało się rozbudować Gospodarstwa.', error);
      return { ok: false, message: 'Nie udało się rozbudować Gospodarstwa' };
    }
  }

  buildPlayerPort(gridX, gridY) {
    return this.buildStructureForFaction(PLAYER_ID, 'port', gridX, gridY);
  }

  /**
   * Zakłada Stolicę dla dowolnej frakcji (Gracza lub Nacji AI) na równych, wysokich zasadach:
   * min. `capitalReqTiles` pól (2800–4500), 4200 złota oraz co najmniej 2 Zwykłe Miasta.
   */
  foundCapitalForFaction(factionId, gridX, gridY, options) {
    if (!this.mapData) return { ok: false, message: 'Mecz nie jest aktywny' };
    const placement = this.canBuildStructure(factionId, 'capital', gridX, gridY, options);
    if (!placement.ok) return placement;
    const { x: gx, y: gy } = placement;
    const faction = this.factions.get(factionId);

    faction.gold = Math.max(0, faction.gold - CAPITAL_REQ_GOLD);

    let landmarkName = 'Wielka Cytadela';
    let modelType = 'fortress_citadel';
    let landmarkId = 'regional-citadel';
    let originalCapId = null;

    const landmark = this.findCapitalLandmark(gx, gy);
    if (landmark) {
      if (!landmark.isRegionalFallback) this.usedLandmarkIds.add(landmark.id);
      landmarkName = landmark.landmark || landmark.name;
      modelType = landmark.modelType;
      landmarkId = landmark.landmarkId || landmark.id;
      originalCapId = landmark.landmarkId ? landmark.id : null;
    }

    faction.capital = {
      x: gx,
      y: gy,
      name: factionId === PLAYER_ID ? landmarkName : `Stolica ${faction.name}`,
      landmarkId,
      landmarkName,
      modelType,
      originalCapId,
    };
    faction.capitalId = landmarkId;

    this.railways.onNewStationBuilt(this, gx, gy, 'capital');
    this.recomputeFactionStats(faction);

    if (factionId === PLAYER_ID) {
      this.stats.buildingsBuilt += 1;
      this.pushEvent(
        `Założono Stolicę: ${faction.capital.landmarkName} (odblokowano Drzewko Badań)!`,
        'capital'
      );
    } else {
      this.pushEvent(`🏛 ${faction.name} założyła Stolicę (${landmarkName})!`, 'info');
    }

    return { ok: true, capital: faction.capital };
  }

  foundPlayerCapital(gridX, gridY) {
    return this.foundCapitalForFaction(PLAYER_ID, gridX, gridY);
  }

  /**
   * Pomocniki dla AI Nacji do wybierania miejsca na Miasta i Forty bez skanowania mapy.
   */
  findInteriorSpotForFaction(faction, attempts = 14, buildingType = 'city') {
    const centroid = this.getStrategicCentroid(faction);
    if (!centroid) return null;
    const spread = Math.max(10, Math.sqrt(faction.tileCount) * 0.45);
    for (let i = 0; i < attempts; i += 1) {
      const gx = Math.round(centroid.x + (this.rng() - 0.5) * spread * 2);
      const gy = Math.round(centroid.y + (this.rng() - 0.5) * spread * 2);
      if (gx < 2 || gx >= this.width - 2 || gy < 2 || gy >= this.height - 2) continue;
      if (this.ownerGrid[gy * this.width + gx] !== faction.id) continue;
      if (!this.isFalloutAt(gx, gy) && this.isSpotClearOfFactionBuildings(faction, gx, gy, buildingType).ok) {
        return { x: gx, y: gy };
      }
    }
    return null;
  }

  findBorderFortSpotForFaction(faction) {
    const border = faction.borderList;
    if (border.length === 0) return null;
    const w = this.width;
    for (let i = 0; i < 12; i += 1) {
      const idx = border[Math.floor(this.rng() * border.length)];
      const gx = idx % w;
      const gy = (idx - gx) / w;
      if (this.isSpotClearOfFactionBuildings(faction, gx, gy, 'fort').ok) {
        return { x: gx, y: gy };
      }
    }
    return null;
  }

  findCoastalPortSpotForFaction(faction) {
    const border = faction.borderList;
    const w = this.width;
    const h = this.height;
    const grid = this.mapData?.grid;
    if (!grid) return null;

    if (border.length > 0) {
      const tries = Math.min(28, border.length);
      for (let i = 0; i < tries; i += 1) {
        const idx = border[Math.floor(this.rng() * border.length)];
        const gx = idx % w;
        const gy = (idx - gx) / w;
        if (
          isCoastalLandCell(grid, w, h, gx, gy, 2) &&
          this.isSpotClearOfFactionBuildings(faction, gx, gy, 'port').ok
        ) {
          return { x: gx, y: gy };
        }
      }
    }

    const centroid = this.getStrategicCentroid(faction);
    if (!centroid) return null;
    const spread = Math.max(14, Math.sqrt(faction.tileCount) * 0.75);
    for (let i = 0; i < 20; i += 1) {
      const gx = Math.round(centroid.x + (this.rng() - 0.5) * spread * 2);
      const gy = Math.round(centroid.y + (this.rng() - 0.5) * spread * 2);
      if (gx < 2 || gx >= w - 2 || gy < 2 || gy >= h - 2) continue;
      if (this.ownerGrid[gy * w + gx] !== faction.id) continue;
      if (
        isCoastalLandCell(grid, w, h, gx, gy, 2) &&
        this.isSpotClearOfFactionBuildings(faction, gx, gy, 'port').ok
      ) {
        return { x: gx, y: gy };
      }
    }
    return null;
  }

  /**
   * Zwraca pełne dane aktywnej obrony Fortu lub Garnizonu Miasta dla pola (x, y).
   * Forty NIGDY się nie sumują — działa wyłącznie jeden najbliższy Fort (lub centralna twierdza Garnizonu).
   */
  getFortDefenseInfoAt(defender, x, y) {
    if (!defender) {
      return { mult: 1.0, slowMult: 1.0, source: null, fromX: x, fromY: y, isGarrison: false };
    }

    if (defender.type === 'resource_guard') {
      return { mult: RESOURCE_GUARD_DEFENSE, slowMult: 1.16, source: null, fromX: x, fromY: y, isGarrison: false };
    }
    if (defender.type === 'garrison') {
      const r = (defender.homeRadius || 15) + 3;
      const dx = x - defender.homeX;
      const dy = y - defender.homeY;
      if (dx * dx + dy * dy <= r * r) {
        return {
          mult: GARRISON_FACTION_CONFIG.defenseMultiplier,
          slowMult: GARRISON_FACTION_CONFIG.slowMultiplier,
          source: defender,
          fromX: defender.homeX,
          fromY: defender.homeY,
          isGarrison: true,
        };
      }
    }

    if (!defender.forts || defender.forts.length === 0) {
      return { mult: 1.0, slowMult: 1.0, source: null, fromX: x, fromY: y, isGarrison: false };
    }

    const mods = getTechModifiers(defender.techs);
    const radius = FORT_BASE_RADIUS * mods.fortRangeMult;
    const radiusSq = radius * radius;
    let closestFort = null;
    let closestDistSq = Infinity;

    for (let i = 0; i < defender.forts.length; i += 1) {
      const f = defender.forts[i];
      const dx = x - f.x;
      const dy = y - f.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= radiusSq && d2 < closestDistSq) {
        closestDistSq = d2;
        closestFort = f;
      }
    }

    if (closestFort) {
      return {
        mult: mods.fortDamageMult,
        slowMult: mods.fortSlowMult,
        source: closestFort,
        fromX: closestFort.x,
        fromY: closestFort.y,
        isGarrison: false,
      };
    }

    return { mult: 1.0, slowMult: 1.0, source: null, fromX: x, fromY: y, isGarrison: false };
  }

  getFortDefenseMultiplierAt(defender, x, y) {
    return this.getFortDefenseInfoAt(defender, x, y).mult;
  }

  emitCombatTracer(fromX, fromY, toX, toY, isGarrison = false) {
    this.combatTracers.push({
      id: this.nextTracerId++,
      fromX,
      fromY,
      toX,
      toY,
      age: 0,
      duration: 0.24,
      color: isGarrison ? '#fde047' : '#fb923c',
      isGarrison,
    });
    if (this.combatTracers.length > 32) {
      this.combatTracers.shift();
    }
  }

  /**
   * Obsługa przejęcia/zniszczenia wrogiego budynku lub Stolicy na polu (x, y) z czytelnymi logami
   * i natychmiastowym przeliczeniem statystyk obu frakcji.
   */
  handleBuildingCaptureAt(x, y, attacker, defender) {
    let statsChanged = false;

    for (const sites of [defender.silos, defender.samSites]) {
      const index = sites.findIndex((site) => site.x === x && site.y === y);
      if (index < 0) continue;
      const [site] = sites.splice(index, 1);
      statsChanged = true;
      if (defender.id === PLAYER_ID) this.pushEvent(`Utracono budynek: ${site.name}.`, 'warning');
    }

    for (let i = defender.farms.length - 1; i >= 0; i -= 1) {
      const farm = defender.farms[i];
      if (farm.x !== x || farm.y !== y) continue;
      defender.farms.splice(i, 1);
      attacker.farms.push(farm);
      this.railways.removeFactory(farm.id);
      this.railways.connectFactory(this, attacker, farm);
      statsChanged = true;
      if (attacker.id === PLAYER_ID) this.pushEvent(`Przejęto Gospodarstwo od ${defender.name}!`, 'city');
      else if (defender.id === PLAYER_ID) this.pushEvent(`Utracono Gospodarstwo (${attacker.name}).`, 'warning');
    }

    const radarIndex = defender.radars.findIndex((radar) => radar.x === x && radar.y === y);
    if (radarIndex !== -1) {
      defender.radars.splice(radarIndex, 1);
      statsChanged = true;
      if (defender.id === PLAYER_ID) this.pushEvent('Utracono Radar.', 'warning');
    }

    const airbaseIndex = defender.airbases.findIndex((airbase) => airbase.x === x && airbase.y === y);
    if (airbaseIndex !== -1) {
      const [airbase] = defender.airbases.splice(airbaseIndex, 1);
      this.airPatrols = this.airPatrols.filter((plane) => plane.airbaseId !== airbase.id);
      statsChanged = true;
      if (defender.id === PLAYER_ID) this.pushEvent('Utracono Lotnisko.', 'warning');
    }

    const baseIndex = defender.militaryBases.findIndex((base) => base.x === x && base.y === y);
    if (baseIndex !== -1) {
      defender.militaryBases.splice(baseIndex, 1);
      statsChanged = true;
      if (attacker.id === PLAYER_ID) this.pushEvent('Zniszczono wrogą Bazę wojskową.', 'info');
      if (defender.id === PLAYER_ID) this.pushEvent(`Utracono Bazę wojskową (${attacker.name}).`, 'warning');
    }

    // 1. Zniszcz wrogie Forty w punkcie przejęcia
    for (let i = defender.forts.length - 1; i >= 0; i -= 1) {
      const b = defender.forts[i];
      if (Math.abs(b.x - x) <= 2 && Math.abs(b.y - y) <= 2) {
        defender.forts.splice(i, 1);
        statsChanged = true;
        if (attacker.id === PLAYER_ID) {
          this.pushEvent(`Zniszczono wrogi Fort (${defender.name})!`, 'info');
        } else if (defender.id === PLAYER_ID) {
          this.pushEvent(`Stracono ${b.name} na rzecz ${attacker.name}!`, 'warning');
        }
      }
    }

    // 2. Przejmij wrogie Miasta
    for (let i = defender.cities.length - 1; i >= 0; i -= 1) {
      const b = defender.cities[i];
      if (Math.abs(b.x - x) <= 2 && Math.abs(b.y - y) <= 2) {
        defender.cities.splice(i, 1);
        attacker.cities.push(b);
        statsChanged = true;
        if (attacker.id === PLAYER_ID) {
          this.pushEvent(`Przejęto Miasto od ${defender.name}!`, 'city');
        } else if (defender.id === PLAYER_ID) {
          this.pushEvent(`Utracono Miasto (${b.name}) na rzecz ${attacker.name}!`, 'warning');
        }
      }
    }

    // 3. Przejmij wrogie Fabryki i przepnij ich lokalną sieć kolejową pod nowego właściciela
    for (let i = defender.factories.length - 1; i >= 0; i -= 1) {
      const b = defender.factories[i];
      if (Math.abs(b.x - x) <= 2 && Math.abs(b.y - y) <= 2) {
        defender.factories.splice(i, 1);
        attacker.factories.push(b);
        this.railways.removeFactory(b.id);
        this.railways.connectFactory(this, attacker, b);
        statsChanged = true;
        if (attacker.id === PLAYER_ID) {
          this.pushEvent(`Przejęto Fabrykę od ${defender.name}!`, 'city');
        } else if (defender.id === PLAYER_ID) {
          this.pushEvent(`Utracono Fabrykę (${b.name}) na rzecz ${attacker.name}!`, 'warning');
        }
      }
    }

    // 3B. Przejmij wrogie Porty i przepnij ich szlaki handlu morskiego
    if (defender.ports && defender.ports.length > 0) {
      for (let i = defender.ports.length - 1; i >= 0; i -= 1) {
        const b = defender.ports[i];
        if (Math.abs(b.x - x) <= 2 && Math.abs(b.y - y) <= 2) {
          defender.ports.splice(i, 1);
          attacker.ports.push(b);
          this.railways.removeFactory(b.id, 'port');
          this.naval.removePort(b.id);
          this.naval.onPortBuilt(this, attacker, b);
          statsChanged = true;
          if (attacker.id === PLAYER_ID) {
            this.pushEvent(`⚓ Przejęto Port od ${defender.name}!`, 'city');
          } else if (defender.id === PLAYER_ID) {
            this.pushEvent(`Utracono Port (${b.name}) na rzecz ${attacker.name}!`, 'warning');
          }
        }
      }
    }

    // 4. Przejęcie Stolicy Nacji -> nagroda złota + przejęcie zabytku 2.5D + wpis w logu
    if (
      defender.capital &&
      Math.abs(defender.capital.x - x) <= 3 &&
      Math.abs(defender.capital.y - y) <= 3
    ) {
      const stolenCap = defender.capital;
      defender.capital = null;
      const bounty = NATION_FACTION_CONFIG.capitalBounty;
      attacker.gold += bounty;
      this.recordGoldEarned(attacker, bounty);
      statsChanged = true;

      this.capturedLandmarks.push({
        ownerId: attacker.id,
        x: stolenCap.x,
        y: stolenCap.y,
        id: stolenCap.id,
        landmarkId: stolenCap.landmarkId,
        name: stolenCap.name,
        landmarkName: stolenCap.landmarkName,
        modelType: stolenCap.modelType,
      });

      if (!attacker.grandCities.some((site) => site.x === stolenCap.x && site.y === stolenCap.y)) {
        attacker.grandCities.push({
          ...stolenCap,
          capturedCapital: true,
          integrationUntilTick: this.simTickCount + CAPITAL_INTEGRATION_SEC * SIM_TICK_RATE,
        });
      }

      if (attacker.id === PLAYER_ID) {
        this.pushFloatingText(x, y, `+${formatGold(bounty)} złota (Stolica!)`, '#ffd56b');
        this.pushEvent(
          `Zdobyto stolicę ${defender.name} (${stolenCap.landmarkName})! Nagroda: +${formatGold(bounty)} złota.`,
          'capital'
        );
      } else if (defender.id === PLAYER_ID) {
        this.pushEvent(`ALARM! ${attacker.name} zdobyła Twoją Stolicę!`, 'warning');
      } else if (attacker.type === 'nation' && defender.type === 'nation') {
        this.pushEvent(`⚔ ${attacker.name} zdobyła stolicę ${defender.name}!`, 'info');
      }
    }

    // 4B. Przejęcie historycznego Dużego Miasta od innego właściciela lub Garnizonu
    if (defender.grandCities && defender.grandCities.length > 0) {
      for (let i = defender.grandCities.length - 1; i >= 0; i -= 1) {
        const gc = defender.grandCities[i];
        if (Math.abs(gc.x - x) <= 3 && Math.abs(gc.y - y) <= 3) {
          defender.grandCities.splice(i, 1);
          if (!attacker.grandCities) attacker.grandCities = [];
          gc.integrationUntilTick = this.simTickCount + CAPITAL_INTEGRATION_SEC * SIM_TICK_RATE;
          attacker.grandCities.push(gc);
          statsChanged = true;
          if (attacker.id === PLAYER_ID) {
            this.pushFloatingText(x, y, `🏛 ${gc.name} (${gc.cityBonusLabel})`, '#7dd3fc');
            this.pushEvent(
              `Zdobyto Duże Miasto: ${gc.name} (${gc.cityBonusLabel}) od ${defender.name}!`,
              'capital'
            );
          } else if (defender.id === PLAYER_ID) {
            this.pushEvent(`Utracono Duże Miasto ${gc.name} na rzecz ${attacker.name}!`, 'warning');
          }
        }
      }
    }

    if (
      defender.type === 'garrison' &&
      defender.historicalCap &&
      Math.abs(defender.historicalCap.x - x) <= 3 &&
      Math.abs(defender.historicalCap.y - y) <= 3
    ) {
      this.transferHistoricalGrandCityFromGarrison(attacker, defender, x, y);
      statsChanged = true;
    }

    if (statsChanged) {
      this.recomputeFactionStats(attacker);
      this.recomputeFactionStats(defender);
    }
  }

  transferHistoricalGrandCityFromGarrison(conqueror, garrison, x, y) {
    if (!garrison || !garrison.historicalCap) return false;
    const cap = garrison.historicalCap;
    garrison.historicalCap = null;
    if (!conqueror.grandCities) conqueror.grandCities = [];
    if (!conqueror.grandCities.some((g) => g.id === cap.id)) {
      conqueror.grandCities.push({
        ...cap,
        isHistorical: true,
        integrationUntilTick: this.simTickCount + CAPITAL_INTEGRATION_SEC * SIM_TICK_RATE,
        resourceMultiplier: cap.resourceMultiplier || 1.5,
      });
    }
    const bounty = GARRISON_FACTION_CONFIG.captureBounty;
    conqueror.gold += bounty;
    this.recordGoldEarned(conqueror, bounty);

    if (conqueror.id === PLAYER_ID) {
      this.stats.garrisonsConquered = (this.stats.garrisonsConquered || 0) + 1;
      const bonusNote = cap.cityBonusLabel ? ` (${cap.cityBonusLabel})` : '';
      this.pushFloatingText(x, y, `🏛 ${cap.name} +${formatGold(bounty)}`, '#7dd3fc');
      this.pushEvent(
        `Zdobyto historyczne Duże Miasto: ${cap.name}${bonusNote}! Nagroda: +${formatGold(bounty)} złota.`,
        'capital'
      );
    } else if (conqueror.type === 'nation') {
      this.pushEvent(`🏛 ${conqueror.name} zdobyła metropolię ${cap.name}!`, 'info');
    }
    this.recomputeFactionStats(conqueror);
    return true;
  }

  /**
   * Krok czasu rzeczywistego (stałe ticki 20 Hz z akumulatorem i obsługą prędkości aż do 8×).
   */
  update(dt) {
    if (!this.active || this.paused || this.hasMatchEnded()) return false;
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    const scaledDt = clampedDt * this.speedMultiplier;

    this.updateVisualEffects(clampedDt);
    this.tickAccumulator += scaledDt;
    let ticked = false;
    let steps = 0;
    const maxSteps = Math.max(4, Math.ceil(this.speedMultiplier * 2.5));

    while (this.tickAccumulator >= SIM_TICK_DT && steps < maxSteps) {
      this.tickAccumulator -= SIM_TICK_DT;
      this.stepSimulation(SIM_TICK_DT);
      ticked = true;
      steps += 1;
    }
    return ticked;
  }

  updateVisualEffects(clampedDt) {
    // Aktualizacja unoszących się komunikatów na mapie (czas rzeczywisty — czytelne nawet przy 8×)
    for (let i = this.floatingTexts.length - 1; i >= 0; i -= 1) {
      const ft = this.floatingTexts[i];
      ft.age += clampedDt;
      if (ft.age >= ft.duration) {
        this.floatingTexts.splice(i, 1);
      }
    }

    // Aktualizacja krótkich smug ostrzału Fortów i Garnizonów
    for (let i = this.combatTracers.length - 1; i >= 0; i -= 1) {
      const tr = this.combatTracers[i];
      tr.age += clampedDt;
      if (tr.age >= tr.duration) {
        this.combatTracers.splice(i, 1);
      }
    }

    for (let i = this.mineBlasts.length - 1; i >= 0; i -= 1) {
      const blast = this.mineBlasts[i];
      blast.age += clampedDt;
      if (blast.age >= blast.duration) this.mineBlasts.splice(i, 1);
    }
  }

  startOnlineMatch(mapData, options, localPlayerId) {
    const primary = options.onlinePlayers?.[0];
    const playerNick = primary?.username?.trim() || primary?.nick?.trim() ||
      options.playerNick || `Gracz-${primary?.id ?? PRIMARY_PLAYER_ID}`;
    const playerFlag = normalizePlayerFlag(primary?.flag) ?? options.playerFlag;
    const result = asPlayer(PRIMARY_PLAYER_ID, () => this.startMatch(mapData, { ...options, playerNick, playerFlag }));
    setLocalPlayerId(localPlayerId);
    return result;
  }

  resumeOnlineMatch(payload, mapData, playerCount, localPlayerId, tick) {
    if (!asPlayer(PRIMARY_PLAYER_ID, () => this.loadFromSnapshot(payload, mapData))) return false;
    for (let id = PRIMARY_PLAYER_ID; id <= playerCount; id += 1) {
      if (this.factions.get(id)?.type !== 'player') return false;
    }
    this.onlinePlayerCount = playerCount;
    this.matchResult = this.isPlayerEliminated(localPlayerId) ? 'defeat' : 'none';
    this.onlineWinner = 0;
    this.simTickCount = tick;
    this.aiController.reset(new Map([...this.factions].filter(([id]) => id > playerCount)));
    setLocalPlayerId(localPlayerId);
    return true;
  }

  hasMatchEnded() {
    return this.onlinePlayerCount > 0 ? this.onlineFinished : this.matchResult !== 'none';
  }

  isPlayerEliminated(playerId = PLAYER_ID) {
    return this.onlinePlayerCount > 0 && this.factions.get(playerId)?.tileCount === 0;
  }

  applyOnlineCommand({ playerId, type, payload }) {
    const faction = this.factions.get(playerId);
    if (!faction || faction.type !== 'player' || faction.tileCount <= 0 || this.onlineFinished) {
      return { ok: false, message: 'Ta frakcja nie może już wydawać poleceń.' };
    }

    const { action, args } = payload;
    const rejected = () => ({ ok: false, message: 'Nie można wykonać tego polecenia.' });
    try {
      return asPlayer(playerId, () => {
        switch (`${type}:${action}`) {
          case 'attack:launch': return this.launchAttackForFaction(playerId, ...args);
          case 'attack:cancel':
            return this.attacks.some((attack) => attack.id === args[0] && attack.attackerId === playerId)
              ? this.cancelAttack(args[0]) : rejected();
          case 'attack:cancelTransport':
            return this.naval.transports.some((transport) => transport.id === args[0] && transport.ownerId === playerId)
              ? this.cancelNavalTransport(args[0]) : rejected();
          case 'attack:airdrop': return this.launchAirAssault(playerId, args[0], args[1], 'drop', args[2]);
          case 'attack:patrol': return this.launchAirPatrol(playerId, ...args);
          case 'attack:deployShip': return this.naval.deployDefenseShip(this, playerId, ...args);
          case 'build:place': return this.buildStructureForFaction(playerId, ...args, { snap: true });
          case 'build:research': return this.unlockTechForFaction(playerId, ...args);
          case 'build:city': return this.upgradeCityToGrandCity(playerId, ...args);
          case 'build:farm': return this.upgradeFarm(playerId, ...args);
          case 'build:ship': return this.naval.buildDefenseShip(this, playerId, ...args);
          case 'build:disarm': return this.disarmMine(playerId, ...args);
          case 'build:ratio':
            this.setPlayerSoldierRatio(args[0]);
            return { ok: true };
          case 'diplomacy:propose_alliance': return this.proposeAllianceToNation(...args);
          case 'diplomacy:break_alliance': return this.breakAllianceWithNation(...args);
          case 'diplomacy:send_troops': return this.sendTroopsToNation(...args);
          case 'diplomacy:send_gold': return this.sendGoldToNation(...args);
          case 'diplomacy:toggle_embargo': return this.toggleEmbargoWithNation(...args);
          case 'diplomacy:quick_chat': return this.sendQuickChatToNation(...args);
          case 'diplomacy:respond_alliance':
            return this.diplomacy.pendingOffers.some((offer) => offer.id === args[0] && offer.toId === playerId)
              ? { ok: this.respondToAllianceOffer(...args) } : rejected();
          case 'missile:launch': return this.launchMissile(playerId, ...args);
          default: return rejected();
        }
      });
    } catch (error) {
      console.error('Nie udało się wykonać polecenia online.', error);
      return rejected();
    }
  }

  stepOnline(commands, onResult, localId = PLAYER_ID) {
    if (!this.active || this.onlineFinished) return;
    for (const command of commands) {
      const result = this.applyOnlineCommand(command);
      if (command.playerId === localId) onResult?.(command, result);
    }
    asPlayer(PRIMARY_PLAYER_ID, () => this.stepSimulation(SIM_TICK_DT));
    if (this.onlineFinished) {
      this.matchResult = localId === this.onlineWinner ? 'victory' : 'defeat';
    } else if (this.isPlayerEliminated(localId)) {
      this.matchResult = 'defeat';
    }
  }

  exportOnlineRecovery() {
    const state = Object.fromEntries(RECOVERY_FIELDS.map((key) => [key, this[key]]));
    state.factions = new Map([...this.factions].map(([id, { flag, ...faction }]) => [id, faction]));
    const { onAllianceFormed, onTradeBlockadeChanged, ...diplomacy } = this.diplomacy;
    return {
      width: this.width,
      height: this.height,
      state: encodeRecoveryGraph({
        ...state, diplomacy, aiController: this.aiController, naval: this.naval, railways: this.railways,
        capitals: this.mapData.capitals, rngState: this.rng.getState(),
      }),
      owners: encodeOwnerGridRLE(this.ownerGrid),
      front: encodeOwnerGridRLE(this.frontGrid),
      terrain: encodeOwnerGridRLE(this.mapData.grid),
    };
  }

  restoreOnlineRecovery(payload, playerId) {
    if (payload?.width !== this.width || payload?.height !== this.height) {
      throw new Error('Rozmiar mapy Hosta nie zgadza się z meczem.');
    }
    const length = this.width * this.height;
    const state = decodeRecoveryGraph(payload.state);
    const restored = new GameSimulation();
    for (const key of RECOVERY_FIELDS) restored[key] = state[key];
    for (const [id, faction] of restored.factions) faction.flag = this.factions.get(id)?.flag ?? null;
    restored.width = this.width;
    restored.height = this.height;
    restored.ownerGrid = decodeOwnerGridRLE(payload.owners, length);
    restored.frontGrid = Uint8Array.from(decodeOwnerGridRLE(payload.front, length));
    const terrain = Uint8Array.from(decodeOwnerGridRLE(payload.terrain, length));
    const grid = terrain.every((value, i) => value === this.mapData.grid[i]) ? this.mapData.grid : terrain;
    restored.mapData = { ...this.mapData, grid, capitals: state.capitals };
    restored.rng = createMulberry32(state.rngState);
    for (const attack of restored.attacks) Object.setPrototypeOf(attack.frontier, FrontierMinHeap.prototype);
    for (const key of ['aiController', 'naval', 'railways', 'diplomacy']) Object.assign(restored[key], state[key]);
    restored.difficultyConfig = getDifficultyConfig(restored.difficultyId);
    restored.sendPercent = this.sendPercent;
    restored.setGameSpeed(this.gameSpeed);
    restored.setPaused(this.paused);
    restored.matchResult = restored.onlineFinished ? (restored.onlineWinner === playerId ? 'victory' : 'defeat')
      : restored.isPlayerEliminated(playerId) ? 'defeat' : 'none';
    return restored;
  }

  getOnlineStateHash(turnNumber = 0) {
    let hash = 2166136261;
    const add = (value) => {
      const integer = Math.floor(value);
      hash = Math.imul(hash ^ (integer | 0), 16777619);
      hash = Math.imul(hash ^ (Math.floor(integer / 0x100000000) | 0), 16777619);
    };
    add(ONLINE_SIMULATION_VERSION);
    add(this.simTickCount);
    add(turnNumber);
    add(this.seed);
    add(this.rng.getState());
    add(this.width);
    add(this.height);
    for (let i = 0; i < this.ownerGrid.length; i += 1) {
      hash = Math.imul(hash ^ (this.ownerGrid[i] * 8 + this.mapData.grid[i]), 16777619);
    }
    const factions = [...this.factions.values()].sort((a, b) => a.id - b.id);
    add(factions.length);
    for (const faction of factions) {
      add(faction.id);
      add(faction.tileCount);
      add(faction.soldiers);
      add(faction.workers);
      add(faction.gold);
      add(faction.missileReadyTicks?.atom ?? 0);
      add(faction.missileReadyTicks?.hydro ?? 0);
      add(faction.missileReadyTicks?.mirv ?? 0);
      add(faction.nextMissileDecisionTick ?? 0);
    }
    add(this.attacks.length);
    for (const attack of this.attacks) {
      add(attack.id);
      add(attack.attackerId);
      add(attack.targetOwnerId);
      add(attack.troopsRemaining);
    }
    return (hash >>> 0).toString(16);
  }

  notifyRuntimeError() {
    const alreadyShown = this.events.some((event) =>
      event.text === GAME_ERROR_MESSAGE &&
      this.elapsedSeconds - event.createdAtSimSec < GAME_ERROR_TOAST_MS / 1000
    );
    if (!alreadyShown) this.pushEvent(GAME_ERROR_MESSAGE, 'warning');
  }

  runTickSubsystem(name, step) {
    try {
      step();
    } catch (error) {
      console.error(`Błąd podsystemu „${name}”.`, error?.stack ?? error);
      try {
        this.notifyRuntimeError();
      } catch (toastError) {
        console.error('Nie udało się dodać powiadomienia o błędzie.', toastError?.stack ?? toastError);
      }
    }
  }

  /**
   * Pojedynczy deterministyczny tick symulacji (50 ms czasu gry).
   */
  stepSimulation(tickDt = SIM_TICK_DT) {
    if (!this.active || this.hasMatchEnded()) return;

    this.simTickCount += 1;
    this.elapsedSeconds += tickDt;
    if (this.spawnShieldRemaining > 0) {
      this.spawnShieldRemaining = Math.max(0, this.spawnShieldRemaining - tickDt);
    }

    this.runTickSubsystem('Dyplomacja', () => {
      const expiredAllies = this.diplomacy.update(this.elapsedSeconds, PLAYER_ID);
      if (expiredAllies.length > 0) {
        this.fullOverlayDirty = true;
      }
      for (const allyId of expiredAllies) {
        const other = this.factions.get(allyId);
        if (other) this.pushEvent(`Wygasł 5-minutowy sojusz z: ${other.name}.`, 'info');
      }
    });

    this.checkMatchResult();
    if (this.hasMatchEnded()) return;
    this.runTickSubsystem('Walka', () => this.stepAttacks(tickDt));
    this.checkMatchResult();
    if (this.hasMatchEnded()) return;
    if (this.missiles.length || this.missileFlashes.length) this.runTickSubsystem('Rakiety', () => this.stepMissiles());
    if (this.falloutZones.length) this.runTickSubsystem('Skażenie terenu', () => this.stepFallout(tickDt));
    if (this.airMissions.length) this.runTickSubsystem('Operacje lotnicze', () => this.stepAirMissions(tickDt));
    this.runTickSubsystem('Patrole lotnicze', () => this.stepAirPatrols(tickDt));
    this.runTickSubsystem('Handel lotniczy', () => this.stepAirTrade(tickDt));
    this.runTickSubsystem('Okręty obronne', () => this.naval.stepDefenseShips(this, tickDt));
    this.runTickSubsystem('Domykanie enklaw', () => {
      this.enclaveSweepTick += 1;
      if (this.enclaveSweepTick >= 8) {
        this.enclaveSweepTick = 0;
        this.sweepTinyEnclaves(8);
      }
    });

    this.runTickSubsystem('Ekonomia', () => {
      this.stepResourceGuards();
      const depositIncome = this.resourceDeposits.length > 0
        ? this.getDepositIncomeByOwner(this.depositIncomeScratch ??= new Map()) : null;
      for (const faction of this.factions.values()) {
        if (faction.tileCount > 0) this.stepFactionEconomy(faction, tickDt, depositIncome?.get(faction.id) ?? 0);
      }
    });

    const refreshTrade = this.simTickCount % TRADE_REFRESH_INTERVAL_TICKS === 0;
    this.runTickSubsystem('Pociągi', () => this.railways.step(this, tickDt, PLAYER_ID, refreshTrade));
    this.runTickSubsystem('Marynarka', () => {
      this.naval.step(this, tickDt, PLAYER_ID, (name, step) => this.runTickSubsystem(name, step), refreshTrade);
    });
    this.checkMatchResult();
    if (this.hasMatchEnded()) return;
    this.runTickSubsystem('AI', () => this.aiController.step(this));
  }

  checkMatchResult() {
    if (!this.active || !this.startPositionsReady || this.totalLandPixels <= 0) return;
    this.runTickSubsystem('Wynik meczu', () => {
      if (this.onlinePlayerCount) {
        let survivor = 0;
        let remaining = 0;
        for (const faction of this.factions.values()) {
          if (faction.tileCount <= 0) continue;
          if (faction.tileCount * 100 >= this.totalLandPixels * VICTORY_LAND_PERCENT) {
            this.onlineFinished = true;
            this.onlineWinner = faction.id;
            return;
          }
          remaining += 1;
          survivor = faction.id;
        }
        if (remaining <= 1) {
          this.onlineFinished = true;
          this.onlineWinner = survivor;
        }
        return;
      }
      const leader = this.getLeaderFaction();
      const dominant = leader && leader.tileCount * 100 >= this.totalLandPixels * VICTORY_LAND_PERCENT;
      const player = this.getPlayerFaction();
      if (!player) return;
      this.stats.peakControlPct = Math.max(this.stats.peakControlPct, this.getFactionControlPercent(player));
      this.stats.peakTiles = Math.max(this.stats.peakTiles || 0, player.tileCount);
      if (dominant && leader.id === player.id) {
        this.matchResult = 'victory';
        this.pushEvent(`ZWYCIĘSTWO! Opanowałeś co najmniej ${VICTORY_LAND_PERCENT}% lądu na mapie!`, 'capital');
      } else if (dominant) {
        this.matchResult = 'defeat';
        this.pushEvent(`PORAŻKA — ${leader.name} osiąga próg ${VICTORY_LAND_PERCENT}% lądu.`, 'warning');
      } else if (player.tileCount <= 0) {
        this.matchResult = 'defeat';
        this.pushEvent('PORAŻKA — Twoje terytorium zostało całkowicie podbite.', 'warning');
      }
    });
  }

  stepFactionEconomy(faction, tickDt, depositIncome) {
    if (faction.type === 'resource_guard') return;
    for (const site of faction.grandCities) {
      if (site.integrationUntilTick === this.simTickCount) {
        this.railways.onNewStationBuilt(this, Math.round(site.x), Math.round(site.y), 'grand_city');
      }
    }
    if (faction.isHuman) {
      faction.soldierGrowthBonus = getSurvivingGrowthBonus(faction);
      faction.lastEconomySoldiers = faction.soldiers;
    }
    this.recomputeFactionStats(faction, depositIncome);

    const totalPop = faction.soldiers + faction.workers;
    if (totalPop < faction.maxPop && faction.growthPerSec > 0) {
      try {
        const soldierGain = Math.min(
          Math.max(0, faction.maxSoldiers - faction.soldiers),
          faction.soldierGrowthPerSec * tickDt
        );
        const workerGain = Math.min(
          Math.max(0, faction.maxWorkers - faction.workers),
          (faction.growthPerSec - faction.soldierGrowthPerSec) * tickDt
        );
        const totalGain = soldierGain + workerGain;
        if (totalGain > 0) {
          const scale = Math.min(1, (faction.maxPop - totalPop) / totalGain);
          faction.soldiers += soldierGain * scale;
          if (faction.isHuman) faction.soldierGrowthBonus += soldierGain * scale * (1 - 1 / HUMAN_SOLDIER_GROWTH_MULT);
          faction.workers += workerGain * scale;
        }
      } catch (error) {
        console.error('Nie udało się naliczyć przyrostu populacji.', error);
      }
    }

    // Płynne przekierowywanie populacji przy zmianie suwaka Żołnierze <-> Pracownicy
    const shiftRate = Math.min(1, 0.14 * tickDt);
    if (faction.soldiers > faction.maxSoldiers) {
      const excess = (faction.soldiers - faction.maxSoldiers) * shiftRate;
      if (faction.isHuman) faction.soldierGrowthBonus *= 1 - excess / faction.soldiers;
      faction.soldiers -= excess;
      faction.workers = Math.min(faction.maxWorkers, faction.workers + excess);
    } else if (faction.workers > faction.maxWorkers) {
      const excess = (faction.workers - faction.maxWorkers) * shiftRate;
      faction.workers -= excess;
      faction.soldiers = Math.min(faction.maxSoldiers, faction.soldiers + excess);
    }

    if (faction.isHuman) faction.lastEconomySoldiers = faction.soldiers;
    const goldDelta = faction.goldPerSec * tickDt;
    faction.gold += goldDelta;
    this.recordGoldEarned(faction, goldDelta);
    faction.troops = faction.soldiers;
  }

  stepAttacks(tickDt) {
    if (this.attacks.length === 0) return;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const w = this.width;
    const h = this.height;
    const season = this.season;

    for (let a = this.attacks.length - 1; a >= 0; a -= 1) {
      const attack = this.attacks[a];
      const attacker = this.factions.get(attack.attackerId);
      if (!attacker || attacker.tileCount <= 0) {
        this.clearAttackFront(attack);
        this.attacks.splice(a, 1);
        continue;
      }
      if (attack.targetOwnerId > 0 && this.diplomacy.isAllied(attack.attackerId, attack.targetOwnerId, this.elapsedSeconds)) {
        try {
          this.cancelAttack(attack.id, { noPenalty: true });
        } catch (error) {
          console.error('Nie udało się wycofać ataku na sojusznika.', error);
        }
        continue;
      }

      const defender = attack.targetOwnerId > 0 ? this.factions.get(attack.targetOwnerId) : null;
      if (attack.troopsRemaining < 4 || (attack.targetOwnerId > 0 && !defender?.tileCount)) {
        this.cancelAttack(attack.id, { noPenalty: true });
        continue;
      }
      if ((attack.mineDelayUntil ?? 0) > this.elapsedSeconds) continue;
      if (attack.frontier.length === 0 && !this.rebuildAttackFront(attack, attacker)) {
        this.cancelAttack(attack.id, { noPenalty: true });
        continue;
      }
      const atkMods = getTechModifiers(attacker.techs);
      const atkCityBonuses = this.getFactionCityBonuses(attacker, false);
      const atkPowerMult = atkMods.attackPowerMult * this.getMilitaryBaseAttackMultiplier(attacker) * (1 + atkCityBonuses.attackPct) * (season?.attackPower ?? 1);
      const isGarrisonAttacker = attacker.type === 'garrison';

      // Szerszy styk pozwala skierować większą część fali do walki w tym samym czasie.
      const frontWidth = attack.inFrontier.size;
      const widthMult = 0.10 + 1.22 * frontWidth / (frontWidth + 18);
      const neutralSpeedBoost = attack.targetOwnerId === 0 ? 1.24 : 1.0;
      const basePixelsPerSec = (15.5 + Math.sqrt(attack.troopsRemaining) * 1.10 * widthMult) * neutralSpeedBoost;
      const defenderIsTraitor = attack.targetOwnerId > 0 &&
        this.diplomacy.isTraitor(attack.targetOwnerId, this.elapsedSeconds);
      const startingDefense = defender ? getTechModifiers(defender.techs).defenseMult *
        (1 + this.getFactionCityBonuses(defender, false).defensePct) *
        (defenderIsTraitor ? TRAITOR_DEFENSE_MULT : 1) : 1;
      const momentum = getFrontMomentum(attack.troopsRemaining, atkPowerMult, defender, startingDefense);
      const militaryBaseBonus = attacker.militaryBases.length > 0
        ? this.getMilitaryBaseFrontBonus(attacker, this.getAttackFrontCenter(attack)) : 0;
      const pixelsPerSec = basePixelsPerSec * MATCH_PACE_MULT * atkMods.frontSpeedMult *
        (defenderIsTraitor ? TRAITOR_ENEMY_SPEED_MULT : 1.0) * (season?.attackSpeed ?? 1) * (1 + militaryBaseBonus) * momentum;
      const tickBudget = pixelsPerSec * tickDt;
      let budget = (Number.isFinite(attack.stepCarry) ? attack.stepCarry : 0) + tickBudget;
      // Limit pracy dotyczy odwiedzanych wpisów kolejki, w tym tych, które straciły styk.
      let visitsLeft = Math.min(MAX_FRONT_VISITS_PER_TICK, 64 + Math.ceil(budget * 2));
      let deferred;
      while (budget >= 1 && attack.frontier.length > 0 && attack.troopsRemaining >= 3 && visitsLeft > 0) {
        visitsLeft -= 1;

        const node = attack.frontier.pop();
        if (!node) break;

        const idx = node.idx;
        attack.inFrontier.delete(idx);
        this.removeFrontPixel(attack, idx);

        if (grid[idx] === TERRAIN.WATER || owner[idx] !== attack.targetOwnerId) {
          continue;
        }

        const x = idx % w;
        const y = (idx - x) / w;

        if (!(
          (x > 0 && owner[idx - 1] === attacker.id) ||
          (x + 1 < w && owner[idx + 1] === attacker.id) ||
          (y > 0 && owner[idx - w] === attacker.id) ||
          (y + 1 < h && owner[idx + w] === attacker.id)
        )) continue;

        // Twarda granica kontrataku Garnizonu Miasta — nigdy nie wyjdzie poza własny pierwotny okrąg!
        if (isGarrisonAttacker && !this.isInsideGarrisonHomeCircle(attacker, x, y)) {
          continue;
        }

        const terrain = grid[idx];
        const terrainCombat = TERRAIN_COMBAT[terrain];
        const terrainLossMult = (terrainCombat?.loss ?? 1) *
          (terrain === TERRAIN.HIGHLAND ? atkMods.highlandLossMult : 1);
        if (attack.targetOwnerId !== 0 && (!defender || defender.tileCount <= 0)) continue;
        const fortInfo = defender ? this.getFortDefenseInfoAt(defender, x, y) : null;
        let speedCost = 1 / (terrainCombat?.speed ?? 1);
        if (fortInfo?.source) speedCost *= fortInfo.mult > 1 ? fortInfo.slowMult : 1.16;

        // Front może ruszyć po tańszym odcinku, a trudny teren zachowuje swoją kolejność.
        if (budget < speedCost) {
          (deferred ??= []).push(node);
          attack.inFrontier.add(idx);
          this.addFrontPixel(attack, idx);
          if (deferred.length >= MAX_DEFERRED_FRONT_CELLS) break;
          continue;
        }

        if (this.detonateMineAt(idx, attack.attackerId)) {
          attack.troopsRemaining *= 1 - MINE_TROOP_LOSS_RATIO;
          attack.mineDelayUntil = this.elapsedSeconds + MINE_FRONT_DELAY_SEC;
          budget = 0;
          break;
        }

        let troopCost;

        if (attack.targetOwnerId === 0) {
          // Lekko szybsze i tańsze zajmowanie pustego lądu pod dynamiczne tempo Cegły 5
          troopCost = (2.9 / atkPowerMult) * terrainLossMult;
        } else {
          const defMods = getTechModifiers(defender.techs);
          const defCityBonuses = this.getFactionCityBonuses(defender, false);
          const defTotalMult =
            defMods.defenseMult *
            (1 + defCityBonuses.defensePct) *
            (defenderIsTraitor ? TRAITOR_DEFENSE_MULT : 1.0);
          const fortMult = fortInfo.mult;

          const defDensity = defender.soldiers / Math.max(40, defender.tileCount);
          const strengthAdvantage = Math.min(
            2.1,
            Math.max(0.55, (attack.troopsRemaining + 180) / Math.max(180, defender.soldiers * 0.32 + 180))
          );

          const rawDefPower = (3.0 + defDensity * 1.15) * defTotalMult * fortMult;
          const rawAtkPower = atkPowerMult * (0.78 + 0.34 * strengthAdvantage);
          troopCost = Math.max(defenderIsTraitor ? 1.8 : 3.2, rawDefPower / rawAtkPower) * terrainLossMult;

          // Widoczny ostrzał Fortu / Garnizonu, statystyki powstrzymanych wrogów i wyskakujące 🛡 -XXX
          if (fortMult > 1 && fortInfo.source) {
            const src = fortInfo.source;
            const extraStopped = Math.min(attack.troopsRemaining, troopCost * (1 - 1 / fortMult));
            src.enemiesStopped = (src.enemiesStopped || 0) + extraStopped;
            src.pendingBlockedDmg = (src.pendingBlockedDmg || 0) + extraStopped;

            if (this.elapsedSeconds - (src.lastFiredAt || -999) >= 0.16) {
              src.lastFiredAt = this.elapsedSeconds;
              this.emitCombatTracer(fortInfo.fromX, fortInfo.fromY, x, y, fortInfo.isGarrison);
            }

            if (
              this.elapsedSeconds - (src.lastDamageTextAt || -999) >= 0.72 &&
              src.pendingBlockedDmg >= 12
            ) {
              const dmg = Math.round(src.pendingBlockedDmg);
              src.pendingBlockedDmg = 0;
              src.lastDamageTextAt = this.elapsedSeconds;
              if (attack.attackerId === PLAYER_ID || defender.id === PLAYER_ID || fortInfo.isGarrison) {
                this.pushFloatingText(x, y, `🛡 -${formatTroops(dmg)}`, '#fb923c');
              }
            }
          }

          if (attack.troopsRemaining < troopCost) {
            attack.troopsRemaining = 0;
            break;
          }

          const defenderLoss = Math.min(
            defender.soldiers,
            Math.max(1.2, defDensity * 0.92 * atkPowerMult)
          );
          defender.soldiers = Math.max(0, defender.soldiers - defenderLoss);
          defender.troops = defender.soldiers;

          this.handleBuildingCaptureAt(x, y, attacker, defender);
        }

        if (attack.troopsRemaining < troopCost) {
          attack.troopsRemaining = 0;
          break;
        }

        const prevOwnerId = this.claimPixel(idx, attack.attackerId, true);
        attack.troopsRemaining -= troopCost;
        budget -= speedCost;
        if (prevOwnerId > 0) this.resolveTerritoryLoss(this.factions.get(prevOwnerId), attacker, x, y);

        // Rozszerz gładki front (4-kierunkowy rdzeń + łagodne wygładzanie wklęsłości bez kolców)
        this.pushAttackNeighbors(attack, x, y);

        // Automatyczne domykanie 1-pikselowych dziur otoczonych z 3–4 stron atakującym
        this.closeEnclosedHolesAround(x, y, attack, attacker, troopCost);
      }
      if (deferred) for (const node of deferred) attack.frontier.push(node);
      // Przenieś zapas na następną turę, żeby fala mogła przejść przez drogi odcinek gór lub Fort.
      attack.stepCarry = Math.min(Math.max(32, tickBudget * 2), budget);

      // Podbój mógł w międzyczasie usunąć z listy ataki pokonanej frakcji.
      if (this.attacks[a] !== attack) a = this.attacks.indexOf(attack);
      if (a < 0) break;
      if (attack.troopsRemaining < 4 || (defender && defender.tileCount === 0) ||
          (attack.frontier.length === 0 && (attack.mineDelayUntil ?? 0) <= this.elapsedSeconds &&
            !this.rebuildAttackFront(attack, attacker))) {
        this.cancelAttack(attack.id, { noPenalty: true });
      }
    }
  }

  pushAttackNeighbors(attack, x, y) {
    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const attacker = this.factions.get(attack.attackerId);
    const isGarrison = attacker && attacker.type === 'garrison';

    for (let d = 0; d < 8; d += 1) {
      const nx = x + OCT_DX[d];
      const ny = y + OCT_DY[d];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      if (isGarrison && !this.isInsideGarrisonHomeCircle(attacker, nx, ny)) continue;
      const nIdx = ny * w + nx;
      if (
        owner[nIdx] === attack.targetOwnerId &&
        grid[nIdx] !== TERRAIN.WATER &&
        !attack.inFrontier.has(nIdx)
      ) {
        // Dla skosów wymagaj przynajmniej jednego wspólnego sąsiada kardynalnego na lądzie (brak szachownicy)
        if (d >= 4) {
          const sideA = owner[y * w + nx] === attack.attackerId;
          const sideB = owner[ny * w + x] === attack.attackerId;
          if (!sideA && !sideB) continue;
        }
        attack.inFrontier.add(nIdx);
        const score = this.computeFrontierScore(nx, ny, attack.attackerId);
        attack.frontier.push({ idx: nIdx, score });
        this.addFrontPixel(attack, nIdx);
      }
    }
  }

  /**
   * Natychmiast domyka 1-pikselowe luki otoczone z 3–4 stron kardynalnych przez atakującego,
   * eliminując wizualną szachownicę i puste kropki wewnątrz podbitego terenu.
   */
  closeEnclosedHolesAround(cx, cy, attack, attacker, baseTroopCost) {
    const w = this.width;
    const h = this.height;
    const grid = this.mapData.grid;
    const owner = this.ownerGrid;
    const isGarrison = attacker && attacker.type === 'garrison';

    for (let d = 0; d < 4; d += 1) {
      const nx = cx + CARDINAL_DX[d];
      const ny = cy + CARDINAL_DY[d];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      if (isGarrison && !this.isInsideGarrisonHomeCircle(attacker, nx, ny)) continue;
      const nIdx = ny * w + nx;
      if (
        grid[nIdx] === TERRAIN.WATER || TERRAIN_COMBAT[grid[nIdx]] || this.mines.has(nIdx) ||
        owner[nIdx] !== attack.targetOwnerId
      ) continue;

      let ownSides = 0;
      if (nx > 0 && owner[nIdx - 1] === attack.attackerId) ownSides += 1;
      if (nx + 1 < w && owner[nIdx + 1] === attack.attackerId) ownSides += 1;
      if (ny > 0 && owner[nIdx - w] === attack.attackerId) ownSides += 1;
      if (ny + 1 < h && owner[nIdx + w] === attack.attackerId) ownSides += 1;

      if (ownSides >= 3) {
        const fillCost = ownSides === 4 ? 0 : baseTroopCost * 0.35;
        if (attack.troopsRemaining < fillCost) continue;

        if (attack.targetOwnerId > 0) {
          const defender = this.factions.get(attack.targetOwnerId);
          if (defender && defender.tileCount > 0) {
            this.handleBuildingCaptureAt(nx, ny, attacker, defender);
          }
        }

        attack.inFrontier.delete(nIdx);
        this.removeFrontPixel(attack, nIdx);
        const prevOwnerId = this.claimPixel(nIdx, attack.attackerId, true);
        attack.troopsRemaining = Math.max(0, attack.troopsRemaining - fillCost);

        if (prevOwnerId > 0) this.resolveTerritoryLoss(this.factions.get(prevOwnerId), attacker, nx, ny);

        this.pushAttackNeighbors(attack, nx, ny);
      }
    }
  }

  /**
   * Natychmiastowy upadek obrońcy spadającego poniżej `< 30` pól (FrontWars collapse):
   * jego pozostałe piksele i budynki są natychmiast wchłaniane przez sąsiadów/atakującego.
   */
  collapseTinyFaction(victim, primaryAttacker) {
    if (!victim || !primaryAttacker || victim._collapsing) return false;
    if (victim.tileCount <= 0 || victim.tileCount >= COLLAPSE_TILE_THRESHOLD) return false;
    if (this.diplomacy.isAllied(victim.id, primaryAttacker.id, this.elapsedSeconds)) return false;
    // Zaminowane pola musi zdobyć natarcie, a nie automatyczny podział terytorium.
    for (const ownerId of this.mines.values()) {
      if (ownerId === victim.id) return false;
    }

    victim._collapsing = true;
    try {
      const w = this.width;
      const h = this.height;
      const owner = this.ownerGrid;
      const minX = Math.max(0, Math.min(w - 1, Math.floor(victim.bboxMinX)));
      const maxX = Math.max(0, Math.min(w - 1, Math.ceil(victim.bboxMaxX)));
      const minY = Math.max(0, Math.min(h - 1, Math.floor(victim.bboxMinY)));
      const maxY = Math.max(0, Math.min(h - 1, Math.ceil(victim.bboxMaxY)));
      const remaining = new Map();
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const idx = y * w + x;
          if (owner[idx] === victim.id) remaining.set(idx, { idx, x, y });
        }
      }
      // Sprawdź siatkę właścicieli, jeśli prostokąt graniczny pomija część pól.
      if (remaining.size < victim.tileCount) {
        for (let idx = 0; idx < owner.length; idx += 1) {
          if (owner[idx] !== victim.id || remaining.has(idx)) continue;
          remaining.set(idx, { idx, x: idx % w, y: Math.floor(idx / w) });
        }
      }

      // Przydziel pola według pierwotnej granicy, zanim którykolwiek sąsiad zajmie ziemię.
      const queue = [];
      for (const cell of remaining.values()) {
        cell.neighbors = [];
        for (let d = 0; d < 4; d += 1) {
          const x = cell.x + CARDINAL_DX[d];
          const y = cell.y + CARDINAL_DY[d];
          if (x < 0 || x >= w || y < 0 || y >= h) continue;
          const idx = y * w + x;
          const otherCell = remaining.get(idx);
          if (otherCell) {
            cell.neighbors.push(otherCell);
            continue;
          }
          const neighborId = owner[idx];
          if (neighborId === primaryAttacker.id) {
            cell.conqueror = primaryAttacker;
          } else if (!cell.conqueror && neighborId > 0 &&
              !this.diplomacy.isAllied(victim.id, neighborId, this.elapsedSeconds)) {
            const neighbor = this.factions.get(neighborId);
            if (neighbor && neighbor.tileCount > 0 && neighbor.type !== 'garrison' && neighbor.type !== 'resource_guard') {
              cell.conqueror = neighbor;
            }
          }
        }
        if (cell.conqueror) queue.push(cell);
      }
      for (let i = 0; i < queue.length; i += 1) {
        const cell = queue[i];
        for (const neighbor of cell.neighbors) {
          if (neighbor.conqueror) continue;
          neighbor.conqueror = cell.conqueror;
          queue.push(neighbor);
        }
      }

      let lastCell = null;
      for (const cell of remaining.values()) {
        const conqueror = cell.conqueror || primaryAttacker;
        this.handleBuildingCaptureAt(cell.x, cell.y, conqueror, victim);
        this.claimPixel(cell.idx, conqueror.id, true);
        lastCell = cell;
      }
      if (lastCell && victim.tileCount === 0) {
        this.onFactionEliminated(primaryAttacker, victim, lastCell.x, lastCell.y);
        return true;
      }
      return false;
    } catch (error) {
      console.error('Nie udało się rozdzielić terytorium upadającej frakcji.', error);
      return false;
    } finally {
      victim._collapsing = false;
    }
  }

  resolveTerritoryLoss(victim, conqueror, x, y) {
    if (!victim || victim.tileCount >= COLLAPSE_TILE_THRESHOLD) return;
    if (victim.tileCount === 0) this.onFactionEliminated(conqueror, victim, x, y);
    else this.collapseTinyFaction(victim, conqueror);
  }

  onFactionEliminated(conqueror, victim, x, y) {
    this.diplomacy.removeOffersForFaction(victim.id);
    // Wyczyść ewentualne ataki oraz pozostałe tory pokonanej frakcji
    for (let i = this.attacks.length - 1; i >= 0; i -= 1) {
      if (this.attacks[i].attackerId === victim.id) {
        this.clearAttackFront(this.attacks[i]);
        this.attacks.splice(i, 1);
      }
    }
    if (victim.factories && victim.factories.length > 0) {
      for (let i = 0; i < victim.factories.length; i += 1) {
        this.railways.removeFactory(victim.factories[i].id);
      }
      victim.factories.length = 0;
    }
    victim.militaryBases.length = 0;
    for (const farm of victim.farms) this.railways.removeFactory(farm.id);
    victim.farms.length = 0;
    victim.airbases.length = 0;
    victim.radars.length = 0;
    victim.silos.length = 0;
    victim.samSites.length = 0;
    if (this.airPatrols.length > 0) this.airPatrols = this.airPatrols.filter((plane) => plane.ownerId !== victim.id);
    if (victim.ports && victim.ports.length > 0) {
      for (let i = 0; i < victim.ports.length; i += 1) {
        // Jeśli pokonany bot miał startowy Port, a jeszcze nie trafił w ręce zdobywcy — przekaż go!
        const port = victim.ports[i];
        this.railways.removeFactory(port.id, 'port');
        if (victim.type === 'bot' && conqueror && conqueror.tileCount > 0) {
          this.naval.removePort(port.id);
          conqueror.ports.push(port);
          this.naval.onPortBuilt(this, conqueror, port);
          if (conqueror.id === PLAYER_ID) {
            this.pushEvent(`⚓ Przejęto startowy Port od ${victim.name}!`, 'city');
          }
        } else {
          this.naval.removePort(port.id);
        }
      }
      victim.ports.length = 0;
    }
    this.naval.removeFactionNaval(victim.id);
    victim.activeAttackCount = 0;
    if (!conqueror) return;

    if (victim.type === 'garrison') {
      if (victim.historicalCap) {
        this.transferHistoricalGrandCityFromGarrison(conqueror, victim, x, y);
      }
    } else if (Object.hasOwn(CONQUEST_BOUNTIES, victim.type)) {
      const { goldBountyMin, goldBountyMax, goldBountyPerTile } = CONQUEST_BOUNTIES[victim.type];
      const bounty = Math.min(goldBountyMax, goldBountyMin + Math.floor(victim.peakTiles * goldBountyPerTile));
      const reward = `+${formatGold(bounty)} zł`;
      conqueror.gold += bounty;
      this.recordGoldEarned(conqueror, bounty);
      if (conqueror.isHuman) {
        this.pushFloatingText(x, y, reward, '#ffe07d', false, conqueror.id);
        this.pushEvent(`Podbito ${victim.name} · ${reward}`, 'bounty', [conqueror.id]);
        if (conqueror.id === PLAYER_ID) {
          if (victim.type === 'bot') this.stats.botsConquered += 1;
          else this.stats.nationsConquered += 1;
        }
      } else if (victim.type === 'nation') {
        this.pushEvent(`☠ Upadek Nacji: ${victim.name} (podbita przez ${conqueror.name}).`, 'info');
      }
    }
  }

  /**
   * Eksportuje pełny, lekki stan meczu (bez ownerGrid — kodowane RLE w saveManager.js).
   */
  exportSnapshot() {
    const player = this.getPlayerFaction();
    const factionsList = [];
    for (const f of this.factions.values()) {
      factionsList.push({
        id: f.id,
        type: f.type,
        name: f.name,
        colorHex: f.colorHex,
        rgb: [...f.rgb],
        borderRgb: [...f.borderRgb],
        flagColors: f.flagColors ? [...f.flagColors] : null,
        flag: normalizePlayerFlag(f.flag),
        peakTiles: f.peakTiles,
        soldiers: Math.round(f.soldiers * 10) / 10,
        workers: Math.round(f.workers * 10) / 10,
        soldierRatio: f.soldierRatio,
        soldierGrowthBonus: getSurvivingGrowthBonus(f),
        ...(f.mapReaction && { mapReaction: { ...f.mapReaction } }),
        ...(f.nextEmoteTick && { nextEmoteTick: f.nextEmoteTick }),
        openingReserveUntilTick: f.openingReserveUntilTick ?? 0,
        gold: Math.round(f.gold * 10) / 10,
        cities: f.cities.map((c) => ({ ...c })),
        grandCities: (f.grandCities || []).map((gc) => ({ ...gc })),
        forts: f.forts.map((ft) => ({
          id: ft.id,
          type: ft.type,
          name: ft.name,
          x: ft.x,
          y: ft.y,
          enemiesStopped: Math.round(ft.enemiesStopped || 0),
        })),
        factories: f.factories.map((fa) => ({ ...fa })),
        farms: f.farms.map((farm) => ({ ...farm })),
        militaryBases: f.militaryBases.map((base) => ({ ...base })),
        airbases: f.airbases.map((airbase) => ({ ...airbase })),
        radars: f.radars.map((radar) => ({ ...radar })),
        silos: f.silos.map((silo) => ({ ...silo })),
        samSites: f.samSites.map((sam) => ({ ...sam })),
        missileReadyTicks: { ...f.missileReadyTicks },
        nextMissileDecisionTick: f.nextMissileDecisionTick,
        ports: (f.ports || []).map((p) => ({ ...p })),
        constructed: readConstructedCounts(f),
        capitalId: f.capitalId,
        capital: f.capital ? { ...f.capital } : null,
        homeLandmark: f.homeLandmark ? { ...f.homeLandmark } : null,
        homeX: f.homeX,
        homeY: f.homeY,
        homeRadius: f.homeRadius,
        historicalCap: f.historicalCap ? { ...f.historicalCap } : null,
        enemiesStopped: Math.round(f.enemiesStopped || 0),
        personality: f.personality,
        triggerRatio: f.triggerRatio,
        reserveRatio: f.reserveRatio,
        allyTargetId: f.allyTargetId,
        allyTargetUntil: f.allyTargetUntil,
        lastQuickChatAt: f.lastQuickChatAt,
        lastQuickChatThanksAt: f.lastQuickChatThanksAt,
        lastHelpSentAt: f.lastHelpSentAt,
        techs: Array.from(f.techs || []),
      });
    }

    return {
      atlasSource: this.mapData?.atlasSource,
      mapId: this.mapData?.config?.id || 'world-small',
      width: this.width,
      height: this.height,
      seed: this.seed,
      rngState: this.rng.getState(),
      elapsedSeconds: this.elapsedSeconds,
      simTickCount: this.simTickCount,
      seasonsEnabled: this.seasonsEnabled,
      season: this.season?.id ?? null,
      spawnShieldRemaining: this.spawnShieldRemaining,
      gameSpeed: this.gameSpeed,
      speedMultiplier: this.speedMultiplier,
      difficultyId: this.difficultyId,
      sendPercent: this.sendPercent,
      buildingResearchVersion: 1,
      matchResult: this.matchResult,
      nextAttackId: this.nextAttackId,
      nextEventId: this.nextEventId,
      nextBuildingId: this.nextBuildingId,
      playerControlPct: player ? this.getFactionControlPercent(player) : 0,
      stats: { ...this.stats },
      activeCapitals: (this.mapData?.capitals || []).map((c) => ({ ...c })),
      resourceDeposits: this.resourceDeposits.map((deposit) => ({ ...deposit })),
      mines: [...this.mines.entries()],
      capturedLandmarks: this.capturedLandmarks.map((lm) => ({ ...lm })),
      destroyedLandmarkIds: [...this.destroyedLandmarkIds],
      usedLandmarkIds: Array.from(this.usedLandmarkIds),
      factions: factionsList,
      attacks: this.attacks.map((a) => ({
        id: a.id,
        attackerId: a.attackerId,
        targetOwnerId: a.targetOwnerId,
        targetLabel: a.targetLabel,
        originX: a.originX,
        originY: a.originY,
        troopsRemaining: Math.round(a.troopsRemaining),
        initialTroops: Math.round(a.initialTroops),
        mineDelayUntil: a.mineDelayUntil ?? 0,
      })),
      diplomacy: this.diplomacy.exportState(),
      airPatrols: this.airPatrols.map((plane) => ({ ...plane })),
      airTradeFlights: this.airTradeFlights.map((flight) => ({ ...flight })),
      airMissions: this.airMissions.map((plane) => ({ ...plane })),
      falloutZones: this.falloutZones.map((zone) => ({ ...zone })),
      nextMissileId: this.nextMissileId,
      missiles: this.missiles.map((missile) => ({ ...missile, intercepts: missile.intercepts.map((shot) => ({ ...shot })) })),
      railways: this.railways.exportState(),
      naval: this.naval.exportState(),
    };
  }

  /**
   * Odtwarza pełny stan meczu z zapisanego snapshotu (wraz z dekompresją RLE siatki terytoriów).
   */
  loadFromSnapshot(payload, mapData) {
    this.onlinePlayerCount = 0;
    this.onlineFinished = false;
    if (!payload || !mapData) {
      throw new Error('Brak danych mapy lub zapisu do odtworzenia.');
    }
    if (payload.width !== mapData.width || payload.height !== mapData.height) {
      throw new Error('Rozmiar mapy w zapisie nie zgadza się z aktualną mapą.');
    }

    const expectedLen = mapData.width * mapData.height;
    const restoredOwnerGrid = decodeOwnerGridRLE(payload.ownerGridRLE, expectedLen);

    if (Array.isArray(payload.activeCapitals)) {
      this.mapData = {
        ...mapData,
        capitals: payload.activeCapitals.map((c) => ({ ...c })),
        isRandomizedForMatch: true,
      };
    } else {
      this.mapData = mapData;
    }
    this.width = this.mapData.width;
    this.height = this.mapData.height;
    this.ownerGrid = restoredOwnerGrid;
    this.frontGrid = new Uint8Array(expectedLen);
    this.seed = Number.isInteger(payload.seed) ? payload.seed >>> 0 : DEFAULT_MATCH_SEED;
    this.rng = createMulberry32(this.seed);

    let landCount = 0;
    const grid = this.mapData.grid;
    for (let i = 0; i < grid.length; i += 1) {
      if (grid[i] !== TERRAIN.WATER) landCount += 1;
    }
    this.totalLandPixels = Math.max(1, landCount);
    this.capitalReqTiles = computeCapitalRequiredTiles(this.totalLandPixels);

    this.factions.clear();
    this.attacks = [];
    this.events = [];
    this.floatingTexts = [];
    this.combatTracers = [];
    this.mines.clear();
    this.mineBlasts = [];
    if (Array.isArray(payload.mines)) {
      const mineCounts = new Map();
      const savedFactions = Array.isArray(payload.factions) ? payload.factions : [];
      const savedFactionIds = new Set(savedFactions.map((faction) => faction?.id));
      for (const entry of payload.mines) {
        if (!Array.isArray(entry)) continue;
        const [idx, ownerId] = entry;
        if (!Number.isInteger(ownerId) || ownerId <= 0 || !savedFactionIds.has(ownerId) ||
            !Number.isInteger(idx) || idx < 0 || idx >= expectedLen ||
            grid[idx] === TERRAIN.WATER || restoredOwnerGrid[idx] !== ownerId) continue;
        const count = mineCounts.get(ownerId) ?? 0;
        if (count >= MAX_MINES_PER_FACTION || this.mines.has(idx)) continue;
        this.mines.set(idx, ownerId);
        mineCounts.set(ownerId, count + 1);
      }
    }
    this.resourceDeposits = [];
    if (Array.isArray(payload.resourceDeposits)) {
      try {
        const occupied = new Set();
        for (const deposit of payload.resourceDeposits) {
          if (!deposit || !Object.hasOwn(RES_INCOME, deposit.type)) continue;
          const { type, x, y } = deposit;
          if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= this.width || y >= this.height) {
            continue;
          }
          const idx = y * this.width + x;
          if (occupied.has(idx) || grid[idx] === TERRAIN.WATER) continue;
          occupied.add(idx);
          const restored = { type, x, y };
          if (Number.isSafeInteger(deposit.integrationUntilTick) && deposit.integrationUntilTick > 0) {
            restored.integrationUntilTick = deposit.integrationUntilTick;
          }
          if (deposit.captureRewardGranted === true) restored.captureRewardGranted = true;
          this.resourceDeposits.push(restored);
        }
      } catch (error) {
        console.error('Nie udało się odczytać złóż z zapisu.', error);
      }
    }
    this.capturedLandmarks = Array.isArray(payload.capturedLandmarks)
      ? payload.capturedLandmarks.map((lm) => ({ ...lm }))
      : [];
    this.usedLandmarkIds = new Set(Array.isArray(payload.usedLandmarkIds) ? payload.usedLandmarkIds : []);

    this.elapsedSeconds = Math.max(0, Number(payload.elapsedSeconds) || 0);
    this.seasonsEnabled = payload.seasonsEnabled === true;
    const savedSeasonIndex = SEASONS.findIndex((season) => season.id === payload.season);
    const seasonPhase = Math.floor((this.elapsedSeconds + 1e-7) / SEASON_LENGTH_SEC);
    this.startSeasonIndex = savedSeasonIndex < 0
      ? 0
      : (savedSeasonIndex - (seasonPhase % SEASONS.length) + SEASONS.length) % SEASONS.length;
    this.spawnShieldRemaining = Math.max(0, Number(payload.spawnShieldRemaining) || 0);
    const restoredSpeed = getGameSpeedConfig(normalizeGameSpeed(payload.gameSpeed));
    this.gameSpeed = restoredSpeed.id;
    this.speedMultiplier = restoredSpeed.mult;
    this.difficultyId = payload.difficultyId || 'balanced';
    this.difficultyConfig = getDifficultyConfig(this.difficultyId);
    this.sendPercent = Number(payload.sendPercent) || DEFAULT_ATTACK_PERCENT;
    this.matchResult =
      payload.matchResult === 'victory' || payload.matchResult === 'defeat'
        ? payload.matchResult
        : 'none';
    this.paused = false;
    this.active = true;
    this.startPositionsReady = true;
    this.tickAccumulator = 0;

    this.nextAttackId = Math.max(1, Number(payload.nextAttackId) || 1);
    this.nextEventId = Math.max(1, Number(payload.nextEventId) || 1);
    this.nextBuildingId = Math.max(1, Number(payload.nextBuildingId) || 1);
    this.nextFloatingId = 1;
    this.nextTracerId = 1;

    this.simTickCount = Number.isSafeInteger(payload.simTickCount) && payload.simTickCount >= 0
      ? payload.simTickCount : Math.round((this.elapsedSeconds || 0) * SIM_TICK_RATE);
    this.stats = {
      botsConquered: Number(payload.stats?.botsConquered) || 0,
      nationsConquered: Number(payload.stats?.nationsConquered) || 0,
      garrisonsConquered: Number(payload.stats?.garrisonsConquered) || 0,
      buildingsBuilt: Number(payload.stats?.buildingsBuilt) || 0,
      peakControlPct: Number(payload.stats?.peakControlPct) || 0,
      peakTiles: Number(payload.stats?.peakTiles) || 0,
      totalGoldEarned: Number(payload.stats?.totalGoldEarned) || 0,
      attacksLaunched: Number(payload.stats?.attacksLaunched) || 0,
      techsResearched: Number(payload.stats?.techsResearched) || 0,
    };

    // 1. Odtwórz rekordy frakcji
    for (let i = 0; i < payload.factions.length; i += 1) {
      const raw = payload.factions[i];
      const rec = this.createFactionRecord({
        id: raw.id,
        type: raw.type,
        name: raw.name,
        colorHex: raw.colorHex,
        rgb: raw.rgb,
        borderRgb: raw.borderRgb,
        flagColors: raw.flagColors,
        flag: raw.flag,
        gold: Number(raw.gold) || 0,
        soldierRatio: Number(raw.soldierRatio) || DEFAULT_SOLDIER_RATIO,
        capitalId: raw.capitalId || null,
        capital: raw.capital ? { ...raw.capital } : null,
        homeLandmark: raw.homeLandmark ? { ...raw.homeLandmark } : null,
        homeX: raw.homeX ?? null,
        homeY: raw.homeY ?? null,
        homeRadius: raw.homeRadius ?? null,
        historicalCap: raw.historicalCap ? { ...raw.historicalCap } : null,
        enemiesStopped: Number(raw.enemiesStopped) || 0,
        personality: raw.personality || 'expansionist',
        triggerRatio: Number.isFinite(raw.triggerRatio) ? raw.triggerRatio : undefined,
        reserveRatio: Number.isFinite(raw.reserveRatio) ? raw.reserveRatio : undefined,
      });
      rec.peakTiles = Number(raw.peakTiles) || 0;
      rec.soldiers = Number(raw.soldiers) || 0;
      if (rec.isHuman && Number.isSafeInteger(raw.openingReserveUntilTick)) {
        rec.openingReserveUntilTick = Math.max(0, Math.min(STARTING_RESERVE_TICKS, raw.openingReserveUntilTick));
      }
      if (rec.isHuman) {
        rec.lastEconomySoldiers = rec.soldiers;
        rec.soldierGrowthBonus = Math.max(0, Math.min(rec.soldiers, Number(raw.soldierGrowthBonus) || 0));
      }
      rec.workers = Number(raw.workers) || 0;
      rec.troops = rec.soldiers;
      rec.cities = Array.isArray(raw.cities) ? raw.cities.map((c) => ({ ...c })) : [];
      rec.grandCities = Array.isArray(raw.grandCities)
        ? raw.grandCities.map((gc) => ({ ...gc }))
        : [];
      rec.forts = Array.isArray(raw.forts)
        ? raw.forts.map((ft) => ({
            ...ft,
            enemiesStopped: Number(ft.enemiesStopped) || 0,
            lastFiredAt: -999,
            lastDamageTextAt: -999,
            pendingBlockedDmg: 0,
          }))
        : [];
      rec.factories = Array.isArray(raw.factories) ? raw.factories.map((fa) => ({ ...fa })) : [];
      if (Array.isArray(raw.militaryBases)) {
        rec.militaryBases = raw.militaryBases.slice(0, MILITARY_BASE_LIMIT)
          .filter((base) => Number.isInteger(base?.x) && Number.isInteger(base?.y) &&
            base.x >= 0 && base.x < this.width && base.y >= 0 && base.y < this.height &&
            grid[base.y * this.width + base.x] !== TERRAIN.WATER)
          .map((base) => ({ ...base }));
      }
      if (Array.isArray(raw.farms)) {
        rec.farms = raw.farms.filter((farm) => farm?.type === 'farm' && typeof farm.id === 'string' &&
          Number.isInteger(farm.level) && farm.level >= 1 && farm.level <= FARM_REGEN_BONUS.length &&
          Number.isInteger(farm.x) && farm.x >= 0 && farm.x < this.width &&
          Number.isInteger(farm.y) && farm.y >= 0 && farm.y < this.height &&
          grid[farm.y * this.width + farm.x] !== TERRAIN.WATER).map((farm) => ({ ...farm }));
      }
      if (Array.isArray(raw.airbases)) {
        rec.airbases = raw.airbases.filter((base) => typeof base?.id === 'string' &&
          Number.isInteger(base.x) && base.x >= 0 && base.x < this.width &&
          Number.isInteger(base.y) && base.y >= 0 && base.y < this.height &&
          grid[base.y * this.width + base.x] !== TERRAIN.WATER)
          .slice(0, AIRBASE_LIMIT).map((base) => ({ ...base }));
      }
      rec.ports = Array.isArray(raw.ports) ? raw.ports.map((p) => ({ ...p })) : [];
      if (Array.isArray(raw.radars)) {
        rec.radars = raw.radars.filter((radar) => typeof radar?.id === 'string' &&
          Number.isInteger(radar.x) && radar.x >= 0 && radar.x < this.width &&
          Number.isInteger(radar.y) && radar.y >= 0 && radar.y < this.height &&
          grid[radar.y * this.width + radar.x] !== TERRAIN.WATER)
          .slice(0, RADAR_LIMIT).map((radar) => ({ ...radar }));
      }
      rec.constructed = readConstructedCounts(raw);
      for (const group of ['silos', 'samSites']) {
        if (!Array.isArray(raw[group])) continue;
        rec[group] = raw[group].filter((site) => typeof site?.id === 'string' &&
          Number.isInteger(site.x) && site.x >= 0 && site.x < this.width &&
          Number.isInteger(site.y) && site.y >= 0 && site.y < this.height &&
          grid[site.y * this.width + site.x] !== TERRAIN.WATER)
          .map((site) => ({ ...site, readyAt: Number.isFinite(site.readyAt) ? site.readyAt : 0 }));
      }
      for (const type of Object.keys(MISSILE_COOLDOWN_SEC)) {
        const tick = raw.missileReadyTicks?.[type];
        if (Number.isSafeInteger(tick) && tick >= 0) rec.missileReadyTicks[type] = tick;
      }
      if (Number.isSafeInteger(raw.nextMissileDecisionTick) && raw.nextMissileDecisionTick >= 0) {
        rec.nextMissileDecisionTick = raw.nextMissileDecisionTick;
      }
      if (Number.isSafeInteger(raw.nextEmoteTick) && raw.nextEmoteTick >= 0) rec.nextEmoteTick = raw.nextEmoteTick;
      const reaction = raw.mapReaction;
      if (reaction && (Object.hasOwn(MAP_EMOTES, reaction.kind) || Object.hasOwn(MAP_REACTION_LABELS, reaction.kind) ||
          reaction.kind === 'attack') && Number.isSafeInteger(reaction.expiresTick) && reaction.expiresTick > this.simTickCount &&
          [reaction.recipientId, reaction.targetId].every((id) => id === null || (Number.isSafeInteger(id) && id > 0))) {
        rec.mapReaction = { ...reaction };
      }
      rec.techs = restoreResearch(raw.techs, payload.buildingResearchVersion);
      rec.allyTargetId = Number.isInteger(raw.allyTargetId) && raw.allyTargetId > 0 ? raw.allyTargetId : null;
      if (Number.isFinite(raw.allyTargetUntil)) rec.allyTargetUntil = raw.allyTargetUntil;
      if (Number.isFinite(raw.lastQuickChatAt)) rec.lastQuickChatAt = raw.lastQuickChatAt;
      if (Number.isFinite(raw.lastQuickChatThanksAt)) rec.lastQuickChatThanksAt = raw.lastQuickChatThanksAt;
      if (Number.isFinite(raw.lastHelpSentAt)) rec.lastHelpSentAt = raw.lastHelpSentAt;
      rec.nextThinkAt = this.elapsedSeconds + 1.0 + this.rng() * 1.5;
      this.factions.set(rec.id, rec);
    }

    // 2. Odbuduj tileCount, sumX, sumY oraz borderList/borderIndex prosto z ownerGrid (100% spójności!)
    const w = this.width;
    const h = this.height;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        const ownerId = restoredOwnerGrid[idx];
        if (ownerId <= 0) continue;
        const fac = this.factions.get(ownerId);
        if (!fac || grid[idx] === TERRAIN.WATER) {
          restoredOwnerGrid[idx] = 0;
          continue;
        }
        fac.tileCount += 1;
        fac.sumX += x;
        fac.sumY += y;
        if (x < fac.bboxMinX) fac.bboxMinX = x;
        if (x > fac.bboxMaxX) fac.bboxMaxX = x;
        if (y < fac.bboxMinY) fac.bboxMinY = y;
        if (y > fac.bboxMaxY) fac.bboxMaxY = y;

        let isBorder = false;
        if (x > 0 && grid[idx - 1] !== TERRAIN.WATER && restoredOwnerGrid[idx - 1] !== ownerId) {
          isBorder = true;
        } else if (
          x + 1 < w &&
          grid[idx + 1] !== TERRAIN.WATER &&
          restoredOwnerGrid[idx + 1] !== ownerId
        ) {
          isBorder = true;
        } else if (
          y > 0 &&
          grid[idx - w] !== TERRAIN.WATER &&
          restoredOwnerGrid[idx - w] !== ownerId
        ) {
          isBorder = true;
        } else if (
          y + 1 < h &&
          grid[idx + w] !== TERRAIN.WATER &&
          restoredOwnerGrid[idx + w] !== ownerId
        ) {
          isBorder = true;
        }
        if (isBorder) {
          fac.borderIndex.set(idx, fac.borderList.length);
          fac.borderList.push(idx);
        }
      }
    }

    this.enclaveCheckQueue.clear();
    this.enclaveSeeds.clear();
    this.enclaveSweepTick = 0;

    this.railways.importState(payload.railways);
    this.railways.refreshLogisticsRoutes(this);
    for (const fac of this.factions.values()) {
      if (fac.tileCount > fac.peakTiles) fac.peakTiles = fac.tileCount;
      this.recomputeFactionStats(fac);
      if (fac.tileCount > 0) {
        this.updateFactionLabelAnchor(fac, true);
        for (const port of fac.ports) this.railways.connectPort(this, fac, port);
      }
    }

    // 3. Odtwórz dyplomację, kolej i marynarkę
    this.diplomacy.importState(payload.diplomacy);
    this.naval.importState(payload.naval, this);
    this.importAirPatrols(payload.airPatrols);
    this.airTradeFlights = Array.isArray(payload.airTradeFlights) ? payload.airTradeFlights.filter((flight) =>
      flight && [flight.x, flight.y, flight.targetX, flight.targetY, flight.angle, flight.gold].every(Number.isFinite) &&
      flight.gold > 0 && flight.gold <= AIR_TRADE_MAX_GOLD &&
      this.factions.has(flight.ownerId) && this.factions.has(flight.partnerId) && flight.ownerId !== flight.partnerId
    ).map((flight) => ({ ...flight })) : [];
    this.destroyedLandmarkIds = new Set(Array.isArray(payload.destroyedLandmarkIds)
      ? payload.destroyedLandmarkIds.filter((id) => typeof id === 'string') : []);
    // Beta 1.9.4 zapisywała większy okrąg; pozwól mu zaniknąć w starszym zapisie.
    const maxFalloutRadius = Math.round(132 * getMapBombScale(this.width, this.height));
    this.falloutZones = (Array.isArray(payload.falloutZones) ? payload.falloutZones : []).filter((zone) =>
      zone && [zone.x, zone.y, zone.radius, zone.expiresTick].every(Number.isSafeInteger) &&
      zone.x >= 0 && zone.y >= 0 && zone.x < this.width && zone.y < this.height &&
      zone.radius > 0 && zone.radius <= maxFalloutRadius && zone.expiresTick > this.simTickCount
    ).map((zone) => ({
      ...zone, coreRadius: Number.isSafeInteger(zone.coreRadius) ? Math.min(zone.radius, Math.max(0, zone.coreRadius)) : 0,
    }));
    this.refreshFalloutExposure();
    this.airMissions = (Array.isArray(payload.airMissions) ? payload.airMissions : []).filter((plane) =>
      plane && ['drop', 'support'].includes(plane.kind) && this.factions.has(plane.ownerId) &&
      [plane.x, plane.y, plane.targetX, plane.targetY, plane.angle, plane.troops].every(Number.isFinite) &&
      plane.targetX >= 0 && plane.targetY >= 0 && plane.targetX < this.width && plane.targetY < this.height && plane.troops >= 0
    ).map((plane) => ({ ...plane }));
    this.importMissileState(payload);
    for (const transport of this.naval.transports) this.naval.returnTransportIfAllied(this, transport);

    // 4. Odbuduj aktywne fale ataków na bazie bieżącej granicy
    if (Array.isArray(payload.attacks)) {
      for (let i = 0; i < payload.attacks.length; i += 1) {
        const rawA = payload.attacks[i];
        const attacker = this.factions.get(rawA.attackerId);
        if (!attacker || attacker.tileCount <= 0 || attacker.type === 'resource_guard' || rawA.troopsRemaining < 10) continue;
        const isAllied = rawA.targetOwnerId > 0 && this.diplomacy.isAllied(rawA.attackerId, rawA.targetOwnerId, this.elapsedSeconds);
        const seeds = isAllied ? [] : this.collectTargetBorderSeeds(attacker, rawA.targetOwnerId, rawA.originX, rawA.originY);
        if (seeds.length === 0) {
          attacker.soldiers += rawA.troopsRemaining;
          attacker.troops = attacker.soldiers;
          continue;
        }
        attacker.activeAttackCount += 1;
        const attack = {
          id: rawA.id,
          attackerId: rawA.attackerId,
          targetOwnerId: rawA.targetOwnerId,
          targetLabel: rawA.targetLabel || 'Front',
          originX: rawA.originX,
          originY: rawA.originY,
          troopsRemaining: rawA.troopsRemaining,
          initialTroops: rawA.initialTroops || rawA.troopsRemaining,
          mineDelayUntil: Number(rawA.mineDelayUntil) || 0,
          frontier: new FrontierMinHeap(),
          inFrontier: new Set(),
          frontPixels: new Set(),
          frontSumX: 0,
          frontSumY: 0,
          stepCarry: 0,
        };
        for (let s = 0; s < seeds.length; s += 1) {
          const seed = seeds[s];
          if (!attack.inFrontier.has(seed.idx)) {
            attack.inFrontier.add(seed.idx);
            attack.frontier.push({ idx: seed.idx, score: seed.score });
            this.addFrontPixel(attack, seed.idx);
          }
        }
        this.attacks.push(attack);
      }
    }

    this.stopHostileTrade();
    this.aiController.reset(this.factions);
    this.dirtyPixels = [];
    this.fullOverlayDirty = true;

    // Losowania podczas odbudowy zapisu nie przesuwają zapisanej sekwencji meczu.
    this.rng = createMulberry32(Number.isInteger(payload.rngState) ? payload.rngState : this.seed);
    this.pushEvent(`Wczytano zapis meczu (${formatMatchTime(this.elapsedSeconds)}).`, 'info');
    return true;
  }

  consumeDirtyOverlayState(reusablePixels = []) {
    const full = this.fullOverlayDirty;
    const pixels = this.dirtyPixels;
    this.fullOverlayDirty = false;
    reusablePixels.length = 0;
    this.dirtyPixels = reusablePixels;
    return { full, pixels };
  }
}

export function runDeterminismTest(seed = 777) {
  const ticks = 600;
  const before = PLAYER_ID;
  try {
    const width = 280;
    const height = 200;
    const config = { ...getMapConfigById('world-small'), width, height };
    const grid = new Uint8Array(width * height).fill(TERRAIN.LAND);
    for (let y = 0; y < height; y += 1) {
      grid.fill(TERRAIN.WATER, y * width + 132, y * width + 143);
    }
    const onlinePlayers = [{ nick: 'C4 Test 1' }, { nick: 'C4 Test 2' }];
    const peers = [1, 2].map((id) => {
      const sim = new GameSimulation();
      sim.startOnlineMatch({ width, height, config: { ...config }, grid: grid.slice(), capitals: [] }, {
        seed,
        playerNick: onlinePlayers[0].nick,
        onlinePlayers,
        botCount: 12,
        nationCount: 6,
      }, id);
      for (const player of onlinePlayers.keys()) sim.factions.get(player + 1).gold = 60_000;
      return sim;
    });
    const [host, guest] = peers;
    const orders = new Map([
      [3, [1, 2].map((playerId) => {
        const { x, y } = host.getFactionLabelPosition(host.factions.get(playerId));
        return { tick: 3, playerId, type: 'build', payload: { action: 'place', args: ['city', x, y] } };
      })],
      [6, [1, 2].map((playerId) => {
        const { borderList } = host.factions.get(playerId);
        for (const index of borderList) {
          const x = index % width;
          const neighbors = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width];
          const target = neighbors.find((cell) => host.ownerGrid[cell] === 0 && grid[cell] !== TERRAIN.WATER);
          if (target !== undefined) {
            return {
              tick: 6, playerId, type: 'attack',
              payload: { action: 'launch', args: [target % width, Math.floor(target / width), 1] },
            };
          }
        }
        throw new Error('Brak neutralnego celu przy granicy w teście C4.');
      })],
    ]);
    const nation = [...host.factions.values()].find((faction) => faction.type === 'nation');
    if (!nation) throw new Error('Brak nacji w teście C4.');
    orders.set(9, [{ tick: 9, playerId: 2, type: 'diplomacy', payload: { action: 'send_gold', args: [nation.id, 0.1] } }]);

    let hash = '';
    for (let tick = 0; tick <= ticks; tick += 1) {
      if (tick > 0) {
        if (tick % 23 === 0) {
          for (const faction of guest.factions.values()) {
            guest.getFactionLabelPosition(faction);
            guest.getFactionCentroid(faction);
            guest.diplomacy.getRelation(2, faction.id);
          }
        }
        peers.forEach((sim, index) => {
          asPlayer(index + 1, () => sim.stepOnline(orders.get(tick) ?? [], (_command, result) => {
            if (!result?.ok) throw new Error(result?.message || 'Polecenie testowe zostało odrzucone.');
          }));
        });
      }
      if (tick % 100 !== 0) continue;
      if (peers.some((sim) => sim.simTickCount !== tick)) throw new Error(`Symulacja zatrzymała się przed tickiem ${tick}.`);
      hash = host.getOnlineStateHash();
      const guestHash = guest.getOnlineStateHash();
      if (guestHash !== hash) throw new Error(`Niezgodność w ticku ${tick} (${hash} / ${guestHash}).`);
    }
    console.log(`PASS — C4: identyczne hashe po ${ticks} tickach (${hash}, seed ${host.seed}).`);
    return { ok: true, ticks, hash, seed: host.seed };
  } catch (error) {
    console.error('FAIL — test determinizmu C4.', error.message);
    return { ok: false, error: error.message };
  } finally {
    setLocalPlayerId(before);
  }
}

if (typeof window !== 'undefined') window.__fwDeterminismTest = runDeterminismTest;
