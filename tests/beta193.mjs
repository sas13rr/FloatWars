import assert from 'node:assert/strict';
import { TERRAIN } from '../js/mapsConfig.js';
import { createMulberry32, GameSimulation, SIM_TICK_DT, ONLINE_SIMULATION_VERSION } from '../js/simulation.js';
import { OnlineClient, ONLINE_RULES_VERSION } from '../js/onlineClient.js';
import { APP_VERSION } from '../js/soundManager.js';

const width = 240;
const height = 144;
const players = [
  { id: 'host-z', username: 'Host' }, { id: 'guest-a', username: 'Gość' },
];
const manifest = {
  matchId: 'fixture', hostClientId: players[0].id, seed: 777, mapId: 'world-small', players, appVersion: APP_VERSION,
  turnProtocol: 1, rulesVersion: ONLINE_RULES_VERSION, simulationVersion: ONLINE_SIMULATION_VERSION,
};

function fixture(online = true) {
  const map = { width, height, grid: new Uint8Array(width * height).fill(TERRAIN.LAND), capitals: [],
    config: { id: 'world-small' }, isRandomizedForMatch: true };
  const sim = new GameSimulation();
  const options = { seed: manifest.seed, nationCount: 0, botCount: 0, seasonsEnabled: false };
  if (online) {
    sim.startOnlineMatch(map, {
      ...options, onlinePlayers: players, landingPicks: { 'host-z': { x: 30, y: 60 }, 'guest-a': { x: 175, y: 70 } },
    }, 1);
  } else {
    sim.startMatch(map, { ...options, spawnPoint: { x: 30, y: 60 } });
  }
  sim.resourceDeposits = [];
  sim.spawnShieldRemaining = 0;
  return sim;
}

function claimBox(sim, id, x0, y0, x1, y1) {
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) sim.claimPixel(y * width + x, id, false);
  }
}

{
  const sim = fixture(false);
  const human = sim.factions.get(1);
  const bot = sim.createFactionRecord({ id: 90, name: 'Bot', type: 'bot', soldierRatio: human.soldierRatio });
  const nation = sim.createFactionRecord({ id: 91, name: 'Nacja', type: 'nation', soldierRatio: human.soldierRatio });
  sim.factions.set(90, bot);
  sim.factions.set(91, nation);
  sim.ownerGrid.forEach((_value, idx) => sim.claimPixel(idx, 0, false));
  claimBox(sim, 1, 0, 0, 40, 40);
  claimBox(sim, 90, 50, 0, 90, 40);
  claimBox(sim, 91, 100, 0, 140, 40);
  assert(human.isHuman && !bot.isHuman && !nation.isHuman);
  for (const faction of [human, bot, nation]) {
    faction.soldiers = 700;
    faction.workers = 200;
  }
  for (let i = 0; i < 100; i += 1) {
    for (const faction of [human, bot, nation]) sim.stepFactionEconomy(faction, SIM_TICK_DT, 0);
  }
  const growth = (faction) => faction.soldiers - 700;
  assert(Math.abs(growth(human) - growth(bot) * 1.18) < 1e-8);
  assert(Math.abs(growth(human) - growth(nation) * 1.18) < 1e-8);
  assert(Math.abs(human.soldierGrowthPerSec - bot.soldierGrowthPerSec * 1.18) < 1e-8);
  assert(Math.abs(human.soldierGrowthPerSec - nation.soldierGrowthPerSec * 1.18) < 1e-8);
  console.log('PASS: po 100 tickach dokładnie +18% żołnierzy względem Bota i Nacji w Standardzie, również na wskaźniku HUD.');
}

{
  const sim = fixture();
  const human = sim.factions.get(1);
  const target = sim.factions.get(2);
  claimBox(sim, 1, 0, 0, 90, 120);
  claimBox(sim, 2, 100, 0, 230, 144);
  human.techs.add('missile_silos');
  human.silos.push({ id: 100, x: 30, y: 60, readyAt: 0 });
  human.gold = 1_000_000;
  target.samSites.push({ id: 101, x: 181, y: 81, readyAt: 0 });
  target.cities.push({ id: 102, x: 177, y: 75 });
  target.soldiers = 50_000;
  const launch = sim.applyOnlineCommand({ playerId: 1, type: 'missile',
    payload: { action: 'launch', args: [100, 'mirv', 181, 81] } });
  assert(launch.ok);
  assert.equal(sim.missiles.length, 1);
  assert.equal(launch.missile.phase, 'carrier');
  assert(launch.missile.targets.length >= 6);
  const midFlight = sim.restoreOnlineRecovery(JSON.parse(JSON.stringify(sim.exportOnlineRecovery())), 2);
  assert.deepEqual(midFlight.missiles[0].targets, launch.missile.targets);
  assert.equal(human.gold, 50_000);

  const step = (model) => {
    model.simTickCount += 1;
    model.elapsedSeconds += SIM_TICK_DT;
    model.stepMissiles();
  };
  while (sim.simTickCount < launch.missile.splitTick) step(sim);
  const warheads = sim.missiles.length;
  assert(warheads >= 6 && warheads <= 10);
  assert(sim.missiles.every(({ phase }) => phase === 'warhead'));
  assert.equal(new Set(sim.missiles.map(({ x, y }) => x + ':' + y)).size, warheads);
  assert(sim.missiles.some(({ x, y }) => (x === 177 && y === 75) || (x === 181 && y === 81)));
  assert.equal(sim.missileFlashes[0].kind, 'mirv-split');
  assert.equal(sim.falloutZones.length, 0);

  const restored = sim.restoreOnlineRecovery(JSON.parse(JSON.stringify(sim.exportOnlineRecovery())), 2);
  assert.equal(sim.getOnlineStateHash(), restored.getOnlineStateHash());
  const sam = target.samSites[0];
  step(sim);
  const shots = sim.missiles.flatMap(({ intercepts }) => intercepts);
  assert.equal(shots.length, 1);
  assert(shots[0].hit && sam.readyAt === sim.elapsedSeconds + 9);
  while (sim.missiles.length) step(sim);
  assert.equal(sim.falloutZones.length, warheads - 1);
  assert(target.soldiers < 50_000);
  while (restored.missiles.length) step(restored);
  assert.equal(restored.falloutZones.length, warheads - 1);
  assert.equal(restored.getOnlineStateHash(), sim.getOnlineStateHash());
  console.log(`PASS: MIRV rozdziela się na ${warheads} głowic, jeden SAM przechwytuje jedną, pozostałe zostawiają skażenie.`);
}

{
  const host = new OnlineClient({ player: players[0], hostId: players[0].id });
  let guestModel = fixture();
  const hostModel = fixture();
  const messages = [];
  const connectionStates = [];
  let serverTick = 0;
  const requests = [];
  const guest = new OnlineClient({
    player: players[1], hostId: players[0].id,
    onProblem: (message) => messages.push(message),
    onConnection: (message, retry) => connectionStates.push({ message, retry }),
    onRestoreSnapshot: (snapshot, meta, playerId) => {
      const restored = guestModel.restoreOnlineRecovery(snapshot, playerId);
      assert.equal(restored.getOnlineStateHash(meta.turn), meta.stateHash);
      guestModel = restored;
    },
  });
  const turns = Array.from({ length: 4 }, (_, n) => ({
    from: n * 3, tick: n * 3 + 3, turn: n + 1, intents: [],
  }));
  for (const room of [host, guest]) {
    room.loaded = room.ready = true;
    room.manifest = manifest;
    room.initialHash = hostModel.getOnlineStateHash();
    room.playerIds = new Map(players.map(({ id }, index) => [id, index + 1]));
    room.clientIds = players.map(({ id }) => id);
    room.localPlayerId = room.isHost ? 1 : 2;
  }
  host.nextRelease = Infinity;
  const paddingRng = createMulberry32(78491);
  const padding = Array.from({ length: 72000 }, () => Math.floor(paddingRng() * 36).toString(36)).join('');
  host.onSnapshot = () => ({
    snapshot: { ...hostModel.exportOnlineRecovery(), padding },
    stateHash: hostModel.getOnlineStateHash(host.turnNumber),
  });
  let persisted;
  const parts = [];
  host.request = async (kind, body) => {
    assert(Buffer.byteLength(JSON.stringify({ p_code: 'ABCDEFGH', p_kind: kind, p_body: body })) <= 24 * 1024);
    if (kind === 'begin') persisted = { ...body.meta, transferId: body.transferId, totalChunks: body.totalChunks };
    else {
      assert.equal(kind, 'store_part');
      assert.equal(body.transferId, persisted.transferId);
      parts[body.chunkIdx] = { transferId: body.transferId, chunkIdx: body.chunkIdx, totalChunks: body.totalChunks, data: body.data };
      if (parts.filter(Boolean).length === persisted.totalChunks) {
        guest.handleBroadcast({ senderId: host.player.id, kind: 'sync_snapshot', body: persisted });
      }
    }
    return { accepted: true };
  };
  guest.request = async (kind, body) => {
    if (kind === 'meta') return parts.length === persisted?.totalChunks ? persisted : null;
    if (kind === 'read_part') return parts[body.chunkIdx];
    if (kind === 'request_resync') {
      requests.push(body.mode);
      if (body.mode === 'snapshot') {
        host.handleBroadcast({ senderId: guest.player.id, kind, body });
        return {};
      }
    }
    const ready = { [host.player.id]: host.initialHash, [guest.player.id]: host.initialHash };
    return { status: 'running', manifest, tick: serverTick, ready, frames: turns.filter(({ from }) => from >= body.tick) };
  };

  serverTick = 12;
  for (const turn of turns) host.receiveTurn(turn);
  guest.firstTurnDeadline = performance.now() - 1;
  guest.firstTurnStartedAt = performance.now() - 8100;
  assert.equal(guestModel.getOnlineStateHash(), hostModel.getOnlineStateHash());
  const faction = guestModel.factions.get(2);
  faction.soldiers = Math.floor(faction.soldiers) + 0.000000001;
  faction.gold = Math.floor(faction.gold) + 0.000000001;
  assert.equal(guestModel.getOnlineStateHash(), hostModel.getOnlineStateHash());
  faction.soldiers = hostModel.factions.get(2).soldiers;
  faction.gold = hostModel.factions.get(2).gold;
  host.advance(hostModel);
  guest.receiveTurn(turns[3]);
  guest.advance(guestModel);
  await new Promise((resolve) => setImmediate(resolve));
  guest.advance(guestModel);
  assert.equal(guest.tick, 12);
  assert.equal(hostModel.getOnlineStateHash(), guestModel.getOnlineStateHash());
  assert.deepEqual(requests, ['turns']);
  assert(connectionStates.some(({ message, retry }) => retry && message.includes('brak tur')));
  assert.deepEqual(messages, ['Zsynchronizowano z Hostem']);

  serverTick = 102;
  for (let from = 12, turn = 5; from < 102; from += 3, turn += 1) {
    const nextTurn = { from, tick: from + 3, turn, intents: [] };
    turns.push(nextTurn);
    host.receiveTurn(nextTurn);
    guest.receiveTurn(nextTurn);
  }
  guestModel.factions.get(2).gold += 5000;
  while (host.tick < 102) host.advance(hostModel);
  while (guest.tick < 102) guest.advance(guestModel);
  host.beginRecovery = () => assert.fail('Host pozostaje źródłem prawdy.');
  guest.nextRecoveryRequest = 0;
  guest.compareHash(2, 100, '1');
  guest.compareHash(1, 100, '2');
  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (guest.recovery) return;
      clearInterval(timer);
      clearTimeout(deadline);
      resolve();
    }, 15);
    const deadline = setTimeout(() => {
      clearInterval(timer);
      assert.fail('Synchronizacja nie zakończyła się.');
    }, 2500);
  });
  assert.deepEqual(requests, ['turns', 'snapshot']);
  assert(parts.length > 1);
  assert.equal(hostModel.getOnlineStateHash(), guestModel.getOnlineStateHash());
  assert.equal(guest.tick, 102);
  assert.equal(guest.turnNumber, host.turnNumber);
  serverTick = 105;
  const next = { from: 102, tick: 105, turn: 35, intents: [] };
  host.receiveTurn(next);
  guest.receiveTurn(next);
  host.advance(hostModel);
  guest.advance(guestModel);
  assert.equal(guest.tick, 105);
  assert.equal(hostModel.getOnlineStateHash(), guestModel.getOnlineStateHash());
  assert(!guest.closed);
  assert.equal(messages.length, 2);
  console.log('PASS: luka uzupełniona turami, wymuszony desync nadpisał stan klienta i gra działa dalej.');
}

{
  const room = new OnlineClient({ player: players[1], hostId: players[0].id });
  room.playerIds = new Map(players.map(({ id }, index) => [id, index + 1]));
  room.clientIds = players.map(({ id }) => id);
  const items = [1, 2, 1, 2].map((playerId, i) => ({
    id: String(i), playerId, tick: 3, type: 'attack', payload: { action: 'launch', args: [20, 20, 1] },
  }));
  room.receiveTurn({ from: 0, tick: 3, turn: 1, intents: items });
  assert.deepEqual(room.frames.get(0).commands.map(({ id }) => id), ['1', '3', '0', '2']);
}

{
  let shown = 0;
  const stale = new OnlineClient({ player: players[1], hostId: players[0].id, onVersionMismatch: () => { shown += 1; } });
  await stale.loadMatch({ ...manifest, appVersion: 'Beta 1.9.2' });
  assert.equal(shown, 1);
  assert(stale.closed && !stale.loaded);
  console.log('PASS: wcześniejsza wersja kieruje do ekranu odświeżenia.');
}
