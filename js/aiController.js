import { TERRAIN } from './mapsConfig.js';
import { PLAYER_ID } from './simulation.js';

/**
 * Kontroler AI FloatWars z optymalizacją time-slicing (kolejka rotacyjna):
 * - Obsługuje jednocześnie do 400 Zwykłych Botów + 80 Nacji bez skanowania całej mapy.
 * - Nacje startują na równych zasadach jak Gracz (bez darmowej Stolicy), budują Miasta/Fabryki/Forty
 *   w granicach limitów terytorialnych i zakładają własną Stolicę po spełnieniu tych samych wymagań.
 * - Dyplomacja: oferty sojuszu do gracza wysyłają WYŁĄCZNIE graniczące Nacje (z długimi cooldownami),
 *   a Nacje o osobowościach `aggressive`/`expansionist` prowadzą realne wojny między sobą.
 */

const AI_BATCH_SIZE = 36;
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
      if (faction.id !== PLAYER_ID) {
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
        if (owner[nIdx] !== garrison.id) {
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
   * Logika Nacji: równe zasady, stonowane tempo rozwoju (bez uciekania graczowi 9×),
   * zakładanie Stolicy po osiągnięciu wymagań, budowa w ramach limitów oraz wojny osobowościowe.
   */
  thinkNation(sim, nation) {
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
    if (fillRatio < 0.38 || nation.soldiers < 110) return;

    // 3. Ekspansja na wolny ląd
    if (neutralTarget && fillRatio >= 0.38) {
      const pct = fillRatio > 0.7 ? 0.33 : 0.26;
      sim.launchAttackForFaction(nation.id, neutralTarget.x, neutralTarget.y, pct);
      return;
    }

    // 4. Podbój sąsiednich Zwykłych Botów
    let bestBotContact = null;
    let bestBotScore = -Infinity;
    for (const [targetId, contact] of neighbors.entries()) {
      const target = sim.factions.get(targetId);
      if (!target || target.type !== 'bot' || target.tileCount <= 0) continue;
      const ratio = nation.soldiers / Math.max(50, target.soldiers);
      if (ratio >= 1.22 && ratio > bestBotScore) {
        bestBotScore = ratio;
        bestBotContact = contact;
      }
    }

    if (bestBotContact && fillRatio >= 0.42) {
      sim.launchAttackForFaction(nation.id, bestBotContact.x, bestBotContact.y, 0.38);
      return;
    }

    // 5. Realne wojny między Nacjami kierowane osobowością (aggressive / expansionist / diplomatic)
    if (fillRatio < 0.48) return;

    const personality = nation.personality || 'expansionist';
    const personalityBias =
      personality === 'aggressive' ? -0.14 : personality === 'diplomatic' ? 0.12 : -0.05;

    let bestEnemyContact = null;
    let bestEnemyScore = -Infinity;
    let bestEnemyIsNation = false;
    const isShieldActive = sim.spawnShieldRemaining > 0;
    const baseThreshold = (isShieldActive ? 1.24 : 1.14) + personalityBias;
    const minAdvantage = Math.max(0.95, baseThreshold / Math.max(0.8, aggression));

    for (const [targetId, contact] of neighbors.entries()) {
      const target = sim.factions.get(targetId);
      if (!target || target.tileCount <= 0) continue;
      if (sim.diplomacy.isAllied(nation.id, targetId, sim.elapsedSeconds)) continue;
      if (targetId === PLAYER_ID && isShieldActive) continue;

      // Garnizony Miast to twierdze mid/late-game: Nacja atakuje je dopiero gdy jest wyraźnie silniejsza
      if (target.type === 'garrison') {
        if (nation.tileCount < 300 || nation.soldiers < target.soldiers * 1.95) continue;
      }

      const rel = sim.diplomacy.getRelation(nation.id, targetId);
      const warBonus = rel.status === 'war' ? 0.4 : 0;
      const targetBusyBonus = target.activeAttackCount > 0 ? 0.18 : 0;
      const ratio = nation.soldiers / Math.max(85, target.soldiers);
      const effectiveRatio = ratio + warBonus + targetBusyBonus;
      const borderWeight = Math.min(0.4, contact.contacts * 0.024);
      const score = effectiveRatio + borderWeight;

      const desperateExpand =
        target.type !== 'garrison' &&
        personality !== 'diplomatic' &&
        fillRatio >= 0.76 &&
        ratio >= 0.98;

      if ((effectiveRatio >= minAdvantage || desperateExpand) && score > bestEnemyScore) {
        bestEnemyScore = score;
        bestEnemyContact = contact;
        bestEnemyIsNation = target.type === 'nation';
      }
    }

    if (bestEnemyContact) {
      const sendPct = fillRatio >= 0.76 ? 0.5 : bestEnemyIsNation ? 0.44 : 0.42;
      sim.launchAttackForFaction(nation.id, bestEnemyContact.x, bestEnemyContact.y, sendPct);
      return;
    }

    // 6. Desanty morskie AI (nadmorskie Nacje potrafią przepływać cieśniny na pobliskie wyspy i brzegi!)
    this.considerNationNavalLanding(sim, nation, fillRatio, neutralTarget);
  }

  considerNationNavalLanding(sim, nation, fillRatio, hasNeutralBorder) {
    if (!sim.naval || !sim.mapData) return;
    if (fillRatio < 0.54 || nation.soldiers < 240) return;
    if (sim.naval.countActiveTransportsForFaction(nation.id) >= 1) return;
    if (sim.naval.transports.length >= 16) return;

    // Rzadziej jeśli ma jeszcze wolny ląd obok, częściej gdy utknęła na wyspie/półwyspie
    const chance = hasNeutralBorder ? 0.04 : 0.22;
    if (sim.rng() > chance) return;

    const centroid = sim.getFactionCentroid(nation);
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
      const tx = Math.round(centroid.x + Math.cos(angle) * dist);
      const ty = Math.round(centroid.y + Math.sin(angle) * dist);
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

      const res = sim.launchAttackForFaction(nation.id, tx, ty, 0.36);
      if (res.ok) return;
    }
  }

  considerNationBuildings(sim, nation) {
    // 0. Jeśli Nacja spełniła pełne wymagania (terytorium + 2 Miasta + 4200 złota), zakłada Stolicę!
    if (sim.canFactionFoundCapital(nation)) {
      let spot = null;
      if (
        nation.homeLandmark &&
        sim.ownerGrid &&
        sim.ownerGrid[nation.homeLandmark.y * sim.width + nation.homeLandmark.x] === nation.id
      ) {
        spot = { x: nation.homeLandmark.x, y: nation.homeLandmark.y };
      } else {
        spot = sim.findInteriorSpotForFaction(nation, 14);
      }
      if (spot) {
        sim.foundCapitalForFaction(nation.id, spot.x, spot.y);
        return;
      }
    }

    if (nation.tileCount < 240) return;

    // 1. Miasta (priorytet na pierwsze 2 Miasta, żeby otworzyć drogę do Stolicy)
    const cityLimit = sim.getBuildingLimitForFaction(nation, 'city');
    const cityCost = sim.getBuildingCostForFaction(nation, 'city');
    if (nation.cities.length < cityLimit && nation.gold >= cityCost * 1.05) {
      const spot = sim.findInteriorSpotForFaction(nation, 14);
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'city', spot.x, spot.y);
        return;
      }
    }

    // 2. Fabryki (lokalne połączenia kolejowe) — dopiero gdy mamy przynajmniej 1 Miasto
    const factoryLimit = sim.getBuildingLimitForFaction(nation, 'factory');
    const factoryCost = sim.getBuildingCostForFaction(nation, 'factory');
    if (
      nation.cities.length >= 1 &&
      nation.factories.length < factoryLimit &&
      nation.gold >= factoryCost * 1.1
    ) {
      const spot = sim.findInteriorSpotForFaction(nation, 14);
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'factory', spot.x, spot.y);
        return;
      }
    }

    // 2B. Badanie "Żegluga i Porty" (po zbudowaniu min. 1 Miasta) + Porty nadmorskie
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
      nation.gold >= portCost * 1.12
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
    if (nation.forts.length < fortLimit && nation.tileCount >= 380 && nation.gold >= fortCost * 1.15) {
      const spot = sim.findBorderFortSpotForFaction(nation);
      if (spot) {
        sim.buildStructureForFaction(nation.id, 'fort', spot.x, spot.y);
      }
    }
  }

  considerNationDiplomacy(sim, nation, neighbors) {
    const nowSec = sim.elapsedSeconds;
    if (nowSec < 45) return;

    const maxAllies = nation.personality === 'diplomatic' ? 2 : 1;
    if (sim.diplomacy.countAllies(nation.id, nowSec) >= maxAllies) return;

    // 1. Oferta sojuszu dla Gracza — WYŁĄCZNIE od graniczącej Nacji!
    const player = sim.getPlayerFaction();
    if (
      player &&
      player.tileCount > 0 &&
      neighbors.has(PLAYER_ID) &&
      !sim.diplomacy.isAllied(nation.id, PLAYER_ID, nowSec)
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

    // 2. Sporadyczne naturalne sojusze między sąsiednimi dyplomatycznymi Nacjami (maks. 1–2 sojuszników)
    if (nation.personality === 'diplomatic' && sim.rng() < 0.012) {
      for (const targetId of neighbors.keys()) {
        if (targetId === PLAYER_ID) continue;
        const other = sim.factions.get(targetId);
        if (!other || other.type !== 'nation' || other.tileCount <= 0) continue;
        if (sim.diplomacy.isAllied(nation.id, other.id, nowSec)) continue;
        const otherMax = other.personality === 'diplomatic' ? 2 : 1;
        if (sim.diplomacy.countAllies(other.id, nowSec) >= otherMax) continue;
        const rel = sim.diplomacy.getRelation(nation.id, other.id);
        if (rel.status === 'war') continue;

        const powerRatio = nation.soldiers / Math.max(80, other.soldiers);
        if (powerRatio >= 0.65 && powerRatio <= 1.55) {
          sim.diplomacy.formAlliance(nation.id, other.id, nowSec);
          sim.cancelMutualAttacks(nation.id, other.id);
          break;
        }
      }
    }
  }
}
