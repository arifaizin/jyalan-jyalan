import { escapeHtml, formatDistance } from './playbackHud.js';

function getAllLegs(trips) {
  const legs = [];
  for (const t of trips || []) {
    for (const l of t.legs || []) {
      legs.push(l);
    }
  }
  return legs.sort((a, b) => Date.parse(a.startTime || 0) - Date.parse(b.startTime || 0));
}

function formatShortDate(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

function formatMonthYear(year, monthIdx) {
  return new Date(year, monthIdx, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

/** "Jalan-Jalan 7–12 Nov 2026". Either date may be missing. */
function customTitle(start, end) {
  const format = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  const [from, to] = [start, end].map((day) => day && new Date(`${day}T00:00:00`));
  if (from && to) return `Jalan-Jalan ${from < to ? format.formatRange(from, to) : format.format(from)}`;
  return from ? `Jalan-Jalan Sejak ${format.format(from)}` : `Jalan-Jalan Sampai ${format.format(to)}`;
}

function formatDateInput(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function sumDistance(legs) {
  return legs.reduce((acc, l) => acc + (l.distanceMeters || 0), 0);
}

function buildMiniRouteSvg(legs, strokeColor = '#34d399', bgTint = 'rgba(52,211,153,0.12)') {
  const pts = [];
  for (const leg of legs || []) {
    const wps = leg.waypoints || [];
    if (wps.length >= 2) {
      pts.push(wps[0]);
      if (wps.length > 2) pts.push(wps[Math.floor(wps.length / 2)]);
      pts.push(wps[wps.length - 1]);
    }
  }
  if (pts.length < 2) {
    return `<div class="story-thumb" style="background:${bgTint}"><svg viewBox="0 0 64 52" width="56" height="46"><circle cx="32" cy="26" r="5" fill="${strokeColor}"/></svg></div>`;
  }

  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  for (const p of pts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const latSpan = Math.max(0.005, maxLat - minLat);
  const lngSpan = Math.max(0.005, maxLng - minLng);
  const pad = 8;
  const w = 64 - pad * 2;
  const h = 52 - pad * 2;

  const poly = pts
    .slice(0, 80)
    .map((p) => {
      const x = pad + ((p.lng - minLng) / lngSpan) * w;
      const y = pad + (1 - (p.lat - minLat) / latSpan) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return `<div class="story-thumb" style="background:${bgTint}">
    <svg viewBox="0 0 64 52" width="56" height="46" aria-hidden="true">
      <polyline points="${poly}" fill="none" stroke="${strokeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </div>`;
}

function computeFileSummary(allLegs) {
  let minMs = Infinity;
  let maxMs = -Infinity;
  const years = new Set();
  const daySet = new Set();

  for (const leg of allLegs) {
    const s = Date.parse(leg.startTime || leg.endTime);
    const e = Date.parse(leg.endTime || leg.startTime);
    if (Number.isFinite(s)) {
      if (s < minMs) minMs = s;
      const d = new Date(s);
      years.add(d.getFullYear());
      daySet.add(formatDateInput(s));
    }
    if (Number.isFinite(e) && e > maxMs) maxMs = e;
  }

  return {
    years: [...years].sort((a, b) => b - a),
    minMs: Number.isFinite(minMs) ? minMs : null,
    maxMs: Number.isFinite(maxMs) ? maxMs : null,
    uniqueDays: daySet.size,
  };
}

function buildYearStories(allLegs, year) {
  const yearLegs =
    year === 'all'
      ? allLegs
      : allLegs.filter((l) => {
          const d = new Date(l.startTime || l.endTime);
          return !Number.isNaN(d.getTime()) && d.getFullYear() === Number(year);
        });

  if (!yearLegs.length) return [];

  const firstMs = Date.parse(yearLegs[0].startTime);
  const lastMs = Date.parse(yearLegs[yearLegs.length - 1].endTime || yearLegs[yearLegs.length - 1].startTime);

  // 1. Year Recap
  const recap = {
    id: `recap-${year}`,
    title: year === 'all' ? 'Semua tahun' : `Setahun penuh ${year}`,
    subtitle: `${formatShortDate(firstMs)} – ${formatShortDate(lastMs)}`,
    distanceMeters: sumDistance(yearLegs),
    legs: yearLegs,
    filter: { year: String(year), startDate: '', endDate: '', eventLegId: 'all' },
    color: '#10b981',
    bgTint: 'rgba(16, 185, 129, 0.14)',
  };

  // 2. Trip Highlights (cluster separated by > 36h gaps, pick highest distance cluster)
  const clusters = [];
  let cur = [];
  for (const leg of yearLegs) {
    const s = Date.parse(leg.startTime);
    const prevEnd = cur.length ? Date.parse(cur[cur.length - 1].endTime || cur[cur.length - 1].startTime) : s;
    if (cur.length && Number.isFinite(s) && Number.isFinite(prevEnd) && s - prevEnd > 36 * 3600 * 1000) {
      clusters.push(cur);
      cur = [leg];
    } else {
      cur.push(leg);
    }
  }
  if (cur.length) clusters.push(cur);

  let bestCluster = clusters[0];
  let bestClusterDist = -1;
  for (const c of clusters) {
    const d = sumDistance(c);
    if (d > bestClusterDist) {
      bestClusterDist = d;
      bestCluster = c;
    }
  }
  const cStart = Date.parse(bestCluster[0].startTime);
  const cEnd = Date.parse(bestCluster[bestCluster.length - 1].endTime || bestCluster[bestCluster.length - 1].startTime);
  const tripHighlight = {
    id: `trip-${year}`,
    title: 'Perjalanan terjauh',
    videoTitle: `Perjalanan Terjauh ${year}`,
    subtitle: `${formatShortDate(cStart)} – ${formatShortDate(cEnd)}`,
    distanceMeters: bestClusterDist,
    legs: bestCluster,
    filter: {
      year: String(year),
      startDate: formatDateInput(cStart),
      endDate: formatDateInput(cEnd),
      eventLegId: 'all',
    },
    color: '#f59e0b',
    bgTint: 'rgba(245, 158, 11, 0.14)',
  };

  // 3. Top Month
  const byMonth = new Map();
  for (const leg of yearLegs) {
    const d = new Date(leg.startTime);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (!byMonth.has(key)) byMonth.set(key, { y: d.getFullYear(), m: d.getMonth(), legs: [] });
    byMonth.get(key).legs.push(leg);
  }
  let topM = null;
  let topMDist = -1;
  for (const item of byMonth.values()) {
    const d = sumDistance(item.legs);
    if (d > topMDist) {
      topMDist = d;
      topM = item;
    }
  }
  const topMonth = topM
    ? {
        id: `month-${year}`,
        title: 'Bulan tersibuk',
        videoTitle: `Jalan-Jalan ${formatMonthYear(topM.y, topM.m)}`,
        subtitle: formatMonthYear(topM.y, topM.m),
        distanceMeters: topMDist,
        legs: topM.legs,
        filter: {
          year: String(year),
          startDate: formatDateInput(new Date(topM.y, topM.m, 1).getTime()),
          endDate: formatDateInput(new Date(topM.y, topM.m + 1, 0).getTime()),
          eventLegId: 'all',
        },
        color: '#6366f1',
        bgTint: 'rgba(99, 102, 241, 0.15)',
      }
    : null;

  // 4. One Day (single day with largest distance)
  const byDay = new Map();
  for (const leg of yearLegs) {
    const key = formatDateInput(Date.parse(leg.startTime));
    if (!key) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(leg);
  }
  let bestDayKey = null;
  let bestDayLegs = [];
  let bestDayDist = -1;
  for (const [k, dLegs] of byDay.entries()) {
    const d = sumDistance(dLegs);
    if (d > bestDayDist) {
      bestDayDist = d;
      bestDayKey = k;
      bestDayLegs = dLegs;
    }
  }
  const oneDay = bestDayKey
    ? {
        id: `day-${year}`,
        title: 'Hari terjauh',
        videoTitle: `Hari Terjauh ${year}`,
        subtitle: new Date(`${bestDayKey}T00:00:00`).toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
        distanceMeters: bestDayDist,
        legs: bestDayLegs,
        filter: {
          year: String(year),
          startDate: bestDayKey,
          endDate: bestDayKey,
          eventLegId: 'all',
        },
        color: '#ff7f45',
        bgTint: 'rgba(255, 127, 69, 0.14)',
      }
    : null;

  return [recap, tripHighlight, topMonth, oneDay].filter(Boolean);
}

export function createStoryPickerModal({ modalHost }) {
  function close() {
    modalHost.classList.add('hidden');
    modalHost.innerHTML = '';
  }

  function showProgress(fileName, fileSizeBytes = 0) {
    const mb = fileSizeBytes ? `${(fileSizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';
    modalHost.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card story-modal-card" role="dialog" aria-modal="true" aria-label="Menganalisis Google Timeline">
          <div class="story-progress-view">
            <div class="story-spinner" aria-hidden="true"></div>
            <h3>Menganalisis Data Lokasi...</h3>
            <p class="story-progress-file">${escapeHtml(fileName)}${mb ? ` &bull; ${mb}` : ''}</p>
            <div class="progress-track" style="margin:14px 0 8px;">
              <div id="story-progress-fill" class="progress-fill" style="width:10%"></div>
            </div>
            <p id="story-progress-stage" class="story-progress-stage">Memulai Web Worker di background...</p>
          </div>
        </div>
      </div>
    `;
    modalHost.classList.remove('hidden');
  }

  function updateProgress({ pct, stage }) {
    const fill = modalHost.querySelector('#story-progress-fill');
    const text = modalHost.querySelector('#story-progress-stage');
    if (fill) fill.style.width = `${Math.max(5, Math.min(100, pct || 0))}%`;
    if (text && stage) text.textContent = stage;
  }

  function showError(message, onRetry) {
    modalHost.innerHTML = `
      <div class="modal-backdrop" id="story-backdrop">
        <div class="modal-card story-modal-card">
          <div class="story-progress-view">
            <h3 style="color:#f87171;">Gagal Memproses File</h3>
            <p class="story-progress-stage">${escapeHtml(message)}</p>
            <div style="margin-top:16px; display:flex; gap:8px; justify-content:center;">
              <button type="button" id="story-err-close" class="btn btn-primary">Tutup</button>
            </div>
          </div>
        </div>
      </div>
    `;
    modalHost.classList.remove('hidden');
    modalHost.querySelector('#story-err-close')?.addEventListener('click', () => {
      close();
      onRetry?.();
    });
  }

  function showPicker({ fileName, trips, stats, onConfirm, onChangeFile }) {
    const allLegs = getAllLegs(trips);
    const summary = computeFileSummary(allLegs);
    const availableYears = summary.years.length ? summary.years : [new Date().getFullYear()];
    let selectedYear = availableYears[0];
    let selectedStoryId = `recap-${selectedYear}`;
    let showCustomDates = false;
    let customStart = '';
    let customEnd = '';

    const rangeLabel =
      summary.minMs && summary.maxMs
        ? `${new Date(summary.minMs).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' })} – ${new Date(summary.maxMs).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' })}`
        : '';

    const today = new Date();
    const todayMMDD = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const onThisDayLegs = allLegs.filter((l) => String(l.startTime || '').slice(5, 10) === todayMMDD);

    function render() {
      const stories = buildYearStories(allLegs, selectedYear);
      if (!stories.some((s) => s.id === selectedStoryId) && stories.length) {
        selectedStoryId = stories[0].id;
      }
      const activeStory = stories.find((s) => s.id === selectedStoryId) || stories[0];

      const primaryYears = availableYears.slice(0, 3);
      const extraYears = availableYears.slice(3);

      const yearTabsHtml = [
        ...primaryYears.map(
          (y) => `<button type="button" class="story-year-tab ${Number(selectedYear) === y ? 'active' : ''}" data-story-year="${y}">${y}</button>`
        ),
        extraYears.length
          ? `<select class="story-year-more" id="story-more-years" aria-label="Tahun lainnya">
              <option value="">Lainnya ▼</option>
              ${extraYears.map((y) => `<option value="${y}" ${Number(selectedYear) === y ? 'selected' : ''}>${y}</option>`).join('')}
            </select>`
          : '',
      ].join('');

      const storyCardsHtml = stories
        .map(
          (st) => `
          <button type="button" class="story-card ${st.id === selectedStoryId ? 'selected' : ''}" data-story-id="${st.id}">
            ${buildMiniRouteSvg(st.legs, st.color, st.bgTint)}
            <div class="story-card-meta">
              <strong>${escapeHtml(st.title)}</strong>
              <span>${escapeHtml(st.subtitle)}</span>
              <small>${formatDistance(st.distanceMeters)} &bull; ${st.legs.length} perjalanan</small>
            </div>
            ${st.id === selectedStoryId ? '<span class="story-check" aria-hidden="true">✓</span>' : ''}
          </button>`
        )
        .join('');

      modalHost.innerHTML = `
        <div class="modal-backdrop" id="story-backdrop">
          <div class="modal-card story-modal-card story-picker-wide" role="dialog" aria-modal="true" aria-label="Pilih perjalanan">
            <div class="story-head-row">
              <h3>Mau kenang yang mana?</h3>
              <button type="button" class="icon-btn" id="btn-story-close" aria-label="Tutup">✕</button>
            </div>

            <div class="story-year-tabs">${yearTabsHtml}</div>

            <div class="story-grid">${storyCardsHtml}</div>

            <button type="button" class="btn btn-xs btn-ghost" id="btn-toggle-custom-dates" aria-expanded="${showCustomDates}">
              Pilih tanggal sendiri
            </button>

            ${
              showCustomDates
                ? `<div class="story-custom-dates">
                    <label>Dari <input type="date" id="story-start-date" class="filter-date" value="${escapeHtml(customStart)}" /></label>
                    <label>Sampai <input type="date" id="story-end-date" class="filter-date" value="${escapeHtml(customEnd)}" /></label>
                  </div>`
                : ''
            }

            <p class="story-summary-line">
              ${activeStory ? `${activeStory.legs.length} perjalanan, sekitar ${formatDistance(activeStory.distanceMeters)}` : ''}
            </p>

            <div class="story-bottom-section">
              <span class="story-subhead">Atau kenang yang lain</span>
              <div class="story-special-grid">
                <button type="button" class="story-special-card story-special-dark" id="btn-story-on-this-day" ${onThisDayLegs.length ? '' : 'disabled'}>
                  <div>
                    <strong>Hari ini, dulu</strong>
                    <span>${today.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} &bull; ${onThisDayLegs.length} perjalanan</span>
                  </div>
                  <span>&#8599;</span>
                </button>
                <button type="button" class="story-special-card story-special-warm" id="btn-story-life-in-motion">
                  <div>
                    <strong>Semua tahun</strong>
                    <span>${escapeHtml(rangeLabel)} &bull; ${summary.uniqueDays.toLocaleString('id-ID')} hari</span>
                  </div>
                  <span>&#8599;</span>
                </button>
              </div>
            </div>

            <div class="story-footer">
              <button type="button" class="btn btn-primary story-open-btn" id="btn-story-open-studio">
                Lihat Preview &rarr;
              </button>
            </div>

            <div class="story-file-pill">
              <span class="story-file-dot"></span>
              <div class="story-file-info">
                <strong>${escapeHtml(fileName || 'Timeline Google Location.json')}</strong>
                <span>${Number(stats?.totalPoints || allLegs.length).toLocaleString('id-ID')} titik &bull; ${escapeHtml(rangeLabel)}</span>
              </div>
              <button type="button" class="btn btn-xs btn-ghost" id="btn-story-change-file">Ganti File</button>
            </div>
          </div>
        </div>
      `;

      modalHost.querySelector('#btn-story-close')?.addEventListener('click', close);
      modalHost.querySelector('#btn-story-change-file')?.addEventListener('click', () => {
        close();
        onChangeFile?.();
      });
      modalHost.querySelector('#btn-toggle-custom-dates')?.addEventListener('click', () => {
        showCustomDates = !showCustomDates;
        render();
      });
      modalHost.querySelectorAll('[data-story-year]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedYear = Number(btn.dataset.storyYear);
          selectedStoryId = `recap-${selectedYear}`;
          render();
        });
      });
      modalHost.querySelector('#story-more-years')?.addEventListener('change', (e) => {
        if (e.target.value) {
          selectedYear = Number(e.target.value);
          selectedStoryId = `recap-${selectedYear}`;
          render();
        }
      });
      modalHost.querySelector('#story-start-date')?.addEventListener('change', (e) => {
        customStart = e.target.value;
      });
      modalHost.querySelector('#story-end-date')?.addEventListener('change', (e) => {
        customEnd = e.target.value;
      });
      modalHost.querySelectorAll('[data-story-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedStoryId = btn.dataset.storyId;
          render();
        });
        btn.addEventListener('dblclick', () => {
          const st = stories.find((s) => s.id === btn.dataset.storyId);
          if (st) {
            close();
            onConfirm?.({ ...st.filter, title: st.videoTitle });
          }
        });
      });

      modalHost.querySelector('#btn-story-on-this-day')?.addEventListener('click', () => {
        if (!onThisDayLegs.length) return;
        close();
        onConfirm?.(
          { year: 'all', startDate: '', endDate: '', eventLegId: onThisDayLegs[0].id, title: 'Hari Ini, Dulu' }
        );
      });

      modalHost.querySelector('#btn-story-life-in-motion')?.addEventListener('click', () => {
        close();
        onConfirm?.(
          { year: 'all', startDate: '', endDate: '', eventLegId: 'all', title: 'Semua Jalan-Jalanku' }
        );
      });

      modalHost.querySelector('#btn-story-open-studio')?.addEventListener('click', () => {
        if (showCustomDates && (customStart || customEnd)) {
          close();
          onConfirm?.(
            {
              year: 'all',
              startDate: customStart,
              endDate: customEnd,
              eventLegId: 'all',
              title: customTitle(customStart, customEnd),
            }
          );
          return;
        }
        const st = stories.find((s) => s.id === selectedStoryId) || stories[0];
        if (st) {
          close();
          onConfirm?.({ ...st.filter, title: st.videoTitle });
        }
      });
    }

    modalHost.classList.remove('hidden');
    render();
  }

  return { showProgress, updateProgress, showError, showPicker, close };
}
