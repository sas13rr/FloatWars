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

function buildingResearch(id, name, icon, summary, tier, requires = null) {
  return {
    id, name, roman: icon, summary, requires,
    cost: tier === 0 ? 4800 : LEVEL_COSTS[tier - 1],
    popCostPct: tier === 0 ? 0.1 : LEVEL_POP_COSTS[tier - 1],
    requiresCapital: tier >= 4, requiresCity: 1,
  };
}

export const PORT_TECH_NODE = Object.freeze(buildingResearch(
  'naval_ports', 'Port', '⚓', 'Otwiera handel morski i pozwala budować porty na wybrzeżu.', 0
));
export const EARLY_TECH_NODES = Object.freeze([PORT_TECH_NODE]);

export const BUILDING_TECH = Object.freeze({
  port: 'naval_ports', fort: 'fort_unlock', factory: 'factory_unlock', mine: 'mine_unlock',
  capital: 'capital_unlock', radar: 'radar_network', militaryBase: 'militarization',
  airbase: 'aviation', silo: 'missile_silos', sam: 'sam_defense',
});

export const BUILDING_RESEARCH = Object.freeze([
  PORT_TECH_NODE,
  buildingResearch(BUILDING_TECH.fort, 'Fort', '🛡', 'Spowalnia wroga i zwiększa jego straty w zasięgu ostrzału.', 1),
  buildingResearch(BUILDING_TECH.factory, 'Fabryka', '⚙', 'Zarabia na handlu kolejowym i wykorzystuje pobliskie złoża.', 1),
  buildingResearch(BUILDING_TECH.mine, 'Miny', '💥', 'Pozwala rozstawiać ukryte miny na własnym terenie.', 2, BUILDING_TECH.fort),
  buildingResearch(BUILDING_TECH.capital, 'Stolica', '♛', 'Pozwala założyć Stolicę i ulepszać Miasta.', 2, BUILDING_TECH.factory),
  buildingResearch(BUILDING_TECH.radar, 'Radar', '◉', 'Wcześniej wykrywa zbliżające się statki.', 1),
  buildingResearch(BUILDING_TECH.militaryBase, 'Baza wojskowa', '⛨', 'Wzmacnia atak i regenerację, odblokowuje okręty obronne.', 2, BUILDING_TECH.radar),
  buildingResearch(BUILDING_TECH.airbase, 'Lotnisko', '✈', 'Handel, patrol i wsparcie z powietrza. Budowa wymaga Bazy wojskowej.', 3, BUILDING_TECH.militaryBase),
  buildingResearch(BUILDING_TECH.silo, 'Rakiety i Silos', '🚀', 'Pozwala wystrzeliwać głowice z Silosu. Budowa wymaga Bazy wojskowej.', 5, BUILDING_TECH.airbase),
  buildingResearch(BUILDING_TECH.sam, 'Baza Antyrakietowa (SAM)', '⌖', 'Przechwytuje rakiety wroga. Budowa wymaga Bazy wojskowej.', 5, BUILDING_TECH.militaryBase),
]);

export const SAPPERS_RESEARCH = Object.freeze(
  buildingResearch('sappers', 'Saperzy', '⚒', 'Ujawnia i pozwala rozbrajać wrogie miny.', 4, BUILDING_TECH.mine)
);

const LEGACY_BUILDING_RESEARCH = {
  def_1: BUILDING_TECH.fort, def_2: BUILDING_TECH.mine,
  eco_1: BUILDING_TECH.factory, eco_2: BUILDING_TECH.capital,
};

export function restoreResearch(savedIds, buildingResearchVersion) {
  const techs = new Set(Array.isArray(savedIds) ? savedIds : []);
  if (!buildingResearchVersion) {
    for (const [stat, building] of Object.entries(LEGACY_BUILDING_RESEARCH)) {
      if (techs.has(stat)) techs.add(building);
    }
  }
  return techs;
}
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
    ['def_1', 'Umocnienia', '+15% obrony.'],
    ['def_2', 'Inżynieria', '+35% zasięgu Fortów, silniejszy ostrzał i spowolnienie wroga.'],
    ['def_3', 'Linie obronne', '+25% obrony i +15% regeneracji.'],
    ['def_4', 'Reduty', '+10% obrony.'],
    ['def_5', 'Obrona warstwowa', '+15% obrony.'],
  ]),
  branch('economy', 'Ekonomia i podatki', '#facc15', [
    ['eco_1', 'Przemysł', '+25% dochodu pracowników.'],
    ['eco_2', 'Administracja', '+15% limitu populacji.'],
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
    ['tech_1', 'Standaryzacja', '−3% kosztu budynków.'],
    ['tech_2', 'Silniki transportowe', '+10% prędkości lotów handlowych.'],
    ['tech_3', 'Napęd lotniczy', '+10% prędkości desantu i nalotów.'],
    ['guidance', 'Naprowadzanie', 'Skraca czas odnowienia misji lotniczych o 20%.'],
    ['tech_5', 'Kierowanie ogniem', 'Skraca czas odnowienia wyrzutni SAM o 10%.'],
  ]),
]);

export const TECH_NODES_BY_ID = Object.freeze(
  Object.fromEntries(
    [...BUILDING_RESEARCH, SAPPERS_RESEARCH, ...TECH_BRANCHES.flatMap((b) => b.nodes)].map((n) => [n.id, n])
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
  if (has('def_4')) defenseMult += 0.10;
  if (has('def_5')) defenseMult += 0.15;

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
  const buildingCostMult = (has('eco_3') ? 0.85 : 1.0) * (has('tech_1') ? 0.97 : 1.0);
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
 * Zwraca true, jeśli frakcja odblokowała Port w Badaniach.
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
 * - Badania z `requiresCity` wymagają określonej liczby zwykłych Miast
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
 * Zwraca true, jeśli gracza stać obecnie na dowolne dostępne badanie.
 */
export function hasAffordableTech(
  unlockedSet,
  gold,
  hasCapital = false,
  totalPop = 1000,
  cityCount = 0
) {
  for (const id in TECH_NODES_BY_ID) {
    if (canUnlockTech(id, unlockedSet, gold, hasCapital, totalPop, cityCount).ok) {
      return true;
    }
  }
  return false;
}
