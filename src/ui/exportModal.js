import qrcode from '../vendor/qrcode.mjs';
import {
  EXPORT_ASPECT_RATIOS,
  EXPORT_PRICE_IDR,
  createExportPreviewPlayer,
  renderAndRecordTripVideo,
} from '../export/videoExporter.js';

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

export function createExportVideoModal({ modalHost, store, showToast }) {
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

  async function startVideoRender({ trip, aspectRatio, quality, fps, durationSec, showRecapCard, watermark }) {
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
        trip,
        aspectRatio,
        quality,
        fps,
        durationSec,
        showRecapCard,
        watermark,
        tilesEnabled: Boolean(store.state.playback.tilesEnabled),
        viewOptions: window.__wayflight?.map?.viewOptions || null,
        mirrorCanvas: previewCanvas,
        signal: abortCtrl.signal,
        onProgress: (p) => {
          const pct = Math.round(p * 100);
          if (barFill) barFill.style.width = `${pct}%`;
          if (statusLabel) statusLabel.textContent = `Merender video ${aspectRatio} (${quality})... ${pct}%`;
        },
      });
      triggerDownload(result.blob, result.filename);
      showToast(`Video berhasil di-export: ${result.filename}`, 'success');
      closeModal();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showToast(err?.message || 'Gagal merender video', 'error');
      if (statusBox) statusBox.classList.add('hidden');
      if (actionArea) actionArea.classList.remove('hidden');
    }
  }

  async function openQrisPaymentFlow({ trip, aspectRatio, quality, fps, durationSec, showRecapCard }) {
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
      startVideoRender({
        trip,
        aspectRatio,
        quality,
        fps,
        durationSec,
        showRecapCard,
        watermark: false,
      });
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

    const alreadyPaid = isTripExportPaid(trip.id);

    modalHost.innerHTML = `
      <div class="modal-backdrop" id="export-modal-backdrop">
        <div class="modal-card export-modal-card export-modal-wide" role="dialog" aria-modal="true" aria-label="Export Video Perjalanan">
          <div class="modal-header">
            <div>
              <h3>Export Video Studio</h3>
              <p class="modal-subtitle">${trip.legs.length} segmen aktif • 10x lebih hemat dari TimelineVisualizer • Bayar QRIS saat export</p>
            </div>
            <button type="button" class="icon-btn" id="btn-close-export" aria-label="Tutup">✕</button>
          </div>

          <div class="export-studio-grid">
            <div class="export-preview-pane">
              <div class="preview-stage-head">
                <span class="preview-badge">LIVE CINEMATIC PREVIEW</span>
                <button type="button" id="btn-toggle-preview-play" class="btn btn-xs btn-ghost">⏸ Pause</button>
              </div>
              <div class="preview-canvas-wrap">
                <canvas id="export-live-preview"></canvas>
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
                    <option value="10" selected>10 detik</option>
                    <option value="15">15 detik</option>
                    <option value="25">25 detik</option>
                  </select>
                </label>
              </div>

              <label class="checkbox-row">
                <input type="checkbox" id="export-recap-card" checked />
                <span>Sertakan Recap Summary Card di akhir video</span>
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

    function rebuildPreview() {
      stopPreview();
      const tier = modalHost.querySelector('input[name="export-tier"]:checked')?.value || 'pro';
      const durationSec = Number(modalHost.querySelector('#export-duration').value || 10);
      const showRecapCard = Boolean(modalHost.querySelector('#export-recap-card').checked);
      previewPlayer = createExportPreviewPlayer({
        previewCanvas,
        trip,
        aspectRatio: selectedRatio,
        durationSec,
        showRecapCard,
        watermark: tier === 'free',
        tilesEnabled: Boolean(store.state.playback.tilesEnabled),
        viewOptions: window.__wayflight?.map?.viewOptions || null,
      });
      if (btnTogglePreview) btnTogglePreview.textContent = '⏸ Pause';
    }

    function syncCtaLabel() {
      const tier = modalHost.querySelector('input[name="export-tier"]:checked')?.value || 'pro';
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
    modalHost.querySelector('#export-recap-card')?.addEventListener('change', rebuildPreview);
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
      const tier = modalHost.querySelector('input[name="export-tier"]:checked')?.value || 'pro';
      const quality = tier === 'free' ? 'free' : modalHost.querySelector('#export-quality').value;
      const fps = tier === 'free' ? 30 : Number(modalHost.querySelector('#export-fps').value || 30);
      const durationSec = Number(modalHost.querySelector('#export-duration').value || 10);
      const showRecapCard = Boolean(modalHost.querySelector('#export-recap-card').checked);

      if (tier === 'free' || alreadyPaid) {
        startVideoRender({
          trip,
          aspectRatio: selectedRatio,
          quality,
          fps,
          durationSec,
          showRecapCard,
          watermark: tier === 'free',
        });
      } else {
        openQrisPaymentFlow({
          trip,
          aspectRatio: selectedRatio,
          quality,
          fps,
          durationSec,
          showRecapCard,
        });
      }
    });

    rebuildPreview();
  }

  return { open, close: closeModal };
}
