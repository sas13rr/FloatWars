/**
 * Drzewko Badań FloatWars (rebalans):
 * - Wymaga założenia własnej Stolicy (odblokowuje badania w mid/late-game).
 * - 3 kolumny (Atak / Obrona / Gospodarka) × 3 poziomy (I -> II -> III).
 * - Każde badanie kosztuje zarówno Złoto, jak i natychmiastowy % aktualnej ludności
 *   (Poziom I: -10%, Poziom II: -18%, Poziom III: -25%).
 */

/**
 * Wczesna technologia odblokowująca budowę własnych Portów (wymaga min. 1 zwykłego Miasta, bez Stolicy).
 */
export const PORT_TECH_NODE = Object.freeze({
  id: 'naval_ports',
  branch: 'naval',
  tier: 0,
  roman: '⚓',
  name: 'Żegluga i Porty',
  cost: 3500,
  popCostPct: 0.12,
  requires: null,
  requiresCapital: false,
  requiresCity: 1,
  summary: 'Odblokowuje budowę własnych Portów, handel morski i szybsze desanty (+35%)',
});

export const EARLY_TECH_NODES = Object.freeze([PORT_TECH_NODE]);

export const TECH_POP_COST_BY_TIER = Object.freeze({
  1: 0.1,
  2: 0.18,
  3: 0.25,
});

export const TECH_BRANCHES = Object.freeze([
  {
    id: 'attack',
    title: 'Atak (Ofensywa)',
    accent: '#ef4444',
    nodes: [
      {
        id: 'atk_1',
        branch: 'attack',
        tier: 1,
        roman: 'I',
        name: 'Doktryna Szturmu',
        cost: 4500,
        popCostPct: 0.1,
        requires: null,
        requiresCapital: true,
        summary: '+12% siły ataku na wszystkich frontach',
      },
      {
        id: 'atk_2',
        branch: 'attack',
        tier: 2,
        roman: 'II',
        name: 'Szybkie Kolumny',
        cost: 8800,
        popCostPct: 0.18,
        requires: 'atk_1',
        requiresCapital: true,
        summary: '+15% szybkości przesuwania linii frontu',
      },
      {
        id: 'atk_3',
        branch: 'attack',
        tier: 3,
        roman: 'III',
        name: 'Strzelcy Górscy',
        cost: 15500,
        popCostPct: 0.25,
        requires: 'atk_2',
        requiresCapital: true,
        summary: '+25% siły ataku i -35% strat na wyżynach',
      },
      {
        id: 'missile_silos', branch: 'attack', tier: 4, roman: 'IV',
        name: 'Program rakietowy', cost: 30000, popCostPct: 0.1,
        requires: null, requiresCapital: true,
        summary: 'Pozwala zbudować Silos rakietowy, jeśli masz Bazę wojskową.',
      },
    ],
  },
  {
    id: 'defense',
    title: 'Obrona (Fortyfikacje)',
    accent: '#38bdf8',
    nodes: [
      {
        id: 'def_1',
        branch: 'defense',
        tier: 1,
        roman: 'I',
        name: 'Umocnione Granice',
        cost: 4200,
        popCostPct: 0.1,
        requires: null,
        requiresCapital: true,
        summary: '+15% obrony własnych granic przed wrogiem',
      },
      {
        id: 'def_2',
        branch: 'defense',
        tier: 2,
        roman: 'II',
        name: 'Ciężka Artyleria Fortów',
        cost: 8400,
        popCostPct: 0.18,
        requires: 'def_1',
        requiresCapital: true,
        summary: '+35% zasięgu Fortów, silniejsze spowolnienie i 3.0× straty wroga w ich polu',
      },
      {
        id: 'def_3',
        branch: 'defense',
        tier: 3,
        roman: 'III',
        name: 'Bastion Narodowy',
        cost: 14500,
        popCostPct: 0.25,
        requires: 'def_2',
        requiresCapital: true,
        summary: '+25% obrony granic i +15% regeneracji populacji',
      },
      {
        id: 'militarization',
        branch: 'defense',
        tier: 4,
        roman: 'IV',
        name: 'Militaryzacja',
        cost: 12000,
        popCostPct: 0.1,
        requires: null,
        requiresCapital: true,
        summary: 'Odblokowuje Bazę wojskową',
      },
      {
        id: 'sappers',
        branch: 'defense',
        tier: 5,
        roman: 'V',
        name: 'Saperzy',
        cost: 3000,
        popCostPct: 0.1,
        requires: null,
        requiresCapital: true,
        summary: 'Ujawnia wrogie miny do 20 px od własnej granicy. Kliknij wykrytą minę, aby rozbroić ją za 150 zł.',
      },
      {
        id: 'sam_defense', branch: 'defense', tier: 6, roman: 'VI',
        name: 'Obrona przeciwlotnicza', cost: 35000, popCostPct: 0.1,
        requires: null, requiresCapital: true,
        summary: 'Pozwala zbudować SAM, jeśli masz Bazę wojskową.',
      },
    ],
  },
  {
    id: 'economy',
    title: 'Gospodarka (Logistyka)',
    accent: '#f0b443',
    nodes: [
      {
        id: 'eco_1',
        branch: 'economy',
        tier: 1,
        roman: 'I',
        name: 'Gildie Rzemieślników',
        cost: 4000,
        popCostPct: 0.1,
        requires: null,
        requiresCapital: true,
        summary: '+25% złota generowanego przez Pracowników i kolej',
      },
      {
        id: 'eco_2',
        branch: 'economy',
        tier: 2,
        roman: 'II',
        name: 'Spichlerze Krajowe',
        cost: 8000,
        popCostPct: 0.18,
        requires: 'eco_1',
        requiresCapital: true,
        summary: '+15% do ogólnego limitu populacji (maxPop)',
      },
      {
        id: 'eco_3',
        branch: 'economy',
        tier: 3,
        roman: 'III',
        name: 'Wielka Logistyka',
        cost: 14000,
        popCostPct: 0.25,
        requires: 'eco_2',
        requiresCapital: true,
        summary: '+40% złota od Pracowników i -15% kosztów budynków',
      },
    ],
  },
]);

export const TECH_NODES_BY_ID = Object.freeze(
  Object.fromEntries(
    [...EARLY_TECH_NODES, ...TECH_BRANCHES.flatMap((b) => b.nodes)].map((n) => [n.id, n])
  )
);

/**
 * Zwraca zbiorcze modyfikatory bojowe i ekonomiczne dla zestawu wykupionych badań.
 * @param {Set<string>} unlockedSet
 */
const DEFAULT_TECH_MODIFIERS = Object.freeze(calculateTechModifiers());

export function getTechModifiers(unlockedSet) {
  return unlockedSet?.size ? calculateTechModifiers(unlockedSet) : DEFAULT_TECH_MODIFIERS;
}

function calculateTechModifiers(unlockedSet) {
  const has = (id) => Boolean(unlockedSet && unlockedSet.has(id));

  let attackPowerMult = 1.0;
  if (has('atk_1')) attackPowerMult += 0.12;
  if (has('atk_3')) attackPowerMult += 0.25;

  const frontSpeedMult = has('atk_2') ? 1.15 : 1.0;
  const highlandLossMult = has('atk_3') ? 0.65 : 1.0;

  let defenseMult = 1.0;
  if (has('def_1')) defenseMult += 0.15;
  if (has('def_3')) defenseMult += 0.25;

  const fortRangeMult = has('def_2') ? 1.35 : 1.0;
  const fortDamageMult = has('def_2') ? 3.0 : 2.3;
  const fortSlowMult = has('def_2') ? 2.25 : 2.0;
  const regenMult = has('def_3') ? 1.15 : 1.0;

  let workerGoldMult = 1.0;
  if (has('eco_1')) workerGoldMult += 0.25;
  if (has('eco_3')) workerGoldMult += 0.4;

  const maxPopMult = has('eco_2') ? 1.15 : 1.0;
  const buildingCostMult = has('eco_3') ? 0.85 : 1.0;
  const portsUnlocked = has('naval_ports');

  return {
    attackPowerMult,
    frontSpeedMult,
    highlandLossMult,
    defenseMult,
    fortRangeMult,
    fortDamageMult,
    fortSlowMult,
    regenMult,
    workerGoldMult,
    maxPopMult,
    buildingCostMult,
    canBuildPort: portsUnlocked,
    canBuildMilitaryBase: canBuildMilitaryBase(unlockedSet),
    canDisarmMines: has('sappers'),
    canBuildSilo: has('missile_silos'),
    canBuildSam: has('sam_defense'),
    portsUnlocked,
  };
}

/**
 * Zwraca true, jeśli frakcja zbadała technologię „Żegluga i Porty”.
 * @param {Set<string>} unlockedSet
 */
export function canBuildPort(unlockedSet) {
  return Boolean(unlockedSet && unlockedSet.has('naval_ports'));
}

export function canBuildMilitaryBase(unlockedSet) {
  return unlockedSet?.has('militarization') ?? false;
}

/**
 * Sprawdza, czy badanie można wykupić:
 * - Wczesne badania (`requiresCity`): wymagają min. N zwykłych Miast (np. Żegluga i Porty — 1 Miasto)
 * - Główne gałęzie (`requiresCapital !== false`): wymagają założonej Stolicy
 * - Nieodblokowane i spełniony warunek poprzedniego poziomu
 * - Wystarczające Złoto i żywa populacja (do poświęcenia % ludności)
 */
export function canUnlockTech(
  techId,
  unlockedSet,
  gold,
  hasCapital = false,
  totalPop = 1000,
  cityCount = 0
) {
  const node = TECH_NODES_BY_ID[techId];
  if (!node) return { ok: false, reason: 'unknown' };
  if (unlockedSet.has(techId)) return { ok: false, reason: 'already-unlocked' };

  if (node.requiresCity && cityCount < node.requiresCity) {
    return { ok: false, reason: 'no-city', requiredCities: node.requiresCity };
  }
  if (node.requiresCapital !== false && !hasCapital) {
    return { ok: false, reason: 'no-capital' };
  }
  if (node.requires && !unlockedSet.has(node.requires)) {
    return { ok: false, reason: 'missing-prerequisite' };
  }
  if (gold < node.cost) {
    return { ok: false, reason: 'insufficient-gold' };
  }
  const safePop = Math.max(0, Number(totalPop) || 0);
  if (safePop < 100) {
    return { ok: false, reason: 'insufficient-pop' };
  }
  const popLoss = Math.round(safePop * node.popCostPct);
  return { ok: true, node, popLoss };
}

/**
 * Zwraca true, jeśli gracza stać obecnie na dowolne dostępne badanie (w tym Żeglugę i Porty).
 */
export function hasAffordableTech(
  unlockedSet,
  gold,
  hasCapital = false,
  totalPop = 1000,
  cityCount = 0
) {
  for (const node of EARLY_TECH_NODES) {
    if (canUnlockTech(node.id, unlockedSet, gold, hasCapital, totalPop, cityCount).ok) {
      return true;
    }
  }
  if (!hasCapital) return false;
  for (const branch of TECH_BRANCHES) {
    for (const node of branch.nodes) {
      if (canUnlockTech(node.id, unlockedSet, gold, hasCapital, totalPop, cityCount).ok) {
        return true;
      }
    }
  }
  return false;
}
