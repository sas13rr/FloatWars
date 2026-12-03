import assert from 'node:assert/strict';
import { TERRAIN } from '../js/mapsConfig.js';
import { GameSimulation, SIM_TICK_DT, SIM_TICK_RATE, createMulberry32 } from '../js/simulation.js';
import { serializeMatchState } from '../js/saveManager.js';

const width = 126;
const height = 88;
const box = (sim, id, left, top, right, bottom) => {
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) sim.claimPixel(y * width + x, id, false);
  }
  sim.recomputeFactionStats(sim.factions.get(id));
};
const order = (playerId, type, action, ...args) => ({ playerId, type, payload: { action, args } });

function fixture(naval = false) {
  const sim = new GameSimulation();
  const grid = new Uint8Array(width * height).fill(TERRAIN.LAND);
  if (naval) {
    for (let y = 0; y < height; y += 1) grid.fill(TERRAIN.WATER, y * width + 14, y * width + 110);
  }
  sim.mapData = { config: { id: 'world-small' }, isRandomizedForMatch: true, width, height, grid, capitals: [] };
  sim.width = width;
  sim.height = height;
  sim.ownerGrid = new Int16Array(width * height);
  sim.frontGrid = new Uint8Array(width * height);
  sim.totalLandPixels = grid.reduce((n, terrain) => n + (terrain !== TERRAIN.WATER), 0);
  sim.rng = createMulberry32(57);
  sim.active = true;
  sim.startPositionsReady = true;
  sim.onlinePlayerCount = 2;
  for (const [id, type] of [[1, 'player'], [2, 'player'], [3, 'nation']]) {
    const rgb = [50 + id, 100, 145];
    sim.factions.set(id, sim.createFactionRecord({ id, name: String(id), type, rgb, borderRgb: rgb, gold: 100000 }));
  }
  box(sim, 1, 0, 8, 13, 70);
  box(sim, 2, 110, 8, 125, 70);
  box(sim, 3, 110, 72, 125, 87);
  return sim;
}

function navalScenario() {
  const sim = fixture(true);
  const player = sim.factions.get(1);
  player.ports.push({ id: 'port-west', x: 13, y: 30 });
  player.militaryBases.push({ id: 'base-west', x: 7, y: 27 });
  player.techs.add('militarization');
  assert(sim.applyOnlineCommand(order(1, 'build', 'ship', 'port-west')).ok);
  const { ok, ship } = sim.applyOnlineCommand(order(1, 'attack', 'deployShip', 42, 30));
  assert(ok);
  for (let step = 0; ship.mode !== 'stationed' && step < 400; step += 1) {
    sim.elapsedSeconds += SIM_TICK_DT;
    sim.naval.stepDefenseShips(sim, SIM_TICK_DT);
  }
  assert.equal(ship.mode, 'stationed');
  const mooring = ship.points[0];
  const anchor = ship.points.at(-1);
  assert.notDeepEqual(mooring, anchor);
  assert(ship.patrol?.points.length > 2);
  for (let i = 0; i < 10; i += 1) sim.naval.stepDefenseShips(sim, SIM_TICK_DT);
  assert.notEqual(ship.x, anchor.x);

  const copy = new GameSimulation();
  assert(copy.loadFromSnapshot(serializeMatchState(sim).payload, sim.mapData));
  const loaded = copy.naval.defenseShips[0];
  assert.deepEqual(loaded.patrol.points, ship.patrol.points);
  assert.equal(loaded.patrolDistance, ship.patrolDistance);

  sim.diplomacy.markWar(1, 2, sim.elapsedSeconds);
  const point = { x: ship.x, y: ship.y };
  sim.naval.transports.push({ id: 21, ...point, ownerId: 2, targetOwnerId: 1 });
  sim.naval.transports.push({ id: 22, ...point, ownerId: 3, targetOwnerId: 2 });
  sim.naval.tradeRoutes.push({ id: 31, ownerAId: 2, ownerBId: 3, nextDispatchAt: 0 });
  sim.naval.tradeShips.push({ id: 41, ...point, ownerFactionId: 2, direction: 1, routeId: 31 });
  const targets = [];
  for (let i = 0; i < 60 && sim.naval.tradeShips.length; i += 1) {
    sim.naval.tryDefenseShipInterception(sim, ship);
    if (!sim.naval.transports.some(({ id }) => id === 21) && targets.length === 0) {
      assert.equal(sim.naval.tradeShips.length, 1, 'Statek desantowy ma pierwszeństwo.');
      targets.push(21);
    }
  }
  assert.equal(sim.naval.tradeShips.length, 0);
  assert.deepEqual(sim.naval.transports.map(({ id }) => id), [22], 'Neutralny transport jest bezpieczny.');

  const pose = { x: ship.x, y: ship.y };
  player.gold = 0;
  sim.naval.stepDefenseShips(sim, SIM_TICK_DT);
  assert.equal(ship.mode, 'returning');
  assert(Math.hypot(ship.x - pose.x, ship.y - pose.y) < 2);
  for (let i = 0; i < 500 && ship.mode === 'returning'; i += 1) sim.naval.stepDefenseShips(sim, SIM_TICK_DT);
  assert.equal(ship.mode, 'docked');
  assert.equal(ship.x, mooring.x);
  assert.equal(ship.y, mooring.y);
  return sim.getOnlineStateHash();
}
assert.equal(navalScenario(), navalScenario());
console.log('PASS: okręt pływa po akwenie, przechwytuje desant przed handlem, oszczędza neutralnych i wraca do portu.');

{
  const sim = fixture();
  sim.diplomacy.formAlliance(1, 2, sim.elapsedSeconds);
  assert(sim.applyOnlineCommand(order(2, 'diplomacy', 'quick_chat', 1, 'attack', 3)).ok);
  assert.deepEqual(sim.factions.get(2).mapReaction, { kind: 'attack', recipientId: 1, targetId: 3, expiresTick: 100 });
  assert(sim.applyOnlineCommand(order(1, 'diplomacy', 'quick_chat', 0, 'thumbs', null)).ok);
  assert(!sim.applyOnlineCommand(order(1, 'diplomacy', 'quick_chat', 0, 'dowolny tekst', null)).ok);
  assert(!sim.applyOnlineCommand(order(1, 'diplomacy', 'quick_chat', 0, 'wave', null)).ok);
  assert.equal(sim.factions.get(1).mapReaction.recipientId, null);
  const recovery = sim.restoreOnlineRecovery(JSON.parse(JSON.stringify(sim.exportOnlineRecovery())), 2);
  assert.equal(recovery.getOnlineStateHash(), sim.getOnlineStateHash());
  assert.equal(recovery.factions.get(1).mapReaction.kind, 'thumbs');
  assert(sim.applyOnlineCommand(order(1, 'diplomacy', 'break_alliance', 2)).ok);
  const traitorTime = sim.diplomacy.getTraitorRemaining(1, sim.elapsedSeconds);
  assert(traitorTime >= 30 && traitorTime <= 45);
  assert(!sim.diplomacy.isTraitor(1, sim.elapsedSeconds + traitorTime));
  sim.simTickCount += SIM_TICK_RATE * 4;
  assert(sim.applyOnlineCommand(order(1, 'diplomacy', 'quick_chat', 0, 'wave', null)).ok);
  console.log('PASS: komenda prywatna, reakcja publiczna, cooldown i blokada tekstu, przywracanie MP, 30 s Zdrajcy.');
}

{
  const sim = fixture();
  box(sim, 1, 30, 20, 61, 58);
  box(sim, 2, 62, 18, 106, 65);
  box(sim, 2, 40, 30, 42, 33);
  box(sim, 2, 43, 31, 62, 31);
  sim.mapData.grid[30 * width + 40] = TERRAIN.MOUNTAIN;
  sim.claimPixel(31 * width + 43, 1, true);
  assert.equal(sim.sweepTinyEnclaves(), 12);
  for (let y = 30; y <= 33; y += 1) {
    assert(sim.ownerGrid.slice(y * width + 40, y * width + 43).every((id) => id === 1));
  }
  assert.equal(sim.ownerGrid[31 * width + 44], 2);
  console.log('PASS: 12 odciętych pól domyka się po przejęciu przesmyku, również na górskim polu.');
}
