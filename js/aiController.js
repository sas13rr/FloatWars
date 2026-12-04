import { TERRAIN } from './mapsConfig.js';
import { NUKE_COSTS, PLAYER_ID, SIM_TICK_RATE, deterministicCos, deterministicSin } from './simulation.js';
import { BUILDING_TECH } from './techTree.js';

/**
 * Kontroler AI FloatWars z optymalizacją time-slicing (kolejka rotacyjna):
 * - Obsługuje jednocześnie do 400 Zwykłych Botów + 80 Nacji bez skanowania całej mapy.
 * - Nacje startują na równych zasadach jak Gracz (bez darmowej Stolicy), budują Miasta/Fabryki/Forty
 *   w granicach limitów terytorialnych i zakładają własną Stolicę po spełnieniu tych samych wymagań.
 * - Dyplomacja: oferty sojuszu do gracza wysyłają WYŁĄCZNIE graniczące Nacje (z długimi cooldownami),
 *   a Nacje o osobowościach `aggressive`/`expansionist` prowadzą realne wojny między sobą.
 */

const AI_BASIC_RESEARCH = [BUILDING_TECH.factory, BUILDING_TECH.capital, BUILDING_TECH.fort, 'eco_1', 'eco_2', 'def_1'];
const AI_STRATEGIC_RESEARCH = [BUILDING_TECH.radar, BUILDING_TECH.militaryBase, BUILDING_TECH.airbase, BUILDING_TECH.silo];
const AI_DEFENSE_RESEARCH = [BUILDING_TECH.sam, 'def_2', 'def_3', BUILDING_TECH.mine, 'sappers'];
const AI_MISSILE_DECISION_MIN_SEC = 40;
const AI_MISSILE_DECISION_MAX_SEC = 70;
const AI_MISSILE_FIRE_CHANCE = 0.4;

const AI_BATCH_SIZE = 36;
export const AI_TRIGGER_MIN = 0.50;
export const AI_TRIGGER_MAX = 0.60;
export const AI_RESERVE_MIN = 0.30;
export const AI_RESERVE_MAX = 0.40;
const AI_BUILD_CAUTION_CAP = 5;
const QUICKCHAT_MAX_SEND_PCT = 0.46;
const CARDINAL_DX = [1, -1, 0, 0];
const CARDINAL_DY = [0, 0, 1, -1];

export class AIController {
  constructor() {
    this.factionOrder = [];
    this.cursor = 0;
  }

  reset(factionsMap) {
    this.factionOrder = [];
    this.cursor = 0;
    for (const faction of factionsMap.values()) {
      if (faction.id !== PLAYER_ID && faction.type !== 'resource_guard') {
        this.factionOrder.push(faction.id);
      }
    }
  }

  /**
   * Przetwarza jedną partię (time-slice) decyzji AI w ramach pojedynczego ticku 20 Hz.
   * @param {import('./simulation.js').GameSimulation} sim
   */
  step(sim) {
    const total = this.factionOrder.length;
    if (total === 0) return;

    const batchCount = Math.min(AI_BATCH_SIZE, total);
    for (let i = 0; i < batchCount; i += 1) {
      if (this.cursor >= this.factionOrder.length) {
        this.cursor = 0;
      }
      const factionId = this.factionOrder[this.cursor];
      this.cursor += 1;

      const faction = sim.factions.get(factionId);
      if (!faction || faction.tileCount <= 0) continue;

      if (faction.type === 'garrison') {
        this.thinkGarrison(sim, faction);
      } else if (faction.type === 'nation') {
        this.thinkNation(sim, faction);
      } else {
        this.thinkBot(sim, faction);
      }
    }
  }

  /**
   * Logika Garnizonu Miasta:
   * - Nigdy nie buduje, nie prowadzi dyplomacji i NIE atakuje poza swój pierwotny okrąg `homeRadius`.
   * - Jeśli wróg oderwie fragment jego okręgu, kontratakuje z dużą siłą, aby odbić wyłącznie utracone piksele.
   */
  thinkGarrison(sim, garrison) {
    if (sim.elapsedSeconds < garrison.nextThinkAt) return;
    garrison.nextThinkAt = sim.elapsedSeconds + 1.4 + sim.rng() * 0.9;

    if (garrison.activeAttackCount >= 1) return;
    const minSoldiers = Math.max(70, Math.floor(garrison.maxSoldiers * 0.14));
    if (garrison.soldiers < minSoldiers) return;

    const homeX = garrison.homeX;
    const homeY = garrison.homeY;
    const homeR = garrison.homeRadius || 14;
    const homeRSq = homeR * homeR;
    const w = sim.width;
    const h = sim.height;
    const owner = sim.ownerGrid;
    const grid = sim.mapData.grid;

    // Szukaj utraconego piksela (obcy właściciel lub neutralny) wewnątrz pierwotnego okręgu garnizonu
    const border = garrison.borderList;
    let reclaimTarget = null;

    for (let i = 0; i < border.length; i += 1) {
      const idx = border[i];
      const x = idx % w;
      const y = (idx - x) / w;
      for (let d = 0; d < 4; d += 1) {
        const nx = x + CARDINAL_DX[d];
        const ny = y + CARDINAL_DY[d];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const dx = nx - homeX;
        const dy = ny - homeY;
        if (dx * dx + dy * dy > homeRSq) continue;
        const nIdx = ny * w + nx;
        if (grid[nIdx] === TERRAIN.WATER) continue;
        if (owner[nIdx] !== garrison.id && !sim.diplomacy.isAllied(garrison.id, owner[nIdx], sim.elapsedSeconds)) {
          reclaimTarget = { x: nx, y: ny };
          break;
        }
      }
      if (reclaimTarget) break;
    }

    if (reclaimTarget) {
      sim.launchAttackForFaction(garrison.id, reclaimTarget.x, reclaimTarget.y, 0.52);
    }
  }

  /**
   * O(1) próbkowanie granicy frakcji z jej swap-remove listy `borderList`.
   */
  sampleBorderTargets(sim, faction, sampleCount = 26) {
    const border = faction.borderList;
    const len = border.length;
    if (len === 0) return { neutralTarget: null, neighbors: new Map() };

    const w = sim.width;
    const h = sim.height;
    const owner = sim.ownerGrid;
    const grid = sim.mapData.grid;

    let neutralTarget = null;
    /** @type {Map<number, { x: number, y: number, contacts: number }>} */
    const neighbors = new Map();

    const tries = Math.min(len, sampleCount);
    for (let s = 0; s < tries; s += 1) {
      const idx = len <= sampleCount ? border[s] : border[Math.floor(sim.rng() * len)];
      const x = idx % w;
      const y = (idx - x) / w;

      for (let d = 0; d < 4; d += 1) {
        const nx = x + CARDINAL_DX[d];
        const ny = y + CARDINAL_DY[d];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (grid[nIdx] === TERRAIN.WATER) continue;

        const nOwner = owner[nIdx];
        if (nOwner === 0) {
          if (!neutralTarget) {
            neutralTarget = { x: nx, y: ny };
          }
        } else if (nOwner !== faction.id) {
          let entry = neighbors.get(nOwner);
          if (!entry) {
            entry = { x: nx, y: ny, contacts: 0 };
            neighbors.set(nOwner, entry);
          }
          entry.contacts += 1;
        }
      }
    }

    return { neutralTarget, neighbors };
  }

  /**
   * Logika Zwykłego Bota: aktywniejsza lokalna ekspansja, realny opór i kontrataki na sąsiadów.
   */
  thinkBot(sim, bot) {
    this.clearAlliedTarget(sim, bot);
    if (sim.elapsedSeconds < bot.nextThinkAt) return;
    const aggression = sim.difficultyConfig.aggression;
    bot.nextThinkAt = sim.elapsedSeconds + (2.0 + sim.rng() * 2.0) / Math.max(0.7, aggression);

    if (bot.activeAttackCount >= 1) return;

    const fillRatio = bot.maxSoldiers > 0 ? bot.soldiers / bot.maxSoldiers : 0;
    if (fillRatio < 0.34 || bot.soldiers < 45) return;

    const { neutralTarget, neighbors } = this.sampleBorderTargets(sim, bot, 20);

    if (neutralTarget) {
      sim.launchAttackForFaction(bot.id, neutralTarget.x, neutralTarget.y, 0.36);
      return;
    }

    if (fillRatio < 0.52) return;

    let bestVictim = null;
    let bestScore = -Infinity;
    for (const [targetId, contact] of neighbors.entries()) {
      const target = sim.factions.get(targetId);
      if (!target || target.tileCount <= 0) continue;
      if (target.type === 'garrison') continue;
      if (targetId === PLAYER_ID && sim.spawnShieldRemaining > 0) continue;
      if (target.type === 'nation' && target.soldiers > bot.soldiers * 0.92) continue;
      if (sim.diplomacy.isAllied(bot.id, targetId, sim.elapsedSeconds)) continue;

      const ratio = bot.soldiers / Math.max(45, target.soldiers);
      if (ratio >= 1.32 && ratio > bestScore) {
        bestScore = ratio;
        bestVictim = contact;
      }
    }

    if (bestVictim) {
      sim.launchAttackForFaction(bot.id, bestVictim.x, bestVictim.y, 0.44);
    }
  }

  /**
   * Logika Nacji (FrontWars-aligned):
   * - Każda Nacja losuje własny `triggerRatio` (0.50–0.60) oraz `reserveRatio` (0.30–0.40) i zawsze zostawia rezerwę w ataku.
   * - Priorytetyzuje czyszczenie sąsiednich Botów o najniższej gęstości wojska (`soldiers / tiles`).
   * - Budynki ocenia wg kosztu z buforem `cost * Math.min(owned + 1, 5)`.
   * - Unika sojuszy ze Zdrajcami, chętniej ich atakuje i reaguje na pingi celu z QuickChatu sojusznika.
   */
  thinkNation(sim, nation) {
    this.clearAlliedTarget(sim, nation);
    if (sim.elapsedSeconds < nation.nextThinkAt) return;
    const aggression = sim.difficultyConfig.aggression;
    nation.nextThinkAt = sim.elapsedSeconds + (2.0 + sim.rng() * 1.7) / Math.max(0.75, aggression);

    // 1. Infrastruktura + zakładanie Stolicy (te same wymagania co Gracz!)
    this.considerNationBuildings(sim, nation);

    const { neutralTarget, neighbors } = this.sampleBorderTargets(sim, nation, 28);

    // 2. Dyplomacja (wyłącznie sąsiedzi gracza + okazjonalne sojusze AI-AI)
    this.considerNationDiplomacy(sim, nation, neighbors);

    if (nation.activeAttackCount >= 2) return;

    const fillRatio = nation.maxSoldiers > 0 ? nation.soldiers / nation.maxSoldiers : 0;
    const triggerRatio = Number.isFinite(nation.triggerRatio)
      ? nation.triggerRatio
      : (AI_TRIGGER_MIN + AI_TRIGGER_MAX) / 2;
    const disposableSoldiers = this.getNationDisposableSoldiers(nation);
    const maxSafeSendPct =
      nation.soldiers > 0 ? Math.max(0, Math.min(0.5, disposableSoldiers / nation.soldiers)) : 0;

    if (nation.allyTargetId) {
      const enemy = sim.factions.get(nation.allyTargetId);
      const nowSec = sim.elapsedSeconds;
      if (nowSec >= nation.allyTargetUntil || !sim.isQuickChatEnemy(nation.id, enemy) ||
          !sim.diplomacy.isAllied(PLAYER_ID, nation.id, nowSec)) {
        nation.allyTargetId = null;
        nation.allyTargetUntil = 0;
      } else if (this.launchQuickChatAttack(sim, nation, enemy)) {
        return;
      }
    }
    if (nation.soldiers < 110) return;

    // 3. Najpierw atakuj sąsiedniego Bota o najniższej gęstości wojsk.
    const canAttackEnemies = fillRatio >= triggerRatio && maxSafeSendPct >= 0.16;
    if (canAttackEnemies && this.attackWeakestNeighborBot(sim, nation, maxSafeSendPct)) return;

    // 4. Ekspansja na wolny ląd (wczesna ekspansja może startować nieco niżej, z zachowaniem rezerwy)
    const neutralTrigger = nation.tileCount < 220 ? Math.min(0.44, triggerRatio) : triggerRatio * 0.85;
    if (neutralTarget && fillRatio >= neutralTrigger && maxSafeSendPct >= 0.14) {
      const pct = Math.min(maxSafeSendPct, fillRatio > 0.72 ? 0.34 : 0.26);
      sim.launchAttackForFaction(nation.id, neutralTarget.x, neutralTarget.y, pct);
      return;
    }

    // Wymagaj osiągnięcia progu `triggerRatio` (50–60%) oraz zapasu ponad `reserveRatio` (30–40%)
    if (!canAttackEnemies) return;

    // 5. Realne wojny między Nacjami (z uwzględnieniem Zdrajców i wskazanego celu QuickChatu sojusznika)
    const personality = nation.personality || 'expansionist';
    const personalityBias =
      personality === 'aggressive' ? -0.14 : personality === 'diplomatic' ? 0.12 : -0.05;
    const nowSec = sim.elapsedSeconds;

    let bestEnemyContact = null;
    let bestEnemyScore = -Infinity;
    let bestEnemyIsNation = false;
    const isShieldActive = sim.spawnShieldRemaining > 0;
    const baseThreshold = (isShieldActive ? 1.24 : 1.14) + personalityBias;
    const minAdvantage = Math.max(0.92, baseThreshold / Math.max(0.8, aggression));

    for (const [targetId, contact] of neighbors.entries()) {
      const target = sim.factions.get(targetId);
      if (!target || target.tileCount <= 0) continue;
      if (sim.diplomacy.isAllied(nation.id, targetId, nowSec)) continue;
      if (targetId === PLAYER_ID && isShieldActive) continue;

      // Garnizony Miast to twierdze mid/late-game: Nacja atakuje je dopiero gdy jest wyraźnie silniejsza
      if (target.type === 'garrison') {
        if (nation.tileCount < 300 || nation.soldiers < target.soldiers * 1.95) continue;
      }

      const rel = target.type === 'resource_guard' ? null : sim.diplomacy.getRelation(nation.id, targetId);
      const warBonus = rel?.status === 'war' ? 0.4 : 0;
      const targetBusyBonus = target.activeAttackCount > 0 ? 0.18 : 0;
      const traitorBonus = sim.diplomacy.isTraitor(targetId, nowSec) ? 0.65 : 0;
      const ratio = nation.soldiers / Math.max(85, target.soldiers);
      const effectiveRatio = ratio + warBonus + targetBusyBonus + traitorBonus;
      const borderWeight = Math.min(0.4, contact.contacts * 0.024);
      const score = effectiveRatio + borderWeight;

      const desperateExpand =
        target.type !== 'garrison' &&
        personality !== 'diplomatic' &&
        fillRatio >= 0.78 &&
        ratio >= 0.98;

      if ((effectiveRatio >= minAdvantage || desperateExpand) && score > bestEnemyScore) {
        bestEnemyScore = score;
        bestEnemyContact = contact;
        bestEnemyIsNation = target.type === 'nation';
      }
    }

    if (bestEnemyContact) {
      const desiredPct = fillRatio >= 0.76 ? 0.46 : bestEnemyIsNation ? 0.4 : 0.36;
      const sendPct = Math.min(maxSafeSendPct, desiredPct);
      sim.launchAttackForFaction(nation.id, bestEnemyContact.x, bestEnemyContact.y, sendPct);
      return;
    }

    // 6. Desanty morskie AI (nadmorskie Nacje potrafią przepływać cieśniny na pobliskie wyspy i brzegi!)
    this.considerNationNavalLanding(sim, nation, fillRatio, neutralTarget, maxSafeSendPct);
  }

  attackWeakestNeighborBot(sim, nation, maxSafeSendPct) {
    try {
      // Mały kontakt z Botem może nie trafić do próbki używanej przez zwykłe decyzje AI.
      const { neighbors } = this.sampleBorderTargets(sim, nation, nation.borderList.length);
      let bestContact = null;
      let lowestDensity = Infinity;
      for (const [targetId, contact] of neighbors) {
        const target = sim.factions.get(targetId);
        if (target?.type !== 'bot' || target.tileCount <= 0) continue;
        if (sim.diplomacy.isAllied(nation.id, targetId, sim.elapsedSeconds)) continue;
        const density = target.soldiers / target.tileCount;
        if (density < lowestDensity) {
          lowestDensity = density;
          bestContact = contact;
        }
      }
      if (!bestContact) return false;
      const sendPct = Math.min(maxSafeSendPct, 0.38);
      return sim.launchAttackForFaction(nation.id, bestContact.x, bestContact.y, sendPct).ok;
    } catch (error) {
      console.error('Nie udało się wybrać sąsiedniego Bota do ataku.', error);
      return false;
    }
  }

  getNationDisposableSoldiers(nation) {
    const reserveRatio = Number.isFinite(nation.reserveRatio)
      ? nation.reserveRatio
      : (AI_RESERVE_MIN + AI_RESERVE_MAX) / 2;
    return Math.max(0, nation.soldiers - nation.maxSoldiers * reserveRatio);
  }

  launchQuickChatAttack(sim, nation, enemy) {
    try {
      const hasFront = sim.attacks.some((attack) =>
        attack.attackerId === nation.id && attack.targetOwnerId === enemy.id && attack.troopsRemaining >= 4
      );
      const hasLanding = sim.naval.transports.some((transport) =>
        transport.ownerId === nation.id && transport.targetOwnerId === enemy.id && !transport.returning
      );
      if (hasFront || hasLanding) return true;
      if (nation.activeAttackCount >= 2 || nation.soldiers <= 0) return false;
      const sendPct = Math.min(QUICKCHAT_MAX_SEND_PCT, this.getNationDisposableSoldiers(nation) / nation.soldiers);
      if (sendPct <= 0) return false;

      const origin = sim.getStrategicCentroid(nation);
      if (!origin) return false;
      let target = sim.getStrategicCentroid(enemy);
      let bestDistance = Infinity;
      for (const idx of enemy.borderList) {
        if (sim.ownerGrid[idx] !== enemy.id) continue;
        const x = idx % sim.width;
        const y = (idx - x) / sim.width;
        const distance = (x - origin.x) ** 2 + (y - origin.y) ** 2;
        if (distance < bestDistance) {
          target = { x, y };
          bestDistance = distance;
        }
      }
      if (!target || sim.ownerGrid[Math.floor(target.y) * sim.width + Math.floor(target.x)] !== enemy.id) return false;
      return sim.launchAttackForFaction(nation.id, target.x, target.y, sendPct).ok;
    } catch (error) {
      console.error('Nie udało się skierować wojsk na cel z szybkiego czatu.', error);
      return false;
    }
  }

  clearAlliedTarget(sim, faction) {
    try {
      const targetId = faction?.allyTargetId;
      if (!targetId || !sim.diplomacy.isAllied(faction.id, targetId, sim.elapsedSeconds)) return;
      faction.allyTargetId = null;
      faction.allyTargetUntil = 0;
    } catch (error) {
      console.error('Nie udało się wyczyścić celu AI.', error);
    }
  }

  considerNationNavalLanding(sim, nation, fillRatio, hasNeutralBorder, maxSafeSendPct = 0.35) {
    if (!sim.naval || !sim.mapData) return;
    if (fillRatio < 0.56 || nation.soldiers < 240 || maxSafeSendPct < 0.16) return;
    if (sim.naval.countActiveTransportsForFaction(nation.id) >= 1) return;
    if (sim.naval.transports.length >= 16) return;

    // Rzadziej jeśli ma jeszcze wolny ląd obok, częściej gdy utknęła na wyspie/półwyspie
    const chance = hasNeutralBorder ? 0.04 : 0.22;
    if (sim.rng() > chance) return;

    const centroid = sim.getStrategicCentroid(nation);
    if (!centroid) return;

    const w = sim.width;
    const h = sim.height;
    const grid = sim.mapData.grid;
    const owner = sim.ownerGrid;
    const minDist = 24;
    const maxDist = Math.min(220, Math.round(Math.max(w, h) * 0.26));

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const angle = sim.rng() * Math.PI * 2;
      const dist = minDist + sim.rng() * (maxDist - minDist);
      const tx = Math.round(centroid.x + deterministicCos(angle) * dist);
      const ty = Math.round(centroid.y + deterministicSin(angle) * dist);
      if (tx < 3 || tx >= w - 3 || ty < 3 || ty >= h - 3) continue;

      const idx = ty * w + tx;
      if (grid[idx] === TERRAIN.WATER) continue;
      const targetOwnerId = owner[idx];
      if (targetOwnerId === nation.id) continue;
      if (targetOwnerId === PLAYER_ID && sim.spawnShieldRemaining > 0) continue;
      if (targetOwnerId > 0 && sim.diplomacy.isAllied(nation.id, targetOwnerId, sim.elapsedSeconds)) {
        continue;
      }

      if (targetOwnerId > 0) {
        const targetFac = sim.factions.get(targetOwnerId);
        if (!targetFac || targetFac.tileCount <= 0) continue;
        if (targetFac.type === 'garrison') continue;
        if (targetFac.type === 'nation' && targetFac.soldiers > nation.soldiers * 0.92) continue;
      }

      const sendPct = Math.min(maxSafeSendPct, 0.34);
      const res = sim.launchAttackForFaction(nation.id, tx, ty, sendPct);
      if (res.ok) return;
    }
  }

  /**
   * Ocena opłacalności budynku AI (FrontWars): `gold >= cost * Math.min(owned + 1, 5)`.
   */
  canNationAffordBuilding(gold, cost, ownedCount) {
    const mult = Math.min(Math.max(0, ownedCount) + 1, AI_BUILD_CAUTION_CAP);
    return gold >= cost * mult;
  }

  considerNationWeapons(sim, nation) {
    try {
      if (!nation.silos.length || nation.gold < NUKE_COSTS.atom || sim.simTickCount < (nation.nextMissileDecisionTick ?? 0)) return;
      let enemy = null;
      let priority = 0;
      for (const other of sim.factions.values()) {
        if ((other.type !== 'player' && other.type !== 'nation') || other.tileCount < 350 ||
            other.id === nation.id || sim.diplomacy.getRelation(nation.id, other.id).status !== 'war' ||
            sim.missiles.some((missile) => missile.ownerId === nation.id && missile.targetOwnerId === other.id)) continue;
        const score = other.tileCount + other.soldiers * 0.3;
        if (score > priority) {
          enemy = other;
          priority = score;
        }
      }
      if (!enemy) return;
      const types = [];
      if (enemy.samSites.length) types.push('mirv');
      if (enemy.tileCount >= 1600) types.push('hydro');
      types.push('atom');
      let order = null;
      for (const type of types) {
        for (const silo of nation.silos) {
          if (sim.getMissileLaunchInfo(nation.id, silo.id, type).ok) {
            order = { type, silo };
            break;
          }
        }
        if (order) break;
      }
      if (!order) return;

      const range = AI_MISSILE_DECISION_MAX_SEC - AI_MISSILE_DECISION_MIN_SEC;
      nation.nextMissileDecisionTick = sim.simTickCount + AI_MISSILE_DECISION_MIN_SEC * SIM_TICK_RATE +
        Math.floor(sim.rng() * (range * SIM_TICK_RATE + 1));
      if (sim.rng() >= AI_MISSILE_FIRE_CHANCE) return;
      const center = sim.getStrategicCentroid(enemy);
      const idx = enemy.borderList.length ? enemy.borderList[Math.floor(sim.rng() * enemy.borderList.length)] : -1;
      const point = [enemy.capital, center, idx >= 0 ? { x: idx % sim.width, y: Math.floor(idx / sim.width) } : null]
        .find((target) => target && sim.getFactionAt(target.x, target.y)?.id === enemy.id);
      if (point) sim.launchMissile(nation.id, order.silo.id, order.type, point.x, point.y);
    } catch (error) {
      console.error('Nie udało się podjąć decyzji o odpaleniu rakiety przez Nację.', error);
    }
  }

  researchNationBuildings(sim, nation) {
    if (!nation.cities.length) return false;
    const nextBasic = AI_BASIC_RESEARCH.find((id) => !nation.techs.has(id));
    if (nextBasic && sim.unlockTechForFaction(nation.id, nextBasic).ok) return true;
    if (!nation.capital || nation.tileCount < 420) return false;

    const strategic = !nation.silos.length ? AI_STRATEGIC_RESEARCH : AI_DEFENSE_RESEARCH;
    const next = strategic.find((id) => !nation.techs.has(id));
    if (next && sim.unlockTechForFaction(nation.id, next).ok) return true;

    for (const [type, field] of [['militaryBase', 'militaryBases'], ['silo', 'silos'], ['sam', 'samSites']]) {
      if (nation[field].length || sim.getBuildingTechLock(nation, type) ||
          nation.gold < sim.getBuildingCostForFaction(nation, type)) continue;
      const spot = sim.findInteriorSpotForFaction(nation, 14, type);
      if (spot && sim.buildStructureForFaction(nation.id, type, spot.x, spot.y).ok) return true;
    }
    // Silna Nacja zachowuje budżet na głowicę i utrzymuje armię w polu.
    return Boolean(nation.silos.length && !nation.samSites.length && nation.gold >= NUKE_COSTS.atom * 0.6);
  }

  considerNationBuildings(sim, nation) {
    this.considerNationWeapons(sim, nation);
    if (this.researchNationBuildings(sim, nation)) return;
    // Nacja zakłada Stolicę po spełnieniu wymagań terytorium, złota i Badań.
    if (sim.canFactionFoundCapital(nation)) {
      let spot = null;
      if (
        nation.homeLandmark &&
        sim.ownerGrid &&
        sim.ownerGrid[nation.homeLandmark.y * sim.width + nation.homeLandmark.x] === nation.id &&
        sim.isSpotClearOfFactionBuildings(nation, nation.homeLandmark.x, nation.homeLandmark.y, 'capital').ok
      ) {
        spot = { x: nation.homeLandmark.x, y: nation.homeLandmark.y };
      } else {
        spot = sim.findInteriorSpotForFaction(nation, 14, 'capital');
      }
      if (spot) {
        sim.foundCapitalForFaction(nation.id, spot.x, spot.y);
        return;
      }
    }

    if (nation.tileCount < 240) return;

    // 1. Miasta (ocena `cost * Math.min(owned + 1, 5)`)
    const cityLimit = sim.getBuildingLimitForFaction(nation, 'city');
    const cityCost = sim.getBuildingCostForFaction(nation, 'city');
    if (
      nation.cities.length < cityLimit &&
      this.canNationAffordBuilding(nation.gold, cityCost, nation.cities.length)
    ) {
      const spot = sim.findInteriorSpotForFaction(nation, 14, 'city');
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'city', spot.x, spot.y);
        return;
      }
    }

    // 2. Fabryki (lokalne połączenia kolejowe) — dopiero gdy mamy przynajmniej 1 Miasto
    const factoryLimit = sim.getBuildingLimitForFaction(nation, 'factory');
    const factoryCost = sim.getBuildingCostForFaction(nation, 'factory');
    if (
      nation.cities.length >= 1 && !sim.getBuildingTechLock(nation, 'factory') &&
      nation.factories.length < factoryLimit &&
      this.canNationAffordBuilding(nation.gold, factoryCost, nation.factories.length)
    ) {
      const spot = sim.findInteriorSpotForFaction(nation, 14, 'factory');
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'factory', spot.x, spot.y);
        return;
      }
    }

    // 2B. Odblokowanie Portów po zbudowaniu Miasta + budowa na wybrzeżu
    if (
      !nation.techs.has('naval_ports') &&
      nation.cities.length >= 1 &&
      nation.tileCount >= 260 &&
      nation.gold >= 2600
    ) {
      const coastalCheck = sim.findCoastalPortSpotForFaction(nation);
      if (coastalCheck) {
        const techRes = sim.unlockTechForFaction(nation.id, 'naval_ports');
        if (techRes.ok) return;
      }
    }

    const portLimit = sim.getBuildingLimitForFaction(nation, 'port');
    const portCost = sim.getBuildingCostForFaction(nation, 'port');
    const portCount = (nation.ports || []).length;
    if (
      nation.techs.has('naval_ports') &&
      nation.cities.length >= 1 &&
      portCount < portLimit &&
      this.canNationAffordBuilding(nation.gold, portCost, portCount)
    ) {
      const coastalSpot = sim.findCoastalPortSpotForFaction(nation);
      if (coastalSpot) {
        sim.buildStructureForFaction(nation.id, 'port', coastalSpot.x, coastalSpot.y);
        return;
      }
    }

    // 3. Forty przy granicy (w ramach limitu terytorialnego)
    const fortLimit = sim.getBuildingLimitForFaction(nation, 'fort');
    const fortCost = sim.getBuildingCostForFaction(nation, 'fort');
    if (
      !sim.getBuildingTechLock(nation, 'fort') && nation.forts.length < fortLimit &&
      nation.tileCount >= 380 &&
      this.canNationAffordBuilding(nation.gold, fortCost, nation.forts.length)
    ) {
      const spot = sim.findBorderFortSpotForFaction(nation);
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'fort', spot.x, spot.y);
      }
    }
  }

  considerNationDiplomacy(sim, nation, neighbors) {
    const nowSec = sim.elapsedSeconds;
    if (nowSec < 45 || sim.diplomacy.isTraitor(nation.id, nowSec)) return;

    const maxAllies = nation.personality === 'diplomatic' ? 2 : 1;
    if (sim.diplomacy.countAllies(nation.id, nowSec) >= maxAllies) return;

    // 1. Oferta sojuszu dla Gracza — WYŁĄCZNIE od graniczącej Nacji (i nigdy dla Zdrajcy!)
    const player = sim.getPlayerFaction();
    if (
      player &&
      player.tileCount > 0 &&
      neighbors.has(PLAYER_ID) &&
      !sim.diplomacy.isAllied(nation.id, PLAYER_ID, nowSec) &&
      !sim.diplomacy.isTraitor(PLAYER_ID, nowSec)
    ) {
      const rel = sim.diplomacy.getRelation(nation.id, PLAYER_ID);
      if (rel.status !== 'war' && rel.attitude >= 0) {
        const offerChance =
          nation.personality === 'diplomatic'
            ? 0.055
            : nation.personality === 'aggressive'
              ? 0.015
              : 0.03;
        if (sim.rng() < offerChance) {
          const offer = sim.diplomacy.queueOfferToPlayer(nation.id, PLAYER_ID, nowSec);
          if (offer) {
            sim.pushEvent(`${nation.name} proponuje 5-minutowy sojusz!`, 'diplomacy');
            return;
          }
        }
      }
    }

    // 2. Sporadyczne naturalne sojusze między sąsiednimi dyplomatycznymi Nacjami (bez Zdrajców)
    if (nation.personality === 'diplomatic' && sim.rng() < 0.012) {
      for (const targetId of neighbors.keys()) {
        if (targetId === PLAYER_ID) continue;
        const other = sim.factions.get(targetId);
        if (!other || other.type !== 'nation' || other.tileCount <= 0) continue;
        if (sim.diplomacy.isAllied(nation.id, other.id, nowSec)) continue;
        if (sim.diplomacy.isTraitor(other.id, nowSec)) continue;
        const otherMax = other.personality === 'diplomatic' ? 2 : 1;
        if (sim.diplomacy.countAllies(other.id, nowSec) >= otherMax) continue;
        const rel = sim.diplomacy.getRelation(nation.id, other.id);
        if (rel.status === 'war') continue;

        const powerRatio = nation.soldiers / Math.max(80, other.soldiers);
        if (powerRatio >= 0.65 && powerRatio <= 1.55) {
          sim.diplomacy.formAlliance(nation.id, other.id, nowSec);
          break;
        }
      }
    }
  }
}
