import { FlightyMapCanvas } from '../map/mapCanvas.js';
import { VEHICLE_META } from '../parsers/vehicleClassifier.js';
import {
  computeGlobalProgress,
  formatDistance,
  formatDuration,
  mapGlobalProgressToLeg,
} from '../ui/playbackHud.js';

export const EXPORT_PRICE_IDR = 10000;

export const EXPORT_ASPECT_RATIOS = {
  '9:16': { id: '9:16', label: '9:16 Reels / TikTok', free: [720, 1280], '1080p': [1080, 1920], '4k': [2160, 3840] },
  '1:1': { id: '1:1', label: '1:1 Square', free: [720, 720], '1080p': [1080, 1080], '4k': [2160, 2160] },
  '16:9': { id: '16:9', label: '16:9 Widescreen', free: [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] },
};

function pickRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawHudOverlay(ctx, width, height, trip, sample, globalProgress, watermark) {
  const scale = Math.min(width, height) / 1080;
  const pad = Math.round(36 * scale);
  const leg = sample?.leg;
  const vehicle = leg?.vehicle || 'car';
  const meta = VEHICLE_META[vehicle] || VEHICLE_META.car;

  // Top trip title pill
  ctx.save();
  const topH = Math.round(76 * scale);
  const topW = Math.min(width - pad * 2, Math.round(740 * scale));
  drawRoundedRect(ctx, pad, pad, topW, topH, 18 * scale);
  ctx.fillStyle = 'rgba(7, 11, 20, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.stroke();

  ctx.fillStyle = '#38BDF8';
  ctx.font = `700 ${Math.round(18 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText('JYALAN-JYALAN', pad + 20 * scale, pad + 28 * scale);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.round(24 * scale)}px Inter, system-ui, sans-serif`;
  const titleText = (trip?.title || 'Trip Replay').slice(0, 36);
  ctx.fillText(titleText, pad + 20 * scale, pad + 58 * scale);

  // Bottom telemetry bar
  const botH = Math.round(112 * scale);
  const botY = height - pad - botH;
  const botW = width - pad * 2;
  drawRoundedRect(ctx, pad, botY, botW, botH, 22 * scale);
  ctx.fillStyle = 'rgba(7, 11, 20, 0.84)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.stroke();

  // Vehicle badge dot
  ctx.fillStyle = meta.color || '#38BDF8';
  ctx.beginPath();
  ctx.arc(pad + 28 * scale, botY + 34 * scale, 8 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = meta.color || '#38BDF8';
  ctx.font = `700 ${Math.round(18 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText((meta.label || vehicle).toUpperCase(), pad + 46 * scale, botY + 40 * scale);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `600 ${Math.round(22 * scale)}px Inter, system-ui, sans-serif`;
  const legLabel = leg ? `${leg.fromName || 'Origin'} → ${leg.toName || 'Dest'}` : 'Route';
  ctx.fillText(legLabel.slice(0, 34), pad + 20 * scale, botY + 74 * scale);

  const speedText = `${Math.round(sample?.speedKmh || 0)} km/h`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.round(26 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText(speedText, pad + botW - 22 * scale, botY + 44 * scale);

  const distText = formatDistance(trip?.totalDistanceMeters || 0);
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 ${Math.round(18 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText(distText, pad + botW - 22 * scale, botY + 74 * scale);
  ctx.textAlign = 'left';

  // Progress bar inside bottom HUD
  const barX = pad + 20 * scale;
  const barY = botY + botH - 18 * scale;
  const barW = botW - 40 * scale;
  const barH = Math.max(4, Math.round(6 * scale));
  drawRoundedRect(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.fill();

  const fillW = Math.max(barH, barW * Math.max(0, Math.min(1, globalProgress)));
  drawRoundedRect(ctx, barX, barY, fillW, barH, barH / 2);
  ctx.fillStyle = meta.color || '#38BDF8';
  ctx.fill();

  if (watermark) {
    ctx.save();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.34)';
    ctx.font = `700 ${Math.round(26 * scale)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText('Jyalan-Jyalan • Preview', width - pad, pad + 42 * scale);
    ctx.restore();
  }

  ctx.restore();
}

function drawRecapCard(ctx, width, height, trip, alpha) {
  if (alpha <= 0.01) return;
  const scale = Math.min(width, height) / 1080;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  ctx.fillRect(0, 0, width, height);

  const cardW = Math.min(width * 0.86, Math.round(820 * scale));
  const cardH = Math.round(440 * scale);
  const cardX = (width - cardW) / 2;
  const cardY = (height - cardH) / 2;

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28 * scale);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = Math.max(2, 2.5 * scale);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#38BDF8';
  ctx.font = `700 ${Math.round(20 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText('TRIP RECAP • JYALAN-JYALAN', width / 2, cardY + 56 * scale);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 ${Math.round(36 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText((trip?.title || 'My Journey').slice(0, 32), width / 2, cardY + 110 * scale);

  const totalDist = formatDistance(trip?.totalDistanceMeters || 0);
  const totalDur = formatDuration(trip?.totalDurationMs || 0);
  const legCount = String(trip?.legs?.length || 0);
  const uniqueVehicles = [...new Set((trip?.legs || []).map((l) => VEHICLE_META[l.vehicle]?.label || l.vehicle))].slice(0, 4).join(' • ');

  const stats = [
    ['TOTAL DISTANCE', totalDist],
    ['DURATION', totalDur],
    ['SEGMENTS', legCount],
  ];
  const colW = cardW / 3;
  stats.forEach(([label, val], idx) => {
    const cx = cardX + colW * idx + colW / 2;
    ctx.fillStyle = '#94A3B8';
    ctx.font = `600 ${Math.round(16 * scale)}px Inter, system-ui, sans-serif`;
    ctx.fillText(label, cx, cardY + 200 * scale);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `800 ${Math.round(30 * scale)}px Inter, system-ui, sans-serif`;
    ctx.fillText(val, cx, cardY + 244 * scale);
  });

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 ${Math.round(20 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText(uniqueVehicles || 'Multi-Modal', width / 2, cardY + 340 * scale);

  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${Math.round(16 * scale)}px Inter, system-ui, sans-serif`;
  ctx.fillText('jyalan-jyalan.netlify.app', width / 2, cardY + 394 * scale);
  ctx.restore();
}

export async function renderAndRecordTripVideo({
  trip,
  aspectRatio = '9:16',
  quality = '1080p',
  fps = 30,
  durationSec = 12,
  showRecapCard = true,
  watermark = false,
  tilesEnabled = true,
  onProgress,
  signal,
}) {
  if (!trip || !Array.isArray(trip.legs) || trip.legs.length === 0) {
    throw new Error('Tidak ada data perjalanan untuk di-export.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser tidak mendukung MediaRecorder untuk export video.');
  }

  const ratioSpec = EXPORT_ASPECT_RATIOS[aspectRatio] || EXPORT_ASPECT_RATIOS['9:16'];
  const [width, height] = ratioSpec[quality] || ratioSpec['1080p'];

  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-99999px;top:0;width:${width}px;height:${height}px;overflow:hidden;pointer-events:none;`;
  document.body.appendChild(host);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');

  let exportMap = null;
  let recorder = null;

  try {
    exportMap = new FlightyMapCanvas(host);
    exportMap.setTileLayerEnabled(Boolean(tilesEnabled));
    exportMap.setTrip(trip);
    exportMap.fitTripBounds();

    // Give map tiles a short warmup window if online
    await new Promise((r) => setTimeout(r, tilesEnabled ? 450 : 120));

    const mimeType = pickRecorderMimeType();
    const stream = outCanvas.captureStream(fps);
    recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: quality === '4k' ? 14_000_000 : 6_500_000 })
      : new MediaRecorder(stream);

    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stoppedPromise = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (e) => reject(e?.error || new Error('MediaRecorder error'));
    });

    recorder.start(200);

    const totalFrames = Math.max(30, Math.round(durationSec * fps));
    const frameIntervalMs = 1000 / fps;
    const recapStart = showRecapCard ? 0.80 : 1.01;

    for (let f = 0; f <= totalFrames; f += 1) {
      if (signal?.aborted) {
        throw new DOMException('Export dibatalkan', 'AbortError');
      }

      const rawT = f / totalFrames;
      const routeProgress = showRecapCard ? Math.min(1, rawT / recapStart) : rawT;
      const mapped = mapGlobalProgressToLeg(trip, routeProgress);

      if (mapped?.leg) {
        exportMap.setActiveLeg(mapped.leg.id);
        exportMap.setPlaybackState({
          progress: mapped.legProgress,
          currentLegId: mapped.leg.id,
          position: { lat: mapped.sample.lat, lng: mapped.sample.lng },
          headingDeg: mapped.sample.headingDeg,
          vehicle: mapped.leg.vehicle,
          isPlaying: true,
          followCamera: true,
        });
      }

      // Synchronous render onto FlightyMapCanvas
      if (typeof exportMap._render === 'function') {
        exportMap._render();
      }
      const srcCanvas = exportMap.canvas || host.querySelector('canvas');
      outCtx.clearRect(0, 0, width, height);
      if (srcCanvas) {
        outCtx.drawImage(srcCanvas, 0, 0, width, height);
      }

      drawHudOverlay(outCtx, width, height, trip, mapped, routeProgress, watermark);

      if (showRecapCard && rawT >= recapStart) {
        const recapAlpha = Math.min(1, (rawT - recapStart) / 0.08);
        drawRecapCard(outCtx, width, height, trip, recapAlpha);
      }

      if (typeof onProgress === 'function') {
        onProgress(rawT);
      }

      await new Promise((r) => setTimeout(r, frameIntervalMs));
    }

    recorder.stop();
    await stoppedPromise;

    const finalMime = recorder.mimeType || mimeType || 'video/webm';
    const extension = finalMime.includes('mp4') ? 'mp4' : 'webm';
    const slug = (trip.title || 'jyalan-jyalan').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    const filename = `${slug}-${aspectRatio.replace(':', 'x')}-${quality}.${extension}`;

    return {
      blob: new Blob(chunks, { type: finalMime }),
      mimeType: finalMime,
      extension,
      filename,
    };
  } finally {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (exportMap && typeof exportMap.destroy === 'function') {
      exportMap.destroy();
    }
    host.remove();
  }
}
