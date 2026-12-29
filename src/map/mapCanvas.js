import { WORLD_COASTLINES, MAJOR_CITIES } from '../data/worldCoastlines.js';
import { computeLegMetrics, sampleLegAtProgress } from './geoMath.js';
import { drawVehicleMarker, DEFAULT_VEHICLE_COLORS } from './vehicleIcons.js';

const TILE_SIZE = 256;
const MIN_ZOOM = 1.35;
const MAX_ZOOM = 17.5;
const MAX_LAT = 85.05112878;
const MAX_TILE_CACHE = 160;

const VEHICLE_STYLES = {
  plane: { color: DEFAULT_VEHICLE_COLORS.plane, dash: [7, 5], width: 2.6, glow: 12 },
  train: { color: DEFAULT_VEHICLE_COLORS.train, dash: [], width: 2.8, glow: 10 },
  subway: { color: DEFAULT_VEHICLE_COLORS.subway, dash: [6, 4], width: 2.5, glow: 10 },
  bus: { color: DEFAULT_VEHICLE_COLORS.bus, dash: [], width: 2.6, glow: 9 },
  car: { color: DEFAULT_VEHICLE_COLORS.car, dash: [], width: 2.6, glow: 9 },
  motorcycle: { color: DEFAULT_VEHICLE_COLORS.motorcycle, dash: [], width: 2.5, glow: 9 },
  ferry: { color: DEFAULT_VEHICLE_COLORS.ferry, dash: [3, 5], width: 2.5, glow: 10 },
  bicycle: { color: DEFAULT_VEHICLE_COLORS.bicycle, dash: [6, 3], width: 2.3, glow: 8 },
  walk: { color: DEFAULT_VEHICLE_COLORS.walk, dash: [2, 4], width: 2.3, glow: 8 },
};

function clampLat(lat) {
  return Math.max(-MAX_LAT, Math.min(MAX_LAT, Number(lat) || 0));
}

function normalizeLng(lng) {
  let x = Number(lng) || 0;
  while (x > 180) x -= 360;
  while (x < -180) x += 360;
  return x;
}

function projectMercator01(lat, lng) {
  const clamped = clampLat(lat);
  const sinLat = Math.sin((clamped * Math.PI) / 180);
  const x = (lng + 180) / 360;
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return { x, y };
}

function unprojectMercator01(x, y) {
  const lng = x * 360 - 180;
  const n = Math.PI - 2 * Math.PI * y;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: clampLat(lat), lng: normalizeLng(lng) };
}

function hexToRgba(hex, alpha) {
  if (!hex || typeof hex !== 'string') return `rgba(56, 189, 248, ${alpha})`;
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean;
  if (full.length === 6) {
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return { distSq: ex * ex + ey * ey, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return { distSq: ex * ex + ey * ey, t };
}

function shortLabel(str, maxLen = 18) {
  if (!str) return '';
  const clean = String(str).trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Interactive dark-cockpit Flighty-inspired map canvas with offline vector coastlines,
 * optional CartoDB Dark Matter tiles, multi-modal routes, smooth playback, and waypoint editing.
 */
export class FlightyMapCanvas {
  constructor(containerEl, callbacks = {}) {
    if (!containerEl) {
      throw new Error('FlightyMapCanvas requires a valid container element.');
    }

    this.containerEl = containerEl;
    this.callbacks = {
      onWaypointEdit: callbacks.onWaypointEdit || null,
      onLegSelect: callbacks.onLegSelect || null,
      onMapClick: callbacks.onMapClick || null,
      onViewportChange: callbacks.onViewportChange || null,
    };

    this.destroyed = false;
    this.width = 800;
    this.height = 500;
    this.dpr = 1;

    // Create or reuse canvas inside container
    if (containerEl instanceof HTMLCanvasElement) {
      this.canvas = containerEl;
      this._ownsCanvas = false;
    } else {
      const style = window.getComputedStyle(containerEl);
      if (style.position === 'static') {
        containerEl.style.position = 'relative';
      }
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'flighty-map-canvas';
      this.canvas.style.position = 'absolute';
      this.canvas.style.inset = '0';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.display = 'block';
      this.canvas.style.touchAction = 'none';
      this.canvas.style.cursor = 'grab';
      containerEl.insertBefore(this.canvas, containerEl.firstChild);
      this._ownsCanvas = true;
    }

    this.ctx = this.canvas.getContext('2d');

    // Camera state
    this.center = { lat: 15.0, lng: 112.0 };
    this.zoom = 2.6;
    this.tileLayerEnabled = false;
    this.tileStyle = 'light_all';
    this._tileCache = new Map();
    this.viewOptions = {
      theme: 'light',
      showHeatmap: false,
      showVehicleIcon: false,
      showLabels: true,
      showCompass: true,
    };

    // Trip & playback state
    this.trip = null;
    this.activeLegId = null;
    this._metricsCache = new Map();
    this.playback = {
      progress: 0,
      currentLegId: null,
      position: null,
      headingDeg: 0,
      vehicle: 'plane',
      isPlaying: false,
      followCamera: false,
    };

    // Edit mode state
    this.editMode = {
      enabled: false,
      legId: null,
      addPointMode: false,
    };
    this._hoveredHandleIndex = -1;
    this._hoveredVehicle = false;
    this._draggingHandle = null;

    // Interaction / physics state
    this._pointers = new Map();
    this._dragStart = null;
    this._lastDragPos = null;
    this._dragMoved = false;
    this._pinchState = null;
    this._velocity = { vx: 0, vy: 0 };
    this._cameraAnim = null;
    this._rafId = null;
    this._needsRender = true;

    this._boundHandlers = {
      pointerDown: this._onPointerDown.bind(this),
      pointerMove: this._onPointerMove.bind(this),
      pointerUp: this._onPointerUp.bind(this),
      wheel: this._onWheel.bind(this),
      resize: this.resize.bind(this),
    };

    this.canvas.addEventListener('pointerdown', this._boundHandlers.pointerDown);
    window.addEventListener('pointermove', this._boundHandlers.pointerMove);
    window.addEventListener('pointerup', this._boundHandlers.pointerUp);
    window.addEventListener('pointercancel', this._boundHandlers.pointerUp);
    this.canvas.addEventListener('wheel', this._boundHandlers.wheel, { passive: false });
    window.addEventListener('resize', this._boundHandlers.resize);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(
        this._ownsCanvas ? this.containerEl : this.canvas
      );
    }

    this.resize();
    this.render();
  }

  resize() {
    if (this.destroyed) return;
    const target = this._ownsCanvas ? this.containerEl : this.canvas;
    const rect = target.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || target.clientWidth || 800));
    const h = Math.max(1, Math.floor(rect.height || target.clientHeight || 500));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.requestRender();
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this._rafId != null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.canvas.removeEventListener('pointerdown', this._boundHandlers.pointerDown);
    window.removeEventListener('pointermove', this._boundHandlers.pointerMove);
    window.removeEventListener('pointerup', this._boundHandlers.pointerUp);
    window.removeEventListener('pointercancel', this._boundHandlers.pointerUp);
    this.canvas.removeEventListener('wheel', this._boundHandlers.wheel);
    window.removeEventListener('resize', this._boundHandlers.resize);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this._tileCache.clear();
    this._metricsCache.clear();
    if (this._ownsCanvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
  }

  // ---------- Projection Helpers ----------

  _worldSize() {
    return TILE_SIZE * Math.pow(2, this.zoom);
  }

  latLngToScreen(lat, lng, worldOffset = 0) {
    const worldSize = this._worldSize();
    const cProj = projectMercator01(this.center.lat, this.center.lng);
    const pProj = projectMercator01(lat, lng);
    let dx = (pProj.x - cProj.x) * worldSize + worldOffset * worldSize;
    // Wrap nearest copy when worldOffset === 0
    if (worldOffset === 0) {
      if (dx > worldSize * 0.5) dx -= worldSize;
      else if (dx < -worldSize * 0.5) dx += worldSize;
    }
    const dy = (pProj.y - cProj.y) * worldSize;
    return {
      x: this.width * 0.5 + dx,
      y: this.height * 0.5 + dy,
    };
  }

  screenToLatLng(sx, sy) {
    const worldSize = this._worldSize();
    const cProj = projectMercator01(this.center.lat, this.center.lng);
    const x01 = cProj.x + (sx - this.width * 0.5) / worldSize;
    const y01 = Math.max(0.0001, Math.min(0.9999, cProj.y + (sy - this.height * 0.5) / worldSize));
    return unprojectMercator01(x01, y01);
  }

  _setCenter(lat, lng) {
    this.center = {
      lat: clampLat(lat),
      lng: normalizeLng(lng),
    };
  }

  _setZoom(z) {
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
  }

  // ---------- Public API ----------

  setTrip(trip) {
    this.trip = trip || null;
    this._metricsCache.clear();
    if (this.trip?.legs?.length) {
      const hasActive = this.trip.legs.some((l) => l.id === this.activeLegId);
      if (!hasActive) {
        this.activeLegId = this.trip.legs[0].id;
      }
    } else {
      this.activeLegId = null;
    }
    this.requestRender();
  }

  setActiveLeg(legId) {
    this.activeLegId = legId || null;
    if (this.editMode.enabled && legId) {
      this.editMode.legId = legId;
    }
    this.requestRender();
  }

  setPlaybackState(state = {}) {
    const prevPlaying = this.playback.isPlaying;
    this.playback = {
      ...this.playback,
      ...state,
    };
    if (state.currentLegId) {
      this.activeLegId = state.currentLegId;
    }

    let followTarget =
      this.playback.position &&
      Number.isFinite(this.playback.position.lat) &&
      Number.isFinite(this.playback.position.lng)
        ? this.playback.position
        : null;

    if (!followTarget && this.playback.followCamera && this.trip?.legs?.length) {
      const legId = this.playback.currentLegId || this.activeLegId;
      const leg =
        this.trip.legs.find((l) => l.id === legId) || this.trip.legs[0];
      if (leg) {
        const s = sampleLegAtProgress(leg, this.playback.progress ?? 0);
        if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
          followTarget = { lat: s.lat, lng: s.lng };
        }
      }
    }

    if (
      this.playback.followCamera &&
      followTarget &&
      !this._draggingHandle &&
      !this._dragStart &&
      !this._cameraAnim
    ) {
      const target = followTarget;
      const lerp = Number.isFinite(this.playback.cameraLerp)
        ? this.playback.cameraLerp
        : this.playback.isPlaying
          ? 0.18
          : 0.25;
      // Handle antimeridian shortest delta
      let dLng = target.lng - this.center.lng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      this._setCenter(
        this.center.lat + (target.lat - this.center.lat) * lerp,
        this.center.lng + dLng * lerp
      );
      if (Number.isFinite(this.playback.targetZoom)) {
        const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.playback.targetZoom));
        this.zoom = this.zoom + (clampedZ - this.zoom) * Math.min(0.45, lerp * 0.85);
      }
    }

    this.requestRender();
    if (this.playback.isPlaying && !prevPlaying) {
      this._ensureLoop();
    }
  }

  setEditMode(enabled, legId = null, addPointMode = false) {
    this.editMode = {
      enabled: Boolean(enabled),
      legId: legId || this.activeLegId || null,
      addPointMode: Boolean(addPointMode),
    };
    this._hoveredHandleIndex = -1;
    this._draggingHandle = null;
    this._updateCursor();
    this.requestRender();
  }

  setTileLayerEnabled(enabled) {
    this.tileLayerEnabled = Boolean(enabled);
    this.requestRender();
  }

  setViewOptions(patch = {}) {
    Object.assign(this.viewOptions, patch);
    const nextTileStyle = this.viewOptions.theme === 'dark' ? 'dark_all' : 'light_all';
    if (nextTileStyle !== this.tileStyle) {
      this.tileStyle = nextTileStyle;
      this._tileCache.clear();
    }
    this.requestRender();
  }

  zoomIn() {
    this._animateCameraTo(this.center, Math.min(MAX_ZOOM, this.zoom + 1.0), 260);
  }

  zoomOut() {
    this._animateCameraTo(this.center, Math.max(MIN_ZOOM, this.zoom - 1.0), 260);
  }

  getTripFitView() {
    const legs = this.trip?.legs || [];
    const pts = [];
    for (const leg of legs) {
      const metrics = computeLegMetrics(leg.waypoints || [], leg.vehicle);
      for (const p of metrics.renderedPath) {
        pts.push(p);
      }
    }
    if (!pts.length) return { center: { ...this.center }, zoom: this.zoom };
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (const p of pts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
    const topLeft = projectMercator01(maxLat, minLng);
    const botRight = projectMercator01(minLat, maxLng);
    const spanX = Math.max(0.0002, Math.abs(botRight.x - topLeft.x));
    const spanY = Math.max(0.0002, Math.abs(botRight.y - topLeft.y));
    const padX = Math.max(120, this.width * 0.72);
    const padY = Math.max(120, this.height * 0.68);
    const zoomX = Math.log2(padX / (TILE_SIZE * spanX));
    const zoomY = Math.log2(padY / (TILE_SIZE * spanY));
    const zoom = Math.max(MIN_ZOOM, Math.min(13.5, Math.min(zoomX, zoomY)));
    return { center, zoom };
  }

  fitTripBounds() {
    const legs = this.trip?.legs || [];
    const pts = [];
    for (const leg of legs) {
      const metrics = this._getLegMetrics(leg);
      for (const p of metrics.renderedPath) {
        pts.push(p);
      }
    }
    this._fitPoints(pts);
  }

  focusLeg(legId) {
    const leg = (this.trip?.legs || []).find((l) => l.id === legId);
    if (!leg) return;
    this.activeLegId = leg.id;
    const metrics = this._getLegMetrics(leg);
    this._fitPoints(metrics.renderedPath);
  }

  // ---------- Bounds & Camera Animation ----------

  _fitPoints(points) {
    if (!points || points.length === 0) return;

    if (points.length === 1) {
      this._animateCameraTo(
        { lat: points[0].lat, lng: points[0].lng },
        Math.max(this.zoom, 10),
        450
      );
      return;
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;

    // Circular mean for longitude so antimeridian routes center cleanly
    let sumCos = 0;
    let sumSin = 0;
    for (const p of points) {
      const lat = clampLat(p.lat);
      const lng = normalizeLng(p.lng);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      const rad = (lng * Math.PI) / 180;
      sumCos += Math.cos(rad);
      sumSin += Math.sin(rad);
    }
    const meanLng = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      let relLng = normalizeLng(p.lng - meanLng);
      const proj = projectMercator01(p.lat, relLng);
      minX = Math.min(minX, proj.x);
      maxX = Math.max(maxX, proj.x);
      minY = Math.min(minY, proj.y);
      maxY = Math.max(maxY, proj.y);
    }

    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);
    const padX = Math.max(120, this.width * 0.72);
    const padY = Math.max(120, this.height * 0.66);

    const zoomX = Math.log2(padX / (TILE_SIZE * spanX));
    const zoomY = Math.log2(padY / (TILE_SIZE * spanY));
    const targetZoom = Math.max(
      MIN_ZOOM,
      Math.min(14.5, Math.min(zoomX, zoomY))
    );

    const centerProjY = (minY + maxY) * 0.5;
    const centerRelX = (minX + maxX) * 0.5;
    const centerUnproj = unprojectMercator01(centerRelX, centerProjY);
    const targetCenter = {
      lat: centerUnproj.lat,
      lng: normalizeLng(centerUnproj.lng + meanLng),
    };

    this._animateCameraTo(targetCenter, targetZoom, 520);
  }

  _animateCameraTo(targetCenter, targetZoom, durationMs = 420) {
    this._velocity = { vx: 0, vy: 0 };
    let dLng = normalizeLng(targetCenter.lng) - this.center.lng;
    if (dLng > 180) dLng -= 360;
    if (dLng < -180) dLng += 360;

    this._cameraAnim = {
      startTime: performance.now(),
      durationMs,
      fromLat: this.center.lat,
      fromLng: this.center.lng,
      fromZoom: this.zoom,
      toLat: clampLat(targetCenter.lat),
      dLng,
      toZoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom)),
    };
    this._ensureLoop();
  }

  // ---------- Metrics Cache ----------

  _getLegMetrics(leg) {
    if (!leg) return { distanceMeters: 0, cumulativeDistances: [], renderedPath: [] };
    const pts = leg.waypoints || [];
    const sig = `${leg.vehicle || 'car'}|${pts.length}|${pts
      .map((p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`)
      .join(';')}`;
    const cached = this._metricsCache.get(leg.id);
    if (cached && cached.sig === sig) {
      return cached.metrics;
    }
    const metrics = computeLegMetrics(pts, leg.vehicle || 'car');
    this._metricsCache.set(leg.id, { sig, metrics });
    return metrics;
  }

  // ---------- Rendering Loop & Pipeline ----------

  requestRender() {
    this._needsRender = true;
    this._ensureLoop();
  }

  _ensureLoop() {
    if (this.destroyed || this._rafId != null) return;
    this._rafId = requestAnimationFrame((now) => {
      this._rafId = null;
      this._tick(now);
    });
  }

  _tick(now) {
    if (this.destroyed) return;

    let keepRunning = false;

    // 1. Camera transition animation
    if (this._cameraAnim) {
      const anim = this._cameraAnim;
      const t = Math.min(1, (now - anim.startTime) / Math.max(1, anim.durationMs));
      const ease = 1 - Math.pow(1 - t, 3);
      this._setCenter(
        anim.fromLat + (anim.toLat - anim.fromLat) * ease,
        anim.fromLng + anim.dLng * ease
      );
      this._setZoom(anim.fromZoom + (anim.toZoom - anim.fromZoom) * ease);
      this._needsRender = true;
      if (t >= 1) {
        this._cameraAnim = null;
      } else {
        keepRunning = true;
      }
    }

    // 2. Pan inertia
    if (
      !this._dragStart &&
      !this._pinchState &&
      (Math.abs(this._velocity.vx) > 0.15 || Math.abs(this._velocity.vy) > 0.15)
    ) {
      const worldSize = this._worldSize();
      const cProj = projectMercator01(this.center.lat, this.center.lng);
      const nextX = cProj.x - this._velocity.vx / worldSize;
      const nextY = Math.max(
        0.05,
        Math.min(0.95, cProj.y - this._velocity.vy / worldSize)
      );
      const next = unprojectMercator01(nextX, nextY);
      this._setCenter(next.lat, next.lng);
      this._velocity.vx *= 0.91;
      this._velocity.vy *= 0.91;
      this._needsRender = true;
      keepRunning = true;
    } else if (!this._dragStart) {
      this._velocity.vx = 0;
      this._velocity.vy = 0;
    }

    // 3. Playback radar pulse keeps gentle animation loop alive while playing
    if (this.playback.isPlaying) {
      this._needsRender = true;
      keepRunning = true;
    }

    if (this._needsRender) {
      this._needsRender = false;
      this.render();
    }

    if (keepRunning) {
      this._ensureLoop();
    }
  }

  render() {
    if (this.destroyed || !this.ctx) return;
    const ctx = this.ctx;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Deep dark aviation ocean background
    this._drawBackground(ctx);

    // 2. Offline vector continents & islands (always available as base/fallback)
    this._drawVectorCoastlines(ctx);

    // 3. Optional CartoDB Dark Matter raster tiles when online & enabled
    if (this.tileLayerEnabled) {
      this._drawDarkTiles(ctx);
    }

    // 4. Subtle lat/lng radar graticule (only in dark mode)
    if (this.viewOptions.theme === 'dark') {
      this._drawGraticule(ctx);
    }

    // 5. Optional Heatmap layer
    if (this.viewOptions.showHeatmap && this.trip?.legs?.length) {
      this._drawHeatmap(ctx);
    }

    // 6. Major hub cities
    if (this.viewOptions.showLabels) {
      this._drawMajorCities(ctx);
    }

    // 7. Trip routes, origin/dest airport pills, trails, active vehicle & edit handles
    if (this.trip?.legs?.length) {
      this._drawTrip(ctx);
    }

    // 8. Clean compass rose overlay (top-right)
    if (this.viewOptions.showCompass) {
      this._drawCompassRose(ctx);
    }

    ctx.restore();
  }

  _drawBackground(ctx) {
    if (this.viewOptions.theme !== 'dark') {
      ctx.fillStyle = '#DFE4E8';
      ctx.fillRect(0, 0, this.width, this.height);
      return;
    }

    ctx.fillStyle = '#070B14';
    ctx.fillRect(0, 0, this.width, this.height);

    const grad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.45,
      Math.min(this.width, this.height) * 0.1,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.78
    );
    grad.addColorStop(0, 'rgba(20, 36, 66, 0.24)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  _drawVectorCoastlines(ctx) {
    const worldSize = this._worldSize();
    const copies = worldSize < this.width * 1.4 ? [-1, 0, 1] : [0];

    if (this.viewOptions.theme !== 'dark') {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    } else {
      ctx.fillStyle = '#0E1729';
      ctx.strokeStyle = 'rgba(71, 130, 196, 0.28)';
    }
    ctx.lineWidth = Math.max(0.8, Math.min(1.5, this.zoom * 0.25));
    ctx.lineJoin = 'round';

    const cProj = projectMercator01(this.center.lat, this.center.lng);

    for (const copy of copies) {
      for (const feature of WORLD_COASTLINES.features) {
        const rings = feature.geometry?.coordinates || [];
        for (const ring of rings) {
          if (ring.length < 3) continue;
          ctx.beginPath();
          for (let i = 0; i < ring.length; i++) {
            const [lng, lat] = ring[i];
            const pProj = projectMercator01(lat, lng);
            const sx =
              this.width * 0.5 + (pProj.x - cProj.x + copy) * worldSize;
            const sy = this.height * 0.5 + (pProj.y - cProj.y) * worldSize;
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }

  _drawDarkTiles(ctx) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    const z = Math.max(1, Math.min(18, Math.round(this.zoom)));
    const numTiles = Math.pow(2, z);
    const scale = Math.pow(2, this.zoom - z);
    const drawTileSize = TILE_SIZE * scale;

    const cProj = projectMercator01(this.center.lat, this.center.lng);
    const worldSize = this._worldSize();
    const topLeftWorldX = cProj.x * worldSize - this.width * 0.5;
    const topLeftWorldY = cProj.y * worldSize - this.height * 0.5;

    const minTX = Math.floor(topLeftWorldX / drawTileSize);
    const maxTX = Math.floor((topLeftWorldX + this.width) / drawTileSize);
    const minTY = Math.max(0, Math.floor(topLeftWorldY / drawTileSize));
    const maxTY = Math.min(
      numTiles - 1,
      Math.floor((topLeftWorldY + this.height) / drawTileSize)
    );

    // Avoid excessive tile fetches if zoomed far out
    if ((maxTX - minTX + 1) * (maxTY - minTY + 1) > 48) return;

    for (let ty = minTY; ty <= maxTY; ty++) {
      for (let tx = minTX; tx <= maxTX; tx++) {
        const wrappedX = ((tx % numTiles) + numTiles) % numTiles;
        const key = `${z}/${wrappedX}/${ty}`;
        const tile = this._getOrFetchTile(key, z, wrappedX, ty);
        if (tile && tile.status === 'loaded' && tile.img) {
          const sx = tx * drawTileSize - topLeftWorldX;
          const sy = ty * drawTileSize - topLeftWorldY;
          ctx.save();
          ctx.globalAlpha = 0.88;
          ctx.drawImage(
            tile.img,
            sx,
            sy,
            drawTileSize + 0.6,
            drawTileSize + 0.6
          );
          ctx.restore();
        }
      }
    }
  }

  _getOrFetchTile(key, z, x, y) {
    const existing = this._tileCache.get(key);
    if (existing) {
      // Refresh LRU order
      this._tileCache.delete(key);
      this._tileCache.set(key, existing);
      return existing;
    }

    if (this._tileCache.size >= MAX_TILE_CACHE) {
      const oldestKey = this._tileCache.keys().next().value;
      if (oldestKey) this._tileCache.delete(oldestKey);
    }

    const entry = { status: 'loading', img: null };
    this._tileCache.set(key, entry);

    const sub = ['a', 'b', 'c', 'd'][(x + y) % 4];
    const cartoPath =
      this.tileStyle === 'voyager'
        ? 'rastertiles/voyager'
        : this.tileStyle === 'light_all'
          ? 'light_all'
          : 'dark_all';
    const directUrl = `https://${sub}.basemaps.cartocdn.com/${cartoPath}/${z}/${x}/${y}.png`;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.destroyed) return;
      entry.status = 'loaded';
      entry.img = img;
      this.requestRender();
    };
    img.onerror = () => {
      if (!img.dataset.fallbackUsed && img.src !== directUrl) {
        img.dataset.fallbackUsed = '1';
        img.src = directUrl;
        return;
      }
      entry.status = 'error';
      entry.img = null;
    };

    const isLocalStatic =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');

    img.src = isLocalStatic
      ? directUrl
      : `/api/tiles/${this.tileStyle}/${z}/${x}/${y}`;
    return entry;
  }

  _drawHeatmap(ctx) {
    const legs = this.trip?.legs || [];
    if (!legs.length) return;
    ctx.save();
    for (const leg of legs) {
      const wps = leg.waypoints || [];
      const stride = Math.max(1, Math.floor(wps.length / 8));
      for (let i = 0; i < wps.length; i += stride) {
        const p = this.latLngToScreen(wps[i].lat, wps[i].lng);
        if (p.x < -60 || p.x > this.width + 60 || p.y < -60 || p.y > this.height + 60) continue;
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 34);
        grad.addColorStop(0, 'rgba(236, 72, 153, 0.28)');
        grad.addColorStop(0.5, 'rgba(244, 114, 182, 0.12)');
        grad.addColorStop(1, 'rgba(244, 114, 182, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawCompassRose(ctx) {
    const cx = this.width - 48;
    const cy = 48;
    const r = 24;
    const isLight = this.viewOptions.theme !== 'dark';
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.82)' : 'rgba(7,11,20,0.72)';
    ctx.fill();

    // Tick marks
    for (let i = 0; i < 24; i += 1) {
      const ang = (i * Math.PI * 2) / 24;
      const inner = i % 6 === 0 ? r - 6 : r - 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
      ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
      ctx.strokeStyle = isLight ? 'rgba(71,85,105,0.55)' : 'rgba(148,163,184,0.55)';
      ctx.lineWidth = i % 6 === 0 ? 1.5 : 1;
      ctx.stroke();
    }

    // Hot-pink north arrow
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 6, cy + 7);
    ctx.lineTo(cx, cy + 3);
    ctx.lineTo(cx - 6, cy + 7);
    ctx.closePath();
    ctx.fillStyle = '#E11D74';
    ctx.fill();
    ctx.restore();
  }

  _drawGraticule(ctx) {
    const step =
      this.zoom < 3 ? 30 : this.zoom < 5.5 ? 15 : this.zoom < 8 ? 5 : 1;

    ctx.save();
    ctx.lineWidth = 0.75;

    // Longitude meridians
    for (let lng = -180; lng <= 180; lng += step) {
      const pTop = this.latLngToScreen(82, lng);
      if (pTop.x < -20 || pTop.x > this.width + 20) continue;
      ctx.strokeStyle =
        lng === 0
          ? 'rgba(56, 189, 248, 0.14)'
          : 'rgba(148, 163, 184, 0.065)';
      ctx.beginPath();
      ctx.moveTo(pTop.x, 0);
      ctx.lineTo(pTop.x, this.height);
      ctx.stroke();
    }

    // Latitude parallels
    for (let lat = -75; lat <= 75; lat += step) {
      const p = this.latLngToScreen(lat, this.center.lng);
      if (p.y < -20 || p.y > this.height + 20) continue;
      ctx.strokeStyle =
        lat === 0
          ? 'rgba(56, 189, 248, 0.16)'
          : 'rgba(148, 163, 184, 0.065)';
      ctx.beginPath();
      ctx.moveTo(0, p.y);
      ctx.lineTo(this.width, p.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawMajorCities(ctx) {
    const placed = [];
    const hasTrip = Boolean(this.trip?.legs?.length);

    ctx.save();
    ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textBaseline = 'middle';

    for (const city of MAJOR_CITIES) {
      const pt = this.latLngToScreen(city.lat, city.lng);
      if (
        pt.x < 10 ||
        pt.x > this.width - 10 ||
        pt.y < 10 ||
        pt.y > this.height - 10
      ) {
        continue;
      }

      const labelW = ctx.measureText(city.name).width + 18;
      const box = {
        x1: pt.x - 4,
        y1: pt.y - 8,
        x2: pt.x + labelW,
        y2: pt.y + 8,
      };
      const overlaps = placed.some(
        (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
      );
      if (overlaps) continue;
      placed.push(box);

      ctx.fillStyle = hasTrip
        ? 'rgba(148, 163, 184, 0.35)'
        : 'rgba(148, 163, 184, 0.58)';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = hasTrip
        ? 'rgba(148, 163, 184, 0.42)'
        : 'rgba(203, 213, 225, 0.68)';
      ctx.fillText(city.name, pt.x + 6, pt.y);
    }
    ctx.restore();
  }

  _drawPath(ctx, pathPts) {
    if (!pathPts || pathPts.length < 2) return;
    ctx.beginPath();
    let prevScreen = null;
    const worldSize = this._worldSize();

    for (let i = 0; i < pathPts.length; i++) {
      const s = this.latLngToScreen(pathPts[i].lat, pathPts[i].lng);
      if (i === 0) {
        ctx.moveTo(s.x, s.y);
      } else if (prevScreen && Math.abs(s.x - prevScreen.x) > worldSize * 0.45) {
        // Avoid horizontal streak across screen when crossing antimeridian
        ctx.moveTo(s.x, s.y);
      } else {
        ctx.lineTo(s.x, s.y);
      }
      prevScreen = s;
    }
  }

  _getLegStyle(leg) {
    const base = VEHICLE_STYLES[leg?.vehicle] || VEHICLE_STYLES.car;
    return {
      color: leg?.color || base.color,
      dash: base.dash,
      width: base.width,
      glow: base.glow,
    };
  }

  _drawTrip(ctx) {
    const legs = this.trip.legs;
    const activeId = this.activeLegId || legs[0]?.id;
    const editTargetId = this.editMode.enabled
      ? this.editMode.legId || activeId
      : null;

    // Draw inactive legs first, then active leg on top
    const ordered = [
      ...legs.filter((l) => l.id !== activeId),
      ...legs.filter((l) => l.id === activeId),
    ];

    const labelRects = [];

    for (const leg of ordered) {
      const isActive = leg.id === activeId;
      const metrics = this._getLegMetrics(leg);
      const path = metrics.renderedPath;
      if (!path || path.length < 2) continue;

      const style = this._getLegStyle(leg);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (isActive) {
        // Outer glow halo
        ctx.strokeStyle = hexToRgba(style.color, 0.25);
        ctx.lineWidth = style.width + 6;
        ctx.shadowColor = style.color;
        ctx.shadowBlur = style.glow;
        this._drawPath(ctx, path);
        ctx.stroke();

        // Crisp core path
        ctx.shadowBlur = 0;
        ctx.strokeStyle = hexToRgba(style.color, 0.85);
        ctx.lineWidth = style.width;
        ctx.setLineDash(style.dash);
        this._drawPath(ctx, path);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = hexToRgba(style.color, 0.34);
        ctx.lineWidth = Math.max(1.5, style.width - 0.8);
        ctx.setLineDash(style.dash);
        this._drawPath(ctx, path);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Draw endpoint nodes for each leg
      const startPt = this.latLngToScreen(path[0].lat, path[0].lng);
      const endPt = this.latLngToScreen(
        path[path.length - 1].lat,
        path[path.length - 1].lng
      );

      for (const ep of [startPt, endPt]) {
        ctx.fillStyle = '#070B14';
        ctx.strokeStyle = isActive
          ? style.color
          : hexToRgba(style.color, 0.55);
        ctx.lineWidth = isActive ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, isActive ? 4.8 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    // Progressive animated trail & vehicle marker on current playback leg
    const playbackLeg =
      legs.find((l) => l.id === (this.playback.currentLegId || activeId)) ||
      legs[0];

    if (playbackLeg) {
      const sample = sampleLegAtProgress(playbackLeg, this.playback.progress ?? 0);
      const vehiclePos =
        this.playback.position &&
        Number.isFinite(this.playback.position.lat) &&
        Number.isFinite(this.playback.position.lng)
          ? this.playback.position
          : { lat: sample.lat, lng: sample.lng };
      const heading = Number.isFinite(this.playback.headingDeg)
        ? this.playback.headingDeg
        : sample.headingDeg;
      const vehicleType = this.playback.vehicle || playbackLeg.vehicle || 'plane';
      const activeStyle = this._getLegStyle({
        ...playbackLeg,
        vehicle: vehicleType,
      });

      if (sample.coveredPath && sample.coveredPath.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Bright progressive neon wake behind vehicle
        ctx.shadowColor = activeStyle.color;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = hexToRgba('#FFFFFF', 0.92);
        ctx.lineWidth = activeStyle.width + 1.1;
        this._drawPath(ctx, sample.coveredPath);
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = activeStyle.color;
        ctx.lineWidth = activeStyle.width + 0.4;
        this._drawPath(ctx, sample.coveredPath);
        ctx.stroke();
        ctx.restore();
      }

      // Draw animated vehicle marker or clean pulsing pink dot
      if (
        Number.isFinite(vehiclePos.lat) &&
        Number.isFinite(vehiclePos.lng)
      ) {
        const vp = this.latLngToScreen(vehiclePos.lat, vehiclePos.lng);
        if (this.viewOptions.showVehicleIcon) {
          const markerScale = Math.max(0.95, Math.min(1.2, 0.88 + this.zoom * 0.03));
          drawVehicleMarker(ctx, vehicleType, vp.x, vp.y, heading, {
            scale: markerScale,
            color: this.viewOptions.theme === 'light' ? '#E11D74' : activeStyle.color,
            isHovered: this._hoveredVehicle,
            isPlaying: Boolean(this.playback.isPlaying),
          });
        } else {
          // Clean TimelineVisualizer-style pulsing pink-white target ring
          const accent = '#E11D74';
          ctx.save();
          ctx.beginPath();
          ctx.arc(vp.x, vp.y, 24, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(225, 29, 116, 0.16)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(vp.x, vp.y, 13, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();
          ctx.beginPath();
          ctx.arc(vp.x, vp.y, 8, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(vp.x, vp.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // Origin / Destination airport-style pill labels for active leg (plus trip start/end)
    const activeLeg = this.viewOptions.showLabels ? legs.find((l) => l.id === activeId) : null;
    if (activeLeg) {
      const metrics = this._getLegMetrics(activeLeg);
      const path = metrics.renderedPath;
      if (path.length >= 2) {
        const style = this._getLegStyle(activeLeg);
        const p0 = this.latLngToScreen(path[0].lat, path[0].lng);
        const p1 = this.latLngToScreen(
          path[path.length - 1].lat,
          path[path.length - 1].lng
        );
        const fromText = shortLabel(activeLeg.fromName || 'ORIGIN');
        const toText = shortLabel(activeLeg.toName || 'DEST');
        if (fromText) {
          this._drawAirportPill(ctx, p0.x, p0.y - 18, fromText, style.color, labelRects);
        }
        if (toText) {
          this._drawAirportPill(ctx, p1.x, p1.y - 18, toText, style.color, labelRects);
        }
      }
    }

    // Waypoint edit handles
    if (this.editMode.enabled && editTargetId) {
      const editLeg = legs.find((l) => l.id === editTargetId);
      if (editLeg?.waypoints?.length) {
        this._drawEditHandles(ctx, editLeg);
      }
    }
  }

  _drawAirportPill(ctx, cx, cy, text, accentColor, occupiedRects) {
    ctx.save();
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    const textW = ctx.measureText(text).width;
    const pillW = textW + 22;
    const pillH = 22;

    let rx = Math.max(8, Math.min(this.width - pillW - 8, cx - pillW * 0.5));
    let ry = Math.max(8, Math.min(this.height - pillH - 8, cy - pillH * 0.5));

    // Nudge downward if colliding with previous pill
    for (const rect of occupiedRects) {
      const hit = !(
        rx + pillW < rect.x1 ||
        rx > rect.x2 ||
        ry + pillH < rect.y1 ||
        ry > rect.y2
      );
      if (hit) {
        ry = Math.min(this.height - pillH - 8, rect.y2 + 6);
      }
    }

    occupiedRects.push({ x1: rx, y1: ry, x2: rx + pillW, y2: ry + pillH });

    const r = 7;
    ctx.beginPath();
    ctx.moveTo(rx + r, ry);
    ctx.lineTo(rx + pillW - r, ry);
    ctx.quadraticCurveTo(rx + pillW, ry, rx + pillW, ry + r);
    ctx.lineTo(rx + pillW, ry + pillH - r);
    ctx.quadraticCurveTo(rx + pillW, ry + pillH, rx + pillW - r, ry + pillH);
    ctx.lineTo(rx + r, ry + pillH);
    ctx.quadraticCurveTo(rx, ry + pillH, rx, ry + pillH - r);
    ctx.lineTo(rx, ry + r);
    ctx.quadraticCurveTo(rx, ry, rx + r, ry);
    ctx.closePath();

    ctx.fillStyle = 'rgba(10, 16, 30, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = hexToRgba(accentColor, 0.65);
    ctx.stroke();

    // Accent status dot
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(rx + 10, ry + pillH * 0.5, 3, 0, Math.PI * 2);
    ctx.fill();

    // Label text
    ctx.fillStyle = '#F8FAFC';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rx + 17, ry + pillH * 0.5 + 0.5);
    ctx.restore();
  }

  _drawEditHandles(ctx, leg) {
    const pts = leg.waypoints || [];
    const style = this._getLegStyle(leg);

    ctx.save();
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
      const s = this.latLngToScreen(pt.lat, pt.lng);
      const isHovered = this._hoveredHandleIndex === i;
      const isEndpoint = i === 0 || i === pts.length - 1;
      const radius = isHovered ? 9 : isEndpoint ? 7.5 : 6;

      // Outer handle ring
      ctx.fillStyle = isHovered ? '#FFFFFF' : '#0B1220';
      ctx.strokeStyle = isEndpoint ? '#34D399' : style.color;
      ctx.lineWidth = isHovered ? 2.8 : 2.2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner dot
      ctx.fillStyle = isHovered ? style.color : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- Pointer / Wheel / Edit Hit-Testing ----------

  _canvasPoint(evt) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top,
    };
  }

  _hitTestHandle(sx, sy) {
    if (!this.editMode.enabled || !this.trip?.legs?.length) return -1;
    const legId = this.editMode.legId || this.activeLegId || this.trip.legs[0]?.id;
    const leg = this.trip.legs.find((l) => l.id === legId);
    if (!leg?.waypoints?.length) return -1;

    let bestIdx = -1;
    let bestDistSq = 15 * 15;
    for (let i = 0; i < leg.waypoints.length; i++) {
      const pt = leg.waypoints[i];
      const s = this.latLngToScreen(pt.lat, pt.lng);
      const dx = s.x - sx;
      const dy = s.y - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _hitTestLeg(sx, sy) {
    if (!this.trip?.legs?.length) return null;
    let bestLeg = null;
    let bestDistSq = 14 * 14;

    for (const leg of this.trip.legs) {
      const metrics = this._getLegMetrics(leg);
      const path = metrics.renderedPath;
      if (!path || path.length < 2) continue;

      for (let i = 0; i < path.length - 1; i++) {
        const a = this.latLngToScreen(path[i].lat, path[i].lng);
        const b = this.latLngToScreen(path[i + 1].lat, path[i + 1].lng);
        const { distSq } = distToSegmentSq(sx, sy, a.x, a.y, b.x, b.y);
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          bestLeg = leg;
        }
      }
    }
    return bestLeg;
  }

  _insertWaypointIntoLeg(leg, latLng, sx, sy) {
    const pts = Array.isArray(leg.waypoints)
      ? leg.waypoints.map((p) => ({ ...p }))
      : [];
    const newPt = {
      lat: Number(latLng.lat.toFixed(6)),
      lng: Number(latLng.lng.toFixed(6)),
      timestamp: null,
      label: null,
    };

    if (pts.length < 2) {
      pts.push(newPt);
      return pts;
    }

    // Insert into nearest segment if click is close to route, else append
    let bestSegIdx = pts.length - 1;
    let bestDistSq = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = this.latLngToScreen(pts[i].lat, pts[i].lng);
      const b = this.latLngToScreen(pts[i + 1].lat, pts[i + 1].lng);
      const { distSq } = distToSegmentSq(sx, sy, a.x, a.y, b.x, b.y);
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestSegIdx = i;
      }
    }

    if (bestDistSq <= 48 * 48) {
      pts.splice(bestSegIdx + 1, 0, newPt);
    } else {
      pts.push(newPt);
    }
    return pts;
  }

  _updateCursor() {
    if (this._draggingHandle) {
      this.canvas.style.cursor = 'grabbing';
    } else if (this._hoveredHandleIndex >= 0) {
      this.canvas.style.cursor = 'pointer';
    } else if (this.editMode.enabled && this.editMode.addPointMode) {
      this.canvas.style.cursor = 'crosshair';
    } else if (this._dragStart) {
      this.canvas.style.cursor = 'grabbing';
    } else {
      this.canvas.style.cursor = 'grab';
    }
  }

  _onPointerDown(evt) {
    if (this.destroyed || evt.button > 1) return;
    const pos = this._canvasPoint(evt);
    this._pointers.set(evt.pointerId, pos);
    this._cameraAnim = null;
    this._velocity = { vx: 0, vy: 0 };

    if (this._pointers.size === 2) {
      const [p1, p2] = Array.from(this._pointers.values());
      this._pinchState = {
        startDist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        startZoom: this.zoom,
      };
      this._dragStart = null;
      this._draggingHandle = null;
      return;
    }

    // Check editable waypoint handle first
    if (this.editMode.enabled && this.trip?.legs?.length) {
      const handleIdx = this._hitTestHandle(pos.x, pos.y);
      if (handleIdx >= 0) {
        const legId =
          this.editMode.legId || this.activeLegId || this.trip.legs[0]?.id;
        const leg = this.trip.legs.find((l) => l.id === legId);
        if (leg) {
          this._draggingHandle = { legId: leg.id, index: handleIdx };
          this._dragMoved = false;
          this._updateCursor();
          return;
        }
      }
    }

    this._dragStart = { ...pos, time: performance.now() };
    this._lastDragPos = { ...pos, time: performance.now() };
    this._dragMoved = false;
    this._updateCursor();
  }

  _onPointerMove(evt) {
    if (this.destroyed) return;
    const pos = this._canvasPoint(evt);
    if (this._pointers.has(evt.pointerId)) {
      this._pointers.set(evt.pointerId, pos);
    }

    // Pinch zoom
    if (this._pointers.size === 2 && this._pinchState) {
      const [p1, p2] = Array.from(this._pointers.values());
      const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const scale = dist / this._pinchState.startDist;
      this._setZoom(this._pinchState.startZoom + Math.log2(scale));
      this.requestRender();
      return;
    }

    // Dragging a waypoint handle
    if (this._draggingHandle) {
      const leg = (this.trip?.legs || []).find(
        (l) => l.id === this._draggingHandle.legId
      );
      if (leg && leg.waypoints?.[this._draggingHandle.index]) {
        const geo = this.screenToLatLng(pos.x, pos.y);
        const updated = leg.waypoints.map((w, idx) =>
          idx === this._draggingHandle.index
            ? {
                ...w,
                lat: Number(geo.lat.toFixed(6)),
                lng: Number(geo.lng.toFixed(6)),
              }
            : w
        );
        leg.waypoints = updated;
        this._metricsCache.delete(leg.id);
        this._dragMoved = true;
        this.requestRender();
        this.callbacks.onWaypointEdit?.(leg.id, updated);
      }
      return;
    }

    // Panning map
    if (this._dragStart && this._pointers.has(evt.pointerId)) {
      const dx = pos.x - this._lastDragPos.x;
      const dy = pos.y - this._lastDragPos.y;
      if (Math.hypot(pos.x - this._dragStart.x, pos.y - this._dragStart.y) > 5) {
        this._dragMoved = true;
      }

      const worldSize = this._worldSize();
      const cProj = projectMercator01(this.center.lat, this.center.lng);
      const nextX = cProj.x - dx / worldSize;
      const nextY = Math.max(0.05, Math.min(0.95, cProj.y - dy / worldSize));
      const next = unprojectMercator01(nextX, nextY);
      this._setCenter(next.lat, next.lng);

      const now = performance.now();
      const dt = Math.max(8, now - this._lastDragPos.time);
      const factor = 16 / dt;
      this._velocity.vx = dx * factor * 0.6 + this._velocity.vx * 0.4;
      this._velocity.vy = dy * factor * 0.6 + this._velocity.vy * 0.4;
      this._lastDragPos = { ...pos, time: now };

      this.requestRender();
      return;
    }

    // Hover feedback (waypoint handles & vehicle marker)
    let dirty = false;
    const nextHover = this._hitTestHandle(pos.x, pos.y);
    if (nextHover !== this._hoveredHandleIndex) {
      this._hoveredHandleIndex = nextHover;
      dirty = true;
    }

    const vPos = this.playback.position;
    let nextVehicleHover = false;
    if (vPos && Number.isFinite(vPos.lat) && Number.isFinite(vPos.lng)) {
      const vp = this.latLngToScreen(vPos.lat, vPos.lng);
      nextVehicleHover = Math.hypot(vp.x - pos.x, vp.y - pos.y) <= 20;
    }
    if (nextVehicleHover !== this._hoveredVehicle) {
      this._hoveredVehicle = nextVehicleHover;
      dirty = true;
    }

    if (dirty) {
      this._updateCursor();
      this.requestRender();
    }
  }

  _onPointerUp(evt) {
    if (this.destroyed) return;
    const pos = this._canvasPoint(evt);
    const wasTracked = this._pointers.has(evt.pointerId);
    this._pointers.delete(evt.pointerId);

    if (this._pointers.size < 2) {
      this._pinchState = null;
    }

    if (this._draggingHandle) {
      this._draggingHandle = null;
      this._updateCursor();
      this.requestRender();
      return;
    }

    if (wasTracked && this._dragStart) {
      const wasClick = !this._dragMoved;
      const elapsed = performance.now() - this._lastDragPos.time;
      if (elapsed > 80) {
        this._velocity = { vx: 0, vy: 0 };
      } else if (!wasClick) {
        this._ensureLoop();
      }

      this._dragStart = null;
      this._lastDragPos = null;
      this._updateCursor();

      if (wasClick) {
        this._handleMapClick(pos, evt);
      }
    }
  }

  _handleMapClick(pos, originalEvent) {
    const geo = this.screenToLatLng(pos.x, pos.y);

    if (
      this.editMode.enabled &&
      this.editMode.addPointMode &&
      this.trip?.legs?.length
    ) {
      const legId =
        this.editMode.legId || this.activeLegId || this.trip.legs[0]?.id;
      const leg = this.trip.legs.find((l) => l.id === legId);
      if (leg) {
        const updated = this._insertWaypointIntoLeg(leg, geo, pos.x, pos.y);
        leg.waypoints = updated;
        this._metricsCache.delete(leg.id);
        this.requestRender();
        this.callbacks.onWaypointEdit?.(leg.id, updated);
        this.callbacks.onMapClick?.({
          lat: geo.lat,
          lng: geo.lng,
          legId: leg.id,
          originalEvent,
        });
        return;
      }
    }

    const hitLeg = this._hitTestLeg(pos.x, pos.y);
    if (hitLeg) {
      this.activeLegId = hitLeg.id;
      this.requestRender();
      this.callbacks.onLegSelect?.(hitLeg.id);
    }

    this.callbacks.onMapClick?.({
      lat: geo.lat,
      lng: geo.lng,
      legId: hitLeg?.id || null,
      originalEvent,
    });
  }

  _onWheel(evt) {
    if (this.destroyed) return;
    evt.preventDefault();
    this._cameraAnim = null;
    this._velocity = { vx: 0, vy: 0 };

    const pos = this._canvasPoint(evt);
    const beforeGeo = this.screenToLatLng(pos.x, pos.y);

    const delta = -evt.deltaY * (evt.deltaMode === 1 ? 0.05 : 0.0018);
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom + delta));
    if (nextZoom === this.zoom) return;

    this._setZoom(nextZoom);

    // Keep geographic point under cursor anchored
    const worldSize = this._worldSize();
    const afterProj = projectMercator01(beforeGeo.lat, beforeGeo.lng);
    const newCenterX = afterProj.x - (pos.x - this.width * 0.5) / worldSize;
    const newCenterY = Math.max(
      0.05,
      Math.min(0.95, afterProj.y - (pos.y - this.height * 0.5) / worldSize)
    );
    const newCenter = unprojectMercator01(newCenterX, newCenterY);
    this._setCenter(newCenter.lat, newCenter.lng);

    this.requestRender();
  }
}
