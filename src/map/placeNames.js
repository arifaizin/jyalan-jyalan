import { createVectorBasemap } from './basemap.js';

const names = new Map(); // "lat,lng" to a promise of a name
let basemap = null;
let queue = Promise.resolve();

async function lookUp(point) {
  basemap ??= createVectorBasemap(256, 256, 1);
  try {
    return await (await basemap).placeName({
      x: (point.lng + 180) / 360,
      y: (1 - Math.asinh(Math.tan((point.lat * Math.PI) / 180)) / Math.PI) / 2,
    });
  } catch {
    basemap = null; // offline or no WebGL: try again next time
    return '';
  }
}

/** Name of the town at a point, or '' when the map cannot be reached. One small hidden map serves all. */
export function placeNameAt(point) {
  const key = `${point.lat.toFixed(2)},${point.lng.toFixed(2)}`;
  if (!names.has(key)) {
    const name = queue.then(() => lookUp(point));
    queue = name;
    names.set(key, name);
    name.then((found) => found || names.delete(key));
  }
  return names.get(key);
}
