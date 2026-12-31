import { FlightyMapCanvas } from './mapCanvas.js';

// OpenStreetMap data served by OpenFreeMap: commercial use allowed, no request limits.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/';
const THEMES = {
  light: { style: 'positron', land: '#FFFFFF', water: '#DCDCDC', waterText: '#B4B4B4', text: '#6B6B6B' },
  periwinkle: { style: 'positron', land: '#FBF8EE', water: '#C3CEFB', waterText: '#7F8FD0', text: '#4A5583', road: '#E9E1CB' },
  dark: { style: 'dark', land: '#0E1729', water: '#070B14', waterText: '#3B4A66', text: '#8A9BB8', road: '#24324F' },
  // Imagery from space with only the place names on top.
  satellite: { style: 'dark', text: '#FFFFFF', waterText: '#CFE4FF', halo: 'rgba(5, 10, 24, 0.85)' },
};
// The 2016 mosaic is CC BY 4.0. EOX's later years do not allow commercial use.
const SATELLITE_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';
const SATELLITE_CREDIT = 'Sentinel-2 cloudless s2maps.eu by EOX (Copernicus 2016), CC BY 4.0';
const LOAD_TIMEOUT_MS = 10000;
const TILE_TIMEOUT_MS = 6000;
const HIDDEN_LAYERS = /^(park|landuse_|landcover_|highway-shield|road_shield)/;
const DETAIL_LAYERS =
  /^(boundary_3|building|highway-name|airport|waterway_line_label|aeroway)/;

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

async function loadStyle(theme, detail) {
  const colors = THEMES[theme];
  const res = await fetch(STYLE_URL + colors.style, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Map style ${res.status}`);
  const style = await res.json();
  style.layers = style.layers.filter(
    (l) => !HIDDEN_LAYERS.test(l.id) && (detail || !DETAIL_LAYERS.test(l.id))
  );
  for (const layer of style.layers) {
    const isRoad = layer.type === 'line' && layer['source-layer'] === 'transportation';
    if (layer.type === 'background') layer.paint = { 'background-color': colors.land };
    else if (layer.id === 'water') layer.paint = { 'fill-color': colors.water };
    else if (layer.id === 'waterway') layer.paint = { ...layer.paint, 'line-color': colors.water };
    else if (isRoad && colors.road) layer.paint = { ...layer.paint, 'line-color': colors.road };
    else if (isRoad && !detail) layer.paint = { ...layer.paint, 'line-opacity': 0.5 };
    else if (layer.type === 'symbol') {
      const color = layer.id.startsWith('water_name') ? colors.waterText : colors.text;
      layer.paint = { ...layer.paint, 'text-color': color };
      if (colors.halo) Object.assign(layer.paint, { 'text-halo-color': colors.halo, 'text-halo-width': 1.2 });
    }
  }
  if (theme === 'satellite') {
    style.sources.satellite = { type: 'raster', tiles: [SATELLITE_TILES], tileSize: 512, maxzoom: 14 };
    style.layers = [
      { id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-fade-duration': 0 } },
      ...style.layers.filter((l) => l.type === 'symbol'),
    ];
  }
  return style;
}

/**
 * Offscreen MapLibre map whose canvas is drawn underneath our own layers.
 * `detail` keeps street names and buildings. `onChange` fires when new tiles are ready to draw.
 */
export async function createVectorBasemap(
  width,
  height,
  pixelRatio,
  { theme = 'light', detail = false, onChange } = {}
) {
  const [maplibre, style] = await Promise.all([
    import('../vendor/maplibre-gl.mjs'),
    loadStyle(theme, detail),
  ]);
  const host = createHost(width, height);
  let map = null;
  try {
    map = new maplibre.Map({
      container: host,
      style,
      pixelRatio,
      interactive: false,
      attributionControl: false, // the video and the Studio page show their own
      // Never let MapLibre shift the camera, or routes drawn on top would no longer line up.
      transformConstrain: (center, zoom) => ({ center, zoom }),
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

  let current = '';
  let drawing = false;
  function redraw() {
    drawing = true;
    map.redraw();
    drawing = false;
  }
  if (onChange) map.on('render', () => drawing || onChange());

  const basemap = {
    attribution: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap',
    imageryCredit: theme === 'satellite' ? SATELLITE_CREDIT : '',
    canvas: map.getCanvas(),
    setCamera(camera) {
      const next = `${camera.x},${camera.y},${camera.zoom}`;
      if (next === current) return;
      current = next;
      map.jumpTo({ center: toLngLat(camera), zoom: camera.zoom });
      redraw();
    },
    resize(w, h, ratio) {
      host.style.width = `${w}px`;
      host.style.height = `${h}px`;
      map.setPixelRatio(ratio);
      map.resize();
      redraw();
    },
    setLabels(visible) {
      for (const layer of style.layers) {
        if (layer.type === 'symbol') map.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none');
      }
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
    /** Name of the town at a point, read from the map data. Moves the camera. */
    async placeName(point) {
      basemap.setCamera({ x: point.x, y: point.y, zoom: 9 });
      await basemap.ready();
      const here = new maplibre.LngLat(...toLngLat(point));
      let best = { score: Infinity, name: '' };
      for (const { properties, geometry } of map.querySourceFeatures('openmaptiles', { sourceLayer: 'place' })) {
        if (properties.class !== 'city' && properties.class !== 'town') continue;
        const km = here.distanceTo(new maplibre.LngLat(...geometry.coordinates)) / 1000;
        if (km > 40) continue;
        // Prefer the well-known city over a closer suburb.
        const score = km + (properties.rank ?? 15) * 2 + (properties.class === 'town' ? 10 : 0);
        const name = properties['name:id'] || properties['name:latin'] || properties.name;
        if (name && score < best.score) best = { score, name };
      }
      return best.name;
    },
    destroy() {
      map.remove();
      host.remove();
    },
  };
  return basemap;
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
    async placeName() {
      return '';
    },
    destroy() {
      map.destroy();
      host.remove();
    },
  };
}

export async function createBasemap(width, height, pixelRatio, theme) {
  try {
    return await createVectorBasemap(width, height, pixelRatio, { theme });
  } catch (err) {
    console.warn('OpenFreeMap tidak tersedia, memakai peta offline:', err);
    return createOfflineBasemap(width, height);
  }
}
