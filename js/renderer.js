import { RESOURCE_FACTORY_LIMIT } from './railways.js';
import { playerFlagImageSource } from './playerFlag.js';
import { nationalFlagSource } from './nationalFlags.js';
import {
  drawCrownIcon25D,
  drawFactory25D,
  drawFarm25D,
  drawResourceBuilding25D,
  drawFort25D,
  drawMilitaryBase25D,
  drawAirbase25D,
  drawRadar25D,
  drawStrategicSite25D,
  drawGrandCity25D,
  drawHandshakeBadge25D,
  drawLandmark25D,
  drawNationFlag25D,
  drawPlayerCity25D,
  drawPort25D,
  getBuildingVariant,
  getCapitalModelType,
} from './buildingsRenderer.js';
import { RES_INCOME, TERRAIN } from './mapsConfig.js';
import {
  BUILD_RELAXED_DIST,
  BUILDING_MIN_SPACING,
  FORT_MIN_SPACING_OTHER,
  FORT_RELAXED_DIST,
  MILITARY_BASE_MIN_DIST,
  MILITARY_BASE_RADIUS,
  MINE_BLAST_RADIUS,
  MAP_EMOTES,
  MAP_REACTION_LABELS,
  PATROL_RADIUS,
  RADAR_RANGE,
  PLAYER_ID,
  getBombRadii,
  getFalloutTileTier,
  getMirvScatterRadius,
  getSamRange,
  formatTroops,
} from './simulation.js';
import { DEFENSE_SHIP_RADIUS } from './naval.js';
import { MIN_RAIL_DIST } from './railways.js';

const TACTICAL_CELL = 26;
const TACTICAL_FIELDS = [
  ['cities', 'city'], ['grandCities', 'grandCity'], ['forts', 'fort'], ['factories', 'factory'],
  ['farms', 'farm'], ['ports', 'port'], ['militaryBases', 'militaryBase'],
  ['airbases', 'airbase'], ['radars', 'radar'], ['silos', 'silo'], ['samSites', 'sam'],
];
const TACTICAL_PRIORITIES = { capital: 5, silo: 4, sam: 4, airbase: 4, coal: 3, oil: 3, gold: 3, grandCity: 3 };
const TACTICAL_SYMBOLS = {
  city: 'M-4 0 L0 -4 L4 0 M-3 0 V4 H3 V0 M0 4 V1',
  grandCity: 'M-4 4 V0 H-2 V-3 H2 V0 H4 V4 Z M0 1 V3',
  capital: 'M-4 1 L0 -4 L4 1 M-3 1 V4 M0 1 V4 M3 1 V4 M-4 4 H4',
  fort: 'M-4 -3 V-1 L0 4 L4 -1 V-3 Z M0 -2 V1',
  factory: 'M-4 4 V-1 L-1 -3 V0 L2 -2 V0 H4 V4 Z M1 2 H2',
  farm: 'M-4 3 L2 -3 M-1 4 L4 -1 M-4 0 L-1 -3',
  port: 'M0 -4 V3 M-4 0 Q-4 4 0 4 Q4 4 4 0 M-2 -2 H2',
  militaryBase: 'M-4 3 L0 -3 L4 3 M-2 3 L0 0 L2 3',
  airbase: 'M0 -4 V4 M-4 1 L0 -1 L4 1 M-2 4 L0 3 L2 4',
  radar: 'M-4 -1 A5 5 0 0 1 4 -1 M-2 1 A2 2 0 0 1 2 1 M0 3 V4',
  silo: 'M-2 3 V0 L0 -4 L2 0 V3 Z M0 4 V5',
  sam: 'M-4 0 H4 M0 -4 V4 M0 -3 A3 3 0 1 1 0 3 A3 3 0 1 1 0 -3',
  coal: 'M-4 2 L-2 -3 L2 -4 L4 0 L2 4 H-2 Z M-1 1 L2 -1',
  oil: 'M0 -4 Q4 0 3 2 Q0 6 -3 2 Q-4 0 0 -4 Z',
  gold: 'M-4 3 L-2 -2 H2 L4 3 Z M-2 1 H2',
  mine: 'M-3 -1 H3 V3 H-3 Z M0 -1 V-4',
};
const COOLDOWN_SITES = new Set(['sam', 'silo', 'airbase']);

const MINIMAP_REFRESH_MS = 300;
const MINIMAP_WIDTH = 160;
const MINIMAP_HEIGHT = 100;
const MINIMAP_WATER_RGB = [16, 36, 56];
const MINIMAP_HIGHLAND_RGB = [88, 98, 90];
const MINIMAP_LAND_RGB = [66, 84, 74];
const NEUTRAL_RESOURCE_COLOR = '#8492a0';
const RESOURCE_MODELS = {
  coal: { name: 'Kopalnia Węgla', label: 'Węgiel', height: 12 },
  gold: { name: 'Kopalnia Złota', label: 'Złoto', height: 9 },
  oil: { name: 'Szyb Naftowy', label: 'Ropa naftowa', height: 13 },
};

/**
 * Renderer FloatWars (Cegła 3.5):
 * - Statyczny offscreen canvas mapy + przyrostowa warstwa terytoriów (`ImageData`, `imageSmoothingEnabled = false`)
 *   z wyraźnym szmaragdowym akcentem wspólnych granic z Sojusznikami.
 * - Automatyczna sieć ciemnych torów kolejowych i płynnie jadące pociągi (lokomotywa + wagony).
 * - Wszystkie budynki 2.5D (Miasta, Forty, Fabryki z dymem, historyczne oraz proceduralne Stolice do 80 Nacji).
 * - Lekkie, skalujące się z rozmiarem terytorium etykiety państw (bez ciężkich ramek).
 */

const TERRITORY_UPLOAD_TILE = 128;
const STRATEGIC_ZOOM = 0.6;
const DETAIL_ZOOM = 1.3;
const MAX_VISIBLE_INCOME_BUBBLES = 10;
const LITTLE_ENDIAN_RGBA = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function rgbaPixel(r, g, b, a) {
  return LITTLE_ENDIAN_RGBA ? r | (g << 8) | (b << 16) | (a << 24)
    : (r << 24) | (g << 16) | (b << 8) | a;
}

const FRONT_PIXEL = rgbaPixel(255, 62, 48, 250);
const ALLIED_BORDER_PIXEL = rgbaPixel(74, 222, 128, 250);

const RAIL_CACHE_MARGIN = 80;
const RAIL_TIE_DASH = [1.1, 1.9];
const EMPTY_DASH = [];
const ROUTE_DASH = [5, 4];
const EFFECT_DASH = [6, 5];

function inViewport(view, x, y, padding = 0) {
  return !view || (x >= view.minX - padding && x <= view.maxX + padding &&
    y >= view.minY - padding && y <= view.maxY + padding);
}

export class MapRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.photoFlags = new Map();
    this.playerFlagOverrides = new Map();
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.viewWidth = 1280;
    this.viewHeight = 720;
    this.worldViewport = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    this.buildingViewport = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

    // Dedykowana warstwa offscreen dla terytoriów i czerwonej linii frontu (ImageData)
    this.territoryCanvas = null;
    this.territoryCtx = null;
    this.territoryImageData = null;
    this.territoryPixels = null;
    this.territoryAllies = new Set();
    this.territoryFill = new Map();
    this.territoryBorder = new Map();
    this.territoryDirtyPixels = [];
    this.routePaths = new WeakMap();
    this.labelFactions = [];
    this.labelBoxes = [];
    this.territoryWidth = 0;
    this.territoryHeight = 0;

    // Statyczna warstwa offscreen dla torów kolejowych (przerysowywana WYŁĄCZNIE przy zmianie tracksVersion)
    this.railCanvas = null;
    this.railCtx = null;
    this.railWidth = 0;
    this.railHeight = 0;
    this.cachedRailVersion = -1;
    this.cachedRailRegion = null;

    this.minimapImageData = null;
    this.seasonOverlay = null;
    this.minimapLastRefreshMs = -Infinity;
    this.minimapLastCanvas = null;
    this.minimapLastMap = null;
    this.minimapLastOwners = null;
  }

  getPhotoFlag(source) {
    if (!source) return null;
    try {
      let photo = this.photoFlags.get(source);
      if (!photo) {
        photo = new Image();
        photo.onload = () => this.onFlagLoad?.();
        photo.src = source;
        if (this.photoFlags.size >= 256) this.photoFlags.delete(this.photoFlags.keys().next().value);
        this.photoFlags.set(source, photo);
      }
      return photo.complete && photo.naturalWidth > 0 ? photo : null;
    } catch {
      return null;
    }
  }

  drawFactionPhoto(ctx, faction, x, y, width = 14, height = 9) {
    try {
      const source = faction?.type === 'nation' ? nationalFlagSource(faction.name)
        : faction?.type === 'player' ? (this.playerFlagOverrides.get(faction.id) ?? faction.flag)?.image : null;
      const photo = this.getPhotoFlag(source);
      if (!photo) return false;
      ctx.fillStyle = '#0c1520';
      ctx.fillRect(x - 1, y - 1, width + 2, height + 2);
      ctx.drawImage(photo, x, y, width, height);
      return true;
    } catch { return false; }
  }

  resize(cssWidth, cssHeight, dpr = window.devicePixelRatio || 1) {
    this.viewWidth = Math.max(1, Math.round(cssWidth));
    this.viewHeight = Math.max(1, Math.round(cssHeight));
    this.dpr = Math.min(2, Math.max(1, dpr));

    this.canvas.width = Math.round(this.viewWidth * this.dpr);
    this.canvas.height = Math.round(this.viewHeight * this.dpr);
  }

  ensureTerritoryLayer(width, height) {
    if (
      this.territoryCanvas &&
      this.territoryWidth === width &&
      this.territoryHeight === height
    ) {
      return;
    }

    this.territoryWidth = width;
    this.territoryHeight = height;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d');
    this.territoryCanvas = off;
    this.territoryCtx = ctx;
    this.territoryImageData = ctx ? ctx.createImageData(width, height) : null;
    this.territoryPixels = this.territoryImageData ? new Uint32Array(this.territoryImageData.data.buffer) : null;
    this.territoryTileColumns = Math.ceil(width / TERRITORY_UPLOAD_TILE);
    this.territoryTileBounds = new Int32Array(4 * this.territoryTileColumns * Math.ceil(height / TERRITORY_UPLOAD_TILE));
  }

  clearTerritoryLayer() {
    if (this.territoryCtx && this.territoryCanvas) {
      this.territoryCtx.clearRect(0, 0, this.territoryWidth, this.territoryHeight);
      if (this.territoryImageData) {
        this.territoryImageData.data.fill(0);
      }
    }
  }

  ensureRailwaysLayer(width, height) {
    if (this.railCanvas && this.railWidth === width && this.railHeight === height) {
      return;
    }
    this.railWidth = width;
    this.railHeight = height;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    this.railCanvas = off;
    this.railCtx = off.getContext('2d');
    this.cachedRailVersion = -1;
    this.cachedRailRegion = null;
  }

  clearRailwaysLayer() {
    this.cachedRailVersion = -1;
    this.cachedRailRegion = null;
    if (this.railCtx && this.railCanvas) {
      this.railCtx.clearRect(0, 0, this.railWidth, this.railHeight);
    }
  }

  getRouteGeometry(points) {
    let cached = this.routePaths.get(points);
    if (cached) return cached;
    const path = new Path2D();
    const first = points[0];
    let minX = first.x;
    let maxX = first.x;
    let minY = first.y;
    let maxY = first.y;
    path.moveTo(first.x, first.y);
    for (let i = 1; i < points.length; i += 1) {
      const { x, y } = points[i];
      path.lineTo(x, y);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    cached = { path, minX, maxX, minY, maxY };
    this.routePaths.set(points, cached);
    return cached;
  }

  syncRailwaysCache(simulation, viewport = null) {
    const railways = simulation?.railways;
    if (!railways || simulation.width <= 0 || simulation.height <= 0) return;
    const { width, height } = simulation;
    this.ensureRailwaysLayer(width, height);
    const rctx = this.railCtx;
    if (!rctx) return;

    const left = Math.max(0, Math.floor(viewport?.minX ?? 0));
    const top = Math.max(0, Math.floor(viewport?.minY ?? 0));
    const right = Math.min(width, Math.ceil(viewport?.maxX ?? width));
    const bottom = Math.min(height, Math.ceil(viewport?.maxY ?? height));
    const previous = this.cachedRailRegion;
    if (previous && this.cachedRailVersion === railways.tracksVersion &&
        previous.left <= left && previous.top <= top && previous.right >= right && previous.bottom >= bottom) return;

    if (previous) rctx.clearRect(previous.left, previous.top, previous.right - previous.left, previous.bottom - previous.top);
    const region = {
      left: Math.max(0, left - RAIL_CACHE_MARGIN),
      top: Math.max(0, top - RAIL_CACHE_MARGIN),
      right: Math.min(width, right + RAIL_CACHE_MARGIN),
      bottom: Math.min(height, bottom + RAIL_CACHE_MARGIN),
    };
    this.cachedRailRegion = region;
    this.cachedRailVersion = railways.tracksVersion;
    if (!railways.tracks.length) return;

    rctx.save();
    rctx.beginPath();
    rctx.rect(region.left, region.top, region.right - region.left, region.bottom - region.top);
    rctx.clip();
    rctx.translate(0.5, 0.5);
    rctx.lineCap = 'round';
    rctx.lineJoin = 'round';

    for (const track of railways.tracks) {
      if (!track.points || track.points.length < 2) continue;
      const shape = this.getRouteGeometry(track.points);
      if (shape.minX > region.right + 2 || shape.maxX < region.left - 2 ||
          shape.minY > region.bottom + 2 || shape.maxY < region.top - 2) continue;

      rctx.setLineDash(EMPTY_DASH);
      rctx.strokeStyle = 'rgba(13, 18, 26, 0.8)';
      rctx.lineWidth = 2.1;
      rctx.stroke(shape.path);

      rctx.strokeStyle = 'rgba(66, 54, 42, 0.85)';
      rctx.lineWidth = 1.5;
      rctx.setLineDash(RAIL_TIE_DASH);
      rctx.stroke(shape.path);

      rctx.setLineDash(EMPTY_DASH);
      rctx.strokeStyle = track.ownerFactionId === PLAYER_ID
        ? 'rgba(203, 213, 225, 0.82)' : 'rgba(148, 163, 184, 0.65)';
      rctx.lineWidth = 0.75;
      rctx.stroke(shape.path);
    }

    rctx.restore();
  }

  /**
   * Aktualizuje wyłącznie zmienione piksele w warstwie ImageData terytoriów (lub całą warstwę przy starcie).
   * @param {import('./simulation.js').GameSimulation} simulation
   */
  syncTerritoryImageData(simulation) {
    if (!simulation || !simulation.active || !simulation.ownerGrid || !simulation.mapData) return;

    const w = simulation.width;
    const h = simulation.height;
    this.ensureTerritoryLayer(w, h);
    if (!this.territoryCtx || !this.territoryImageData) return;

    const { full, pixels } = simulation.consumeDirtyOverlayState(this.territoryDirtyPixels);
    this.territoryDirtyPixels = pixels;
    if (!full && pixels.length === 0) return;

    const data = this.territoryPixels;
    const owner = simulation.ownerGrid;
    const front = simulation.frontGrid;
    const terrain = simulation.mapData.grid;
    const factions = simulation.factions;

    // Zbierz aktualnych Sojuszników Gracza, aby podkreślić wspólne granice przyjaznym szmaragdem
    const alliedIds = this.territoryAllies;
    const fills = this.territoryFill;
    const borders = this.territoryBorder;
    alliedIds.clear();
    fills.clear();
    borders.clear();
    for (const f of factions.values()) {
      fills.set(f.id, rgbaPixel(f.rgb[0], f.rgb[1], f.rgb[2], f.type === 'bot' ? 124 : f.type === 'garrison' ? 168 : 154));
      borders.set(f.id, rgbaPixel(f.borderRgb[0], f.borderRgb[1], f.borderRgb[2], 240));
      if (
        f.id !== PLAYER_ID &&
        f.type === 'nation' &&
        f.tileCount > 0 &&
        simulation.diplomacy.isAllied(PLAYER_ID, f.id, simulation.elapsedSeconds)
      ) {
        alliedIds.add(f.id);
      }
    }

    const paintPixel = (idx) => {
      if (front[idx] > 0) {
        data[idx] = FRONT_PIXEL;
        return;
      }
      const ownerId = owner[idx];
      if (ownerId <= 0 || !fills.has(ownerId)) {
        data[idx] = 0;
        return;
      }

      const x = idx % w;
      const y = (idx - x) / w;
      const leftOwner = x > 0 ? owner[idx - 1] : 0;
      const rightOwner = x + 1 < w ? owner[idx + 1] : 0;
      const upOwner = y > 0 ? owner[idx - w] : 0;
      const downOwner = y + 1 < h ? owner[idx + w] : 0;

      const isBorder =
        x === 0 ||
        x === w - 1 ||
        y === 0 ||
        y === h - 1 ||
        leftOwner !== ownerId ||
        rightOwner !== ownerId ||
        upOwner !== ownerId ||
        downOwner !== ownerId ||
        terrain[idx - 1] === TERRAIN.WATER ||
        terrain[idx + 1] === TERRAIN.WATER ||
        terrain[idx - w] === TERRAIN.WATER ||
        terrain[idx + w] === TERRAIN.WATER;

      if (isBorder) {
        let isAlliedSharedBorder = false;
        if (alliedIds.size > 0) {
          if (ownerId === PLAYER_ID) {
            isAlliedSharedBorder =
              alliedIds.has(leftOwner) ||
              alliedIds.has(rightOwner) ||
              alliedIds.has(upOwner) ||
              alliedIds.has(downOwner);
          } else if (alliedIds.has(ownerId)) {
            isAlliedSharedBorder =
              leftOwner === PLAYER_ID ||
              rightOwner === PLAYER_ID ||
              upOwner === PLAYER_ID ||
              downOwner === PLAYER_ID;
          }
        }

        data[idx] = isAlliedSharedBorder ? ALLIED_BORDER_PIXEL : borders.get(ownerId);
      } else {
        data[idx] = fills.get(ownerId);
      }
    };

    if (full) {
      const total = w * h;
      for (let i = 0; i < total; i += 1) {
        paintPixel(i);
      }
      this.territoryCtx.putImageData(this.territoryImageData, 0, 0);
      return;
    }

    const bounds = this.territoryTileBounds;
    bounds.fill(-1);
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    for (let i = 0; i < pixels.length; i += 1) {
      const idx = pixels[i];
      paintPixel(idx);
      const x = idx % w;
      const y = (idx - x) / w;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      const tile = 4 * (Math.floor(y / TERRITORY_UPLOAD_TILE) * this.territoryTileColumns +
        Math.floor(x / TERRITORY_UPLOAD_TILE));
      if (bounds[tile] < 0) {
        bounds[tile] = bounds[tile + 2] = x;
        bounds[tile + 1] = bounds[tile + 3] = y;
      } else {
        bounds[tile] = Math.min(bounds[tile], x);
        bounds[tile + 1] = Math.min(bounds[tile + 1], y);
        bounds[tile + 2] = Math.max(bounds[tile + 2], x);
        bounds[tile + 3] = Math.max(bounds[tile + 3], y);
      }
    }

    let tileCount = 0;
    let tileArea = 0;
    for (let i = 0; i < bounds.length; i += 4) {
      if (bounds[i] < 0) continue;
      tileCount += 1;
      tileArea += (bounds[i + 2] - bounds[i] + 1) * (bounds[i + 3] - bounds[i + 1] + 1);
    }
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    // Małe, rozproszone fronty nie wymagają kopiowania całego prostokąta między nimi.
    if (tileCount > 40 || width * height <= 2 * tileArea) {
      this.territoryCtx.putImageData(this.territoryImageData, 0, 0, minX, minY, width, height);
      return;
    }
    for (let i = 0; i < bounds.length; i += 4) {
      if (bounds[i] < 0) continue;
      this.territoryCtx.putImageData(this.territoryImageData, 0, 0, bounds[i], bounds[i + 1],
        bounds[i + 2] - bounds[i] + 1, bounds[i + 3] - bounds[i + 1] + 1);
    }
  }

  getCapitalPixelUnit(camera) {
    return Math.min(4, camera.zoom * 1.3);
  }

  getMapDetailLevel(camera) {
    const relativeZoom = camera.zoom / Math.max(0.15, camera.getFitZoom());
    if (camera.zoom < STRATEGIC_ZOOM || relativeZoom < 0.95) return 0;
    return camera.zoom < DETAIL_ZOOM || relativeZoom < 1.55 ? 1 : 2;
  }

  findCapitalAtScreen(mapData, camera, screenX, screenY, destroyedLandmarkIds) {
    if (!mapData || !mapData.capitals) return null;

    const unit = this.getCapitalPixelUnit(camera);
    const hitRadius = Math.max(14, unit * 8);
    const hitRadiusSq = hitRadius * hitRadius;

    let closest = null;
    let closestDistSq = hitRadiusSq;

    for (let i = 0; i < mapData.capitals.length; i += 1) {
      const cap = mapData.capitals[i];
      if (destroyedLandmarkIds?.has(cap.id)) continue;
      const pos = camera.worldToScreen(cap.x, cap.y);
      const dx = screenX - pos.x;
      const dy = screenY - (pos.y - unit * 4);
      const distSq = dx * dx + dy * dy;

      if (distSq <= closestDistSq) {
        closestDistSq = distSq;
        closest = cap;
      }
    }

    return closest;
  }

  /**
   * @param {object | null} mapData
   * @param {import('./camera.js').Camera} camera
   * @param {object | null} hoveredCapital
   * @param {{
   *   showAllBotZones?: boolean,
   *   playerSpawns?: Array<{ x: number, y: number, color: string, nick: string }> | null,
   *   playerSpawn?: { x: number, y: number, color: string, nick: string } | null,
   *   flashedCapitalId?: string | null,
   *   simulation?: import('./simulation.js').GameSimulation | null,
   *   animTimeSec?: number,
   *   reducedMotion?: boolean,
   *   placementMode?: 'none' | 'city' | 'fort' | 'factory' | 'farm' | 'port' | 'capital' | 'mine' | 'militaryBase' | 'airbase' | 'radar' | 'silo' | 'sam' | 'missile',
   *   missileAim?: { type: string, target?: { x: number, y: number } | null } | null,
   *   pointerScreen?: { x: number, y: number } | null,
   * }} [options]
   */
  render(mapData, camera, hoveredCapital = null, options = {}) {
    const ctx = this.ctx;
    if (!ctx) return;

    const animTimeSec = options.animTimeSec || 0;
    const simulation = options.simulation || null;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Tło głębokiego oceanu poza granicami siatki mapy
    ctx.fillStyle = '#0d1d2d';
    ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);

    if (!mapData || !mapData.bufferCanvas) {
      ctx.restore();
      return;
    }

    if (simulation?.missileFlashes.length && !options.reducedMotion) {
      this.applyBombShake(ctx, simulation, camera);
    }

    // 2. Wyznaczenie widocznego wycinka siatki mapy
    const topLeft = camera.worldToScreen(0, 0);
    const drawX = Math.round(topLeft.x);
    const drawY = Math.round(topLeft.y);
    const drawW = Math.round(mapData.width * camera.zoom);
    const drawH = Math.round(mapData.height * camera.zoom);

    const frameX = Math.max(-4, drawX - 2);
    const frameY = Math.max(-4, drawY - 2);
    const frameRight = Math.min(this.viewWidth + 4, drawX + drawW + 2);
    const frameBottom = Math.min(this.viewHeight + 4, drawY + drawH + 2);
    if (frameRight > frameX && frameBottom > frameY) {
      ctx.fillStyle = '#0a1622';
      ctx.fillRect(frameX, frameY, frameRight - frameX, frameBottom - frameY);
    }

    const viewBounds = this.worldViewport;
    const halfWidth = this.viewWidth / (2 * camera.zoom);
    const halfHeight = this.viewHeight / (2 * camera.zoom);
    viewBounds.minX = camera.x - halfWidth;
    viewBounds.maxX = camera.x + halfWidth;
    viewBounds.minY = camera.y - halfHeight;
    viewBounds.maxY = camera.y + halfHeight;
    const sx = Math.max(0, Math.floor(viewBounds.minX));
    const sy = Math.max(0, Math.floor(viewBounds.minY));
    const sxEnd = Math.min(mapData.width, Math.ceil(viewBounds.maxX));
    const syEnd = Math.min(mapData.height, Math.ceil(viewBounds.maxY));
    const sw = sxEnd - sx;
    const sh = syEnd - sy;
    const buildingBounds = this.buildingViewport;
    const detail = this.getMapDetailLevel(camera);
    const iconMargin = 24 * this.getCapitalPixelUnit(camera) / camera.zoom;
    buildingBounds.minX = viewBounds.minX - iconMargin;
    buildingBounds.minY = viewBounds.minY - iconMargin;
    buildingBounds.maxX = viewBounds.maxX + iconMargin;
    buildingBounds.maxY = viewBounds.maxY + iconMargin;

    // 3. Ostre pikselowe renderowanie mapy bazowej + warstwy terytoriów + zbuforowanej warstwy torów
    ctx.imageSmoothingEnabled = false;
    if (sw > 0 && sh > 0) {
      const dstStart = camera.worldToScreen(sx, sy);
      const dstEnd = camera.worldToScreen(sxEnd, syEnd);
      const dx = Math.round(dstStart.x);
      const dy = Math.round(dstStart.y);
      const dw = Math.round(dstEnd.x) - dx;
      const dh = Math.round(dstEnd.y) - dy;

      const season = simulation?.active ? simulation.season : null;
      const terrainCanvas = season ? this.getSeasonTerrainCanvas(mapData, season) : null;
      ctx.drawImage(terrainCanvas ?? mapData.bufferCanvas, sx, sy, sw, sh, dx, dy, dw, dh);

      if (simulation && simulation.active) {
        this.syncTerritoryImageData(simulation);
        if (this.territoryCanvas) {
          ctx.drawImage(this.territoryCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
        }

        this.drawFalloutLayer(ctx, simulation, camera, viewBounds);

        // Jedno szybkie drawImage dla całej statycznej sieci torów kolejowych (cache offscreen)
        if (detail > 0) {
          this.syncRailwaysCache(simulation, viewBounds);
          if (this.railCanvas && simulation.railways?.tracks.length) {
            ctx.drawImage(this.railCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
          }
        }
      }
    }

    // 4. Delikatna siatka pojedynczych pikseli przy mocnym zbliżeniu
    if (camera.zoom >= 10) {
      this.drawFinePixelGrid(ctx, mapData, camera, drawX, drawY, drawW, drawH);
    }

    // 5. Okręgi zasięgu obronnego Fortów i Garnizonów + pociągi + statki desantowe i handlowe (z cullingiem viewportu)
    if (simulation && simulation.active) {
      if (detail === 2) {
        this.drawFortRangeCirclesLayer(ctx, simulation, camera, viewBounds, animTimeSec);
        this.drawTrainsLayer(ctx, simulation, camera, viewBounds);
      }
      this.drawNavalLayer(ctx, simulation, camera, animTimeSec, viewBounds);
      if (detail > 0) {
        this.drawDefenseShipsLayer(ctx, simulation, camera, viewBounds);
        this.drawAirPatrolsAndShipContacts(ctx, simulation, camera, viewBounds);
      }
    }

    // 6. Warstwa historycznych lokacji mapy + stref ochronnych (w COUNTDOWN) + obiekty 2.5D
    const tactical = Boolean(simulation?.active && detail < 2);
    if (!tactical) this.drawCapitalsLayer(
      ctx,
      mapData,
      camera,
      hoveredCapital,
      Boolean(options.showAllBotZones),
      options.flashedCapitalId || null,
      simulation,
      animTimeSec,
      viewBounds,
      detail
    );

    let hoveredResource = null;
    // 7. Budynki wszystkich frakcji (Miasta, Duże Miasta, Forty, Fabryki, Porty, założone Stolice) + ostrzał obronny
    if (simulation && simulation.active) {
      if (tactical) this.drawTacticalStructures(ctx, simulation, camera, buildingBounds);
      else this.drawFactionBuildingsLayer(ctx, simulation, camera, animTimeSec, buildingBounds, detail);
      if (detail === 2) this.drawCombatTracersLayer(ctx, simulation, camera, viewBounds);
      this.drawAlliedBadgesLayer(ctx, simulation, camera, viewBounds);
      this.drawTerritoryLabelsLayer(ctx, simulation, camera, viewBounds);
      const resourcePointer = options.placementMode && options.placementMode !== 'none' ? null : options.pointerScreen;
      if (tactical && resourcePointer) {
        const marker = this.getTacticalStructureAt(resourcePointer.x, resourcePointer.y, simulation, camera);
        if (marker && RESOURCE_MODELS[marker.kind]) {
          hoveredResource = { cx: marker.cx, cy: marker.cy, u: 1, type: marker.kind, deposit: marker.site,
            model: RESOURCE_MODELS[marker.kind], color: marker.owner?.colorHex ?? NEUTRAL_RESOURCE_COLOR };
        }
      } else if (!tactical) {
        hoveredResource = this.drawResourceDepositsLayer(ctx, simulation, camera, buildingBounds, animTimeSec, resourcePointer, detail);
      }
      this.drawMapReactions(ctx, simulation, camera, viewBounds);
      this.drawAttackFrontLabels(ctx, simulation, camera, animTimeSec, viewBounds, detail === 0);
      if (!tactical) this.drawMinesLayer(ctx, simulation, camera, viewBounds);
      this.drawMissilesLayer(ctx, simulation, camera, viewBounds);
      this.drawFloatingTextsLayer(ctx, simulation, camera, viewBounds, detail < 2);
      if (options.placementMode === 'missile' && options.missileAim) {
        this.drawMissileAim(ctx, simulation, camera, viewBounds, options.missileAim, options.pointerScreen);
      }
    }

    // 8. Pulsujący radar punktu startowego (faza COUNTDOWN)
    for (const spawn of options.playerSpawns ?? []) {
      this.drawPulsingSpawnRadar(ctx, camera, spawn, animTimeSec);
    }
    if (options.playerSpawn && (!simulation || !simulation.active)) {
      this.drawPulsingSpawnRadar(ctx, camera, options.playerSpawn, animTimeSec);
    }

    // 9. Podgląd kursora w trybie budowy (Miasto / Fort / Fabryka z zasięgiem torów / Port / Stolica)
    //    lub podgląd zasięgu kolejowego po najechaniu na istniejącą Fabrykę
    if (simulation && simulation.active && options.pointerScreen && options.placementMode !== 'missile' && options.placementMode !== 'airdrop') {
      if (options.placementMode && options.placementMode !== 'none') {
        this.drawPlacementCursorRing(
          ctx,
          options.pointerScreen.x,
          options.pointerScreen.y,
          options.placementMode,
          simulation,
          camera
        );
      } else if (detail > 0) {
        this.drawHoveredFactoryPreview(
          ctx,
          options.pointerScreen.x,
          options.pointerScreen.y,
          simulation,
          camera
        );
      }
    }

    if (hoveredResource) this.drawResourceTooltip(ctx, hoveredResource, simulation);
    ctx.restore();
  }

  getSeasonTerrainCanvas(mapData, season) {
    const { grid, width, height, bufferCanvas } = mapData;
    if (this.seasonOverlay?.base === bufferCanvas && this.seasonOverlay?.id === season.id) {
      return this.seasonOverlay.canvas;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const image = ctx.createImageData(width, height);
      const [red, green, blue, alpha] = season.tint;
      for (let i = 0; i < grid.length; i += 1) {
        if (grid[i] === TERRAIN.WATER) continue;
        const off = i * 4;
        image.data[off] = red;
        image.data[off + 1] = green;
        image.data[off + 2] = blue;
        image.data[off + 3] = alpha;
      }
      ctx.putImageData(image, 0, 0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.drawImage(bufferCanvas, 0, 0);
      this.seasonOverlay = { base: bufferCanvas, id: season.id, canvas };
      return canvas;
    } catch (error) {
      console.error('Nie udało się narysować nakładki pory roku.', error);
      return null;
    }
  }

  drawFinePixelGrid(ctx, mapData, camera, drawX, drawY, drawW, drawH) {
    const alpha = Math.min(0.16, (camera.zoom - 10) * 0.014);
    if (alpha <= 0.01) return;

    const startCol = Math.max(0, Math.floor(camera.screenToWorld(0, 0).x));
    const endCol = Math.min(mapData.width, Math.ceil(camera.screenToWorld(this.viewWidth, 0).x));
    const startRow = Math.max(0, Math.floor(camera.screenToWorld(0, 0).y));
    const endRow = Math.min(mapData.height, Math.ceil(camera.screenToWorld(0, this.viewHeight).y));

    ctx.strokeStyle = `rgba(10, 22, 34, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let col = startCol; col <= endCol; col += 1) {
      const sx = Math.round(drawX + col * camera.zoom) + 0.5;
      ctx.moveTo(sx, Math.max(0, drawY));
      ctx.lineTo(sx, Math.min(this.viewHeight, drawY + drawH));
    }

    for (let row = startRow; row <= endRow; row += 1) {
      const sy = Math.round(drawY + row * camera.zoom) + 0.5;
      ctx.moveTo(Math.max(0, drawX), sy);
      ctx.lineTo(Math.min(this.viewWidth, drawX + drawW), sy);
    }

    ctx.stroke();
  }

  drawBotProtectedZone(ctx, sx, sy, radiusPx, mode = 'normal') {
    if (radiusPx < 4) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, radiusPx, 0, Math.PI * 2);

    if (mode === 'error') {
      ctx.fillStyle = 'rgba(235, 87, 74, 0.24)';
      ctx.strokeStyle = 'rgba(255, 118, 102, 0.96)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
    } else if (mode === 'hover') {
      ctx.fillStyle = 'rgba(229, 98, 76, 0.14)';
      ctx.strokeStyle = 'rgba(244, 190, 82, 0.92)';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
    } else {
      ctx.fillStyle = 'rgba(229, 98, 76, 0.05)';
      ctx.strokeStyle = 'rgba(229, 107, 85, 0.36)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 5]);
    }

    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  drawFortRangeCirclesLayer(ctx, simulation, camera, viewBounds, animTimeSec = 0) {
    ctx.save();
    const firePulse = 0.5 + 0.5 * Math.sin(animTimeSec * 12);
    const nowSec = simulation.elapsedSeconds || 0;

    for (const faction of simulation.factions.values()) {
      if (faction.tileCount <= 0) continue;

      // Stała strefa obronna Garnizonu Miasta (srebrno-złoty okrąg; pulsuje pomarańczowo podczas ostrzału)
      if (faction.type === 'garrison' && faction.homeRadius > 0) {
        const gx = faction.homeX;
        const gy = faction.homeY;
        const gr = faction.homeRadius;
        if (
          !viewBounds ||
          (gx + gr >= viewBounds.minX &&
            gx - gr <= viewBounds.maxX &&
            gy + gr >= viewBounds.minY &&
            gy - gr <= viewBounds.maxY)
        ) {
          const radiusPx = gr * camera.zoom;
          if (radiusPx >= 6) {
            const pos = camera.worldToScreen(gx, gy);
            const isFiring = nowSec - (faction.lastFiredAt || -99) < 0.75;
            ctx.beginPath();
            ctx.arc(Math.round(pos.x), Math.round(pos.y), radiusPx, 0, Math.PI * 2);
            if (isFiring) {
              ctx.fillStyle = `rgba(251, 146, 60, ${(0.12 + firePulse * 0.1).toFixed(3)})`;
              ctx.strokeStyle = `rgba(253, 186, 116, ${(0.72 + firePulse * 0.25).toFixed(3)})`;
              ctx.lineWidth = 2.0;
            } else {
              ctx.fillStyle = 'rgba(70, 86, 104, 0.06)';
              ctx.strokeStyle = 'rgba(212, 196, 148, 0.36)';
              ctx.lineWidth = 1.15;
            }
            ctx.setLineDash([4, 4]);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      if (!faction.forts || faction.forts.length === 0) continue;
      const isPlayer = faction.id === PLAYER_ID;
      const isAllied =
        !isPlayer && simulation.diplomacy.isAllied(PLAYER_ID, faction.id, simulation.elapsedSeconds);
      const radiusWorld = simulation.getFortRadiusForFaction(faction);
      const radiusPx = radiusWorld * camera.zoom;
      if (radiusPx < 6) continue;

      for (let i = 0; i < faction.forts.length; i += 1) {
        const fort = faction.forts[i];
        if (
          viewBounds &&
          (fort.x + radiusWorld < viewBounds.minX ||
            fort.x - radiusWorld > viewBounds.maxX ||
            fort.y + radiusWorld < viewBounds.minY ||
            fort.y - radiusWorld > viewBounds.maxY)
        ) {
          continue;
        }
        const pos = camera.worldToScreen(fort.x, fort.y);
        const sx = Math.round(pos.x);
        const sy = Math.round(pos.y);
        const isFiring = nowSec - (fort.lastFiredAt || -99) < 0.75;

        ctx.beginPath();
        ctx.arc(sx, sy, radiusPx, 0, Math.PI * 2);
        if (isFiring) {
          ctx.fillStyle = `rgba(251, 146, 60, ${(0.15 + firePulse * 0.12).toFixed(3)})`;
          ctx.strokeStyle = `rgba(251, 146, 60, ${(0.75 + firePulse * 0.24).toFixed(3)})`;
          ctx.lineWidth = isPlayer ? 2.3 : 1.9;
        } else if (isPlayer) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.56)';
          ctx.lineWidth = 1.5;
        } else if (isAllied) {
          ctx.fillStyle = 'rgba(74, 222, 128, 0.08)';
          ctx.strokeStyle = 'rgba(74, 222, 128, 0.44)';
          ctx.lineWidth = 1.1;
        } else {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
          ctx.strokeStyle = 'rgba(248, 113, 113, 0.42)';
          ctx.lineWidth = 1.1;
        }
        ctx.setLineDash([5, 4]);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Rysuje widoczne smugi ostrzału (tracery) z aktywnych Fortów i Garnizonów na wrogą linię frontu + błysk trafienia.
   */
  drawCombatTracersLayer(ctx, simulation, camera, viewBounds = null) {
    const tracers = simulation.combatTracers;
    if (!tracers || tracers.length === 0) return;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < tracers.length; i += 1) {
      const tr = tracers[i];
      if (
        viewBounds &&
        (Math.max(tr.fromX, tr.toX) < viewBounds.minX ||
          Math.min(tr.fromX, tr.toX) > viewBounds.maxX ||
          Math.max(tr.fromY, tr.toY) < viewBounds.minY ||
          Math.min(tr.fromY, tr.toY) > viewBounds.maxY)
      ) {
        continue;
      }

      const progress = Math.min(1, Math.max(0, tr.age / Math.max(0.05, tr.duration)));
      const alpha = Math.max(0, 1 - progress * progress);
      const from = camera.worldToScreen(tr.fromX, tr.fromY);
      const to = camera.worldToScreen(tr.toX, tr.toY);

      // Zewnętrzna ciepła poświata pocisku
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = tr.sourceType === 'garrison' ? '#f59e0b' : '#fb923c';
      ctx.lineWidth = Math.max(2.6, Math.min(5.2, camera.zoom * 1.1));
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();

      // Jasny rdzeń smugi
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = Math.max(1.2, Math.min(2.4, camera.zoom * 0.52));
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();

      // Błysk trafienia na czerwonym froncie
      const impactR = Math.max(2.4, Math.min(6.5, (1 - progress * 0.45) * Math.max(3.2, camera.zoom * 1.15)));
      ctx.beginPath();
      ctx.arc(to.x, to.y, impactR, 0, Math.PI * 2);
      ctx.fillStyle = '#fffbeb';
      ctx.globalAlpha = alpha * 0.92;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(to.x, to.y, impactR * 1.65, 0, Math.PI * 2);
      ctx.fillStyle = '#fb923c';
      ctx.globalAlpha = alpha * 0.42;
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Rysuje miniaturowe, wyraźne pociągi (lokomotywa + 2 wagony towarowe w barwie właściciela) jadące po torach.
   */
  drawTrainsLayer(ctx, simulation, camera, viewBounds) {
    const trains = simulation.railways ? simulation.railways.trains : null;
    if (!trains || trains.length === 0) return;

    const zoom = camera.zoom;
    const scale = Math.max(0.7, Math.min(2.1, zoom * 0.42));

    const margin = 20 * scale / zoom;
    const locoL = 7.5 * scale;
    const locoW = 4.2 * scale;
    const carL = 5.4 * scale;
    const carW = 3.6 * scale;
    const gap = 1.6 * scale;
    const xOffset = this.viewWidth * 0.5 - camera.x * zoom;
    const yOffset = this.viewHeight * 0.5 - camera.y * zoom;

    ctx.save();
    for (let i = 0; i < trains.length; i += 1) {
      const tr = trains[i];
      if (!inViewport(viewBounds, tr.x, tr.y, margin)) continue;
      const owner = simulation.factions.get(tr.ownerFactionId);
      const accent = owner ? owner.colorHex : '#f59e0b';

      ctx.save();
      ctx.translate(tr.x * zoom + xOffset, tr.y * zoom + yOffset);
      ctx.rotate(tr.angle);

      // Cień składu
      ctx.fillStyle = 'rgba(7, 13, 20, 0.52)';
      ctx.fillRect(-locoL * 0.5 - (carL + gap) * 2 + 1, -locoW * 0.5 + 1.5, locoL + (carL + gap) * 2, locoW);

      // Wagon 2 (tylny)
      const c2x = -locoL * 0.5 - gap - carL - gap - carL;
      ctx.fillStyle = '#334155';
      ctx.fillRect(c2x, -carW * 0.5, carL, carW);
      ctx.fillStyle = accent;
      ctx.fillRect(c2x + 0.8 * scale, -carW * 0.32, carL - 1.6 * scale, carW * 0.64);

      // Wagon 1 (środkowy)
      const c1x = -locoL * 0.5 - gap - carL;
      ctx.fillStyle = '#334155';
      ctx.fillRect(c1x, -carW * 0.5, carL, carW);
      ctx.fillStyle = tr.cargo === 'grain' ? '#f6d365' : '#d97706';
      ctx.fillRect(c1x + 0.8 * scale, -carW * 0.32, carL - 1.6 * scale, carW * 0.64);

      // Lokomotywa
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-locoL * 0.5, -locoW * 0.5, locoL, locoW);
      ctx.fillStyle = accent;
      ctx.fillRect(-locoL * 0.42, -locoW * 0.36, locoL * 0.55, locoW * 0.72);

      // Reflektor z przodu lokomotywy
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(locoL * 0.36, -locoW * 0.24, locoL * 0.22, locoW * 0.48);

      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * Rysuje warstwę morską: dyskretne trasy handlowe, statki handlowe oraz statki desantowe z liczbą wojsk.
   */
  drawNavalLayer(ctx, simulation, camera, animTimeSec = 0, viewBounds = null) {
    const naval = simulation.naval;
    if (!naval) return;

    const zoom = camera.zoom;
    const shipScale = Math.max(0.75, Math.min(2.2, zoom * 0.48));
    const hullMargin = 24 * shipScale / zoom;
    const xOffset = this.viewWidth * 0.5 - camera.x * zoom;
    const yOffset = this.viewHeight * 0.5 - camera.y * zoom;

    ctx.save();

    // 1. Subtelne morskie szlaki handlowe (kropkowane)
    if (naval.tradeRoutes && naval.tradeRoutes.length > 0) {
      ctx.save();
      const origin = camera.worldToScreen(0, 0);
      ctx.translate(origin.x, origin.y);
      ctx.scale(zoom, zoom);
      ctx.lineWidth = Math.max(1, Math.min(1.8, zoom * 0.38)) / zoom;
      ctx.setLineDash([3 / zoom, 6 / zoom]);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
      for (const route of naval.tradeRoutes) {
        const points = route.points;
        if (!points || points.length < 2) continue;
        const cached = this.getRouteGeometry(points);
        if (viewBounds && (cached.maxX < viewBounds.minX || cached.minX > viewBounds.maxX ||
            cached.maxY < viewBounds.minY || cached.minY > viewBounds.maxY)) continue;
        ctx.stroke(cached.path);
      }
      ctx.restore();
    }

    // 2. Statki handlowe pływające między Portami
    if (naval.tradeShips && naval.tradeShips.length > 0) {
      for (let i = 0; i < naval.tradeShips.length; i += 1) {
        const ship = naval.tradeShips[i];
        if (!inViewport(viewBounds, ship.x, ship.y, hullMargin)) continue;
        const owner = simulation.factions.get(ship.ownerFactionId);
        const accent = owner ? owner.colorHex : '#f59e0b';
        const s = shipScale * 0.85;

        ctx.save();
        ctx.translate(ship.x * zoom + xOffset, ship.y * zoom + yOffset);
        ctx.rotate(ship.angle);

        // Kilwater (piana za rufą)
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
        ctx.lineWidth = Math.max(1, 1.1 * s);
        ctx.beginPath();
        ctx.moveTo(-4.5 * s, 0);
        ctx.lineTo(-9.5 * s, -2.8 * s);
        ctx.moveTo(-4.5 * s, 0);
        ctx.lineTo(-9.5 * s, 2.8 * s);
        ctx.stroke();

        // Kadłub statku kupieckiego (ciemne drewno + złoty ładunek)
        ctx.beginPath();
        ctx.moveTo(6.2 * s, 0);
        ctx.lineTo(2.4 * s, -2.7 * s);
        ctx.lineTo(-5.2 * s, -2.4 * s);
        ctx.lineTo(-5.2 * s, 2.4 * s);
        ctx.lineTo(2.4 * s, 2.7 * s);
        ctx.closePath();
        ctx.fillStyle = '#472d1c';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();

        // Pasek bandery + ładownia ze złotem
        ctx.fillStyle = accent;
        ctx.fillRect(-3.6 * s, -1.6 * s, 4.6 * s, 3.2 * s);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(0.4 * s, -1.1 * s, 2.2 * s, 2.2 * s);

        ctx.restore();
      }
    }

    // 3. Statki desantowe (kurs + kadłub + plakietka "⚓ 2.4K")
    if (naval.transports && naval.transports.length > 0) {
      const wakePulse = 0.5 + 0.5 * Math.sin(animTimeSec * 6.5);
      const wakeColor = `rgba(186, 230, 253, ${(0.52 + wakePulse * 0.22).toFixed(2)})`;
      for (let i = 0; i < naval.transports.length; i += 1) {
        const tr = naval.transports[i];
        const shipVisible = inViewport(viewBounds, tr.x, tr.y, Math.max(hullMargin, 48 / zoom));
        const targetVisible = inViewport(viewBounds, tr.targetLandX, tr.targetLandY, 8 / zoom);
        if (!shipVisible && !targetVisible) continue;
        const isPlayer = tr.ownerId === PLAYER_ID;
        const owner = simulation.factions.get(tr.ownerId);
        const ownerColor = owner ? owner.colorHex : tr.colorHex || '#38bdf8';

        // Dyskretna przerywana linia kursu od statku do celu lądowania (lub powrotu na brzeg startowy)
        if (tr.points && tr.points.length >= 2) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(tr.x * zoom + xOffset, tr.y * zoom + yOffset);
          if (tr.returning) {
            for (let j = tr.points.length - 1; j >= 0; j -= 1) {
              if (tr.cumLens && tr.cumLens[j] >= tr.distance) continue;
              const pt = tr.points[j];
              ctx.lineTo(pt.x * zoom + xOffset, pt.y * zoom + yOffset);
            }
            const home = tr.points[0];
            ctx.lineTo(home.x * zoom + xOffset, home.y * zoom + yOffset);
          } else {
            for (let j = 1; j < tr.points.length; j += 1) {
              if (tr.cumLens && tr.cumLens[j] <= tr.distance) continue;
              const pt = tr.points[j];
              ctx.lineTo(pt.x * zoom + xOffset, pt.y * zoom + yOffset);
            }
            const landPt = camera.worldToScreen(tr.targetLandX, tr.targetLandY);
            ctx.lineTo(landPt.x, landPt.y);
          }

          ctx.strokeStyle = tr.returning ? '#fbbf24' : ownerColor;
          ctx.globalAlpha = isPlayer ? 0.68 : 0.42;
          ctx.lineWidth = isPlayer ? 1.8 : 1.25;
          ctx.setLineDash(ROUTE_DASH);
          ctx.stroke();

          // Mały pierścień celu na wybrzeżu (tylko dla aktywnego desantu gracza)
          if (isPlayer && !tr.returning && targetVisible) {
            const landPt = camera.worldToScreen(tr.targetLandX, tr.targetLandY);
            ctx.setLineDash(EMPTY_DASH);
            ctx.beginPath();
            ctx.arc(landPt.x, landPt.y, 4.5 + wakePulse * 1.5, 0, Math.PI * 2);
            ctx.strokeStyle = '#7dd3fc';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          ctx.restore();
        }

        if (!shipVisible) continue;
        const pos = camera.worldToScreen(tr.x, tr.y);
        const s = shipScale * 1.1;

        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(tr.angle);

        // Kilwater (piana morska)
        ctx.strokeStyle = wakeColor;
        ctx.lineWidth = Math.max(1.2, 1.3 * s);
        ctx.beginPath();
        ctx.moveTo(-6 * s, 0);
        ctx.lineTo(-13.5 * s, -4.2 * s);
        ctx.moveTo(-6 * s, 0);
        ctx.lineTo(-13.5 * s, 4.2 * s);
        ctx.stroke();

        // Cień pod statkiem
        ctx.fillStyle = 'rgba(5, 12, 20, 0.55)';
        ctx.beginPath();
        ctx.ellipse(-0.5 * s, 1.5 * s, 9.5 * s, 4.4 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Stalowy kadłub transportowca
        ctx.beginPath();
        ctx.moveTo(9.2 * s, 0);
        ctx.lineTo(4.2 * s, -3.7 * s);
        ctx.lineTo(-7.2 * s, -3.4 * s);
        ctx.lineTo(-8.2 * s, 0);
        ctx.lineTo(-7.2 * s, 3.4 * s);
        ctx.lineTo(4.2 * s, 3.7 * s);
        ctx.closePath();
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#090f18';
        ctx.stroke();

        // Pokład i nadbudówka w barwach właściciela
        ctx.fillStyle = ownerColor;
        ctx.fillRect(-5.2 * s, -2.2 * s, 8.8 * s, 4.4 * s);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-3.6 * s, -1.4 * s, 3.2 * s, 2.8 * s);
        // Dziobowa rampa desantowa
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(4.4 * s, -1.7 * s, 2.2 * s, 3.4 * s);

        ctx.restore();

        // Etykieta liczby wojsk "⚓ 2.4K" (lub "↩ ⚓ 2.4K" przy odwrocie) nad statkiem
        const badgeLabel = tr.returning
          ? `↩ ⚓ ${formatTroops(tr.troops)}`
          : `⚓ ${formatTroops(tr.troops)}`;
        ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
        const tw = Math.ceil(ctx.measureText(badgeLabel).width);
        const bw = tw + 10;
        const bh = 18;
        const bx = Math.round(pos.x - bw * 0.5);
        const by = Math.round(pos.y - Math.max(18, 12 * s) - bh * 0.5);

        ctx.fillStyle = tr.returning
          ? 'rgba(42, 31, 10, 0.94)'
          : isPlayer
            ? 'rgba(11, 27, 44, 0.94)'
            : 'rgba(18, 25, 36, 0.9)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = tr.returning ? '#fbbf24' : isPlayer ? '#38bdf8' : ownerColor;
        ctx.lineWidth = 1.3;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

        ctx.fillStyle = tr.returning ? '#fde68a' : isPlayer ? '#e0f2fe' : '#f1f5f9';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeLabel, Math.round(pos.x), Math.round(by + bh * 0.5) + 0.5);
      }
    }

    ctx.restore();
  }

  drawPulsingSpawnRadar(ctx, camera, spawn, animTimeSec) {
    const pos = camera.worldToScreen(spawn.x, spawn.y);
    const sx = Math.round(pos.x);
    const sy = Math.round(pos.y);

    if (sx < -80 || sx > this.viewWidth + 80 || sy < -80 || sy > this.viewHeight + 80) {
      return;
    }

    // Podgląd dokładnego okrągłego terytorium startowego + nasz pulsujący pierścień
    const footprintR = Math.max(8, (spawn.radius || 8) * camera.zoom);
    const baseR = Math.max(footprintR, 14);
    ctx.save();

    for (let wave = 0; wave < 3; wave += 1) {
      const phase = (animTimeSec * 0.72 + wave / 3) % 1;
      const radius = footprintR + phase * Math.max(18, baseR * 1.35);
      const alpha = (1 - phase) * 0.82;

      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = spawn.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.1 - phase * 1.0;
      ctx.stroke();
    }

    // Półprzezroczysty okrągły obrys przyszłego terytorium z ciemną obwódką
    ctx.globalAlpha = 0.36;
    ctx.fillStyle = spawn.color;
    ctx.beginPath();
    ctx.arc(sx, sy, footprintR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = '#0b1623';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(2, footprintR - 1.4), 0, Math.PI * 2);
    ctx.strokeStyle = spawn.color;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = spawn.color;
    ctx.stroke();

    const labelText = `Start: ${spawn.nick}`;
    ctx.font = '700 12px Outfit, system-ui, sans-serif';
    const textW = Math.ceil(ctx.measureText(labelText).width);
    const boxW = textW + 16;
    const boxH = 22;
    const boxX = Math.round(sx - boxW * 0.5);
    const boxY = Math.round(sy + baseR + 10);

    ctx.fillStyle = 'rgba(12, 23, 36, 0.94)';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = spawn.color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, Math.round(boxX + boxW * 0.5), Math.round(boxY + boxH * 0.5) + 0.5);
    ctx.restore();
  }

  drawCursorStatusBadge(ctx, screenX, screenY, text, tone = 'error') {
    if (!text) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = '700 11px Outfit, system-ui, sans-serif';
    const tw = Math.ceil(ctx.measureText(text).width);
    const bw = tw + 14;
    const bh = 20;
    const bx = Math.round(screenX - bw * 0.5);
    const by = Math.round(screenY - 38);

    if (tone === 'ok') {
      ctx.fillStyle = 'rgba(12, 36, 26, 0.92)';
      ctx.strokeStyle = '#4ade80';
      ctx.fillRect(bx, by, bw, bh);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = '#d1fae5';
    } else if (tone === 'amber') {
      ctx.fillStyle = 'rgba(42, 28, 10, 0.92)';
      ctx.strokeStyle = '#f59e0b';
      ctx.fillRect(bx, by, bw, bh);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = '#fde68a';
    } else {
      ctx.fillStyle = 'rgba(58, 17, 21, 0.94)';
      ctx.strokeStyle = '#ef4444';
      ctx.fillRect(bx, by, bw, bh);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = '#ffd6d1';
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, Math.round(screenX), Math.round(by + bh * 0.5) + 0.5);
    ctx.restore();
  }

  /**
   * Rysuje koło maksymalnego zasięgu torów i przerywane linie połączeń z Fabryki do Miast/Stolic w zasięgu.
   */
  drawFactoryRailPreviewAt(ctx, originWorldX, originWorldY, originScreenX, originScreenY, simulation, camera, citiesOnly = false) {
    if (!simulation || !simulation.railways || !camera) return 0;
    const maxRange = simulation.railways.getMaxRailRange(simulation.width, simulation.height);
    const maxRangeSq = maxRange * maxRange;
    const minRangeSq = citiesOnly ? MIN_RAIL_DIST ** 2 : 100;
    const screenRange = Math.max(16, maxRange * camera.zoom);

    ctx.save();
    // Zewnętrzny okrąg maksymalnego zasięgu sieci kolejowej Fabryki
    ctx.beginPath();
    ctx.arc(originScreenX, originScreenY, screenRange, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([7, 5]);
    ctx.fill();
    ctx.stroke();

    const stations = simulation.railways.collectAllStations(simulation);
    const inRange = [];
    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      if (st.type === 'port' || st.type === 'coal') continue;
      if (citiesOnly && st.type === 'capital') continue;
      const dx = st.x - originWorldX;
      const dy = st.y - originWorldY;
      const distSq = dx * dx + dy * dy;
      if (distSq < minRangeSq || distSq > maxRangeSq) continue;
      inRange.push({ st, dist: Math.sqrt(distSq) });
    }
    inRange.sort((a, b) => a.dist - b.dist);

    const drawCount = Math.min(inRange.length, 6);
    for (let i = 0; i < drawCount; i += 1) {
      const { st } = inRange[i];
      const stScreen = camera.worldToScreen(st.x, st.y);
      const isPrimary = i < 3;

      ctx.beginPath();
      ctx.moveTo(originScreenX, originScreenY);
      ctx.lineTo(stScreen.x, stScreen.y);
      ctx.strokeStyle = isPrimary ? 'rgba(251, 191, 36, 0.92)' : 'rgba(245, 158, 11, 0.45)';
      ctx.lineWidth = isPrimary ? 2.1 : 1.3;
      ctx.setLineDash([6, 4]);
      ctx.stroke();

      // Pierścień celu na mieście / stolicy w zasięgu
      ctx.beginPath();
      ctx.arc(stScreen.x, stScreen.y, isPrimary ? 9 : 6.5, 0, Math.PI * 2);
      ctx.strokeStyle = isPrimary ? '#fde68a' : 'rgba(245, 158, 11, 0.6)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([]);
      ctx.stroke();
    }
    ctx.restore();

    return inRange.length;
  }

  /**
   * Gdy gracz najedzie kursorem na istniejącą Fabrykę (poza trybem budowy), wyświetla jej zasięg torów i stacje.
   */
  drawHoveredFactoryPreview(ctx, screenX, screenY, simulation, camera) {
    if (!simulation || !simulation.active || !camera) return;
    let hoveredFactory = null;
    let bestDistSq = 18 * 18;

    for (const faction of simulation.factions.values()) {
      if (faction.tileCount <= 0 || !faction.factories || faction.factories.length === 0) continue;
      for (let i = 0; i < faction.factories.length; i += 1) {
        const fac = faction.factories[i];
        const pos = camera.worldToScreen(fac.x, fac.y);
        const dx = pos.x - screenX;
        const dy = pos.y - screenY;
        const distSq = dx * dx + dy * dy;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          hoveredFactory = { fac, screenX: pos.x, screenY: pos.y };
        }
      }
    }

    if (!hoveredFactory) return;
    const count = this.drawFactoryRailPreviewAt(
      ctx,
      hoveredFactory.fac.x,
      hoveredFactory.fac.y,
      hoveredFactory.screenX,
      hoveredFactory.screenY,
      simulation,
      camera
    );
    const label =
      count > 0
        ? `Fabryka · ${count} ${count === 1 ? 'stacja' : count < 5 ? 'stacje' : 'stacji'} w zasięgu`
        : 'Fabryka · brak stacji w zasięgu torów';
    this.drawCursorStatusBadge(
      ctx,
      hoveredFactory.screenX,
      hoveredFactory.screenY,
      label,
      count > 0 ? 'amber' : 'error'
    );
  }

  drawPlacementCursorRing(ctx, screenX, screenY, mode, simulation, camera) {
    if (!simulation || !camera) return;
    ctx.save();
    try {
      const clicked = camera.screenToWorld(screenX, screenY);
      const placement = simulation.canBuildStructure(PLAYER_ID, mode, clicked.x, clicked.y, { snap: true });
      const worldPos = placement.ok ? placement : clicked;
      const isMine = mode === 'mine';
      if (placement.ok) {
        const offset = isMine ? 0.5 : 0;
        ({ x: screenX, y: screenY } = camera.worldToScreen(placement.x + offset, placement.y + offset));
      }

      const isFort = mode === 'fort';
      const isFarm = mode === 'farm';
      const isFactory = mode === 'factory';
      const isMilitaryBase = mode === 'militaryBase';
      const distance = isMine ? MINE_BLAST_RADIUS : placement.requiredDist ?? (placement.relaxed
        ? (isFort ? FORT_RELAXED_DIST : BUILD_RELAXED_DIST)
        : (isFort ? FORT_MIN_SPACING_OTHER : isMilitaryBase ? MILITARY_BASE_MIN_DIST : BUILDING_MIN_SPACING));
      let statusMsg = placement.ok ? null : placement.message;
      let statusTone = 'error';

      const isRadar = mode === 'radar';
      const isSam = mode === 'sam';
      if ((isMilitaryBase || isRadar || isSam) && placement.ok) {
        const range = isSam ? getSamRange(simulation.width, simulation.height) : isRadar ? RADAR_RANGE : MILITARY_BASE_RADIUS;
        ctx.beginPath();
        ctx.arc(screenX, screenY, range * camera.zoom, 0, Math.PI * 2);
        ctx.fillStyle = isRadar ? 'rgba(103, 232, 249, 0.10)' : 'rgba(163, 230, 53, 0.10)';
        ctx.strokeStyle = isRadar ? '#67e8f9' : '#a3e635';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.fill();
        ctx.stroke();
      }

      if (isFort) {
        const fortR = simulation.getFortRadiusForFaction(simulation.getPlayerFaction()) * camera.zoom;
        ctx.beginPath();
        ctx.arc(screenX, screenY, Math.max(14, fortR), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.fill();
        ctx.stroke();
      }

      if (isFactory || isFarm) {
        const stationCount = this.drawFactoryRailPreviewAt(
          ctx, worldPos.x, worldPos.y, screenX, screenY, simulation, camera, isFarm
        );
        if (placement.ok) {
          statusMsg = stationCount > 0
            ? `${isFarm ? 'Trasy zbożowe' : 'Połączenia kolejowe'}: ${Math.min(3, stationCount)} / ${stationCount} w zasięgu`
            : 'Brak Miast w zasięgu torów';
          statusTone = 'amber';
        }
      }

      if (mode === 'city' && simulation.railways) {
        const maxRange = simulation.railways.getMaxRailRange(simulation.width, simulation.height);
        const maxRangeSq = maxRange * maxRange;
        let nearbyFactories = 0;
        for (const faction of simulation.factions.values()) {
          if (faction.tileCount <= 0 || !faction.factories) continue;
          for (const factory of faction.factories) {
            const dx = factory.x - worldPos.x;
            const dy = factory.y - worldPos.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < 100 || distSq > maxRangeSq) continue;
            nearbyFactories += 1;
            const fPos = camera.worldToScreen(factory.x, factory.y);
            ctx.beginPath();
            ctx.moveTo(screenX, screenY);
            ctx.lineTo(fPos.x, fPos.y);
            ctx.strokeStyle = placement.ok ? 'rgba(251, 191, 36, 0.82)' : 'rgba(248, 113, 113, 0.55)';
            ctx.lineWidth = 1.7;
            ctx.setLineDash([5, 4]);
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(fPos.x, fPos.y, 7, 0, Math.PI * 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.4;
            ctx.setLineDash([]);
            ctx.stroke();
          }
        }
        if (placement.ok && nearbyFactories > 0) {
          statusMsg = `Połączy się z ${nearbyFactories} ${nearbyFactories === 1 ? 'Fabryką' : 'Fabrykami'} w zasięgu`;
          statusTone = 'ok';
        }
      }

      ctx.beginPath();
      ctx.arc(screenX, screenY, distance * camera.zoom, 0, Math.PI * 2);
      ctx.fillStyle = placement.ok ? 'rgba(74, 222, 128, 0.11)' : 'rgba(239, 68, 68, 0.20)';
      ctx.strokeStyle = placement.ok ? '#4ade80' : '#ef4444';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.fill();
      ctx.stroke();

      const color = !placement.ok ? '#ef4444'
        : mode === 'capital' ? '#f5c249'
          : isFort ? '#7dd3fc'
            : isFactory ? '#f59e0b'
              : '#4ade80';
      ctx.beginPath();
      const markerRadius = isMine ? 4 : (mode === 'capital' ? 19 : 13);
      ctx.arc(screenX, screenY, markerRadius, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.stroke();

      if (statusMsg) this.drawCursorStatusBadge(ctx, screenX, screenY, statusMsg, statusTone);
    } catch (error) {
      console.error('Nie udało się narysować podglądu budowy.', error);
    } finally {
      ctx.restore();
    }
  }

  findResourceAtScreen(simulation, camera, screenX, screenY) {
    const unit = this.getCapitalPixelUnit(camera) * 0.82;
    let nearest = null;
    let best = Infinity;
    for (const deposit of simulation.resourceDeposits) {
      const model = RESOURCE_MODELS[deposit.type];
      if (!model) continue;
      const pos = camera.worldToScreen(deposit.x + 0.5, deposit.y + 0.5);
      const dx = screenX - pos.x;
      const dy = screenY - pos.y;
      if (Math.abs(dx) > Math.max(13, 11 * unit) || dy < -Math.max(14, model.height * unit) || dy > 9) continue;
      const dist = dx * dx + (dy + model.height * unit * 0.45) ** 2;
      if (dist < best) {
        nearest = deposit;
        best = dist;
      }
    }
    return nearest;
  }

  drawSiteLabel(ctx, x, y, label, seconds, size) {
    ctx.save();
    try {
      const text = seconds ? `${label}  ⏳ ${seconds}s` : label;
      ctx.font = `700 ${size}px Outfit, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#0b1524';
      ctx.fillStyle = seconds ? '#ffe19a' : '#f4f7fb';
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    } finally { ctx.restore(); }
  }

  drawResourceDepositsLayer(ctx, simulation, camera, viewBounds, animTimeSec, pointer, detail) {
    if (!simulation.resourceDeposits?.length) {
      return null;
    }
    try {
      const u = this.getCapitalPixelUnit(camera) * 0.82;
      const visible = [];
      let hovered = null;
      let bestDist = Infinity;
      for (const deposit of simulation.resourceDeposits) {
        const { type, x, y } = deposit;
        if (x < viewBounds.minX || x > viewBounds.maxX || y < viewBounds.minY || y > viewBounds.maxY) continue;
        const model = RESOURCE_MODELS[type];
        if (!model) continue;
        const position = camera.worldToScreen(x + 0.5, y + 0.5);
        const cx = Math.round(position.x);
        const cy = Math.round(position.y);
        const ownerId = simulation.ownerGrid[y * simulation.width + x];
        const owner = simulation.factions.get(ownerId);
        const color = owner?.colorHex || NEUTRAL_RESOURCE_COLOR;
        if (!detail) {
          ctx.fillStyle = type === 'oil' ? '#e5b16b' : color;
          ctx.fillRect(cx - 1, cy - 1, 3, 3);
        } else {
          visible.push({ cx, cy, type, model, u, color, deposit, guarded: owner?.type === 'resource_guard' });
        }
        if (!pointer) continue;
        const dx = pointer.x - cx;
        const dy = pointer.y - cy;
        if (dx < -Math.max(5, 7 * u) || dx > Math.max(5, 12 * u) ||
            dy < -Math.max(5, model.height * u) || dy > Math.max(5, 4 * u)) continue;
        const dist = dx * dx + (dy + model.height * u * 0.45) ** 2;
        if (dist < bestDist) {
          hovered = { cx, cy, type, model, u, color, deposit };
          bestDist = dist;
        }
      }
      for (const entry of visible) {
        if (entry.deposit === hovered?.deposit) continue;
        drawResourceBuilding25D(ctx, entry.cx, entry.cy, u, entry.type, entry.color, animTimeSec, false);
      }
      if (hovered && detail) {
        drawResourceBuilding25D(ctx, hovered.cx, hovered.cy, u, hovered.type, hovered.color, animTimeSec, true);
      }
      if (detail < 2) return hovered;
      const fontSize = Math.min(14, 9.5 + u * 0.9);
      for (const { cx, cy, type, deposit, guarded } of visible) {
        const name = type === 'oil' ? 'Ropa' : 'Kopalnia';
        const defense = simulation.getResourceDefense(deposit);
        this.drawSiteLabel(ctx, cx, cy + 3 * u + 8, guarded ? `${name} • ${defense}` : name,
          simulation.getIntegrationSeconds(deposit), fontSize);
      }
      return hovered;
    } catch (error) {
      console.error('Nie udało się narysować złóż.', error);
      return null;
    }
  }

  drawResourceTooltip(ctx, { cx, cy, type, model, u, color, deposit }, simulation) {
    ctx.save();
    try {
      const titleFont = '700 13px Outfit, system-ui, sans-serif';
      const detailFont = '500 11px Outfit, system-ui, sans-serif';
      const seconds = simulation.getIntegrationSeconds(deposit);
      const capacity = RESOURCE_FACTORY_LIMIT[type];
      const detail = seconds ? `Integracja z państwem: ${seconds}s`
        : `+${RES_INCOME[type]} złota/s${capacity ? ` · Fabryki: ${simulation.railways.getResourceConnectionCount(deposit.x, deposit.y, type)}/${capacity}` : ''}`;
      ctx.font = titleFont;
      const nameWidth = ctx.measureText(model.name).width;
      ctx.font = detailFont;
      const width = Math.ceil(Math.max(nameWidth, ctx.measureText(detail).width)) + 22;
      const height = 44;
      const left = Math.max(8, Math.min(this.viewWidth - width - 8, Math.round(cx - width / 2)));
      const above = cy - model.height * u - height - 8;
      const preferredY = above >= 70 ? above : cy + 5 * u + 10;
      const top = Math.max(8, Math.min(this.viewHeight - height - 8, Math.round(preferredY)));

      ctx.fillStyle = 'rgba(11, 21, 33, 0.97)';
      ctx.fillRect(left, top, width, height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = titleFont;
      ctx.fillStyle = '#f4f7fb';
      ctx.fillText(model.name, left + 11, top + 7);
      ctx.font = detailFont;
      ctx.fillStyle = '#f3d480';
      ctx.fillText(detail, left + 11, top + 25);
    } catch (error) {
      console.error('Nie udało się narysować opisu złoża.', error);
    } finally {
      ctx.restore();
    }
  }

  /**
   * Renderuje wszystkie Miasta, Forty, Fabryki, założone Stolice Nacji (niehistoryczne) oraz Stolicę Gracza.
   */
  getTacticalStructureAt(screenX, screenY, simulation, camera) {
    if (this.getMapDetailLevel(camera) === 2 || this.tacticalSimulation !== simulation || !this.tacticalOrigin) return null;
    const { x, y } = this.tacticalOrigin;
    const origin = camera.worldToScreen(0, 0);
    if (this.tacticalZoom !== camera.zoom || Math.abs(origin.x - x) > 1 || Math.abs(origin.y - y) > 1) return null;
    const col = Math.floor((screenX - x) / TACTICAL_CELL);
    const row = Math.floor((screenY - y) / TACTICAL_CELL);
    const marker = this.tacticalCells.get(`${col},${row}`);
    return marker && Math.abs(screenX - marker.cx) <= 11 && Math.abs(screenY - marker.cy) <= 11 ? marker : null;
  }

  drawTacticalStructures(ctx, simulation, camera, viewBounds) {
    ctx.save();
    try {
      this.tacticalPaths ??= new Map(Object.entries(TACTICAL_SYMBOLS).map(([kind, svg]) => [kind, new Path2D(svg)]));
      this.tacticalCells ??= new Map();
      const cells = this.tacticalCells;
      cells.clear();
      this.tacticalSimulation = simulation;
      const origin = camera.worldToScreen(0, 0);
      this.tacticalOrigin = origin;
      this.tacticalZoom = camera.zoom;
      const capitalTiles = new Set();
      const add = (site, kind, owner) => {
        if (!site || !inViewport(viewBounds, site.x, site.y)) return;
        const idx = site.y * simulation.width + site.x;
        if (kind === 'capital' || kind === 'grandCity') {
          if (capitalTiles.has(idx)) return;
          capitalTiles.add(idx);
        }
        const pos = camera.worldToScreen(site.x + 0.5, site.y + 0.5);
        const col = Math.floor((pos.x - origin.x) / TACTICAL_CELL);
        const row = Math.floor((pos.y - origin.y) / TACTICAL_CELL);
        const key = `${col},${row}`;
        const old = cells.get(key);
        const priority = TACTICAL_PRIORITIES[kind] ?? 1;
        if (old && old.priority >= priority) {
          old.count += 1;
          return;
        }
        cells.set(key, { site, kind, owner, priority, count: (old?.count ?? 0) + 1,
          cx: Math.round(origin.x + (col + 0.5) * TACTICAL_CELL),
          cy: Math.round(origin.y + (row + 0.5) * TACTICAL_CELL) });
      };

      for (const faction of simulation.factions.values()) {
        if (!faction.tileCount) continue;
        add(faction.capital, 'capital', faction);
        add(faction.historicalCap, 'capital', faction);
        for (const [field, kind] of TACTICAL_FIELDS) {
          for (const site of faction[field]) add(site, site.isGrandCity ? 'grandCity' : kind, faction);
        }
      }
      for (const landmark of simulation.mapData.capitals ?? []) {
        if (!simulation.destroyedLandmarkIds.has(landmark.id)) {
          add(landmark, 'capital', simulation.getFactionAt(landmark.x, landmark.y));
        }
      }
      for (const deposit of simulation.resourceDeposits) {
        add(deposit, deposit.type, simulation.getFactionAt(deposit.x, deposit.y));
      }
      for (const [idx, ownerId] of simulation.mines) {
        const x = idx % simulation.width;
        const y = Math.floor(idx / simulation.width);
        if (inViewport(viewBounds, x, y) && (ownerId === PLAYER_ID || simulation.isEnemyMineRevealed(PLAYER_ID, idx))) {
          add({ x, y }, 'mine', simulation.factions.get(ownerId));
        }
      }

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.font = '700 8px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const { cx, cy, site, kind, owner, count } of cells.values()) {
        ctx.beginPath();
        ctx.roundRect(cx - 7, cy - 7, 14, 14, 3.5);
        ctx.fillStyle = '#14232a';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = owner?.colorHex ?? '#a9bec6';
        ctx.stroke();
        const symbol = this.tacticalPaths.get(kind);
        if (symbol) {
          ctx.translate(cx, cy);
          ctx.strokeStyle = '#f2f7f5';
          ctx.lineWidth = 1.15;
          ctx.stroke(symbol);
          ctx.translate(-cx, -cy);
        }
        if (owner && COOLDOWN_SITES.has(kind)) this.drawStructureCooldown(ctx, simulation, owner, site, kind, cx, cy, 10.1);
        if (count > 1) {
          ctx.fillStyle = '#14232a';
          ctx.fillRect(cx + 2, cy - 11, 12, 8);
          ctx.fillStyle = '#fff4d8';
          ctx.fillText(count > 9 ? '9+' : String(count), cx + 8, cy - 7);
        }
      }
    } catch (error) {
      console.error('Nie udało się narysować ikon taktycznych.', error);
    } finally {
      ctx.restore();
    }
  }

  drawStructureCooldown(ctx, simulation, faction, site, kind, x, y, radius) {
    const { until, duration } = simulation.getStructureCooldown(faction, kind, site);
    const wait = Math.max(0, until - simulation.elapsedSeconds);
    const charge = 1 - Math.min(1, wait / duration);
    const start = -Math.PI / 2;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#14232a';
    ctx.stroke();
    if (charge <= 0) return;
    ctx.beginPath();
    ctx.arc(x, y, radius, start, start + charge * Math.PI * 2);
    ctx.strokeStyle = wait > 0 ? '#fbbf67' : '#81eac1';
    ctx.stroke();
  }

  drawMapReactions(ctx, simulation, camera, viewBounds) {
    ctx.save();
    try {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const faction of simulation.factions.values()) {
        const signal = faction.mapReaction;
        if (!signal || signal.expiresTick <= simulation.simTickCount || !faction.tileCount ||
            (signal.recipientId !== null && signal.recipientId !== PLAYER_ID && faction.id !== PLAYER_ID)) continue;
        const point = simulation.getFactionLabelPosition(faction);
        if (!point || !inViewport(viewBounds, point.x, point.y)) continue;
        const target = simulation.factions.get(signal.targetId);
        const label = signal.kind === 'attack' ?
          (target ? `Zaatakujmy ${this.playerNameOverrides?.get(target.id) ?? target.name}!` : 'Zaatakujmy!') :
          MAP_EMOTES[signal.kind] ?? MAP_REACTION_LABELS[signal.kind];
        if (!label) continue;
        const { x, y } = camera.worldToScreen(point.x, point.y);
        ctx.font = Object.hasOwn(MAP_EMOTES, signal.kind) ? '18px system-ui' : '700 11px Outfit, sans-serif';
        const width = Math.min(158, ctx.measureText(label).width + 16);
        const top = Math.max(2, y - 59);
        ctx.globalAlpha = Math.min(1, (signal.expiresTick - simulation.simTickCount) / 12);
        ctx.beginPath();
        ctx.roundRect(x - width / 2, top, width, 25, 8);
        ctx.fillStyle = '#122733';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = faction.colorHex ?? '#a9bec6';
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x, top + 13, width - 9);
      }
    } catch (error) {
      console.error('Nie udało się narysować reakcji na mapie.', error);
    } finally {
      ctx.restore();
    }
  }

  drawFactionBuildingsLayer(ctx, simulation, camera, animTimeSec, viewBounds, detail) {
    const unit = this.getCapitalPixelUnit(camera);
    const inView = (x, y) =>
      !viewBounds ||
      (x >= viewBounds.minX && x <= viewBounds.maxX && y >= viewBounds.minY && y <= viewBounds.maxY);

    for (const faction of simulation.factions.values()) {
      if (faction.tileCount <= 0) continue;

      // Założone stolice 2.5D Nacji AI poza historycznymi lokacjami mapy
      if ((faction.type === 'nation' || (faction.type === 'player' && faction.id !== PLAYER_ID)) &&
          faction.capital && !faction.capital.originalCapId) {
        const cap = faction.capital;
        if (inView(cap.x, cap.y)) {
          const pos = camera.worldToScreen(cap.x, cap.y);
          const height = drawLandmark25D(
            ctx,
            Math.round(pos.x),
            Math.round(pos.y),
            unit,
            getCapitalModelType(cap),
            false,
            {
              animTimeSec,
              ownerColor: faction.colorHex,
              showGoldAura: true,
            }
          );
          this.drawFactionPhoto(ctx, faction, Math.round(pos.x) - 7, Math.round(pos.y - height * unit) - 14);
        }
      }

      for (const site of faction.grandCities) {
        if (!site.capturedCapital || site.originalCapId || !inView(site.x, site.y)) continue;
        const pos = camera.worldToScreen(site.x, site.y);
        drawLandmark25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, getCapitalModelType(site), false,
          { animTimeSec, ownerColor: faction.colorHex, showGrandCityAura: true, pixelRatio: this.dpr });
        const seconds = simulation.getIntegrationSeconds(site);
        if (seconds && detail > 0) this.drawSiteLabel(ctx, pos.x, pos.y + 4 * unit + 8, 'Stolica', seconds, 11);
      }

      if (!detail) continue;

      // Miasta i ulepszone Duże Miasta
      for (let i = 0; i < faction.cities.length; i += 1) {
        const city = faction.cities[i];
        if (!inView(city.x, city.y)) continue;
        const pos = camera.worldToScreen(city.x, city.y);
        if (city.isGrandCity) {
          drawGrandCity25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec, false);
        } else {
          drawPlayerCity25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec, false, getBuildingVariant(city.x, city.y));
        }
      }

      // Forty
      for (let i = 0; i < faction.forts.length; i += 1) {
        const fort = faction.forts[i];
        if (!inView(fort.x, fort.y)) continue;
        const pos = camera.worldToScreen(fort.x, fort.y);
        drawFort25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec, false, getBuildingVariant(fort.x, fort.y));
      }

      for (const base of faction.militaryBases) {
        if (!inView(base.x, base.y)) continue;
        const pos = camera.worldToScreen(base.x, base.y);
        drawMilitaryBase25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec);
      }

      for (const base of faction.airbases) {
        if (!inView(base.x, base.y)) continue;
        const pos = camera.worldToScreen(base.x, base.y);
        drawAirbase25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec);
        this.drawStructureCooldown(ctx, simulation, faction, base, 'airbase', pos.x, pos.y, Math.max(11, unit * 7));
      }

      for (const radar of faction.radars) {
        if (!inView(radar.x, radar.y)) continue;
        const pos = camera.worldToScreen(radar.x, radar.y);
        drawRadar25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex);
      }

      for (const site of [...faction.silos, ...faction.samSites]) {
        if (!inView(site.x, site.y)) continue;
        const pos = camera.worldToScreen(site.x, site.y);
        drawStrategicSite25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, site.type, faction.colorHex);
        this.drawStructureCooldown(ctx, simulation, faction, site, site.type, pos.x, pos.y, Math.max(10, unit * 6));
      }

      for (const farm of faction.farms) {
        if (!inView(farm.x, farm.y)) continue;
        const pos = camera.worldToScreen(farm.x, farm.y);
        drawFarm25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, farm.level, faction.colorHex, getBuildingVariant(farm.x, farm.y));
      }

      // Fabryki 2.5D (z animowanym dymem z kominów)
      const factories = faction.factories || [];
      for (let i = 0; i < factories.length; i += 1) {
        const fac = factories[i];
        if (!inView(fac.x, fac.y)) continue;
        const pos = camera.worldToScreen(fac.x, fac.y);
        drawFactory25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec, false, getBuildingVariant(fac.x, fac.y));
      }

      // Porty 2.5D (handel morski + +35% prędkości desantu)
      const ports = faction.ports || [];
      for (let i = 0; i < ports.length; i += 1) {
        const port = ports[i];
        if (!inView(port.x, port.y)) continue;
        const pos = camera.worldToScreen(port.x, port.y);
        drawPort25D(ctx, Math.round(pos.x), Math.round(pos.y), unit, faction.colorHex, animTimeSec, false, getBuildingVariant(port.x, port.y));
      }
    }

    // Stolica Gracza (wyjątkowy zabytek regionalny ze złotą aurą, koroną i złotą etykietą)
    const player = simulation.getPlayerFaction();
    if (player && player.capital) {
      const cap = player.capital;
      const pos = camera.worldToScreen(cap.x, cap.y);
      const sx = Math.round(pos.x);
      const sy = Math.round(pos.y);
      if (sx >= -60 && sx <= this.viewWidth + 60 && sy >= -60 && sy <= this.viewHeight + 60) {
        const capUnit = Math.min(4, unit * 1.25);
        const hUnits = drawLandmark25D(ctx, sx, sy, capUnit, getCapitalModelType(cap), false, {
          animTimeSec,
          ownerColor: player.colorHex,
          isPlayerCapital: true,
          showGoldAura: true,
        });

        const label = `★ ${cap.landmarkName}`;
        ctx.font = '700 11.5px Outfit, system-ui, sans-serif';
        const tw = Math.ceil(ctx.measureText(label).width);
        const bh = 20;
        const by = Math.round(sy - hUnits * capUnit - bh - 16);
        const flag = this.playerFlagOverrides.get(player.id) ?? player.flag;
        const hasPhoto = Boolean(this.getPhotoFlag(flag?.image));
        const bw = tw + 14 + (hasPhoto ? 20 : 0);
        const bx = Math.round(sx - bw * 0.5);

        ctx.fillStyle = 'rgba(13, 25, 39, 0.94)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = '#f5c249';
        ctx.lineWidth = 1.25;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

        ctx.fillStyle = '#fff3c4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (hasPhoto) this.drawFactionPhoto(ctx, player, bx + 5, by + 6);
        ctx.fillStyle = '#fff3c4';
        ctx.fillText(label, Math.round(bx + bw * 0.5) + (hasPhoto ? 10 : 0), Math.round(by + bh * 0.5) + 0.5);
      }
    }
  }

  /**
   * Rysuje znacznik uścisku dłoni na granicy lub pomiędzy terytoriami Sojuszników Gracza.
   */
  drawAlliedBadgesLayer(ctx, simulation, camera, viewBounds) {
    const player = simulation.getPlayerFaction();
    if (!player || player.tileCount <= 0) return;
    const pCentroid = simulation.getFactionCentroid(player);
    if (!pCentroid) return;

    for (const faction of simulation.factions.values()) {
      if (faction.id === PLAYER_ID || (faction.type !== 'nation' && faction.type !== 'player') || faction.tileCount <= 0) continue;
      if (!simulation.diplomacy.isAllied(PLAYER_ID, faction.id, simulation.elapsedSeconds)) continue;

      const fCentroid = simulation.getFactionCentroid(faction);
      if (!fCentroid) continue;

      const midX = (pCentroid.x + fCentroid.x) * 0.5;
      const midY = (pCentroid.y + fCentroid.y) * 0.5;
      if (
        viewBounds &&
        (midX < viewBounds.minX || midX > viewBounds.maxX || midY < viewBounds.minY || midY > viewBounds.maxY)
      ) {
        continue;
      }
      const pos = camera.worldToScreen(midX, midY);
      drawHandshakeBadge25D(ctx, pos.x, pos.y);
    }
  }

  /**
   * Rysuje etykiety na środku terytoriów z cullingiem viewportu i unikaniem nakładania.
   */
  drawTerritoryLabelsLayer(ctx, simulation, camera, viewBounds) {
    const leaderId = simulation.getLeaderFactionId(true);
    const unit = this.getCapitalPixelUnit(camera);
    const baseZoom = camera.getFitZoom();
    const relativeZoom = camera.zoom / Math.max(0.15, baseZoom);

    const labelMargin = 150 / camera.zoom;
    const factions = this.labelFactions;
    factions.length = 0;
    for (const faction of simulation.factions.values()) {
      if ((faction.tileCount < 16 && faction.id !== leaderId) || (viewBounds &&
          (faction.bboxMaxX < viewBounds.minX - labelMargin || faction.bboxMinX > viewBounds.maxX + labelMargin ||
            faction.bboxMaxY < viewBounds.minY - labelMargin || faction.bboxMinY > viewBounds.maxY + labelMargin))) continue;
      factions.push(faction);
    }
    const rank = (f) =>
      f.id === leaderId ? -1 : f.id === PLAYER_ID ? 0 : f.type === 'nation' ? 1 : f.type === 'garrison' ? 2 : 3;
    factions.sort((a, b) => {
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return b.tileCount - a.tileCount;
    });

    const placedBoxes = this.labelBoxes;
    let placedCount = 0;

    for (let i = 0; i < factions.length; i += 1) {
      const faction = factions[i];
      const isPlayer = faction.id === PLAYER_ID;
      const isNation = faction.type === 'nation';
      const isGarrison = faction.type === 'garrison';
      const isBot = faction.type === 'bot';

      if (faction.id !== leaderId && isBot && faction.tileCount < 75 && relativeZoom < 2.2) continue;
      if (faction.id !== leaderId && isBot && faction.tileCount < 35 && relativeZoom < 3.4) continue;
      if (isGarrison && relativeZoom < 1.35) continue;

      const centroid = simulation.getFactionLabelPosition(faction);
      if (!centroid) continue;
      if (!inViewport(viewBounds, centroid.x, centroid.y, labelMargin)) continue;

      const pos = camera.worldToScreen(centroid.x, centroid.y);
      const sx = Math.round(pos.x);
      let sy = Math.round(pos.y);

      // Odsuń etykietę czysto pod cokół, jeśli pokrywa się ze Stolicą
      if (faction.capital) {
        const capPos = camera.worldToScreen(faction.capital.x, faction.capital.y);
        if (Math.hypot(sx - capPos.x, sy - capPos.y) < Math.max(24, unit * 11)) {
          sy = Math.round(capPos.y + unit * 4 + 21);
        }
      }

      if (sx < -80 || sx > this.viewWidth + 80 || sy < -60 || sy > this.viewHeight + 60) {
        continue;
      }

      const isLeader = faction.id === leaderId;
      const isAllied =
        !isPlayer && (isNation || faction.type === 'player') && simulation.diplomacy.isAllied(PLAYER_ID, faction.id, simulation.elapsedSeconds);
      const isTraitor = simulation.diplomacy.isTraitor(faction.id, simulation.elapsedSeconds);
      const name = this.playerNameOverrides?.get(faction.id) ?? faction.name;
      const nameText = isTraitor ? `☠ ${name}` : name;
      const troopText = formatTroops(faction.soldiers);

      // Lekkie, dynamiczne skalowanie czcionki z wielkością terytorium i przybliżeniem (bez ciężkich ramek)
      const areaSpan = Math.sqrt(faction.tileCount) * camera.zoom;
      let nameSize = isPlayer
        ? Math.max(11.5, Math.min(19.5, 9.8 + areaSpan * 0.085))
        : isNation
          ? Math.max(9.5, Math.min(17.0, 8.2 + areaSpan * 0.075))
          : Math.max(8.5, Math.min(11.5, 7.8 + areaSpan * 0.05));
      const labelFont = (size) => `800 ${size.toFixed(1)}px Outfit, system-ui, sans-serif`;
      const originalFont = ctx.font;
      ctx.font = labelFont(nameSize);
      const measuredWidth = ctx.measureText(nameText).width;
      const maxNameWidth = Math.min(290, this.viewWidth * 0.62);
      let nameW = measuredWidth;
      if (measuredWidth > maxNameWidth) {
        nameSize = Math.max(8.5, nameSize * maxNameWidth / measuredWidth);
        ctx.font = labelFont(nameSize);
        nameW = Math.min(maxNameWidth, ctx.measureText(nameText).width);
      }
      ctx.font = originalFont;
      const troopSize = Math.max(8.5, nameSize - 1.3);
      const lineGap = Math.round(nameSize * 0.62);

      const isHuman = faction.type === 'player';
      const playerFlag = isHuman ? this.playerFlagOverrides.get(faction.id) ?? faction.flag : undefined;
      const hasFlag = isHuman || (isNation && faction.flagColors);
      const flagH = Math.max(8, nameSize * 0.95);
      const flagW = flagH * 1.48;
      const flagSpace = hasFlag ? flagW + nameSize * 0.35 : 0;
      const boxW = Math.max(54, nameW + flagSpace + 8);
      const boxH = Math.round(nameSize + troopSize + 8);
      const boxX = sx - boxW * 0.5;
      const boxY = sy - boxH * 0.5;
      if (boxX + boxW < 0 || boxX > this.viewWidth || boxY + boxH + 10 < 0 || boxY - 18 > this.viewHeight) continue;

      if (!isPlayer && (isBot || relativeZoom < 2.1)) {
        let overlaps = false;
        for (let k = 0; k < placedCount; k += 1) {
          const other = placedBoxes[k];
          if (boxX < other.x + other.w + 3 && boxX + boxW + 3 > other.x &&
              boxY < other.y + other.h + 3 && boxY + boxH + 3 > other.y) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
      }
      const box = placedBoxes[placedCount] ??= {};
      box.x = boxX;
      box.y = isLeader ? boxY - 12 : boxY;
      box.w = boxW;
      box.h = isLeader ? boxH + 12 : boxH;
      placedCount += 1;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const textCenterX = sx + flagSpace * 0.5;

      // Korona Lidera nad prowadzącym
      if (isLeader) {
        drawCrownIcon25D(ctx, textCenterX, sy - lineGap - Math.round(nameSize * 0.85) - 3, isPlayer ? 1.05 : 0.88);
      }

      ctx.font = labelFont(nameSize);
      if (hasFlag) {
        const flagX = sx - (nameW + flagSpace) * 0.5;
        const flagY = sy - lineGap - flagH * 0.5;
        const vector = isHuman && !playerFlag?.image ? this.getPhotoFlag(playerFlagImageSource(playerFlag)) : null;
        if (vector) {
          ctx.fillStyle = '#0c1520';
          ctx.fillRect(flagX - 1, flagY - 1, flagW + 2, flagH + 2);
          ctx.drawImage(vector, flagX, flagY, flagW, flagH);
        } else if (!this.drawFactionPhoto(ctx, faction, flagX, flagY, flagW, flagH)) {
          drawNationFlag25D(ctx, flagX, flagY, faction.flagColors, isHuman ? playerFlag ?? null : undefined, flagW, flagH);
        }
      }

      ctx.lineWidth = isBot ? 2.2 : 2.9;
      ctx.strokeStyle = isTraitor ? 'rgba(90, 12, 16, 0.96)' : 'rgba(8, 15, 24, 0.9)';
      ctx.lineJoin = 'round';
      ctx.strokeText(nameText, textCenterX, sy - lineGap, maxNameWidth);
      ctx.fillStyle = isTraitor
        ? '#fca5a5'
        : isPlayer
          ? '#ffffff'
          : isAllied
            ? '#86efac'
            : isNation
              ? '#f3f7fb'
              : '#d2dae2';
      ctx.fillText(nameText, textCenterX, sy - lineGap, maxNameWidth);

      ctx.font = `700 ${troopSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.lineWidth = isBot ? 2.1 : 2.6;
      ctx.strokeText(troopText, sx, sy + lineGap);
      ctx.fillStyle = isTraitor
        ? '#fecaca'
        : isPlayer
          ? '#ffe28a'
          : isAllied
            ? '#bbf7d0'
            : isNation
              ? '#d8e6f4'
              : '#b7c3cf';
      ctx.fillText(troopText, sx, sy + lineGap);

      ctx.restore();
    }
  }

  /**
   * Rysuje czerwone etykiety z liczbą pozostałego wojska przy aktywnych liniach frontu (z lekkim pulsowaniem podczas walki).
   */
  drawAttackFrontLabels(ctx, simulation, camera, animTimeSec = 0, viewBounds = null, playerOnly = false) {
    if (!simulation.attacks.length) return;
    const player = simulation.getPlayerFaction();
    const playerCentroid = player ? simulation.getFactionCentroid(player) : null;
    const playerScreen = playerCentroid
      ? camera.worldToScreen(playerCentroid.x, playerCentroid.y)
      : null;

    const pulse = 0.5 + 0.5 * Math.sin(animTimeSec * 7.5);

    ctx.save();
    ctx.font = '700 11.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < simulation.attacks.length; i += 1) {
      const attack = simulation.attacks[i];
      const isPlayerInvolved =
        attack.attackerId === PLAYER_ID || attack.targetOwnerId === PLAYER_ID;
      if (!isPlayerInvolved && (playerOnly || attack.troopsRemaining < 450)) continue;

      const center = simulation.getAttackFrontCenter(attack);
      if (
        viewBounds &&
        (center.x < viewBounds.minX ||
          center.x > viewBounds.maxX ||
          center.y < viewBounds.minY ||
          center.y > viewBounds.maxY)
      ) {
        continue;
      }
      const pos = camera.worldToScreen(center.x, center.y);
      let sx = Math.round(pos.x);
      let sy = Math.round(pos.y);

      if (attack.attackerId === PLAYER_ID && playerScreen) {
        const dx = sx - playerScreen.x;
        const dy = sy - playerScreen.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 32) {
          const origScreen = camera.worldToScreen(attack.originX, attack.originY);
          const ox = origScreen.x - playerScreen.x;
          const oy = origScreen.y - playerScreen.y;
          const olen = Math.hypot(ox, oy) || 1;
          sx = Math.round(playerScreen.x + (ox / olen) * 34);
          sy = Math.round(playerScreen.y + (oy / olen) * 28);
        }
      }

      if (sx < -40 || sx > this.viewWidth + 40 || sy < -40 || sy > this.viewHeight + 40) {
        continue;
      }

      const isCombat = attack.targetOwnerId > 0;
      const label = formatTroops(attack.troopsRemaining);
      const tw = Math.ceil(ctx.measureText(label).width);
      const bw = tw + 12;
      const bh = 19;
      const bx = Math.round(sx - bw * 0.5);
      const by = Math.round(sy - bh * 0.5);

      ctx.fillStyle =
        attack.attackerId === PLAYER_ID
          ? isCombat
            ? `rgba(176, 24, 24, ${(0.88 + pulse * 0.1).toFixed(2)})`
            : 'rgba(156, 22, 22, 0.92)'
          : 'rgba(92, 24, 24, 0.88)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle =
        attack.attackerId === PLAYER_ID
          ? isCombat
            ? `rgba(255, ${Math.round(115 + pulse * 85)}, 92, 0.98)`
            : '#ff6b63'
          : '#f59e0b';
      ctx.lineWidth = isCombat ? 1.5 : 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, sx, sy + 0.5);
    }

    ctx.restore();
  }

  drawDefenseShipsLayer(ctx, simulation, camera, viewBounds) {
    const ships = simulation.naval.defenseShips;
    if (ships.length === 0) return;
    ctx.save();
    try {
      const radius = DEFENSE_SHIP_RADIUS;
      const hullScale = Math.max(0.9, Math.min(2.2, camera.zoom * 0.51));
      for (const ship of ships) {
        if (ship.mode === 'docked') continue;
        const hullVisible = inViewport(viewBounds, ship.x, ship.y, 10 * hullScale / camera.zoom);
        const ringVisible = ship.ownerId === PLAYER_ID && ship.mode === 'stationed' &&
          inViewport(viewBounds, ship.x, ship.y, radius);
        if (!hullVisible && !ringVisible) continue;
        const pos = camera.worldToScreen(ship.x, ship.y);
        if (ringVisible) {
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, radius * camera.zoom, 0, Math.PI * 2);
          ctx.strokeStyle = '#2dd4bf';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([6, 6]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (!hullVisible) continue;
        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(ship.angle);
        ctx.scale(hullScale, hullScale);
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(3, -3.1);
        ctx.lineTo(-7, -2.6);
        ctx.lineTo(-7, 2.6);
        ctx.lineTo(3, 3.1);
        ctx.closePath();
        ctx.fillStyle = '#527383';
        ctx.strokeStyle = '#102535';
        ctx.lineWidth = 1.1;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = simulation.factions.get(ship.ownerId)?.colorHex ?? '#2dd4bf';
        ctx.fillRect(-6, -1.5, 6, 3);
        ctx.fillStyle = '#d1edf1';
        ctx.fillRect(0, -1.7, 3.4, 3.4);
        ctx.restore();
      }
    } catch (error) {
      console.error('Nie udało się narysować okrętów obronnych.', error);
    } finally {
      ctx.restore();
    }
  }

  drawAirPatrolsAndShipContacts(ctx, simulation, camera, viewBounds) {
    if (simulation.airPatrols.length === 0 && simulation.airTradeFlights.length === 0 && simulation.airMissions.length === 0 && !simulation.getPlayerFaction()?.radars.length) return;
    ctx.save();
    try {
      const margin = 25 / camera.zoom;
      ctx.strokeStyle = '#7dd3fc';
      ctx.lineWidth = 1.3;
      ctx.setLineDash(EFFECT_DASH);
      for (const plane of simulation.airPatrols) {
        if (plane.ownerId !== PLAYER_ID || plane.mode === 'returning' ||
            !inViewport(viewBounds, plane.targetX, plane.targetY, PATROL_RADIUS)) continue;
        const center = camera.worldToScreen(plane.targetX, plane.targetY);
        ctx.beginPath();
        ctx.arc(center.x, center.y, PATROL_RADIUS * camera.zoom, 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.setLineDash(EMPTY_DASH);

      const patrols = simulation.airPatrols;
      const flights = simulation.airTradeFlights;
      const missions = simulation.airMissions;
      const civilianCount = patrols.length + flights.length;
      for (let i = 0; i < civilianCount + missions.length; i += 1) {
        const plane = i < patrols.length ? patrols[i]
          : i < civilianCount ? flights[i - patrols.length] : missions[i - civilianCount];
        if (!inViewport(viewBounds, plane.x, plane.y, margin)) continue;
        const pos = camera.worldToScreen(plane.x, plane.y);
        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(plane.angle);
        const cargo = plane.partnerId !== undefined;
        if (cargo || plane.kind) {
          ctx.strokeStyle = plane.kind === 'support' ? '#fbbf24' : plane.kind === 'drop' ? '#67e8f9' : '#d1f6f88c';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(-7, 0);
          ctx.lineTo(-23, 0);
          ctx.stroke();
          if (cargo) ctx.scale(0.75, 0.75);
        }
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(1, -2);
        ctx.lineTo(-4, -8);
        ctx.lineTo(-6, -8);
        ctx.lineTo(-4, -2);
        ctx.lineTo(-8, -3);
        ctx.lineTo(-8, 3);
        ctx.lineTo(-4, 2);
        ctx.lineTo(-6, 8);
        ctx.lineTo(-4, 8);
        ctx.lineTo(1, 2);
        ctx.closePath();
        ctx.fillStyle = plane.kind === 'support' ? '#fbbf24' : plane.kind === 'drop' ? '#67e8f9' : cargo ? '#ffe4a0' : (plane.ownerId === PLAYER_ID ? '#e0f2fe' : simulation.factions.get(plane.ownerId)?.colorHex ?? '#e0f2fe');
        ctx.strokeStyle = '#172c42';
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      if (!simulation.getPlayerFaction()?.radars.length &&
          !patrols.some((plane) => plane.ownerId === PLAYER_ID && plane.mode !== 'returning')) return;
      const naval = simulation.naval;
      for (let i = 0; i < naval.transports.length + naval.tradeShips.length + naval.defenseShips.length; i += 1) {
        const tradeIndex = i - naval.transports.length;
        const ship = tradeIndex < 0 ? naval.transports[i] : naval.tradeShips[tradeIndex] ??
          naval.defenseShips[tradeIndex - naval.tradeShips.length];
        if (ship.mode === 'docked' || !inViewport(viewBounds, ship.x, ship.y, margin)) continue;
        const ownerId = ship.ownerId ?? ship.ownerFactionId;
        const radar = simulation.isShipDetectedByRadar(PLAYER_ID, ownerId, ship.x, ship.y);
        if (!radar && (ship.portId != null || !simulation.isShipDetectedByPatrol(PLAYER_ID, ownerId, ship.x, ship.y))) continue;
        const pos = camera.worldToScreen(ship.x, ship.y);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 13, 0, 2 * Math.PI);
        ctx.strokeStyle = radar ? '#67e8f9' : '#ffb55e';
        ctx.stroke();
      }
    } catch (error) {
      console.error('Nie udało się narysować patroli lub wykrytych statków.', error);
    } finally {
      ctx.restore();
    }
  }

  applyBombShake(ctx, simulation, camera) {
    let moveX = 0;
    let moveY = 0;
    for (const flash of simulation.missileFlashes) {
      const age = simulation.elapsedSeconds - flash.startedAt;
      if (!flash.impactType || age < 0 || age > 0.42) continue;
      const center = camera.worldToScreen(flash.x, flash.y);
      const radius = flash.radius * camera.zoom;
      if (center.x + radius < 0 || center.x - radius > this.viewWidth ||
          center.y + radius < 0 || center.y - radius > this.viewHeight) continue;
      const intensity = Math.min(5, radius * 0.055) * (1 - age / 0.42);
      moveX += Math.sin(age * 126 + flash.x) * intensity;
      moveY += Math.sin(age * 149 + flash.y) * intensity * 0.72;
    }
    ctx.translate(Math.max(-6, Math.min(6, moveX)), Math.max(-4, Math.min(4, moveY)));
  }

  drawFalloutLayer(ctx, simulation, camera, viewBounds) {
    if (!simulation.falloutZones.length) return;
    this.falloutTextures ??= new WeakMap();
    ctx.save();
    try {
      // Tekstura jednej strefy powstaje raz, po jednym pikselu na pole mapy.
      ctx.imageSmoothingEnabled = false;
      for (const zone of simulation.falloutZones) {
        const remaining = zone.expiresTick - simulation.simTickCount;
        if (remaining <= 0 || !inViewport(viewBounds, zone.x, zone.y, zone.radius)) continue;
        let texture = this.falloutTextures.get(zone);
        if (!texture) {
          const left = Math.max(0, zone.x - zone.radius);
          const top = Math.max(0, zone.y - zone.radius);
          const width = Math.min(simulation.width, zone.x + zone.radius + 1) - left;
          const height = Math.min(simulation.height, zone.y + zone.radius + 1) - top;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const buffer = canvas.getContext('2d');
          if (!buffer) continue;
          const pixels = buffer.createImageData(width, height);
          for (let y = top; y < top + height; y += 1) {
            for (let x = left; x < left + width; x += 1) {
              if (simulation.mapData.grid[y * simulation.width + x] === TERRAIN.WATER) continue;
              const tier = getFalloutTileTier(zone, x, y);
              if (!tier) continue;
              const fleck = (Math.imul(x + 7, 7937) ^ Math.imul(y + 9, 4919)) & 31;
              const p = ((y - top) * width + x - left) * 4;
              pixels.data[p] = tier === 2 ? 28 + fleck * 2 : 86 + fleck;
              pixels.data[p + 1] = tier === 2 ? 62 + fleck * 5 : 164 + fleck * 2;
              pixels.data[p + 2] = tier === 2 ? 21 + fleck : 28 + fleck;
              pixels.data[p + 3] = tier === 2 ? 248 : 144 + fleck * 2;
            }
          }
          buffer.putImageData(pixels, 0, 0);
          texture = { canvas, left, top };
          this.falloutTextures.set(zone, texture);
        }
        ctx.globalAlpha = Math.min(1, remaining / 180);
        const point = camera.worldToScreen(texture.left, texture.top);
        ctx.drawImage(texture.canvas, point.x, point.y, texture.canvas.width * camera.zoom, texture.canvas.height * camera.zoom);
      }
    } catch (error) {
      console.error('Nie udało się narysować stref skażenia.', error);
    } finally {
      ctx.restore();
    }
  }

  drawMissileTargetRing(ctx, target, radius, label, grouped = false) {
    if (radius < 2) return;
    ctx.save();
    try {
      ctx.setLineDash(EFFECT_DASH);
      ctx.beginPath();
      ctx.arc(target.x, target.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = '#172416';
      ctx.lineWidth = grouped ? 2 : 4;
      ctx.stroke();
      ctx.strokeStyle = grouped ? '#afff68' : '#ddff97';
      ctx.lineWidth = grouped ? 1 : 2;
      ctx.stroke();
      if (label) {
        ctx.setLineDash(EMPTY_DASH);
        ctx.font = '800 11px Outfit, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.strokeStyle = '#15200e';
        ctx.lineWidth = 3;
        ctx.strokeText(label, target.x, target.y - 5);
        ctx.fillStyle = '#ddff97';
        ctx.fillText(label, target.x, target.y - 5);
      }
    } finally {
      ctx.restore();
    }
  }

  drawMissileAim(ctx, simulation, camera, viewBounds, order, pointer) {
    const target = order.target ?? (pointer && camera.screenToWorld(pointer.x, pointer.y));
    if (!target) return;
    const x = Math.floor(target.x);
    const y = Math.floor(target.y);
    const faction = simulation.getFactionAt(x, y);
    if (!faction || faction.id === PLAYER_ID || simulation.diplomacy.isAllied(PLAYER_ID, faction.id, simulation.elapsedSeconds)) return;
    const { fallout } = getBombRadii(order.type, simulation.width, simulation.height);
    const isMirv = order.type === 'mirv';
    const radius = isMirv ? getMirvScatterRadius(simulation.width, simulation.height) + fallout : fallout;
    if (!inViewport(viewBounds, x, y, radius)) return;
    this.drawMissileTargetRing(ctx, camera.worldToScreen(x + 0.5, y + 0.5), radius * camera.zoom,
      isMirv ? 'Maksymalny zasięg MIRV' : 'Obszar skażenia');
  }

  drawBombBlast(ctx, center, flash, progress, zoom) {
    const { x, y } = center;
    const reach = Math.max(9, flash.radius * zoom);
    const fireSize = Math.max(7, flash.coreRadius * zoom);
    const wave = Math.min(1, progress * 2.4);
    ctx.save();
    try {
      if (wave < 1) {
        const radius = Math.max(2, reach * (1 - (1 - wave) ** 2));
        ctx.globalAlpha = (1 - wave) * 0.82;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffe5ae';
        ctx.lineWidth = Math.max(2, Math.min(8, reach * 0.055)) * (1 - wave * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, radius * 0.81, 0, Math.PI * 2);
        ctx.strokeStyle = '#ff9b48';
        ctx.lineWidth *= 0.52;
        ctx.stroke();
      }

      if (progress < 0.52) {
        const flashSize = fireSize * (0.32 + Math.min(1, progress * 6) * 1.15);
        const fire = ctx.createRadialGradient(x, y, 0, x, y, flashSize);
        fire.addColorStop(0, '#fffde9');
        fire.addColorStop(0.33, '#ffe175');
        fire.addColorStop(0.68, '#ff762f');
        fire.addColorStop(1, 'rgba(185, 49, 18, 0)');
        ctx.globalAlpha = Math.max(0, 1 - progress / 0.52);
        ctx.fillStyle = fire;
        ctx.beginPath();
        ctx.arc(x, y, flashSize, 0, Math.PI * 2);
        ctx.fill();
      }

      if (progress >= 0.08) {
        ctx.globalAlpha = Math.min(0.78, (progress - 0.08) * 4) * Math.min(1, (1 - progress) * 3);
        for (let i = 0; i < 6; i += 1) {
          const offset = (i - 2.5) * fireSize * 0.22 * (0.6 + progress * 0.85);
          const height = fireSize * (0.22 + progress * (0.52 + (i % 3) * 0.14));
          const size = fireSize * (0.23 + progress * (0.23 + (i % 2) * 0.14));
          ctx.beginPath();
          ctx.arc(x + offset, y - height, size, 0, Math.PI * 2);
          ctx.fillStyle = i % 2 ? '#332827' : '#1c1a21';
          ctx.fill();
        }
      }
    } finally {
      ctx.restore();
    }
  }

  drawMissilesLayer(ctx, simulation, camera, viewBounds) {
    if (!simulation.missiles.length && !simulation.missileFlashes.length) return;
    const now = simulation.elapsedSeconds;
    ctx.save();
    try {
      for (const missile of simulation.missiles) {
        const from = camera.worldToScreen(missile.fromX, missile.fromY);
        const target = camera.worldToScreen(missile.x, missile.y);
        const isWarhead = missile.phase === 'warhead';
        const { fallout } = getBombRadii(missile.type, simulation.width, simulation.height);
        const targets = missile.targets;
        if (missile.phase === 'carrier' && targets?.length) {
          for (const point of targets) {
            if (inViewport(viewBounds, point.x, point.y, fallout)) {
              this.drawMissileTargetRing(ctx, camera.worldToScreen(point.x + 0.5, point.y + 0.5), fallout * camera.zoom, null, true);
            }
          }
        } else if (inViewport(viewBounds, missile.x, missile.y, fallout)) {
          const label = isWarhead ? null : 'Obszar skażenia';
          this.drawMissileTargetRing(ctx, camera.worldToScreen(missile.x + 0.5, missile.y + 0.5), fallout * camera.zoom, label, isWarhead);
        }
        const lift = Math.min(isWarhead ? 38 : 68, Math.hypot(target.x - from.x, target.y - from.y) * 0.25);
        const visibleFlight = Math.max(from.x, target.x) >= -5 && Math.min(from.x, target.x) <= this.viewWidth + 5 &&
          Math.max(from.y, target.y) >= -5 && Math.min(from.y, target.y) - lift * 2 <= this.viewHeight + 5;
        if (!visibleFlight && !missile.intercepts.some((shot) =>
          now < shot.arrivalAt && inViewport(viewBounds, shot.x, shot.y, 72 / camera.zoom))) continue;
        const position = simulation.getMissilePosition(missile);
        const point = camera.worldToScreen(position.x, position.y);
        point.y -= 4 * lift * position.progress * (1 - position.progress);
        if (visibleFlight) {
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.quadraticCurveTo((from.x + target.x) / 2, (from.y + target.y) / 2 - lift * 2, target.x, target.y);
          ctx.strokeStyle = isWarhead ? '#fbbf67' : '#fb923c';
          ctx.lineWidth = missile.phase === 'carrier' ? 3 : 2;
          ctx.setLineDash(isWarhead ? EMPTY_DASH : EFFECT_DASH);
          ctx.stroke();
          ctx.setLineDash(EMPTY_DASH);
          ctx.beginPath();
          ctx.arc(point.x, point.y, isWarhead ? 3.5 : 5, 0, Math.PI * 2);
          ctx.fillStyle = isWarhead ? '#fff6db' : '#fff1cc';
          ctx.fill();
        }

        for (const shot of missile.intercepts) {
          if (now >= shot.arrivalAt) continue;
          const launch = camera.worldToScreen(shot.x, shot.y);
          const progress = (now - shot.launchedAt) / (shot.arrivalAt - shot.launchedAt);
          const interception = simulation.getMissilePosition(missile, shot.arrivalAt);
          const end = camera.worldToScreen(interception.x, interception.y);
          end.y -= 4 * lift * interception.progress * (1 - interception.progress);
          const x = launch.x + (end.x - launch.x) * progress;
          const y = launch.y + (end.y - launch.y) * progress;
          ctx.beginPath();
          ctx.moveTo(launch.x, launch.y);
          ctx.lineTo(x, y);
          ctx.strokeStyle = '#67e8f9';
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fillStyle = '#a5f3fc';
          ctx.fill();
        }
      }

      for (const flash of simulation.missileFlashes) {
        if (!inViewport(viewBounds, flash.x, flash.y, Math.max(5 / camera.zoom, flash.radius))) continue;
        const center = camera.worldToScreen(flash.x, flash.y);
        const progress = Math.min(1, Math.max(0, (now - flash.startedAt) / (flash.expiresAt - flash.startedAt)));
        if (flash.impactType) {
          this.drawBombBlast(ctx, center, flash, progress, camera.zoom);
          continue;
        }
        ctx.globalAlpha = Math.max(0, 1 - progress);
        ctx.beginPath();
        if (flash.kind === 'mirv-split') {
          const ring = 6 + flash.radius * camera.zoom * progress;
          ctx.arc(center.x, center.y, ring, 0, Math.PI * 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#fff3bb';
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(center.x, center.y, ring * 0.56, 0, Math.PI * 2);
          ctx.fillStyle = '#fffbdc';
          ctx.fill();
          continue;
        }
        ctx.arc(center.x, center.y, Math.max(5, flash.radius * camera.zoom * (0.25 + 0.75 * progress)), 0, Math.PI * 2);
        ctx.fillStyle = flash.kind === 'intercept' ? '#9aebff' : flash.kind === 'mirv-impact' ? '#ff8b57' : '#ffb762';
        ctx.fill();
      }
    } catch (error) {
      console.error('Nie udało się narysować toru rakiety.', error);
    } finally {
      ctx.restore();
    }
  }

  drawMinesLayer(ctx, simulation, camera, viewBounds) {
    if (simulation.mines.size === 0 && simulation.mineBlasts.length === 0) return;

    ctx.save();
    try {
      const { minX, maxX, minY, maxY } = viewBounds;
      for (const [idx, ownerId] of simulation.mines) {
        const x = idx % simulation.width + 0.5;
        const y = Math.floor(idx / simulation.width) + 0.5;
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        const isOwn = ownerId === PLAYER_ID;
        if (!isOwn && !simulation.isEnemyMineRevealed(PLAYER_ID, idx)) continue;

        const pos = camera.worldToScreen(x, y);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#25241d';
        ctx.strokeStyle = isOwn ? '#ffd26f' : '#fb7185';
        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();
      }

      for (const blast of simulation.mineBlasts) {
        if (!inViewport(viewBounds, blast.x, blast.y, Math.max(7 / camera.zoom, MINE_BLAST_RADIUS))) continue;
        const pos = camera.worldToScreen(blast.x + 0.5, blast.y + 0.5);
        const progress = blast.age / blast.duration;
        const radius = Math.max(6, MINE_BLAST_RADIUS * camera.zoom);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, radius * (0.35 + 0.65 * progress), 0, Math.PI * 2);
        ctx.globalAlpha = 1 - progress;
        ctx.fillStyle = '#fff0b0';
        ctx.strokeStyle = '#ff9b42';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      }
    } catch (error) {
      console.error('Nie udało się narysować min.', error);
    } finally {
      ctx.restore();
    }
  }

  /**
   * Rysuje unoszące się i zanikające nagrody złota (np. "+650 złota", "+1.8K złota (Stolica!)").
   */
  drawFloatingTextsLayer(ctx, simulation, camera, viewBounds = null, rewardsOnly = false) {
    if (!simulation.floatingTexts || simulation.floatingTexts.length === 0) return;

    ctx.save();
    ctx.font = '800 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let drawn = 0;
    for (let i = simulation.floatingTexts.length - 1; i >= 0 && drawn < MAX_VISIBLE_INCOME_BUBBLES; i -= 1) {
      const ft = simulation.floatingTexts[i];
      if (ft.recipientId == null ? rewardsOnly : ft.recipientId !== PLAYER_ID) continue;
      if (
        viewBounds &&
        (ft.x < viewBounds.minX || ft.x > viewBounds.maxX || ft.y < viewBounds.minY || ft.y > viewBounds.maxY)
      ) {
        continue;
      }
      const progress = Math.min(1, ft.age / ft.duration);
      const alpha = progress < 0.7 ? 1 : Math.max(0, 1 - (progress - 0.7) / 0.3);
      const pos = camera.worldToScreen(ft.x, ft.y);
      const sx = Math.round(pos.x);
      const sy = Math.round(pos.y - (ft.bubble ? 34 : 12) - progress * 34);
      if (sy < 0 || sy > this.viewHeight) continue;
      drawn += 1;

      ctx.globalAlpha = alpha;
      if (ft.bubble) {
        ctx.fillStyle = '#101c29';
        ctx.beginPath();
        ctx.moveTo(sx - 5, sy + 8);
        ctx.lineTo(sx, sy + 16);
        ctx.lineTo(sx + 5, sy + 8);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = ft.color;
        ctx.stroke();
      }
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(10, 18, 28, 0.95)';
      ctx.strokeText(ft.text, sx, sy);
      ctx.fillStyle = ft.color || '#ffe07d';
      ctx.fillText(ft.text, sx, sy);
    }

    ctx.restore();
  }

  drawCapitalsLayer(
    ctx,
    mapData,
    camera,
    hoveredCapital,
    showAllBotZones,
    flashedCapitalId,
    simulation,
    animTimeSec,
    viewBounds,
    detail
  ) {
    const capitals = mapData.capitals || [];
    if (capitals.length === 0) return;

    const unit = this.getCapitalPixelUnit(camera);
    const baseZoom = camera.getFitZoom();
    const relativeZoom = camera.zoom / Math.max(0.15, baseZoom);
    const labelThreshold = capitals.length <= 16 ? 1.35 : 1.75;
    const showAllLabels = detail === 2 && relativeZoom >= labelThreshold;
    const allowOffsetFallback = relativeZoom >= 2.2;

    const visible = [];
    for (let i = 0; i < capitals.length; i += 1) {
      const cap = capitals[i];
      if (simulation?.destroyedLandmarkIds?.has(cap.id)) continue;
      const padWorld = showAllBotZones || hoveredCapital?.id === cap.id || flashedCapitalId === cap.id
        ? (cap.spawnBlockedRadius || 20) + 16 : 24 * unit / camera.zoom;
      if (
        viewBounds &&
        (cap.x + padWorld < viewBounds.minX ||
          cap.x - padWorld > viewBounds.maxX ||
          cap.y + padWorld < viewBounds.minY ||
          cap.y - padWorld > viewBounds.maxY)
      ) {
        continue;
      }
      const pos = camera.worldToScreen(cap.x, cap.y);
      const radiusPx = (cap.spawnBlockedRadius || 20) * camera.zoom;
      let ownerFaction = null;
      if (simulation && simulation.active) {
        ownerFaction = simulation.getFactionAt(cap.x, cap.y);
      }
      visible.push({
        cap,
        ownerFaction,
        sx: Math.round(pos.x),
        sy: Math.round(pos.y),
        radiusPx,
        heightUnits: 14,
      });
    }
    visible.sort((a, b) => a.sy - b.sy);

    // 1. Strefy ochronne lokacji startowych (tylko podczas COUNTDOWN lub przed startem)
    for (let i = 0; i < visible.length; i += 1) {
      const item = visible[i];
      if (!item.cap.isBotCapital) continue;
      const isFlashed = flashedCapitalId && flashedCapitalId === item.cap.id;
      const isHovered = hoveredCapital && hoveredCapital.id === item.cap.id;
      if (isFlashed) {
        this.drawBotProtectedZone(ctx, item.sx, item.sy, item.radiusPx, 'error');
      } else if (isHovered && (!simulation || !simulation.active)) {
        this.drawBotProtectedZone(ctx, item.sx, item.sy, item.radiusPx, 'hover');
      } else if (showAllBotZones) {
        this.drawBotProtectedZone(ctx, item.sx, item.sy, item.radiusPx, 'normal');
      }
    }

    // 2. Zabytki 2.5D (Y-sorted) — historyczne miasta pod kontrolą Garnizonu mają stalowy proporzec,
    // a po podbiciu przez Gracza lub Nację zyskują srebrno-błękitną aurę Dużego Miasta!
    for (let i = 0; i < visible.length; i += 1) {
      const item = visible[i];
      const isHovered = Boolean(hoveredCapital && hoveredCapital.id === item.cap.id);
      const isActiveFoundedCap = Boolean(
        item.ownerFaction &&
          item.ownerFaction.capital &&
          item.ownerFaction.capital.originalCapId === item.cap.id
      );
      const isCapturedGrandCity = Boolean(
        item.ownerFaction &&
          (item.ownerFaction.type === 'player' || item.ownerFaction.type === 'nation')
      );
      const ownerColor = isCapturedGrandCity
        ? item.ownerFaction.colorHex
        : item.ownerFaction && item.ownerFaction.type === 'garrison'
          ? '#94a3b8'
          : '#526478';

      if (!detail && !showAllBotZones && !isHovered && !isActiveFoundedCap && item.cap.tier > 1) {
        ctx.fillStyle = ownerColor;
        ctx.fillRect(item.sx - 1, item.sy - 1, 3, 3);
        continue;
      }
      const modelHeight = drawLandmark25D(
        ctx,
        item.sx,
        item.sy,
        unit,
        getCapitalModelType(item.cap),
        isHovered,
        {
          animTimeSec,
          pixelRatio: this.dpr,
          ownerColor,
          showGoldAura: isActiveFoundedCap,
          showGrandCityAura: isCapturedGrandCity && !isActiveFoundedCap,
        }
      );
      item.heightUnits = modelHeight;
      const integratedSite = item.ownerFaction?.grandCities?.find((site) => site.id === item.cap.id ||
        (site.x === item.cap.x && site.y === item.cap.y));
      const seconds = simulation?.getIntegrationSeconds(integratedSite);
      if (seconds) this.drawSiteLabel(ctx, item.sx, item.sy + 4 * unit + 8, 'Stolica', seconds, 11);
      if (!(isActiveFoundedCap && item.ownerFaction?.id === PLAYER_ID)) {
        this.drawFactionPhoto(ctx, item.ownerFaction, item.sx + Math.round(unit * 5), item.sy - Math.round(modelHeight * unit));
      }

      if (isHovered) {
        this.drawHoverBrackets(ctx, item.sx, item.sy, unit, modelHeight);
      }
    }

    // 3. Etykiety nazw stolic
    const placedBoxes = [];

    if (hoveredCapital && (!simulation || !simulation.active)) {
      const hoveredItem = visible.find((item) => item.cap.id === hoveredCapital.id);
      if (hoveredItem) {
        const box = this.drawCapitalTooltip(
          ctx,
          hoveredItem.cap,
          hoveredItem.sx,
          hoveredItem.sy,
          unit,
          hoveredItem.heightUnits,
          hoveredItem.ownerFaction
        );
        placedBoxes.push(box);
      }
    }

    if (showAllLabels) {
      const labelOrder = [...visible].sort((a, b) => (a.cap.tier || 3) - (b.cap.tier || 3));
      for (let i = 0; i < labelOrder.length; i += 1) {
        const item = labelOrder[i];
        if (hoveredCapital && hoveredCapital.id === item.cap.id && (!simulation || !simulation.active)) {
          continue;
        }

        const candidates = this.buildLabelCandidates(
          ctx,
          item.cap.name,
          item.sx,
          item.sy,
          unit,
          item.heightUnits,
          allowOffsetFallback
        );

        let chosen = null;
        for (let c = 0; c < candidates.length; c += 1) {
          const cand = candidates[c];
          const overlaps = placedBoxes.some(
            (other) =>
              cand.x < other.x + other.w + 5 &&
              cand.x + cand.w + 5 > other.x &&
              cand.y < other.y + other.h + 4 &&
              cand.y + cand.h + 4 > other.y
          );
          if (!overlaps) {
            chosen = cand;
            break;
          }
        }

        if (chosen) {
          this.drawCapitalLabel(ctx, item.cap.name, chosen);
          placedBoxes.push(chosen);
        }
      }
    }
  }

  buildLabelCandidates(ctx, text, sx, sy, u, modelHeightUnits, includeOffsets) {
    ctx.font = '600 12px Outfit, system-ui, sans-serif';
    const textWidth = Math.ceil(ctx.measureText(text).width);
    const w = textWidth + 14;
    const h = 21;

    const topY = Math.round(sy - modelHeightUnits * u - h - 7);
    const primary = { x: Math.round(sx - w * 0.5), y: topY, w, h };

    if (!includeOffsets) {
      return [primary];
    }

    const bottomY = Math.round(sy + 4 * u + 6);
    const sidePad = Math.max(10, Math.round(7 * u));
    const midY = Math.round(sy - modelHeightUnits * u * 0.5 - h * 0.5);

    return [
      primary,
      { x: Math.round(sx - w * 0.5), y: bottomY, w, h },
      { x: Math.round(sx + sidePad), y: midY, w, h },
      { x: Math.round(sx - sidePad - w), y: midY, w, h },
      { x: Math.round(sx + sidePad), y: topY + 6, w, h },
      { x: Math.round(sx - sidePad - w), y: bottomY - 4, w, h },
    ];
  }

  drawHoverBrackets(ctx, cx, cy, u, modelHeightUnits) {
    ctx.strokeStyle = '#f4be52';
    ctx.lineWidth = 1.5;
    const pad = Math.max(9, u * 7);
    const top = Math.round(cy - modelHeightUnits * u - 5);
    const bottom = Math.round(cy + 3 * u + 4);
    const left = Math.round(cx - pad);
    const right = Math.round(cx + pad);
    const corner = 5;

    ctx.beginPath();
    ctx.moveTo(left, top + corner);
    ctx.lineTo(left, top);
    ctx.lineTo(left + corner, top);

    ctx.moveTo(right - corner, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, top + corner);

    ctx.moveTo(left, bottom - corner);
    ctx.lineTo(left, bottom);
    ctx.lineTo(left + corner, bottom);

    ctx.moveTo(right - corner, bottom);
    ctx.lineTo(right, bottom);
    ctx.lineTo(right, bottom - corner);
    ctx.stroke();
  }

  drawCapitalLabel(ctx, text, box) {
    ctx.fillStyle = 'rgba(13, 25, 39, 0.88)';
    ctx.fillRect(box.x, box.y, box.w, box.h);

    ctx.strokeStyle = 'rgba(164, 194, 224, 0.36)';
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);

    ctx.font = '600 12px Outfit, system-ui, sans-serif';
    ctx.fillStyle = '#edf2f7';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, Math.round(box.x + box.w * 0.5), Math.round(box.y + box.h * 0.5) + 0.5);
  }

  drawCapitalTooltip(ctx, cap, sx, sy, u, modelHeightUnits, ownerFaction = null) {
    const title = cap.landmark ? `${cap.name} · ${cap.landmark}` : cap.name;
    const bonusSuffix = cap.cityBonusLabel ? ` · ${cap.cityBonusLabel}` : '';
    const subtitle = ownerFaction
      ? ownerFaction.type === 'garrison'
        ? `Garnizon Miasta (${formatTroops(ownerFaction.soldiers)})${bonusSuffix}`
        : `Duże Miasto: ${ownerFaction.name}${bonusSuffix}`
      : cap.isBotCapital
        ? `Garnizon Miasta – zablokowana strefa startowa${bonusSuffix}`
        : cap.country || '';

    ctx.font = '700 12.5px Outfit, system-ui, sans-serif';
    const titleW = Math.ceil(ctx.measureText(title).width);
    ctx.font = '500 11px Outfit, system-ui, sans-serif';
    const subW = Math.ceil(ctx.measureText(subtitle).width);

    const padX = 11;
    const padY = 7;
    const w = Math.max(titleW, subW) + padX * 2;
    const h = 42;

    let x = Math.round(sx - w * 0.5);
    let y = Math.round(sy - modelHeightUnits * u - h - 11);

    if (x < 10) x = 10;
    if (x + w > this.viewWidth - 10) x = this.viewWidth - w - 10;
    if (y < 76) {
      y = Math.round(sy + 4 * u + 12);
    }

    ctx.fillStyle = 'rgba(12, 23, 36, 0.96)';
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = '#f0b443';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 12.5px Outfit, system-ui, sans-serif';
    ctx.fillStyle = '#fff6dc';
    ctx.fillText(title, x + padX, y + padY);

    ctx.font = '500 11px Outfit, system-ui, sans-serif';
    ctx.fillStyle = '#f0a695';
    ctx.fillText(subtitle, x + padX, y + padY + 17);

    return { x, y, w, h };
  }

  /**
   * Rysuje terytoria i białą ramkę widoku kamery co 300 ms.
   */
  renderMinimap(minimapCanvas, mapData, simulation, camera, nowMs = performance.now(), force = false) {
    if (!minimapCanvas || !mapData || !camera) return;
    const ownerGrid = simulation?.active ? simulation.ownerGrid : null;
    if (
      !force &&
      nowMs - this.minimapLastRefreshMs < MINIMAP_REFRESH_MS &&
      minimapCanvas === this.minimapLastCanvas &&
      mapData === this.minimapLastMap &&
      ownerGrid === this.minimapLastOwners
    ) return;

    try {
      const { width: srcW, height: srcH, grid } = mapData;
      if (!srcW || !srcH || !grid) return;
      const mw = MINIMAP_WIDTH;
      const mh = MINIMAP_HEIGHT;
      if (minimapCanvas.width !== mw) minimapCanvas.width = mw;
      if (minimapCanvas.height !== mh) minimapCanvas.height = mh;
      const mctx = minimapCanvas.getContext('2d');
      if (!mctx) return;

      const imageData = this.minimapImageData ??= mctx.createImageData(mw, mh);
      const data = imageData.data;
      const factionColors = new Map();
      if (ownerGrid) {
        for (const faction of simulation.factions.values()) {
          if (faction.tileCount > 0 && faction.rgb) factionColors.set(faction.id, faction.rgb);
        }
      }

      for (let py = 0; py < mh; py += 1) {
        const rowOffset = Math.floor(((py + 0.5) * srcH) / mh) * srcW;
        for (let px = 0; px < mw; px += 1) {
          const idx = rowOffset + Math.floor(((px + 0.5) * srcW) / mw);
          const off = (py * mw + px) * 4;
          const terrain = grid[idx];
          const terrainRgb = terrain === TERRAIN.HIGHLAND ? MINIMAP_HIGHLAND_RGB : MINIMAP_LAND_RGB;
          const rgb = terrain === TERRAIN.WATER
            ? MINIMAP_WATER_RGB
            : factionColors.get(ownerGrid?.[idx]) ?? terrainRgb;
          data[off] = rgb[0];
          data[off + 1] = rgb[1];
          data[off + 2] = rgb[2];
          data[off + 3] = 255;
        }
      }
      mctx.putImageData(imageData, 0, 0);

      const topLeft = camera.screenToWorld(0, 0);
      const bottomRight = camera.screenToWorld(camera.viewWidth, camera.viewHeight);
      const project = (coord, worldSize, canvasSize) =>
        Math.max(1, Math.min(canvasSize - 1, (coord * canvasSize) / worldSize));
      const left = project(topLeft.x, srcW, mw);
      const top = project(topLeft.y, srcH, mh);
      const width = project(bottomRight.x, srcW, mw) - left;
      const height = project(bottomRight.y, srcH, mh) - top;

      mctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
      mctx.lineWidth = 2.6;
      mctx.strokeRect(left, top, width, height);
      mctx.strokeStyle = '#ffffff';
      mctx.lineWidth = 1.3;
      mctx.strokeRect(left, top, width, height);

      this.minimapLastRefreshMs = nowMs;
      this.minimapLastCanvas = minimapCanvas;
      this.minimapLastMap = mapData;
      this.minimapLastOwners = ownerGrid;
    } catch (error) {
      console.error('Nie udało się odświeżyć minimapy.', error);
    }
  }
}
