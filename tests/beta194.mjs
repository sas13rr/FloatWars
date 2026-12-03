import assert from 'node:assert/strict';
import { TERRAIN, getMapConfigById } from '../js/mapsConfig.js';
import { BUILDING_TECH } from '../js/techTree.js';
import { GameSimulation, SIM_TICK_DT, formatRate, getBombRadii } from '../js/simulation.js';
import { serializeMatchState } from '../js/saveManager.js';

function setup(width, height, id = 'world-small') {
  const sim = new GameSimulation();
  const config = { ...getMapConfigById(id), width, height };
  sim.mapData = { config, width, height, grid: new Uint8Array(width * height).fill(TERRAIN.LAND), capitals: [] };
  sim.width = width;
  sim.height = height;
  sim.totalLandPixels = width * height;
  sim.ownerGrid = new Int16Array(width * height);
  sim.frontGrid = new Uint8Array(width * height);
  sim.active = true;
  sim.startPositionsReady = true;
  for (const [id, name, type] of [[1, 'Host', 'player'], [2, 'Obrońca', 'nation'], [3, 'Mały Bot', 'bot']]) {
    const color = id === 1 ? [30, 120, 200] : [190, 80, 60];
    sim.factions.set(id, sim.createFactionRecord({ id, type, name, rgb: color, borderRgb: color, gold: 500 }));
  }
  return sim;
}

function claimBox(sim, id, left, top, right, bottom) {
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) sim.claimPixel(y * sim.width + x, id, false);
  }
  sim.recomputeFactionStats(sim.factions.get(id));
}

function measureBlast(mapId, saveCheck = false) {
  const { width, height } = getMapConfigById(mapId);
  const sim = setup(width, height, mapId);
  const { core, outer, fallout } = getBombRadii('hydro', width, height);
  const x = Math.floor(width / 2);
  const y = Math.floor(height / 2);
  const square = Math.round(outer * 1.32);
  claimBox(sim, 1, 0, 0, 20, 20);
  claimBox(sim, 2, x - square, y - square, x + square, y + square);
  claimBox(sim, 3, x - 5, y - 5, x - 4, y - 4);
  const attacker = sim.factions.get(1);
  const defender = sim.factions.get(2);
  defender.soldiers = 240_000;
  sim.factions.get(3).soldiers = 900;
  const site = (id, offset) => ({ id, x: x + offset, y, readyAt: 0 });
  for (const group of ['cities', 'forts', 'farms', 'factories', 'ports', 'militaryBases', 'airbases', 'radars', 'silos', 'samSites']) {
    defender[group].push({ ...site(group, 0), level: 1 });
  }
  const station = site('outside', outer + 1);
  const outerFort = site('fort-edge', core + 1);
  defender.cities.push(site('city-edge', core + 1), station);
  defender.forts.push(outerFort);
  defender.capital = site('capital', core - 1);
  sim.mapData.capitals.push(site('history', 0));

  const before = defender.tileCount + sim.factions.get(3).tileCount;
  const initialTroops = defender.soldiers;
  const land = sim.totalLandPixels;
  sim.mines.set(y * width + x, defender.id);
  sim.resolveMissileImpact({ x, y, type: 'hydro', ownerId: 1, targetOwnerId: 2 });

  const burned = before - defender.tileCount - sim.factions.get(3).tileCount;
  assert.equal(sim.ownerGrid[y * width + x], 0);
  assert.equal(sim.ownerGrid[y * width + x + core], 0);
  assert.equal(sim.ownerGrid[y * width + x + core + 1], 2);
  assert.equal(sim.mapData.grid[y * width + x], TERRAIN.LAND);
  assert.equal(sim.totalLandPixels, land);
  assert.deepEqual(defender.cities, [station]);
  assert.deepEqual(defender.forts, [outerFort]);
  for (const group of ['farms', 'factories', 'ports', 'militaryBases', 'airbases', 'radars', 'silos', 'samSites']) {
    assert.equal(defender[group].length, 0, group);
  }
  assert.equal(defender.capital, null);
  assert(sim.destroyedLandmarkIds.has('history'));
  assert.equal(sim.mines.size, 0);
  assert.equal(sim.factions.get(3).soldiers, 0);
  assert.equal(attacker.gold, 500);
  assert(sim.isFalloutAt(x + fallout, y));
  assert(!sim.isFalloutAt(x + fallout + 1, y));
  assert.equal(sim.falloutZones[0].coreRadius, core);
  assert(sim.missileFlashes[0].impactType === 'hydro');
  const loss = initialTroops - defender.soldiers;
  assert(loss > initialTroops * 0.6 && loss <= initialTroops);

  if (saveCheck) {
    const save = serializeMatchState(sim).payload;
    const saved = new GameSimulation();
    assert(saved.loadFromSnapshot(save, sim.mapData));
    assert(saved.isFalloutAt(x + fallout, y));
    assert.equal(saved.falloutZones[0].coreRadius, core);
    assert(saved.destroyedLandmarkIds.has('history'));
    const resynced = sim.restoreOnlineRecovery(JSON.parse(JSON.stringify(sim.exportOnlineRecovery())), 1);
    assert.equal(resynced.getOnlineStateHash(), sim.getOnlineStateHash());
    assert(resynced.destroyedLandmarkIds.has('history'));
  }
  return { core, outer, fallout, burned, share: burned / land, lossPct: loss / initialTroops };
}

const regional = measureBlast('europe-west');
const world = measureBlast('world-large', true);
assert(world.core > regional.core * 1.45 && world.fallout > regional.fallout * 1.45);
assert(world.burned > regional.burned * 2.1);
assert(Math.abs(world.share - regional.share) < 0.0007);
for (const { width, height } of ['europe-west', 'world-large'].map(getMapConfigById)) {
  const atom = getBombRadii('atom', width, height);
  const hydrogen = getBombRadii('hydro', width, height);
  const mirv = getBombRadii('mirv', width, height);
  for (const key of ['core', 'outer', 'fallout']) assert(mirv[key] < atom[key] && atom[key] < hydrogen[key]);
}
console.log('PASS: regionalna i światowa bomba wodorowa.', { regional, world });

function farming(online, buildFarm) {
  const sim = setup(160, 120);
  claimBox(sim, 1, 2, 2, 66, 70);
  claimBox(sim, 2, 82, 3, 135, 80);
  const player = sim.factions.get(1);
  player.soldiers = 1600;
  player.workers = 800;
  sim.recomputeFactionStats(player);
  assert.equal(sim.simTickCount, 0);
  assert.equal(sim.getBuildingTechLock(player, 'farm'), null);
  assert.equal(sim.canBuildStructure(1, 'farm', 24, 26).reason, 'gold');
  player.gold = 100_000;
  const go = (action, args) => sim.applyOnlineCommand({ playerId: 1, type: 'build', payload: { action, args } });
  const result = buildFarm && (online ? go('place', ['farm', 24, 26]) : sim.buildPlayerFarm(24, 26));
  if (result) {
    assert(result.ok, result.message);
    assert.equal(result.cost, 1600);
    assert.equal(sim.getNextBuildingCost('farm'), 3200);
    assert.equal(sim.canBuildStructure(1, 'city', 24, 26).reason, 'spacing');
  }
  for (let tick = 0; tick < 100; tick += 1) sim.stepFactionEconomy(player, SIM_TICK_DT, 0);
  return { sim, player, farm: result?.building, go };
}

const base = farming(false, false);
const farmSolo = farming(false, true);
const farmOnline = farming(true, true);
assert.equal(farmSolo.player.soldiers, farmOnline.player.soldiers);
assert.equal(farmSolo.sim.getOnlineStateHash(), farmOnline.sim.getOnlineStateHash());
assert(farmSolo.player.soldiers - 1600 > (base.player.soldiers - 1600) * 1.075);
assert(farmSolo.player.workers - 800 > (base.player.workers - 800) * 1.075);
assert.notEqual(formatRate(0.18), '+0/s');

const { sim, player, farm, go } = farmOnline;
assert(sim.buildPlayerCity(50, 26).ok);
sim.railways.processPathQueue(sim);
const delivery = sim.railways.tracks.find(({ cargo }) => cargo === 'grain');
assert(delivery);
const goldBefore = player.gold;
sim.railways.handleTrainArrival(sim, delivery, player.id);
assert.equal(player.gold, goldBefore + 14);
const info = sim.getFarmUpgradeInfo(1, farm.id);
assert(info.extraSoldiers > 0 && info.extraWorkers > 0 && info.grainRoutes === 1);
assert.equal(info.regenBonus, 0.08);
assert.equal(go('farm', [farm.id]).cost, 3600);
assert.equal(sim.getFarmUpgradeInfo(1, farm.id).regenBonus, 0.16);
assert.equal(go('farm', [farm.id]).cost, 5700);
assert.equal(sim.getFarmUpgradeInfo(1, farm.id).regenBonus, 0.28);
assert.equal(go('farm', [farm.id]).ok, false);
player.techs.add(BUILDING_TECH.factory);
assert.equal(go('farm', [farm.id]).cost, 9800);
assert.equal(player.farmRegenBonus, 0);
assert(!sim.railways.tracks.some(({ cargo }) => cargo === 'grain'));

const limited = setup(60, 60);
claimBox(limited, 1, 0, 0, 25, 25);
const smallPlayer = limited.factions.get(1);
smallPlayer.gold = 6000;
const oneFarm = limited.buildPlayerFarm(5, 5);
assert(oneFarm.ok);
assert.equal(limited.buildPlayerFarm(25, 25).reason, 'limit');
const invader = limited.factions.get(2);
claimBox(limited, 2, 26, 0, 59, 59);
limited.handleBuildingCaptureAt(4, 5, invader, smallPlayer);
assert.equal(smallPlayer.farms.length, 1);
assert.equal(invader.farms.length, 0);
limited.handleBuildingCaptureAt(5, 5, invader, smallPlayer);
limited.claimPixel(5 * limited.width + 5, 2);
limited.recomputeFactionStats(invader);
assert.equal(invader.farms[0], oneFarm.building);
assert.equal(invader.farmRegenBonus, 0.08);
console.log('PASS: Gospodarstwo od 0 s, koszty, kolizje, limit, 100 ticków Solo/Online, dostawa, ulepszenia i przejęcie.');
