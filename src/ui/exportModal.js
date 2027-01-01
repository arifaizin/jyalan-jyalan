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
import { defaultJourneyTitle, hideFrequentPlaces, journeyDuration } from '../export/journey.js';
import { TESTER_PROMO, createPayment, hasPro, isPaymentDone, tripLicenseKey } from '../export/license.js';
import { isInAppBrowser } from './inAppBrowser.js';
import { escapeHtml } from './playbackHud.js';

const PACES = {
  santai: { label: 'Santai', pace: 0.75 },
  sedang: { label: 'Sedang', pace: 1 },
  cepat: { label: 'Cepat', pace: 1.5 },
};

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
  let resultUrl = null;
  let saveSettings = null; // set while the dialog is open
  let settings = null; // choices from the last time the dialog was open, for the same file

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

  function clearResult() {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = null;
  }

  function closeModal() {
    saveSettings?.();
    saveSettings = null;
    stopTimers();
    clearResult();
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

  async function shareFile(data) {
    try {
      await navigator.share(data);
      return true;
    } catch (err) {
      if (err?.name !== 'AbortError') showToast('Gagal dibagikan. Coba unduh dulu.', 'error');
      return false;
    }
  }

  /** Resolves to the finished video, or null when it failed or was cancelled. */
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
    if (barFill) barFill.style.width = '0%';

    abortCtrl = new AbortController();
    const { signal } = abortCtrl;
    try {
      const result = await renderAndRecordTripVideo({
        ...options,
        mirrorCanvas: previewCanvas,
        signal,
        onProgress: (p) => {
          const pct = Math.round(p * 100);
          if (barFill) barFill.style.width = `${pct}%`;
          if (statusLabel) statusLabel.textContent = `Merender video ${aspectRatio} (${quality})... ${pct}%`;
        },
      });
      if (signal.aborted) return null; // closed while the file was being finished
      track('export_selesai', exportKind('video', options));
      return result;
    } catch (err) {
      if (err?.name !== 'AbortError') showToast(err?.message || 'Gagal merender video', 'error');
      return null;
    } finally {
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
    const payLink = modalHost.querySelector('#btn-qris-pay');
    btnSimulate.classList.add('hidden');
    payLink.classList.add('hidden');
    modalHost.querySelector('#qris-svg-box').innerHTML = '';
    qrStatusText.textContent = 'Menyiapkan pembayaran Rp 10.000...';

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
    } else if (order.pay_url) {
      payLink.href = order.pay_url;
      payLink.classList.remove('hidden');
    } else {
      const image = new Image();
      image.alt = 'Kode QRIS';
      image.src = order.qr_image;
      qrBox.replaceChildren(image);
    }
    modalHost.querySelector('#qris-mode-badge').textContent =
      { live: `QRIS via ${order.gateway}`, sandbox: `${order.gateway} mode tes` }[order.mode] || 'Mode demo';
    modalHost.querySelector('#qris-order-id').textContent = `Nomor pesanan: ${order.id}`;
    const btnDownload = modalHost.querySelector('#btn-qris-download');
    btnDownload.classList.toggle('hidden', !order.qr_string);
    btnDownload.onclick = () =>
      drawQrImage(order).toBlob((blob) => {
        triggerDownload(blob, `qris-${order.id}.png`);
        showToast('QRIS tersimpan. Di aplikasi pembayaran, pilih scan lalu ambil gambar dari galeri.', 'success');
      }, 'image/png');
    track('qris_tampil', { mode: order.mode });
    qrStatusText.textContent = order.pay_url
      ? 'Halaman pembayaran iPaymu terbuka di tab baru. Biarkan tab ini terbuka: Pro aktif di sini setelah pembayaran diterima.'
      : 'Scan dengan GoPay, OVO, DANA, ShopeePay, atau Mobile Banking. Bayar dari HP yang sama? Unduh QRIS, lalu pilih dari galeri di aplikasi pembayaran.';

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

    const durations = Object.fromEntries(Object.entries(PACES).map(([id, { pace }]) => [id, journeyDuration(trip, pace)]));

    let licenseKey = null;
    let paid = TESTER_PROMO;
    let checkingPayment = true;

    modalHost.innerHTML = `
      <div class="modal-backdrop" id="export-modal-backdrop">
        <div class="modal-card export-modal-card" role="dialog" aria-modal="true" aria-label="Buat video atau poster">
          <div class="export-preview-pane">
            <div class="preview-canvas-wrap">
              <canvas id="export-live-preview"></canvas>
              <video id="export-result-video" controls playsinline></video>
            </div>
            <div class="preview-links">
              <button type="button" id="btn-toggle-preview-play" data-video-only class="dialog-chip">⏸ Pause</button>
              <button type="button" id="btn-toggle-preview-sound" data-video-only class="dialog-chip" aria-pressed="false">🔇 Suara</button>
              <button type="button" id="btn-change-story" class="dialog-chip">Ganti periode</button>
              <button type="button" id="btn-edit-route" class="dialog-chip">Edit rute</button>
            </div>
          </div>

          <div class="export-panel">
            <div class="dialog-head">
              <h3>Jadikan kenangan</h3>
              <button type="button" class="dialog-close" id="btn-close-export" aria-label="Tutup">✕</button>
            </div>

            <div class="export-result">
              <h3>Video siap</h3>
              <p id="export-result-note" role="status"></p>
              <button type="button" id="btn-result-share" class="dialog-cta">Simpan / Bagikan</button>
              <button type="button" id="btn-result-download" class="dialog-cta">Unduh video</button>
              <button type="button" id="btn-result-edit" class="dialog-chip">Ubah &amp; buat lagi</button>
            </div>

            <div class="choice-row" role="group" aria-label="Jenis hasil">
              <button type="button" class="choice" data-view="video" aria-pressed="true"><strong>Video</strong><small>MP4 dengan musik</small></button>
              <button type="button" class="choice" data-view="poster" aria-pressed="false"><strong>Poster</strong><small>Gratis</small></button>
            </div>

            <label class="dialog-field">
              <span>Judul</span>
              <input type="text" id="export-title" maxlength="60" value="${escapeHtml(defaultJourneyTitle(trip))}" />
            </label>

            <div class="dialog-tabs" role="tablist" aria-label="Pengaturan">
              <button type="button" role="tab" id="tab-gaya" aria-controls="panel-gaya" data-tab="gaya">Gaya</button>
              <button type="button" role="tab" id="tab-ukuran" aria-controls="panel-ukuran" data-tab="ukuran" data-video-only>Ukuran</button>
              <button type="button" role="tab" id="tab-privasi" aria-controls="panel-privasi" data-tab="privasi">Privasi</button>
            </div>

            <div class="dialog-panel" role="tabpanel" id="panel-ukuran" aria-labelledby="tab-ukuran" data-panel="ukuran">
              <div class="choice-row" role="group" aria-label="Ukuran video">
                ${Object.values(EXPORT_ASPECT_RATIOS)
                  .map(
                    (r, i) =>
                      `<button type="button" class="choice ${i === 0 ? 'active' : ''}" data-ratio="${r.id}" aria-pressed="${i === 0}"><strong>${r.label}</strong><small>${r.id}</small></button>`
                  )
                  .join('')}
              </div>
              <div class="dialog-fields">
                <label class="dialog-field">
                  <span>Tempo</span>
                  <select id="export-pace">
                    ${Object.entries(PACES)
                      .map(([id, { label }]) => `<option value="${id}" ${id === 'sedang' ? 'selected' : ''}>${label} (${durations[id]} detik)</option>`)
                      .join('')}
                  </select>
                </label>
                <label class="dialog-field">
                  <span>Resolusi (Pro)</span>
                  <select id="export-quality">
                    <option value="1080p" selected>Full HD</option>
                    <option value="4k">4K</option>
                  </select>
                </label>
                <label class="dialog-field">
                  <span>Gerakan (Pro)</span>
                  <select id="export-fps">
                    <option value="30" selected>30 fps</option>
                    <option value="60">60 fps</option>
                  </select>
                </label>
              </div>
              <label class="dialog-check"><input type="checkbox" id="export-sound" checked /><span>Musik &amp; efek suara</span></label>
            </div>

            <div class="dialog-panel hidden" role="tabpanel" id="panel-gaya" aria-labelledby="tab-gaya" data-panel="gaya">
              <div class="choice-row" role="group" aria-label="Gaya peta">
                <button type="button" class="choice" data-style="klasik" aria-pressed="true"><strong>Klasik</strong><small>Peta putih, bersih</small></button>
                <button type="button" class="choice" data-style="tiket" aria-pressed="false"><strong>Tiket (Pro)</strong><small>Peta biru, info di tiket</small></button>
                <button type="button" class="choice" data-style="satelit" aria-pressed="false"><strong>Satelit (Pro)</strong><small>Citra bumi, garis menyala</small></button>
              </div>
              <div class="dialog-fields">
                <label class="dialog-field" data-video-only>
                  <span>Penanda</span>
                  <select id="export-marker">
                    <option value="dot" selected>Titik</option>
                    <option value="vehicle">Kendaraan</option>
                    <option value="photo">Foto sendiri (Pro)</option>
                  </select>
                </label>
                <label class="dialog-field" data-video-only>
                  <span>Rute lama</span>
                  <select id="export-history">
                    <option value="fade" selected>Menghilang</option>
                    <option value="keep">Tetap terlihat</option>
                  </select>
                </label>
                <label class="dialog-field">
                  <span>Warna rute (Pro)</span>
                  <select id="export-colors">
                    <option value="single" selected>Satu warna</option>
                    <option value="destinations">Per perjalanan</option>
                  </select>
                </label>
              </div>
              <div id="marker-photo-row" class="marker-photo-row hidden">
                <canvas id="marker-photo-thumb" width="72" height="72" aria-hidden="true"></canvas>
                <button type="button" id="btn-marker-photo" class="dialog-chip">Ganti foto</button>
                <span>Foto tidak diunggah.</span>
                <input type="file" id="marker-photo-input" class="sr-only" accept="image/*" tabindex="-1" aria-hidden="true" />
              </div>
              <label class="dialog-check"><input type="checkbox" id="export-cities" checked /><span>Tampilkan nama kota <span data-video-only>di akhir video</span></span></label>
            </div>

            <div class="dialog-panel hidden" role="tabpanel" id="panel-privasi" aria-labelledby="tab-privasi" data-panel="privasi">
              <label class="dialog-check"><input type="checkbox" id="export-privacy" checked /><span>Samarkan rumah &amp; tempat yang sering dikunjungi (digeser sampai ±2 km)</span></label>
              <p class="dialog-note">File dan rutemu diproses di perangkat ini, tidak diunggah.</p>
            </div>

            <div id="qris-payment-panel" class="qris-panel hidden">
              <div class="qris-header">
                <span class="qris-badge">QRIS</span>
                <span id="qris-mode-badge" class="qris-mode-pill">QRIS</span>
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
                <a id="btn-qris-pay" class="dialog-cta hidden" target="_blank" rel="noopener">Bayar di iPaymu</a>
                <button type="button" id="btn-qris-simulate" class="dialog-cta hidden"></button>
                <button type="button" id="btn-qris-download" class="dialog-chip">Unduh QRIS</button>
                <button type="button" id="btn-qris-cancel" class="dialog-chip">Batal</button>
              </div>
            </div>

            <div id="export-progress-box" class="export-progress-box hidden">
              <div class="progress-track">
                <div id="export-progress-fill" class="progress-fill" style="width:0%"></div>
              </div>
              <p id="export-progress-label">Menyiapkan renderer...</p>
            </div>

            <div id="export-actions-area" class="export-actions-area">
              <div class="pay-bar">
                <div data-video-only>
                  <strong id="pro-price">${formatRupiah(EXPORT_PRICE_IDR)}</strong>
                  <small id="pro-note"></small>
                </div>
                <div class="hidden" data-poster-only>
                  <strong>Gratis</strong>
                  <small>Tanpa watermark</small>
                </div>
                <button type="button" id="btn-free-export" class="pay-free">Gratis, ada watermark</button>
                <button type="button" id="btn-share-poster" class="pay-free hidden" data-poster-only>Bagikan</button>
                <button type="button" id="btn-start-export" class="dialog-cta"></button>
              </div>
              <p class="dialog-note" id="free-note">Versi gratis: 720p, watermark, dan tanpa pilihan bertanda Pro.</p>
            </div>
          </div>
        </div>
      </div>
    `;

    modalHost.classList.remove('hidden');

    let selectedRatio = '9:16';
    let view = 'video'; // or 'poster'
    let tab = 'gaya'; // or 'ukuran', 'privasi'
    let mapStyle = 'klasik'; // or 'tiket', 'satelit'
    let photo = null;
    let posterRequest = 0;
    let posterFile = null; // made with the preview: sharing must start right after the tap
    const card = modalHost.querySelector('.export-modal-card');
    const ratioBtns = modalHost.querySelectorAll('[data-ratio]');
    const viewBtns = modalHost.querySelectorAll('[data-view]');
    const styleBtns = modalHost.querySelectorAll('[data-style]');
    const btnFree = modalHost.querySelector('#btn-free-export');
    const tabBtns = modalHost.querySelectorAll('[data-tab]');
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
    const posterLocked = () => view === 'poster' && !paid;

    /** `free` gives the version with a watermark, without the Pro choices. The preview shows them all. */
    function readOptions({ free = posterLocked() } = {}) {
      return {
        trip: modalHost.querySelector('#export-privacy').checked ? privateTrip : trip,
        title: modalHost.querySelector('#export-title').value.trim() || defaultJourneyTitle(trip),
        aspectRatio: selectedRatio,
        quality: free ? 'free' : modalHost.querySelector('#export-quality').value,
        fps: free ? 30 : Number(modalHost.querySelector('#export-fps').value),
        durationSec: durations[modalHost.querySelector('#export-pace').value],
        sound: modalHost.querySelector('#export-sound').checked,
        watermark: free,
        licenseKey,
        look: {
          style: free ? 'klasik' : mapStyle,
          marker: free && markerSelect.value === 'photo' ? 'dot' : markerSelect.value,
          cities: modalHost.querySelector('#export-cities').checked,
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
      if (await shareFile(data)) track('export_selesai', kind);
    }

    async function exportVideo(options) {
      const result = await startVideoRender(options);
      if (!result) return;
      const inApp = isInAppBrowser();
      const file = new File([result.blob], result.filename, { type: result.blob.type.split(';')[0] });
      const canShare = Boolean(navigator.canShare?.({ files: [file] }));
      const btnResultShare = modalHost.querySelector('#btn-result-share');
      const btnResultDownload = modalHost.querySelector('#btn-result-download');
      const video = modalHost.querySelector('#export-result-video');

      clearResult();
      resultUrl = URL.createObjectURL(file);
      video.poster = previewCanvas.toDataURL('image/jpeg');
      video.src = resultUrl;
      btnResultShare.classList.toggle('hidden', !canShare);
      btnResultShare.onclick = () => shareFile({ files: [file] });
      btnResultDownload.onclick = () => triggerDownload(file, file.name);

      let note = 'Unduhan dimulai otomatis. Kalau filenya tidak muncul, pakai tombol di bawah.';
      if (inApp) {
        note = `Browser di dalam aplikasi sering memblokir unduhan. ${canShare ? 'Pakai Simpan / Bagikan. ' : ''}Kalau filenya tidak muncul, buka situs ini di Chrome atau Safari, lalu unggah file yang sama.`;
      }
      if (options.sound && !result.hasSound) note += ' Video ini tanpa suara karena browser tidak mendukung encoder audio.';
      modalHost.querySelector('#export-result-note').textContent = note;
      card.classList.add('has-result');
      (canShare ? btnResultShare : btnResultDownload).focus();
      // An unhandled download can replace the page in a web view, and the video with it.
      if (!inApp) triggerDownload(file, file.name);
    }

    function editAgain() {
      const video = modalHost.querySelector('#export-result-video');
      video.removeAttribute('src');
      video.load();
      clearResult();
      card.classList.remove('has-result');
      rebuildPreview();
      btnStart.focus();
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
      const locked = posterLocked();
      const mark = (btns, isOn) =>
        btns.forEach((btn) => {
          btn.classList.toggle('active', isOn(btn));
          btn.setAttribute('aria-pressed', String(isOn(btn)));
        });
      if (view === 'poster' && tab === 'ukuran') tab = 'gaya'; // a poster has one size
      modalHost.querySelectorAll('[data-video-only]').forEach((el) => el.classList.toggle('hidden', view === 'poster'));
      modalHost.querySelectorAll('[data-poster-only]').forEach((el) => el.classList.toggle('hidden', view === 'video'));
      if (locked) mapStyle = 'klasik';
      mark(viewBtns, (btn) => btn.dataset.view === view);
      mark(styleBtns, (btn) => btn.dataset.style === mapStyle);
      styleBtns.forEach((btn) => (btn.disabled = locked && btn.dataset.style !== 'klasik'));
      colorsSelect.disabled = locked;
      syncTabs();
      syncPhotoRow();
      syncPayment();
      rebuildPreview();
    }

    function syncTabs() {
      tabBtns.forEach((btn) => {
        btn.setAttribute('aria-selected', String(btn.dataset.tab === tab));
        btn.tabIndex = btn.dataset.tab === tab ? 0 : -1;
      });
      modalHost.querySelectorAll('[data-panel]').forEach((el) => el.classList.toggle('hidden', el.dataset.panel !== tab));
    }

    function syncPayment() {
      if (TESTER_PROMO) {
        modalHost.querySelector('#pro-price').innerHTML = `Rp 0 <s>${formatRupiah(EXPORT_PRICE_IDR)}</s>`;
        modalHost.querySelector('#pro-note').textContent = 'Promo masa tester';
      } else {
        modalHost.querySelector('#pro-price').textContent = paid ? 'Pro aktif' : formatRupiah(EXPORT_PRICE_IDR);
        modalHost.querySelector('#pro-note').textContent = paid ? 'File ini sudah dibayar' : 'Sekali bayar untuk file ini';
      }
      btnFree.classList.toggle('hidden', view === 'poster' || paid);
      btnStart.disabled = view === 'video' && checkingPayment;
      if (view === 'poster') btnStart.textContent = 'Unduh PNG';
      else if (checkingPayment) btnStart.textContent = 'Memeriksa Pro…';
      else btnStart.textContent = paid ? 'Export video' : 'Bayar QRIS';
      modalHost.querySelector('#free-note').classList.toggle('hidden', view === 'poster' || paid);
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
      if (paid && !TESTER_PROMO && view === 'poster') syncDialog();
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

    function selectRatio(ratio) {
      selectedRatio = ratio;
      ratioBtns.forEach((b) => {
        b.classList.toggle('active', b.dataset.ratio === ratio);
        b.setAttribute('aria-pressed', String(b.dataset.ratio === ratio));
      });
    }

    ratioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectRatio(btn.dataset.ratio);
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
    tabBtns.forEach((btn, i) => {
      btn.addEventListener('click', () => {
        tab = btn.dataset.tab;
        syncTabs();
      });
      btn.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        const open = [...tabBtns].filter((b) => !b.classList.contains('hidden'));
        const next = open[(open.indexOf(tabBtns[i]) + step + open.length) % open.length];
        next.click();
        next.focus();
      });
    });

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
    modalHost.querySelector('#export-pace').addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-title')?.addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-privacy').addEventListener('change', rebuildPreview);
    modalHost.querySelector('#export-cities').addEventListener('change', rebuildPreview);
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
      // A stray tap must not throw away a finished video.
      if (e.target.id === 'export-modal-backdrop' && !card.classList.contains('has-result')) closeModal();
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
    modalHost.querySelector('#btn-result-edit').addEventListener('click', editAgain);
    btnFree.addEventListener('click', () => exportVideo(readOptions({ free: true })));
    btnStart.addEventListener('click', () => {
      const options = readOptions();
      if (view === 'poster') {
        downloadPoster(options);
        return;
      }
      if (paid) {
        exportVideo(options);
        return;
      }
      openQrisPaymentFlow(licenseKey, () => {
        paid = true;
        syncPayment();
        exportVideo(options);
      });
    });

    // Only changed fields are kept: the default title depends on the chosen period.
    const fields = [...card.querySelectorAll('.export-panel :is(select, input:not([type="file"]))')];
    const valueOf = (el) => (el.type === 'checkbox' ? el.checked : el.value);
    const defaults = fields.map(valueOf);
    const file = trip.licenseKey || trip.id;
    if (settings?.file === file) {
      ({ view, tab, mapStyle, photo } = settings);
      selectRatio(settings.ratio);
      for (const [id, value] of settings.changed) {
        const el = modalHost.querySelector(`#${id}`);
        el[el.type === 'checkbox' ? 'checked' : 'value'] = value;
      }
    }
    saveSettings = () => {
      const changed = fields.filter((el, i) => valueOf(el) !== defaults[i]).map((el) => [el.id, valueOf(el)]);
      settings = { file, view, tab, mapStyle, photo, ratio: selectedRatio, changed };
    };

    syncDialog();
    checkPayment();
  }

  return { open, close: closeModal };
}
