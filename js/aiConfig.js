import { getMapConfigById } from './mapsConfig.js';

/**
 * Konfiguracja frakcji AI (Zwykłe Boty z dynamicznym minimum/maksimum zależnym od mapy i graczy
 * oraz Nacje = Prawdziwe Państwa z możliwością pełnego wyłączenia), 4 poziomy trudności AI,
 * baza prawdziwych państw z geograficznymi punktami (lat, lon) i realistycznymi flagami.
 */

export const DEFAULT_BOT_COUNT = 60;
export const MAX_BOT_COUNT = 400;
export const DEFAULT_NATION_COUNT = 16;
export const MAX_NATION_COUNT = 75;

export const AI_DIFFICULTIES = Object.freeze({
  peaceful: {
    id: 'peaceful',
    label: 'Spokojny',
    modifierLabel: '-20%',
    statMultiplier: 0.8,
    aggression: 0.55,
  },
  balanced: {
    id: 'balanced',
    label: 'Zbalansowany',
    modifierLabel: '100%',
    statMultiplier: 1.0,
    aggression: 1.0,
  },
  hard: {
    id: 'hard',
    label: 'Trudny',
    modifierLabel: '+30%',
    statMultiplier: 1.3,
    aggression: 1.32,
  },
  impossible: {
    id: 'impossible',
    label: 'Niemożliwy',
    modifierLabel: '+65%',
    statMultiplier: 1.65,
    aggression: 1.65,
  },
});

export function getDifficultyConfig(diffId) {
  return AI_DIFFICULTIES[diffId] || AI_DIFFICULTIES.balanced;
}

/**
 * Zwraca minimalną liczbę Zwykłych Botów dopasowaną do wybranej mapy
 * (nigdy 0 — zawsze >= 15–60 zależnie od mapy).
 */
export function getMinBotCountForMap(mapId) {
  const cfg = getMapConfigById(mapId);
  return Math.max(15, Number(cfg?.minBots) || 20);
}

/**
 * Zwraca listę unikalnych prawdziwych państw leżących w granicach wybranej mapy.
 */
export function getRegionalCountriesForMap(mapBounds) {
  if (!mapBounds) return REAL_COUNTRIES;
  const lonSpan = Math.max(1, mapBounds.maxLon - mapBounds.minLon);
  const latSpan = Math.max(1, mapBounds.maxLat - mapBounds.minLat);
  const padLon = Math.min(8, Math.max(3, lonSpan * 0.08));
  const padLat = Math.min(6, Math.max(2.5, latSpan * 0.08));
  const filtered = REAL_COUNTRIES.filter(
    (c) =>
      c.lon >= mapBounds.minLon - padLon &&
      c.lon <= mapBounds.maxLon + padLon &&
      c.lat >= mapBounds.minLat - padLat &&
      c.lat <= mapBounds.maxLat + padLat
  );
  return filtered.length > 0 ? filtered : REAL_COUNTRIES;
}

/**
 * Wylicza dynamiczne limity Botów i Nacji na podstawie powierzchni lądu mapy,
 * liczby slotów graczy oraz realnej puli państw w regionie (Patch 5.6).
 *
 * - Zwykłe Boty (szare): nie można ich wyłączyć (min >= 15–60), max z wolnego lądu.
 * - Nacje (prawdziwe państwa): można całkowicie wyłączyć (min: 0), max twardo ograniczony
 *   skalą mapy, slotami graczy i realną liczbą państw regionu.
 */
export function getMapParticipantLimits(mapId, playerSlots = 1, activeNations = null) {
  const cfg = getMapConfigById(mapId);
  const players = Math.max(1, Math.round(Number(playerSlots) || 1));
  const landArea = Math.max(
    18000,
    Math.round(cfg.width * cfg.height * (Number(cfg.landRatio) || 0.36))
  );
  const regionalPool = getRegionalCountriesForMap(cfg.bounds);
  const regionalCountryCount = regionalPool.length;

  const minBots = Math.max(15, Math.min(60, Number(cfg.minBots) || 20));
  const mapNationCap = Math.min(MAX_NATION_COUNT, Number(cfg.nationCap) || 30);

  // Im więcej slotów graczy, tym mniej wolnego lądu na elitarne Nacje
  const landForNations = Math.max(0, landArea - players * 1150 - minBots * 340);
  const landNationCap = Math.max(0, Math.floor(landForNations / 1750));
  const maxNations = Math.max(
    0,
    Math.min(MAX_NATION_COUNT, mapNationCap, regionalCountryCount, landNationCap)
  );

  const rawDefaultNations = Math.min(
    maxNations,
    Math.max(4, Math.round(maxNations * 0.52))
  );
  const defaultNations = maxNations === 0 ? 0 : Math.min(maxNations, rawDefaultNations);

  const effectiveNations =
    activeNations != null && Number.isFinite(Number(activeNations))
      ? Math.max(0, Math.min(maxNations, Math.round(Number(activeNations))))
      : defaultNations;

  // Wolny ląd na Boty po odliczeniu slotów graczy i aktywnych Nacji
  const freeLandForBots = Math.max(0, landArea - players * 950 - effectiveNations * 1100);
  const mapBotCap = Math.min(MAX_BOT_COUNT, Number(cfg.botCap) || MAX_BOT_COUNT);
  const rawMaxBots = Math.floor(freeLandForBots / 560);
  const maxBots = Math.max(minBots, Math.min(MAX_BOT_COUNT, mapBotCap, rawMaxBots));

  const defaultBots = Math.max(
    minBots,
    Math.min(maxBots, Math.round(minBots + (maxBots - minBots) * 0.42))
  );

  return {
    mapId: cfg.id,
    landArea,
    playerSlots: players,
    regionalCountryCount,
    minBots,
    maxBots,
    defaultBots,
    minNations: 0,
    maxNations,
    defaultNations,
  };
}

/**
 * Skaluje domyślną liczbę Zwykłych Botów pod rozmiar wybranej mapy.
 */
export function getDefaultBotCountForMap(mapId, playerSlots = 1) {
  return getMapParticipantLimits(mapId, playerSlots).defaultBots;
}

/**
 * Zwraca maksymalną liczbę Nacji dostępną na suwaku w Lobby dla wybranej mapy i slotów.
 */
export function getMaxNationsForMap(mapId = 'world-large', playerSlots = 1) {
  return getMapParticipantLimits(mapId, playerSlots).maxNations;
}

/**
 * Zwraca domyślną liczbę Nacji dopasowaną do skali wybranej mapy.
 */
export function getDefaultNationCountForMap(mapId, playerSlots = 1) {
  return getMapParticipantLimits(mapId, playerSlots).defaultNations;
}

/**
 * Konfiguracja maksymalnej liczby graczy (slotów w Lobby) skalowana do rozmiaru mapy (do 100).
 */
export function getPlayerSlotsConfigForMap(mapId) {
  const id = mapId === 'europe' ? 'europe-large' : mapId;
  switch (id) {
    case 'world-large':
      return { min: 2, max: 100, defaultSlots: 50 };
    case 'europe-large':
      return { min: 2, max: 80, defaultSlots: 40 };
    case 'asia':
    case 'north-america':
    case 'africa':
    case 'europe-west':
    case 'europe-east':
    case 'oceania':
      return { min: 2, max: 60, defaultSlots: 30 };
    case 'south-america':
    case 'middle-east':
      return { min: 2, max: 40, defaultSlots: 20 };
    case 'world-small':
    default:
      return { min: 2, max: 30, defaultSlots: 16 };
  }
}

export const BOT_FACTION_CONFIG = Object.freeze({
  id: 'bot',
  label: 'Zwykłe Boty',
  // Silniejsze i żywsze boty — realny opór na mapie zamiast biernych kółek
  maxPopMultiplier: 0.62,
  growthMultiplier: 0.68,
  canBuild: false,
  goldBountyMin: 380,
  goldBountyMax: 760,
});

export const NATION_FACTION_CONFIG = Object.freeze({
  id: 'nation',
  label: 'Nacje (Prawdziwe Państwa AI)',
  // Lekko przycięte tempo śnieżnej kuli (-17% przyrostu na Zbalansowanym), by rywalizacja z graczem była uczciwa
  maxPopMultiplier: 0.94,
  growthMultiplier: 0.83,
  canBuild: true,
  canAlly: true,
  capitalBounty: 2400,
});

export const GARRISON_FACTION_CONFIG = Object.freeze({
  id: 'garrison',
  label: 'Garnizon Miasta',
  color: Object.freeze({
    id: 'garrison-steel',
    hex: '#465668',
    rgb: [70, 86, 104],
    border: [212, 196, 148],
    flag: ['#334155', '#e2c98d', '#475569'],
  }),
  defenseMultiplier: 2.3,
  slowMultiplier: 2.0,
  regenMultiplier: 1.55,
  canBuild: false,
  canAlly: false,
  captureBounty: 1850,
});

/**
 * Rozszerzona kontrastowa paleta 24 żywych barw terytoriów i flag dla Gracza oraz do 80 Nacji.
 */
export const TERRITORY_PALETTE = Object.freeze([
  { id: 'cobalt', hex: '#3b82f6', rgb: [59, 130, 246], border: [24, 68, 162], flag: ['#1d4ed8', '#f8fafc', '#3b82f6'] },
  { id: 'crimson', hex: '#ef4444', rgb: [239, 68, 68], border: [154, 26, 26], flag: ['#dc2626', '#fef2f2', '#991b1b'] },
  { id: 'amber', hex: '#f59e0b', rgb: [245, 158, 11], border: [160, 92, 6], flag: ['#d97706', '#fef3c7', '#b45309'] },
  { id: 'violet', hex: '#8b5cf6', rgb: [139, 92, 246], border: [78, 44, 168], flag: ['#7c3aed', '#ede9fe', '#4c1d95'] },
  { id: 'cyan', hex: '#06b6d4', rgb: [6, 182, 212], border: [8, 110, 134], flag: ['#0891b2', '#ecfeff', '#155e75'] },
  { id: 'rose', hex: '#ec4899', rgb: [236, 72, 153], border: [152, 28, 92], flag: ['#db2777', '#fdf2f8', '#9d174d'] },
  { id: 'orange', hex: '#f97316', rgb: [249, 115, 22], border: [162, 64, 10], flag: ['#ea580c', '#fff7ed', '#9a3412'] },
  { id: 'indigo', hex: '#6366f1', rgb: [99, 102, 241], border: [50, 52, 162], flag: ['#4f46e5', '#eef2ff', '#312e81'] },
  { id: 'teal', hex: '#14b8a6', rgb: [20, 184, 166], border: [10, 110, 98], flag: ['#0d9488', '#f0fdfa', '#115e59'] },
  { id: 'fuchsia', hex: '#d946ef', rgb: [217, 70, 239], border: [134, 26, 154], flag: ['#c026d3', '#fae8ff', '#701a75'] },
  { id: 'sky', hex: '#0ea5e9', rgb: [14, 165, 233], border: [8, 98, 148], flag: ['#0284c7', '#e0f2fe', '#075985'] },
  { id: 'gold', hex: '#eab308', rgb: [234, 179, 8], border: [148, 108, 4], flag: ['#ca8a04', '#fefce8', '#854d0e'] },
  { id: 'coral', hex: '#fb7185', rgb: [251, 113, 133], border: [170, 48, 68], flag: ['#f43f5e', '#fff1f2', '#9f1239'] },
  { id: 'emerald', hex: '#10b981', rgb: [16, 185, 129], border: [8, 112, 74], flag: ['#059669', '#ecfdf5', '#065f46'] },
  { id: 'purple', hex: '#a855f7', rgb: [168, 85, 247], border: [102, 36, 170], flag: ['#9333ea', '#faf5ff', '#581c87'] },
  { id: 'red-deep', hex: '#dc2626', rgb: [220, 38, 38], border: [134, 16, 16], flag: ['#b91c1c', '#fee2e2', '#7f1d1d'] },
  { id: 'lime', hex: '#84cc16', rgb: [132, 204, 22], border: [78, 126, 12], flag: ['#65a30d', '#f7fee7', '#3f6212'] },
  { id: 'blue-steel', hex: '#2563eb', rgb: [37, 99, 235], border: [20, 56, 148], flag: ['#1e40af', '#fde047', '#1d4ed8'] },
  { id: 'scarlet', hex: '#e11d48', rgb: [225, 29, 72], border: [136, 16, 44], flag: ['#be123c', '#fef08a', '#881337'] },
  { id: 'turquoise', hex: '#2dd4bf', rgb: [45, 212, 191], border: [15, 128, 116], flag: ['#0f766e', '#ffffff', '#14b8a6'] },
  { id: 'magenta', hex: '#c026d3', rgb: [192, 38, 211], border: [112, 20, 128], flag: ['#a21caf', '#fef9c3', '#701a75'] },
  { id: 'tangerine', hex: '#ea580c', rgb: [234, 88, 12], border: [142, 48, 8], flag: ['#c2410c', '#f8fafc', '#1e3a8a'] },
  { id: 'cerulean', hex: '#0284c7', rgb: [2, 132, 199], border: [7, 82, 126], flag: ['#0369a1', '#fcd34d', '#0c4a6e'] },
  { id: 'burgundy', hex: '#b91c1c', rgb: [185, 28, 28], border: [112, 14, 14], flag: ['#7f1d1d', '#f59e0b', '#991b1b'] },
]);

/**
 * Baza prawdziwych państw świata z ich geograficznymi środkami (lat, lon) oraz realistycznymi kolorami flag.
 * Służy do geograficznego przypisywania Nacji AI według miejsca ich pojawienia się na mapie.
 */
export const REAL_COUNTRIES = Object.freeze([
  // Europa Zachodnia i Środkowa
  { id: 'pl', name: 'Polska', lat: 52.0, lon: 19.4, flag: ['#ffffff', '#ffffff', '#dc2626'], colorId: 'crimson' },
  { id: 'de', name: 'Niemcy', lat: 51.2, lon: 10.4, flag: ['#18181b', '#dc2626', '#eab308'], colorId: 'amber' },
  { id: 'fr', name: 'Francja', lat: 46.6, lon: 2.3, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'cobalt' },
  { id: 'es', name: 'Hiszpania', lat: 40.3, lon: -3.7, flag: ['#dc2626', '#facc15', '#dc2626'], colorId: 'orange' },
  { id: 'pt', name: 'Portugalia', lat: 39.6, lon: -8.0, flag: ['#15803d', '#dc2626', '#facc15'], colorId: 'emerald' },
  { id: 'it', name: 'Włochy', lat: 42.8, lon: 12.6, flag: ['#16a34a', '#f8fafc', '#dc2626'], colorId: 'teal' },
  { id: 'gb', name: 'Wielka Brytania', lat: 54.0, lon: -2.5, flag: ['#1e3a8a', '#f8fafc', '#dc2626'], colorId: 'red-deep' },
  { id: 'ie', name: 'Irlandia', lat: 53.2, lon: -8.0, flag: ['#16a34a', '#f8fafc', '#f97316'], colorId: 'lime' },
  { id: 'nl', name: 'Holandia', lat: 52.2, lon: 5.3, flag: ['#dc2626', '#f8fafc', '#1d4ed8'], colorId: 'tangerine' },
  { id: 'be', name: 'Belgia', lat: 50.6, lon: 4.5, flag: ['#18181b', '#facc15', '#dc2626'], colorId: 'gold' },
  { id: 'ch', name: 'Szwajcaria', lat: 46.8, lon: 8.2, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'scarlet' },
  { id: 'at', name: 'Austria', lat: 47.6, lon: 14.5, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'coral' },
  { id: 'cz', name: 'Czechy', lat: 49.8, lon: 15.5, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'indigo' },
  { id: 'sk', name: 'Słowacja', lat: 48.7, lon: 19.7, flag: ['#f8fafc', '#2563eb', '#dc2626'], colorId: 'sky' },
  { id: 'hu', name: 'Węgry', lat: 47.2, lon: 19.4, flag: ['#dc2626', '#f8fafc', '#16a34a'], colorId: 'rose' },
  { id: 'dk', name: 'Dania', lat: 56.1, lon: 10.0, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'burgundy' },

  // Skandynawia i Europa Wschodnia / Bałkany
  { id: 'se', name: 'Szwecja', lat: 62.0, lon: 15.5, flag: ['#1d4ed8', '#facc15', '#1d4ed8'], colorId: 'blue-steel' },
  { id: 'no', name: 'Norwegia', lat: 61.5, lon: 8.8, flag: ['#dc2626', '#1e3a8a', '#dc2626'], colorId: 'violet' },
  { id: 'fi', name: 'Finlandia', lat: 63.0, lon: 26.0, flag: ['#f8fafc', '#1d4ed8', '#f8fafc'], colorId: 'cyan' },
  { id: 'ee', name: 'Estonia', lat: 58.7, lon: 25.5, flag: ['#2563eb', '#18181b', '#f8fafc'], colorId: 'cerulean' },
  { id: 'lv', name: 'Łotwa', lat: 56.9, lon: 24.8, flag: ['#991b1b', '#f8fafc', '#991b1b'], colorId: 'burgundy' },
  { id: 'lt', name: 'Litwa', lat: 55.3, lon: 23.9, flag: ['#facc15', '#16a34a', '#dc2626'], colorId: 'amber' },
  { id: 'by', name: 'Białoruś', lat: 53.7, lon: 28.0, flag: ['#dc2626', '#dc2626', '#16a34a'], colorId: 'emerald' },
  { id: 'ua', name: 'Ukraina', lat: 49.0, lon: 31.4, flag: ['#2563eb', '#2563eb', '#facc15'], colorId: 'gold' },
  { id: 'ru', name: 'Rosja', lat: 56.5, lon: 40.5, flag: ['#f8fafc', '#1d4ed8', '#dc2626'], colorId: 'indigo' },
  { id: 'ro', name: 'Rumunia', lat: 45.9, lon: 25.0, flag: ['#1d4ed8', '#facc15', '#dc2626'], colorId: 'purple' },
  { id: 'md', name: 'Mołdawia', lat: 47.2, lon: 28.6, flag: ['#1d4ed8', '#facc15', '#dc2626'], colorId: 'fuchsia' },
  { id: 'bg', name: 'Bułgaria', lat: 42.7, lon: 25.4, flag: ['#f8fafc', '#16a34a', '#dc2626'], colorId: 'lime' },
  { id: 'gr', name: 'Grecja', lat: 39.1, lon: 22.4, flag: ['#2563eb', '#f8fafc', '#2563eb'], colorId: 'sky' },
  { id: 'rs', name: 'Serbia', lat: 44.0, lon: 20.9, flag: ['#dc2626', '#1d4ed8', '#f8fafc'], colorId: 'magenta' },
  { id: 'hr', name: 'Chorwacja', lat: 45.2, lon: 16.0, flag: ['#dc2626', '#f8fafc', '#1d4ed8'], colorId: 'turquoise' },
  { id: 'si', name: 'Słowenia', lat: 46.1, lon: 14.8, flag: ['#f8fafc', '#2563eb', '#dc2626'], colorId: 'cyan' },
  { id: 'ba', name: 'Bośnia', lat: 44.0, lon: 17.8, flag: ['#1e3a8a', '#facc15', '#1e3a8a'], colorId: 'blue-steel' },
  { id: 'al', name: 'Albania', lat: 41.1, lon: 20.0, flag: ['#dc2626', '#18181b', '#dc2626'], colorId: 'crimson' },
  { id: 'mk', name: 'Macedonia', lat: 41.6, lon: 21.7, flag: ['#dc2626', '#facc15', '#dc2626'], colorId: 'orange' },
  { id: 'me', name: 'Czarnogóra', lat: 42.7, lon: 19.3, flag: ['#dc2626', '#eab308', '#dc2626'], colorId: 'coral' },

  // Bliski Wschód i Kaukaz
  { id: 'tr', name: 'Turcja', lat: 39.0, lon: 35.2, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'crimson' },
  { id: 'ge', name: 'Gruzja', lat: 42.2, lon: 43.4, flag: ['#f8fafc', '#dc2626', '#f8fafc'], colorId: 'rose' },
  { id: 'am', name: 'Armenia', lat: 40.2, lon: 44.8, flag: ['#dc2626', '#1d4ed8', '#f59e0b'], colorId: 'tangerine' },
  { id: 'az', name: 'Azerbejdżan', lat: 40.3, lon: 47.6, flag: ['#0ea5e9', '#dc2626', '#16a34a'], colorId: 'cyan' },
  { id: 'ir', name: 'Iran', lat: 32.5, lon: 53.7, flag: ['#16a34a', '#f8fafc', '#dc2626'], colorId: 'emerald' },
  { id: 'iq', name: 'Irak', lat: 33.2, lon: 43.7, flag: ['#dc2626', '#f8fafc', '#18181b'], colorId: 'violet' },
  { id: 'sa', name: 'Arabia Saudyjska', lat: 24.0, lon: 45.0, flag: ['#15803d', '#f8fafc', '#15803d'], colorId: 'teal' },
  { id: 'sy', name: 'Syria', lat: 35.0, lon: 38.5, flag: ['#dc2626', '#f8fafc', '#18181b'], colorId: 'amber' },
  { id: 'jo', name: 'Jordania', lat: 31.2, lon: 36.5, flag: ['#18181b', '#f8fafc', '#16a34a'], colorId: 'coral' },
  { id: 'il', name: 'Izrael', lat: 31.5, lon: 34.9, flag: ['#f8fafc', '#2563eb', '#f8fafc'], colorId: 'sky' },
  { id: 'ae', name: 'ZEA', lat: 24.0, lon: 54.0, flag: ['#dc2626', '#16a34a', '#18181b'], colorId: 'gold' },
  { id: 'om', name: 'Oman', lat: 21.5, lon: 56.5, flag: ['#f8fafc', '#dc2626', '#16a34a'], colorId: 'orange' },
  { id: 'ye', name: 'Jemen', lat: 15.6, lon: 47.5, flag: ['#dc2626', '#f8fafc', '#18181b'], colorId: 'burgundy' },
  { id: 'kw', name: 'Kuwejt', lat: 29.3, lon: 47.6, flag: ['#16a34a', '#f8fafc', '#dc2626'], colorId: 'turquoise' },

  // Afryka
  { id: 'eg', name: 'Egipt', lat: 26.8, lon: 30.8, flag: ['#dc2626', '#f8fafc', '#18181b'], colorId: 'amber' },
  { id: 'ma', name: 'Maroko', lat: 31.8, lon: -6.0, flag: ['#dc2626', '#15803d', '#dc2626'], colorId: 'crimson' },
  { id: 'dz', name: 'Algieria', lat: 28.0, lon: 2.6, flag: ['#16a34a', '#f8fafc', '#dc2626'], colorId: 'emerald' },
  { id: 'tn', name: 'Tunezja', lat: 34.0, lon: 9.5, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'scarlet' },
  { id: 'ly', name: 'Libia', lat: 27.0, lon: 17.5, flag: ['#dc2626', '#18181b', '#16a34a'], colorId: 'teal' },
  { id: 'sd', name: 'Sudan', lat: 15.8, lon: 30.2, flag: ['#dc2626', '#f8fafc', '#18181b'], colorId: 'orange' },
  { id: 'et', name: 'Etiopia', lat: 9.0, lon: 39.5, flag: ['#16a34a', '#facc15', '#dc2626'], colorId: 'lime' },
  { id: 'ke', name: 'Kenia', lat: 0.4, lon: 37.9, flag: ['#18181b', '#dc2626', '#16a34a'], colorId: 'coral' },
  { id: 'tz', name: 'Tanzania', lat: -6.4, lon: 35.0, flag: ['#16a34a', '#facc15', '#0ea5e9'], colorId: 'cyan' },
  { id: 'ng', name: 'Nigeria', lat: 9.1, lon: 8.7, flag: ['#16a34a', '#f8fafc', '#16a34a'], colorId: 'emerald' },
  { id: 'gh', name: 'Ghana', lat: 7.9, lon: -1.1, flag: ['#dc2626', '#facc15', '#16a34a'], colorId: 'gold' },
  { id: 'sn', name: 'Senegal', lat: 14.5, lon: -14.5, flag: ['#16a34a', '#facc15', '#dc2626'], colorId: 'tangerine' },
  { id: 'cd', name: 'Kongo', lat: -3.0, lon: 23.0, flag: ['#0ea5e9', '#facc15', '#dc2626'], colorId: 'cobalt' },
  { id: 'ao', name: 'Angola', lat: -12.3, lon: 17.5, flag: ['#dc2626', '#facc15', '#18181b'], colorId: 'red-deep' },
  { id: 'za', name: 'RPA', lat: -29.0, lon: 24.5, flag: ['#dc2626', '#16a34a', '#1d4ed8'], colorId: 'indigo' },
  { id: 'mz', name: 'Mozambik', lat: -18.5, lon: 35.5, flag: ['#16a34a', '#18181b', '#facc15'], colorId: 'purple' },
  { id: 'mg', name: 'Madagaskar', lat: -19.0, lon: 46.7, flag: ['#f8fafc', '#dc2626', '#16a34a'], colorId: 'rose' },
  { id: 'cm', name: 'Kamerun', lat: 6.0, lon: 12.5, flag: ['#16a34a', '#dc2626', '#facc15'], colorId: 'violet' },
  { id: 'ml', name: 'Mali', lat: 17.0, lon: -3.5, flag: ['#16a34a', '#facc15', '#dc2626'], colorId: 'magenta' },

  // Azja
  { id: 'cn', name: 'Chiny', lat: 35.5, lon: 104.0, flag: ['#dc2626', '#facc15', '#dc2626'], colorId: 'crimson' },
  { id: 'in', name: 'Indie', lat: 21.5, lon: 79.0, flag: ['#f97316', '#f8fafc', '#16a34a'], colorId: 'orange' },
  { id: 'jp', name: 'Japonia', lat: 36.2, lon: 138.3, flag: ['#f8fafc', '#dc2626', '#f8fafc'], colorId: 'rose' },
  { id: 'kr', name: 'Korea Południowa', lat: 36.5, lon: 127.8, flag: ['#f8fafc', '#dc2626', '#1d4ed8'], colorId: 'sky' },
  { id: 'kz', name: 'Kazachstan', lat: 48.0, lon: 67.5, flag: ['#0ea5e9', '#facc15', '#0ea5e9'], colorId: 'cyan' },
  { id: 'mn', name: 'Mongolia', lat: 46.8, lon: 103.8, flag: ['#dc2626', '#1d4ed8', '#dc2626'], colorId: 'indigo' },
  { id: 'pk', name: 'Pakistan', lat: 30.3, lon: 69.3, flag: ['#f8fafc', '#15803d', '#15803d'], colorId: 'emerald' },
  { id: 'th', name: 'Tajlandia', lat: 15.5, lon: 101.0, flag: ['#dc2626', '#1e3a8a', '#dc2626'], colorId: 'violet' },
  { id: 'vn', name: 'Wietnam', lat: 16.0, lon: 107.8, flag: ['#dc2626', '#facc15', '#dc2626'], colorId: 'scarlet' },
  { id: 'id', name: 'Indonezja', lat: -2.5, lon: 118.0, flag: ['#dc2626', '#dc2626', '#f8fafc'], colorId: 'coral' },
  { id: 'my', name: 'Malezja', lat: 4.2, lon: 102.0, flag: ['#1e3a8a', '#dc2626', '#f8fafc'], colorId: 'blue-steel' },
  { id: 'ph', name: 'Filipiny', lat: 12.9, lon: 121.8, flag: ['#1d4ed8', '#facc15', '#dc2626'], colorId: 'turquoise' },
  { id: 'uz', name: 'Uzbekistan', lat: 41.3, lon: 64.5, flag: ['#0ea5e9', '#f8fafc', '#16a34a'], colorId: 'teal' },
  { id: 'mm', name: 'Mjanma', lat: 21.0, lon: 96.0, flag: ['#facc15', '#16a34a', '#dc2626'], colorId: 'amber' },
  { id: 'bd', name: 'Bangladesz', lat: 23.7, lon: 90.4, flag: ['#15803d', '#dc2626', '#15803d'], colorId: 'lime' },

  // Ameryka Północna i Południowa
  { id: 'us', name: 'USA', lat: 39.5, lon: -98.5, flag: ['#1e3a8a', '#f8fafc', '#dc2626'], colorId: 'cobalt' },
  { id: 'ca', name: 'Kanada', lat: 56.0, lon: -106.0, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'crimson' },
  { id: 'mx', name: 'Meksyk', lat: 23.6, lon: -102.5, flag: ['#16a34a', '#f8fafc', '#dc2626'], colorId: 'emerald' },
  { id: 'cu', name: 'Kuba', lat: 21.5, lon: -79.5, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'sky' },
  { id: 'gt', name: 'Gwatemala', lat: 15.7, lon: -90.2, flag: ['#38bdf8', '#f8fafc', '#38bdf8'], colorId: 'cyan' },
  { id: 'pa', name: 'Panama', lat: 8.6, lon: -80.2, flag: ['#f8fafc', '#dc2626', '#1d4ed8'], colorId: 'orange' },
  { id: 'br', name: 'Brazylia', lat: -14.2, lon: -51.9, flag: ['#16a34a', '#facc15', '#1d4ed8'], colorId: 'emerald' },
  { id: 'ar', name: 'Argentyna', lat: -36.5, lon: -64.5, flag: ['#38bdf8', '#f8fafc', '#38bdf8'], colorId: 'sky' },
  { id: 'cl', name: 'Chile', lat: -33.0, lon: -70.6, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'crimson' },
  { id: 'co', name: 'Kolumbia', lat: 4.5, lon: -74.0, flag: ['#facc15', '#1d4ed8', '#dc2626'], colorId: 'gold' },
  { id: 'pe', name: 'Peru', lat: -9.5, lon: -75.0, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'rose' },
  { id: 've', name: 'Wenezuela', lat: 7.5, lon: -66.5, flag: ['#facc15', '#1d4ed8', '#dc2626'], colorId: 'amber' },
  { id: 'bo', name: 'Boliwia', lat: -16.5, lon: -64.5, flag: ['#dc2626', '#facc15', '#16a34a'], colorId: 'orange' },
  { id: 'ec', name: 'Ekwador', lat: -1.5, lon: -78.5, flag: ['#facc15', '#1d4ed8', '#dc2626'], colorId: 'violet' },
  { id: 'uy', name: 'Urugwaj', lat: -32.8, lon: -56.0, flag: ['#f8fafc', '#2563eb', '#facc15'], colorId: 'cyan' },
  { id: 'py', name: 'Paragwaj', lat: -23.4, lon: -58.4, flag: ['#dc2626', '#f8fafc', '#1d4ed8'], colorId: 'coral' },

  // Oceania i Pacyfik (16 prawdziwych państw regionu)
  { id: 'au', name: 'Australia', lat: -25.3, lon: 133.8, flag: ['#1e3a8a', '#f8fafc', '#dc2626'], colorId: 'cobalt' },
  { id: 'nz', name: 'Nowa Zelandia', lat: -41.5, lon: 173.0, flag: ['#1e3a8a', '#dc2626', '#f8fafc'], colorId: 'teal' },
  { id: 'pg', name: 'Papua-Nowa Gwinea', lat: -6.3, lon: 144.0, flag: ['#dc2626', '#facc15', '#18181b'], colorId: 'amber' },
  { id: 'fj', name: 'Fidżi', lat: -17.8, lon: 178.0, flag: ['#38bdf8', '#dc2626', '#f8fafc'], colorId: 'sky' },
  { id: 'sb', name: 'Wyspy Salomona', lat: -9.5, lon: 160.0, flag: ['#1d4ed8', '#facc15', '#16a34a'], colorId: 'lime' },
  { id: 'nc', name: 'Nowa Kaledonia', lat: -21.5, lon: 165.6, flag: ['#1d4ed8', '#dc2626', '#16a34a'], colorId: 'violet' },
  { id: 'vu', name: 'Vanuatu', lat: -16.0, lon: 167.2, flag: ['#dc2626', '#18181b', '#16a34a'], colorId: 'orange' },
  { id: 'tl', name: 'Timor Wschodni', lat: -8.8, lon: 125.7, flag: ['#dc2626', '#facc15', '#18181b'], colorId: 'crimson' },
  { id: 'nr', name: 'Nauru', lat: -0.5, lon: 166.9, flag: ['#1d4ed8', '#facc15', '#1d4ed8'], colorId: 'cerulean' },
  { id: 'ki', name: 'Kiribati', lat: 1.4, lon: 173.0, flag: ['#dc2626', '#f8fafc', '#2563eb'], colorId: 'coral' },
  { id: 'tv', name: 'Tuvalu', lat: -8.5, lon: 179.2, flag: ['#38bdf8', '#facc15', '#1d4ed8'], colorId: 'turquoise' },
  { id: 'to', name: 'Tonga', lat: -21.2, lon: 175.2, flag: ['#dc2626', '#f8fafc', '#dc2626'], colorId: 'rose' },
  { id: 'ws', name: 'Samoa', lat: -13.8, lon: 172.1, flag: ['#dc2626', '#1e3a8a', '#f8fafc'], colorId: 'indigo' },
  { id: 'pw', name: 'Palau', lat: 7.5, lon: 134.5, flag: ['#0ea5e9', '#facc15', '#0ea5e9'], colorId: 'cyan' },
  { id: 'bn', name: 'Brunei', lat: 4.5, lon: 114.7, flag: ['#facc15', '#f8fafc', '#18181b'], colorId: 'gold' },

  // Dodatkowe prawdziwe państwa regionalne (Europa, Bliski Wschód, Afryka, Ameryki, Azja)
  { id: 'lu', name: 'Luksemburg', lat: 49.8, lon: 6.1, flag: ['#dc2626', '#f8fafc', '#38bdf8'], colorId: 'sky' },
  { id: 'mt', name: 'Malta', lat: 35.9, lon: 14.4, flag: ['#f8fafc', '#dc2626', '#f8fafc'], colorId: 'crimson' },
  { id: 'ad', name: 'Andora', lat: 42.5, lon: 1.5, flag: ['#1d4ed8', '#facc15', '#dc2626'], colorId: 'amber' },
  { id: 'xk', name: 'Kosowo', lat: 42.6, lon: 20.9, flag: ['#1d4ed8', '#facc15', '#1d4ed8'], colorId: 'cobalt' },
  { id: 'cy', name: 'Cypr', lat: 35.1, lon: 33.4, flag: ['#f8fafc', '#f59e0b', '#16a34a'], colorId: 'orange' },
  { id: 'lb', name: 'Liban', lat: 33.9, lon: 35.8, flag: ['#dc2626', '#f8fafc', '#16a34a'], colorId: 'rose' },
  { id: 'qa', name: 'Katar', lat: 25.3, lon: 51.2, flag: ['#f8fafc', '#881337', '#881337'], colorId: 'burgundy' },
  { id: 'bh', name: 'Bahrajn', lat: 26.0, lon: 50.5, flag: ['#f8fafc', '#dc2626', '#dc2626'], colorId: 'scarlet' },
  { id: 'tm', name: 'Turkmenistan', lat: 39.0, lon: 59.5, flag: ['#15803d', '#dc2626', '#f8fafc'], colorId: 'emerald' },
  { id: 'af', name: 'Afganistan', lat: 33.9, lon: 66.0, flag: ['#18181b', '#dc2626', '#15803d'], colorId: 'violet' },
  { id: 'np', name: 'Nepal', lat: 28.4, lon: 84.1, flag: ['#dc2626', '#1e3a8a', '#f8fafc'], colorId: 'crimson' },
  { id: 'lk', name: 'Sri Lanka', lat: 7.9, lon: 80.7, flag: ['#f59e0b', '#881337', '#16a34a'], colorId: 'gold' },
  { id: 'kh', name: 'Kambodża', lat: 12.6, lon: 105.0, flag: ['#1d4ed8', '#dc2626', '#1d4ed8'], colorId: 'indigo' },
  { id: 'la', name: 'Laos', lat: 19.8, lon: 102.5, flag: ['#dc2626', '#1e3a8a', '#f8fafc'], colorId: 'cerulean' },
  { id: 'tw', name: 'Tajwan', lat: 23.7, lon: 121.0, flag: ['#dc2626', '#1e3a8a', '#f8fafc'], colorId: 'red-deep' },
  { id: 'sg', name: 'Singapur', lat: 1.35, lon: 103.8, flag: ['#dc2626', '#f8fafc', '#f8fafc'], colorId: 'coral' },
  { id: 'kp', name: 'Korea Północna', lat: 40.3, lon: 127.5, flag: ['#1d4ed8', '#dc2626', '#1d4ed8'], colorId: 'purple' },
  { id: 'kg', name: 'Kirgistan', lat: 41.2, lon: 74.7, flag: ['#dc2626', '#facc15', '#dc2626'], colorId: 'tangerine' },
  { id: 'tj', name: 'Tadżykistan', lat: 38.9, lon: 71.3, flag: ['#dc2626', '#f8fafc', '#16a34a'], colorId: 'teal' },
  { id: 'na', name: 'Namibia', lat: -22.5, lon: 17.1, flag: ['#1d4ed8', '#dc2626', '#16a34a'], colorId: 'sky' },
  { id: 'bw', name: 'Botswana', lat: -22.3, lon: 24.7, flag: ['#38bdf8', '#18181b', '#38bdf8'], colorId: 'cyan' },
  { id: 'zw', name: 'Zimbabwe', lat: -19.0, lon: 29.2, flag: ['#16a34a', '#facc15', '#dc2626'], colorId: 'lime' },
  { id: 'zm', name: 'Zambia', lat: -13.1, lon: 27.8, flag: ['#15803d', '#f97316', '#dc2626'], colorId: 'emerald' },
  { id: 'ug', name: 'Uganda', lat: 1.4, lon: 32.3, flag: ['#18181b', '#facc15', '#dc2626'], colorId: 'amber' },
  { id: 'so', name: 'Somalia', lat: 5.2, lon: 46.2, flag: ['#38bdf8', '#f8fafc', '#38bdf8'], colorId: 'cerulean' },
  { id: 'ne', name: 'Niger', lat: 17.6, lon: 8.1, flag: ['#f97316', '#f8fafc', '#16a34a'], colorId: 'orange' },
  { id: 'td', name: 'Czad', lat: 15.5, lon: 18.7, flag: ['#1e3a8a', '#facc15', '#dc2626'], colorId: 'indigo' },
  { id: 'ci', name: 'Wybrzeże Kości Słoniowej', lat: 7.5, lon: -5.5, flag: ['#f97316', '#f8fafc', '#16a34a'], colorId: 'tangerine' },
  { id: 'mr', name: 'Mauretania', lat: 21.0, lon: -10.9, flag: ['#dc2626', '#15803d', '#facc15'], colorId: 'teal' },
  { id: 'gn', name: 'Gwinea', lat: 9.9, lon: -9.7, flag: ['#dc2626', '#facc15', '#16a34a'], colorId: 'gold' },
  { id: 'hn', name: 'Honduras', lat: 15.2, lon: -86.2, flag: ['#0ea5e9', '#f8fafc', '#0ea5e9'], colorId: 'sky' },
  { id: 'ni', name: 'Nikaragua', lat: 12.9, lon: -85.2, flag: ['#2563eb', '#f8fafc', '#2563eb'], colorId: 'cobalt' },
  { id: 'cr', name: 'Kostaryka', lat: 9.7, lon: -83.8, flag: ['#1d4ed8', '#dc2626', '#1d4ed8'], colorId: 'rose' },
  { id: 'sv', name: 'Salwador', lat: 13.8, lon: -88.9, flag: ['#1d4ed8', '#f8fafc', '#1d4ed8'], colorId: 'cerulean' },
  { id: 'do', name: 'Dominikana', lat: 18.7, lon: -70.2, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'crimson' },
  { id: 'ht', name: 'Haiti', lat: 19.0, lon: -72.3, flag: ['#1d4ed8', '#dc2626', '#dc2626'], colorId: 'violet' },
  { id: 'jm', name: 'Jamajka', lat: 18.1, lon: -77.3, flag: ['#16a34a', '#facc15', '#18181b'], colorId: 'lime' },
  { id: 'bz', name: 'Belize', lat: 17.2, lon: -88.5, flag: ['#1d4ed8', '#f8fafc', '#dc2626'], colorId: 'teal' },
  { id: 'bs', name: 'Bahamy', lat: 25.0, lon: -77.4, flag: ['#06b6d4', '#facc15', '#18181b'], colorId: 'cyan' },
  { id: 'gy', name: 'Gujana', lat: 4.9, lon: -58.9, flag: ['#16a34a', '#facc15', '#dc2626'], colorId: 'emerald' },
  { id: 'sr', name: 'Surinam', lat: 3.9, lon: -56.0, flag: ['#16a34a', '#dc2626', '#facc15'], colorId: 'amber' },
  { id: 'tt', name: 'Trynidad i Tobago', lat: 10.7, lon: -61.2, flag: ['#dc2626', '#18181b', '#f8fafc'], colorId: 'scarlet' },
]);

/**
 * Stonowana szaro-beżowa paleta dla Zwykłych Botów (wyraźnie odróżnia je od Nacji i gracza).
 */
export const BOT_MUTED_PALETTE = Object.freeze([
  { id: 'slate-1', hex: '#8b939c', rgb: [139, 147, 156], border: [78, 84, 92] },
  { id: 'stone-2', hex: '#9c968a', rgb: [156, 150, 138], border: [92, 87, 78] },
  { id: 'ash-3', hex: '#7f8a8e', rgb: [127, 138, 142], border: [70, 79, 82] },
  { id: 'sand-4', hex: '#a39987', rgb: [163, 153, 135], border: [100, 92, 78] },
  { id: 'pewter-5', hex: '#888f96', rgb: [136, 143, 150], border: [76, 82, 88] },
  { id: 'taupe-6', hex: '#948b84', rgb: [148, 139, 132], border: [86, 80, 75] },
]);

const BOT_NAME_PREFIXES = [
  'Klan',
  'Osada',
  'Ród',
  'Straż',
  'Horda',
  'Wolne',
  'Związek',
  'Księstwo',
  'Liga',
  'Marchia',
];

const BOT_NAME_ROOTS = [
  'Północy',
  'Doliny',
  'Stepu',
  'Wybrzeża',
  'Wzgórz',
  'Rzeki',
  'Kniei',
  'Przełęczy',
  'Borów',
  'Nizin',
  'Skalny',
  'Żelazny',
  'Wiatru',
  'Granicy',
  'Zatoki',
  'Wschodu',
  'Zachodu',
  'Południa',
  'Bursztynu',
  'Srebra',
];

const DIRECTIONAL_PREFIXES = [
  'Północna',
  'Południowa',
  'Zachodnia',
  'Wschodnia',
  'Środkowa',
  'Górna',
  'Dolna',
  'Nadbrzeżna',
  'Nowa',
  'Stara',
];

export function generateBotTribalName(index) {
  const prefix = BOT_NAME_PREFIXES[index % BOT_NAME_PREFIXES.length];
  const root = BOT_NAME_ROOTS[Math.floor(index / BOT_NAME_PREFIXES.length) % BOT_NAME_ROOTS.length];
  const suffixNum = Math.floor(index / (BOT_NAME_PREFIXES.length * BOT_NAME_ROOTS.length));
  return suffixNum > 0 ? `${prefix} ${root} ${suffixNum + 1}` : `${prefix} ${root}`;
}

function geoDistanceSq(lat1, lon1, lat2, lon2) {
  const avgLatRad = ((lat1 + lat2) * 0.5 * Math.PI) / 180;
  const cosLat = Math.max(0.25, Math.cos(avgLatRad));
  const dLat = lat1 - lat2;
  const dLon = (lon1 - lon2) * cosLat;
  return dLat * dLat + dLon * dLon;
}

/**
 * Przypisuje Nacji najbliższe wolne PRAWDZIWE państwo z regionu punktu (lat, lon).
 * Jeśli wszystkie państwa w danym regionie mapy zostały już wykorzystane, wybiera najbliższe
 * państwo z regionu z geograficznym prefiksem (np. „Północna Francja”) — NIGDY z drugiego końca świata.
 */
export function pickRealCountryForLocation(
  lat,
  lon,
  mapBounds = null,
  usedCountryIds = new Set(),
  usedNames = new Set(),
  nationIndex = 0,
  playerColorId = 'cobalt'
) {
  const regionalPool = getRegionalCountriesForMap(mapBounds);

  // 1. Szukaj najbliższego wolnego PRAWDZIWEGO państwa w regionie mapy
  let bestUnused = null;
  let bestUnusedDist = Infinity;
  for (let i = 0; i < regionalPool.length; i += 1) {
    const c = regionalPool[i];
    if (usedCountryIds.has(c.id) || usedNames.has(c.name)) continue;
    const dSq = geoDistanceSq(lat, lon, c.lat, c.lon);
    if (dSq < bestUnusedDist) {
      bestUnusedDist = dSq;
      bestUnused = c;
    }
  }

  // 2. Jeśli pula regionu jest pełna, wybierz najbliższe geograficznie wolne prawdziwe państwo z sąsiedztwa
  //    (eliminuje brzydkie klony typu „Australia 5” czy „Południowo Timor Wschodni”)
  if (!bestUnused) {
    for (let i = 0; i < REAL_COUNTRIES.length; i += 1) {
      const c = REAL_COUNTRIES[i];
      if (usedCountryIds.has(c.id) || usedNames.has(c.name)) continue;
      const dSq = geoDistanceSq(lat, lon, c.lat, c.lon);
      if (dSq < bestUnusedDist) {
        bestUnusedDist = dSq;
        bestUnused = c;
      }
    }
  }

  let chosenCountry = bestUnused;
  let resolvedName = '';

  if (chosenCountry) {
    usedCountryIds.add(chosenCountry.id);
    resolvedName = chosenCountry.name;
    usedNames.add(resolvedName);
  } else {
    // Ostateczny fallback wyłącznie gdyby przekroczono całą światową bazę >140 państw
    chosenCountry = regionalPool[nationIndex % regionalPool.length] || REAL_COUNTRIES[0];
    resolvedName = generateBotTribalName(nationIndex + 50);
    usedNames.add(resolvedName);
  }

  const fallbackColor = pickNationColor(nationIndex, playerColorId);
  const preferredPalette = TERRITORY_PALETTE.find(
    (c) => c.id === chosenCountry.colorId && c.id !== playerColorId
  );
  const baseColor = bestUnused && preferredPalette ? preferredPalette : fallbackColor;

  return {
    countryId: chosenCountry.id,
    name: resolvedName,
    color: {
      ...baseColor,
      flag: chosenCountry.flag,
    },
  };
}

/**
 * Kompatybilny helper (zwraca unikalne prawdziwe państwo bez fikcyjnych nazw).
 */
export function generateExtraNationName(index, usedNames = new Set()) {
  const c = REAL_COUNTRIES[index % REAL_COUNTRIES.length];
  if (!usedNames.has(c.name)) {
    usedNames.add(c.name);
    return c.name;
  }
  for (let i = 0; i < REAL_COUNTRIES.length; i += 1) {
    const alt = REAL_COUNTRIES[(index + i) % REAL_COUNTRIES.length];
    if (!usedNames.has(alt.name)) {
      usedNames.add(alt.name);
      return alt.name;
    }
  }
  for (let p = 0; p < DIRECTIONAL_PREFIXES.length; p += 1) {
    const cand = `${DIRECTIONAL_PREFIXES[p]} ${c.name}`;
    if (!usedNames.has(cand)) {
      usedNames.add(cand);
      return cand;
    }
  }
  const fallback = `${c.name} #${index + 1}`;
  usedNames.add(fallback);
  return fallback;
}

export function pickBotMutedColor(botIndex) {
  return BOT_MUTED_PALETTE[botIndex % BOT_MUTED_PALETTE.length];
}

/**
 * Automatycznie przypisuje graczowi wyraźny, kontrastowy kolor terytorium.
 */
export function pickAutoPlayerColor(nick = 'Dowódca') {
  const str = String(nick || 'Dowódca').trim() || 'Dowódca';
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const preferredPool = TERRITORY_PALETTE.slice(0, 6);
  const idx = Math.abs(hash) % preferredPool.length;
  return preferredPool[idx];
}

/**
 * Zwraca kolor i 3-paskową flagę Nacji z pominięciem koloru gracza.
 */
export function pickNationColor(nationIndex, playerColorId) {
  const available = TERRITORY_PALETTE.filter((c) => c.id !== playerColorId);
  const base = available[nationIndex % available.length];
  const cycle = Math.floor(nationIndex / available.length);
  if (cycle === 0) return base;

  const alt = available[(nationIndex + cycle * 5) % available.length];
  const variantFlag =
    cycle % 2 === 1
      ? [base.flag[0], alt.flag[0], base.flag[2]]
      : [alt.flag[0], '#f8fafc', base.flag[0]];
  return {
    ...base,
    flag: variantFlag,
  };
}

/**
 * Wybiera do `nationCount` historycznych stolic z aktualnej mapy (zachowane dla kompatybilności).
 */
export function selectNationCapitals(capitals, nationCount) {
  if (!Array.isArray(capitals) || capitals.length === 0) return [];
  const limit = Math.max(0, Math.min(MAX_NATION_COUNT, Math.round(Number(nationCount) || 0)));
  if (limit === 0) return [];

  const sorted = [...capitals].sort((a, b) => {
    const tierDiff = (a.tier || 3) - (b.tier || 3);
    if (tierDiff !== 0) return tierDiff;
    return String(a.id).localeCompare(String(b.id));
  });

  return sorted.slice(0, Math.min(limit, sorted.length));
}
