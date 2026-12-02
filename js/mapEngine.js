import { locateMapCapitals, PALETTE, TERRAIN } from './mapsConfig.js';
import {
  classifyTerrainGrid,
  decodeTopoJsonLand,
  fbm2D,
  projectLatLonToGrid,
} from './geoMath.js';
import { getOfflineLandPolygons } from './offlineAtlas.js';

const ATLAS_SOURCES = [
  'https://cdn.jsdelivr.net/npm/world-atlas@2/land-50m.json',
  'https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json',
];

/**
 * Silnik rasteryzacji map FloatWars:
 * - Pobiera i dekoduje geometrię lądu z world-atlas (jsDelivr) lub przełącza się na generator offline.
 * - Rysuje kontynenty na ukrytym canvasie w granicach (lat/lon) wybranej strefy.
 * - Rasteryzuje wynik do tablicy Uint8Array (0=woda, 1=ląd, 2=wybrzeże, 3=wyżyny).
 * - Generuje ostry bufor ImageData do błyskawicznego renderowania bez wygładzania.
 */
export class MapEngine {
  constructor() {
    /** @type {Array<Array<Array<[number, number]>>> | null} */
    this.landPolygons = null;
    this.atlasSource = 'pending';
    /** @type {Map<string, object>} */
    this.cache = new Map();
  }

  async ensureAtlasLoaded() {
    if (this.landPolygons) {
      return this.atlasSource;
    }

    for (const url of ATLAS_SOURCES) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4500);
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (!response.ok) continue;
        const topology = await response.json();
        const polygons = decodeTopoJsonLand(topology);

        if (polygons.length > 0) {
          this.landPolygons = polygons;
          this.atlasSource = url.includes('50m') ? 'cdn-50m' : 'cdn-110m';
          return this.atlasSource;
        }
      } catch {
        // Przejdź do kolejnego źródła lub generatora awaryjnego offline
      }
    }

    this.landPolygons = getOfflineLandPolygons();
    this.atlasSource = 'offline';
    return this.atlasSource;
  }

  async getAtlasForMatch(source) {
    if (source === this.atlasSource && this.landPolygons) return this.landPolygons;
    if (source === 'offline') return getOfflineLandPolygons();
    const url = ATLAS_SOURCES.find((entry) => source === (entry.includes('50m') ? 'cdn-50m' : 'cdn-110m'));
    if (!url) throw new Error('Pokój podał nieznane źródło mapy.');
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error('Atlas jest niedostępny.');
      const polygons = decodeTopoJsonLand(await response.json());
      if (polygons.length) return polygons;
    } catch (error) {
      console.warn('Nie udało się pobrać atlasu pokoju.', error);
    }
    throw new Error('Nie udało się pobrać mapy Hosta. Ponawiam próbę.');
  }

  async buildMap(mapConfig, requiredSource) {
    if (!requiredSource) await this.ensureAtlasLoaded();
    const atlasSource = requiredSource ?? this.atlasSource;
    const cacheKey = `${mapConfig.id}:${mapConfig.width}x${mapConfig.height}:${atlasSource}`;
    if (this.cache.has(cacheKey)) return this.cache.get(cacheKey);
    const polygons = requiredSource ? await this.getAtlasForMatch(requiredSource) : this.landPolygons;

    const { width, height } = mapConfig;
    const landMask = this.rasterizeLandMask(mapConfig, polygons);
    const relief = new Uint8Array(width * height);
    const grid = classifyTerrainGrid(landMask, width, height, {
      mapConfig,
      relief,
      noiseSeed: mapConfig.noiseSeed,
      highlandScale: mapConfig.highlandScale,
      highlandThreshold: mapConfig.highlandThreshold,
    });

    const bufferCanvas = this.renderTerrainToCanvas(grid, width, height, mapConfig.noiseSeed, relief);
    const visibleCapitals = locateMapCapitals({ config: mapConfig, grid, width, height }, mapConfig.maxCapitalTier ?? 3)
      .map((cap) => ({
        ...cap,
        spawnBlockedRadius: Math.round((mapConfig.spawnBlockedRadius ?? 36) * cap.spawnBlockedRadius),
      }));

    const builtMap = {
      config: mapConfig,
      width,
      height,
      grid,
      bufferCanvas,
      capitals: visibleCapitals,
      atlasSource,
    };

    this.cache.set(cacheKey, builtMap);
    return builtMap;
  }

  /**
   * Rysuje wielokąty geograficzne na ukrytym canvasie i zamienia je na binarną maskę lądu.
   */
  rasterizeLandMask(mapConfig, polygons = this.landPolygons ?? []) {
    const { width, height } = mapConfig;
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;

    const ctx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return new Uint8Array(width * height);
    }

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.imageSmoothingEnabled = false;

    for (let p = 0; p < polygons.length; p += 1) {
      const rings = polygons[p];
      ctx.beginPath();

      for (let r = 0; r < rings.length; r += 1) {
        const ring = rings[r];
        if (ring.length < 3) continue;

        let prevLon = ring[0][0];
        const first = projectLatLonToGrid(ring[0][1], ring[0][0], mapConfig);
        ctx.moveTo(first.x, first.y);

        for (let i = 1; i < ring.length; i += 1) {
          const lon = ring[i][0];
          const lat = ring[i][1];
          const pt = projectLatLonToGrid(lat, lon, mapConfig);

          // Unikaj poziomych artefaktów przy przekraczaniu antypołudnika (±180°)
          if (Math.abs(lon - prevLon) > 180) {
            ctx.moveTo(pt.x, pt.y);
          } else {
            ctx.lineTo(pt.x, pt.y);
          }
          prevLon = lon;
        }
        ctx.closePath();
      }

      ctx.fill('evenodd');
    }

    const imgData = ctx.getImageData(0, 0, width, height).data;
    const landMask = new Uint8Array(width * height);

    for (let i = 0; i < width * height; i += 1) {
      landMask[i] = imgData[i * 4 + 3] >= 120 ? 1 : 0;
    }

    return landMask;
  }

  /**
   * Tworzy raz ostry pikselowy bufor ImageData na ukrytym canvasie w palecie inspirowanej FrontWars.
   * Zoptymalizowane pod wielkie mapy (nawet 2400x1200) — bez alokacji tablic wewnątrz pętli.
   */
  renderTerrainToCanvas(grid, width, height, noiseSeed, relief) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    ctx.imageSmoothingEnabled = false;
    const imageData = ctx.createImageData(width, height);
    const data = imageData.data;
    const total = width * height;

    // 2-poziomowa strefa płytkiej wody wokół wybrzeża
    const waterDepth = new Uint8Array(total);
    waterDepth.fill(3);

    for (let i = 0; i < total; i += 1) {
      if (grid[i] !== TERRAIN.WATER) {
        waterDepth[i] = 0;
      }
    }

    for (let pass = 1; pass <= 2; pass += 1) {
      const prev = pass - 1;
      for (let y = 0; y < height; y += 1) {
        const row = y * width;
        const hasUp = y > 0;
        const hasDown = y < height - 1;
        for (let x = 0; x < width; x += 1) {
          const idx = row + x;
          if (waterDepth[idx] <= pass) continue;
          if (
            (x > 0 && waterDepth[idx - 1] === prev) ||
            (x < width - 1 && waterDepth[idx + 1] === prev) ||
            (hasUp && waterDepth[idx - width] === prev) ||
            (hasDown && waterDepth[idx + width] === prev)
          ) {
            waterDepth[idx] = pass;
          }
        }
      }
    }

    const [odR, odG, odB] = PALETTE.oceanDeep;
    const [omR, omG, omB] = PALETTE.oceanMid;
    const [osR, osG, osB] = PALETTE.oceanShallow;
    const [coR, coG, coB] = PALETTE.coast;
    const [lbR, lbG, lbB] = PALETTE.landBase;
    const [lwR, lwG, lwB] = PALETTE.landWarm;
    const [hlR, hlG, hlB] = PALETTE.highlandLow;
    const [hpR, hpG, hpB] = PALETTE.highlandPeak;
    const [mlR, mlG, mlB] = PALETTE.mountainLow;
    const [mrR, mrG, mrB] = PALETTE.mountainRidge;
    const [prR, prG, prB] = PALETTE.peakRock;
    const [psR, psG, psB] = PALETTE.peakSnow;

    const shadeScale = width >= 1800 ? 0.025 : 0.038;
    const ridgeScale = width >= 1800 ? 0.036 : 0.055;
    const seedRidge = noiseSeed + 77;
    const seedShade = noiseSeed + 19;

    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const ys = y * shadeScale;
      const yr = y * ridgeScale;

      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const cell = grid[idx];
        const px = idx << 2;

        if (cell === TERRAIN.WATER) {
          const depth = waterDepth[idx];
          if (depth === 1) {
            data[px] = osR;
            data[px + 1] = osG;
            data[px + 2] = osB;
          } else if (depth === 2) {
            data[px] = omR;
            data[px + 1] = omG;
            data[px + 2] = omB;
          } else {
            data[px] = odR;
            data[px + 1] = odG;
            data[px + 2] = odB;
          }
        } else if (cell === TERRAIN.COAST) {
          data[px] = coR;
          data[px + 1] = coG;
          data[px + 2] = coB;
        } else if (cell >= TERRAIN.HIGHLAND) {
          let light = 0;
          if (relief) {
            const west = relief[x > 0 ? idx - 1 : idx];
            const east = relief[x + 1 < width ? idx + 1 : idx];
            const north = relief[y > 0 ? idx - width : idx];
            const south = relief[y + 1 < height ? idx + width : idx];
            // Światło z północnego zachodu rozjaśnia zwrócone ku niemu stoki.
            light = Math.max(-29, Math.min(29, (east - west + south - north) * 0.68));
          }

          // Jasna północno-zachodnia krawędź i ciemna przeciwna skarpa każdego poziomu.
          const lightEdge = (x > 0 && grid[idx - 1] < cell) || (y > 0 && grid[idx - width] < cell);
          const darkEdge = (x < width - 1 && grid[idx + 1] < cell) || (y < height - 1 && grid[idx + width] < cell);
          light += (lightEdge ? 14 : 0) - (darkEdge ? 16 : 0);

          if (cell === TERRAIN.PEAK) {
            const ridge = fbm2D(x * ridgeScale * 1.8, yr * 1.8, seedRidge, 3);
            const snow = 0.4 + 0.6 * ridge;
            data[px] = prR + (psR - prR) * snow + light;
            data[px + 1] = prG + (psG - prG) * snow + light;
            data[px + 2] = prB + (psB - prB) * snow + light;
          } else if (cell === TERRAIN.MOUNTAIN) {
            const ridge = fbm2D(x * ridgeScale * 1.8, yr * 1.8, seedRidge, 3);
            const rock = 0.20 + 0.8 * ridge;
            data[px] = mlR + (mrR - mlR) * rock + light;
            data[px + 1] = mlG + (mrG - mlG) * rock + light;
            data[px + 2] = mlB + (mrB - mlB) * rock + light;
          } else {
            const ridge = fbm2D(x * ridgeScale, yr, seedRidge, 2);
            data[px] = (ridge > 0.62 ? hpR : hlR) + light;
            data[px + 1] = (ridge > 0.62 ? hpG : hlG) + light;
            data[px + 2] = (ridge > 0.62 ? hpB : hlB) + light;
          }
        } else {
          const shade = fbm2D(x * shadeScale, ys, seedShade, 2);
          if (shade > 0.56) {
            data[px] = lwR;
            data[px + 1] = lwG;
            data[px + 2] = lwB;
          } else {
            data[px] = lbR;
            data[px + 1] = lbG;
            data[px + 2] = lbB;
          }
        }

        data[px + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }
}
