import { PALETTE, TERRAIN, WORLD_CAPITALS } from './mapsConfig.js';
import {
  classifyTerrainGrid,
  decodeTopoJsonLand,
  fbm2D,
  getCapitalsInMap,
  projectLatLonToGrid,
  snapCapitalToNearestLand,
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

  async buildMap(mapConfig) {
    await this.ensureAtlasLoaded();

    const cacheKey = `${mapConfig.id}:${this.atlasSource}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const { width, height } = mapConfig;
    const landMask = this.rasterizeLandMask(mapConfig);
    const grid = classifyTerrainGrid(landMask, width, height, {
      mapConfig,
      noiseSeed: mapConfig.noiseSeed,
      highlandScale: mapConfig.highlandScale,
      highlandThreshold: mapConfig.highlandThreshold,
    });

    const bufferCanvas = this.renderTerrainToCanvas(grid, width, height, mapConfig.noiseSeed);
    const visibleCapitals = getCapitalsInMap(WORLD_CAPITALS, mapConfig).map((cap) => {
      const snapped = snapCapitalToNearestLand(grid, width, height, cap.gridX, cap.gridY, 12);
      return {
        ...cap,
        x: snapped.x + 0.5,
        y: snapped.y + 0.5,
      };
    });

    const builtMap = {
      config: mapConfig,
      width,
      height,
      grid,
      bufferCanvas,
      capitals: visibleCapitals,
      atlasSource: this.atlasSource,
    };

    this.cache.set(cacheKey, builtMap);
    return builtMap;
  }

  /**
   * Rysuje wielokąty geograficzne na ukrytym canvasie i zamienia je na binarną maskę lądu.
   */
  rasterizeLandMask(mapConfig) {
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

    const polygons = this.landPolygons || [];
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
  renderTerrainToCanvas(grid, width, height, noiseSeed) {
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
    const [mpR, mpG, mpB] = PALETTE.mountainPeak;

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
        } else if (cell === TERRAIN.MOUNTAIN) {
          const ridge = fbm2D(x * ridgeScale * 1.8, yr * 1.8, seedRidge, 3);
          const rock = Math.max(0, Math.min(1, (ridge - 0.32) * 2.7));
          data[px] = mlR + (mpR - mlR) * rock;
          data[px + 1] = mlG + (mpG - mlG) * rock;
          data[px + 2] = mlB + (mpB - mlB) * rock;
        } else if (cell === TERRAIN.HIGHLAND) {
          const ridge = fbm2D(x * ridgeScale, yr, seedRidge, 2);
          if (ridge > 0.62) {
            data[px] = hpR;
            data[px + 1] = hpG;
            data[px + 2] = hpB;
          } else {
            data[px] = hlR;
            data[px + 1] = hlG;
            data[px + 2] = hlB;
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
