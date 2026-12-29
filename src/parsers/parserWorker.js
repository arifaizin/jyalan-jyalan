import { parseLocationExport } from './googleLocationParser.js';

const MAX_WAYPOINTS_PER_LEG = 220;

function downsampleWaypoints(waypoints, maxPts = MAX_WAYPOINTS_PER_LEG) {
  if (!Array.isArray(waypoints) || waypoints.length <= maxPts) return waypoints;
  const step = (waypoints.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts - 1; i += 1) {
    out.push(waypoints[Math.round(i * step)]);
  }
  out.push(waypoints[waypoints.length - 1]);
  return out;
}

self.addEventListener('message', async (event) => {
  const { id, file, text, fileName = '' } = event.data || {};
  try {
    const rawText = file ? await file.text() : String(text || '');
    const result = parseLocationExport(rawText, fileName);

    if (result && Array.isArray(result.trips)) {
      let downsampledCount = 0;
      for (const trip of result.trips) {
        if (!Array.isArray(trip.legs)) continue;
        for (const leg of trip.legs) {
          if (Array.isArray(leg.waypoints) && leg.waypoints.length > MAX_WAYPOINTS_PER_LEG) {
            leg.waypoints = downsampleWaypoints(leg.waypoints, MAX_WAYPOINTS_PER_LEG);
            downsampledCount += 1;
          }
        }
      }
      if (downsampledCount > 0 && result.stats && Array.isArray(result.stats.warnings)) {
        result.stats.warnings.push(
          `Optimized ${downsampledCount} dense GPS leg(s) to <=${MAX_WAYPOINTS_PER_LEG} waypoints for smooth playback.`
        );
      }
    }

    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || 'Failed to parse location export in worker',
    });
  }
});
