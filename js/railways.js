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
  const dist = Math.hypot(x1 - x0, y1 - y0);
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
    f: Math.hypot(ex - sx, ey - sy),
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
        const h = Math.hypot(ex - nx, ey - ny);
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

export class RailwayManager {
  constructor() {
    this.tracks = [];
    this.trains = [];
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
    }
    return stations;
  }

  countFactoryTracks(factoryId) {
    let count = 0;
    for (let i = 0; i < this.tracks.length; i += 1) {
      if (this.tracks[i].factoryId === factoryId) count += 1;
    }
    return count;
  }

  /**
   * Kolejkuje krótkie, lokalne połączenia A* z nowej Fabryki do maks. 3 najbliższych Miast/Stolic.
   * Same trasy są liczone partiami (maks. 2/tick) w `processPathQueue`.
   */
  connectFactory(sim, faction, factory) {
    if (!sim.mapData || !factory) return 0;
    const cargo = factory.type === 'farm' ? 'grain' : 'industry';
    const maxRange = this.getMaxRailRange(sim.width, sim.height);
    const maxRangeSq = maxRange * maxRange;
    const minDistSq = MIN_RAIL_DIST * MIN_RAIL_DIST;

    const existingCount = this.countFactoryTracks(factory.id);
    if (existingCount >= MAX_TRACKS_PER_FACTORY) return 0;

    const stations = this.collectAllStations(sim);
    const candidates = [];

    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      if (cargo === 'grain' && st.type === 'capital') continue;
      const dx = st.x - factory.x;
      const dy = st.y - factory.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq || distSq > maxRangeSq) continue;

      const pairKey = `${factory.id}->${st.key}`;
      if (this.trackKeys.has(pairKey) || this.queuedKeys.has(pairKey)) continue;

      const priorityScore = Math.sqrt(distSq) * (st.type === 'capital' ? 0.88 : 1.0);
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

    return Math.min(MAX_TRACKS_PER_FACTORY - existingCount, enqueued);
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
        if (this.countFactoryTracks(factory.id) >= MAX_TRACKS_PER_FACTORY) continue;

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
          cargo: factory.type === 'farm' ? 'grain' : 'industry',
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
    return enqueued;
  }

  /**
   * Przetwarza najwyżej `maxJobs` (domyślnie 2) krótkich tras A* w jednym ticku symulacji.
   */
  processPathQueue(sim, maxJobs = MAX_ASTAR_PER_TICK) {
    if (!sim.mapData || this.pathQueue.length === 0) return 0;
    let processed = 0;
    let created = 0;

    while (this.pathQueue.length > 0 && processed < maxJobs) {
      const job = this.pathQueue.shift();
      if (!job) break;
      this.queuedKeys.delete(job.pairKey);

      if (this.trackKeys.has(job.pairKey)) continue;
      const faction = sim.factions.get(job.ownerFactionId);
      if (!faction || faction.tileCount <= 0) continue;
      const sources = job.cargo === 'grain' ? faction.farms : faction.factories;
      if (!sources?.some((source) => source.id === job.factoryId)) continue;
      if (this.countFactoryTracks(job.factoryId) >= MAX_TRACKS_PER_FACTORY) continue;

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
        path,
        sim.elapsedSeconds,
        job.cargo
      );
      if (track.totalLen > maxRouteLen) continue;

      this.tracks.push(track);
      this.trackKeys.add(job.pairKey);
      this.tracksVersion += 1;
      if (!this.isTrackTradeBlocked(sim, track)) this.spawnTrainOnTrack(track, sim.elapsedSeconds);
      created += 1;
    }

    return created;
  }

  /**
   * Usuwa tory, zakolejkowane zadania i pociągi powiązane ze zniszczoną/przejętą Fabryką.
   */
  removeFactory(factoryId) {
    for (let i = this.pathQueue.length - 1; i >= 0; i -= 1) {
      if (this.pathQueue[i].factoryId === factoryId) {
        this.queuedKeys.delete(this.pathQueue[i].pairKey);
        this.pathQueue.splice(i, 1);
      }
    }

    const removedIds = new Set();
    for (let i = this.tracks.length - 1; i >= 0; i -= 1) {
      if (this.tracks[i].factoryId === factoryId) {
        removedIds.add(this.tracks[i].id);
        this.trackKeys.delete(`${factoryId}->${this.tracks[i].stationKey}`);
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
      totalLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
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

  spawnTrainOnTrack(track, nowSec) {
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

  isTrackTradeBlocked(sim, track) {
    if (track.cargo === 'grain') {
      const farm = sim.factions.get(track.ownerFactionId)?.farms.find((source) => source.id === track.factoryId);
      if (!farm || sim.ownerGrid?.[farm.y * sim.width + farm.x] !== track.ownerFactionId) return true;
    }
    return sim.diplomacy?.isTradeBlocked?.(track.ownerFactionId, this.getStationOwnerId(sim, track));
  }

  cancelBlockedTrain(sim, track, trainIndex) {
    if (!this.isTrackTradeBlocked(sim, track)) return false;
    this.trains.splice(trainIndex, 1);
    track.nextDispatchAt = sim.elapsedSeconds + BLOCKED_TRADE_RECHECK_SEC;
    return true;
  }

  stopBlockedTrains(sim) {
    for (let i = this.trains.length - 1; i >= 0; i -= 1) {
      const track = this.tracks.find((t) => t.id === this.trains[i].trackId);
      if (track) this.cancelBlockedTrain(sim, track, i);
    }
  }

  /**
   * Przetwarza kolejkę A* (maks. 2/tick), aktualizuje pociągi i nalicza spokojny zysk Złota.
   */
  step(sim, tickDt, playerId) {
    if (this.pathQueue.length > 0) {
      this.processPathQueue(sim, MAX_ASTAR_PER_TICK);
    }
    if (this.tracks.length === 0) return;

    const nowSec = sim.elapsedSeconds;

    for (let i = 0; i < this.tracks.length; i += 1) {
      const track = this.tracks[i];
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

    const movementDt = tickDt * RAIL_PACE_MULT * (sim.season?.railSpeed ?? 1);
    for (let i = this.trains.length - 1; i >= 0; i -= 1) {
      const train = this.trains[i];
      const track = this.tracks.find((t) => t.id === train.trackId);
      if (!track) {
        this.trains.splice(i, 1);
        continue;
      }

      if (this.cancelBlockedTrain(sim, track, i)) continue;

      train.distance += train.speed * movementDt * train.direction;

      if (train.direction === 1 && train.distance >= track.totalLen) {
        this.handleTrainArrival(sim, track, playerId);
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

  handleTrainArrival(sim, track, playerId) {
    const ownerFaction = sim.factions.get(track.ownerFactionId);
    if (!ownerFaction || ownerFaction.tileCount <= 0) return;

    const stationOwnerId = this.getStationOwnerId(sim, track);
    const isInternational = stationOwnerId > 0 && stationOwnerId !== ownerFaction.id;
    if (isInternational && sim.diplomacy?.isTradeBlocked?.(ownerFaction.id, stationOwnerId)) {
      return;
    }
    const isAllied =
      isInternational && sim.diplomacy.isAllied(ownerFaction.id, stationOwnerId, sim.elapsedSeconds);
    const mods = getTechModifiers(ownerFaction.techs);

    const cityBonuses =
      typeof sim.getFactionCityBonuses === 'function'
        ? sim.getFactionCityBonuses(ownerFaction)
        : { goldPct: 0, tradePct: 0 };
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
    }) * (sim.season?.industryIncome ?? 1);

    ownerFaction.gold += goldEarned;
    sim.recordGoldEarned?.(ownerFaction, goldEarned);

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
      sim.pushFloatingText(track.stationX, track.stationY, `+${Math.round(goldEarned)}`, color);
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
          totalLen += Math.hypot(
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
          cargo: t.cargo === 'grain' ? 'grain' : 'industry',
          stationX: t.stationX,
          stationY: t.stationY,
          points: t.points,
          cumLens,
          totalLen: Math.max(1, totalLen),
          nextDispatchAt: Number(t.nextDispatchAt) || 0,
        };
        this.tracks.push(rec);
        this.trackKeys.add(`${t.factoryId}->${t.stationKey}`);
      }
    }

    if (Array.isArray(data.trains)) {
      for (let i = 0; i < data.trains.length; i += 1) {
        const tr = data.trains[i];
        const track = this.tracks.find((record) => record.id === tr.trackId);
        this.trains.push({ ...tr, cargo: track?.cargo ?? 'industry' });
      }
    }
    if (Array.isArray(data.pathQueue)) {
      for (const job of data.pathQueue) {
        if (typeof job?.factoryId !== 'string' || typeof job.pairKey !== 'string' || typeof job.station?.key !== 'string' ||
            ![job.ownerFactionId, job.factoryX, job.factoryY, job.station.x, job.station.y].every(Number.isInteger) ||
            this.trackKeys.has(job.pairKey) || this.queuedKeys.has(job.pairKey)) continue;
        this.pathQueue.push({ ...job, station: { ...job.station }, cargo: job.cargo === 'grain' ? 'grain' : 'industry' });
        this.queuedKeys.add(job.pairKey);
      }
    }
    this.tracksVersion += 1;
  }
}
