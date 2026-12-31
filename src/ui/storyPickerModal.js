import { findOutings, hideFrequentPlaces } from '../export/journey.js';
import { haversineMeters } from '../map/geoMath.js';
import { placeNameAt } from '../map/placeNames.js';
import { escapeHtml } from './playbackHud.js';

const FAR_METERS = 150000; // nearer trips are often routine, so they wait behind "show all"
const ROWS_AT_FIRST = 6;

const formatKm = (meters) => `${Math.round(meters / 1000).toLocaleString('id-ID')} km`;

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

/**
 * This calendar day in earlier years. Empty when nothing would move on screen: a day around the
 * house shrinks to a single point once frequent places are hidden.
 */
export function legsOnThisDay(allLegs, now = new Date()) {
  const legs = allLegs.filter((l) => {
    const d = new Date(l.startTime || NaN);
    return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() < now.getFullYear();
  });
  if (!legs.length) return [];
  const points = hideFrequentPlaces({ legs }, { legs: allLegs }).legs.flatMap((l) => l.waypoints);
  return points.some((p) => haversineMeters(points[0], p) > 500) ? legs : [];
}

function buildYearStories(allLegs, year, outings) {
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
    title: year === 'all' ? 'Semua tahun' : 'Setahun penuh',
    videoTitle: year === 'all' ? 'Semua Jalan-Jalanku' : undefined,
    subtitle: `${formatShortDate(firstMs)} – ${formatShortDate(lastMs)}`,
    distanceMeters: sumDistance(yearLegs),
    legs: yearLegs,
    filter: { year: String(year), startDate: '', endDate: '', eventLegId: 'all' },
  };

  // 2. Trip Highlights (longest outing, or else the longest cluster separated by > 36h gaps)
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
  const longest = outings.reduce((a, b) => (a && a.meters >= b.meters ? a : b), null);
  const cStart = longest?.startMs ?? Date.parse(bestCluster[0].startTime);
  const cEnd = longest?.endMs ?? Date.parse(bestCluster[bestCluster.length - 1].endTime || bestCluster[bestCluster.length - 1].startTime);
  // Daily routine has no gaps, so the only cluster can be the whole period, which the recap covers.
  const tripHighlight = (longest || clusters.length > 1) && {
    id: `trip-${year}`,
    title: 'Perjalanan terjauh',
    videoTitle: year === 'all' ? 'Perjalanan Terjauhku' : `Perjalanan Terjauh ${year}`,
    subtitle: `${formatShortDate(cStart)} – ${formatShortDate(cEnd)}${year === 'all' ? ` ${new Date(cEnd).getFullYear()}` : ''}`,
    distanceMeters: longest?.meters ?? bestClusterDist,
    filter: {
      year: String(year),
      startDate: formatDateInput(cStart),
      endDate: formatDateInput(cEnd),
      eventLegId: 'all',
    },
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
        videoTitle: year === 'all' ? 'Hari Terjauhku' : `Hari Terjauh ${year}`,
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
              <button type="button" id="story-err-close" class="dialog-cta">Tutup</button>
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
    let selectedYear = availableYears[0]; // or 'all'
    let showAllOutings = false;
    let showCustomDates = false;
    const outingsByYear = new Map();

    const onThisDayLegs = legsOnThisDay(allLegs);

    const confirm = (filter) => {
      close();
      onConfirm?.({ year: 'all', startDate: '', endDate: '', eventLegId: 'all', ...filter });
    };

    /** Newest first, each with the names of its stops once the map has told them. */
    function outingsOf(year) {
      if (year === 'all') return [];
      if (!outingsByYear.has(year)) {
        const legs = allLegs.filter((l) => new Date(l.startTime || l.endTime).getFullYear() === year);
        const outings = legs.length ? findOutings(legs).reverse() : [];
        outings.forEach((o) => (o.names = []));
        outingsByYear.set(year, outings);
      }
      return outingsByYear.get(year);
    }

    const isOpen = () => Boolean(modalHost.querySelector('#story-picker'));

    async function nameOutings(outings) {
      for (const outing of outings) {
        for (const stop of outing.stops) {
          const name = await placeNameAt(stop);
          if (!isOpen()) return;
          if (!name || outing.names.includes(name)) continue;
          outing.names.push(name);
          const el = modalHost.querySelector(`[data-outing-name="${outing.startMs}"]`);
          if (el) el.textContent = outing.names.join(', ');
        }
      }
    }

    function render() {
      const outings = outingsOf(selectedYear);
      const stories = buildYearStories(allLegs, selectedYear, selectedYear === 'all' ? summary.years.flatMap(outingsOf) : outings);
      const recap = stories[0];
      const far = outings.filter((o) => o.away >= FAR_METERS);
      const shown = showAllOutings ? outings : (far.length ? far : outings).slice(0, ROWS_AT_FIRST);
      // Without a list, the longest trip is the next best thing.
      const others = stories.slice(1).filter((st) => !outings.length || !st.id.startsWith('trip-'));

      const yearBtn = (year, label) =>
        `<button type="button" class="story-year-tab ${selectedYear === year ? 'active' : ''}" data-story-year="${year}" aria-pressed="${selectedYear === year}">${label}</button>`;
      const extraYears = availableYears.slice(3);

      const outingHtml = ({ startMs, endMs, meters, names }) => {
        const [start, end] = [new Date(startMs), new Date(endMs)];
        const days = Math.round((new Date(endMs).setHours(0, 0, 0, 0) - new Date(startMs).setHours(0, 0, 0, 0)) / 86400000) + 1;
        const range = customTitle(formatDateInput(startMs), formatDateInput(endMs)).replace('Jalan-Jalan ', '');
        return `
          <li>
            <button type="button" class="story-outing" data-outing="${startMs}">
              <span class="story-outing-date" aria-hidden="true"><small>${start.toLocaleDateString('id-ID', { month: 'short' })}</small>${start.getDate()}</span>
              <span class="story-outing-text">
                <strong data-outing-name="${startMs}">${escapeHtml(names.join(', ') || range)}</strong>
                <small>${days === 1 ? end.toLocaleDateString('id-ID', { weekday: 'long' }) : `${days} hari`}, ${formatKm(meters)}</small>
              </span>
              <span class="story-outing-go">Buat</span>
            </button>
          </li>`;
      };

      modalHost.innerHTML = `
        <div class="modal-backdrop" id="story-backdrop">
          <div class="modal-card story-modal-card" id="story-picker" role="dialog" aria-modal="true" aria-label="Pilih perjalanan">
            <div class="dialog-head">
              <h3>Mau kenang yang mana?</h3>
              <button type="button" class="dialog-link" id="btn-story-change-file" title="${escapeHtml(fileName || '')}">Ganti file</button>
              <button type="button" class="dialog-close" id="btn-story-close" aria-label="Tutup">✕</button>
            </div>

            <div class="story-year-tabs">
              ${availableYears.slice(0, 3).map((y) => yearBtn(y, y)).join('')}
              ${availableYears.length > 1 ? yearBtn('all', 'Semua tahun') : ''}
              ${
                extraYears.length
                  ? `<select class="story-year-more ${extraYears.includes(selectedYear) ? 'active' : ''}" id="story-more-years" aria-label="Tahun lainnya">
                      <option value="">Lainnya</option>
                      ${extraYears.map((y) => `<option value="${y}" ${selectedYear === y ? 'selected' : ''}>${y}</option>`).join('')}
                    </select>`
                  : ''
              }
            </div>

            <div class="story-recap">
              <div>
                <small>${escapeHtml(recap?.title || 'Setahun penuh')}, ${escapeHtml(selectedYear === 'all' ? availableYears.at(-1) + '–' + availableYears[0] : recap?.subtitle || '')}</small>
                <strong>${formatKm(recap?.distanceMeters || 0)}</strong>
                <small>${(recap?.legs.length || 0).toLocaleString('id-ID')} ruas${outings.length ? `, ${outings.length} perjalanan keluar kota` : ''}</small>
              </div>
              <button type="button" class="dialog-cta story-open-btn" id="btn-story-open-studio">Jadikan video</button>
            </div>

            ${shown.length ? `<ul class="story-outings">${shown.map(outingHtml).join('')}</ul>` : ''}
            ${
              shown.length < outings.length
                ? `<button type="button" class="dialog-link story-show-all" id="btn-story-show-all">Tampilkan semua ${outings.length} perjalanan</button>`
                : ''
            }

            <div class="story-others">
              ${others
                .map(
                  (st) => `<button type="button" class="dialog-chip" data-story-id="${st.id}"><strong>${escapeHtml(st.title)}</strong> ${escapeHtml(st.subtitle)}</button>`
                )
                .join('')}
              ${onThisDayLegs.length ? '<button type="button" class="dialog-chip" id="btn-story-on-this-day"><strong>Hari ini, dulu</strong></button>' : ''}
            </div>

            <div class="story-foot">
              <span>Tidak ada di daftar?</span>
              <button type="button" class="dialog-link" id="btn-toggle-custom-dates" aria-expanded="${showCustomDates}">Pilih tanggal sendiri</button>
            </div>
            <form class="story-custom-dates ${showCustomDates ? '' : 'hidden'}" id="story-custom-dates">
              <label>Dari <input type="date" id="story-start-date" /></label>
              <label>Sampai <input type="date" id="story-end-date" /></label>
              <button type="submit" class="dialog-cta">Buat</button>
            </form>
          </div>
        </div>
      `;

      const on = (selector, handler) =>
        modalHost.querySelectorAll(selector).forEach((el) => el.addEventListener('click', () => handler(el)));
      const pickYear = (year) => {
        selectedYear = year;
        showAllOutings = false;
        render();
      };
      on('#btn-story-close', close);
      on('#btn-story-change-file', () => {
        close();
        onChangeFile?.();
      });
      on('[data-story-year]', (btn) => pickYear(btn.dataset.storyYear === 'all' ? 'all' : Number(btn.dataset.storyYear)));
      modalHost.querySelector('#story-more-years')?.addEventListener('change', (e) => {
        if (e.target.value) pickYear(Number(e.target.value));
      });
      on('#btn-story-open-studio', () => recap && confirm({ ...recap.filter, title: recap.videoTitle }));
      on('[data-outing]', (btn) => {
        const { startMs, endMs, names } = outings.find((o) => o.startMs === Number(btn.dataset.outing));
        const [startDate, endDate] = [formatDateInput(startMs), formatDateInput(endMs)];
        const title = names.length ? `Jalan-Jalan ${names.join(', ')}` : customTitle(startDate, endDate);
        confirm({ startDate, endDate, title });
      });
      on('#btn-story-show-all', () => {
        showAllOutings = true;
        render();
      });
      on('[data-story-id]', (btn) => {
        const story = stories.find((st) => st.id === btn.dataset.storyId);
        confirm({ ...story.filter, title: story.videoTitle });
      });
      on('#btn-story-on-this-day', () => confirm({ legIds: onThisDayLegs.map((l) => l.id), title: 'Hari Ini, Dulu' }));
      on('#btn-toggle-custom-dates', (btn) => {
        showCustomDates = !showCustomDates;
        btn.setAttribute('aria-expanded', String(showCustomDates));
        modalHost.querySelector('#story-custom-dates').classList.toggle('hidden', !showCustomDates);
      });
      modalHost.querySelector('#story-custom-dates').addEventListener('submit', (e) => {
        e.preventDefault();
        let startDate = modalHost.querySelector('#story-start-date').value;
        let endDate = modalHost.querySelector('#story-end-date').value;
        if (startDate && endDate && startDate > endDate) [startDate, endDate] = [endDate, startDate];
        if (startDate || endDate) confirm({ startDate, endDate, title: customTitle(startDate, endDate) });
      });

      nameOutings(shown);
    }

    modalHost.classList.remove('hidden');
    render();
  }

  return { showProgress, updateProgress, showError, showPicker, close };
}
