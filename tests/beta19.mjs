import assert from 'node:assert/strict';
import { TERRAIN, getMapConfigById } from '../js/mapsConfig.js';
import { BUILDING_RESEARCH, BUILDING_TECH, TECH_BRANCHES, canUnlockTech } from '../js/techTree.js';
import { GameSimulation, NUKE_COSTS, SIM_TICK_RATE, createMulberry32 } from '../js/simulation.js';
import { RESOURCE_FACTORY_LIMIT } from '../js/railways.js';
import { serializeMatchState } from '../js/saveManager.js';

const width = 140;
const height = 100;
const map = {
  width, height, grid: new Uint8Array(width * height).fill(TERRAIN.LAND), capitals: [],
  config: { ...getMapConfigById('world-small'), width, height }, isRandomizedForMatch: true,
};

function fill(sim, faction, x1, y1, x2, y2) {
  for (let y = y1; y <= y2; y += 1) {
    for (let x = x1; x <= x2; x += 1) sim.claimPixel(y * width + x, faction.id, false);
  }
  sim.recomputeFactionStats(faction);
}

function fixture() {
  const sim = new GameSimulation();
  sim.startMatch(map, { spawnPoint: { x: 20, y: 30 }, botCount: 0, nationCount: 0, seasonsEnabled: false, seed: 777 });
  sim.spawnShieldRemaining = 0;
  sim.resourceDeposits = [];
  const player = sim.getPlayerFaction();
  const enemy = sim.createFactionRecord({ id: 90, type: 'nation', name: 'Testowa Nacja', rgb: [200, 80, 60], borderRgb: [180, 60, 50], colorHex: '#c8503c', gold: 500000 });
  sim.factions.set(enemy.id, enemy);
  fill(sim, player, 0, 0, 64, 99);
  fill(sim, enemy, 65, 0, 139, 99);
  player.gold = 600000;
  player.soldiers = 7000;
  enemy.soldiers = 8000;
  player.workers = 1000;
  enemy.workers = 1000;
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(enemy);
  return { sim, player, enemy };
}

{
  const { sim, player } = fixture();
  for (const type of Object.keys(BUILDING_TECH)) {
    assert.equal(sim.canBuildStructure(player.id, type, 45, 37).reason, 'tech-locked', type);
  }
  assert(sim.buildStructureForFaction(player.id, 'city', 12, 12).ok);
  assert(sim.buildStructureForFaction(player.id, 'farm', 41, 12).ok);
  assert(sim.buildStructureForFaction(player.id, 'city', 12, 35).ok);
  assert.equal(TECH_BRANCHES.length, 5);
  assert.equal(BUILDING_RESEARCH.length, 10);
  assert.deepEqual(new Set(BUILDING_RESEARCH.map(({ id }) => id)), new Set(Object.values(BUILDING_TECH)));
  for (const { nodes } of TECH_BRANCHES) {
    assert.deepEqual(nodes.map((node) => node.tier), [1, 2, 3, 4, 5]);
    const techs = new Set();
    assert.equal(canUnlockTech(nodes[1].id, techs, 900000, true, 6000, 2).reason, 'missing-prerequisite');
    for (const node of nodes) {
      assert(!BUILDING_RESEARCH.some(({ id }) => id === node.id));
      assert(canUnlockTech(node.id, techs, 900000, true, 6000, 2).ok);
      techs.add(node.id);
    }
  }
  assert(sim.unlockTechForFaction(player.id, 'eco_1').ok);
  assert(sim.unlockTechForFaction(player.id, 'eco_2').ok);
  assert.equal(sim.canBuildStructure(player.id, 'factory', 45, 37).reason, 'tech-locked');
  assert(sim.getBuildingTechLock(player, 'capital'));
  const save = serializeMatchState(sim).payload;
  const restored = new GameSimulation();
  assert(restored.loadFromSnapshot(save, map));
  assert(restored.getBuildingTechLock(restored.factions.get(player.id), 'factory'));
  delete save.buildingResearchVersion;
  assert(restored.loadFromSnapshot(save, map));
  assert.equal(restored.getBuildingTechLock(restored.factions.get(player.id), 'factory'), null);
  assert.equal(restored.getBuildingTechLock(restored.factions.get(player.id), 'capital'), null);
  const researchFactory = { playerId: player.id, type: 'build', payload: { action: 'research', args: [BUILDING_TECH.factory] } };
  assert(sim.applyOnlineCommand(researchFactory).ok);
  assert.equal(sim.applyOnlineCommand(researchFactory).reason, 'already-unlocked');
  assert(sim.unlockTechForFaction(player.id, BUILDING_TECH.capital).ok);
  assert(sim.foundCapitalForFaction(player.id, 36, 43).ok);
  assert(sim.unlockTechForFaction(player.id, 'radar_network').ok);
  assert(sim.buildStructureForFaction(player.id, 'radar', 13, 12).ok, 'Radar can use a border or any free friendly tile.');
  assert(sim.unlockTechForFaction(player.id, 'militarization').ok);
  const base = sim.buildStructureForFaction(player.id, 'militaryBase', 14, 74);
  assert(base.ok, base.message);
  assert.equal(sim.getMilitaryBaseAttackMultiplier(player), 1.015);
  assert(sim.getMilitaryBaseRegenBonus(player) > 0);
  assert(sim.destroyMissileBuildings(player, (x, y) => x === 14 && y === 74));
  assert.equal(sim.getMilitaryBaseAttackMultiplier(player), 1);
  console.log('PASS: tylko Miasto/Gospodarstwo na starcie, pięć gałęzi Poz. 1–5, Stolica, Radar i premia Bazy.');
}

{
  const { sim, player, enemy } = fixture();
  player.techs.add('missile_silos');
  player.silos.push({ id: 330, x: 37, y: 49, readyAt: 0 });
  assert(sim.launchMissile(player.id, 330, 'atom', 104, 49).ok);
  sim.elapsedSeconds = sim.missiles[0].impactAt;
  sim.stepMissiles();
  assert(sim.isFalloutAt(104, 49));
  assert.equal(sim.ownerGrid[49 * width + 104], 0);
  const contaminated = sim.ownerGrid.findIndex((id, idx) =>
    id === enemy.id && sim.isFalloutAt(idx % width, Math.floor(idx / width)));
  assert(contaminated >= 0);
  assert.equal(sim.canBuildStructure(enemy.id, 'farm', contaminated % width, Math.floor(contaminated / width)).reason, 'fallout');
  const remaining = enemy.soldiers;
  sim.stepFallout(1);
  assert(enemy.soldiers < remaining);
  sim.recomputeFactionStats(enemy);
  const reducedIncome = enemy.goldPerSec;

  const save = serializeMatchState(sim).payload;
  const restored = new GameSimulation();
  assert(restored.loadFromSnapshot(save, map));
  assert(restored.isFalloutAt(104, 49));
  sim.simTickCount = sim.falloutZones[0].expiresTick;
  sim.stepFallout(1);
  assert.equal(sim.isFalloutAt(104, 49), false);
  sim.recomputeFactionStats(enemy);
  assert(enemy.goldPerSec > reducedIncome);

  sim.rng = createMulberry32(1);
  sim.elapsedSeconds += 12;
  enemy.samSites.push({ id: 331, x: 93, y: 49, readyAt: 0 });
  const launched = sim.launchMissile(player.id, 330, 'atom', 93, 49);
  assert(launched.ok);
  sim.elapsedSeconds = launched.missile.impactAt - 0.3;
  sim.stepMissiles();
  assert(launched.missile.intercepts[0]?.hit);
  assert(enemy.samSites[0].readyAt > sim.elapsedSeconds);
  sim.elapsedSeconds = launched.missile.intercepts[0].arrivalAt;
  sim.stepMissiles();
  assert.equal(sim.missiles.length, 0);
  assert.equal(sim.falloutZones.length, 0);
  console.log('PASS: skażenie, blokada budowy, ubytek jednostek, spadek przychodu, zapis i przechwycenie przez SAM.');
}

{
  const { sim, player, enemy } = fixture();
  player.airbases.push({ id: 601, x: 25, y: 25 });
  const attack = sim.launchAttackForFaction(player.id, 72, 50, 0.3);
  assert(attack.ok, attack.message);
  assert.equal(sim.airMissions[0]?.kind, 'support');
  const soldiers = enemy.soldiers;
  sim.stepAirMissions(2);
  assert(enemy.soldiers < soldiers);
  sim.elapsedSeconds += 15;
  const before = player.soldiers;
  assert(sim.launchAirAssault(player.id, 110, 50, 'drop', 0.25).ok);
  assert(player.soldiers < before);
  const saved = new GameSimulation();
  assert(saved.loadFromSnapshot(serializeMatchState(sim).payload, map));
  assert.equal(saved.airMissions[0]?.kind, 'drop');
  sim.stepAirMissions(2);
  assert.equal(sim.getFactionAt(110, 50)?.id, player.id);
  console.log('PASS: automatyczne wsparcie ze stratami i desant powietrzny na wrogim lądzie.');
}

{
  const { sim, player, enemy } = fixture();
  const beforePlayer = player.gold;
  const beforeEnemy = enemy.gold;
  const result = sim.sendGoldToNation(enemy.id, 0.1);
  assert(result.ok);
  assert.equal(player.gold, beforePlayer - result.amount);
  assert.equal(enemy.gold, beforeEnemy + result.amount);
  enemy.soldiers = Math.floor(enemy.maxSoldiers * 0.3);
  const oldEnemySoldiers = enemy.soldiers;
  const oldPlayerSoldiers = player.soldiers;
  const transfer = sim.sendTroopsToNation(enemy.id, 0.1);
  assert(transfer.ok, transfer.message);
  assert.equal(player.soldiers, oldPlayerSoldiers - transfer.amount);
  assert.equal(enemy.soldiers, oldEnemySoldiers + transfer.amount);
  assert(sim.diplomacy.getRelation(player.id, enemy.id).giftTrust > 0);
  assert(sim.proposeAllianceToNation(enemy.id).accepted);
  const gold = enemy.gold;
  enemy.cities.push({ id: 83, x: 80, y: 35 });
  assert(sim.aiController.researchNationBuildings(sim, enemy));
  assert(enemy.techs.has(BUILDING_TECH.factory) && enemy.gold < gold);
  sim.diplomacy.breakAlliance(enemy.id, player.id, sim.elapsedSeconds);
  sim.diplomacy.markWar(enemy.id, player.id, sim.elapsedSeconds);
  enemy.techs.add('missile_silos');
  enemy.silos.push({ id: 331, x: 100, y: 50, readyAt: 0 });
  assert(!sim.launchMissile(enemy.id, 331, 'atom', 24, 49).ok);
  sim.aiController.considerNationWeapons(sim, enemy);
  assert.equal(sim.missiles.length, 0);
  console.log('PASS: darowizny, sojusz i blokada rakiety AI bez opłaconej ścieżki badań.');
}

{
  const { sim, player } = fixture();
  sim.resourceDeposits = [{ x: 22, y: 48, type: 'coal' }, { x: 44, y: 48, type: 'oil' }];
  const factories = [[10, 52], [22, 65], [43, 62], [55, 55], [47, 32]];
  factories.forEach(([x, y], i) => player.factories.push({ id: 710 + i, type: 'factory', x, y }));
  for (const factory of player.factories) sim.railways.connectCoal(sim, player, factory);
  for (let i = 0; i < 12; i += 1) sim.railways.processPathQueue(sim);
  assert.equal(sim.railways.getResourceConnectionCount(22, 48, 'coal'), RESOURCE_FACTORY_LIMIT.coal);
  assert.equal(sim.railways.getResourceConnectionCount(44, 48, 'oil'), RESOURCE_FACTORY_LIMIT.oil);
  assert.equal(sim.railways.logisticsTracks.size, 3);
  console.log('PASS: rzeczywiste połączenia kolejowe z limitem 1 Fabryki na węgiel i 2 na ropę.');
}

{
  const { sim, player, enemy } = fixture();
  enemy.gold = 2250000;
  assert(sim.buildStructureForFaction(enemy.id, 'city', 82, 30).ok);
  assert(sim.buildStructureForFaction(enemy.id, 'city', 110, 30).ok);
  let found = false;
  for (let i = 0; i < 30; i += 1) {
    sim.aiController.considerNationBuildings(sim, enemy);
    if (enemy.samSites.length && enemy.silos.length) {
      found = true;
      break;
    }
  }
  assert(found, 'AI must complete research and build both strategic buildings.');
  for (const type of ['factory', 'capital', 'radar', 'militaryBase', 'airbase', 'silo']) {
    assert(enemy.techs.has(BUILDING_TECH[type]), type);
  }
  assert(enemy.capital && sim.getActiveMilitaryBases(enemy).length > 0);
  assert(enemy.gold < 2250000 - 60000 - 82000, 'AI pays for the silo and its research');
  sim.aiController.considerNationWeapons(sim, enemy);
  assert.equal(sim.missiles.length, 0, 'W czasie pokoju nie odpalamy rakiet');
  sim.diplomacy.markWar(enemy.id, player.id, sim.elapsedSeconds);
  enemy.gold = NUKE_COSTS.atom * 1.6 - 1;
  sim.aiController.considerNationWeapons(sim, enemy);
  assert.equal(sim.missiles.length, 0, 'Nacja trzyma rezerwę 60%');
  enemy.gold = NUKE_COSTS.atom * 1.6;
  sim.rng = createMulberry32(1);
  sim.aiController.considerNationWeapons(sim, enemy);
  assert.equal(sim.missiles[0]?.targetOwnerId, player.id);
  assert.equal(enemy.gold, NUKE_COSTS.atom * 0.6);
  assert(enemy.nextMissileDecisionTick >= 40 * SIM_TICK_RATE && enemy.nextMissileDecisionTick <= 70 * SIM_TICK_RATE);
  const restored = sim.restoreOnlineRecovery(JSON.parse(JSON.stringify(sim.exportOnlineRecovery())), player.id);
  assert.equal(restored.factions.get(enemy.id).nextMissileDecisionTick, enemy.nextMissileDecisionTick);
  sim.missiles.length = 0;
  enemy.gold += NUKE_COSTS.atom;
  sim.simTickCount += 5 * SIM_TICK_RATE;
  sim.aiController.considerNationWeapons(sim, enemy);
  assert.equal(sim.missiles.length, 0, 'Odnowienie Atomówki nie pomija odstępu decyzji AI');
  const withoutPort = player.goldPerSec;
  player.ports.push({ id: 702, x: 25, y: 9 });
  sim.recomputeFactionStats(player);
  assert(player.goldPerSec > withoutPort);
  console.log('PASS: płatne badania i budowa AI, strzał wyłącznie w wojnie, rezerwa złota i odstęp 40–70 s.');
}

{
  const { sim, player } = fixture();
  player.gold = 1500000;
  player.techs.add(BUILDING_TECH.silo);
  player.silos.push({ id: 'silo-1', x: 20, y: 30 }, { id: 'silo-2', x: 44, y: 30 });
  for (const [type, seconds] of Object.entries({ atom: 5, hydro: 10, mirv: 30 })) {
    assert(sim.launchMissile(player.id, 'silo-1', type, 100, 50).ok, type);
    assert.equal(sim.getMissileLaunchInfo(player.id, 'silo-2', type).cooldown, seconds);
  }
  player.gold = 1500000;
  const save = serializeMatchState(sim).payload;
  const restored = new GameSimulation();
  assert(restored.loadFromSnapshot(save, map));
  for (const [type, seconds] of Object.entries({ atom: 5, hydro: 10, mirv: 30 })) {
    restored.simTickCount = seconds * SIM_TICK_RATE - 1;
    assert.equal(restored.getMissileLaunchInfo(player.id, 'silo-2', type).cooldown, 1);
    restored.simTickCount += 1;
    assert(restored.getMissileLaunchInfo(player.id, 'silo-2', type).ok, type);
  }
  console.log('PASS: 5/10/30 s osobno dla każdego ładunku, wspólne dla silosów i zachowane w zapisie.');
}

{
  const { sim, player, enemy } = fixture();
  player.techs.add('def_1');
  player.techs.add('def_2');
  player.techs.add(BUILDING_TECH.mine);
  const planted = sim.buildStructureForFaction(player.id, 'mine', 64, 50);
  assert(planted.ok);
  const started = sim.launchAttackForFaction(enemy.id, 64, 50, 0.2);
  assert(started.ok);
  const attack = started.attack;
  const mineIdx = 50 * width + 64;
  attack.frontier.items = [{ idx: mineIdx, score: -1 }, { idx: mineIdx + width * 5, score: 0 }];
  attack.inFrontier.add(mineIdx);
  attack.stepCarry = 7;
  const troops = attack.troopsRemaining;
  sim.stepAttacks(0.05);
  assert(attack.troopsRemaining <= troops * 0.88);
  assert(attack.mineDelayUntil - sim.elapsedSeconds >= 2.5);
  assert.equal(sim.ownerGrid[mineIdx], 0);
  assert.equal(sim.ownerGrid[46 * width + 64], 0);
  assert.equal(sim.mineBlasts.length, 1);
  console.log('PASS: eksplozja miny, krater, straty fali i pauza natarcia.');
}

const newMechanicsHash = () => {
  const { sim, player, enemy } = fixture();
  player.techs.add('missile_silos');
  player.silos.push({ id: 730, x: 31, y: 55, readyAt: 0 });
  player.airbases.push({ id: 731, x: 28, y: 60 });
  assert(sim.launchMissile(player.id, 730, 'atom', 104, 49).ok);
  assert(sim.launchAirAssault(player.id, 90, 84, 'drop', 0.25).ok);
  for (let tick = 0; tick < 600; tick += 1) sim.stepSimulation();
  assert.equal(sim.simTickCount, 600);
  assert(sim.falloutZones.length > 0);
  return sim.getOnlineStateHash();
};
assert.equal(newMechanicsHash(), newMechanicsHash());
console.log('PASS: 600 ticków deterministycznych z rakietą, skażeniem i desantem powietrznym.');
