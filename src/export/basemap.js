import { FlightyMapCanvas } from '../map/mapCanvas.js';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const LOAD_TIMEOUT_MS = 10000;
const TILE_TIMEOUT_MS = 6000;
const HIDDEN_LAYERS =
  /^(park|boundary_3|building|landuse_|landcover_|highway-name|highway-shield|road_shield|airport|waterway_line_label|aeroway)/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toLngLat = ({ x, y }) => [
  x * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
];

function createHost(width, height) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-99999px;top:0;width:${width}px;height:${height}px;overflow:hidden;pointer-events:none;`;
  document.body.appendChild(host);
  return host;
}

async function loadStyle() {
  const res = await fetch(STYLE_URL, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Map style ${res.status}`);
  const style = await res.json();
  style.layers = style.layers.filter((l) => !HIDDEN_LAYERS.test(l.id));
  for (const layer of style.layers) {
    if (layer.type === 'background') layer.paint = { 'background-color': '#FFFFFF' };
    else if (layer.id === 'water') layer.paint = { 'fill-color': '#DCDCDC' };
    else if (layer.id === 'waterway') layer.paint = { ...layer.paint, 'line-color': '#DCDCDC' };
    else if (layer.type === 'line' && layer['source-layer'] === 'transportation') {
      layer.paint = { ...layer.paint, 'line-opacity': 0.5 };
    } else if (layer.type === 'symbol') {
      const color = layer.id.startsWith('water_name') ? '#B4B4B4' : '#6B6B6B';
      layer.paint = { ...layer.paint, 'text-color': color };
    }
  }
  return style;
}

async function createVectorBasemap(width, height, pixelRatio) {
  const [maplibre, style] = await Promise.all([import('../vendor/maplibre-gl.mjs'), loadStyle()]);
  const host = createHost(width, height);
  let map = null;
  try {
    map = new maplibre.Map({
      container: host,
      style,
      pixelRatio,
      interactive: false,
      attributionControl: false, // drawn into the video instead
      fadeDuration: 0, // labels must not depend on wall-clock time
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Map load timeout')), LOAD_TIMEOUT_MS);
      map.once('load', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  } catch (err) {
    map?.remove();
    host.remove();
    throw err;
  }

  // MapLibre reloads itself after the browser restores a crashed GPU context.
  let contextLost = false;
  map.on('webglcontextlost', () => (contextLost = true));
  map.on('webglcontextrestored', () => (contextLost = false));

  return {
    attribution: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap',
    canvas: map.getCanvas(),
    setCamera(camera) {
      map.jumpTo({ center: toLngLat(camera), zoom: camera.zoom });
      map.redraw();
    },
    /** Waits for the current camera's tiles. Polls, because rAF stops in background tabs. */
    async ready() {
      const deadline = Date.now() + TILE_TIMEOUT_MS;
      while ((contextLost || !map.areTilesLoaded()) && Date.now() < deadline) {
        await sleep(12);
        map.redraw();
      }
      if (contextLost) throw new Error('GPU browser berhenti saat merender. Coba lagi dengan resolusi lebih rendah.');
      map.redraw();
    },
    destroy() {
      map.remove();
      host.remove();
    },
  };
}

/** Built-in coastlines, used offline or without WebGL. */
function createOfflineBasemap(width, height) {
  const host = createHost(width, height);
  const map = new FlightyMapCanvas(host);
  map.setViewOptions({ theme: 'light', showCompass: false, showHeatmap: false });
  return {
    attribution: '',
    canvas: map.canvas,
    setCamera(camera) {
      const [lng, lat] = toLngLat(camera);
      map._setCenter(lat, lng);
      map._setZoom(camera.zoom + 1); // this map counts zoom in 256 px tiles
      map.render();
    },
    async ready() {},
    destroy() {
      map.destroy();
      host.remove();
    },
  };
}

export async function createBasemap(width, height, pixelRatio) {
  try {
    return await createVectorBasemap(width, height, pixelRatio);
  } catch (err) {
    console.warn('OpenFreeMap tidak tersedia, memakai peta offline:', err);
    return createOfflineBasemap(width, height);
  }
}
