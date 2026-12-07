import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import { getVehicleSvg } from '../map/vehicleIcons.js';

export const VEHICLE_ORDER = [
  'plane',
  'train',
  'subway',
  'bus',
  'car',
  'motorcycle',
  'ferry',
  'bicycle',
  'walk'
];

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 5, 10, 25, 60];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDistance(meters) {
  const m = Number.isFinite(meters) ? Math.max(0, meters) : 0;
  if (m < 1000) return `${Math.round(m)} m`;
  if (m < 100_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000).toLocaleString()} km`;
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

export function formatClockTime(isoString) {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function getLegWeights(legs) {
  if (!Array.isArray(legs) || legs.length === 0) return [];
  const raw = legs.map((l) => Math.max(60_000, Number.isFinite(l.durationMs) ? l.durationMs : 60_000));
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return legs.map((leg, i) => {
    const share = raw[i] / total;
    const start01 = acc;
    acc += share;
    const end01 = i === legs.length - 1 ? 1 : acc;
    return { leg, share, start01, end01 };
  });
}

export function computeGlobalProgress(legs, currentLegId, legProgress01) {
  const weights = getLegWeights(legs);
  if (weights.length === 0) return 0;
  const entry = weights.find((w) => w.leg.id === currentLegId) || weights[0];
  const p = Math.min(1, Math.max(0, Number.isFinite(legProgress01) ? legProgress01 : 0));
  return entry.start01 + entry.share * p;
}

export function mapGlobalProgressToLeg(legs, global01) {
  const weights = getLegWeights(legs);
  if (weights.length === 0) return { legId: null, progress01: 0 };
  const clamped = Math.min(1, Math.max(0, Number.isFinite(global01) ? global01 : 0));
  for (const w of weights) {
    if (clamped <= w.end01 || w === weights[weights.length - 1]) {
      const local = w.share > 0 ? (clamped - w.start01) / w.share : 0;
      return {
        legId: w.leg.id,
        progress01: Math.min(1, Math.max(0, local))
      };
    }
  }
  return { legId: weights[0].leg.id, progress01: 0 };
}

export function createPlaybackHud({ hudEl, dockEl, callbacks }) {
  let lastStructureKey = '';

  function ensureDockEvents() {
    dockEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'toggle-play') callbacks.onTogglePlay?.();
      else if (action === 'prev-leg') callbacks.onPrevLeg?.();
      else if (action === 'next-leg') callbacks.onNextLeg?.();
      else if (action === 'toggle-auto-next') callbacks.onToggleAutoNext?.();
      else if (btn.dataset.speed) {
        const speed = Number(btn.dataset.speed);
        if (Number.isFinite(speed)) callbacks.onSpeedChange?.(speed);
      }
    });

    dockEl.addEventListener('input', (e) => {
      const input = e.target.closest('.scrubber-input');
      if (!input) return;
      const val = Number(input.value);
      if (Number.isFinite(val)) {
        callbacks.onSeekGlobal?.(val);
      }
    });
  }

  ensureDockEvents();

  function renderHud(trip, playback, sample) {
    if (!trip || !trip.legs.length) {
      hudEl.innerHTML = `<div class="hud-leg-title">No Active Trip</div><div class="hud-route-sub">Import a Google Location export or select a sample trip.</div>`;
      return;
    }

    const legIdx = Math.max(0, trip.legs.findIndex((l) => l.id === playback.currentLegId));
    const leg = trip.legs[legIdx] || trip.legs[0];
    const meta = VEHICLE_META[leg.vehicle] || VEHICLE_META.car;
    const progress = Math.min(1, Math.max(0, playback.progress01 || 0));

    const totalDist = leg.distanceMeters || 0;
    const coveredDist = totalDist * progress;
    const totalMs = leg.durationMs || 0;
    const elapsedMs = totalMs * progress;
    const remainingMs = Math.max(0, totalMs - elapsedMs);
    const liveSpeed = sample && Number.isFinite(sample.speedKmh) ? sample.speedKmh : leg.avgSpeedKmh || 0;

    hudEl.innerHTML = `
      <div class="hud-top-row">
        <span class="hud-vehicle-pill" style="color:${meta.color}; background:${meta.glowColor || 'rgba(56,189,248,0.14)'}">
          ${getVehicleSvg(leg.vehicle, 14, meta.color)}
          <span>${escapeHtml(meta.label)}</span>
        </span>
        <span class="hud-leg-counter tabular">LEG ${legIdx + 1} / ${trip.legs.length}</span>
      </div>
      <div class="hud-leg-title" title="${escapeHtml(leg.title)}">${escapeHtml(leg.title)}</div>
      <div class="hud-route-sub">${escapeHtml(leg.fromName)} &rarr; ${escapeHtml(leg.toName)} &bull; ${formatClockTime(leg.startTime)}–${formatClockTime(leg.endTime)}</div>
      <div class="hud-metrics-grid">
        <div>
          <span class="hud-metric-label">Speed</span>
          <span class="hud-metric-val">${Math.round(liveSpeed)}<span class="hud-metric-unit">km/h</span></span>
        </div>
        <div>
          <span class="hud-metric-label">Elapsed / Left</span>
          <span class="hud-metric-val">${formatDuration(elapsedMs)}<span class="hud-metric-unit">/ ${formatDuration(remainingMs)}</span></span>
        </div>
        <div>
          <span class="hud-metric-label">Covered</span>
          <span class="hud-metric-val">${formatDistance(coveredDist)}<span class="hud-metric-unit">/ ${formatDistance(totalDist)}</span></span>
        </div>
      </div>
    `;
  }

  function renderDock(trip, playback) {
    const legs = trip?.legs || [];
    const structureKey = [
      trip?.id || 'none',
      legs.map((l) => `${l.id}:${l.vehicle}:${Math.round(l.durationMs || 0)}`).join('|'),
      playback.currentLegId || '',
      playback.isPlaying ? '1' : '0',
      playback.speedMultiplier,
      playback.autoPlayNext ? '1' : '0'
    ].join('::');

    const global01 = computeGlobalProgress(legs, playback.currentLegId, playback.progress01);
    const totalTripMs = legs.reduce((acc, l) => acc + (l.durationMs || 0), 0);
    const elapsedTripMs = totalTripMs * global01;

    if (structureKey !== lastStructureKey) {
      lastStructureKey = structureKey;
      const weights = getLegWeights(legs);
      const segmentsHtml = weights
        .map((w) => {
          const meta = VEHICLE_META[w.leg.vehicle] || VEHICLE_META.car;
          const isActive = w.leg.id === playback.currentLegId;
          return `<div class="scrubber-segment ${isActive ? 'active' : ''}" style="flex:${w.share}; background:${meta.color}" title="${escapeHtml(w.leg.title)} (${escapeHtml(meta.label)})"></div>`;
        })
        .join('');

      const speedButtonsHtml = PLAYBACK_SPEEDS.map(
        (s) =>
          `<button type="button" class="speed-pill ${playback.speedMultiplier === s ? 'active' : ''}" data-speed="${s}">${s}x</button>`
      ).join('');

      dockEl.innerHTML = `
        <div class="scrubber-row">
          <span id="dock-elapsed-time" class="scrubber-time">${formatDuration(elapsedTripMs)}</span>
          <div class="scrubber-track-wrap">
            <div class="scrubber-segments">${segmentsHtml || '<div class="scrubber-segment" style="flex:1"></div>'}</div>
            <div id="dock-scrubber-fill" class="scrubber-fill-overlay" style="width:${(global01 * 100).toFixed(3)}%"></div>
            <div id="dock-scrubber-thumb" class="scrubber-thumb" style="left:${(global01 * 100).toFixed(3)}%"></div>
            <input class="scrubber-input" type="range" min="0" max="1" step="0.001" value="${global01.toFixed(4)}" aria-label="Trip Timeline Scrubber" />
          </div>
          <span id="dock-total-time" class="scrubber-time end">${formatDuration(totalTripMs)}</span>
        </div>
        <div class="playback-controls-row">
          <div class="playback-transport">
            <button type="button" class="icon-btn" data-action="prev-leg" title="Previous Leg (Left Arrow)" aria-label="Previous Leg">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>
            </button>
            <button type="button" class="play-btn" data-action="toggle-play" title="Play / Pause (Space)" aria-label="${playback.isPlaying ? 'Pause' : 'Play'}">
              ${
                playback.isPlaying
                  ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>'
                  : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'
              }
            </button>
            <button type="button" class="icon-btn" data-action="next-leg" title="Next Leg (Right Arrow)" aria-label="Next Leg">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>
            </button>
          </div>
          <div class="playback-options">
            <div class="speed-pills" role="group" aria-label="Playback Speed">${speedButtonsHtml}</div>
            <button type="button" class="toggle-chip ${playback.autoPlayNext ? 'active' : ''}" data-action="toggle-auto-next" aria-pressed="${playback.autoPlayNext}">
              <span>Auto-Next</span>
            </button>
          </div>
        </div>
      `;
    } else {
      const pct = `${(global01 * 100).toFixed(3)}%`;
      const fillEl = dockEl.querySelector('#dock-scrubber-fill');
      const thumbEl = dockEl.querySelector('#dock-scrubber-thumb');
      const inputEl = dockEl.querySelector('.scrubber-input');
      const elapsedEl = dockEl.querySelector('#dock-elapsed-time');
      if (fillEl) fillEl.style.width = pct;
      if (thumbEl) thumbEl.style.left = pct;
      if (inputEl && document.activeElement !== inputEl) {
        inputEl.value = global01.toFixed(4);
      }
      if (elapsedEl) elapsedEl.textContent = formatDuration(elapsedTripMs);
    }
  }

  function update(trip, playback, sample) {
    renderHud(trip, playback, sample);
    renderDock(trip, playback);
  }

  return { update };
}
