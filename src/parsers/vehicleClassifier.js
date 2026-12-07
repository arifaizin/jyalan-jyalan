/**
 * Vehicle taxonomy, visual styling metadata (Flighty-inspired dark cockpit theme),
 * Google Location activity mapping, and kinematic vehicle inference.
 *
 * Shared VehicleType enum:
 * 'plane' | 'train' | 'subway' | 'bus' | 'car' | 'motorcycle' | 'ferry' | 'bicycle' | 'walk'
 */

export const VEHICLE_TYPES = Object.freeze([
  'plane',
  'train',
  'subway',
  'bus',
  'car',
  'motorcycle',
  'ferry',
  'bicycle',
  'walk',
]);

/** @type {Record<string, { id: string, label: string, color: string, glowColor: string, speedRangeKmh: [number, number], arcMode: 'geodesic' | 'path', lineDash: number[] }>} */
export const VEHICLE_META = Object.freeze({
  plane: {
    id: 'plane',
    label: 'Flight',
    color: '#38BDF8',
    glowColor: 'rgba(56, 189, 248, 0.48)',
    speedRangeKmh: [250, 1100],
    arcMode: 'geodesic',
    lineDash: [],
  },
  train: {
    id: 'train',
    label: 'Train',
    color: '#A855F7',
    glowColor: 'rgba(168, 85, 247, 0.44)',
    speedRangeKmh: [45, 350],
    arcMode: 'path',
    lineDash: [10, 5],
  },
  subway: {
    id: 'subway',
    label: 'Subway',
    color: '#EC4899',
    glowColor: 'rgba(236, 72, 153, 0.42)',
    speedRangeKmh: [18, 90],
    arcMode: 'path',
    lineDash: [6, 4],
  },
  bus: {
    id: 'bus',
    label: 'Bus',
    color: '#F59E0B',
    glowColor: 'rgba(245, 158, 11, 0.42)',
    speedRangeKmh: [12, 100],
    arcMode: 'path',
    lineDash: [8, 4],
  },
  car: {
    id: 'car',
    label: 'Car',
    color: '#22C55E',
    glowColor: 'rgba(34, 197, 94, 0.42)',
    speedRangeKmh: [15, 160],
    arcMode: 'path',
    lineDash: [],
  },
  motorcycle: {
    id: 'motorcycle',
    label: 'Motorcycle',
    color: '#F97316',
    glowColor: 'rgba(249, 115, 22, 0.42)',
    speedRangeKmh: [15, 150],
    arcMode: 'path',
    lineDash: [4, 3],
  },
  ferry: {
    id: 'ferry',
    label: 'Ferry',
    color: '#14B8A6',
    glowColor: 'rgba(20, 184, 166, 0.42)',
    speedRangeKmh: [10, 75],
    arcMode: 'path',
    lineDash: [12, 6],
  },
  bicycle: {
    id: 'bicycle',
    label: 'Bicycle',
    color: '#84CC16',
    glowColor: 'rgba(132, 204, 22, 0.38)',
    speedRangeKmh: [8, 42],
    arcMode: 'path',
    lineDash: [3, 4],
  },
  walk: {
    id: 'walk',
    label: 'Walk',
    color: '#94A3B8',
    glowColor: 'rgba(148, 163, 184, 0.34)',
    speedRangeKmh: [1, 12],
    arcMode: 'path',
    lineDash: [2, 4],
  },
});

const DIRECT_ACTIVITY_MAP = {
  FLYING: { vehicle: 'plane', confidence: 0.98, reason: 'Google activity: FLYING' },
  IN_PLANE: { vehicle: 'plane', confidence: 0.98, reason: 'Google activity: IN_PLANE' },
  AIRPLANE: { vehicle: 'plane', confidence: 0.97, reason: 'Google activity: AIRPLANE' },
  IN_AIRPLANE: { vehicle: 'plane', confidence: 0.97, reason: 'Google activity: IN_AIRPLANE' },

  IN_TRAIN: { vehicle: 'train', confidence: 0.94, reason: 'Google activity: IN_TRAIN' },
  TRAIN: { vehicle: 'train', confidence: 0.93, reason: 'Google activity: TRAIN' },
  IN_RAIL_VEHICLE: { vehicle: 'train', confidence: 0.93, reason: 'Google activity: IN_RAIL_VEHICLE' },
  HIGH_SPEED_TRAIN: { vehicle: 'train', confidence: 0.96, reason: 'Google activity: HIGH_SPEED_TRAIN' },
  COMMUTER_TRAIN: { vehicle: 'train', confidence: 0.93, reason: 'Google activity: COMMUTER_TRAIN' },
  LONG_DISTANCE_TRAIN: { vehicle: 'train', confidence: 0.95, reason: 'Google activity: LONG_DISTANCE_TRAIN' },

  IN_SUBWAY: { vehicle: 'subway', confidence: 0.94, reason: 'Google activity: IN_SUBWAY' },
  SUBWAY: { vehicle: 'subway', confidence: 0.93, reason: 'Google activity: SUBWAY' },
  METRO: { vehicle: 'subway', confidence: 0.93, reason: 'Google activity: METRO' },
  IN_TRAM: { vehicle: 'subway', confidence: 0.89, reason: 'Google activity: IN_TRAM (light rail/metro)' },
  TRAM: { vehicle: 'subway', confidence: 0.88, reason: 'Google activity: TRAM (light rail/metro)' },
  LIGHT_RAIL: { vehicle: 'subway', confidence: 0.90, reason: 'Google activity: LIGHT_RAIL' },
  MONORAIL: { vehicle: 'subway', confidence: 0.88, reason: 'Google activity: MONORAIL' },

  IN_BUS: { vehicle: 'bus', confidence: 0.93, reason: 'Google activity: IN_BUS' },
  BUS: { vehicle: 'bus', confidence: 0.92, reason: 'Google activity: BUS' },
  COACH: { vehicle: 'bus', confidence: 0.91, reason: 'Google activity: COACH' },
  SHUTTLE_BUS: { vehicle: 'bus', confidence: 0.90, reason: 'Google activity: SHUTTLE_BUS' },

  IN_FERRY: { vehicle: 'ferry', confidence: 0.95, reason: 'Google activity: IN_FERRY' },
  FERRY: { vehicle: 'ferry', confidence: 0.94, reason: 'Google activity: FERRY' },
  BOAT: { vehicle: 'ferry', confidence: 0.90, reason: 'Google activity: BOAT' },
  SAILING: { vehicle: 'ferry', confidence: 0.88, reason: 'Google activity: SAILING' },
  KAYAKING: { vehicle: 'ferry', confidence: 0.82, reason: 'Google activity: KAYAKING' },

  MOTORCYCLING: { vehicle: 'motorcycle', confidence: 0.93, reason: 'Google activity: MOTORCYCLING' },
  MOTORCYCLE: { vehicle: 'motorcycle', confidence: 0.92, reason: 'Google activity: MOTORCYCLE' },
  SCOOTER: { vehicle: 'motorcycle', confidence: 0.86, reason: 'Google activity: SCOOTER' },
  MOPED: { vehicle: 'motorcycle', confidence: 0.86, reason: 'Google activity: MOPED' },

  IN_PASSENGER_VEHICLE: { vehicle: 'car', confidence: 0.90, reason: 'Google activity: IN_PASSENGER_VEHICLE' },
  IN_CAR: { vehicle: 'car', confidence: 0.94, reason: 'Google activity: IN_CAR' },
  CAR: { vehicle: 'car', confidence: 0.93, reason: 'Google activity: CAR' },
  IN_TAXI: { vehicle: 'car', confidence: 0.92, reason: 'Google activity: IN_TAXI' },
  TAXI: { vehicle: 'car', confidence: 0.91, reason: 'Google activity: TAXI' },
  DRIVING: { vehicle: 'car', confidence: 0.93, reason: 'Google activity: DRIVING' },
  IN_RIDESHARE: { vehicle: 'car', confidence: 0.91, reason: 'Google activity: IN_RIDESHARE' },
  IN_FOUR_WHEELER_VEHICLE: { vehicle: 'car', confidence: 0.88, reason: 'Google activity: IN_FOUR_WHEELER_VEHICLE' },

  ON_BICYCLE: { vehicle: 'bicycle', confidence: 0.94, reason: 'Google activity: ON_BICYCLE' },
  BICYCLE: { vehicle: 'bicycle', confidence: 0.93, reason: 'Google activity: BICYCLE' },
  CYCLING: { vehicle: 'bicycle', confidence: 0.94, reason: 'Google activity: CYCLING' },
  BIKING: { vehicle: 'bicycle', confidence: 0.92, reason: 'Google activity: BIKING' },

  WALKING: { vehicle: 'walk', confidence: 0.95, reason: 'Google activity: WALKING' },
  WALK: { vehicle: 'walk', confidence: 0.94, reason: 'Google activity: WALK' },
  RUNNING: { vehicle: 'walk', confidence: 0.93, reason: 'Google activity: RUNNING' },
  RUN: { vehicle: 'walk', confidence: 0.92, reason: 'Google activity: RUN' },
  ON_FOOT: { vehicle: 'walk', confidence: 0.91, reason: 'Google activity: ON_FOOT' },
  HIKING: { vehicle: 'walk', confidence: 0.92, reason: 'Google activity: HIKING' },
  JOGGING: { vehicle: 'walk', confidence: 0.91, reason: 'Google activity: JOGGING' },
  SKIING: { vehicle: 'walk', confidence: 0.72, reason: 'Google activity: SKIING (mapped to on-foot)' },
  SNOWBOARDING: { vehicle: 'walk', confidence: 0.70, reason: 'Google activity: SNOWBOARDING (mapped to on-foot)' },
};

const GENERIC_OR_UNKNOWN = new Set([
  '',
  'IN_VEHICLE',
  'VEHICLE',
  'STILL',
  'TILTING',
  'EXITING_VEHICLE',
  'UNKNOWN',
  'UNKNOWN_ACTIVITY_TYPE',
  'TYPE_UNKNOWN',
  'IN_TWO_WHEELER_VEHICLE',
]);

function normalizeActivityKey(activityType) {
  if (typeof activityType !== 'string') return '';
  let key = activityType.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (key.startsWith('TYPE_') && key !== 'TYPE_UNKNOWN') {
    key = key.slice(5);
  }
  return key;
}

function toFiniteNonNegative(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Infer a VehicleType strictly from movement kinematics.
 * @param {number} avgSpeedKmh
 * @param {number} [maxSpeedKmh]
 * @param {number} [distanceMeters]
 * @returns {{ vehicle: string, confidence: number, reason: string }}
 */
export function inferVehicleFromKinematics(avgSpeedKmh, maxSpeedKmh = 0, distanceMeters = 0) {
  const avg = toFiniteNonNegative(avgSpeedKmh, 0);
  const max = toFiniteNonNegative(maxSpeedKmh, avg);
  const dist = toFiniteNonNegative(distanceMeters, 0);
  const peak = Math.max(avg, max);

  if (avg === 0 && peak === 0) {
    if (dist >= 150000) {
      return {
        vehicle: 'plane',
        confidence: 0.4,
        reason: `No speed telemetry; long distance (${(dist / 1000).toFixed(1)} km) suggests flight`,
      };
    }
    if (dist >= 3000) {
      return {
        vehicle: 'car',
        confidence: 0.35,
        reason: `No speed telemetry; distance (${(dist / 1000).toFixed(1)} km) suggests road travel`,
      };
    }
    return {
      vehicle: 'walk',
      confidence: 0.35,
      reason: 'No speed telemetry and short distance; defaulting to walk',
    };
  }

  // Aviation regime: cruising >= 280 km/h, or high peak + long hop, or > 500 km at > 180 km/h
  if (avg >= 280 || (peak >= 380 && dist >= 80000) || (dist >= 500000 && avg >= 180)) {
    const conf = avg >= 400 ? 0.94 : 0.85;
    return {
      vehicle: 'plane',
      confidence: conf,
      reason: `Kinematic aviation match (avg ${avg.toFixed(0)} km/h, ${(dist / 1000).toFixed(1)} km)`,
    };
  }

  // High-speed / intercity rail regime
  if (avg >= 135 || (peak >= 165 && dist >= 25000)) {
    return {
      vehicle: 'train',
      confidence: 0.78,
      reason: `High-speed ground transit (avg ${avg.toFixed(0)} km/h, max ${peak.toFixed(0)} km/h)`,
    };
  }

  // Motor road vehicle regime (car / bus)
  if (avg >= 22 || peak >= 38) {
    const conf = avg >= 30 ? 0.74 : 0.64;
    return {
      vehicle: 'car',
      confidence: conf,
      reason: `Motorized road speed (avg ${avg.toFixed(1)} km/h)`,
    };
  }

  // Cycling / e-scooter regime
  if (avg >= 10) {
    return {
      vehicle: 'bicycle',
      confidence: 0.62,
      reason: `Moderate active speed (avg ${avg.toFixed(1)} km/h)`,
    };
  }

  // Pedestrian regime
  return {
    vehicle: 'walk',
    confidence: 0.74,
    reason: `Low pedestrian speed (avg ${avg.toFixed(1)} km/h)`,
  };
}

/**
 * Map a Google Location / Timeline activity type (with kinematic fallback & sanity checks)
 * into the shared VehicleType enum.
 *
 * @param {string | null | undefined} activityType
 * @param {number} [avgSpeedKmh=0]
 * @param {number} [distanceMeters=0]
 * @returns {{ vehicle: string, confidence: number, reason: string }}
 */
export function classifyGoogleActivity(activityType, avgSpeedKmh = 0, distanceMeters = 0) {
  const key = normalizeActivityKey(activityType);
  const avg = toFiniteNonNegative(avgSpeedKmh, 0);
  const dist = toFiniteNonNegative(distanceMeters, 0);

  if (key === 'IN_TWO_WHEELER_VEHICLE') {
    if (avg >= 26) {
      return {
        vehicle: 'motorcycle',
        confidence: 0.82,
        reason: `Google activity IN_TWO_WHEELER_VEHICLE at ${avg.toFixed(1)} km/h`,
      };
    }
    return {
      vehicle: 'bicycle',
      confidence: 0.72,
      reason: `Google activity IN_TWO_WHEELER_VEHICLE at ${avg.toFixed(1)} km/h`,
    };
  }

  const direct = DIRECT_ACTIVITY_MAP[key];
  if (direct) {
    // Sanity check for generic passenger vehicle mislabeled during flights or bullet trains
    if (key === 'IN_PASSENGER_VEHICLE' && avg >= 320 && dist >= 100000) {
      return {
        vehicle: 'plane',
        confidence: 0.84,
        reason: `IN_PASSENGER_VEHICLE overridden by aviation speed (${avg.toFixed(0)} km/h)`,
      };
    }
    return { ...direct };
  }

  const kinematic = inferVehicleFromKinematics(avg, avg, dist);

  if (key === 'IN_VEHICLE' || key === 'VEHICLE') {
    // Constrain generic IN_VEHICLE away from walk/bicycle when speed is missing or ambiguous
    if (kinematic.vehicle === 'walk' && dist > 1000) {
      return {
        vehicle: 'car',
        confidence: 0.58,
        reason: 'Generic IN_VEHICLE over >1 km; defaulting to car',
      };
    }
    return {
      vehicle: kinematic.vehicle,
      confidence: Math.min(0.85, Math.max(0.55, kinematic.confidence)),
      reason: `Generic ${key} resolved via kinematics: ${kinematic.reason}`,
    };
  }

  if (GENERIC_OR_UNKNOWN.has(key)) {
    const label = key || 'MISSING';
    return {
      vehicle: kinematic.vehicle,
      confidence: Number((kinematic.confidence * 0.9).toFixed(2)),
      reason: `Activity ${label}; ${kinematic.reason}`,
    };
  }

  // Unrecognized activity string: fall back to kinematics
  return {
    vehicle: kinematic.vehicle,
    confidence: Number((kinematic.confidence * 0.85).toFixed(2)),
    reason: `Unmapped activity (${key}); ${kinematic.reason}`,
  };
}
