import { computeLegMetrics } from '../map/geoMath.js';
import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import { findNearestCityName, isGooglePlaceId } from '../parsers/googleLocationParser.js';

const STORAGE_KEY = 'wayflight_state_v1';
const IDB_NAME = 'wayflight_db_v1';
const IDB_STORE = 'state';
const IDB_KEY = 'snapshot';
const MAX_UNDO = 30;

function deepClone(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function makeId(prefix = 'leg') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function toMs(isoOrNum) {
  if (typeof isoOrNum === 'number' && Number.isFinite(isoOrNum)) return isoOrNum;
  if (typeof isoOrNum === 'string' && isoOrNum.trim()) {
    const parsed = Date.parse(isoOrNum);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

/**
 * Recalculates distanceMeters, durationMs, and avgSpeedKmh for a leg
 * whenever waypoints, timestamps, or vehicle type change.
 */
export function recalculateLeg(leg) {
  const safeWaypoints = Array.isArray(leg.waypoints)
    ? leg.waypoints
        .filter((wp) => wp && Number.isFinite(Number(wp.lat)) && Number.isFinite(Number(wp.lng)))
        .map((wp) => ({
          lat: Number(wp.lat),
          lng: Number(wp.lng),
          timestamp: wp.timestamp || null,
          label: wp.label || ''
        }))
    : [];

  let distanceMeters = 0;
  if (safeWaypoints.length >= 2) {
    try {
      const metrics = computeLegMetrics(safeWaypoints, leg.vehicle || 'car');
      if (metrics && Number.isFinite(metrics.distanceMeters)) {
        distanceMeters = Math.max(0, metrics.distanceMeters);
      }
    } catch {
      distanceMeters = Number.isFinite(leg.distanceMeters) ? Math.max(0, leg.distanceMeters) : 0;
    }
  }

  let startMs = toMs(leg.startTime);
  let endMs = toMs(leg.endTime);

  if (!Number.isFinite(startMs) && safeWaypoints.length > 0) {
    startMs = toMs(safeWaypoints[0].timestamp);
  }
  if (!Number.isFinite(endMs) && safeWaypoints.length > 0) {
    endMs = toMs(safeWaypoints[safeWaypoints.length - 1].timestamp);
  }

  if (!Number.isFinite(startMs)) startMs = Date.now();
  if (!Number.isFinite(endMs) || endMs < startMs) {
    const fallbackDuration = Number.isFinite(leg.durationMs) && leg.durationMs > 0 ? leg.durationMs : 15 * 60 * 1000;
    endMs = startMs + fallbackDuration;
  }

  const durationMs = Math.max(0, endMs - startMs);
  const avgSpeedKmh = durationMs > 0 ? (distanceMeters / 1000) / (durationMs / 3600000) : 0;

  const firstWp = safeWaypoints[0];
  const lastWp = safeWaypoints[safeWaypoints.length - 1];
  const resolveLabel = (val, wp, fallback) => {
    if (val && !isGooglePlaceId(val)) return val;
    if (wp) {
      const city = findNearestCityName(wp, 75);
      if (city) return city;
      return `${wp.lat.toFixed(2)}, ${wp.lng.toFixed(2)}`;
    }
    return fallback;
  };
  const resolvedFrom = resolveLabel(leg.fromName || firstWp?.label, firstWp, 'Origin');
  const resolvedTo = resolveLabel(leg.toName || lastWp?.label, lastWp, 'Destination');
  const titleHasPlaceId = !leg.title || /ChIJ[A-Za-z0-9_-]{10,}/.test(leg.title);
  const vLabel = VEHICLE_META[leg.vehicle || 'car']?.label || 'Trip';
  const resolvedTitle = titleHasPlaceId ? `${vLabel}: ${resolvedFrom} → ${resolvedTo}` : leg.title;

  return {
    ...leg,
    id: leg.id || makeId('leg'),
    title: resolvedTitle,
    fromName: resolvedFrom,
    toName: resolvedTo,
    vehicle: leg.vehicle || 'car',
    autoDetectedVehicle: leg.autoDetectedVehicle || leg.vehicle || 'car',
    confidence: Number.isFinite(leg.confidence) ? leg.confidence : 0.85,
    googleActivityType: leg.googleActivityType || 'UNKNOWN',
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    durationMs,
    distanceMeters,
    avgSpeedKmh: Number.isFinite(avgSpeedKmh) ? avgSpeedKmh : 0,
    waypoints: safeWaypoints,
    notes: leg.notes || ''
  };
}

export function normalizeTrip(trip) {
  const legs = (Array.isArray(trip.legs) ? trip.legs : []).map(recalculateLeg);
  legs.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const totalDistanceMeters = legs.reduce((s, l) => s + (l.distanceMeters || 0), 0);
  const totalDurationMs = legs.reduce((s, l) => s + (l.durationMs || 0), 0);
  return {
    id: trip.id || makeId('trip'),
    name: trip.name || 'Untitled Trip',
    licenseKey: trip.licenseKey, // which imported file this came from; Pro is bought per file
    source: trip.source || trip.sourceFormat || 'custom',
    sourceFormat: trip.sourceFormat || 'flighty-pwa',
    createdAt: trip.createdAt || new Date().toISOString(),
    startTime: legs[0]?.startTime || trip.startTime || new Date().toISOString(),
    endTime: legs[legs.length - 1]?.endTime || trip.endTime || new Date().toISOString(),
    totalDistanceMeters,
    totalDurationMs,
    legs
  };
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveToIdb(payload) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal in restricted storage modes
  }
}

async function loadFromIdb() {
  try {
    const db = await openIdb();
    const result = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export function createTripStore() {
  const state = {
    trips: [],
    activeTripId: null,
    activeLegId: null,
    undoStack: [],
    playback: {
      isPlaying: false,
      speedMultiplier: 10,
      progress01: 0,
      currentLegId: null,
      autoPlayNext: true,
      followCamera: true,
      tilesEnabled: true
    },
    editMode: {
      enabled: false,
      legId: null,
      addPointMode: true
    },
    ui: {
      drawerTab: 'timeline',
      mobileDrawerOpen: false
    },
    timelineFilter: {
      year: 'all',
      startDate: '',
      endDate: '',
      eventLegId: 'all'
    }
  };

  const listeners = new Set();

  function notify(reason = 'update') {
    for (const fn of listeners) {
      fn(state, reason);
    }
  }

  function persist() {
    const snapshot = {
      version: 1,
      trips: state.trips,
      activeTripId: state.activeTripId,
      activeLegId: state.activeLegId
    };
    const approxLegCount = state.trips.reduce((acc, t) => acc + (t.legs?.length || 0), 0);
    try {
      if (approxLegCount > 120) {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: 1,
            useIdb: true,
            activeTripId: state.activeTripId,
            activeLegId: state.activeLegId
          })
        );
      } else {
        const serialized = JSON.stringify(snapshot);
        if (serialized.length < 3_500_000) {
          localStorage.setItem(STORAGE_KEY, serialized);
        } else {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              version: 1,
              useIdb: true,
              activeTripId: state.activeTripId,
              activeLegId: state.activeLegId
            })
          );
        }
      }
    } catch {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: 1,
            useIdb: true,
            activeTripId: state.activeTripId,
            activeLegId: state.activeLegId
          })
        );
      } catch {
        // Ignore quota errors
      }
    }
    saveToIdb(snapshot);
  }

  function getActiveTrip() {
    return state.trips.find((t) => t.id === state.activeTripId) || state.trips[0] || null;
  }

  function getAvailableYears(trip = getActiveTrip()) {
    if (!trip || !Array.isArray(trip.legs)) return [];
    const years = new Set();
    for (const leg of trip.legs) {
      const d = new Date(leg.startTime || leg.endTime);
      if (!Number.isNaN(d.getTime())) {
        years.add(String(d.getFullYear()));
      }
    }
    return [...years].sort((a, b) => Number(b) - Number(a));
  }

  function getFilteredTrip(trip = getActiveTrip()) {
    if (!trip) return null;
    const f = state.timelineFilter || {};
    const hasFilter =
      (f.year && f.year !== 'all') ||
      Boolean(f.startDate) ||
      Boolean(f.endDate) ||
      Boolean(f.legIds) ||
      (f.eventLegId && f.eventLegId !== 'all');

    const storyTitle = f.title;
    if (!hasFilter) return storyTitle ? { ...trip, storyTitle } : trip;

    const startBoundary = f.startDate ? Date.parse(`${f.startDate}T00:00:00`) : NaN;
    const endBoundary = f.endDate ? Date.parse(`${f.endDate}T23:59:59.999`) : NaN;

    const legIds = f.legIds && new Set(f.legIds);

    const matches = (leg) => {
      if (legIds && !legIds.has(leg.id)) return false;
      if (f.eventLegId && f.eventLegId !== 'all' && leg.id !== f.eventLegId) {
        return false;
      }
      const legStart = Date.parse(leg.startTime || leg.endTime);
      const legEnd = Date.parse(leg.endTime || leg.startTime);
      if (f.year && f.year !== 'all') {
        const y = Number(f.year);
        const legYear = Number.isFinite(legStart) ? new Date(legStart).getFullYear() : NaN;
        if (legYear !== y) return false;
      }
      if (Number.isFinite(startBoundary) && Number.isFinite(legEnd) && legEnd < startBoundary) {
        return false;
      }
      if (Number.isFinite(endBoundary) && Number.isFinite(legStart) && legStart > endBoundary) {
        return false;
      }
      return true;
    };

    let filteredLegs = (trip.legs || []).filter(matches);
    // Safety net for legacy multi-trip imports: search across all trips if active trip has no matches
    if (filteredLegs.length === 0 && state.trips.length > 1) {
      filteredLegs = state.trips
        .flatMap((t) => t.legs || [])
        .filter(matches)
        .sort((a, b) => Date.parse(a.startTime || 0) - Date.parse(b.startTime || 0));
    }

    const totalDistanceMeters = filteredLegs.reduce((acc, l) => acc + (l.distanceMeters || 0), 0);
    const totalDurationMs = filteredLegs.reduce((acc, l) => acc + (l.durationMs || 0), 0);

    return {
      ...trip,
      storyTitle,
      legs: filteredLegs,
      totalDistanceMeters,
      totalDurationMs
    };
  }

  function setTimelineFilter(patch) {
    // These belong to one choice in the story picker; any other filter change drops them.
    Object.assign(state.timelineFilter, { title: '', legIds: null }, patch);
    const filtered = getFilteredTrip();
    if (filtered && filtered.legs.length > 0) {
      const stillExists = filtered.legs.some((l) => l.id === state.activeLegId);
      if (!stillExists) {
        state.activeLegId = filtered.legs[0].id;
        state.playback.currentLegId = filtered.legs[0].id;
        state.playback.progress01 = 0;
      }
    }
    notify('filter');
  }

  function getActiveLeg() {
    const trip = getActiveTrip();
    if (!trip) return null;
    return trip.legs.find((l) => l.id === state.activeLegId) || trip.legs[0] || null;
  }

  function ensureSelectionIntegrity() {
    const trip = getActiveTrip();
    if (!trip) {
      state.activeTripId = null;
      state.activeLegId = null;
      state.playback.currentLegId = null;
      return;
    }
    state.activeTripId = trip.id;
    const leg = trip.legs.find((l) => l.id === state.activeLegId) || trip.legs[0] || null;
    state.activeLegId = leg ? leg.id : null;
    if (!trip.legs.some((l) => l.id === state.playback.currentLegId)) {
      state.playback.currentLegId = state.activeLegId;
      state.playback.progress01 = 0;
    }
    if (state.editMode.enabled && !trip.legs.some((l) => l.id === state.editMode.legId)) {
      state.editMode.enabled = false;
      state.editMode.legId = null;
    }
  }

  let lastCoalesceKey = '';
  let lastCoalesceTime = 0;

  function pushUndo(coalesceKey = '') {
    const now = Date.now();
    if (coalesceKey && coalesceKey === lastCoalesceKey && now - lastCoalesceTime < 500) {
      lastCoalesceTime = now;
      return;
    }
    lastCoalesceKey = coalesceKey;
    lastCoalesceTime = now;
    state.undoStack.push({
      trips: deepClone(state.trips),
      activeTripId: state.activeTripId,
      activeLegId: state.activeLegId
    });
    if (state.undoStack.length > MAX_UNDO) {
      state.undoStack.shift();
    }
  }

  function mutateActiveTrip(mutator, reason = 'trip-edit', coalesceKey = '') {
    const tripIdx = state.trips.findIndex((t) => t.id === state.activeTripId);
    if (tripIdx === -1) return false;
    const prevLen = state.undoStack.length;
    pushUndo(coalesceKey);
    const clonedTrip = deepClone(state.trips[tripIdx]);
    const changed = mutator(clonedTrip);
    if (changed === false) {
      if (state.undoStack.length > prevLen) state.undoStack.pop();
      return false;
    }
    state.trips[tripIdx] = normalizeTrip(clonedTrip);
    ensureSelectionIntegrity();
    persist();
    notify(reason);
    return true;
  }

  async function init(sampleTrips = []) {
    let loaded = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.trips) && parsed.trips.length > 0) {
          loaded = parsed;
        } else if (parsed && parsed.useIdb) {
          const idbData = await loadFromIdb();
          if (idbData && Array.isArray(idbData.trips) && idbData.trips.length > 0) {
            loaded = idbData;
          }
        }
      } else {
        const idbData = await loadFromIdb();
        if (idbData && Array.isArray(idbData.trips) && idbData.trips.length > 0) {
          loaded = idbData;
        }
      }
    } catch {
      loaded = null;
    }

    const sourceTrips = loaded ? loaded.trips : sampleTrips;
    state.trips = (Array.isArray(sourceTrips) ? sourceTrips : []).map(normalizeTrip);
    state.activeTripId = loaded?.activeTripId || state.trips[0]?.id || null;
    state.activeLegId = loaded?.activeLegId || null;
    ensureSelectionIntegrity();
    notify('init');
  }

  function selectTrip(tripId) {
    if (!state.trips.some((t) => t.id === tripId)) return;
    state.activeTripId = tripId;
    state.playback.isPlaying = false;
    state.playback.progress01 = 0;
    state.editMode.enabled = false;
    state.editMode.legId = null;
    const trip = getActiveTrip();
    state.activeLegId = trip?.legs[0]?.id || null;
    state.playback.currentLegId = state.activeLegId;
    persist();
    notify('trip-select');
  }

  function selectLeg(legId, { resetProgress = true } = {}) {
    const trip = getActiveTrip();
    if (!trip || !trip.legs.some((l) => l.id === legId)) return;
    state.activeLegId = legId;
    state.playback.currentLegId = legId;
    if (resetProgress) {
      state.playback.progress01 = 0;
    }
    if (state.editMode.enabled) {
      state.editMode.legId = legId;
    }
    persist();
    notify('leg-select');
  }

  function addImportedTrips(importedTrips, { replace = false } = {}) {
    if (!Array.isArray(importedTrips) || importedTrips.length === 0) return [];
    pushUndo();
    const normalized = importedTrips.map((t) => normalizeTrip({ ...t, id: makeId('trip') }));
    if (replace) {
      state.trips = normalized;
    } else {
      state.trips = [...normalized, ...state.trips];
    }
    state.activeTripId = normalized[0].id;
    state.activeLegId = normalized[0].legs[0]?.id || null;
    state.playback.isPlaying = false;
    state.playback.currentLegId = state.activeLegId;
    state.playback.progress01 = 0;
    state.editMode.enabled = false;
    state.editMode.legId = null;
    persist();
    notify('import');
    return normalized;
  }

  function setLegVehicle(legId, vehicle) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      trip.legs[idx].vehicle = vehicle;
      return true;
    }, 'leg-edit');
  }

  function updateLegFields(legId, patch) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      const leg = trip.legs[idx];
      Object.assign(leg, patch);
      return true;
    }, 'leg-edit');
  }

  function updateLegWaypoints(legId, waypoints) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      if (!Array.isArray(waypoints) || waypoints.length < 2) return false;
      trip.legs[idx].waypoints = waypoints.map((wp) => ({
        lat: Number(wp.lat),
        lng: Number(wp.lng),
        timestamp: wp.timestamp || null,
        label: wp.label || ''
      }));
      return true;
    }, 'waypoints-edit', `wp:${legId}`);
  }

  function appendLegWaypoint(legId, { lat, lng, label = '' }) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      const leg = trip.legs[idx];
      leg.waypoints.push({
        lat: Number(lat),
        lng: Number(lng),
        timestamp: leg.endTime,
        label: label || `WP ${leg.waypoints.length + 1}`
      });
      return true;
    }, 'waypoints-edit');
  }

  function deleteLegWaypoint(legId, waypointIndex) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      const leg = trip.legs[idx];
      if (leg.waypoints.length <= 2) return false;
      if (waypointIndex < 0 || waypointIndex >= leg.waypoints.length) return false;
      leg.waypoints.splice(waypointIndex, 1);
      return true;
    }, 'waypoints-edit');
  }

  function splitLegAtMidpoint(legId) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      const leg = trip.legs[idx];
      const wps = leg.waypoints;
      if (wps.length < 2) return false;

      let firstWps;
      let secondWps;
      if (wps.length === 2) {
        const midLat = (wps[0].lat + wps[1].lat) / 2;
        const midLng = (wps[0].lng + wps[1].lng) / 2;
        const midMs = Math.round((Date.parse(leg.startTime) + Date.parse(leg.endTime)) / 2);
        const midWp = { lat: midLat, lng: midLng, timestamp: new Date(midMs).toISOString(), label: 'Midpoint' };
        firstWps = [wps[0], deepClone(midWp)];
        secondWps = [deepClone(midWp), wps[1]];
      } else {
        const midIdx = Math.floor(wps.length / 2);
        firstWps = wps.slice(0, midIdx + 1);
        secondWps = wps.slice(midIdx);
      }

      const startMs = Date.parse(leg.startTime);
      const endMs = Date.parse(leg.endTime);
      const midMs = Math.round((startMs + endMs) / 2);
      const midIso = new Date(midMs).toISOString();

      const firstLeg = recalculateLeg({
        ...deepClone(leg),
        id: leg.id,
        title: `${leg.fromName} → Midpoint`,
        toName: 'Midpoint',
        endTime: midIso,
        waypoints: firstWps
      });

      const secondLeg = recalculateLeg({
        ...deepClone(leg),
        id: makeId('leg'),
        title: `Midpoint → ${leg.toName}`,
        fromName: 'Midpoint',
        startTime: midIso,
        waypoints: secondWps
      });

      trip.legs.splice(idx, 1, firstLeg, secondLeg);
      state.activeLegId = firstLeg.id;
      return true;
    }, 'leg-split');
  }

  function mergeLegWithNext(legId) {
    return mutateActiveTrip((trip) => {
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1 || idx >= trip.legs.length - 1) return false;
      const a = trip.legs[idx];
      const b = trip.legs[idx + 1];

      const mergedWaypoints = [...a.waypoints];
      const lastA = mergedWaypoints[mergedWaypoints.length - 1];
      const firstB = b.waypoints[0];
      if (
        lastA &&
        firstB &&
        Math.abs(lastA.lat - firstB.lat) < 1e-5 &&
        Math.abs(lastA.lng - firstB.lng) < 1e-5
      ) {
        mergedWaypoints.push(...b.waypoints.slice(1));
      } else {
        mergedWaypoints.push(...b.waypoints);
      }

      const merged = recalculateLeg({
        ...deepClone(a),
        title: `${a.fromName} → ${b.toName}`,
        toName: b.toName,
        endTime: b.endTime,
        waypoints: mergedWaypoints,
        notes: [a.notes, b.notes].filter(Boolean).join(' | ')
      });

      trip.legs.splice(idx, 2, merged);
      state.activeLegId = merged.id;
      state.playback.currentLegId = merged.id;
      return true;
    }, 'leg-merge');
  }

  function addCustomLeg(partial = {}) {
    let createdId = null;
    const ok = mutateActiveTrip((trip) => {
      const lastLeg = trip.legs[trip.legs.length - 1];
      const baseStartMs = lastLeg ? Date.parse(lastLeg.endTime) + 10 * 60 * 1000 : Date.now();
      const baseEndMs = baseStartMs + 45 * 60 * 1000;
      const anchor = lastLeg?.waypoints[lastLeg.waypoints.length - 1] || { lat: -6.2088, lng: 106.8456 };
      const dest = { lat: anchor.lat + 0.08, lng: anchor.lng + 0.1 };

      const newLeg = recalculateLeg({
        id: makeId('leg'),
        title: partial.title || 'Custom Route Leg',
        fromName: partial.fromName || lastLeg?.toName || 'Start Point',
        toName: partial.toName || 'Destination',
        vehicle: partial.vehicle || 'car',
        autoDetectedVehicle: partial.vehicle || 'car',
        confidence: 1,
        googleActivityType: 'USER_CREATED',
        startTime: partial.startTime || new Date(baseStartMs).toISOString(),
        endTime: partial.endTime || new Date(baseEndMs).toISOString(),
        waypoints:
          Array.isArray(partial.waypoints) && partial.waypoints.length >= 2
            ? partial.waypoints
            : [
                { lat: anchor.lat, lng: anchor.lng, timestamp: new Date(baseStartMs).toISOString(), label: 'Origin' },
                { lat: dest.lat, lng: dest.lng, timestamp: new Date(baseEndMs).toISOString(), label: 'Destination' }
              ],
        notes: partial.notes || ''
      });

      trip.legs.push(newLeg);
      createdId = newLeg.id;
      state.activeLegId = newLeg.id;
      state.playback.currentLegId = newLeg.id;
      state.playback.progress01 = 0;
      return true;
    }, 'leg-add');
    return ok ? createdId : null;
  }

  function deleteLeg(legId) {
    return mutateActiveTrip((trip) => {
      if (trip.legs.length <= 1) return false;
      const idx = trip.legs.findIndex((l) => l.id === legId);
      if (idx === -1) return false;
      trip.legs.splice(idx, 1);
      const nextLeg = trip.legs[Math.min(idx, trip.legs.length - 1)];
      state.activeLegId = nextLeg?.id || null;
      state.playback.currentLegId = state.activeLegId;
      state.playback.progress01 = 0;
      return true;
    }, 'leg-delete');
  }

  function undo() {
    if (state.undoStack.length === 0) return false;
    const prev = state.undoStack.pop();
    state.trips = prev.trips;
    state.activeTripId = prev.activeTripId;
    state.activeLegId = prev.activeLegId;
    ensureSelectionIntegrity();
    persist();
    notify('undo');
    return true;
  }

  function setEditMode(patch) {
    Object.assign(state.editMode, patch);
    if (state.editMode.enabled && !state.editMode.legId) {
      state.editMode.legId = state.activeLegId;
    }
    notify('edit-mode');
  }

  function setPlayback(patch, { silent = false } = {}) {
    Object.assign(state.playback, patch);
    if (!silent) {
      notify('playback');
    }
  }

  function setUi(patch) {
    Object.assign(state.ui, patch);
    notify('ui');
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    state,
    init,
    getActiveTrip,
    getAvailableYears,
    getFilteredTrip,
    setTimelineFilter,
    getActiveLeg,
    selectTrip,
    selectLeg,
    addImportedTrips,
    setLegVehicle,
    updateLegFields,
    updateLegWaypoints,
    appendLegWaypoint,
    deleteLegWaypoint,
    splitLegAtMidpoint,
    mergeLegWithNext,
    addCustomLeg,
    deleteLeg,
    undo,
    setEditMode,
    setPlayback,
    setUi,
    subscribe
  };
}
