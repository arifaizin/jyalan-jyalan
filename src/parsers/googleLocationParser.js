import {
  VEHICLE_TYPES,
  VEHICLE_META,
  classifyGoogleActivity,
  inferVehicleFromKinematics,
} from './vehicleClassifier.js';
import { MAJOR_CITIES } from '../data/worldCoastlines.js';

export function isGooglePlaceId(value) {
  if (!value) return false;
  return /^ChIJ[A-Za-z0-9_-]{10,}$/.test(String(value).trim());
}

export function findNearestCityName(point, maxKm = 75) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return '';
  let best = null;
  let bestDistM = maxKm * 1000;
  for (const city of MAJOR_CITIES) {
    const d = haversineMeters(point, city);
    if (d < bestDistM) {
      bestDistM = d;
      best = city;
    }
  }
  return best ? best.name : '';
}

const VALID_VEHICLE_SET = new Set(VEHICLE_TYPES);
const EARTH_RADIUS_M = 6371000;
const RECORDS_TIME_GAP_MS = 20 * 60 * 1000;
const RECORDS_MIN_DIST_M = 15;
const TRIP_SPLIT_GAP_MS = 18 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineMeters(a, b) {
  if (!a || !b) return 0;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLat = lat2 - lat1;
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  const d = EARTH_RADIUS_M * c;
  return Number.isFinite(d) ? d : 0;
}

function computePathDistanceMeters(waypoints) {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += haversineMeters(waypoints[i - 1], waypoints[i]);
  }
  return Number.isFinite(total) ? Math.round(total) : 0;
}

function isValidCoord(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function parseTimestampMs(ts, tsMs) {
  if (tsMs !== undefined && tsMs !== null && tsMs !== '') {
    const n = Number(tsMs);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    return ts;
  }
  if (typeof ts === 'string' && ts.trim() !== '') {
    const num = Number(ts);
    if (Number.isFinite(num) && num > 1e10) return num;
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toIsoStringOrNull(ms) {
  if (!Number.isFinite(ms)) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

function parseE7Location(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const latE7 = loc.latitudeE7 ?? loc.latE7;
  const lngE7 = loc.longitudeE7 ?? loc.lngE7;
  if (latE7 !== undefined && lngE7 !== undefined) {
    const lat = Number(latE7) / 1e7;
    const lng = Number(lngE7) / 1e7;
    if (isValidCoord(lat, lng)) return { lat, lng };
  }
  const lat = Number(loc.latitude ?? loc.lat);
  const lng = Number(loc.longitude ?? loc.lng);
  if (isValidCoord(lat, lng)) return { lat, lng };
  return null;
}

/**
 * Parse lat/lng from On-Device Timeline strings like "35.6762°, 139.6503°",
 * "geo:35.6762,139.6503", or wrapper objects { latLng: "..." }.
 */
function parseLatLngValue(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/^geo:/i, '').replace(/°/g, '').trim();
    const parts = cleaned.split(',');
    if (parts.length >= 2) {
      const lat = parseFloat(parts[0].trim());
      const lng = parseFloat(parts[1].trim());
      if (isValidCoord(lat, lng)) return { lat, lng };
    }
    return null;
  }
  if (typeof val === 'object') {
    if (typeof val.latLng === 'string') return parseLatLngValue(val.latLng);
    if (val.latLng && typeof val.latLng === 'object') return parseLatLngValue(val.latLng);
    return parseE7Location(val);
  }
  return null;
}

function formatCoordLabel(pt) {
  return `${pt.lat.toFixed(3)}, ${pt.lng.toFixed(3)}`;
}

function makeId(prefix, index) {
  return `${prefix}-${index + 1}-${Math.random().toString(36).slice(2, 7)}`;
}

function cleanSemanticVisitName(visit) {
  if (!visit) return '';
  if (visit.name) return String(visit.name).trim();
  const sem = visit.semanticType ? String(visit.semanticType).trim() : '';
  if (!sem || sem === 'UNKNOWN' || sem === 'INFERRED_HOME' || sem === 'TYPE_UNKNOWN') {
    if (sem === 'INFERRED_HOME') return 'Home';
    if (sem === 'INFERRED_WORK') return 'Work';
    return '';
  }
  return sem
    .replace(/^TYPE_/i, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function findMatchingVisitName(visits, targetMs, point) {
  if (!visits.length || !point) return '';
  let best = null;
  let bestScore = Infinity;
  for (const v of visits) {
    // 0.0136° latitude is just over 1500 m: cheap reject before haversine.
    if (Math.abs(point.lat - v.lat) > 0.0136) continue;
    let timeDelta = 0;
    if (Number.isFinite(targetMs) && Number.isFinite(v.startMs) && Number.isFinite(v.endMs)) {
      if (targetMs < v.startMs) timeDelta = v.startMs - targetMs;
      else if (targetMs > v.endMs) timeDelta = targetMs - v.endMs;
      else timeDelta = 0;
    } else if (Number.isFinite(targetMs) && Number.isFinite(v.startMs)) {
      timeDelta = Math.abs(targetMs - v.startMs);
    }
    if (timeDelta / 1000 >= bestScore) continue;
    const dist = haversineMeters(point, v);
    if (dist > 1500) continue;
    if (timeDelta > 30 * 60 * 1000 && dist > 350) continue;
    const score = dist + timeDelta / 1000;
    if (score < bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best ? best.label : '';
}

function dedupeCloseWaypoints(points, minMeters = 2) {
  if (!points.length) return [];
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    const curr = points[i];
    if (haversineMeters(prev, curr) >= minMeters) {
      out.push(curr);
    } else if (i === points.length - 1 && out.length === 1) {
      // Preserve at least 2 waypoints if start & end were present
      out.push(curr);
    }
  }
  return out;
}

function fillWaypointTimestamps(waypoints, startMs, endMs) {
  const n = waypoints.length;
  return waypoints.map((wp, idx) => {
    let ts = wp.timestamp || null;
    if (!ts && Number.isFinite(startMs) && Number.isFinite(endMs) && n > 1) {
      const t = idx / (n - 1);
      ts = toIsoStringOrNull(Math.round(startMs + (endMs - startMs) * t));
    } else if (!ts && Number.isFinite(startMs)) {
      ts = toIsoStringOrNull(startMs);
    }
    return {
      lat: Number(wp.lat),
      lng: Number(wp.lng),
      timestamp: ts,
      label: wp.label ? String(wp.label) : '',
    };
  });
}

function buildLeg({
  id,
  title,
  fromName,
  toName,
  vehicle,
  autoDetectedVehicle,
  confidence,
  googleActivityType,
  startMs,
  endMs,
  waypoints,
  notes = '',
}) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return null;

  const cleanWaypoints = waypoints
    .filter((w) => w && isValidCoord(Number(w.lat), Number(w.lng)))
    .map((w) => ({
      lat: Number(w.lat),
      lng: Number(w.lng),
      timestamp: w.timestamp || null,
      label: w.label ? String(w.label) : '',
    }));

  if (cleanWaypoints.length < 2) return null;

  const wpStartMs = parseTimestampMs(cleanWaypoints[0].timestamp);
  const wpEndMs = parseTimestampMs(cleanWaypoints[cleanWaypoints.length - 1].timestamp);
  const resolvedStartMs = Number.isFinite(startMs) ? startMs : wpStartMs;
  const resolvedEndMs = Number.isFinite(endMs)
    ? Math.max(endMs, resolvedStartMs ?? endMs)
    : wpEndMs;

  const finalWaypoints = fillWaypointTimestamps(cleanWaypoints, resolvedStartMs, resolvedEndMs);

  const rawOrigin = fromName || finalWaypoints[0].label || '';
  const rawDest = toName || finalWaypoints[finalWaypoints.length - 1].label || '';
  const originLabel = (
    rawOrigin && !isGooglePlaceId(rawOrigin)
      ? rawOrigin
      : findNearestCityName(finalWaypoints[0], 75) || formatCoordLabel(finalWaypoints[0])
  ).trim();
  const destLabel = (
    rawDest && !isGooglePlaceId(rawDest)
      ? rawDest
      : findNearestCityName(finalWaypoints[finalWaypoints.length - 1], 75) ||
        formatCoordLabel(finalWaypoints[finalWaypoints.length - 1])
  ).trim();

  if (!finalWaypoints[0].label) finalWaypoints[0].label = originLabel;
  if (!finalWaypoints[finalWaypoints.length - 1].label) {
    finalWaypoints[finalWaypoints.length - 1].label = destLabel;
  }

  const distanceMeters = computePathDistanceMeters(finalWaypoints);
  const durationMs =
    Number.isFinite(resolvedStartMs) && Number.isFinite(resolvedEndMs)
      ? Math.max(0, resolvedEndMs - resolvedStartMs)
      : 0;
  const avgSpeedKmh =
    durationMs > 0
      ? Number(((distanceMeters / 1000) / (durationMs / 3600000)).toFixed(2))
      : 0;

  const safeAuto = VALID_VEHICLE_SET.has(autoDetectedVehicle) ? autoDetectedVehicle : 'walk';
  const safeVehicle = VALID_VEHICLE_SET.has(vehicle) ? vehicle : safeAuto;
  const safeConf = Number.isFinite(confidence)
    ? Math.max(0, Math.min(1, Number(confidence.toFixed(2))))
    : 0.5;

  const meta = VEHICLE_META[safeVehicle] || VEHICLE_META.car;
  const legTitle = title && String(title).trim()
    ? String(title).trim()
    : `${meta.label}: ${originLabel} → ${destLabel}`;

  return {
    id,
    title: legTitle,
    fromName: originLabel,
    toName: destLabel,
    vehicle: safeVehicle,
    autoDetectedVehicle: safeAuto,
    confidence: safeConf,
    googleActivityType: googleActivityType || null,
    startTime: toIsoStringOrNull(resolvedStartMs),
    endTime: toIsoStringOrNull(resolvedEndMs),
    durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    distanceMeters: Number.isFinite(distanceMeters) ? distanceMeters : 0,
    avgSpeedKmh: Number.isFinite(avgSpeedKmh) ? avgSpeedKmh : 0,
    waypoints: finalWaypoints,
    notes: String(notes || ''),
  };
}

/**
 * Detect which location export format rawInput represents.
 * @param {string | object} data
 * @returns {'semantic' | 'timeline' | 'records' | 'flighty-pwa' | 'geojson' | 'gpx' | 'unknown'}
 */
export function detectExportFormat(data) {
  if (!data) return 'unknown';

  let parsed = data;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return 'unknown';
    if (trimmed.startsWith('<') && /<gpx[\s>]/i.test(trimmed)) {
      return 'gpx';
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return 'unknown';
    }
  }

  if (!parsed || typeof parsed !== 'object') return 'unknown';

  if (Array.isArray(parsed.timelineObjects)) return 'semantic';
  if (Array.isArray(parsed.semanticSegments)) return 'timeline';
  if (Array.isArray(parsed.locations)) return 'records';

  if (
    parsed.format === 'flighty-pwa' ||
    Array.isArray(parsed.trips) ||
    (Array.isArray(parsed.legs) &&
      (parsed.legs.length === 0 || parsed.legs.some((l) => l && Array.isArray(l.waypoints))))
  ) {
    return 'flighty-pwa';
  }

  if (
    (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) ||
    (parsed.type === 'Feature' && parsed.geometry) ||
    parsed.type === 'LineString' ||
    parsed.type === 'MultiLineString'
  ) {
    return 'geojson';
  }

  if (Array.isArray(parsed) && parsed.length > 0) {
    const sample = parsed[0];
    if (sample && typeof sample === 'object') {
      if (Array.isArray(sample.legs)) return 'flighty-pwa';
      if (sample.activitySegment || sample.placeVisit) return 'semantic';
      if (sample.startTime && (sample.activity || sample.visit || sample.timelinePath)) {
        return 'timeline';
      }
      if (sample.latitudeE7 !== undefined || sample.timestampMs !== undefined) {
        return 'records';
      }
    }
  }

  return 'unknown';
}

/* -------------------------------------------------------------------------- */
/* Format A: Google Takeout Semantic Location History                         */
/* -------------------------------------------------------------------------- */

function parseSemanticExport(data, warnings) {
  const objects = Array.isArray(data) ? data : data.timelineObjects || [];
  const visits = [];
  let totalPoints = 0;

  for (const item of objects) {
    if (!item || !item.placeVisit) continue;
    const pv = item.placeVisit;
    const coord = parseE7Location(pv.location);
    if (!coord) continue;
    totalPoints += 1;
    const startMs = parseTimestampMs(pv.duration?.startTimestamp, pv.duration?.startTimestampMs);
    const endMs = parseTimestampMs(pv.duration?.endTimestamp, pv.duration?.endTimestampMs);
    const label = pv.location?.name || pv.location?.address || cleanSemanticVisitName(pv.location) || '';
    if (label) {
      visits.push({ ...coord, startMs, endMs, label: String(label).trim() });
    }
  }

  const legs = [];
  let segIndex = 0;

  for (const item of objects) {
    if (!item || !item.activitySegment) continue;
    const seg = item.activitySegment;
    segIndex += 1;

    const startCoord = parseE7Location(seg.startLocation);
    const endCoord = parseE7Location(seg.endLocation);
    const startMs = parseTimestampMs(seg.duration?.startTimestamp, seg.duration?.startTimestampMs);
    const endMs = parseTimestampMs(seg.duration?.endTimestamp, seg.duration?.endTimestampMs);

    const rawPathPts = [];
    if (Array.isArray(seg.simplifiedRawPath?.points)) {
      for (const pt of seg.simplifiedRawPath.points) {
        const c = parseE7Location(pt);
        if (!c) continue;
        const ms = parseTimestampMs(pt.timestamp, pt.timestampMs);
        rawPathPts.push({ ...c, timestamp: toIsoStringOrNull(ms), label: '' });
      }
    } else if (Array.isArray(seg.waypointPath?.waypoints)) {
      for (const wp of seg.waypointPath.waypoints) {
        const c = parseE7Location(wp);
        if (c) rawPathPts.push({ ...c, timestamp: null, label: '' });
      }
    } else if (Array.isArray(seg.transitPath?.transitStops)) {
      for (const stop of seg.transitPath.transitStops) {
        const c = parseE7Location(stop);
        if (c) {
          rawPathPts.push({
            ...c,
            timestamp: null,
            label: stop.name ? String(stop.name).trim() : '',
          });
        }
      }
    }

    const combined = [];
    if (startCoord) {
      combined.push({
        ...startCoord,
        timestamp: toIsoStringOrNull(startMs),
        label: '',
      });
    }
    for (const p of rawPathPts) {
      combined.push(p);
    }
    if (endCoord) {
      combined.push({
        ...endCoord,
        timestamp: toIsoStringOrNull(endMs),
        label: '',
      });
    }

    totalPoints += combined.length;
    const waypoints = dedupeCloseWaypoints(combined, 2);

    if (waypoints.length < 2) {
      warnings.push(`Semantic segment #${segIndex} skipped: fewer than 2 valid waypoints.`);
      continue;
    }

    const transitStops = seg.transitPath?.transitStops || [];
    const fromStopName = transitStops[0]?.name ? String(transitStops[0].name).trim() : '';
    const toStopName =
      transitStops.length > 1 && transitStops[transitStops.length - 1]?.name
        ? String(transitStops[transitStops.length - 1].name).trim()
        : '';

    const fromName =
      findMatchingVisitName(visits, startMs, waypoints[0]) ||
      fromStopName ||
      formatCoordLabel(waypoints[0]);
    const toName =
      findMatchingVisitName(visits, endMs, waypoints[waypoints.length - 1]) ||
      toStopName ||
      formatCoordLabel(waypoints[waypoints.length - 1]);

    const rawDist = computePathDistanceMeters(waypoints);
    const metricDist = Number.isFinite(Number(seg.distance)) && Number(seg.distance) > rawDist
      ? Number(seg.distance)
      : rawDist;
    const durMs =
      Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
    const speedKmh = durMs > 0 ? (metricDist / 1000) / (durMs / 3600000) : 0;

    const activityType =
      seg.activityType ||
      (Array.isArray(seg.activities) && seg.activities[0]?.activityType) ||
      'UNKNOWN_ACTIVITY_TYPE';

    const cls = classifyGoogleActivity(activityType, speedKmh, rawDist || metricDist);

    const leg = buildLeg({
      id: makeId('sem', legs.length),
      fromName,
      toName,
      vehicle: cls.vehicle,
      autoDetectedVehicle: cls.vehicle,
      confidence: cls.confidence,
      googleActivityType: activityType,
      startMs,
      endMs,
      waypoints,
      notes: cls.reason,
    });

    if (leg) legs.push(leg);
  }

  return { legs, totalPoints };
}

/* -------------------------------------------------------------------------- */
/* Format B: Google Maps On-Device Timeline JSON (semanticSegments[])         */
/* -------------------------------------------------------------------------- */

function parseTimelineExport(data, warnings) {
  const segments = Array.isArray(data) ? data : data.semanticSegments || [];
  const visits = [];
  const standalonePaths = [];
  const activitySegments = [];
  let totalPoints = 0;

  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;
    const startMs = parseTimestampMs(seg.startTime);
    const endMs = parseTimestampMs(seg.endTime);

    if (seg.visit) {
      const top = seg.visit.topCandidate || {};
      const coord = parseLatLngValue(top.placeLocation || seg.visit.placeLocation);
      if (coord) {
        totalPoints += 1;
        const label = cleanSemanticVisitName(top) || findNearestCityName(coord, 75) || '';
        if (label) {
          visits.push({ ...coord, startMs, endMs, label });
        }
      }
    }

    if (seg.activity) {
      activitySegments.push({ seg, startMs, endMs });
    } else if (Array.isArray(seg.timelinePath) && seg.timelinePath.length > 0) {
      const pts = [];
      for (const p of seg.timelinePath) {
        const c = parseLatLngValue(p.point ?? p);
        if (!c) continue;
        // iPhone exports give minutes since the segment start instead of a time
        const offsetMin = Number(p.durationMinutesOffsetFromStartTime ?? NaN);
        const ms =
          parseTimestampMs(p.time, p.timestampMs) ??
          (Number.isFinite(startMs) && Number.isFinite(offsetMin) ? startMs + offsetMin * 60000 : null);
        pts.push({ ...c, ms, timestamp: toIsoStringOrNull(ms), label: '' });
      }
      totalPoints += pts.length;
      if (pts.length > 0) {
        let minMs = Infinity;
        let maxMs = -Infinity;
        for (const pt of pts) {
          if (!Number.isFinite(pt.ms)) continue;
          if (pt.ms < minMs) minMs = pt.ms;
          if (pt.ms > maxMs) maxMs = pt.ms;
        }
        standalonePaths.push({ startMs, endMs, pts, minMs, maxMs, order: standalonePaths.length, consumed: false });
      }
    }
  }

  // Index paths by UTC day: scanning every path per activity takes minutes on multi-year exports.
  const pathsByDay = new Map();
  for (const sp of standalonePaths) {
    const lo = Math.min(sp.minMs, sp.startMs ?? Infinity) - 60000;
    const hi = Math.max(sp.maxMs, sp.endMs ?? sp.startMs ?? -Infinity) + 60000;
    for (let d = Math.floor(lo / DAY_MS); d <= Math.floor(hi / DAY_MS); d++) {
      if (!pathsByDay.has(d)) pathsByDay.set(d, []);
      pathsByDay.get(d).push(sp);
    }
  }
  const legs = [];

  for (let i = 0; i < activitySegments.length; i++) {
    const { seg, startMs, endMs } = activitySegments[i];
    const act = seg.activity;

    const startCoord = parseLatLngValue(act.start);
    const endCoord = parseLatLngValue(act.end);

    const pathPts = [];
    if (Array.isArray(seg.timelinePath)) {
      for (const p of seg.timelinePath) {
        const c = parseLatLngValue(p.point ?? p);
        if (!c) continue;
        const ms = parseTimestampMs(p.time, p.timestampMs);
        pathPts.push({ ...c, timestamp: toIsoStringOrNull(ms), label: '' });
      }
    } else if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      const near = new Set();
      for (let d = Math.floor(startMs / DAY_MS); d <= Math.floor(endMs / DAY_MS); d++) {
        for (const sp of pathsByDay.get(d) || []) near.add(sp);
      }
      for (const sp of [...near].sort((a, b) => a.order - b.order)) {
        const overlaps =
          (Number.isFinite(sp.startMs) && sp.startMs <= endMs + 60000 && (sp.endMs ?? sp.startMs) >= startMs - 60000) ||
          sp.minMs <= endMs + 60000 && sp.maxMs >= startMs - 60000 && sp.pts.some((pt) => Number.isFinite(pt.ms) && pt.ms >= startMs - 60000 && pt.ms <= endMs + 60000);
        if (overlaps) {
          sp.consumed = true;
          for (const pt of sp.pts) {
            if (!Number.isFinite(pt.ms) || (pt.ms >= startMs - 60000 && pt.ms <= endMs + 60000)) {
              pathPts.push({ lat: pt.lat, lng: pt.lng, timestamp: pt.timestamp, label: '' });
            }
          }
        }
      }
    }

    const combined = [];
    if (startCoord) {
      combined.push({ ...startCoord, timestamp: toIsoStringOrNull(startMs), label: '' });
    }
    for (const p of pathPts) combined.push(p);
    if (endCoord) {
      combined.push({ ...endCoord, timestamp: toIsoStringOrNull(endMs), label: '' });
    }

    totalPoints += (startCoord ? 1 : 0) + (endCoord ? 1 : 0) + (Array.isArray(seg.timelinePath) ? pathPts.length : 0);
    const waypoints = dedupeCloseWaypoints(combined, 2);

    if (waypoints.length < 2) {
      warnings.push(`Timeline activity segment #${i + 1} skipped: fewer than 2 valid waypoints.`);
      continue;
    }

    const fromName =
      findMatchingVisitName(visits, startMs, waypoints[0]) || formatCoordLabel(waypoints[0]);
    const toName =
      findMatchingVisitName(visits, endMs, waypoints[waypoints.length - 1]) ||
      formatCoordLabel(waypoints[waypoints.length - 1]);

    const rawDist = computePathDistanceMeters(waypoints);
    const metricDist =
      Number.isFinite(Number(act.distanceMeters)) && Number(act.distanceMeters) > rawDist
        ? Number(act.distanceMeters)
        : rawDist;
    const durMs =
      Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
    const speedKmh = durMs > 0 ? (metricDist / 1000) / (durMs / 3600000) : 0;
    const activityType = act.topCandidate?.type || 'UNKNOWN';
    const cls = classifyGoogleActivity(activityType, speedKmh, rawDist || metricDist);

    const leg = buildLeg({
      id: makeId('tl', legs.length),
      fromName,
      toName,
      vehicle: cls.vehicle,
      autoDetectedVehicle: cls.vehicle,
      confidence: cls.confidence,
      googleActivityType: activityType,
      startMs,
      endMs,
      waypoints,
      notes: cls.reason,
    });

    if (leg) legs.push(leg);
  }

  // Convert any unconsumed standalone timelinePath segments with meaningful movement
  for (const sp of standalonePaths) {
    if (sp.consumed) continue;
    const waypoints = dedupeCloseWaypoints(
      sp.pts.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.timestamp, label: '' })),
      15
    );
    if (waypoints.length < 2) continue;

    const firstMs = sp.pts[0]?.ms ?? sp.startMs;
    const lastMs = sp.pts[sp.pts.length - 1]?.ms ?? sp.endMs;
    const dist = computePathDistanceMeters(waypoints);
    if (dist < 15) continue;

    const durMs =
      Number.isFinite(firstMs) && Number.isFinite(lastMs) ? Math.max(0, lastMs - firstMs) : 0;
    const speedKmh = durMs > 0 ? (dist / 1000) / (durMs / 3600000) : 0;
    const cls = inferVehicleFromKinematics(speedKmh, speedKmh, dist);

    const leg = buildLeg({
      id: makeId('tlp', legs.length),
      fromName: findMatchingVisitName(visits, firstMs, waypoints[0]) || formatCoordLabel(waypoints[0]),
      toName:
        findMatchingVisitName(visits, lastMs, waypoints[waypoints.length - 1]) ||
        formatCoordLabel(waypoints[waypoints.length - 1]),
      vehicle: cls.vehicle,
      autoDetectedVehicle: cls.vehicle,
      confidence: cls.confidence,
      googleActivityType: 'UNKNOWN',
      startMs: firstMs,
      endMs: lastMs,
      waypoints,
      notes: `Standalone timelinePath: ${cls.reason}`,
    });

    if (leg) legs.push(leg);
  }

  return { legs, totalPoints };
}

/* -------------------------------------------------------------------------- */
/* Format C: Google Takeout Records.json (locations[])                        */
/* -------------------------------------------------------------------------- */

function getSpeedRegime(speedKmh) {
  if (!Number.isFinite(speedKmh) || speedKmh < 11) return 'walk';
  if (speedKmh < 26) return 'bike';
  if (speedKmh < 150) return 'road';
  return 'air_rail';
}

function isMajorRegimeShift(r1, r2) {
  if (!r1 || !r2 || r1 === r2) return false;
  if ((r1 === 'walk' && (r2 === 'road' || r2 === 'air_rail')) ||
      (r2 === 'walk' && (r1 === 'road' || r1 === 'air_rail'))) {
    return true;
  }
  if ((r1 === 'bike' && r2 === 'air_rail') || (r2 === 'bike' && r1 === 'air_rail')) {
    return true;
  }
  if ((r1 === 'road' && r2 === 'air_rail') || (r2 === 'road' && r1 === 'air_rail')) {
    return true;
  }
  return false;
}

function extractRecordActivity(rec) {
  if (!Array.isArray(rec.activity) || rec.activity.length === 0) return null;
  const firstEntry = rec.activity[0];
  const sub = Array.isArray(firstEntry?.activity) ? firstEntry.activity[0] : null;
  if (!sub || !sub.type) return null;
  const type = String(sub.type).toUpperCase();
  const confidence = Number(sub.confidence ?? 0);
  if (type === 'STILL' || type === 'TILTING' || type === 'UNKNOWN' || type === 'UNKNOWN_ACTIVITY_TYPE') {
    return null;
  }
  return { type, confidence: Number.isFinite(confidence) ? confidence : 50 };
}

function parseRecordsExport(data, warnings) {
  const rawLocations = Array.isArray(data) ? data : data.locations || [];
  const parsedPts = [];

  for (const rec of rawLocations) {
    if (!rec || typeof rec !== 'object') continue;
    const coord = parseE7Location(rec);
    if (!coord) continue;
    const ms = parseTimestampMs(rec.timestamp, rec.timestampMs);
    if (!Number.isFinite(ms)) continue;

    const act = extractRecordActivity(rec);
    const velMs = Number(rec.velocity);
    const speedFromVel = Number.isFinite(velMs) && velMs >= 0 ? velMs * 3.6 : null;

    parsedPts.push({
      lat: coord.lat,
      lng: coord.lng,
      ms,
      timestamp: toIsoStringOrNull(ms),
      speedFromVel,
      actType: act ? act.type : null,
      actConf: act ? act.confidence : 0,
    });
  }

  const totalPoints = parsedPts.length;
  if (totalPoints < 2) {
    if (totalPoints === 1) warnings.push('Records export contains only 1 valid GPS point.');
    return { legs: [], totalPoints };
  }

  parsedPts.sort((a, b) => a.ms - b.ms);

  // Filter noisy duplicate GPS points (< 15m) while preserving >20-min gap departure anchors
  const filtered = [{ ...parsedPts[0], _isStationaryAnchor: false }];
  let droppedDuplicates = 0;
  for (let i = 1; i < parsedPts.length; i++) {
    const prev = filtered[filtered.length - 1];
    const curr = parsedPts[i];
    const dist = haversineMeters(prev, curr);
    if (dist >= RECORDS_MIN_DIST_M) {
      filtered.push({ ...curr, _isStationaryAnchor: false });
    } else if (prev._isStationaryAnchor) {
      // Advance the post-gap departure anchor to the latest timestamp at this spot
      filtered[filtered.length - 1] = { ...curr, _isStationaryAnchor: true };
      droppedDuplicates += 1;
    } else if (curr.ms - prev.ms > RECORDS_TIME_GAP_MS) {
      // Keep the first point after a >20-min stationary gap so the next leg keeps its origin
      filtered.push({ ...curr, _isStationaryAnchor: true });
    } else {
      droppedDuplicates += 1;
    }
  }

  if (droppedDuplicates > 0) {
    warnings.push(`Filtered ${droppedDuplicates} noisy/stationary GPS points (< ${RECORDS_MIN_DIST_M}m).`);
  }

  if (filtered.length < 2) {
    warnings.push('No movement >= 15m found across GPS records.');
    return { legs: [], totalPoints };
  }

  // Segment filtered GPS trace into legs
  const segments = [];
  let current = [filtered[0]];
  let prevRegime = null;
  let prevVehicleBucket = null;

  const getActivityBucket = (pt, speedKmh) => {
    if (!pt.actType || pt.actConf < 40) return null;
    if (pt.actType === 'IN_VEHICLE') return null; // let speed regime decide
    return classifyGoogleActivity(pt.actType, speedKmh, 1000).vehicle;
  };

  for (let i = 1; i < filtered.length; i++) {
    const prev = filtered[i - 1];
    const curr = filtered[i];
    const dtMs = curr.ms - prev.ms;
    const stepDistM = haversineMeters(prev, curr);
    const impliedGapSpeedKmh = dtMs > 0 ? (stepDistM / 1000) / (dtMs / 3600000) : 0;
    const stepSpeedKmh =
      curr.speedFromVel !== null ? curr.speedFromVel : impliedGapSpeedKmh;

    const currRegime = getSpeedRegime(stepSpeedKmh);
    const currBucket = getActivityBucket(curr, stepSpeedKmh);

    // Split on >20-min gap unless the point-to-point kinematics show continuous transit across a sparse GPS gap (e.g. flight)
    const isContinuousTransitGap =
      impliedGapSpeedKmh >= 20 && (stepDistM >= 5000 || impliedGapSpeedKmh >= 120);
    const timeSplit = dtMs > RECORDS_TIME_GAP_MS && !isContinuousTransitGap;
    const activitySplit =
      prevVehicleBucket &&
      currBucket &&
      prevVehicleBucket !== currBucket &&
      current.length >= 2;
    const speedSplit =
      !currBucket &&
      !prevVehicleBucket &&
      prevRegime &&
      isMajorRegimeShift(prevRegime, currRegime) &&
      current.length >= 2;

    if (timeSplit || activitySplit || speedSplit) {
      segments.push(current);
      current = timeSplit ? [curr] : [prev, curr];
      prevRegime = currRegime;
      prevVehicleBucket = currBucket;
    } else {
      current.push(curr);
      prevRegime = currRegime;
      if (currBucket) prevVehicleBucket = currBucket;
    }
  }
  if (current.length > 0) {
    segments.push(current);
  }

  const legs = [];
  let droppedSingletons = 0;

  for (const segPts of segments) {
    if (segPts.length < 2) {
      droppedSingletons += 1;
      continue;
    }

    const waypoints = segPts.map((p) => ({
      lat: p.lat,
      lng: p.lng,
      timestamp: p.timestamp,
      label: '',
    }));

    const dist = computePathDistanceMeters(waypoints);
    const startMs = segPts[0].ms;
    const endMs = segPts[segPts.length - 1].ms;
    const durMs = Math.max(0, endMs - startMs);
    const avgSpeedKmh = durMs > 0 ? (dist / 1000) / (durMs / 3600000) : 0;

    let maxSpeedKmh = avgSpeedKmh;
    const actCounts = new Map();
    for (let j = 0; j < segPts.length; j++) {
      const p = segPts[j];
      if (p.speedFromVel !== null && Number.isFinite(p.speedFromVel)) {
        maxSpeedKmh = Math.max(maxSpeedKmh, p.speedFromVel);
      }
      if (j > 0) {
        const dt = p.ms - segPts[j - 1].ms;
        if (dt > 5000) {
          const sp = (haversineMeters(segPts[j - 1], p) / 1000) / (dt / 3600000);
          if (Number.isFinite(sp) && sp < 1200) {
            maxSpeedKmh = Math.max(maxSpeedKmh, sp);
          }
        }
      }
      if (p.actType) {
        actCounts.set(p.actType, (actCounts.get(p.actType) || 0) + 1);
      }
    }

    let dominantAct = null;
    let maxCount = 0;
    for (const [actType, count] of actCounts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        dominantAct = actType;
      }
    }

    const cls = dominantAct
      ? classifyGoogleActivity(dominantAct, avgSpeedKmh, dist)
      : inferVehicleFromKinematics(avgSpeedKmh, maxSpeedKmh, dist);

    const leg = buildLeg({
      id: makeId('rec', legs.length),
      fromName: formatCoordLabel(waypoints[0]),
      toName: formatCoordLabel(waypoints[waypoints.length - 1]),
      vehicle: cls.vehicle,
      autoDetectedVehicle: cls.vehicle,
      confidence: cls.confidence,
      googleActivityType: dominantAct || 'RAW_GPS_RECORDS',
      startMs,
      endMs,
      waypoints,
      notes: cls.reason,
    });

    if (leg) legs.push(leg);
  }

  if (droppedSingletons > 0) {
    warnings.push(`Dropped ${droppedSingletons} isolated single-point GPS segment(s).`);
  }

  return { legs, totalPoints };
}

/* -------------------------------------------------------------------------- */
/* Format D: Flighty-PWA, GeoJSON, GPX                                        */
/* -------------------------------------------------------------------------- */

function normalizeSavedLeg(rawLeg, idx, warnings) {
  if (!rawLeg || typeof rawLeg !== 'object') return null;
  const rawWps = Array.isArray(rawLeg.waypoints) ? rawLeg.waypoints : [];
  const validWps = [];
  for (const w of rawWps) {
    const coord = parseLatLngValue(w);
    if (coord) {
      validWps.push({
        lat: coord.lat,
        lng: coord.lng,
        timestamp: w.timestamp || w.time || null,
        label: w.label ? String(w.label) : '',
      });
    }
  }
  if (validWps.length < 2) {
    warnings.push(`Saved leg #${idx + 1} skipped: fewer than 2 valid waypoints.`);
    return null;
  }

  const startMs = parseTimestampMs(rawLeg.startTime);
  const endMs = parseTimestampMs(rawLeg.endTime);
  const dist = computePathDistanceMeters(validWps);
  const durMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
  const speedKmh = durMs > 0 ? (dist / 1000) / (durMs / 3600000) : Number(rawLeg.avgSpeedKmh || 0);

  let autoVehicle = rawLeg.autoDetectedVehicle;
  let conf = Number(rawLeg.confidence);
  if (!VALID_VEHICLE_SET.has(autoVehicle)) {
    const cls = rawLeg.googleActivityType
      ? classifyGoogleActivity(rawLeg.googleActivityType, speedKmh, dist)
      : inferVehicleFromKinematics(speedKmh, speedKmh, dist);
    autoVehicle = cls.vehicle;
    if (!Number.isFinite(conf)) conf = cls.confidence;
  }

  const vehicle = VALID_VEHICLE_SET.has(rawLeg.vehicle) ? rawLeg.vehicle : autoVehicle;

  return buildLeg({
    id: rawLeg.id || makeId('leg', idx),
    title: rawLeg.title,
    fromName: rawLeg.fromName,
    toName: rawLeg.toName,
    vehicle,
    autoDetectedVehicle: autoVehicle,
    confidence: Number.isFinite(conf) ? conf : 0.9,
    googleActivityType: rawLeg.googleActivityType || null,
    startMs,
    endMs,
    waypoints: validWps,
    notes: rawLeg.notes || '',
  });
}

function parseFlightyPwaExport(data, warnings) {
  let rawTrips = [];
  if (Array.isArray(data)) {
    rawTrips = data;
  } else if (Array.isArray(data.trips)) {
    rawTrips = data.trips;
  } else if (Array.isArray(data.legs)) {
    rawTrips = [{ id: data.id, name: data.name || data.title, legs: data.legs }];
  }

  const trips = [];
  let totalPoints = 0;
  let totalLegs = 0;

  for (let tIdx = 0; tIdx < rawTrips.length; tIdx++) {
    const rt = rawTrips[tIdx];
    if (!rt || !Array.isArray(rt.legs)) continue;
    const legs = [];
    for (let lIdx = 0; lIdx < rt.legs.length; lIdx++) {
      const rawWpCount = Array.isArray(rt.legs[lIdx]?.waypoints) ? rt.legs[lIdx].waypoints.length : 0;
      totalPoints += rawWpCount;
      const leg = normalizeSavedLeg(rt.legs[lIdx], lIdx, warnings);
      if (leg) legs.push(leg);
    }
    if (legs.length === 0) continue;
    totalLegs += legs.length;
    trips.push(finalizeTrip(legs, rt.name || rt.title, rt.id || makeId('trip', tIdx), 'flighty-pwa'));
  }

  return { trips, totalPoints, totalLegs };
}

function parseGeoJsonExport(data, warnings) {
  const features =
    data.type === 'FeatureCollection'
      ? data.features || []
      : data.type === 'Feature'
        ? [data]
        : [{ type: 'Feature', properties: {}, geometry: data }];

  const legs = [];
  let totalPoints = 0;

  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const feat = features[fIdx];
    const geom = feat?.geometry;
    if (!geom) continue;
    const props = feat.properties || {};

    const lineStrings =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
          ? geom.coordinates || []
          : [];

    const coordTimes = Array.isArray(props.coordTimes)
      ? props.coordTimes
      : Array.isArray(props.times)
        ? props.times
        : [];

    for (const coords of lineStrings) {
      if (!Array.isArray(coords)) continue;
      const waypoints = [];
      for (let i = 0; i < coords.length; i++) {
        const c = coords[i];
        if (!Array.isArray(c) || c.length < 2) continue;
        const lng = Number(c[0]);
        const lat = Number(c[1]);
        if (!isValidCoord(lat, lng)) continue;
        const ms = parseTimestampMs(coordTimes[i]);
        waypoints.push({ lat, lng, timestamp: toIsoStringOrNull(ms), label: '' });
      }
      totalPoints += waypoints.length;
      if (waypoints.length < 2) {
        warnings.push(`GeoJSON feature #${fIdx + 1} skipped: fewer than 2 valid coordinates.`);
        continue;
      }

      const startMs = parseTimestampMs(props.startTime) ?? parseTimestampMs(waypoints[0].timestamp);
      const endMs =
        parseTimestampMs(props.endTime) ??
        parseTimestampMs(waypoints[waypoints.length - 1].timestamp);

      const dist = computePathDistanceMeters(waypoints);
      const durMs =
        Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
      const speedKmh = durMs > 0 ? (dist / 1000) / (durMs / 3600000) : 0;

      const explicitVehicle = VALID_VEHICLE_SET.has(props.vehicle) ? props.vehicle : null;
      const cls = props.activityType
        ? classifyGoogleActivity(props.activityType, speedKmh, dist)
        : inferVehicleFromKinematics(speedKmh, speedKmh, dist);

      const leg = buildLeg({
        id: makeId('geo', legs.length),
        title: props.title || props.name || '',
        fromName: props.fromName || '',
        toName: props.toName || '',
        vehicle: explicitVehicle || cls.vehicle,
        autoDetectedVehicle: cls.vehicle,
        confidence: explicitVehicle ? 1 : cls.confidence,
        googleActivityType: props.activityType || 'GEOJSON',
        startMs,
        endMs,
        waypoints,
        notes: props.notes || cls.reason,
      });

      if (leg) legs.push(leg);
    }
  }

  return { legs, totalPoints };
}

function extractXmlTagText(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
}

function parseGpxPoints(block, pointTag) {
  const pts = [];
  const regex = new RegExp(`<${pointTag}\\b([^>]*)(?:>([\\s\\S]*?)<\\/${pointTag}>|\\/>)`, 'gi');
  let m;
  while ((m = regex.exec(block)) !== null) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const latMatch = attrs.match(/\blat\s*=\s*["']([^"']+)["']/i);
    const lonMatch = attrs.match(/\blon\s*=\s*["']([^"']+)["']/i);
    if (!latMatch || !lonMatch) continue;
    const lat = parseFloat(latMatch[1]);
    const lng = parseFloat(lonMatch[1]);
    if (!isValidCoord(lat, lng)) continue;
    const timeStr = extractXmlTagText(inner, 'time');
    const nameStr = extractXmlTagText(inner, 'name');
    const ms = parseTimestampMs(timeStr);
    pts.push({
      lat,
      lng,
      ms,
      timestamp: toIsoStringOrNull(ms),
      label: nameStr,
    });
  }
  return pts;
}

function parseGpxExport(xmlText, warnings) {
  const legs = [];
  let totalPoints = 0;

  const trackRegex = /<trk\b[^>]*>([\s\S]*?)<\/trk>/gi;
  let trkMatch;
  while ((trkMatch = trackRegex.exec(xmlText)) !== null) {
    const trkBody = trkMatch[1];
    const trkName = extractXmlTagText(trkBody, 'name');
    const segRegex = /<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/gi;
    let segMatch;
    let segFound = false;

    while ((segMatch = segRegex.exec(trkBody)) !== null) {
      segFound = true;
      const pts = parseGpxPoints(segMatch[1], 'trkpt');
      totalPoints += pts.length;
      if (pts.length < 2) {
        warnings.push(`GPX track "${trkName || 'Track'}" segment skipped: < 2 points.`);
        continue;
      }
      const leg = gpxPointsToLeg(pts, trkName, legs.length);
      if (leg) legs.push(leg);
    }

    if (!segFound) {
      const pts = parseGpxPoints(trkBody, 'trkpt');
      totalPoints += pts.length;
      if (pts.length >= 2) {
        const leg = gpxPointsToLeg(pts, trkName, legs.length);
        if (leg) legs.push(leg);
      }
    }
  }

  const rteRegex = /<rte\b[^>]*>([\s\S]*?)<\/rte>/gi;
  let rteMatch;
  while ((rteMatch = rteRegex.exec(xmlText)) !== null) {
    const rteBody = rteMatch[1];
    const rteName = extractXmlTagText(rteBody, 'name');
    const pts = parseGpxPoints(rteBody, 'rtept');
    totalPoints += pts.length;
    if (pts.length < 2) {
      warnings.push(`GPX route "${rteName || 'Route'}" skipped: < 2 points.`);
      continue;
    }
    const leg = gpxPointsToLeg(pts, rteName, legs.length);
    if (leg) legs.push(leg);
  }

  return { legs, totalPoints };
}

function gpxPointsToLeg(pts, name, idx) {
  const waypoints = pts.map((p) => ({
    lat: p.lat,
    lng: p.lng,
    timestamp: p.timestamp,
    label: p.label,
  }));
  const startMs = pts[0].ms;
  const endMs = pts[pts.length - 1].ms;
  const dist = computePathDistanceMeters(waypoints);
  const durMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;
  const speedKmh = durMs > 0 ? (dist / 1000) / (durMs / 3600000) : 0;
  const cls = inferVehicleFromKinematics(speedKmh, speedKmh, dist);

  return buildLeg({
    id: makeId('gpx', idx),
    title: name || '',
    fromName: pts[0].label || formatCoordLabel(pts[0]),
    toName: pts[pts.length - 1].label || formatCoordLabel(pts[pts.length - 1]),
    vehicle: cls.vehicle,
    autoDetectedVehicle: cls.vehicle,
    confidence: cls.confidence,
    googleActivityType: 'GPX',
    startMs,
    endMs,
    waypoints,
    notes: cls.reason,
  });
}

/* -------------------------------------------------------------------------- */
/* Trip Grouping & Finalization                                               */
/* -------------------------------------------------------------------------- */

function cleanFileBaseName(fileName) {
  if (!fileName || typeof fileName !== 'string') return '';
  return fileName
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function finalizeTrip(legs, explicitName, id, sourceFormat) {
  const sorted = [...legs].sort((a, b) => {
    const ma = parseTimestampMs(a.startTime) ?? 0;
    const mb = parseTimestampMs(b.startTime) ?? 0;
    return ma - mb;
  });

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const startMs = parseTimestampMs(first.startTime);
  const endMs = parseTimestampMs(last.endTime);
  const totalDistanceMeters = sorted.reduce((acc, l) => acc + (l.distanceMeters || 0), 0);
  const totalDurationMs = sorted.reduce((acc, l) => acc + (l.durationMs || 0), 0);

  const defaultName = `${first.fromName} → ${last.toName}`;
  const name = explicitName && String(explicitName).trim() ? String(explicitName).trim() : defaultName;

  return {
    id,
    name,
    startTime: toIsoStringOrNull(startMs),
    endTime: toIsoStringOrNull(endMs),
    totalDistanceMeters: Number.isFinite(totalDistanceMeters) ? totalDistanceMeters : 0,
    totalDurationMs: Number.isFinite(totalDurationMs) ? totalDurationMs : 0,
    sourceFormat,
    legs: sorted,
  };
}

function groupLegsIntoTrips(legs, format, fileName) {
  if (!legs.length) return [];

  const sorted = [...legs].sort((a, b) => {
    const ma = parseTimestampMs(a.startTime);
    const mb = parseTimestampMs(b.startTime);
    if (ma === null && mb === null) return 0;
    if (ma === null) return 1;
    if (mb === null) return -1;
    return ma - mb;
  });

  const groups = [];
  let currGroup = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const prevEndMs = parseTimestampMs(prev.endTime) ?? parseTimestampMs(prev.startTime);
    const currStartMs = parseTimestampMs(curr.startTime);

    if (
      Number.isFinite(prevEndMs) &&
      Number.isFinite(currStartMs) &&
      currStartMs - prevEndMs > TRIP_SPLIT_GAP_MS
    ) {
      groups.push(currGroup);
      currGroup = [curr];
    } else {
      currGroup.push(curr);
    }
  }
  groups.push(currGroup);

  const fileBase = cleanFileBaseName(fileName);

  return groups.map((groupLegs, idx) => {
    const first = groupLegs[0];
    const last = groupLegs[groupLegs.length - 1];
    let tripName = `${first.fromName} → ${last.toName}`;
    if (groups.length === 1 && fileBase && (!first.fromName || first.fromName.includes(','))) {
      tripName = `${fileBase} (${first.fromName} → ${last.toName})`;
    }
    return finalizeTrip(groupLegs, tripName, makeId('trip', idx), format);
  });
}

/**
 * Parse any supported Google Location export, Flighty-PWA JSON, GeoJSON, or GPX.
 *
 * @param {string | object} rawInput
 * @param {string} [fileName='']
 * @returns {{ trips: Array<object>, stats: { format: string, totalPoints: number, totalLegs: number, warnings: string[] } }}
 */
export function parseLocationExport(rawInput, fileName = '') {
  const warnings = [];
  let parsed = rawInput;
  if (typeof rawInput === 'string' && !rawInput.trimStart().startsWith('<')) {
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      parsed = null;
    }
  }
  const format = detectExportFormat(parsed);

  if (format === 'unknown') {
    warnings.push('Unrecognized or malformed location export format.');
    return {
      trips: [],
      stats: { format: 'unknown', totalPoints: 0, totalLegs: 0, warnings },
    };
  }

  if (format === 'flighty-pwa') {
    const res = parseFlightyPwaExport(parsed, warnings);
    return {
      trips: res.trips,
      stats: {
        format,
        totalPoints: res.totalPoints,
        totalLegs: res.totalLegs,
        warnings,
      },
    };
  }

  let result = { legs: [], totalPoints: 0 };
  if (format === 'semantic') {
    result = parseSemanticExport(parsed, warnings);
  } else if (format === 'timeline') {
    result = parseTimelineExport(parsed, warnings);
  } else if (format === 'records') {
    result = parseRecordsExport(parsed, warnings);
  } else if (format === 'geojson') {
    result = parseGeoJsonExport(parsed, warnings);
  } else if (format === 'gpx') {
    result = parseGpxExport(String(rawInput), warnings);
  }

  const trips = groupLegsIntoTrips(result.legs, format, fileName);
  const totalLegs = trips.reduce((acc, t) => acc + t.legs.length, 0);

  if (totalLegs === 0 && warnings.length === 0) {
    warnings.push('No valid multi-point movement legs were found in this file.');
  }

  return {
    trips,
    stats: {
      format,
      totalPoints: result.totalPoints,
      totalLegs,
      warnings,
    },
  };
}
