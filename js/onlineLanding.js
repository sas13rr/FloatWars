import { TERRAIN } from './mapsConfig.js';

export const ONLINE_LANDING_SECONDS = 18;
export const LANDING_PLAYER_DISTANCE = 22;
const MIN_MAINLAND_AREA = 1200;
const MIN_MAINLAND_SHARE = 0.06;
const mainlandByGrid = new WeakMap();

// Oznacz duże, czterokierunkowo spójne obszary. Katalog lądu jest stały dla danego atlasu.
function getMainland(map) {
  const { grid, width, height } = map;
  const cached = mainlandByGrid.get(grid);
  if (cached) return cached;
  const labels = new Int32Array(grid.length);
  const queue = new Int32Array(grid.length);
  const sizes = [0];
  let largest = 0;
  for (let first = 0; first < grid.length; first += 1) {
    if (grid[first] === TERRAIN.WATER || labels[first]) continue;
    const label = sizes.length;
    labels[first] = label;
    queue[0] = first;
    let tail = 1;
    const enqueue = (idx) => {
      if (!labels[idx] && grid[idx] !== TERRAIN.WATER) {
        labels[idx] = label;
        queue[tail++] = idx;
      }
    };
    for (let head = 0; head < tail; head += 1) {
      const idx = queue[head];
      const x = idx % width;
      if (x > 0) enqueue(idx - 1);
      if (x + 1 < width) enqueue(idx + 1);
      if (idx >= width) enqueue(idx - width);
      if (idx < width * (height - 1)) enqueue(idx + width);
    }
    sizes.push(tail);
    largest = Math.max(largest, tail);
  }
  const threshold = Math.min(largest, Math.max(MIN_MAINLAND_AREA, largest * MIN_MAINLAND_SHARE));
  const result = { labels, sizes, threshold };
  mainlandByGrid.set(grid, result);
  return result;
}

export function validateOnlineLanding(map, point, occupied = []) {
  const { x, y } = point ?? {};
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
      x >= map.width || y >= map.height || map.grid[y * map.width + x] === TERRAIN.WATER) {
    return 'Wybierz ląd.';
  }
  if (map.capitals?.some((capital) =>
    (capital.x - x) ** 2 + (capital.y - y) ** 2 <= ((capital.spawnBlockedRadius ?? 14) + 8) ** 2)) {
    return 'Wybierz punkt poza strefą neutralnej stolicy.';
  }
  if (occupied.some((other) => (other.x - x) ** 2 + (other.y - y) ** 2 < LANDING_PLAYER_DISTANCE ** 2)) {
    return 'Wybierz punkt dalej od innego gracza.';
  }
  return '';
}

export function resolveOnlineLandings(map, players, picks, rng) {
  const occupied = [];
  const resolved = players.map(({ id }) => {
    const point = picks[id];
    if (validateOnlineLanding(map, point, occupied)) return null;
    occupied.push(point);
    return point;
  });
  if (resolved.every(Boolean)) return resolved;
  const { labels, sizes, threshold } = getMainland(map);
  const { grid, width } = map;
  const pointAt = (idx) => ({ x: idx % width, y: Math.floor(idx / width) });
  return resolved.map((point) => {
    if (point) return point;
    // Losowy początek prób oraz pełne przejście awaryjne tylko po dużych obszarach.
    const start = Math.floor(rng() * grid.length);
    for (let attempt = 0; attempt < 1200 + grid.length; attempt += 1) {
      const idx = attempt < 1200
        ? Math.floor(rng() * grid.length)
        : (start + attempt - 1200) % grid.length;
      const label = labels[idx];
      if (!label || sizes[label] < threshold) continue;
      const candidate = pointAt(idx);
      if (validateOnlineLanding(map, candidate, occupied)) continue;
      occupied.push(candidate);
      return candidate;
    }
    throw new Error('Na głównym lądzie zabrakło miejsca do lądowania.');
  });
}
