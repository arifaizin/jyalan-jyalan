import { track } from '../analytics.js';
import qrcode from '../vendor/qrcode.mjs';
import {
  EXPORT_ASPECT_RATIOS,
  EXPORT_PRICE_IDR,
  createExportPreviewPlayer,
  createTripPoster,
  renderAndRecordTripVideo,
  showCanvasMessage,
} from '../export/videoExporter.js';
import { defaultJourneyTitle, hideFrequentPlaces } from '../export/journey.js';
import { createPayment, hasPro, isPaymentDone, tripLicenseKey } from '../export/license.js';
import { escapeHtml } from './playbackHud.js';

function formatRupiah(amount) {
  return `Rp ${Number(amount || 0).toLocaleString('id-ID')}`;
}

/** Square crop for the round marker, a little above the middle where faces usually are. */
async function loadMarkerPhoto(file) {
  const full = await createImageBitmap(file);
  const side = Math.min(full.width, full.height);
  const photo = await createImageBitmap(full, (full.width - side) / 2, (full.height - side) / 3, side, side, {
    resizeWidth: 384,
    resizeHeight: 384,
    resizeQuality: 'high',
  });
  full.close();
  return photo;
}

const exportKind = (jenis, { watermark }) => ({ jenis, paket: watermark ? 'gratis' : 'pro' });

function makeQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr;
}

function renderQrSvg(qrString) {
  return makeQr(qrString).createSvgTag({ cellSize: 5, margin: 3, scalable: true });
}

/** QRIS as a picture, for people who pay on the same phone by choosing it from their gallery. */
function drawQrImage(order) {
  const qr = makeQr(order.qr_string);
  const count = qr.getModuleCount();
  const cell = Math.floor(640 / count); // whole pixels keep the code sharp enough to scan
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 1040;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#000000';
  const [left, top] = [Math.round((canvas.width - cell * count) / 2), 200];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) ctx.fillRect(left + col * cell, top + row * cell, cell, cell);
    }
  }

  const write = (text, y, font) => {
    ctx.font = `${font} "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText(text, canvas.width / 2, y, canvas.width - 60);
  };
  const expiry = new Date(order.expires_at).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#16225A';
  write('QRIS • Jyalan-Jyalan Pro', 80, '700 38px');
  write(formatRupiah(EXPORT_PRICE_IDR), 142, '800 48px');
  write(`Bayar sebelum ${expiry}`, 912, '700 32px');
  write(order.id, 962, '500 24px');
  return canvas;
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
    track('export_mulai', exportKind('video', options));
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
      track('export_selesai', exportKind('video', options));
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

  async function openQrisPaymentFlow(licenseKey, onPaid) {
    const qrisPanel = modalHost.querySelector('#qris-payment-panel');
    const actionArea = modalHost.querySelector('#export-actions-area');
    const qrStatusText = modalHost.querySelector('#qris-status-text');
    const btnSimulate = modalHost.querySelector('#btn-qris-simulate');

    actionArea.classList.add('hidden');
    qrisPanel.classList.remove('hidden');
    btnSimulate.classList.add('hidden');
    modalHost.querySelector('#qris-svg-box').innerHTML = '';
    qrStatusText.textContent = 'Membuat kode QRIS Rp 10.000...';

    let order;
    try {
      order = await createPayment(licenseKey);
    } catch (err) {
      showToast(err?.message || 'Gagal menghubungi gateway QRIS', 'error');
      qrisPanel.classList.add('hidden');
      actionArea.classList.remove('hidden');
      return;
    }
    // Cancelled or closed while the code was being made.
    if (!qrisPanel.isConnected || qrisPanel.classList.contains('hidden')) return;

    let completed = false;
    const completePaid = (message) => {
      if (completed) return;
      completed = true;
      if (!order.paid) track('bayar_berhasil', { mode: order.mode });
      clearInterval(pollTimer);
      pollTimer = null;
      qrisPanel.classList.add('hidden');
      showToast(message, 'success');
      onPaid();
    };

    if (order.paid) {
      completePaid('File ini sudah pernah dibayar. Pro langsung aktif.');
      return;
    }

    const qrBox = modalHost.querySelector('#qris-svg-box');
    if (order.qr_string) {
      qrBox.innerHTML = renderQrSvg(order.qr_string);
    } else {
      const image = new Image();
      image.alt = 'Kode QRIS';
      image.src = order.qr_image;
      qrBox.replaceChildren(image);
    }
    modalHost.querySelector('#qris-mode-badge').textContent =
      { live: 'QRIS via Midtrans', sandbox: 'Midtrans mode tes' }[order.mode] || 'Mode demo';
    modalHost.querySelector('#qris-order-id').textContent = `Nomor pesanan: ${order.id}`;
    const btnDownload = modalHost.querySelector('#btn-qris-download');
    btnDownload.classList.toggle('hidden', !order.qr_string);
    btnDownload.onclick = () =>
      drawQrImage(order).toBlob((blob) => {
        triggerDownload(blob, `qris-${order.id}.png`);
        showToast('QRIS tersimpan. Di aplikasi pembayaran, pilih scan lalu ambil gambar dari galeri.', 'success');
      }, 'image/png');
    track('qris_tampil', { mode: order.mode });
    qrStatusText.textContent = 'Scan dengan GoPay, OVO, DANA, ShopeePay, atau Mobile Banking. Bayar dari HP yang sama? Unduh QRIS, lalu pilih dari galeri di aplikasi pembayaran.';

    const paidMessage = 'Pembayaran QRIS Rp 10.000 berhasil!';
    if (order.mode === 'sandbox' && order.qr_image) {
      // Payment apps refuse sandbox codes. The simulator asks for the address of the QR image.
      btnSimulate.textContent = 'Salin URL & buka simulator';
      btnSimulate.classList.remove('hidden');
      btnSimulate.onclick = async () => {
        await navigator.clipboard.writeText(order.qr_image).catch(() => prompt('Salin URL ini:', order.qr_image));
        window.open('https://simulator.sandbox.midtrans.com/v2/qris/index', '_blank', 'noopener');
      };
    }
    if (order.mode === 'demo') {
      btnSimulate.textContent = 'Simulasi Bayar Berhasil (Demo)';
      btnSimulate.classList.remove('hidden');
      btnSimulate.onclick = async () => {
        try {
          if (await isPaymentDone(order.id, { simulate: true })) completePaid(paidMessage);
          else showToast('Simulasi tidak diterima server', 'error');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
      return;
    }
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        if (await isPaymentDone(order.id)) completePaid(paidMessage);
      } catch {
        // ignore transient poll errors
      }
    }, 3000);
  }

  function open() {
    stopTimers();
    const trip = store.getFilteredTrip ? store.getFilteredTrip() : store.getActiveTrip();
    if (!trip || !trip.legs || trip.legs.length === 0) {
      showToast('Tidak ada segmen perjalanan pada filter saat ini', 'error');
      return;
    }

    track('buka_export');
    // Studio playback behind the dialog starves the preview and the export on long trips.
    store.setPlayback({ isPlaying: false });

    // A long recap has more destinations than 30 seconds can show up close.
    const isRecap = Date.parse(trip.legs[trip.legs.length - 1].endTime) - Date.parse(trip.legs[0].startTime) > 60 * 86400000;

    let licenseKey = null;
    let paid = false;
    let checkingPayment = true;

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
                <span class="preview-badge">Preview</span>
                <button type="button" id="btn-toggle-preview-sound" data-video-only class="btn btn-xs btn-ghost" aria-pressed="false">🔇 Suara</button>
                <button type="button" id="btn-toggle-preview-play" data-video-only class="btn btn-xs btn-ghost">⏸ Pause</button>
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
              <div class="ratio-pill-row ratio-pill-row-2" role="group" aria-label="Jenis hasil">
                <button type="button" class="ratio-pill active" data-view="video" aria-pressed="true">
                  <strong>Video</strong>
                  <span>MP4 dengan musik</span>
                </button>
                <button type="button" class="ratio-pill" data-view="poster" aria-pressed="false">
                  <strong>Poster rekap</strong>
                  <span>PNG 9:16 • Gratis</span>
                </button>
              </div>

              <div class="export-field-group" data-video-only>
                <label class="field-label">Ukuran</label>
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
                <span class="field-label">Judul</span>
                <input type="text" id="export-title" class="field-input" maxlength="60" value="${escapeHtml(defaultJourneyTitle(trip))}" />
              </label>

              <div class="ratio-pill-row ratio-pill-row-2" role="group" aria-label="Gaya peta">
                <button type="button" class="ratio-pill active" data-style="klasik" aria-pressed="true">
                  <strong>Gaya Klasik</strong>
                  <span>Peta putih, bersih</span>
                </button>
                <button type="button" class="ratio-pill" data-style="tiket" aria-pressed="false">
                  <strong>Gaya Tiket (Pro)</strong>
                  <span>Peta biru, info di tiket</span>
                </button>
              </div>

              <div class="export-options-row">
                <label data-video-only>
                  <span>Penanda</span>
                  <select id="export-marker" class="select-control">
                    <option value="dot" selected>Titik</option>
                    <option value="vehicle">Kendaraan</option>
                    <option value="photo">Foto sendiri (Pro)</option>
                  </select>
                </label>
                <label data-video-only>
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
                    <option value="destinations">Per perjalanan</option>
                  </select>
                </label>
              </div>

              <div id="marker-photo-row" class="marker-photo-row hidden">
                <canvas id="marker-photo-thumb" width="72" height="72" aria-hidden="true"></canvas>
                <button type="button" id="btn-marker-photo" class="btn btn-xs btn-ghost">Ganti foto</button>
                <span>Foto tidak diunggah.</span>
                <input type="file" id="marker-photo-input" class="sr-only" accept="image/*" tabindex="-1" aria-hidden="true" />
              </div>

              <label class="checkbox-row">
                <input type="checkbox" id="export-privacy" checked />
                <span>Samarkan rumah &amp; tempat yang sering dikunjungi (digeser sampai ±2 km)</span>
              </label>

              <div class="export-tier-grid" data-video-only>
                <label class="tier-card">
                  <input type="radio" name="export-tier" value="free" />
                  <div class="tier-card-body">
                    <div class="tier-head">
                      <strong>Preview Gratis</strong>
                      <span class="tier-price">Rp 0</span>
                    </div>
                    <p>720p, 30 fps • Watermark</p>
                  </div>
                </label>

                <label class="tier-card tier-card-pro">
                  <input type="radio" name="export-tier" value="pro" checked />
                  <div class="tier-card-body">
                    <div class="tier-head">
                      <strong>Export Pro</strong>
                      <span class="tier-price pro-price" id="pro-price">${formatRupiah(EXPORT_PRICE_IDR)}</span>
                    </div>
                    <p>Tanpa watermark • 1080p/4K, 60 fps • Gaya Tiket, warna per perjalanan &amp; foto penanda</p>
                  </div>
                </label>
              </div>

              <div class="export-options-row" data-video-only>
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
                    <option value="30" ${isRecap ? '' : 'selected'}>30 detik</option>
                    <option value="60" ${isRecap ? 'selected' : ''}>60 detik</option>
                  </select>
                </label>
              </div>

              <label class="checkbox-row" data-video-only>
                <input type="checkbox" id="export-sound" checked />
                <span>Musik &amp; efek suara</span>
              </label>

              <div id="qris-payment-panel" class="qris-panel hidden">
                <div class="qris-header">
                  <span class="qris-badge">QRIS</span>
                  <span id="qris-mode-badge" class="qris-mode-pill">QRIS via Midtrans</span>
                  <strong class="qris-amount">${formatRupiah(EXPORT_PRICE_IDR)}</strong>
                </div>
                <div id="qris-svg-box" class="qris-svg-box"></div>
                <p id="qris-status-text" class="qris-status-text" role="status"></p>
                <p class="qris-status-text">Sekali bayar untuk file ini. Unggah file yang sama di perangkat lain, Pro tetap aktif.</p>
                <p id="qris-order-id" class="qris-status-text"></p>
                <p class="qris-status-text">
                  Dengan membayar, kamu menyetujui
                  <a href="./syarat-ketentuan.html" target="_blank" rel="noopener">syarat &amp; ketentuan</a> dan
                  <a href="./syarat-ketentuan.html#pengembalian-dana" target="_blank" rel="noopener">kebijakan pengembalian dana</a>.
                </p>
                <div class="qris-btn-row">
                  <button type="button" id="btn-qris-simulate" class="btn btn-primary hidden"></button>
                  <button type="button" id="btn-qris-download" class="btn btn-ghost">Unduh QRIS</button>
                  <button type="button" id="btn-qris-cancel" class="btn btn-ghost">Batal</button>
                </div>
              </div>

              <div id="export-progress-box" class="export-progress-box hidden">
                <div class="progress-track">
                  <div id="export-progress-fill" class="progress-fill" style="width:0%"></div>
                </div>
                <p id="export-progress-label">Menyiapkan renderer...</p>
              </div>

              <div id="export-actions-area" class="export-actions-area">
                <button type="button" id="btn-share-poster" class="btn-primary btn-export-cta hidden">Bagikan Poster</button>
                <button type="button" id="btn-start-export" class="btn-export-cta"></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    modalHost.classList.remove('hidden');

    let selectedRatio = '9:16';
    let view = 'video'; // or 'poster'
    let mapStyle = 'klasik'; // or 'tiket'
    let photo = null;
    let posterRequest = 0;
    let posterFile = null; // made with the preview: sharing must start right after the tap
    const ratioBtns = modalHost.querySelectorAll('[data-ratio]');
    const viewBtns = modalHost.querySelectorAll('[data-view]');
    const styleBtns = modalHost.querySelectorAll('[data-style]');
    const tierRadios = modalHost.querySelectorAll('input[name="export-tier"]');
    const btnStart = modalHost.querySelector('#btn-start-export');
    const btnShare = modalHost.querySelector('#btn-share-poster');
    const previewCanvas = modalHost.querySelector('#export-live-preview');
    const btnTogglePreview = modalHost.querySelector('#btn-toggle-preview-play');

    const btnPreviewSound = modalHost.querySelector('#btn-toggle-preview-sound');
    const colorsSelect = modalHost.querySelector('#export-colors');
    const markerSelect = modalHost.querySelector('#export-marker');
    const photoInput = modalHost.querySelector('#marker-photo-input');
    const privateTrip = hideFrequentPlaces(trip, store.getActiveTrip());

    // The poster is free, but its route colours and the ticket style come with Pro.
    const isFree = () =>
      view === 'poster' ? !paid : modalHost.querySelector('input[name="export-tier"]:checked').value === 'free';

    function readOptions() {
      const free = isFree();
      return {
        trip: modalHost.querySelector('#export-privacy').checked ? privateTrip : trip,
        title: modalHost.querySelector('#export-title').value.trim() || defaultJourneyTitle(trip),
        aspectRatio: selectedRatio,
        quality: free ? 'free' : modalHost.querySelector('#export-quality').value,
        fps: free ? 30 : Number(modalHost.querySelector('#export-fps').value),
        durationSec: Number(modalHost.querySelector('#export-duration').value),
        sound: modalHost.querySelector('#export-sound').checked,
        watermark: free,
        licenseKey,
        look: {
          style: mapStyle,
          marker: markerSelect.value,
          photo,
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

    async function previewPoster() {
      const request = posterRequest;
      const { free: size } = EXPORT_ASPECT_RATIOS['9:16'];
      showCanvasMessage(previewCanvas, size, 'Membuat poster…');
      try {
        const poster = await createTripPoster({ ...readOptions(), width: 1080 });
        const blob = await new Promise((resolve) => poster.toBlob(resolve, 'image/png'));
        // The dialog may have moved on or closed while the map was loading.
        if (request === posterRequest && previewCanvas.isConnected) {
          previewCanvas.getContext('2d').drawImage(poster, 0, 0, ...size);
          posterFile = blob && new File([blob], 'poster-perjalanan.png', { type: 'image/png' });
          btnShare.disabled = !posterFile;
        }
      } catch (err) {
        if (request === posterRequest) showToast(err?.message || 'Poster gagal dibuat', 'error');
      }
    }

    async function sharePoster() {
      const kind = exportKind('poster', readOptions());
      track('export_mulai', kind);
      const text = `${readOptions().title}. Bikin punyamu di https://jyalan-jyalan.netlify.app`;
      const data = { files: [posterFile], text };
      if (!navigator.canShare?.(data)) {
        triggerDownload(posterFile, posterFile.name);
        track('export_selesai', kind);
        showToast('Browser ini belum bisa berbagi langsung. Poster diunduh, tinggal kamu kirim.', 'success');
        return;
      }
      try {
        await navigator.share(data);
        track('export_selesai', kind);
      } catch (err) {
        if (err?.name !== 'AbortError') showToast('Poster gagal dibagikan. Coba unduh dulu.', 'error');
      }
    }

    async function downloadPoster(options) {
      track('export_mulai', exportKind('poster', options));
      const statusBox = modalHost.querySelector('#export-progress-box');
      const actionArea = modalHost.querySelector('#export-actions-area');
      modalHost.querySelector('#export-progress-label').textContent = 'Membuat poster resolusi tinggi…';
      statusBox.classList.remove('hidden');
      actionArea.classList.add('hidden');
      try {
        const poster = await createTripPoster(options);
        const blob = await new Promise((resolve) => poster.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Poster terlalu besar untuk browser ini');
        triggerDownload(blob, 'poster-perjalanan.png');
        track('export_selesai', exportKind('poster', options));
        showToast('Poster berhasil diunduh', 'success');
      } catch (err) {
        showToast(err?.message || 'Poster gagal dibuat', 'error');
      }
      if (!statusBox.isConnected) return;
      statusBox.classList.add('hidden');
      actionArea.classList.remove('hidden');
    }

    function rebuildPreview() {
      stopPreview();
      posterRequest += 1;
      posterFile = null;
      btnShare.disabled = true;
      if (view === 'poster') {
        previewPoster();
        return;
      }
      previewPlayer = createExportPreviewPlayer({
        ...readOptions(),
        previewCanvas,
        onError: (err) => showToast(err?.message || 'Preview gagal dimuat', 'error'),
      });
      if (btnTogglePreview) btnTogglePreview.textContent = '⏸ Pause';
      if (btnPreviewSound.getAttribute('aria-pressed') === 'true') setPreviewSound(true);
    }

    function syncDialog() {
      const free = isFree();
      modalHost.querySelectorAll('[data-video-only]').forEach((el) => el.classList.toggle('hidden', view === 'poster'));
      btnShare.classList.toggle('hidden', view === 'video');
      btnStart.classList.toggle('btn-primary', view === 'video');
      viewBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === view);
        btn.setAttribute('aria-pressed', String(btn.dataset.view === view));
      });
      if (free) mapStyle = 'klasik';
      styleBtns.forEach((btn) => {
        btn.disabled = free && btn.dataset.style !== 'klasik';
        btn.classList.toggle('active', btn.dataset.style === mapStyle);
        btn.setAttribute('aria-pressed', String(btn.dataset.style === mapStyle));
      });
      colorsSelect.disabled = free;
      modalHost.querySelector('#export-quality').disabled = free;
      modalHost.querySelector('#export-fps').disabled = free;
      markerSelect.querySelector('[value="photo"]').disabled = free;
      if (free && markerSelect.value === 'photo') markerSelect.value = 'dot';
      syncPhotoRow();

      syncPayment();
      rebuildPreview();
    }

    function syncPayment() {
      const free = isFree();
      const pay = `Bayar ${formatRupiah(EXPORT_PRICE_IDR)} via QRIS`;
      modalHost.querySelector('#pro-price').textContent = paid ? 'Paid ✓' : formatRupiah(EXPORT_PRICE_IDR);
      btnStart.disabled = view === 'video' && checkingPayment && !free;
      if (view === 'poster') btnStart.textContent = 'Unduh PNG Resolusi Tinggi';
      else if (free) btnStart.textContent = 'Export Preview Gratis (720p + Watermark)';
      else if (checkingPayment) btnStart.textContent = 'Memeriksa status Pro…';
      else btnStart.textContent = paid ? 'Export Pro Sekarang (Sudah Dibayar)' : `${pay} & Export`;
    }

    async function checkPayment() {
      try {
        licenseKey = await tripLicenseKey(trip);
        paid = await hasPro(licenseKey);
      } catch (err) {
        // Paying stays possible: the server answers "already paid" instead of charging twice.
        if (btnStart.isConnected) showToast(err.message, 'error');
      }
      checkingPayment = false;
      if (!btnStart.isConnected) return;
      if (paid && view === 'poster') syncDialog();
      else syncPayment();
    }

    function syncPhotoRow() {
      const visible = view === 'video' && markerSelect.value === 'photo' && Boolean(photo);
      modalHost.querySelector('#marker-photo-row').classList.toggle('hidden', !visible);
      if (visible) modalHost.querySelector('#marker-photo-thumb').getContext('2d').drawImage(photo, 0, 0, 72, 72);
    }

    function applyLook() {
      syncPhotoRow();
      if (view === 'poster') rebuildPreview();
      else previewPlayer?.setLook(readOptions().look);
    }

    ratioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        ratioBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        selectedRatio = btn.dataset.ratio || '9:16';
        rebuildPreview();
      });
    });

    viewBtns.forEach((btn) =>
      btn.addEventListener('click', () => {
        view = btn.dataset.view;
        syncDialog();
      })
    );
    styleBtns.forEach((btn) =>
      btn.addEventListener('click', () => {
        mapStyle = btn.dataset.style;
        syncDialog();
      })
    );
    tierRadios.forEach((r) => r.addEventListener('change', syncDialog));

    markerSelect.addEventListener('change', () => {
      if (markerSelect.value === 'photo' && !photo) photoInput.click();
      else applyLook();
    });
    modalHost.querySelector('#btn-marker-photo').addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('cancel', () => {
      if (!photo) markerSelect.value = 'dot';
      applyLook();
    });
    photoInput.addEventListener('change', async () => {
      const [file] = photoInput.files;
      photoInput.value = '';
      if (!file) return;
      try {
        photo = await loadMarkerPhoto(file);
      } catch {
        // Chrome cannot read HEIC, the iPhone's own format.
        showToast('Foto tidak bisa dibaca. Coba format JPG atau PNG.', 'error');
        if (!photo) markerSelect.value = 'dot';
      }
      applyLook();
    });
    modalHost.querySelector('#export-duration')?.addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-title')?.addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-privacy').addEventListener('change', rebuildPreview);
    for (const id of ['#export-history', '#export-colors']) {
      modalHost.querySelector(id).addEventListener('change', applyLook);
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

    btnShare.addEventListener('click', sharePoster);
    btnStart.addEventListener('click', () => {
      const options = readOptions();
      if (view === 'poster') {
        downloadPoster(options);
        return;
      }
      if (options.watermark || paid) {
        startVideoRender(options);
        return;
      }
      openQrisPaymentFlow(licenseKey, () => {
        paid = true;
        syncPayment();
        startVideoRender(options);
      });
    });

    syncDialog();
    checkPayment();
  }

  return { open, close: closeModal };
}
