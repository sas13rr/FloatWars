import { TERRAIN } from './mapsConfig.js';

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

  return capitals
    .filter((capital) => {
      const capTier = capital.tier ?? 1;
      if (capTier > maxTier) return false;
      return isWithinMapBounds(capital.lat, capital.lon, mapConfig);
    })
    .map((capital) => {
      const pos = projectLatLonToGrid(capital.lat, capital.lon, mapConfig);
      const radiusFactor = typeof capital.spawnBlockedRadius === 'number' ? capital.spawnBlockedRadius : 1;
      return {
        ...capital,
        isBotCapital: capital.isBotCapital !== false,
        spawnBlockedRadius: Math.round(baseBlockedRadius * radiusFactor),
        gridX: Math.max(2, Math.min(mapConfig.width - 3, Math.round(pos.x))),
        gridY: Math.max(2, Math.min(mapConfig.height - 3, Math.round(pos.y))),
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

/**
 * Klasyfikuje binarną maskę lądu (0 = woda, 1 = ląd) na tablicę Uint8Array:
 * 0 = woda, 1 = ląd, 2 = wybrzeże, 3 = wyżyny (proceduralny szum).
 */
export function classifyTerrainGrid(landMask, width, height, options = {}) {
  const seed = options.noiseSeed ?? 101;
  const scale = options.highlandScale ?? 0.04;
  const threshold = options.highlandThreshold ?? 0.6;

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
      }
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
