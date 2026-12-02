import assert from 'node:assert/strict';
import { TERRAIN } from '../js/mapsConfig.js';
import { GameSimulation, setLocalPlayerId } from '../js/simulation.js';

const width = 100;
const height = 100;
const players = [{ id: 'host', nick: 'Host' }, { id: 'guest', nick: 'Gość' }];

function createMatch(localId) {
  const sim = new GameSimulation();
  const map = {
    width, height, grid: new Uint8Array(width * height).fill(TERRAIN.LAND),
    config: { id: 'europe-west' }, capitals: [], isRandomizedForMatch: true,
  };
  sim.startOnlineMatch(map, {
    onlinePlayers: players, playerNick: players[0].nick, seed: 777,
    landingPicks: { host: { x: 16, y: 16 }, guest: { x: 78, y: 78 } },
    nationCount: 0, botCount: 0,
  }, localId);
  sim.spawnShieldRemaining = 0;
  const ai = sim.createFactionRecord({ id: 8, type: 'bot', name: 'Bot', gold: 500 });
  sim.factions.set(ai.id, ai);
  for (let y = 55; y < 70; y += 1) {
    for (let x = 20; x < 42; x += 1) sim.claimPixel(y * width + x, ai.id, false);
  }
  sim.recomputeFactionStats(ai);
  return sim;
}

const sims = [createMatch(1), createMatch(2)];
const diplomacy = (playerId, action, ...args) => ({ playerId, type: 'diplomacy', payload: { action, args } });

for (const sim of sims) {
  assert(sim.applyOnlineCommand(diplomacy(1, 'propose_alliance', 2)).ok);
  const [offer] = sim.diplomacy.pendingOffers;
  assert.equal(offer.toId, 2);
  assert(!sim.applyOnlineCommand(diplomacy(1, 'propose_alliance', 2)).ok);
  assert(!sim.applyOnlineCommand(diplomacy(1, 'respond_alliance', offer.id, true)).ok);
  assert(sim.applyOnlineCommand(diplomacy(2, 'respond_alliance', offer.id, true)).ok);
  assert.equal(sim.diplomacy.getAllianceRemaining(1, 2, sim.elapsedSeconds), 300);
  const attack = sim.applyOnlineCommand({ playerId: 2, type: 'attack', payload: { action: 'launch', args: [16, 16, 0.5] } });
  assert.equal(attack.ok, false);
  assert.match(attack.message, /sojusz/i);

  const host = sim.factions.get(1);
  const guest = sim.factions.get(2);
  const gold = guest.gold;
  const gift = sim.applyOnlineCommand(diplomacy(1, 'send_gold', 2, 0.2));
  assert.equal(guest.gold, gold + gift.amount);
  const troops = guest.soldiers;
  const transfer = sim.applyOnlineCommand(diplomacy(1, 'send_troops', 2, 0.1));
  assert(transfer.amount >= 25);
  assert.equal(guest.soldiers, troops + transfer.amount);

  assert(sim.applyOnlineCommand(diplomacy(2, 'quick_chat', 1, 'thanks', null)).ok);
  assert.equal(sim.events[0].text, 'Gość: Dzięki!');
  assert.deepEqual(sim.events[0].recipients, [2, 1]);
  assert(!sim.applyOnlineCommand(diplomacy(2, 'quick_chat', 1, 'thanks', null)).ok);
  assert(sim.applyOnlineCommand(diplomacy(1, 'quick_chat', 2, 'help', null)).ok);

  assert(sim.applyOnlineCommand(diplomacy(1, 'toggle_embargo', 2)).ok);
  assert(sim.diplomacy.isTradeBlocked(1, 2));
  assert(sim.applyOnlineCommand(diplomacy(1, 'toggle_embargo', 2)).ok);
  assert(!sim.diplomacy.isTradeBlocked(1, 2));
  assert(sim.applyOnlineCommand(diplomacy(2, 'break_alliance', 1)).ok);
  assert(!sim.diplomacy.isAllied(1, 2, sim.elapsedSeconds));
  assert(sim.diplomacy.isTraitor(2, sim.elapsedSeconds));

  for (let idx = 0; idx < sim.ownerGrid.length; idx += 1) {
    if (sim.ownerGrid[idx] === guest.id) sim.claimPixel(idx, 0, true);
    if (host.tileCount < 900 && sim.ownerGrid[idx] === 0) sim.claimPixel(idx, host.id, true);
  }
  sim.onFactionEliminated(host, guest, 78, 78);
  assert.equal(sim.getFactionControlPercent(host), 9);
}
assert.equal(sims[0].getOnlineStateHash(), sims[1].getOnlineStateHash());

sims[0].stepOnline([], null, 1);
sims[1].stepOnline([], null, 2);
assert.equal(sims[0].matchResult, 'none');
assert.equal(sims[1].matchResult, 'defeat');
for (const [index, sim] of sims.entries()) {
  assert(!sim.applyOnlineCommand(diplomacy(2, 'send_gold', 1, 0.2)).ok);
  const attack = { playerId: 1, type: 'attack', payload: { action: 'launch', args: [48, 30, 0.2] } };
  const expectedTick = sim.simTickCount + 25;
  assert.equal(sim.applyOnlineCommand(attack).ok, true);
  sim.stepOnline([], null, index + 1);
  for (let i = 1; i < 25; i += 1) sim.stepOnline([], null, index + 1);
  assert.equal(sim.simTickCount, expectedTick);
  assert.equal(sim.onlineFinished, false);
}
assert.equal(sims[0].getOnlineStateHash(), sims[1].getOnlineStateHash());

const [hostSim, guestSim] = sims;
for (let idx = 0; idx < hostSim.ownerGrid.length && hostSim.factions.get(1).tileCount < 8499; idx += 1) {
  if (hostSim.ownerGrid[idx] === 0) hostSim.claimPixel(idx, 1, false);
}
hostSim.checkMatchResult();
assert.equal(hostSim.onlineFinished, false);
hostSim.claimPixel(hostSim.ownerGrid.indexOf(0), 1, false);
hostSim.checkMatchResult();
assert.equal(hostSim.onlineWinner, 1);
assert.equal(hostSim.onlineFinished, true);

for (let idx = 0; idx < guestSim.ownerGrid.length; idx += 1) {
  if (guestSim.ownerGrid[idx] > 1) guestSim.claimPixel(idx, 0, false);
}
assert(guestSim.getFactionControlPercent(guestSim.factions.get(1)) < 85);
guestSim.checkMatchResult();
assert.equal(guestSim.onlineWinner, 1);
assert.equal(guestSim.onlineFinished, true);
setLocalPlayerId();

console.log('PASS: siedem komend dyplomacji, lokalna porażka przy 9%, identyczne hashe oraz oba progi zwycięstwa.');
