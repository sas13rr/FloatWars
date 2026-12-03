import assert from 'node:assert/strict';
import { TERRAIN } from '../js/mapsConfig.js';
import { createMulberry32, GameSimulation, runDeterminismTest, setLocalPlayerId } from '../js/simulation.js';
import { resolveOnlineLandings, validateOnlineLanding } from '../js/onlineLanding.js';

const width = 110;
const height = 65;
const grid = new Uint8Array(width * height);
for (let y = 6; y < 59; y += 1) {
  grid.fill(TERRAIN.LAND, y * width + 4, y * width + 76);
}
for (let y = 20; y < 28; y += 1) {
  grid.fill(TERRAIN.LAND, y * width + 94, y * width + 100);
}
const map = {
  width, height, grid, isRandomizedForMatch: true,
  config: { id: 'world-small', spawnBlockedRadius: 13 },
  capitals: [{ id: 'fixture', name: 'Stolica', x: 49, y: 29, isBotCapital: true, spawnBlockedRadius: 13 }],
};
const players = [
  { id: 'host', nick: 'Host' }, { id: 'guest', nick: 'Gość482' }, { id: 'third', nick: 'Gość483' },
];
const picks = { host: { x: 15, y: 19 }, third: { x: 16, y: 19 } };

assert.match(validateOnlineLanding(map, { x: 49, y: 29 }), /stolicy/);
assert.match(validateOnlineLanding(map, { x: 80, y: 22 }), /ląd/);
assert.match(validateOnlineLanding(map, { x: 18, y: 19 }, [picks.host]), /gracza/);
for (let seed = 0; seed < 80; seed += 1) {
  const resolved = resolveOnlineLandings(map, players, picks, createMulberry32(seed));
  assert.deepEqual(resolved, resolveOnlineLandings(map, players, picks, createMulberry32(seed)));
  assert.deepEqual(resolved[0], picks.host);
  assert(resolved.slice(1).every((point) => point.x < 76), 'Auto-spawn must avoid the isolated island.');
  resolved.forEach((point, index) => assert.equal(validateOnlineLanding(map, point, resolved.slice(0, index)), ''));
}

const hashes = [1, 2].map((localPlayerId) => {
  const sim = new GameSimulation();
  sim.startOnlineMatch(map, {
    onlinePlayers: players, landingPicks: picks, playerNick: players[0].nick,
    botCount: 0, nationCount: 0, seed: 777,
  }, localPlayerId);
  assert.equal(sim.ownerGrid[picks.host.y * width + picks.host.x], 1);
  assert([...sim.factions.values()].filter((faction) => faction.isHuman).every((faction) => faction.soldiers === 2500));
  for (let tick = 0; tick < 30; tick += 1) sim.stepOnline([]);
  return sim.getOnlineStateHash();
});
setLocalPlayerId();
assert.equal(hashes[0], hashes[1]);
assert(runDeterminismTest(777));
console.log('PASS: przydział na głównym lądzie, odstępy, strefy stolic i zgodny start Host + Gość.');
