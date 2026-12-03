import { isFactionTradeBlocked } from './diplomacy.js';
import { gridDistance } from './naval.js';
import { TERRAIN } from './mapsConfig.js';
import { getTechModifiers } from './techTree.js';

/**
 * Lokalna sieć kolejowa i kursowanie pociągów FloatWars:
 * - Ściśle lokalny zasięg (~11% krótszego boku mapy, 60–140 px) — brak pajęczyny torów przez pół kontynentu.
 * - Maksymalnie 3 krótkie tory na jedną Fabrykę oraz maks. 1 pociąg na tor.
 * - Kolejkowane wyznaczanie tras A* (maks. 2 krótkie trasy na tick symulacji) bez zacinania klatek.
 * - Wersjonowanie `tracksVersion` pozwala rendererowi buforować tory na statycznej warstwie offscreen canvas.
 */

export const RAIL_GRID_STEP = 4;
export const MAX_TRACKS_PER_FACTORY = 3;
export const MAX_ASTAR_PER_TICK = 2;
export const MIN_RAIL_DIST = 18;
// Stan pociągu zapisuje prędkość bazową. Mnożnik obowiązuje przy ruchu.
const RAIL_PACE_MULT = 0.85;
const GRAIN_TRAIN_GOLD = 14;
const COAL_TRAIN_GOLD_MULT = 1.35;
const RESOURCE_FACTORY_BOOST = { coal: 0.20, oil: 0.35 };
export const RESOURCE_FACTORY_LIMIT = Object.freeze({ coal: 1, oil: 2 });
const isResourceCargo = (cargo) => Object.hasOwn(RESOURCE_FACTORY_LIMIT, cargo);
const PORT_RAIL_TRANSFER_BONUS = 0.25;
const RAIL_CARGOS = new Set(['industry', 'grain', 'coal', 'oil', 'port']);
const BLOCKED_TRADE_RECHECK_SEC = 4;

/**
 * Lekki Min-Heap do szybkiego A* bez sortowania tablicy w pętli.
 */
class PathHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(node) {
    const arr = this.items;
    arr.push(node);
    let i = arr.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (arr[parent].f <= arr[i].f) break;
      const tmp = arr[parent];
      arr[parent] = arr[i];
      arr[i] = tmp;
      i = parent;
    }
  }

  pop() {
    const arr = this.items;
    if (arr.length === 0) return null;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0 && last) {
      arr[0] = last;
      let i = 0;
      const len = arr.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < len && arr[l].f < arr[smallest].f) smallest = l;
        if (r < len && arr[r].f < arr[smallest].f) smallest = r;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

const DIRS_8 = [
  [1, 0, 1.0],
  [-1, 0, 1.0],
  [0, 1, 1.0],
  [0, -1, 1.0],
  [1, 1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [-1, -1, 1.414],
];

/**
 * Sprawdza, czy komórka zgrubnej siatki kolejowej (cx, cy) leży bezpiecznie na lądzie.
 */
function isCoarseCellLand(grid, mapW, mapH, cx, cy, step = RAIL_GRID_STEP) {
  const wx = Math.min(mapW - 1, Math.max(0, cx * step + (step >> 1)));
  const wy = Math.min(mapH - 1, Math.max(0, cy * step + (step >> 1)));
  return grid[wy * mapW + wx] !== TERRAIN.WATER;
}

/**
 * Sprawdza, czy odcinek prosty między dwoma punktami nie przecina wody.
 */
function segmentStaysOnLand(grid, mapW, mapH, x0, y0, x1, y1) {
  const dist = gridDistance(x1 - x0, y1 - y0);
  const steps = Math.max(2, Math.ceil(dist / 2));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const wx = Math.round(x0 + (x1 - x0) * t);
    const wy = Math.round(y0 + (y1 - y0) * t);
    if (wx < 0 || wx >= mapW || wy < 0 || wy >= mapH) return false;
    if (grid[wy * mapW + wx] === TERRAIN.WATER) return false;
  }
  return true;
}

/**
 * Lekki A* po lądzie na zgrubnej siatce 4×4 px. Zwraca tablicę punktów `[{x, y}, ...]` lub `null`
 * jeśli między punktami znajduje się morze lub cel leży poza zasięgiem.
 */
export function findLandRailPath(grid, mapW, mapH, startX, startY, endX, endY, maxNodeVisits = 950) {
  if (!grid || mapW <= 0 || mapH <= 0) return null;

  const step = RAIL_GRID_STEP;
  const gw = Math.ceil(mapW / step);
  const gh = Math.ceil(mapH / step);

  const sx = Math.max(0, Math.min(gw - 1, Math.floor(startX / step)));
  const sy = Math.max(0, Math.min(gh - 1, Math.floor(startY / step)));
  const ex = Math.max(0, Math.min(gw - 1, Math.floor(endX / step)));
  const ey = Math.max(0, Math.min(gh - 1, Math.floor(endY / step)));

  if (sx === ex && sy === ey) {
    return [
      { x: Math.round(startX), y: Math.round(startY) },
      { x: Math.round(endX), y: Math.round(endY) },
    ];
  }

  const margin = 16;
  const minX = Math.max(0, Math.min(sx, ex) - margin);
  const maxX = Math.min(gw - 1, Math.max(sx, ex) + margin);
  const minY = Math.max(0, Math.min(sy, ey) - margin);
  const maxY = Math.min(gh - 1, Math.max(sy, ey) + margin);

  const startKey = sy * gw + sx;
  const endKey = ey * gw + ex;

  const heap = new PathHeap();
  const gScore = new Map();
  const cameFrom = new Map();
  const closed = new Set();

  gScore.set(startKey, 0);
  heap.push({
    key: startKey,
    x: sx,
    y: sy,
    g: 0,
    f: gridDistance(ex - sx, ey - sy),
  });

  let visits = 0;
  let found = false;

  while (heap.size > 0 && visits < maxNodeVisits) {
    const curr = heap.pop();
    if (!curr) break;
    if (curr.key === endKey) {
      found = true;
      break;
    }
    if (closed.has(curr.key)) continue;
    closed.add(curr.key);
    visits += 1;

    for (let d = 0; d < 8; d += 1) {
      const [dx, dy, moveCost] = DIRS_8[d];
      const nx = curr.x + dx;
      const ny = curr.y + dy;
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
      const nKey = ny * gw + nx;
      if (closed.has(nKey)) continue;

      if (nKey !== endKey && !isCoarseCellLand(grid, mapW, mapH, nx, ny, step)) {
        continue;
      }

      if (dx !== 0 && dy !== 0) {
        if (
          !isCoarseCellLand(grid, mapW, mapH, curr.x + dx, curr.y, step) &&
          !isCoarseCellLand(grid, mapW, mapH, curr.x, curr.y + dy, step)
        ) {
          continue;
        }
      }

      const wx = Math.min(mapW - 1, nx * step + (step >> 1));
      const wy = Math.min(mapH - 1, ny * step + (step >> 1));
      const terrainPenalty = grid[wy * mapW + wx] === TERRAIN.HIGHLAND ? 1.4 : 1.0;
      const tentativeG = curr.g + moveCost * terrainPenalty;

      const prevG = gScore.get(nKey);
      if (prevG === undefined || tentativeG < prevG) {
        gScore.set(nKey, tentativeG);
        cameFrom.set(nKey, curr.key);
        const h = gridDistance(ex - nx, ey - ny);
        heap.push({ key: nKey, x: nx, y: ny, g: tentativeG, f: tentativeG + h * 1.14 });
      }
    }
  }

  if (!found) return null;

  const rawPoints = [];
  let curKey = endKey;
  while (curKey !== undefined && curKey !== startKey) {
    const cx = curKey % gw;
    const cy = (curKey - cx) / gw;
    rawPoints.push({
      x: Math.min(mapW - 1, cx * step + (step >> 1)),
      y: Math.min(mapH - 1, cy * step + (step >> 1)),
    });
    curKey = cameFrom.get(curKey);
  }
  rawPoints.push({ x: Math.round(startX), y: Math.round(startY) });
  rawPoints.reverse();
  rawPoints[0] = { x: Math.round(startX), y: Math.round(startY) };
  rawPoints[rawPoints.length - 1] = { x: Math.round(endX), y: Math.round(endY) };

  const smoothed = [rawPoints[0]];
  let anchor = 0;
  while (anchor < rawPoints.length - 1) {
    let farthest = anchor + 1;
    const maxLook = Math.min(rawPoints.length - 1, anchor + 10);
    for (let test = maxLook; test > anchor + 1; test -= 1) {
      if (
        segmentStaysOnLand(
          grid,
          mapW,
          mapH,
          rawPoints[anchor].x,
          rawPoints[anchor].y,
          rawPoints[test].x,
          rawPoints[test].y
        )
      ) {
        farthest = test;
        break;
      }
    }
    smoothed.push(rawPoints[farthest]);
    anchor = farthest;
  }

  return smoothed;
}

/**
 * Oblicza wyważoną, anty-inflacyjną nagrodę Złota za pojedynczy kurs pociągu do stacji:
 * - Stolica > Miasto
 * - Trasa międzynarodowa > Krajowa (najwyższa z Sojusznikiem)
 * - Delikatna synergia z liczbą Pracowników i badaniami Gospodarki (brak milionów złota w 3. minucie).
 */
export function computeTrainDeliveryGold({
  isCapital = false,
  isGrandCity = false,
  isInternational = false,
  isAllied = false,
  workers = 400,
  workerGoldMult = 1.0,
  tradeBonusMult = 1.0,
  hasOwnCapital = false,
}) {
  const base = isCapital ? 30 : isGrandCity ? 25 : 19;
  const tradeMult = isInternational ? (isAllied ? 1.48 : 1.24) : 1.0;
  const workerFactor = 0.76 + Math.min(1.5, (Math.max(0, workers) / 2100) * 0.68);
  const capitalMult = hasOwnCapital ? 1.12 : 1.0;
  return Math.max(
    14,
    Math.round(base * tradeMult * workerFactor * workerGoldMult * tradeBonusMult * capitalMult)
  );
}

const railwayTrackLookups = new WeakMap();

export class RailwayManager {
  constructor() {
    this.tracks = [];
    this.trains = [];
    this.logisticsTracks = new Map();
    this.coalOwners = new Map();
    this.trackKeys = new Set();
    this.pathQueue = [];
    this.queuedKeys = new Set();
    this.tracksVersion = 0;
    this.nextTrackId = 1;
    this.nextTrainId = 1;
  }

  reset() {
    this.tracks = [];
    this.trains = [];
    this.logisticsTracks.clear();
    this.coalOwners.clear();
    this.trackKeys.clear();
    this.pathQueue = [];
    this.queuedKeys.clear();
    this.tracksVersion += 1;
    this.nextTrackId = 1;
    this.nextTrainId = 1;
  }

  /**
   * Ściśle lokalny zasięg połączeń kolejowych (~12% krótszego boku mapy, 48–112 px).
   */
  getMaxRailRange(mapWidth, mapHeight) {
    const shortDim = Math.min(mapWidth || 720, mapHeight || mapWidth || 370);
    return Math.max(44, Math.min(100, Math.round(shortDim * 0.12)));
  }

  collectAllStations(sim) {
    const stations = [];
    for (const faction of sim.factions.values()) {
      if (faction.tileCount <= 0) continue;
      if (faction.capital) {
        stations.push({
          key: `cap:${faction.capital.x}:${faction.capital.y}`,
          type: 'capital',
          x: faction.capital.x,
          y: faction.capital.y,
          ownerId: faction.id,
        });
      }
      const grandCities = faction.grandCities || [];
      for (let i = 0; i < grandCities.length; i += 1) {
        const gc = grandCities[i];
        if (sim.getIntegrationSeconds?.(gc)) continue;
        stations.push({
          key: `gcity:${Math.round(gc.x)}:${Math.round(gc.y)}`,
          type: 'grand_city',
          x: Math.round(gc.x),
          y: Math.round(gc.y),
          ownerId: faction.id,
        });
      }
      for (let i = 0; i < faction.cities.length; i += 1) {
        const c = faction.cities[i];
        stations.push({
          key: `city:${c.x}:${c.y}`,
          type: c.isGrandCity ? 'grand_city' : 'city',
          x: c.x,
          y: c.y,
          ownerId: faction.id,
        });
      }
      for (const port of faction.ports ?? []) {
        if (sim.ownerGrid?.[port.y * sim.width + port.x] !== faction.id) continue;
        stations.push({ key: `port:${port.id}`, type: 'port', x: port.x, y: port.y, ownerId: faction.id });
      }
    }
    for (const deposit of sim.resourceDeposits ?? []) {
      if (!isResourceCargo(deposit.type)) continue;
      const { x, y } = deposit;
      const ownerId = this.getCoalOwnerId(sim, x, y);
      if (ownerId) stations.push({ key: `${deposit.type}:${x}:${y}`, type: deposit.type, x, y, ownerId });
    }
    return stations;
  }

  getCoalOwnerId(sim, x, y) {
    if (sim.getIntegrationSeconds?.(sim.getResourceDepositAt?.(x, y))) return 0;
    const owner = sim.factions.get(sim.ownerGrid?.[y * sim.width + x]);
    return owner && owner.tileCount > 0 && owner.type !== 'resource_guard' ? owner.id : 0;
  }

  countFactoryTracks(factoryId, cargo = null) {
    let count = 0;
    for (let i = 0; i < this.tracks.length; i += 1) {
      const track = this.tracks[i];
      if (track.factoryId === factoryId && (cargo === null || (track.cargo ?? 'industry') === cargo)) count += 1;
    }
    return count;
  }

  /**
   * Kolejkuje lokalne połączenia z miastami oraz osobny tor węglowy dla Fabryki.
   * Same trasy są liczone partiami (maks. 2/tick) w `processPathQueue`.
   */
  connectFactory(sim, faction, factory) {
    if (!sim.mapData || !factory) return 0;
    const cargo = factory.type === 'farm' ? 'grain' : 'industry';
    const stations = this.collectAllStations(sim);
    const maxRange = this.getMaxRailRange(sim.width, sim.height);
    const maxRangeSq = maxRange * maxRange;
    const minDistSq = MIN_RAIL_DIST * MIN_RAIL_DIST;

    const existingCount = this.countFactoryTracks(factory.id, cargo);
    if (existingCount >= MAX_TRACKS_PER_FACTORY) {
      return cargo === 'industry' ? this.connectCoal(sim, faction, factory, stations) : 0;
    }

    const candidates = [];

    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      if (st.type === 'port' || isResourceCargo(st.type)) continue;
      if (cargo === 'grain' && st.type === 'capital') continue;
      const dx = st.x - factory.x;
      const dy = st.y - factory.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq || distSq > maxRangeSq) continue;

      const pairKey = `${factory.id}->${st.key}`;
      if (this.trackKeys.has(pairKey) || this.queuedKeys.has(pairKey)) continue;

      const blocked = isFactionTradeBlocked(sim, faction.id, sim.ownerGrid?.[st.y * sim.width + st.x]);
      const priorityScore = Math.sqrt(distSq) * (st.type === 'capital' ? 0.88 : 1.0) + (blocked ? maxRange : 0);
      candidates.push({ station: st, pairKey, priorityScore });
    }

    candidates.sort((a, b) => a.priorityScore - b.priorityScore);

    let enqueued = 0;
    const maxCandidates = Math.min(candidates.length, 6);
    for (let i = 0; i < maxCandidates; i += 1) {
      const cand = candidates[i];
      this.queuedKeys.add(cand.pairKey);
      this.pathQueue.push({
        factoryId: factory.id,
        ownerFactionId: faction.id,
        factoryX: factory.x,
        factoryY: factory.y,
        station: cand.station,
        cargo,
        pairKey: cand.pairKey,
      });
      enqueued += 1;
    }

    const coalRoutes = cargo === 'industry' ? this.connectCoal(sim, faction, factory, stations) : 0;
    return Math.min(MAX_TRACKS_PER_FACTORY - existingCount, enqueued) + coalRoutes;
  }

  connectCoal(sim, faction, factory, stations = this.collectAllStations(sim)) {
    return this.queueLogisticsTrack(sim, faction, factory, 'resource', stations.filter((station) => isResourceCargo(station.type)));
  }

  connectPort(sim, faction, port) {
    if (!sim.mapData || this.logisticsTracks.has(port.id)) return 0;
    this.removeFactory(port.id, 'port');
    const stations = this.collectAllStations(sim).filter((station) => !isResourceCargo(station.type) && station.type !== 'port');
    return this.queueLogisticsTrack(sim, faction, port, 'port', stations);
  }

  queueLogisticsTrack(sim, faction, source, cargo, stations) {
    if (this.logisticsTracks.has(source.id)) return 0;
    const maxDistSq = this.getMaxRailRange(sim.width, sim.height) ** 2;
    const candidates = [];
    for (const station of stations) {
      if (station.ownerId !== faction.id) continue;
      const distSq = (station.x - source.x) ** 2 + (station.y - source.y) ** 2;
      if (distSq === 0 || distSq > maxDistSq) continue;
      const pairKey = `${source.id}->${station.key}`;
      if (this.trackKeys.has(pairKey) || this.queuedKeys.has(pairKey)) continue;
      candidates.push({ station, distSq, pairKey });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    for (const { station, pairKey } of candidates) {
      this.queuedKeys.add(pairKey);
      this.pathQueue.push({ factoryId: source.id, ownerFactionId: faction.id, factoryX: source.x,
        factoryY: source.y, station, cargo: cargo === 'resource' ? station.type : cargo, pairKey });
    }
    return candidates.length > 0 ? 1 : 0;
  }

  refreshLogisticsRoutes(sim) {
    const changedOwners = new Set();
    for (const deposit of sim.resourceDeposits ?? []) {
      if (!isResourceCargo(deposit.type)) continue;
      const { x, y } = deposit;
      const key = y * sim.width + x;
      const ownerId = this.getCoalOwnerId(sim, x, y);
      const previous = this.coalOwners.get(key) ?? 0;
      if (ownerId === previous) continue;
      this.coalOwners.set(key, ownerId);
      if (previous) changedOwners.add(previous);
      if (ownerId) changedOwners.add(ownerId);
    }

    for (const track of this.logisticsTracks.values()) {
      if (this.getStationOwnerId(sim, track) === track.ownerFactionId) continue;
      this.removeFactory(track.factoryId, track.cargo);
      if (isResourceCargo(track.cargo)) changedOwners.add(track.ownerFactionId);
      else {
        const owner = sim.factions.get(track.ownerFactionId);
        const port = owner?.ports.find((building) => building.id === track.factoryId);
        if (port) this.connectPort(sim, owner, port);
      }
    }

    if (sim.simTickCount % 80 === 0) {
      for (const ownerId of this.coalOwners.values()) if (ownerId) changedOwners.add(ownerId);
    }
    if (changedOwners.size === 0) return;
    const supplyStations = this.collectAllStations(sim).filter((station) => isResourceCargo(station.type));
    for (const ownerId of changedOwners) {
      const owner = sim.factions.get(ownerId);
      for (const factory of owner?.factories ?? []) {
        this.connectCoal(sim, owner, factory, supplyStations);
      }
    }
  }

  getResourceConnectionCount(x, y, cargo) {
    let count = 0;
    for (const track of this.logisticsTracks.values()) {
      if (track.cargo === cargo && track.stationX === x && track.stationY === y) count += 1;
    }
    return count;
  }

  getCoalFactoryBoost(sim, faction) {
    let supplied = 0;
    for (const factory of faction.factories) {
      const track = this.logisticsTracks.get(factory.id);
      if (track?.coalDelivered && !this.isTrackTradeBlocked(sim, track)) supplied += RESOURCE_FACTORY_BOOST[track.cargo] ?? 0;
    }
    return supplied;
  }

  /**
   * Gdy powstanie nowe Miasto lub Stolica, lokalne Fabryki z wolnymi slotami (< 3 tory)
   * kolejkują połączenie z nową stacją.
   */
  onNewStationBuilt(sim, stationX, stationY, stationType) {
    if (!sim.mapData) return 0;
    const maxRange = this.getMaxRailRange(sim.width, sim.height);
    const maxRangeSq = maxRange * maxRange;
    const minDistSq = MIN_RAIL_DIST * MIN_RAIL_DIST;
    const stKey = `${stationType === 'capital' ? 'cap' : 'city'}:${stationX}:${stationY}`;

    let enqueued = 0;
    for (const faction of sim.factions.values()) {
      if (faction.tileCount <= 0) continue;
      const factories = faction.factories ?? [];
      const sources = stationType === 'capital' ? factories : [...factories, ...(faction.farms ?? [])];
      for (const factory of sources) {
        const cargo = factory.type === 'farm' ? 'grain' : 'industry';
        if (this.countFactoryTracks(factory.id, cargo) >= MAX_TRACKS_PER_FACTORY) continue;

        const dx = stationX - factory.x;
        const dy = stationY - factory.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDistSq || distSq > maxRangeSq) continue;

        const pairKey = `${factory.id}->${stKey}`;
        if (this.trackKeys.has(pairKey) || this.queuedKeys.has(pairKey)) continue;

        this.queuedKeys.add(pairKey);
        this.pathQueue.push({
          factoryId: factory.id,
          ownerFactionId: faction.id,
          factoryX: factory.x,
          factoryY: factory.y,
          cargo,
          station: {
            key: stKey,
            type: stationType === 'capital' ? 'capital' : 'city',
            x: stationX,
            y: stationY,
          },
          pairKey,
        });
        enqueued += 1;
      }
    }
    const localOwner = sim.factions.get(sim.ownerGrid?.[stationY * sim.width + stationX]);
    for (const port of localOwner?.ports ?? []) enqueued += this.connectPort(sim, localOwner, port);
    return enqueued;
  }

  /**
   * Przetwarza najwyżej `maxJobs` (domyślnie 2) krótkich tras A* w jednym ticku symulacji.
   */
  processPathQueue(sim, maxJobs = MAX_ASTAR_PER_TICK) {
    if (!sim.mapData || this.pathQueue.length === 0) return 0;
    let processed = 0;
    let created = 0;

    let remaining = Math.min(this.pathQueue.length, maxJobs * 4);
    while (remaining-- > 0 && processed < maxJobs) {
      const job = this.pathQueue.shift();
      if (!job) break;
      this.queuedKeys.delete(job.pairKey);

      if (this.trackKeys.has(job.pairKey)) continue;
      const faction = sim.factions.get(job.ownerFactionId);
      if (!faction || faction.tileCount <= 0) continue;
      const cargo = job.cargo ?? 'industry';
      const sources = cargo === 'port' ? faction.ports : cargo === 'grain' ? faction.farms : faction.factories;
      if (!sources?.some((source) => source.id === job.factoryId)) continue;
      if (isFactionTradeBlocked(sim, faction.id, sim.ownerGrid?.[job.station.y * sim.width + job.station.x])) {
        this.pathQueue.push(job);
        this.queuedKeys.add(job.pairKey);
        continue;
      }
      const supply = isResourceCargo(cargo);
      const logistics = supply || cargo === 'port';
      if (logistics) {
        if (this.logisticsTracks.has(job.factoryId) || sim.ownerGrid?.[job.station.y * sim.width + job.station.x] !== faction.id) continue;
        if (supply && this.getResourceConnectionCount(job.station.x, job.station.y, cargo) >= RESOURCE_FACTORY_LIMIT[cargo]) continue;
      } else if (this.countFactoryTracks(job.factoryId, cargo) >= MAX_TRACKS_PER_FACTORY) continue;

      processed += 1;
      const path = findLandRailPath(
        sim.mapData.grid,
        sim.width,
        sim.height,
        job.factoryX,
        job.factoryY,
        job.station.x,
        job.station.y
      );
      if (!path || path.length < 2) continue;

      // Odrzuć nadmiernie okrężne objazdy przekraczające 1.75× zasięgu lokalnego
      const maxRouteLen = this.getMaxRailRange(sim.width, sim.height) * 1.75;
      const track = this.createTrackRecord(
        faction.id,
        job.factoryId,
        job.station,
        supply ? path.reverse() : path,
        sim.elapsedSeconds,
        cargo
      );
      if (track.totalLen > maxRouteLen) continue;

      this.tracks.push(track);
      if (logistics) this.logisticsTracks.set(job.factoryId, track);
      this.trackKeys.add(job.pairKey);
      this.tracksVersion += 1;
      if (cargo !== 'port' && !this.isTrackTradeBlocked(sim, track)) this.spawnTrainOnTrack(track, sim.elapsedSeconds);
      created += 1;
    }

    return created;
  }

  /**
   * Usuwa tory, zakolejkowane zadania i pociągi powiązane ze zniszczoną/przejętą Fabryką.
   */
  removeFactory(factoryId, cargo = null) {
    const matches = (entry) => entry.factoryId === factoryId && (cargo === null || entry.cargo === cargo);
    this.removeRailConnections(matches, matches);
  }

  removeStationAt(x, y) {
    // Na trasie węglowej współrzędne stacji oznaczają kopalnię, nie cel przeładunku.
    this.removeRailConnections(
      (job) => !isResourceCargo(job.cargo) && job.station.x === x && job.station.y === y,
      (track) => !isResourceCargo(track.cargo) && track.stationX === x && track.stationY === y
    );
  }

  removeRailConnections(matchesJob, matchesTrack) {
    for (let i = this.pathQueue.length - 1; i >= 0; i -= 1) {
      if (matchesJob(this.pathQueue[i])) {
        this.queuedKeys.delete(this.pathQueue[i].pairKey);
        this.pathQueue.splice(i, 1);
      }
    }

    const removedIds = new Set();
    for (let i = this.tracks.length - 1; i >= 0; i -= 1) {
      const track = this.tracks[i];
      if (matchesTrack(track)) {
        if (this.logisticsTracks.get(track.factoryId) === track) this.logisticsTracks.delete(track.factoryId);
        removedIds.add(track.id);
        this.trackKeys.delete(`${track.factoryId}->${track.stationKey}`);
        this.tracks.splice(i, 1);
      }
    }
    if (removedIds.size > 0) {
      this.tracksVersion += 1;
      for (let i = this.trains.length - 1; i >= 0; i -= 1) {
        if (removedIds.has(this.trains[i].trackId)) {
          this.trains.splice(i, 1);
        }
      }
    }
  }

  createTrackRecord(ownerFactionId, factoryId, station, points, nowSec, cargo = 'industry') {
    const cumLens = new Float32Array(points.length);
    let totalLen = 0;
    cumLens[0] = 0;
    for (let i = 1; i < points.length; i += 1) {
      totalLen += gridDistance(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      cumLens[i] = totalLen;
    }

    return {
      id: this.nextTrackId++,
      factoryId,
      ownerFactionId,
      stationKey: station.key,
      stationType: station.type,
      cargo,
      stationX: station.x,
      stationY: station.y,
      points,
      cumLens,
      totalLen: Math.max(1, totalLen),
      nextDispatchAt: nowSec + 2.0,
    };
  }

  spawnTrainOnTrack(track, nowSec, transfer = null) {
    // Maksymalnie 1 aktywny pociąg na danej linii naraz
    if (this.trains.some((tr) => tr.trackId === track.id)) return null;
    const p0 = track.points[0];
    const p1 = track.points[1] || p0;
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

    const train = {
      id: this.nextTrainId++,
      trackId: track.id,
      ownerFactionId: track.ownerFactionId,
      cargo: track.cargo ?? 'industry',
      distance: 0,
      direction: 1,
      speed: 22,
      x: p0.x,
      y: p0.y,
      angle,
    };
    if (transfer) train.transfer = transfer;
    this.trains.push(train);
    track.nextDispatchAt = nowSec + 16;
    return train;
  }

  sampleTrackPoint(track, distance) {
    const d = Math.max(0, Math.min(track.totalLen, distance));
    const cum = track.cumLens;
    const pts = track.points;
    let seg = 0;
    while (seg < cum.length - 2 && cum[seg + 1] < d) {
      seg += 1;
    }
    const segStart = cum[seg];
    const segLen = Math.max(0.0001, cum[seg + 1] - segStart);
    const t = (d - segStart) / segLen;
    const a = pts[seg];
    const b = pts[seg + 1] || a;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  getStationOwnerId(sim, track) {
    return sim.ownerGrid
      ? sim.ownerGrid[Math.floor(track.stationY) * sim.width + Math.floor(track.stationX)]
      : track.ownerFactionId;
  }

  queuePortTransfer(sim, portId, receiverId, senderId, maritimeGold) {
    try {
      const track = this.logisticsTracks.get(portId);
      if (track?.cargo !== 'port' || track.ownerFactionId !== receiverId || !(maritimeGold > 0)) return false;
      const transfer = { senderId, gold: maritimeGold * PORT_RAIL_TRANSFER_BONUS };
      if (this.isTrackTradeBlocked(sim, track, transfer)) return false;
      (track.transfers ??= []).push(transfer);
      this.dispatchPortTransfer(sim, track);
      return true;
    } catch (error) {
      console.error('Nie udało się przeładować dostawy w Porcie.', error);
      return false;
    }
  }

  dispatchPortTransfer(sim, track) {
    if (!track.transfers?.length || this.trains.some((train) => train.trackId === track.id)) return;
    while (track.transfers.length > 0) {
      const transfer = track.transfers.shift();
      if (this.isTrackTradeBlocked(sim, track, transfer)) continue;
      this.spawnTrainOnTrack(track, sim.elapsedSeconds, transfer);
      return;
    }
  }

  isTrackTradeBlocked(sim, track, transfer = null) {
    if (isResourceCargo(track.cargo)) {
      const factory = sim.factions.get(track.ownerFactionId)?.factories.find((source) => source.id === track.factoryId);
      return !factory || sim.ownerGrid?.[factory.y * sim.width + factory.x] !== track.ownerFactionId ||
        this.getCoalOwnerId(sim, track.stationX, track.stationY) !== track.ownerFactionId;
    }
    if (track.cargo === 'port') {
      const port = sim.factions.get(track.ownerFactionId)?.ports.find((source) => source.id === track.factoryId);
      return !port || sim.ownerGrid?.[port.y * sim.width + port.x] !== track.ownerFactionId ||
        this.getStationOwnerId(sim, track) !== track.ownerFactionId ||
        Boolean(transfer && isFactionTradeBlocked(sim, transfer.senderId, track.ownerFactionId));
    }
    if (track.cargo === 'grain') {
      const farm = sim.factions.get(track.ownerFactionId)?.farms.find((source) => source.id === track.factoryId);
      if (!farm || sim.ownerGrid?.[farm.y * sim.width + farm.x] !== track.ownerFactionId) return true;
    }
    return isFactionTradeBlocked(sim, track.ownerFactionId, this.getStationOwnerId(sim, track));
  }

  cancelBlockedTrain(sim, track, trainIndex) {
    if (!this.isTrackTradeBlocked(sim, track, this.trains[trainIndex].transfer)) return false;
    this.trains.splice(trainIndex, 1);
    track.nextDispatchAt = sim.elapsedSeconds + BLOCKED_TRADE_RECHECK_SEC;
    return true;
  }

  getTrackLookup() {
    const cached = railwayTrackLookups.get(this);
    if (cached?.tracks === this.tracks && cached.version === this.tracksVersion) return cached.byId;
    const byId = new Map();
    for (const track of this.tracks) byId.set(track.id, track);
    railwayTrackLookups.set(this, { tracks: this.tracks, version: this.tracksVersion, byId });
    return byId;
  }

  stopBlockedTrains(sim) {
    this.suspendBlockedTracks(sim);

    for (const track of this.logisticsTracks.values()) {
      if (track.transfers?.length) track.transfers = track.transfers.filter((transfer) => !this.isTrackTradeBlocked(sim, track, transfer));
    }
    const byId = this.getTrackLookup();
    for (let i = this.trains.length - 1; i >= 0; i -= 1) {
      const track = byId.get(this.trains[i].trackId);
      if (track) this.cancelBlockedTrain(sim, track, i);
    }
  }

  suspendBlockedTracks(sim) {
    const blockedTracks = new Set();
    for (const track of this.tracks) {
      if (!isFactionTradeBlocked(sim, track.ownerFactionId, this.getStationOwnerId(sim, track))) continue;
      const start = track.points[0];
      const pairKey = `${track.factoryId}->${track.stationKey}`;
      blockedTracks.add(track.id);
      if (this.queuedKeys.has(pairKey)) continue;
      this.queuedKeys.add(pairKey);
      this.pathQueue.push({
        pairKey, factoryId: track.factoryId, ownerFactionId: track.ownerFactionId,
        factoryX: start.x, factoryY: start.y, cargo: track.cargo,
        station: { key: track.stationKey, type: track.stationType, x: track.stationX, y: track.stationY },
      });
    }
    if (blockedTracks.size) this.removeRailConnections(() => false, (track) => blockedTracks.has(track.id));
  }

  /**
   * Przetwarza kolejkę A* (maks. 2/tick), aktualizuje pociągi i nalicza spokojny zysk Złota.
   */
  step(sim, tickDt, playerId, refreshTrade = true) {
    if (refreshTrade) {
      this.refreshLogisticsRoutes(sim);
      this.suspendBlockedTracks(sim);
    }
    if (this.pathQueue.length > 0) {
      this.processPathQueue(sim, MAX_ASTAR_PER_TICK);
    }
    if (this.tracks.length === 0) return;

    const nowSec = sim.elapsedSeconds;

    for (let i = 0; i < this.tracks.length; i += 1) {
      const track = this.tracks[i];
      if (track.cargo === 'port') {
        this.dispatchPortTransfer(sim, track);
        continue;
      }
      if (nowSec >= track.nextDispatchAt) {
        const ownerFaction = sim.factions.get(track.ownerFactionId);
        if (!ownerFaction || ownerFaction.tileCount <= 0) continue;
        if (this.isTrackTradeBlocked(sim, track)) {
          track.nextDispatchAt = nowSec + BLOCKED_TRADE_RECHECK_SEC;
          continue;
        }
        this.spawnTrainOnTrack(track, nowSec);
      }
    }

    const byId = this.getTrackLookup();
    const movementDt = tickDt * RAIL_PACE_MULT * (sim.season?.railSpeed ?? 1);
    for (let i = this.trains.length - 1; i >= 0; i -= 1) {
      const train = this.trains[i];
      const track = byId.get(train.trackId);
      if (!track) {
        this.trains.splice(i, 1);
        continue;
      }

      if (this.cancelBlockedTrain(sim, track, i)) continue;

      train.distance += train.speed * movementDt * train.direction;

      if (train.direction === 1 && train.distance >= track.totalLen) {
        this.handleTrainArrival(sim, track, playerId, train);
        train.distance = track.totalLen;
        train.direction = -1;
      } else if (train.direction === -1 && train.distance <= 0) {
        this.trains.splice(i, 1);
        track.nextDispatchAt = nowSec + 9.0 + Math.min(6, track.totalLen * 0.03);
        continue;
      }

      const pose = this.sampleTrackPoint(track, train.distance);
      train.x = pose.x;
      train.y = pose.y;
      train.angle = train.direction === 1 ? pose.angle : pose.angle + Math.PI;
    }
  }

  handleTrainArrival(sim, track, playerId, train = null) {
    const ownerFaction = sim.factions.get(track.ownerFactionId);
    if (!ownerFaction || ownerFaction.tileCount <= 0) return;

    if (track.cargo === 'port') {
      const transfer = train?.transfer;
      if (!transfer || this.isTrackTradeBlocked(sim, track, transfer)) return;
      ownerFaction.gold += transfer.gold;
      sim.recordGoldEarned?.(ownerFaction, transfer.gold);
      train.transfer = null;
      if (ownerFaction.id === playerId) {
        sim.pushFloatingText(track.stationX, track.stationY, `+${Math.round(transfer.gold)} z przeładunku`, '#7dd3fc');
      }
      return;
    }
    if (isResourceCargo(track.cargo) && this.isTrackTradeBlocked(sim, track)) return;

    const stationOwnerId = this.getStationOwnerId(sim, track);
    const isInternational = stationOwnerId > 0 && stationOwnerId !== ownerFaction.id;
    if (isInternational && isFactionTradeBlocked(sim, ownerFaction.id, stationOwnerId)) {
      return;
    }
    const isAllied =
      isInternational && sim.diplomacy.isAllied(ownerFaction.id, stationOwnerId, sim.elapsedSeconds);
    const mods = getTechModifiers(ownerFaction.techs);

    const cityBonuses =
      typeof sim.getFactionCityBonuses === 'function'
        ? sim.getFactionCityBonuses(ownerFaction)
        : { goldPct: 0, tradePct: 0 };
    if (track.stationType === 'grand_city' && sim.getIntegrationSeconds?.(
      sim.factions.get(stationOwnerId)?.grandCities?.find(({ x, y }) =>
        Math.round(x) === track.stationX && Math.round(y) === track.stationY)
    )) return;
    const isGrandStation =
      track.stationType === 'grand_city' ||
      Boolean(
        ownerFaction.cities?.some(
          (c) => c.x === track.stationX && c.y === track.stationY && c.isGrandCity
        )
      );

    const goldEarned = track.cargo === 'grain' ? GRAIN_TRAIN_GOLD * (sim.season?.grainIncome ?? 1) : computeTrainDeliveryGold({
      isCapital: track.stationType === 'capital',
      isGrandCity: isGrandStation,
      isInternational,
      isAllied,
      workers: ownerFaction.workers,
      workerGoldMult: mods.workerGoldMult * (1 + (cityBonuses.goldPct || 0)),
      tradeBonusMult: 1 + (cityBonuses.tradePct || 0),
      hasOwnCapital: Boolean(ownerFaction.capital),
    }) * (sim.season?.industryIncome ?? 1) * (track.cargo === 'coal' ? COAL_TRAIN_GOLD_MULT : track.cargo === 'oil' ? 1.55 : 1);

    ownerFaction.gold += goldEarned;
    sim.recordGoldEarned?.(ownerFaction, goldEarned);
    if (isResourceCargo(track.cargo) && !track.coalDelivered) {
      track.coalDelivered = true;
      sim.recomputeFactionStats?.(ownerFaction);
    }

    if (isInternational && stationOwnerId > 0) {
      const partner = sim.factions.get(stationOwnerId);
      if (partner && partner.tileCount > 0) {
        const partnerCut = Math.round(goldEarned * (isAllied ? 0.35 : 0.18));
        partner.gold += partnerCut;
        sim.recordGoldEarned?.(partner, partnerCut);
        if (partner.id === playerId && partnerCut >= 6) {
          sim.pushFloatingText(track.stationX, track.stationY, `+${partnerCut}`, '#86efac');
        }
      }
    }

    if (ownerFaction.id === playerId) {
      const color = isAllied ? '#86efac' : isInternational ? '#fde047' : '#ffe39b';
      const destination = isResourceCargo(track.cargo) ? track.points.at(-1) : { x: track.stationX, y: track.stationY };
      const label = isResourceCargo(track.cargo) ? `+${Math.round(goldEarned)} ${track.cargo === 'coal' ? 'z węgla' : 'z ropy'}` : `+${Math.round(goldEarned)}`;
      sim.pushFloatingText(destination.x, destination.y, label, color);
    }
  }

  exportState() {
    return {
      nextTrackId: this.nextTrackId,
      nextTrainId: this.nextTrainId,
      tracks: this.tracks.map((t) => ({
        id: t.id,
        factoryId: t.factoryId,
        ownerFactionId: t.ownerFactionId,
        stationKey: t.stationKey,
        stationType: t.stationType,
        cargo: t.cargo ?? 'industry',
        stationX: t.stationX,
        stationY: t.stationY,
        points: t.points,
        nextDispatchAt: t.nextDispatchAt,
        ...(t.coalDelivered ? { coalDelivered: true } : {}),
        ...(t.transfers?.length ? { transfers: t.transfers.map((transfer) => ({ ...transfer })) } : {}),
      })),
      trains: this.trains.map((tr) => ({
        id: tr.id,
        trackId: tr.trackId,
        ownerFactionId: tr.ownerFactionId,
        distance: tr.distance,
        direction: tr.direction,
        speed: tr.speed,
        x: tr.x,
        y: tr.y,
        angle: tr.angle,
        ...(tr.transfer ? { transfer: { ...tr.transfer } } : {}),
      })),
      pathQueue: this.pathQueue.map((job) => ({ ...job, station: { ...job.station } })),
    };
  }

  importState(data) {
    this.reset();
    if (!data || typeof data !== 'object') return;
    this.nextTrackId = Math.max(1, Number(data.nextTrackId) || 1);
    this.nextTrainId = Math.max(1, Number(data.nextTrainId) || 1);

    if (Array.isArray(data.tracks)) {
      for (let i = 0; i < data.tracks.length; i += 1) {
        const t = data.tracks[i];
        if (!Array.isArray(t.points) || t.points.length < 2) continue;
        const cumLens = new Float32Array(t.points.length);
        let totalLen = 0;
        cumLens[0] = 0;
        for (let p = 1; p < t.points.length; p += 1) {
          totalLen += gridDistance(
            t.points[p].x - t.points[p - 1].x,
            t.points[p].y - t.points[p - 1].y
          );
          cumLens[p] = totalLen;
        }
        const rec = {
          id: t.id,
          factoryId: t.factoryId,
          ownerFactionId: t.ownerFactionId,
          stationKey: t.stationKey,
          stationType: t.stationType || 'city',
          cargo: RAIL_CARGOS.has(t.cargo) ? t.cargo : 'industry',
          stationX: t.stationX,
          stationY: t.stationY,
          points: t.points,
          cumLens,
          totalLen: Math.max(1, totalLen),
          nextDispatchAt: Number(t.nextDispatchAt) || 0,
        };
        if (isResourceCargo(rec.cargo) &&
            (this.logisticsTracks.has(rec.factoryId) || this.getResourceConnectionCount(rec.stationX, rec.stationY, rec.cargo) >= RESOURCE_FACTORY_LIMIT[rec.cargo])) continue;
        this.tracks.push(rec);
        this.trackKeys.add(`${t.factoryId}->${t.stationKey}`);
        if (isResourceCargo(rec.cargo) || rec.cargo === 'port') this.logisticsTracks.set(rec.factoryId, rec);
        if (isResourceCargo(rec.cargo) && t.coalDelivered === true) rec.coalDelivered = true;
        if (rec.cargo === 'port' && Array.isArray(t.transfers)) rec.transfers = t.transfers.filter(isPortTransfer).map((transfer) => ({ ...transfer }));
      }
    }

    if (Array.isArray(data.trains)) {
      for (let i = 0; i < data.trains.length; i += 1) {
        const tr = data.trains[i];
        const track = this.tracks.find((record) => record.id === tr.trackId);
        if (track?.cargo === 'port' && tr.direction === 1 && !isPortTransfer(tr.transfer)) continue;
        this.trains.push({ ...tr, cargo: track?.cargo ?? 'industry' });
      }
    }
    if (Array.isArray(data.pathQueue)) {
      for (const job of data.pathQueue) {
        if (typeof job?.factoryId !== 'string' || typeof job.pairKey !== 'string' || typeof job.station?.key !== 'string' ||
            ![job.ownerFactionId, job.factoryX, job.factoryY, job.station.x, job.station.y].every(Number.isInteger) ||
            this.trackKeys.has(job.pairKey) || this.queuedKeys.has(job.pairKey)) continue;
        const cargo = RAIL_CARGOS.has(job.cargo) ? job.cargo : 'industry';
        this.pathQueue.push({ ...job, station: { ...job.station }, cargo });
        this.queuedKeys.add(job.pairKey);
      }
    }
    this.tracksVersion += 1;
  }
}

function isPortTransfer(transfer) {
  return Number.isInteger(transfer?.senderId) && transfer.senderId > 0 && Number.isFinite(transfer.gold) && transfer.gold > 0;
}
