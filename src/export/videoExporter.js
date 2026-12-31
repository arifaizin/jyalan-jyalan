import { createBasemap } from '../map/basemap.js';
import { placeNameAt } from '../map/placeNames.js';
import { buildJourney } from './journey.js';
import { getVehicleSvg } from '../map/vehicleIcons.js';
import { VEHICLE_TYPES } from '../parsers/vehicleClassifier.js';
import { hasPro } from './license.js';
import { renderSoundtrack } from './soundtrack.js';

export const EXPORT_PRICE_IDR = 10000;

export const EXPORT_ASPECT_RATIOS = {
  '9:16': { id: '9:16', label: 'Story', free: [720, 1280], '1080p': [1080, 1920], '4k': [2160, 3840] },
  '1:1': { id: '1:1', label: 'Feed', free: [720, 720], '1080p': [1080, 1080], '4k': [2160, 2160] },
  '16:9': { id: '16:9', label: 'YouTube', free: [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] },
};

const VIDEO_BITRATE = { free: 5_000_000, '1080p': 10_000_000, '4k': 32_000_000 };
const SITE = 'https://jyalan-jyalan.netlify.app';
const LOGICAL_SHORT_SIDE = 400;
const TRAIL_BANDS = 24;
// Frames are read back for encoding anyway, and drawing them on the GPU crashed Chrome on Intel.
const CPU_CANVAS = { willReadFrequently: true };
const ORANGE = '#F0672F';
const DESTINATION_COLORS = [ORANGE, '#2563EB', '#0D9488', '#7C3AED', '#CA8A04', '#16A34A', '#A21C3D', '#0891B2'];
const NAVY = '#14213D';
const SLATE = '#3B4A66';
const PAPER = '255, 252, 251';
const BODY_FONT = 'Karla, system-ui, sans-serif';
/** Map colours, lettering and frame. `ticket` puts the figures on a boarding pass instead of a fade to paper. */
const STYLES = {
  klasik: { map: 'light', titleFont: '"Bricolage Grotesque", system-ui, sans-serif', ticket: false },
  tiket: { map: 'periwinkle', titleFont: '"Plus Jakarta Sans", system-ui, sans-serif', ticket: true },
  satelit: { map: 'satellite', titleFont: '"Plus Jakarta Sans", system-ui, sans-serif', ticket: true, glow: true },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

let fontsPromise = null;
function loadFonts() {
  fontsPromise ??= Promise.allSettled(
    [
      ['Bricolage Grotesque', 'bricolage-grotesque-800.woff2', '800'],
      ['Karla', 'karla.woff2', '400 800'],
      ['Plus Jakarta Sans', 'plus-jakarta-sans.woff2', '400 800'],
    ].map(async ([family, file, weight]) => {
      const url = new URL(`../../assets/fonts/${file}`, import.meta.url);
      document.fonts.add(await new FontFace(family, `url(${url})`, { weight }).load());
    })
  );
  return fontsPromise;
}

let iconsPromise = null;
/** White vehicle icons by type. */
function loadIcons() {
  iconsPromise ??= Promise.all(
    VEHICLE_TYPES.map(async (type) => {
      const img = new Image();
      img.src = `data:image/svg+xml,${encodeURIComponent(getVehicleSvg(type, 96, '#FFFFFF'))}`;
      await img.decode();
      return [type, img];
    })
  ).then(Object.fromEntries);
  return iconsPromise;
}

/** How the journey is drawn. Can change while the preview plays. */
export const DEFAULT_LOOK = {
  style: 'klasik', // or 'tiket' or 'satelit' (Pro). Needs a new renderer, unlike the rest.
  marker: 'dot', // or 'vehicle', or 'photo' with a square `photo` image
  history: 'fade', // or 'keep'
  colors: 'single', // or 'destinations'
  cities: true, // names on the poster and the video's last frames. Needs a new renderer too.
};

function formatKm(meters) {
  const km = meters / 1000;
  return `${km.toLocaleString('id-ID', { maximumFractionDigits: km < 100 ? 1 : 0 })} km`;
}

function formatDate(ms, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  return Number.isFinite(ms) && ms !== null ? new Date(ms).toLocaleDateString('id-ID', options) : '';
}

function formatDateRange(startMs, endMs) {
  const [start, end] = [formatDate(startMs), formatDate(endMs)];
  if (start === end) return end;
  const sameYear = new Date(startMs).getFullYear() === new Date(endMs).getFullYear();
  return `${sameYear ? formatDate(startMs, { day: 'numeric', month: 'short' }) : start} – ${end}`;
}

/** Sets the largest font up to `size` that keeps `text` within `maxWidth`. */
function fitFont(ctx, text, weight, size, family, maxWidth) {
  ctx.font = `${weight} ${size}px ${family}`;
  const width = ctx.measureText(text).width;
  if (width > maxWidth) ctx.font = `${weight} ${(size * maxWidth) / width}px ${family}`;
}

/** Draws any moment of the journey onto a canvas. Shared by the preview and the export. */
async function createJourneyRenderer({ trip, title, durationSec, watermark, width, height, look = DEFAULT_LOOK, overviewArea }) {
  const scale = Math.min(width, height) / LOGICAL_SHORT_SIDE;
  const w = width / scale;
  const h = height / scale;
  const tall = h > w * 1.2;
  const cityLines = look.cities ? (tall ? 3 : 1) : 0;
  overviewArea ??= tall
    ? { top: 50, bottom: h - 200 - cityLines * 18, side: 30 }
    : { top: 40, bottom: h - 145 - cityLines * 18, side: 36 };
  const { map: mapTheme, titleFont, ticket, glow } = STYLES[look.style] ?? STYLES.klasik;
  const journey = buildJourney(trip, { durationSec, width: w, height: h, overviewArea });
  const [basemap, icons] = await Promise.all([createBasemap(w, h, scale, mapTheme), loadIcons(), loadFonts()]);
  const colorOf = (p) =>
    look.colors === 'destinations' ? DESTINATION_COLORS[p.group % DESTINATION_COLORS.length] : ORANGE;

  const cities = [];
  const citiesReady = (async () => {
    if (!look.cities) return;
    for (const { group, ...point } of journey.destinations) {
      const name = await placeNameAt(point);
      if (name && !cities.some((c) => c.name === name)) cities.push({ name, group });
    }
  })();

  const trailCanvas = document.createElement('canvas');
  trailCanvas.width = width;
  trailCanvas.height = height;
  const trailCtx = trailCanvas.getContext('2d', CPU_CANVAS);

  function strokePath(ctx, points, toScreen) {
    ctx.beginPath();
    points.forEach((p, i) => {
      const [x, y] = toScreen(p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  /** The bright middle of a neon line. */
  function strokeCore(ctx, points, toScreen) {
    if (!glow) return;
    const { lineWidth, strokeStyle, lineCap } = ctx;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = lineWidth * 0.35;
    ctx.lineCap = 'butt'; // round ends of neighbouring runs would overlap into beads
    strokePath(ctx, points, toScreen);
    Object.assign(ctx, { lineWidth, strokeStyle, lineCap });
  }

  /** Wide faint strokes under a line. Canvas shadows look alike but made the export 3x slower. */
  function strokeHalo(ctx, points, toScreen, alpha) {
    if (!glow) return;
    const { lineWidth } = ctx;
    for (const [width, strength] of [[19, 0.1], [13, 0.17], [8, 0.36]]) {
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha * strength;
      strokePath(ctx, points, toScreen);
    }
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = alpha;
  }

  /** The whole track up to `now`, one stroke per colour. */
  function drawTrack(ctx, now, toScreen, alpha) {
    const { nodes } = journey;
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.6;
    for (let start = 0; start < nodes.length - 1 && nodes[start + 1].t <= now; ) {
      const color = colorOf(nodes[start + 1]);
      let end = start + 1;
      while (end < nodes.length - 1 && nodes[end + 1].t <= now && colorOf(nodes[end + 1]) === color) end += 1;
      ctx.strokeStyle = color;
      strokeHalo(ctx, nodes.slice(start, end + 1), toScreen, alpha);
      strokePath(ctx, nodes.slice(start, end + 1), toScreen);
      strokeCore(ctx, nodes.slice(start, end + 1), toScreen);
      start = end;
    }
    ctx.globalAlpha = 1;
  }

  /** Light around the trail. Ever shorter pieces up to the marker add up, so it fades without seams. */
  function drawTrailHalo(ctx, points, now, toScreen, alpha) {
    const layers = 6;
    Object.assign(ctx, { lineCap: 'round', lineJoin: 'round' });
    for (let start = 0; start < points.length - 1; ) {
      const color = colorOf(points[start + 1]);
      let end = start + 1;
      while (end < points.length - 1 && colorOf(points[end + 1]) === color) end += 1;
      ctx.strokeStyle = color;
      for (let k = layers; k > 0; k -= 1) {
        const from = now - (journey.trailSec * k) / layers;
        const piece = points.slice(start, end + 1).filter((p) => p.t >= from);
        if (piece.length > 1) strokeHalo(ctx, piece, toScreen, alpha / layers);
      }
      start = end;
    }
    ctx.globalAlpha = 1;
  }

  function drawTrail(ctx, trail, now, toScreen, alpha) {
    trailCtx.setTransform(1, 0, 0, 1, 0, 0);
    trailCtx.clearRect(0, 0, width, height);
    trailCtx.setTransform(scale, 0, 0, scale, 0, 0);
    trailCtx.lineCap = 'round';
    trailCtx.lineJoin = 'round';

    // Split long straight segments so the fade is gradual along them.
    const step = journey.trailSec / TRAIL_BANDS;
    const points = [];
    trail.forEach((p, i) => {
      const prev = trail[i - 1];
      const parts = prev ? Math.ceil((p.t - prev.t) / step) : 0;
      for (let k = 1; k < parts; k += 1) {
        const f = k / parts;
        points.push({
          x: prev.x + (p.x - prev.x) * f,
          y: prev.y + (p.y - prev.y) * f,
          t: prev.t + (p.t - prev.t) * f,
          group: p.group,
        });
      }
      points.push(p);
    });
    if (glow) drawTrailHalo(ctx, points, now, toScreen, alpha);
    const cores = [];
    const bandOf = (p) => Math.ceil(clamp01(1 - (now - p.t) / journey.trailSec) * TRAIL_BANDS);
    for (let start = 0; start < points.length - 1; ) {
      const band = bandOf(points[start + 1]);
      const color = colorOf(points[start + 1]);
      const sameRun = (p) => bandOf(p) === band && colorOf(p) === color;
      let end = start + 1;
      while (end < points.length - 1 && sameRun(points[end + 1])) end += 1;
      const run = points.slice(start, end + 1);
      const strength = band / TRAIL_BANDS;
      const opacity = Math.min(1, 0.12 + strength * 1.3);
      trailCtx.strokeStyle = color;
      trailCtx.lineWidth = 2.6 + 2.8 * strength;
      if (opacity < 1) {
        // Replace instead of blending, so overlapping runs do not darken each other.
        trailCtx.globalCompositeOperation = 'destination-out';
        trailCtx.globalAlpha = 1;
        strokePath(trailCtx, run, toScreen);
      }
      trailCtx.globalCompositeOperation = 'source-over';
      trailCtx.globalAlpha = opacity;
      strokePath(trailCtx, run, toScreen);
      cores.push([run, trailCtx.lineWidth, opacity]);
      start = end;
    }
    // Last, or the end of each run would cover the core of the one before.
    for (const [run, lineWidth, globalAlpha] of cores) {
      Object.assign(trailCtx, { lineWidth, globalAlpha });
      strokeCore(trailCtx, run, toScreen);
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(trailCanvas, 0, 0, w, h);
    ctx.globalAlpha = 1;
  }

  function drawMarker(ctx, frame, [x, y], t) {
    const color = colorOf(frame.dot);
    const icon = look.marker === 'vehicle' ? icons[frame.marker.vehicle] : null;
    const photo = look.marker === 'photo' ? look.photo : null;
    const size = photo ? 1.65 : icon ? 1.35 : 1;
    const disc = (radius, fill) => {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    const pulse = (t % 1.5) / 1.5;
    ctx.globalAlpha = 0.34 * (1 - pulse) + 0.03;
    disc((ticket ? 5 : 12 * size) + 18 * pulse, color);
    ctx.globalAlpha = 1;
    if (ticket) {
      // The disc below becomes the head of a map pin that stands on the route.
      const r = 12 * size;
      const tipY = y;
      y -= r * 1.75;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.88, y + r * 0.48);
      ctx.lineTo(x, tipY);
      ctx.lineTo(x + r * 0.88, y + r * 0.48);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }
    ctx.save();
    ctx.shadowColor = 'rgba(20, 33, 61, 0.35)';
    ctx.shadowBlur = 5 * scale;
    disc(12 * size, '#FFFFFF');
    ctx.restore();
    if (photo) {
      disc(18.2, color);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, 16.4, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(photo, x - 16.4, y - 16.4, 32.8, 32.8);
      ctx.restore();
      return;
    }
    disc(9.2 * size * (icon ? 1.08 : 1), color);
    if (!icon) {
      disc(3.6, '#FFFFFF');
      return;
    }
    ctx.save();
    ctx.translate(x, y);
    // Seen from above, only a plane may point any way; a tilted bus looks like an accident.
    if (frame.marker.vehicle === 'plane') ctx.rotate(frame.marker.heading);
    ctx.drawImage(icon, -8.5, -8.5, 17, 17);
    ctx.restore();
  }

  /** Fades the map to paper from one edge towards another. */
  function drawVeil(ctx, from, to) {
    const g = ctx.createLinearGradient(0, from, 0, to);
    g.addColorStop(0, `rgba(${PAPER}, 1)`);
    g.addColorStop(0.62, `rgba(${PAPER}, 0.92)`);
    g.addColorStop(1, `rgba(${PAPER}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, Math.min(from, to), w, Math.abs(to - from));
  }

  function drawVeils(ctx, overview) {
    if (!ticket) drawVeil(ctx, h, h - (tall ? 190 : 150) - ((tall ? 70 : 20) + cityLines * 18) * overview);
  }

  /** Card with two half-round cuts, like a ticket. The cuts sit at `cutX` (top and bottom) or `cutY` (sides). */
  function drawTicket(ctx, { x, y, width: cw, height: ch, cutX, cutY }) {
    const cut = 8;
    ctx.save();
    ctx.shadowColor = 'rgba(22, 34, 90, 0.28)';
    ctx.shadowBlur = 16 * scale;
    ctx.shadowOffsetY = 5 * scale;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(x + 20, y);
    if (cutX) ctx.arc(cutX, y, cut, Math.PI, 0, true);
    ctx.arcTo(x + cw, y, x + cw, y + ch, 20);
    if (cutY) ctx.arc(x + cw, cutY, cut, -Math.PI / 2, Math.PI / 2, true);
    ctx.arcTo(x + cw, y + ch, x, y + ch, 20);
    if (cutX) ctx.arc(cutX, y + ch, cut, 0, Math.PI, true);
    ctx.arcTo(x, y + ch, x, y, 20);
    if (cutY) ctx.arc(x, cutY, cut, Math.PI / 2, -Math.PI / 2, true);
    ctx.arcTo(x, y, x + cw, y, 20);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (!cutY) return;
    ctx.save();
    ctx.strokeStyle = '#D3DAF7';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(x + 18, cutY);
    ctx.lineTo(x + cw - 18, cutY);
    ctx.stroke();
    ctx.restore();
  }

  /** Large centred title, date range and total distance, stacked above `totalY`. */
  function drawOverviewText(ctx, alpha, totalY) {
    ctx.globalAlpha = alpha;
    const range = formatDateRange(journey.startMs, journey.endMs);
    const rangeY = totalY - (tall ? 56 : 40);
    const titleY = rangeY - 24;
    const maxWidth = Math.min(w, LOGICAL_SHORT_SIDE) - 64;
    ctx.textAlign = 'center';
    ctx.fillStyle = NAVY;
    fitFont(ctx, title, 800, tall ? 36 : 28, titleFont, maxWidth);
    ctx.fillText(title, w / 2, titleY);

    ctx.font = `600 15px ${BODY_FONT}`;
    ctx.fillStyle = SLATE;
    ctx.fillText(range, w / 2, rangeY);
    const half = ctx.measureText(range).width / 2 + 10;
    ctx.fillStyle = ORANGE;
    ctx.fillRect(w / 2 - half - 24, rangeY - 6, 24, 2);
    ctx.fillRect(w / 2 + half, rangeY - 6, 24, 2);

    const total = formatKm(journey.totalMeters);
    ctx.fillStyle = ticket ? ORANGE : NAVY;
    fitFont(ctx, total, 800, tall ? 54 : 38, titleFont, maxWidth);
    ctx.fillText(total, w / 2, totalY);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  /** The video's last seconds: the same text on a card, or on paper. */
  function drawOverview(ctx, alpha) {
    const cardWidth = Math.min(w, LOGICAL_SHORT_SIDE) - 28;
    const lines = layOutCities(ctx, cityLines, cardWidth - 50);
    const extra = lines.length * 18;
    if (ticket) {
      const cw = cardWidth;
      const ch = (tall ? 158 : 118) + extra;
      ctx.globalAlpha = alpha;
      drawTicket(ctx, { x: (w - cw) / 2, y: h - 24 - ch, width: cw, height: ch });
    }
    const totalY = h - (tall ? 52 : 36) - extra;
    drawOverviewText(ctx, alpha, totalY);
    ctx.globalAlpha = alpha;
    drawCities(ctx, lines, totalY + 22);
  }

  function drawCompass(ctx, cx, cy) {
    ctx.lineWidth = 1;
    for (let i = 0; i < 36; i += 1) {
      const angle = (i * Math.PI) / 18;
      const major = i % 9 === 0;
      ctx.strokeStyle = major ? NAVY : 'rgba(59, 74, 102, 0.35)';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * (major ? 14 : 16), cy + Math.sin(angle) * (major ? 14 : 16));
      ctx.lineTo(cx + Math.cos(angle) * 19, cy + Math.sin(angle) * 19);
      ctx.stroke();
    }
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 6, cy + 8);
    ctx.lineTo(cx, cy + 5);
    ctx.lineTo(cx - 6, cy + 8);
    ctx.closePath();
    ctx.fill();
  }

  /** Distance counter, date and progress while travelling. */
  function drawJourneyText(ctx, frame, alpha) {
    if (ticket) drawJourneyTicket(ctx, frame, alpha);
    else drawJourneyPaper(ctx, frame, alpha);
  }

  function drawJourneyPaper(ctx, frame, alpha) {
    const baseY = h - (tall ? 76 : 62);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = NAVY;
    fitFont(ctx, title, 800, 27, titleFont, w - 110);
    ctx.fillText(title, 24, baseY - 26);
    ctx.fillStyle = SLATE;
    ctx.font = `600 15px ${BODY_FONT}`;
    const parts = [formatKm(frame.dot.m), formatDate(frame.dot.ms)].filter(Boolean);
    ctx.fillText(parts.join(', '), 24, baseY);
    drawCompass(ctx, w - 43, baseY - 18);
    drawRoad(ctx, 24, h - (tall ? 47 : 38), w - 48, frame.progress, 7);
  }

  function drawJourneyTicket(ctx, frame, alpha) {
    ctx.globalAlpha = alpha;
    // Title chip
    fitFont(ctx, title, 800, 14, titleFont, w - 90);
    const chipW = ctx.measureText(title).width + 28;
    ctx.fillStyle = '#16225A';
    ctx.beginPath();
    ctx.roundRect(16, 18, chipW, 32, 16);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(title, 30, 39);

    const cw = Math.min(w - 28, 372);
    const [x, y, ch, stub] = [14, h - 122, 94, 88];
    const cutX = x + cw - stub;
    drawTicket(ctx, { x, y, width: cw, height: ch, cutX });
    const g = ctx.createLinearGradient(0, y, 0, y + ch);
    g.addColorStop(0, '#FF9A63');
    g.addColorStop(1, '#FF7F45');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cutX, y + 8);
    ctx.arc(cutX, y, 8, Math.PI / 2, 0, true);
    ctx.arcTo(x + cw, y, x + cw, y + ch, 20);
    ctx.arcTo(x + cw, y + ch, x, y + ch, 20);
    ctx.lineTo(cutX + 8, y + ch);
    ctx.arc(cutX, y + ch, 8, 0, -Math.PI / 2, true);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = SLATE;
    ctx.font = `600 12px ${BODY_FONT}`;
    ctx.fillText('Sudah ditempuh', x + 20, y + 25);
    ctx.fillStyle = NAVY;
    fitFont(ctx, formatKm(frame.dot.m), 800, 32, titleFont, cw - stub - 40);
    ctx.fillText(formatKm(frame.dot.m), x + 20, y + 57);
    drawRoad(ctx, x + 20, y + 76, cw - stub - 40, frame.progress, 8);

    const mid = cutX + stub / 2;
    ctx.drawImage(icons[frame.marker.vehicle], mid - 15, y + 18, 30, 30);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0E1638';
    ctx.font = `800 13px ${BODY_FONT}`;
    ctx.fillText(formatDate(frame.dot.ms, { day: 'numeric', month: 'short' }), mid, y + 67);
    ctx.font = `700 11px ${BODY_FONT}`;
    ctx.fillText(formatDate(frame.dot.ms, { year: 'numeric' }), mid, y + 81);
    ctx.textAlign = 'left';
  }

  /** Progress as a stretch of road with a dashed centre line. */
  function drawRoad(ctx, x, y, length, progress, thickness) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const [end, color] of [[length, '#D9DCE6'], [length * progress, ORANGE]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = thickness;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + end, y);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length * progress, y);
    ctx.stroke();
    ctx.restore();
  }

  function drawCredits(ctx) {
    ctx.font = `500 8px ${BODY_FONT}`;
    // Over imagery the credits need to be light.
    const dark = Boolean(basemap.imageryCredit);
    ctx.fillStyle = dark ? '#FFFFFF' : SLATE;
    ctx.textAlign = 'right';
    ctx.fillText(basemap.attribution, w - 12, h - 10);
    if (dark) ctx.fillText(basemap.imageryCredit, w - 12, h - 19);
    ctx.textAlign = 'left';
    // The link stays on every video and poster, Pro too.
    ctx.font = `700 9px ${BODY_FONT}`;
    ctx.fillText(SITE, 12, h - 10);
    if (watermark) {
      fitFont(ctx, SITE, 800, 22, titleFont, w - 48);
      ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.55)' : 'rgba(20, 33, 61, 0.32)';
      ctx.textAlign = 'center';
      ctx.fillText(SITE, w / 2, h * 0.7);
      ctx.textAlign = 'left';
    }
  }

  const projection = (camera) => {
    const world = 512 * 2 ** camera.zoom;
    return (p) => [w / 2 + (p.x - camera.x) * world, h / 2 + (p.y - camera.y) * world];
  };

  /** Three figures in a row. */
  function drawPosterFacts(ctx, y) {
    const days = Math.max(1, Math.ceil((journey.endMs - journey.startMs) / 86400000));
    const facts = [
      journey.newPlaces ? [String(journey.newPlaces), 'destinasi baru'] : [String(days), 'hari'],
      [formatKm(journey.farthestMeters), 'terjauh dari titik awal'],
      [formatKm(journey.longestMeters), 'perjalanan terpanjang'],
    ];
    ctx.textAlign = 'center';
    facts.forEach(([value, label], i) => {
      const x = 24 + ((w - 48) / 3) * (i + 0.5);
      ctx.fillStyle = NAVY;
      fitFont(ctx, value, 800, 20, titleFont, (w - 48) / 3 - 10);
      ctx.fillText(value, x, y);
      ctx.fillStyle = SLATE;
      ctx.font = `500 10px ${BODY_FONT}`;
      ctx.fillText(label, x, y + 16);
    });
  }

  /** City names in up to `maxLines` centred lines, in the colour of their route. */
  function layOutCities(ctx, maxLines, maxWidth) {
    ctx.font = `700 13px ${BODY_FONT}`;
    const gap = 16;
    const lines = [];
    for (const [i, { name, group }] of cities.entries()) {
      const item = { name, color: look.colors === 'destinations' ? colorOf({ group }) : SLATE };
      const width = ctx.measureText(name).width;
      let line = lines[lines.length - 1];
      if (!line || line.width + gap + width > maxWidth) {
        if (lines.length === maxLines) {
          line.items.push({ name: `+${cities.length - i}`, color: SLATE });
          line.width += gap + ctx.measureText(`+${cities.length - i}`).width;
          break;
        }
        line = { width: -gap, items: [] };
        lines.push(line);
      }
      line.width += gap + width;
      line.items.push(item);
    }
    return lines;
  }

  function drawCities(ctx, lines, y) {
    ctx.font = `700 13px ${BODY_FONT}`;
    ctx.textAlign = 'left';
    lines.forEach((line, row) => {
      let x = (w - line.width) / 2;
      line.items.forEach((item, i) => {
        if (i) {
          ctx.fillStyle = '#C9CBD0';
          ctx.fillText('·', x + 6, y + row * 18);
          x += 16;
        }
        ctx.fillStyle = item.color;
        ctx.fillText(item.name, x, y + row * 18);
        x += ctx.measureText(item.name).width;
      });
    });
  }

  function draw(ctx, t) {
    const frame = journey.frameAt(t);
    const { camera, overviewAlpha } = frame;
    const toScreen = projection(camera);

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(basemap.canvas, 0, 0, w, h);

    if (look.history === 'keep' && overviewAlpha < 1) {
      drawTrack(ctx, t, toScreen, 0.4 * (1 - overviewAlpha));
    }
    if (overviewAlpha > 0) drawTrack(ctx, Infinity, toScreen, overviewAlpha);
    if (overviewAlpha < 1 && frame.trail.length) {
      drawTrail(ctx, frame.trail, Math.min(t, journey.tEnd), toScreen, 1 - overviewAlpha);
    }
    drawMarker(ctx, frame, toScreen(frame.dot), t);

    drawVeils(ctx, overviewAlpha);
    // The large and small titles swap halfway instead of overlapping.
    if (overviewAlpha > 0.5) drawOverview(ctx, clamp01(overviewAlpha * 2 - 1));
    else drawJourneyText(ctx, frame, clamp01(1 - overviewAlpha * 2));
    ctx.globalAlpha = 1;
    drawCredits(ctx);
  }

  return {
    journey,
    /** Still image of the whole journey. Laid out for 9:16. */
    async drawPoster(ctx) {
      await citiesReady;
      const { camera } = journey.frameAt(0);
      basemap.setCamera(camera);
      await basemap.ready();

      const toScreen = projection(camera);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.drawImage(basemap.canvas, 0, 0, w, h);
      drawTrack(ctx, Infinity, toScreen, 1);
      for (const stay of journey.stays) {
        const { dot } = journey.frameAt(stay.from);
        for (const [radius, fill] of [[5, '#FFFFFF'], [3.4, colorOf(dot)]]) {
          ctx.beginPath();
          ctx.arc(...toScreen(dot), radius, 0, Math.PI * 2);
          ctx.fillStyle = fill;
          ctx.fill();
        }
      }
      const lines = layOutCities(ctx, 3, w - 48);
      const down = (3 - lines.length) * 18; // the block sits lower when there are fewer names
      if (ticket) drawTicket(ctx, { x: 14, y: 422 + down, width: w - 28, height: 260 - down, cutY: 567 + down });
      else drawVeil(ctx, h, 370);
      drawOverviewText(ctx, 1, 553 + down);
      drawPosterFacts(ctx, 590 + down);
      drawCities(ctx, lines, 636 + down);
      drawCredits(ctx);
    },
    setLook(next) {
      look = next;
    },
    /** Draws right away with whatever tiles are loaded. */
    drawLive(ctx, t) {
      basemap.setCamera(journey.frameAt(t).camera);
      draw(ctx, t);
    },
    /** Waits for every tile and name first. */
    async drawComplete(ctx, t) {
      await citiesReady;
      basemap.setCamera(journey.frameAt(t).camera);
      await basemap.ready();
      draw(ctx, t);
    },
    destroy: () => basemap.destroy(),
  };
}

/** Fills a canvas with a short status text. */
export function showCanvasMessage(canvas, [width, height], text) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', CPU_CANVAS);
  ctx.fillStyle = `rgb(${PAPER})`;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = SLATE;
  ctx.font = `600 28px ${BODY_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(text, width / 2, height / 2);
  ctx.textAlign = 'left';
  return ctx;
}

/** Checked here as well as in the dialog, so calling the exporter directly is no shortcut. */
async function requirePro(licenseKey) {
  if (!(await hasPro(licenseKey))) throw new Error('Pembayaran untuk file ini belum ditemukan.');
}

/** Recap poster as a 9:16 canvas. Free, except for the Pro route colours and map style. */
export async function createTripPoster({ trip, title, look, licenseKey, width = 2160 }) {
  if (look.colors !== 'single' || look.style !== 'klasik') await requirePro(licenseKey);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = (width * 16) / 9;
  const renderer = await createJourneyRenderer({
    trip,
    title,
    look,
    width: canvas.width,
    height: canvas.height,
    durationSec: 60, // long enough to keep every notable destination
    overviewArea: { top: 50, bottom: 400, side: 40 },
  });
  try {
    await renderer.drawPoster(canvas.getContext('2d', CPU_CANVAS));
    return canvas;
  } finally {
    renderer.destroy();
  }
}

/** Looping preview for the export dialog. Starts muted. */
export function createExportPreviewPlayer({ previewCanvas, trip, title, aspectRatio = '9:16', durationSec, watermark = false, look = DEFAULT_LOOK, onError }) {
  const [width, height] = EXPORT_ASPECT_RATIOS[aspectRatio].free;
  const ctx = showCanvasMessage(previewCanvas, [width, height], 'Memuat peta…');

  let renderer = null;
  let destroyed = false;
  let playing = true;
  let rafId = null;
  let startedAt = 0;
  let position = 0;
  let audioCtx = null;
  let soundtrack = null;
  let soundOn = false;
  let source = null;

  function stopSound() {
    source?.stop();
    source = null;
  }

  function startSound() {
    stopSound();
    if (!soundOn || !soundtrack || !playing || destroyed) return;
    source = audioCtx.createBufferSource();
    source.buffer = soundtrack;
    source.connect(audioCtx.destination);
    source.start(0, position);
  }

  function tick(now) {
    if (!playing || destroyed) return;
    const next = (now - startedAt) / 1000;
    if (next >= durationSec) {
      startedAt = now;
      position = 0;
      startSound();
    } else {
      position = Math.max(0, next);
    }
    renderer.drawLive(ctx, position);
    rafId = requestAnimationFrame(tick);
  }

  function resume() {
    startedAt = performance.now() - position * 1000;
    startSound();
    rafId = requestAnimationFrame(tick);
  }

  const ready = createJourneyRenderer({ trip, title, durationSec, watermark, width, height, look })
    .then((created) => {
      if (destroyed) {
        created.destroy();
        return;
      }
      renderer = created;
      renderer.setLook(look);
      if (playing) resume();
    })
    .catch((err) => {
      if (!destroyed) onError?.(err);
    });

  return {
    togglePlay() {
      playing = !playing;
      if (!playing) {
        cancelAnimationFrame(rafId);
        stopSound();
      } else if (renderer) {
        resume();
      }
      return playing;
    },
    setLook(next) {
      look = next;
      renderer?.setLook(look);
      if (!playing) renderer?.drawLive(ctx, position);
    },
    async setSound(enabled) {
      soundOn = enabled;
      if (!enabled) {
        stopSound();
        return;
      }
      audioCtx ??= new AudioContext();
      await ready;
      if (!renderer) return;
      soundtrack ??= await renderSoundtrack(renderer.journey);
      startSound();
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      stopSound();
      audioCtx?.close();
      renderer?.destroy();
    },
  };
}

/** Encodes frame by frame, so a slow device gives a slower export and never a choppy video. */
async function encodeWithWebCodecs({ mb, codecs, canvas, fps, frames, bitrate, soundtrack, drawFrame }) {
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new mb.BufferTarget(),
  });
  try {
    const video = new mb.CanvasSource(canvas, { codec: codecs.video, bitrate, hardwareAcceleration: codecs.acceleration });
    output.addVideoTrack(video, { frameRate: fps });
    let audio = null;
    if (soundtrack && codecs.audio) {
      audio = new mb.AudioBufferSource({ codec: codecs.audio, bitrate: 160_000 });
      output.addAudioTrack(audio);
    }
    await output.start();
    await audio?.add(soundtrack);
    audio?.close();
    for (let f = 0; f < frames; f += 1) {
      await drawFrame(f);
      await video.add(f / fps, 1 / fps);
    }
    video.close();
    await output.finalize();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  }
}

/** Real-time recording for browsers without WebCodecs. */
async function recordWithMediaRecorder({ canvas, fps, frames, bitrate, soundtrack, drawFrame }) {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser ini tidak mendukung export video.');
  }
  const stream = canvas.captureStream(fps);
  const audioCtx = soundtrack ? new AudioContext() : null;
  let source = null;
  if (audioCtx) {
    const destination = audioCtx.createMediaStreamDestination();
    source = audioCtx.createBufferSource();
    source.buffer = soundtrack;
    source.connect(destination);
    stream.addTrack(destination.stream.getAudioTracks()[0]);
  }
  const mimeType = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = (e) => reject(e.error || new Error('MediaRecorder error'));
  });
  try {
    await drawFrame(0);
    recorder.start(200);
    source?.start();
    const startedAt = performance.now();
    // Follow the clock and skip frames when slow, so the length stays right.
    for (let f = 0; f < frames - 1; ) {
      await new Promise((r) => setTimeout(r, 1000 / fps));
      f = Math.min(frames - 1, Math.floor(((performance.now() - startedAt) / 1000) * fps));
      await drawFrame(f);
    }
    recorder.stop();
    await stopped;
    return new Blob(chunks, { type: recorder.mimeType });
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    audioCtx?.close();
  }
}

async function pickCodecs(mb, { width, height, bitrate, fps }) {
  if (typeof VideoEncoder === 'undefined') return { video: null };
  const options = { width, height, bitrate, frameRate: fps };
  // Intel hardware H.264 encoders were seen writing black blocks into frames, so prefer software.
  const software = { ...options, hardwareAcceleration: 'prefer-software' };
  const [softwareAvc, video, audio] = await Promise.all([
    mb.canEncodeVideo('avc', software),
    mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], options),
    mb.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000, bitrate: 160_000 }),
  ]);
  return softwareAvc
    ? { video: 'avc', acceleration: 'prefer-software', audio }
    : { video, acceleration: 'no-preference', audio };
}

export async function renderAndRecordTripVideo({
  trip,
  title,
  aspectRatio = '9:16',
  quality = '1080p',
  fps = 30,
  durationSec = 30,
  sound = true,
  watermark = false,
  look = DEFAULT_LOOK,
  licenseKey,
  mirrorCanvas = null,
  onProgress,
  signal,
}) {
  const isFree =
    watermark &&
    quality === 'free' &&
    fps <= 30 &&
    look.style === 'klasik' &&
    look.colors === 'single' &&
    look.marker !== 'photo';
  if (!isFree) await requirePro(licenseKey);
  const [width, height] = EXPORT_ASPECT_RATIOS[aspectRatio][quality];
  const bitrate = VIDEO_BITRATE[quality] * (fps > 30 ? 1.5 : 1);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', CPU_CANVAS);
  const mirrorCtx = mirrorCanvas?.getContext('2d');

  const renderer = await createJourneyRenderer({ trip, title, durationSec, watermark, width, height, look });
  try {
    const soundtrack = sound ? await renderSoundtrack(renderer.journey) : null;
    const mb = await import('../vendor/mediabunny.min.mjs');
    const codecs = await pickCodecs(mb, { width, height, bitrate, fps });
    const frames = Math.round(durationSec * fps);

    const drawFrame = async (f) => {
      if (signal?.aborted) throw new DOMException('Export dibatalkan', 'AbortError');
      if (codecs.video) await renderer.drawComplete(ctx, f / fps);
      else renderer.drawLive(ctx, f / fps);
      if (f % 5 === 0) {
        mirrorCtx?.setTransform(1, 0, 0, 1, 0, 0);
        mirrorCtx?.drawImage(canvas, 0, 0, mirrorCanvas.width, mirrorCanvas.height);
        onProgress?.(f / frames);
        await new Promise((r) => setTimeout(r, 0)); // let the page repaint and handle clicks
      }
    };

    const job = { canvas, fps, frames, bitrate, soundtrack, drawFrame };
    const blob = codecs.video
      ? await encodeWithWebCodecs({ ...job, mb, codecs })
      : await recordWithMediaRecorder(job);

    const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'jyalan-jyalan';
    return {
      blob,
      hasSound: Boolean(soundtrack && (codecs.audio || !codecs.video)),
      filename: `${slug}-${aspectRatio.replace(':', 'x')}-${quality}.${extension}`,
    };
  } finally {
    renderer.destroy();
  }
}
