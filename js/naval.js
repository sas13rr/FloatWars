import { isFactionTradeBlocked } from './diplomacy.js';
import { TERRAIN } from './mapsConfig.js';

// Stała kolejność działań zachowuje remisy przy wyborze trasy na różnych silnikach JS.
export function gridDistance(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy);
}
import { getTechModifiers } from './techTree.js';

/**
 * Silnik Morski FloatWars (Cegła 4 — Desanty Morskie, Porty i Handel Morski):
 * - Zgrubna siatka wodna A* (krok 5×5 px) z własnym kopcem Min-Heap i wygładzaniem linii widzenia po wodzie.
 * - Statki Transportowe (desanty morskie) uruchamiane automatycznie po kliknięciu lądu za wodą,
 *   z bonusem +35% prędkości przy starcie w pobliżu własnego Portu oraz możliwością anulowania [×] (zwrot ~85% wojska).
 * - Porty morskie [5] i automatyczny Handel Morski (kolejkowane A* maks. 2 trasy/tick, maks. 1 statek na parę portów,
 *   zbalansowany przychód Złota i premia za handel międzynarodowy / sojuszniczy).
 */

export const WATER_GRID_STEP = 5;
export const MAX_WATER_ASTAR_PER_TICK = 2;
export const TRANSPORT_BASE_SPEED = 12;
export const PORT_SPEED_BONUS_MULT = 1.35;
export const PORT_DEPARTURE_BONUS_RADIUS = 46;
export const TRADE_SHIP_SPEED = 9;
// Stan statku zapisuje prędkość bazową. Mnożnik obowiązuje przy ruchu i ETA.
const SHIP_PACE_MULT = 0.85;
export const MAX_TRANSPORTS_PER_FACTION = 3;
export const MAX_TRADE_ROUTES_PER_PORT = 3;
export const PORT_COAST_RADIUS = 2;
export const NAVAL_CANCEL_REFUND_RATIO = 0.85;
export const DEFENSE_SHIP_COST = 20000;
const DEFENSE_SHIP_MAX_COST = 60000;
export const MAX_SHIPS_PER_PORT = 2;
export const DEFENSE_SHIP_RADIUS = 25;
const DEFENSE_PATROL_REACH = 160;
const DEFENSE_PATROL_LEG = 12;
const DEFENSE_PATROL_SPEED_MULT = 1.15;
const DEFENSE_SHIP_SINK_CHANCE = 0.20;
export const DEFENSE_SHIP_UPKEEP = 8;
const TRADE_SHIP_DISPATCH_DELAY = 18;
const INCOMING_TRANSPORT_ALERT_SEC = 3;

function isTransportRetreating(transport) {
  return Boolean(transport.retreating || transport.returning);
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

class WaterPathHeap {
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

/**
 * Sprawdza, czy komórka lądowa (x, y) leży na linii brzegowej (sąsiaduje z wodą w promieniu `radius`, dom. 2 px).
 */
export function isCoastalLandCell(grid, mapW, mapH, x, y, radius = PORT_COAST_RADIUS) {
  if (!grid || mapW <= 0 || mapH <= 0) return false;
  const gx = Math.floor(x);
  const gy = Math.floor(y);
  if (gx < 0 || gx >= mapW || gy < 0 || gy >= mapH) return false;
  const cell = grid[gy * mapW + gx];
  if (cell === TERRAIN.WATER) return false;
  if (cell === TERRAIN.COAST) return true;

  const r = Math.max(1, radius);
  for (let dy = -r; dy <= r; dy += 1) {
    const ny = gy + dy;
    if (ny < 0 || ny >= mapH) continue;
    const rowOff = ny * mapW;
    for (let dx = -r; dx <= r; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nx = gx + dx;
      if (nx < 0 || nx >= mapW) continue;
      if (grid[rowOff + nx] === TERRAIN.WATER) return true;
    }
  }
  return false;
}

/**
 * Znajduje najbliższą komórkę wodną tuż obok punktu przybrzeżnego (x, y).
 */
export function findNearestWaterCell(grid, mapW, mapH, x, y, maxRadius = 10) {
  if (!grid || mapW <= 0 || mapH <= 0) return null;
  const gx = Math.max(0, Math.min(mapW - 1, Math.floor(x)));
  const gy = Math.max(0, Math.min(mapH - 1, Math.floor(y)));
  if (grid[gy * mapW + gx] === TERRAIN.WATER) {
    return { x: gx, y: gy };
  }

  for (let r = 1; r <= maxRadius; r += 1) {
    let best = null;
    let bestDistSq = Infinity;
    for (let dy = -r; dy <= r; dy += 1) {
      const ny = gy + dy;
      if (ny < 0 || ny >= mapH) continue;
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = gx + dx;
        if (nx < 0 || nx >= mapW) continue;
        if (grid[ny * mapW + nx] === TERRAIN.WATER) {
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            best = { x: nx, y: ny };
          }
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Znajduje najbliższy przybrzeżny piksel lądu (należący do `targetOwnerId`, jeśli podano `ownerGrid`)
 * dla punktu docelowego (targetX, targetY) — dzięki temu kliknięcie w środek wyspy (np. Londyn)
 * automatycznie celuje w jej najbliższy brzeg od strony wypływającego desantu.
 */
export function findNearestCoastPixel(
  grid,
  mapW,
  mapH,
  targetX,
  targetY,
  targetOwnerId = null,
  ownerGrid = null,
  preferFromX = null,
  preferFromY = null,
  maxRadius = 64
) {
  if (!grid || mapW <= 0 || mapH <= 0) return null;
  const tx = Math.max(0, Math.min(mapW - 1, Math.floor(targetX)));
  const ty = Math.max(0, Math.min(mapH - 1, Math.floor(targetY)));

  const matchesOwner = (idx) =>
    ownerGrid === null || targetOwnerId === null || ownerGrid[idx] === targetOwnerId;

  if (
    grid[ty * mapW + tx] !== TERRAIN.WATER &&
    matchesOwner(ty * mapW + tx) &&
    isCoastalLandCell(grid, mapW, mapH, tx, ty, 1)
  ) {
    return { x: tx, y: ty };
  }

  // BFS po spójnym lądzie docelowym (maks. 9000 odwiedzin) — zawsze trafia na brzeg TEJ SAMEJ wyspy!
  const visited = new Uint8Array(mapW * mapH);
  const startIdx = ty * mapW + tx;
  if (grid[startIdx] !== TERRAIN.WATER) {
    const queue = [startIdx];
    visited[startIdx] = 1;
    let head = 0;
    let bestCoast = null;
    let bestScore = Infinity;
    let visitedCount = 0;
    const maxVisits = 9000;
    const hasPrefer = preferFromX !== null && preferFromY !== null;

    while (head < queue.length && visitedCount < maxVisits) {
      const idx = queue[head++];
      visitedCount += 1;
      const x = idx % mapW;
      const y = (idx - x) / mapW;
      const distClick = gridDistance(x - tx, y - ty);
      if (distClick > maxRadius) continue;

      if (matchesOwner(idx) && isCoastalLandCell(grid, mapW, mapH, x, y, 1)) {
        const distFrom = hasPrefer ? gridDistance(x - preferFromX, y - preferFromY) : 0;
        const score = distClick * 1.15 + distFrom * 0.45;
        if (score < bestScore) {
          bestScore = score;
          bestCoast = { x, y };
        }
        // Jeśli mamy już bardzo bliski punkt wybrzeża i przekroczyliśmy 1200 odwiedzin, wystarczy
        if (visitedCount > 1400 && bestCoast) break;
      }

      const step = distClick > 18 ? 2 : 1;
      const neighbors = [
        [x + step, y],
        [x - step, y],
        [x, y + step],
        [x, y - step],
      ];
      for (let d = 0; d < 4; d += 1) {
        const nx = neighbors[d][0];
        const ny = neighbors[d][1];
        if (nx < 0 || nx >= mapW || ny < 0 || ny >= mapH) continue;
        const nIdx = ny * mapW + nx;
        if (visited[nIdx] || grid[nIdx] === TERRAIN.WATER) continue;
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }

    if (bestCoast) return bestCoast;
  }

  // Fallback pierścieniowy
  for (let r = 1; r <= maxRadius; r += 2) {
    let best = null;
    let bestScore = Infinity;
    for (let dy = -r; dy <= r; dy += 2) {
      const ny = ty + dy;
      if (ny < 0 || ny >= mapH) continue;
      for (let dx = -r; dx <= r; dx += 2) {
        if (Math.abs(dx) < r - 1 && Math.abs(dy) < r - 1) continue;
        const nx = tx + dx;
        if (nx < 0 || nx >= mapW) continue;
        const nIdx = ny * mapW + nx;
        if (grid[nIdx] === TERRAIN.WATER || !matchesOwner(nIdx)) continue;
        if (isCoastalLandCell(grid, mapW, mapH, nx, ny, 1)) {
          const distFrom =
            preferFromX !== null && preferFromY !== null
              ? gridDistance(nx - preferFromX, ny - preferFromY)
              : 0;
          const score = gridDistance(dx, dy) + distFrom * 0.4;
          if (score < bestScore) {
            bestScore = score;
            best = { x: nx, y: ny };
          }
        }
      }
    }
    if (best) return best;
  }

  return null;
}

/**
 * Sprawdza, czy komórka zgrubnej siatki morskiej (cx, cy) jest żeglowna (zawiera wodę).
 */
function isCoarseCellWater(grid, mapW, mapH, cx, cy, step = WATER_GRID_STEP) {
  const bx = cx * step;
  const by = cy * step;
  const mx = Math.min(mapW - 1, bx + (step >> 1));
  const my = Math.min(mapH - 1, by + (step >> 1));
  if (grid[my * mapW + mx] === TERRAIN.WATER) return true;

  // Sprawdź 4 narożniki/boki w obrębie komórki, aby ciasne cieśniny (np. Gibraltarska / La Manche) były żeglowne
  const x1 = Math.min(mapW - 1, bx + 1);
  const x2 = Math.min(mapW - 1, bx + step - 1);
  const y1 = Math.min(mapH - 1, by + 1);
  const y2 = Math.min(mapH - 1, by + step - 1);
  let waterHits = 0;
  if (grid[y1 * mapW + x1] === TERRAIN.WATER) waterHits += 1;
  if (grid[y1 * mapW + x2] === TERRAIN.WATER) waterHits += 1;
  if (grid[y2 * mapW + x1] === TERRAIN.WATER) waterHits += 1;
  if (grid[y2 * mapW + x2] === TERRAIN.WATER) waterHits += 1;
  return waterHits >= 2;
}

/**
 * Sprawdza, czy odcinek prosty (x0, y0) -> (x1, y1) biegnie wyłącznie po wodzie.
 */
function segmentStaysOnWater(grid, mapW, mapH, x0, y0, x1, y1) {
  const dist = gridDistance(x1 - x0, y1 - y0);
  const steps = Math.max(2, Math.ceil(dist / 2));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const wx = Math.round(x0 + (x1 - x0) * t);
    const wy = Math.round(y0 + (y1 - y0) * t);
    if (wx < 0 || wx >= mapW || wy < 0 || wy >= mapH) return false;
    if (grid[wy * mapW + wx] !== TERRAIN.WATER) return false;
  }
  return true;
}

/**
 * Szybkie A* wyłącznie po wodzie (siatka 5×5 px, omija ląd, wygładza trasę).
 * Zwraca `[{ x, y }, ...]` (punkty po wodzie) lub `null`, gdy nie istnieje droga wodna.
 */
export function findWaterPath(
  grid,
  mapW,
  mapH,
  startX,
  startY,
  endX,
  endY,
  maxNodeVisits = 2200
) {
  if (!grid || mapW <= 0 || mapH <= 0) return null;

  const startWater = findNearestWaterCell(grid, mapW, mapH, startX, startY, 8);
  const endWater = findNearestWaterCell(grid, mapW, mapH, endX, endY, 8);
  if (!startWater || !endWater) return null;

  // Szybka ścieżka w linii prostej po otwartym morzu (bardzo częsta w cieśninach!)
  if (segmentStaysOnWater(grid, mapW, mapH, startWater.x, startWater.y, endWater.x, endWater.y)) {
    return [
      { x: startWater.x, y: startWater.y },
      { x: endWater.x, y: endWater.y },
    ];
  }

  const step = WATER_GRID_STEP;
  const gw = Math.ceil(mapW / step);
  const gh = Math.ceil(mapH / step);

  const sx = Math.max(0, Math.min(gw - 1, Math.floor(startWater.x / step)));
  const sy = Math.max(0, Math.min(gh - 1, Math.floor(startWater.y / step)));
  const ex = Math.max(0, Math.min(gw - 1, Math.floor(endWater.x / step)));
  const ey = Math.max(0, Math.min(gh - 1, Math.floor(endWater.y / step)));

  if (sx === ex && sy === ey) {
    return [
      { x: startWater.x, y: startWater.y },
      { x: endWater.x, y: endWater.y },
    ];
  }

  const startKey = sy * gw + sx;
  const endKey = ey * gw + ex;

  const heap = new WaterPathHeap();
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
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      const nKey = ny * gw + nx;
      if (closed.has(nKey)) continue;

      if (nKey !== endKey && !isCoarseCellWater(grid, mapW, mapH, nx, ny, step)) {
        continue;
      }

      // Zapobiegaj ścinaniu przylądków po skosie
      if (dx !== 0 && dy !== 0) {
        if (
          !isCoarseCellWater(grid, mapW, mapH, curr.x + dx, curr.y, step) &&
          !isCoarseCellWater(grid, mapW, mapH, curr.x, curr.y + dy, step)
        ) {
          continue;
        }
      }

      const tentativeG = curr.g + moveCost;
      const prevG = gScore.get(nKey);
      if (prevG === undefined || tentativeG < prevG) {
        gScore.set(nKey, tentativeG);
        cameFrom.set(nKey, curr.key);
        const h = gridDistance(ex - nx, ey - ny);
        heap.push({ key: nKey, x: nx, y: ny, g: tentativeG, f: tentativeG + h * 1.15 });
      }
    }
  }

  if (!found) return null;

  const rawPoints = [];
  let curKey = endKey;
  while (curKey !== undefined && curKey !== startKey) {
    const cx = curKey % gw;
    const cy = (curKey - cx) / gw;
    const wx = Math.min(mapW - 1, cx * step + (step >> 1));
    const wy = Math.min(mapH - 1, cy * step + (step >> 1));
    const wPt = grid[wy * mapW + wx] === TERRAIN.WATER
      ? { x: wx, y: wy }
      : findNearestWaterCell(grid, mapW, mapH, wx, wy, step) || { x: wx, y: wy };
    rawPoints.push(wPt);
    curKey = cameFrom.get(curKey);
  }
  rawPoints.push({ x: startWater.x, y: startWater.y });
  rawPoints.reverse();
  rawPoints[0] = { x: startWater.x, y: startWater.y };
  rawPoints[rawPoints.length - 1] = { x: endWater.x, y: endWater.y };

  // Wygładzanie linii widzenia po wodzie (proste, eleganckie kursy morskie)
  const smoothed = [rawPoints[0]];
  let anchor = 0;
  while (anchor < rawPoints.length - 1) {
    let farthest = anchor + 1;
    const maxLook = Math.min(rawPoints.length - 1, anchor + 14);
    for (let test = maxLook; test > anchor + 1; test -= 1) {
      if (
        segmentStaysOnWater(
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
 * Zbalansowana nagroda Złota za dostawę Statku Handlowego pomiędzy Portami (spójna z ekonomią pociągów).
 */
export function computeTradeShipGold({
  isInternational = false,
  isAllied = false,
  workers = 400,
  workerGoldMult = 1.0,
  tradeBonusMult = 1.0,
  hasOwnCapital = false,
  routeLength = 120,
}) {
  const base = 54;
  const distFactor = 0.85 + Math.min(0.65, (Math.max(40, routeLength) / 260) * 0.65);
  const tradeMult = isInternational ? (isAllied ? 1.55 : 1.32) : 1.0;
  const workerFactor = 0.78 + Math.min(1.4, (Math.max(0, workers) / 2100) * 0.62);
  const capitalMult = hasOwnCapital ? 1.12 : 1.0;
  return Math.max(
    22,
    Math.round(
      base * distFactor * tradeMult * workerFactor * workerGoldMult * tradeBonusMult * capitalMult
    )
  );
}

/**
 * Tworzy strukturę kumulacyjnych długości dla łamanej trasy morskiej.
 */
function buildPolylineMetrics(points) {
  const cumLens = new Float32Array(points.length);
  let totalLen = 0;
  cumLens[0] = 0;
  for (let i = 1; i < points.length; i += 1) {
    totalLen += gridDistance(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    cumLens[i] = totalLen;
  }
  return { cumLens, totalLen: Math.max(1, totalLen) };
}

function samplePolyline(points, cumLens, totalLen, distance) {
  const d = Math.max(0, Math.min(totalLen, distance));
  let seg = 0;
  while (seg < cumLens.length - 2 && cumLens[seg + 1] < d) {
    seg += 1;
  }
  const segStart = cumLens[seg];
  const segLen = Math.max(0.0001, cumLens[seg + 1] - segStart);
  const t = (d - segStart) / segLen;
  const a = points[seg];
  const b = points[seg + 1] || a;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

const LANDING_NEIGHBORS = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];
const LANDING_CLICK_SNAP_RADIUS = 20;
const LANDING_INLAND_RADIUS = 72;
const LANDING_PORT_PREFERENCE = 35 * 10; // Koszt w dziesiątych częściach piksela.
const LANDING_WATER_MAPS = new WeakMap();

/** Akweny i brzegi zależą od terenu. Własność pól jest sprawdzana przy każdym desancie. */
function getLandingWaterMap(grid, width, height) {
  const cached = LANDING_WATER_MAPS.get(grid);
  if (cached?.width === width && cached?.height === height) return cached;

  const basins = new Uint32Array(grid.length);
  const shore = new Uint8Array(grid.length);
  const queue = new Uint32Array(grid.length);
  let basin = 0;

  for (let start = 0; start < grid.length; start += 1) {
    if (grid[start] !== TERRAIN.WATER || basins[start]) continue;
    basins[start] = ++basin;
    queue[0] = start;
    let end = 1;

    for (let head = 0; head < end; head += 1) {
      const current = queue[head];
      const x = current % width;
      const y = Math.floor(current / width);
      for (const [dx, dy] of LANDING_NEIGHBORS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        if (basins[next]) continue;
        if (grid[next] !== TERRAIN.WATER) {
          shore[next] = 1;
          continue;
        }
        basins[next] = basin;
        queue[end++] = next;
      }
    }
  }

  const shores = [];
  for (let idx = 0; idx < shore.length; idx += 1) {
    if (shore[idx]) shores.push(idx);
  }
  const waterMap = { width, height, basins, shore, shores };
  LANDING_WATER_MAPS.set(grid, waterMap);
  return waterMap;
}

function getShoreWaters({ width, height, basins }, landIndex) {
  const x = landIndex % width;
  const y = Math.floor(landIndex / width);
  const waters = [];
  for (const [dx, dy] of LANDING_NEIGHBORS) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
    const next = ny * width + nx;
    if (basins[next]) waters.push(next);
  }
  return waters;
}

/** Przy kliknięciu w wodę wybierz najbliższy brzeg tego samego akwenu. */
export function snapNavalLandingTarget(grid, width, height, x, y) {
  const waterMap = getLandingWaterMap(grid, width, height);
  const basin = waterMap.basins[y * width + x];
  if (!basin) return null;
  let best = null;
  let bestDistance = LANDING_CLICK_SNAP_RADIUS ** 2 + 1;
  for (let ny = Math.max(0, y - LANDING_CLICK_SNAP_RADIUS); ny <= Math.min(height - 1, y + LANDING_CLICK_SNAP_RADIUS); ny += 1) {
    for (let nx = Math.max(0, x - LANDING_CLICK_SNAP_RADIUS); nx <= Math.min(width - 1, x + LANDING_CLICK_SNAP_RADIUS); nx += 1) {
      const landIndex = ny * width + nx;
      const distance = (nx - x) ** 2 + (ny - y) ** 2;
      if (!waterMap.shore[landIndex] || distance >= bestDistance) continue;
      if (!getShoreWaters(waterMap, landIndex).some((idx) => waterMap.basins[idx] === basin)) continue;
      best = { x: nx, y: ny };
      bestDistance = distance;
    }
  }
  return best;
}

function collectLandingDepartures(sim, attacker, waterMap) {
  const { width, height, shores, basins } = waterMap;
  const ports = [];
  const portShore = new Set();
  for (const port of attacker.ports ?? []) {
    if (sim.ownerGrid[port.y * width + port.x] !== attacker.id) continue;
    const portBasins = new Set();
    for (let y = Math.max(0, port.y - PORT_COAST_RADIUS); y <= Math.min(height - 1, port.y + PORT_COAST_RADIUS); y += 1) {
      for (let x = Math.max(0, port.x - PORT_COAST_RADIUS); x <= Math.min(width - 1, port.x + PORT_COAST_RADIUS); x += 1) {
        const idx = y * width + x;
        if (!waterMap.shore[idx] || sim.ownerGrid[idx] !== attacker.id) continue;
        portShore.add(idx);
        for (const water of getShoreWaters(waterMap, idx)) portBasins.add(basins[water]);
      }
    }
    ports.push({ x: port.x, y: port.y, basins: portBasins });
  }

  const departures = new Map();
  const accessibleBasins = new Set();
  for (const land of shores) {
    if (sim.ownerGrid[land] !== attacker.id) continue;
    const preferred = portShore.has(land);
    for (const water of getShoreWaters(waterMap, land)) {
      if (!departures.has(water) || (preferred && !departures.get(water).preferred)) {
        departures.set(water, { land, preferred });
      }
      accessibleBasins.add(basins[water]);
    }
  }
  return { departures, accessibleBasins, ports };
}

function findLandingShore(waterMap, ownerGrid, targetOwnerId, start, accessibleBasins, clickedBasin) {
  const { width, height, basins, shore } = waterMap;
  const startX = start % width;
  const startY = Math.floor(start / width);
  const queue = [start];
  const visited = new Set(queue);
  let hasCoast = false;
  let layerEnd = queue.length;
  let nearest = null;
  let nearestDistance = Infinity;

  for (let head = 0; head < queue.length; head += 1) {
    const land = queue[head];
    const x = land % width;
    const y = Math.floor(land / width);
    if (shore[land]) {
      hasCoast = true;
      const waters = getShoreWaters(waterMap, land).filter((water) =>
        accessibleBasins.has(basins[water]) && (!clickedBasin || basins[water] === clickedBasin));
      if (land === start) {
        return { x, y, waters, hasCoast }; // Wskazany brzeg pozostaje celem.
      }
      const distance = (x - startX) ** 2 + (y - startY) ** 2;
      if (waters.length && distance < nearestDistance) {
        nearest = { x, y, waters };
        nearestDistance = distance;
      }
    }

    if (!nearest) {
      for (const [dx, dy] of LANDING_NEIGHBORS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height ||
            Math.max(Math.abs(nx - startX), Math.abs(ny - startY)) > LANDING_INLAND_RADIUS) continue;
        const next = ny * width + nx;
        if (visited.has(next) || basins[next] || ownerGrid[next] !== targetOwnerId) continue;
        visited.add(next);
        queue.push(next);
      }
    }

    if (head + 1 === layerEnd) {
      if (nearest) return nearest;
      layerEnd = queue.length;
    }
  }
  return { hasCoast };
}

/** Wieloźródłowe A* na pikselach wody z kolejnością zgodną z mapą i stałym kosztem skosu. */
function findLandingWaterPath({ basins, width, height }, departures, landing) {
  const goalBasins = new Set(landing.waters.map((water) => basins[water]));
  const goals = new Set(landing.waters);
  const heap = new WaterPathHeap();
  const costs = new Int32Array(basins.length).fill(0x7fffffff);
  const parents = new Int32Array(basins.length);
  const maxEstimate = 10 * (width + height);
  const enqueue = (idx, cost, x, y) => {
    const dx = Math.max(0, Math.abs(x - landing.x) - 1);
    const dy = Math.max(0, Math.abs(y - landing.y) - 1);
    const estimate = 10 * Math.max(dx, dy) + 4 * Math.min(dx, dy);
    // Przy identycznym koszcie trasy prowadź kolejkę w stronę celu.
    heap.push({ idx, cost, f: (cost + estimate) * (maxEstimate + 1) + estimate });
  };

  for (const [idx, { preferred }] of departures) {
    if (!goalBasins.has(basins[idx])) continue;
    const cost = preferred ? 0 : LANDING_PORT_PREFERENCE;
    costs[idx] = cost;
    parents[idx] = -1;
    enqueue(idx, cost, idx % width, Math.floor(idx / width));
  }

  while (heap.size > 0) {
    const current = heap.pop();
    if (current.cost !== costs[current.idx]) continue;
    if (goals.has(current.idx)) return traceLandingWaterPath(current.idx, parents, width);

    const x = current.idx % width;
    const y = Math.floor(current.idx / width);
    for (const [dx, dy] of LANDING_NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const next = ny * width + nx;
      if (!basins[next]) continue;
      const cost = current.cost + (dx && dy ? 14 : 10);
      if (cost >= costs[next]) continue;
      costs[next] = cost;
      parents[next] = current.idx;
      enqueue(next, cost, nx, ny);
    }
  }
  return null;
}

function traceLandingWaterPath(end, parents, width) {
  // Zapisuj tylko zmiany kierunku. Każdy połączony odcinek nadal biegnie po tych samych pikselach wody.
  const path = [];
  let previousDx;
  let previousDy;
  let index = end;
  while (parents[index] !== -1) {
    const parent = parents[index];
    const x = index % width;
    const y = Math.floor(index / width);
    const dx = parent % width - x;
    const dy = Math.floor(parent / width) - y;
    if (dx !== previousDx || dy !== previousDy) path.push({ x, y });
    previousDx = dx;
    previousDy = dy;
    index = parent;
  }
  path.push({ x: index % width, y: Math.floor(index / width) });
  if (path.length === 1) path.push({ ...path[0] });
  return { points: path.reverse(), start: index };
}

function planNavalLanding(sim, attacker, targetOwnerId, x, y, clickedWater) {
  const { width, height, mapData, ownerGrid } = sim;
  const waterMap = getLandingWaterMap(mapData.grid, width, height);
  const { departures, accessibleBasins, ports } = collectLandingDepartures(sim, attacker, waterMap);
  if (!departures.size) {
    return { ok: false, reason: 'no-coast', message: 'Brak dostępu do morza — zajmij wybrzeże, aby wysłać desant' };
  }

  const clickedBasin = clickedWater === null ? 0 : waterMap.basins[clickedWater];
  const target = Math.floor(y) * width + Math.floor(x);
  const landingCoast = findLandingShore(waterMap, ownerGrid, targetOwnerId, target, accessibleBasins, clickedBasin);
  if (!landingCoast.waters && !landingCoast.hasCoast) {
    return { ok: false, reason: 'no-landing-shore', message: 'Brak wybrzeża przy celu — kliknij bliżej brzegu' };
  }

  const path = landingCoast.waters?.length && findLandingWaterPath(waterMap, departures, landingCoast);
  if (!path) {
    return { ok: false, reason: 'no-water-route', message: 'Brak dostępu do tego akwenu — kliknij bliżej wybrzeża' };
  }

  const { land } = departures.get(path.start);
  const fromX = land % width;
  const fromY = Math.floor(land / width);
  const startBasin = waterMap.basins[path.start];
  const nearPort = ports.some(({ x: portX, y: portY, basins }) =>
    basins.has(startBasin) && (portX - fromX) ** 2 + (portY - fromY) ** 2 <= PORT_DEPARTURE_BONUS_RADIUS ** 2);
  return { ok: true, waterPath: path.points, landingCoast, nearPort };
}

export class NavalManager {
  constructor() {
    this.transports = [];
    this.tradeRoutes = [];
    this.tradeShips = [];
    this.defenseShips = [];
    this.routeKeys = new Set();
    this.routeQueue = [];
    this.queuedRouteKeys = new Set();
    this.nextTransportId = 1;
    this.nextRouteId = 1;
    this.nextTradeShipId = 1;
  }

  reset() {
    this.transports = [];
    this.tradeRoutes = [];
    this.tradeShips = [];
    this.defenseShips = [];
    this.routeKeys.clear();
    this.routeQueue = [];
    this.queuedRouteKeys.clear();
    this.nextTransportId = 1;
    this.nextRouteId = 1;
    this.nextTradeShipId = 1;
  }

  getMaxSeaTradeRange(mapWidth, mapHeight) {
    const maxDim = Math.max(mapWidth || 720, mapHeight || 370);
    return Math.max(160, Math.min(480, Math.round(maxDim * 0.48)));
  }

  countActiveTransportsForFaction(factionId) {
    let count = 0;
    for (let i = 0; i < this.transports.length; i += 1) {
      if (this.transports[i].ownerId === factionId) count += 1;
    }
    return count;
  }

  /**
   * Zwraca aktywne, nieodwrócone wrogie desanty płynące w stronę terytorium frakcji `factionId`.
   */
  getIncomingTransportsForFaction(factionId, sim) {
    if (!factionId || factionId <= 0) return [];
    const list = [];
    for (let i = 0; i < this.transports.length; i += 1) {
      const tr = this.transports[i];
      if (isTransportRetreating(tr)) continue;
      if (tr.targetOwnerId !== factionId || tr.ownerId === factionId) continue;
      if (sim && !this.isHostileShipForPatrol(sim, factionId, tr.ownerId)) continue;
      const speed = tr.speed * SHIP_PACE_MULT * (sim?.season?.shipSpeed ?? 1);
      const etaSec = Math.max(1, Math.ceil((tr.totalLen - tr.distance) / Math.max(1, speed)));
      const radarDetected = Boolean(sim?.isShipDetectedByRadar(factionId, tr.ownerId, tr.x, tr.y));
      if (sim && etaSec > INCOMING_TRANSPORT_ALERT_SEC && !radarDetected) continue;
      list.push({
        id: tr.id,
        ownerId: tr.ownerId,
        troops: tr.troops,
        x: tr.x,
        y: tr.y,
        targetLandX: tr.targetLandX,
        targetLandY: tr.targetLandY,
        etaSec,
        radarDetected,
        colorHex: tr.colorHex,
      });
    }
    list.sort((a, b) => a.etaSec - b.etaSec);
    return list;
  }

  /**
   * Wysyła Statek Transportowy z wybraną liczbą wojska na wybrzeże celu po drugiej stronie wody.
   */
  launchTransport(sim, attacker, targetOwnerId, clickX, clickY, troops, clickedWater = null) {
    if (!sim || !sim.mapData || !attacker) {
      return { ok: false, reason: 'invalid', message: 'Nie można wysłać desantu' };
    }
    if (targetOwnerId > 0 && sim.diplomacy?.isAllied(attacker.id, targetOwnerId, sim.elapsedSeconds)) {
      return { ok: false, reason: 'allied', message: 'Nie możesz wysłać desantu na terytorium sojusznika' };
    }
    if (this.countActiveTransportsForFaction(attacker.id) >= MAX_TRANSPORTS_PER_FACTION) {
      return {
        ok: false,
        reason: 'max-transports',
        message: `Limit aktywnych desantów morskich: maks. ${MAX_TRANSPORTS_PER_FACTION} statki naraz`,
      };
    }
    let route;
    try {
      route = planNavalLanding(sim, attacker, targetOwnerId, clickX, clickY, clickedWater);
    } catch (error) {
      console.error('Nie udało się wyznaczyć trasy desantu.', error);
      return { ok: false, reason: 'invalid', message: 'Nie udało się wyznaczyć trasy desantu' };
    }
    if (!route.ok) return route;

    const { waterPath, landingCoast, nearPort } = route;
    const { cumLens, totalLen } = buildPolylineMetrics(waterPath);
    const speed = TRANSPORT_BASE_SPEED * (nearPort ? PORT_SPEED_BONUS_MULT : 1.0);
    const targetFaction = targetOwnerId > 0 ? sim.factions.get(targetOwnerId) : null;
    const p0 = waterPath[0];
    const p1 = waterPath[1] || p0;

    const transport = {
      id: this.nextTransportId++,
      ownerId: attacker.id,
      targetOwnerId,
      targetLabel: targetFaction ? targetFaction.name : 'Wybrzeże neutralne',
      troops: Math.floor(troops),
      initialTroops: Math.floor(troops),
      points: waterPath,
      cumLens,
      totalLen,
      distance: 0,
      speed,
      fromPort: nearPort,
      x: p0.x,
      y: p0.y,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
      targetLandX: landingCoast.x,
      targetLandY: landingCoast.y,
      colorHex: attacker.colorHex,
      retreating: false,
      returning: false,
      refundRatio: NAVAL_CANCEL_REFUND_RATIO,
    };

    this.transports.push(transport);
    return { ok: true, transport };
  }

  /**
   * Anuluje płynący desant morski: statek fizycznie zawraca po swojej trasie do wybrzeża startowego
   * i zwraca wojsko dopiero po dopłynięciu do brzegu.
   */
  cancelTransport(sim, transportId, { fullRefund = false } = {}) {
    try {
      const tr = this.transports.find((t) => t.id === transportId);
      if (!tr) return { ok: false, refunded: 0 };
      if (!isTransportRetreating(tr)) {
        tr.refundRatio = fullRefund ? 1.0 : NAVAL_CANCEL_REFUND_RATIO;
        tr.angle += Math.PI;
      }
      tr.retreating = true;
      tr.returning = true;
      return { ok: true, returning: true, refunded: 0, transport: tr };
    } catch (error) {
      console.error('Nie udało się zawrócić desantu.', error);
      return { ok: false, refunded: 0 };
    }
  }

  getTransportLandingOwner(sim, transport) {
    const x = Math.max(0, Math.min(sim.width - 1, Math.round(transport.targetLandX)));
    const y = Math.max(0, Math.min(sim.height - 1, Math.round(transport.targetLandY)));
    return sim.ownerGrid?.[y * sim.width + x];
  }

  hasAlliedTransportTarget(sim, transport) {
    const isAllied = (targetId) => targetId > 0 && targetId !== transport.ownerId &&
      sim.diplomacy.isAllied(transport.ownerId, targetId, sim.elapsedSeconds);
    return isAllied(transport.targetOwnerId) || isAllied(this.getTransportLandingOwner(sim, transport));
  }

  returnTransportIfAllied(sim, transport) {
    if (isTransportRetreating(transport) || !this.hasAlliedTransportTarget(sim, transport)) return false;
    try {
      this.cancelTransport(sim, transport.id, { fullRefund: true });
    } catch (error) {
      console.error('Nie udało się zawrócić desantu na sojusznika.', error);
    }
    return true;
  }

  returnMutualTransports(sim, idA, idB, truce = false) {
    for (const transport of this.transports) {
      const allyId = transport.ownerId === idA ? idB : transport.ownerId === idB ? idA : null;
      if (allyId !== null && !isTransportRetreating(transport) && (
        transport.targetOwnerId === allyId || this.getTransportLandingOwner(sim, transport) === allyId
      )) {
        if (truce) this.cancelTransport(sim, transport.id, { fullRefund: true });
        else this.returnTransportIfAllied(sim, transport);
      }
    }
  }

  rerouteTransportReturn(sim, transport, owner) {
    const { grid } = sim.mapData;
    const home = transport.points[0];
    const { width, height } = sim;
    if (LANDING_NEIGHBORS.some(([dx, dy]) => {
      const x = home.x + dx;
      const y = home.y + dy;
      return x >= 0 && x < width && y >= 0 && y < height && sim.ownerGrid[y * width + x] === owner.id;
    })) return true;

    const water = findNearestWaterCell(grid, width, height, transport.x, transport.y, 2);
    if (!water) return false;
    const waterMap = getLandingWaterMap(grid, width, height);
    const { departures, accessibleBasins } = collectLandingDepartures(sim, owner, waterMap);
    const target = water.y * width + water.x;
    if (!accessibleBasins.has(waterMap.basins[target])) return false;
    const route = findLandingWaterPath(waterMap, departures, { ...water, waters: [target] });
    if (!route) return false;
    transport.points = route.points;
    const { cumLens, totalLen } = buildPolylineMetrics(route.points);
    transport.cumLens = cumLens;
    transport.totalLen = totalLen;
    transport.distance = totalLen;
    return true;
  }

  completeTransportReturn(sim, tr) {
    const owner = sim.factions.get(tr.ownerId);
    const ratio = Number.isFinite(tr.refundRatio) ? tr.refundRatio : NAVAL_CANCEL_REFUND_RATIO;
    const refunded = Math.max(0, Math.floor(tr.troops * ratio));
    if (owner && owner.tileCount > 0 && refunded > 0) {
      owner.soldiers = Math.min(
        Math.max(owner.maxSoldiers, owner.soldiers + refunded),
        owner.soldiers + refunded
      );
      owner.troops = owner.soldiers;
      sim.recomputeFactionStats(owner);
      if (owner.id === sim.playerId) {
        const p0 = tr.points[0] || { x: tr.x, y: tr.y };
        sim.pushFloatingText(p0.x, p0.y, `+${refunded} ⚓`, '#7dd3fc');
      }
    }
    return refunded;
  }

  // --- Porty i Handel Morski ---

  makePortPairKey(idA, idB) {
    return idA < idB ? `${idA}<->${idB}` : `${idB}<->${idA}`;
  }

  countPortRoutes(portId) {
    let count = 0;
    for (let i = 0; i < this.tradeRoutes.length; i += 1) {
      const r = this.tradeRoutes[i];
      if (r.portAId === portId || r.portBId === portId) count += 1;
    }
    return count;
  }

  collectAllPorts(sim) {
    const list = [];
    for (const faction of sim.factions.values()) {
      if (faction.tileCount <= 0 || !faction.ports || faction.ports.length === 0) continue;
      for (let i = 0; i < faction.ports.length; i += 1) {
        const p = faction.ports[i];
        list.push({ port: p, ownerId: faction.id, faction });
      }
    }
    return list;
  }

  /**
   * Kolejkuje trasy handlu morskiego (maks. 2 A-star/tick) pomiędzy nowym Portem a pobliskimi Portami
   * (własnymi oraz przyjaznych/neutralnych Nacji, z pominięciem wrogów w stanie wojny).
   */
  onPortBuilt(sim, ownerFaction, port, partnerId = null) {
    if (!sim || !sim.mapData || !port || !ownerFaction) return 0;
    if (partnerId === null) {
      try {
        sim.railways?.connectPort?.(sim, ownerFaction, port);
      } catch (error) {
        console.error('Nie udało się podłączyć Portu do kolei.', error);
      }
    }
    const maxRange = this.getMaxSeaTradeRange(sim.width, sim.height);
    const maxRangeSq = maxRange * maxRange;
    const minDistSq = 24 * 24;

    const allPorts = this.collectAllPorts(sim);
    const candidates = [];

    for (let i = 0; i < allPorts.length; i += 1) {
      const other = allPorts[i];
      if (other.port.id === port.id) continue;
      if (partnerId !== null && other.ownerId !== partnerId) continue;

      const dx = other.port.x - port.x;
      const dy = other.port.y - port.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq || distSq > maxRangeSq) continue;

      const pairKey = this.makePortPairKey(port.id, other.port.id);
      if (this.routeKeys.has(pairKey) || this.queuedRouteKeys.has(pairKey)) continue;

      const isAllied =
        other.ownerId !== ownerFaction.id &&
        sim.diplomacy.isAllied(ownerFaction.id, other.ownerId, sim.elapsedSeconds);
      const isInternational = other.ownerId !== ownerFaction.id;
      const blocked = isFactionTradeBlocked(sim, ownerFaction.id, other.ownerId);
      const priority = Math.sqrt(distSq) * (isAllied ? 0.72 : isInternational ? 0.88 : 1.0) +
        (blocked ? maxRange : 0);
      candidates.push({ other, pairKey, priority });
    }

    candidates.sort((a, b) => a.priority - b.priority);

    let enqueued = 0;
    const maxTry = Math.min(candidates.length, 6);
    for (let i = 0; i < maxTry; i += 1) {
      const cand = candidates[i];
      this.queuedRouteKeys.add(cand.pairKey);
      this.routeQueue.push({
        pairKey: cand.pairKey,
        portAId: port.id,
        ownerAId: ownerFaction.id,
        ax: port.x,
        ay: port.y,
        portBId: cand.other.port.id,
        ownerBId: cand.other.ownerId,
        bx: cand.other.port.x,
        by: cand.other.port.y,
      });
      enqueued += 1;
    }

    return enqueued;
  }

  removeTradeRouteAt(index) {
    const [route] = this.tradeRoutes.splice(index, 1);
    this.routeKeys.delete(route.pairKey);
    for (let i = this.tradeShips.length - 1; i >= 0; i -= 1) {
      if (this.tradeShips[i].routeId === route.id) this.tradeShips.splice(i, 1);
    }
  }

  stopBlockedTradeRoutes(sim) {
    for (let i = this.tradeRoutes.length - 1; i >= 0; i -= 1) {
      const route = this.tradeRoutes[i];
      if (isFactionTradeBlocked(sim, route.ownerAId, route.ownerBId)) this.suspendTradeRouteAt(i);
    }
  }

  suspendTradeRouteAt(index) {
    const { pairKey, portAId, ownerAId, ax, ay, portBId, ownerBId, bx, by } = this.tradeRoutes[index];
    this.removeTradeRouteAt(index);
    if (!this.queuedRouteKeys.has(pairKey)) {
      this.queuedRouteKeys.add(pairKey);
      this.routeQueue.push({ pairKey, portAId, ownerAId, ax, ay, portBId, ownerBId, bx, by });
    }
  }

  reconnectTradeBetween(sim, idA, idB) {
    const faction = sim.factions.get(idA);
    if (!faction || faction.tileCount <= 0) return;
    for (const port of faction.ports || []) this.onPortBuilt(sim, faction, port, idB);
  }

  removePort(portId) {
    this.defenseShips = this.defenseShips.filter((ship) => ship.portId !== portId);
    for (let i = this.routeQueue.length - 1; i >= 0; i -= 1) {
      const job = this.routeQueue[i];
      if (job.portAId === portId || job.portBId === portId) {
        this.queuedRouteKeys.delete(job.pairKey);
        this.routeQueue.splice(i, 1);
      }
    }

    const removedRouteIds = new Set();
    for (let i = this.tradeRoutes.length - 1; i >= 0; i -= 1) {
      const r = this.tradeRoutes[i];
      if (r.portAId === portId || r.portBId === portId) {
        removedRouteIds.add(r.id);
        this.routeKeys.delete(r.pairKey);
        this.tradeRoutes.splice(i, 1);
      }
    }

    if (removedRouteIds.size > 0) {
      for (let i = this.tradeShips.length - 1; i >= 0; i -= 1) {
        if (removedRouteIds.has(this.tradeShips[i].routeId)) {
          this.tradeShips.splice(i, 1);
        }
      }
    }
  }

  removeFactionNaval(factionId) {
    this.defenseShips = this.defenseShips.filter((ship) => ship.ownerId !== factionId);
    for (let i = this.transports.length - 1; i >= 0; i -= 1) {
      if (this.transports[i].ownerId === factionId) {
        this.transports.splice(i, 1);
      }
    }
    const removedRouteIds = new Set();
    for (let i = this.tradeRoutes.length - 1; i >= 0; i -= 1) {
      const r = this.tradeRoutes[i];
      if (r.ownerAId === factionId || r.ownerBId === factionId) {
        removedRouteIds.add(r.id);
        this.routeKeys.delete(r.pairKey);
        this.tradeRoutes.splice(i, 1);
      }
    }
    for (let i = this.tradeShips.length - 1; i >= 0; i -= 1) {
      if (removedRouteIds.has(this.tradeShips[i].routeId)) {
        this.tradeShips.splice(i, 1);
      }
    }
  }

  /**
   * Przetwarza najwyżej `MAX_WATER_ASTAR_PER_TICK` (domyślnie 2) zakolejkowanych tras morskich na tick.
   */
  processRouteQueue(sim, maxJobs = MAX_WATER_ASTAR_PER_TICK) {
    if (!sim || !sim.mapData || this.routeQueue.length === 0) return 0;
    let processed = 0;
    let created = 0;

    let remaining = Math.min(this.routeQueue.length, maxJobs * 4);
    while (remaining-- > 0 && processed < maxJobs) {
      const job = this.routeQueue.shift();
      if (!job) break;
      this.queuedRouteKeys.delete(job.pairKey);

      if (this.routeKeys.has(job.pairKey)) continue;
      if (
        this.countPortRoutes(job.portAId) >= MAX_TRADE_ROUTES_PER_PORT ||
        this.countPortRoutes(job.portBId) >= MAX_TRADE_ROUTES_PER_PORT
      ) {
        continue;
      }

      const facA = sim.factions.get(job.ownerAId);
      const facB = sim.factions.get(job.ownerBId);
      if (!facA || facA.tileCount <= 0 || !facB || facB.tileCount <= 0) continue;
      if (!facA.ports?.some((p) => p.id === job.portAId)) continue;
      if (!facB.ports?.some((p) => p.id === job.portBId)) continue;

      if (isFactionTradeBlocked(sim, facA.id, facB.id)) {
        this.routeQueue.push(job);
        this.queuedRouteKeys.add(job.pairKey);
        continue;
      }

      processed += 1;
      const path = findWaterPath(
        sim.mapData.grid,
        sim.width,
        sim.height,
        job.ax,
        job.ay,
        job.bx,
        job.by,
        1800
      );
      if (!path || path.length < 2) continue;

      const { cumLens, totalLen } = buildPolylineMetrics(path);
      const maxRouteLen = this.getMaxSeaTradeRange(sim.width, sim.height) * 2.0;
      if (totalLen > maxRouteLen) continue;

      const route = {
        id: this.nextRouteId++,
        pairKey: job.pairKey,
        portAId: job.portAId,
        portBId: job.portBId,
        ownerAId: facA.id,
        ownerBId: facB.id,
        ax: job.ax,
        ay: job.ay,
        bx: job.bx,
        by: job.by,
        points: path,
        cumLens,
        totalLen,
        nextDispatchAt: sim.elapsedSeconds + 1.5,
      };
      this.tradeRoutes.push(route);
      this.routeKeys.add(job.pairKey);
      this.spawnTradeShipOnRoute(route, sim.elapsedSeconds);
      created += 1;
    }

    return created;
  }

  spawnTradeShipOnRoute(route, nowSec) {
    // Maks. 1 aktywny statek handlowy na parę portów
    if (this.tradeShips.some((s) => s.routeId === route.id)) return null;
    const p0 = route.points[0];
    const p1 = route.points[1] || p0;
    const ship = {
      id: this.nextTradeShipId++,
      routeId: route.id,
      ownerFactionId: route.ownerAId,
      distance: 0,
      direction: 1,
      speed: TRADE_SHIP_SPEED,
      x: p0.x,
      y: p0.y,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
    };
    this.tradeShips.push(ship);
    route.nextDispatchAt = nowSec + TRADE_SHIP_DISPATCH_DELAY;
    return ship;
  }

  step(sim, tickDt, playerId, runSubsystem = (_name, step) => step(), refreshTrade = true) {
    runSubsystem('Trasy handlowe', () => {
      if (this.routeQueue.length > 0) {
        this.processRouteQueue(sim, MAX_WATER_ASTAR_PER_TICK);
      }
    });
    runSubsystem('Statki transportowe', () => this.stepTransports(sim, tickDt));
    runSubsystem('Handel morski', () => this.stepTradeShips(sim, tickDt, playerId, refreshTrade));
  }

  stepTransports(sim, tickDt) {
    const movementDt = tickDt * SHIP_PACE_MULT * (sim.season?.shipSpeed ?? 1);
    for (let i = this.transports.length - 1; i >= 0; i -= 1) {
      const tr = this.transports[i];
      const owner = sim.factions.get(tr.ownerId);
      if (!owner || owner.tileCount <= 0) {
        this.transports.splice(i, 1);
        continue;
      }

      if (this.returnTransportIfAllied(sim, tr)) continue;

      if (isTransportRetreating(tr)) {
        try {
          if (!this.rerouteTransportReturn(sim, tr, owner)) {
            this.transports.splice(i, 1);
            this.completeTransportReturn(sim, tr);
            continue;
          }
        } catch (error) {
          console.error('Nie udało się przeliczyć trasy powrotnej desantu.', error);
        }
        tr.distance -= tr.speed * movementDt;
        if (tr.distance <= 0) {
          this.transports.splice(i, 1);
          this.completeTransportReturn(sim, tr);
          continue;
        }
        const pose = samplePolyline(tr.points, tr.cumLens, tr.totalLen, tr.distance);
        tr.x = pose.x;
        tr.y = pose.y;
        tr.angle = pose.angle + Math.PI;
        continue;
      }

      tr.distance += tr.speed * movementDt;
      if (tr.distance >= tr.totalLen) {
        this.transports.splice(i, 1);
        sim.executeNavalBeachhead(tr);
        continue;
      }

      const pose = samplePolyline(tr.points, tr.cumLens, tr.totalLen, tr.distance);
      tr.x = pose.x;
      tr.y = pose.y;
      tr.angle = pose.angle;
    }
  }

  isHostileShipForPatrol(sim, patrolOwnerId, shipOwnerId) {
    return shipOwnerId > 0 && shipOwnerId !== patrolOwnerId &&
      !sim.diplomacy.isAllied(patrolOwnerId, shipOwnerId, sim.elapsedSeconds);
  }

  findPatrolTransport(sim, ownerId, x, y, radius) {
    let nearest = null;
    let nearestDistSq = radius ** 2;
    for (const transport of this.transports) {
      if (!this.isHostileShipForPatrol(sim, ownerId, transport.ownerId) ||
          !(sim.factions.get(transport.ownerId)?.tileCount > 0)) continue;
      const distSq = (transport.x - x) ** 2 + (transport.y - y) ** 2;
      if (distSq <= nearestDistSq) {
        nearest = transport;
        nearestDistSq = distSq;
      }
    }
    return nearest;
  }

  sinkPatrolTransport(transport) {
    const index = this.transports.indexOf(transport);
    if (index < 0) return false;
    this.transports.splice(index, 1);
    return true;
  }

  getDefenseShipPort(sim, ownerId, portId) {
    const port = sim.factions.get(ownerId)?.ports.find((item) => item.id === portId);
    return port && sim.getFactionAt(port.x, port.y)?.id === ownerId ? port : null;
  }

  getDefenseShipCost(portId) {
    const count = this.defenseShips.filter((ship) => ship.portId === portId).length;
    const cost = DEFENSE_SHIP_COST + (DEFENSE_SHIP_MAX_COST - DEFENSE_SHIP_COST) * Math.min(1, count / (MAX_SHIPS_PER_PORT - 1));
    return { count, cost };
  }

  getDefenseShipBuild(sim, ownerId, portId) {
    const port = this.getDefenseShipPort(sim, ownerId, portId);
    if (!sim.active || sim.hasMatchEnded() || !port) {
      return { ok: false, message: 'Wskaż własny Port' };
    }
    const owner = sim.factions.get(ownerId);
    const { count, cost } = this.getDefenseShipCost(port.id);
    if (!sim.getMilitaryBaseUnlocks(owner).canBuildDefenseShips) {
      return { ok: false, cost, message: 'Wymagana Baza wojskowa' };
    }
    if (count >= MAX_SHIPS_PER_PORT) return { ok: false, cost, message: 'Limit okrętów w tym Porcie' };
    if (owner.gold < cost) return { ok: false, cost, message: 'Za mało złota' };
    return { ok: true, port, owner, count, cost };
  }

  buildDefenseShip(sim, ownerId, portId) {
    try {
      const build = this.getDefenseShipBuild(sim, ownerId, portId);
      if (!build.ok) return build;
      const { owner, port, cost } = build;
      const mooring = findNearestWaterCell(sim.mapData.grid, sim.width, sim.height, port.x, port.y, PORT_COAST_RADIUS + 1);
      if (!mooring) return { ok: false, message: 'Port nie ma dostępu do wody' };
      const ship = { ownerId, portId, x: mooring.x, y: mooring.y, angle: 0,
        mode: 'docked', points: [], distance: 0, scanElapsed: 0 };
      this.defenseShips.push(ship);
      owner.gold -= cost;
      return { ok: true, ship };
    } catch (error) {
      console.error('Nie udało się zbudować okrętu.', error);
      return { ok: false, message: 'Nie udało się zbudować okrętu' };
    }
  }

  isDefenseShipStation(sim, ownerId, x, y) {
    const { width, height, mapData } = sim;
    if (!mapData?.grid || !Number.isInteger(x) || !Number.isInteger(y) ||
        x < 0 || y < 0 || x >= width || y >= height || mapData.grid[y * width + x] !== TERRAIN.WATER) return false;
    return sim.factions.get(ownerId)?.ports.some((port) =>
      (port.x - x) ** 2 + (port.y - y) ** 2 <= DEFENSE_PATROL_REACH ** 2 &&
      this.getDefenseShipPort(sim, ownerId, port.id)) ?? false;
  }

  buildPatrolCourse(sim, anchor) {
    const { width, height } = sim;
    const { grid } = sim.mapData;
    const points = [anchor];
    for (const [dx, dy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
      const previous = points.at(-1);
      for (let distance = DEFENSE_PATROL_LEG; distance >= 3; distance -= 3) {
        const x = anchor.x + dx * distance;
        const y = anchor.y + dy * distance;
        if (x < 0 || y < 0 || x >= width || y >= height ||
            !segmentStaysOnWater(grid, width, height, previous.x, previous.y, x, y) ||
            !segmentStaysOnWater(grid, width, height, x, y, anchor.x, anchor.y)) continue;
        points.push({ x, y });
        break;
      }
    }
    if (points.length < 2) return null;
    points.push(anchor);
    return { points, ...buildPolylineMetrics(points) };
  }

  getDefenseShipDeployment(sim, ownerId, x, y) {
    if (!sim.active || sim.hasMatchEnded() || !this.isDefenseShipStation(sim, ownerId, x, y)) {
      return { ok: false, message: 'Wskaż wodę w zasięgu własnego Portu' };
    }
    const ships = this.defenseShips.filter((ship) => ship.ownerId === ownerId && ship.mode === 'docked' &&
      (ship.x - x) ** 2 + (ship.y - y) ** 2 <= DEFENSE_PATROL_REACH ** 2 &&
      this.getDefenseShipPort(sim, ownerId, ship.portId));
    if (ships.length === 0) return { ok: false, message: 'Zbuduj okręt w Porcie (PPM)' };
    if (!(sim.factions.get(ownerId)?.gold > 0)) return { ok: false, message: 'Brak złota na utrzymanie okrętu' };
    return { ok: true, ships };
  }

  deployDefenseShip(sim, ownerId, x, y) {
    try {
      const deployment = this.getDefenseShipDeployment(sim, ownerId, x, y);
      if (!deployment.ok) return deployment;
      const { grid } = sim.mapData;
      const { width, height } = sim;
      const distanceSq = (ship) => (ship.x - x) ** 2 + (ship.y - y) ** 2;
      deployment.ships.sort((a, b) => distanceSq(a) - distanceSq(b));
      for (const ship of deployment.ships) {
        const points = findWaterPath(grid, width, height, ship.x, ship.y, x, y);
        if (!points || points.length < 2 || !points.slice(1).every((point, i) =>
          segmentStaysOnWater(grid, width, height, points[i].x, points[i].y, point.x, point.y))) continue;
        const patrol = this.buildPatrolCourse(sim, points.at(-1));
        Object.assign(ship, { points, ...buildPolylineMetrics(points), patrol, patrolDistance: 0,
          distance: 0, scanElapsed: 0, mode: 'outbound' });
        return { ok: true, ship };
      }
      return { ok: false, message: 'Brak drogi wodnej z Portu' };
    } catch (error) {
      console.error('Nie udało się rozstawić okrętu.', error);
      return { ok: false, message: 'Nie udało się rozstawić okrętu' };
    }
  }

  stepDefenseShips(sim, tickDt) {
    const upkeep = DEFENSE_SHIP_UPKEEP * tickDt;
    const travel = TRANSPORT_BASE_SPEED * tickDt * SHIP_PACE_MULT * (sim.season?.shipSpeed ?? 1);
    for (let i = this.defenseShips.length - 1; i >= 0; i -= 1) {
      const ship = this.defenseShips[i];
      if (!this.getDefenseShipPort(sim, ship.ownerId, ship.portId)) {
        this.defenseShips.splice(i, 1);
        continue;
      }
      if (ship.mode === 'docked') continue;
      const faction = sim.factions.get(ship.ownerId);
      if (ship.mode !== 'returning') {
        if (faction.gold < upkeep) ship.mode = 'returning';
        else faction.gold -= upkeep;
      }
      if (ship.mode === 'returning' && ship.patrolDistance > 0) {
        ship.patrolDistance = Math.max(0, ship.patrolDistance - travel * DEFENSE_PATROL_SPEED_MULT);
        const { points, cumLens, totalLen } = ship.patrol;
        Object.assign(ship, samplePolyline(points, cumLens, totalLen, ship.patrolDistance));
        ship.angle += Math.PI;
        continue;
      }
      if (ship.mode === 'returning' || ship.mode === 'outbound') {
        const returning = ship.mode === 'returning';
        ship.distance = returning ? Math.max(0, ship.distance - travel) : Math.min(ship.totalLen, ship.distance + travel);
        const pose = samplePolyline(ship.points, ship.cumLens, ship.totalLen, ship.distance);
        Object.assign(ship, pose);
        if (returning) {
          ship.angle += Math.PI;
          if (ship.distance === 0) Object.assign(ship, { mode: 'docked', points: [], cumLens: null, totalLen: 0, scanElapsed: 0, patrol: null, patrolDistance: 0 });
        } else if (ship.distance === ship.totalLen) {
          Object.assign(ship, ship.points.at(-1), { mode: 'stationed' });
        }
        continue;
      }

      if (ship.patrol === undefined) ship.patrol = this.buildPatrolCourse(sim, ship.points.at(-1) ?? ship);
      if (ship.patrol?.totalLen > 0) {
        const { points, cumLens, totalLen } = ship.patrol;
        ship.patrolDistance = ((ship.patrolDistance ?? 0) + travel * DEFENSE_PATROL_SPEED_MULT) % totalLen;
        Object.assign(ship, samplePolyline(points, cumLens, totalLen, ship.patrolDistance));
      }
      ship.scanElapsed += tickDt;
      if (ship.scanElapsed + 1e-9 < 1) continue;
      ship.scanElapsed = Math.max(0, ship.scanElapsed - 1);
      this.tryDefenseShipInterception(sim, ship);
    }
  }

  tryDefenseShipInterception(sim, ship) {
    const { ownerId, x, y } = ship;
    const now = sim.elapsedSeconds;
    const { grid } = sim.mapData;
    const { width, height } = sim;
    const atWar = (id) => sim.diplomacy.getRelation(ownerId, id).status === 'war';
    const allied = (id) => id === ownerId || sim.diplomacy.isAllied(ownerId, id, now);
    const reachable = (target) => (target.x - x) ** 2 + (target.y - y) ** 2 <= DEFENSE_SHIP_RADIUS ** 2 &&
      segmentStaysOnWater(grid, width, height, x, y, target.x, target.y);

    let transport = null;
    let closest = Infinity;
    for (const candidate of this.transports) {
      if (candidate.retreating || allied(candidate.ownerId) ||
          (!atWar(candidate.ownerId) && !allied(candidate.targetOwnerId)) || !reachable(candidate)) continue;
      const distance = (candidate.x - x) ** 2 + (candidate.y - y) ** 2;
      if (distance < closest) {
        transport = candidate;
        closest = distance;
      }
    }

    let trade = null;
    let tradeRoute = null;
    if (!transport) {
      for (const candidate of this.tradeShips) {
        if (allied(candidate.ownerFactionId) || !atWar(candidate.ownerFactionId) || !reachable(candidate)) continue;
        const route = this.tradeRoutes.find((item) => item.id === candidate.routeId);
        if (!route || allied(candidate.direction === 1 ? route.ownerBId : route.ownerAId)) continue;
        const distance = (candidate.x - x) ** 2 + (candidate.y - y) ** 2;
        if (distance < closest) {
          closest = distance;
          trade = candidate;
          tradeRoute = route;
        }
      }
    }

    if ((!transport && !trade) || sim.rng() >= DEFENSE_SHIP_SINK_CHANCE) return;
    const targetOwnerId = transport?.ownerId ?? trade.ownerFactionId;
    const targetLabel = transport ? 'transport' : 'statek handlowy';
    if (transport) this.sinkPatrolTransport(transport);
    else {
      this.tradeShips.splice(this.tradeShips.indexOf(trade), 1);
      tradeRoute.nextDispatchAt = Math.max(tradeRoute.nextDispatchAt, now + TRADE_SHIP_DISPATCH_DELAY);
    }
    if (sim.factions.get(ownerId)?.isHuman) sim.pushEvent(`⚓ Zatopiono wrogi ${targetLabel}.`, 'info', [ownerId]);
    if (sim.factions.get(targetOwnerId)?.isHuman) {
      sim.pushEvent(`⚓ Wrogi okręt zatopił twój ${targetLabel}.`, 'warning', [targetOwnerId]);
    }
  }

  importDefenseShips(records, sim) {
    if (!Array.isArray(records)) return;
    for (const ship of records) {
      try {
        if (!Number.isInteger(ship?.ownerId) || typeof ship.portId !== 'string' ||
            !['docked', 'outbound', 'stationed', 'returning'].includes(ship.mode) ||
            ![ship.x, ship.y, ship.angle, ship.distance, ship.scanElapsed].every(Number.isFinite) ||
            ship.distance < 0 || ship.scanElapsed < 0 || ship.scanElapsed >= 1 ||
            (sim && !this.getDefenseShipPort(sim, ship.ownerId, ship.portId)) ||
            this.defenseShips.filter((item) => item.portId === ship.portId).length >= MAX_SHIPS_PER_PORT) continue;
        if (ship.mode === 'docked') {
          this.defenseShips.push({ ...ship, points: [], patrol: null, patrolDistance: 0 });
          continue;
        }
        if (!Array.isArray(ship.points) || ship.points.length < 2 ||
            !ship.points.every((point) => Number.isInteger(point?.x) && Number.isInteger(point?.y))) continue;
        const points = ship.points.map((point) => ({ ...point }));
        if (sim && !points.slice(1).every((point, i) => segmentStaysOnWater(sim.mapData.grid, sim.width, sim.height,
          points[i].x, points[i].y, point.x, point.y))) continue;
        const metrics = buildPolylineMetrics(points);
        if (ship.distance > metrics.totalLen) continue;
        const patrol = sim ? this.buildPatrolCourse(sim, points.at(-1)) : null;
        const patrolDistance = Number.isFinite(ship.patrolDistance) && ship.patrolDistance > 0 && patrol?.totalLen
          ? Math.min(ship.patrolDistance, patrol.totalLen) : 0;
        this.defenseShips.push({ ...ship, points, ...metrics, patrol, patrolDistance });
      } catch (error) {
        console.error('Nie udało się wczytać okrętu obronnego.', error);
      }
    }
  }

  hasTradePorts(sim, route) {
    const facA = sim.factions.get(route.ownerAId);
    const facB = sim.factions.get(route.ownerBId);
    return facA?.tileCount > 0 && facB?.tileCount > 0 &&
      facA.ports?.some((port) => port.id === route.portAId) &&
      facB.ports?.some((port) => port.id === route.portBId);
  }

  stepTradeShips(sim, tickDt, playerId, refreshTrade = true) {
    if (this.tradeRoutes.length === 0) return;
    const nowSec = sim.elapsedSeconds;

    for (let i = this.tradeRoutes.length - 1; i >= 0; i -= 1) {
      const route = this.tradeRoutes[i];
      if (!refreshTrade && nowSec < route.nextDispatchAt) continue;

      if (!this.hasTradePorts(sim, route)) {
        this.removeTradeRouteAt(i);
        continue;
      }
      if (isFactionTradeBlocked(sim, route.ownerAId, route.ownerBId)) {
        this.suspendTradeRouteAt(i);
        continue;
      }

      if (nowSec >= route.nextDispatchAt) {
        this.spawnTradeShipOnRoute(route, nowSec);
      }
    }

    const movementDt = tickDt * SHIP_PACE_MULT * (sim.season?.shipSpeed ?? 1);
    for (let i = this.tradeShips.length - 1; i >= 0; i -= 1) {
      const ship = this.tradeShips[i];
      const route = this.tradeRoutes.find((r) => r.id === ship.routeId);
      if (!route) {
        this.tradeShips.splice(i, 1);
        continue;
      }

      ship.distance += ship.speed * movementDt * ship.direction;

      if (ship.direction === 1 && ship.distance >= route.totalLen) {
        this.handleTradeArrival(sim, route, 'B', playerId);
        ship.distance = route.totalLen;
        ship.direction = -1;
        ship.ownerFactionId = route.ownerBId;
      } else if (ship.direction === -1 && ship.distance <= 0) {
        this.handleTradeArrival(sim, route, 'A', playerId);
        this.tradeShips.splice(i, 1);
        route.nextDispatchAt = nowSec + 8.5 + Math.min(5.5, route.totalLen * 0.02);
        continue;
      }

      const pose = samplePolyline(route.points, route.cumLens, route.totalLen, ship.distance);
      ship.x = pose.x;
      ship.y = pose.y;
      ship.angle = ship.direction === 1 ? pose.angle : pose.angle + Math.PI;
    }
  }

  handleTradeArrival(sim, route, destEnd, playerId) {
    if (!this.hasTradePorts(sim, route)) return;
    const senderId = destEnd === 'B' ? route.ownerAId : route.ownerBId;
    const receiverId = destEnd === 'B' ? route.ownerBId : route.ownerAId;
    const destX = destEnd === 'B' ? route.bx : route.ax;
    const destY = destEnd === 'B' ? route.by : route.ay;

    const sender = sim.factions.get(senderId);
    const receiver = sim.factions.get(receiverId);
    if (!sender || sender.tileCount <= 0) return;

    const isInternational = receiverId !== senderId;
    if (isInternational && isFactionTradeBlocked(sim, senderId, receiverId)) return;
    const isAllied =
      isInternational && sim.diplomacy.isAllied(senderId, receiverId, sim.elapsedSeconds);
    const mods = getTechModifiers(sender.techs);

    const cityBonuses =
      typeof sim.getFactionCityBonuses === 'function'
        ? sim.getFactionCityBonuses(sender)
        : { goldPct: 0, tradePct: 0 };

    const goldEarned = computeTradeShipGold({
      isInternational,
      isAllied,
      workers: sender.workers,
      workerGoldMult: mods.workerGoldMult * (1 + (cityBonuses.goldPct || 0)),
      tradeBonusMult: 1 + (cityBonuses.tradePct || 0),
      hasOwnCapital: Boolean(sender.capital),
      routeLength: route.totalLen,
    }) * (sim.season?.seaTradeIncome ?? 1);

    sender.gold += goldEarned;
    sim.recordGoldEarned?.(sender, goldEarned);
    if (sender.id === playerId) {
      const color = isAllied ? '#86efac' : isInternational ? '#fde047' : '#7dd3fc';
      sim.pushFloatingText(destX, destY, `+${Math.round(goldEarned)}`, color);
    }

    if (isInternational && receiver && receiver.tileCount > 0) {
      const partnerCut = Math.round(goldEarned * (isAllied ? 0.42 : 0.25));
      receiver.gold += partnerCut;
      sim.recordGoldEarned?.(receiver, partnerCut);
      if (receiver.id === playerId && partnerCut >= 6) {
        sim.pushFloatingText(destX, destY, `+${partnerCut}`, '#86efac');
      }
    }
    if (receiver?.tileCount > 0) {
      const portId = destEnd === 'B' ? route.portBId : route.portAId;
      sim.railways?.queuePortTransfer?.(sim, portId, receiverId, senderId, goldEarned);
    }
  }

  exportState() {
    return {
      nextTransportId: this.nextTransportId,
      nextRouteId: this.nextRouteId,
      nextTradeShipId: this.nextTradeShipId,
      transports: this.transports.map((tr) => ({
        id: tr.id,
        ownerId: tr.ownerId,
        targetOwnerId: tr.targetOwnerId,
        targetLabel: tr.targetLabel,
        troops: tr.troops,
        initialTroops: tr.initialTroops,
        points: tr.points,
        distance: tr.distance,
        speed: tr.speed,
        fromPort: tr.fromPort,
        x: tr.x,
        y: tr.y,
        angle: tr.angle,
        targetLandX: tr.targetLandX,
        targetLandY: tr.targetLandY,
        colorHex: tr.colorHex,
        retreating: isTransportRetreating(tr),
        returning: isTransportRetreating(tr),
        refundRatio: Number.isFinite(tr.refundRatio) ? tr.refundRatio : NAVAL_CANCEL_REFUND_RATIO,
      })),
      tradeRoutes: this.tradeRoutes.map((r) => ({
        id: r.id,
        pairKey: r.pairKey,
        portAId: r.portAId,
        portBId: r.portBId,
        ownerAId: r.ownerAId,
        ownerBId: r.ownerBId,
        ax: r.ax,
        ay: r.ay,
        bx: r.bx,
        by: r.by,
        points: r.points,
        nextDispatchAt: r.nextDispatchAt,
      })),
      tradeShips: this.tradeShips.map((s) => ({ ...s })),
      routeQueue: this.routeQueue.map((job) => ({ ...job })),
      defenseShips: this.defenseShips.map(({ cumLens, totalLen, patrol, ...ship }) => ({
        ...ship, points: ship.points.map((point) => ({ ...point })),
      })),
    };
  }

  importState(data, sim = null) {
    this.reset();
    if (!data || typeof data !== 'object') return;
    this.nextTransportId = Math.max(1, Number(data.nextTransportId) || 1);
    this.nextRouteId = Math.max(1, Number(data.nextRouteId) || 1);
    this.nextTradeShipId = Math.max(1, Number(data.nextTradeShipId) || 1);
    this.importDefenseShips(data.defenseShips, sim);

    if (Array.isArray(data.transports)) {
      for (let i = 0; i < data.transports.length; i += 1) {
        try {
          const tr = data.transports[i];
          if (!Array.isArray(tr.points) || tr.points.length < 2) continue;
          const { cumLens, totalLen } = buildPolylineMetrics(tr.points);
          const retreating = isTransportRetreating(tr);
          this.transports.push({ ...tr, cumLens, totalLen, retreating, returning: retreating });
        } catch (error) {
          console.error('Nie udało się wczytać desantu.', error);
        }
      }
    }

    if (Array.isArray(data.tradeRoutes)) {
      for (let i = 0; i < data.tradeRoutes.length; i += 1) {
        const r = data.tradeRoutes[i];
        if (!Array.isArray(r.points) || r.points.length < 2) continue;
        const { cumLens, totalLen } = buildPolylineMetrics(r.points);
        this.tradeRoutes.push({ ...r, cumLens, totalLen });
        this.routeKeys.add(r.pairKey);
      }
    }

    if (Array.isArray(data.tradeShips)) {
      for (let i = 0; i < data.tradeShips.length; i += 1) {
        this.tradeShips.push({ ...data.tradeShips[i] });
      }
    }

    if (Array.isArray(data.routeQueue)) {
      for (const job of data.routeQueue) {
        if (!job || ![job.portAId, job.portBId, job.ownerAId, job.ownerBId, job.ax, job.ay, job.bx, job.by].every(Number.isFinite)) continue;
        const pairKey = this.makePortPairKey(job.portAId, job.portBId);
        if (this.routeKeys.has(pairKey) || this.queuedRouteKeys.has(pairKey)) continue;
        this.queuedRouteKeys.add(pairKey);
        this.routeQueue.push({ ...job, pairKey });
      }
    }
  }
}
