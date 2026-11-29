import { getMapConfigById, DEFAULT_MAP_ID, TERRAIN } from './mapsConfig.js';
import { projectLatLonToGrid } from './geoMath.js';

/**
 * Baza dodatkowych regionalnych budynków i zabytków dla Stolicy Gracza.
 * W Cegle 3:
 * - Wyszukiwanie zabytku ma ograniczony maksymalny promień (~9% szerokości mapy),
 * - Nie przeskakuje przez szerokie morza (sprawdzanie linii lądu na mapGrid),
 * - Gdy w pobliżu nie ma nazwanego zabytku, zwraca dopasowany uniwersalny pałac/cytadelę dla strefy.
 */
export const REGIONAL_LANDMARKS = [
  // Europa
  { id: 'wawel-castle', name: 'Zamek na Wawelu', region: 'Europa', lat: 50.054, lon: 19.9354, modelType: 'palace_castle' },
  { id: 'sagrada-familia', name: 'Sagrada Família', region: 'Europa', lat: 41.4036, lon: 2.1744, modelType: 'cathedral_euro' },
  { id: 'stonehenge', name: 'Stonehenge', region: 'Europa', lat: 51.1789, lon: -1.8262, modelType: 'stone_circle' },
  { id: 'cologne-cathedral', name: 'Katedra w Kolonii', region: 'Europa', lat: 50.9413, lon: 6.9583, modelType: 'cathedral_euro' },
  { id: 'neuschwanstein', name: 'Zamek Neuschwanstein', region: 'Europa', lat: 47.5576, lon: 10.7498, modelType: 'palace_castle' },
  { id: 'acropolis', name: 'Akropol', region: 'Europa', lat: 37.9715, lon: 23.7257, modelType: 'parthenon' },
  { id: 'mont-saint-michel', name: 'Mont-Saint-Michel', region: 'Europa', lat: 48.6361, lon: -1.5115, modelType: 'cathedral_euro' },
  { id: 'pisa-tower', name: 'Krzywa Wieża w Pizie', region: 'Europa', lat: 43.723, lon: 10.3966, modelType: 'obelisk_plaza' },
  { id: 'alhambra', name: 'Alhambra', region: 'Europa', lat: 37.1761, lon: -3.5881, modelType: 'islamic_dome' },
  { id: 'malbork-castle', name: 'Zamek w Malborku', region: 'Europa', lat: 54.0397, lon: 19.0281, modelType: 'fortress_citadel' },
  { id: 'st-petersburg-hermitage', name: 'Ermitaż', region: 'Europa', lat: 59.9398, lon: 30.3146, modelType: 'palace_castle' },
  { id: 'bran-castle', name: 'Zamek w Branie', region: 'Europa', lat: 45.5149, lon: 25.3672, modelType: 'fortress_citadel' },
  { id: 'uppsala-citadel', name: 'Zamek w Uppsali', region: 'Europa', lat: 59.853, lon: 17.635, modelType: 'nordic_spire' },
  { id: 'kalmar-castle', name: 'Zamek Kalmar', region: 'Europa', lat: 56.658, lon: 16.355, modelType: 'nordic_spire' },

  // Bliski Wschód i Afryka Północna
  { id: 'petra', name: 'Petra', region: 'Bliski Wschód', lat: 30.3285, lon: 35.4444, modelType: 'parthenon' },
  { id: 'luxor-temple', name: 'Świątynia w Luksorze', region: 'Afryka', lat: 25.6995, lon: 32.6391, modelType: 'pyramids' },
  { id: 'persepolis', name: 'Persepolis', region: 'Bliski Wschód', lat: 29.9352, lon: 52.8916, modelType: 'parthenon' },
  { id: 'isfahan-mosque', name: 'Meczet w Isfahanie', region: 'Bliski Wschód', lat: 32.6546, lon: 51.6775, modelType: 'islamic_dome' },
  { id: 'palmyra', name: 'Palmyra', region: 'Bliski Wschód', lat: 34.5506, lon: 38.2686, modelType: 'parthenon' },

  // Azja i Oceania
  { id: 'mt-fuji-shrine', name: 'Świątynia pod Górą Fudżi', region: 'Azja', lat: 35.5011, lon: 138.8012, modelType: 'pagoda' },
  { id: 'angkor-wat', name: 'Angkor Wat', region: 'Azja', lat: 13.4125, lon: 103.867, modelType: 'asian_temple' },
  { id: 'great-wall-badaling', name: 'Wielki Mur Chiński', region: 'Azja', lat: 40.3587, lon: 116.0135, modelType: 'fortress_citadel' },
  { id: 'golden-temple-amritsar', name: 'Złota Świątynia', region: 'Azja', lat: 31.62, lon: 74.8765, modelType: 'golden_dome' },
  { id: 'samarkand-registan', name: 'Registan w Samarkandzie', region: 'Azja', lat: 39.6548, lon: 66.9757, modelType: 'islamic_dome' },
  { id: 'borobudur', name: 'Borobudur', region: 'Azja', lat: -7.6079, lon: 110.2038, modelType: 'asian_temple' },
  { id: 'uluru-monolith', name: 'Uluru', region: 'Oceania', lat: -25.3444, lon: 131.0369, modelType: 'stone_circle' },

  // Ameryka Północna
  { id: 'golden-gate', name: 'Złota Brama', region: 'Ameryka Północna', lat: 37.8199, lon: -122.4783, modelType: 'bridge_gate' },
  { id: 'chichen-itza', name: 'Chichén Itzá', region: 'Ameryka Północna', lat: 20.6843, lon: -88.5678, modelType: 'aztec_pyramid' },
  { id: 'space-needle', name: 'Space Needle', region: 'Ameryka Północna', lat: 47.6205, lon: -122.3493, modelType: 'tokyo_tower' },
  { id: 'gateway-arch', name: 'Gateway Arch', region: 'Ameryka Północna', lat: 38.6247, lon: -90.1848, modelType: 'cathedral_modern' },
  { id: 'chateau-frontenac', name: 'Château Frontenac', region: 'Ameryka Północna', lat: 46.812, lon: -71.2052, modelType: 'palace_castle' },

  // Ameryka Południowa
  { id: 'machu-picchu', name: 'Machu Picchu', region: 'Ameryka Południowa', lat: -13.1631, lon: -72.545, modelType: 'aztec_pyramid' },
  { id: 'cartagena-fort', name: 'Twierdza Kartagena', region: 'Ameryka Południowa', lat: 10.4236, lon: -75.5378, modelType: 'colonial_fort' },
  { id: 'ushuaia-lighthouse', name: 'Latarnia Końca Świata', region: 'Ameryka Południowa', lat: -54.8722, lon: -68.2156, modelType: 'nordic_spire' },

  // Afryka Subsaharyjska
  { id: 'great-zimbabwe', name: 'Wielkie Zimbabwe', region: 'Afryka', lat: -20.2675, lon: 30.9338, modelType: 'stone_circle' },
  { id: 'timbuktu-mosque', name: 'Wielki Meczet w Timbuktu', region: 'Afryka', lat: 16.7735, lon: -3.0074, modelType: 'islamic_dome' },
  { id: 'lalibela-churches', name: 'Kościoły w Lalibeli', region: 'Afryka', lat: 12.0319, lon: 39.0412, modelType: 'fortress_citadel' },
];

/**
 * Sprawdza wzdłuż odcinka na siatce terenu, czy między punktem gracza a zabytkiem
 * leży otwarte morze (min. 4 kolejne próbki wody = przeszkoda morska).
 */
export function hasSeaBarrierBetween(grid, width, height, x0, y0, x1, y1) {
  if (!grid || width <= 0 || height <= 0) return false;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(4, Math.ceil(dist / 2));
  let consecutiveWater = 0;

  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const gx = Math.round(x0 + (x1 - x0) * t);
    const gy = Math.round(y0 + (y1 - y0) * t);
    if (gx < 0 || gx >= width || gy < 0 || gy >= height) continue;
    if (grid[gy * width + gx] === TERRAIN.WATER) {
      consecutiveWater += 1;
      if (consecutiveWater >= 4) {
        return true;
      }
    } else {
      consecutiveWater = 0;
    }
  }
  return false;
}

/**
 * Uniwersalny regionalny pałac/cytadela, gdy w promieniu wyszukiwania nie ma konkretnego zabytku.
 */
export function getUniversalRegionalCapital(gridX, gridY, mapConfig = getMapConfigById(DEFAULT_MAP_ID)) {
  const b = mapConfig.bounds;
  const lon = b.minLon + (gridX / Math.max(1, mapConfig.width)) * (b.maxLon - b.minLon);
  const lat = b.maxLat - (gridY / Math.max(1, mapConfig.height)) * (b.maxLat - b.minLat);

  if (lat >= 55 && lon >= 4 && lon <= 32) {
    return {
      id: 'regional-nordic-citadel',
      name: 'Cytadela Północy',
      region: 'Europa Północna',
      modelType: 'nordic_spire',
      isRegionalFallback: true,
    };
  }
  if (lat >= 34 && lon >= -12 && lon <= 45) {
    return {
      id: 'regional-europe-palace',
      name: 'Pałac Imperialny',
      region: 'Europa',
      modelType: 'palace_castle',
      isRegionalFallback: true,
    };
  }
  if (lat >= 12 && lat < 42 && lon >= 26 && lon <= 65) {
    return {
      id: 'regional-mideast-citadel',
      name: 'Cytadela Wschodu',
      region: 'Bliski Wschód',
      modelType: 'islamic_dome',
      isRegionalFallback: true,
    };
  }
  if (lon > 65) {
    return {
      id: 'regional-asia-palace',
      name: 'Pałac Cesarski',
      region: 'Azja',
      modelType: 'asian_temple',
      isRegionalFallback: true,
    };
  }
  if (lat < 35 && lon >= -20 && lon <= 55) {
    return {
      id: 'regional-africa-citadel',
      name: 'Wielka Cytadela',
      region: 'Afryka',
      modelType: 'african_citadel',
      isRegionalFallback: true,
    };
  }
  if (lat < 14 && lon < -20) {
    return {
      id: 'regional-southam-fort',
      name: 'Twierdza Południa',
      region: 'Ameryka Południowa',
      modelType: 'colonial_fort',
      isRegionalFallback: true,
    };
  }
  return {
    id: 'regional-west-capitol',
    name: 'Wielka Cytadela',
    region: 'Świat',
    modelType: 'fortress_citadel',
    isRegionalFallback: true,
  };
}

/**
 * Znajduje najbliższy nieużyty zabytek regionalny w bezpiecznym promieniu (~9% szerokości mapy)
 * oraz bez przeskakiwania przez morza. Gdy brak zabytku w zasięgu, zwraca uniwersalny pałac/cytadelę
 * dla danej strefy świata (chyba że `options.allowFallback === false`).
 *
 * @param {number} gridX
 * @param {number} gridY
 * @param {Set<string> | Array<string>} [usedIds]
 * @param {object} [mapConfig]
 * @param {Uint8Array | null} [mapGrid]
 * @param {{ allowFallback?: boolean, maxRadiusRatio?: number }} [options]
 */
export function findNearestRegionalBuilding(
  gridX,
  gridY,
  usedIds = new Set(),
  mapConfig = getMapConfigById(DEFAULT_MAP_ID),
  mapGrid = null,
  options = {}
) {
  const usedSet = usedIds instanceof Set ? usedIds : new Set(usedIds || []);
  const allowFallback = options.allowFallback !== false;
  const maxRadiusRatio = options.maxRadiusRatio ?? 0.095;
  const maxRadius = Math.max(42, mapConfig.width * maxRadiusRatio);
  const maxRadiusSq = maxRadius * maxRadius;

  let bestLandmark = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < REGIONAL_LANDMARKS.length; i += 1) {
    const item = REGIONAL_LANDMARKS[i];
    if (usedSet.has(item.id)) continue;

    const projected = projectLatLonToGrid(item.lat, item.lon, mapConfig);
    const dx = projected.x - gridX;
    const dy = projected.y - gridY;
    const distSq = dx * dx + dy * dy;

    if (distSq > maxRadiusSq || distSq >= bestDistSq) continue;

    if (
      mapGrid &&
      hasSeaBarrierBetween(
        mapGrid,
        mapConfig.width,
        mapConfig.height,
        gridX,
        gridY,
        projected.x,
        projected.y
      )
    ) {
      continue;
    }

    bestDistSq = distSq;
    bestLandmark = {
      ...item,
      gridX: Math.round(projected.x),
      gridY: Math.round(projected.y),
      distance: Math.sqrt(distSq),
      isRegionalFallback: false,
    };
  }

  if (bestLandmark) {
    return bestLandmark;
  }

  if (!allowFallback) {
    return null;
  }

  const fallback = getUniversalRegionalCapital(gridX, gridY, mapConfig);
  return {
    ...fallback,
    gridX: Math.round(gridX),
    gridY: Math.round(gridY),
    distance: 0,
  };
}
