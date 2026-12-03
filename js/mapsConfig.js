/**
 * Konfiguracja 8 dużych map (skala FrontWars i większa), system Tierów stolic (1 | 2 | 3)
 * oraz parametry stref ochronnych stolic botów dla FloatWars.
 *
 * Typy komórek w siatce Uint8Array:
 *   0 = woda
 *   1 = ląd (niziny)
 *   2 = wybrzeże (linia brzegowa)
 *   3 = wyżyny (urozmaicenie terenu)
 *   4 = góry (rzeczywiste pasma)
 *   5 = mega szczyty (najwyższe partie pasm)
 */

export const TERRAIN = Object.freeze({
  WATER: 0,
  LAND: 1,
  COAST: 2,
  HIGHLAND: 3,
  MOUNTAIN: 4,
  PEAK: 5,
});

const RES_MIN_DIST = 45;
export const RES_INCOME = Object.freeze({ coal: 12, oil: 22, gold: 18 });
const RES_FACTORS = Object.freeze({ coal: 0.35, oil: 0.14, gold: 0.12 });
const RES_LIMITS = Object.freeze({ coal: [3, 18], oil: [1, 7], gold: [1, 6] });

export const PALETTE = Object.freeze({
  oceanDeep: [17, 38, 58],
  oceanMid: [22, 47, 71],
  oceanShallow: [29, 59, 86],
  coast: [58, 75, 60],
  landBase: [154, 179, 137],
  landWarm: [164, 187, 144],
  highlandLow: [128, 152, 113],
  highlandPeak: [108, 130, 96],
  mountainLow: [121, 107, 87],
  mountainRidge: [177, 163, 141],
  peakRock: [186, 176, 155],
  peakSnow: [234, 232, 220],
});

// Przybliżone osie pasm (szerokość i długość geograficzna) oraz ich półszerokości w kilometrach.
export const MOUNTAIN_RANGES = [
  { name: 'Alpy', halfWidthKm: 105, hasSummits: true, ridge: [
    [44.1, 7.2], [45.1, 7.0], [45.9, 7.7], [46.5, 9.2],
    [46.7, 10.7], [47.1, 12.2], [47.5, 14.1], [47.6, 15.7],
  ] },
  { name: 'Karpaty', halfWidthKm: 95, ridge: [
    [48.4, 17.2], [49.2, 20.0], [49.3, 22.3], [48.3, 24.1], [47.6, 25.1],
    [46.6, 25.8], [45.5, 25.7], [45.3, 23.6], [44.9, 22.4],
  ] },
  { name: 'Pireneje', halfWidthKm: 70, ridge: [
    [43.1, -1.5], [42.9, -0.5], [42.8, 0.5], [42.6, 1.5], [42.5, 2.7],
  ] },
  { name: 'Kaukaz', halfWidthKm: 100, hasSummits: true, ridge: [
    [44.6, 38.7], [44.0, 40.2], [43.5, 42.4], [42.9, 44.5],
    [42.2, 46.2], [41.4, 47.8], [40.9, 49.1],
  ] },
  { name: 'Ural', halfWidthKm: 115, ridge: [
    [68.0, 65.6], [66.1, 64.5], [64.3, 60.5], [61.5, 59.0], [58.6, 59.3],
    [56.9, 60.0], [54.6, 58.9], [52.4, 58.4], [51.2, 58.2],
  ] },
  { name: 'Himalaje', halfWidthKm: 160, hasSummits: true, ridge: [
    [35.3, 74.6], [34.2, 76.2], [32.4, 77.4], [30.9, 79.3], [30.2, 81.0],
    [28.3, 84.1], [28.0, 86.9], [27.9, 88.4], [28.0, 90.4], [27.7, 92.7], [29.6, 95.1],
  ] },
  { name: 'Andy', halfWidthKm: 185, hasSummits: true, ridge: [
    [9.4, -70.5], [8.1, -71.1], [5.0, -73.2], [1.4, -77.1], [-1.5, -78.7],
    [-5.4, -78.4], [-9.1, -77.6], [-13.0, -72.0], [-16.3, -68.3], [-19.0, -68.9],
    [-22.0, -67.3], [-26.0, -68.4], [-30.0, -70.2], [-34.0, -69.9],
    [-39.0, -71.0], [-45.0, -72.0], [-51.0, -73.0], [-54.6, -69.3],
  ] },
  { name: 'Góry Skaliste', halfWidthKm: 175, ridge: [
    [59.2, -125.0], [55.0, -121.2], [52.9, -118.1], [51.0, -116.5],
    [49.1, -114.1], [46.2, -113.4], [44.6, -111.4], [43.0, -109.8],
    [41.1, -106.4], [39.2, -106.4], [37.0, -106.5], [34.8, -106.7],
  ] },
];

// Wymiary w pikselach i zakres losowanych neutralnych stolic.
export const MAPS_CONFIG = [
  {
    id: 'world-small',
    name: 'Świat (Mały)',
    width: 914,
    height: 470,
    legacySize: { width: 720, height: 370 },
    capitalRange: [17, 22],
    mapScale: 1.27,
    landRatio: 0.32,
    minBots: 15,
    botCap: 160,
    nationCap: 32,
    maxCapitalTier: 3,
    spawnBlockedRadius: 13,
    bounds: { minLon: -175, maxLon: 180, minLat: -58, maxLat: 78 },
    noiseSeed: 101,
    highlandScale: 0.038,
    highlandThreshold: 0.6,
  },
  {
    id: 'world-large',
    name: 'Świat (Wielki)',
    width: 1860,
    height: 936,
    legacySize: { width: 1590, height: 800 },
    capitalRange: [22, 34],
    mapScale: 1.17,
    landRatio: 0.32,
    minBots: 60,
    botCap: 400,
    nationCap: 75,
    maxCapitalTier: 3,
    spawnBlockedRadius: 16,
    bounds: { minLon: -175, maxLon: 180, minLat: -58, maxLat: 78 },
    noiseSeed: 202,
    highlandScale: 0.023,
    highlandThreshold: 0.6,
  },
  {
    id: 'europe-large',
    name: 'Europa (Cała — Wielka)',
    width: 1381,
    height: 983,
    legacySize: { width: 1180, height: 840 },
    capitalRange: [10, 16],
    mapScale: 1.17,
    landRatio: 0.44,
    minBots: 60,
    botCap: 400,
    nationCap: 40,
    maxCapitalTier: 3,
    spawnBlockedRadius: 16,
    bounds: { minLon: -12, maxLon: 46, minLat: 34, maxLat: 71 },
    noiseSeed: 303,
    highlandScale: 0.024,
    highlandThreshold: 0.59,
  },
  {
    id: 'europe-west',
    name: 'Europa Zachodnia',
    width: 983,
    height: 796,
    legacySize: { width: 840, height: 680 },
    capitalRange: [6, 10],
    mapScale: 1.17,
    landRatio: 0.4,
    minBots: 30,
    botCap: 260,
    nationCap: 26,
    maxCapitalTier: 3,
    spawnBlockedRadius: 15,
    bounds: { minLon: -11, maxLon: 19, minLat: 35, maxLat: 61 },
    noiseSeed: 313,
    highlandScale: 0.027,
    highlandThreshold: 0.59,
  },
  {
    id: 'europe-east',
    name: 'Europa Wschodnia',
    width: 983,
    height: 796,
    legacySize: { width: 840, height: 680 },
    capitalRange: [6, 10],
    mapScale: 1.17,
    landRatio: 0.54,
    minBots: 35,
    botCap: 300,
    nationCap: 28,
    maxCapitalTier: 3,
    spawnBlockedRadius: 15,
    bounds: { minLon: 12, maxLon: 48, minLat: 35, maxLat: 70 },
    noiseSeed: 323,
    highlandScale: 0.027,
    highlandThreshold: 0.59,
  },
  {
    id: 'asia',
    name: 'Azja',
    width: 1123,
    height: 796,
    legacySize: { width: 960, height: 680 },
    capitalRange: [10, 16],
    mapScale: 1.17,
    landRatio: 0.48,
    minBots: 40,
    botCap: 320,
    nationCap: 32,
    maxCapitalTier: 3,
    spawnBlockedRadius: 16,
    bounds: { minLon: 45, maxLon: 152, minLat: -10, maxLat: 68 },
    noiseSeed: 404,
    highlandScale: 0.025,
    highlandThreshold: 0.57,
  },
  {
    id: 'north-america',
    name: 'Ameryka Północna',
    width: 983,
    height: 784,
    legacySize: { width: 840, height: 670 },
    capitalRange: [10, 16],
    offlineCapitalRange: [10, 13],
    mapScale: 1.17,
    landRatio: 0.42,
    minBots: 30,
    botCap: 240,
    nationCap: 18,
    maxCapitalTier: 3,
    spawnBlockedRadius: 16,
    bounds: { minLon: -145, maxLon: -52, minLat: 10, maxLat: 72 },
    noiseSeed: 505,
    highlandScale: 0.026,
    highlandThreshold: 0.59,
  },
  {
    id: 'south-america',
    name: 'Ameryka Południowa',
    width: 796,
    height: 983,
    legacySize: { width: 680, height: 840 },
    capitalRange: [10, 16],
    offlineCapitalRange: [10, 14],
    mapScale: 1.17,
    landRatio: 0.38,
    minBots: 25,
    botCap: 220,
    nationCap: 15,
    maxCapitalTier: 3,
    spawnBlockedRadius: 17,
    bounds: { minLon: -84, maxLon: -32, minLat: -56, maxLat: 14 },
    noiseSeed: 606,
    highlandScale: 0.026,
    highlandThreshold: 0.58,
  },
  {
    id: 'africa',
    name: 'Afryka',
    width: 924,
    height: 948,
    legacySize: { width: 790, height: 810 },
    capitalRange: [10, 16],
    mapScale: 1.17,
    landRatio: 0.46,
    minBots: 35,
    botCap: 290,
    nationCap: 30,
    maxCapitalTier: 3,
    spawnBlockedRadius: 16,
    bounds: { minLon: -20, maxLon: 54, minLat: -37, maxLat: 39 },
    noiseSeed: 707,
    highlandScale: 0.026,
    highlandThreshold: 0.6,
  },
  {
    id: 'middle-east',
    name: 'Bliski Wschód',
    width: 983,
    height: 702,
    legacySize: { width: 840, height: 600 },
    capitalRange: [6, 10],
    mapScale: 1.17,
    landRatio: 0.58,
    minBots: 30,
    botCap: 240,
    nationCap: 22,
    maxCapitalTier: 3,
    spawnBlockedRadius: 13,
    bounds: { minLon: 24, maxLon: 66, minLat: 11, maxLat: 43 },
    noiseSeed: 808,
    highlandScale: 0.028,
    highlandThreshold: 0.58,
  },
  {
    id: 'oceania',
    name: 'Oceania',
    width: 1076,
    height: 772,
    legacySize: { width: 920, height: 660 },
    capitalRange: [6, 10],
    offlineCapitalRange: [6, 8],
    mapScale: 1.17,
    landRatio: 0.21,
    minBots: 20,
    botCap: 165,
    nationCap: 15,
    maxCapitalTier: 3,
    spawnBlockedRadius: 15,
    bounds: { minLon: 110, maxLon: 180, minLat: -48, maxLat: 2 },
    noiseSeed: 909,
    highlandScale: 0.027,
    highlandThreshold: 0.59,
  },
];

export const DEFAULT_MAP_ID = 'world-small';
export const COUNTDOWN_SECONDS = 10;

/**
 * Domyślna pula subtelnych, unikalnych premii % (+2.5% do +5%) dla historycznych Dużych Miast.
 */
const DEFAULT_CITY_BONUS_POOL = [
  { popPct: 0.03 },
  { attackPct: 0.03 },
  { defensePct: 0.035 },
  { goldPct: 0.035 },
  { regenPct: 0.03 },
  { tradePct: 0.04 },
  { popPct: 0.025, goldPct: 0.025 },
  { attackPct: 0.025, regenPct: 0.025 },
  { defensePct: 0.03, popPct: 0.02 },
];

/**
 * Dedykowane premie historyczne dla kluczowych metropolii świata.
 */
const EXPLICIT_CITY_BONUSES = Object.freeze({
  budapest: { popPct: 0.03 },
  paris: { attackPct: 0.035 },
  warsaw: { defensePct: 0.035 },
  london: { goldPct: 0.04 },
  berlin: { regenPct: 0.03 },
  istanbul: { tradePct: 0.04 },
  rome: { popPct: 0.025, goldPct: 0.025 },
  moscow: { defensePct: 0.04 },
  washington: { goldPct: 0.035 },
  tokyo: { regenPct: 0.035 },
  beijing: { popPct: 0.04 },
  'new-delhi': { popPct: 0.04 },
  dubai: { tradePct: 0.05 },
  cairo: { defensePct: 0.035 },
  sydney: { tradePct: 0.04 },
  'new-york': { goldPct: 0.045 },
  madrid: { attackPct: 0.03 },
  athens: { tradePct: 0.035 },
  vienna: { goldPct: 0.03 },
  prague: { defensePct: 0.03 },
  kyiv: { regenPct: 0.035 },
  singapore: { tradePct: 0.045 },
  seoul: { regenPct: 0.035 },
  stockholm: { defensePct: 0.035 },
  amsterdam: { tradePct: 0.04 },
  bern: { goldPct: 0.04 },
  lisbon: { tradePct: 0.035 },
  'panama-city': { tradePct: 0.045 },
});

/**
 * Formatuje subtelną premię % historycznego Dużego Miasta do czytelnej etykiety PL.
 */
export function formatCityBonusLabel(bonus) {
  if (!bonus || typeof bonus !== 'object') return '';
  const parts = [];
  const fmt = (val) => {
    const pct = Math.round(val * 1000) / 10;
    return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
  };
  if (bonus.popPct) parts.push(`+${fmt(bonus.popPct)} populacji`);
  if (bonus.attackPct) parts.push(`+${fmt(bonus.attackPct)} siły ataku`);
  if (bonus.defensePct) parts.push(`+${fmt(bonus.defensePct)} obrony`);
  if (bonus.goldPct) parts.push(`+${fmt(bonus.goldPct)} złota`);
  if (bonus.regenPct) parts.push(`+${fmt(bonus.regenPct)} regeneracji`);
  if (bonus.tradePct) parts.push(`+${fmt(bonus.tradePct)} handlu`);
  return parts.join(', ');
}

/**
 * Baza historycznych Dużych Miast (startowo bronionych przez Garnizony Miast) z systemem Tierów (1 | 2 | 3),
 * unikalnymi modelami 2.5D oraz subtelnymi premiami % po podbiciu.
 */
const RAW_CAPITALS = [
  // === TIER 1 (15 najbardziej ikonicznych stolic świata — Świat Mała) ===
  { id: 'paris', name: 'Paryż', country: 'Francja', landmark: 'Wieża Eiffla', lat: 48.8566, lon: 2.3522, tier: 1, modelType: 'eiffel' },
  { id: 'warsaw', name: 'Warszawa', country: 'Polska', landmark: 'Zamek Królewski', lat: 52.2297, lon: 21.0122, tier: 1, modelType: 'warsaw_castle' },
  { id: 'moscow', name: 'Moskwa', country: 'Rosja', landmark: 'Kreml', lat: 55.7558, lon: 37.6173, tier: 1, modelType: 'moscow_kremlin' },
  { id: 'washington', name: 'Waszyngton', country: 'USA', landmark: 'Kapitol', lat: 38.9072, lon: -77.0369, tier: 1, modelType: 'capitol' },
  { id: 'mexico-city', name: 'Meksyk', country: 'Meksyk', landmark: 'Piramida Templo Mayor', lat: 19.4326, lon: -99.1332, tier: 1, modelType: 'aztec_pyramid' },
  { id: 'brasilia', name: 'Brasília', country: 'Brazylia', landmark: 'Katedra w Brasílii', lat: -15.7975, lon: -47.8919, tier: 1, modelType: 'cathedral_modern' },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentyna', landmark: 'Obelisk', lat: -34.6037, lon: -58.3816, tier: 1, modelType: 'obelisk_plaza' },
  { id: 'cairo', name: 'Kair', country: 'Egipt', landmark: 'Piramidy w Gizie', lat: 30.0444, lon: 31.2357, tier: 1, modelType: 'pyramids' },
  { id: 'lagos', name: 'Lagos', country: 'Nigeria', landmark: 'Cytadela Atlantycka', lat: 6.5244, lon: 3.3792, tier: 1, modelType: 'african_citadel' },
  { id: 'cape-town', name: 'Kapsztad', country: 'RPA', landmark: 'Zamek Dobrej Nadziei', lat: -33.9249, lon: 18.4241, tier: 1, modelType: 'fortress_citadel' },
  { id: 'dubai', name: 'Dubaj', country: 'ZEA', landmark: 'Burdż Chalifa', lat: 25.2048, lon: 55.2708, tier: 1, modelType: 'burj_khalifa' },
  { id: 'new-delhi', name: 'Nowe Delhi', country: 'Indie', landmark: 'Brama Indii', lat: 28.6139, lon: 77.209, tier: 1, modelType: 'taj_dome' },
  { id: 'beijing', name: 'Pekin', country: 'Chiny', landmark: 'Zakazane Miasto', lat: 39.9042, lon: 116.4074, tier: 1, modelType: 'pagoda' },
  { id: 'tokyo', name: 'Tokio', country: 'Japonia', landmark: 'Tokyo Tower', lat: 35.6762, lon: 139.6503, tier: 1, modelType: 'tokyo_tower' },
  { id: 'sydney', name: 'Sydney', country: 'Australia', landmark: 'Opera w Sydney', lat: -33.8688, lon: 151.2093, tier: 1, modelType: 'sydney_opera' },

  // === TIER 2 (29 głównych stolic i metropolii — razem 44 na Świat Wielka) ===
  { id: 'london', name: 'Londyn', country: 'Wielka Brytania', landmark: 'Big Ben', lat: 51.5074, lon: -0.1278, tier: 2, modelType: 'big_ben' },
  { id: 'berlin', name: 'Berlin', country: 'Niemcy', landmark: 'Brama Brandenburska', lat: 52.52, lon: 13.405, tier: 2, modelType: 'brandenburg' },
  { id: 'rome', name: 'Rzym', country: 'Włochy', landmark: 'Koloseum', lat: 41.9028, lon: 12.4964, tier: 2, modelType: 'colosseum' },
  { id: 'madrid', name: 'Madryt', country: 'Hiszpania', landmark: 'Pałac Królewski', lat: 40.4168, lon: -3.7038, tier: 2, modelType: 'madrid_palace' },
  { id: 'athens', name: 'Ateny', country: 'Grecja', landmark: 'Partenon', lat: 37.9838, lon: 23.7275, tier: 2, modelType: 'parthenon' },
  { id: 'stockholm', name: 'Sztokholm', country: 'Szwecja', landmark: 'Ratusz w Sztokholmie', lat: 59.3293, lon: 18.0686, tier: 2, modelType: 'nordic_spire' },
  { id: 'kyiv', name: 'Kijów', country: 'Ukraina', landmark: 'Sobór Mądrości Bożej', lat: 50.4501, lon: 30.5234, tier: 2, modelType: 'onion_dome' },
  { id: 'istanbul', name: 'Stambuł', country: 'Turcja', landmark: 'Hagia Sophia', lat: 41.0082, lon: 28.9784, tier: 2, modelType: 'hagia_sophia' },
  { id: 'seoul', name: 'Seul', country: 'Korea Południowa', landmark: 'Pałac Gyeongbokgung', lat: 37.5665, lon: 126.978, tier: 2, modelType: 'pagoda' },
  { id: 'bangkok', name: 'Bangkok', country: 'Tajlandia', landmark: 'Wielki Pałac Królewski', lat: 13.7563, lon: 100.5018, tier: 2, modelType: 'asian_temple' },
  { id: 'jakarta', name: 'Dżakarta', country: 'Indonezja', landmark: 'Świątynia Archipelagu', lat: -6.2088, lon: 106.8456, tier: 2, modelType: 'asian_temple' },
  { id: 'manila', name: 'Manila', country: 'Filipiny', landmark: 'Bastion Zatoki Manilskiej', lat: 14.5995, lon: 120.9842, tier: 2, modelType: 'tropical_spire' },
  { id: 'hanoi', name: 'Hanoi', country: 'Wietnam', landmark: 'Pagoda Jednej Kolumny', lat: 21.0278, lon: 105.8342, tier: 2, modelType: 'pagoda' },
  { id: 'astana', name: 'Astana', country: 'Kazachstan', landmark: 'Wieża Bäjterek', lat: 51.1694, lon: 71.4491, tier: 2, modelType: 'spire_tower' },
  { id: 'tashkent', name: 'Taszkent', country: 'Uzbekistan', landmark: 'Kopuła Jedwabnego Szlaku', lat: 41.2995, lon: 69.2401, tier: 2, modelType: 'steppe_mausoleum' },
  { id: 'ottawa', name: 'Ottawa', country: 'Kanada', landmark: 'Wieża Pokoju', lat: 45.4215, lon: -75.6972, tier: 2, modelType: 'gothic_parliament' },
  { id: 'new-york', name: 'Nowy Jork', country: 'USA', landmark: 'Statua Wolności', lat: 40.7128, lon: -74.006, tier: 2, modelType: 'statue_liberty' },
  { id: 'havana', name: 'Hawana', country: 'Kuba', landmark: 'El Morro', lat: 23.1136, lon: -82.3666, tier: 2, modelType: 'colonial_fort' },
  { id: 'rio-de-janeiro', name: 'Rio de Janeiro', country: 'Brazylia', landmark: 'Pomnik Chrystusa Odkupiciela', lat: -22.9068, lon: -43.1729, tier: 2, modelType: 'christ_monument' },
  { id: 'lima', name: 'Lima', country: 'Peru', landmark: 'Cytadela Pacyfiku', lat: -12.0464, lon: -77.0428, tier: 2, modelType: 'colonial_fort' },
  { id: 'bogota', name: 'Bogota', country: 'Kolumbia', landmark: 'Katedra Andyjska', lat: 4.711, lon: -74.0721, tier: 2, modelType: 'cathedral_euro' },
  { id: 'santiago', name: 'Santiago', country: 'Chile', landmark: 'Monument Kordylierów', lat: -33.4489, lon: -70.6693, tier: 2, modelType: 'obelisk_plaza' },
  { id: 'nairobi', name: 'Nairobi', country: 'Kenia', landmark: 'Wieża KICC', lat: -1.2921, lon: 36.8219, tier: 2, modelType: 'spire_tower' },
  { id: 'addis-ababa', name: 'Addis Abeba', country: 'Etiopia', landmark: 'Twierdza Wyżynna', lat: 9.03, lon: 38.74, tier: 2, modelType: 'african_citadel' },
  { id: 'rabat', name: 'Rabat', country: 'Maroko', landmark: 'Wieża Hassana', lat: 34.0209, lon: -6.8416, tier: 2, modelType: 'islamic_dome' },
  { id: 'algiers', name: 'Algier', country: 'Algieria', landmark: 'Wielki Meczet Algieru', lat: 36.7538, lon: 3.0588, tier: 2, modelType: 'islamic_dome' },
  { id: 'kinshasa', name: 'Kinszasa', country: 'DR Konga', landmark: 'Wieża Kongo', lat: -4.4419, lon: 15.2663, tier: 2, modelType: 'tropical_spire' },
  { id: 'riyadh', name: 'Rijad', country: 'Arabia Saudyjska', landmark: 'Kingdom Centre', lat: 24.7136, lon: 46.6753, tier: 2, modelType: 'arabian_spire' },
  { id: 'tehran', name: 'Teheran', country: 'Iran', landmark: 'Wieża Azadi', lat: 35.6892, lon: 51.389, tier: 2, modelType: 'steppe_mausoleum' },

  // === TIER 3 (Stolice regionalne — widoczne na mapach kontynentalnych i Bliskiego Wschodu) ===
  // Europa
  { id: 'prague', name: 'Praga', country: 'Czechy', landmark: 'Katedra św. Wita', lat: 50.0755, lon: 14.4378, tier: 3, modelType: 'cathedral_euro' },
  { id: 'vienna', name: 'Wiedeń', country: 'Austria', landmark: 'Pałac Hofburg', lat: 48.2082, lon: 16.3738, tier: 3, modelType: 'palace_castle' },
  { id: 'lisbon', name: 'Lizbona', country: 'Portugalia', landmark: 'Wieża Belém', lat: 38.7223, lon: -9.1393, tier: 3, modelType: 'colonial_fort' },
  { id: 'dublin', name: 'Dublin', country: 'Irlandia', landmark: 'Zamek Dubliński', lat: 53.3498, lon: -6.2603, tier: 3, modelType: 'fortress_citadel' },
  { id: 'oslo', name: 'Oslo', country: 'Norwegia', landmark: 'Twierdza Akershus', lat: 59.9139, lon: 10.7522, tier: 3, modelType: 'nordic_spire' },
  { id: 'helsinki', name: 'Helsinki', country: 'Finlandia', landmark: 'Katedra w Helsinkach', lat: 60.1699, lon: 24.9384, tier: 3, modelType: 'nordic_spire' },
  { id: 'bucharest', name: 'Bukareszt', country: 'Rumunia', landmark: 'Pałac Parlamentu', lat: 44.4268, lon: 26.1025, tier: 3, modelType: 'palace_castle' },
  { id: 'budapest', name: 'Budapeszt', country: 'Węgry', landmark: 'Parlament Węgierski', lat: 47.4979, lon: 19.0402, tier: 3, modelType: 'budapest_parliament' },
  { id: 'amsterdam', name: 'Amsterdam', country: 'Holandia', landmark: 'Kamienice nad kanałami', lat: 52.3676, lon: 4.9041, tier: 3, modelType: 'cathedral_euro' },
  { id: 'belgrade', name: 'Belgrad', country: 'Serbia', landmark: 'Cerkiew św. Sawy', lat: 44.7866, lon: 20.4489, tier: 3, modelType: 'fortress_citadel' },
  { id: 'sofia', name: 'Sofia', country: 'Bułgaria', landmark: 'Sobór Aleksandra Newskiego', lat: 42.6977, lon: 23.3219, tier: 3, modelType: 'onion_dome' },
  { id: 'bern', name: 'Berno', country: 'Szwajcaria', landmark: 'Katedra Alpejska', lat: 46.948, lon: 7.4474, tier: 3, modelType: 'cathedral_euro' },

  // Bliski Wschód
  { id: 'baghdad', name: 'Bagdad', country: 'Irak', landmark: 'Złota Kopuła Tygrysu', lat: 33.3152, lon: 44.3661, tier: 3, modelType: 'golden_dome' },
  { id: 'jerusalem', name: 'Jerozolima', country: 'Izrael', landmark: 'Kopuła na Skale', lat: 31.7683, lon: 35.2137, tier: 3, modelType: 'golden_dome' },
  { id: 'ankara', name: 'Ankara', country: 'Turcja', landmark: 'Cytadela Anatolijska', lat: 39.9334, lon: 32.8597, tier: 3, modelType: 'hagia_sophia' },
  { id: 'doha', name: 'Doha', country: 'Katar', landmark: 'Wieża Zatoki', lat: 25.2854, lon: 51.531, tier: 3, modelType: 'spire_tower' },
  { id: 'kuwait-city', name: 'Kuwejt', country: 'Kuwejt', landmark: 'Wieże Kuwejckie', lat: 29.3759, lon: 47.9774, tier: 3, modelType: 'arabian_spire' },
  { id: 'muscat', name: 'Maskat', country: 'Oman', landmark: 'Wielki Meczet Sułtana', lat: 23.588, lon: 58.3829, tier: 3, modelType: 'islamic_dome' },
  { id: 'amman', name: 'Amman', country: 'Jordania', landmark: 'Świątynia Herkulesa', lat: 31.9454, lon: 35.9284, tier: 3, modelType: 'parthenon' },
  { id: 'baku', name: 'Baku', country: 'Azerbejdżan', landmark: 'Flame Towers', lat: 40.4093, lon: 49.8671, tier: 3, modelType: 'spire_tower' },
  { id: 'damascus', name: 'Damaszek', country: 'Syria', landmark: 'Meczet Umajjadów', lat: 33.5138, lon: 36.2765, tier: 3, modelType: 'islamic_dome' },

  // Azja
  { id: 'singapore', name: 'Singapur', country: 'Singapur', landmark: 'Marina Bay', lat: 1.3521, lon: 103.8198, tier: 3, modelType: 'spire_tower' },
  { id: 'kuala-lumpur', name: 'Kuala Lumpur', country: 'Malezja', landmark: 'Petronas Towers', lat: 3.139, lon: 101.6869, tier: 3, modelType: 'twin_towers' },
  { id: 'taipei', name: 'Tajpej', country: 'Tajwan', landmark: 'Taipei 101', lat: 25.033, lon: 121.5654, tier: 3, modelType: 'burj_khalifa' },
  { id: 'islamabad', name: 'Islamabad', country: 'Pakistan', landmark: 'Meczet Fajsala', lat: 33.6844, lon: 73.0479, tier: 3, modelType: 'steppe_mausoleum' },
  { id: 'dhaka', name: 'Dhaka', country: 'Bangladesz', landmark: 'Fort Lalbagh', lat: 23.8103, lon: 90.4125, tier: 3, modelType: 'taj_dome' },
  { id: 'kathmandu', name: 'Katmandu', country: 'Nepal', landmark: 'Stupa Boudhanath', lat: 27.7172, lon: 85.324, tier: 3, modelType: 'asian_temple' },
  { id: 'ulaanbaatar', name: 'Ułan Bator', country: 'Mongolia', landmark: 'Klasztor Gandan', lat: 47.8864, lon: 106.9057, tier: 3, modelType: 'pagoda' },
  { id: 'yangon', name: 'Rangun', country: 'Mjanma', landmark: 'Pagoda Szwedagon', lat: 16.8409, lon: 96.1735, tier: 3, modelType: 'asian_temple' },

  // Ameryka Północna
  { id: 'toronto', name: 'Toronto', country: 'Kanada', landmark: 'CN Tower', lat: 43.6532, lon: -79.3832, tier: 3, modelType: 'tokyo_tower' },
  { id: 'san-francisco', name: 'San Francisco', country: 'USA', landmark: 'Złota Brama', lat: 37.7749, lon: -122.4194, tier: 3, modelType: 'bridge_gate' },
  { id: 'guatemala-city', name: 'Gwatemala', country: 'Gwatemala', landmark: 'Piramida Majów', lat: 14.6349, lon: -90.5069, tier: 3, modelType: 'aztec_pyramid' },
  { id: 'panama-city', name: 'Panama', country: 'Panama', landmark: 'Wieża Kanału', lat: 8.9824, lon: -79.5199, tier: 3, modelType: 'tropical_spire' },
  { id: 'dallas', name: 'Austin', country: 'USA', landmark: 'Kapitol Teksasu', lat: 30.2672, lon: -97.7431, tier: 3, modelType: 'capitol' },
  { id: 'vancouver', name: 'Vancouver', country: 'Kanada', landmark: 'Wieża Pacyfiku', lat: 49.2827, lon: -123.1207, tier: 3, modelType: 'modern_tower' },

  // Ameryka Południowa
  { id: 'caracas', name: 'Caracas', country: 'Wenezuela', landmark: 'Wieże Parque Central', lat: 10.4806, lon: -66.9036, tier: 3, modelType: 'twin_towers' },
  { id: 'quito', name: 'Quito', country: 'Ekwador', landmark: 'Bazylika Równikowa', lat: -0.1807, lon: -78.4678, tier: 3, modelType: 'cathedral_euro' },
  { id: 'la-paz', name: 'La Paz', country: 'Boliwia', landmark: 'Świątynia Tiwanaku', lat: -16.4897, lon: -68.1193, tier: 3, modelType: 'aztec_pyramid' },
  { id: 'montevideo', name: 'Montevideo', country: 'Urugwaj', landmark: 'Pałac Salvo', lat: -34.9011, lon: -56.1645, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'asuncion', name: 'Asunción', country: 'Paragwaj', landmark: 'Pałac López', lat: -25.2637, lon: -57.5759, tier: 3, modelType: 'palace_castle' },

  // Afryka
  { id: 'tunis', name: 'Tunis', country: 'Tunezja', landmark: 'Meczet Zajtuna', lat: 36.8065, lon: 10.1815, tier: 3, modelType: 'islamic_dome' },
  { id: 'dakar', name: 'Dakar', country: 'Senegal', landmark: 'Monument Odrodzenia', lat: 14.7167, lon: -17.4677, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'accra', name: 'Akra', country: 'Ghana', landmark: 'Fort Osu', lat: 5.6037, lon: -0.187, tier: 3, modelType: 'african_citadel' },
  { id: 'luanda', name: 'Luanda', country: 'Angola', landmark: 'Forteca São Miguel', lat: -8.8383, lon: 13.2344, tier: 3, modelType: 'tropical_spire' },
  { id: 'maputo', name: 'Maputo', country: 'Mozambik', landmark: 'Forteca Maputo', lat: -25.9692, lon: 32.5732, tier: 3, modelType: 'colonial_fort' },
  { id: 'antananarivo', name: 'Antananarywa', country: 'Madagaskar', landmark: 'Pałac Rova', lat: -18.8792, lon: 47.5079, tier: 3, modelType: 'palace_castle' },
  { id: 'khartoum', name: 'Chartum', country: 'Sudan', landmark: 'Kopuła Nilu', lat: 15.5007, lon: 32.5599, tier: 3, modelType: 'steppe_mausoleum' },

  // === ROZSZERZONA BAZA PRAWDZIWYCH MIAST (do losowych Garnizonów na prawdziwych koordynatach) ===
  // Europa Zachodnia (dodatkowe 24 miasta)
  { id: 'brussels', name: 'Bruksela', country: 'Belgia', landmark: 'Atomium', lat: 50.8503, lon: 4.3517, tier: 3, modelType: 'gothic_parliament' },
  { id: 'copenhagen', name: 'Kopenhaga', country: 'Dania', landmark: 'Børsen', lat: 55.6761, lon: 12.5683, tier: 3, modelType: 'nordic_spire' },
  { id: 'barcelona', name: 'Barcelona', country: 'Hiszpania', landmark: 'Sagrada Família', lat: 41.3874, lon: 2.1686, tier: 3, modelType: 'cathedral_euro' },
  { id: 'seville', name: 'Sewilla', country: 'Hiszpania', landmark: 'Giralda', lat: 37.3891, lon: -5.9845, tier: 3, modelType: 'islamic_dome' },
  { id: 'valencia', name: 'Walencja', country: 'Hiszpania', landmark: 'Wieże Serranos', lat: 39.4699, lon: -0.3763, tier: 3, modelType: 'fortress_citadel' },
  { id: 'porto', name: 'Porto', country: 'Portugalia', landmark: 'Wieża Clérigos', lat: 41.1579, lon: -8.6291, tier: 3, modelType: 'colonial_fort' },
  { id: 'lyon', name: 'Lyon', country: 'Francja', landmark: 'Bazylika Fourvière', lat: 45.764, lon: 4.8357, tier: 3, modelType: 'cathedral_euro' },
  { id: 'marseille', name: 'Marsylia', country: 'Francja', landmark: 'Notre-Dame de la Garde', lat: 43.2965, lon: 5.3698, tier: 3, modelType: 'fortress_citadel' },
  { id: 'bordeaux', name: 'Bordeaux', country: 'Francja', landmark: 'Brama Cailhau', lat: 44.8378, lon: -0.5792, tier: 3, modelType: 'palace_castle' },
  { id: 'toulouse', name: 'Tuluza', country: 'Francja', landmark: 'Kapitol Tuluzy', lat: 43.6047, lon: 1.4442, tier: 3, modelType: 'palace_castle' },
  { id: 'milan', name: 'Mediolan', country: 'Włochy', landmark: 'Katedra Duomo', lat: 45.4642, lon: 9.19, tier: 3, modelType: 'cathedral_euro' },
  { id: 'venice', name: 'Wenecja', country: 'Włochy', landmark: 'Bazylika św. Marka', lat: 45.4408, lon: 12.3155, tier: 3, modelType: 'palace_castle' },
  { id: 'naples', name: 'Neapol', country: 'Włochy', landmark: 'Castel Nuovo', lat: 40.8518, lon: 14.2681, tier: 3, modelType: 'fortress_citadel' },
  { id: 'palermo', name: 'Palermo', country: 'Włochy', landmark: 'Pałac Normanów', lat: 38.1157, lon: 13.3615, tier: 3, modelType: 'palace_castle' },
  { id: 'florence', name: 'Florencja', country: 'Włochy', landmark: 'Santa Maria del Fiore', lat: 43.7696, lon: 11.2558, tier: 3, modelType: 'cathedral_euro' },
  { id: 'munich', name: 'Monachium', country: 'Niemcy', landmark: 'Frauenkirche', lat: 48.1351, lon: 11.582, tier: 3, modelType: 'cathedral_euro' },
  { id: 'hamburg', name: 'Hamburg', country: 'Niemcy', landmark: 'Ratusz w Hamburgu', lat: 53.5511, lon: 9.9937, tier: 3, modelType: 'gothic_parliament' },
  { id: 'frankfurt', name: 'Frankfurt', country: 'Niemcy', landmark: 'Wieże Men-Hattan', lat: 50.1109, lon: 8.6821, tier: 3, modelType: 'twin_towers' },
  { id: 'cologne', name: 'Kolonia', country: 'Niemcy', landmark: 'Katedra Kolońska', lat: 50.9375, lon: 6.9603, tier: 3, modelType: 'cathedral_euro' },
  { id: 'edinburgh', name: 'Edynburg', country: 'Wielka Brytania', landmark: 'Zamek w Edynburgu', lat: 55.9533, lon: -3.1883, tier: 3, modelType: 'fortress_citadel' },
  { id: 'manchester', name: 'Manchester', country: 'Wielka Brytania', landmark: 'Ratusz Wiktoriański', lat: 53.4808, lon: -2.2426, tier: 3, modelType: 'gothic_parliament' },
  { id: 'zurich', name: 'Zurych', country: 'Szwajcaria', landmark: 'Grossmünster', lat: 47.3769, lon: 8.5417, tier: 3, modelType: 'cathedral_euro' },
  { id: 'bergen', name: 'Bergen', country: 'Norwegia', landmark: 'Twierdza Bergenhus', lat: 60.3913, lon: 5.3221, tier: 3, modelType: 'nordic_spire' },
  { id: 'gothenburg', name: 'Göteborg', country: 'Szwecja', landmark: 'Bastion Skansen Kronan', lat: 57.7089, lon: 11.9746, tier: 3, modelType: 'nordic_spire' },

  // Europa Wschodnia i Północna (dodatkowe 24 miasta)
  { id: 'krakow', name: 'Kraków', country: 'Polska', landmark: 'Zamek na Wawelu', lat: 50.0647, lon: 19.945, tier: 3, modelType: 'palace_castle' },
  { id: 'gdansk', name: 'Gdańsk', country: 'Polska', landmark: 'Żuraw i Bazylika Mariacka', lat: 54.352, lon: 18.6466, tier: 3, modelType: 'gothic_parliament' },
  { id: 'wroclaw', name: 'Wrocław', country: 'Polska', landmark: 'Ratusz Wrocławski', lat: 51.1079, lon: 17.0385, tier: 3, modelType: 'gothic_parliament' },
  { id: 'poznan', name: 'Poznań', country: 'Polska', landmark: 'Zamek Cesarski', lat: 52.4064, lon: 16.9252, tier: 3, modelType: 'palace_castle' },
  { id: 'vilnius', name: 'Wilno', country: 'Litwa', landmark: 'Wieża Giedymina', lat: 54.6872, lon: 25.2797, tier: 3, modelType: 'fortress_citadel' },
  { id: 'riga', name: 'Ryga', country: 'Łotwa', landmark: 'Dom Bractwa Czarnogłowych', lat: 56.9496, lon: 24.1052, tier: 3, modelType: 'nordic_spire' },
  { id: 'tallinn', name: 'Tallinn', country: 'Estonia', landmark: 'Zamek Toompea', lat: 59.437, lon: 24.7536, tier: 3, modelType: 'nordic_spire' },
  { id: 'minsk', name: 'Mińsk', country: 'Białoruś', landmark: 'Brama Mińska', lat: 53.9006, lon: 27.559, tier: 3, modelType: 'pkin' },
  { id: 'lviv', name: 'Lwów', country: 'Ukraina', landmark: 'Ratusz Lwowski', lat: 49.8397, lon: 24.0297, tier: 3, modelType: 'cathedral_euro' },
  { id: 'odesa', name: 'Odessa', country: 'Ukraina', landmark: 'Opera Odeska', lat: 46.4825, lon: 30.7233, tier: 3, modelType: 'palace_castle' },
  { id: 'kharkiv', name: 'Charków', country: 'Ukraina', landmark: 'Derżprom', lat: 49.9935, lon: 36.2304, tier: 3, modelType: 'pkin' },
  { id: 'dnipro', name: 'Dniepr', country: 'Ukraina', landmark: 'Wieże Naddnieprza', lat: 48.4647, lon: 35.0462, tier: 3, modelType: 'twin_towers' },
  { id: 'st-petersburg', name: 'Petersburg', country: 'Rosja', landmark: 'Sobór Zbawiciela na Krwi', lat: 59.9311, lon: 30.3609, tier: 3, modelType: 'saint_basil' },
  { id: 'kazan', name: 'Kazań', country: 'Rosja', landmark: 'Kreml Kazański', lat: 55.7961, lon: 49.1064, tier: 3, modelType: 'onion_dome' },
  { id: 'volgograd', name: 'Wołgograd', country: 'Rosja', landmark: 'Kurhan Mamaja', lat: 48.708, lon: 44.5133, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'rostov', name: 'Rostów nad Donem', country: 'Rosja', landmark: 'Sobór Doński', lat: 47.2357, lon: 39.7015, tier: 3, modelType: 'onion_dome' },
  { id: 'bratislava', name: 'Bratysława', country: 'Słowacja', landmark: 'Zamek Bratysławski', lat: 48.1486, lon: 17.1077, tier: 3, modelType: 'fortress_citadel' },
  { id: 'zagreb', name: 'Zagrzeb', country: 'Chorwacja', landmark: 'Katedra w Zagrzebiu', lat: 45.815, lon: 15.9819, tier: 3, modelType: 'cathedral_euro' },
  { id: 'ljubljana', name: 'Lublana', country: 'Słowenia', landmark: 'Zamek w Lublanie', lat: 46.0569, lon: 14.5058, tier: 3, modelType: 'fortress_citadel' },
  { id: 'sarajevo', name: 'Sarajewo', country: 'Bośnia', landmark: 'Ratusz Vijećnica', lat: 43.8563, lon: 18.4131, tier: 3, modelType: 'islamic_dome' },
  { id: 'tirana', name: 'Tirana', country: 'Albania', landmark: 'Wieża Zegarowa', lat: 41.3275, lon: 19.8187, tier: 3, modelType: 'spire_tower' },
  { id: 'chisinau', name: 'Kiszyniów', country: 'Mołdawia', landmark: 'Łuk Triumfalny', lat: 47.0105, lon: 28.8638, tier: 3, modelType: 'brandenburg' },
  { id: 'thessaloniki', name: 'Saloniki', country: 'Grecja', landmark: 'Biała Wieża', lat: 40.6401, lon: 22.9444, tier: 3, modelType: 'fortress_citadel' },
  { id: 'cluj', name: 'Kluż-Napoka', country: 'Rumunia', landmark: 'Kościół św. Michała', lat: 46.7712, lon: 23.6236, tier: 3, modelType: 'cathedral_euro' },
  { id: 'tampere', name: 'Tampere', country: 'Finlandia', landmark: 'Wieża Näsinneula', lat: 61.4978, lon: 23.761, tier: 3, modelType: 'nordic_spire' },
  { id: 'oulu', name: 'Oulu', country: 'Finlandia', landmark: 'Twierdza Północy', lat: 65.0121, lon: 25.4651, tier: 3, modelType: 'nordic_spire' },
  { id: 'trondheim', name: 'Trondheim', country: 'Norwegia', landmark: 'Katedra Nidaros', lat: 63.4305, lon: 10.3951, tier: 3, modelType: 'nordic_spire' },

  // Oceania (18 prawdziwych miast dla nowej mapy Oceania!)
  { id: 'melbourne', name: 'Melbourne', country: 'Australia', landmark: 'Eureka Tower', lat: -37.8136, lon: 144.9631, tier: 3, modelType: 'spire_tower' },
  { id: 'brisbane', name: 'Brisbane', country: 'Australia', landmark: 'Story Bridge', lat: -27.4705, lon: 153.026, tier: 3, modelType: 'bridge_gate' },
  { id: 'perth', name: 'Perth', country: 'Australia', landmark: 'Bell Tower', lat: -31.9505, lon: 115.8605, tier: 3, modelType: 'spire_tower' },
  { id: 'adelaide', name: 'Adelajda', country: 'Australia', landmark: 'Katedra św. Piotra', lat: -34.9285, lon: 138.6007, tier: 3, modelType: 'cathedral_euro' },
  { id: 'canberra', name: 'Canberra', country: 'Australia', landmark: 'Parlament Australii', lat: -35.2809, lon: 149.13, tier: 3, modelType: 'capitol' },
  { id: 'darwin', name: 'Darwin', country: 'Australia', landmark: 'Bastion Północy', lat: -12.4634, lon: 130.8456, tier: 3, modelType: 'tropical_spire' },
  { id: 'hobart', name: 'Hobart', country: 'Australia', landmark: 'Twierdza Tasmanii', lat: -42.8821, lon: 147.3272, tier: 3, modelType: 'colonial_fort' },
  { id: 'cairns', name: 'Cairns', country: 'Australia', landmark: 'Wieża Rafy', lat: -16.9186, lon: 145.7781, tier: 3, modelType: 'tropical_spire' },
  { id: 'alice-springs', name: 'Alice Springs', country: 'Australia', landmark: 'Cytadela Outbacku', lat: -23.698, lon: 133.8807, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'townsville', name: 'Townsville', country: 'Australia', landmark: 'Fort Queensland', lat: -19.259, lon: 146.8169, tier: 3, modelType: 'colonial_fort' },
  { id: 'auckland', name: 'Auckland', country: 'Nowa Zelandia', landmark: 'Sky Tower', lat: -36.8509, lon: 174.7645, tier: 3, modelType: 'tokyo_tower' },
  { id: 'wellington', name: 'Wellington', country: 'Nowa Zelandia', landmark: 'Beehive Parlament', lat: -41.2865, lon: 174.7762, tier: 3, modelType: 'capitol' },
  { id: 'christchurch', name: 'Christchurch', country: 'Nowa Zelandia', landmark: 'Katedra Południa', lat: -43.5321, lon: 172.6362, tier: 3, modelType: 'cathedral_euro' },
  { id: 'dunedin', name: 'Dunedin', country: 'Nowa Zelandia', landmark: 'Dworzec Dunedin', lat: -45.8788, lon: 170.5028, tier: 3, modelType: 'gothic_parliament' },
  { id: 'port-moresby', name: 'Port Moresby', country: 'Papua-Nowa Gwinea', landmark: 'Dom Parlamentu PNG', lat: -9.4438, lon: 147.1803, tier: 3, modelType: 'asian_temple' },
  { id: 'lae', name: 'Lae', country: 'Papua-Nowa Gwinea', landmark: 'Bastion Zatoki Huon', lat: -6.722, lon: 146.9847, tier: 3, modelType: 'tropical_spire' },
  { id: 'suva', name: 'Suva', country: 'Fidżi', landmark: 'Wieża Pacyfiku', lat: -18.1416, lon: 178.4419, tier: 3, modelType: 'tropical_spire' },
  { id: 'noumea', name: 'Numea', country: 'Nowa Kaledonia', landmark: 'Latarnia Amédée', lat: -22.2758, lon: 166.458, tier: 3, modelType: 'colonial_fort' },
  { id: 'honiara', name: 'Honiara', country: 'Wyspy Salomona', landmark: 'Monument Guadalcanal', lat: -9.4456, lon: 159.9729, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'jayapura', name: 'Jayapura', country: 'Indonezja', landmark: 'Brama Papui', lat: -2.5916, lon: 140.669, tier: 3, modelType: 'asian_temple' },
  { id: 'makassar', name: 'Makasar', country: 'Indonezja', landmark: 'Fort Rotterdam', lat: -5.1477, lon: 119.4327, tier: 3, modelType: 'colonial_fort' },
  { id: 'surabaya', name: 'Surabaja', country: 'Indonezja', landmark: 'Pomnik Bohaterów', lat: -7.2575, lon: 112.7521, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'dili', name: 'Dili', country: 'Timor Wschodni', landmark: 'Pałac Rządowy', lat: -8.5569, lon: 125.5603, tier: 3, modelType: 'colonial_fort' },

  // Dodatkowe metropolie Azji, Ameryk i Afryki dla bogatszych losowań regionalnych
  { id: 'shanghai', name: 'Szanghaj', country: 'Chiny', landmark: 'Oriental Pearl Tower', lat: 31.2304, lon: 121.4737, tier: 3, modelType: 'tokyo_tower' },
  { id: 'guangzhou', name: 'Kanton', country: 'Chiny', landmark: 'Canton Tower', lat: 23.1291, lon: 113.2644, tier: 3, modelType: 'spire_tower' },
  { id: 'chengdu', name: 'Chengdu', country: 'Chiny', landmark: 'Pagoda Syczuanu', lat: 30.5728, lon: 104.0668, tier: 3, modelType: 'pagoda' },
  { id: 'mumbai', name: 'Mumbaj', country: 'Indie', landmark: 'Brama Indii', lat: 19.076, lon: 72.8777, tier: 3, modelType: 'taj_dome' },
  { id: 'kolkata', name: 'Kalkuta', country: 'Indie', landmark: 'Victoria Memorial', lat: 22.5726, lon: 88.3639, tier: 3, modelType: 'taj_dome' },
  { id: 'bengaluru', name: 'Bengaluru', country: 'Indie', landmark: 'Vidhana Soudha', lat: 12.9716, lon: 77.5946, tier: 3, modelType: 'palace_castle' },
  { id: 'osaka', name: 'Osaka', country: 'Japonia', landmark: 'Zamek w Osace', lat: 34.6937, lon: 135.5023, tier: 3, modelType: 'pagoda' },
  { id: 'sapporo', name: 'Sapporo', country: 'Japonia', landmark: 'Wieża Hokkaido', lat: 43.0618, lon: 141.3545, tier: 3, modelType: 'tokyo_tower' },
  { id: 'novosibirsk', name: 'Nowosybirsk', country: 'Rosja', landmark: 'Teatr Syberyjski', lat: 55.0084, lon: 82.9357, tier: 3, modelType: 'pkin' },
  { id: 'vladivostok', name: 'Władywostok', country: 'Rosja', landmark: 'Most Złoty Róg', lat: 43.1155, lon: 131.8855, tier: 3, modelType: 'bridge_gate' },
  { id: 'karachi', name: 'Karaczi', country: 'Pakistan', landmark: 'Mauzoleum Mazar-e-Quaid', lat: 24.8607, lon: 67.0011, tier: 3, modelType: 'steppe_mausoleum' },
  { id: 'chicago', name: 'Chicago', country: 'USA', landmark: 'Willis Tower', lat: 41.8781, lon: -87.6298, tier: 3, modelType: 'twin_towers' },
  { id: 'los-angeles', name: 'Los Angeles', country: 'USA', landmark: 'US Bank Tower', lat: 34.0522, lon: -118.2437, tier: 3, modelType: 'spire_tower' },
  { id: 'miami', name: 'Miami', country: 'USA', landmark: 'Freedom Tower', lat: 25.7617, lon: -80.1918, tier: 3, modelType: 'tropical_spire' },
  { id: 'seattle', name: 'Seattle', country: 'USA', landmark: 'Space Needle', lat: 47.6062, lon: -122.3321, tier: 3, modelType: 'tokyo_tower' },
  { id: 'denver', name: 'Denver', country: 'USA', landmark: 'Kapitol Kolorado', lat: 39.7392, lon: -104.9903, tier: 3, modelType: 'capitol' },
  { id: 'montreal', name: 'Montreal', country: 'Kanada', landmark: 'Bazylika Notre-Dame', lat: 45.5017, lon: -73.5673, tier: 3, modelType: 'cathedral_euro' },
  { id: 'calgary', name: 'Calgary', country: 'Kanada', landmark: 'Calgary Tower', lat: 51.0447, lon: -114.0719, tier: 3, modelType: 'spire_tower' },
  { id: 'monterrey', name: 'Monterrey', country: 'Meksyk', landmark: 'Latarnia Handlu', lat: 25.6866, lon: -100.3161, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'sao-paulo', name: 'São Paulo', country: 'Brazylia', landmark: 'Katedra Sé', lat: -23.5505, lon: -46.6333, tier: 3, modelType: 'cathedral_modern' },
  { id: 'salvador', name: 'Salvador', country: 'Brazylia', landmark: 'Winda Lacerda', lat: -12.9714, lon: -38.5014, tier: 3, modelType: 'colonial_fort' },
  { id: 'manaus', name: 'Manaus', country: 'Brazylia', landmark: 'Teatr Amazoński', lat: -3.119, lon: -60.0217, tier: 3, modelType: 'palace_castle' },
  { id: 'cordoba', name: 'Córdoba', country: 'Argentyna', landmark: 'Katedra w Córdobie', lat: -31.4201, lon: -64.1888, tier: 3, modelType: 'cathedral_euro' },
  { id: 'medellin', name: 'Medellín', country: 'Kolumbia', landmark: 'Wieża Coltejer', lat: 6.2442, lon: -75.5812, tier: 3, modelType: 'spire_tower' },
  { id: 'johannesburg', name: 'Johannesburg', country: 'RPA', landmark: 'Hillbrow Tower', lat: -26.2041, lon: 28.0473, tier: 3, modelType: 'spire_tower' },
  { id: 'casablanca', name: 'Casablanca', country: 'Maroko', landmark: 'Meczet Hassana II', lat: 33.5731, lon: -7.5898, tier: 3, modelType: 'islamic_dome' },
  { id: 'dar-es-salaam', name: 'Dar es Salaam', country: 'Tanzania', landmark: 'Monument Askari', lat: -6.7924, lon: 39.2083, tier: 3, modelType: 'african_citadel' },
  { id: 'abidjan', name: 'Abidżan', country: 'Wybrzeże Kości Słoniowej', landmark: 'Katedra św. Pawła', lat: 5.36, lon: -4.0083, tier: 3, modelType: 'cathedral_modern' },
  { id: 'tripoli', name: 'Trypolis', country: 'Libia', landmark: 'Czerwony Zamek', lat: 32.8872, lon: 13.1913, tier: 3, modelType: 'islamic_dome' },
  { id: 'kampala', name: 'Kampala', country: 'Uganda', landmark: 'Meczet Narodowy', lat: 0.3476, lon: 32.5825, tier: 3, modelType: 'african_citadel' },
  { id: 'lusaka', name: 'Lusaka', country: 'Zambia', landmark: 'Pomnik Wolności', lat: -15.3875, lon: 28.3228, tier: 3, modelType: 'obelisk_plaza' },
  { id: 'harare', name: 'Harare', country: 'Zimbabwe', landmark: 'Wieża Wielkiego Zimbabwe', lat: -17.8252, lon: 31.0335, tier: 3, modelType: 'african_citadel' },
  { id: 'jeddah', name: 'Dżudda', country: 'Arabia Saudyjska', landmark: 'Brama Mekki', lat: 21.4858, lon: 39.1925, tier: 3, modelType: 'arabian_spire' },
  { id: 'izmir', name: 'Izmir', country: 'Turcja', landmark: 'Wieża Zegarowa', lat: 38.4237, lon: 27.1428, tier: 3, modelType: 'hagia_sophia' },
  { id: 'isfahan', name: 'Isfahan', country: 'Iran', landmark: 'Meczet Szacha', lat: 32.6546, lon: 51.668, tier: 3, modelType: 'steppe_mausoleum' },
  { id: 'beirut', name: 'Bejrut', country: 'Liban', landmark: 'Plac Gwiazdy', lat: 33.8938, lon: 35.5018, tier: 3, modelType: 'islamic_dome' },
  { id: 'sanaa', name: 'Sana', country: 'Jemen', landmark: 'Cytadela Sany', lat: 15.3694, lon: 44.191, tier: 3, modelType: 'arabian_spire' },
  { id: 'tbilisi', name: 'Tbilisi', country: 'Gruzja', landmark: 'Twierdza Narikala', lat: 41.7151, lon: 44.8271, tier: 3, modelType: 'fortress_citadel' },
  { id: 'yerevan', name: 'Erywań', country: 'Armenia', landmark: 'Kaskada w Erywaniu', lat: 40.1872, lon: 44.5152, tier: 3, modelType: 'parthenon' },
  { id: 'reykjavik', name: 'Reykjavík', country: 'Islandia', landmark: 'Hallgrímskirkja', lat: 64.142, lon: -21.9266, tier: 3, modelType: 'cathedral_euro' },
  { id: 'belmopan', name: 'Belmopan', country: 'Belize', landmark: 'Budynek Zgromadzenia Narodowego', lat: 17.251, lon: -88.759, tier: 3, modelType: 'city_generic' },
  { id: 'paramaribo', name: 'Paramaribo', country: 'Surinam', landmark: 'Pałac Prezydencki', lat: 5.827, lon: -55.155, tier: 3, modelType: 'city_generic' },
  { id: 'georgetown-gy', name: 'Georgetown', country: 'Gujana', landmark: 'Katedra św. Jerzego', lat: 6.812, lon: -58.163, tier: 3, modelType: 'city_generic' },
  { id: 'praia', name: 'Praia', country: 'Republika Zielonego Przylądka', landmark: 'Pałac Prezydencki', lat: 14.918, lon: -23.509, tier: 3, modelType: 'city_generic' },
  { id: 'gaborone', name: 'Gaborone', country: 'Botswana', landmark: 'Zgromadzenie Narodowe', lat: -24.658, lon: 25.909, tier: 3, modelType: 'city_generic' },
  { id: 'maseru', name: 'Maseru', country: 'Lesotho', landmark: 'Mokorotlo', lat: -29.31, lon: 27.481, tier: 3, modelType: 'city_generic' },
  { id: 'thimphu', name: 'Thimphu', country: 'Bhutan', landmark: 'Tashichho Dzong', lat: 27.489, lon: 89.636, tier: 3, modelType: 'city_generic' },
  { id: 'bandar-seri-begawan', name: 'Bandar Seri Begawan', country: 'Brunei', landmark: 'Meczet Omara Alego Saifuddiena', lat: 4.89, lon: 114.942, tier: 3, modelType: 'city_generic' },
  { id: 'majuro', name: 'Majuro', country: 'Wyspy Marshalla', landmark: 'Kapitol w Majuro', lat: 7.09, lon: 171.38, tier: 3, modelType: 'city_generic' },
];

export const WORLD_CAPITALS = RAW_CAPITALS.map((cap, idx) => {
  const cityBonus = Object.freeze(
    EXPLICIT_CITY_BONUSES[cap.id] || DEFAULT_CITY_BONUS_POOL[idx % DEFAULT_CITY_BONUS_POOL.length]
  );
  return Object.freeze({
    ...cap,
    landmarkId: cap.id,
    isBotCapital: true,
    isHistoricalGrandCity: true,
    resourceMultiplier: 1.5,
    cityBonus,
    cityBonusLabel: formatCityBonusLabel(cityBonus),
    spawnBlockedRadius: cap.tier === 1 ? 1.05 : cap.tier === 2 ? 0.96 : 0.88,
  });
});

const BOMB_REFERENCE_MAP_AREA = 914 * 470; // Świat (Mały)

export function getMapBombScale(width, height) {
  return Math.max(0.35, Math.min(2.6, Math.sqrt(width * height / BOMB_REFERENCE_MAP_AREA)));
}

export function getMapConfigById(mapId) {
  // Zachowaj pełną kompatybilność wsteczną dla zapisów ze starszym ID 'europe'
  const resolvedId = mapId === 'europe' ? 'europe-large' : mapId;
  return MAPS_CONFIG.find((item) => item.id === resolvedId) || MAPS_CONFIG[0];
}

/**
 * Wspólna funkcja pomocnicza (Cegła 5.5 -> Cegła 6): wyznacza dynamiczną liczbę losowych punktów
 * specjalnych (Garnizonów Miast i złóż) na podstawie uczestników meczu
 * z Lobby oraz powierzchni lądu danej mapy.
 *
 * Wzór bazowej siły meczu:
 *   strength = players + nationCount + Math.round(botCount * 0.2)
 *   rawCount = Math.max(minCount, Math.round(strength * factor) + losowo(-1..+2))
 *
 * @param {{ playerCount?: number, players?: number, nationCount?: number, botCount?: number, totalLandPixels?: number }} matchConfig
 * @param {Uint8Array | null} mapGrid
 * @param {number} [factor=0.32]
 * @param {() => number} [rng=Math.random]
 * @param {{ minCount?: number, maxCount?: number, minLandPerPoint?: number }} [limits]
 * @returns {number}
 */
export function computeDynamicPointCount(
  matchConfig = {},
  mapGrid = null,
  factor = 0.32,
  rng = () => 0.5,
  { minCount = 3, maxCount = 44, minLandPerPoint = 3400 } = {}
) {
  const players = Math.max(1, Math.round(Number(matchConfig.playerCount ?? matchConfig.players ?? 1) || 1));
  const nations = Math.max(0, Math.round(Number(matchConfig.nationCount ?? 0) || 0));
  const bots = Math.max(0, Math.round(Number(matchConfig.botCount ?? 0) || 0));

  const strength = players + nations + Math.round(bots * 0.2);
  // Losowe odchylenie z przedziału całkowitego [-1, +2]
  const jitter = Math.floor(rng() * 4) - 1;
  const rawCount = Math.max(minCount, Math.round(strength * factor) + jitter);

  let landPixels = Number(matchConfig.totalLandPixels) || 0;
  if (landPixels <= 0 && mapGrid && mapGrid.length > 0) {
    for (let i = 0; i < mapGrid.length; i += 1) {
      if (mapGrid[i] !== TERRAIN.WATER) landPixels += 1;
    }
  }

  let areaCap = maxCount;
  if (landPixels > 0) {
    areaCap = Math.max(minCount, Math.min(maxCount, Math.floor(landPixels / Math.max(800, minLandPerPoint))));
  }

  return Math.max(minCount, Math.min(areaCap, rawCount));
}

export function generateResourceDeposits(mapData, matchConfig, rng, garrisonZones = []) {
  const { grid, width } = mapData;
  const highGround = [];
  const plains = [];
  const coast = [];
  for (let idx = 0; idx < grid.length; idx += 1) {
    const terrain = grid[idx];
    if (terrain >= TERRAIN.HIGHLAND) highGround.push(idx);
    else if (terrain === TERRAIN.LAND) plains.push(idx);
    else if (terrain === TERRAIN.COAST) coast.push(idx);
  }

  const deposits = [];
  const scale = mapData.config?.mapScale ?? 1;
  const minDistSq = (RES_MIN_DIST * scale) ** 2;
  const takePoint = (pool) => {
    while (pool.length > 0) {
      const pos = Math.floor(rng() * pool.length);
      const idx = pool[pos];
      pool[pos] = pool[pool.length - 1];
      pool.pop();
      const x = idx % width;
      const y = Math.floor(idx / width);
      if (garrisonZones.some((zone) => (x - zone.x) ** 2 + (y - zone.y) ** 2 <= zone.radius ** 2)) continue;
      if (deposits.some((deposit) => (x - deposit.x) ** 2 + (y - deposit.y) ** 2 < minDistSq)) continue;
      return { x, y };
    }
    return null;
  };

  let coalCount = 0;
  for (const [type, factor] of Object.entries(RES_FACTORS)) {
    const [minCount, baseLimit] = RES_LIMITS[type];
    const limit = Math.round(baseLimit * scale);
    const maxCount = type === 'coal' ? limit : Math.min(limit, Math.max(minCount, Math.ceil(coalCount / 2)));
    const count = computeDynamicPointCount(matchConfig, grid, factor * scale, rng, { minCount, maxCount });
    const [preferred, fallback] = type === 'oil' ? [plains, highGround] : [highGround, plains];
    for (let i = 0; i < count; i += 1) {
      const point = takePoint(preferred) ?? takePoint(fallback) ?? takePoint(coast);
      if (!point) break;
      deposits.push({ type, ...point });
    }
    if (type === 'coal') coalCount = deposits.length;
  }
  return deposits;
}

function shuffleWithRng(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

const CAPITAL_SNAP_RADIUS = 2;
const GARRISON_GAP = 2;
export const LEGACY_LARGE_WORLD_SIZE = Object.freeze({ width: 1320, height: 670 });

function worldCapitalRegion(city) {
  if (city.lon < -32) return city.lat < 13 ? 'south-america' : 'north-america';
  if (city.lon >= 110 && city.lat < 0) return 'oceania';
  if (city.lat >= 36 && city.lon < 46 && (city.lon < 31 || city.lat >= 43)) return 'europe';
  if ((city.lon < 33 && city.lat < 37) || (city.lon < 52 && city.lat < 14)) return 'africa';
  return 'asia';
}

/** Przelicza współrzędne miast na udział w szerokości i wysokości wybranej mapy. */
export function getCapitalCatalogue(mapConfig, capitals = WORLD_CAPITALS, maxTier = Infinity) {
  const bounds = mapConfig?.bounds;
  if (!bounds) return [];
  const { minLon, maxLon, minLat, maxLat } = bounds;
  return capitals.flatMap((city) => {
    const nx = (city.lon - minLon) / (maxLon - minLon);
    const ny = (maxLat - city.lat) / (maxLat - minLat);
    if (!(nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) || (city.tier ?? 1) > maxTier) return [];
    return [{ ...city, nx, ny }];
  });
}

function snapCapitalToLand(grid, width, height, x, y) {
  let nearest = null;
  let bestDistance = CAPITAL_SNAP_RADIUS ** 2;
  for (let ny = Math.max(0, Math.ceil(y - CAPITAL_SNAP_RADIUS)); ny <= Math.min(height - 1, Math.floor(y + CAPITAL_SNAP_RADIUS)); ny += 1) {
    for (let nx = Math.max(0, Math.ceil(x - CAPITAL_SNAP_RADIUS)); nx <= Math.min(width - 1, Math.floor(x + CAPITAL_SNAP_RADIUS)); nx += 1) {
      const distance = (nx - x) ** 2 + (ny - y) ** 2;
      if (grid[ny * width + nx] === TERRAIN.WATER || distance > bestDistance || (nearest && distance === bestDistance)) continue;
      nearest = { x: nx, y: ny };
      bestDistance = distance;
    }
  }
  return nearest;
}

export function locateMapCapitals({ config, grid, width, height }, maxTier = Infinity) {
  if (!grid || !width || !height) return [];
  return getCapitalCatalogue(config, WORLD_CAPITALS, maxTier).flatMap((city) => {
    const position = snapCapitalToLand(grid, width, height, city.nx * width, city.ny * height);
    return position ? [{ ...city, ...position }] : [];
  });
}

export function getCapitalRange(config, atlasSource) {
  return (atlasSource === 'offline' && config?.offlineCapitalRange) || config?.capitalRange || [6, 10];
}

export function generateRandomGarrisonCapitals(mapData, matchConfig = {}, rng) {
  try {
    if (!mapData?.grid || !mapData.width || !mapData.height || typeof rng !== 'function') return [];
    const { config } = mapData;
    const baseRadius = Math.round((config?.spawnBlockedRadius || 14) * (config?.mapScale ?? 1));
    const [minCount, maxCount] = getCapitalRange(config, mapData.atlasSource);
    const participants = (matchConfig.playerCount ?? 1) + (matchConfig.nationCount ?? 0)
      + (matchConfig.botCount ?? 0) * 0.1;
    const targetCount = Math.min(maxCount, minCount + Math.floor(participants / 6) + Math.floor(rng() * 3));
    const candidates = shuffleWithRng(locateMapCapitals(mapData), rng);
    const chosen = [];
    const selected = new Set();
    const add = (city) => {
      if (selected.has(city.id)) return false;
      const radius = Math.max(13, Math.min(22, Math.round(baseRadius * (city.spawnBlockedRadius || 1))));
      if (chosen.some((other) =>
        (city.x - other.x) ** 2 + (city.y - other.y) ** 2 < (radius + other.spawnBlockedRadius + GARRISON_GAP) ** 2)) return false;
      chosen.push({ ...city, isBotCapital: true, spawnBlockedRadius: radius });
      selected.add(city.id);
      return true;
    };
    if (config?.id === 'world-large' || config?.id === 'world-small') {
      const australian = candidates.find(({ country }) => country === 'Australia');
      if (australian) add(australian);
      for (const region of ['north-america', 'south-america', 'europe', 'africa', 'asia', 'oceania']) {
        for (const city of candidates) {
          if (worldCapitalRegion(city) === region && add(city)) break;
        }
      }
    }
    for (const city of candidates) {
      if (chosen.length >= targetCount) break;
      add(city);
    }
    return chosen;
  } catch (error) {
    console.error('Nie udało się rozmieścić garnizonów stolic.', error);
    return [];
  }
}
