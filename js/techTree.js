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
const LEVEL_COSTS = [5200, 13000, 19500, 42000, 82000];
const LEVEL_POP_COSTS = [0.08, 0.1, 0.12, 0.15, 0.18];

function branch(id, title, accent, levels) {
  return {
    id, title, accent,
    nodes: levels.map(([techId, name, summary], index) => ({
      id: techId, branch: id, tier: index + 1, roman: `Poz. ${index + 1}`,
      name, summary, cost: LEVEL_COSTS[index], popCostPct: LEVEL_POP_COSTS[index],
      requires: levels[index - 1]?.[0] ?? null, requiresCapital: index >= 3, requiresCity: 1,
    })),
  };
}

export const PORT_TECH_NODE = Object.freeze({
  id: 'naval_ports', branch: 'naval', tier: 0, roman: '⚓',
  name: 'Żegluga i Porty', summary: 'Odblokowuje Porty i handel morski.',
  cost: 4800, popCostPct: 0.1, requires: null, requiresCapital: false, requiresCity: 1,
});

export const EARLY_TECH_NODES = Object.freeze([PORT_TECH_NODE]);
export const TECH_POP_COST_BY_TIER = Object.freeze(Object.fromEntries(LEVEL_POP_COSTS.map((cost, i) => [i + 1, cost])));

export const TECH_BRANCHES = Object.freeze([
  branch('attack', 'Lepsza Armia', '#fb923c', [
    ['atk_1', 'Szkolenie', '+12% siły ataku.'],
    ['atk_2', 'Manewry', '+15% tempa frontu.'],
    ['atk_3', 'Natarcie', '+25% siły ataku i niższe straty na wyżynach.'],
    ['atk_4', 'Ofensywa', '+12% siły ataku.'],
    ['atk_5', 'Dowodzenie', '+18% siły ataku.'],
  ]),
  branch('defense', 'Obrona', '#60a5fa', [
    ['def_1', 'Umocnienia', '+15% obrony. Odblokowuje Fort.'],
    ['def_2', 'Inżynieria', 'Wzmacnia Forty. Odblokowuje Miny.'],
    ['def_3', 'Linie obronne', '+25% obrony i +15% regeneracji.'],
    ['sappers', 'Saperzy', 'Ujawnia i pozwala rozbrajać wrogie miny.'],
    ['sam_defense', 'Obrona przeciwrakietowa', 'Odblokowuje Bazę Antyrakietową (SAM) po zbudowaniu Bazy wojskowej.'],
  ]),
  branch('economy', 'Ekonomia i podatki', '#facc15', [
    ['eco_1', 'Przemysł', '+25% dochodu pracowników. Odblokowuje Fabrykę.'],
    ['eco_2', 'Administracja i stolica', '+15% limitu populacji. Odblokowuje Stolicę i ulepszanie Miast.'],
    ['eco_3', 'Podatki', '+40% dochodu pracowników i niższe ceny budynków.'],
    ['eco_4', 'Bankowość', '+18% dochodu pracowników.'],
    ['eco_5', 'Rynek krajowy', '+25% dochodu pracowników.'],
  ]),
  branch('logistics', 'Logistyka i przyrost', '#4ade80', [
    ['log_1', 'Zaopatrzenie', '+8% regeneracji jednostek.'],
    ['log_2', 'Rezerwy', '+8% regeneracji jednostek.'],
    ['log_3', 'Transport', '+10% regeneracji jednostek.'],
    ['log_4', 'Mobilizacja', '+12% regeneracji jednostek.'],
    ['log_5', 'Logistyka strategiczna', '+15% regeneracji jednostek.'],
  ]),
  branch('technology', 'Technologia', '#c084fc', [
    ['radar_network', 'Radiolokacja', 'Odblokowuje Radar.'],
    ['militarization', 'Militaryzacja', 'Odblokowuje Bazę wojskową.'],
    ['aviation', 'Lotnictwo', 'Odblokowuje Lotnisko po zbudowaniu Bazy wojskowej.'],
    ['guidance', 'Naprowadzanie', 'Skraca czas odnowienia misji lotniczych o 20%.'],
    ['missile_silos', 'Program rakietowy', 'Odblokowuje Silos i głowice po zbudowaniu Bazy wojskowej.'],
  ]),
]);

export const BUILDING_TECH = Object.freeze({
  fort: 'def_1', mine: 'def_2', factory: 'eco_1', capital: 'eco_2', port: 'naval_ports',
  radar: 'radar_network', militaryBase: 'militarization', airbase: 'aviation', silo: 'missile_silos', sam: 'sam_defense',
});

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
  if (has('atk_4')) attackPowerMult += 0.12;
  if (has('atk_5')) attackPowerMult += 0.18;

  const frontSpeedMult = has('atk_2') ? 1.15 : 1.0;
  const highlandLossMult = has('atk_3') ? 0.65 : 1.0;

  let defenseMult = 1.0;
  if (has('def_1')) defenseMult += 0.15;
  if (has('def_3')) defenseMult += 0.25;

  const fortRangeMult = has('def_2') ? 1.35 : 1.0;
  const fortDamageMult = has('def_2') ? 3.0 : 2.3;
  const fortSlowMult = has('def_2') ? 2.25 : 2.0;
  const regenMult = (has('def_3') ? 1.15 : 1) + (has('log_1') ? 0.08 : 0) +
    (has('log_2') ? 0.08 : 0) + (has('log_3') ? 0.10 : 0) + (has('log_4') ? 0.12 : 0) + (has('log_5') ? 0.15 : 0);

  let workerGoldMult = 1.0;
  if (has('eco_1')) workerGoldMult += 0.25;
  if (has('eco_3')) workerGoldMult += 0.4;
  if (has('eco_4')) workerGoldMult += 0.18;
  if (has('eco_5')) workerGoldMult += 0.25;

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
  for (const branch of TECH_BRANCHES) {
    for (const node of branch.nodes) {
      if (canUnlockTech(node.id, unlockedSet, gold, hasCapital, totalPop, cityCount).ok) {
        return true;
      }
    }
  }
  return false;
}
