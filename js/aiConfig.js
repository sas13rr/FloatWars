/**
 * Konfiguracja frakcji AI (do 200 Zwykłych Botów + do 80 Elitarnych Nacji),
 * 4 poziomy trudności AI, automatyczna paleta kolorów gracza/Nacji, stonowana paleta botów,
 * unikalne generowane nazwy dodatkowych Nacji oraz 3-paskowe flagi.
 */

export const DEFAULT_BOT_COUNT = 50;
export const MAX_BOT_COUNT = 200;
export const DEFAULT_NATION_COUNT = 16;
export const MAX_NATION_COUNT = 80;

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
 * Skaluje domyślną liczbę Zwykłych Botów pod rozmiar wybranej mapy.
 */
export function getDefaultBotCountForMap(mapId) {
  switch (mapId) {
    case 'world-large':
      return 140;
    case 'europe':
    case 'asia':
    case 'africa':
    case 'north-america':
      return 80;
    case 'south-america':
    case 'middle-east':
    case 'world-small':
    default:
      return 50;
  }
}

/**
 * Zwraca maksymalną liczbę Nacji dostępną na suwaku w Lobby (zawsze do 80, niezależnie od liczby historycznych stolic).
 */
export function getMaxNationsForMap() {
  return MAX_NATION_COUNT;
}

/**
 * Zwraca sensowną domyślną liczbę Nacji dopasowaną do skali wybranej mapy.
 */
export function getDefaultNationCountForMap(mapId) {
  switch (mapId) {
    case 'world-large':
      return 35;
    case 'europe':
    case 'asia':
    case 'africa':
    case 'north-america':
      return 24;
    case 'south-america':
    case 'middle-east':
    case 'world-small':
    default:
      return 16;
  }
}

/**
 * Konfiguracja maksymalnej liczby graczy (slotów w Lobby) skalowana do rozmiaru mapy (do 100).
 */
export function getPlayerSlotsConfigForMap(mapId) {
  switch (mapId) {
    case 'world-large':
      return { min: 2, max: 100, defaultSlots: 50 };
    case 'asia':
    case 'europe':
    case 'north-america':
    case 'africa':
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
  maxPopMultiplier: 0.45,
  growthMultiplier: 0.5,
  canBuild: false,
  goldBountyMin: 380,
  goldBountyMax: 760,
});

export const NATION_FACTION_CONFIG = Object.freeze({
  id: 'nation',
  label: 'Nacje (Elitarne AI)',
  // Równy start z graczem na poziomie Zbalansowany (bez ukrytych mnożników OP ani darmowych stolic!)
  maxPopMultiplier: 1.0,
  growthMultiplier: 1.0,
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
 * Rozszerzona kontrastowa paleta 24 żywych barw terytoriów i 3-paskowych flag dla Gracza oraz do 80 Nacji.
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

// Pula unikalnych nazw państw dla Nacji generowanych powyżej liczby historycznych stolic mapy (do 80)
const EXTRA_NATION_POLITY = [
  'Republika',
  'Królestwo',
  'Federacja',
  'Imperium',
  'Unia',
  'Księstwo',
  'Konfederacja',
  'Dominium',
  'Związek',
  'Wspólnota',
];

const EXTRA_NATION_REGIONS = [
  'Północy',
  'Bałtycka',
  'Alpejska',
  'Karpacka',
  'Stepowa',
  'Słoneczna',
  'Bursztynowa',
  'Żelazna',
  'Złota',
  'Morska',
  'Górska',
  'Rzeczna',
  'Wschodnia',
  'Zachodnia',
  'Południowa',
  'Kresowa',
  'Nadmorska',
  'Wyżynna',
  'Srebrna',
  'Koronna',
];

export function generateBotTribalName(index) {
  const prefix = BOT_NAME_PREFIXES[index % BOT_NAME_PREFIXES.length];
  const root = BOT_NAME_ROOTS[Math.floor(index / BOT_NAME_PREFIXES.length) % BOT_NAME_ROOTS.length];
  const suffixNum = Math.floor(index / (BOT_NAME_PREFIXES.length * BOT_NAME_ROOTS.length));
  return suffixNum > 0 ? `${prefix} ${root} ${suffixNum + 1}` : `${prefix} ${root}`;
}

/**
 * Generuje unikalną nazwę państwa dla dodatkowej Nacji AI (powyżej historycznych stolic mapy).
 */
export function generateExtraNationName(index, usedNames = new Set()) {
  const pLen = EXTRA_NATION_POLITY.length;
  const rLen = EXTRA_NATION_REGIONS.length;
  for (let offset = 0; offset < pLen * rLen; offset += 1) {
    const idx = (index * 7 + offset) % (pLen * rLen);
    const polity = EXTRA_NATION_POLITY[idx % pLen];
    const region = EXTRA_NATION_REGIONS[Math.floor(idx / pLen) % rLen];
    const candidate = `${polity} ${region}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  const fallback = `Republika #${index + 1}`;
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
 * Zwraca kolor i unikalną 3-paskową flagę Nacji z pominięciem koloru gracza.
 * Dla indeksów > długości palety generuje warianty flagi (zamiana pasków), by 80 Nacji było rozróżnialnych.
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
 * Wybiera do `nationCount` historycznych stolic z aktualnej mapy jako pierwsze bazy Elitarnych Nacji,
 * priorytetyzując najważniejsze stolice (Tier 1 -> Tier 2 -> Tier 3).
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
