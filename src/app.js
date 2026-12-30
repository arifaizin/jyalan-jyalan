import { VEHICLE_META } from './parsers/vehicleClassifier.js';
import { SAMPLE_TRIPS, SAMPLE_GOOGLE_TAKEOUT_JSON } from './data/sampleTrips.js';
import { parseLocationExportAsync } from './parsers/parseAsync.js';
import { sampleLegAtProgress } from './map/geoMath.js';
import { FlightyMapCanvas } from './map/mapCanvas.js';
import { createTripStore } from './state/tripStore.js';
import {
  createPlaybackHud,
  escapeHtml,
  mapGlobalProgressToLeg
} from './ui/playbackHud.js';
import { createTimelinePanel } from './ui/timelinePanel.js';
import { createImportAndStatsModal } from './ui/importAndStats.js';
import { createExportVideoModal } from './ui/exportModal.js';
import { createStoryPickerModal } from './ui/storyPickerModal.js';

function getLegBasePlaybackMs(leg, totalLegs = 1) {
  // Adaptive pacing so a full year (tens/hundreds of legs) plays smoothly in ~40-55s at 1x
  if (totalLegs >= 120) return Math.max(180, Math.min(750, 48000 / totalLegs));
  if (totalLegs >= 30) return Math.max(450, Math.min(1800, 42000 / totalLegs));
  if (totalLegs >= 10) return Math.max(1100, Math.min(4000, 32000 / totalLegs));
  const realMs = Number.isFinite(leg?.durationMs) && leg.durationMs > 0 ? leg.durationMs : 15 * 60 * 1000;
  return Math.max(4000, Math.min(20000, realMs / 240));
}

function cloneForMap(trip) {
  if (!trip) return null;
  return typeof structuredClone === 'function' ? structuredClone(trip) : JSON.parse(JSON.stringify(trip));
}

function showToast(hostEl, message) {
  if (!hostEl) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  hostEl.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 2600);
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch {
    // Graceful no-op in unsupported or restricted environments
  }
}

async function bootstrap() {
  const landingViewEl = document.getElementById('landing-view');
  const appShellEl = document.getElementById('app-shell');
  const btnBackLanding = document.getElementById('btn-back-landing');
  const btnLandingStudio = document.getElementById('btn-landing-studio');
  const btnLandingOpenStudio = document.getElementById('btn-landing-open-studio');
  const landingDropzone = document.getElementById('landing-dropzone');
  const landingFileInput = document.getElementById('landing-file-input');

  const tripSelectorEl = document.getElementById('trip-selector');
  const mapContainerEl = document.getElementById('map-container');
  const hudEl = document.getElementById('telemetry-hud');
  const dockEl = document.getElementById('playback-dock');
  const timelineRootEl = document.getElementById('timeline-panel-root');
  const timelineDrawerEl = document.getElementById('timeline-drawer');
  const modalBackdropEl = document.getElementById('modal-backdrop');
  const modalContainerEl = document.getElementById('modal-container');
  const toastHostEl = document.getElementById('toast-host');

  const btnImport = document.getElementById('btn-import');
  const btnStats = document.getElementById('btn-stats');
  const btnExportVideo = document.getElementById('btn-export-video');
  const btnExportJson = document.getElementById('btn-export-json');
  const exportModalHostEl = document.getElementById('export-modal-host');
  const storyModalHostEl = document.getElementById('story-modal-host');
  const btnInstallPwa = document.getElementById('btn-install-pwa');
  const btnToggleDrawer = document.getElementById('btn-toggle-drawer');
  const drawerDragHandle = document.getElementById('drawer-drag-handle');

  const btnFitBounds = document.getElementById('btn-fit-bounds');
  const btnZoomIn = document.getElementById('btn-zoom-in');
  const btnZoomOut = document.getElementById('btn-zoom-out');
  const btnFollowCamera = document.getElementById('btn-follow-camera');
  const btnToggleTiles = document.getElementById('btn-toggle-tiles');
  const btnToggleTheme = document.getElementById('btn-toggle-theme');
  const btnToggleHeatmap = document.getElementById('btn-toggle-heatmap');
  const btnToggleVehicleMode = document.getElementById('btn-toggle-vehicle-mode');
  const btnToggleLabels = document.getElementById('btn-toggle-labels');
  const btnToggleCompass = document.getElementById('btn-toggle-compass');

  const editBannerEl = document.getElementById('map-edit-banner');
  const btnAddWpMode = document.getElementById('btn-add-wp-mode');
  const btnDoneMapEdit = document.getElementById('btn-done-map-edit');

  const store = createTripStore();

  const map = new FlightyMapCanvas(mapContainerEl, {
    onWaypointEdit(legId, updatedWaypoints) {
      store.updateLegWaypoints(legId, updatedWaypoints);
    },
    onLegSelect(legId) {
      store.selectLeg(legId, { resetProgress: true });
    }
  });

  function getCurrentPlaybackSample() {
    const trip = store.getFilteredTrip();
    if (!trip || !trip.legs.length) return null;
    const leg = trip.legs.find((l) => l.id === store.state.playback.currentLegId) || trip.legs[0];
    if (!leg) return null;
    return {
      leg,
      sample: sampleLegAtProgress(leg, store.state.playback.progress01)
    };
  }

  function computeDynamicZoom(leg, progress01) {
    if (!leg) return undefined;
    const distKm = (leg.distanceMeters || 0) / 1000;
    if (leg.vehicle === 'plane' || distKm > 250) {
      const midArc = Math.sin(Math.PI * Math.max(0, Math.min(1, progress01)));
      const cruiseZoom = distKm > 1500 ? 4.4 : distKm > 600 ? 5.6 : 6.8;
      return 10.2 - midArc * (10.2 - cruiseZoom);
    }
    if (distKm > 40) {
      const midArc = Math.sin(Math.PI * Math.max(0, Math.min(1, progress01)));
      return 11.2 - midArc * 2.0;
    }
    return distKm > 5 ? 12.2 : 13.2;
  }

  function syncMapPlaybackOnly() {
    const trip = store.getFilteredTrip();
    const pb = store.state.playback;
    const res = getCurrentPlaybackSample();
    if (res) {
      map.setPlaybackState({
        progress: pb.progress01,
        currentLegId: res.leg.id,
        position: { lat: res.sample.lat, lng: res.sample.lng },
        headingDeg: res.sample.headingDeg,
        vehicle: res.leg.vehicle,
        isPlaying: pb.isPlaying,
        followCamera: pb.followCamera,
        targetZoom: pb.isPlaying && pb.followCamera ? computeDynamicZoom(res.leg, pb.progress01) : undefined
      });
      hud.update(trip, pb, res.sample);
    } else {
      map.setPlaybackState({
        progress: 0,
        currentLegId: null,
        position: null,
        headingDeg: 0,
        vehicle: 'plane',
        isPlaying: false,
        followCamera: pb.followCamera
      });
      hud.update(trip, pb, null);
    }
  }

  function stepLeg(delta) {
    const trip = store.getFilteredTrip();
    if (!trip || !trip.legs.length) return;
    const idx = Math.max(0, trip.legs.findIndex((l) => l.id === store.state.playback.currentLegId));
    const nextIdx = Math.min(trip.legs.length - 1, Math.max(0, idx + delta));
    const targetLeg = trip.legs[nextIdx];
    if (targetLeg) {
      store.selectLeg(targetLeg.id, { resetProgress: true });
      map.focusLeg(targetLeg.id);
    }
  }

  function togglePlay() {
    const trip = store.getFilteredTrip();
    if (!trip || !trip.legs.length) return;
    const pb = store.state.playback;
    if (!pb.isPlaying && pb.progress01 >= 0.999) {
      const firstOrCurrent = pb.currentLegId || trip.legs[0].id;
      const isLast = firstOrCurrent === trip.legs[trip.legs.length - 1].id;
      if (isLast) {
        store.selectLeg(trip.legs[0].id, { resetProgress: true });
      } else {
        store.setPlayback({ progress01: 0 });
      }
    }
    store.setPlayback({ isPlaying: !store.state.playback.isPlaying });
  }

  const hud = createPlaybackHud({
    hudEl,
    dockEl,
    callbacks: {
      onTogglePlay: togglePlay,
      onPrevLeg() {
        stepLeg(-1);
      },
      onNextLeg() {
        stepLeg(1);
      },
      onSpeedChange(speed) {
        store.setPlayback({ speedMultiplier: speed });
      },
      onToggleAutoNext() {
        store.setPlayback({ autoPlayNext: !store.state.playback.autoPlayNext });
      },
      onSeekGlobal(global01) {
        const trip = store.getFilteredTrip();
        if (!trip || !trip.legs.length) return;
        const mapped = mapGlobalProgressToLeg(trip.legs, global01);
        if (mapped.legId) {
          store.setPlayback(
            {
              currentLegId: mapped.legId,
              progress01: mapped.progress01
            },
            { silent: true }
          );
          if (store.state.activeLegId !== mapped.legId) {
            store.state.activeLegId = mapped.legId;
            timeline.render(store.state, trip, store.getActiveLeg());
          }
          syncMapPlaybackOnly();
        }
      }
    }
  });

  const timeline = createTimelinePanel({
    rootEl: timelineRootEl,
    callbacks: {
      onSwitchTab(tab) {
        store.setUi({ drawerTab: tab });
      },
      onSelectLeg(legId) {
        store.selectLeg(legId, { resetProgress: true });
        map.focusLeg(legId);
      },
      onSetVehicle(legId, vehicle) {
        if (store.setLegVehicle(legId, vehicle)) {
          showToast(toastHostEl, `Updated mode to ${vehicle}`);
        }
      },
      onUpdateLegFields(legId, patch) {
        store.updateLegFields(legId, patch);
      },
      onToggleMapEdit(legId) {
        const isSame = store.state.editMode.enabled && store.state.editMode.legId === legId;
        store.setEditMode({
          enabled: !isSame,
          legId: !isSame ? legId : null,
          addPointMode: true
        });
        if (!isSame) {
          store.setPlayback({ isPlaying: false });
          map.focusLeg(legId);
        }
      },
      onSplitLeg(legId) {
        if (store.splitLegAtMidpoint(legId)) {
          showToast(toastHostEl, 'Split leg at midpoint');
        }
      },
      onMergeLeg(legId) {
        if (store.mergeLegWithNext(legId)) {
          showToast(toastHostEl, 'Merged with next leg');
        }
      },
      onAddLeg() {
        const newId = store.addCustomLeg();
        if (newId) {
          store.setUi({ drawerTab: 'editor' });
          map.focusLeg(newId);
          showToast(toastHostEl, 'Added new custom leg');
        }
      },
      onDeleteLeg(legId) {
        if (store.deleteLeg(legId)) {
          showToast(toastHostEl, 'Deleted leg');
        }
      },
      onDeleteWaypoint(legId, wpIdx) {
        store.deleteLegWaypoint(legId, wpIdx);
      },
      onUndo() {
        if (store.undo()) {
          showToast(toastHostEl, 'Undid last edit');
        }
      },
      onCloseMobileDrawer() {
        store.setUi({ mobileDrawerOpen: false });
      },
      getUnfilteredTrip() {
        return store.getActiveTrip();
      },
      getAvailableYears() {
        return store.getAvailableYears();
      },
      onSetTimelineFilter(patch) {
        store.setTimelineFilter(patch);
      },
      onRequestRerender() {
        timeline.render(store.state, store.getFilteredTrip(), store.getActiveLeg());
      },
      async onResolvePlaceNames(legId) {
        const trip = store.getActiveTrip();
        const leg = trip?.legs?.find((l) => l.id === legId);
        if (!leg || !leg.waypoints?.length) return;
        const first = leg.waypoints[0];
        const last = leg.waypoints[leg.waypoints.length - 1];
        showToast(toastHostEl, 'Mencari nama tempat dari koordinat...');
        const reverse = async (pt) => {
          const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(pt.lat)}&lon=${encodeURIComponent(pt.lng)}&zoom=12&accept-language=id,en`;
          const res = await fetch(url);
          if (!res.ok) return '';
          const data = await res.json();
          const addr = data?.address || {};
          return (
            addr.aeroway ||
            addr.city ||
            addr.town ||
            addr.county ||
            addr.state_district ||
            addr.state ||
            data?.name ||
            ''
          );
        };
        try {
          const [fromRes, toRes] = await Promise.all([reverse(first), reverse(last)]);
          const nextFrom = fromRes || leg.fromName;
          const nextTo = toRes || leg.toName;
          const vLabel = VEHICLE_META[leg.vehicle]?.label || 'Trip';
          store.updateLegFields(legId, {
            fromName: nextFrom,
            toName: nextTo,
            title: `${vLabel}: ${nextFrom} → ${nextTo}`
          });
          showToast(toastHostEl, `Diperbarui: ${nextFrom} → ${nextTo}`);
        } catch {
          showToast(toastHostEl, 'Gagal mencari nama tempat (cek koneksi internet)');
        }
      }
    }
  });

  const storyPicker = createStoryPickerModal({ modalHost: storyModalHostEl });

  const modals = createImportAndStatsModal({
    backdropEl: modalBackdropEl,
    containerEl: modalContainerEl,
    callbacks: {
      onImportTrips(trips) {
        const added = store.addImportedTrips(trips, { replace: true });
        if (added.length > 0) {
          store.setTimelineFilter({ year: 'all', startDate: '', endDate: '', eventLegId: 'all' });
          map.fitTripBounds();
          showToast(toastHostEl, `Imported ${added.length} trip(s) (data lama diganti)`);
        }
        return added;
      }
    }
  });

  function renderTripSelector() {
    const activeId = store.state.activeTripId;
    tripSelectorEl.innerHTML = store.state.trips
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}" ${t.id === activeId ? 'selected' : ''}>${escapeHtml(t.name)} (${t.legs.length} legs)</option>`
      )
      .join('');
  }

  function syncAll(reason = 'update') {
    const activeTrip = store.getFilteredTrip();
    const activeLeg = store.getActiveLeg();
    const pb = store.state.playback;
    const em = store.state.editMode;

    renderTripSelector();

    // Avoid wiping active drag state inside mapCanvas while pointer dragging a handle
    const isActivelyDraggingHandle = Boolean(map._draggingHandle);
    if (!isActivelyDraggingHandle && reason !== 'playback' && reason !== 'ui') {
      map.setTrip(cloneForMap(activeTrip));
    }

    map.setActiveLeg(activeLeg?.id || null);
    map.setEditMode(em.enabled, em.legId, em.addPointMode);
    map.setTileLayerEnabled(pb.tilesEnabled);

    btnFollowCamera.classList.toggle('active', pb.followCamera);
    btnFollowCamera.setAttribute('aria-pressed', String(pb.followCamera));
    btnToggleTiles.classList.toggle('active', pb.tilesEnabled);
    btnToggleTiles.setAttribute('aria-pressed', String(pb.tilesEnabled));

    editBannerEl.classList.toggle('hidden', !em.enabled);
    btnAddWpMode.classList.toggle('btn-accent', em.addPointMode);
    btnAddWpMode.classList.toggle('btn-ghost', !em.addPointMode);
    btnAddWpMode.setAttribute('aria-pressed', String(em.addPointMode));

    timelineDrawerEl.classList.toggle('mobile-open', Boolean(store.state.ui.mobileDrawerOpen));
    btnToggleDrawer.setAttribute('aria-expanded', String(Boolean(store.state.ui.mobileDrawerOpen)));

    timeline.render(store.state, activeTrip, activeLeg);
    syncMapPlaybackOnly();

    if (reason === 'init' || reason === 'trip-select' || reason === 'import' || reason === 'filter') {
      map.fitTripBounds();
    }
  }

  store.subscribe((_state, reason) => {
    syncAll(reason);
  });

  // Topbar & Map Controls Wiring
  tripSelectorEl.addEventListener('change', () => {
    store.selectTrip(tripSelectorEl.value);
  });

  const exportModal = createExportVideoModal({
    modalHost: exportModalHostEl,
    store,
    showToast: (msg) => showToast(toastHostEl, msg)
  });

  btnImport.addEventListener('click', () => modals.openImport());
  btnStats.addEventListener('click', () => modals.openStats(store.state.trips, store.getActiveTrip()));
  btnExportVideo?.addEventListener('click', () => exportModal.open());

  btnExportJson.addEventListener('click', () => {
    const payload = {
      format: 'flighty-pwa',
      exportedAt: new Date().toISOString(),
      trips: store.state.trips
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jyalan-jyalan-trips-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(toastHostEl, 'Exported trips JSON');
  });

  btnToggleDrawer.addEventListener('click', () => {
    store.setUi({ mobileDrawerOpen: !store.state.ui.mobileDrawerOpen });
  });

  drawerDragHandle.addEventListener('click', () => {
    store.setUi({ mobileDrawerOpen: !store.state.ui.mobileDrawerOpen });
  });

  btnFitBounds.addEventListener('click', () => map.fitTripBounds());
  btnZoomIn.addEventListener('click', () => map.zoomIn());
  btnZoomOut.addEventListener('click', () => map.zoomOut());
  btnFollowCamera.addEventListener('click', () => {
    store.setPlayback({ followCamera: !store.state.playback.followCamera });
  });
  btnToggleTiles.addEventListener('click', () => {
    const next = !store.state.playback.tilesEnabled;
    store.setPlayback({ tilesEnabled: next });
    showToast(toastHostEl, next ? 'OpenStreetMap enabled (when online)' : 'Offline vector mode');
  });

  // Visual Layer Toggles (Light/Dark, Heatmap, Dot/Vehicle, Labels, Compass)
  const syncLayerChip = (btn, active, onLabel, offLabel) => {
    if (!btn) return;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    if (onLabel && offLabel) btn.textContent = active ? onLabel : offLabel;
  };
  btnToggleTheme?.addEventListener('click', () => {
    const nextLight = map.viewOptions.theme !== 'light';
    map.setViewOptions({ theme: nextLight ? 'light' : 'dark' });
    syncLayerChip(btnToggleTheme, nextLight, 'Light', 'Dark');
  });
  btnToggleHeatmap?.addEventListener('click', () => {
    const next = !map.viewOptions.showHeatmap;
    map.setViewOptions({ showHeatmap: next });
    syncLayerChip(btnToggleHeatmap, next);
  });
  btnToggleVehicleMode?.addEventListener('click', () => {
    const nextVehicle = !map.viewOptions.showVehicleIcon;
    map.setViewOptions({ showVehicleIcon: nextVehicle });
    syncLayerChip(btnToggleVehicleMode, nextVehicle, 'Vehicle', 'Dot');
  });
  btnToggleLabels?.addEventListener('click', () => {
    const next = !map.viewOptions.showLabels;
    map.setViewOptions({ showLabels: next });
    syncLayerChip(btnToggleLabels, next);
  });
  btnToggleCompass?.addEventListener('click', () => {
    const next = !map.viewOptions.showCompass;
    map.setViewOptions({ showCompass: next });
    syncLayerChip(btnToggleCompass, next);
  });

  btnAddWpMode.addEventListener('click', () => {
    store.setEditMode({ addPointMode: !store.state.editMode.addPointMode });
  });
  btnDoneMapEdit.addEventListener('click', () => {
    store.setEditMode({ enabled: false, legId: null });
  });

  // PWA Install Prompt
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    btnInstallPwa.classList.remove('hidden');
  });

  btnInstallPwa.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try {
      await deferredPrompt.userChoice;
    } catch {
      // ignore
    }
    deferredPrompt = null;
    btnInstallPwa.classList.add('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    btnInstallPwa.classList.add('hidden');
    showToast(toastHostEl, 'Jyalan-Jyalan installed as PWA');
  });

  // Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      if (exportModalHostEl && !exportModalHostEl.classList.contains('hidden')) {
        exportModal.close();
        return;
      }
      if (!modalBackdropEl.classList.contains('hidden')) {
        modals.close();
        return;
      }
      if (store.state.editMode.enabled) {
        store.setEditMode({ enabled: false, legId: null });
        return;
      }
    }

    if (isTyping || !modalBackdropEl.classList.contains('hidden')) return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (e.shiftKey || store.state.playback.progress01 <= 0.02) {
        stepLeg(-1);
      } else {
        store.setPlayback(
          { progress01: Math.max(0, store.state.playback.progress01 - 0.08) },
          { silent: true }
        );
        syncMapPlaybackOnly();
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.shiftKey || store.state.playback.progress01 >= 0.98) {
        stepLeg(1);
      } else {
        store.setPlayback(
          { progress01: Math.min(1, store.state.playback.progress01 + 0.08) },
          { silent: true }
        );
        syncMapPlaybackOnly();
      }
    } else if (e.key === 'f' || e.key === 'F') {
      map.fitTripBounds();
    }
  });

  // Smooth requestAnimationFrame Playback Loop
  let lastFrameMs = performance.now();
  function animationLoop(nowMs) {
    const dtMs = Math.min(100, Math.max(0, nowMs - lastFrameMs));
    lastFrameMs = nowMs;

    const pb = store.state.playback;
    if (pb.isPlaying) {
      const trip = store.getFilteredTrip();
      const legs = trip?.legs || [];
      const legIdx = legs.findIndex((l) => l.id === pb.currentLegId);
      const leg = legIdx >= 0 ? legs[legIdx] : legs[0];

      if (leg) {
        const baseMs = getLegBasePlaybackMs(leg, legs.length);
        const deltaProgress = (dtMs * pb.speedMultiplier) / baseMs;
        let nextProgress = pb.progress01 + deltaProgress;

        if (nextProgress >= 1) {
          if (pb.autoPlayNext && legIdx >= 0 && legIdx < legs.length - 1) {
            const nextLeg = legs[legIdx + 1];
            store.setPlayback(
              { currentLegId: nextLeg.id, progress01: 0 },
              { silent: true }
            );
            store.state.activeLegId = nextLeg.id;
            map.setActiveLeg(nextLeg.id);
            timeline.render(store.state, trip, nextLeg);
          } else {
            store.setPlayback({ progress01: 1, isPlaying: false });
          }
        } else {
          store.setPlayback({ progress01: nextProgress }, { silent: true });
        }
        syncMapPlaybackOnly();
      } else {
        store.setPlayback({ isPlaying: false });
      }
    }

    requestAnimationFrame(animationLoop);
  }

  function enterStudio() {
    if (landingViewEl) landingViewEl.classList.add('hidden');
    if (appShellEl) appShellEl.classList.remove('hidden');
    map.resize();
    map.fitTripBounds();
    requestAnimationFrame(() => {
      map.resize();
      map.fitTripBounds();
      if (typeof map.render === 'function') map.render();
    });
  }

  function exitToLanding() {
    store.setPlayback({ isPlaying: false });
    if (appShellEl) appShellEl.classList.add('hidden');
    if (landingViewEl) landingViewEl.classList.remove('hidden');
  }

  async function handleLandingFile(file) {
    if (!file) return;
    storyPicker.showProgress(file.name, file.size);
    try {
      const parsed = await parseLocationExportAsync(file, file.name, {
        onProgress: (p) => storyPicker.updateProgress(p)
      });
      if (!parsed.trips || parsed.trips.length === 0) {
        storyPicker.showError('Tidak ada segmen lokasi yang ditemukan di file ini.');
        return;
      }
      storyPicker.updateProgress({ pct: 100, stage: 'Selesai! Membuka pilihan animasi...' });
      // Combine all imported segments from this file into one chronological timeline
      // so Year Recap (e.g. 2026), Trip Highlights, Top Month, and Custom Dates always match on the map.
      const combinedLegs = parsed.trips
        .flatMap((t) => t.legs || [])
        .sort((a, b) => Date.parse(a.startTime || 0) - Date.parse(b.startTime || 0));
      const unifiedTrips =
        parsed.trips.length > 1
          ? [
              {
                id: `imported-${Date.now().toString(36)}`,
                name: file.name.replace(/\.[^.]+$/, '') || 'Imported Timeline',
                sourceFormat: parsed.stats?.format || 'semantic',
                createdAt: new Date().toISOString(),
                legs: combinedLegs,
              },
            ]
          : parsed.trips;

      store.addImportedTrips(unifiedTrips, { replace: true });
      store.setTimelineFilter({ year: 'all', startDate: '', endDate: '', eventLegId: 'all' });

      setTimeout(() => {
        storyPicker.showPicker({
          fileName: file.name,
          trips: store.state.trips,
          stats: parsed.stats,
          onConfirm: (filterPatch, label) => {
            enterStudio();
            store.setTimelineFilter(filterPatch);
            store.setPlayback({ isPlaying: true, progress01: 0 });
            requestAnimationFrame(() => {
              map.resize();
              map.fitTripBounds();
              if (typeof map.render === 'function') map.render();
            });
            showToast(toastHostEl, `Memutar: ${label}`);
          },
          onChangeFile: () => {
            landingFileInput?.click();
          }
        });
      }, 220);
    } catch (err) {
      storyPicker.showError(err?.message || 'Gagal membaca file Google Location Export');
    }
  }

  btnBackLanding?.addEventListener('click', exitToLanding);
  btnLandingStudio?.addEventListener('click', enterStudio);
  btnLandingOpenStudio?.addEventListener('click', enterStudio);
  async function openSample(sampleId) {
    let sample = SAMPLE_TRIPS.find((t) => t.id === sampleId);
    if (!sample) {
      const parsed = await parseLocationExportAsync(new File([SAMPLE_GOOGLE_TAKEOUT_JSON], 'sample.json'), 'sample.json');
      sample = { ...parsed.trips[0], name: 'London → Amsterdam' };
    }
    // Importing a file replaces the bundled samples, so add this one back next to the user's trips
    const existing = store.state.trips.find((t) => t.id === sample.id || t.name === sample.name);
    if (existing) store.selectTrip(existing.id);
    else store.addImportedTrips([sample]);
    const trip = store.getActiveTrip();
    storyPicker.showPicker({
      fileName: trip.name,
      trips: [trip],
      stats: { totalPoints: trip.legs.reduce((n, l) => n + (l.waypoints?.length || 0), 0) },
      onConfirm: (filterPatch, label) => {
        enterStudio();
        store.setTimelineFilter(filterPatch);
        store.setPlayback({ isPlaying: true, progress01: 0 });
        requestAnimationFrame(() => {
          map.resize();
          map.fitTripBounds();
          if (typeof map.render === 'function') map.render();
        });
        showToast(toastHostEl, `Memutar: ${label}`);
      },
      onChangeFile: () => {
        landingFileInput?.click();
      }
    });
  }

  document.querySelectorAll('[data-sample]').forEach((btn) => {
    btn.addEventListener('click', () => openSample(btn.dataset.sample));
  });

  const carouselEl = document.getElementById('lp-carousel');
  document.querySelectorAll('[data-carousel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = carouselEl.firstElementChild.offsetWidth + 24;
      carouselEl.scrollBy({ left: step * Number(btn.dataset.carousel), behavior: 'smooth' });
    });
  });

  if (landingDropzone && landingFileInput) {
    landingDropzone.addEventListener('click', () => landingFileInput.click());
    landingDropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        landingFileInput.click();
      }
    });
    landingFileInput.addEventListener('change', () => {
      const f = landingFileInput.files?.[0];
      if (f) handleLandingFile(f);
      landingFileInput.value = '';
    });
    landingDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      landingDropzone.classList.add('dragover');
    });
    landingDropzone.addEventListener('dragleave', () => {
      landingDropzone.classList.remove('dragover');
    });
    landingDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      landingDropzone.classList.remove('dragover');
      const f = e.dataTransfer?.files?.[0];
      if (f) handleLandingFile(f);
    });
  }

  await store.init(SAMPLE_TRIPS);
  requestAnimationFrame(animationLoop);
  registerServiceWorker();

  window.__wayflight = { store, map, enterStudio, exitToLanding };
}

bootstrap();
