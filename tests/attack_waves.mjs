import assert from 'node:assert/strict';
import { TERRAIN } from '../js/mapsConfig.js';
import { OnlineClient } from '../js/onlineClient.js';
import { GameSimulation, SIM_TICK_DT } from '../js/simulation.js';

const width = 240;
const height = 144;
const boundary = 42;
const targetY = 72;
const largeWave = 1_500_000;
const players = [{ id: 'host', username: 'Host' }, { id: 'guest', username: 'Gość' }];

function fixture({ enemyLand = false, mountain = false, forts = false, online = false } = {}) {
  const grid = new Uint8Array(width * height).fill(TERRAIN.LAND);
  const map = { width, height, grid, capitals: [], config: { id: 'world-small' }, isRandomizedForMatch: true };
  const sim = new GameSimulation();
  const options = { seed: 777, nationCount: 0, botCount: 0, seasonsEnabled: false };
  if (online) {
    sim.startOnlineMatch(map, {
      ...options, onlinePlayers: players, landingPicks: { host: { x: 16, y: 44 }, guest: { x: 190, y: 110 } },
    }, 1);
  } else {
    sim.startMatch(map, { ...options, spawnPoint: { x: 16, y: 44 } });
  }
  sim.spawnShieldRemaining = 0;
  sim.resourceDeposits = [];
  const player = sim.factions.get(1);
  const enemy = sim.createFactionRecord({ id: 90, name: 'Nacja testowa', type: 'nation' });
  sim.factions.set(enemy.id, enemy);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = y * width + x;
      const owner = x < boundary ? player.id : enemyLand ? enemy.id : 0;
      sim.claimPixel(px, online && x >= width - 18 && y >= height - 18 ? 2 : owner, false);
      if (mountain && x >= boundary) grid[px] = TERRAIN.MOUNTAIN;
    }
  }
  if (forts) {
    for (let y = 10; y < height; y += 24) enemy.forts.push({ id: y, x: boundary + 6, y });
  }
  player.soldiers = player.troops = largeWave;
  enemy.soldiers = enemy.troops = 50_000;
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(enemy);
  return { sim, player, enemy };
}

function stepAttack(sim, ticks = 1) {
  for (let i = 0; i < ticks; i += 1) {
    sim.simTickCount += 1;
    sim.elapsedSeconds += SIM_TICK_DT;
    sim.stepAttacks(SIM_TICK_DT);
  }
}

function measure(options, soldiers = largeWave) {
  const { sim, player } = fixture(options);
  const initialTiles = player.tileCount;
  player.soldiers = soldiers;
  const { ok, attack } = sim.launchAttackForFaction(player.id, boundary, targetY, 1);
  assert(ok);
  assert.equal(attack.initialTroops, soldiers);
  stepAttack(sim);
  const firstTick = player.tileCount - initialTiles;
  assert(firstTick > 0);
  stepAttack(sim, 49);
  return { firstTick, captured: player.tileCount - initialTiles, hash: sim.getOnlineStateHash() };
}

const neutral = measure({});
const againstAI = measure({ enemyLand: true });
assert(neutral.firstTick > 100 && neutral.captured > 5_000, JSON.stringify(neutral));
assert(againstAI.firstTick > 100 && againstAI.captured > 5_000, JSON.stringify(againstAI));
assert(againstAI.firstTick > measure({ enemyLand: true }, 50_000).firstTick * 3);
assert.deepEqual(measure({ enemyLand: true }), againstAI);
console.log(`PASS: 1,5 mln przejmuje w 50 tickach ${neutral.captured} pól neutralnych i ${againstAI.captured} pól Nacji z 50 tys. wojska.`);

const plain = againstAI.firstTick;
const mountains = measure({ enemyLand: true, mountain: true }).firstTick;
const fortified = measure({ enemyLand: true, forts: true }).firstTick;
assert(mountains > 0 && mountains < plain * 0.5);
assert(fortified > 0 && fortified < plain * 0.8);
console.log(`PASS: pierwszy tick na równinie ${plain}, w górach ${mountains}, przy Fortach ${fortified} pól.`);

{
  const { sim, player } = fixture();
  for (let y = 0; y < height; y += 1) {
    if (y === targetY) continue;
    for (let x = boundary; x < width; x += 1) sim.mapData.grid[y * width + x] = TERRAIN.WATER;
  }
  const start = player.tileCount;
  assert(sim.launchAttackForFaction(player.id, boundary, targetY, 1).ok);
  stepAttack(sim);
  const narrow = player.tileCount - start;
  assert(narrow > 0 && narrow < neutral.firstTick * 0.6);
  console.log(`PASS: wąskie przejście ogranicza czoło fali do ${narrow} pól w pierwszym ticku.`);
}

{
  const { sim, player } = fixture({ enemyLand: true });
  const result = sim.launchAttackForFaction(player.id, boundary, targetY, 0.9);
  const { attack } = result;
  assert(result.ok && attack.frontier.length);
  stepAttack(sim);
  assert.equal(sim.ownerGrid[targetY * width + boundary], player.id, 'kliknięty punkt został już podbity');
  const before = attack.troopsRemaining;
  const added = player.soldiers;
  const merge = sim.launchAttackForFaction(player.id, boundary, targetY, 1);
  assert(merge.ok && merge.reinforced);
  assert.equal(merge.attack, attack);
  assert.equal(sim.attacks.length, 1);
  assert.equal(attack.troopsRemaining, before + added);
  assert.equal(attack.initialTroops, largeWave);
  assert.equal(player.soldiers, 0);

  const tiles = player.tileCount;
  attack.frontier.items.length = 0;
  stepAttack(sim);
  assert(player.tileCount > tiles, 'front odbudowuje się po opróżnieniu kolejki');
  assert.equal(attack.frontPixels.size, attack.inFrontier.size);
  assert(sim.attacks.includes(attack));

  const refund = Math.floor(attack.troopsRemaining);
  for (let y = 0; y < height; y += 1) {
    for (let x = boundary; x < width; x += 1) {
      const px = y * width + x;
      if (sim.ownerGrid[px] === player.id) sim.claimPixel(px, 0, false);
    }
    const px = y * width + boundary;
    sim.claimPixel(px, 0, false);
    sim.mapData.grid[px] = TERRAIN.WATER;
  }
  stepAttack(sim);
  assert.equal(sim.attacks.length, 0);
  assert.equal(player.soldiers, refund);
  assert.equal(player.activeAttackCount, 0);
  assert(sim.frontGrid.every((value) => value === 0));
  console.log('PASS: ponowny klik scala falę, pusty front odbudowuje się, a po zerwaniu styku reszta wraca bez kary.');
}

{
  const { sim, player } = fixture({ enemyLand: true, online: true });
  const initialTiles = player.tileCount;
  player.soldiers = 1_525_000;
  let soldiersAtCommand;
  const apply = sim.applyOnlineCommand.bind(sim);
  sim.applyOnlineCommand = (command) => {
    soldiersAtCommand = Math.floor(player.soldiers);
    return apply(command);
  };
  const room = new OnlineClient({ player: players[1], hostId: players[0].id });
  room.loaded = true;
  room.localPlayerId = 2;
  room.playerIds = new Map(players.map(({ id }, index) => [id, index + 1]));
  room.manifest = { matchId: 'attack-wave-test' };
  let intents;
  room.request = async (kind, body) => {
    assert.equal(kind, 'intents');
    intents = body.intents;
    return { accepted: intents.map(({ id }) => id) };
  };
  assert(room.queue('attack', { action: 'launch', args: [boundary, targetY, 1] }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(intents[0].payload.args[2], 1, '100% przechodzi w paczce bez zaokrąglenia');
  room.receiveTurn({
    from: 0, tick: 3, turn: 1,
    intents: intents.map((intent) => ({ ...intent, tick: 3, playerId: 1 })),
  });
  assert(room.advance(sim));
  assert.equal(room.turnNumber, 1);
  assert(soldiersAtCommand >= largeWave);
  assert.equal(sim.attacks[0].initialTroops, soldiersAtCommand);
  assert(player.tileCount > initialTiles);
  console.log(`PASS: suwak 100% Online wysyła wszystkie ${soldiersAtCommand} jednostek i zajmuje teren w tej samej zatwierdzonej turze.`);
}
