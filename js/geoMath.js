import { getCapitalCatalogue, MOUNTAIN_RANGES, TERRAIN } from './mapsConfig.js';

const KM_PER_LATITUDE_DEGREE = 111.2;
const MOUNTAIN_WIDTH_SCALE = 0.67;
const MOUNTAIN_EDGE_NOISE_SCALE = 3.6;
const MOUNTAIN_EDGE_SEED = 119;
const MOUNTAIN_MIN_EDGE = 0.70;
const MOUNTAIN_MAX_EDGE = 1.18;
const MOUNTAIN_RIDGE_NOISE_SCALE = 1.15;
const MOUNTAIN_RIDGE_SEED = 271;
const FOOTHILL_ELEVATION = 0.07;
const MOUNTAIN_ELEVATION = 0.34;
const PEAK_ELEVATION = 0.57;
const RELIEF_SCALE = 210;

/**
 * Przelicza współrzędne geograficzne (lat, lon) na pozycję (x, y) w siatce mapy.
 */
export function projectLatLonToGrid(lat, lon, mapConfig) {
  const { minLon, maxLon, minLat, maxLat } = mapConfig.bounds;
  const u = (lon - minLon) / (maxLon - minLon);
  const v = (maxLat - lat) / (maxLat - minLat);
  return {
    x: u * mapConfig.width,
    y: v * mapConfig.height,
  };
}

/**
 * Odwrotna projekcja: przelicza piksel (x, y) na siatce mapy z powrotem na współrzędne geograficzne (lat, lon).
 */
export function unprojectGridToLatLon(x, y, mapConfig) {
  if (!mapConfig || !mapConfig.bounds) return { lat: 0, lon: 0 };
  const { minLon, maxLon, minLat, maxLat } = mapConfig.bounds;
  const u = Math.max(0, Math.min(1, x / Math.max(1, mapConfig.width)));
  const v = Math.max(0, Math.min(1, y / Math.max(1, mapConfig.height)));
  return {
    lon: minLon + u * (maxLon - minLon),
    lat: maxLat - v * (maxLat - minLat),
  };
}

/**
 * Zwraca true, jeśli punkt (lat, lon) leży wewnątrz granic geograficznych mapy
 * z niewielkim marginesem bezpieczeństwa od samej krawędzi.
 */
export function isWithinMapBounds(lat, lon, mapConfig, marginRatio = 0.025) {
  const { minLon, maxLon, minLat, maxLat } = mapConfig.bounds;
  const lonPad = (maxLon - minLon) * marginRatio;
  const latPad = (maxLat - minLat) * marginRatio;
  return (
    lon >= minLon + lonPad &&
    lon <= maxLon - lonPad &&
    lat >= minLat + latPad &&
    lat <= maxLat - latPad
  );
}

/**
 * Filtruje listę stolic do tych mieszczących się w granicach danej mapy
 * oraz spełniających poziom ważności (tier <= maxCapitalTier),
 * wyznaczając ich współrzędne na siatce i strefę ochronną bota.
 */
export function getCapitalsInMap(capitals, mapConfig) {
  const maxTier = mapConfig.maxCapitalTier ?? 3;
  const baseBlockedRadius = mapConfig.spawnBlockedRadius ?? 36;

  return getCapitalCatalogue(mapConfig, capitals, maxTier).map((capital) => {
    const radiusFactor = typeof capital.spawnBlockedRadius === 'number' ? capital.spawnBlockedRadius : 1;
    return {
      ...capital,
      isBotCapital: capital.isBotCapital !== false,
      spawnBlockedRadius: Math.round(baseBlockedRadius * radiusFactor),
      gridX: Math.max(0, Math.min(mapConfig.width - 1, Math.round(capital.nx * mapConfig.width))),
      gridY: Math.max(0, Math.min(mapConfig.height - 1, Math.round(capital.ny * mapConfig.height))),
    };
  });
}

/**
 * Poprawna polska odmiana liczby stolic (1 stolica, 2-4 stolice, 5+ stolic).
 */
export function formatCapitalsCountPl(count) {
  const n = Math.abs(Math.trunc(count));
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (n === 1) return '1 stolica';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} stolice`;
  }
  return `${n} stolic`;
}

/**
 * Deterministyczny szum 2D (value noise + fBM) dla wyżyn i urozmaicenia terenu.
 */
export function hash2D(ix, iy, seed = 1) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

export function valueNoise2D(x, y, seed = 1) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

export function fbm2D(x, y, seed = 1, octaves = 3) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let maxAmp = 0;

  for (let i = 0; i < octaves; i += 1) {
    value += valueNoise2D(x * frequency, y * frequency, seed + i * 31) * amplitude;
    maxAmp += amplitude;
    amplitude *= 0.5;
    frequency *= 2.05;
  }

  return maxAmp > 0 ? value / maxAmp : 0;
}

/**
 * Dekoduje plik TopoJSON (format world-atlas@2/land-*.json) bezpośrednio
 * do listy pierścieni współrzędnych [[lon, lat], ...] bez zewnętrznych zależności.
 */
export function decodeTopoJsonLand(topology) {
  if (!topology || !Array.isArray(topology.arcs) || !topology.objects) {
    return [];
  }

  const landObj = topology.objects.land || Object.values(topology.objects)[0];
  if (!landObj) {
    return [];
  }

  const scale = topology.transform?.scale || [1, 1];
  const translate = topology.transform?.translate || [0, 0];

  const decodedArcs = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });

  const buildRing = (arcIndices) => {
    const ring = [];
    for (let i = 0; i < arcIndices.length; i += 1) {
      const idx = arcIndices[i];
      const reversed = idx < 0;
      const source = decodedArcs[reversed ? ~idx : idx];
      if (!source || source.length === 0) continue;

      if (reversed) {
        for (let j = source.length - 1; j >= 0; j -= 1) {
          if (ring.length > 0 && j === source.length - 1) continue;
          ring.push(source[j]);
        }
      } else {
        for (let j = 0; j < source.length; j += 1) {
          if (ring.length > 0 && j === 0) continue;
          ring.push(source[j]);
        }
      }
    }
    return ring;
  };

  /** @type {Array<Array<Array<[number, number]>>>} */
  const polygons = [];

  const collectGeometry = (geom) => {
    if (!geom) return;
    if (geom.type === 'Polygon' && Array.isArray(geom.arcs)) {
      polygons.push(geom.arcs.map(buildRing));
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.arcs)) {
      for (const polyArcs of geom.arcs) {
        polygons.push(polyArcs.map(buildRing));
      }
    } else if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
      for (const child of geom.geometries) {
        collectGeometry(child);
      }
    }
  };

  collectGeometry(landObj);
  return polygons;
}

// Szerokości pasm obejmują zakres [−π/2, π/2]. Stały szereg omija różnice implementacji Math.cos.
function latitudeCosine(angle) {
  const x = angle * angle;
  return 1 + x * (-1 / 2 + x * (1 / 24 + x * (-1 / 720 + x * (1 / 40320 +
    x * (-1 / 3628800 + x * (1 / 479001600 + x * (-1 / 87178291200 + x / 20922789888000)))))));
}

function rasterizeMountainRanges(grid, width, height, mapConfig, relief) {
  const { minLon, maxLon, minLat, maxLat } = mapConfig.bounds;
  const pxPerLonDegree = width / (maxLon - minLon);
  const pxPerLatDegree = height / (maxLat - minLat);

  for (const { ridge, halfWidthKm, hasSummits } of MOUNTAIN_RANGES) {
    const radiusKm = halfWidthKm * MOUNTAIN_WIDTH_SCALE;
    const radiusY = (radiusKm / KM_PER_LATITUDE_DEGREE) * pxPerLatDegree;
    for (let i = 1; i < ridge.length; i += 1) {
      const [fromLat, fromLon] = ridge[i - 1];
      const [toLat, toLon] = ridge[i];
      const from = projectLatLonToGrid(fromLat, fromLon, mapConfig);
      const to = projectLatLonToGrid(toLat, toLon, mapConfig);
      const meanLatitude = ((fromLat + toLat) / 2) * (Math.PI / 180);
      const kmPerLonDegree = KM_PER_LATITUDE_DEGREE * latitudeCosine(meanLatitude);
      const radiusX = (radiusKm / kmPerLonDegree) * pxPerLonDegree;

      const marginX = radiusX * MOUNTAIN_MAX_EDGE;
      const marginY = radiusY * MOUNTAIN_MAX_EDGE;
      const left = Math.max(0, Math.floor(Math.min(from.x, to.x) - marginX));
      const right = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + marginX));
      const top = Math.max(0, Math.floor(Math.min(from.y, to.y) - marginY));
      const bottom = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + marginY));
      if (left > right || top > bottom) continue;

      const dx = (to.x - from.x) / radiusX;
      const dy = (to.y - from.y) / radiusY;
      const lengthSquared = dx * dx + dy * dy;

      for (let y = top; y <= bottom; y += 1) {
        const py = (y + 0.5 - from.y) / radiusY;
        const lat = maxLat - (y + 0.5) / pxPerLatDegree;
        for (let x = left; x <= right; x += 1) {
          const idx = y * width + x;
          const cell = grid[idx];
          if (cell === TERRAIN.WATER || cell === TERRAIN.COAST) continue;

          const px = (x + 0.5 - from.x) / radiusX;
          const along = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared));
          const offX = px - along * dx;
          const offY = py - along * dy;
          // Zwężone końce i nieregularne stoki zachowują kształt pasma w każdym przybliżeniu.
          let taper = 1;
          if (i === 1) taper = 0.58 + 0.42 * along;
          if (i === ridge.length - 1) taper = 1 - 0.42 * along;
          const distanceSquared = (offX * offX + offY * offY) / (taper * taper);
          if (distanceSquared > MOUNTAIN_MAX_EDGE ** 2) continue;

          const lon = minLon + (x + 0.5) / pxPerLonDegree;
          const noise = fbm2D(lon * MOUNTAIN_EDGE_NOISE_SCALE, lat * MOUNTAIN_EDGE_NOISE_SCALE, MOUNTAIN_EDGE_SEED, 2);
          const edge = MOUNTAIN_MIN_EDGE + (MOUNTAIN_MAX_EDGE - MOUNTAIN_MIN_EDGE) * noise;
          if (distanceSquared > edge * edge) continue;

          const ridgeNoise = fbm2D(
            lon * MOUNTAIN_RIDGE_NOISE_SCALE, lat * MOUNTAIN_RIDGE_NOISE_SCALE, MOUNTAIN_RIDGE_SEED, 2
          );
          const elevation = (1 - Math.sqrt(distanceSquared) / edge) * (0.15 + 1.05 * ridgeNoise);
          if (elevation < FOOTHILL_ELEVATION) continue;

          let terrain = TERRAIN.HIGHLAND;
          if (hasSummits && elevation >= PEAK_ELEVATION) terrain = TERRAIN.PEAK;
          else if (elevation >= MOUNTAIN_ELEVATION) terrain = TERRAIN.MOUNTAIN;
          if (terrain > cell) grid[idx] = terrain;
          if (relief) relief[idx] = Math.max(relief[idx], Math.round(elevation * RELIEF_SCALE));
        }
      }
    }
  }
}

/**
 * Klasyfikuje maskę lądu, zachowuje linię brzegową i nanosi góry dla map geograficznych.
 */
export function classifyTerrainGrid(landMask, width, height, options = {}) {
  const seed = options.noiseSeed ?? 101;
  const scale = options.highlandScale ?? 0.04;
  const threshold = options.highlandThreshold ?? 0.6;
  const relief = options.relief;

  const grid = new Uint8Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x;
      if (landMask[idx] === 0) {
        grid[idx] = TERRAIN.WATER;
        continue;
      }

      // Sprawdź 4-sąsiedztwo i przekątne dla ostrej linii brzegowej
      let touchesWater = false;
      for (let dy = -1; dy <= 1 && !touchesWater; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (landMask[nRow + nx] === 0) {
            touchesWater = true;
            break;
          }
        }
      }

      if (touchesWater) {
        grid[idx] = TERRAIN.COAST;
      } else {
        const elevation = fbm2D(x * scale, y * scale, seed, 3);
        grid[idx] = elevation >= threshold ? TERRAIN.HIGHLAND : TERRAIN.LAND;
        if (relief && grid[idx] === TERRAIN.HIGHLAND) relief[idx] = Math.round(elevation * 40);
      }
    }
  }

  if (options.mapConfig?.bounds) {
    try {
      rasterizeMountainRanges(grid, width, height, options.mapConfig, relief);
    } catch (error) {
      console.error('Nie udało się nanieść pasm górskich.', error);
    }
  }
  return grid;
}

/**
 * Jeśli stolica po rasteryzacji wypadła minimalnie na wodzie (np. miasta portowe
 * jak Tokio, Lagos czy Dubaj), przyciąga ją do najbliższego piksela lądu.
 */
export function snapCapitalToNearestLand(grid, width, height, startX, startY, maxRadius = 10) {
  const clampedX = Math.max(0, Math.min(width - 1, startX));
  const clampedY = Math.max(0, Math.min(height - 1, startY));
  if (grid[clampedY * width + clampedX] !== TERRAIN.WATER) {
    return { x: clampedX, y: clampedY };
  }

  let bestX = clampedX;
  let bestY = clampedY;
  let bestDistSq = Infinity;

  for (let r = 1; r <= maxRadius; r += 1) {
    const minY = Math.max(0, clampedY - r);
    const maxY = Math.min(height - 1, clampedY + r);
    const minX = Math.max(0, clampedX - r);
    const maxX = Math.min(width - 1, clampedX + r);

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (grid[y * width + x] === TERRAIN.WATER) continue;
        const dx = x - clampedX;
        const dy = y - clampedY;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestX = x;
          bestY = y;
        }
      }
    }

    if (bestDistSq < Infinity) {
      return { x: bestX, y: bestY };
    }
  }

  return { x: clampedX, y: clampedY };
}
