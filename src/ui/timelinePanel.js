import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import { getVehicleSvg } from '../map/vehicleIcons.js';
import {
  VEHICLE_ORDER,
  escapeHtml,
  formatClockTime,
  formatDistance,
  formatDuration
} from './playbackHud.js';

function toLocalDatetimeValue(isoString) {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function createTimelinePanel({ rootEl, callbacks }) {
  let visibleLimit = 40;
  let lastScopeKey = '';

  function commitFieldChange(legId, field, rawValue) {
    if (!legId) return;
    if (field === 'startTime' || field === 'endTime') {
      const parsed = new Date(rawValue);
      if (Number.isNaN(parsed.getTime())) return;
      callbacks.onUpdateLegFields?.(legId, { [field]: parsed.toISOString() });
    } else {
      callbacks.onUpdateLegFields?.(legId, { [field]: rawValue });
    }
  }

  rootEl.addEventListener('click', (e) => {
    const yearBtn = e.target.closest('[data-filter-year]');
    if (yearBtn) {
      e.stopPropagation();
      callbacks.onSetTimelineFilter?.({ year: yearBtn.dataset.filterYear || 'all', eventLegId: 'all' });
      return;
    }

    const quickBtn = e.target.closest('[data-quick-vehicle]');
    if (quickBtn) {
      e.stopPropagation();
      const legId = quickBtn.dataset.legId;
      const vehicle = quickBtn.dataset.quickVehicle;
      callbacks.onSetVehicle?.(legId, vehicle);
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      const action = actionBtn.dataset.action;
      const legId = actionBtn.dataset.legId;
      if (action === 'tab-timeline') callbacks.onSwitchTab?.('timeline');
      else if (action === 'tab-editor') callbacks.onSwitchTab?.('editor');
      else if (action === 'add-leg') callbacks.onAddLeg?.();
      else if (action === 'undo') callbacks.onUndo?.();
      else if (action === 'open-leg-editor') {
        callbacks.onSelectLeg?.(legId);
        callbacks.onSwitchTab?.('editor');
      } else if (action === 'toggle-map-edit') {
        callbacks.onToggleMapEdit?.(legId);
      } else if (action === 'split-leg') {
        callbacks.onSplitLeg?.(legId);
      } else if (action === 'merge-leg') {
        callbacks.onMergeLeg?.(legId);
      } else if (action === 'delete-leg') {
        callbacks.onDeleteLeg?.(legId);
      } else if (action === 'delete-waypoint') {
        const idx = Number(actionBtn.dataset.wpIndex);
        if (Number.isInteger(idx)) callbacks.onDeleteWaypoint?.(legId, idx);
      } else if (action === 'close-mobile-drawer') {
        callbacks.onCloseMobileDrawer?.();
      } else if (action === 'reset-filter') {
        visibleLimit = 40;
        callbacks.onSetTimelineFilter?.({ year: 'all', startDate: '', endDate: '', eventLegId: 'all' });
      } else if (action === 'load-more-legs') {
        visibleLimit += 40;
        callbacks.onRequestRerender?.();
      } else if (action === 'resolve-place-names') {
        callbacks.onResolvePlaceNames?.(legId);
      }
      return;
    }

    const card = e.target.closest('.leg-card[data-leg-id]');
    if (card) {
      callbacks.onSelectLeg?.(card.dataset.legId);
    }
  });

  rootEl.addEventListener('change', (e) => {
    const filterEl = e.target.closest('[data-filter-field]');
    if (filterEl) {
      const fKey = filterEl.dataset.filterField;
      callbacks.onSetTimelineFilter?.({ [fKey]: filterEl.value });
      return;
    }

    const input = e.target.closest('[data-field]');
    if (!input) return;
    const legId = input.dataset.legId;
    const field = input.dataset.field;
    if (field === 'vehicle') {
      callbacks.onSetVehicle?.(legId, input.value);
    } else {
      commitFieldChange(legId, field, input.value);
    }
  });

  function render(state, activeTrip, activeLeg) {
    const focused = document.activeElement;
    const focusedField = focused && rootEl.contains(focused) ? focused.dataset?.field : null;
    if (focusedField && state.ui.drawerTab === 'editor') {
      // Avoid disrupting active typing; summary elements will sync after blur/change
      return;
    }

    const legs = activeTrip?.legs || [];
    const totalDist = legs.reduce((s, l) => s + (l.distanceMeters || 0), 0);
    const totalDur = legs.reduce((s, l) => s + (l.durationMs || 0), 0);
    const tab = state.ui.drawerTab || 'timeline';

    const headerHtml = `
      <div class="drawer-header">
        <div class="drawer-title-group">
          <h2 class="drawer-title">${escapeHtml(activeTrip?.name || 'Trip Timeline')}</h2>
          <div class="drawer-subtitle">${legs.length} legs &bull; ${formatDistance(totalDist)} &bull; ${formatDuration(totalDur)}</div>
        </div>
        <div class="drawer-header-actions">
          <button type="button" class="btn btn-xs btn-ghost" data-action="undo" ${state.undoStack.length === 0 ? 'disabled' : ''} title="Undo last edit">Undo</button>
          <button type="button" class="btn btn-xs btn-accent" data-action="add-leg">+ Leg</button>
          <button type="button" class="btn btn-xs btn-ghost mobile-drawer-toggle" data-action="close-mobile-drawer" aria-label="Close drawer">&times;</button>
        </div>
      </div>
      <div class="drawer-tabs" role="tablist">
        <button type="button" class="drawer-tab ${tab === 'timeline' ? 'active' : ''}" role="tab" aria-selected="${tab === 'timeline'}" data-action="tab-timeline">Timeline (${legs.length})</button>
        <button type="button" class="drawer-tab ${tab === 'editor' ? 'active' : ''}" role="tab" aria-selected="${tab === 'editor'}" data-action="tab-editor">Leg Editor</button>
      </div>
    `;

    let bodyHtml = '';

    if (tab === 'timeline') {
      const fullTrip = callbacks.getUnfilteredTrip?.() || activeTrip;
      const allLegs = fullTrip?.legs || [];
      const availableYears = callbacks.getAvailableYears?.() || [];
      const filter = state.timelineFilter || { year: 'all', startDate: '', endDate: '', eventLegId: 'all' };
      const hasActiveFilter =
        filter.year !== 'all' || Boolean(filter.startDate) || Boolean(filter.endDate) || Boolean(filter.legIds) || filter.eventLegId !== 'all';

      const yearPillsHtml = ['all', ...availableYears]
        .map((y) => {
          const active = String(filter.year) === String(y);
          return `<button type="button" class="filter-year-pill ${active ? 'active' : ''}" data-filter-year="${escapeHtml(y)}">${y === 'all' ? 'Semua' : escapeHtml(y)}</button>`;
        })
        .join('');

      const eventOptsHtml = [
        `<option value="all"${filter.eventLegId === 'all' ? ' selected' : ''}>Semua Event (${allLegs.length})</option>`,
        ...allLegs.map(
          (l, idx) =>
            `<option value="${escapeHtml(l.id)}"${filter.eventLegId === l.id ? ' selected' : ''}>#${idx + 1} ${escapeHtml(l.fromName)} → ${escapeHtml(l.toName)}</option>`
        )
      ].join('');

      const filterBarHtml = `
        <div class="timeline-filter-bar" aria-label="Filter Timeline">
          <div class="filter-year-row">
            <span class="filter-label">Tahun:</span>
            <div class="filter-year-pills">${yearPillsHtml}</div>
            ${hasActiveFilter ? `<button type="button" class="btn btn-xs btn-ghost" data-action="reset-filter">Reset</button>` : ''}
          </div>
          <div class="filter-event-row">
            <select class="filter-select" data-filter-field="eventLegId" aria-label="Pilih Event">${eventOptsHtml}</select>
            <input type="date" class="filter-date" data-filter-field="startDate" value="${escapeHtml(filter.startDate || '')}" title="Tanggal Mulai" aria-label="Tanggal Mulai" />
            <input type="date" class="filter-date" data-filter-field="endDate" value="${escapeHtml(filter.endDate || '')}" title="Tanggal Akhir" aria-label="Tanggal Akhir" />
          </div>
        </div>
      `;

      if (legs.length === 0) {
        bodyHtml = `${filterBarHtml}<div class="drawer-scroll"><p style="color:var(--text-secondary)">Tidak ada segmen yang cocok dengan filter ini. Klik <strong>Reset</strong> atau ubah tahun/tanggal.</p></div>`;
      } else {
        const scopeKey = `${activeTrip?.id || ''}|${filter.year}|${filter.startDate}|${filter.endDate}|${filter.eventLegId}`;
        if (scopeKey !== lastScopeKey) {
          visibleLimit = 40;
          lastScopeKey = scopeKey;
        }
        const visibleLegs = legs.slice(0, visibleLimit);
        const remainingCount = Math.max(0, legs.length - visibleLegs.length);
        const cardsHtml = visibleLegs
          .map((leg, index) => {
            const meta = VEHICLE_META[leg.vehicle] || VEHICLE_META.car;
            const isSelected = activeLeg && leg.id === activeLeg.id;
            const isEdited = leg.autoDetectedVehicle && leg.vehicle !== leg.autoDetectedVehicle;
            const pillsHtml = VEHICLE_ORDER.map((vKey) => {
              const vMeta = VEHICLE_META[vKey] || VEHICLE_META.car;
              const selected = leg.vehicle === vKey;
              return `<button type="button" class="quick-v-pill ${selected ? 'selected' : ''}" style="${selected ? `color:${vMeta.color};border-color:${vMeta.color}` : ''}" data-quick-vehicle="${vKey}" data-leg-id="${escapeHtml(leg.id)}" title="Switch to ${escapeHtml(vMeta.label)}">${getVehicleSvg(vKey, 12, selected ? vMeta.color : '#94a3b8')}<span>${escapeHtml(vMeta.label)}</span></button>`;
            }).join('');

            return `
              <article class="leg-card ${isSelected ? 'active' : ''}" data-leg-id="${escapeHtml(leg.id)}">
                <div class="leg-card-top">
                  <div class="leg-card-route" title="${escapeHtml(leg.fromName)} → ${escapeHtml(leg.toName)}">
                    <span style="color:var(--text-muted); margin-right:4px;">#${index + 1}</span>${escapeHtml(leg.fromName)} &rarr; ${escapeHtml(leg.toName)}
                  </div>
                  <div class="leg-badge-row">
                    <span class="vehicle-chip" style="color:${meta.color}; background:${meta.glowColor || 'rgba(56,189,248,0.12)'}">
                      ${getVehicleSvg(leg.vehicle, 12, meta.color)}
                      <span>${escapeHtml(meta.label)}</span>
                    </span>
                    ${
                      isEdited
                        ? `<span class="edited-tag" title="Auto-detected: ${escapeHtml(leg.autoDetectedVehicle)}">Edited</span>`
                        : `<span class="auto-tag" title="Auto-detected from ${escapeHtml(leg.googleActivityType || 'kinematics')}">Auto</span>`
                    }
                  </div>
                </div>
                <div class="leg-card-meta">
                  <span>${formatClockTime(leg.startTime)} – ${formatClockTime(leg.endTime)} (${formatDuration(leg.durationMs)})</span>
                  <span>${formatDistance(leg.distanceMeters)} &bull; ${Math.round(leg.avgSpeedKmh || 0)} km/h</span>
                </div>
                <div class="quick-vehicle-strip" aria-label="Quick vehicle switcher">
                  ${pillsHtml}
                  <button type="button" class="btn btn-xs btn-ghost" style="margin-left:auto;" data-action="open-leg-editor" data-leg-id="${escapeHtml(leg.id)}">Edit</button>
                </div>
              </article>
            `;
          })
          .join('');
        const loadMoreHtml =
          remainingCount > 0
            ? `<div style="padding:10px 0 6px; text-align:center;"><button type="button" class="btn btn-ghost btn-sm" data-action="load-more-legs">Tampilkan ${Math.min(40, remainingCount)} lagi (${remainingCount} tersisa)</button></div>`
            : '';
        bodyHtml = `${filterBarHtml}<div class="drawer-scroll">${cardsHtml}${loadMoreHtml}</div>`;
      }
    } else {
      if (!activeLeg) {
        bodyHtml = `<div class="drawer-scroll"><p style="color:var(--text-secondary)">Select a leg first to edit its details and route waypoints.</p></div>`;
      } else {
        const legIdx = legs.findIndex((l) => l.id === activeLeg.id);
        const canMergeNext = legIdx >= 0 && legIdx < legs.length - 1;
        const canDeleteLeg = legs.length > 1;
        const isEditingOnMap = state.editMode.enabled && state.editMode.legId === activeLeg.id;

        const vehicleOptions = VEHICLE_ORDER.map((vKey) => {
          const vMeta = VEHICLE_META[vKey] || VEHICLE_META.car;
          return `<option value="${vKey}" ${activeLeg.vehicle === vKey ? 'selected' : ''}>${escapeHtml(vMeta.label)}</option>`;
        }).join('');

        const wpRows = activeLeg.waypoints
          .map(
            (wp, idx) => `
            <div class="waypoint-row">
              <span class="waypoint-idx">${idx + 1}</span>
              <div class="waypoint-coords" title="${wp.lat.toFixed(5)}, ${wp.lng.toFixed(5)}">
                ${wp.label ? `<strong>${escapeHtml(wp.label)}</strong> &bull; ` : ''}${wp.lat.toFixed(4)}, ${wp.lng.toFixed(4)}
              </div>
              <button type="button" class="btn btn-xs btn-ghost" data-action="delete-waypoint" data-leg-id="${escapeHtml(activeLeg.id)}" data-wp-index="${idx}" ${activeLeg.waypoints.length <= 2 ? 'disabled' : ''} title="Delete Waypoint">&times;</button>
            </div>
          `
          )
          .join('');

        bodyHtml = `
          <div class="drawer-scroll">
            <div class="editor-section">
              <button type="button" id="btn-edit-route-map" class="btn ${isEditingOnMap ? 'btn-accent' : 'btn-primary'}" data-action="toggle-map-edit" data-leg-id="${escapeHtml(activeLeg.id)}">
                ${isEditingOnMap ? 'Stop Editing Route on Map' : 'Edit Route on Map (Drag / Click)'}
              </button>
              <button type="button" id="btn-resolve-names" class="btn btn-ghost btn-xs" style="margin-top:6px;" data-action="resolve-place-names" data-leg-id="${escapeHtml(activeLeg.id)}">
                &#128205; Cari Nama Tempat Otomatis (Online)
              </button>

              <div class="field-group">
                <label class="field-label" for="edit-leg-title">Leg Title</label>
                <input id="edit-leg-title" class="field-input" type="text" data-field="title" data-leg-id="${escapeHtml(activeLeg.id)}" value="${escapeHtml(activeLeg.title)}" />
              </div>

              <div class="field-row">
                <div class="field-group">
                  <label class="field-label" for="edit-leg-from">Origin Name</label>
                  <input id="edit-leg-from" class="field-input" type="text" data-field="fromName" data-leg-id="${escapeHtml(activeLeg.id)}" value="${escapeHtml(activeLeg.fromName)}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="edit-leg-to">Destination Name</label>
                  <input id="edit-leg-to" class="field-input" type="text" data-field="toName" data-leg-id="${escapeHtml(activeLeg.id)}" value="${escapeHtml(activeLeg.toName)}" />
                </div>
              </div>

              <div class="field-row">
                <div class="field-group">
                  <label class="field-label" for="edit-leg-vehicle">Vehicle Mode</label>
                  <select id="edit-leg-vehicle" class="field-select" data-field="vehicle" data-leg-id="${escapeHtml(activeLeg.id)}">${vehicleOptions}</select>
                </div>
                <div class="field-group">
                  <label class="field-label">Metrics (Auto)</label>
                  <div class="field-input tabular" style="opacity:0.85">${formatDistance(activeLeg.distanceMeters)} &bull; ${Math.round(activeLeg.avgSpeedKmh || 0)} km/h</div>
                </div>
              </div>

              <div class="field-row">
                <div class="field-group">
                  <label class="field-label" for="edit-leg-start">Start Time</label>
                  <input id="edit-leg-start" class="field-input" type="datetime-local" data-field="startTime" data-leg-id="${escapeHtml(activeLeg.id)}" value="${toLocalDatetimeValue(activeLeg.startTime)}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="edit-leg-end">End Time</label>
                  <input id="edit-leg-end" class="field-input" type="datetime-local" data-field="endTime" data-leg-id="${escapeHtml(activeLeg.id)}" value="${toLocalDatetimeValue(activeLeg.endTime)}" />
                </div>
              </div>

              <div class="field-group">
                <label class="field-label" for="edit-leg-notes">Flight / Route Notes</label>
                <textarea id="edit-leg-notes" class="field-textarea" data-field="notes" data-leg-id="${escapeHtml(activeLeg.id)}" placeholder="Seat, flight number, train line, or notes...">${escapeHtml(activeLeg.notes)}</textarea>
              </div>

              <div class="field-group">
                <span class="field-label">Waypoints (${activeLeg.waypoints.length})</span>
                <div class="waypoint-list">${wpRows}</div>
              </div>

              <div class="editor-actions-grid">
                <button type="button" class="btn btn-sm btn-ghost" data-action="split-leg" data-leg-id="${escapeHtml(activeLeg.id)}">Split Leg</button>
                <button type="button" class="btn btn-sm btn-ghost" data-action="merge-leg" data-leg-id="${escapeHtml(activeLeg.id)}" ${canMergeNext ? '' : 'disabled'}>Merge Next</button>
                <button type="button" class="btn btn-sm btn-accent" data-action="add-leg">+ New Leg</button>
                <button type="button" class="btn btn-sm btn-danger" data-action="delete-leg" data-leg-id="${escapeHtml(activeLeg.id)}" ${canDeleteLeg ? '' : 'disabled'}>Delete Leg</button>
              </div>
            </div>
          </div>
        `;
      }
    }

    rootEl.innerHTML = headerHtml + bodyHtml;
  }

  return { render };
}
