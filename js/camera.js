/**
 * Płynna kamera 2D w stylu FrontWars / OpenFront:
 * - Zoom scrollem dokładnie w punkt pod kursorem.
 * - Przesuwanie (pan) myszą, dotykiem oraz klawiszami WASD / strzałkami.
 * - Automatyczne wyśrodkowanie i dopasowanie skali dla wybranej mapy.
 */

export class Camera {
  constructor() {
    this.mapWidth = 500;
    this.mapHeight = 260;
    this.viewWidth = 1280;
    this.viewHeight = 720;

    // Aktualny stan kamery (środek widoku w współrzędnych siatki mapy + skala pikseli)
    this.x = 250;
    this.y = 130;
    this.zoom = 1;

    // Docelowy stan dla płynnego wygładzania (damping)
    this.targetX = 250;
    this.targetY = 130;
    this.targetZoom = 1;

    this.minZoom = 0.5;
    this.maxZoom = 28;

    this.keys = new Set();
  }

  setViewport(width, height) {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.viewWidth = safeW;
    this.viewHeight = safeH;
    this.updateMinZoom();
    this.clampTargets();
  }

  setMapSize(mapWidth, mapHeight) {
    this.mapWidth = Math.max(1, mapWidth);
    this.mapHeight = Math.max(1, mapHeight);
    this.updateMinZoom();
  }

  updateMinZoom() {
    const fitX = this.viewWidth / this.mapWidth;
    const fitY = this.viewHeight / this.mapHeight;
    const fit = Math.min(fitX, fitY);
    this.minZoom = Math.max(0.25, fit * 0.72);
    this.maxZoom = Math.max(24, fit * 24);
  }

  getFitZoom() {
    const fitScale = Math.min(this.viewWidth / this.mapWidth, this.viewHeight / this.mapHeight);
    return Math.max(this.minZoom, Math.min(this.maxZoom, fitScale * 0.92));
  }

  /**
   * Automatycznie centruje mapę i dobiera optymalny zoom z bezpiecznym marginesem.
   */
  fitToViewport(immediate = false) {
    this.updateMinZoom();
    const paddedZoom = this.getFitZoom();

    this.targetX = this.mapWidth * 0.5;
    this.targetY = this.mapHeight * 0.5;
    this.targetZoom = paddedZoom;

    if (immediate) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.zoom = this.targetZoom;
    }
  }

  screenToWorld(screenX, screenY) {
    return {
      x: (screenX - this.viewWidth * 0.5) / this.zoom + this.x,
      y: (screenY - this.viewHeight * 0.5) / this.zoom + this.y,
    };
  }

  worldToScreen(worldX, worldY) {
    return {
      x: (worldX - this.x) * this.zoom + this.viewWidth * 0.5,
      y: (worldY - this.y) * this.zoom + this.viewHeight * 0.5,
    };
  }

  /**
   * Przybliża lub oddala mapę tak, aby punkt mapy pod kursorem (screenX, screenY)
   * pozostał nieruchomy względem ekranu.
   */
  zoomAtScreenPoint(screenX, screenY, factor) {
    const nextZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.targetZoom * factor));
    if (Math.abs(nextZoom - this.targetZoom) < 1e-6) return;

    const worldBeforeX = (screenX - this.viewWidth * 0.5) / this.targetZoom + this.targetX;
    const worldBeforeY = (screenY - this.viewHeight * 0.5) / this.targetZoom + this.targetY;

    this.targetZoom = nextZoom;
    this.targetX = worldBeforeX - (screenX - this.viewWidth * 0.5) / this.targetZoom;
    this.targetY = worldBeforeY - (screenY - this.viewHeight * 0.5) / this.targetZoom;

    this.clampTargets();
  }

  /**
   * Bezpośrednie przesunięcie mapy o deltę pikseli ekranu (np. podczas przeciągania myszą).
   */
  panByScreenDelta(dx, dy) {
    const worldDx = dx / this.zoom;
    const worldDy = dy / this.zoom;
    this.x -= worldDx;
    this.y -= worldDy;
    this.targetX -= worldDx;
    this.targetY -= worldDy;
    this.clampTargets();
    this.clampCurrent();
  }

  centerOn(worldX, worldY, immediate = false) {
    this.targetX = worldX;
    this.targetY = worldY;
    this.clampTargets();
    if (immediate) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.clampCurrent();
    }
  }

  setKeyState(code, isDown) {
    if (isDown) {
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  clearKeys() {
    this.keys.clear();
  }

  clampTargets() {
    const padX = Math.max(this.mapWidth * 0.12, 40);
    const padY = Math.max(this.mapHeight * 0.12, 40);
    this.targetX = Math.max(-padX, Math.min(this.mapWidth + padX, this.targetX));
    this.targetY = Math.max(-padY, Math.min(this.mapHeight + padY, this.targetY));
    this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.targetZoom));
  }

  clampCurrent() {
    const padX = Math.max(this.mapWidth * 0.12, 40);
    const padY = Math.max(this.mapHeight * 0.12, 40);
    this.x = Math.max(-padX, Math.min(this.mapWidth + padX, this.x));
    this.y = Math.max(-padY, Math.min(this.mapHeight + padY, this.y));
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));
  }

  /**
   * Aktualizuje kamerę w klatce (WASD / strzałki + płynna interpolacja zoomu i pozycji).
   */
  update(dt) {
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);

    let moveX = 0;
    let moveY = 0;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;

    if (moveX !== 0 || moveY !== 0) {
      const length = Math.hypot(moveX, moveY);
      const speedScreenPx = 560;
      const worldStep = (speedScreenPx / Math.max(0.25, this.targetZoom)) * clampedDt;
      this.targetX += (moveX / length) * worldStep;
      this.targetY += (moveY / length) * worldStep;
      this.clampTargets();
    }

    // Wykładnicze wygładzanie (niezależne od FPS)
    const lerpFactor = 1 - Math.exp(-16 * clampedDt);
    this.x += (this.targetX - this.x) * lerpFactor;
    this.y += (this.targetY - this.y) * lerpFactor;
    this.zoom += (this.targetZoom - this.zoom) * lerpFactor;

    if (Math.abs(this.targetZoom - this.zoom) < 1e-4) this.zoom = this.targetZoom;
    if (Math.abs(this.targetX - this.x) < 1e-3) this.x = this.targetX;
    if (Math.abs(this.targetY - this.y) < 1e-3) this.y = this.targetY;
  }
}
