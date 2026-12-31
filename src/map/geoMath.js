/**
 * Geodesic and kinematic math utilities for multi-modal route rendering and animation.
 */

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const FLIGHT_BOW = 0.18; // height of a flight arc as a share of its length

const DEFAULT_SPEED_KMH = {
  plane: 820,
  train: 160,
  subway: 45,
  bus: 40,
  car: 65,
  motorcycle: 55,
  ferry: 32,
  bicycle: 18,
  walk: 5,
};

function isValidCoord(p) {
  return (
    p != null &&
    Number.isFinite(Number(p.lat)) &&
    Number.isFinite(Number(p.lng))
  );
}

function toTimestampMs(val) {
  if (val == null) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function latLngToCartesian(latDeg, lngDeg) {
  const lat = latDeg * DEG_TO_RAD;
  const lng = lngDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  return [
    cosLat * Math.cos(lng),
    cosLat * Math.sin(lng),
    Math.sin(lat),
  ];
}

function cartesianToLatLng(x, y, z) {
  const hyp = Math.hypot(x, y);
  const lat = Math.atan2(z, hyp) * RAD_TO_DEG;
  const lng = Math.atan2(y, x) * RAD_TO_DEG;
  return { lat, lng };
}

/**
 * Great-circle Haversine distance in meters between { lat, lng } points.
 */
export function haversineMeters(a, b) {
  if (!isValidCoord(a) || !isValidCoord(b)) return 0;
  const lat1 = Number(a.lat) * DEG_TO_RAD;
  const lng1 = Number(a.lng) * DEG_TO_RAD;
  const lat2 = Number(b.lat) * DEG_TO_RAD;
  const lng2 = Number(b.lng) * DEG_TO_RAD;

  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  if (dLat === 0 && dLng === 0) return 0;

  const sinDLat = Math.sin(dLat * 0.5);
  const sinDLng = Math.sin(dLng * 0.5);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_M * c;
}

/**
 * Forward azimuth bearing from a to b in degrees [0, 360) clockwise from North.
 */
export function bearingDegrees(a, b) {
  if (!isValidCoord(a) || !isValidCoord(b)) return 0;
  const lat1 = Number(a.lat) * DEG_TO_RAD;
  const lng1 = Number(a.lng) * DEG_TO_RAD;
  const lat2 = Number(b.lat) * DEG_TO_RAD;
  const lng2 = Number(b.lng) * DEG_TO_RAD;

  const dLng = lng2 - lng1;
  if (Math.abs(lat2 - lat1) < 1e-12 && Math.abs(dLng) < 1e-12) return 0;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return ((theta % 360) + 360) % 360;
}

/**
 * Great-circle spherical linear interpolation between { lat, lng } a and b at t in [0, 1].
 */
export function interpolateGeodesic(a, b, t) {
  if (!isValidCoord(a) && !isValidCoord(b)) return { lat: 0, lng: 0 };
  if (!isValidCoord(a)) return { lat: Number(b.lat), lng: Number(b.lng) };
  if (!isValidCoord(b)) return { lat: Number(a.lat), lng: Number(a.lng) };

  const clampedT = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const aLat = Number(a.lat);
  const aLng = Number(a.lng);
  const bLat = Number(b.lat);
  const bLng = Number(b.lng);

  if (clampedT <= 0) return { lat: aLat, lng: aLng };
  if (clampedT >= 1) return { lat: bLat, lng: bLng };

  const [x1, y1, z1] = latLngToCartesian(aLat, aLng);
  const [x2, y2, z2] = latLngToCartesian(bLat, bLng);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);

  if (omega < 1e-7) {
    return {
      lat: aLat + (bLat - aLat) * clampedT,
      lng: aLng + (bLng - aLng) * clampedT,
    };
  }

  const sinOmega = Math.sin(omega);
  if (Math.abs(sinOmega) < 1e-7) {
    // Near-antipodal fallback: pick orthogonal axis for deterministic great circle
    let ox = -y1;
    let oy = x1;
    let oz = 0;
    const norm = Math.hypot(ox, oy, oz);
    if (norm < 1e-6) {
      ox = 0;
      oy = -z1;
      oz = y1;
    }
    const len = Math.hypot(ox, oy, oz) || 1;
    ox /= len;
    oy /= len;
    oz /= len;
    const angle = Math.PI * clampedT;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    return cartesianToLatLng(
      x1 * cosA + ox * sinA,
      y1 * cosA + oy * sinA,
      z1 * cosA + oz * sinA
    );
  }

  const scaleA = Math.sin((1 - clampedT) * omega) / sinOmega;
  const scaleB = Math.sin(clampedT * omega) / sinOmega;

  return cartesianToLatLng(
    scaleA * x1 + scaleB * x2,
    scaleA * y1 + scaleB * y2,
    scaleA * z1 + scaleB * z2
  );
}

/**
 * Point at t in [0, 1] on a flight arc that always bows towards the top of the map. A great circle
 * looks straight near the equator, so this curve is for show and says nothing about distance.
 */
function interpolateFlightArc(a, b, t) {
  const mercatorY = (lat) => Math.asinh(Math.tan(lat * DEG_TO_RAD));
  const y0 = mercatorY(a.lat);
  const dy = mercatorY(b.lat) - y0;
  let dLng = b.lng - a.lng;
  dLng -= 360 * Math.round(dLng / 360); // the short way across the antimeridian
  const dx = dLng * DEG_TO_RAD;
  const bow = FLIGHT_BOW * 4 * t * (1 - t) * (dx < 0 ? -1 : 1);
  const lng = a.lng + (dx * t - dy * bow) * RAD_TO_DEG;
  return {
    lat: Math.atan(Math.sinh(y0 + dy * t + dx * bow)) * RAD_TO_DEG,
    lng: lng - 360 * Math.round(lng / 360),
  };
}

/**
 * Computes total distance, cumulative distance array, and rendered path for a leg.
 * Flights ('plane') are drawn as bowed arcs, but their distances stay those of the great circle.
 * Long ferry segments are densified along great circles.
 */
export function computeLegMetrics(waypoints = [], vehicle = 'car') {
  const valid = (Array.isArray(waypoints) ? waypoints : [])
    .filter(isValidCoord)
    .map((pt) => ({
      lat: Number(pt.lat),
      lng: Number(pt.lng),
      timestamp: pt.timestamp ?? null,
      label: pt.label ?? null,
    }));

  if (valid.length === 0) {
    return {
      distanceMeters: 0,
      cumulativeDistances: [],
      renderedPath: [],
    };
  }

  if (valid.length === 1) {
    return {
      distanceMeters: 0,
      cumulativeDistances: [0],
      renderedPath: [valid[0]],
    };
  }

  const renderedPath = [];
  const cumulativeDistances = [0];
  let total = 0;
  const isFlight = vehicle === 'plane';
  const isGeodesicCandidate = isFlight || vehicle === 'ferry';

  for (let i = 0; i < valid.length - 1; i++) {
    const p0 = valid[i];
    const p1 = valid[i + 1];
    const segDist = haversineMeters(p0, p1);
    const t0 = toTimestampMs(p0.timestamp);
    const t1 = toTimestampMs(p1.timestamp);

    if (i === 0) {
      renderedPath.push(p0);
    }

    const shouldDensify =
      (isFlight && segDist > 5000) ||
      (isGeodesicCandidate && segDist > 80000) ||
      segDist > 250000;

    if (shouldDensify) {
      const steps = Math.min(
        120,
        Math.max(isFlight ? 28 : 16, Math.ceil(segDist / 35000))
      );
      for (let s = 1; s < steps; s++) {
        const frac = s / steps;
        const pt = (isFlight ? interpolateFlightArc : interpolateGeodesic)(p0, p1, frac);
        cumulativeDistances.push(total + segDist * frac);
        renderedPath.push({
          lat: pt.lat,
          lng: pt.lng,
          timestamp:
            t0 != null && t1 != null ? Math.round(t0 + (t1 - t0) * frac) : null,
        });
      }
    }

    renderedPath.push(p1);
    total += segDist;
    cumulativeDistances.push(total);
  }

  return {
    distanceMeters: total,
    cumulativeDistances,
    renderedPath,
  };
}

function findSegmentHeading(path, index) {
  if (!path || path.length < 2) return 0;
  const maxIdx = path.length - 2;
  const startIdx = Math.max(0, Math.min(maxIdx, index));

  if (haversineMeters(path[startIdx], path[startIdx + 1]) > 0.5) {
    return bearingDegrees(path[startIdx], path[startIdx + 1]);
  }
  for (let offset = 1; offset < path.length; offset++) {
    if (
      startIdx + offset <= maxIdx &&
      haversineMeters(path[startIdx + offset], path[startIdx + offset + 1]) > 0.5
    ) {
      return bearingDegrees(path[startIdx + offset], path[startIdx + offset + 1]);
    }
    if (
      startIdx - offset >= 0 &&
      haversineMeters(path[startIdx - offset], path[startIdx - offset + 1]) > 0.5
    ) {
      return bearingDegrees(path[startIdx - offset], path[startIdx - offset + 1]);
    }
  }
  return 0;
}

/**
 * Samples a leg at normalized progress [0..1] returning position, heading,
 * covered trail polyline, active segment index, and estimated instantaneous speed.
 */
export function sampleLegAtProgress(leg, progress01 = 0) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0));
  const vehicle = leg?.vehicle || 'car';

  const metrics =
    leg?.renderedPath && leg?.cumulativeDistances
      ? {
          renderedPath: leg.renderedPath,
          cumulativeDistances: leg.cumulativeDistances,
          distanceMeters:
            leg.distanceMeters ??
            leg.cumulativeDistances[leg.cumulativeDistances.length - 1] ??
            0,
        }
      : leg?.metrics?.renderedPath && leg?.metrics?.cumulativeDistances
      ? leg.metrics
      : computeLegMetrics(leg?.waypoints || [], vehicle);

  const { renderedPath, cumulativeDistances, distanceMeters } = metrics;

  if (!renderedPath || renderedPath.length === 0) {
    return {
      lat: 0,
      lng: 0,
      headingDeg: 0,
      segmentIndex: 0,
      coveredPath: [],
      speedKmh: 0,
    };
  }

  if (renderedPath.length === 1 || distanceMeters <= 0) {
    const p = renderedPath[0];
    return {
      lat: p.lat,
      lng: p.lng,
      headingDeg: findSegmentHeading(renderedPath, 0),
      segmentIndex: 0,
      coveredPath: [{ lat: p.lat, lng: p.lng }],
      speedKmh:
        Number.isFinite(leg?.avgSpeedKmh) && leg.avgSpeedKmh > 0
          ? leg.avgSpeedKmh
          : DEFAULT_SPEED_KMH[vehicle] || 0,
    };
  }

  const targetDist = clamped * distanceMeters;

  // Binary search for segment containing targetDist
  let lo = 0;
  let hi = cumulativeDistances.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumulativeDistances[mid] <= targetDist) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const segIdx = lo;
  const d0 = cumulativeDistances[segIdx];
  const d1 = cumulativeDistances[segIdx + 1];
  const segLen = d1 - d0;
  const localT = segLen > 1e-6 ? Math.max(0, Math.min(1, (targetDist - d0) / segLen)) : 0;

  const p0 = renderedPath[segIdx];
  const p1 = renderedPath[segIdx + 1];
  const pos =
    vehicle === 'plane'
      ? interpolateGeodesic(p0, p1, localT)
      : {
          lat: p0.lat + (p1.lat - p0.lat) * localT,
          lng: p0.lng + (p1.lng - p0.lng) * localT,
        };

  const headingDeg = findSegmentHeading(renderedPath, segIdx);

  const coveredPath = renderedPath.slice(0, segIdx + 1).map((pt) => ({
    lat: pt.lat,
    lng: pt.lng,
  }));
  coveredPath.push({ lat: pos.lat, lng: pos.lng });

  // Estimate speed km/h
  let speedKmh = null;
  const t0 = toTimestampMs(p0.timestamp);
  const t1 = toTimestampMs(p1.timestamp);
  if (t0 != null && t1 != null && t1 > t0 && segLen > 0) {
    const segKmh = (segLen / 1000) / ((t1 - t0) / 3600000);
    if (Number.isFinite(segKmh) && segKmh > 0 && segKmh < 1400) {
      speedKmh = segKmh;
    }
  }
  if (speedKmh == null && Number.isFinite(leg?.avgSpeedKmh) && leg.avgSpeedKmh > 0) {
    speedKmh = leg.avgSpeedKmh;
  }
  if (speedKmh == null) {
    const durMs =
      Number.isFinite(leg?.durationMs) && leg.durationMs > 0
        ? leg.durationMs
        : (() => {
            const st = toTimestampMs(leg?.startTime);
            const et = toTimestampMs(leg?.endTime);
            return st != null && et != null && et > st ? et - st : null;
          })();
    if (durMs != null && durMs > 0) {
      speedKmh = (distanceMeters / 1000) / (durMs / 3600000);
    }
  }
  if (!Number.isFinite(speedKmh) || speedKmh <= 0) {
    speedKmh = DEFAULT_SPEED_KMH[vehicle] || 50;
  }

  return {
    lat: pos.lat,
    lng: pos.lng,
    headingDeg,
    segmentIndex: segIdx,
    coveredPath,
    speedKmh: Math.round(speedKmh * 10) / 10,
  };
}
