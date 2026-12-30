import qrcode from '../vendor/qrcode.mjs';
import {
  EXPORT_ASPECT_RATIOS,
  EXPORT_PRICE_IDR,
  createExportPreviewPlayer,
  renderAndRecordTripVideo,
} from '../export/videoExporter.js';
import { defaultJourneyTitle, hideFrequentPlaces } from '../export/journey.js';
import { escapeHtml } from './playbackHud.js';

const PAID_CACHE_KEY = 'jyalan_paid_exports_v1';

function formatRupiah(amount) {
  return `Rp ${Number(amount || 0).toLocaleString('id-ID')}`;
}

function getPaidExports() {
  try {
    return JSON.parse(localStorage.getItem(PAID_CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function markExportPaid(tripId, refId) {
  try {
    const map = getPaidExports();
    map[tripId] = { refId, paidAt: Date.now() };
    localStorage.setItem(PAID_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function isTripExportPaid(tripId) {
  const map = getPaidExports();
  return Boolean(map[tripId]?.paidAt);
}

function renderQrSvg(qrString) {
  const qr = qrcode(0, 'M');
  qr.addData(qrString);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
}

export function createExportVideoModal({ modalHost, store, showToast, onChangeStory, onEditRoute }) {
  let pollTimer = null;
  let abortCtrl = null;
  let previewPlayer = null;

  function stopPreview() {
    if (previewPlayer) {
      previewPlayer.destroy();
      previewPlayer = null;
    }
  }

  function stopTimers() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    stopPreview();
  }

  function closeModal() {
    stopTimers();
    modalHost.classList.add('hidden');
    modalHost.innerHTML = '';
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function startVideoRender(options) {
    const { aspectRatio, quality } = options;
    stopPreview();
    const statusBox = modalHost.querySelector('#export-progress-box');
    const barFill = modalHost.querySelector('#export-progress-fill');
    const statusLabel = modalHost.querySelector('#export-progress-label');
    const actionArea = modalHost.querySelector('#export-actions-area');
    const previewCanvas = modalHost.querySelector('#export-live-preview');

    if (statusBox) statusBox.classList.remove('hidden');
    if (actionArea) actionArea.classList.add('hidden');

    abortCtrl = new AbortController();
    try {
      const result = await renderAndRecordTripVideo({
        ...options,
        mirrorCanvas: previewCanvas,
        signal: abortCtrl.signal,
        onProgress: (p) => {
          const pct = Math.round(p * 100);
          if (barFill) barFill.style.width = `${pct}%`;
          if (statusLabel) statusLabel.textContent = `Merender video ${aspectRatio} (${quality})... ${pct}%`;
        },
      });
      triggerDownload(result.blob, result.filename);
      const note = options.sound && !result.hasSound ? ' (tanpa suara: browser ini tidak mendukung encoder audio)' : '';
      showToast(`Video berhasil di-export: ${result.filename}${note}`, 'success');
      closeModal();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showToast(err?.message || 'Gagal merender video', 'error');
      if (statusBox) statusBox.classList.add('hidden');
      if (actionArea) actionArea.classList.remove('hidden');
    }
  }

  async function openQrisPaymentFlow(options) {
    const { trip, aspectRatio } = options;
    const qrisPanel = modalHost.querySelector('#qris-payment-panel');
    const actionArea = modalHost.querySelector('#export-actions-area');
    const qrBox = modalHost.querySelector('#qris-svg-box');
    const qrModeBadge = modalHost.querySelector('#qris-mode-badge');
    const qrStatusText = modalHost.querySelector('#qris-status-text');
    const btnSimulate = modalHost.querySelector('#btn-qris-simulate');

    if (actionArea) actionArea.classList.add('hidden');
    if (qrisPanel) qrisPanel.classList.remove('hidden');
    if (qrStatusText) qrStatusText.textContent = 'Membuat kode QRIS Rp 10.000...';

    const isLocalStatic =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    let session;
    try {
      if (isLocalStatic) {
        session = {
          mode: 'demo',
          id: `demo_qr_${Date.now().toString(36)}`,
          amount: EXPORT_PRICE_IDR,
          qr_string: `00020101021226610014ID.CO.QRIS.WWW5204599953033605405100005802ID5913JYALAN-JYALAN6007JAKARTA6304DEMO`,
        };
      } else {
        const res = await fetch('/api/qris/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tripTitle: trip.name || trip.title, aspectRatio }),
        });
        session = await res.json();
        if (!res.ok) throw new Error(session?.error || 'Gagal membuat QRIS');
      }
    } catch (err) {
      showToast(err?.message || 'Gagal menghubungi gateway QRIS', 'error');
      if (qrisPanel) qrisPanel.classList.add('hidden');
      if (actionArea) actionArea.classList.remove('hidden');
      return;
    }

    if (qrBox) {
      qrBox.innerHTML = renderQrSvg(session.qr_string);
    }
    if (qrModeBadge) {
      qrModeBadge.textContent =
        session.mode === 'xendit' ? 'Xendit QRIS Live' : 'Demo QRIS (Sandbox)';
    }
    if (qrStatusText) {
      qrStatusText.textContent = 'Scan QRIS dengan GoPay, OVO, DANA, ShopeePay, atau Mobile Banking';
    }

    const completePaid = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      markExportPaid(trip.id, session.id);
      if (qrisPanel) qrisPanel.classList.add('hidden');
      showToast('Pembayaran QRIS Rp 10.000 berhasil! Mulai export video...', 'success');
      startVideoRender(options);
    };

    if (session.mode === 'demo' && btnSimulate) {
      btnSimulate.classList.remove('hidden');
      btnSimulate.onclick = async () => {
        if (!isLocalStatic) {
          await fetch(`/api/qris/status?id=${encodeURIComponent(session.id)}&simulate=1`).catch(() => null);
        }
        completePaid();
      };
    } else if (btnSimulate) {
      btnSimulate.classList.add('hidden');
    }

    if (session.mode === 'xendit') {
      pollTimer = setInterval(async () => {
        try {
          const r = await fetch(`/api/qris/status?id=${encodeURIComponent(session.id)}`);
          const st = await r.json();
          if (st?.paid) {
            completePaid();
          }
        } catch {
          // ignore transient poll errors
        }
      }, 3000);
    }
  }

  function open() {
    stopTimers();
    const trip = store.getFilteredTrip ? store.getFilteredTrip() : store.getActiveTrip();
    if (!trip || !trip.legs || trip.legs.length === 0) {
      showToast('Tidak ada segmen perjalanan pada filter saat ini', 'error');
      return;
    }

    // Studio playback behind the dialog starves the preview and the export on long trips.
    store.setPlayback({ isPlaying: false });

    const alreadyPaid = isTripExportPaid(trip.id);

    modalHost.innerHTML = `
      <div class="modal-backdrop" id="export-modal-backdrop">
        <div class="modal-card export-modal-card export-modal-wide" role="dialog" aria-modal="true" aria-label="Export Video Perjalanan">
          <div class="modal-header">
            <div>
              <h3>Export Video Studio</h3>
              <p class="modal-subtitle">${trip.legs.length} perjalanan • Diproses di perangkatmu</p>
            </div>
            <button type="button" class="icon-btn" id="btn-close-export" aria-label="Tutup">✕</button>
          </div>

          <div class="export-studio-grid">
            <div class="export-preview-pane">
              <div class="preview-stage-head">
                <span class="preview-badge">LIVE CINEMATIC PREVIEW</span>
                <button type="button" id="btn-toggle-preview-sound" class="btn btn-xs btn-ghost" aria-pressed="false">🔇 Suara</button>
                <button type="button" id="btn-toggle-preview-play" class="btn btn-xs btn-ghost">⏸ Pause</button>
              </div>
              <div class="preview-canvas-wrap">
                <canvas id="export-live-preview"></canvas>
              </div>
              <div class="preview-links">
                <button type="button" id="btn-change-story" class="btn btn-xs btn-ghost">Ganti periode</button>
                <button type="button" id="btn-edit-route" class="btn btn-xs btn-ghost">Edit rute</button>
              </div>
            </div>

            <div class="modal-body export-modal-body">
              <div class="export-field-group">
                <label class="field-label">Aspect Ratio</label>
                <div class="ratio-pill-row">
                  ${Object.values(EXPORT_ASPECT_RATIOS)
                    .map(
                      (r, i) => `
                    <button type="button" class="ratio-pill ${i === 0 ? 'active' : ''}" data-ratio="${r.id}">
                      <strong>${r.id}</strong>
                      <span>${r.label.replace(r.id, '').trim()}</span>
                    </button>`
                    )
                    .join('')}
                </div>
              </div>

              <label class="export-field-group">
                <span class="field-label">Judul Video</span>
                <input type="text" id="export-title" class="field-input" maxlength="60" value="${escapeHtml(defaultJourneyTitle(trip))}" />
              </label>

              <div class="export-options-row">
                <label>
                  <span>Penanda</span>
                  <select id="export-marker" class="select-control">
                    <option value="dot" selected>Titik</option>
                    <option value="vehicle">Kendaraan</option>
                  </select>
                </label>
                <label>
                  <span>Rute lama</span>
                  <select id="export-history" class="select-control">
                    <option value="fade" selected>Menghilang</option>
                    <option value="keep">Tetap terlihat</option>
                  </select>
                </label>
                <label>
                  <span>Warna rute (Pro)</span>
                  <select id="export-colors" class="select-control">
                    <option value="single" selected>Satu warna</option>
                    <option value="destinations">Per destinasi</option>
                  </select>
                </label>
              </div>

              <label class="checkbox-row">
                <input type="checkbox" id="export-privacy" checked />
                <span>Samarkan rumah &amp; tempat yang sering dikunjungi (digeser sampai ±2 km)</span>
              </label>

              <div class="export-tier-grid">
                <label class="tier-card">
                  <input type="radio" name="export-tier" value="free" />
                  <div class="tier-card-body">
                    <div class="tier-head">
                      <strong>Preview Gratis</strong>
                      <span class="tier-price">Rp 0</span>
                    </div>
                    <p>720p • Watermark</p>
                  </div>
                </label>

                <label class="tier-card tier-card-pro">
                  <input type="radio" name="export-tier" value="pro" checked />
                  <div class="tier-card-body">
                    <div class="tier-head">
                      <strong>Export Pro</strong>
                      <span class="tier-price pro-price">${alreadyPaid ? 'Paid ✓' : formatRupiah(EXPORT_PRICE_IDR)}</span>
                    </div>
                    <p>1080p/4K • No Watermark</p>
                  </div>
                </label>
              </div>

              <div class="export-options-row">
                <label>
                  <span>Resolusi Pro</span>
                  <select id="export-quality" class="select-control">
                    <option value="1080p" selected>Full HD (1080p)</option>
                    <option value="4k">Ultra HD (4K)</option>
                  </select>
                </label>
                <label>
                  <span>FPS</span>
                  <select id="export-fps" class="select-control">
                    <option value="30" selected>30 FPS</option>
                    <option value="60">60 FPS</option>
                  </select>
                </label>
                <label>
                  <span>Durasi</span>
                  <select id="export-duration" class="select-control">
                    <option value="15">15 detik</option>
                    <option value="30" selected>30 detik</option>
                    <option value="60">60 detik</option>
                  </select>
                </label>
              </div>

              <label class="checkbox-row">
                <input type="checkbox" id="export-sound" checked />
                <span>Musik &amp; efek suara</span>
              </label>

              <div id="qris-payment-panel" class="qris-panel hidden">
                <div class="qris-header">
                  <span class="qris-badge">QRIS</span>
                  <span id="qris-mode-badge" class="qris-mode-pill">Xendit QRIS</span>
                  <strong class="qris-amount">${formatRupiah(EXPORT_PRICE_IDR)}</strong>
                </div>
                <div id="qris-svg-box" class="qris-svg-box"></div>
                <p id="qris-status-text" class="qris-status-text"></p>
                <div class="qris-btn-row">
                  <button type="button" id="btn-qris-simulate" class="btn-primary hidden">Simulasi Bayar Berhasil (Demo)</button>
                  <button type="button" id="btn-qris-cancel" class="btn-ghost">Batal</button>
                </div>
              </div>

              <div id="export-progress-box" class="export-progress-box hidden">
                <div class="progress-track">
                  <div id="export-progress-fill" class="progress-fill" style="width:0%"></div>
                </div>
                <p id="export-progress-label">Menyiapkan renderer...</p>
              </div>

              <div id="export-actions-area" class="export-actions-area">
                <button type="button" id="btn-start-export" class="btn-primary btn-export-cta">
                  ${alreadyPaid ? 'Export Pro Sekarang (Sudah Dibayar)' : `Bayar ${formatRupiah(EXPORT_PRICE_IDR)} via QRIS & Export`}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    modalHost.classList.remove('hidden');

    let selectedRatio = '9:16';
    const ratioBtns = modalHost.querySelectorAll('.ratio-pill');
    const tierRadios = modalHost.querySelectorAll('input[name="export-tier"]');
    const btnStart = modalHost.querySelector('#btn-start-export');
    const previewCanvas = modalHost.querySelector('#export-live-preview');
    const btnTogglePreview = modalHost.querySelector('#btn-toggle-preview-play');

    const btnPreviewSound = modalHost.querySelector('#btn-toggle-preview-sound');
    const colorsSelect = modalHost.querySelector('#export-colors');
    const privateTrip = hideFrequentPlaces(trip, store.getActiveTrip());

    function readOptions() {
      const free = modalHost.querySelector('input[name="export-tier"]:checked')?.value === 'free';
      return {
        trip: modalHost.querySelector('#export-privacy').checked ? privateTrip : trip,
        title: modalHost.querySelector('#export-title').value.trim() || defaultJourneyTitle(trip),
        aspectRatio: selectedRatio,
        quality: free ? 'free' : modalHost.querySelector('#export-quality').value,
        fps: free ? 30 : Number(modalHost.querySelector('#export-fps').value),
        durationSec: Number(modalHost.querySelector('#export-duration').value),
        sound: modalHost.querySelector('#export-sound').checked,
        watermark: free,
        look: {
          marker: modalHost.querySelector('#export-marker').value,
          history: modalHost.querySelector('#export-history').value,
          colors: free ? 'single' : colorsSelect.value,
        },
      };
    }

    function setPreviewSound(enabled) {
      btnPreviewSound.textContent = enabled ? '🔊 Suara' : '🔇 Suara';
      btnPreviewSound.setAttribute('aria-pressed', String(enabled));
      previewPlayer?.setSound(enabled).catch(() => showToast('Suara preview gagal dibuat', 'error'));
    }

    function rebuildPreview() {
      stopPreview();
      previewPlayer = createExportPreviewPlayer({
        ...readOptions(),
        previewCanvas,
        onError: (err) => showToast(err?.message || 'Preview gagal dimuat', 'error'),
      });
      if (btnTogglePreview) btnTogglePreview.textContent = '⏸ Pause';
      if (btnPreviewSound.getAttribute('aria-pressed') === 'true') setPreviewSound(true);
    }

    function syncCtaLabel() {
      const tier = modalHost.querySelector('input[name="export-tier"]:checked')?.value || 'pro';
      colorsSelect.disabled = tier === 'free';
      if (tier === 'free') {
        btnStart.textContent = 'Export Preview Gratis (720p + Watermark)';
      } else {
        btnStart.textContent = alreadyPaid
          ? 'Export Pro Sekarang (Sudah Dibayar)'
          : `Bayar ${formatRupiah(EXPORT_PRICE_IDR)} via QRIS & Export`;
      }
      rebuildPreview();
    }

    ratioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        ratioBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        selectedRatio = btn.dataset.ratio || '9:16';
        rebuildPreview();
      });
    });

    tierRadios.forEach((r) => r.addEventListener('change', syncCtaLabel));
    modalHost.querySelector('#export-duration')?.addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-title')?.addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-privacy').addEventListener('change', rebuildPreview);
    for (const id of ['#export-marker', '#export-history', '#export-colors']) {
      modalHost.querySelector(id).addEventListener('change', () => previewPlayer?.setLook(readOptions().look));
    }
    modalHost.querySelector('#btn-change-story').addEventListener('click', () => {
      closeModal();
      onChangeStory();
    });
    modalHost.querySelector('#btn-edit-route').addEventListener('click', () => {
      closeModal();
      onEditRoute();
    });
    btnPreviewSound.addEventListener('click', () =>
      setPreviewSound(btnPreviewSound.getAttribute('aria-pressed') !== 'true')
    );
    btnTogglePreview?.addEventListener('click', () => {
      if (!previewPlayer) return;
      const isPlaying = previewPlayer.togglePlay();
      btnTogglePreview.textContent = isPlaying ? '⏸ Pause' : '▶ Play';
    });

    modalHost.querySelector('#btn-close-export')?.addEventListener('click', closeModal);
    modalHost.querySelector('#export-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'export-modal-backdrop') closeModal();
    });
    modalHost.querySelector('#btn-qris-cancel')?.addEventListener('click', () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      modalHost.querySelector('#qris-payment-panel')?.classList.add('hidden');
      modalHost.querySelector('#export-actions-area')?.classList.remove('hidden');
    });

    btnStart.addEventListener('click', () => {
      const options = readOptions();
      if (options.watermark || alreadyPaid) startVideoRender(options);
      else openQrisPaymentFlow(options);
    });

    rebuildPreview();
  }

  return { open, close: closeModal };
}
