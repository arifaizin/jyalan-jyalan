import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import { parseLocationExport, detectExportFormat } from '../parsers/googleLocationParser.js';
import { SAMPLE_TRIPS, SAMPLE_GOOGLE_TAKEOUT_JSON } from '../data/sampleTrips.js';
import { getVehicleSvg } from '../map/vehicleIcons.js';
import {
  VEHICLE_ORDER,
  escapeHtml,
  formatDistance,
  formatDuration
} from './playbackHud.js';

export function createImportAndStatsModal({ backdropEl, containerEl, callbacks }) {
  let statsScope = 'all';

  function close() {
    backdropEl.classList.add('hidden');
    containerEl.innerHTML = '';
  }

  backdropEl.addEventListener('click', (e) => {
    if (e.target === backdropEl) close();
  });

  function renderImportModal(lastSummary = null) {
    const sampleTripBtns = (SAMPLE_TRIPS || [])
      .map(
        (t, idx) =>
          `<button type="button" class="btn btn-sm btn-ghost" data-load-sample-trip="${idx}">${escapeHtml(t.name)}</button>`
      )
      .join('');

    let summaryHtml = '';
    if (lastSummary) {
      const { stats, trips, error } = lastSummary;
      if (error) {
        summaryHtml = `
          <div class="parse-summary-box" style="border-color:rgba(244,63,94,0.45); background:rgba(244,63,94,0.1)">
            <strong>Import Failed:</strong> ${escapeHtml(error)}
          </div>
        `;
      } else {
        const vehicleCounts = {};
        for (const trip of trips) {
          for (const leg of trip.legs || []) {
            vehicleCounts[leg.vehicle] = (vehicleCounts[leg.vehicle] || 0) + 1;
          }
        }
        const breakdownHtml = Object.entries(vehicleCounts)
          .map(([v, count]) => {
            const meta = VEHICLE_META[v] || VEHICLE_META.car;
            return `<span class="vehicle-chip" style="color:${meta.color}; background:${meta.glowColor || 'rgba(56,189,248,0.12)'}">${getVehicleSvg(v, 12, meta.color)} ${escapeHtml(meta.label)}: ${count}</span>`;
          })
          .join(' ');

        const warningsHtml =
          stats.warnings && stats.warnings.length > 0
            ? `<div style="margin-top:6px; font-size:11.5px; color:#fbbf24;">Notes: ${stats.warnings.map(escapeHtml).join(' • ')}</div>`
            : '';

        summaryHtml = `
          <div class="parse-summary-box" id="import-parse-summary">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
              <strong>Imported ${trips.length} Trip${trips.length === 1 ? '' : 's'} &bull; Format: <code>${escapeHtml(stats.format)}</code></strong>
              <button type="button" class="btn btn-xs btn-primary" data-modal-action="close">View on Map</button>
            </div>
            <div style="font-size:12.5px; color:var(--text-secondary); margin-bottom:8px;" class="tabular">
              ${stats.totalLegs} legs &bull; ${stats.totalPoints} GPS/route points parsed
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:6px;">${breakdownHtml}</div>
            ${warningsHtml}
          </div>
        `;
      }
    }

    containerEl.innerHTML = `
      <div class="modal-header">
        <h2 id="modal-title" class="modal-title">Import Google Location &amp; Route Data</h2>
        <button type="button" class="icon-btn" data-modal-action="close" aria-label="Close modal">&times;</button>
      </div>
      <div class="modal-body">
        <div id="import-dropzone" class="dropzone" tabindex="0" role="button" aria-label="Drop location export file or click to browse">
          <div style="font-size:15px; font-weight:700; margin-bottom:4px;">Drop JSON / GPX / GeoJSON here or click to browse</div>
          <div style="font-size:12px; color:var(--text-secondary);">
            Supports Google Takeout Semantic Location History, On-Device <code>Timeline.json</code>, <code>Records.json</code>, GPX, GeoJSON, and Jyalan-Jyalan JSON.
          </div>
          <input id="import-file-input" type="file" accept=".json,.geojson,.gpx,application/json" class="sr-only" />
        </div>

        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
          <button type="button" id="btn-load-sample-takeout" class="btn btn-sm btn-accent">Load Sample Takeout JSON</button>
          ${sampleTripBtns}
        </div>

        ${summaryHtml}

        <div class="field-group">
          <label class="field-label" for="paste-export-json">Or paste raw JSON / GPX text</label>
          <textarea id="paste-export-json" class="field-textarea" rows="4" placeholder='{"timelineObjects":[...]} or {"semanticSegments":[...]}'></textarea>
          <div style="display:flex; justify-content:flex-end; margin-top:4px;">
            <button type="button" id="btn-parse-pasted" class="btn btn-sm btn-primary">Parse Pasted Data</button>
          </div>
        </div>
      </div>
    `;

    backdropEl.classList.remove('hidden');

    const dropzone = containerEl.querySelector('#import-dropzone');
    const fileInput = containerEl.querySelector('#import-file-input');

    const handleRawInput = (rawText, fileName = '') => {
      try {
        let parsedInput = rawText;
        if (typeof rawText === 'string' && rawText.trim().startsWith('{') || (typeof rawText === 'string' && rawText.trim().startsWith('['))) {
          try {
            parsedInput = JSON.parse(rawText);
          } catch {
            // Pass string through if parser handles it
          }
        }
        const detected = detectExportFormat(parsedInput);
        const result = parseLocationExport(rawText, fileName);
        if (!result || !Array.isArray(result.trips) || result.trips.length === 0) {
          renderImportModal({
            error: `No valid multi-point legs found (detected format: ${result?.stats?.format || detected}).`
          });
          return;
        }
        const imported = callbacks.onImportTrips?.(result.trips);
        renderImportModal({
          trips: imported || result.trips,
          stats: {
            format: result.stats?.format || detected,
            totalPoints: result.stats?.totalPoints || 0,
            totalLegs: result.stats?.totalLegs || 0,
            warnings: result.stats?.warnings || []
          }
        });
      } catch (err) {
        renderImportModal({ error: err?.message || 'Unable to parse file.' });
      }
    };

    const handleFile = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => handleRawInput(String(reader.result || ''), file.name);
      reader.onerror = () => renderImportModal({ error: 'Could not read selected file.' });
      reader.readAsText(file);
    };

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleFile(e.dataTransfer?.files?.[0]);
    });

    fileInput.addEventListener('change', () => {
      handleFile(fileInput.files?.[0]);
    });

    containerEl.querySelector('#btn-load-sample-takeout')?.addEventListener('click', () => {
      handleRawInput(SAMPLE_GOOGLE_TAKEOUT_JSON, 'sample_takeout_semantic.json');
    });

    containerEl.querySelector('#btn-parse-pasted')?.addEventListener('click', () => {
      const text = containerEl.querySelector('#paste-export-json')?.value || '';
      if (!text.trim()) {
        renderImportModal({ error: 'Paste JSON or GPX content first.' });
        return;
      }
      handleRawInput(text, 'pasted.json');
    });

    containerEl.querySelectorAll('[data-load-sample-trip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.loadSampleTrip);
        const sample = SAMPLE_TRIPS[idx];
        if (!sample) return;
        const imported = callbacks.onImportTrips?.([sample]);
        const legs = imported?.[0]?.legs || sample.legs || [];
        renderImportModal({
          trips: imported || [sample],
          stats: {
            format: 'sample-trip',
            totalPoints: legs.reduce((s, l) => s + (l.waypoints?.length || 0), 0),
            totalLegs: legs.length,
            warnings: []
          }
        });
      });
    });

    containerEl.querySelectorAll('[data-modal-action="close"]').forEach((btn) => {
      btn.addEventListener('click', close);
    });
  }

  function renderStatsModal(trips, activeTrip) {
    const scopedTrips = statsScope === 'active' && activeTrip ? [activeTrip] : trips;
    const allLegs = scopedTrips.flatMap((t) => t.legs || []);

    const totalDistance = allLegs.reduce((s, l) => s + (l.distanceMeters || 0), 0);
    const totalDuration = allLegs.reduce((s, l) => s + (l.durationMs || 0), 0);

    let longestLeg = null;
    let fastestLeg = null;
    const byVehicle = {};

    for (const v of VEHICLE_ORDER) {
      byVehicle[v] = { vehicle: v, distanceMeters: 0, durationMs: 0, count: 0 };
    }

    for (const leg of allLegs) {
      if (!longestLeg || (leg.distanceMeters || 0) > (longestLeg.distanceMeters || 0)) {
        longestLeg = leg;
      }
      if (!fastestLeg || (leg.avgSpeedKmh || 0) > (fastestLeg.avgSpeedKmh || 0)) {
        fastestLeg = leg;
      }
      const key = byVehicle[leg.vehicle] ? leg.vehicle : 'car';
      byVehicle[key].distanceMeters += leg.distanceMeters || 0;
      byVehicle[key].durationMs += leg.durationMs || 0;
      byVehicle[key].count += 1;
    }

    const activeVehicles = Object.values(byVehicle)
      .filter((item) => item.count > 0)
      .sort((a, b) => b.distanceMeters - a.distanceMeters);

    const maxDist = activeVehicles[0]?.distanceMeters || 1;

    const barsHtml = activeVehicles
      .map((item) => {
        const meta = VEHICLE_META[item.vehicle] || VEHICLE_META.car;
        const pct = Math.max(4, Math.round((item.distanceMeters / maxDist) * 100));
        return `
          <div>
            <div class="bar-row-head">
              <span style="display:inline-flex; align-items:center; gap:6px; font-weight:700;">
                ${getVehicleSvg(item.vehicle, 14, meta.color)}
                <span>${escapeHtml(meta.label)}</span>
                <span style="color:var(--text-muted); font-weight:500;">(${item.count} leg${item.count === 1 ? '' : 's'})</span>
              </span>
              <span>${formatDistance(item.distanceMeters)} &bull; ${formatDuration(item.durationMs)}</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width:${pct}%; background:${meta.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    containerEl.innerHTML = `
      <div class="modal-header">
        <h2 id="modal-title" class="modal-title">Jyalan-Jyalan Passport Stats</h2>
        <div style="display:flex; align-items:center; gap:8px;">
          <button type="button" class="btn btn-xs ${statsScope === 'all' ? 'btn-accent' : 'btn-ghost'}" data-stats-scope="all">All Trips (${trips.length})</button>
          <button type="button" class="btn btn-xs ${statsScope === 'active' ? 'btn-accent' : 'btn-ghost'}" data-stats-scope="active">Active Trip</button>
          <button type="button" class="icon-btn" data-modal-action="close" aria-label="Close modal">&times;</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="stats-hero-grid">
          <div class="stat-tile">
            <div class="stat-tile-label">Total Distance</div>
            <div class="stat-tile-value">${formatDistance(totalDistance)}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">Total Time</div>
            <div class="stat-tile-value">${formatDuration(totalDuration)}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">Logged Legs</div>
            <div class="stat-tile-value">${allLegs.length}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">Avg Speed</div>
            <div class="stat-tile-value">${totalDuration > 0 ? Math.round((totalDistance / 1000) / (totalDuration / 3600000)) : 0} km/h</div>
          </div>
        </div>

        <div class="stats-hero-grid">
          <div class="stat-tile">
            <div class="stat-tile-label">Longest Leg</div>
            <div style="font-weight:700; margin-top:4px;">${longestLeg ? escapeHtml(longestLeg.title) : '—'}</div>
            <div style="font-size:12px; color:var(--accent-sky);" class="tabular">${longestLeg ? formatDistance(longestLeg.distanceMeters) : ''}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">Fastest Segment</div>
            <div style="font-weight:700; margin-top:4px;">${fastestLeg ? escapeHtml(fastestLeg.title) : '—'}</div>
            <div style="font-size:12px; color:var(--accent-emerald);" class="tabular">${fastestLeg ? `${Math.round(fastestLeg.avgSpeedKmh || 0)} km/h` : ''}</div>
          </div>
        </div>

        <div>
          <div class="field-label" style="margin-bottom:8px;">Distance &amp; Time by Mode</div>
          <div class="bar-chart-list">${barsHtml || '<p style="color:var(--text-secondary)">No legs available.</p>'}</div>
        </div>
      </div>
    `;

    backdropEl.classList.remove('hidden');

    containerEl.querySelectorAll('[data-stats-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statsScope = btn.dataset.statsScope;
        renderStatsModal(trips, activeTrip);
      });
    });

    containerEl.querySelector('[data-modal-action="close"]')?.addEventListener('click', close);
  }

  return {
    openImport: () => renderImportModal(null),
    openStats: (trips, activeTrip) => renderStatsModal(trips, activeTrip),
    close
  };
}
