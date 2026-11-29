/**
 * Konfiguracja 8 dużych map (skala FrontWars i większa), system Tierów stolic (1 | 2 | 3)
 * oraz parametry stref ochronnych stolic botów dla FloatWars.
 *
 * Typy komórek w siatce Uint8Array:
 *   0 = woda
 *   1 = ląd (niziny)
 *   2 = wybrzeże (linia brzegowa)
 *   3 = wyżyny (urozmaicenie terenu)
 */

export const TERRAIN = Object.freeze({
  WATER: 0,
  LAND: 1,
  COAST: 2,
  HIGHLAND: 3,
});

export const PALETTE = Object.freeze({
  oceanDeep: [17, 38, 58],
  oceanMid: [22, 47, 71],
  oceanShallow: [29, 59, 86],
  coast: [58, 75, 60],
  landBase: [154, 179, 137],
  landWarm: [164, 187, 144],
  highlandLow: [128, 152, 113],
  highlandPeak: [108, 130, 96],
});

/**
 * 8 map stref świata w wysokich rozdzielczościach.
 * maxCapitalTier kontroluje gęstość stolic:
 *   1 = Świat (Mała) -> ok. 15 najbardziej ikonicznych stolic
 *   2 = Świat (Wielka) -> ok. 44 stolice (Tier 1 + 2)
 *   3 = Mapy regionalne -> wszystkie pasujące stolice (Tier 1 + 2 + 3)
 */
export const MAPS_CONFIG = [
  {
    id: 'world-small',
    name: 'Świat (Mała)',
    width: 720,
    height: 370,
    maxCapitalTier: 1,
    spawnBlockedRadius: 13,
    bounds: { minLon: -175, maxLon: 180, minLat: -58, maxLat: 78 },
    noiseSeed: 101,
    highlandScale: 0.038,
    highlandThreshold: 0.6,
  },
  {
    id: 'world-large',
    name: 'Świat (Wielka)',
    width: 1320,
    height: 670,
    maxCapitalTier: 2,
    spawnBlockedRadius: 16,
    bounds: { minLon: -175, maxLon: 180, minLat: -58, maxLat: 78 },
    noiseSeed: 202,
    highlandScale: 0.023,
    highlandThreshold: 0.6,
  },
  {
    id: 'europe',
    name: 'Europa',
    width: 860,
    height: 630,
    maxCapitalTier: 3,
    spawnBlockedRadius: 15,
    bounds: { minLon: -12, maxLon: 44, minLat: 34, maxLat: 71 },
    noiseSeed: 303,
    highlandScale: 0.027,
    highlandThreshold: 0.59,
  },
  {
    id: 'asia',
    name: 'Azja',
    width: 960,
    height: 680,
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
    width: 840,
    height: 670,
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
    width: 680,
    height: 840,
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
    width: 790,
    height: 810,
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
    width: 840,
    height: 600,
    maxCapitalTier: 3,
    spawnBlockedRadius: 13,
    bounds: { minLon: 24, maxLon: 66, minLat: 11, maxLat: 43 },
    noiseSeed: 808,
    highlandScale: 0.028,
    highlandThreshold: 0.58,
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
  { id: 'warsaw', name: 'Warszawa', country: 'Polska', landmark: 'Pałac Kultury i Nauki', lat: 52.2297, lon: 21.0122, tier: 1, modelType: 'pkin' },
  { id: 'moscow', name: 'Moskwa', country: 'Rosja', landmark: 'Sobór Wasyla Błogosławionego', lat: 55.7558, lon: 37.6173, tier: 1, modelType: 'saint_basil' },
  { id: 'washington', name: 'Waszyngton', country: 'USA', landmark: 'Kapitol', lat: 38.9072, lon: -77.0369, tier: 1, modelType: 'capitol' },
  { id: 'mexico-city', name: 'Meksyk', country: 'Meksyk', landmark: 'Piramida Templo Mayor', lat: 19.4326, lon: -99.1332, tier: 1, modelType: 'aztec_pyramid' },
  { id: 'brasilia', name: 'Brasília', country: 'Brazylia', landmark: 'Katedra w Brasílii', lat: -15.7975, lon: -47.8919, tier: 1, modelType: 'cathedral_modern' },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentyna', landmark: 'Obelisk', lat: -34.6037, lon: -58.3816, tier: 1, modelType: 'obelisk_plaza' },
  { id: 'cairo', name: 'Kair', country: 'Egipt', landmark: 'Piramidy w Gizie', lat: 30.0444, lon: 31.2357, tier: 1, modelType: 'pyramids' },
  { id: 'lagos', name: 'Lagos', country: 'Nigeria', landmark: 'Cytadela Atlantycka', lat: 6.5244, lon: 3.3792, tier: 1, modelType: 'african_citadel' },
  { id: 'cape-town', name: 'Kapsztad', country: 'RPA', landmark: 'Zamek Dobrej Nadziei', lat: -33.9249, lon: 18.4241, tier: 1, modelType: 'fortress_citadel' },
  { id: 'dubai', name: 'Dubaj', country: 'ZEA', landmark: 'Burdż Chalifa', lat: 25.2048, lon: 55.2708, tier: 1, modelType: 'burj_khalifa' },
  { id: 'new-delhi', name: 'Nowe Delhi', country: 'Indie', landmark: 'Tadź Mahal / Kopuła Indyjska', lat: 28.6139, lon: 77.209, tier: 1, modelType: 'taj_dome' },
  { id: 'beijing', name: 'Pekin', country: 'Chiny', landmark: 'Zakazane Miasto', lat: 39.9042, lon: 116.4074, tier: 1, modelType: 'pagoda' },
  { id: 'tokyo', name: 'Tokio', country: 'Japonia', landmark: 'Tokyo Tower', lat: 35.6762, lon: 139.6503, tier: 1, modelType: 'tokyo_tower' },
  { id: 'sydney', name: 'Sydney', country: 'Australia', landmark: 'Opera w Sydney', lat: -33.8688, lon: 151.2093, tier: 1, modelType: 'sydney_opera' },

  // === TIER 2 (29 głównych stolic i metropolii — razem 44 na Świat Wielka) ===
  { id: 'london', name: 'Londyn', country: 'Wielka Brytania', landmark: 'Big Ben', lat: 51.5074, lon: -0.1278, tier: 2, modelType: 'big_ben' },
  { id: 'berlin', name: 'Berlin', country: 'Niemcy', landmark: 'Brama Brandenburska', lat: 52.52, lon: 13.405, tier: 2, modelType: 'brandenburg' },
  { id: 'rome', name: 'Rzym', country: 'Włochy', landmark: 'Koloseum', lat: 41.9028, lon: 12.4964, tier: 2, modelType: 'colosseum' },
  { id: 'madrid', name: 'Madryt', country: 'Hiszpania', landmark: 'Pałac Królewski', lat: 40.4168, lon: -3.7038, tier: 2, modelType: 'palace_castle' },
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
  { id: 'ottawa', name: 'Ottawa', country: 'Kanada', landmark: 'Wzgórze Parlamentarne', lat: 45.4215, lon: -75.6972, tier: 2, modelType: 'gothic_parliament' },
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
  { id: 'tehran', name: 'Teheran', country: 'Iran', landmark: 'Kopuła Perska', lat: 35.6892, lon: 51.389, tier: 2, modelType: 'steppe_mausoleum' },

  // === TIER 3 (Stolice regionalne — widoczne na mapach kontynentalnych i Bliskiego Wschodu) ===
  // Europa
  { id: 'prague', name: 'Praga', country: 'Czechy', landmark: 'Katedra św. Wita', lat: 50.0755, lon: 14.4378, tier: 3, modelType: 'cathedral_euro' },
  { id: 'vienna', name: 'Wiedeń', country: 'Austria', landmark: 'Pałac Hofburg', lat: 48.2082, lon: 16.3738, tier: 3, modelType: 'palace_castle' },
  { id: 'lisbon', name: 'Lizbona', country: 'Portugalia', landmark: 'Wieża Belém', lat: 38.7223, lon: -9.1393, tier: 3, modelType: 'colonial_fort' },
  { id: 'dublin', name: 'Dublin', country: 'Irlandia', landmark: 'Zamek Dubliński', lat: 53.3498, lon: -6.2603, tier: 3, modelType: 'fortress_citadel' },
  { id: 'oslo', name: 'Oslo', country: 'Norwegia', landmark: 'Twierdza Akershus', lat: 59.9139, lon: 10.7522, tier: 3, modelType: 'nordic_spire' },
  { id: 'helsinki', name: 'Helsinki', country: 'Finlandia', landmark: 'Katedra w Helsinkach', lat: 60.1699, lon: 24.9384, tier: 3, modelType: 'nordic_spire' },
  { id: 'bucharest', name: 'Bukareszt', country: 'Rumunia', landmark: 'Pałac Parlamentu', lat: 44.4268, lon: 26.1025, tier: 3, modelType: 'palace_castle' },
  { id: 'budapest', name: 'Budapeszt', country: 'Węgry', landmark: 'Parlament Węgierski', lat: 47.4979, lon: 19.0402, tier: 3, modelType: 'gothic_parliament' },
  { id: 'amsterdam', name: 'Amsterdam', country: 'Holandia', landmark: 'Królewska Wieża', lat: 52.3676, lon: 4.9041, tier: 3, modelType: 'cathedral_euro' },
  { id: 'belgrade', name: 'Belgrad', country: 'Serbia', landmark: 'Twierdza Kalemegdan', lat: 44.7866, lon: 20.4489, tier: 3, modelType: 'fortress_citadel' },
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
];

export const WORLD_CAPITALS = RAW_CAPITALS.map((cap, idx) => {
  const cityBonus = Object.freeze(
    EXPLICIT_CITY_BONUSES[cap.id] || DEFAULT_CITY_BONUS_POOL[idx % DEFAULT_CITY_BONUS_POOL.length]
  );
  return Object.freeze({
    ...cap,
    isBotCapital: true,
    isHistoricalGrandCity: true,
    resourceMultiplier: 1.5,
    cityBonus,
    cityBonusLabel: formatCityBonusLabel(cityBonus),
    spawnBlockedRadius: cap.tier === 1 ? 1.05 : cap.tier === 2 ? 0.96 : 0.88,
  });
});

export function getMapConfigById(mapId) {
  return MAPS_CONFIG.find((item) => item.id === mapId) || MAPS_CONFIG[0];
}

/**
 * Wspólna funkcja pomocnicza (Cegła 5.5 -> Cegła 6): wyznacza dynamiczną liczbę losowych punktów
 * specjalnych (Garnizonów Miast, a w Cegle 6 również Kopalń Węgla) na podstawie uczestników meczu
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
  rng = Math.random,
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

/**
 * Losuje liczbę i położenie Garnizonów Miast (historycznych Dużych Miast) na wolnych punktach lądu
 * z zachowaniem minimalnego odstępu od innych Garnizonów i linii brzegowej.
 * Każdy wylosowany Garnizon dostaje unikalną nazwę, model 2.5D oraz subtelną premię % (+2.5%..+5%).
 */
export function generateRandomGarrisonCapitals(mapData, matchConfig = {}, rng = Math.random) {
  if (!mapData || !mapData.grid || !mapData.width || !mapData.height) return [];

  const { width, height, grid, config } = mapData;
  const baseRadius = Math.max(13, Math.min(17, Math.round(config?.spawnBlockedRadius || 14)));
  const minAreaPerGarrison = Math.max(2400, Math.round(Math.PI * Math.pow(baseRadius * 1.9, 2)));

  const targetCount = computeDynamicPointCount(matchConfig, grid, 0.32, rng, {
    minCount: 3,
    maxCount: 42,
    minLandPerPoint: minAreaPerGarrison,
  });

  // Zbierz kandydatów na lądzie: najpierw punkty w głębi lądu (min. 4px od wody), z fallbackiem 2px
  const stride = Math.max(2, Math.round(Math.min(width, height) / 140));
  const margin = Math.max(6, Math.min(14, Math.floor(baseRadius * 0.7)));
  const isClearOfWater = (cx, cy, clearance) => {
    for (let dy = -clearance; dy <= clearance; dy += Math.max(1, Math.floor(clearance / 2))) {
      const ny = cy + dy;
      if (ny < 1 || ny >= height - 1) return false;
      for (let dx = -clearance; dx <= clearance; dx += Math.max(1, Math.floor(clearance / 2))) {
        const nx = cx + dx;
        if (nx < 1 || nx >= width - 1) return false;
        if (grid[ny * width + nx] === TERRAIN.WATER) return false;
      }
    }
    return true;
  };

  const interiorCandidates = [];
  const coastalCandidates = [];
  for (let y = margin; y < height - margin; y += stride) {
    for (let x = margin; x < width - margin; x += stride) {
      if (grid[y * width + x] === TERRAIN.WATER) continue;
      if (isClearOfWater(x, y, 4)) {
        interiorCandidates.push({ x, y });
      } else if (isClearOfWater(x, y, 2)) {
        coastalCandidates.push({ x, y });
      }
    }
  }

  const shuffledInterior = shuffleWithRng(interiorCandidates, rng);
  const shuffledCoastal = shuffleWithRng(coastalCandidates, rng);
  const candidatePool = shuffledInterior.concat(shuffledCoastal);

  // Pula nazw/modeli: priorytetowo metropolie z danego regionu mapy, następnie reszta świata
  const bounds = config?.bounds || null;
  const regionalCaps = bounds
    ? WORLD_CAPITALS.filter(
        (c) =>
          c.lon >= bounds.minLon - 4 &&
          c.lon <= bounds.maxLon + 4 &&
          c.lat >= bounds.minLat - 4 &&
          c.lat <= bounds.maxLat + 4
      )
    : [];
  const regionalIds = new Set(regionalCaps.map((c) => c.id));
  const globalCaps = WORLD_CAPITALS.filter((c) => !regionalIds.has(c.id));
  const metropolisPool = shuffleWithRng(regionalCaps, rng).concat(shuffleWithRng(globalCaps, rng));

  const minSpacingStrict = Math.max(baseRadius * 2 + 12, Math.round(Math.min(width, height) * 0.08));
  const minSpacingRelaxed = Math.max(baseRadius * 2 + 6, Math.round(minSpacingStrict * 0.78));

  const chosenPoints = [];
  const tryPlace = (minDist) => {
    const minDistSq = minDist * minDist;
    for (let i = 0; i < candidatePool.length && chosenPoints.length < targetCount; i += 1) {
      const pt = candidatePool[i];
      let ok = true;
      for (let j = 0; j < chosenPoints.length; j += 1) {
        const other = chosenPoints[j];
        const dx = pt.x - other.x;
        const dy = pt.y - other.y;
        if (dx * dx + dy * dy < minDistSq) {
          ok = false;
          break;
        }
      }
      if (ok) {
        chosenPoints.push(pt);
      }
    }
  };

  tryPlace(minSpacingStrict);
  if (chosenPoints.length < targetCount) {
    tryPlace(minSpacingRelaxed);
  }

  return chosenPoints.map((pt, idx) => {
    const tpl = metropolisPool[idx % metropolisPool.length];
    const scaledRadius = Math.max(
      13,
      Math.min(17, Math.round(baseRadius * (tpl.spawnBlockedRadius || 1)))
    );
    return {
      ...tpl,
      id: `${tpl.id}-${idx + 1}`,
      x: pt.x,
      y: pt.y,
      isBotCapital: true,
      isHistoricalGrandCity: true,
      resourceMultiplier: tpl.resourceMultiplier || 1.5,
      spawnBlockedRadius: scaledRadius,
    };
  });
}
